"""GPU qualification only. No factory registration, queue, storage or storefront imports.

Use one isolated Linux process per quality. Install the reviewed matching 1.0.0
wheel without bytecode in the immutable worker image. Never install an export
at runtime, import from a weights directory or use these receipts for billing.

Run Python with -I -B in a fresh worker, DRAPIXAI_ENV=offline-evaluation.
Pass the original export root and a separate read-only directory with only
garment-preprocessing/ and output-safety/. The private scratch
volume needs space for the verified weights and support files during loading.
"""
from __future__ import annotations

import hashlib
import importlib
import importlib.util
import io
import os
from pathlib import Path
import sys
import sysconfig
from threading import Lock

from PIL import Image, ImageOps

from drapixai_ai.services.fashn_package import (
    _read_pinned, _tree, check_runtime, drap_load_snapshot, drap_manifest,
)
from drapixai_ai.services.lower_body_artifacts import canonical_sha256
from drapixai_ai.services.output_safety import OutputSafetyChecker
from drapixai_ai.services.render_profile import OfflineDrapProfile, offline_drap_profile


def _offline_only():
    if (sys.platform != "linux" or os.environ.get("DRAPIXAI_ENV") != "offline-evaluation"
            or os.environ.get("NODE_ENV", "test") != "test"
            or os.environ.get("DRAPIXAI_TRYON_INTAKE_ENABLED", "0") != "0"):
        raise RuntimeError("DRAP_OFFLINE_ONLY")


def _wheel(quality, files, roots):
    """Only the immutable environment's wheel is executable. Bind every module to the inventory."""
    name = "drap_vton_" + quality
    location = Path(sysconfig.get_path("purelib")) / name
    if any(location.resolve().is_relative_to(p.resolve()) for p in roots):
        raise RuntimeError("MODEL_WHEEL_LOCATION_INVALID")
    expected = {k.removeprefix(name + "/"): v for k, v in files.items()
                if k.startswith(name + "/") and k.endswith(".py")}
    spec = importlib.util.find_spec(name)
    if (not sys.flags.isolated or not sys.dont_write_bytecode or sys.pycache_prefix or not expected or not spec
            or spec.origin != str(location / "__init__.py")
            or any(k == name or k.startswith(name + ".") for k in sys.modules)):
        raise RuntimeError("MODEL_WHEEL_LOCATION_INVALID")
    before = _tree(location, set(expected))
    for relative, record in expected.items():
        path = location / relative
        _read_pinned(path, record["sha256"], expected=before[path], size=record["bytes"])
    module = importlib.import_module(name + ".infer")
    if _tree(location, set(expected)) != before:
        raise RuntimeError("MODEL_PACKAGE_CHANGED")
    return module


def _require_bf16(torch, device, dtype):
    if device.type != "cuda" or dtype != torch.bfloat16 or not torch.cuda.is_bf16_supported(including_emulation=False):
        raise RuntimeError("MODEL_PRECISION_INCOMPATIBLE")


def _check_loaded(torch, pipe, stages, module):
    _require_bf16(torch, pipe.device, pipe.dtype)
    models = [pipe.native]
    if len(stages) == 2:
        if pipe.hd is pipe.native or module._scale_positions not in pipe.hd.pe_embedder._forward_pre_hooks.values():
            raise RuntimeError("MODEL_HD_POSITION_MISMATCH")
        models.append(pipe.hd)
    for model, stage in zip(models, stages, strict=True):
        if (model is None or model.training or model.patch_size != 12
                or model.input_shape != (stage.height, stage.width)):
            raise RuntimeError("MODEL_PATCH_GRID_INCOMPATIBLE")
        if any(p.device.type != "cuda" or p.dtype != torch.bfloat16 or p.requires_grad
               for p in model.parameters()):
            raise RuntimeError("MODEL_PRECISION_INCOMPATIBLE")


