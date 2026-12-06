# AI dependency remediation — 3 November 2026

**Compatible fixes are prepared and CPU-tested; public launch remains blocked.**
This is engineering remediation evidence, not independent penetration testing,
reviewer approval, an incident investigation or certification of a deployed GPU
image. The original Standard CatVTON serving code, requirements, Dockerfile,
model pins, masks, scoring thresholds and release profile are unchanged.

## Finding severity and reach

The earlier CI job reported 42 advisory records, including aliases/overlapping
Pillow records; this was not 42 independently verified critical exploits.

| Component | Verified issue / severity | Action and remaining limit |
| --- | --- | --- |
| Pillow 12.3 | Multiple image/parser advisories; the PDF recursion advisory is High. | Pin both isolated candidates and CPU CI to 13.0.0. First hosted audit confirms the Pillow records disappear. No serving promotion. |
| urllib3 2.7 | High: HTTPS-proxy TLS policy can be ignored/overridden. | RTX candidate pins 2.8.0. Direct version audit and dependency consistency checks pass; no production network configuration changed. |
| MessagePack 1.2.1 | High advisory reproduces 1.2.2; upstream explicitly says earlier affected releases need confirmation. | Conservatively move RTX candidate to 1.2.3; do not assert 1.2.1 was independently proven exploitable. |
| Accelerate 1.11 | High under CVSS 3.1 / Medium under CVSS 4: malicious checkpoint index paths can escape model roots or block on pipes. | Existing hash-pinned path/nonregular-file guard candidate reverified locally and in Linux CI. Not installed in application, independently approved or exempted from audit. Existing startup preflight remains a separate defense. |
| rembg 2.0.69 | High SAM model injection through the upstream public server's `extras.sam_model` interface. | New narrow allowlist backport candidate rejects injected names before transport. All other package source, default background-removal/model logic and dependencies remain identical. The app calls `remove(image)` rather than exposing the upstream server/SAM extras; this reduces observed reach but does not close the package finding. |
| setuptools 81 | Low: malicious `namespace_packages.txt` during legacy Windows wheel installation can escape paths. | Generic reference candidate moves to Torch 2.13.0 / TorchVision 0.28.0 / setuptools 84.1.0. Official CUDA 12.6 metadata confirms the dependency requirements; xFormers 0.0.35 declares Torch >=2.10. Actual GPU kernel compatibility remains open. Blackwell's inherited Torch 2.11 stack remains unchanged and needs its own package/image remediation. |

Upgrading rembg directly to 2.0.82 is not a compatible solution for the selected
Pillow fix: its published requirements specify Pillow `<13`, NumPy `>=2.3`,
SciPy `>=1.16.3` and scikit-image `>=0.26`. No dependency metadata was overridden,
`--no-deps` installation forced, or image/scoring stack silently migrated.

The new SAM candidate copies the supported-name policy, not the entire newer
rembg runtime. Its scope is deliberately narrow: the three supported names are
accepted before a filename/URL is constructed. Download hash pinning, hostile
host/cache writers and other rembg advisories are outside this patch. Its wheel
retains version 2.0.69, licenses and all other members, adds a build tag and
provenance, and regenerates RECORD. It does not claim to be an upstream release.

## Changes and verification

- `requirements.security-candidate.txt`: Pillow 13; reference-only Torch 2.13,
  TorchVision 0.28 and setuptools 84.1.
- `requirements.rtx-pro-6000.security-candidate.txt`: Pillow 13, urllib3 2.8,
  MessagePack 1.2.3; no inherited Torch/base or serving change.
- `deploy/security/render_ai_candidate.py` and regression: render only the three
  candidate dependency assertions into an ignored Dockerfile. Restoring those
  assertions reproduces the serving Dockerfile byte for byte. Reject duplicate
  or mismatched pins and changed assertion anchors. The workstation candidate
  builder uses the rendered file; otherwise a Pillow 13 candidate would fail the
  serving Dockerfile's intentional Pillow 12.3 assertion.
