from __future__ import annotations

import sys
import tempfile
import types
from pathlib import Path
from unittest.mock import Mock, patch

if "redis" not in sys.modules:
    redis_stub = types.ModuleType("redis")
    redis_stub.Redis = object
    sys.modules["redis"] = redis_stub
if "rq" not in sys.modules:
    rq_stub = types.ModuleType("rq")
    rq_stub.Queue = object
    sys.modules["rq"] = rq_stub

from drapixai_ai.configs.settings import settings
from drapixai_ai.services.garment_cache import GarmentCache, LegacyCacheReviewRequired


class MemoryRedis:
    def __init__(self) -> None:
        self.values: dict[str, bytes] = {}

    def get(self, key: str):
        return self.values.get(key)

    def setex(self, key: str, _ttl: int, value: str) -> None:
        self.values[key] = value.encode("utf-8")

    def delete(self, key: str) -> int:
        return 1 if self.values.pop(key, None) is not None else 0


def main() -> None:
    redis = MemoryRedis()
    original_dir = settings.garment_cache_dir
    original_backend = settings.garment_cache_backend
    try:
        with tempfile.TemporaryDirectory(prefix="drapixai-cache-delete-") as isolated:
            temporary_dir = str(Path(isolated) / "cache")
            object.__setattr__(settings, "garment_cache_dir", temporary_dir)
            object.__setattr__(settings, "garment_cache_backend", "local")
            with patch("drapixai_ai.services.garment_cache.get_redis", return_value=redis):
                cache = GarmentCache()
                key = "v3:test:shopify-1:shirt:hash"
                stored_path = Path(cache.put(key, b"test-image"))
                assert stored_path.is_file()
                assert cache.get(key) is not None
                assert cache.delete(key) is True
                assert not stored_path.exists()
                assert cache.get(key) is None
                assert f"garment:{key}" not in redis.values

                other = cache.put("v3:other:shirt:hash", b"other-image")
                redis.setex(f"garment:{key}", 60, other)
                assert cache.get(key) is None
                assert Path(other).read_bytes() == b"other-image"

                old = Path(temporary_dir) / "v3" / "v3_test_shopify-1_shirt_hash.png"
                old.parent.mkdir(exist_ok=True)
                old.write_bytes(b"old")
                redis.setex(f"garment:{key}", 60, str(old))
                assert cache.get(key) is None
                current = Path(cache.put(key, b"current"))
                try:
                    cache.delete(key)
                except LegacyCacheReviewRequired:
                    assert old.read_bytes() == b"old"
                    assert not current.exists()
                    assert f"garment:{key}" not in redis.values
                else:
                    raise AssertionError("Ambiguous legacy object must block deletion acknowledgement")

                # No live storage. A forged pointer in the correct bucket
                # and prefix must still be bound to the requested digest.
                provider = Mock()
                fixture = types.SimpleNamespace(s3_bucket="fixture", garment_cache_ttl_seconds=60)
                with patch("drapixai_ai.services.garment_cache.settings", fixture), \
                        patch.object(cache, "backend", "s3"), patch.object(cache, "s3_client", provider):
                    expected = cache._s3_key_for_cache(key)
                    foreign = cache._s3_key_for_cache("v3:other:shirt:hash")
                    redis.setex(f"garment:{key}", 60, f"s3://fixture/{foreign}")
                    provider.head_object.return_value = {"Metadata": {"drapixai-expires-at": "4102444800"}}
                    provider.get_object.return_value = {"Body": Mock(read=lambda: b"expected")}
                    assert cache.get(key).image_bytes == b"expected"
                    provider.head_object.assert_called_once_with(Bucket="fixture", Key=expected)
                    provider.get_object.assert_called_once_with(Bucket="fixture", Key=expected)
                    try:
                        cache.delete(key)
                    except LegacyCacheReviewRequired:
                        provider.delete_object.assert_called_once_with(Bucket="fixture", Key=expected)
                        provider.delete_object.reset_mock()
                    else:
                        raise AssertionError("Unconfirmed S3 cleanup must not succeed")
                    provider.head_object.side_effect = PermissionError()
                    try:
                        cache.delete(key)
                    except RuntimeError as error:
                        assert str(error) == "GARMENT_CACHE_LEGACY_CHECK_FAILED"
                    else:
                        raise AssertionError("S3 access failure must not count as absence")
                    provider.delete_object.assert_called_once_with(Bucket="fixture", Key=expected)
                    provider.delete_object.reset_mock()
                    missing = Exception()
                    missing.response = {"Error": {"Code": "404"}}
                    provider.head_object.side_effect = missing
                    assert cache.delete(key)
                    provider.delete_object.assert_called_once_with(Bucket="fixture", Key=expected)

                # Security regression: reject invalid/traversal keys and out-of-root Redis pointers.
                for bad_key in ("../escape", "v3:brand\\..\\secret", "v3:null\x00byte", ""):
                    try:
                        cache.get(bad_key)
                    except ValueError as exc:
                        assert str(exc) == "INVALID_GARMENT_CACHE_KEY"
                    else:
                        raise AssertionError(f"Expected rejection for invalid cache key: {bad_key!r}")

                outside_file = Path(temporary_dir).parent / "outside-secret.png"
                outside_file.write_bytes(b"outside")
                try:
                    redis.setex(f"garment:{key}", 60, str(outside_file))
                    assert cache.get(key) is None
                finally:
                    outside_file.unlink(missing_ok=True)
    finally:
        object.__setattr__(settings, "garment_cache_dir", original_dir)
        object.__setattr__(settings, "garment_cache_backend", original_backend)

    print("Garment cache deletion validation passed.")


if __name__ == "__main__":
    main()
