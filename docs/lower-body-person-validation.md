# Lower-Body Person Validation

Updated: 2026-10-17. Internal implementation; real-photo accuracy is not certified.

## Intake Path

Lower-body person validation now requires framing plus pose evidence by default.
It runs at the AI API boundary and again in the worker pipeline before diffusion,
for both individual and batched lower-body jobs. Upper-body validation does not
initialize or call this backend. The result records whether pose was checked,
person count, backend and knee-angle measurements. No person images are added
to a persistent validation cache.

The adapter reuses the upstream FASHN DWPose `inference_detector` and
`inference_pose` functions and reads raw COCO WholeBody indices. It counts all
detected people, skips pose when zero or multiple people are detected, and
therefore does not use the generator wrapper's best-person selection or the
pose helper's whole-image fallback when no person box exists.

Upstream interface reviewed at commit
`7c0f10af3f91ad4048fe9729c470a13ef905d25a`:

- [Person detector](https://github.com/fashn-AI/fashn-vton-1.5/blob/7c0f10af3f91ad4048fe9729c470a13ef905d25a/src/fashn_vton/dwpose/onnxdet.py)
- [Raw pose helper](https://github.com/fashn-AI/fashn-vton-1.5/blob/7c0f10af3f91ad4048fe9729c470a13ef905d25a/src/fashn_vton/dwpose/onnxpose.py)

The adapter uses bounded-size images, CPU ONNX sessions, two intra-op threads,
one inter-op thread and serialized inference. Session construction is lazy and
serialized. There is no runtime download. Readiness and performance still need
testing in the actual lower-body deployment.

## Current Rejections

- No detected person or more than one detected person.
- Missing/low-confidence/non-finite/out-of-frame shoulders, hips, knees or ankles.
- Missing visible foot landmarks even if ankles are visible.
- Non-standing landmark order, substantial knee bend, crossed or overlapping legs.
- Side poses with insufficient hip separation, ankle clipping and visible hands
  over the central lower-body region.
- Invalid image framing, image data, pixel count or animation.

These are conservative geometric rules. Confidence and geometry thresholds need
reviewed real photos across supported body types and poses before launch.
Wrist checks and landmark confidence are not a general-purpose occlusion model;
bags, furniture, long tops and other concealed garments still need semantic
occlusion checks and real-data rejection tests. Learned pose detection can make
mistakes; synthetic keypoint tests do not establish photographic accuracy.

## Provisioning

The configured FASHN weights directory must include `model-manifest.json`, pinned
DWPose revision `548b5df25b84d9f4aac0611dfa1c2a7a12f15571` and these files:

```text
dwpose/yolox_l.onnx
dwpose/dw-ll_ucoco_384.onnx
```

Each checkpoint must match its manifest SHA-256 before ONNX sessions initialize.
Missing dependencies, manifests or checkpoints fail closed. The API returns
`503 LOWER_BODY_POSE_UNAVAILABLE` rather than blaming the user's photo for an
unprovisioned service. The lower-body API process, not only the worker, needs
the pose package dependencies and read-only access to these checkpoints.

`fashn-vton==1.5.0` was not available from PyPI when checked. The lower-worker
Docker recipe now uses the commit- and checksum-pinned source archive in
`drapixai_ai/requirements.lower-body-models.txt`, alongside the checksum-pinned
parser wheel. This corrects source availability; it is not a legal approval,
dependency audit, successful container build or GPU compatibility certification.

The existing lower runtime verifier still expects the older Torch 2.4 runtime,
while the current lower Docker recipe uses the newer Blackwell base. Reconciling
the target A100 runtime and its verifier remains a pending deployment task;
neither environment is certified by these offline changes.

## Diagnostic Mode And Release Evidence

Only the synthetic scaffold explicitly uses `require_pose=False`. Its result
contains `LOWER_BODY_POSE_NOT_CHECKED`, and `pose_checked` remains false. Public
requests do not expose a pose-bypass switch. The release evaluator refuses to
count a case as accepted without strict single-person DWPose validation evidence.

## Tests

```powershell
.\.venv\Scripts\python.exe -m unittest drapixai_ai.tests.test_lower_body_person_validation drapixai_ai.tests.test_lower_body_engine_routing drapixai_ai.tests.test_lower_body_release_evidence drapixai_ai.tests.test_adaptive_batching -v
```

Tests cover standing/mirrored poses, seated/bent/crossed/overlapping poses,
visibility, multiple people, crop/hand checks, corrupt checkpoint hashes,
malformed backend output, color/channel/coordinate mapping, no-detection fallback
prevention, missing backends and upper-body isolation. Model inference is mocked
for these unit tests; real ONNX image inference and accuracy remain pending.
