"""Record the exact stock FASHN build inputs used by the isolated image review."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOCKERFILE = "drapixai_ai/docker/Dockerfile.fashn-stock"
DEPENDENCIES = ("requirements.fashn-stock.txt", "requirements.lower-body-models.txt")


def build_inputs(repo: Path) -> dict[str, str]:
    recipe = repo / DOCKERFILE
    source = recipe.read_text(encoding="utf-8")
    paths = [recipe, Path(str(recipe) + ".dockerignore")]
    for requirement in DEPENDENCIES:
        relative = Path("drapixai_ai") / requirement
        if relative.as_posix() not in source or f"-r /tmp/{requirement}" not in source:
            raise ValueError(f"Missing stock dependency input: {relative}")
        paths.append(repo / relative)
    return {path.relative_to(repo).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest() for path in paths}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", required=True, type=Path)
    args = parser.parse_args()
    allowed = (ROOT / "runtime/security-candidate").resolve()
    output = args.output_dir.resolve()
    if output == allowed or not output.is_relative_to(allowed):
        parser.error("Output must be a subdirectory of runtime/security-candidate")
    record = {"model": "fashn_vton_1_5", "build_inputs_sha256": build_inputs(ROOT)}
    output.mkdir(parents=True, exist_ok=True)
    (output / "dockerfile.json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
