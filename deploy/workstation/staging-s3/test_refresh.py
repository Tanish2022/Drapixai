import contextlib
import io
import json
import os
import stat
import subprocess
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import refresh


class RefreshTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime.now(timezone.utc)
        self.value = {"Version": 1, "AccessKeyId": "fixture-id", "SecretAccessKey": "fixture-key",
                      "SessionToken": "fixture-token", "Expiration": (self.now + timedelta(minutes=15)).isoformat()}

    def test_only_provider_fields_are_published(self):
        raw = json.dumps(dict(self.value, Extra="fixture-private-value")).encode()
        self.assertEqual(refresh.checked_session(raw, self.now), self.value)

    def test_invalid_provider_output_cannot_leak_credentials(self):
        for key, value in [("Version", True), ("SessionToken", "  "), ("Expiration", "fixture-key"),
                           ("Expiration", self.now.replace(tzinfo=None).isoformat()),
                           ("Expiration", (self.now + timedelta(seconds=250)).isoformat()),
                           ("Expiration", (self.now + timedelta(minutes=30)).isoformat())]:
            with self.subTest(key=key, value=value), self.assertRaisesRegex(ValueError, "^Invalid session response$"):
                refresh.checked_session(json.dumps(dict(self.value, **{key: value})), self.now)

    def test_atomic_replace_and_cleanup_on_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)
            # Exercise the real file replace even when the test runner is non-root or Windows.
            owner = SimpleNamespace(st_uid=0, st_gid=65532)
            with patch.object(os, "fstat", return_value=owner), patch.object(os, "fchmod", create=True) as mode:
                refresh.publish(path, self.value)
                self.assertEqual(mode.call_args.args[1], 0o440)
                with patch.object(os, "replace", side_effect=OSError("fixture")), self.assertRaises(OSError):
                    refresh.publish(path, dict(self.value, SessionToken="fixture-changed"))
            self.assertEqual([p.name for p in path.iterdir()], ["session.json"])
            self.assertEqual(json.loads((path / "session.json").read_text()), self.value)

    def test_helper_failure_preserves_session_and_hides_error(self):
        with patch.object(refresh, "check_paths"), patch.object(refresh.subprocess, "run",
            side_effect=subprocess.CalledProcessError(1, "fixture-key")), patch.object(refresh, "publish") as write:
            errors = io.StringIO()
            with contextlib.redirect_stderr(errors):
                self.assertEqual(refresh.main(), 1)
            self.assertNotIn("fixture-key", errors.getvalue())
            write.assert_not_called()

    @unittest.skipUnless(os.name == "posix" and os.geteuid() == 0 and os.getegid() == 65532,
                         "requires isolated Linux test container running as 0:65532 with /tmp on tmpfs")
    def test_linux_tmpfs_permissions_and_replacement(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            key = root / "client.key"
            key.write_bytes(b"synthetic-fixture")
            key.chmod(0o600)
            directory = root / "sessions"
            directory.mkdir()
            directory.chmod(0o750)
            with patch.object(refresh, "OUTPUT", directory), patch.object(refresh, "IDENTITY", root):
                refresh.check_paths()
                refresh.publish(directory, self.value)
                session_file = directory / "session.json"
                old = session_file.stat()
                self.assertEqual((old.st_uid, old.st_gid, stat.S_IMODE(old.st_mode)), (0, 65532, 0o440))
                refresh.publish(directory, dict(self.value, SessionToken="second-fixture"))
                self.assertNotEqual(old.st_ino, session_file.stat().st_ino)
                self.assertEqual(json.loads(session_file.read_bytes())["SessionToken"], "second-fixture")
                key.chmod(0o640)
                with self.assertRaises(PermissionError):
                    refresh.check_paths()
                directory.chmod(0o777)
                with self.assertRaises(PermissionError):
                    refresh.check_paths()


if __name__ == "__main__":
    unittest.main()