- `deploy/security/rembg/*`: offline, exact-wheel backport builder and five tests.
  The unsafe negative control reaches injected filename/URL construction with
  recording-only transport. Candidate rejects traversal, absolute/Windows paths,
  fragments, unknown names and unexpected types before any transport. Default
  plus supported name/quantization combinations keep identical calls/results.
  Two builds, unchanged members, license/metadata and all RECORD hashes compare.
- Reference preparation also audits the actual installed CUDA graph after its
  PyPI reference-graph audit, accepts only the official `+cu126` local version
  suffix for Torch/TorchVision, and requires CUDA 12.6. Two obsolete reference
  audit ignores were removed; no new ignore was added. Existing two rembg
  historical server-only exceptions remain unresolved review items.
- CI uses Pillow 13 for its existing CPU regressions and Torch 2.13 CPU for the
  real Accelerate loader test, and retains the separate SAM review artifact.

Local new Python 3.12 environment: all **12 CPU verification groups passed**,
including upload bounds, log privacy, cache expiry, transient spool, garment skin
checks, neutral-garment scoring, model layout/startup, Standard profile, lower-body
policy/intake and concurrency negative controls. The lower-body group contains
41 tests; concurrency has nine. Windows skips Linux-only filesystem controls;
Linux CI supplies that coverage. Initial sandbox temporary-file/process failures
are retained, then checks rerun successfully outside the sandbox against owned
synthetic inputs.

**12 synthetic image cases match exactly** between Pillow 12.3 and 13: four
garment colors × PNG/JPEG/WebP. Decoded pixels, crop/resize pixels, skin signals
and coverage scores match. This is bounded CPU compatibility evidence, not a
CatVTON generation, real background-removal/model test, or GPU quality claim.
`pip check`, candidate rendering tests, Bash syntax, source diff checks and the
prospective public-source secret scan pass with unchanged scanner policy.
The first broad directory scan included ignored generated build/test files and
produced findings; the authoritative prospective-source scan includes only the
tracked/nonignored source inventory and reports zero findings. No ignore was
added to conceal those generated outputs.

Existing Accelerate guard: six wheel/guard tests pass (one Linux-only skip), and
both actual guarded loader entry points pass the three-test CPU suite with tiny
tensors (one Linux-only skip), on the existing isolated Torch 2.10 CPU environment.
Linux CI independently passes its unsafe negative control and guarded real-loader
tests. This does not substitute for production Torch 2.11/CUDA 12.8 verification.

## Source and hosted evidence

Sanitized source only was pushed to the existing owner-authorized branch
`codex/company-release-review-20261103`. No merge, deployment, credential/provider
change, live database migration, email, payment or model operation occurred.

