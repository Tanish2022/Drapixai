from __future__ import annotations

import io
import time
from dataclasses import asdict
from typing import Iterable, List, Sequence

from PIL import Image

from drapixai_ai.configs.settings import settings
from drapixai_ai.engines.base import TryOnCandidate, TryOnEngine, TryOnResult
from drapixai_ai.postprocess.quality_boosters import apply_quality_boosters
from drapixai_ai.preprocess.garment_analyzer import analyze_garment
from drapixai_ai.preprocess.person_analyzer import analyze_person
from drapixai_ai.quality.tryon_scorer import TryOnScorer
from drapixai_ai.services.lower_body_artifacts import is_fashn
from drapixai_ai.services.render_profile import normalize_quality, render_profile
from drapixai_ai.services.lower_body_validator import LowerBodyValidation, validate_lower_body_person


class DrapixAITryOnPipeline:
    @staticmethod
    def offline_drap(engine, assets):
        """Private evaluator only. Never register this with the stock engine factory."""
        from drapixai_ai.pipeline.drap_overlap import OfflineDrapPipeline

        return OfflineDrapPipeline(engine, assets)

    def __init__(self, *, scorer: TryOnScorer | None = None) -> None:
        self.engine = self._build_engine(settings.tryon_engine)
        self.scorer = scorer if scorer is not None else TryOnScorer()

    @staticmethod
    def _to_pil(image_bytes: bytes) -> Image.Image:
        img = Image.open(io.BytesIO(image_bytes)).convert("RGB")
        return img

    @staticmethod
    def _build_engine(engine_name: str) -> TryOnEngine:
        if is_fashn(engine_name):
            from drapixai_ai.engines.fashn_vton import FashnVTONEngine

            return FashnVTONEngine()
        raise ValueError(f"Unsupported try-on engine: {engine_name}")

    def _engine_for(self, garment_type: str | None) -> TryOnEngine:
        family, _category = self._parse_garment_type(garment_type)
        if family != "lower":
            return self.engine
        if not settings.enable_lower_body:
            raise RuntimeError("LOWER_BODY_NOT_ENABLED")

        if not is_fashn(settings.lower_body_engine):
            raise ValueError(f"Unsupported lower-body engine: {settings.lower_body_engine}")
        return self.engine

    def preload(self, role: str | None = None) -> None:
        normalized = (role or "upper").strip().lower()
        if normalized in {"lower", "both"}:
            self._engine_for("lower:pants").load()
        elif normalized == "upper":
            self.engine.load()
        else:
            raise ValueError(f"Unsupported worker role: {role}")

    def run_tryon(
        self,
        person: Image.Image,
        cloth: Image.Image,
        inference_steps: int | None = None,
        guidance_scale: float | None = None,
        garment_type: str | None = None,
        quality: str | None = None,
        seed: int | None = None,
        garment_photo_type: str | None = None,
    ) -> Image.Image:
        return self.run_tryon_with_metadata(
            person,
            cloth,
            inference_steps=inference_steps,
            guidance_scale=guidance_scale,
            garment_type=garment_type,
            quality=quality,
            garment_photo_type=garment_photo_type,
            seed=seed,
        ).image

    @staticmethod
    def _normalize_quality(quality: str | None) -> str:
        return normalize_quality(quality)

    @staticmethod
    def _parse_garment_type(value: str | None) -> tuple[str, str | None]:
        normalized = (value or "upper").strip().lower().replace("-", "_")
        category = None
        if ":" in normalized:
            garment_type, category = normalized.split(":", 1)
        else:
            garment_type = normalized
            if garment_type in {"jeans", "pants", "trousers", "shorts", "skirt", "leggings", "joggers"}:
                category = garment_type
                garment_type = "lower"
        if garment_type in {"lower_body", "bottoms"}:
            garment_type = "lower"
        if garment_type in {"upper_body", "tops"}:
            garment_type = "upper"
        if garment_type == "one_piece":
            garment_type = "one-piece"
        return garment_type, category or None

    @staticmethod
    def _condition_garment(image: Image.Image, quality: str) -> Image.Image:
        max_edge = max(1296 if quality == "hd" else 1024, settings.garment_condition_max_edge)
        if max(image.size) <= max_edge:
            return image
        conditioned = image.copy()
        conditioned.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)
        return conditioned

    @staticmethod
    def _validate_lower_person(person: Image.Image, garment_type: str | None) -> LowerBodyValidation | None:
        family, _ = DrapixAITryOnPipeline._parse_garment_type(garment_type)
        if family not in {"lower", "one-piece"}:
            return None
        if family == "lower" and not settings.enable_lower_body:
            raise RuntimeError("LOWER_BODY_NOT_ENABLED")
        validation = validate_lower_body_person(person)
        if not validation.ok:
            raise ValueError(f"LOWER_BODY_INVALID:{validation.reason}")
        return validation

    def _review_garment(
        self, garment_type: str | None, score: float | None, warnings: Iterable[str]
    ) -> tuple[dict[str, str | None], list[str]]:
        """Apply the same review policy to individual and batched images."""
        normalized_garment_type, category = self._parse_garment_type(garment_type)
        profile = "lower_body_v1" if normalized_garment_type == "lower" else "upper_body_standard"
        review_warnings = set(warnings)
        if normalized_garment_type == "one-piece":
            profile = "one_piece_review"
            review_warnings.add("ONE_PIECE_REVIEW_REQUIRED")
        if normalized_garment_type == "lower":
            review_warnings.add("LOWER_BODY_V1_REVIEW_REQUIRED")
            if category:
                profile = f"lower_body_v1_{category}"
                review_warnings.add(f"LOWER_BODY_PROFILE:{category.upper()}")
        if (score or 0.0) < settings.min_quality_score:
            review_warnings.add("QUALITY_SCORE_BELOW_THRESHOLD")
        return {
            "quality_profile": profile,
            "garment_type": normalized_garment_type,
            "garment_category": category,
        }, sorted(review_warnings)

    def _finish_candidate(
        self, engine: TryOnEngine, image: Image.Image, person: Image.Image, cloth: Image.Image,
        garment_type: str | None, mask: Image.Image | None, blocked: bool | None, seed: int | None,
    ) -> TryOnCandidate:
        applied = blocked is False and settings.fashn_enable_postprocess
        if applied:
            image = apply_quality_boosters(image, person=person, garment=cloth, garment_type=garment_type, tryon_mask=mask)
            blocked = engine.check_output_safety(image)
        withheld = blocked is not False
        warnings = []
        if withheld:
            warnings.append("SAFETY_CHECK_BLOCKED" if blocked is True else "SAFETY_CHECK_UNAVAILABLE")
            image = Image.new("RGB", image.size)
        return TryOnCandidate(
            image=image, seed=seed, warnings=warnings,
            metadata={"safety_blocked": withheld, "postprocess_applied": applied},
        )

    def run_tryon_with_metadata(
        self,
        person: Image.Image,
        cloth: Image.Image,
        inference_steps: int | None = None,
        guidance_scale: float | None = None,
        garment_type: str | None = None,
        quality: str | None = None,
        seed: int | None = None,
        garment_photo_type: str | None = None,
    ) -> TryOnResult:
        pipeline_start = time.perf_counter()
        timings: dict[str, int | list[int]] = {}
        quality_mode = self._normalize_quality(quality)
        profile = render_profile(settings, garment_type, quality_mode, garment_photo_type, seed=seed,
                                 inference_steps=inference_steps, guidance_scale=guidance_scale)
        seed = profile.seed
        condition_cloth = self._condition_garment(cloth, quality_mode)
        active_engine = self._engine_for(garment_type)
        analysis_start = time.perf_counter()
        lower_validation = self._validate_lower_person(person, garment_type)
        person_analysis = analyze_person(person)
        garment_analysis = analyze_garment(condition_cloth)
        timings["analysis_ms"] = int((time.perf_counter() - analysis_start) * 1000)
        input_warnings = [*person_analysis.validation_warnings, *garment_analysis.warnings]

        # Standard renders one candidate. Timing arrays retain one entry per candidate.
        generate_start = time.perf_counter()
        image = active_engine.generate(
            person,
            condition_cloth,
            inference_steps=inference_steps,
            guidance_scale=guidance_scale,
            seed=seed,
            garment_type=garment_type,
            quality=quality_mode,
            garment_photo_type=profile.garment_photo_type,
        )
        timings["candidate_generate_ms"] = [int((time.perf_counter() - generate_start) * 1000)]
        postprocess_start = time.perf_counter()
        candidate = self._finish_candidate(
            active_engine, image, person, condition_cloth, garment_type,
            getattr(active_engine, "last_generation_mask", None), getattr(active_engine, "last_safety_blocked", None), seed,
        )
        timings["candidate_postprocess_ms"] = [int((time.perf_counter() - postprocess_start) * 1000)]
        scoring_start = time.perf_counter()
        best, candidate_scores, warnings = (
            self.scorer.choose_best(person, condition_cloth, [candidate], garment_type=garment_type)
        )
        timings["scoring_ms"] = int((time.perf_counter() - scoring_start) * 1000)
        timings["pipeline_total_ms"] = int((time.perf_counter() - pipeline_start) * 1000)
        review_metadata, warnings = self._review_garment(
            garment_type, best.score, [*warnings, *input_warnings]
        )

        return TryOnResult(
            image=best.image,
            engine=active_engine.name,
            quality_score=float(best.score or 0.0),
            candidate_count=1,
            candidate_scores=candidate_scores,
            warnings=warnings,
            metadata={
                **active_engine.render_identity(garment_type, inference_steps=inference_steps, guidance_scale=guidance_scale,
                                                quality=quality_mode, garment_photo_type=profile.garment_photo_type, seed=seed),
                **({"lower_body_person_validation": asdict(lower_validation)} if lower_validation else {}),
                "selected_seed": best.seed,
                "quality_mode": quality_mode,
                **review_metadata,
                "person_width": person_analysis.width,
                "person_height": person_analysis.height,
                "garment_width": cloth.width,
                "garment_height": cloth.height,
                "garment_condition_width": garment_analysis.width,
                "garment_condition_height": garment_analysis.height,
                "garment_foreground_ratio": garment_analysis.foreground_ratio,
                "garment_bbox_ratio": garment_analysis.bbox_ratio,
                "garment_background_ratio": garment_analysis.background_ratio,
                "garment_dominant_color": garment_analysis.dominant_color,
                "timings": timings,
                **best.metadata,
            },
        )

    def run_tryon_batch(self, persons: Iterable[Image.Image], cloths: Iterable[Image.Image]) -> List[Image.Image]:
        return [
            result.image
            for result in self.run_tryon_batch_with_metadata(
                list(persons),
                list(cloths),
            )
        ]

    def run_tryon_batch_with_metadata(
        self,
        persons: Sequence[Image.Image],
        cloths: Sequence[Image.Image],
        *,
        inference_steps: int | None = None,
        guidance_scale: float | None = None,
        garment_types: Sequence[str | None] | None = None,
        qualities: Sequence[str | None] | None = None,
        garment_photo_types: Sequence[str | None] | None = None,
    ) -> list[TryOnResult]:
        batch_start = time.perf_counter()
        count = len(persons)
        if count == 0:
            return []
        if len(cloths) != count:
            raise ValueError("BATCH_INPUT_LENGTH_MISMATCH")
        batch_types = list(garment_types) if garment_types is not None else [None] * count
        batch_qualities = list(qualities) if qualities is not None else [None] * count
        photos = list(garment_photo_types) if garment_photo_types is not None else [None] * count
        if len(batch_types) != count or len(batch_qualities) != count or len(photos) != count:
            raise ValueError("BATCH_INPUT_LENGTH_MISMATCH")

        profiles = [render_profile(settings, kind, mode, photo, inference_steps=inference_steps, guidance_scale=guidance_scale)
                    for kind, mode, photo in zip(batch_types, batch_qualities, photos)]
        conditioned_cloths = [self._condition_garment(cloth, p.quality) for cloth, p in zip(cloths, profiles)]
        person_analyses = []
        garment_analyses = []
        input_warnings: list[list[str]] = []
        analysis_ms: list[int] = []
        lower_validations = []
        for person, cloth, garment_type in zip(persons, conditioned_cloths, batch_types):
            analysis_start = time.perf_counter()
            lower_validations.append(self._validate_lower_person(person, garment_type))
            person_analysis = analyze_person(person)
            garment_analysis = analyze_garment(cloth)
            person_analyses.append(person_analysis)
            garment_analyses.append(garment_analysis)
            input_warnings.append([*person_analysis.validation_warnings, *garment_analysis.warnings])
            analysis_ms.append(int((time.perf_counter() - analysis_start) * 1000))

        generate_start = time.perf_counter()
        # Each sample uses the verified engine and retains its own safety flag.
        for garment_type in batch_types:
            self._engine_for(garment_type)
        images = self.engine.generate_batch(
            persons, conditioned_cloths, inference_steps=inference_steps,
            guidance_scale=guidance_scale, seeds=[p.seed for p in profiles], garment_types=batch_types,
            qualities=[p.quality for p in profiles], garment_photo_types=[p.garment_photo_type for p in profiles],
        )
        flags = getattr(self.engine, "last_safety_blocked_flags", None)
        safety_flags = list(flags) if isinstance(flags, (list, tuple)) else []
        generation_masks = list(getattr(self.engine, "last_generation_masks", [None] * count))
        batch_generate_ms = int((time.perf_counter() - generate_start) * 1000)
        if len(images) != count:
            raise RuntimeError("BATCH_OUTPUT_LENGTH_MISMATCH")

        if len(safety_flags) != count:
            safety_flags = [None] * count
        if len(generation_masks) != count:
            generation_masks = [None] * count

        results: list[TryOnResult] = []
        for index, (
            person,
            original_cloth,
            conditioned_cloth,
            image,
            garment_type,
            quality,
            person_analysis,
            garment_analysis,
        ) in enumerate(
            zip(
                persons,
                cloths,
                conditioned_cloths,
                images,
                batch_types,
                batch_qualities,
                person_analyses,
                garment_analyses,
            )
        ):
            postprocess_start = time.perf_counter()
            candidate = self._finish_candidate(
                self.engine, image, person, conditioned_cloth, garment_type,
                generation_masks[index], safety_flags[index], profiles[index].seed,
            )
            postprocess_ms = int((time.perf_counter() - postprocess_start) * 1000)

            scoring_start = time.perf_counter()
            best, candidate_scores, warnings = self.scorer.choose_best(
                person,
                conditioned_cloth,
                [candidate],
                garment_type=garment_type,
            )
            scoring_ms = int((time.perf_counter() - scoring_start) * 1000)
            review_metadata, warnings = self._review_garment(
                garment_type, best.score, [*warnings, *input_warnings[index]]
            )

            timings: dict[str, int | list[int]] = {
                "analysis_ms": analysis_ms[index],
                "candidate_generate_ms": [batch_generate_ms],
                "batch_generate_ms": batch_generate_ms,
                "candidate_postprocess_ms": [postprocess_ms],
                "scoring_ms": scoring_ms,
                "pipeline_total_ms": int(
                    (time.perf_counter() - batch_start) * 1000
                ),
            }
            results.append(
                TryOnResult(
                    image=best.image,
                    engine=self.engine.name,
                    quality_score=float(best.score or 0.0),
                    candidate_count=1,
                    candidate_scores=candidate_scores,
                    warnings=warnings,
                    metadata={
                        **self.engine.render_identity(garment_type, inference_steps=inference_steps, guidance_scale=guidance_scale,
                                                      quality=quality, garment_photo_type=photos[index], seed=profiles[index].seed),
                        **({"lower_body_person_validation": asdict(lower_validations[index])} if lower_validations[index] else {}),
                        "selected_seed": best.seed,
                        "quality_mode": self._normalize_quality(quality),
                        **review_metadata,
                        "person_width": person_analysis.width,
                        "person_height": person_analysis.height,
                        "garment_width": original_cloth.width,
                        "garment_height": original_cloth.height,
                        "garment_condition_width": garment_analysis.width,
                        "garment_condition_height": garment_analysis.height,
                        "garment_foreground_ratio": garment_analysis.foreground_ratio,
                        "garment_bbox_ratio": garment_analysis.bbox_ratio,
                        "garment_background_ratio": garment_analysis.background_ratio,
                        "garment_dominant_color": garment_analysis.dominant_color,
                        "batch_size": count,
                        "batch_index": index,
                        "true_gpu_batch": False,
                        "timings": timings,
                        **best.metadata,
                    },
                )
            )
        return results
