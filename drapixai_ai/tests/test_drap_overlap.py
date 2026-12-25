"""CPU-only tests. No model, GPU, database, image files or provider calls."""
from __future__ import annotations

from contextlib import ExitStack, redirect_stderr, redirect_stdout
from dataclasses import replace
import hashlib
import io
import os
from threading import Event, Lock, current_thread, get_ident
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from PIL import Image

from drapixai_ai.engines import drap_stages as stages
from drapixai_ai.pipeline import drap_overlap as flow
from drapixai_ai.scripts import benchmark_drap_overlap as bench
from drapixai_ai.services.fashn_package import canonical_sha256, drap_manifest
from drapixai_ai.services.render_profile import offline_drap_profile


def profile(index=0, quality="standard"):
    return offline_drap_profile(canonical_sha256(drap_manifest(quality)), quality, "tops",
                                "flat-lay", seed=42 + index)


def png(n):
    with io.BytesIO() as buf, Image.new("RGB", (13, 17), (n, 0, 0)) as im:
        im.save(buf, "PNG")
        return buf.getvalue()


def requests(count=6, encoding="png"):
    for i in range(count):
        # Same request identifier across tenants is intentional.
        yield flow.Request(flow.Ticket(f"tenant-{i}", "same-id"), profile(i),
                           png(i), png(200 - i), encoding)


class Probe:
    def __init__(self):
        self.lock = Lock()
        self.prepared, self.outputs, self.threads = [], [], {k: set() for k in ("pre", "gpu", "post")}

    def prepare(self, person, garment, p):
        self.threads["pre"].add(get_ident())
        pair = (person.getpixel((0, 0))[0], garment.getpixel((0, 0))[0])
        item = stages.Prepared(p, [pair], (0, 0, 13, 17))
        self.prepared.append(item)
        return item

    def denoise(self, item):
        self.threads["gpu"].add(get_ident())
        a, b = item.conditions[0]
        image = Image.new("RGB", (13, 17), (a, b, item.profile.seed))
        self.outputs.append(image)
        return image

    def screen(self, image):
        self.threads["post"].add(get_ident())


