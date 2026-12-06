# Next-work Task 2 — security tooling

30 October 2026. **Local tooling hardening; no live application assessment.** This extends original Task 15 preparation. No staging scans, independent testing, provider changes or public-launch acceptance occurred.

## Verified gaps and remediation

The previous `deploy/scripts/pentest-staging.sh` accepted a hostname containing `staging`, an arbitrary authorization-reference string and a digest-shaped image reference. It did not bind an exact approved origin, release, IP, path list or active time window. Its ZAP spider had unrestricted outbound networking, so the initial URL check did not enforce redirect or secondary-request scope. These were verified tooling-control gaps, not demonstrated application vulnerabilities.

The shell entry point now delegates to `deploy/scripts/run-zap-staging.py`. The replacement deliberately uses **bounded unauthenticated HTTPS GET capture, followed by offline ZAP passive analysis**. It does not spider, discover links, submit forms, authenticate, follow redirects or perform active exploit tests. Coverage is narrower than a crawler and must be stated that way in any report.

| Control | Implementation |
| --- | --- |
| Written scope binding | Required authorization JSON and separately reviewed SHA-256; strict schema, unique fields, exact origin equality, approved paths, company/synthetic-data attestations, approver/contact/reference, exact clean Git release and official image digest. A hash proves integrity, not that a human legally authorized the test. Obtain the actual written grant separately. |
| Time and revocation | Current UTC window, maximum 24 hours; request deadline at most 10 seconds and total run budget at most 300 seconds. Document integrity/window are rechecked before each request (including after DNS) and after capture. Changing/removing the document stops subsequent requests; an already-started request is bounded by its deadline. Offline analysis also polls the authorization and deadline. |
| Target/address boundary | Lowercase HTTPS origin only, port 443; no userinfo, trailing dot, path/query/fragment or wildcard target. Every DNS answer must exactly match the approved IPv4 pins; connections use the chosen literal address without another DNS lookup and verify the original TLS hostname/certificate. Proxy environment variables do not redirect the socket transport. |
| Private/forbidden space | RFC1918 addresses require explicit written approval. Loopback, metadata/link-local, carrier NAT, special-purpose, documentation, multicast/reserved and IPv6 answers are rejected. An AAAA record or changed DNS pin requires refusal/review, not fallback. This version does not support IPv6 targets or custom ports. |
| Request/response limits | One sequential request per exact approved path; 1–20 unique paths; at most two requests/second, with spacing after completion. No automatic retries or cookies/credentials. Every response must be HTTP 200. All redirects, errors and unavailable targets fail; they do not become successful denial checks. Identity encoding only; declared/streamed/truncated body checks, at most 1 MiB per response and 8 MiB aggregate body budget. |
| Scanner network | Official, locally cached digest-pinned image; `--pull=never`, `--network none`, non-root user, read-only root, dropped capabilities, no new privileges, bounded CPU/memory/processes/tmp. Only the capture/plan and report directory are mounted. No Docker socket, source tree, credentials or published ports are provided to ZAP. |
| Passive plan | HAR import with `sendRequests: false`, passive wait, export of imported history, JSON report and exit-status job. No network, spider, requestor, active-scan, addon-install or authenticated jobs. No alerts are ignored. Informational alerts and higher keep the command nonzero. |
| Completion evidence | Require successful tool exit, a nonempty imported URL/status set matching the complete capture, and valid versioned report/site/alert fields. Missing reports, zero imported messages, warnings, findings, scope/expiry drift and incomplete execution fail closed. Each created container is removed by its exact returned ID; its ID is retained privately for failed-cleanup recovery. |

An exact domain/IP list and company attestation still require a qualified human to verify ownership and provider rules. They do not authorize scanning cloud, DNS, Shopify, payment, mail, customer or other third-party infrastructure. GET endpoints must be reviewed as non-mutating before inclusion. Keep the edge rate limit and monitoring operational; a per-authorization local file lock prevents overlapping runs of that document, not all independent traffic to the company.

## Operator workflow — not authorized or executed here

