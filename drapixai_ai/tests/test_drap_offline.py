"""Synthetic byte inventories and CPU tensors only. Never open a real GPU."""
import hashlib
import json
import os
import stat
import tempfile
import unittest
from contextlib import nullcontext
from dataclasses import replace
from pathlib import Path
from threading import Lock
from types import SimpleNamespace
from unittest.mock import Mock, patch

import torch
from PIL import Image

from drapixai_ai.engines import drap_vton as engine
from drapixai_ai.services import fashn_package as package
from drapixai_ai.services.lower_body_artifacts import canonical_sha256
from drapixai_ai.services.render_profile import offline_drap_profile


def digest(data):
    return hashlib.sha256(data).hexdigest()


def profile(quality="standard", category="tops", photo="flat-lay", **kwargs):
    pin = canonical_sha256(package.drap_manifest(quality))
    return offline_drap_profile(pin, quality, category, photo, **kwargs)


class ExportTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.assets = self.base / "support"
        self.fixture("hd")

    def fixture(self, quality):
        self.root = self.base / quality
        self.inventory = self.root / "SHA256.json"
        self.files = {}
        self.quality = quality

        def write(path, data):
            path.parent.mkdir(exist_ok=True, parents=True)
            path.write_bytes(data)

        def add(name, data):
            write(self.root / name, data)
            self.files[name] = {"bytes": len(data), "sha256": digest(data)}

        stages = []
        for i, stage in enumerate(package.DRAP_STAGES[self.quality]):
            data = f"checkpoint-{i}".encode()
            add("weights/" + stage.filename, data)
            stages.append(replace(stage, sha256=digest(data)))
        auxiliary = {}
        for name in (*package.DRAP_POSE, *package.DRAP_SUPPORT_FILES):
            data = name.encode()
            auxiliary[name] = digest(data)
            if name.startswith("dwpose/"):
                add("weights/" + name, data)
            else:
                write(self.assets / name, data)
        add("config.json", b"{}")
        add("infer.py", b"raise AssertionError('never execute exports')")
        self.inventory.write_bytes(json.dumps(self.files).encode())
        for change in (patch.dict(package.DRAP_POSE, {n: auxiliary[n] for n in package.DRAP_POSE}),
                       patch.dict(package.DRAP_SUPPORT_FILES, {n: auxiliary[n] for n in package.DRAP_SUPPORT_FILES}),
                       patch.dict(package.DRAP_STAGES, {self.quality: tuple(stages)}),
                       patch.dict(package.DRAP_INVENTORIES, {self.quality: digest(self.inventory.read_bytes())})):
            change.start()
            self.addCleanup(change.stop)
        self.manifest = package.drap_manifest(self.quality)
        self.paths = [self.root / "weights" / s.filename for s in stages]

    def verify(self):
        return package.verify_drap_package(self.root, self.assets, self.manifest)

    def load(self):
        # Real manifest, snapshot, runtime selection and profile. Fake GPU and wheel only.
        checkpoint = Mock()
        checkpoint.keys.return_value = range(366)
        checkpoint.get_slice.return_value.get_dtype.return_value = "BF16"
        safe = SimpleNamespace(safe_open=lambda *a, **kw: nullcontext(checkpoint))
        with (patch.dict(os.environ, DRAPIXAI_ENV="offline-evaluation", NODE_ENV="test",
                         DRAPIXAI_TRYON_INTAKE_ENABLED="0", DRAPIXAI_OFFLINE_SCRATCH=str(self.base)),
              patch.dict(engine.sys.modules, {"safetensors": safe, "fashn_vton": None, "fashn_human_parser": None}),
              patch.object(engine.sys, "platform", "linux"),
              patch("importlib.metadata.version", return_value="1.0.0") as version,
              patch.object(torch, "__version__", "2.11.0+cu128"), patch.object(torch.version, "cuda", "12.8"),
              patch.object(torch.cuda, "is_initialized", return_value=False),
              patch.object(torch.cuda, "is_available", return_value=True),
              patch.object(torch.cuda, "is_bf16_supported", return_value=True),
              patch.object(engine, "_wheel"), patch.object(engine, "_check_loaded"),
              patch.object(engine, "OutputSafetyChecker") as checker):
            instance = engine.OfflineDrapEngine(self.root, self.assets, self.quality)
            version.assert_called_once_with(f"drap-vton-{self.quality}")
            checker.assert_called_once()
            return instance

    def test_parser_free_verification_and_load(self):
        required = {"garment-preprocessing/u2net.onnx", "output-safety/feature_extractor/preprocessor_config.json",
                    "output-safety/safety_checker/config.json", "output-safety/safety_checker/model.fp16.safetensors"}
        for quality in ("hd", "standard"):
            if quality != self.quality:
                self.fixture(quality)
            support = self.manifest["support"]
            self.assertEqual((self.manifest["schema_version"], support["schema_version"], support["scope"]),
                             (3, 1, "drap_vton"))
            self.assertEqual(set(support["files"]), required)
            self.assertFalse((self.assets / "human_parser").exists())
            self.assertNotIn("fashn_vton", self.manifest["runtime"])
            verified = self.verify()
            self.assertEqual(self.load().profile("tops", "flat-lay").package_digest, verified["identity_sha256"])
            for name in sorted(required):
                with self.subTest(quality=quality, file=name):
                    path = self.assets / name
                    original = path.read_bytes()
                    path.unlink()
                    for check in (self.verify, self.load):
                        with self.assertRaisesRegex(ValueError, "FILE_SET"):
                            check()
                    path.write_bytes(original[::-1])
                    for check in (self.verify, self.load):
                        with self.assertRaisesRegex(ValueError, "INTEGRITY"):
                            check()
                    path.write_bytes(original)

    def test_reject_legacy_assets_and_changed_manifest(self):
        for key, value in (("scope", "stock"), ("schema_version", 2), ("files", {})):
            with patch.dict(self.manifest["support"], {key: value}), self.assertRaisesRegex(ValueError, "MANIFEST"):
                self.verify()
        (self.assets / "human_parser").mkdir()
        for check in (self.verify, self.load):
            with self.assertRaisesRegex(ValueError, "FILE_SET"):
                check()

    def test_runtime_isolation_and_version_pin(self):
        with patch("importlib.metadata.version", return_value="0.0.1") as version:
            for q in ("standard", "hd", None):
                with self.assertRaisesRegex(RuntimeError, "RUNTIME_INCOMPATIBLE"):
                    package.check_runtime(drap_quality=q)
                version.assert_called_with(f"drap-vton-{q}" if q else "fashn-vton")
        self.assertIn("human_parser/config.json", package.AUXILIARY)
        self.assertIn("human_parser/model.safetensors", package.AUXILIARY)

    def test_pose_validation_reuses_verified_sessions_without_stock(self):
        instance = self.load()
        pose = instance._pipe.pose.pose_estimation
        for session in (pose.session_det, pose.session_pose):
            session.get_providers.return_value = ["CPUExecutionProvider"]
        wheel = Mock()
        wheel.inference_detector.return_value = []
        with (patch.object(engine, "_offline_only"),
              patch.dict(engine.sys.modules, {"drap_vton_hd.pose.wholebody": wheel, "fashn_vton": None})):
            estimator = instance.lower_body_pose_estimator()
            self.assertEqual(estimator(Image.new("RGB", (20, 30))).person_count, 0)
            self.assertIs(wheel.inference_detector.call_args.args[0], pose.session_det)
            wheel.inference_pose.assert_not_called()
            pose.session_pose.get_providers.return_value = ["CUDAExecutionProvider"]
            with self.assertRaisesRegex(RuntimeError, "POSE_PROVIDER_INVALID"):
                instance.lower_body_pose_estimator()

    def test_standard(self):
        self.fixture("standard")
        self.assertEqual(self.verify()["identity_sha256"], canonical_sha256(self.manifest))
        self.assertEqual([s["steps"] for s in self.manifest["stages"]], [30])

    def test_hd_and_commercial_gate(self):
        self.assertFalse(self.verify()["public_ready"])
        self.assertEqual([s["steps"] for s in self.manifest["stages"]], [28, 2])
        self.assertEqual(self.manifest["commercial_rights"], "pending")
        with self.assertRaisesRegex(ValueError, "RIGHTS_UNAPPROVED"):
            package.verify_drap_package(self.root, self.assets, self.manifest, public=True)
        for field, value in (("commercial_rights", "approved"), ("schema_version", 1),
                             ("quality", "standard"), ("unknown", True), ("runtime", {}),
                             ("stages", list(reversed(self.manifest["stages"])))):
            with self.subTest(field=field), patch.dict(self.manifest, {field: value}), self.assertRaises(ValueError):
                self.verify()

    def test_inspection_does_not_qualify_package_without_assets(self):
        (self.assets / "garment-preprocessing/u2net.onnx").unlink()
        report = package.inspect_drap_export(self.root, "hd")
        self.assertEqual(report["verified_files"], len(self.files))
        self.assertFalse(report["support_verified"])
        self.assertFalse(report["public_ready"])
        with self.assertRaises(ValueError):
            self.verify()

    def test_missing_extra_changed_and_rewritten_inventory(self):
        extra = self.root / "extras"
        extra.mkdir()
        with self.assertRaisesRegex(ValueError, "FILE_SET"):
            self.verify()
        extra.rmdir()
        path = self.root / "config.json"
        path.unlink()
        with self.assertRaisesRegex(ValueError, "FILE_SET"):
            self.verify()
        path.write_bytes(b"[]")
        with self.assertRaisesRegex(ValueError, "INTEGRITY"):
            self.verify()
        self.files[path.name]["sha256"] = digest(b"[]")
        self.inventory.write_bytes(json.dumps(self.files).encode())
        with self.assertRaisesRegex(ValueError, "INTEGRITY"):
            self.verify()

    def test_swapped_hd_checkpoints_even_if_inventory_reordered(self):
        first, second = self.paths
        a, b = first.read_bytes(), second.read_bytes()
        first.write_bytes(b)
        second.write_bytes(a)
        with self.assertRaisesRegex(ValueError, "INTEGRITY"):
            self.verify()
        for path in self.paths:
            self.files["weights/" + path.name]["sha256"] = digest(path.read_bytes())
        self.inventory.write_bytes(json.dumps(self.files).encode())
        with patch.dict(package.DRAP_INVENTORIES, hd=digest(self.inventory.read_bytes())):
            with self.assertRaisesRegex(ValueError, "STAGE_MISMATCH"):
                package.verify_drap_package(self.root, self.assets, package.drap_manifest("hd"))

    def test_missing_or_corrupt_support(self):
        for name in (*package.DRAP_POSE, *package.DRAP_SUPPORT_FILES):
            path = self.root / "weights" / name if name.startswith("dwpose/") else self.assets / name
            with self.subTest(name=name):
                data = path.read_bytes()
                path.unlink()
                with self.assertRaisesRegex(ValueError, "FILE_SET"):
                    self.verify()
                path.write_bytes(data[::-1])
                with self.assertRaisesRegex(ValueError, "INTEGRITY"):
                    self.verify()
                path.write_bytes(data)

    def test_reparse_symlink_and_hardlink(self):
        original = Path.lstat
        for target in [self.base, self.inventory, self.paths[0], self.assets / "output-safety"]:
            for mode, flags in [(stat.S_IFLNK, 0), (stat.S_IFREG, 0x400)]:
                def changed(path):
                    return SimpleNamespace(st_mode=mode, st_file_attributes=flags) if path == target else original(path)
                with patch.object(Path, "lstat", changed), self.assertRaisesRegex(ValueError, "LINK_REJECTED"):
                    self.verify()
        os.link(self.paths[0], self.base / "link")
        with self.assertRaisesRegex(ValueError, "TYPE_INVALID"):
            self.verify()

    def test_replacement_after_open_fails_before_use(self):
        original = package._read_pinned

        def swap(path, *args, **kwargs):
            result = original(path, *args, **kwargs)
            if path == self.paths[0]:
                path.rename(self.base / "previous")
                path.write_bytes(b"checkpoint-0")
            return result

        with patch.object(package, "_read_pinned", swap), self.assertRaisesRegex(ValueError, "PACKAGE_CHANGED"):
            self.verify()

    def test_private_snapshot_uses_only_verified_data(self):
        with patch.dict(os.environ, DRAPIXAI_OFFLINE_SCRATCH=str(self.base)):
            with package.drap_load_snapshot(self.root, self.assets, self.manifest) as (data, _, _):
                self.assertFalse((data / "infer.py").exists())
                self.paths[0].write_bytes(b"tampered")
                self.assertEqual((data / self.paths[0].name).read_bytes(), b"checkpoint-0")
                self.assertTrue((data / "dwpose/yolox_l.onnx").is_file())
            self.assertFalse(data.exists())

    def test_wheel_must_be_separate_from_export(self):
        with patch("sysconfig.get_path", return_value=str(self.root)):
            with self.assertRaisesRegex(RuntimeError, "LOCATION_INVALID"):
                engine._wheel("hd", self.files, (self.root, self.assets))


