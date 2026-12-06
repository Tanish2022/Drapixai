# DrapixAI AI Runtime Security Gate

## Selected stock FASHN runtime

The Standard service loads the pinned weights for FASHN VTON v1.5, DWPose, the human parser and the output safety checker from a read-only mount. Shopper requests supply images and a product identifier. Only the deployment controls model files, revisions and the safety policy. Inspect the [artifact manifest](../drapixai_ai/services/lower_body_artifacts.py), [safety checker](../drapixai_ai/services/output_safety.py) and [Standard profile](../deploy/release/standard-fashn-v15-upper-v1.env) for the exact selection.

Require a fresh dependency and image scan for the FASHN build. Existing incident records and security exceptions below describe the earlier runtime. Their results do not qualify the new image.

## Historical security reviews

### 3 November 2026 isolated remediation follow-up

The [remediation record](ai-security-remediation-2026-11-03.md) supersedes the
candidate versions and clearance claims in the historical sections below.
Both isolated candidates now pin Pillow 13; RTX additionally pins urllib3 2.8
and MessagePack 1.2.3. The reference-only candidate moves to Torch 2.13,
TorchVision 0.28 and setuptools 84.1. A narrow, hash-pinned rembg SAM validation
backport joins the existing Accelerate review candidate. CPU comparisons and
regressions pass. Hosted audits reduce 42 records to three, then to two; the
reference Torch/setuptools upgrade also removes two obsolete exceptions. The
contract-corrected commit passes five of six CI jobs, including the full
application suite; only the mandatory AI dependency audit fails on those two
findings. No new exception was added.
Serving requirements, model/quality code and production Dockerfile remain
unchanged. Both backports, actual Blackwell integration/image scans, independent
review and Standard GPU certification remain blocking; nothing here approves
public launch or claims the upstream findings are closed.

## 2 November 2026 dependency refresh

The [Task 8 assessment](release-dependency-task8-2026-11-02.md) records fresh
direct-pin advisory matches, including urllib3 2.7.0, MessagePack 1.2.1 and Pillow
12.3.0. The versions described below are historical remediation choices, not
current clearance. Serving/candidate requirements and existing exceptions remain
unchanged. Resolve applicability and fixes in an isolated candidate, then obtain
resolved dependency/image audits and Standard GPU quality/parity evidence before
promotion. Do not treat the API/web Node update as AI runtime approval.

## Historical model-loading rule

The earlier runtime loaded CatVTON, Stable Diffusion inpainting, and the VAE from local directories prepared from immutable Hugging Face revisions. Public requests may provide only person and garment images; they must never provide model IDs, checkpoint paths, custom pipelines, or serialized model files.

Pinned model revisions:

- `zhengchong/CatVTON@2969fcf85fe62f2036605716f0b56f0b81d01d79`
- `runwayml/stable-diffusion-inpainting@8a4288a76071f7280aedbdb3253bdb9e9d5d84bb`
- `stabilityai/sd-vae-ft-mse@31f26fdeee1355a5c34592e401dd41e45d25a493`

`python -m drapixai_ai.scripts.download_catvton` downloads those revisions and writes `models/model-lock.json`. RunPod preflight rejects missing or mismatched locks.

## Patched public-input libraries

The production requirements move public upload, image decode, and outbound HTTP handling to:

- `python-multipart==0.0.32`
- `Pillow==12.3.0`
- `requests==2.34.2`
- `rembg==2.0.69`

DrapixAI imports rembg as a library only. It does not install or expose the rembg HTTP server, URL-fetch endpoint, CORS middleware, or user-controlled `model_path`. The fixes for `PYSEC-2026-2274` and `GHSA-55v6-g8pm-pw4c` require rembg releases that also force NumPy 2.3+, which conflicts with the quality-proven NumPy/SciPy stack. Those two server-only advisories are therefore accepted as non-reachable until the full NumPy 2 migration passes the A100 quality gate.

