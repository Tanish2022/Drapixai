from __future__ import annotations

import hashlib
import os
import re
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

from drapixai_ai.configs.settings import settings
from drapixai_ai.queue.redis_queue import get_redis
from drapixai_ai.services.logger import get_logger

logger = get_logger(__name__)


class LegacyCacheReviewRequired(RuntimeError):
    """The old filename format cannot prove which key owns an object."""


@dataclass(frozen=True)
class GarmentCacheHit:
    key: str
    image_bytes: bytes


class GarmentCache:
    PREPROCESS_VERSION = "v2"

    def __init__(self) -> None:
        self.base_dir = Path(settings.garment_cache_dir)
        self.backend = settings.garment_cache_backend.lower()
        self.s3_client = None
        if self.backend == "local":
            self.base_dir.mkdir(parents=True, exist_ok=True)
        elif self.backend == "s3":
            try:
                import boto3  # type: ignore
                self.s3_client = boto3.client(
                    "s3",
                    region_name=settings.s3_region,
                    endpoint_url=settings.s3_endpoint or None,
                    aws_access_key_id=settings.s3_access_key_id or None,
                    aws_secret_access_key=settings.s3_secret_access_key or None,
                )
            except Exception:
                raise RuntimeError("GARMENT_CACHE_S3_INIT_FAILED") from None
        else:
            raise ValueError("GARMENT_CACHE_BACKEND_INVALID")

    @staticmethod
    def compute_hash(image_bytes: bytes) -> str:
        return hashlib.sha256(image_bytes).hexdigest()

    @staticmethod
    def build_key(
        image_hash: str,
        brand_id: Optional[str],
        garment_id: Optional[str],
        profile_key: Optional[str] = None,
        version: Optional[str] = None,
    ) -> str:
        parts = []
        parts.append(version or settings.garment_cache_version or GarmentCache.PREPROCESS_VERSION)
        if brand_id:
            parts.append(brand_id)
        if garment_id:
            parts.append(garment_id)
        if profile_key:
            parts.append(profile_key)
        parts.append(image_hash)
        return ":".join(parts)

    @staticmethod
    def _validate_cache_key(key: str) -> str:
        if not isinstance(key, str) or not key or len(key) > 256:
            raise ValueError("INVALID_GARMENT_CACHE_KEY")
        if (
            key != key.strip()
            or ".." in key
            or "\\" in key
            or "\x00" in key
            or key.startswith(("/", "."))
            or not re.fullmatch(r"[A-Za-z0-9._:/-]+", key)
        ):
            raise ValueError("INVALID_GARMENT_CACHE_KEY")
        return key

    @classmethod
    def _storage_digest(cls, key: str) -> str:
        valid_key = cls._validate_cache_key(key)
        return hashlib.sha256(valid_key.encode("utf-8")).hexdigest()

    def _path_for_key(self, key: str) -> Path:
        digest = self._storage_digest(key)
        subdir = digest[:2]
        base = self.base_dir.resolve()
        raw = base / subdir / f"{digest}.png"
        if raw.is_symlink() or raw.parent.is_symlink():
            raise ValueError("INVALID_GARMENT_CACHE_KEY")
        candidate = raw.resolve(strict=False)
        if candidate != raw or not candidate.is_relative_to(base):
            raise ValueError("INVALID_GARMENT_CACHE_KEY")
        return candidate

    def _s3_key_for_cache(self, key: str) -> str:
        digest = self._storage_digest(key)
        subdir = digest[:2]
        return f"garments/{subdir}/{digest}.png"

    def _resolve_safe_local_pointer(self, path_str: str) -> Optional[Path]:
        if not path_str or "\x00" in path_str:
            return None
        try:
            raw_path = Path(path_str)
            if raw_path.is_symlink():
                return None
            base = self.base_dir.resolve()
            candidate = raw_path.resolve(strict=False)
            if candidate.suffix != ".png" or not candidate.is_relative_to(base):
                return None
            return candidate
        except Exception:
            return None

    @staticmethod
    def _is_safe_s3_pointer(bucket: str, obj_key: str) -> bool:
        if not bucket or bucket != settings.s3_bucket:
            return False
        if (
            not obj_key.startswith("garments/")
            or not obj_key.endswith(".png")
            or "\\" in obj_key
            or "\x00" in obj_key
            or ".." in obj_key.split("/")
        ):
            return False
        return True

    @staticmethod
    def _redis_key(key: str) -> str:
        return f"garment:{key}"

    @staticmethod
    def _ttl_seconds() -> int:
        return max(1, int(settings.garment_cache_ttl_seconds))

    def _is_expired(self, modified_at: float) -> bool:
        return modified_at + self._ttl_seconds() <= time.time()

    def _delete_redis_pointer(self, key: str) -> None:
        try:
            get_redis().delete(self._redis_key(key))
        except Exception as exc:
            logger.warning("garment_cache_redis_cleanup_failed", extra={"error": str(exc), "key": key})

    def _read_local_if_fresh(self, key: str, file_path: Path) -> Optional[GarmentCacheHit]:
        try:
            if not file_path.is_file():
                return None
            if self._is_expired(file_path.stat().st_mtime):
                file_path.unlink(missing_ok=True)
                self._delete_redis_pointer(key)
                logger.info("garment_cache_expired", extra={"backend": "local", "key": key})
                return None
            with open(file_path, "rb") as file:
                return GarmentCacheHit(key=key, image_bytes=file.read())
        except FileNotFoundError:
            return None
        except Exception as exc:
            logger.warning("local_cache_read_failed", extra={"error": str(exc), "key": key})
            return None

    def _read_s3_if_fresh(self, key: str, bucket: str, object_key: str) -> Optional[GarmentCacheHit]:
        if self.s3_client is None:
            return None
        try:
            head = self.s3_client.head_object(Bucket=bucket, Key=object_key)
            metadata = head.get("Metadata", {}) or {}
            expires_at = metadata.get("drapixai-expires-at")
            expired = False
            if expires_at and expires_at.isdigit():
                expired = int(expires_at) <= int(time.time())
            else:
                last_modified = head.get("LastModified")
                expired = not last_modified or self._is_expired(last_modified.timestamp())
            if expired:
                self.s3_client.delete_object(Bucket=bucket, Key=object_key)
                self._delete_redis_pointer(key)
                logger.info("garment_cache_expired", extra={"backend": "s3", "key": key})
                return None
            response = self.s3_client.get_object(Bucket=bucket, Key=object_key)
            return GarmentCacheHit(key=key, image_bytes=response["Body"].read())
        except Exception as exc:
            logger.warning("s3_cache_miss", extra={"error": str(exc), "key": key})
            return None

    def get(self, key: str) -> Optional[GarmentCacheHit]:
        key = self._validate_cache_key(key)
        redis = get_redis()
        path = redis.get(self._redis_key(key))
        if path:
            # Redis is a hint. A different garment can be inside the same
            # approved directory or bucket, so bind the entire pointer.
            expected = (f"s3://{settings.s3_bucket}/{self._s3_key_for_cache(key)}"
                        if self.backend == "s3" else str(self._path_for_key(key)))
            if path != expected.encode("utf-8"):
                logger.warning("garment_cache_invalid_redis_pointer", extra={"backend": self.backend})
                path = None
        if path:
            path_str = path.decode("utf-8")
            if path_str.startswith("s3://"):
                if self.s3_client is None:
                    return None
                _, _, rest = path_str.partition("s3://")
                bucket, _, obj_key = rest.partition("/")
                if self._is_safe_s3_pointer(bucket, obj_key):
                    hit = self._read_s3_if_fresh(key, bucket, obj_key)
                    if hit:
                        return hit
                else:
                    logger.warning("garment_cache_invalid_redis_pointer", extra={"backend": "s3", "key": key})
            else:
                safe_path = self._resolve_safe_local_pointer(path_str)
                if safe_path is not None:
                    hit = self._read_local_if_fresh(key, safe_path)
                    if hit:
                        return hit
                else:
                    logger.warning("garment_cache_invalid_redis_pointer", extra={"backend": "local", "key": key})

        if self.backend == "s3" and self.s3_client is not None:
            obj_key = self._s3_key_for_cache(key)
            return self._read_s3_if_fresh(key, settings.s3_bucket, obj_key)

        return self._read_local_if_fresh(key, self._path_for_key(key))

    def put(self, key: str, image_bytes: bytes) -> str:
        if self.backend == "s3" and self.s3_client is not None:
            obj_key = self._s3_key_for_cache(key)
            self.s3_client.put_object(
                Bucket=settings.s3_bucket,
                Key=obj_key,
                Body=image_bytes,
                ContentType="image/png",
                Metadata={"drapixai-expires-at": str(int(time.time()) + self._ttl_seconds())},
            )
            s3_path = f"s3://{settings.s3_bucket}/{obj_key}"
            redis = get_redis()
            redis.setex(self._redis_key(key), self._ttl_seconds(), s3_path)
            return s3_path

        file_path = self._path_for_key(key)
        file_path.parent.mkdir(parents=True, exist_ok=True)
        with open(file_path, "wb") as f:
            f.write(image_bytes)

        redis = get_redis()
        redis.setex(self._redis_key(key), self._ttl_seconds(), str(file_path))
        return str(file_path)

    def _check_legacy_delete(self, key: str) -> None:
        # Pre-digest storage collapsed ':', '/' and '_' into the same name.
        # Never silently orphan or blindly delete an ambiguous legacy object.
        if ":" not in key:
            return  # Generated legacy cache keys always had a version prefix.
        old = key.replace(":", "_").replace("/", "_")
        if self.backend == "s3":
            try:
                self.s3_client.head_object(
                    Bucket=settings.s3_bucket, Key=f"garments/{old[:2]}/{old}.png"
                )
            except Exception as exc:
                code = getattr(exc, "response", {}).get("Error", {}).get("Code")
                if code in ("404", "NoSuchKey"):
                    return
                raise RuntimeError("GARMENT_CACHE_LEGACY_CHECK_FAILED") from None
        else:
            if len(old) + 4 > 255:
                return
            base = self.base_dir.resolve()
            legacy = base / old[:2] / f"{old}.png"
            if legacy.parent.is_symlink() or legacy.parent.resolve() != legacy.parent:
                raise LegacyCacheReviewRequired()
            try:
                legacy.lstat()
            except FileNotFoundError:
                return
        raise LegacyCacheReviewRequired()

    def delete(self, key: str) -> bool:
        key = self._validate_cache_key(key)
        removed = False
        redis = get_redis()

        if self.s3_client is not None:
            try:
                self.s3_client.delete_object(
                    Bucket=settings.s3_bucket,
                    Key=self._s3_key_for_cache(key),
                )
                removed = True
            except Exception as exc:
                logger.warning("s3_cache_delete_failed", extra={"error": str(exc), "key": key})
                raise
        else:
            file_path = self._path_for_key(key)
            if file_path.exists():
                file_path.unlink()
                removed = True

        redis.delete(self._redis_key(key))
        self._check_legacy_delete(key)
        return removed

    def purge_expired(self, limit: int = 1_000) -> dict[str, int | str]:
        """Delete stale physical cache assets. Run on a schedule, never on request paths."""
        bounded_limit = max(1, min(int(limit), 10_000))
        scanned = 0
        removed = 0
        if self.backend == "s3" and self.s3_client is not None:
            try:
                response = self.s3_client.list_objects_v2(
                    Bucket=settings.s3_bucket,
                    Prefix="garments/",
                    MaxKeys=bounded_limit,
                )
                expired_keys = [
                    {"Key": item["Key"]}
                    for item in response.get("Contents", [])
                    if item.get("LastModified") and self._is_expired(item["LastModified"].timestamp())
                ]
                scanned = len(response.get("Contents", []))
                if expired_keys:
                    self.s3_client.delete_objects(Bucket=settings.s3_bucket, Delete={"Objects": expired_keys, "Quiet": True})
                    removed = len(expired_keys)
            except Exception as exc:
                logger.warning("s3_cache_purge_failed", extra={"error": str(exc)})
            return {"backend": "s3", "scanned": scanned, "removed": removed}

        for file_path in self.base_dir.rglob("*.png"):
            if scanned >= bounded_limit:
                break
            scanned += 1
            try:
                if self._is_expired(file_path.stat().st_mtime):
                    file_path.unlink(missing_ok=True)
                    removed += 1
            except FileNotFoundError:
                continue
        return {"backend": "local", "scanned": scanned, "removed": removed}

    def health_check(self) -> dict:
        if self.backend == "s3" and self.s3_client is not None:
            test_key = f"garments/healthcheck/{os.getpid()}.txt"
            try:
                self.s3_client.put_object(
                    Bucket=settings.s3_bucket,
                    Key=test_key,
                    Body=b"ok",
                    ContentType="text/plain",
                )
                resp = self.s3_client.get_object(Bucket=settings.s3_bucket, Key=test_key)
                data = resp["Body"].read()
                self.s3_client.delete_object(Bucket=settings.s3_bucket, Key=test_key)
                return {"backend": "s3", "ok": data == b"ok"}
            except Exception as exc:
                return {"backend": "s3", "ok": False, "error": str(exc)}

        try:
            test_path = self.base_dir / "healthcheck.txt"
            test_path.write_text("ok", encoding="utf-8")
            ok = test_path.read_text(encoding="utf-8") == "ok"
            test_path.unlink(missing_ok=True)
            return {"backend": "local", "ok": ok}
        except Exception as exc:
            return {"backend": "local", "ok": False, "error": str(exc)}
