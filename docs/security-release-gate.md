# DrapixAI Security Release Gate

Public production remains blocked until every item below has evidence attached to the release record.

This document is the authoritative DrapixAI public-launch security gate. `deploy/production-readiness.md` explains how to operate the environments, but it does not override these requirements.

## Automated evidence report

The repository gate `docker-build-context-privacy` exercises Docker's own ignore
matcher using synthetic files and a scratch image export. Generated deployment
secrets, operator credentials, shopper caches and downloaded weights must be
excluded, while application source, approved public assets and the immutable
Standard profile remain included. It reads no real private files and does not
replace scanning the final release images. Dockerfile-specific ignore overrides
require separate review and are rejected by this gate.

Before using an image built from a populated workstation checkout, verify that
the build used the hardened `.dockerignore` or an approved source-only context.
If an earlier build included real private files, investigate its layers, builder
cache and registry exposure; revoke affected credentials and follow the incident
procedure as appropriate. Removing a file in a later layer does not remove it
from earlier layers. The synthetic regression demonstrates a risk, not evidence
that any real credential was disclosed.

Run every local repository gate and write a redacted JSON and Markdown report under the ignored `runtime/launch-evidence/` directory:

```bash
npm run launch:report:repository
```

Run the complete launch report, including the external release evidence that must still be attached manually:

```bash
npm run launch:report
```

Copy `deploy/launch-evidence.example.json` to the ignored `runtime/launch-evidence/approved-evidence.json`, set the exact 40-character release commit, and place each redacted evidence artifact beneath `runtime/launch-evidence/`. For every completed external gate, record the verifier, timestamp, artifact path, and SHA-256 digest. `PASS` entries are accepted only when the evidence file targets the current commit and the referenced artifact exists under that directory with the recorded hash.

Initialize a fresh record for the current commit with `npm run launch:evidence:init`.
The command preserves a prior-commit record under `runtime/launch-evidence/archive/`
instead of silently reusing or destroying it.

The complete command intentionally exits nonzero while any release evidence is `PENDING` or any gate is `FAIL`. A report is evidence for the exact commit and working-tree state it records; it must not be reused for a different release. Never put credentials, shopper images, or customer data in the evidence metadata.

Use the recorder after reviewing a redacted artifact. It verifies that the artifact
is inside the evidence directory, hashes it, and atomically updates only the
specified gate in the current-commit release record:

```bash
node scripts/record-launch-evidence.mjs \
  --gate container-image-scan \
  --status PASS \
  --verified-by release-owner@example.com \
  --artifact runtime/launch-evidence/release-record/container-scan.json
```

The command does not decide that a gate passed; the operator remains accountable
for the evidence. It makes the recorded artifact, hash, timestamp, gate identity,
and release commit mechanically consistent.

## Complete P0 evidence set

Public launch requires all 22 gates below. Repository tests may prove that a
control exists, but they do not replace dated evidence from the exact deployed
commit and environment.

1. Exact clean release commit.
2. Disposable database migration and immutable-audit trigger proof.
3. Exact API, web, and AI container-image scans.
4. Live two-tenant staging attack harness.
5. Valid staging audit hash chain.
6. Retention, deletion, retry, and URL-clearing proof.
7. Private database, Redis, storage administration, and GPU services.
8. Backup restoration and rollback drill.
9. Secret rotation and revocation drill.
10. Critical alerts delivered to both the founder and designated technical lead through email, WhatsApp and Admin Dashboard, including the reminder and acknowledgement drill.
11. SDK and direct API quality parity for each enabled category and mode.
12. Three-store burst, separate continuous 48-hour load, per-route speed, capacity and isolation proof.
13. Rights-cleared fine-tuned comparison covering all 300 attempts across six independent decisions.
14. Authorized independent penetration test with no unresolved high/critical findings.
15. WAF/edge, firewall, VPN-only administration, MFA, and operator-access proof.
16. Physical sandbox/production data, queue, storage, secret, key, and AI isolation.
17. Complete user and operator authentication/session lifecycle proof.
18. Production log-privacy proof across API, web, AI, proxies, and observability exports.
19. Production billing lifecycle, signed-webhook replay, quota, refund, and tax proof.
20. Queue, GPU, worker, dependency, FIFO and emergency controls, including automatic rollback rehearsals for verified critical deployment failures.
21. Qualified legal approval for privacy, consent, retention, terms, refunds, DPA, and subprocessors.
22. Controlled-pilot exit evidence and founder approval for the exact commit.

No gate may be marked `PASS` from a planned configuration, screenshot without
context, local-only test, or unverified statement. External reviews and approvals
must identify the reviewer, scope, timestamp, exact release commit, and artifact
digest.

## Repository gates

- API and web production builds pass.
- `npm --prefix apps/api run test:launch` passes.
- `npm --prefix apps/api run test:authorization` passes.
- `npm --prefix apps/api run test:storefront-tokens` passes.
- `npm --prefix apps/api run test:distributed-security` passes.
- AI structured-log redaction regression tests pass.
- Sandbox/production isolation and staging-topology contract tests pass.
- Prisma migrations apply to a disposable PostgreSQL database and the audit mutation triggers reject UPDATE and DELETE.
- Both hardened Compose manifests render successfully from example environment files.
- Production CSP contains a per-request nonce and contains no `unsafe-inline`.
- Production dependency and container-image scans contain no unresolved critical or high findings.
- `npm run launch:report:repository` reports no failed repository gate for the exact release commit.

