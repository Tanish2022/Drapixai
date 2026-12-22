import math
import unittest
from unittest.mock import patch

from PIL import Image

from drapixai_ai.quality.tryon_scorer import (
    LOWER_BODY_CATEGORY_PROFILES,
    LOWER_BODY_WEIGHTS,
    UPPER_BODY_WEIGHTS,
    TryOnScorer,
)


class TryOnScorerWeightTests(unittest.TestCase):
    def test_every_profile_is_normalized(self):
        self.assertEqual(LOWER_BODY_WEIGHTS.keys(), LOWER_BODY_CATEGORY_PROFILES.keys())
        for profile, weights in {"upper": UPPER_BODY_WEIGHTS, **LOWER_BODY_WEIGHTS}.items():
            with self.subTest(profile=profile):
                for metric, weight in weights.items():
                    self.assertTrue(math.isfinite(weight), metric)
                    self.assertGreaterEqual(weight, 0.0, metric)
                self.assertAlmostEqual(math.fsum(weights.values()), 1.0, delta=1e-6)

    def test_upper_drift_stays_below_gate_and_coverage_still_blocks(self):
        scorer = TryOnScorer()
        image = Image.new("RGB", (128, 192), "navy")
        with patch.object(scorer, "_garment_coverage_score", return_value=1.0), \
                patch.object(scorer, "_face_similarity", return_value=0.4):
            result = scorer.score_candidate(image, image, image)
        self.assertIn("FACE_CHANGED_RISK", result.warnings)
        self.assertLess(result.score, 0.95)
        with patch.object(scorer, "_garment_coverage_score", return_value=0.5):
            result = scorer.score_candidate(image, image, image)
        expected = math.fsum(weight * result.metrics[key] for key, weight in UPPER_BODY_WEIGHTS.items())
        self.assertAlmostEqual(result.score, expected * (0.72 + 0.28 * 0.5))
        self.assertIn("GARMENT_COVERAGE_INCOMPLETE", result.warnings)

    def test_lower_profiles_use_the_weaker_leg_and_keep_warnings(self):
        scorer = TryOnScorer()
        image = Image.new("RGB", (128, 192), "navy")
        for category, weights in LOWER_BODY_WEIGHTS.items():
            with self.subTest(category=category), patch.object(scorer, "_single_leg_integrity", side_effect=[0.9, 0.4]):
                result = scorer.score_candidate(image, image, image, garment_type=f"lower:{category}")
                metrics = {**result.metrics, "leg_integrity": 0.4}
                self.assertAlmostEqual(result.score, math.fsum(w * metrics[k] for k, w in weights.items()))
                self.assertIn("RIGHT_LEG_ARTIFACT_RISK", result.warnings)