def _conditioning(module, pipe, profile, person, garment):
    """Match the pinned export's resize, DWPose and inverse crop geometry."""
    import numpy as np
    import torch
    from torch.nn import functional as F

    low, high = {}, {}
    for key, image in (("ca_images", person), ("garment_images", garment)):
        original = ImageOps.exif_transpose(image).convert("RGB")
        small = np.asarray(pipe.resize(original, allow_upsampling=False))
        wearer = key == "ca_images"
        low[key] = module._tensor(pipe.pad(small))
        pose = "person_poses" if wearer else "garment_poses"
        visible = wearer or profile.garment_photo_type == "model"
        low[pose] = module._tensor(pipe._pose(small) if visible else np.zeros((864, 576), dtype=np.uint8))
        fitted = ImageOps.contain(original, (864, 1296), Image.Resampling.LANCZOS)
        w, h = fitted.size
        left, top = (864 - w) // 2, (1296 - h) // 2
        if wearer:
            box = (left, top, left + w, top + h)
            if profile.quality == "standard":
                box = tuple(round(k / 1.5) for k in box)
        if profile.quality == "hd":
            canvas = Image.new("RGB", (864, 1296))
            canvas.paste(fitted, (left, top))
            high[key] = module._tensor(np.asarray(canvas))
            high[pose] = F.interpolate(low[pose][None], size=(1296, 864), mode="nearest")[0]

    label = "one-pieces" if profile.category == "one-piece" else profile.category
    conditions = []
    for stage, inputs in zip(profile.stages, (low, high)):
        if any(tuple(t.shape[-2:]) != (stage.height, stage.width) for t in inputs.values()):
            raise RuntimeError("MODEL_CONDITIONING_SIZE_MISMATCH")
        kwargs = {k: t[None].to(pipe.device, torch.bfloat16) for k, t in inputs.items()}
        kwargs["garment_categories"] = torch.tensor([module.LABELS[label]], device=pipe.device)
        conditions.append(kwargs)
    return conditions, box


def _sample(pipe, profile, conditions, times):
    """Euler flow with one HD handoff, before the final two native HD updates."""
    import torch
    from torch.nn import functional as F

    if len(times) != profile.inference_steps + 1 or len(conditions) != len(profile.stages):
        raise RuntimeError("MODEL_SCHEDULE_MISMATCH")
    first = profile.stages[0]
    generator = torch.Generator(device=pipe.device).manual_seed(profile.seed)
    x = torch.randn((1, 3, first.height, first.width), device=pipe.device,
                    dtype=torch.bfloat16, generator=generator)
    model, kwargs = pipe.native, conditions[0]
    for i, (a, b) in enumerate(zip(times, times[1:])):
        t = torch.full((1,), a, device=pipe.device, dtype=torch.bfloat16)
        if i < profile.inference_steps - 1:
            pair = model.forward_for_cfg(x, t, **kwargs)
            v = pair["v_u"] + profile.guidance_scale * (pair["v_c"] - pair["v_u"])
        else:
            v = model(x, t, **kwargs)["x"]
        if v.dtype != torch.bfloat16 or x.dtype != torch.bfloat16:
            raise RuntimeError("MODEL_PRECISION_INCOMPATIBLE")
        if v.shape != x.shape:
            raise RuntimeError("MODEL_NATIVE_OUTPUT_MISMATCH")
        if profile.quality == "hd" and i + 1 == first.steps:
            if not torch.isfinite(v).all() or not torch.isfinite(x).all():
                raise RuntimeError("MODEL_NONFINITE")
            # Deliberate FP32 handoff arithmetic, as in the reference sampler.
            # Neither denoiser ever runs in FP32. The HD wheel constructor
            # installs the XY / 1.5 RoPE hook and its pinned model uses the
            # length-dependent SDPA gain at 7,776 and 15,552 tokens.
            clean = F.interpolate(x.float() + (1 - a) * v.float(),
                                  size=(profile.native_height, profile.native_width),
                                  mode="bicubic", align_corners=False)
            noise = torch.randn(clean.shape, device=pipe.device, dtype=torch.float32,
                                generator=generator.manual_seed(profile.transition_seed))
            x = torch.lerp(noise, clean, b).to(torch.bfloat16)
            model, kwargs = pipe.hd, conditions[1]
        else:
            x = x + (b - a) * v
    return x


