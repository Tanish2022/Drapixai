"""Read-only stock and offline DRAP contracts. Never import code from an export."""
from __future__ import annotations

import hashlib
import json
import os
import re
import stat
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from functools import lru_cache
from pathlib import Path
from tempfile import TemporaryDirectory, gettempdir

from drapixai_ai.services.lower_body_artifacts import (
    EXPECTED_MODEL_REVISIONS, STOCK_FILES, canonical_sha256, sha256_file,
)
from drapixai_ai.services.output_safety import SAFETY_FILES

NATIVE_SIZE = {"standard": (576, 864), "hd": (864, 1296)}
CATEGORIES = ("tops", "bottoms", "one-piece")
CELLS = {f"{family}:{quality}" for family in CATEGORIES for quality in NATIVE_SIZE}
CHECKPOINT = "model.safetensors"
MANIFEST = "model-manifest.json"
DRAP_SUPPORT_FILES = {
    **{f"output-safety/{name}": digest for name, digest in SAFETY_FILES.items()},
    "garment-preprocessing/u2net.onnx": "8d10d2f3bb75ae3b6d527c77944fc5e7dcd94b29809d47a739a7a728a912b491",
}
DRAP_POSE = {name: STOCK_FILES[name][1] for name in ("dwpose/yolox_l.onnx", "dwpose/dw-ll_ucoco_384.onnx")}
DRAP_RUNTIME = {"torch": "2.11.0", "cuda": "12.8", "patch_size": 12, "precision": "bf16"}
DRAP_VERSION = "1.0.0"
AUXILIARY = {
    **{name: digest for name, (_, digest) in STOCK_FILES.items() if name != CHECKPOINT},
    **DRAP_SUPPORT_FILES,
}
RUNTIME = {"fashn_vton": "1.5.0", "torch": "2.11.0", "cuda": "12.8", "patch_size": 12,
           "positions": "fashn-v1.5-native", "precision": "bf16"}
SHA = re.compile("[0-9a-f]{64}")


def fine_tuned(config) -> bool:
    mode = config.fashn_package_mode
    if mode == "stock" and not config.fashn_package_sha256:
        return False
    if mode != "finetuned" or not SHA.fullmatch(config.fashn_package_sha256):
        raise ValueError("MODEL_PACKAGE_PIN_REQUIRED")
    return True


def release_cells(config) -> frozenset[str]:
    fine = fine_tuned(config)
    if getattr(config, "release_profile", "") == "standard-fashn-v15-upper-v1":
        if fine or config.fashn_release_cells not in ("", "tops:standard"):
            raise ValueError("MODEL_RELEASE_CELLS_INVALID")
    if not config.fashn_release_cells and not fine:
        return frozenset({"tops:standard"})
    values = config.fashn_release_cells.split(",")
    cells = frozenset(values)
    if (len(cells) != len(values) or not cells <= CELLS
            or (not fine and not cells <= {"tops:standard", "bottoms:standard"})
            or (not config.enable_lower_body and any(c.startswith("bottoms:") for c in cells))):
        raise ValueError("MODEL_RELEASE_CELLS_INVALID")
    return cells


def code_digests() -> dict[str, str]:
    source = Path(__file__).resolve().parents[1]
    preprocessing = [*sorted((source / "preprocess").glob("*.py")),
                     source / "services/garment_preprocessor.py", source / "services/garment_rules.py"]
    return {
        "preprocessing_sha256": canonical_sha256({p.relative_to(source).as_posix(): sha256_file(p) for p in preprocessing}),
        "scorer_sha256": sha256_file(source / "quality/tryon_scorer.py"),
    }


def _unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("MODEL_MANIFEST_DUPLICATE_KEY")
    return result


def _check_path(path: Path, directory: bool) -> os.stat_result:
    info = path.lstat()
    if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & 0x400:
        raise ValueError("MODEL_ARTIFACT_LINK_REJECTED")
    if not (stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode) and info.st_nlink == 1):
        raise ValueError("MODEL_ARTIFACT_TYPE_INVALID")
    return info


