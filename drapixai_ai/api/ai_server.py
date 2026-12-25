from __future__ import annotations

import asyncio
import base64
import hmac
import io
import json
import os
import re
import time
import uuid
from pathlib import Path
from typing import Optional
from redis.exceptions import RedisError

from fastapi import FastAPI, File, Form, HTTPException, UploadFile, Request, Header
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from PIL import Image
from rq import Worker

from drapixai_ai.api.monitoring import router as monitoring_router
from drapixai_ai.configs.settings import settings
from drapixai_ai.queue.redis_queue import get_redis
from drapixai_ai.services.garment_cache import GarmentCache, GarmentCacheHit, LegacyCacheReviewRequired
from drapixai_ai.services.garment_preprocessor import (
    GarmentPreprocessOptions,
    GarmentValidationError,
    preprocess_garment,
)
from drapixai_ai.services.garment_rules import DRESS_RULE, is_upper_garment_category, resolve_garment_rule
from drapixai_ai.services.ai_ingress import normalize_request_id, read_limited_chunks
from drapixai_ai.services.logger import get_logger
from drapixai_ai.services.lower_body_artifacts import is_fashn, read_fashn_artifacts, stock_upper_profile_digest, worker_name_prefix
from drapixai_ai.services.fashn_package import check_runtime, fine_tuned, release_cells, verify_package
from drapixai_ai.services.render_profile import BOTTOMS, normalize_quality, render_profile
from drapixai_ai.services.lower_body_validator import validate_lower_body_person
from drapixai_ai.services.tryon_service import TryOnService
from drapixai_ai.services.admission_protocol import (
    TRYON_PATHS,
    AdmissionProtocolMiddleware,
    TryOnLimitExceeded,
    TryOnPreDispatchFailure,
    TryOnSafetyRejected,
    TryOnSafetyUnavailable,
    TryOnTerminalFailure,
)
from drapixai_ai.services.transient_spool import run_transient_cleanup_loop
from drapixai_ai.services.upper_body_validator import is_upper_body

Image.MAX_IMAGE_PIXELS = settings.request_max_pixels

app = FastAPI(title="DrapixAI", version="1.0.0")
app.include_router(monitoring_router)
service = TryOnService()
garment_cache = GarmentCache()
logger = get_logger("drapixai_ai.api")
cache_purge_task: asyncio.Task | None = None
spool_cleanup_task: asyncio.Task | None = None

_UPLOAD_READ_CHUNK_BYTES = 1024 * 1024


async def _purge_expired_garment_cache_loop() -> None:
    interval_seconds = max(300, settings.garment_cache_purge_interval_seconds)
    while True:
        try:
            result = await asyncio.to_thread(garment_cache.purge_expired, settings.garment_cache_purge_limit)
            logger.info("garment_cache_purge_complete", extra=result)
        except Exception as exc:
            logger.error("garment_cache_purge_failed", extra={"error": str(exc)})
        await asyncio.sleep(interval_seconds)


@app.on_event("startup")
async def start_garment_cache_purge() -> None:
    global cache_purge_task
    cache_purge_task = asyncio.create_task(_purge_expired_garment_cache_loop())


@app.on_event("shutdown")
async def stop_garment_cache_purge() -> None:
    global cache_purge_task
    if cache_purge_task:
        cache_purge_task.cancel()
        try:
            await cache_purge_task
        except asyncio.CancelledError:
            pass
        cache_purge_task = None


@app.on_event("startup")
async def start_transient_spool_cleanup() -> None:
    global spool_cleanup_task
    spool_cleanup_task = asyncio.create_task(run_transient_cleanup_loop())


@app.on_event("shutdown")
async def stop_transient_spool_cleanup() -> None:
    global spool_cleanup_task
    if spool_cleanup_task:
        spool_cleanup_task.cancel()
        try:
            await spool_cleanup_task
        except asyncio.CancelledError:
            pass
        spool_cleanup_task = None


@app.exception_handler(RequestValidationError)
async def sanitized_validation_error(_request: Request, exc: RequestValidationError):
    errors = []
    for error in exc.errors():
        errors.append(
            {
                "type": error.get("type"),
                "loc": error.get("loc"),
                "msg": error.get("msg"),
            }
        )
    return JSONResponse(status_code=422, content={"detail": errors})


class TryOnBase64Request(BaseModel):
    user_id: str = Field(..., min_length=1)
    person_image_base64: str = Field(..., min_length=1, max_length=settings.request_max_bytes * 2)
    cloth_image_base64: Optional[str] = Field(default=None, max_length=settings.request_max_bytes * 2)
    quality: Optional[str] = Field(default=None)
    category: Optional[str] = Field(default=None)
    garment_photo_type: Optional[str] = Field(default=None)
    garment_type: Optional[str] = Field(default=None)
    garment_category: Optional[str] = Field(default=None)
    cloth_cache_key: Optional[str] = Field(default=None)


class DemoSettlement(BaseModel):
    receipt: uuid.UUID


class GarmentBase64Request(BaseModel):
    quality: Optional[str] = Field(default=None)
    garment_photo_type: Optional[str] = Field(default=None)
    cloth_image_base64: str = Field(..., min_length=1, max_length=settings.request_max_bytes * 2)
    brand_id: Optional[str] = Field(default=None)
    garment_id: Optional[str] = Field(default=None)
    category: Optional[str] = Field(default=None)
    product_name: Optional[str] = Field(default=None)
    garment_profile: Optional[str] = Field(default=None)
    garment_type: Optional[str] = Field(default=None)
    admin_bypass: Optional[bool] = Field(default=False)


