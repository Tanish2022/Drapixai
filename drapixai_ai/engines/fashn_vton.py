from __future__ import annotations

from typing import Any
from pathlib import Path

from PIL import Image

from drapixai_ai.configs.settings import settings
from drapixai_ai.engines.base import TryOnEngine
from drapixai_ai.services.lower_body_artifacts import EXPECTED_MODEL_REVISIONS, verify_lower_body_artifacts
from drapixai_ai.services.fashn_package import check_runtime, fine_tuned, release_cells, verify_package
from drapixai_ai.services.render_profile import category_for, render_profile
from drapixai_ai.services.output_safety import OutputSafetyChecker


def _native_grid(pipeline, width: int, height: int) -> None:
    """The pinned MMDiT builds both RoPE grids from the actual embedded tensors on every forward."""
    from fashn_vton.preprocessing import AspectPreserveResize, ResizePad

    model = pipeline.tryon_model
    if model.patch_size != 12 or width % model.patch_size or height % model.patch_size:
        raise RuntimeError("MODEL_PATCH_GRID_INCOMPATIBLE")
    grid = (height // model.patch_size, width // model.patch_size)
    model.input_shape = (height, width)
    for embedder in (model.x_embedder, model.garment_embedder):
        if embedder.patch_size != (model.patch_size, model.patch_size):
            raise RuntimeError("MODEL_PATCH_GRID_INCOMPATIBLE")
        embedder.img_size = model.input_shape
        embedder.grid_size = grid
        embedder.num_patches = grid[0] * grid[1]
    pipeline.pre_resize = AspectPreserveResize(target_size=(height, height), mode="fit", backend="pil")
    pipeline.resize_pad_fn = ResizePad((width, height), backend="opencv")


class FashnVTONEngine(TryOnEngine):
    """Stock or release-pinned full-checkpoint FASHN v1.5 inference."""

    name = "fashn_vton_1_5"

    def __init__(self, *, weights_dir: str | None = None, device: str | None = None) -> None:
        self.weights_dir = weights_dir or settings.fashn_weights_dir
        self.device = device or settings.device
        self.pipeline: Any | None = None
        self.loaded = False
        self.last_generation_mask: Image.Image | None = None
        self.last_generation_masks: list[Image.Image | None] = []
        self.output_safety: OutputSafetyChecker | None = None
        self.last_safety_blocked: bool | None = None
        self.last_safety_blocked_flags: list[bool | None] = []
        self.model_identity: dict[str, object] | None = None

    def load(self) -> None:
        tuned = fine_tuned(settings)
        release_cells(settings)
        if tuned:
            identity = verify_package(Path(self.weights_dir), settings)
            check_runtime()
            if not self.device.startswith("cuda"):
                raise RuntimeError("MODEL_CUDA_REQUIRED")
        if self.loaded:
            if tuned != bool(self.model_identity and "package_id" in self.model_identity) or (
                    tuned and self.model_identity != identity):
                raise RuntimeError("MODEL_PACKAGE_CHANGED")
            return
        try:
            from fashn_vton import TryOnPipeline
        except ImportError as exc:
            raise RuntimeError(
                "FASHN_VTON_NOT_INSTALLED: install the pinned FASHN worker environment"
            ) from exc

        if not tuned:
            identity = verify_lower_body_artifacts(Path(self.weights_dir))
        parser_directory = str(Path(self.weights_dir).resolve() / "human_parser")

        class PinnedParserPipeline(TryOnPipeline):
            def _sample(self, **kwargs):
                if tuned and any(tuple(kwargs[key].shape[-2:]) != self.tryon_model.input_shape
                                 for key in ("ca_images", "garment_images", "person_poses", "garment_poses")):
                    raise RuntimeError("MODEL_CONDITIONING_SIZE_MISMATCH")
                images = super()._sample(**kwargs)
                if tuned:
                    # Inspect pixels before upstream unpads the original aspect ratio.
                    if len(images) != 1 or images[0].size != self.tryon_model.input_shape[::-1]:
                        raise RuntimeError("MODEL_NATIVE_OUTPUT_MISMATCH")
                    self.sampled_size = images[0].size
                return images

            def _setup_hp_model(self) -> None:
                from fashn_human_parser import FashnHumanParser

                self.hp_model = FashnHumanParser(model_id=parser_directory, device=str(self.device))

        self.output_safety = OutputSafetyChecker(Path(self.weights_dir), self.device)
        self.pipeline = PinnedParserPipeline(
            weights_dir=self.weights_dir,
            device=self.device,
        )
        if tuned:
            import torch
            if self.pipeline.inference_dtype != torch.bfloat16 or self.pipeline.device.type != "cuda":
                raise RuntimeError("MODEL_PRECISION_INCOMPATIBLE")
            if verify_package(Path(self.weights_dir), settings) != identity:
                raise RuntimeError("MODEL_PACKAGE_CHANGED")
        self.model_identity = identity
        self.loaded = True

    @staticmethod
    def _category(garment_type: str | None) -> str:
        return category_for(garment_type, settings)

    def render_identity(
        self, garment_type: str | None, *, inference_steps: int | None = None, guidance_scale: float | None = None,
        quality: str | None = None, garment_photo_type: str | None = None, seed: int | None = None,
    ) -> dict:
        if not self.loaded or not self.model_identity:
            raise RuntimeError("FASHN_VTON_PIPELINE_NOT_LOADED")
        model_digest = self.model_identity["identity_sha256"]
        profile = render_profile(settings, garment_type, quality, garment_photo_type, seed=seed,
                                 inference_steps=inference_steps, guidance_scale=guidance_scale, model_digest=model_digest)
        tuned = fine_tuned(settings)
        metadata = {
            **profile.metadata(),
            "model_revision": EXPECTED_MODEL_REVISIONS["model"][1],
            "model_identity_sha256": model_digest,
            "model_category": profile.category,
            "model_adapter": "finetuned" if tuned else "none",
        }
        if tuned:
            metadata["package_id"] = self.model_identity["package_id"]
        elif profile.category == "tops":
            metadata["stock_profile_sha256"] = profile.stock_digest(settings)
        return metadata

    def generate(
        self,
        person: Image.Image,
        garment: Image.Image,
        mask: Image.Image | None = None,
        *,
        inference_steps: int | None = None,
        guidance_scale: float | None = None,
        seed: int | None = None,
        garment_type: str | None = None,
        quality: str | None = None,
        garment_photo_type: str | None = None,
    ) -> Image.Image:
        profile = render_profile(settings, garment_type, quality, garment_photo_type, seed=seed,
                                 inference_steps=inference_steps, guidance_scale=guidance_scale)
        self.load()
        if self.pipeline is None:
            raise RuntimeError("FASHN_VTON_PIPELINE_NOT_LOADED")

        tuned = fine_tuned(settings)
        if tuned:
            _native_grid(self.pipeline, profile.native_width, profile.native_height)
            self.pipeline.sampled_size = None
        result = self.pipeline(
            person_image=person.convert("RGB"),
            garment_image=garment.convert("RGB"),
            category="one-pieces" if profile.category == "one-piece" else profile.category,
            garment_photo_type=profile.garment_photo_type,
            num_samples=1,
            num_timesteps=profile.inference_steps,
            guidance_scale=profile.guidance_scale,
            seed=profile.seed,
            segmentation_free=settings.fashn_segmentation_free,
        )
        if not result.images:
            raise RuntimeError("FASHN_VTON_EMPTY_OUTPUT")
        if tuned and self.pipeline.sampled_size != (profile.native_width, profile.native_height):
            raise RuntimeError("MODEL_NATIVE_OUTPUT_MISMATCH")

        self.last_generation_mask = mask
        image = result.images[0].convert("RGB")
        self.last_safety_blocked = self.check_output_safety(image)
        return image if self.last_safety_blocked is False else Image.new("RGB", image.size)

    def check_output_safety(self, image: Image.Image) -> bool | None:
        return self.output_safety.blocked(image) if self.output_safety is not None else None