def _snapshot(root: Path) -> tuple:
    # Inspect ancestors too, before resolving anything through a symlink or junction.
    for parent in reversed(root.parents):
        _check_path(parent, True)
    names = {CHECKPOINT, MANIFEST, *AUXILIARY}
    directories = {directory for name in names for directory in Path(name).parents}
    snapshot = []
    for relative in sorted(directories, key=lambda p: len(p.parts)):
        directory = root / relative
        _check_path(directory, True)
        children = {Path(name).name for name in names if Path(name).parent == relative}
        folders = {p.name for p in directories if p != relative and p.parent == relative}
        if {p.name for p in directory.iterdir()} != children | folders:
            raise ValueError("MODEL_FILE_SET_MISMATCH")
        for name in sorted(children):
            info = _check_path(directory / name, False)
            snapshot.append((str(relative / name), info.st_dev, info.st_ino, info.st_size,
                             info.st_mtime_ns, info.st_ctime_ns))
    return tuple(snapshot)


@lru_cache(maxsize=4)
def _verified_bytes(root: Path, pin: str, snapshot: tuple) -> tuple[str, frozenset[str]]:
    # Share hashes between readiness probes only for an unchanged read-only mount.
    with (root / MANIFEST).open("rb") as handle:
        raw = handle.read(1024 * 1024 + 1)
    if len(raw) > 1024 * 1024 or hashlib.sha256(raw).hexdigest() != pin:
        raise ValueError("MODEL_MANIFEST_PIN_MISMATCH")
    doc = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique)
    fixed = {"schema_version": 1, "architecture": "fashn-vton-1.5",
             "base_revision": EXPECTED_MODEL_REVISIONS["model"][1], "checkpoint": CHECKPOINT,
             "dwpose": {"revision": EXPECTED_MODEL_REVISIONS["dwpose"][1]}, "runtime": RUNTIME,
             **code_digests()}
    if (not isinstance(doc, dict) or set(doc) != {*fixed, "package_id", "cells", "files"}
            or any(canonical_sha256(doc[k]) != canonical_sha256(v) for k, v in fixed.items())
            or not isinstance(doc["package_id"], str)
            or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,95}", doc["package_id"])):
        raise ValueError("MODEL_MANIFEST_INCOMPATIBLE")
    cells = doc["cells"]
    if not isinstance(cells, dict) or not cells or not cells.keys() <= CELLS:
        raise ValueError("MODEL_CELLS_INVALID")
    for key, dimensions in cells.items():
        width, height = NATIVE_SIZE[key.split(":")[1]]
        if canonical_sha256(dimensions) != canonical_sha256({"width": width, "height": height}):
            raise ValueError("MODEL_CELL_SIZE_INVALID")
    files = doc["files"]
    if not isinstance(files, dict) or set(files) != {CHECKPOINT, *AUXILIARY}:
        raise ValueError("MODEL_FILE_SET_MISMATCH")
    for name, record in files.items():
        if (not isinstance(record, dict) or set(record) != {"size", "sha256"}
                or type(record["size"]) is not int or record["size"] < 1
                or not isinstance(record["sha256"], str) or not SHA.fullmatch(record["sha256"])
                or (name == CHECKPOINT and record["sha256"] == STOCK_FILES[CHECKPOINT][1])
                or (name == CHECKPOINT and record["sha256"] in DRAP_CHECKPOINTS)
                or (name in AUXILIARY and record["sha256"] != AUXILIARY[name])
                or (root / name).stat().st_size != record["size"] or sha256_file(root / name) != record["sha256"]):
            raise ValueError("MODEL_FILE_INTEGRITY_FAILED")
    if _snapshot(root) != snapshot:
        raise ValueError("MODEL_PACKAGE_CHANGED")
    return doc["package_id"], frozenset(cells)


def verify_package(root: Path, config) -> dict:
    if not fine_tuned(config):
        raise ValueError("MODEL_FINETUNED_MODE_REQUIRED")
    enabled = release_cells(config)
    root = root.absolute()
    try:
        package_id, supported = _verified_bytes(root, config.fashn_package_sha256, _snapshot(root))
    except (OSError, RecursionError, UnicodeError, json.JSONDecodeError):
        raise ValueError("MODEL_PACKAGE_UNREADABLE") from None
    if not enabled <= supported:
        raise ValueError("MODEL_CELL_NOT_IN_PACKAGE")
    if not os.getenv("U2NET_HOME") or Path(os.environ["U2NET_HOME"]).absolute() != root / "garment-preprocessing":
        raise ValueError("MODEL_PREPROCESSOR_PATH_MISMATCH")
    return {"package_id": package_id, "identity_sha256": config.fashn_package_sha256,
            "cells": sorted(enabled)}