class GarmentCacheDeleteRequest(BaseModel):
    cache_key: str = Field(..., min_length=1, max_length=512)


def _decode_base64_image(value: Optional[str], field_name: str) -> bytes:
    if not value:
        raise HTTPException(status_code=400, detail=f"{field_name.upper()}_REQUIRED")

    try:
        decoded = base64.b64decode(value, validate=True)
    except Exception:
        raise HTTPException(status_code=400, detail=f"INVALID_{field_name.upper()}")
    if len(decoded) > settings.request_max_bytes:
        raise HTTPException(status_code=413, detail="IMAGE_TOO_LARGE")
    return decoded


async def _read_upload_limited(upload: UploadFile, field_name: str) -> bytes:
    try:
        return await read_limited_chunks(
            upload.read,
            max_bytes=settings.request_max_bytes,
            chunk_bytes=_UPLOAD_READ_CHUNK_BYTES,
        )
    except ValueError as exc:
        if str(exc) == "UPLOAD_TOO_LARGE":
            raise HTTPException(status_code=413, detail=f"{field_name.upper()}_TOO_LARGE") from exc
        raise
    finally:
        await upload.close()


def _request_id(value: Optional[str]) -> str:
    return normalize_request_id(value, lambda: str(uuid.uuid4()))


def _is_production() -> bool:
    return (os.getenv("DRAPIXAI_ENV") or os.getenv("NODE_ENV") or "").strip().lower() == "production"


def _ready_payload(model_ready: bool, worker_ready: bool, include_details: bool) -> dict:
    payload = {"status": "ready" if model_ready and worker_ready else "not_ready"}
    if not include_details:
        return payload
    stock = settings.fashn_package_mode == "stock" and not settings.fashn_package_sha256
    return {
        **payload,
        "model_ready": model_ready,
        "worker_ready": worker_ready,
        "engine": settings.tryon_engine,
        **({"expected_stock_profile_sha256": stock_upper_profile_digest(settings)} if stock else
           {"package_digest": settings.fashn_package_sha256 if model_ready else None}),
        "lower_body_engine": settings.lower_body_engine if settings.enable_lower_body else "disabled",
        "adaptive_batching": stock and settings.adaptive_batching,
        "gpu_batch_max": settings.gpu_batch_max if stock and settings.adaptive_batching else 1,
    }


_DEPLOYED_ENVS = frozenset({"production", "staging", "private-staging"})


def _is_deployed_env() -> bool:
    env = (os.getenv("DRAPIXAI_ENV") or os.getenv("NODE_ENV") or "").strip().lower()
    return env in _DEPLOYED_ENVS


def _require_production_config() -> None:
    # DRAP scheduling is restricted to the isolated evaluator. Refuse an
    # accidental rollout on an HTTP server, even in a private environment.
    if os.getenv("DRAPIXAI_DRAP_CPU_OVERLAP", "0") != "0":
        raise RuntimeError("DRAP_OVERLAP_OFFLINE_ONLY")
    if not _is_deployed_env():
        return

    missing = []
    if not settings.ai_service_token:
        missing.append("DRAPIXAI_AI_SERVICE_TOKEN")
    if not settings.admin_token:
        missing.append("DRAPIXAI_ADMIN_TOKEN")
    if not settings.redis_password:
        missing.append("DRAPIXAI_REDIS_PASSWORD")
    if missing:
        raise RuntimeError(f"PRODUCTION_CONFIG_INVALID missing={','.join(missing)}")


def _validate_image_bytes(image_bytes: bytes, field_name: str) -> None:
    try:
        with Image.open(io.BytesIO(image_bytes)) as image:
            width, height = image.size
            if width <= 0 or height <= 0 or width * height > settings.request_max_pixels:
                raise HTTPException(status_code=413, detail=f"{field_name.upper()}_PIXEL_LIMIT")
            image.verify()
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=400, detail=f"INVALID_{field_name.upper()}")


def _image_size(image_bytes: bytes) -> tuple[int, int]:
    try:
        with Image.open(io.BytesIO(image_bytes)) as image:
            return image.size
    except Exception:
        return (0, 0)


def _quality_mode(value: Optional[str]) -> str:
    try:
        return normalize_quality(value)
    except ValueError:
        raise HTTPException(status_code=400, detail="INVALID_QUALITY") from None


def _model_ready() -> bool:
    if not is_fashn(settings.tryon_engine) or (settings.enable_lower_body and not is_fashn(settings.lower_body_engine)):
        return False
    from drapixai_ai.services.output_safety import output_safety_artifacts_present

    weights = Path(settings.fashn_weights_dir)
    try:
        release_cells(settings)
        render_photo = settings.fashn_garment_photo_type
        if render_photo not in ("model", "flat-lay"):
            return False
        if fine_tuned(settings):
            verify_package(weights, settings)
            check_runtime()
            return True
        # Full hash verification happens once in the worker before registration.
        read_fashn_artifacts(weights, hash_contents=False)
        return output_safety_artifacts_present(weights)
    except (OSError, ValueError, RuntimeError, ImportError):
        return False


def _worker_ready(connection) -> bool:
    combined = worker_name_prefix("both", settings)
    prefixes = {settings.queue_name: (worker_name_prefix("upper", settings), combined)}
    cells = release_cells(settings)
    if all(cell.startswith("bottoms:") for cell in cells):
        prefixes.clear()
    if any(cell.startswith("bottoms:") for cell in cells):
        prefixes[settings.lower_body_queue_name] = (worker_name_prefix("lower", settings), combined)
    ready_queues = set()
    for worker in Worker.all(connection=connection):
        if worker.get_state() in {"idle", "busy"}:
            for queue in set(worker.queue_names()).intersection(prefixes):
                if not worker.name.startswith(prefixes[queue]):
                    return False
                ready_queues.add(queue)
    return prefixes.keys() <= ready_queues


