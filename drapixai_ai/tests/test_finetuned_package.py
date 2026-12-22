"""Text-only integrity fixtures. No tensor deserialization or model downloads."""
import hashlib
import json
import os
import stat
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from drapixai_ai.api import ai_server
from drapixai_ai.configs.settings import settings
from drapixai_ai.engines import fashn_vton
from drapixai_ai.services import fashn_package as package
from drapixai_ai.services.lower_body_artifacts import EXPECTED_MODEL_REVISIONS, STOCK_FILES, worker_name_prefix
from drapixai_ai.services.tryon_service import TryOnService
from drapixai_ai.services.admission_protocol import TryOnPreDispatchFailure


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


class PackageTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve() / "fixture"
        self.root.mkdir()
        self.manifest = self.root / package.MANIFEST
        self.checkpoint = self.root / package.CHECKPOINT
        self.pose = self.root / "dwpose/yolox_l.onnx"
        files = {}
        for index, name in enumerate([package.CHECKPOINT, *package.AUXILIARY]):
            data = f"unit test marker {index:02d}".encode()
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
            files[name] = {"sha256": digest(data), "size": len(data)}
        for mocked in (patch.object(package, "AUXILIARY", {k: files[k]["sha256"] for k in package.AUXILIARY}),
                       patch.dict(os.environ, {"U2NET_HOME": str(self.root / "garment-preprocessing")})):
            mocked.start()
            self.addCleanup(mocked.stop)
        self.document = {
            "schema_version": 1, "package_id": "text-fixture", "architecture": "fashn-vton-1.5",
            "checkpoint": package.CHECKPOINT, "base_revision": EXPECTED_MODEL_REVISIONS["model"][1],
            "dwpose": {"revision": EXPECTED_MODEL_REVISIONS["dwpose"][1]}, "files": files,
            "runtime": dict(package.RUNTIME), **package.code_digests(),
            "cells": {"tops:standard": {"width": 576, "height": 864},
                      "one-piece:hd": {"width": 864, "height": 1296}},
        }
        self.config = self.pin(self.document)

    def pin(self, doc):
        raw = json.dumps(doc).encode()
        self.manifest.write_bytes(raw)
        return replace(settings, fashn_package_mode="finetuned", fashn_weights_dir=str(self.root),
                       fashn_package_sha256=digest(raw), fashn_release_cells="tops:standard,one-piece:hd")

    def test_deployment_schema_matches_runtime_contract(self):
        path = Path(__file__).resolve().parents[2] / "deploy/scripts/fashn-package-v1.schema.json"
        schema = json.loads(path.read_text(encoding="utf-8"))
        properties = schema["properties"]
        self.assertEqual(set(schema["required"]), self.document.keys())
        self.assertEqual(properties.keys(), self.document.keys())
        for key, field in properties.items():
            if "const" in field:
                self.assertEqual(field["const"], self.document[key])
        self.assertEqual(set(properties["files"]["required"]), self.document["files"].keys())
        self.assertEqual(properties["files"]["maxProperties"], len(self.document["files"]))
        self.assertEqual(properties["cells"]["properties"].keys(), package.CELLS)
        for cell, field in properties["cells"]["properties"].items():
            size = schema["$defs"][field["$ref"].split("/")[-1]]["const"]
            self.assertEqual((size["width"], size["height"]), package.NATIVE_SIZE[cell.split(":")[1]])

    def test_missing_or_external_preprocessor_home_rejected(self):
        for home in ("", str(self.root.parent)):
            with patch.dict(os.environ, {"U2NET_HOME": home}), self.assertRaisesRegex(ValueError, "PREPROCESSOR"):
                package.verify_package(self.root, self.config)

    def test_success_then_corruption_withholds_ready_and_cannot_register_a_stock_worker(self):
        identity = package.verify_package(self.root, self.config)
        self.assertEqual(identity["identity_sha256"], self.config.fashn_package_sha256)
        with patch.object(ai_server, "settings", self.config), patch.object(ai_server, "get_redis"), \
                patch.object(ai_server, "check_runtime"), patch.object(ai_server.Worker, "all") as workers:
            worker = SimpleNamespace(get_state=lambda: "idle", queue_names=lambda: [self.config.queue_name],
                                     name=worker_name_prefix("upper", settings) + "fixture")
            workers.return_value = [worker]
            self.assertEqual(ai_server.ready(None).status_code, 503)
            worker.name = worker_name_prefix("upper", self.config) + "fixture"
            self.assertEqual(ai_server.ready(None).status_code, 200)
            self.checkpoint.write_bytes(b"!" * self.checkpoint.stat().st_size)
            self.assertEqual(ai_server.ready(None).status_code, 503)

    def test_missing_manifest_never_loads_stock_or_admits_work(self):
        self.manifest.unlink()
        with patch.object(fashn_vton, "settings", self.config), patch.object(fashn_vton, "verify_lower_body_artifacts") as stock, \
                patch("drapixai_ai.services.tryon_service.settings", self.config), \
                patch("drapixai_ai.services.tryon_service.write_transient_bytes") as spool:
            engine = fashn_vton.FashnVTONEngine()
            with self.assertRaises(ValueError):
                engine.load()
            self.assertFalse(engine.loaded)
            stock.assert_not_called()
            service = TryOnService.__new__(TryOnService)
            service.limiter = Mock()
            with self.assertRaises(TryOnPreDispatchFailure):
                service.enqueue_tryon("fixture", b"person", b"cloth")
            service.limiter.has_capacity.assert_not_called()
            spool.assert_not_called()

    def test_release_requires_external_pin_and_supported_cell(self):
        for change in [{"fashn_package_sha256": ""}, {"fashn_package_sha256": "a" * 64},
                       {"fashn_release_cells": "tops:hd"}, {"fashn_release_cells": ""},
                       {"fashn_package_mode": "stock"}, {"fashn_package_mode": "typo"}]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                package.verify_package(self.root, replace(self.config, **change))

    def test_pinned_but_incompatible_schema_and_dimensions(self):
        for change in [{"architecture": "other"}, {"base_revision": "0" * 40}, {"schema_version": True},
                       {"package_id": "../escape"}, {"unknown": 1}, {"checkpoint": "../other"},
                       {"runtime": {**package.RUNTIME, "cuda": "old"}}, {"scorer_sha256": "a" * 64},
                       {"preprocessing_sha256": "b" * 64}, {"cells": {"sari:standard": {}}},
                       {"cells": {**self.document["cells"], "one-piece:hd": {"width": 576, "height": 864}}}]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                package.verify_package(self.root, self.pin({**self.document, **change}))

    def test_unlisted_missing_or_swapped_files(self):
        extra = self.root / "other.bin"
        extra.write_text("test")
        with self.assertRaises(ValueError):
            package.verify_package(self.root, self.config)
        extra.unlink()
        first, second = self.checkpoint.read_bytes(), self.pose.read_bytes()
        self.checkpoint.write_bytes(second)
        self.pose.write_bytes(first)
        with self.assertRaisesRegex(ValueError, "INTEGRITY"):
            package.verify_package(self.root, self.config)
        self.checkpoint.write_bytes(first)
        with self.assertRaisesRegex(ValueError, "INTEGRITY"):
            package.verify_package(self.root, self.config)
        self.pose.unlink()
        with self.assertRaises(ValueError):
            package.verify_package(self.root, self.config)

    def test_manifest_cannot_repin_safety_or_substitute_stock(self):
        safety = "output-safety/safety_checker/config.json"
        for name, value in [(package.CHECKPOINT, STOCK_FILES[package.CHECKPOINT][1]), (safety, "0" * 64)]:
            with self.subTest(name=name), patch.dict(self.document["files"][name], sha256=value), self.assertRaises(ValueError):
                package.verify_package(self.root, self.pin(self.document))

    def test_symlinks_and_windows_reparse_points_rejected_before_open(self):
        original = Path.lstat
        for target in (self.root, self.manifest, self.pose.parent, self.pose, self.checkpoint):
            for mode, attrs in [(stat.S_IFLNK, 0), (stat.S_IFREG, 0x400)]:
                def linked(path):
                    return SimpleNamespace(st_mode=mode, st_file_attributes=attrs) if path == target else original(path)
                with self.subTest(path=target.name, mode=mode), patch.object(Path, "lstat", linked), \
                        self.assertRaisesRegex(ValueError, "LINK_REJECTED"):
                    package.verify_package(self.root, self.config)
