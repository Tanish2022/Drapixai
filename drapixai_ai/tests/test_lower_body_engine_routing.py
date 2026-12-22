from __future__ import annotations

import sys
import types
import unittest
from dataclasses import replace
from drapixai_ai.configs.settings import settings
from types import SimpleNamespace
from unittest.mock import Mock, patch

from PIL import Image

from drapixai_ai.engines.fashn_vton import FashnVTONEngine
from drapixai_ai.pipeline.tryon_pipeline import DrapixAITryOnPipeline
from drapixai_ai.services.tryon_service import TryOnService
from drapixai_ai.worker.gpu_worker import AdaptiveBatchWorker
from drapixai_ai.services.lower_body_validator import LowerBodyValidation


class LowerBodyEngineRoutingTests(unittest.TestCase):
    def test_stock_fashn_routes_supported_garment_families_and_loads_once(self) -> None:
        calls: list[dict[str, object]] = []

        class FakePipeline:
            def __init__(self, **kwargs) -> None:
                calls.append({"load": kwargs})

            def __call__(self, **kwargs):
                calls.append({"run": kwargs})
                return SimpleNamespace(images=[kwargs["person_image"].copy()])

        fake_module = types.ModuleType("fashn_vton")
        fake_module.TryOnPipeline = FakePipeline  # type: ignore[attr-defined]
        engine = FashnVTONEngine()
        image = Image.new("RGB", (32, 48), (40, 80, 120))

        with (
            patch.dict(sys.modules, {"fashn_vton": fake_module}),
            patch("drapixai_ai.engines.fashn_vton.settings",
                  replace(settings, enable_lower_body=True, fashn_release_cells="tops:standard,bottoms:standard")),
            patch("drapixai_ai.engines.fashn_vton.verify_lower_body_artifacts", return_value={"identity_sha256": "unit-test"}),
            patch("drapixai_ai.engines.fashn_vton.OutputSafetyChecker") as checker,
        ):
            checker.return_value.blocked.return_value = False
            for unsupported in ("dress", "upper:dress", "lower:unknown", "one-pieces", ""):
                with self.subTest(unsupported=unsupported), self.assertRaisesRegex(ValueError, "UNSUPPORTED_GARMENT_TYPE"):
                    engine.generate(image, image, garment_type=unsupported)
            self.assertFalse(engine.loaded)
            engine.generate(image, image, garment_type="upper")
            output = engine.generate(image, image, garment_type="lower:jeans")

        self.assertTrue(engine.loaded)
        self.assertEqual(output.size, image.size)
        self.assertEqual(len(calls), 3)
        self.assertEqual(calls[1]["run"]["category"], "tops")  # type: ignore[index]
        self.assertEqual(calls[2]["run"]["category"], "bottoms")  # type: ignore[index]
        self.assertEqual(calls[1]["run"]["num_timesteps"], 50)  # type: ignore[index]
        self.assertEqual(calls[1]["run"]["guidance_scale"], 1.5)  # type: ignore[index]
        upper_identity = engine.render_identity("upper")
        self.assertEqual(upper_identity["model_adapter"], "none")
        self.assertEqual(upper_identity["model_category"], "tops")
        self.assertEqual(upper_identity["model_identity_sha256"], "unit-test")
        self.assertRegex(upper_identity["stock_profile_sha256"], r"^[0-9a-f]{64}$")
        self.assertNotEqual(
            engine.render_identity("upper", inference_steps=1)["stock_profile_sha256"],
            upper_identity["stock_profile_sha256"],
        )

    def test_fashn_parser_uses_verified_local_model_directory(self) -> None:
        class FakePipeline:
            def __init__(self, **kwargs):
                self.device = kwargs["device"]
                self._setup_hp_model()

        fake_module = types.ModuleType("fashn_vton")
        fake_module.TryOnPipeline = FakePipeline
        parser_module = types.ModuleType("fashn_human_parser")
        parser_module.FashnHumanParser = Mock()
        engine = FashnVTONEngine(weights_dir="runtime/unit-test-only-weights", device="cpu")
        with (
            patch.dict(sys.modules, {"fashn_vton": fake_module, "fashn_human_parser": parser_module}),
            patch("drapixai_ai.engines.fashn_vton.OutputSafetyChecker"),
            patch("drapixai_ai.engines.fashn_vton.verify_lower_body_artifacts", return_value={"identity_sha256": "unit-test"}) as verify,
        ):
            engine.load()
        from pathlib import Path

        verify.assert_called_once_with(Path("runtime/unit-test-only-weights"))
        parser_module.FashnHumanParser.assert_called_once_with(
            model_id=str(Path("runtime/unit-test-only-weights").resolve() / "human_parser"), device="cpu",
        )

    def test_both_roles_share_stock_weights_and_reject_other_engines(self) -> None:
        from dataclasses import replace
        from drapixai_ai.configs.settings import settings

        with patch("drapixai_ai.pipeline.tryon_pipeline.settings",
                   replace(settings, tryon_engine="fashn_vton", enable_lower_body=True, lower_body_engine="fashn")):
            pipeline = DrapixAITryOnPipeline()
            self.assertIsInstance(pipeline._engine_for("upper"), FashnVTONEngine)
            self.assertIs(pipeline._engine_for("lower:shorts"), pipeline.engine)
            with patch.object(pipeline.engine, "load") as load:
                pipeline.preload("both")
                load.assert_called_once_with()
            with self.assertRaisesRegex(ValueError, "Unsupported try-on engine"):
                pipeline._build_engine("unrecognized-engine")
        with patch("drapixai_ai.pipeline.tryon_pipeline.settings",
                   replace(settings, enable_lower_body=True, lower_body_engine="unrecognized-engine")):
            with self.assertRaisesRegex(ValueError, "Unsupported lower-body engine"):
                pipeline._engine_for("lower:shorts")

    def test_tryon_service_routes_lower_categories_to_dedicated_queue(self) -> None:
        service = TryOnService.__new__(TryOnService)
        service.upper_queue, service.lower_queue = Mock(), Mock()
        config = replace(settings, enable_lower_body=True, fashn_release_cells="tops:standard,bottoms:standard")
        with patch("drapixai_ai.services.tryon_service.settings", config), \
                patch("drapixai_ai.services.tryon_service.write_transient_bytes", return_value="ref"):
            for kind in ("upper", "lower", "lower:leggings", "bottoms"):
                job = service.enqueue_tryon("fixture", b"p", b"c", garment_type=kind, subscription_quota_reserved=True)
                queue = service.upper_queue if kind == "upper" else service.lower_queue
                self.assertIs(job, queue.enqueue.return_value)

    def test_adaptive_batch_key_separates_upper_and_lower(self) -> None:
        upper = AdaptiveBatchWorker._compatibility_key(
            {"garment_type": "upper", "quality": "standard"}
        )
        lower = AdaptiveBatchWorker._compatibility_key(
            {"garment_type": "lower:jeans", "quality": "standard"}
        )
        self.assertNotEqual(upper, lower)

    def test_upper_body_never_initializes_lower_body_pose(self) -> None:
        with patch("drapixai_ai.pipeline.tryon_pipeline.validate_lower_body_person") as validate:
            result = DrapixAITryOnPipeline._validate_lower_person(Image.new("RGB", (32, 48)), "upper")
        self.assertIsNone(result)
        validate.assert_not_called()

    def test_lower_body_validation_requires_server_enable(self) -> None:
        with (
            patch("drapixai_ai.pipeline.tryon_pipeline.settings", SimpleNamespace(enable_lower_body=False)),
            patch("drapixai_ai.pipeline.tryon_pipeline.validate_lower_body_person") as validate,
        ):
            with self.assertRaisesRegex(RuntimeError, "LOWER_BODY_NOT_ENABLED"):
                DrapixAITryOnPipeline._validate_lower_person(Image.new("RGB", (32, 48)), "lower:jeans")
        validate.assert_not_called()

    def test_single_lower_input_is_rejected_before_diffusion(self) -> None:
        pipeline = DrapixAITryOnPipeline.__new__(DrapixAITryOnPipeline)
        engine = Mock()
        image = Image.new("RGB", (32, 48))
        with (
            patch("drapixai_ai.pipeline.tryon_pipeline.settings", replace(settings, enable_lower_body=True, fashn_release_cells="bottoms:standard")),
            patch.object(pipeline, "_engine_for", return_value=engine),
            patch("drapixai_ai.pipeline.tryon_pipeline.validate_lower_body_person", return_value=LowerBodyValidation(False, "MULTI_PERSON_UNSUPPORTED")),
        ):
            with self.assertRaisesRegex(ValueError, "MULTI_PERSON_UNSUPPORTED"):
                pipeline.run_tryon_with_metadata(image, image, garment_type="lower:jeans")
        engine.generate.assert_not_called()

    def test_batched_lower_input_is_rejected_before_diffusion(self) -> None:
        pipeline = DrapixAITryOnPipeline.__new__(DrapixAITryOnPipeline)
        image = Image.new("RGB", (32, 48))
        with (
            patch("drapixai_ai.pipeline.tryon_pipeline.settings", replace(settings, enable_lower_body=True, fashn_release_cells="bottoms:standard")),
            patch.object(pipeline, "_engine_for") as build,
            patch("drapixai_ai.pipeline.tryon_pipeline.validate_lower_body_person", return_value=LowerBodyValidation(False, "CROSSED_LEGS_UNSUPPORTED")),
        ):
            with self.assertRaisesRegex(ValueError, "CROSSED_LEGS_UNSUPPORTED"):
                pipeline.run_tryon_batch_with_metadata([image], [image], garment_types=["lower:jeans"])
        build.assert_not_called()


if __name__ == "__main__":
    unittest.main()