- First fix commit: `33f9c4e6393f7ede85f8f5727c1269d34713e59c`.
- First hosted run: [41520579359](https://github.com/Tanish2022/Drapixai/actions/runs/41520579359).
  All AI CPU contracts, SAM backport and checkpoint tests passed. The resolved
  reference audit reduced **42 to 3** unignored findings: Accelerate, rembg and
  setuptools. Secret/history, offline ZAP and edge scans passed; application was
  still running at this observation and the next push may cancel that older run.
- Reference packaging follow-up: `945d1d6b8f6961723ec86c7cef68f9d00986c4fd`.
- Packaging follow-up run: [41521220071](https://github.com/Tanish2022/Drapixai/actions/runs/41521220071).
  Its resolved reference audit reports **two** unignored findings (Accelerate and
  rembg), with **two rather than four** historical exceptions. Linux CPU/model
  candidate, history scan, edge scans and offline ZAP pass. Application initially
  failed a stale source contract that required old Torch and obsolete exceptions;
  artifact retention also failed because that early stop produced no reports.
- Contract-corrected final source: `8f5fbd0eb5a920b6e96067aec6ca292f9d7b223a`.
  Exact-pin assertions now require the updated versions and reject the two
  obsolete exceptions. Full native launch contracts pass, including 95/95
  security-boundary and 21/21 password cases. The initial sandbox child-process
  failure is retained separately; no assertion was bypassed or weakened.
- Final hosted run: [41521841246](https://github.com/Tanish2022/Drapixai/actions/runs/41521841246).
  The exact head passes all AI CPU contracts; its audit confirms **two**
  unignored findings and two historical exceptions. The model-backport job passes
  on Torch 2.13 CPU, including real Linux symlink/FIFO controls. Source-history,
  offline ZAP and edge runtime/image scans also pass. The application job now
  passes in full, including corrected launch contracts, database/billing/retention
  fixtures, API/web production builds, CSP/runtime checks and npm audits.
  **Final result: five of six jobs pass. The only failing step is the mandatory
  AI dependency audit reporting the two open findings.** This is not an all-green
  release. The exact final jobs and artifact metadata are retained privately.

The exact passed Linux checkpoint and SAM artifacts were downloaded without
printing/persisting their signed download URLs. GitHub archive digests, commit,
review status and wheel digests were checked. All **90 Accelerate and 39 rembg
uncompressed members** match clean local builds from the same commit. ZIP bytes
differ across Linux/Windows container metadata; no cross-platform byte-identical
archive claim is made. The Linux review wheels are `cd21296e2c160ee6fa8da73e7621e10febcb41a34f0bae2a83597abc32738d75`
and `1fcdeb0c42f3e5a1c4983c24ffc3d5dff60a47dad408875a2904101c5b70a6ea`.
They remain review artifacts, not installed packages or approved releases.

Private evidence is under `runtime/launch-evidence/ai-remediation-20261103/`:
`cpu-results.json`, per-group logs, before/after image reports and comparison,
official package/wheel metadata, raw direct-pin audits, backport/loader results,
CI summaries and protected-file hashes. Direct-pin-only audits are labeled
accordingly and are not represented as resolved graph or image scans. Review
wheels remain under ignored `runtime/security-candidate/` and are not pushed.

## Remaining release blockers

1. Independent review of the exact Accelerate and SAM backports, and a supported
   integration plan. Both remain `REVIEW_CANDIDATE_NOT_APPROVED`; their upstream
   versions are still intentionally flagged by the blocking scanner.
2. Exact Blackwell candidate integration, resolved package and OS image scans,
   including the inherited Torch/setuptools issues. No current AI image has been
   rebuilt/scanned in this task; API/web scans do not cover it.
3. Real background-removal and full CatVTON direct/SDK GPU parity, strict 50-case
   review, >=0.95 quality, latency, tenant isolation and three/four-request drills.
   No threshold, mask, admission limit or model/license restriction was weakened.
4. Qualified security/runtime/legal reviewers, commercial model permissions and
   the other live P0 gates remain required. These engineering fixes cannot supply
   external legal permission or independent assessor sign-off.

Primary sources: [Pillow](https://github.com/python-pillow/Pillow/security/advisories/GHSA-p4wg-p73j-c528),
[urllib3](https://github.com/urllib3/urllib3/security/advisories/GHSA-8988-9cw3-xx77),
[MessagePack](https://github.com/msgpack/msgpack-python/security/advisories/GHSA-j586-36cw-2gc2),
[Accelerate](https://osv.dev/vulnerability/PYSEC-2026-3804),
[rembg](https://github.com/danielgatis/rembg/security/advisories/GHSA-qr6x-7v33-6qmg),
[setuptools](https://github.com/pypa/setuptools/security/advisories/GHSA-xmj3-9gf7-h52w),
[Torch 2.13 metadata](https://pypi.org/pypi/torch/2.13.0/json),
[rembg 2.0.82 metadata](https://pypi.org/pypi/rembg/2.0.82/json),
[official CUDA 12.6 wheels](https://download.pytorch.org/whl/cu126/).
