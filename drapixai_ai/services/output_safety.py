"""Offline output screening using the pinned Stable Diffusion safety checker."""
from __future__ import annotations

from pathlib import Path

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from PIL import Image

from drapixai_ai.services.lower_body_artifacts import sha256_file
from drapixai_ai.services.logger import get_logger


SAFETY_REPO = "stable-diffusion-v1-5/stable-diffusion-inpainting"
SAFETY_REVISION = "8a4288a76071f7280aedbdb3253bdb9e9d5d84bb"
SAFETY_FILES = {
    "feature_extractor/preprocessor_config.json": "2a1da83b5e1032aaeef397552ddb408dca0d8cd1dc58f61bf6abf38d6f33a0a2",
    "safety_checker/config.json": "d69bd41b02b5e8f4d3b148871ce03b1eaf108467ee3c505fe67b5b814ca3109e",
    "safety_checker/model.fp16.safetensors": "08902f19b1cfebd7c989f152fc0507bef6898c706a91d666509383122324b511",
}
logger = get_logger(__name__)


def output_safety_artifacts_present(weights_dir: Path) -> bool:
    root = weights_dir.resolve() / "output-safety"
    for name in SAFETY_FILES:
        path = root / name
        if path.resolve() != path or not path.is_file() or path.stat().st_size == 0:
            return False
    return True


def verify_output_safety(weights_dir: Path) -> Path:
    root = weights_dir / "output-safety"
    if not output_safety_artifacts_present(weights_dir):
        raise RuntimeError("OUTPUT_SAFETY_ARTIFACTS_MISSING")
    for name, expected in SAFETY_FILES.items():
        if sha256_file(root / name) != expected:
            raise RuntimeError(f"OUTPUT_SAFETY_ARTIFACT_INVALID:{name}")
    return root


class OutputSafetyChecker:
    def __init__(self, weights_dir: Path, device: str) -> None:
        root = verify_output_safety(weights_dir)
        import torch
        from diffusers.pipelines.stable_diffusion.safety_checker import StableDiffusionSafetyChecker
        from transformers import CLIPConfig, CLIPImageProcessor

        config = CLIPConfig.from_json_file(str(root / "safety_checker/config.json"))
        self.processor = CLIPImageProcessor.from_json_file(str(root / "feature_extractor/preprocessor_config.json"))
        self.device = device
        self.model = StableDiffusionSafetyChecker.from_pretrained(
            str(root / "safety_checker/model.fp16.safetensors"), config=config,
            local_files_only=True, use_safetensors=True, torch_dtype=torch.float32,
        ).to(device).eval()

    def blocked(self, image: Image.Image) -> bool | None:
        """Return the decision for these pixels. None withholds an unavailable decision."""
        import numpy as np
        import torch

        try:
            rgb = image.convert("RGB")
            with torch.inference_mode():
                inputs = self.processor(images=rgb, return_tensors="pt").pixel_values.to(self.device)
                _, flags = self.model(clip_input=inputs, images=np.array(rgb)[None, ...])
            if isinstance(flags, (list, tuple)) and len(flags) == 1 and type(flags[0]) is bool:
                return flags[0]
        except Exception:
            logger.warning("output_safety_checker_unavailable")
        return None
