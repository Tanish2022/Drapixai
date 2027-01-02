#!/usr/bin/env python3
"""Fail-closed launcher for a signed, separately built DRAP-VTON serving image."""
from contextlib import contextmanager
import ctypes
import json
import math
import os
from pathlib import Path
import signal
import subprocess
import sys

PACKAGE = "2e9ad8a6cafe2d55b6776700caa881bdd339cadccf116a4147a1c35635129913"
ROOT = Path("/srv/drapixai/releases")
PROFILE = "drap-vton-standard-v3"
POWER_W, IDLE_C, ABORT_C, HARD_C = 600, 70, 88, 90


def require(ok, error):
    if not ok:
        raise RuntimeError(error)


def check_scope(scope):
    require(scope.get("stage") == "public" and
            scope.get("fineTunedPackageSha256", {}).get("tops-standard") == PACKAGE,
            "DRAP_STANDARD_PUBLIC_SCOPE_REQUIRED")


def check_sample(line, *, startup):
    name, temperature, power, used, total, *events = (x.strip() for x in line.split(","))
    t = float(temperature)
    require(t < HARD_C, "THERMAL_HARD_STOP")
    require(0 < t < (IDLE_C if startup else ABORT_C), "TEMPERATURE_ABORT")
    require("RTX PRO 6000" in name.upper() and float(power) == POWER_W, "POWER_OR_GPU_MISMATCH")
    require(events == ["Not Active"] * 4, "HARDWARE_THROTTLE")
    require(0 <= int(used) <= int(total) * .8 and int(total) > 0, "VRAM_HEADROOM")


@contextmanager
def xid_watch(uuid):
    """As on the qualification worker, only NVML timeout means 'no critical Xid'."""
    lib = ctypes.CDLL("libnvidia-ml.so.1")
    require(lib.nvmlInit_v2() == 0, "NVML_INIT")
    events = ctypes.c_void_p()
    try:
        device = ctypes.c_void_p()
        require(lib.nvmlDeviceGetHandleByUUID(uuid.encode("ascii"), ctypes.byref(device)) == 0,
                "NVML_DEVICE")
        require(lib.nvmlEventSetCreate(ctypes.byref(events)) == 0, "NVML_EVENTS")
        require(lib.nvmlDeviceRegisterEvents(device, ctypes.c_ulonglong(0x8), events) == 0,
                "NVML_SUBSCRIPTION")

        def check_xid():
            # nvmlEventData_t (device, event type/data, GPU/compute instance IDs)
            data = (ctypes.c_ulonglong * 4)()
            result = lib.nvmlEventSetWait_v2(events, ctypes.byref(data), 0)
            require(result == 10, "GPU_XID" if result == 0 else "NVML_EVENT_FAILURE")

        yield check_xid
    finally:
        if events.value:
            lib.nvmlEventSetFree(events)
        lib.nvmlShutdown()


def sample(startup=False):
    fields = ("name,temperature.gpu,enforced.power.limit,memory.used,memory.total,"
              "clocks_event_reasons.hw_slowdown,clocks_event_reasons.hw_thermal_slowdown,"
              "clocks_event_reasons.hw_power_brake_slowdown,clocks_event_reasons.sw_thermal_slowdown")
    line = subprocess.check_output(["nvidia-smi", "--query-gpu=" + fields,
                                    "--format=csv,noheader,nounits"], text=True, timeout=3)
    check_sample(line, startup=startup)
    if startup:
        active = subprocess.check_output(["nvidia-smi", "--query-compute-apps=pid",
                                          "--format=csv,noheader,nounits"], text=True, timeout=3)
        utilization = subprocess.check_output(["nvidia-smi", "--query-gpu=utilization.gpu",
                                               "--format=csv,noheader,nounits"], text=True, timeout=3)
        require(not active.strip() and int(utilization) == 0, "GPU_OCCUPIED")


def verify(scope_path):
    check_scope(json.loads(scope_path.read_text()))
    from drapixai_ai.services.fashn_package import drap_manifest, verify_drap_package
    # This deliberately refuses today's offline-only manifest. Never promote
    # a qualification digest with an environment variable or a stock fallback.
    verified = verify_drap_package(ROOT / "DRAP-VTON-STANDARD", ROOT / "DRAP-VTON-SUPPORT",
                                   drap_manifest("standard"), public=True)
    require(verified["public_ready"] is True and verified["identity_sha256"] == PACKAGE,
            "DRAP_UNAPPROVED_PACKAGE")


def main(role):
    if role == "preflight":
        repo = Path(__file__).resolve().parents[2]
        sys.path.insert(0, str(repo))
        verify(repo / "deploy/release/launch-scope.json")
        return 0

    require(role in ("api", "worker", "verify") and os.getuid() == os.getgid() == 1001, "AI_USER_OR_ROLE")
    require(os.statvfs("/").f_flag & os.ST_RDONLY, "WRITABLE_ROOT")
    for name in ("DRAP-VTON-STANDARD", "DRAP-VTON-SUPPORT"):
        require(os.statvfs(ROOT / name).f_flag & os.ST_RDONLY, "WRITABLE_RELEASE")
    require(os.environ.get("DRAPIXAI_RELEASE_PROFILE") == PROFILE and
            os.environ.get("DRAPIXAI_DRAP_PACKAGE_SHA256") == PACKAGE and
            not any(k.startswith("DRAPIXAI_FASHN_") for k in os.environ), "AI_PROFILE")
    minimum = float(os.environ["DRAPIXAI_MIN_QUALITY_SCORE"])
    require(math.isfinite(minimum) and .95 <= minimum <= 1, "QUALITY_FLOOR")
    verify(Path("/opt/drapixai/launch-scope.json"))
    if role == "verify":
        require(os.access("/opt/drapixai/bin/drap-vton-serve", os.X_OK), "SERVER_MISSING")
        return 0
    # The released image must install the production server and verifier.
    # There is intentionally no import or execution of the offline evaluator.
    command = ["/opt/drapixai/bin/drap-vton-serve", role]
    if role == "api":
        os.execv(command[0], command)
    sample(startup=True)
    uuid = subprocess.check_output(["nvidia-smi", "--query-gpu=uuid", "--format=csv,noheader,nounits"],
                                   text=True, timeout=3).strip()
    with xid_watch(uuid) as check_xid:
        return supervise(command, check_xid)


def supervise(command, check_xid):
    check_xid()
    child = subprocess.Popen(command)
    try:
        for sig in (signal.SIGTERM, signal.SIGINT):
            signal.signal(sig, lambda number, frame: child.send_signal(number))
        while True:
            try:
                return child.wait(timeout=1)
            except subprocess.TimeoutExpired:
                check_xid()
                sample()
    finally:
        if child.poll() is None:
            child.kill()
            child.wait()


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1]))
    except Exception as exc:
        reason = str(exc) if type(exc) is RuntimeError and str(exc).replace("_", "").isalpha() and str(exc).isupper() else "PREFLIGHT_OR_MONITOR_FAILED"
        sys.exit("DRAP-VTON stopped: " + reason)
