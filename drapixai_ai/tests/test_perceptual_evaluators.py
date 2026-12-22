import math
import time
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

import numpy as np
from PIL import Image

from drapixai_ai.engines.base import TryOnCandidate, TryOnResult
from drapixai_ai.quality.tryon_scorer import LOWER_BODY_WEIGHTS, UPPER_BODY_WEIGHTS, TryOnScore, TryOnScorer
from drapixai_ai.worker import gpu_worker


class PerceptualTests(unittest.TestCase):
    def setUp(self):
        self.image = Image.new("RGB", (32, 48), "navy")
        self.baseline = TryOnScore(0.98, ["FACE_CHANGED_RISK"], {"face_preservation": 0.4})

    def test_disabled_or_passing_checks_preserve_weights_and_blocking_warnings(self):
        checks = [SimpleNamespace(name=name, minimum=0.8, evaluate=Mock(return_value=np.float32(0.9)))
                  for name in ("arcface", "siglip", "dinov2")]
        for enabled in ([], checks):
            scorer = TryOnScorer(enabled)
            with patch.object(scorer, "_baseline", return_value=self.baseline):
                self.assertEqual(scorer.score_candidate(*[self.image] * 3), self.baseline)
            for weights in [UPPER_BODY_WEIGHTS, *LOWER_BODY_WEIGHTS.values()]:
                self.assertAlmostEqual(math.fsum(weights.values()), 1, delta=1e-6)
                self.assertTrue(all(math.isfinite(w) and w >= 0 for w in weights.values()))
        for check in checks:
            check.evaluate.assert_called_once()

    def test_malformed_missing_or_failed_metrics_are_withheld_without_embedding_leaks(self):
        marker = "private-vector-marker"
        for value in (None, float("nan"), float("inf"), -0.2, 1.1, True, {marker: [1]}, np.ones(4),
                      RuntimeError(marker), 0.79):
            with self.subTest(kind=type(value).__name__):
                evaluate = Mock(side_effect=value) if isinstance(value, Exception) else Mock(return_value=value)
                scorer = TryOnScorer([SimpleNamespace(name="arcface", minimum=0.8, evaluate=evaluate)])
                with patch.object(scorer, "_baseline", return_value=self.baseline), self.assertNoLogs(level="DEBUG"):
                    best, scores, warnings = scorer.choose_best(self.image, self.image, [
                        TryOnCandidate(self.image, metadata={"safety_blocked": False})])
                self.assertEqual(scores, [0])
                self.assertIn("FACE_CHANGED_RISK", warnings)
                self.assertTrue(best.metadata["perceptual_blocked"])
                self.assertIsNone(best.image.getbbox())
                self.assertNotIn(marker, repr((best, scores, warnings)))
                self.assertEqual(set(best.metadata), {"safety_blocked", "perceptual_blocked"})
                with patch.object(gpu_worker, "_store_output_image") as store:
                    receipt = gpu_worker._serialize_result({}, TryOnResult(
                        self.image, "fashn_vton_1_5", 1, 1, warnings=warnings, metadata=best.metadata),
                        total_start=time.perf_counter(), job_started_at_ms=0, pipeline_ms=1, batch_size=1, memory_metrics={})
                    self.assertNotIn("output_image_ref", receipt)
                    store.assert_not_called()

    def test_safety_veto_precedes_optional_evaluators(self):
        check = SimpleNamespace(name="siglip", minimum=0.9, evaluate=Mock(return_value=1.0))
        scorer = TryOnScorer([check])
        _, scores, warnings = scorer.choose_best(self.image, self.image, [
            TryOnCandidate(self.image, metadata={"safety_blocked": True})])
        self.assertEqual(scores, [0])
        self.assertIn("SAFETY_CHECK_BLOCKED", warnings)
        check.evaluate.assert_not_called()

    def test_uncalibrated_or_duplicate_evaluators_rejected(self):
        for minimum in (None, 0, -1, float("nan"), 1.01):
            with self.assertRaises(ValueError):
                TryOnScorer([SimpleNamespace(name="dinov2", minimum=minimum)])
        with self.assertRaises(ValueError):
            TryOnScorer([SimpleNamespace(name="dinov2", minimum=0.8)] * 2)
