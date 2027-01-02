"""Private, stdin-only bridge to the reviewed offline engine. No HTTP or billing."""
import base64
import ctypes
import hashlib
import io
import json
import math
import multiprocessing as mp
from multiprocessing.connection import wait
import os
from pathlib import Path
import re
import subprocess
import sys
import threading


IDLE_LIMIT_C = 70
ABORT_C = 88
HARD_LIMIT_C = 90
POWER_LIMIT_W = 600


def require(condition):
    if not condition:
        raise RuntimeError("STEP3_WORKER_GUARD")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def command(*args):
    return subprocess.check_output(args, text=True, stderr=subprocess.DEVNULL, timeout=2).strip()


class XidEvents:
    """Subscribe before starting children. No host kernel-log access or CUDA context needed."""
    # NVIDIA nvml.h, nvmlEventSetWait_v2. Only a timeout means no critical Xid.
    CRITICAL_XID = 0x8
    TIMEOUT = 10

    class Data(ctypes.Structure):
        _fields_ = [("device", ctypes.c_void_p), ("eventType", ctypes.c_ulonglong),
                    ("eventData", ctypes.c_ulonglong), ("gpuInstanceId", ctypes.c_uint),
                    ("computeInstanceId", ctypes.c_uint)]

    def __init__(self, uuid):
        self.lib = ctypes.CDLL("libnvidia-ml.so.1")
        self.events = ctypes.c_void_p()
        device = ctypes.c_void_p()
        require(self.lib.nvmlInit_v2() == 0)
        try:
            require(self.lib.nvmlDeviceGetHandleByUUID(uuid.encode("ascii"), ctypes.byref(device)) == 0)
            require(self.lib.nvmlEventSetCreate(ctypes.byref(self.events)) == 0)
            require(self.lib.nvmlDeviceRegisterEvents(
                device, ctypes.c_ulonglong(self.CRITICAL_XID), self.events) == 0)
        except BaseException:
            self.close()
            raise

    def check(self):
        result = self.lib.nvmlEventSetWait_v2(self.events, ctypes.byref(self.Data()), 0)
        if result != self.TIMEOUT:
            raise RuntimeError("STEP3_XID" if result == 0 else "STEP3_XID_MONITOR")

    def close(self):
        if self.events.value:
            self.lib.nvmlEventSetFree(self.events)
        self.lib.nvmlShutdown()


def monitor_sample(pids):
    def smi(query):
        return command("nvidia-smi", "--query-" + query, "--format=csv,noheader,nounits")

    raw = smi("gpu=uuid,name,temperature.gpu,memory.used,memory.total,utilization.gpu,"
              "enforced.power.limit,clocks_event_reasons.hw_slowdown,"
              "clocks_event_reasons.hw_thermal_slowdown,clocks_event_reasons.hw_power_brake_slowdown,"
              "clocks_event_reasons.sw_thermal_slowdown")
    require("\n" not in raw)
    uuid, name, temp, used, total, utilization, power, *slowdowns = (s.strip() for s in raw.split(","))
    temp = int(temp)
    # Stop on the first reading. Never wait for the independent host guard's 15 s timer.
    if temp >= HARD_LIMIT_C:
        raise RuntimeError("STEP3_THERMAL_HARD_STOP")
    if temp >= ABORT_C:
        raise RuntimeError("STEP3_TEMPERATURE")
    require(temp > 0 and (pids or temp < IDLE_LIMIT_C))
    require("RTX PRO 6000" in name.upper() and 0 <= int(utilization) <= 100)
    power = float(power)
    require(power == POWER_LIMIT_W and slowdowns == ["Not Active"] * 4)
    require(int(total) > 0 and 0 <= int(used) <= int(total) * .8)
    active = {int(v) for v in smi("compute-apps=pid").splitlines()}
    require(active <= pids and (pids or int(utilization) == 0))
    tracking = command("chronyc", "-n", "tracking")
    require(re.search(r"Leap status\s*:\s*Normal\b", tracking))
    value = re.search(r"System time\s*:\s*([0-9.]+) seconds (slow|fast)", tracking)
    offset = float(value[1]) * (1000 if value[2] == "fast" else -1000)
    require(abs(offset) < 1)
    return uuid, dict(temperatureC=temp, powerLimitW=int(power),
                      usedMiB=int(used), totalMiB=int(total), offsetMs=offset)


class Watch:
    def __init__(self):
        self.pids = set()
        self.uuid, self.current = monitor_sample(self.pids)
        self.xids = XidEvents(self.uuid)
        self.lock = threading.Lock()
        self.peak = None
        self.stop = threading.Event()
        self.thread = threading.Thread(target=self.run, daemon=True)
        self.thread.start()

    def run(self):
        while not self.stop.wait(.35):
            try:
                with self.lock:
                    self.refresh()
            except BaseException:
                # Never kill an unrelated process. Children stop on parent death.
                os._exit(72)

    def refresh(self):
        uuid, sample = monitor_sample(self.pids)
        self.xids.check()
        require(uuid == self.uuid and sample["totalMiB"] == self.current["totalMiB"])
        self.current = sample
        if self.peak:
            for field in ("usedMiB", "temperatureC", "offsetMs"):
                self.peak[field] = max(self.peak[field], sample[field], key=abs)

    def sample(self, begin=False):
        with self.lock:
            self.refresh()
            if begin:
                self.peak = self.current.copy()
            return (self.peak if begin else self.current).copy()

    def high(self):
        with self.lock:
            self.refresh()
            return self.peak.copy()


