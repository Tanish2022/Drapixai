"""Provision the three pinned output checker files before starting the offline worker."""
import argparse
from pathlib import Path

from huggingface_hub import hf_hub_download

from drapixai_ai.services.lower_body_artifacts import sha256_file
from drapixai_ai.services.output_safety import SAFETY_FILES, SAFETY_REPO, SAFETY_REVISION, verify_output_safety


def prepare_safety(weights_dir: Path) -> None:
    root = weights_dir.resolve() / "output-safety"
    for name, digest in SAFETY_FILES.items():
        target = root / name
        if target.resolve() != target:
            raise RuntimeError(f"OUTPUT_SAFETY_UNSAFE_PATH:{name}")
        if target.is_file() and sha256_file(target) == digest:
            continue
        hf_hub_download(
            repo_id=SAFETY_REPO, filename=name, revision=SAFETY_REVISION,
            local_dir=root, force_download=target.exists(),
        )
    verify_output_safety(weights_dir)
    print(f"Verified the output safety checker at revision {SAFETY_REVISION}.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--weights-dir", required=True, type=Path)
    prepare_safety(parser.parse_args().weights_dir)


if __name__ == "__main__":
    main()
