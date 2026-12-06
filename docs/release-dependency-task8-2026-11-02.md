# Task 8 — release and dependency readiness

3 November AI follow-up: the [isolated remediation record](ai-security-remediation-2026-11-03.md)
documents candidate dependency fixes, 42-to-two blocking reference-audit findings,
removal of two obsolete exceptions and reviewed-source backport test artifacts.
Serving dependencies and Standard quality code remain unchanged; independent
patch review, actual Blackwell package/image audits and GPU acceptance remain open.

3 November follow-up: the [company source and CI review](company-release-review-2026-11-03.md)
publishes a sanitized company-history branch and verifies hosted exact-image
evidence. Its company commit and scope are distinct from the standalone local
review snapshot below. The AI dependency audit and public-launch gates stay open.

2 November 2026. **Local API/web remediation and review-candidate preparation;
public release remains blocked.** This task does not approve the accumulated
application changes, deploy services, run inference or certify all repository
gates. Original Task 7 (invoices/private Sheets) remains pending.

## Changes implemented

| Finding | Correction | Verification and limits |
| --- | --- | --- |
| API override selected vulnerable `qs` 6.16.0 | Pin 6.16.1 in the API manifest and lockfile. Only `node_modules/qs` changes in the lock's package inventory. | The old installed library threw `TypeError` on the upstream comma-array case. The installed patched dependency passes that case, ordinary serialization/parsing and six real parser groups. No reachable DrapixAI exploit was demonstrated; application code does not directly use this stringify option. |
| Pinned edge images still embedded Node 22.23.3/OpenSSL 3.5.8 | Update both API/web builder and distroless runtime to verified official digest pins containing Node 22.23.4/OpenSSL 3.5.9. Retain the existing Debian library overlay, non-root execution and read-only runtime checks. | Actual container version inspection and native API/web integration pass. This uses an upstream stock release, without promoting the separate downstream shared-OpenSSL candidate. |
| Root build dependency lock lacked a CI audit invocation | Add root `npm audit --include=dev --audit-level=high` alongside existing API/web audits. | Fresh root/API/web audits including development dependencies each report zero vulnerabilities. Hosted CI for these changes has not run. |

