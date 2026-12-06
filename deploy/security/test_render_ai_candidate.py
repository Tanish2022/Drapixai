"""The security candidate uses the serving recipe, context filter and stock dependencies."""
from __future__ import annotations

import hashlib
from pathlib import Path
import tempfile
import unittest

from render_ai_candidate import build_inputs, DEPENDENCIES, DOCKERFILE, ROOT


class CandidateInputsTests(unittest.TestCase):
    def test_attests_serving_inputs(self):
        inputs = build_inputs(ROOT)
        expected = [DOCKERFILE, DOCKERFILE + ".dockerignore", *("drapixai_ai/" + name for name in DEPENDENCIES)]
        self.assertEqual(set(inputs), set(expected))
        for relative in expected:
            self.assertEqual(inputs[relative], hashlib.sha256((ROOT / relative).read_bytes()).hexdigest())

    def test_rejects_recipe_that_omits_model_dependencies(self):
        with tempfile.TemporaryDirectory() as path:
            repo = Path(path)
            recipe = repo / DOCKERFILE
            recipe.parent.mkdir(parents=True)
            recipe.write_text("FROM scratch", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "Missing stock dependency input"):
                build_inputs(repo)


if __name__ == "__main__":
    unittest.main()