class OverlapTests(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.stack.enter_context(patch.object(flow, "_offline_only"))
        self.probe = Probe()
        self.stack.enter_context(patch.object(flow, "DrapStages", return_value=self.probe))

    def pipeline(self, flag=None):
        with patch.dict(os.environ):
            if flag is None:
                os.environ.pop(flow.FLAG, None)
            else:
                os.environ[flow.FLAG] = flag
            return flow.OfflineDrapPipeline(None, None)

    def assert_clean(self):
        self.assertFalse(self.probe.lock.locked())
        for item in self.probe.prepared:
            self.assertFalse(item.conditions)
        for image in self.probe.outputs:
            with self.assertRaises(ValueError):
                image.getpixel((0, 0))

    def test_offline_default_serial_rollback_and_busy_rejection(self):
        pipe = self.pipeline()
        self.assertTrue(pipe.overlap)
        self.assertTrue(self.pipeline("1").overlap)
        self.assertFalse(self.pipeline("0").overlap)
        for value in ("", "yes", "2", " 1"):
            with self.assertRaisesRegex(ValueError, "OVERLAP_INVALID"):
                self.pipeline(value)
        with self.probe.lock, self.assertRaisesRegex(RuntimeError, "BUSY"):
            pipe.run(requests(), Mock())
        self.assertEqual([], self.probe.prepared)

    def test_fifo_exact_pixels_independent_tenants_and_no_disk(self):
        for flag in ("0", "1"):
            seen = []
            def receive(ticket, data, receipt):
                i = len(seen)
                self.assertEqual(ticket, flow.Ticket(f"tenant-{i}", "same-id"))
                self.assertEqual(receipt["native_profile"], profile(i).metadata())
                self.assertFalse(receipt["billable"])
                self.assertEqual(hashlib.sha256(data).hexdigest(), receipt["output_sha256"])
                with Image.open(io.BytesIO(data)) as im:
                    self.assertEqual(im.tobytes(), bytes((i, 200 - i, i + 42)) * (13 * 17))
                    self.assertEqual(receipt["rgb_sha256"], hashlib.sha256(im.tobytes()).hexdigest())
                seen.append(ticket)
            Image.init()
            jobs = list(requests())
            with patch("builtins.open", side_effect=AssertionError("unexpected file I/O")):
                self.pipeline(flag).run(jobs, receive)
            self.assertEqual(len(seen), 6)
            self.assert_clean()

    def test_serial_rollback_uses_no_worker_threads(self):
        sink = Mock()
        with patch.object(flow, "ThreadPoolExecutor", side_effect=AssertionError("unexpected worker")):
            self.pipeline("0").run(requests(), sink)
        self.assertEqual(sink.call_count, 6)
        for ids in self.probe.threads.values():
            self.assertEqual(ids, {get_ident()})
        self.assert_clean()

    def test_one_ahead_one_behind_and_serial_denoising(self):
        pre, post, running = Event(), Event(), Event()
        probe = self.probe
        prepare, denoise, screen = probe.prepare, probe.denoise, probe.screen
        def preparing(person, garment, p):
            if p.seed == 44:
                pre.set()
                self.assertTrue(running.wait(5))
            return prepare(person, garment, p)
        def screening(image):
            if image.getpixel((0, 0))[0] == 0:
                post.set()
                self.assertTrue(running.wait(5))
            screen(image)
        def on_gpu(item):
            if item.profile.seed == 43:
                self.assertTrue(pre.wait(5) and post.wait(5))
                self.assertEqual(len(probe.prepared), 2)
                running.set()
            return denoise(item)
        probe.prepare, probe.screen, probe.denoise = preparing, screening, on_gpu
        sink = Mock()
        self.pipeline().run(requests(), sink)
        self.assertEqual(sink.call_count, 6)
        self.assertEqual(probe.threads["gpu"], {current_thread().ident})
        self.assertEqual([len(ids) for ids in probe.threads.values()], [1, 1, 1])
        self.assertEqual(len(set.union(*probe.threads.values())), 3)
        self.assert_clean()

    def test_png_and_webp_metadata_and_no_raw_changes(self):
        for encoding in ("png", "webp"):
            with Image.new("RGB", (24, 36), "navy") as im:
                before = im.tobytes()
                output = flow._encode(im, encoding)
                self.assertEqual(before, im.tobytes())
            with Image.open(io.BytesIO(output)) as im:
                if encoding == "png":
                    self.assertEqual(im.info["Description"], flow.DISCLOSURE)
                    self.assertEqual(im.info["Software"], "DrapixAI")
                    xmp = im.info["XML:com.adobe.xmp"]
                else:
                    self.assertEqual(im.getexif()[305], "DrapixAI")
                    self.assertEqual(im.getexif()[270], flow.DISCLOSURE)
                    xmp = im.info["xmp"].decode()
                self.assertIn("trainedAlgorithmicMedia", xmp)
                self.assertIn(flow.DISCLOSURE, xmp)
                self.assertNotIn("tenant-", xmp)

    def test_faults_drain_private_memory_without_logging_or_retry(self):
        for stage in ("prepare", "denoise", "screen", "delivery"):
            sink = Mock()
            log = io.StringIO()
            error = RuntimeError("synthetic-private-content")
            with ExitStack() as stack:
                if stage == "delivery":
                    sink.side_effect = error
                else:
                    stack.enter_context(patch.object(self.probe, stage, side_effect=error))
                with redirect_stdout(log), redirect_stderr(log), self.assertRaisesRegex(
                        RuntimeError, "DRAP_PIPELINE_WITHHELD") as failure:
                    self.pipeline().run(requests(), sink)
            self.assertIsNone(failure.exception.__context__)
            self.assertEqual("", log.getvalue())
            self.assertEqual(sink.call_count, int(stage == "delivery"))
            self.assert_clean()
        healthy = Mock()
        self.pipeline().run(requests(1), healthy)
        self.assertEqual(healthy.call_count, 1)

    def test_telemetry_veto_releases_prepared_input(self):
        for flag in ("0", "1"):
            sink = Mock()
            guard = Mock(side_effect=RuntimeError("unavailable"))
            with self.assertRaisesRegex(RuntimeError, "WITHHELD"):
                self.pipeline(flag).run(requests(), sink, before_gpu=guard)
            guard.assert_called_once_with()
            sink.assert_not_called()
            self.assertEqual(self.probe.outputs, [])
            self.assert_clean()

    def test_bad_input_never_denoises(self):
        good = next(requests())
        for bad in (replace(good, person=b"invalid"), replace(good, garment=b""),
                    replace(good, encoding="jpeg"), replace(good, ticket=flow.Ticket("", "a"))):
            with self.assertRaisesRegex(RuntimeError, "WITHHELD"):
                self.pipeline().run([bad], Mock())
        with patch.object(flow, "settings", SimpleNamespace(request_max_pixels=4, request_max_bytes=1000)):
            with self.assertRaisesRegex(RuntimeError, "WITHHELD"):
                self.pipeline().run([good], Mock())
        self.assertEqual(self.probe.outputs, [])
        self.assert_clean()


class MonitorTests(unittest.TestCase):
    def test_require_idle_device_and_fail_closed_on_heat_or_foreign_process(self):
        gpu = "NVIDIA RTX PRO 6000 Blackwell,39,200,0"
        with patch.object(bench, "smi", side_effect=[gpu, ""]):
            self.assertEqual(bench.sample(idle=True), (39, 200))
        with patch.object(bench, "smi", side_effect=[gpu, str(os.getpid())]):
            self.assertEqual(bench.sample(), (39, 200))
        for data, pids, idle in (
            (gpu.replace("6000", "4000"), "", True),
            (gpu, str(os.getpid()), True), (gpu, "unknown", False),
            (gpu.replace(",39,", ",70,"), "", True),
            (gpu.replace(",39,", ",80,"), "", False),
            (gpu[:-1] + "7", "", True), (gpu + "\n" + gpu, "", False),
        ):
            with patch.object(bench, "smi", side_effect=[data, pids]), self.assertRaises(bench.BenchmarkGuard):
                bench.sample(idle=idle)

    def test_telemetry_failure_vetoes_further_gpu_calls(self):
        monitor = bench.Monitor()
        with patch.object(monitor.stop, "wait", return_value=False), patch.object(
                bench, "smi", side_effect=OSError("probe failed")):
            monitor._watch()
        with self.assertRaisesRegex(bench.BenchmarkGuard, "TELEMETRY_OR_GPU_GUARD"):
            monitor.check()


class StageTests(unittest.TestCase):
    def test_default_never_allows_service_or_intake(self):
        with patch.object(stages.native.sys, "platform", "linux"), patch.object(flow, "DrapStages") as loader:
            for environment, intake in (("production", "0"), ("staging", "0"),
                                        ("private-staging", "0"), ("offline-evaluation", "1")):
                with patch.dict(os.environ, {"DRAPIXAI_ENV": environment, "NODE_ENV": "test",
                                             "DRAPIXAI_TRYON_INTAKE_ENABLED": intake}, clear=True):
                    with self.assertRaisesRegex(RuntimeError, "DRAP_OFFLINE_ONLY"):
                        flow.OfflineDrapPipeline(None, None)
            loader.assert_not_called()

    def test_native_denoise_schedule_and_canvas_check(self):
        import torch
        obj = stages.DrapStages.__new__(stages.DrapStages)
        pipe = SimpleNamespace(device="cpu")
        module = SimpleNamespace(get_rf_schedule=Mock(return_value="schedule"))
        obj.engine = SimpleNamespace(_pipe=pipe, _module=module)
        with patch.object(stages.native, "_offline_only"), patch.object(stages.native, "_check_loaded"), \
                patch.object(torch, "are_deterministic_algorithms_enabled", return_value=True) as enabled, \
                patch.object(stages.native, "_sample") as render:
            for tier in ("standard", "hd"):
                p = profile(quality=tier)
                conditions = [{"ca_images": torch.zeros(1, dtype=torch.bfloat16)} for _ in p.stages]
                item = stages.Prepared(p, conditions, (1, 1, 24, 30))
                render.return_value = torch.zeros((1, 3, p.native_height, p.native_width), dtype=torch.bfloat16)
                with obj.denoise(item) as image:
                    self.assertEqual(image.size, (23, 29))
                module.get_rf_schedule.assert_called_with(30, mu=1.5)
                render.assert_called_with(pipe, p, conditions, "schedule")
                render.return_value = render.return_value.expand(2, -1, -1, -1)
                with self.assertRaisesRegex(RuntimeError, "NATIVE_OUTPUT_MISMATCH"):
                    obj.denoise(item)
                item.close()
            enabled.return_value = False
            with self.assertRaisesRegex(RuntimeError, "DETERMINISM_REQUIRED"):
                obj.denoise(item)

    def test_cpu_veto_and_uncertain_result(self):
        obj = stages.DrapStages.__new__(stages.DrapStages)
        obj.safety = SimpleNamespace(device="cpu", blocked=Mock())
        with patch.object(stages.native, "_offline_only"):
            for decision in (True, None, 0):
                obj.safety.blocked.return_value = decision
                with self.assertRaisesRegex(RuntimeError, "WITHHELD"):
                    obj.screen(None)
            obj.safety.blocked.return_value = False
            obj.screen(None)
            obj.safety.device = "cuda"
            with self.assertRaisesRegex(RuntimeError, "WITHHELD"):
                obj.screen(None)

    def test_matching_native_conditioning_and_crop_on_cpu(self):
        import numpy as np
        import torch
        obj = stages.DrapStages.__new__(stages.DrapStages)
        module = SimpleNamespace(LABELS={"tops": 1})
        def tensor(a):
            data = a[None] if a.ndim == 2 else a.transpose(2, 0, 1)
            return torch.from_numpy(data.copy()).float().div_(127.5).sub_(1)
        module._tensor = tensor
        pipe = SimpleNamespace(device="cpu", resize=lambda im, **kw: im,
                               pad=lambda im: np.full((864, 576, 3), 30, dtype=np.uint8),
                               _pose=lambda a: np.zeros((864, 576), dtype=np.uint8))
        with patch.object(stages.native, "_offline_only"), Image.new("RGB", (80, 120), "green") as im:
            for quality in ("standard", "hd"):
                p = profile(quality=quality)
                obj.engine = SimpleNamespace(_pipe=pipe, _module=module, profile=lambda *args: p)
                with self.assertRaisesRegex(ValueError, "PROFILE_MISMATCH"):
                    obj.prepare(im, im, replace(p, inference_steps=1))
                prepared = obj.prepare(im, im, p)
                expected, box = stages.native._conditioning(module, pipe, p, im, im)
                self.assertEqual(box, prepared.box)
                for a, b in zip(expected, prepared.conditions, strict=True):
                    self.assertEqual(a.keys(), b.keys())
                    for k in a:
                        self.assertTrue(torch.equal(a[k], b[k]))
                prepared.close()
