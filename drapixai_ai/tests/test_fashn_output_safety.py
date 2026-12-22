import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from PIL import Image
from rq.job import JobStatus

from drapixai_ai.engines.base import TryOnResult
from drapixai_ai.engines.fashn_vton import FashnVTONEngine
from drapixai_ai.pipeline.tryon_pipeline import DrapixAITryOnPipeline
from drapixai_ai.services.admission_protocol import TryOnSafetyRejected, TryOnSafetyUnavailable
from drapixai_ai.services.output_safety import OutputSafetyChecker, SAFETY_FILES, verify_output_safety
from drapixai_ai.services.tryon_service import TryOnService
from drapixai_ai.worker import gpu_worker


class FashnOutputSafetyTests(unittest.TestCase):
    def test_pinned_artifacts_reject_missing_and_wrong_files(self):
        with tempfile.TemporaryDirectory() as directory:
            weights = Path(directory)
            with self.assertRaisesRegex(RuntimeError, "ARTIFACTS_MISSING"):
                verify_output_safety(weights)
            for name in SAFETY_FILES:
                path = weights / "output-safety" / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b"invalid test artifact")
            with self.assertRaisesRegex(RuntimeError, "ARTIFACT_INVALID"):
                verify_output_safety(weights)

    def test_classifier_fault_and_invalid_decisions_withhold(self):
        checker = OutputSafetyChecker.__new__(OutputSafetyChecker)
        checker.device = "cpu"
        checker.processor = Mock()
        image = Image.new("RGB", (8, 8))
        for flags in ([], [False, True], [0], ["False"], [None]):
            with self.subTest(flags=flags):
                checker.model = Mock(return_value=(None, flags))
                self.assertIsNone(checker.blocked(image))
        checker.model = Mock(side_effect=TimeoutError())
        self.assertIsNone(checker.blocked(image))

    def test_sequential_engine_batch_keeps_each_images_decision(self):
        engine = FashnVTONEngine()
        engine.loaded = True
        image = Image.new("RGB", (8, 12), "teal")
        engine.pipeline = Mock(return_value=SimpleNamespace(images=[image]))
        engine.output_safety = Mock()
        engine.output_safety.blocked.side_effect = [False, True, None]
        outputs = engine.generate_batch([image] * 3, [image] * 3, garment_types=["upper"] * 3)
        self.assertEqual(engine.last_safety_blocked_flags, [False, True, None])
        self.assertEqual(outputs[0].tobytes(), image.tobytes())
        self.assertIsNone(outputs[1].getbbox())
        self.assertIsNone(outputs[2].getbbox())

    def test_batch_with_incomplete_flag_set_withholds_every_item(self):
        pipeline = DrapixAITryOnPipeline.__new__(DrapixAITryOnPipeline)
        image = Image.new("RGB", (32, 48), "teal")
        engine = Mock(name="faulty engine")
        engine.name = "fashn_vton_1_5"
        engine.render_identity.return_value = {"model_category": "tops", "model_adapter": "none"}
        engine.generate_batch.return_value = [image, image]
        engine.last_safety_blocked_flags = [False]
        engine.last_generation_masks = []
        pipeline.engine = engine
        from drapixai_ai.quality.tryon_scorer import TryOnScorer
        pipeline.scorer = TryOnScorer()
        results = pipeline.run_tryon_batch_with_metadata([image, image], [image, image])
        for result in results:
            self.assertIn("SAFETY_CHECK_UNAVAILABLE", result.warnings)
            self.assertEqual(result.quality_score, 0)
            self.assertIsNone(result.image.getbbox())

    def test_booster_output_is_independently_screened(self):
        pipeline = DrapixAITryOnPipeline.__new__(DrapixAITryOnPipeline)
        engine = Mock()
        engine.name = "fashn_vton_1_5"
        engine.check_output_safety.return_value = True
        raw = Image.new("RGB", (16, 16), "green")
        finished = Image.new("RGB", (16, 16), "teal")
        with patch("drapixai_ai.pipeline.tryon_pipeline.settings", SimpleNamespace(fashn_enable_postprocess=True)), patch(
            "drapixai_ai.pipeline.tryon_pipeline.apply_quality_boosters", return_value=finished,
        ):
            candidate = pipeline._finish_candidate(engine, raw, raw, raw, "upper", None, False, 42)
        engine.check_output_safety.assert_called_once_with(finished)
        self.assertTrue(candidate.metadata["safety_blocked"])
        self.assertIsNone(candidate.image.getbbox())

    def test_worker_checks_final_resized_pixels_before_spooling(self):
        image = Image.new("RGB", (8, 12), "teal")
        image.putpixel((1, 2), (120, 48, 60))
        profile = {"render_profile_sha256": "stock-test", "quality": "standard", "model_adapter": "none"}
        result = TryOnResult(image, "fashn_vton_1_5", 1.0, 1, metadata={
            **profile,
            "safety_blocked": False, "postprocess_applied": False, "model_category": "tops",
        })
        checker = Mock()
        checklist = [True, None, False]
        checker.check_output_safety.side_effect = checklist
        with (
            patch.object(gpu_worker, "settings", SimpleNamespace(
                output_width=16, output_height=24, enable_final_output_upscale=True,
                output_format="png", target_tryon_ms=12000,
            )),
            patch.object(gpu_worker, "_get_pipeline") as get_pipeline,
            patch.object(gpu_worker, "_store_output_image", return_value="clean-output") as persist,
        ):
            get_pipeline.return_value._engine_for.return_value = checker
            for expected in ("blocked", "unavailable", "passed"):
                receipt = gpu_worker._serialize_result(
                    {"garment_type": "upper", "render_profile": profile}, result, total_start=time.perf_counter(), job_started_at_ms=0,
                    pipeline_ms=1, batch_size=1, memory_metrics={},
                )
                self.assertEqual(receipt["output_safety"], expected)
                checked = checker.check_output_safety.call_args.args[0]
                self.assertEqual(checked.tobytes(), image.resize((16, 24), Image.Resampling.LANCZOS).tobytes())
                if expected == "passed":
                    persist.assert_called_once_with(checked)
                else:
                    persist.assert_not_called()
                    self.assertNotIn("output_image_ref", receipt)

    def test_withheld_or_legacy_fashn_job_is_never_read_or_charged(self):
        service = TryOnService.__new__(TryOnService)
        service.limiter = Mock()
        for decision, error in ((None, TryOnSafetyUnavailable), ("unavailable", TryOnSafetyUnavailable),
                                ("blocked", TryOnSafetyRejected)):
            job = Mock()
            job.get_status.return_value = JobStatus.FINISHED
            job.args = [{"user_id": "a", "count_local_quota_on_result": True}]
            job.result = {"engine": "fashn_vton_1_5", "output_image_ref": "discard"}
            if decision:
                job.result["output_safety"] = decision
            with patch("drapixai_ai.services.tryon_service.read_transient_bytes") as read, patch.object(
                service, "_discard_spool_file",
            ) as discard, self.assertRaises(error):
                service.wait_for_result(job)
            read.assert_not_called()
            service.limiter.check_and_increment.assert_not_called()
            discard.assert_called_once_with("discard")


if __name__ == "__main__":
    unittest.main()
