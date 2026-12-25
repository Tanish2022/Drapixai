"""Private staged execution of the unchanged, hash-bound v3 adapter.

Only an isolated offline worker can own these stages. The caller owns the
engine lock for the entire stream. Never move the resident model or mutate
its device to do preprocessing.
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory, gettempdir
from types import SimpleNamespace

from PIL import Image

from drapixai_ai.engines import drap_vton as native
from drapixai_ai.services.fashn_package import DRAP_SUPPORT_FILES, _copy_checked, _tree
from drapixai_ai.services.output_safety import OutputSafetyChecker
from drapixai_ai.services.render_profile import OfflineDrapProfile


@dataclass(repr=False)
class Prepared:
    profile: OfflineDrapProfile
    conditions: list[dict]
    box: tuple[int, int, int, int]

    def close(self):
        self.conditions.clear()


def _cpu_checker(assets: Path):
    # Keep the same file-set and read-through verification as the pinned
    # loader. Only static checker assets ever enter this private snapshot.
    assets = assets.absolute()
    parent = Path(os.environ.get("DRAPIXAI_OFFLINE_SCRATCH") or gettempdir()).resolve(strict=True)
    if parent.is_relative_to(assets.resolve()):
        raise ValueError("MODEL_ARTIFACT_PATH_INVALID")
    with TemporaryDirectory(prefix="drap-checker-", dir=parent) as folder:
        before = _tree(assets, set(DRAP_SUPPORT_FILES))
        for name, digest in DRAP_SUPPORT_FILES.items():
            target = Path(folder) if name.startswith("output-safety/") else None
            _copy_checked(assets / name, target, name, digest, before)
        if before != _tree(assets, set(DRAP_SUPPORT_FILES)):
            raise ValueError("MODEL_PACKAGE_CHANGED")
        return OutputSafetyChecker(Path(folder), "cpu")


class DrapStages:
    def __init__(self, engine: native.OfflineDrapEngine, assets: Path):
        native._offline_only()
        if type(engine) is not native.OfflineDrapEngine:
            raise TypeError("DRAP_VERIFIED_ENGINE_REQUIRED")
        self.engine = engine
        self.lock = engine._lock
        # Verifies both ONNX sessions use only CPUExecutionProvider.
        engine.lower_body_pose_estimator()
        # Dedicated CPU checker. Keep the original CUDA checker intact for
        # the independent reference run. Never reuse its decision or image.
        self.safety = _cpu_checker(assets)

    def prepare(self, person: Image.Image, garment: Image.Image, profile: OfflineDrapProfile) -> Prepared:
        import torch

        native._offline_only()
        engine = self.engine
        if type(profile) is not OfflineDrapProfile or profile != engine.profile(
                profile.category, profile.garment_photo_type, profile.seed):
            raise ValueError("MODEL_PROFILE_MISMATCH")
        pipe = engine._pipe
        # Reuse the exact package normalization, DWPose, padding, labels and
        # crop box. Only the final transfer to CUDA is deferred.
        cpu = SimpleNamespace(device="cpu", resize=pipe.resize, pad=pipe.pad, _pose=pipe._pose)
        with torch.inference_mode(), torch.autocast("cpu", enabled=False):
            conditions, box = native._conditioning(engine._module, cpu, profile, person, garment)
            for stage in conditions:
                for key, tensor in stage.items():
                    dtype = torch.long if key == "garment_categories" else torch.bfloat16
                    if tensor.device.type != "cpu" or tensor.dtype != dtype or tensor.shape[0] != 1:
                        raise RuntimeError("MODEL_CONDITIONING_INCOMPATIBLE")
        return Prepared(profile, conditions, box)

    def denoise(self, prepared: Prepared) -> Image.Image:
        import torch

        native._offline_only()
        engine = self.engine
        pipe, profile = engine._pipe, prepared.profile
        with torch.inference_mode(), torch.autocast("cuda", enabled=False):
            native._check_loaded(torch, pipe, profile.stages, engine._module)
            if not torch.are_deterministic_algorithms_enabled():
                raise RuntimeError("DRAP_DETERMINISM_REQUIRED")
            conditions = [{k: t.to(pipe.device) for k, t in stage.items()} for stage in prepared.conditions]
            schedule = engine._module.get_rf_schedule(profile.inference_steps, mu=1.5)
            canvas = native._sample(pipe, profile, conditions, schedule)
            return native._crop_native(canvas, prepared.box, profile)

    def screen(self, image: Image.Image):
        import torch

        native._offline_only()
        with torch.inference_mode(), torch.autocast("cpu", enabled=False):
            if self.safety.device != "cpu" or self.safety.blocked(image) is not False:
                raise RuntimeError("MODEL_OUTPUT_WITHHELD")