def _is_admin(token: Optional[str]) -> bool:
    return bool(settings.admin_token) and hmac.compare_digest(token or "", settings.admin_token)


def _normalize_garment_type(value: Optional[str]) -> str:
    normalized = ("upper" if value is None else value).strip().lower().replace("-", "_")
    if normalized in {"upper", "upper_body", "tops"}:
        return "upper"
    if normalized == "one_piece":
        return "one-piece"
    if normalized in {"lower", "lower_body", "bottoms"}:
        if not settings.enable_lower_body:
            raise HTTPException(status_code=400, detail="LOWER_BODY_NOT_ENABLED")
        return "lower"
    raise HTTPException(status_code=400, detail="UNSUPPORTED_GARMENT_TYPE")


def _normalize_lower_category(value: Optional[str]) -> Optional[str]:
    normalized = (value or "").strip().lower().replace("-", "_").replace(" ", "_")
    aliases = {
        "denim_jeans": "jeans",
        "denim_pants": "jeans",
        "pant": "pants",
        "trouser": "trousers",
        "short": "shorts",
        "denim_shorts": "shorts",
        "mini_skirt": "skirt",
        "pencil_skirt": "skirt",
        "a_line_skirt": "skirt",
        "legging": "leggings",
        "tights": "leggings",
        "yoga_pants": "leggings",
        "jogger": "joggers",
        "sweatpants": "joggers",
        "track_pants": "joggers",
    }
    normalized = aliases.get(normalized, normalized)
    allowed = {item.strip().lower() for item in settings.lower_body_allowed_categories.split(",") if item.strip()}
    if not normalized:
        return None
    if normalized not in allowed or normalized not in BOTTOMS:
        raise HTTPException(status_code=422, detail="GARMENT_INVALID:LOWER_BODY_CATEGORY_NOT_ALLOWED")
    return normalized


def _tryon_profile_type(garment_type: str, garment_category: Optional[str]) -> str:
    if garment_type == "one-piece":
        if garment_category is not None and garment_category.strip().lower().replace("_", "-") not in {"dress", "jumpsuit", "one-piece"}:
            raise HTTPException(status_code=422, detail="GARMENT_INVALID:ONE_PIECE_CATEGORY_NOT_ALLOWED")
        return "one-piece"
    if garment_type != "lower":
        if garment_category is not None and not is_upper_garment_category(garment_category):
            raise HTTPException(status_code=422, detail="GARMENT_INVALID:UPPER_BODY_CATEGORY_NOT_ALLOWED")
        return garment_type
    category = _normalize_lower_category(garment_category)
    return f"lower:{category}" if category else "lower"


def _request_profile(garment_type, category, garment_category, quality, photo):
    if category is not None and category not in {"tops", "bottoms", "one-piece"}:
        raise HTTPException(status_code=422, detail="UNSUPPORTED_GARMENT_TYPE")
    family = _normalize_garment_type(category if garment_type is None else garment_type)
    if category is not None and _normalize_garment_type(category) != family:
        raise HTTPException(status_code=422, detail="CONFLICTING_GARMENT_TYPE")
    kind = _tryon_profile_type(family, garment_category)
    try:
        profile = render_profile(settings, kind, quality, photo)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    if fine_tuned(settings) and not _model_ready():
        raise HTTPException(status_code=503, detail="MODEL_PACKAGE_UNAVAILABLE")
    return family, kind, profile.garment_photo_type


async def _validate_person_for_garment_type(person_bytes: bytes, garment_type: str) -> None:
    if garment_type == "upper":
        if settings.enforce_upper_body:
            ok, reason = is_upper_body(person_bytes)
            if not ok:
                raise HTTPException(status_code=400, detail=f"UPPER_BODY_ONLY:{reason}")
        return

    result = await asyncio.to_thread(validate_lower_body_person, person_bytes)
    if not result.ok:
        if result.reason == "LOWER_BODY_POSE_UNAVAILABLE":
            raise HTTPException(status_code=503, detail="LOWER_BODY_POSE_UNAVAILABLE")
        raise HTTPException(status_code=400, detail=f"LOWER_BODY_INVALID:{result.reason}")


def _ensure_lower_garment_rule_allowed(rule_key: str, support_level: str, garment_type: str) -> None:
    if support_level != "future_lower_beta":
        return
    allowed = {item.strip() for item in settings.lower_body_allowed_categories.split(",") if item.strip()}
    if garment_type != "lower" or rule_key not in allowed:
        raise HTTPException(status_code=422, detail="GARMENT_INVALID:LOWER_BODY_NOT_ENABLED")


def _cache_version_for_garment_type(garment_type: str, quality=None, photo=None) -> str:
    profile = render_profile(settings, garment_type, quality, photo)
    # Preserve the approved preprocessed catalog namespace for the stock default.
    if not fine_tuned(settings) and profile.garment_photo_type == "flat-lay":
        return profile.cache_version
    return "render-" + profile.metadata()["render_profile_sha256"]