CI applies every migration to disposable PostgreSQL and then runs `npm --prefix apps/api run test:audit-immutability`. The verifier attempts UPDATE, DELETE, and TRUNCATE. It requires a loopback database with a disposable name and `DRAPIXAI_DISPOSABLE_DB_APPROVAL=I_ACKNOWLEDGE_DISPOSABLE_DATABASE`. Never point that command at a retained development, staging, or production database. The verification row is intentionally append-only. These triggers do not protect against an administrator who can disable or drop them; the running API must use a separate non-owner, non-superuser role.

For a local disposable loopback database whose name contains `p0`, `test`, or
`disposable`, set `DRAPIXAI_DISPOSABLE_DB_APPROVAL=I_ACKNOWLEDGE_DISPOSABLE_DATABASE`
and run `npm run launch:certify:disposable-db`. The helper refuses remote and
ambiguously named databases and writes a redacted `release-record/migrations.md`.

CI builds and scans the API and web runtime images with the immutable Trivy image pinned in `deploy/scripts/scan-container-images.sh`. Before GPU promotion, run the same script against the exact AI image digest on Linux and attach all three scan outputs to the release record. Do not mark `container-image-scan` passed from dependency audits alone.

For a clean local or staging checkout, preserve the exact-image summary and raw
Trivy reports instead of relying on console output:

```bash
DRAPIXAI_RELEASE_COMMIT="$(git rev-parse HEAD)" \
DRAPIXAI_CONTAINER_SCAN_EVIDENCE="runtime/launch-evidence/release-record/container-scan.json" \
  bash deploy/scripts/scan-container-images.sh \
  "drapixai-api:$(git rev-parse HEAD)" \
  "drapixai-web:$(git rev-parse HEAD)" \
  "drapixai-ai:$(git rev-parse HEAD)"
```

