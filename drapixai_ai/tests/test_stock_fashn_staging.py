from __future__ import annotations

import hashlib
import json
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from fastapi import HTTPException
from rq.job import JobStatus

from drapixai_ai.api import ai_server
from drapixai_ai.configs.settings import settings
from drapixai_ai.services import lower_body_artifacts as artifacts
from drapixai_ai.services.admission_protocol import TryOnPreDispatchFailure, TryOnTerminalFailure
from drapixai_ai.services.tryon_service import TryOnService


class StockStagingTests(unittest.TestCase):
    def setUp(self):
        self.config = replace(settings, tryon_engine="fashn_vton", enable_lower_body=False)

    def test_worker_checks_bytes_and_manifest_against_trusted_pins(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            good_hash = hashlib.sha256(b"stock").hexdigest()
            with patch.object(artifacts, "STOCK_FILES", {"model.safetensors": (5, good_hash)}):
                weights = root / "model.safetensors"
                manifest = root / "model-manifest.json"
                identity = artifacts.stock_identity()
                weights.write_bytes(b"stock")
                manifest.write_text(json.dumps(identity), encoding="utf-8")
                self.assertEqual(artifacts.verify_lower_body_artifacts(root)["identity_sha256"],
                                 artifacts.canonical_sha256(identity))
                weights.write_bytes(b"other")
                with self.assertRaisesRegex(ValueError, "MODEL_FILE_INTEGRITY_FAILED"):
                    artifacts.verify_lower_body_artifacts(root)
                identity["files"]["model.safetensors"]["sha256"] = hashlib.sha256(b"other").hexdigest()
                manifest.write_text(json.dumps(identity), encoding="utf-8")
                with self.assertRaisesRegex(ValueError, "MODEL_FILE_PIN_MISMATCH"):
                    artifacts.read_fashn_artifacts(root, hash_contents=False)

    def test_queues_alone_cannot_mark_a_stock_worker_ready(self):
        name_prefix = f"fashn-upper-{artifacts.stock_upper_profile_digest(self.config)}-"
        def worker(name):
            return SimpleNamespace(name=name, get_state=lambda: "idle",
                                   queue_names=lambda: [self.config.queue_name])
        with patch.object(ai_server, "settings", self.config), patch.object(ai_server.Worker, "all") as workers:
            workers.return_value = [worker("old-worker")]
            self.assertFalse(ai_server._worker_ready(None))
            workers.return_value = [worker(name_prefix + "real-worker")]
            self.assertTrue(ai_server._worker_ready(None))
            workers.return_value.append(worker("unverified-worker"))
            self.assertFalse(ai_server._worker_ready(None))

    def test_readiness_requires_model_bundle_and_safety_artifacts(self):
        with (
            patch.object(ai_server, "settings", self.config),
            patch.object(ai_server, "read_fashn_artifacts") as verify,
            patch("drapixai_ai.services.output_safety.output_safety_artifacts_present") as safety_present,
        ):
            safety_present.return_value = True
            self.assertTrue(ai_server._model_ready())
            verify.assert_called_once_with(Path(self.config.fashn_weights_dir), hash_contents=False)
            safety_present.return_value = False
            self.assertFalse(ai_server._model_ready())
            verify.side_effect = ValueError("MODEL_FILE_PIN_MISMATCH")
            self.assertFalse(ai_server._model_ready())

    def test_lower_worker_must_identify_the_verified_model(self):
        config = replace(self.config, enable_lower_body=True, fashn_release_cells="tops:standard,bottoms:standard")
        def worker(role, queue):
            return SimpleNamespace(name=artifacts.worker_name_prefix(role, config) + "worker",
                                   get_state=lambda: "idle", queue_names=lambda: [queue])
        with patch.object(ai_server, "settings", config), patch.object(ai_server.Worker, "all") as workers:
            upper = worker("upper", config.queue_name)
            workers.return_value = [upper, worker("upper", config.lower_body_queue_name)]
            self.assertFalse(ai_server._worker_ready(None))
            workers.return_value = [upper, worker("lower", config.lower_body_queue_name)]
            self.assertTrue(ai_server._worker_ready(None))

    def test_only_stock_upper_settings_can_enter_the_private_queue(self):
        service = TryOnService.__new__(TryOnService)
        with patch("drapixai_ai.services.tryon_service.write_transient_bytes") as spool:
            with self.assertRaisesRegex(TryOnPreDispatchFailure, "STOCK_UPPER_PROFILE_REQUIRED"):
                service.enqueue_tryon("fixture", b"p", b"g", inference_steps=1,
                                      garment_type="upper", subscription_quota_reserved=True)
            spool.assert_not_called()

    def test_explicit_conflicting_category_and_legacy_cache_are_withheld(self):
        with patch.object(ai_server, "settings", self.config), patch.object(ai_server.garment_cache, "get") as get:
            self.assertEqual(ai_server._tryon_profile_type("upper", "button down"), "upper")
            for category in ("skirt", "dress", "unknown"):
                with self.subTest(category=category), self.assertRaises(HTTPException):
                    ai_server._tryon_profile_type("upper", category)
            with self.assertRaises(HTTPException):
                ai_server._get_tryon_garment("previous-version:merchant:sku", "upper")
            get.assert_not_called()
            key = f"{self.config.garment_cache_version}:merchant:sku"
            ai_server._get_tryon_garment(key, "upper")
            get.assert_called_once_with(key)

    def test_wrong_worker_result_cannot_be_delivered_or_charged(self):
        service = TryOnService.__new__(TryOnService)
        service.limiter = Mock()
        job = Mock()
        job.args = [{"user_id": "fixture", "count_local_quota_on_result": True,
                     "stock_profile_sha256": artifacts.stock_upper_profile_digest(self.config)}]
        job.get_status.return_value = JobStatus.FINISHED
        job.result = {"engine": "retired-worker", "output_image_ref": "test-reference"}
        with (
            patch("drapixai_ai.services.tryon_service.read_transient_bytes") as read,
            patch.object(service, "_discard_spool_file") as discard,
            patch.object(service, "_discard_terminal_job"),
            self.assertRaisesRegex(TryOnTerminalFailure, "WORKER_PROFILE_MISMATCH"),
        ):
            service.wait_for_result(job)
        read.assert_not_called()
        service.limiter.check_and_increment.assert_not_called()
        discard.assert_called_once_with("test-reference")

    def test_success_headers_show_verified_stock_model_and_category(self):
        manifest_digest = artifacts.canonical_sha256(artifacts.stock_identity())
        metadata = {
            "model_revision": artifacts.EXPECTED_MODEL_REVISIONS["model"][1],
            "model_category": "tops",
            "model_adapter": "none",
            "stock_profile_sha256": artifacts.stock_upper_profile_digest(self.config, manifest_digest),
        }
        headers = ai_server._stock_result_headers(metadata)
        self.assertEqual(headers["x-drapixai-stock-profile-sha256"], artifacts.stock_upper_profile_digest(self.config))
        self.assertEqual(headers["x-drapixai-model-category"], "tops")
        self.assertEqual(headers["x-drapixai-model-adapter"], "none")
        self.assertEqual(ai_server._stock_result_headers({}), {})
        lower = {key: value for key, value in metadata.items() if key != "stock_profile_sha256"}
        lower["model_category"] = "bottoms"
        lower_headers = ai_server._stock_result_headers(lower)
        self.assertEqual(lower_headers["x-drapixai-model-category"], "bottoms")
        self.assertNotIn("x-drapixai-stock-profile-sha256", lower_headers)