def _crop_native(canvas, box, profile):
    import torch

    if canvas.dtype != torch.bfloat16:
        raise RuntimeError("MODEL_PRECISION_INCOMPATIBLE")
    if tuple(canvas.shape) != (1, 3, profile.native_height, profile.native_width):
        raise RuntimeError("MODEL_NATIVE_OUTPUT_MISMATCH")
    if not torch.isfinite(canvas).all():
        raise RuntimeError("MODEL_NONFINITE")
    left, top, right, bottom = box
    if not (0 <= left < right <= profile.native_width and 0 <= top < bottom <= profile.native_height):
        raise RuntimeError("MODEL_INVALID_CROP")
    pixels = ((canvas[0].float().clamp(-1, 1) + 1) * 0.5).permute(1, 2, 0)
    return Image.fromarray((pixels * 255).byte().cpu().numpy()).crop(box)


class OfflineDrapEngine:
    """Isolated batch-one evaluator. No fallback to the stock or CPU engine."""

    def __init__(self, root: Path, assets: Path, quality: str):
        _offline_only()
        manifest = drap_manifest(quality)
        check_runtime(drap_quality=quality)
        import torch
        from safetensors import safe_open

        if torch.cuda.is_initialized() or not torch.cuda.is_available():
            raise RuntimeError("MODEL_FRESH_CUDA_PROCESS_REQUIRED")
        os.environ["CUBLAS_WORKSPACE_CONFIG"] = ":4096:8"
        _require_bf16(torch, torch.device("cuda"), torch.bfloat16)
        with drap_load_snapshot(root, assets, manifest) as (data, verified, files):
            module = _wheel(quality, files, (root, assets))
            for stage in verified["stages"]:
                with safe_open(data / stage["filename"], framework="pt", device="cpu") as checkpoint:
                    if len(checkpoint.keys()) != 366 or any(
                            checkpoint.get_slice(k).get_dtype() != "BF16" for k in checkpoint.keys()):
                        raise RuntimeError("MODEL_PRECISION_INCOMPATIBLE")
            pipe = module.TryOn(weights=data, device="cuda", compile_model=False, pose_device="cpu",
                                deterministic=True)
            self._digest = canonical_sha256(verified)
            self._quality = quality
            self._module, self._pipe = module, pipe
            _check_loaded(torch, pipe, self.profile("tops", "flat-lay").stages, module)
            self._safety = OutputSafetyChecker(data, "cuda")
        self._lock = Lock()

    def lower_body_pose_estimator(self):
        """Reuse verified CPU sessions and the same lock as inference, never the stock loader."""
        _offline_only()
        from drapixai_ai.services.lower_body_pose import SessionPoseEstimator

        pose = self._pipe.pose.pose_estimation
        sessions = (pose.session_det, pose.session_pose)
        if any(session.get_providers() != ["CPUExecutionProvider"] for session in sessions):
            raise RuntimeError("MODEL_POSE_PROVIDER_INVALID")
        wholebody = sys.modules[f"drap_vton_{self._quality}.pose.wholebody"]
        return SessionPoseEstimator(sessions, wholebody.inference_detector, wholebody.inference_pose, self._lock)

    def profile(self, category: str, photo: str, seed: int = 42) -> OfflineDrapProfile:
        return offline_drap_profile(self._digest, self._quality, category, photo, seed=seed)

    def generate(self, person: Image.Image, garment: Image.Image, profile: OfflineDrapProfile) -> tuple[bytes, dict]:
        _offline_only()
        import torch

        if type(profile) is not OfflineDrapProfile or profile != self.profile(
                profile.category, profile.garment_photo_type, profile.seed):
            raise ValueError("MODEL_PROFILE_MISMATCH")
        with self._lock, torch.inference_mode(), torch.autocast("cuda", enabled=False):
            _check_loaded(torch, self._pipe, profile.stages, self._module)
            conditions, box = _conditioning(self._module, self._pipe, profile, person, garment)
            times = self._module.get_rf_schedule(profile.inference_steps, mu=1.5)
            image = _crop_native(_sample(self._pipe, profile, conditions, times), box, profile)
            if self._safety.blocked(image) is not False:
                raise RuntimeError("MODEL_OUTPUT_WITHHELD")
            output = io.BytesIO()
            image.save(output, "PNG")
            encoded = output.getvalue()
            return encoded, profile.delivery_receipt(hashlib.sha256(encoded).hexdigest())
