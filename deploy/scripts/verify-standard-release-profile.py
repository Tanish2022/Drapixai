#!/usr/bin/env python3
"""Verify the immutable upper-body Standard stock FASHN v1.5 release profile."""

from __future__ import annotations

import argparse
import json
from pathlib import Path


EXPECTED = {
    "DRAPIXAI_RELEASE_PROFILE": "standard-fashn-v15-upper-v1",
    "DRAPIXAI_DEVICE": "cuda",
    "DRAPIXAI_TRYON_ENGINE": "fashn_vton",
    "DRAPIXAI_WORKER_ROLE": "upper",
    "DRAPIXAI_ENABLE_LOWER_BODY": "0",
    "DRAPIXAI_ENFORCE_UPPER_BODY": "1",
    "DRAPIXAI_FASHN_WEIGHTS_DIR": "/workspace/drapixai/models/fashn-vton-1.5",
    "U2NET_HOME": "/workspace/drapixai/models/fashn-vton-1.5/garment-preprocessing",
    "DRAPIXAI_PRELOAD_MODEL": "1",
    "DRAPIXAI_ADAPTIVE_BATCHING": "0",
    "DRAPIXAI_GPU_BATCH_MAX": "1",
    "HF_HUB_OFFLINE": "1",
    "TRANSFORMERS_OFFLINE": "1",
    "HF_HUB_DISABLE_TELEMETRY": "1",
    "DRAPIXAI_QUALITY_MODE": "standard",
    "DRAPIXAI_CANDIDATE_COUNT": "1",
    "DRAPIXAI_FASHN_NUM_TIMESTEPS": "50",
    "DRAPIXAI_FASHN_GUIDANCE_SCALE": "1.5",
    "DRAPIXAI_INFERENCE_STEPS": "50",
    "DRAPIXAI_GUIDANCE_SCALE": "1.5",
    "DRAPIXAI_FASHN_GARMENT_PHOTO_TYPE": "flat-lay",
    "DRAPIXAI_FASHN_SEGMENTATION_FREE": "1",
    "DRAPIXAI_FASHN_ENABLE_POSTPROCESS": "0",
    "DRAPIXAI_ENABLE_GARMENT_COLOR_FIX": "0",
    "DRAPIXAI_ENABLE_NATURAL_LIGHTING_FIX": "0",
    "DRAPIXAI_ENABLE_FASHION_POLISH": "0",
    "DRAPIXAI_ENABLE_REFINEMENT": "0",
    "DRAPIXAI_ENABLE_UPSCALE": "0",
    "DRAPIXAI_MIN_QUALITY_SCORE": "0.95",
    "DRAPIXAI_GARMENT_CACHE_VERSION": "fashn-v15-stock-upper-v1-1024x1365",
    "DRAPIXAI_GARMENT_TARGET_WIDTH": "1024",
    "DRAPIXAI_GARMENT_TARGET_HEIGHT": "1365",
    "DRAPIXAI_ENABLE_FINAL_OUTPUT_UPSCALE": "1",
    "DRAPIXAI_OUTPUT_WIDTH": "1024",
    "DRAPIXAI_OUTPUT_HEIGHT": "1365",
    "DRAPIXAI_OUTPUT_FORMAT": "png",
    "DRAPIXAI_TARGET_TRYON_MS": "12000"
}


def parse_env(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    for line_number, raw in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if "=" not in line:
            raise ValueError(f"{path}:{line_number}: expected KEY=VALUE")
        key, value = line.split("=", 1)
        key = key.strip()
        if not key or key in values:
            raise ValueError(f"{path}:{line_number}: invalid or duplicate key {key!r}")
        values[key] = value.strip()
    return values


def main() -> int:
    repo_root = Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--profile",
        type=Path,
        default=repo_root / "deploy" / "release" / "standard-fashn-v15-upper-v1.env",
    )
    args = parser.parse_args()

    profile = args.profile.resolve()
    values = parse_env(profile)
    mismatches = {
        key: {"expected": expected, "actual": values.get(key)}
        for key, expected in EXPECTED.items()
        if values.get(key) != expected
    }

    source_checks = {
        "api_standard_only": (
            repo_root / "drapixai_ai" / "api" / "ai_server.py",
            'if requested != "standard":',
        ),
        "pipeline_standard_only": (
            repo_root / "drapixai_ai" / "pipeline" / "tryon_pipeline.py",
            'return "standard"',
        ),
        "sdk_standard_only": (
            repo_root / "apps" / "api" / "src" / "routes" / "sdk.ts",
            "requested === 'standard'",
        ),
    }
    missing_guards = [
        name
        for name, (path, marker) in source_checks.items()
        if not path.exists() or marker not in path.read_text(encoding="utf-8")
    ]

    production_compose = (repo_root / "deploy" / "docker-compose.ai.yml").read_text(encoding="utf-8")
    if any(marker in production_compose for marker in ("ai-lower-worker:", "Dockerfile.lower-body", "build:")):
        missing_guards.append("production_compose_standard_only")

    profile_precedence_checks = {
        "production_release_profile_precedence": (
            repo_root / "deploy" / "docker-compose.ai.yml",
            "./env/ai.production.env",
            "./release/standard-fashn-v15-upper-v1.env",
        ),
        "staging_release_profile_precedence": (
            repo_root / "deploy" / "staging" / "docker-compose.ai.yml",
            "../env/ai.staging.env",
            "../release/standard-fashn-v15-upper-v1.env",
        ),
    }
    profile_precedence_failures = []
    for name, (path, environment_file, release_profile) in profile_precedence_checks.items():
        text = path.read_text(encoding="utf-8") if path.exists() else ""
        if text.find(environment_file) < 0 or text.find(release_profile) <= text.find(environment_file):
            profile_precedence_failures.append(name)

    report = {
        "profile": str(profile),
        "expected_values": len(EXPECTED),
        "mismatches": mismatches,
        "missing_source_guards": missing_guards,
        "profile_precedence_failures": profile_precedence_failures,
        "passed": not mismatches and not missing_guards and not profile_precedence_failures,
    }
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
