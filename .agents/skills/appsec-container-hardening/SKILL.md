---
name: appsec-container-hardening
description: Use for DrapixAI API security, tenant isolation, CSP, uploads, storage and container hardening or authorized pre-pentest checks.
---

# Review boundaries before release

Trace `apps/web/proxy.ts` → `apps/api/src/bootstrap.ts` → route → storage. Map every exposed operation to the [OWASP API Security Top 10](https://owasp.org/API-Security/editions/2023/en/0x11-t10/). Record owner, negative test, expected denial and unresolved findings.

## Defensive checklist

- [ ] API1–3 and API5. Derive tenant from validated identity. Enforce object, field and function permissions on reads and writes. Allowlist writable properties. Check two synthetic merchants and an unprivileged user. Keep sign-in, registration and reset status, timing and messages resistant to enumeration. Rate-limit shared counters and redact logs.
- [ ] API4 and API6. Bound body size, request time, concurrency, retries, spend and queue depth before expensive work. In `apps/api/src/lib/shopper-upload.ts` review route-scoped `multer.memoryStorage()`, file count, bytes, magic bytes, decoded pixel bounds, metadata removal and disposal on every error. Never spill originals to disk.
- [ ] API7, API9 and API10. Inventory routes, versions and debug endpoints. Validate third-party payloads. Restrict outbound destinations, resolution and redirects, block internal targets and bound response bytes and timeouts.
- [ ] API8. Check Express 5 proxy trust, parsing order, restrictive CORS and safe errors. On Next.js 16 verify a fresh unpredictable CSP nonce per dynamic response, forwarded to rendering and reflected in the response policy. Prevent shared caching of nonce-bearing HTML. Check `node scripts/verify-production-csp.mjs`.
- [ ] Separate PostgreSQL runtime, migration and reviewer grants. Test denied operations locally. Inspect `apps/api/Dockerfile` and `apps/web/Dockerfile` plus runtime configuration. Require pinned images, non-root, read-only root filesystem, bounded tmpfs, no added capabilities or Docker socket. Require private S3, TLS, scoped prefixes and AWS KMS encryption with the approved key. Verify wrong-key and cross-tenant denials in authorized isolation.

## Before an independent test

- [ ] Run root auth, upload, secret and container checks. Follow `.github/workflows/launch-readiness.yml` for pinned Gitleaks with redaction and `.gitleaks.toml`. Use `deploy/scripts/scan-container-images.sh` for Trivy against exact approved image digests. Record scanner/database versions, coverage, failures and remediation. Protect reports.
- [ ] Run only `python deploy/scripts/run-strix-staging.py --self-test` for local policy validation. Require separate written target scope, isolation, authorization and stop conditions for independent testing.

**Never** suppress findings, loosen CSP, use production records, run active probes against live systems or count a scanner self-test as penetration testing.