The summary records the pinned scanner, exact local image IDs, embedded release
revision labels, high/critical counts, retained report paths, and SHA-256
digests. The default analysis timeout is 45 minutes so the CUDA/PyTorch image
can be inspected completely; override it only with a bounded
`DRAPIXAI_TRIVY_TIMEOUT` value and retain that value in the evidence summary.
The scanner also applies the tracked, version-specific OpenVEX declaration in
`deploy/security/vex/`. Its SHA-256 digest is retained in the summary. VEX may
only mark a finding not affected when an upstream advisory proves the exact
installed package cannot contain the vulnerable code; never use a broad CVE
ignore to make this gate pass. For `CVE-2026-14456`, the
[OpenSSL advisory](https://www.openssl-library.org/news/vulnerabilities-3.6/)
states that the affected QUIC server implementation begins with OpenSSL 3.5,
while the declared Debian runtime package is OpenSSL 3.0.20. Trivy documents
local OpenVEX filtering in its
[VEX guide](https://trivy.dev/docs/dev/docs/supply-chain/vex/file/).

The container VEX also identifies two deleted Python distributions retained in
the immutable CUDA base layer history: MessagePack 1.1.2 and Setuptools 70.3.0.
Both statements are pinned to exact PURLs and exact advisories. They are valid
only while final-filesystem inspection and Python distribution enumeration prove
those versions are absent and the patched MessagePack 1.2.1 venv copy is the
only importable MessagePack runtime. Any changed package version or advisory
must remain a scan failure until it receives a separate review.
Large CUDA/PyTorch layers are unpacked only into a private per-image scratch
directory created beneath the scanner's temporary work directory. The scanner
container remains read-only, capability-free, and subject to
`no-new-privileges`; the scratch directory is deleted by the scanner cleanup
trap and is never retained as release evidence.
Evidence mode rejects an image whose
`org.opencontainers.image.revision` label differs from the release commit. A
failed or incomplete scan writes `FAIL` evidence and keeps the release gate
closed.

## Staging gates

1. Deploy the exact release commit to an isolated production-like staging environment.
2. Create two disposable brand tenants, one ready product per tenant, one shopper token for tenant A, and one try-on result for tenant B.
3. Run `npm --prefix apps/api run test:security:live` with two disposable tenants and:
   - `DRAPIXAI_SECURITY_TEST_API_URL`
   - `DRAPIXAI_SECURITY_TEST_APPROVED_API_ORIGIN` (exact approved HTTPS origin)
   - `DRAPIXAI_SECURITY_TEST_AUTHORIZATION_REF` (owned synthetic staging scope)
   - `DRAPIXAI_EXPECTED_GIT_REF` (exact release commit)
   - `DRAPIXAI_SECURITY_TEST_SERVER_KEY_A`
   - `DRAPIXAI_SECURITY_TEST_SHOPPER_TOKEN_A`
   - `DRAPIXAI_SECURITY_TEST_SHOPPER_TOKEN_B`
   - `DRAPIXAI_SECURITY_TEST_EXPIRED_SHOPPER_TOKEN_A`
   - `DRAPIXAI_SECURITY_TEST_PRODUCT_A`
   - `DRAPIXAI_SECURITY_TEST_PRODUCT_B`
   - `DRAPIXAI_SECURITY_TEST_RESULT_B`
   - `DRAPIXAI_SECURITY_TEST_ORIGIN_A`
   - `DRAPIXAI_SECURITY_TEST_ORIGIN_B`
   - `DRAPIXAI_SECURITY_TEST_PUBLIC_API_TOKEN_A`
   - `DRAPIXAI_SECURITY_TEST_RATE_LIMIT_PATH`
   - `DRAPIXAI_SECURITY_TEST_RATE_LIMIT_ATTEMPTS`
   - `DRAPIXAI_SECURITY_TEST_ENVIRONMENT`

   `DRAPIXAI_SECURITY_TEST_MODE=full` is required for release certification
   (and is the harness default). Both tenants must positively validate their own
   products; tenant B's synthetic result must accept one owner-feedback row.
   The origin must have a staging label, match the separately recorded approved
   origin, and contain no path/query/credentials. Redirects, service errors,
   missing endpoints and invalid credentials cannot count as successful denials.
   Limits are 250 requests, 10 seconds per request, two minutes per run and
   64 KiB per response; no automatic retries or valid inference images are sent.

   Before GPU availability, an authorized operator may explicitly select
   `DRAPIXAI_SECURITY_TEST_MODE=cpu`. This checks the authenticated 503 intake
   pause without multipart uploads or enabling inference. It reports
   `PARTIAL_CPU`, keeps malicious-upload coverage pending and exits 2. The
   certification runner rejects this mode; it never closes a live launch gate.

   The staging-only harness exercises cross-tenant product and result access, expired-token replay, cross-origin token replay, forged image uploads, brand-to-admin privilege escalation, localhost webhook SSRF, hostile-origin CORS/CSRF behavior, and bounded API-key rate limiting. Use an access token scoped to `api:usage` and `api:webhooks`; configure the staging API-key rate limit to 20 for this temporary test, then restore it. Delete the test tenants afterward.
4. Supplement the assessment with the governed [bounded HTTPS capture/offline ZAP workflow](security-tooling-task2-2026-10-30.md). It requires an exact approved origin/IP/path set, active authorization document/hash and clean release. It rejects redirects; ZAP analyzes recorded responses with networking disabled. This narrower passive scope does not replace crawling, authenticated or independent testing:

   ```bash
   export DRAPIXAI_PENTEST_ENVIRONMENT=staging
   export DRAPIXAI_PENTEST_ACTIVE_TEST_ACK=I_HAVE_WRITTEN_AUTHORIZATION_FOR_THIS_STAGING_TARGET
   bash deploy/scripts/pentest-staging.sh \
     --authorization /secure/zap-authorization.json \
     --authorization-sha256 REVIEWED_DOCUMENT_SHA256 \
     --target https://EXACT_APPROVED_STAGING_ORIGIN
   ```
5. Run the governed Strix black-box assessment from a dedicated security runner
   using `docs/strix-security-testing.md`. It must target only the exact staging
   origins and live OpenAPI contract, use synthetic data, disable telemetry, use
   a digest-pinned sandbox, and finish with `PASS_NO_VALIDATED_FINDINGS`. Strix is
   active exploit validation, not load testing, and it does not replace the
   independent penetration test.
6. Verify `npm --prefix apps/api run security:audit:verify` reports `valid: true`.
7. Exercise retention with a short test window, confirm object deletion, database URL clearing, failure retry, and immutable audit evidence.
8. Verify Redis, PostgreSQL, MinIO/S3 management, and the GPU worker have no public listener. Only HTTPS edge ports may be public. Save the GPU listener check plus an API-host mTLS test that proves no-client access is rejected and the dedicated API client certificate receives `/health` HTTP `200`.
9. Verify backup restore, secret rotation, key revocation, alert delivery, and incident rollback.
10. Run the three-tenant public API batch test on the exact serving GPU image and release commit. Require 398 technical completions in 100 bursts of four concurrent client requests, with 400 original attempts counted. Record actual GPU overlap separately. Retain at least 20% VRAM headroom, preserve tenant isolation, return no warnings on released results and meet each enabled mode's approved quality and measured latency limits. Run a separate 48-hour continuous test. Attach the redacted `three-user-gpu-report.json` with [staging measurements](private-launch-verification.md#model-capacity-and-pilot-evidence).

## Independent penetration test

An authorized independent tester must cover authentication and MFA, session lifecycle, RBAC, IDOR/cross-tenant access, storefront-token replay and scope, SSRF, upload parsing, CORS/CSRF/CSP, rate-limit bypass, Shopify signatures/webhooks, object-storage authorization, queue access, dependency/container escape exposure, and denial-of-service limits. Test only staging or a written-authorized production window.

No public launch with unresolved critical or high findings. Medium findings require an owner, accepted risk rationale, and remediation date. Retest all fixes and keep the final report, scope, timestamps, release commit, and tester authorization with the release record.