class ProfileAndEngineTests(unittest.TestCase):
    def test_exact_schedule_and_json_receipt(self):
        for quality, expected, dimensions in (("standard", [30], (576, 864)), ("hd", [28, 2], (864, 1296))):
            p = profile(quality)
            self.assertEqual(p.inference_steps, 30)
            self.assertEqual((p.native_width, p.native_height), dimensions)
            receipt = json.loads(json.dumps(p.delivery_receipt(digest(b"png"))))
            self.assertFalse(receipt["billable"])
            self.assertEqual(receipt["render_profile_sha256"], p.metadata()["render_profile_sha256"])
            self.assertEqual([s["steps"] for s in receipt["stages"]], expected)
            self.assertEqual(len(set(s["sha256"] for s in receipt["stages"])), len(expected))
            self.assertEqual(receipt["transition_seed"], 43 if quality == "hd" else None)
        self.assertEqual(len(package.DRAP_CHECKPOINTS), 3)
        with self.assertRaises(ValueError):
            profile(inference_steps=50)
        with self.assertRaises(ValueError):
            offline_drap_profile(profile().package_digest, "hd", "tops", "model")

    def test_cache_keys_and_routes(self):
        profiles = [profile(q, c, t, seed=s) for q in ("standard", "hd") for c in package.CATEGORIES
                    for t in ("flat-lay", "model") for s in (42, 43)]
        self.assertEqual(len({p.cache_version for p in profiles}), 24)
        self.assertEqual(len({p.metadata()["render_profile_sha256"] for p in profiles}), 24)
        for args in (("standard", "sari"), ("hd", "multi-layer"), ("hd", None), ("hd", "tops", "auto")):
            with self.assertRaises(ValueError):
                profile(*args)

    def test_disabled_on_staging_and_production_before_cuda(self):
        for env in ("", "private-staging", "staging", "production", "live"):
            with patch.dict(os.environ, DRAPIXAI_ENV=env), patch.object(engine, "check_runtime") as runtime:
                with self.assertRaisesRegex(RuntimeError, "OFFLINE_ONLY"):
                    engine.OfflineDrapEngine(Path("."), Path("."), "hd")
                runtime.assert_not_called()

    def test_bf16_required(self):
        fake = SimpleNamespace(bfloat16=torch.bfloat16, cuda=Mock())
        for device, dtype, support in (("cpu", torch.bfloat16, True), ("cuda", torch.float16, True),
                                       ("cuda", torch.float32, True), ("cuda", torch.bfloat16, False)):
            fake.cuda.is_bf16_supported.return_value = support
            with self.assertRaisesRegex(RuntimeError, "PRECISION"):
                engine._require_bf16(fake, torch.device(device), dtype)
        fake.cuda.is_bf16_supported.return_value = True
        engine._require_bf16(fake, torch.device("cuda"), torch.bfloat16)

    def test_native_canvas_precedes_crop_and_rejects_nan(self):
        p = profile("hd")
        box = (1, 2, 22, 19)
        frame = torch.zeros((1, 3, 1296, 864), dtype=torch.bfloat16)
        self.assertEqual(engine._crop_native(frame, box, p).size, (21, 17))
        for invalid in (frame[:, :, :864, :576], frame.float(), frame.half()):
            with patch.object(Image.Image, "crop") as crop, self.assertRaises(RuntimeError):
                engine._crop_native(invalid, box, p)
            crop.assert_not_called()
        frame[0, 1, 0, 0] = float("nan")
        with self.assertRaisesRegex(RuntimeError, "NONFINITE"):
            engine._crop_native(frame, box, p)

    def test_conditioning_grids_and_aspect_crop(self):
        import numpy as np

        image = Image.new("RGB", (60, 80), "navy")
        module = SimpleNamespace(LABELS={"one-pieces": 3})
        module._tensor = lambda a: torch.from_numpy(a.copy()).reshape(1, *a.shape) if a.ndim == 2 else (
            torch.from_numpy(a.copy()).permute(2, 0, 1))
        pipe = SimpleNamespace(device="cpu", resize=lambda im, **kw: im,
                               pad=lambda im: np.zeros((864, 576, 3), dtype=np.uint8),
                               _pose=Mock(return_value=np.zeros((864, 576), dtype=np.uint8)))
        for q, photo, calls, expected in (("standard", "flat-lay", 1, (0, 48, 576, 816)),
                                          ("hd", "model", 2, (0, 72, 864, 1224))):
            pipe._pose.reset_mock()
            p = profile(q, "one-piece", photo)
            inputs, box = engine._conditioning(module, pipe, p, image, image)
            self.assertEqual(box, expected)
            self.assertEqual(pipe._pose.call_count, calls)
            for stage, values in zip(p.stages, inputs, strict=True):
                self.assertEqual(values["garment_categories"].item(), 3)
                for key in ("ca_images", "garment_images", "person_poses", "garment_poses"):
                    self.assertEqual(values[key].dtype, torch.bfloat16)
                    self.assertEqual(tuple(values[key].shape[-2:]), (stage.height, stage.width))

    def test_hd_requires_distinct_model_and_position_scaling(self):
        pipe = SimpleNamespace(device=torch.device("cuda"), dtype=torch.bfloat16, native=Mock(), hd=Mock())
        module = SimpleNamespace(_scale_positions=Mock())
        p = profile("hd")
        for stage, model in zip(p.stages, [pipe.native, pipe.hd]):
            model.training = False
            model.input_shape = (stage.height, stage.width)
            model.patch_size = 12
            model.parameters.return_value = []
        with patch.object(engine, "_require_bf16"):
            pipe.hd.pe_embedder._forward_pre_hooks = {}
            with self.assertRaisesRegex(RuntimeError, "HD_POSITION"):
                engine._check_loaded(torch, pipe, p.stages, module)
            pipe.hd.pe_embedder._forward_pre_hooks[0] = module._scale_positions
            engine._check_loaded(torch, pipe, p.stages, module)
            pipe.hd = pipe.native
            with self.assertRaisesRegex(RuntimeError, "HD_POSITION"):
                engine._check_loaded(torch, pipe, p.stages, module)

    def test_receipt_binds_safe_output_only_and_cannot_cross_quality(self):
        adapter = engine.OfflineDrapEngine.__new__(engine.OfflineDrapEngine)
        p = profile()
        adapter._quality, adapter._digest = p.quality, p.package_digest
        adapter._pipe, adapter._module, adapter._safety, adapter._lock = Mock(), Mock(), Mock(), Lock()
        image = Image.new("RGB", (8, 12))
        with patch.object(engine, "_offline_only"), patch.object(engine, "_check_loaded"), \
                patch.object(engine, "_conditioning", return_value=([{}], (0, 0, 8, 12))), \
                patch.object(engine, "_sample", return_value=torch.zeros((1, 3, 864, 576), dtype=torch.bfloat16)):
            for invalid in (profile("hd"), replace(p, inference_steps=50), replace(p, stages=profile("hd").stages)):
                with self.assertRaisesRegex(ValueError, "PROFILE_MISMATCH"):
                    adapter.generate(image, image, invalid)
            for decision in (True, None):
                adapter._safety.blocked.return_value = decision
                with patch.object(type(p), "delivery_receipt") as receipt, self.assertRaisesRegex(
                        RuntimeError, "OUTPUT_WITHHELD"):
                    adapter.generate(image, image, p)
                receipt.assert_not_called()
            adapter._safety.blocked.return_value = False
            result, receipt = adapter.generate(image, image, p)
            self.assertEqual(receipt, p.delivery_receipt(digest(result)))

    def test_sampler_stage_counts_noise_and_final_conditional_step(self):
        for q in ("standard", "hd"):
            p = profile(q)
            # A small synthetic geometry exercises the real handoff on CPU.
            p = replace(p, stages=tuple(replace(s, width=4, height=6) for s in p.stages),
                        native_width=6 if q == "hd" else 4, native_height=9 if q == "hd" else 6)
            first, last = Mock(), Mock()
            for model in (first, last):
                model.forward_for_cfg.side_effect = lambda x, t: {"v_u": x * 0, "v_c": x * 0}
                model.side_effect = lambda x, t: {"x": x * 0}
            pipe = SimpleNamespace(device="cpu", native=first, hd=last)
            times = [i / 30 for i in range(31)]
            out = engine._sample(pipe, p, [{} for s in p.stages], times)
            self.assertEqual(first.forward_for_cfg.call_count, 28 if q == "hd" else 29)
            self.assertEqual(last.forward_for_cfg.call_count, 1 if q == "hd" else 0)
            self.assertEqual((first.call_count, last.call_count), (0, 1) if q == "hd" else (1, 0))
            native = torch.randn((1, 3, 6, 4), generator=torch.Generator().manual_seed(42), dtype=torch.bfloat16)
            if q == "hd":
                noise = torch.randn((1, 3, 9, 6), generator=torch.Generator().manual_seed(43))
                clean = torch.nn.functional.interpolate(native.float(), (9, 6), mode="bicubic", align_corners=False)
                native = torch.lerp(noise, clean, times[28]).bfloat16()
            self.assertTrue(torch.equal(out, native))