class SerialStages:
    """Only one process can enter the reviewed batch-one denoiser, in submission order."""
    def __init__(self, stages, turn, index, slots):
        self.stages = stages
        self.turn = turn
        self.index = index
        self.slots = iter(slots)
        self.lock = stages.lock
        self.screen = stages.screen
        self.prepare = stages.prepare

    def denoise(self, prepared):
        import torch
        slot = next(self.slots)
        with self.turn:
            require(self.turn.wait_for(lambda: self.index.value == slot, timeout=120))
            image = self.stages.denoise(prepared)
            torch.cuda.synchronize()
            self.index.value += 1
            self.turn.notify_all()
            return image


def run_group(pipe, engine, tasks, condition, index, send):
    from PIL import Image
    from drapixai_ai.pipeline.drap_overlap import Request, Ticket, _decode
    from drapixai_ai.quality.tryon_scorer import TryOnScorer
    from drapixai_ai.preprocess.garment_analyzer import _GARMENT_CUTOUT_CACHE

    requests = []
    for item in tasks:
        person, garment = (base64.b64decode(item[k], validate=True) for k in ("person", "garment"))
        case = sha(f"drapixai.step3.case.v1\n{sha(person)}\n{sha(garment)}\n".encode())
        require(item["caseHash"] == case)
        p = item["profile"]
        profile = engine.profile(p["family"], item["photoType"], p["seed"])
        actual = dict(family=profile.category, mode=profile.quality, seed=profile.seed,
                      packageSha256=profile.package_digest, batchSize=1, dtype="bf16",
                      steps="+".join(str(s.steps) for s in profile.stages),
                      canvas=f"{profile.native_width}x{profile.native_height}")
        require(p == actual)
        requests.append(Request(Ticket(item["store"], item["id"]), profile, person, garment))

    delivered = iter(zip(tasks, requests, strict=True))

    def receive(ticket, png, receipt):
        item, request = next(delivered)
        require(ticket == request.ticket and receipt["native_profile"] == request.profile.metadata())
        require(receipt["safety_passed"] is True and receipt["billable"] is False
                and receipt["encoding"] == "png" and receipt["output_sha256"] == sha(png))
        with Image.open(io.BytesIO(png), formats=("PNG",)) as result, \
                _decode(request.person) as person, _decode(request.garment) as garment:
            require(result.mode == "RGB" and sha(result.tobytes()) == receipt["rgb_sha256"])
            require(0 < result.width <= request.profile.native_width and 0 < result.height <= request.profile.native_height)
            require("trainedAlgorithmicMedia" in result.info.get("XML:com.adobe.xmp", ""))
            kind = {"tops": "upper", "bottoms": "lower", "one-piece": "one-piece"}[request.profile.category]
            try:
                score = TryOnScorer().score_candidate(person, garment, result, garment_type=kind)
            finally:
                _GARMENT_CUTOUT_CACHE.clear()
        require(math.isfinite(score.score) and 0 <= score.score <= 1)
        passed = score.score >= .95 and not score.warnings
        send((dict(**item["profile"], id=ticket.request, store=ticket.tenant, safe=True,
                   caseHash=item["caseHash"], photoType=item["photoType"], croppedCorrectly=True,
                   candidates=1, score=score.score, warnings=score.warnings, completed=passed,
                   shown=False, status="rendered" if passed else "withheld",
                   billable=receipt["billable"], rgbSha256=receipt["rgb_sha256"],
                   outputSha256=receipt["output_sha256"]), png if passed else None))

    original = pipe.stages
    gate = SerialStages(original, condition, index, [job["slot"] for job in tasks])
    pipe.stages = gate
    try:
        pipe.run(requests, receive)
        require(next(delivered, None) is None)
    finally:
        pipe.stages = original


def worker(conn, mode, config, condition, index, parent):
    # The watchdog and JS deadlines must also tear down a worker in a CUDA call.
    import signal
    require(ctypes.CDLL(None).prctl(1, signal.SIGKILL, 0, 0, 0) == 0 and os.getppid() == parent)
    from drapixai_ai.engines.drap_vton import OfflineDrapEngine
    from drapixai_ai.pipeline.tryon_pipeline import DrapixAITryOnPipeline

    assets = Path(config["paths"]["support"])
    engine = OfflineDrapEngine(Path(config["paths"][mode]), assets, mode)
    require(engine.profile("tops", "flat-lay").package_digest == config["packages"][mode])
    pipe = DrapixAITryOnPipeline.offline_drap(engine, assets)
    require(pipe.overlap)
    conn.send("ready")
    while True:
        tasks = conn.recv()
        if tasks is None:
            return
        run_group(pipe, engine, tasks, condition, index, conn.send)
        del tasks
        conn.send("done")


