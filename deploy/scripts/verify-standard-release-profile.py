#!/usr/bin/env python3
"""Verify the immutable upper-body Standard stock FASHN v1.5 release profile."""

from __future__ import annotations

import argparse
import ast
import json
import os
import re
import sys
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch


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


def check_render_policy(root: Path, values: dict[str, str]) -> list[str]:
    """Exercise the real offline router. Never initialize an engine or read a checkpoint."""
    sys.path.insert(0, str(root))
    with patch.dict(os.environ, {k: v for k, v in values.items() if k.startswith("DRAPIXAI_")}, clear=True):
        from drapixai_ai.configs.settings import settings
        from drapixai_ai.services.render_profile import render_profile, release_cells

    failures = []
    try:
        default = render_profile(settings)
        if (release_cells(settings) != {"tops:standard"} or default.quality != "standard"
                or default != render_profile(settings, "tops", "standard")
                or (default.native_width, default.native_height) != (576, 864)):
            failures.append("stock_standard_default")
    except ValueError:
        failures.append("stock_standard_default")

    pinned = replace(settings, fashn_package_mode="finetuned", fashn_package_sha256="a" * 64,
                     fashn_release_cells="tops:hd")
    for name, config, quality in (
        ("stock_hd", settings, "hd"),
        ("unknown_quality", settings, "original"),
        ("stock_cell_override", replace(settings, fashn_release_cells="tops:hd"), "hd"),
        ("stock_package_override", pinned, "hd"),
        ("unpinned_hd", replace(pinned, release_profile="", fashn_package_sha256=""), "hd"),
        ("unapproved_hd", replace(pinned, release_profile="", fashn_release_cells="tops:standard"), "hd"),
    ):
        try:
            render_profile(config, "tops", quality)
        except ValueError:
            continue
        failures.append(name)

    # A synthetic profile probes geometry only. Package verification still gates dispatch.
    hd = render_profile(replace(pinned, release_profile=""), "tops", "hd")
    if (hd.quality, hd.native_width, hd.native_height, hd.output) != ("hd", 864, 1296, "png:native"):
        failures.append("native_hd_only")
    return failures


