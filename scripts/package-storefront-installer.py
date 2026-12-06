"""Build or check the first-party npm installer archive without accessing a registry."""

import argparse
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import sys
import tarfile
import tempfile


ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / "packages/storefront-installer"
PUBLIC = ROOT / "apps/web/public"
MANIFEST = ROOT / "apps/web/app/lib/storefront-installer-release.json"
FILES = ("package.json", "cli.mjs", "templates/DrapixTryOn.jsx",
         "templates/DrapixTryOn.d.ts", "templates/route.js")
VERSION = "0.1.0"


def package_sources():
    sources = {}
    for name in FILES:
        path = PACKAGE / name
        if not path.is_file() or path.resolve() != path.absolute():
            raise ValueError(f"Expected an ordinary source file: {name}")
        # All entries are UTF-8 text. Normalize Windows checkouts to LF.
        sources[name] = path.read_text(encoding="utf-8").encode("utf-8")
    metadata = json.loads(sources["package.json"])
    allowed = {"name", "version", "description", "type", "bin", "files",
               "engines", "scripts", "private", "license"}
    if metadata.keys() - allowed or metadata.get("scripts", {}) != {"test": "node --test"}:
        raise ValueError("Review package metadata. Only the test script is allowed; the installer has no dependencies.")
    if (metadata.get("name") != "@drapixai/install" or metadata.get("version") != VERSION
            or metadata.get("bin") != {"drapixai-install": "./cli.mjs"}
            or metadata.get("type") != "module" or metadata.get("private") is not True
            or metadata.get("files") != ["cli.mjs", "templates"]):
        raise ValueError("Installer metadata differs from the reviewed release contract.")
    if not sources["cli.mjs"].startswith(b"#!/usr/bin/env node\n"):
        raise ValueError("The npm executable is missing its Node shebang.")
    return sources


def build_tar(sources):
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w", format=tarfile.USTAR_FORMAT) as archive:
        for name, content in sources.items():
            # TarInfo supplies zero mtime, uid, gid and empty owner names.
            entry = tarfile.TarInfo("package/" + name)
            entry.mode = 0o755 if name == "cli.mjs" else 0o644
            entry.size = len(content)
            archive.addfile(entry, io.BytesIO(content))
    return stream.getvalue()


def release(digest):
    path = f"/installers/drapixai-install-{VERSION}-{digest}.tgz"
    return {"archivePath": path, "sha256": digest, "version": VERSION}


def write_bytes(path, content):
    if path.exists() and path.read_bytes() == content:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        tmp.write(content)
        temp_path = Path(tmp.name)
    try:
        temp_path.chmod(0o644)
        os.replace(temp_path, path)
    finally:
        temp_path.unlink(missing_ok=True)


def run(write):
    payload = build_tar(package_sources())
    if write:
        stream = io.BytesIO()
        with gzip.GzipFile(fileobj=stream, mode="wb", filename="", mtime=0) as compressed:
            compressed.write(payload)
        archive = stream.getvalue()
        metadata = release(hashlib.sha256(archive).hexdigest())
        write_bytes(PUBLIC / metadata["archivePath"].lstrip("/"), archive)
        write_bytes(MANIFEST, (json.dumps(metadata, indent=2) + "\n").encode("utf-8"))
    metadata = json.loads(MANIFEST.read_text(encoding="utf-8"))
    digest = metadata.get("sha256", "") if isinstance(metadata, dict) else ""
    if not isinstance(digest, str) or not re.fullmatch(r"[a-f0-9]{64}", digest) or metadata != release(digest):
        raise ValueError("Invalid release manifest or archive path.")
    shipped = (PUBLIC / metadata["archivePath"].lstrip("/")).read_bytes()
    # Independently check both the distributed bytes and their decoded source,
    # so verification also works on a platform with a different zlib version.
    if hashlib.sha256(shipped).hexdigest() != digest or gzip.decompress(shipped) != payload:
        raise ValueError("Installer archive checksum or unpacked package does not match.")
    print(f"Verified {metadata['archivePath']} ({len(shipped)} bytes).")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true", help="Verify the public release against its sources.")
    mode.add_argument("--write", action="store_true", help="Build the archive and update its local release manifest.")
    args = parser.parse_args()
    try:
        run(args.write)
    except (OSError, ValueError) as error:
        sys.exit(f"Installer verification failed: {error}")