def _preprocess_profile(kind, category, garment_profile, product_name, garment_id, quality, photo):
    # Catalog clients also use category for a specific garment such as "jeans".
    routing_category = category if category in {"tops", "bottoms", "one-piece"} else None
    family, _, photo = _request_profile(kind, routing_category, None if routing_category else category, quality, photo)
    hints = " ".join(filter(None, (category, garment_profile, product_name, garment_id))).replace("_", " ")
    if re.search(r"\b(?:saris?|sarees?|dupattas?|shawls?|drap(?:es?|ed|ing)|multi[- ]?wrap(?:s|ped)?|"
                 r"multi[- ]?layer(?:s|ed)?|complex[- ]?layers?|outerwear|jackets?|blazers?|coats?|cardigans?)\b",
                 hints, re.IGNORECASE):
        raise HTTPException(status_code=422, detail="GARMENT_CATEGORY_UNSUPPORTED")
    rule = resolve_garment_rule(garment_profile, category, product_name, garment_id)
    if rule.support_level == "unsupported":
        raise HTTPException(status_code=422, detail="GARMENT_CATEGORY_UNSUPPORTED")
    if family == "one-piece":
        if garment_profile not in (None, "dress", "jumpsuit", "one-piece", "one_piece") or rule.key != "generic_top":
            raise HTTPException(status_code=422, detail="GARMENT_CATEGORY_UNSUPPORTED")
        rule = DRESS_RULE
    _ensure_lower_garment_rule_allowed(rule.key, rule.support_level, family)
    return family, rule, _cache_version_for_garment_type(family, quality, photo)


def _get_tryon_garment(key: str, garment_type: str, quality=None, photo=None) -> GarmentCacheHit | None:
    if key.partition(":")[0] != _cache_version_for_garment_type(garment_type, quality, photo):
        raise HTTPException(status_code=404, detail="GARMENT_CACHE_MISS")
    return garment_cache.get(key)


def _stock_result_headers(metadata: dict) -> dict[str, str]:
    if not all(metadata.get(key) for key in ("model_revision", "model_category", "model_adapter")):
        return {}
    headers = {
        "x-drapixai-model-revision": metadata["model_revision"],
        "x-drapixai-model-category": metadata["model_category"],
        "x-drapixai-model-adapter": metadata["model_adapter"],
    }
    if "stock_profile_sha256" in metadata:
        headers["x-drapixai-stock-profile-sha256"] = metadata["stock_profile_sha256"]
    for key in ("package_digest", "category", "quality", "garment_photo_type", "native_width", "native_height", "render_profile_sha256"):
        if key in metadata:
            headers["x-drapixai-" + key.replace("_", "-")] = str(metadata[key])
    return headers


def _rule_warnings(rule) -> list[str]:
    if rule.support_level == "beta":
        return [f"BETA_CATEGORY:{rule.key.upper()}"]
    if rule.support_level == "future_lower_beta":
        return [f"LOWER_BODY_V1_CATEGORY:{rule.key.upper()}", "LOWER_BODY_V1_REVIEW_REQUIRED"]
    return []


_require_production_config()


@app.middleware("http")
async def request_logger(request, call_next):
    request_id = _request_id(request.headers.get("x-request-id"))
    request.state.request_id = request_id
    if request.url.path.startswith("/ai/"):
        content_length = request.headers.get("content-length")
        if content_length:
            try:
                declared_length = int(content_length)
                if declared_length < 0:
                    raise ValueError
                if declared_length > settings.request_max_bytes * 2 + _UPLOAD_READ_CHUNK_BYTES:
                    return JSONResponse(
                        status_code=413,
                        content={"detail": "REQUEST_BODY_TOO_LARGE"},
                        headers={"x-request-id": request_id},
                    )
            except ValueError:
                return JSONResponse(
                    status_code=400,
                    content={"detail": "INVALID_CONTENT_LENGTH"},
                    headers={"x-request-id": request_id},
                )
    if request.url.path.startswith("/ai/"):
        if not settings.ai_service_token and _is_deployed_env():
            return JSONResponse(
                status_code=503,
                content={"detail": "AI_SERVICE_TOKEN_UNCONFIGURED"},
                headers={"x-request-id": request_id},
            )
        if settings.ai_service_token:
            token = request.headers.get("x-drapixai-service-token", "")
            if not hmac.compare_digest(token, settings.ai_service_token):
                logger.warning(
                    "ai_service_token_rejected",
                    extra={
                        "path": request.url.path,
                        "method": request.method,
                        "request_id": request_id,
                    },
                )
                return JSONResponse(
                    status_code=401,
                    content={"detail": "AI_SERVICE_TOKEN_REQUIRED"},
                    headers={"x-request-id": request_id},
                )
    if request.url.path in TRYON_PATHS:
        reservation_id = request.headers.get("x-drapixai-quota-reservation")
        if reservation_id is not None:
            # Only the authenticated API can attest that it reserved a plan unit.
            if not settings.ai_service_token:
                return JSONResponse(
                    status_code=401,
                    content={"detail": "AI_SERVICE_TOKEN_REQUIRED"},
                    headers={"x-request-id": request_id},
                )
            try:
                if len(reservation_id) != 36 or str(uuid.UUID(reservation_id)) != reservation_id:
                    raise ValueError
            except ValueError:
                return JSONResponse(
                    status_code=400,
                    content={"detail": "AI_QUOTA_RESERVATION_INVALID"},
                    headers={"x-request-id": request_id},
                )
            request.state.subscription_quota_reserved = True
    start = time.time()
    response = await call_next(request)
    duration_ms = int((time.time() - start) * 1000)
    response.headers["x-request-id"] = request_id
    if request.url.path.startswith("/ai/"):
        response.headers["Cache-Control"] = "no-store, private"
        response.headers["Pragma"] = "no-cache"
    logger.info(
        "request_complete",
        extra={
            "path": request.url.path,
            "method": request.method,
            "status": response.status_code,
            "duration_ms": duration_ms,
            "request_id": request_id,
        },
    )
    return response