def check_runtime(*, drap_quality: str | None = None) -> None:
    from importlib.metadata import version
    import torch

    if drap_quality is None:
        runtime, distribution, expected = RUNTIME, "fashn-vton", RUNTIME["fashn_vton"]
    elif drap_quality in DRAP_STAGES:
        runtime, distribution, expected = DRAP_RUNTIME, f"drap-vton-{drap_quality}", DRAP_VERSION
    else:
        raise ValueError("INVALID_QUALITY")
    if (version(distribution) != expected or torch.__version__.split("+")[0] != runtime["torch"]
            or torch.version.cuda != runtime["cuda"]):
        raise RuntimeError("MODEL_RUNTIME_INCOMPATIBLE")


# V3 is a detached, code-reviewed manifest. The shipped SHA256.json is an
# inventory, never an authority for which checkpoint may serve a given stage.
# V1 and the network worker deliberately cannot select this offline loader.
@dataclass(frozen=True)
class DrapStage:
    filename: str
    sha256: str
    steps: int
    width: int
    height: int


DRAP_STAGES = {
    "standard": (
        DrapStage("drap_vton_standard.safetensors",
                  "eb9c036cd9b7273804d7c68973816b6ac1204c201ce1fb60bfb97e033eacb698", 30, 576, 864),
    ),
    "hd": (
        DrapStage("drap_vton_stage1.safetensors",
                  "6b437181f59b400b4fca27085d45e827bf7d0af9f59aa9faffcaddaf3db222a4", 28, 576, 864),
        DrapStage("drap_vton_stage2_hd.safetensors",
                  "41353a3f03fee67004f7017af591d781c12acd4b2f3608bfb54e1e43c66c0156", 2, 864, 1296),
    ),
}
DRAP_CHECKPOINTS = frozenset(s.sha256 for stages in DRAP_STAGES.values() for s in stages)
DRAP_INVENTORIES = {
    "standard": "fd65bee61a72d1df5ed08d6dfb435cf367bcf581778fe9c59aa8e8677d59795e",
    "hd": "4f8ad34e9b8cbc3acf5150ea0d1cb2e31f2af985b0672f8ffdf2052786501ede",
}


def drap_support_manifest() -> dict:
    """External assets only. DWPose travels inside each verified export."""
    return {"schema_version": 1, "scope": "drap_vton", "files": dict(DRAP_SUPPORT_FILES)}


def drap_manifest(quality: str) -> dict:
    """Canonical V3 schema. No field, including rights, is trusted from the export."""
    if not isinstance(quality, str) or quality not in DRAP_STAGES:
        raise ValueError("INVALID_QUALITY")
    stages = DRAP_STAGES[quality]
    source = Path(__file__).resolve().parents[1]
    return {
        "schema_version": 3, "package_id": f"drap-vton-{quality}-{DRAP_VERSION}",
        "architecture": "drap-vton", "quality": quality,
        "base_revision": EXPECTED_MODEL_REVISIONS["model"][1],
        "dwpose_revision": EXPECTED_MODEL_REVISIONS["dwpose"][1],
        "inventory_sha256": DRAP_INVENTORIES[quality],
        "stages": [asdict(stage) for stage in stages],
        "runtime": {**DRAP_RUNTIME, "distribution": f"drap-vton-{quality}", "version": DRAP_VERSION,
                    "positions": "xy-divide-1.5-stage2" if quality == "hd" else "native",
                    "attention": "length-gain-7776-15552" if quality == "hd" else "native",
                    "pose_device": "cpu", "compile": False},
        "schedule": {"type": "rectified-flow", "mu": 1.5, "guidance": 1.5, "cfg_steps": 29,
                     "transition": "bicubic-clean-seed-plus-one" if quality == "hd" else None},
        "commercial_rights": "pending", "purpose": "offline-evaluation",
        "cells": sorted(f"{category}:{quality}" for category in CATEGORIES),
        "adapter_sha256": sha256_file(source / "engines/drap_vton.py"),
        "pose_adapter_sha256": sha256_file(source / "services/lower_body_pose.py"),
        "dwpose": dict(DRAP_POSE), "support": drap_support_manifest(), **code_digests(),
    }


