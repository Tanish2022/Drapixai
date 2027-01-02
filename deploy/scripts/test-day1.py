#!/usr/bin/env python3
"""Offline Linux tests. No actual env files, payment calls or hardware queries."""
import fcntl
import importlib.util
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class Waitlist(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        deploy = Path(temp.name) / "deploy"
        (deploy / "scripts").mkdir(parents=True)
        self.command = deploy / "scripts/rollback-waitlist.py"
        shutil.copyfile(HERE / self.command.name, self.command)
        self.env = deploy / "env"
        self.api = self.env / "api.production.env"
        self.web = self.env / "web.production.env"
        self.mode = self.env / "edge-control/mode"
        self.mode.parent.mkdir(parents=True)
        self.mode.parent.chmod(0o755)
        self.mode.write_bytes(b"normal\n")
        self.mode.chmod(0o644)
        op = load(self.command)
        for path in (self.api, self.web):
            data = (HERE.parent / "env" / (path.name[:-3] + "example")).read_bytes()
            for key in (*op.API_FLAGS, *op.WEB_FLAGS, op.PROVIDER):
                data = data.replace(key.encode() + b"=0", key.encode() + b"=1")
            path.write_bytes(data + b"\n# KEEP_SENTINEL\nOPAQUE=KEEP_SENTINEL==\n")
            path.chmod(0o600)
        self.initial = self.snapshot()

    def snapshot(self):
        return [(p.read_bytes(), p.stat().st_ino, p.stat().st_mtime_ns) for p in (self.api, self.web, self.mode)]

    def invoke(self, code, *args):
        result = subprocess.run([sys.executable, "-IB", self.command, *args], capture_output=True, timeout=8)
        self.assertNotIn(b"KEEP_SENTINEL", result.stdout + result.stderr)
        self.assertEqual(result.returncode, code, "unexpected rollback exit code")

    def test_preview_and_usage(self):
        self.invoke(0, "--dry-run")
        self.invoke(2)
        self.invoke(2, "--apply", "--dry-run")
        self.invoke(2, "--open")
        self.assertEqual(self.initial, self.snapshot())

    def test_closes_exact_flags_only_and_repeats_without_writes(self):
        self.invoke(0, "--apply")
        self.assertEqual(self.mode.read_bytes(), b"waitlist\n")
        for i, (path, names) in enumerate(((self.api, ("PUBLIC_REGISTRATION", "PUBLIC_ENROLLMENT",
                                                      "FOUNDER_REGISTRATION", "TRYON_INTAKE")),
                                           (self.web, ("PUBLIC_INDEXING",)))):
            expected = self.initial[i][0]
            for name in names:
                key = f"DRAPIXAI_{name}_ENABLED" if name != "PUBLIC_INDEXING" else "DRAPIXAI_PUBLIC_INDEXING"
                self.assertIn(key.encode()+b"=1", expected)
                expected = expected.replace(key.encode()+b"=1", key.encode()+b"=0")
            self.assertTrue(path.read_bytes() == expected)
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        self.assertIn(b"DRAPIXAI_RAZORPAY_BILLING_ENABLED=1", self.api.read_bytes())
        closed = self.snapshot()
        self.invoke(0, "--apply")
        self.assertEqual(closed, self.snapshot())

    def test_bad_marker_or_directory_refuses_rollback(self):
        self.mode.parent.chmod(0o700)
        self.invoke(2, "--apply")
        self.mode.parent.chmod(0o755)
        self.mode.write_bytes(b"unknown\n")
        self.invoke(2, "--apply")
        self.assertEqual(self.initial[:2], self.snapshot()[:2])

    def test_never_enables_billing(self):
        self.api.write_bytes(self.api.read_bytes().replace(b"BILLING_ENABLED=1", b"BILLING_ENABLED=0")
                             .replace(b"ENROLLMENT_ENABLED=1", b"ENROLLMENT_ENABLED=0"))
        self.invoke(0, "--apply")
        self.assertIn(b"DRAPIXAI_RAZORPAY_BILLING_ENABLED=0", self.api.read_bytes())

    def test_rejects_ambiguous_missing_or_injected_configuration(self):
        original = self.initial[0][0]
        for data in (original + b"DRAPIXAI_PUBLIC_REGISTRATION_ENABLED=1\n",
                     original.replace(b"BILLING_ENABLED=1", b"BILLING_ENABLED=2"),
                     original.replace(b"DRAPIXAI_RAZORPAY_BILLING_ENABLED=1", b""),
                     original.replace(b"ENVIRONMENT=live", b"ENVIRONMENT=sandbox"),
                     original.replace(b"ENROLLMENT_ENABLED=1", b"ENROLLMENT_ENABLED=$OTHER"),
                     original + b"export DRAPIXAI_PUBLIC_REGISTRATION_ENABLED=1\n"):
            self.api.write_bytes(data)
            before = self.snapshot()
            self.invoke(2, "--apply")
            self.assertEqual(before, self.snapshot())

    def test_rejects_unsafe_files_and_writer_contention(self):
        lock = os.open(self.env, os.O_RDONLY | os.O_DIRECTORY)
        try:
            fcntl.flock(lock, fcntl.LOCK_EX)
            self.invoke(2, "--apply")
        finally:
            os.close(lock)
        self.web.chmod(0o644)
        self.invoke(2, "--apply")
        self.web.unlink()
        self.web.symlink_to(self.api)
        self.invoke(2, "--apply")
        self.assertEqual(self.mode.read_bytes(), b"normal\n")

    def test_failed_persistence_stays_closed_then_recovers(self):
        op = load(self.command)
        rename = os.replace

        def fail(src, dst):
            if dst == self.web:
                raise OSError("synthetic")
            rename(src, dst)

        with patch.object(sys, "argv", [str(self.command), "--apply"]), patch.object(os, "replace", fail):
            self.assertEqual(op.main(), 1)
        self.assertEqual(self.mode.read_bytes(), b"waitlist\n")
        self.assertFalse(list(self.env.rglob(".rollback-*")))
        self.invoke(0, "--apply")
        self.assertIn(b"DRAPIXAI_PUBLIC_INDEXING=0", self.web.read_bytes())


class ProductionGuard(unittest.TestCase):
    guard = load(HERE / "drap-production-guard.py")

    def test_no_approval_no_hardware(self):
        with patch.object(self.guard, "sample", side_effect=AssertionError):
            with self.assertRaisesRegex(RuntimeError, "PUBLIC_SCOPE_REQUIRED"):
                self.guard.main("preflight")
        for scope in ({}, {"stage":"public", "fineTunedPackageSha256":{"tops-standard":"0"*64}}):
            with self.assertRaises(RuntimeError):
                self.guard.check_scope(scope)

    def test_critical_xid_or_telemetry_loss_terminates_only_owned_worker(self):
        for result in (0, 9):
            driver = Mock()
            driver.nvmlInit_v2.return_value = driver.nvmlDeviceGetHandleByUUID.return_value = 0
            driver.nvmlEventSetCreate.return_value = driver.nvmlDeviceRegisterEvents.return_value = 0
            driver.nvmlEventSetWait_v2.side_effect = [10, result]
            child = Mock()
            child.poll.return_value = None
            child.wait.side_effect = [subprocess.TimeoutExpired("fixture", 1), 0]
            with patch.object(self.guard.ctypes, "CDLL", return_value=driver), \
                    patch.object(self.guard.subprocess, "Popen", return_value=child), \
                    patch.object(self.guard.signal, "signal"), self.guard.xid_watch("fixture") as watch:
                with self.assertRaisesRegex(RuntimeError, "GPU_XID" if result == 0 else "NVML_EVENT_FAILURE"):
                    self.guard.supervise(["fixture"], watch)
            child.kill.assert_called_once_with()
            driver.nvmlShutdown.assert_called_once_with()

    def test_limits(self):
        def sample(temp, watts=600, slowdown="Not Active", startup=False):
            self.guard.check_sample(f"RTX PRO 6000,{temp},{watts},12,100,{slowdown},Not Active,Not Active,Not Active",
                                    startup=startup)
        sample(69, startup=True)
        sample(86)
        for t, error in ((70, "TEMPERATURE_ABORT"), (88, "TEMPERATURE_ABORT"), (90, "THERMAL_HARD_STOP")):
            with self.assertRaisesRegex(RuntimeError, error):
                sample(t, startup=t == 70)
        with self.assertRaisesRegex(RuntimeError, "POWER_OR_GPU"):
            sample(60, 450)
        with self.assertRaisesRegex(RuntimeError, "THROTTLE"):
            sample(65, slowdown="Active")


if __name__ == "__main__":
    unittest.main()