# Register after request_logger so this receipt also wraps its pre-enqueue
# auth/body refusals. Server errors without a receipt remain uncertain.
app.add_middleware(AdmissionProtocolMiddleware)


@app.get("/health")
async def health() -> dict:
    return {"status": "ok"}


@app.get("/ready")
def ready(x_drapixai_service_token: Optional[str] = Header(default=None)) -> Response:
    include_details = not _is_production() or (
        bool(settings.ai_service_token)
        and hmac.compare_digest(x_drapixai_service_token or "", settings.ai_service_token)
    )
    try:
        connection = get_redis()
        connection.ping()
        model_ready = _model_ready()
        worker_ready = _worker_ready(connection)
        payload = _ready_payload(model_ready, worker_ready, include_details)
        return JSONResponse(payload, status_code=200 if model_ready and worker_ready else 503)
    except Exception:
        return JSONResponse(
            _ready_payload(_model_ready(), False, include_details),
            status_code=503,
        )


@app.post("/ai/tryon")
async def tryon(
    request: Request,
    user_id: str = Form(...),
    person_image: UploadFile = File(...),
    cloth_image: Optional[UploadFile] = File(default=None),
    quality: Optional[str] = Form(default=None),
    category: Optional[str] = Form(default=None),
    garment_photo_type: Optional[str] = Form(default=None),
    garment_type: Optional[str] = Form(default=None),
    garment_category: Optional[str] = Form(default=None),
    cloth_cache_key: Optional[str] = Form(default=None),
):
    quality_mode = _quality_mode(quality)
    normalized_garment_type, profile_garment_type, photo = _request_profile(
        garment_type, category, garment_category, quality_mode, garment_photo_type)
    person_bytes = await _read_upload_limited(person_image, "person_image")
    cloth_bytes = b""
    garment_source = "direct_upload"
    if cloth_cache_key:
        hit = _get_tryon_garment(cloth_cache_key, normalized_garment_type, quality_mode, photo)
        if not hit:
            raise HTTPException(status_code=404, detail="GARMENT_CACHE_MISS")
        cloth_bytes = hit.image_bytes
        garment_source = "cache"
    elif cloth_image is not None:
        cloth_bytes = await _read_upload_limited(cloth_image, "cloth_image")
    else:
        raise HTTPException(status_code=400, detail="CLOTH_IMAGE_REQUIRED")

    if len(person_bytes) > settings.request_max_bytes or len(cloth_bytes) > settings.request_max_bytes:
        raise HTTPException(status_code=413, detail="IMAGE_TOO_LARGE")
    _validate_image_bytes(person_bytes, "person_image")
    _validate_image_bytes(cloth_bytes, "cloth_image")

    await _validate_person_for_garment_type(person_bytes, normalized_garment_type)

    # Mark before enqueue: a lost enqueue acknowledgement may still mean work
    # exists. Only the typed limiter refusal is known not to have dispatched.
    request.state.admission_work_state = "uncertain"
    try:
        job = await asyncio.to_thread(
            service.enqueue_tryon,
            user_id=user_id,
            person_bytes=person_bytes,
            cloth_bytes=cloth_bytes,
            quality=quality_mode,
            request_id=getattr(request.state, "request_id", None),
            garment_type=profile_garment_type,
            garment_photo_type=photo,
            subscription_quota_reserved=getattr(request.state, "subscription_quota_reserved", False),
        )
    except TryOnLimitExceeded:
        request.state.admission_work_state = "not-dispatched"
        raise HTTPException(status_code=429, detail="TRY_ON_LIMIT_EXCEEDED")
    except TryOnPreDispatchFailure as exc:
        request.state.admission_work_state = "not-dispatched"
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    try:
        result = await asyncio.to_thread(service.wait_for_result, job)
    except TimeoutError:
        raise HTTPException(status_code=504, detail="TRY_ON_TIMEOUT")
    except TryOnLimitExceeded:
        request.state.admission_work_state = "terminal"
        raise HTTPException(status_code=429, detail="TRY_ON_LIMIT_EXCEEDED")
    except TryOnSafetyRejected:
        request.state.admission_work_state = "terminal"
        raise HTTPException(status_code=422, detail="SAFETY_CHECK_BLOCKED")
    except TryOnSafetyUnavailable:
        request.state.admission_work_state = "terminal"
        raise HTTPException(status_code=503, detail="SAFETY_CHECK_UNAVAILABLE")
    except TryOnTerminalFailure:
        request.state.admission_work_state = "terminal"
        raise HTTPException(status_code=500, detail="TRY_ON_FAILED")
    except RuntimeError:
        raise HTTPException(status_code=500, detail="TRY_ON_FAILED")

    request.state.admission_work_state = "terminal"
    logger.info(
        "tryon_result_metadata",
        extra={
            "request_id": getattr(request.state, "request_id", None),
            "engine": result.get("engine"),
            "quality_score": result.get("quality_score"),
            "candidate_count": result.get("candidate_count"),
            "warnings": result.get("warnings", []),
            "processing_ms": result.get("processing_ms"),
            "timings": result.get("timings", {}),
        },
    )
    image_bytes = base64.b64decode(result["image_base64"])
    metadata = result.get("metadata", {}) if isinstance(result.get("metadata"), dict) else {}
    quality_metrics = {
        key: value
        for key, value in metadata.items()
        if key
        in {
            "face_preservation",
            "body_preservation",
            "garment_color_similarity",
            "garment_texture_similarity",
            "edge_quality",
            "artifact_score",
            "rectangular_artifact_score",
            "background_cast_score",
            "overall_realism",
            "garment_structure",
            "hem_quality",
            "untucked_hem_presence",
            "long_sleeve_preservation",
            "pose_preservation",
            "garment_coverage",
            "upper_body_preservation",
            "shoe_preservation",
            "waistband_alignment",
            "left_leg_integrity",
            "right_leg_integrity",
            "knee_preservation",
            "ankle_preservation",
            "lower_garment_color_similarity",
            "lower_garment_texture_similarity",
            "lower_garment_coverage",
            "hem_alignment",
            "crotch_artifact_score",
            "lower_body_category_profile",
            "jeans_profile_score",
            "pants_profile_score",
            "trousers_profile_score",
            "shorts_profile_score",
            "skirt_profile_score",
            "leggings_profile_score",
            "joggers_profile_score",
        }
    }
    headers = {
        "x-drapixai-engine": str(result.get("engine", "")),
        "x-drapixai-quality-score": str(result.get("quality_score", "")),
        "x-drapixai-candidate-count": str(result.get("candidate_count", "")),
        "x-drapixai-warnings": ",".join(result.get("warnings", [])),
        "x-drapixai-processing-ms": str(result.get("processing_ms", "")),
        "x-drapixai-timing-json": json.dumps(result.get("timings", {}), separators=(",", ":")),
        "x-drapixai-quality-json": json.dumps(quality_metrics, separators=(",", ":")),
        "x-drapixai-quality-mode": quality_mode,
        "x-drapixai-quality-profile": str(metadata.get("quality_profile", "")),
        "x-drapixai-garment-source": garment_source,
        "x-drapixai-media-retention": "transient-only",
        "x-drapixai-training-use": "none",
    }
    headers.update(_stock_result_headers(metadata))
    return Response(content=image_bytes, media_type=f"image/{result['format']}", headers=headers)


