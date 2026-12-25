"""Private six-request benchmark for the approved green-shirt demo only.

One fresh isolated process per tier. No customer content, persisted render,
public endpoint, outbound network, controller or billing integration.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
from threading import Event, Thread
import time

IDENTITIES = {
    "standard": "2e9ad8a6cafe2d55b6776700caa881bdd339cadccf116a4147a1c35635129913",
    "hd": "34861d627e3eca8b869e3e02c6f7ebd53a52e25c9d06a6393832a1e0c549909e",
}
DEMO = {
    "original-wearer.webp": "cbc94d756bab1b7d0bec77797dd11e1449f789cd879626f66af4ec1ab47df6aa",
    "green-shirt.webp": "e23c19f9dee7a13b303caacdaa079a122a69c321d52e20eeff81c9a76d717974",
}
COUNT = 6


class BenchmarkGuard(RuntimeError):
    """Only raised with a fixed diagnostic code by require()."""


def require(ok, reason):
    if not ok:
        raise BenchmarkGuard(reason)


def smi(query):
    return subprocess.check_output(
        ["nvidia-smi", "--query-" + query, "--format=csv,noheader,nounits"],
        timeout=4, text=True, stderr=subprocess.DEVNULL,
    ).strip()


def sample(*, idle=False):
    gpu = smi("gpu=name,temperature.gpu,memory.used,utilization.gpu")
    require("\n" not in gpu, "SINGLE_GPU_REQUIRED")
    name, temp, memory, utilization = [x.strip() for x in gpu.split(",")]
    require("RTX PRO 6000" in name.upper(), "WRONG_GPU")
    pids = smi("compute-apps=pid").splitlines()
    require(all(pid.strip() == str(os.getpid()) and not idle for pid in pids), "GPU_OCCUPIED")
    require(0 < float(temp) < (70 if idle else 80), "GPU_TEMPERATURE")
    require(int(memory) >= 0 and 0 <= int(utilization) <= 100, "TELEMETRY_INVALID")
    if idle:
        require(int(utilization) == 0, "GPU_NOT_IDLE")
    return float(temp), int(memory)


class Monitor:
    def __init__(self):
        self.stop = Event()
        self.failed = Event()
        self.samples = []
        self.thread = Thread(target=self._watch, daemon=True)

    def _watch(self):
        while not self.stop.wait(0.5):
            try:
                self.samples.append(sample())
            except Exception:
                self.failed.set()
                return

    def check(self):
        require(not self.failed.is_set(), "TELEMETRY_OR_GPU_GUARD")

    def measure(self, torch, run):
        self.check()
        torch.cuda.synchronize()
        torch.cuda.reset_peak_memory_stats()
        index = len(self.samples)
        self.samples.append(sample())
        start = time.perf_counter()
        run()
        torch.cuda.synchronize()
        wall = time.perf_counter() - start
        self.samples.append(sample())
        self.check()
        samples = self.samples[index:]
        return dict(wall_s=round(wall, 4), jobs_min=round(COUNT * 60 / wall, 3),
                    peak_allocated_gib=round(torch.cuda.max_memory_allocated() / 2**30, 3),
                    peak_reserved_gib=round(torch.cuda.max_memory_reserved() / 2**30, 3),
                    peak_device_mib=max(v[1] for v in samples),
                    peak_temp_c=max(v[0] for v in samples), samples=len(samples))


def demo_inputs(folder):
    result = []
    for name, digest in DEMO.items():
        path = folder / name
        require(not path.is_symlink() and path.is_file() and path.stat().st_size <= 10 * 1024**2, "DEMO_INVALID")
        data = path.read_bytes()
        require(hashlib.sha256(data).hexdigest() == digest, "DEMO_MISMATCH")
        result.append(data)
    return result


def benchmark(args, monitor):
    import torch
    from PIL import Image
    from drapixai_ai.engines.drap_vton import OfflineDrapEngine
    from drapixai_ai.pipeline.drap_overlap import Request, Ticket, FLAG
    from drapixai_ai.pipeline.tryon_pipeline import DrapixAITryOnPipeline
    from drapixai_ai.services.fashn_package import drap_manifest, canonical_sha256

    expected = IDENTITIES[args.tier]
    require(canonical_sha256(drap_manifest(args.tier)) == expected, "SOURCE_IDENTITY_MISMATCH")
    person, garment = demo_inputs(args.demo)
    sample(idle=True)
    monitor.check()
    engine = OfflineDrapEngine(args.export, args.assets, args.tier)
    profiles = [engine.profile("tops", "flat-lay", 42 + i) for i in range(COUNT)]
    require(all(p.package_digest == expected for p in profiles), "PACKAGE_MISMATCH")
    tickets = [Ticket(f"demo-{i}", "shared-request-label") for i in range(COUNT)]
    report = dict(tier=args.tier, package=expected, batch=1, requests=COUNT, launch_evidence=False,
                  torch=str(torch.__version__), cuda=torch.version.cuda, gpu=torch.cuda.get_device_name(),
                  steps=[s.steps for s in profiles[0].stages], dtype="bf16", encoding="PNG")
    baselines = []

    def jobs():
        for t, p in zip(tickets, profiles, strict=True):
            yield Request(t, p, person, garment)

    def native(p):
        monitor.check()
        with Image.open(io.BytesIO(person)) as a, Image.open(io.BytesIO(garment)) as b:
            encoded, receipt = engine.generate(a, b, p)
        require(receipt == p.delivery_receipt(hashlib.sha256(encoded).hexdigest()), "REFERENCE_RECEIPT")
        with Image.open(io.BytesIO(encoded)) as im:
            require(im.mode == "RGB", "RGB_REQUIRED")
            return im.size, im.tobytes()

    native(profiles[0])
    report["native"] = monitor.measure(torch, lambda: baselines.extend(native(p) for p in profiles))
    require(len({hashlib.sha256(b).digest() for _, b in baselines}) == COUNT, "INDISTINCT_BASELINES")
    for mode, flag in (("serial", "0"), ("overlap", "1")):
        os.environ[FLAG] = flag
        pipeline = DrapixAITryOnPipeline.offline_drap(engine, args.assets)
        require(pipeline.overlap == (flag == "1"), "WRONG_SCHEDULE")
        diffs = []

        def receive(ticket, encoded, receipt):
            index = len(diffs)
            require(ticket == tickets[index] and receipt["native_profile"] == profiles[index].metadata(),
                    "TENANT_OR_PROFILE_MISMATCH")
            require(receipt["safety_passed"] is True and receipt["billable"] is False
                    and receipt["output_sha256"] == hashlib.sha256(encoded).hexdigest(), "BAD_RECEIPT")
            size, reference = baselines[index]
            with Image.open(io.BytesIO(encoded)) as im:
                require(im.mode == "RGB" and im.size == size, "OUTPUT_GEOMETRY")
                require("trainedAlgorithmicMedia" in im.info.get("XML:com.adobe.xmp", ""), "MISSING_PROVENANCE")
                rgb = im.tobytes()
            require(hashlib.sha256(rgb).hexdigest() == receipt["rgb_sha256"], "RAW_OUTPUT_CHANGED")
            if rgb == reference:
                diffs.append(0)
            else:
                import numpy as np
                a, b = (np.frombuffer(buf, dtype=np.uint8).reshape(-1, 3) for buf in (rgb, reference))
                diffs.append(int(np.any(a != b, axis=1).sum()))

        pipeline.run([next(jobs())], receive, before_gpu=monitor.check)
        require(diffs == [0], "WARMUP_PARITY_FAILED")
        diffs.clear()
        report[mode] = monitor.measure(torch, lambda: pipeline.run(jobs(), receive, before_gpu=monitor.check))
        require(len(diffs) == COUNT, "DELIVERY_COUNT_MISMATCH")
        report[mode].update(differing_pixels=diffs, safety_passes=COUNT, routing_mismatches=0)
        del pipeline
    report["passed"] = all(report[m]["differing_pixels"] == [0] * COUNT for m in ("serial", "overlap"))
    return report


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--tier", choices=IDENTITIES, required=True)
    for name in ("export", "assets", "demo"):
        parser.add_argument("--" + name, type=Path, required=True)
    args = parser.parse_args()
    require(sys.flags.isolated and sys.dont_write_bytecode and sys.platform == "linux", "ISOLATION_REQUIRED")
    require(os.environ.get("DRAPIXAI_ENV") == "offline-evaluation" and
            os.environ.get("DRAPIXAI_TRYON_INTAKE_ENABLED", "0") == "0", "OFFLINE_ONLY")
    sample(idle=True)
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    os.environ.update(TRANSFORMERS_OFFLINE="1", HF_HUB_OFFLINE="1")
    monitor = Monitor()
    monitor.thread.start()
    try:
        report = benchmark(args, monitor)
    finally:
        monitor.stop.set()
        monitor.thread.join()
    monitor.check()
    print(json.dumps(report, sort_keys=True))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        # Only fixed, non-identifying error codes are allowed in diagnostics.
        code = str(exc) if type(exc) is BenchmarkGuard else "DRAP_BENCHMARK_FAILED"
        print(json.dumps({"passed": False, "error": code, "launch_evidence": False}))
        sys.exit(1)
