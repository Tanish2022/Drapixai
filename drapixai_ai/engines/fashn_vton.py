from __future__ import annotations

from typing import Any
from pathlib import Path

from PIL import Image

from drapixai_ai.configs.settings import settings
from drapixai_ai.engines.base import TryOnEngine
from drapixai_ai.services.lower_body_artifacts import EXPECTED_MODEL_REVISIONS, stock_upper_profile_digest, verify_lower_body_artifacts
from drapixai_ai.services.output_safety import OutputSafetyChecker


class FashnVTONEngine(TryOnEngine):
    """Stock FASHN v1.5 inference on the approved garment families."""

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
        if self.loaded:
            return
        try:
            from fashn_vton import TryOnPipeline
        except ImportError as exc:
            raise RuntimeError(
                "FASHN_VTON_NOT_INSTALLED: install the pinned FASHN worker environment"
            ) from exc

        identity = verify_lower_body_artifacts(Path(self.weights_dir))
        parser_directory = str(Path(self.weights_dir).resolve() / "human_parser")

        class PinnedParserPipeline(TryOnPipeline):
            def _setup_hp_model(self) -> None:
                from fashn_human_parser import FashnHumanParser

                self.hp_model = FashnHumanParser(model_id=parser_directory, device=str(self.device))

        self.output_safety = OutputSafetyChecker(Path(self.weights_dir), self.device)
        self.pipeline = PinnedParserPipeline(
            weights_dir=self.weights_dir,
            device=self.device,
        )
        self.model_identity = identity
        self.loaded = True

    @staticmethod
    def _category(garment_type: str | None) -> str:
        normalized = ("upper" if garment_type is None else garment_type).strip().lower().replace("-", "_")
        if normalized in {"upper", "upper_body"}:
            return "tops"
        family, separator, category = normalized.partition(":")
        allowed_bottoms = {item.strip() for item in settings.lower_body_allowed_categories.split(",")}
        if family in {"lower", "lower_body"} and (not separator or category in allowed_bottoms):
            return "bottoms"
        if not separator and family and family in allowed_bottoms:
            return "bottoms"
        raise ValueError("FASHN_VTON_UNSUPPORTED_GARMENT_TYPE")

    def render_identity(
        self, garment_type: str | None, *, inference_steps: int | None = None, guidance_scale: float | None = None
    ) -> dict:
        if not self.loaded or not self.model_identity:
            raise RuntimeError("FASHN_VTON_PIPELINE_NOT_LOADED")
        category = self._category(garment_type)
        model_digest = self.model_identity["identity_sha256"]
        metadata = {
            "model_revision": EXPECTED_MODEL_REVISIONS["model"][1],
            "model_identity_sha256": model_digest,
            "model_category": category,
            "model_adapter": "none",
        }
        if category == "tops":
            metadata["stock_profile_sha256"] = stock_upper_profile_digest(
                settings, model_digest, inference_steps=inference_steps, guidance_scale=guidance_scale
            )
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
    ) -> Image.Image:
        category = self._category(garment_type)
        self.load()
        if self.pipeline is None:
            raise RuntimeError("FASHN_VTON_PIPELINE_NOT_LOADED")

        result = self.pipeline(
            person_image=person.convert("RGB"),
            garment_image=garment.convert("RGB"),
            category=category,
            garment_photo_type=settings.fashn_garment_photo_type,
            num_samples=1,
            num_timesteps=inference_steps if inference_steps is not None else settings.fashn_num_timesteps,
            guidance_scale=(
                guidance_scale
                if guidance_scale is not None
                else settings.fashn_guidance_scale
            ),
            seed=42 if seed is None else seed,
            segmentation_free=settings.fashn_segmentation_free,
        )
        if not result.images:
            raise RuntimeError("FASHN_VTON_EMPTY_OUTPUT")

        self.last_generation_mask = mask
        image = result.images[0].convert("RGB")
        self.last_safety_blocked = self.check_output_safety(image)
        return image if self.last_safety_blocked is False else Image.new("RGB", image.size)

    def check_output_safety(self, image: Image.Image) -> bool | None:
        return self.output_safety.blocked(image) if self.output_safety is not None else None