@app.post("/ai/tryon/demo/settle")
async def settle_public_demo(payload: DemoSettlement):
    # The service-token middleware authenticates the API, which owns the quality gate.
    if not settings.ai_service_token:
        raise HTTPException(status_code=401, detail="AI_SERVICE_TOKEN_REQUIRED")
    try:
        accepted = await asyncio.to_thread(
            service.limiter.check_and_increment, "public-demo", demo_receipt=str(payload.receipt)
        )
    except ValueError as exc:
        raise HTTPException(status_code=410, detail="DEMO_RECEIPT_EXPIRED") from exc
    except RedisError as exc:
        raise HTTPException(status_code=503, detail="TRY_ON_USAGE_UNAVAILABLE") from exc
    if not accepted:
        raise HTTPException(status_code=429, detail="TRY_ON_LIMIT_EXCEEDED")
    return Response(status_code=204)


@app.post("/ai/tryon/demo/base64")
@app.post("/ai/tryon/base64")
async def tryon_base64(payload: TryOnBase64Request, request: Request):
    demo = request.url.path == "/ai/tryon/demo/base64"
    if demo and not settings.ai_service_token:
        raise HTTPException(status_code=401, detail="AI_SERVICE_TOKEN_REQUIRED")
    if demo and (payload.user_id != "public-demo" or getattr(request.state, "subscription_quota_reserved", False)):
        raise HTTPException(status_code=400, detail="INVALID_DEMO_REQUEST")
    quality_mode = _quality_mode(payload.quality)
    normalized_garment_type, profile_garment_type, photo = _request_profile(
        payload.garment_type, payload.category, payload.garment_category, quality_mode, payload.garment_photo_type)

    person_bytes = _decode_base64_image(payload.person_image_base64, "person_image")
    if len(person_bytes) > settings.request_max_bytes:
        raise HTTPException(status_code=413, detail="IMAGE_TOO_LARGE")
    _validate_image_bytes(person_bytes, "person_image")
    await _validate_person_for_garment_type(person_bytes, normalized_garment_type)

    cloth_bytes = b""
    garment_source = "direct_upload"
    if payload.cloth_cache_key:
        hit = _get_tryon_garment(payload.cloth_cache_key, normalized_garment_type, quality_mode, photo)
        if not hit:
            raise HTTPException(status_code=404, detail="GARMENT_CACHE_MISS")
        if len(hit.image_bytes) > settings.request_max_bytes:
            raise HTTPException(status_code=413, detail="IMAGE_TOO_LARGE")
        _validate_image_bytes(hit.image_bytes, "cloth_image")
        cloth_bytes = hit.image_bytes
        garment_source = "cache"
    else:
        cloth_bytes = _decode_base64_image(payload.cloth_image_base64, "cloth_image")
        if len(cloth_bytes) > settings.request_max_bytes:
            raise HTTPException(status_code=413, detail="IMAGE_TOO_LARGE")
        _validate_image_bytes(cloth_bytes, "cloth_image")

    request.state.admission_work_state = "uncertain"
    try:
        job = await asyncio.to_thread(
            service.enqueue_tryon,
            user_id=payload.user_id,
            person_bytes=person_bytes,
            cloth_bytes=cloth_bytes,
            quality=quality_mode,
            request_id=getattr(request.state, "request_id", None),
            garment_type=profile_garment_type,
            garment_photo_type=photo,
            subscription_quota_reserved=getattr(request.state, "subscription_quota_reserved", False),
            defer_demo_quota=demo,
        )
    except TryOnLimitExceeded:
        request.state.admission_work_state = "not-dispatched"
        raise HTTPException(status_code=429, detail="TRY_ON_LIMIT_EXCEEDED")
    except TryOnPreDispatchFailure as exc:
        request.state.admission_work_state = "not-dispatched"
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    try:
        result = await asyncio.to_thread(service.wait_for_result, job)
    except TimeoutError:
        raise HTTPException(status_code=504, detail="TRY_ON_TIMEOUT")
    except TryOnLimitExceeded:
        request.state.admission_work_state = "terminal"
        raise HTTPException(status_code=429, detail="TRY_ON_LIMIT_EXCEEDED")
    except TryOnSafetyRejected:
        request.state.admission_work_state = "terminal"
        raise HTTPException(status_code=422, detail="SAFETY_CHECK_BLOCKED")
    except TryOnSafetyUnavailable:
        request.state.admission_work_state = "terminal"
        raise HTTPException(status_code=503, detail="SAFETY_CHECK_UNAVAILABLE")
    except TryOnTerminalFailure:
        request.state.admission_work_state = "terminal"
        raise HTTPException(status_code=500, detail="TRY_ON_FAILED")
    except RuntimeError:
        raise HTTPException(status_code=500, detail="TRY_ON_FAILED")

    request.state.admission_work_state = "terminal"
    logger.info(
        "tryon_result_metadata",
        extra={
            "request_id": getattr(request.state, "request_id", None),
            "engine": result.get("engine"),
            "quality_score": result.get("quality_score"),
            "candidate_count": result.get("candidate_count"),
            "warnings": result.get("warnings", []),
            "processing_ms": result.get("processing_ms"),
            "timings": result.get("timings", {}),
        },
    )
    image_bytes = base64.b64decode(result["image_base64"])
    metadata = result.get("metadata", {}) if isinstance(result.get("metadata"), dict) else {}
    quality_metrics = {
        key: value
        for key, value in metadata.items()
        if key
        in {
            "face_preservation",
            "body_preservation",
            "garment_color_similarity",
            "garment_texture_similarity",
            "edge_quality",
            "artifact_score",
            "rectangular_artifact_score",
            "background_cast_score",
            "overall_realism",
            "garment_structure",
            "hem_quality",
            "untucked_hem_presence",
            "long_sleeve_preservation",
            "pose_preservation",
            "garment_coverage",
            "upper_body_preservation",
            "shoe_preservation",
            "waistband_alignment",
            "left_leg_integrity",
            "right_leg_integrity",
            "knee_preservation",
            "ankle_preservation",
            "lower_garment_color_similarity",
            "lower_garment_texture_similarity",
            "lower_garment_coverage",
            "hem_alignment",
            "crotch_artifact_score",
            "lower_body_category_profile",
            "jeans_profile_score",
            "pants_profile_score",
            "trousers_profile_score",
            "shorts_profile_score",
            "skirt_profile_score",
            "leggings_profile_score",
            "joggers_profile_score",
        }
    }
    headers = {
        "x-drapixai-engine": str(result.get("engine", "")),
        "x-drapixai-quality-score": str(result.get("quality_score", "")),
        "x-drapixai-candidate-count": str(result.get("candidate_count", "")),
        "x-drapixai-warnings": ",".join(result.get("warnings", [])),
        "x-drapixai-processing-ms": str(result.get("processing_ms", "")),
        "x-drapixai-timing-json": json.dumps(result.get("timings", {}), separators=(",", ":")),
        "x-drapixai-quality-json": json.dumps(quality_metrics, separators=(",", ":")),
        "x-drapixai-quality-mode": quality_mode,
        "x-drapixai-quality-profile": str(metadata.get("quality_profile", "")),
        "x-drapixai-garment-source": garment_source,
        "x-drapixai-media-retention": "transient-only",
        "x-drapixai-training-use": "none",
    }
    if demo:
        try:
            headers["x-drapixai-demo-receipt"] = await asyncio.to_thread(service.limiter.issue_demo_receipt)
        except RedisError as exc:
            raise HTTPException(status_code=503, detail="TRY_ON_USAGE_UNAVAILABLE") from exc
    headers.update(_stock_result_headers(metadata))
    return Response(content=image_bytes, media_type=f"image/{result['format']}", headers=headers)


