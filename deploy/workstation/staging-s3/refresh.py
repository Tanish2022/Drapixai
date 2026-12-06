"""Publish a fresh Roles Anywhere session for the private staging API."""

import json
import os
from datetime import datetime, timezone
from pathlib import Path
import stat
import subprocess
import sys
import tempfile


OUTPUT = Path("/run/drapixai/staging-s3")
IDENTITY = Path("/etc/drapixai/staging-s3")
API_GROUP = 65532
RA = "arn:aws:rolesanywhere:ap-south-1:323965931786"
COMMAND = [
    "/usr/local/bin/aws_signing_helper", "credential-process",
    "--region", "ap-south-1", "--session-duration", "900",
    "--trust-anchor-arn", RA + ":trust-anchor/d74aba83-7e91-41d9-9727-652b968273aa",
    "--profile-arn", RA + ":profile/a15e5850-4082-4e70-ada6-c4d770c85cdc",
    "--role-arn", "arn:aws:iam::323965931786:role/drapixai-cpu-staging-storage",
    "--certificate", str(IDENTITY / "client.crt"), "--private-key", str(IDENTITY / "client.key"),
]


def checked_session(raw, now):
    fields = ("AccessKeyId", "SecretAccessKey", "SessionToken", "Expiration")
    try:
        value = json.loads(raw)
        if type(value["Version"]) is not int or value["Version"] != 1:
            raise ValueError()
        if any(not isinstance(value[k], str) or not value[k].strip() for k in fields):
            raise ValueError()
        expiry = datetime.fromisoformat(value["Expiration"].replace("Z", "+00:00"))
        # Refreshes are five minutes apart; the API rejects more than 16 minutes.
        if not 300 < (expiry - now).total_seconds() <= 960:
            raise ValueError()
    except (KeyError, TypeError, ValueError, OverflowError):
        raise ValueError("Invalid session response") from None
    return {k: value[k] for k in ("Version", *fields)}


def publish(directory, session):
    descriptor, temporary = tempfile.mkstemp(dir=directory, prefix=".refresh-")
    try:
        with os.fdopen(descriptor, "wb") as f:
            f.write(json.dumps(session).encode())
            f.flush()
            owner = os.fstat(f.fileno())
            if (owner.st_uid, owner.st_gid) != (0, API_GROUP):
                raise PermissionError("Unexpected publisher owner/group")
            os.fchmod(f.fileno(), 0o440)
        os.replace(temporary, directory / "session.json")
    finally:
        Path(temporary).unlink(missing_ok=True)


def check_paths():
    directory = OUTPUT.lstat()
    if (directory.st_uid, directory.st_gid, directory.st_mode) != (0, API_GROUP, stat.S_IFDIR | 0o750):
        raise PermissionError("Unexpected runtime directory permissions")
    fs_type = subprocess.check_output(["/usr/bin/findmnt", "-n", "-o", "FSTYPE", "-T", OUTPUT], timeout=5)
    if fs_type.strip() != b"tmpfs":
        raise PermissionError("Expected tmpfs")
    key = (IDENTITY / "client.key").lstat()
    if key.st_uid != 0 or not stat.S_ISREG(key.st_mode) or stat.S_IMODE(key.st_mode) not in (0o400, 0o600):
        raise PermissionError("Unexpected private key permissions")


def main():
    phase = "host paths"
    try:
        check_paths()
        phase = "certificate authentication"
        result = subprocess.run(COMMAND, check=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                stdin=subprocess.DEVNULL, env={"PATH": "/usr/bin:/bin"}, timeout=30)
        phase = "session validation"
        session = checked_session(result.stdout, datetime.now(timezone.utc))
        phase = "atomic session publication"
        publish(OUTPUT, session)
    except (OSError, ValueError, subprocess.SubprocessError):
        # Provider responses and parse errors can contain credential material.
        print(f"Staging storage refresh failed during {phase}", file=sys.stderr)
        return 1
    print(f"Published staging storage session expiring {session['Expiration']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
