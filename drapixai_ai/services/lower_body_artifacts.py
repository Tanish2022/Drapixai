from __future__ import annotations

import hashlib
import json
import stat
from pathlib import Path


EXPECTED_MODEL_REVISIONS = {
    "model": ("fashn-ai/fashn-vton-1.5", "7720683168567eb5a2a4c67f15116c6e29c83ded"),
    "dwpose": ("fashn-ai/DWPose", "548b5df25b84d9f4aac0611dfa1c2a7a12f15571"),
    "human_parser": ("fashn-ai/fashn-human-parser", "1f80c34dbab321c5730dda5c3fea279fd3e97498"),
}
# LFS SHA-256 values from the three immutable Hugging Face revisions above.
# The parser configuration is a regular Git blob; its digest is of its raw bytes.
STOCK_FILES = {
    "model.safetensors": (1943668048, "d6cd38286885bc29fa487ea9383f80ffeb95862e7747c630d42c5d3c05bdd35a"),
    "dwpose/yolox_l.onnx": (216746733, "7860ae79de6c89a3c1eb72ae9a2756c0ccfbe04b7791bb5880afabd97855a411"),
    "dwpose/dw-ll_ucoco_384.onnx": (134399116, "724f4ff2439ed61afb86fb8a1951ec39c6220682803b4a8bd4f598cd913b1843"),
    "human_parser/config.json": (1654, "87bd5b66419dbfa7c02cfbeb94e292454863b1606c5df29526b19a6c1de70d9f"),
    "human_parser/model.safetensors": (256146352, "e43c8c8a9b04f28798f0a4630cf18caa2cdb27a0d454fae43a5716e6f7078244"),
}
REQUIRED_MODEL_FILES = tuple(STOCK_FILES)
FASHN_ENGINE_ALIASES = {"fashn", "fashn_vton", "fashn_vton_1_5"}


def is_fashn(engine_name: str) -> bool:
    return engine_name.strip().lower().replace("-", "_") in FASHN_ENGINE_ALIASES


class LowerBodyArtifactError(ValueError):
    pass


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def canonical_sha256(value: object) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")).hexdigest()


def stock_identity() -> dict:
    return {
        "schema_version": 1,
        **{section: {"repo_id": repo_id, "revision": revision}
           for section, (repo_id, revision) in EXPECTED_MODEL_REVISIONS.items()},
        "files": {relative: {"size": size, "sha256": digest}
                  for relative, (size, digest) in STOCK_FILES.items()},
    }


def stock_upper_profile_digest(
    config,
    model_identity_sha256: str | None = None,
    *,
    inference_steps: int | None = None,
    guidance_scale: float | None = None,
) -> str:
    """Identity shared by the private queue, loaded worker, and returned result."""
    from drapixai_ai.services.output_safety import SAFETY_REVISION

    return canonical_sha256({
        "engine": "fashn_vton_1_5",
        "category": "tops",
        "adapter": None,
        "model": model_identity_sha256 or canonical_sha256(stock_identity()),
        "output_safety": SAFETY_REVISION,
        "steps": inference_steps if inference_steps is not None else config.fashn_num_timesteps,
        "guidance": guidance_scale if guidance_scale is not None else config.fashn_guidance_scale,
        "garment_photo_type": config.fashn_garment_photo_type,
        "segmentation_free": config.fashn_segmentation_free,
        "postprocess": config.fashn_enable_postprocess,
        "garment_cache": config.garment_cache_version,
        "output": [config.output_format, config.enable_final_output_upscale, config.output_width, config.output_height],
    })


def worker_name_prefix(role: str, config, model_digest: str | None = None) -> str:
    if config.fashn_package_mode != "stock" or config.fashn_package_sha256:
        from drapixai_ai.services.render_profile import worker_profile

        if model_digest is not None and model_digest != config.fashn_package_sha256:
            raise ValueError("MODEL_WORKER_PIN_MISMATCH")
        return f"fashn-ft-{role}-{worker_profile(config)}-"
    model = model_digest or canonical_sha256(stock_identity())
    if role == "upper":
        return f"fashn-upper-{stock_upper_profile_digest(config, model)}-"
    if role == "lower":
        return f"fashn-lower-{model}-"
    if role == "both":
        return f"fashn-both-{stock_upper_profile_digest(config, model)}-{model}-"
    raise ValueError(f"Unsupported worker role: {role}")


def _regular_file(root: Path, relative: str) -> Path:
    if relative.startswith("/") or "\\" in relative or any(part in {"", ".", ".."} for part in relative.split("/")):
        raise LowerBodyArtifactError("MODEL_FILE_PATH_UNSAFE")
    path = root
    for component in relative.split("/"):
        path = path / component
        if path.is_symlink():
            raise LowerBodyArtifactError("MODEL_FILE_LINK_UNSUPPORTED")
    try:
        if root not in path.resolve().parents or not stat.S_ISREG(path.stat().st_mode):
            raise LowerBodyArtifactError("MODEL_FILE_NOT_REGULAR")
    except OSError as exc:
        raise LowerBodyArtifactError(f"MODEL_FILE_MISSING:{relative}") from exc
    return path


def read_fashn_artifacts(weights_dir: Path, *, hash_contents: bool) -> dict[str, object]:
    root = weights_dir.resolve()
    path = _regular_file(root, "model-manifest.json")
    if path.stat().st_size > 1024 * 1024:
        raise LowerBodyArtifactError("MODEL_MANIFEST_TOO_LARGE")
    try:
        manifest = json.loads(path.read_text(encoding="utf-8"))
    except (ValueError, OSError) as exc:
        raise LowerBodyArtifactError("MODEL_MANIFEST_INVALID") from exc
    if not isinstance(manifest, dict):
        raise LowerBodyArtifactError("MODEL_MANIFEST_INVALID")
    identity = stock_identity()
    for section, (repo_id, revision) in EXPECTED_MODEL_REVISIONS.items():
        record = manifest.get(section)
        if not isinstance(record, dict) or record.get("repo_id") != repo_id or record.get("revision") != revision:
            raise LowerBodyArtifactError(f"MODEL_REVISION_MISMATCH:{section}")
    files = manifest.get("files")
    if not isinstance(files, dict) or set(files) != set(STOCK_FILES):
        raise LowerBodyArtifactError("MODEL_FILE_SET_INCOMPLETE")
    for relative, (size, expected) in STOCK_FILES.items():
        if files[relative] != {"sha256": expected, "size": size}:
            raise LowerBodyArtifactError(f"MODEL_FILE_PIN_MISMATCH:{relative}")
        file_path = _regular_file(root, relative)
        if file_path.stat().st_size != size or (hash_contents and sha256_file(file_path) != expected):
            raise LowerBodyArtifactError(f"MODEL_FILE_INTEGRITY_FAILED:{relative}")
    return {**identity, "identity_sha256": canonical_sha256(identity)}


def verify_lower_body_artifacts(weights_dir: Path) -> dict[str, object]:
    """Verify all deployed bytes against the upstream pins before loading them."""
    return read_fashn_artifacts(weights_dir, hash_contents=True)