@app.post("/ai/garment/preprocess")
async def garment_preprocess(
    cloth_image: UploadFile = File(...),
    quality: Optional[str] = Form(default=None),
    garment_photo_type: Optional[str] = Form(default=None),
    brand_id: Optional[str] = Form(default=None),
    garment_id: Optional[str] = Form(default=None),
    category: Optional[str] = Form(default=None),
    product_name: Optional[str] = Form(default=None),
    garment_profile: Optional[str] = Form(default=None),
    garment_type: Optional[str] = Form(default=None),
    admin_bypass: Optional[bool] = Form(default=False),
    x_admin_token: Optional[str] = Header(default=None),
):
    cloth_bytes = await _read_upload_limited(cloth_image, "cloth_image")
    _validate_image_bytes(cloth_bytes, "cloth_image")
    if len(cloth_bytes) > settings.request_max_bytes:
        raise HTTPException(status_code=413, detail="IMAGE_TOO_LARGE")

    image_hash = garment_cache.compute_hash(cloth_bytes)
    normalized_garment_type, rule, version = _preprocess_profile(
        garment_type, category, garment_profile, product_name, garment_id, quality, garment_photo_type)
    cache_key = garment_cache.build_key(
        image_hash,
        brand_id,
        garment_id,
        rule.key,
        version=version,
    )
    cache_hit = garment_cache.get(cache_key)
    if cache_hit:
        return {
            "did_process": False,
            "reason": "CACHE_HIT",
            "cache_key": cache_key,
            "image_base64": base64.b64encode(cache_hit.image_bytes).decode("utf-8"),
            "profile_key": rule.key,
            "profile_label": rule.label,
            "support_level": rule.support_level,
            "garment_type": normalized_garment_type,
            "warnings": _rule_warnings(rule),
        }

    bypass_allowed = bool(admin_bypass) and bool(settings.admin_token) and settings.admin_token == (x_admin_token or "")
    try:
        result = preprocess_garment(
            cloth_bytes,
            bypass_validation=bypass_allowed,
            options=GarmentPreprocessOptions(
                garment_profile=garment_profile,
                category_hint=category,
                product_name=product_name,
                garment_id=garment_id,
                garment_type=normalized_garment_type,
            ),
        )
    except GarmentValidationError as exc:
        raise HTTPException(status_code=422, detail=f"GARMENT_INVALID:{exc.reason}")
    output = io.BytesIO()
    result.image.save(output, format="PNG")
    processed_bytes = output.getvalue()
    garment_cache.put(cache_key, processed_bytes)
    return {
        "did_process": result.did_process,
        "reason": result.reason,
        "cache_key": cache_key,
        "image_base64": base64.b64encode(processed_bytes).decode("utf-8"),
        "profile_key": result.profile_key,
        "profile_label": result.profile_label,
        "support_level": result.support_level,
        "garment_type": normalized_garment_type,
        "warnings": list(result.warnings),
    }


