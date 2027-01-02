"""Prove that two disposable Linux containers can exchange and remove real spool references.

Run from the repository with a local Docker engine and the pinned Python image
already present. Only the spool mount is taken from each AI service definition.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import uuid


IMAGE = "python:3.12-slim-bookworm@sha256:34386ef0cb081344d7ec1c103ba398e6e9f64e9ab3a1509accc92a4e24a07258"
SPOOL = "/dev/shm/drapixai-tryon-spool"
PRODUCTION = "deploy/docker-compose.ai.yml"
STAGING = "deploy/staging/docker-compose.ai.yml"
WORKSTATION = "deploy/staging/docker-compose.workstation-cache.yml"


def probe(phase: str, references: list[str]) -> None:
    from drapixai_ai.services.transient_spool import delete_transient, read_transient_bytes, write_transient_bytes

    spool = Path(SPOOL)
    uid = int(os.environ["EXPECTED_SPOOL_UID"])
    assert uid in (1001, 10001) and os.getuid() == os.getgid() == uid
    directory = spool.stat()
    assert directory.st_uid == directory.st_gid == uid and directory.st_mode & 0o777 == 0o700
    mounts = [line.split(" - ") for line in Path("/proc/self/mountinfo").read_text().splitlines()]
    assert any(before.split()[4] == SPOOL and after.split()[0] == "tmpfs" for before, after in mounts)
    if phase == "submit":
        print(write_transient_bytes(b"fixture-person"), write_transient_bytes(b"fixture-garment"))
    elif phase == "render":
        person, garment = references
        assert read_transient_bytes(person) == b"fixture-person"
        assert read_transient_bytes(garment) == b"fixture-garment"
        assert delete_transient(person) and delete_transient(garment)
        print(write_transient_bytes(b"fixture-preview"))
    elif phase == "collect":
        (result,) = references
        assert read_transient_bytes(result) == b"fixture-preview"
        assert delete_transient(result)
    elif phase != "check-empty":
        raise ValueError(f"Unknown probe phase {phase}")
    if phase in ("collect", "check-empty"):
        assert not any(spool.iterdir()), "Synthetic files survived cleanup"


def docker(*args: str, cwd: Path) -> str:
    # Ignore operator Compose/project/env overrides. The CLI uses its selected local context.
    env = {k: v for k, v in os.environ.items() if k.upper() in (
        "PATH", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SYSTEMROOT", "WINDIR",
        "TEMP", "TMP", "COMSPEC", "PATHEXT", "PROGRAMFILES", "PROGRAMDATA", "XDG_RUNTIME_DIR", "DOCKER_CONFIG",
    )}
    return subprocess.run(
        ["docker", *args], cwd=cwd, env=env, check=True, timeout=90, text=True, stdout=subprocess.PIPE,
    ).stdout.strip()


def fixture_services(config: dict, source: Path, uid: int) -> dict:
    services = {}
    volumes = {}
    for role in ("ai-api", "ai-worker"):
        original = config["services"][role]
        spool_path = original["environment"]["DRAPIXAI_TRANSIENT_SPOOL_DIR"]
        mounts = [mount for mount in original["volumes"] if mount["target"] == spool_path]
        assert spool_path == SPOOL and len(mounts) == 1, f"{role} needs one volume at its configured spool path"
        mount = mounts[0]
        assert mount["type"] == "volume" and not mount.get("read_only")
        key = mount["source"]
        volume = config["volumes"][key]
        options = volume["driver_opts"]
        assert volume["driver"] == "local" and not volume.get("external")
        assert options["type"] == options["device"] == "tmpfs" and set(options) == {"type", "device", "o"}
        assert all(re.fullmatch(r"size=\d+[kmg]?|[ug]id=\d+|mode=[0-7]+|nodev|nosuid|noexec", option)
                   for option in options["o"].split(","))
        # Omitting the rendered name ensures Compose creates a new volume unique to this run.
        volumes[key] = {"driver": "local", "driver_opts": options}
        assert original.get("user", "10001:10001") == f"{uid}:{uid}"
        services[role] = {
            "image": IMAGE, "user": f"{uid}:{uid}", "network_mode": "none", "read_only": True,
            "cap_drop": ["ALL"], "security_opt": ["no-new-privileges:true"],
            "mem_limit": "96m", "memswap_limit": "96m", "pids_limit": 32,
            "entrypoint": ["python", "-B", "-c", "import time; time.sleep(300)"],
            "environment": {"DRAPIXAI_TRANSIENT_SPOOL_DIR": spool_path, "EXPECTED_SPOOL_UID": str(uid)},
            "volumes": [mount, {"type": "bind", "source": str(source), "target": "/fixture", "read_only": True}],
        }
    return {"services": services, "volumes": volumes}


def run() -> None:
    root = Path(__file__).resolve().parents[2]
    with tempfile.TemporaryDirectory(prefix="drapixai-spool-fixture-") as directory:
        work = Path(directory)
        endpoint = docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}", cwd=work)
        if not endpoint.startswith(("unix:///", "npipe:////./pipe/")):
            raise RuntimeError("Select a local Docker context for this fixture")
        docker("image", "inspect", "--format", "{{.Id}}", IMAGE, cwd=work)
        for relative in (PRODUCTION, STAGING, WORKSTATION, "deploy/release/drap-vton-standard-v3.env",
                         "deploy/release/standard-fashn-v15-upper-v1.env"):
            (work / relative).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(root / relative, work / relative)
        (work / "deploy/env").mkdir()
        for profile in ("production", "staging"):
            shutil.copyfile(root / f"deploy/env/ai.{profile}.example", work / f"deploy/env/ai.{profile}.env")
        (work / "fixture.env").write_text(
            f"DRAPIXAI_AI_RELEASE_IMAGE={IMAGE}\nDRAPIXAI_REDIS_IMAGE={IMAGE}\nDRAPIXAI_REDIS_PASSWORD=fixture\n"
        )
        source = work / "source"
        for relative in ("configs/settings.py", "services/logger.py", "services/transient_spool.py"):
            destination = source / "drapixai_ai" / relative
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(root / "drapixai_ai" / relative, destination)
        shutil.copyfile(__file__, source / "probe.py")

        for profile, files in (("production", [PRODUCTION]), ("staging", [STAGING]), ("workstation", [STAGING, WORKSTATION])):
            project = "spool-" + uuid.uuid4().hex
            compose = ["compose", "--env-file", "fixture.env", "--project-name", project]
            inputs = [arg for filename in files for arg in ("-f", filename)]
            rendered = docker(*compose, *inputs, "config", "--format", "json", cwd=work)
            (work / "fixture.json").write_text(json.dumps(fixture_services(json.loads(rendered), source, 1001 if profile == "production" else 10001)))
            fixture = [*compose, "-f", "fixture.json"]

            def execute(role: str, phase: str, *refs: str) -> str:
                return docker(*fixture, "exec", "-T", role, "python", "-B", "/fixture/probe.py",
                              "probe", phase, *refs, cwd=work)

            try:
                docker(*fixture, "up", "--detach", "--pull", "never", cwd=work)
                input_refs = execute("ai-api", "submit").split()
                result_ref = execute("ai-worker", "render", *input_refs)
                execute("ai-api", "collect", result_ref)
                execute("ai-worker", "check-empty")
            finally:
                docker(*fixture, "down", "--timeout", "1", "--volumes", cwd=work)
            print(f"PASS {profile}: shared tmpfs input, result and cleanup across both roles")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run this test with Python assertions enabled")
    if len(sys.argv) > 2 and sys.argv[1] == "probe":
        probe(sys.argv[2], sys.argv[3:])
    elif len(sys.argv) == 1:
        run()
    else:
        raise SystemExit("Usage: python deploy/scripts/test-shared-transient-spool.py")