class Vault:
    """Ephemeral result reads use separate bearer capabilities, never a caller's store label."""
    def __init__(self, stores):
        require(len(stores) == 3 and len(set(stores.values())) == 3)
        self.stores = stores
        self.items = {}

    def put(self, receipt, image):
        require(receipt["store"] in self.stores.values() and sha(image) == receipt["outputSha256"])
        key = sha(os.urandom(32))
        self.items[key] = (receipt["store"], image)
        return key

    def read(self, key, capability):
        store, image = self.items[key]
        require(capability in self.stores)
        return image if self.stores[capability] == store else None


def serve(config, emit):
    import fcntl
    ctx = mp.get_context("spawn")
    condition, index = ctx.Condition(), ctx.Value("i", 0)
    children, pipes = [], {}
    lock = os.open(config["paths"]["scratch"], os.O_DIRECTORY | os.O_RDONLY | os.O_NOFOLLOW)
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    watch = Watch()
    vault = Vault(config["principals"])
    try:
        for mode in ("standard", "hd"):
            client, server = ctx.Pipe()
            child = ctx.Process(target=worker, args=(server, mode, config, condition, index, os.getpid()))
            with watch.lock:
                watch.refresh()
                child.start()
                watch.pids.add(child.pid)
            children.append(child)
            server.close()
            require(client.poll(300) and client.recv() == "ready")
            pipes[mode] = client
        emit({"ready": True})
        for line in sys.stdin:
            message = json.loads(line)
            del line
            action = message["op"]
            if action == "stop":
                break
            if action == "sample":
                emit(watch.sample())
            elif action == "access":
                key = message["key"]
                data = vault.read(key, message["capability"])
                emit({"digest": sha(data) if data is not None else None})
                del data
            elif action == "discard":
                del vault.items[message["key"]]
                emit({"removed": True})
            else:
                require(action == "run" and not vault.items)
                process_round(message["jobs"], pipes, index, vault, watch, emit, config["task"])
            del message
    finally:
        watch.stop.set()
        for child in children:
            if child.is_alive():
                child.terminate()
            child.join(3)
            if child.is_alive():
                child.kill()
                child.join()
        watch.thread.join()
        watch.xids.close()
        os.close(lock)


def process_round(jobs, pipes, index, vault, watch, emit, task):
    require(len(jobs) in (1, 4))
    if task == "parity":
        require(len(jobs) == 1 and os.environ.get("DRAPIXAI_PRIVATE_QUALIFICATION_ENABLED") == "1")
    pending = {}
    index.value = 0
    watch.sample(begin=True)
    for slot, job in enumerate(jobs):
        job["slot"] = slot
        job["store"] = vault.stores[job.pop("capability")]
    for mode, pipe in pipes.items():
        chunk = [job for job in jobs if job["profile"]["mode"] == mode]
        if chunk:
            pending[pipe] = iter(chunk)
            pipe.send(chunk)
    while pending:
        ready = wait(pending, timeout=120)
        require(ready)
        for pipe in ready:
            msg = pipe.recv()
            if msg == "done":
                require(next(pending.pop(pipe), None) is None)
                continue
            receipt, png = msg
            job = next(pending[pipe])
            require(receipt["store"] == job["store"] and receipt["id"] == job["id"])
            receipt.update(peak=watch.high(), transientOnly=True)
            if png is not None:
                if task in ("matrix", "parity"):
                    receipt["png"] = base64.b64encode(png).decode()
                elif len(jobs) > 1:
                    receipt["resultId"] = vault.put(receipt, png)
            emit(receipt)
            del msg, png, receipt
    require(index.value == len(jobs))
    emit({"drained": True})


def main():
    require(sys.platform == "linux" and sys.flags.isolated and sys.dont_write_bytecode)
    require(os.environ.get("DRAPIXAI_ENV") == "offline-evaluation")
    protocol = os.fdopen(os.dup(1), "w", encoding="ascii")
    os.dup2(2, 1)
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    config = json.loads(sys.stdin.readline())

    def emit(obj):
        print(json.dumps(obj, allow_nan=False, separators=(",", ":")), file=protocol, flush=True)

    if config["op"] == "preflight":
        from drapixai_ai.services.fashn_package import drap_manifest, verify_drap_package
        for mode in ("standard", "hd"):
            result = verify_drap_package(Path(config["paths"][mode]), Path(config["paths"]["support"]),
                                         drap_manifest(mode))
            require(result["identity_sha256"] == config["packages"][mode] and result["public_ready"] is False)
        emit({"verified": True})
    else:
        if config["task"] == "parity":
            require(os.environ.get("DRAPIXAI_PRIVATE_QUALIFICATION_ENABLED") == "1")
        require(config["op"] == "execute" and config["task"] in ("matrix", "burst", "soak", "parity")
                and os.environ.get("DRAPIXAI_STEP3_EXECUTE") == config["task"]+"@"+config["releaseCommit"])
        serve(config, emit)


if __name__ == "__main__":
    main()