def check_quality_wiring(root: Path) -> list[str]:
    """Check that request boundaries still delegate to the tested policy."""
    def functions(path):
        tree = ast.parse((root / path).read_text(encoding="utf-8"))
        return {node.name: node for node in ast.walk(tree)
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))}

    def forwards(fn, target, index, argument):
        return fn is not None and any(
            isinstance(call, ast.Call) and isinstance(call.func, ast.Name) and call.func.id == target
            and len(call.args) > index and ast.unparse(call.args[index]) == argument for call in ast.walk(fn))

    api = functions("drapixai_ai/api/ai_server.py")
    pipeline = functions("drapixai_ai/pipeline/tryon_pipeline.py")
    failures = []
    if not (forwards(api.get("_quality_mode"), "normalize_quality", 0, "value")
            and forwards(api.get("_request_profile"), "render_profile", 2, "quality")
            and all(forwards(api.get(name), "_quality_mode", 0, arg)
                    and forwards(api.get(name), "_request_profile", 3, "quality_mode")
                    for name, arg in (("tryon", "quality"), ("tryon_base64", "payload.quality")))):
        failures.append("api_quality_routing")
    if not (forwards(pipeline.get("_normalize_quality"), "normalize_quality", 0, "quality")
            and forwards(pipeline.get("run_tryon_with_metadata"), "render_profile", 2, "quality_mode")
            and forwards(pipeline.get("run_tryon_batch_with_metadata"), "render_profile", 2, "mode")):
        failures.append("pipeline_quality_routing")

    # Stock presentation resizing must never be applied to a native tuned result.
    worker = functions("drapixai_ai/worker/gpu_worker.py").get("_serialize_result")
    if worker is None or not any(
        isinstance(branch, ast.If)
        and ast.unparse(branch.test) == "result.metadata.get('model_adapter') == 'finetuned'"
        and [ast.unparse(stmt) for stmt in branch.body] == ["output_image = result.image"]
        for branch in worker.body
    ):
        failures.append("native_worker_output")

    # Exercise the TS policy separately in test:billing-security. Here enforce its
    # use before reservation, again at dispatch, and at the response boundary.
    sdk = (root / "apps/api/src/routes/sdk.ts").read_text(encoding="utf-8")
    plans = (root / "apps/api/src/lib/plans.ts").read_text(encoding="utf-8")
    guards = {
        "sdk_quality_admission": (sdk, "const selectedQuality = inferenceQuality(req.body.quality, "
                                 "metered ? 'standard' : plan.quality, garmentType); "
                                 "if (!selectedQuality) { return res.status(400)"),
        "sdk_quality_dispatch": (sdk, "if (!inferenceQuality(payload.quality, admission.plan.quality, "
                                "payload.garment_type)) throw new TryOnAuthorizationChanged"),
        "sdk_quality_receipt": (sdk, "const returnedQuality = aiResponse.headers.get('x-drapixai-quality-mode'); "
                               "if (!contentType || !modelReceipt || returnedQuality !== selectedQuality)"),
        "quality_entitlement": (plans, "return value === entitlement && releasedQuality(value, family) "
                                "? entitlement : null;"),
        "approved_hd_package": (plans, "return scope.stage === 'public' && typeof digest === 'string' "
                                "&& /^[a-f0-9]{64}$/.test(digest) "
                                "&& digest === process.env.DRAPIXAI_APPROVED_HD_PACKAGE_SHA256;"),
    }
    for name, (source, code) in guards.items():
        active = re.sub(r"/\*.*?\*/|^[ \t]*//[^\n]*", "", source, flags=re.DOTALL | re.MULTILINE)
        pattern = r"\s*".join(re.escape(token) for token in code.split())
        if not re.search(r"^[ \t]*" + pattern, active, re.MULTILINE):
            failures.append(name)
    return failures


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

    missing_guards = check_quality_wiring(repo_root) + check_render_policy(repo_root, values)

    drap = parse_env(repo_root / "deploy/release/drap-vton-standard-v3.env")
    template = parse_env(repo_root / "deploy/env/ai.production.example")
    pinned = {
        "RELEASE_PROFILE": "drap-vton-standard-v3", "TRYON_ENGINE": "drap_vton",
        "DRAP_PACKAGE_SHA256": "2e9ad8a6cafe2d55b6776700caa881bdd339cadccf116a4147a1c35635129913",
        "DRAP_PACKAGE_DIR": "/srv/drapixai/releases/DRAP-VTON-STANDARD",
        "DRAP_SUPPORT_DIR": "/srv/drapixai/releases/DRAP-VTON-SUPPORT",
        "ENABLE_HD": "0", "ENABLE_LOWER_BODY": "0", "ENFORCE_UPPER_BODY": "1",
        "QUALITY_MODE": "standard", "PRECISION": "bf16", "INFERENCE_STEPS": "30",
        "GUIDANCE_SCALE": "1.5", "OUTPUT_WIDTH": "576", "OUTPUT_HEIGHT": "864",
        "GPU_BATCH_MAX": "1", "ADAPTIVE_BATCHING": "0", "ENABLE_FINAL_OUTPUT_UPSCALE": "0",
        "POWER_LIMIT_W": "600", "IDLE_LIMIT_C": "70", "ABORT_C": "88", "HARD_LIMIT_C": "90",
        "THERMAL_GUARD_POLL_SECONDS": "5", "THERMAL_GUARD_TRIP_SECONDS": "15",
    }
    if (any(drap.get("DRAPIXAI_" + k) != v for k, v in pinned.items())
            or any(template.get(k) != v for k, v in drap.items())
            or any(k.startswith("DRAPIXAI_FASHN_") for k in drap.keys() | template.keys())):
        missing_guards.append("production_drap_standard_pins")
    production_compose = (repo_root / "deploy" / "docker-compose.ai.yml").read_text(encoding="utf-8")
    if any(marker in production_compose for marker in ("ai-lower-worker:", "Dockerfile.lower-body", "build:")):
        missing_guards.append("production_compose_standard_only")

    profile_precedence_checks = {
        "production_release_profile_precedence": (
            repo_root / "deploy" / "docker-compose.ai.yml",
            "./env/ai.production.env",
            "./release/drap-vton-standard-v3.env",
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