1. Use a dedicated non-root Linux security runner and local Docker daemon at `/var/run/docker.sock`. Keep it separate from production and the GPU worker. A Windows/Docker Desktop fixture does not qualify the eventual Linux deployment.
2. Establish private staging, the exact clean release/deployed-artifact relationship, synthetic data, permitted non-mutating paths, rate controls, incident owner, recovery and written time-bounded authorization. Independent assessor appointment remains open.
3. Copy `deploy/security/zap-staging-authorization.example.json` outside Git. Its expired dates, forbidden placeholder IP, invalid digest/commit, unfilled approval fields and false edge-control attestation intentionally prevent execution. Fill it from the approved scope; do not simply toggle controls to pass validation.
4. Review/pull the official ZAP image by immutable digest separately. The live runner does not download an image. The CI fixture digest is a tested tool version, not permission to test an application.
5. Secure the authorization document, separately record its exact byte SHA-256 and keep the working tree clean. Then, only under that grant:

```bash
export DRAPIXAI_PENTEST_ENVIRONMENT=staging
export DRAPIXAI_PENTEST_ACTIVE_TEST_ACK=I_HAVE_WRITTEN_AUTHORIZATION_FOR_THIS_STAGING_TARGET
bash deploy/scripts/pentest-staging.sh \
  --authorization /secure/zap-authorization.json \
  --authorization-sha256 REVIEWED_DOCUMENT_SHA256 \
  --target https://EXACT_APPROVED_STAGING_ORIGIN
```

The placeholders above are deliberately unusable. Legacy positional-URL commands and the old authorization-ID/image environment variables no longer activate a scan. There is no force or unsafe override. This change does not enable Strix; its separate active-testing, egress and data-processing requirements remain in force.

Reports/captures are created in unique ignored `runtime/security/zap-<id>/` directories under a restrictive umask, with hashes and `summary.json`. They may contain full response bodies, cookies, vulnerability details or synthetic identifiers: keep them private/encrypted under the approved retention/access policy, and do not upload raw outputs as general CI artifacts or render report HTML casually. CI uses generated data only.

Exit 0 means only `PASSIVE_NO_ALERTS_IN_CAPTURE`; `independentAssessmentPassed` and `launchGatePassed` remain false. Failure is nonzero, with private evidence retained once a run directory exists. SIGINT/SIGTERM trigger cleanup. SIGKILL, host failure or an unavailable Docker daemon can still require manual cleanup using that run's `container-id.txt`; verify ownership before stopping it. Do not resume testing until the previous run is reconciled.

## Verification

- **23 local policy/HTTPS tests pass**, covering origin confusion, schema/type/placeholder rejection, expired/future/oversized windows, commit mismatch, forbidden/pinned/mixed DNS, stalled lookup, TLS hostname/trust validation, direct IP connection without DNS re-resolution, redirect/error refusal, byte limits, truncated/compressed responses, slow headers/body, request spacing, revocation, complete-import/body/report guards and legacy CLI refusal.
- **Nine actual offline-runtime checks pass.** The immutable official ZAP image imports generated HAR and completes passive analysis. A clean JSON fixture succeeds; removing `X-Content-Type-Options` produces alerts and a nonzero result. Inspection confirms only the `lo` interface, no Docker socket/published ports, non-root execution, dropped capabilities and read-only root. An inert sleeping process in the same image is removed on deadline without reporting success. Owned containers are removed.
- Required CI runs the local policy/TLS suite and a separate actual offline-image fixture job. The fixture grants no live testing authority, does not collect website traffic and uses no LLM.
- Final local counts, command logs, scoped secret scan, source hashes and protected-baseline comparisons are in ignored `runtime/launch-evidence/security-tooling-task2-20261030/report.json`. Historical failed fixture attempts are retained separately from the final pass.

The original 22 launch definitions, Standard profile, AI source and current terms remain unchanged. Live Linux-runner/platform, private staging collection, deployed-release binding, operational supervision and independent assessment/retest remain pending. This passive tool does not replace authenticated tenant tests, GPU/load/isolation checks or an independent penetration test.

Official references: [ZAP baseline crawler behavior](https://www.zaproxy.org/docs/docker/baseline-scan/), [HAR import/export and `sendRequests`](https://www.zaproxy.org/docs/desktop/addons/import-export/automation/), [report generation](https://www.zaproxy.org/docs/desktop/addons/report-generation/automation/), [exit status](https://www.zaproxy.org/docs/desktop/addons/automation-framework/job-exitstatus/), [Docker network none](https://docs.docker.com/engine/network/drivers/none/).
