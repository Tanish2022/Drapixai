"""Read-only FASHN v1.5 full-checkpoint contract. Never import code from a package."""
from __future__ import annotations

import hashlib
import json
import os
import re
import stat
from functools import lru_cache
from pathlib import Path

from drapixai_ai.services.lower_body_artifacts import (
    EXPECTED_MODEL_REVISIONS, STOCK_FILES, canonical_sha256, sha256_file,
)
from drapixai_ai.services.output_safety import SAFETY_FILES

NATIVE_SIZE = {"standard": (576, 864), "hd": (864, 1296)}
CATEGORIES = ("tops", "bottoms", "one-piece")
CELLS = {f"{family}:{quality}" for family in CATEGORIES for quality in NATIVE_SIZE}
CHECKPOINT = "model.safetensors"
MANIFEST = "model-manifest.json"
AUXILIARY = {
    **{name: digest for name, (_, digest) in STOCK_FILES.items() if name != CHECKPOINT},
    **{f"output-safety/{name}": digest for name, digest in SAFETY_FILES.items()},
    "garment-preprocessing/u2net.onnx": "8d10d2f3bb75ae3b6d527c77944fc5e7dcd94b29809d47a739a7a728a912b491",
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


def check_runtime() -> None:
    from importlib.metadata import version
    import torch

    if (version("fashn-vton") != RUNTIME["fashn_vton"] or torch.__version__.split("+")[0] != RUNTIME["torch"]
            or torch.version.cuda != RUNTIME["cuda"]):
        raise RuntimeError("MODEL_RUNTIME_INCOMPATIBLE")
