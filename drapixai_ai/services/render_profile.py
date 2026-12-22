"""One routing and render identity contract for ingress, workers and receipts."""
from __future__ import annotations

from dataclasses import asdict, dataclass, replace
from math import isfinite
from pathlib import Path

from drapixai_ai.services.fashn_package import NATIVE_SIZE, fine_tuned, release_cells, verify_package
from drapixai_ai.services.lower_body_artifacts import canonical_sha256, stock_identity, stock_upper_profile_digest

BOTTOMS = {"jeans", "pants", "trousers", "shorts", "skirt", "leggings", "joggers"}


def category_for(value: str | None, config) -> str:
    name = "upper" if value is None else value.strip().lower().replace("_", "-")
    if name in {"tops", "upper", "upper-body"}:
        return "tops"
    if name in {"one-piece", "one-piece:dress"}:
        return "one-piece"
    family, sep, item = name.partition(":")
    allowed = BOTTOMS.intersection(config.lower_body_allowed_categories.split(","))
    if name in allowed or (family in {"lower", "lower-body", "bottoms"} and (not sep or item in allowed)):
        return "bottoms"
    raise ValueError("FASHN_VTON_UNSUPPORTED_GARMENT_TYPE")


def normalize_quality(value: str | None) -> str:
    quality = "standard" if value is None else value.strip().lower()
    if quality not in NATIVE_SIZE:
        raise ValueError("INVALID_QUALITY")
    return quality


@dataclass(frozen=True)
class RenderProfile:
    package_digest: str
    category: str
    quality: str
    garment_photo_type: str
    native_width: int
    native_height: int
    seed: int
    inference_steps: int
    guidance_scale: float
    segmentation_free: bool
    postprocess: bool
    cache_version: str
    output: str

    def metadata(self) -> dict:
        return {**asdict(self), "render_profile_sha256": canonical_sha256(asdict(self))}

    def stock_digest(self, config) -> str:
        return stock_upper_profile_digest(
            replace(config, fashn_garment_photo_type=self.garment_photo_type), self.package_digest,
            inference_steps=self.inference_steps, guidance_scale=self.guidance_scale,
        )


def render_profile(config, garment_type=None, quality=None, garment_photo_type=None, *,
                   seed=None, inference_steps=None, guidance_scale=None, model_digest=None) -> RenderProfile:
    category = category_for(garment_type, config)
    quality = normalize_quality(quality)
    photo = config.fashn_garment_photo_type if garment_photo_type is None else garment_photo_type
    if photo not in ("flat-lay", "model"):
        raise ValueError("INVALID_GARMENT_PHOTO_TYPE")
    if f"{category}:{quality}" not in release_cells(config):
        raise ValueError("MODEL_CELL_DISABLED")
    if fine_tuned(config):
        digest = config.fashn_package_sha256
        if model_digest is not None and model_digest != digest:
            raise ValueError("MODEL_PACKAGE_CHANGED")
        output = "native"
    else:
        digest = model_digest or canonical_sha256(stock_identity())
        output = f"{config.output_width}x{config.output_height}" if config.enable_final_output_upscale else "native"
    steps = config.fashn_num_timesteps if inference_steps is None else inference_steps
    guidance = config.fashn_guidance_scale if guidance_scale is None else guidance_scale
    seed = 42 if seed is None else seed
    if (type(seed) is not int or not 0 <= seed < 2**32 or type(steps) is not int or steps <= 0
            or type(guidance) not in (int, float) or not isfinite(guidance)):
        raise ValueError("INVALID_RENDER_PARAMETERS")
    return RenderProfile(
        digest, category, quality, photo, *NATIVE_SIZE[quality], seed, steps, float(guidance),
        config.fashn_segmentation_free, config.fashn_enable_postprocess,
        config.lower_body_cache_version if category == "bottoms" else config.garment_cache_version,
        f"{config.output_format}:{output}",
    )


def dispatch_profile(config, garment_type, quality, photo, steps=None, guidance=None) -> dict:
    profile = render_profile(config, garment_type, quality, photo, inference_steps=steps, guidance_scale=guidance)
    if fine_tuned(config):
        verify_package(Path(config.fashn_weights_dir), config)
    metadata = profile.metadata()
    metadata["model_adapter"] = "finetuned" if fine_tuned(config) else "none"
    if profile.category == "tops" and not fine_tuned(config):
        metadata["stock_profile_sha256"] = profile.stock_digest(config)
    return metadata


def worker_profile(config) -> str:
    return canonical_sha256([
        render_profile(config, *cell.split(":")).metadata() for cell in sorted(release_cells(config))
    ])