The [qs maintainer release](https://github.com/ljharb/qs/releases/tag/v6.16.1)
and [advisory](https://github.com/advisories/GHSA-6pq8-jhm2-2vcw) identify the
patch. The [Node security release](https://nodejs.org/en/blog/release/v22.23.4)
records the upstream fixes and OpenSSL update. Merely replacing system OpenSSL
had not replaced the old Node binary's embedded OpenSSL; both are inspected in
the new runtime evidence.

## Candidate and evidence boundaries

The initial source inventory records **403 changed paths**, with 775 source
files included and 12 non-source/private exclusions. This is an inventory, not a
claim that every accumulated line received security or product approval.

An isolated repository under
`runtime/launch-evidence/release-readiness-task8-20261102/` contains local review
commit `0af8284b083332e7e09db8c5f38db0a182e3e9ac`. It has no remote. Its source is
materialized from actual Git blobs, with per-file readback hashes and a clean
verifier checkout. This commit is **not in the main project repository** and has
not been published. Existing Git attributes normalize text for that candidate;
the original working files and uncommitted work are preserved.

The source-only copy excludes real environment files, credentials, agent/account
state, Git history, dependencies/build output, customer media, runtime evidence
and model artifacts. The ignored CatVTON checkout and weights still require their
separate pinned, rights-cleared provisioning. This is not a whole-machine backup
or a ready-to-run full GPU release.

The consolidated index is
`runtime/launch-evidence/release-readiness-task8-20261102/report.json`. It binds
source manifests, the local review commit, build logs, exact image IDs, raw scans,
verifier results and the integrity-checked review archive. The initial source
manifest plus three explicit overlays records the transition to the tested
candidate. Later documentation changes are outside that frozen commit.

## Verification

- Fresh isolated lockfile installs with lifecycle scripts disabled; explicit
  Prisma generation; successful API and Next production builds with no real env.
- 24 local check invocations pass, including the 95 security-boundary and 21
  password cases, authorization, token/CORS/upload/input/public-API/log/MFA and
  billing checks, Docker's synthetic context privacy test, eight outbound TLS
  groups and the immutable Standard profile. The separately corrected async-error
  invocation and final six-group parser regression also pass.
- Both exact-commit Docker builds pass. The complete native edge verifier passes
  seven top-level groups, embedding owned HTTP/PostgreSQL/Redis authentication
  results, storage/secret-mount negative controls, native sharp/Prisma checks,
  compiled password/MFA/retention tests, website CSP and protected onboarding.
- Exact API/web scans each complete with **zero high/critical findings** using
  the existing pinned Trivy image and unchanged VEX. Raw results and identities
  are retained in `committed-review-image-scans.json`. This two-image scope does not
  close the three-image public-launch gate; no current AI image was built/scanned.
- Unchanged-policy Gitleaks scans of the original 229-commit history, prospective
  source and the local review commit find no secrets. Scanner coverage is limited
  to its rules and scanned inputs; credential stores are outside this scope.
- Nine existing downstream-candidate policy tests and scoped whitespace checks
  pass. These tests preserve historical review tooling, not its promotion.

Earlier failed attempts remain recorded: sandbox DNS/loopback restrictions,
the first local npm invocation's unsupported system runtime and extra local-link
resolution (removed before final lock verification), stale copied Git index stat
metadata, and a native verifier refusal of images lacking a true revision label.
None is counted as a passing test. The final local checks use explicit Node 24;
the actual images use Node 22.23.4. The review commit uses a fresh inventory index
and raw blob comparison; it does not bypass the clean-checkout/revision controls.

## AI dependency holds — still open

Fresh official PyPI version metadata covers 39 distinct explicit package/version
pairs across the serving RTX requirements and two existing security candidates.
Eight pairs have non-withdrawn advisories. Alias IDs can describe the same issue;
their raw count is not a vulnerability count. This inventory does not resolve
transitive dependencies, determine every advisory's reachability or replace an
exact-image/resolved-environment audit.

| Package/version appearing in requirements | Current action required |
| --- | --- |
| urllib3 2.7.0 | Review 2.8.0, including proxy TLS/redirect/header fixes; verify real outbound identity and application/provider compatibility. |
| msgpack 1.2.1 | Review 1.2.3 and native malformed-map/memory behavior. |
| Pillow 12.3.0 | Review 13.0.0 against the individual image/PDF advisories, CPU decode/quality checks and actual Standard image parity. A major upgrade cannot be assumed visually equivalent. |
| rembg 2.0.69 | Review 2.0.75 and its dependency requirements, including existing library/server applicability distinctions and NumPy/model compatibility. |
| transformers 4.46.3; diffusers 0.31.0 | Existing serving-stack security migration remains open; the newer candidate versions are not GPU-qualified replacements. |
| accelerate 1.11.0 in candidates | Upstream metadata still lists the checkpoint finding without a fixed release. Preserve the isolated patch's provenance; independent review and exact-image/GPU qualification remain. The serving requirement is a range, so its eventual resolved version must be recorded. |
| torch 2.12.1 in the generic candidate | Reassess the existing narrowly documented TorchScript exception and prospective 2.13 fix; do not substitute the serving CUDA/Torch stack or enable xFormers to silence an audit. |

See the [urllib3 advisory](https://github.com/urllib3/urllib3/security/advisories/GHSA-8988-9cw3-xx77),
[MessagePack advisory](https://github.com/msgpack/msgpack-python/security/advisories/GHSA-j586-36cw-2gc2),
[Pillow advisory](https://github.com/python-pillow/Pillow/security/advisories/GHSA-p4wg-p73j-c528)
and retained `python-direct-pin-advisories.json` for package/version evidence.
There are also three range/unpinned requirements in the serving list:
Accelerate, Hugging Face Hub and Safetensors. Their resolved versions and
transitives are not established by a direct-pin inventory.

No serving or AI candidate requirement, Dockerfile, model/profile, image
processing, worker/queue settings, SDK or audit exception was changed. No new
suppression or VEX exception was introduced. New advisory matches remain open;
historical clean scans must not be reused as current AI clearance.

## What still prevents release

1. Review/reconcile accumulated work into the company repository. The isolated
   review commit is a reproducible assessment input, not product/legal/security
   sign-off or a substitute for the actual release branch.
2. Resolve and qualify the AI dependency stack, including CPU compatibility,
   target CUDA/Python/Torch image scans and independent review of downstream
   patches or advisory applicability. Keep intake disabled while required high/
   critical findings remain unresolved.
3. Run the full repository gate suite and hosted CI for the actual clean release,
   then rebind exact API/web/AI image identities and all evidence to that commit.
   This task's focused checks do not claim all repository gates passed.
4. Complete approved private staging, model/commercial rights, qualified reviews,
   retention/backup/operations/provider evidence and real GPU Standard parity,
   quality, isolation and capacity acceptance. Four simultaneous results at 0.95
   have not been demonstrated; admission defaults remain unchanged.

No deployment, provider configuration change, real email/payment/customer-data
operation, GPU inference or GitHub push occurred in this task.
