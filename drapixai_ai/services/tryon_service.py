from __future__ import annotations

import base64
import time
from typing import Any, Dict

from redis.exceptions import ConnectionError as RedisConnectionError, TimeoutError as RedisTimeoutError
from redis.exceptions import RedisError
from rq.job import Job, JobStatus

from drapixai_ai.configs.settings import settings
from drapixai_ai.limits.usage_limiter import UsageLimiter
from drapixai_ai.queue.redis_queue import get_queue
from drapixai_ai.services.logger import get_logger
from drapixai_ai.services.lower_body_artifacts import EXPECTED_MODEL_REVISIONS
from drapixai_ai.services.render_profile import dispatch_profile
from drapixai_ai.services.transient_spool import (
    cleanup_expired_transients,
    delete_transient,
    read_transient_bytes,
    write_transient_bytes,
)
from drapixai_ai.worker.gpu_worker import run_tryon_job
from drapixai_ai.services.admission_protocol import (
    TryOnLimitExceeded, TryOnPreDispatchFailure, TryOnSafetyRejected, TryOnSafetyUnavailable, TryOnTerminalFailure,
)

logger = get_logger(__name__)


class TryOnService:
    def __init__(self) -> None:
        self.limiter = UsageLimiter()
        self.upper_queue = get_queue(settings.queue_name)
        self.lower_queue = get_queue(settings.lower_body_queue_name)
        cleanup_expired_transients()

    def enqueue_tryon(
        self,
        user_id: str,
        person_bytes: bytes,
        cloth_bytes: bytes,
        quality: str | None = None,
        inference_steps: int | None = None,
        guidance_scale: float | None = None,
        request_id: str | None = None,
        garment_type: str | None = None,
        *,
        garment_photo_type: str | None = None,
        subscription_quota_reserved: bool = False,
        defer_demo_quota: bool = False,
    ) -> Job:
        try:
            profile = dispatch_profile(settings, garment_type, quality, garment_photo_type, inference_steps, guidance_scale)
        except (ValueError, OSError):
            raise TryOnPreDispatchFailure("TRY_ON_PROFILE_UNAVAILABLE") from None
        # Direct and demo calls use the local guard. API-dispatched work is
        # accounted for by the tenant's subscription reservation ledger.
        count_local_quota = not subscription_quota_reserved
        if count_local_quota:
            try:
                has_capacity = self.limiter.has_capacity(user_id)
            except (RedisError, ValueError) as exc:
                raise TryOnPreDispatchFailure("TRY_ON_QUEUE_UNAVAILABLE") from exc
            if not has_capacity:
                raise TryOnLimitExceeded("TRY_ON_LIMIT_EXCEEDED")

        lower = profile["category"] == "bottoms"
        if not lower and (
            (inference_steps is not None and inference_steps != settings.fashn_num_timesteps)
            or (guidance_scale is not None and guidance_scale != settings.fashn_guidance_scale)
        ):
            raise TryOnPreDispatchFailure("STOCK_UPPER_PROFILE_REQUIRED")

        person_ref: str | None = None
        try:
            person_ref = write_transient_bytes(person_bytes)
            cloth_ref = write_transient_bytes(cloth_bytes)
        except (OSError, ValueError) as exc:
            self._discard_spool_file(person_ref)
            raise TryOnPreDispatchFailure("TRY_ON_SPOOL_FAILED") from exc
        try:
            payload: Dict[str, Any] = {
                "user_id": user_id,
                "person_image_ref": person_ref,
                "cloth_image_ref": cloth_ref,
                "quality": profile["quality"],
                "garment_photo_type": profile["garment_photo_type"],
                "render_profile": profile,
                "inference_steps": inference_steps,
                "guidance_scale": guidance_scale,
                "request_id": request_id,
                "garment_type": garment_type,
                "enqueued_at_ms": int(time.time() * 1000),
                "count_local_quota_on_result": count_local_quota and not defer_demo_quota,
            }

            if "stock_profile_sha256" in profile:
                payload["stock_profile_sha256"] = profile["stock_profile_sha256"]
            queue = self.lower_queue if lower else self.upper_queue
            return queue.enqueue(
                run_tryon_job,
                payload,
                job_timeout=settings.job_timeout_seconds,
                ttl=settings.queue_ttl_seconds,
                result_ttl=settings.result_ttl_seconds,
                failure_ttl=settings.failure_ttl_seconds,
            )
        except (RedisConnectionError, RedisTimeoutError):
            # The queue may have accepted the job before the connection failed.
            # Keep its inputs available to the worker and the existing spool reaper.
            raise
        except Exception:
            self._discard_spool_file(person_ref)
            self._discard_spool_file(cloth_ref)
            raise

    def wait_for_result(self, job: Job) -> Dict[str, Any]:
        deadline = time.monotonic() + settings.max_wait_seconds
        while True:
            final_poll = time.monotonic() >= deadline
            job.refresh()
            status = job.get_status(refresh=False)
            if status == JobStatus.FAILED:
                self._cleanup_job_inputs(job)
                self._discard_terminal_job(job)
                raise TryOnTerminalFailure("TRY_ON_FAILED")
            job_result = job.result
            if status == JobStatus.FINISHED and job_result is None:
                self._discard_terminal_job(job)
                raise TryOnTerminalFailure("TRY_ON_OUTPUT_MISSING")
            if job_result is not None:
                result = dict(job_result)
                output_ref = result.pop("output_image_ref", None)
                try:
                    if not job_result:
                        raise TryOnTerminalFailure("TRY_ON_OUTPUT_MISSING")
                    if result.get("engine") != "fashn_vton_1_5":
                        raise TryOnTerminalFailure("TRY_ON_WORKER_PROFILE_MISMATCH")
                    safety = result.get("output_safety")
                    if safety == "blocked":
                        raise TryOnSafetyRejected("SAFETY_CHECK_BLOCKED")
                    if safety != "passed":
                        raise TryOnSafetyUnavailable("SAFETY_CHECK_UNAVAILABLE")
                    if not output_ref:
                        raise TryOnTerminalFailure("TRY_ON_OUTPUT_MISSING")
                    payload = self._job_payload(job)
                    metadata = result.get("metadata")
                    expected = payload.get("render_profile")
                    if (not isinstance(metadata, dict)
                            or not isinstance(expected, dict)
                            or not expected.get("render_profile_sha256")
                            or any(metadata.get(k) != v for k, v in expected.items())
                            or metadata.get("safety_blocked") is not False
                            or metadata.get("perceptual_blocked")
                            or metadata.get("model_revision") != EXPECTED_MODEL_REVISIONS["model"][1]
                            or metadata.get("model_category") != expected["category"]
                            or metadata.get("model_adapter") != expected["model_adapter"]):
                        raise TryOnTerminalFailure("TRY_ON_WORKER_PROFILE_MISMATCH")
                    try:
                        image_bytes = read_transient_bytes(output_ref)
                    except (OSError, ValueError) as exc:
                        raise TryOnTerminalFailure("TRY_ON_OUTPUT_MISSING") from exc
                    result["image_base64"] = base64.b64encode(image_bytes).decode("ascii")
                    # Jobs from an older worker/API release were charged at
                    # enqueue. Only the new marker opts in to result charging.
                    if payload.get("count_local_quota_on_result") is True:
                        try:
                            charged = self.limiter.check_and_increment(payload["user_id"])
                        except RedisError as exc:
                            raise TryOnTerminalFailure("TRY_ON_USAGE_UNAVAILABLE") from exc
                        if not charged:
                            raise TryOnLimitExceeded("TRY_ON_LIMIT_EXCEEDED")
                    return result
                finally:
                    self._discard_spool_file(output_ref)
                    self._discard_terminal_job(job)
            if final_poll:
                # A worker may have dequeued the job before marking it started.
                # Leave unresolved work to RQ and the transient spool reaper.
                raise TimeoutError("TRY_ON_TIMEOUT")
            remaining = deadline - time.monotonic()
            if remaining > 0:
                time.sleep(min(settings.poll_interval_seconds, remaining))

    @staticmethod
    def _job_payload(job: Job) -> dict:
        args = job.args or ()
        return args[0] if args and isinstance(args[0], dict) else {}

    def _cleanup_job_inputs(self, job: Job) -> None:
        payload = self._job_payload(job)
        self._discard_spool_file(payload.get("person_image_ref"))
        self._discard_spool_file(payload.get("cloth_image_ref"))

    @staticmethod
    def _discard_spool_file(reference: str | None) -> None:
        if not reference:
            return
        try:
            delete_transient(reference)
        except OSError:
            logger.warning("transient_spool_delete_failed")

    @staticmethod
    def _discard_terminal_job(job: Job) -> None:
        try:
            job.delete()
        except RedisError:
            logger.warning("terminal_tryon_job_delete_failed")