@app.get("/ai/garment/cache")
async def garment_cache_get(cache_key: str):
    try:
        hit = garment_cache.get(cache_key)
    except ValueError:
        raise HTTPException(status_code=400, detail="INVALID_GARMENT_CACHE_KEY")
    if not hit:
        raise HTTPException(status_code=404, detail="GARMENT_CACHE_MISS")
    width, height = _image_size(hit.image_bytes)
    headers = {
        "x-drapixai-cache-key": cache_key,
        "x-drapixai-cache-version": cache_key.split(":", 1)[0] if ":" in cache_key else "",
        "x-drapixai-cache-width": str(width),
        "x-drapixai-cache-height": str(height),
    }
    return Response(content=hit.image_bytes, media_type="image/png", headers=headers)


@app.get("/ai/garment/cache/health")
async def garment_cache_health(x_admin_token: Optional[str] = Header(default=None)):
    if not _is_admin(x_admin_token):
        raise HTTPException(status_code=403, detail="ADMIN_REQUIRED")
    return garment_cache.health_check()


@app.post("/ai/garment/cache/delete")
async def garment_cache_delete(payload: GarmentCacheDeleteRequest):
    try:
        return {"deleted": garment_cache.delete(payload.cache_key)}
    except LegacyCacheReviewRequired:
        raise HTTPException(status_code=409, detail="GARMENT_CACHE_LEGACY_REVIEW_REQUIRED") from None
    except ValueError:
        raise HTTPException(status_code=400, detail="INVALID_GARMENT_CACHE_KEY")


@app.post("/ai/garment/preprocess/base64")
async def garment_preprocess_base64(
    payload: GarmentBase64Request,
    x_admin_token: Optional[str] = Header(default=None),
):
    cloth_bytes = _decode_base64_image(payload.cloth_image_base64, "cloth_image")
    _validate_image_bytes(cloth_bytes, "cloth_image")
    if len(cloth_bytes) > settings.request_max_bytes:
        raise HTTPException(status_code=413, detail="IMAGE_TOO_LARGE")

    image_hash = garment_cache.compute_hash(cloth_bytes)
    normalized_garment_type, rule, version = _preprocess_profile(
        payload.garment_type, payload.category, payload.garment_profile, payload.product_name, payload.garment_id,
        payload.quality, payload.garment_photo_type)
    cache_key = garment_cache.build_key(
        image_hash,
        payload.brand_id,
        payload.garment_id,
        rule.key,
        version=version,
    )
    cache_hit = garment_cache.get(cache_key)
    if cache_hit:
        return {
            "did_process": False,
            "reason": "CACHE_HIT",
            "cache_key": cache_key,
            "image_base64": base64.b64encode(cache_hit.image_bytes).decode("utf-8"),
            "profile_key": rule.key,
            "profile_label": rule.label,
            "support_level": rule.support_level,
            "garment_type": normalized_garment_type,
            "warnings": _rule_warnings(rule),
        }

    bypass_allowed = bool(payload.admin_bypass) and bool(settings.admin_token) and settings.admin_token == (x_admin_token or "")
    try:
        result = preprocess_garment(
            cloth_bytes,
            bypass_validation=bypass_allowed,
            options=GarmentPreprocessOptions(
                garment_profile=payload.garment_profile,
                category_hint=payload.category,
                product_name=payload.product_name,
                garment_id=payload.garment_id,
                garment_type=normalized_garment_type,
            ),
        )
    except GarmentValidationError as exc:
        raise HTTPException(status_code=422, detail=f"GARMENT_INVALID:{exc.reason}")

    output = io.BytesIO()
    result.image.save(output, format="PNG")
    processed_bytes = output.getvalue()
    garment_cache.put(cache_key, processed_bytes)
    return {
        "did_process": result.did_process,
        "reason": result.reason,
        "cache_key": cache_key,
        "image_base64": base64.b64encode(processed_bytes).decode("utf-8"),
        "profile_key": result.profile_key,
        "profile_label": result.profile_label,
        "support_level": result.support_level,
        "garment_type": normalized_garment_type,
        "warnings": list(result.warnings),
    }