PyTorch 2.12.1 requires `setuptools<82`, while `PYSEC-2026-3447` is fixed only in Setuptools 83. The advisory concerns Unicode-normalization bypasses while packaging source distributions on macOS. DrapixAI production runs on Ubuntu Linux, installs a prebuilt PyTorch wheel, does not build or publish source distributions at runtime, and never accepts package-manifest input from users. CI therefore suppresses that ID as deployment-inapplicable.

`GHSA-rrmf-rvhw-rf47` affects `torch.jit.script` in Torch through 2.12.1 and requires a local, low-privilege attacker. DrapixAI does not invoke `torch.jit.script`, does not accept Python or TorchScript from users, and runs only immutable locally prepared model artifacts. Torch 2.13 contains the fix, but the stable xFormers 0.0.35 build is tied to the quality-candidate Torch stack. CI temporarily suppresses this ID as non-reachable until a Torch 2.13-compatible xFormers release passes the A100 quality and latency gate. These four named IDs are the complete exception list; all other direct and transitive packages must pass the resolved dependency audit.

## Core runtime migration gate

### Open finding from September 15, 2026 CI

The exact-commit CI audit of `c5c48bd37df31650deb57453ffc23969e3ad6c34`
reports `PYSEC-2026-3804` (`CVE-2026-69112`, `GHSA-4j2p-28q2-5m79`)
in `accelerate==1.11.0`. The advisory describes path traversal and blocking
non-regular files through sharded-checkpoint `weight_map` entries. The audit
lists no fixed release. See the [advisory](https://osv.dev/vulnerability/PYSEC-2026-3804)
and [upstream proposed fix](https://github.com/huggingface/accelerate/pull/4138).

This finding remains open and is not added to the exception list. The older
clean-audit statement below is historical evidence, not the current result.

An isolated CPU-tested patch review candidate is now prepared under
`deploy/security/accelerate/`; see its `README.md` for exact-wheel provenance,
real-loader negative controls, Linux CI scope and remaining approval requirements.
It does not change any runtime requirements or audit exceptions. The original
version remains 1.11.0, so a version bump cannot hide the finding. Independent
review and exact-image GPU quality certification remain necessary before any
integration or promotion.

Rechecked September 19, 2026: Accelerate 1.15.0 exists, but its
[checkpoint loader](https://github.com/huggingface/accelerate/blob/v1.15.0/src/accelerate/utils/modeling.py#L1786-L1794)
still joins index values directly onto the checkpoint directory without the
proposed shard-path validation. The follow-up
[PR #4214](https://github.com/huggingface/accelerate/pull/4214), covering both
escaping paths and non-regular files, was closed without merging. The OSV
record's last-affected version of 1.14.0 is therefore not proof that 1.15.0 fixes
this loading behavior. Do not upgrade merely to move outside that scanner
version range; review and test the actual loader before claiming remediation.

Pinned local models reduce exposure but do not by themselves prove this loader
path safe. Closure requires reviewing the exact model-loading paths and artifacts,
testing a reviewed fix against traversal and non-regular shard files, and
certifying the resulting exact AI image for Standard SDK/direct quality,
three-tenant concurrency and the 50-case matrix. Do not promote an unverified
dependency upgrade or weaken quality thresholds to make the audit green.

Both CatVTON service launch scripts now run
`deploy/scripts/verify-model-artifacts.py` against the local attention, base and
VAE directories before importing the application. It refuses traversal or
absolute shard paths, links/reparse points, missing or non-regular shards,
duplicate/malformed index maps, and excessive index sizes. The deployment
requires materialized `local_dir` downloads; hub-cache symlink layouts must be
materialized during provisioning rather than permitted across the model mount.
No checkpoint bytes are deserialized or changed by this check.

This reduces exposure at the deployment boundary but does not patch Accelerate,
authenticate weight contents, cover direct Python invocations that bypass the
launch scripts, or stop a privileged host writer from replacing files after
validation. Keep model mounts read-only and restrict provisioning access.
The Linux CI test suite requires real FIFO/symlink rejection and both service
scripts to stop before application imports for unsafe indexes in each of the
three roots. A passing run must be recorded before treating this as verified.
GPU parity and an independent remediation review are still required; this check
does not authorize an audit exception or close the image/pentest gates.

The retired CatVTON runtime used Torch 2.4, TorchVision 0.19, xFormers 0.0.27, Transformers 4.46, and Diffusers 0.31. Several later advisories concern loading attacker-controlled checkpoints, custom model repositories, conversion utilities, or training paths that DrapixAI does not expose. Immutable local model loading reduces that exposure, but it does not make the old runtime a permanent security baseline.

`drapixai_ai/requirements.security-candidate.txt` defines the isolated upgrade candidate. Its Linux/Python 3.11 dependency set uses PyTorch 2.12.1's official CUDA 12.6 build, FastAPI 0.139, Uvicorn 0.40, and a resolved Starlette 1.3.1 runtime. Its complete resolved dependency graph has no known reachable advisories as of July 22, 2026, subject to the four documented exceptions above. It must not replace the proven runtime until an A100 validation run proves all of these:

The production RTX image removes `linux-libc-dev` and its dependent compiler
headers after system package upgrades. It also deletes duplicate Pillow,
MessagePack, urllib3, Setuptools, and uv distributions inherited from the base
image, then fails its build unless the patched Pillow, MessagePack, and urllib3
imports resolve from `/opt/drapixai-venv` at their exact approved versions.
These removals do not change model weights, inference settings, masks, scoring,
or image post-processing.

Prepare it with `bash deploy/runpod/prepare-security-candidate.sh`. That command performs the same full dependency audit in an isolated audit environment, writes only under `runtime/security-candidate`, validates a real xFormers CUDA kernel, and leaves the production `.venv` unchanged.

The public-launch workstation uses a separate Blackwell-native candidate because
its immutable base supplies Torch 2.11, TorchVision 0.26, and CUDA 12.8. Build it
from a clean exact release checkout with
`bash deploy/workstation/build-security-candidate.sh`. The Dockerfile continues
to default to the quality-proven requirements; the candidate uses
`requirements.rtx-pro-6000.security-candidate.txt`, receives a distinct tag and
runtime-channel label, and cannot overwrite `latest`. Building or scanning it is
not promotion. The exact candidate must pass the same direct/SDK, three-tenant,
and strict 50-case GPU gates before it can replace the proven runtime.

1. CatVTON loads without remote model fallback.
2. The fixed launch pair matches or exceeds the current SDK visual result.
3. Quality score remains at least `0.95` with no warnings.
4. Standard candidate count remains `1`.
5. Warm SDK end-to-end latency remains at most `12 seconds`.
6. Color, print/logo, sleeve, hem, pose, face, and body preservation pass manual review.
7. The strict 50-case matrix passes before the candidate becomes the production image.

Until this gate passes, public launch remains blocked rather than silently trading realism for a dependency upgrade.
## Earlier RTX PRO 6000 Blackwell container gate

Production uses a multi-stage pair: dependencies compile in digest-pinned `pytorch/pytorch:2.11.0-cuda12.8-cudnn9-devel@sha256:53ab3de62f6101d1e42f9be28623ab7a468a24c070d632f211ed576e30b6abd3`, while shoppers are served only from digest-pinned `pytorch/pytorch:2.11.0-cuda12.8-cudnn9-runtime@sha256:eee11b3b3872a8c838e35ef48f08b2d5def2080902c7f666831310ca1a0ef2be`. The final stage applies Ubuntu security updates and excludes compilers, Nsight profilers, uv build helpers, and the CUDA Java visual profiler. The Dockerfile asserts its Python 3.12, Torch 2.11, TorchVision 0.26, and CUDA 12.8 contract during build; `deploy/workstation/preflight.sh` also rejects an RTX host with an NVIDIA driver older than 570.

The AI artifact contains neither PostgreSQL nor Redis. Its default command starts only the FastAPI role; production Compose starts the worker from the same immutable image with an explicit command and connects both roles to the separately hardened private Redis service.

This is a platform migration, not a quality promotion. Before it may serve a shopper, the exact built image, release commit, and workstation must pass the existing direct/SDK parity, 0.95 quality, warning-free, under-12-second, three-tenant, and 50-case certification evidence. The legacy RunPod A100 runtime remains a reference-only path and is not allowed to substitute for this evidence.