def _tree(root: Path, names: set[str]) -> dict:
    if ".." in root.parts:
        raise ValueError("MODEL_ARTIFACT_PATH_INVALID")
    dirs = {parent for name in names for parent in Path(name).parents}
    snapshot = {}
    for path in [*reversed(root.parents), root]:
        info = _check_path(path, True)
        snapshot[path] = (info.st_dev, info.st_ino)
    for relative in sorted(dirs, key=lambda p: len(p.parts)):
        folder = root / relative
        info = _check_path(folder, True)
        snapshot[folder] = _stamp(info)
        children = {Path(name).name for name in names if Path(name).parent == relative}
        folders = {p.name for p in dirs if p != relative and p.parent == relative}
        if {p.name for p in folder.iterdir()} != children | folders:
            raise ValueError("MODEL_FILE_SET_MISMATCH")
        for child in children:
            snapshot[folder / child] = _stamp(_check_path(folder / child, False))
    return snapshot


def _stamp(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def _open_artifact(path: Path):
    flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    if os.open not in os.supports_dir_fd:
        # Windows verification uses reparse checks and file identity around each open.
        return os.fdopen(os.open(path, flags), "rb")
    # Linux inference must also refuse a symlink substituted for a parent
    # between enumeration and open. Resolve each component relative to a held fd.
    folder = os.open(path.anchor, os.O_RDONLY | os.O_DIRECTORY)
    try:
        for part in path.parts[1:-1]:
            child = os.open(part, flags | os.O_DIRECTORY, dir_fd=folder)
            os.close(folder)
            folder = child
        return os.fdopen(os.open(path.name, flags, dir_fd=folder), "rb")
    finally:
        os.close(folder)


def _read_pinned(path: Path, digest: str, *, expected=None, size=None, target=None, capture=False):
    """Hash and copy the same open descriptor. Never reopen a verified source to load tensors."""
    before = _stamp(_check_path(path, False))
    if expected is not None and before != expected:
        raise ValueError("MODEL_PACKAGE_CHANGED")
    if size is not None and before[2] != size:
        raise ValueError("MODEL_FILE_INTEGRITY_FAILED")
    data = bytearray()
    hasher = hashlib.sha256()
    with _open_artifact(path) as source:
        if _stamp(os.fstat(source.fileno())) != before:
            raise ValueError("MODEL_PACKAGE_CHANGED")
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            hasher.update(chunk)
            if capture:
                if len(data) + len(chunk) > 1024 * 1024:
                    raise ValueError("MODEL_MANIFEST_INCOMPATIBLE")
                data.extend(chunk)
            if target is not None:
                target.write(chunk)
        if _stamp(os.fstat(source.fileno())) != before or _stamp(_check_path(path, False)) != before:
            raise ValueError("MODEL_PACKAGE_CHANGED")
    if hasher.hexdigest() != digest:
        raise ValueError("MODEL_FILE_INTEGRITY_FAILED")
    return bytes(data)


def _drap_inventory(root: Path, quality: str) -> dict:
    if ".." in root.parts:
        raise ValueError("MODEL_ARTIFACT_PATH_INVALID")
    for directory in [*reversed(root.parents), root]:
        _check_path(directory, True)
    raw = _read_pinned(root / "SHA256.json", DRAP_INVENTORIES[quality], capture=True)
    files = json.loads(raw, object_pairs_hook=_unique)
    if not isinstance(files, dict):
        raise ValueError("MODEL_MANIFEST_INCOMPATIBLE")
    for name, entry in files.items():
        if (not re.fullmatch(r"[a-zA-Z0-9_.-]+(?:/[a-zA-Z0-9_.-]+)*", name)
                or set(name.split("/")) & {".", ".."} or not isinstance(entry, dict)
                or set(entry) != {"bytes", "sha256"} or type(entry["bytes"]) is not int
                or entry["bytes"] <= 0 or not isinstance(entry["sha256"], str)
                or not SHA.fullmatch(entry["sha256"])):
            raise ValueError("MODEL_MANIFEST_INCOMPATIBLE")
    pinned = {"weights/" + stage.filename: stage.sha256 for stage in DRAP_STAGES[quality]}
    pinned.update({"weights/" + k: v for k, v in DRAP_POSE.items()})
    if (set(k for k in files if k.startswith("weights/")) != pinned.keys()
            or any(files[k]["sha256"] != v for k, v in pinned.items())):
        raise ValueError("MODEL_STAGE_MISMATCH")
    return files


def _copy_checked(path, destination, name, sha, snapshot, size=None):
    if destination is None or name is None:
        _read_pinned(path, sha, expected=snapshot[path], size=size)
        return
    output = destination / name
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("xb") as handle:
        _read_pinned(path, sha, expected=snapshot[path], size=size, target=handle)
    output.chmod(0o400)


def _check_export(root, quality, destination=None):
    files = _drap_inventory(root, quality)
    names = set(files) | {"SHA256.json"}
    original = _tree(root, names)
    _read_pinned(root / "SHA256.json", DRAP_INVENTORIES[quality], expected=original[root / "SHA256.json"])
    for name, item in files.items():
        dest = name.removeprefix("weights/") if name.startswith("weights/") else None
        _copy_checked(root / name, destination, dest, item["sha256"], original, item["bytes"])
    if original != _tree(root, names):
        raise ValueError("MODEL_PACKAGE_CHANGED")
    return files


def inspect_drap_export(root: Path, quality: str) -> dict:
    """Inventory diagnostic only. This cannot return a loadable or dispatchable identity."""
    manifest = drap_manifest(quality)
    files = _check_export(root.absolute(), quality)
    return {"inventory_sha256": manifest["inventory_sha256"], "verified_files": len(files),
            "commercial_rights": manifest["commercial_rights"], "public_ready": False,
            "support_verified": False}


def _verify_drap(root, assets, manifest, destination=None):
    if not isinstance(manifest, dict) or "quality" not in manifest:
        raise ValueError("MODEL_MANIFEST_INCOMPATIBLE")
    quality = manifest["quality"]
    trusted = drap_manifest(quality)
    if manifest != trusted or canonical_sha256(manifest) != canonical_sha256(trusted):
        raise ValueError("MODEL_MANIFEST_INCOMPATIBLE")
    root, assets = root.absolute(), assets.absolute()
    extra = trusted["support"]["files"]
    support = _tree(assets, set(extra))
    for name, sha in extra.items():
        _copy_checked(assets / name, destination, name, sha, support)
    files = _check_export(root, quality, destination)
    if support != _tree(assets, set(extra)):
        raise ValueError("MODEL_PACKAGE_CHANGED")
    return trusted, files


def verify_drap_package(root: Path, assets: Path, manifest: dict, *, public: bool = False) -> dict:
    """Offline verification only. Neither package has commercial or launch approval."""
    if public is not False:
        raise ValueError("MODEL_COMMERCIAL_RIGHTS_UNAPPROVED")
    verified, _ = _verify_drap(root, assets, manifest)
    return {"manifest": verified, "identity_sha256": canonical_sha256(verified), "public_ready": False}


@contextmanager
def drap_load_snapshot(root: Path, assets: Path, manifest: dict):
    """Private disposable data-only copy for path-based ONNX/safetensors loaders."""
    parent = Path(os.environ.get("DRAPIXAI_OFFLINE_SCRATCH") or gettempdir()).resolve(strict=True)
    if any(parent.is_relative_to(p.resolve()) for p in (root, assets)):
        raise ValueError("MODEL_ARTIFACT_PATH_INVALID")
    with TemporaryDirectory(prefix="drap-offline-", dir=parent) as tmp:
        isolated = Path(tmp)
        verified, files = _verify_drap(root, assets, manifest, isolated)
        yield isolated, verified, files
