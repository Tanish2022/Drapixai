from __future__ import annotations

import unittest
from dataclasses import replace
from unittest.mock import patch

from PIL import Image, ImageDraw

from drapixai_ai.postprocess import quality_boosters


class UpperPostprocessingTests(unittest.TestCase):
    def test_upper_background_protection_reduces_a_garment_colored_cast(self) -> None:
        person = Image.new("RGB", (96, 128), "white")
        garment = Image.new("RGBA", person.size, (255, 255, 255, 0))
        ImageDraw.Draw(garment).rectangle((24, 24, 72, 100), fill=(50, 80, 200, 255))
        generated = Image.new("RGB", person.size, (50, 80, 200))

        settings = replace(
            quality_boosters.settings,
            enable_garment_color_fix=False,
            enable_natural_lighting_fix=False,
            enable_fashion_polish=False,
            enable_person_context_restore=False,
            enable_refinement=False,
            enable_upscale=False,
        )
        with patch.object(quality_boosters, "settings", settings):
            polished = quality_boosters.apply_quality_boosters(
                generated, person=person, garment=garment, garment_type="upper",
            )

        self.assertGreater(polished.getpixel((0, 0))[0], generated.getpixel((0, 0))[0])
        self.assertEqual(polished.getpixel((48, 64)), generated.getpixel((48, 64)))
