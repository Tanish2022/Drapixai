#!/usr/bin/env python3
"""One-way emergency stop for the production edge. No shell, Docker or network calls."""
import argparse
import fcntl
import os
from pathlib import Path
import re
import stat
import sys
import tempfile

ENV = Path(__file__).resolve().parents[1] / "env"
MODE = ENV / "edge-control" / "mode"
WAITLIST = b"waitlist\n"
API_FLAGS = ("DRAPIXAI_PUBLIC_REGISTRATION_ENABLED", "DRAPIXAI_PUBLIC_ENROLLMENT_ENABLED",
             "DRAPIXAI_FOUNDER_REGISTRATION_ENABLED", "DRAPIXAI_TRYON_INTAKE_ENABLED")
WEB_FLAGS = ("DRAPIXAI_PUBLIC_INDEXING",)
PROVIDER = "DRAPIXAI_RAZORPAY_BILLING_ENABLED"


def check(ok):
    if not ok:
        raise ValueError("invalid rollback configuration")


def read(path):
    info = path.lstat()
    check(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_size <= 1024 * 1024)
    check(info.st_uid == os.geteuid() and stat.S_IMODE(info.st_mode) == (0o644 if path == MODE else 0o600))
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "rb") as stream:
        check(os.path.samestat(info, os.fstat(stream.fileno())))
        return stream.read()


def closed(data, flags):
    # Only literal assignments. Never execute a file or expand credentials.
    check(b"\x00" not in data and b"\r" not in data.replace(b"\r\n", b""))
    seen = {}
    lines = data.splitlines(keepends=True)
    for i, line in enumerate(lines):
        if not line.strip() or line.lstrip().startswith(b"#"):
            continue
        key, sep, raw = line.rstrip(b"\r\n").partition(b"=")
        check(sep and re.fullmatch(rb"[A-Z_][A-Z_0-9]*", key))
        name = key.decode("ascii")
        check(name not in seen and not raw.endswith(b"\\"))
        if raw.startswith((b"'", b'"')):
            check(len(raw) >= 2 and raw.endswith(raw[:1]) and raw.count(raw[:1]) == 2)
        seen[name] = raw
        if name in flags:
            check(raw in (b"0", b"1"))
            lines[i] = line.replace(b"=1", b"=0")
    check(all(name in seen for name in flags))
    check(seen.get("NODE_ENV") == b"production")
    if flags == API_FLAGS:
        check(seen.get("DRAPIXAI_API_ENVIRONMENT") == b"live")
        check(seen.get(PROVIDER) in (b"0", b"1"))
        if seen["DRAPIXAI_PUBLIC_ENROLLMENT_ENABLED"] == b"1":
            check(seen[PROVIDER] == b"1")
    else:
        check(PROVIDER not in seen)
    return b"".join(lines)


def replace(path, before, after):
    if before == after:
        return
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".rollback-")
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(after)
            stream.flush()
            if path == MODE:
                os.fchmod(fd, 0o644)
            os.fsync(fd)
        check(read(path) == before)
        os.replace(tmp, path)
        parent = os.open(path.parent, os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            os.fsync(parent)
        finally:
            os.close(parent)
    finally:
        Path(tmp).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--dry-run", action="store_true")
    group.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    try:
        lock = os.open(ENV, os.O_DIRECTORY | os.O_NOFOLLOW)
    except OSError:
        print("Missing or unsafe production env directory.", file=sys.stderr)
        return 2
    try:
        return rollback(args, lock)
    finally:
        os.close(lock)


def rollback(args, lock):
    try:
        for directory in (ENV, MODE.parent):
            info = directory.lstat()
            check(stat.S_ISDIR(info.st_mode) and info.st_uid == os.geteuid() and not info.st_mode & 0o022)
        check(stat.S_IMODE(MODE.parent.lstat().st_mode) == 0o755)
        # Cooperative lock on the directory inode survives replacement of each file.
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        mode = read(MODE)
        check(mode in (b"normal\n", WAITLIST))
        plan = [(MODE, mode, WAITLIST)]
        for role, flags in (("api", API_FLAGS), ("web", WEB_FLAGS)):
            path = ENV / (role + ".production.env")
            before = read(path)
            plan.append((path, before, closed(before, flags)))
        changes = sum(old != new for _, old, new in plan)
    except (OSError, ValueError):
        print("Invalid, missing, unsafe or locked edge configuration. No changes.", file=sys.stderr)
        return 2
    if args.dry_run:
        print(f"Dry run: {changes} file(s) would change. Razorpay and webhooks unchanged.")
        return 0
    try:
        # ONE linearization point across API and web. If a later persistence
        # write fails, never reopen the latch. Repeat --apply after repair.
        for path, old, new in plan:
            replace(path, old, new)
        check(all(read(path) == new for path, _, new in plan))
    except (OSError, ValueError):
        print("Incomplete rollback. Verify the edge latch immediately and retry. Do not reopen.", file=sys.stderr)
        return 1
    print(f"Waitlist configured: {changes} file(s) changed. Razorpay and webhooks unchanged. Verify live probes.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
