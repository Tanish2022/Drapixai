# Task 9 — application security verification, 25 October 2026

Status: **local preparation verified; deployed staging acceptance pending**.
Private CPU staging is still planned on the ordered workstation. No staging,
production, customer storefront, cloud resource or GPU was probed during this
work. This is not an independent penetration test or complete ASVS verification.

## Findings and remediation

Review of `apps/api/src/scripts/live-security-boundary-tests.ts` found gaps in
the assessment harness, rather than newly demonstrated application exploits:

| Gap | Resulting change |
| --- | --- |
| Checking that a CSRF-style request returned any status >=400, and checking only the absence of hostile CORS approval, could accept outages or missing routes as security evidence. Negative checks lacked working credential/product controls. | Require working own-product validation for both tenants, a real owner-feedback control for tenant B, valid public API usage and allowed-origin CORS before denial checks. Require exact rejection statuses, successful traffic before rate denial and positive Retry-After. Reject service errors and missing CORS endpoints. Probe product scope in both tenant directions. |
| Target selection accepted any HTTPS host except one literal production hostname; fetch followed redirects by default. | Require a canonical HTTPS origin with a staging label, exact separately approved origin, authorization reference and 40-character release commit. Reject paths, query strings, credentials and fragments. Native fetch must reject redirects. This configuration guard does not independently establish ownership or authorization. |
| Requests had no explicit network/body/run bounds. | Enforce 250 requests, ten seconds per request, two minutes per run and 64 KiB per response, without retries. The deadline covers response-body reads. CLI failures emit a fixed label instead of raw provider errors or credentials. |
| The forged-upload probe requires reaching validation after the intake gate; it cannot pass while CPU staging correctly keeps inference intake paused. | Add explicit `cpu` mode that sends an authenticated empty JSON request, requires the exact paused 503/error/header/Retry-After, and leaves upload coverage pending. It reports `PARTIAL_CPU` and exits 2. Full certification rejects CPU mode before executing certification checks. Inference is never enabled by the harness. |

No application authorization, upload, rate-limit, billing or inference control
was relaxed. Changes are confined to test tooling, its CI/repository gate,
certification configuration and documentation. The original 22 release-evidence
gates remain present. No audit exception or Standard CatVTON setting changed.

## Actual local results

All **13 final verification commands passed**. Counts below overlap with the
launch suite and are not independent launch gates.

- Seven harness-contract groups passed: twelve unsafe configuration cases,
  complete modeled flows, incomplete CPU classification, twelve false-pass
  scenarios, four invalid fixture/budget cases, origin/count/body caps and
  native loopback redirect/body-timeout behavior. Modeled responses test the
  harness; they do not prove the real deployed application's tenant isolation.
- API TypeScript, existing storefront-token, CORS-cache and input-validation
  tests passed.
- All sixteen billing security checks passed, including real signature
  verification of synthetic Stripe payloads, altered-body rejection and stale
  timestamp rejection. Provider delivery and durable event replay remain open.
- Four disposable-Redis target guards passed. A new authenticated, loopback-only
  Redis container exercised actual application lease and rate-limit helpers:
  tenant/global denial, release and expired-lease recovery; 32 counter claims
  across two clients; persistent-counter repair without resetting consumption;
  non-sliding expiry, physical expiry and restricted-ACL failure controls;
  24 middleware invocations admitted five and rejected nineteen. Middleware
  requests use fixture request/response adapters. The webhook claim check in
  this suite uses a mocked Prisma object, not a database replay proof. These
  logical leases do not establish GPU capacity or four-request quality.
- The launch suite passed, including 95 boundary cases, 21 password cases and
  HTTP fixture guard controls.
- All thirteen offline certification tests passed, including the new proof
  that CPU mode exits 2 without reaching later certification commands. Bash
  syntax and tracked-shell LF checks passed.
- Gitleaks found no findings in the changed-source snapshot with the existing
  policy. This is not a fresh history, dependency or image scan; the earlier
  [Task 8 evidence](pre-workstation-verification-2026-10-25.md) retains its scope.
- The owned Redis fixture was removed. No operator database, real email,
  staging credentials or model inputs were used. No Standard/GPU source changed.

Preparation attempts are retained under the evidence directory's `attempts/`:
the pinned image reference initially needed fetching, then a numbered database
caused the restricted Redis test user to stall on database selection. The
timeout removed that fixture. The successful run used the new dedicated
instance's default database, matching CI; neither application permissions nor
the ACL negative controls were weakened. An earlier successful one-direction
probe run remains separate from the final bidirectional run.

## Evidence and reproduction

Ignored evidence: `runtime/launch-evidence/task9-20261025/report.json`.
SHA-256:
`76aab151ecc66052386ad897558722f5f80aa2d2f0bf3200f3ed0d600458353e`.
It records 486 source/config hashes, the prior Task 8 baseline digest, changed
paths, verifier hash, dated check/log hashes, exact Redis image and cleanup.
The checkout is dirty at base `bfa3dc96eef9d392638e5331249d8026aed1d1cf`;
this is local working-tree evidence, not certification of that clean commit or
of new release images. No hosted CI run is claimed.

The local harness regression is `npm --prefix apps/api run test:security-harness`.
It contacts only its own loopback fixture; modeled `.invalid` origins never go
through DNS or real transport. CI and the repository manifest now require it.

For future authorized staging execution, use the updated
`deploy/staging/certification.env.example` outside Git and follow
`docs/security-release-gate.md`. Supply separate short-lived shopper tokens and
origins for A and B, distinct ready products, and a tenant B synthetic result.
The scope must permit writing one metadata-only owner-feedback row. Public API
credentials must allow usage/webhooks; rate-limit counters must start fresh.
Keep secrets out of reports. Dispose of the approved synthetic dataset through
its retention procedure without weakening immutable assent/audit records.

Select CPU mode explicitly while intake remains disabled. Its partial exit
status is expected and must be retained. Full mode later requires its own
approved environment and passing upload-validation evidence; never enable
inference merely to produce a passing security report before runtime readiness.
The reported release commit is operator configuration; the separate certifier
must establish clean-source and exact deployed-image bindings.

## Remaining acceptance

Task 9 remains open until the actual workstation staging deployment supplies
dated results for the real tenants, database, storage, Redis, proxy and exact
release artifacts. Verify actual tenant/resource ownership, unchanged foreign
records, upload rejection/cleanup, role/session boundaries, real Origin/CORS
behavior, distributed rate limiting and durable signed-webhook replay.
Actual Google/operator lifecycle remains linked to Task 5; final provider
billing/event replay also links to Task 12. Appoint the independent assessor
and complete their authorized findings/remediation/retest separately under
Task 15. No public-launch approval follows from this local record.
