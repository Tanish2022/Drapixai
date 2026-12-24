"""One routing and render identity contract for ingress, workers and receipts."""
from __future__ import annotations

from dataclasses import asdict, dataclass, replace
from math import isfinite
from pathlib import Path

from drapixai_ai.services.fashn_package import (
    CATEGORIES, DRAP_STAGES, NATIVE_SIZE, DrapStage, drap_manifest, fine_tuned, release_cells, verify_package,
)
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


@dataclass(frozen=True)
class OfflineDrapProfile(RenderProfile):
    stages: tuple[DrapStage, ...]
    transition_seed: int | None
    model_adapter: str = "drap-v3-offline"

    def metadata(self) -> dict:
        # JSON-native lists survive transport without tuple/list mismatches.
        fields = {**asdict(self), "stages": [asdict(s) for s in self.stages]}
        return {**fields, "render_profile_sha256": canonical_sha256(fields)}

    def delivery_receipt(self, output_sha256: str) -> dict:
        """Offline provenance only. Never issue a merchant acknowledgement or debit."""
        from drapixai_ai.services.fashn_package import SHA

        if not SHA.fullmatch(output_sha256):
            raise ValueError("INVALID_OUTPUT_DIGEST")
        return {**self.metadata(), "output_sha256": output_sha256, "billable": False}


def offline_drap_profile(package_digest: str, quality: str, category: str, garment_photo_type: str,
                         *, seed: int = 42, inference_steps: int | None = None) -> OfflineDrapProfile:
    """Separate from dispatch_profile. Never inherit the stock 50-step default."""
    manifest = drap_manifest(quality)
    if canonical_sha256(manifest) != package_digest:
        raise ValueError("MODEL_PACKAGE_CHANGED")
    if category not in CATEGORIES or garment_photo_type not in ("model", "flat-lay"):
        raise ValueError("INVALID_DRAP_CONDITIONING")
    stages = DRAP_STAGES[quality]
    total = sum(s.steps for s in stages)
    if (type(seed) is not int or not 0 <= seed < 2**32
            or (inference_steps is not None and (type(inference_steps) is not int or inference_steps != total))):
        raise ValueError("INVALID_RENDER_PARAMETERS")
    identity = canonical_sha256([package_digest, quality, category, garment_photo_type, seed])
    return OfflineDrapProfile(
        package_digest, category, quality, garment_photo_type, *NATIVE_SIZE[quality], seed, total,
        manifest["schedule"]["guidance"], True, False, f"drap-v3-{identity}", "png:native",
        stages, seed + 1 if quality == "hd" else None,
    )
