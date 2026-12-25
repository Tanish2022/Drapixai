"""CPU contract tests. The injected pipeline never loads tensors or contacts a GPU."""
import os
import sys
import time
import unittest
from dataclasses import replace
from types import SimpleNamespace
from unittest.mock import Mock, patch

import torch
from fastapi import HTTPException
from PIL import Image

from drapixai_ai.api import ai_server
from drapixai_ai.configs.settings import settings, _apply_gpu_preset
from drapixai_ai.engines import fashn_vton
from drapixai_ai.engines.base import TryOnResult
from drapixai_ai.services import tryon_service
from drapixai_ai.services.fashn_package import CELLS
from drapixai_ai.services.render_profile import dispatch_profile, render_profile
from drapixai_ai.worker import gpu_worker


class ProfileTests(unittest.TestCase):
    def setUp(self):
        self.config = replace(settings, fashn_package_mode="finetuned", fashn_package_sha256="a" * 64,
                              fashn_release_cells=",".join(sorted(CELLS)), enable_lower_body=True,
                              fashn_garment_photo_type="flat-lay", enable_final_output_upscale=True)

    def test_stock_defaults_reject_closed_and_unsupported_routes_before_dispatch(self):
        for category, garment, quality, photo in (
            ("tops", None, "hd", None), ("bottoms", "pants", "standard", None),
            ("one-piece", "dress", "standard", None), ("tops", "sari", "standard", None),
            ("tops", "saree", "standard", None), ("tops", "jacket", "standard", None),
            ("tops", None, "ultra", None), ("tops", None, "standard", "auto"),
            ("tops", None, "standard", ""), ("unknown", None, "standard", None),
        ):
            with self.subTest(category=category, garment=garment, quality=quality, photo=photo), self.assertRaises(HTTPException):
                ai_server._request_profile(None, category, garment, quality, photo)
        with self.assertRaises(HTTPException):
            ai_server._request_profile("upper", "bottoms", "jeans", "standard", None)
        with patch.object(ai_server, "settings", self.config), patch.object(ai_server, "_model_ready", return_value=True):
            for category in ("tops", "bottoms", "one-piece"):
                with self.assertRaises(HTTPException):
                    ai_server._request_profile(None, category, "sari", "standard", None)
        with self.assertRaisesRegex(ValueError, "DISABLED"):
            render_profile(replace(self.config, fashn_release_cells="tops:standard"), "tops", "hd")

    def test_six_cells_and_both_photo_types_have_distinct_identity_and_cache_keys(self):
        keys = set()
        with patch.object(ai_server, "settings", self.config), patch.object(ai_server, "_model_ready", return_value=True):
            for category in ("tops", "bottoms", "one-piece"):
                for quality, size in (("standard", (576, 864)), ("hd", (864, 1296))):
                    for photo in ("model", "flat-lay"):
                        garment = {"tops": "shirt", "bottoms": "jeans", "one-piece": "dress"}[category]
                        family, kind, resolved = ai_server._request_profile(None, category, garment, quality, photo)
                        profile = render_profile(self.config, kind, quality, resolved)
                        self.assertEqual(profile.category, category)
                        self.assertEqual((profile.native_width, profile.native_height), size)
                        self.assertEqual(profile.garment_photo_type, photo)
                        self.assertEqual(profile.package_digest, self.config.fashn_package_sha256)
                        version = ai_server._cache_version_for_garment_type(family, quality, photo)
                        self.assertEqual(ai_server._preprocess_profile(
                            None, category, garment, None, None, quality, photo)[2], version)
                        keys.add(version)
            self.assertEqual(len(keys), 12)
            with self.assertRaises(HTTPException):
                ai_server._get_tryon_garment(settings.garment_cache_version + ":old", "upper")
        def key(config, **kwargs):
            return render_profile(config, "upper", **kwargs).metadata()["render_profile_sha256"]
        self.assertEqual(len({key(self.config), key(self.config, seed=43), key(self.config, inference_steps=10),
                              key(self.config, guidance_scale=2.5), key(replace(self.config, fashn_package_sha256="b"*64))}), 5)

    def test_one_piece_types_preserve_stock_gate(self):
        for subtype in ("dress", "jumpsuit", "one_piece", "one-piece"):
            self.assertEqual(ai_server._tryon_profile_type("one-piece", subtype), "one-piece")
            with self.assertRaises(HTTPException):
                ai_server._request_profile(None, "one-piece", subtype, "standard", None)
        for subtype in ("jeans", "dupatta", "saree", "shirt", "multi_wrap"):
            with self.assertRaises(HTTPException):
                ai_server._tryon_profile_type("one-piece", subtype)

    def test_stock_photo_default_cannot_reuse_flat_lay_cache_for_model(self):
        with patch.object(ai_server, "settings", replace(settings, fashn_garment_photo_type="model")):
            self.assertNotEqual(ai_server._cache_version_for_garment_type("upper"), settings.garment_cache_version)
            self.assertEqual(ai_server._cache_version_for_garment_type("upper", photo="flat-lay"),
                             settings.garment_cache_version)
            for hint in ("silk_saree", "Sari", "multi-layer", "shawl", "dupatta", "multi_wrap", "multi-wrap",
                         "draped blouse", "outerwear", "complex_layers", "blue jacket"):
                with self.assertRaises(HTTPException):
                    ai_server._preprocess_profile("upper", None, hint, None, None, None, None)

    def test_blackwell_hd_preset_keeps_native_resolution(self):
        with patch.dict(os.environ, {"DRAPIXAI_GPU_PRESET": "rtx-pro-6000-blackwell",
                                     "DRAPIXAI_INPUT_MAX_SIDE": "640",
                                     "DRAPIXAI_FASHN_RELEASE_CELLS": "tops:standard,bottoms:hd"}, clear=True):
            _apply_gpu_preset()
            self.assertGreaterEqual(int(os.environ["DRAPIXAI_INPUT_MAX_SIDE"]), 1296)

    def test_swapped_job_profile_refused_before_decode_or_loading(self):
        with patch.object(gpu_worker, "_get_pipeline") as load, patch.object(gpu_worker, "_decode_payload") as decode, \
                patch.object(gpu_worker, "cleanup_expired_transients"):
            profile = dispatch_profile(settings, "upper", "standard", "model")
            result = gpu_worker._run_tryon_payload_batch([{"garment_type": "upper", "quality": "standard",
                "garment_photo_type": "flat-lay", "render_profile": profile}])
            self.assertIsInstance(result[0], ValueError)
            load.assert_not_called()
            decode.assert_not_called()

    def test_queue_keeps_profile_and_rejects_wrong_receipt_before_billing(self):
        service = tryon_service.TryOnService.__new__(tryon_service.TryOnService)
        service.limiter = Mock()
        service.lower_queue = Mock()
        service.lower_queue.enqueue.side_effect = lambda fn, payload, **opts: payload
        with patch.object(tryon_service, "settings", self.config), \
                patch("drapixai_ai.services.render_profile.verify_package"), \
                patch.object(tryon_service, "write_transient_bytes", return_value="ref"):
            payload = service.enqueue_tryon("fixture", b"p", b"g", "hd", garment_type="lower:jeans", garment_photo_type="model")
            self.assertEqual(payload["quality"], "hd")
            self.assertEqual(payload["garment_photo_type"], "model")
            profile = payload["render_profile"]
            self.assertEqual(profile["native_height"], 1296)
            job = Mock(args=(payload,), result={"engine":"fashn_vton_1_5", "output_safety":"passed",
                       "output_image_ref":"discard", "metadata":{**profile, "package_digest":"b"*64, "safety_blocked":False,
                       "model_category":"bottoms", "model_revision":tryon_service.EXPECTED_MODEL_REVISIONS["model"][1]}})
            with patch.object(tryon_service, "read_transient_bytes") as read, \
                    self.assertRaisesRegex(tryon_service.TryOnTerminalFailure, "PROFILE_MISMATCH"):
                service.wait_for_result(job)
            read.assert_not_called()
            service.limiter.check_and_increment.assert_not_called()

    def test_native_grid_switching_and_no_standard_as_hd(self):
        calls = []
        class Pipeline:
            def __init__(self, **kwargs):
                self.inference_dtype = torch.bfloat16
                self.device = SimpleNamespace(type="cuda")
                self.tryon_model = SimpleNamespace(patch_size=12, x_embedder=SimpleNamespace(patch_size=(12,12)),
                                                   garment_embedder=SimpleNamespace(patch_size=(12,12)))
                self.wrong_size = False

            def __call__(self, **kwargs):
                model = self.tryon_model
                calls.append((kwargs["category"], kwargs["garment_photo_type"], model.x_embedder.grid_size,
                              model.garment_embedder.grid_size, kwargs["seed"]))
                tensor = SimpleNamespace(shape=(1,3,*model.input_shape))
                return SimpleNamespace(images=self._sample(ca_images=tensor, garment_images=tensor,
                                                           person_poses=tensor, garment_poses=tensor))

            def _sample(self, **kwargs):
                size = (576,864) if self.wrong_size else self.tryon_model.input_shape[::-1]
                return [Image.new("RGB", size)]

        modules = {"fashn_vton": SimpleNamespace(TryOnPipeline=Pipeline),
                   "fashn_vton.preprocessing": SimpleNamespace(ResizePad=Mock(), AspectPreserveResize=Mock())}
        identity = {"package_id": "fixture", "identity_sha256": self.config.fashn_package_sha256}
        image = Image.new("RGB", (8, 12))
        with patch.dict(sys.modules, modules), patch.object(fashn_vton, "settings", self.config), \
                patch.object(fashn_vton, "check_runtime"), patch.object(fashn_vton, "verify_package", return_value=identity), \
                patch.object(fashn_vton, "OutputSafetyChecker") as safety, patch.object(fashn_vton, "verify_lower_body_artifacts") as stock:
            safety.return_value.blocked.return_value = False
            engine = fashn_vton.FashnVTONEngine(device="cuda")
            for mode, size in (("hd", (864,1296)), ("standard", (576,864))):
                result = engine.generate(image, image, garment_type="one-piece", quality=mode, garment_photo_type="model", seed=123)
                self.assertEqual(result.size, size)
                grid = (size[1]//12, size[0]//12)
                self.assertEqual(calls[-1], ("one-pieces", "model", grid, grid, 123))
                meta = engine.render_identity("one-piece", quality=mode, garment_photo_type="model", seed=123)
                self.assertEqual(meta["category"], "one-piece")
                self.assertNotIn("stock_profile_sha256", meta)
            engine.pipeline.wrong_size = True
            with self.assertRaisesRegex(RuntimeError, "NATIVE_OUTPUT_MISMATCH"):
                engine.generate(image, image, garment_type="upper", quality="hd")
            stock.assert_not_called()

    def test_final_safety_still_vetoes_native_pixels_without_upscale(self):
        image = Image.new("RGB", (864, 1296))
        profile = {**render_profile(self.config, "tops", "hd").metadata(), "model_adapter": "finetuned"}
        payload = {"render_profile": profile}
        result = TryOnResult(image, "fashn_vton_1_5", 1.0, 1, metadata={**profile, "safety_blocked":False})
        with patch.object(gpu_worker, "_get_pipeline") as pipeline, patch.object(gpu_worker, "_finalize_output_image") as resize, \
                patch.object(gpu_worker, "_store_output_image", return_value="ref") as store:
            checker = pipeline.return_value._engine_for.return_value.check_output_safety
            with patch.dict(result.metadata, model_adapter="none"), self.assertRaisesRegex(ValueError, "PROFILE_MISMATCH"):
                gpu_worker._serialize_result(payload, result, total_start=time.perf_counter(),
                    job_started_at_ms=0, pipeline_ms=1, batch_size=1, memory_metrics={})
            for flag, status in [(True, "blocked"), (None, "unavailable"), (False, "passed")]:
                checker.return_value = flag
                receipt = gpu_worker._serialize_result(payload, result, total_start=time.perf_counter(),
                    job_started_at_ms=0, pipeline_ms=1, batch_size=1, memory_metrics={})
                self.assertEqual(receipt["output_safety"], status)
                if flag is not False:
                    store.assert_not_called()
            resize.assert_not_called()
            store.assert_called_once_with(image)
