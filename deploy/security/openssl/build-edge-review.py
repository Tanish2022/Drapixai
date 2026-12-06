"""Assemble a review-only API or website image from a recorded local OCI manifest and two Debian packages."""

import argparse
import hashlib
import json
import re
import shutil
import subprocess
import tarfile
import tempfile
from pathlib import Path


DOCKERFILE = Path(__file__).with_name("Dockerfile.edge-review")
PACKAGE_VERSION = "3.5.9-1~deb13u1+drapixai1"
SHA256 = re.compile(r"[a-f0-9]{64}")


def docker_json(*args):
    return json.loads(subprocess.check_output(["docker", *args], encoding="utf-8"))


def export_layout(image, layout):
    """Read the Docker store through stdout and expose only OCI files to BuildKit."""
    layout.mkdir()
    with subprocess.Popen(["docker", "image", "save", "--platform", "linux/amd64", image], stdout=subprocess.PIPE) as p:
        with tarfile.open(fileobj=p.stdout, mode="r|*") as archive:
            for member in archive:
                name = member.name.removeprefix("./")
                if not member.isfile() or not (
                    name in {"index.json", "oci-layout"} or re.fullmatch(r"blobs/sha256/[a-f0-9]{64}", name)
                ):
                    continue
                dest = layout / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                with dest.open("xb") as out:
                    shutil.copyfileobj(archive.extractfile(member), out)
        while p.stdout.read(1024 * 1024):
            pass
        if p.wait():
            raise RuntimeError("Unable to export reviewed local parent image")


def verified_blob(layout, digest):
    algorithm, value = digest.split(":", 1)
    if algorithm != "sha256" or not SHA256.fullmatch(value):
        raise ValueError("Expected an immutable sha256 image digest")
    raw = (layout / "blobs" / algorithm / value).read_bytes()
    if hashlib.sha256(raw).hexdigest() != value:
        raise ValueError("Exported OCI blob differs from its recorded digest")
    return json.loads(raw)


def build(args):
    release = json.loads(args.parent_record.read_bytes())
    parent = release["images"][args.role]
    revision = release["commit"]
    if release["passed"] is not True or not re.fullmatch("[0-9a-f]{40}", revision):
        raise ValueError("Expected a completed parent build record with an exact revision")
    manifest = parent["linuxAmd64ManifestDigest"]
    config = parent["configDigest"]
    args.output.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory(dir=args.output) as scratch:
        work = Path(scratch).resolve()
        layout = work / "parent-oci"
        export_layout(parent["tag"], layout)
        if verified_blob(layout, manifest)["config"]["digest"] != config:
            raise ValueError("Parent manifest refers to an unexpected image config")
        baseline = verified_blob(layout, config)
        image_config = baseline["config"]
        if (baseline["os"], baseline["architecture"]) != ("linux", "amd64") or (
            image_config["Labels"].get("org.opencontainers.image.revision") != revision
            or image_config["User"] in ("", "0", "root")
        ):
            raise ValueError("Unexpected parent platform, user or release revision")

        context = work / "packages"
        context.mkdir()
        shutil.copyfile(DOCKERFILE, context / "Dockerfile")
        checksums = {}
        for line in (args.packages / "SHA256SUMS").read_text(encoding="utf-8").splitlines():
            digest, filename = line.split(maxsplit=1)
            checksums[filename.strip().removeprefix("*").removeprefix("./")] = digest
        build_args = []
        debs = {}
        for package, dest, arg in [
            ("libssl3t64", "libssl.deb", "LIBSSL_SHA256"),
            ("openssl-provider-legacy", "legacy.deb", "LEGACY_SHA256"),
        ]:
            filename = f"{package}_{PACKAGE_VERSION}_amd64.deb"
            source = args.packages / filename
            shutil.copyfile(source, context / dest)
            value = hashlib.sha256((context / dest).read_bytes()).hexdigest()
            if value != checksums.get(filename):
                raise ValueError(f"Backport checksum mismatch for {filename}")
            build_args.extend(["--build-arg", f"{arg}={value}"])
            debs[package] = value

        suffix = hashlib.sha256((manifest + "".join(debs.values())).encode()).hexdigest()[:16]
        tag = f"drapixai-openssl-review/{args.role}:{revision[:8]}-{suffix}"
        meta = (args.output / "metadata.json").resolve()
        subprocess.run([
            "docker", "buildx", "build", "--platform", "linux/amd64", "--network", "none",
            "--provenance=false", "--pull=false", "--load", "--metadata-file", str(meta),
            "--build-context", f"reviewed-edge-parent=oci-layout://./parent-oci@{manifest}",
            *build_args, "--tag", tag, "packages",
        ], cwd=work, check=True)
        metadata = json.loads(meta.read_bytes())
        descriptor = metadata["containerimage.descriptor"]
        if not descriptor["mediaType"].endswith("manifest.v1+json") and not descriptor["mediaType"].endswith("manifest.v2+json"):
            raise ValueError("Expected a single-platform image manifest")
        inspected = docker_json("image", "inspect", tag)[0]
        candidate_layout = work / "candidate-oci"
        export_layout(inspected["Id"], candidate_layout)
        manifest_config = verified_blob(candidate_layout, descriptor["digest"])["config"]["digest"]
        saved_config = verified_blob(candidate_layout, manifest_config)
        if inspected["Id"] not in {descriptor["digest"], manifest_config} or (
            saved_config["os"], saved_config["architecture"]
        ) != ("linux", "amd64"):
            raise ValueError("Unexpected candidate platform")
        labels = saved_config["config"]["Labels"]
        if labels.get("org.opencontainers.image.revision") != revision or any(
            labels.get(f"io.drapixai.openssl.{label}-deb.sha256") != debs[package]
            for label, package in [("libssl", "libssl3t64"), ("legacy-provider", "openssl-provider-legacy")]
        ):
            raise ValueError("Embedded candidate provenance differs from the build inputs")
        parent_layers = baseline["rootfs"]["diff_ids"]
        layers = inspected["RootFS"]["Layers"]
        if layers[:-1] != parent_layers or len(layers) != len(parent_layers) + 1:
            raise ValueError("Candidate must only add one package layer to the reviewed parent")
        for key in ["User", "WorkingDir", "Entrypoint", "Cmd", "Env", "ExposedPorts"]:
            if inspected["Config"].get(key) != image_config.get(key):
                raise ValueError(f"Parent runtime setting changed: {key}")
        candidate = {
            "role": args.role, "tag": tag, "sourceRevision": revision, "platform": "linux/amd64",
            "parentPlatformManifest": manifest, "parentConfig": config, "packageVersion": PACKAGE_VERSION,
            "packageSHA256": debs, "linuxAmd64ManifestDigest": descriptor["digest"],
            "configDigest": manifest_config, "localImageId": inspected["Id"],
            "parentLayersVerified": len(parent_layers), "deploymentApproved": False,
        }
        (args.output / "image.json").write_text(json.dumps(candidate, indent=2) + "\n", encoding="utf-8")
        print(json.dumps(candidate))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--role", choices=["api", "web"], required=True)
    cli.add_argument("--parent-record", type=Path, required=True)
    cli.add_argument("--packages", type=Path, required=True)
    cli.add_argument("--output", type=Path, required=True, help="New evidence directory")
    build(cli.parse_args())
