# Task 18 — Workstation handover and GPU test preparation

6 November update. The owner expects delivery around 8 November. Use the
[current workstation arrival plan](workstation/arrival-plan-2026-11-08.md)
for the next execution sequence, including the latest AI review image findings,
four pending migrations and the Neon CPU deployment override. The dated records
below retain their original evidence scope.

3 November security follow-up: use the
[AI remediation record](ai-security-remediation-2026-11-03.md) with sanitized
review head `8f5fbd0eb5a920b6e96067aec6ca292f9d7b223a`. Pillow/transport and
reference-only Torch/setuptools fixes are isolated candidates. The exact passed
Linux Accelerate and SAM review artifacts are retained privately with verified
digests; neither is approved or installed in the serving environment. Preserve
the original private working tree and provision host secrets separately; the
public clone contains sample operator/resource presets. Do not treat either the
old snapshot below or a green subset of CI as approval to serve an unqualified
candidate. Independent review, exact Blackwell integration/image scans and
Standard direct/SDK GPU/quality/isolation acceptance remain required.

29 October 2026. **Local handover prepared; target-machine execution pending.**
The last confirmed workstation delivery/setup was pending. No Ubuntu host,
private address, SSH identity, remote project or GPU execution is verified by
this packet. No installation, connection, migration, inference, public launch,
provider permission change or credential export was performed.

## Start here

| Material | Purpose |
| --- | --- |
| [Source and secret transfer](workstation/task18/source-and-secret-transfer.md) | Preserve current dirty work, restore/review safely and provision Linux credentials separately |
| [Arrival and deployment sequence](workstation/task18/arrival-and-deployment.md) | Inspect hardware, secure the host, connect privately, stage CPU services and qualify GPU execution |
| [GPU test sequence](workstation/task18/gpu-test-plan.md) | Test tools, real quality/isolation/capacity acceptance and failure drills |
| [Context for the next operator/chat](workstation/task18/operator-handover.md) | Current decisions, evidence boundaries and the next safe actions |
| [Blank fixture plan](workstation/task18/fixture-plan.template.json) | Fifty unfilled quality slots and four tenant slots; **no rights-cleared media or credentials** |

## Preservation result

The source-only snapshot and verification receipt are prepared under ignored
`runtime/launch-evidence/task18-20261029/`. Its `source-manifest.json` identifies
the exact included files, byte hashes, Git/index metadata, tracked deletions and
explicit exclusions. The source copy is scanned before packaging. The archive
is read back against every included hash. Consult the final `report.json` for
actual counts, snapshot digest and the verification outcome.

This is a local recovery snapshot of the working tree, **not** a clean release,
whole-machine backup, credential backup or completed workstation transfer. It
does not include ignored runtime evidence/models/databases, installed libraries,
Git object history or private account sessions. The original checkout/index is
preserved; nothing was committed, pushed, reset, cleaned, moved or deleted.
Keep this private company source bundle restricted. A signature/independently
verified delivery channel is still needed before trusting it on another machine;
a SHA-256 file alone cannot establish the sender's identity.

The current base is `bfa3dc96eef9d392638e5331249d8026aed1d1cf` on
`codex/public-launch-rc1`. The checkout contains substantial uncommitted and
untracked work. A plain clone of that commit will miss it. Review/reconcile the
snapshot against that base before creating the clean, scanned release commit
required by workstation preflight and release evidence.

## Non-negotiable baseline

`deploy/release/standard-catvton-rc1.env` SHA-256:
`b732cd2b227a34a9bdfb65ff08cbacb3abd87846be589ba1a58e98199a012762`.
Keep the pinned model/code/base/VAE revisions; Standard upper-body, one candidate,
22 steps, guidance 2.5, 768x1024 inference, approved mask/scoring/color/lighting/
polish and final 1024x1365 PNG behavior. Safety checks remain enabled; adaptive
batching remains off and the baseline max batch is three. Lower-body stays off.

No model/runtime substitution, threshold reduction or inference tuning is part
of migration. The security candidate remains separate from the baseline until
scanned and qualified on actual target hardware. Existing preflight's driver
floor and `nvidia-smi` probe do not prove full architecture/kernel/dependency
compatibility, model provenance, security or visual realism.

## Current blocking inputs

- Delivered host acceptance, intended disk layout/encryption and independent
  backup destination; private network identity and the owner-controlled SSH key.
- Reviewed clean release commit, exact image digests/scans and a qualified
  NVIDIA driver/container/PyTorch stack for the delivered GPU edition.
- Linux-specific secret/identity provisioning. Windows DPAPI/CNG credentials
  cannot be treated as portable Linux credentials. Keep the laptop originals
  until verified cutover/recovery and separately approved revocation.
- The live Neon branch has the earlier 12-migration evidence; the 13th Shopify
  token migration/new runtime-table grant is still pending. Do not repeat older
  “all migrations applied” statements against the later source schema.
- Approved topology choices: on-host PostgreSQL versus existing Neon must be
  reconciled; the Windows staging S3 identity needs a separately reviewed Linux
  identity; the managed staging bucket already exists. Do not provision duplicate
  stores or recreate resources merely by following a stale setup section.
- Rights-cleared test media, supporting-model/commercial rights, assigned
  reviewers and live legal/security/privacy/operations approval. The owner has
  no separate written CatVTON commercial permission yet; paid or free business
  pilots are not cleared by this packet.

## Verification boundary

Local checks verify source preservation/readback, document links, blank fixture
consistency and selected existing CPU benchmark/model/profile verifier behavior.
They do not establish hardware delivery, model installation, real simultaneous
requests, network isolation, Ubuntu access, clinical/physical fit, visual realism
or any of the original 22 launch-gate passes. No actual test images are bundled.

Follow the [18-task tracker](pre-gpu-task-tracker.md) for open live/provider/
reviewer work. Preparation of Task 18 does not make all 18 tasks, the 15 work
packages or the 22 launch gates complete.

## Official setup references checked 29 October 2026

- [OpenAI remote connections](https://learn.chatgpt.com/docs/remote-connections): supported SSH project setup and handoff depend on a connected host and matching saved repository project; availability must be checked in the actual app/account.
- [OpenAI Codex CLI](https://learn.chatgpt.com/docs/codex/cli): install/authenticate on the remote host rather than assuming laptop credentials/sessions transfer.
- [Ubuntu OpenSSH](https://ubuntu.com/server/docs/how-to/security/openssh-server/): validate changes and keep a working access/recovery path before restarting SSH.
- [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) and [CUDA compatibility](https://docs.nvidia.com/deploy/cuda-compatibility/latest/index.html): select the supported host/container combination and qualify the actual application; do not install an arbitrary latest CUDA stack over the pinned release.
