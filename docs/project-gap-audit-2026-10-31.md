# DrapixAI project gap audit — 31 October 2026

Engineering review requested by the owner, performed by one delegated agent
alongside Task 5 database release preparation. **This is not an independent
penetration test or a public-launch approval.** No live credentials, databases,
cloud services, customer data or external infrastructure were exercised.

At audit time, four findings were verified at the source/fixture level: three medium
availability/capacity/credential-handling issues and one low release-scanning
issue. The Task 5 agent separately reproduced and fixed database release/grant
defects locally. No evidence of an actual compromise was found or inferred.

## Findings at audit time (locally remediated)

**Remediation update:** GA-01 through GA-04 now pass local remediation tests.
See the [remediation assessment](project-gap-remediation-2026-10-31.md) for current
behavior, evidence and hosted qualification requirements. Original line numbers
and reproductions below describe the audited source, not the final implementation.

| ID / priority | Verified behavior and business impact | Affected files | Recommended action / status |
| --- | --- | --- | --- |
| GA-01 / Medium | Production mTLS AI transport has no default wall-clock deadline or response-byte cap. A stalled upstream leaves requests pending; its body handler appends all received chunks. A faulting upstream can consume connections/memory and hold work admission. Requires upstream/network failure or control; no external exploit demonstrated. | `apps/api/src/lib/ai-client.ts:57`, `:67`, `:82`; callers without signals include `apps/api/src/routes/public.ts:211`, `:237`, `:312` and `apps/api/src/routes/sdk.ts:1177`. | **Locally remediated; see linked assessment.** Original recommendation: Add an explicit bounded transport deadline, response byte counter, reliable abort/close handling and client-disconnect propagation. Validate budgets against allowed Standard runtime and cleanup needs; do not change inference settings or use an arbitrarily short timeout. |
| GA-02 / Medium | Concurrency leases expire after 120 seconds without renewal/completion fencing, while example AI wait/job limits allow 300/1800 seconds. Actual Lua admits replacement work after expiry even if the prior synthetic job is still active; active-work counters can undercount. Separate worker/queue controls may constrain execution, so this is not proof of GPU oversubscription. | `apps/api/src/lib/tryon-concurrency.ts:26`, `:36`, `:60`, `:89`; `deploy/env/api.production.example:20`; `deploy/env/ai.production.example:89`, `:90`. | **Locally remediated; see linked assessment.** Original recommendation: Design bounded renewal/fencing tied to actual job lifecycle, request cancellation, worker death and restart/reconciliation. A timeout alone does not prove CUDA/RQ work stopped. Test fairness/isolation and target-GPU limits before enabling four requests. |
| GA-03 / Medium | The canonical migration wrapper puts a credential-bearing DATABASE_URL into child `psql`/`pg_dump` argv. The restore wrapper uses the same URI pattern. Process listings or process/audit telemetry may expose the password to principals allowed to inspect arguments. This is a conditional local/host visibility risk, not remote anonymous database access. | `deploy/scripts/migrate-with-evidence.sh:47`, `:62`; `deploy/scripts/restore-postgres-backup.sh:50`, `:59`. | **Locally remediated; host/release approval still required.** Original recommendation: Do not execute these wrappers with credential-bearing URIs pending reviewed credential-free connection arguments plus private libpq passfile/service configuration and argument-redaction tests. Merely moving the same password to an environment variable is not universal secrecy. |
| GA-04 / Low | A full prospective text-source secret scan exits 1 on three reviewed non-secret values: social-image filenames, a provider key UUID and Neon project/org identifiers. This can obstruct a clean release or encourage unsafe broad scanner suppression. No issued secret was confirmed among these alerts. | `apps/web/scripts/render-social-preview.mjs:30`; `docs/email-credential-rotation-2026-10-23.md:64`; `docs/neon-staging-task4-2026-10-23.md:9`; scanner invocation `.github/workflows/launch-readiness.yml:35`. | **Locally remediated; see linked assessment.** Original recommendation: Review narrowly scoped exact-literal/path exceptions or source wording, retaining scanner negative controls. Do not ignore entire docs folders, commits, token prefixes or generic credential names. GitHub CI for a future commit was not run. |

### Reproduction and limits

All evidence is under `runtime/launch-evidence/project-gap-audit-20261031/`.

- **GA-01:** `ai-transport-fixture.cjs` loads the actual TypeScript helper in an
  isolated VM with synthetic HTTPS/filesystem adapters. No default request
  timeout is supplied and no cancellation occurs during the bounded 100 ms
  observation; the fixture closes the request itself. Four MiB of streamed
  bytes with no Content-Length are buffered, and explicit caller abort works.
  The absence of a byte counter/default deadline is independently visible in
  source. Four MiB acceptance alone does not establish every larger response
  will succeed. This adapter does not test native HTTP framing or real TLS.
  Receipt: `ai-transport-adversarial.json`.
- **GA-02:** `lease-expiry-fixture.cjs` runs the actual helper and Lua against an
  owned Redis container with network disabled, no host ports and no host mounts.
  Limit one denies the second request before expiry; at synthetic +120001 ms
  another request succeeds while the scenario keeps the first job active.
  Redis reports one lease for two logically active attempts. No GPU work runs;
  the first-job lifetime is a scenario, not measured inference. The labelled
  fixture was removed. Receipt: `lease-expiry.json`.
- **GA-03:** `database-uri-argv-fixture.mjs` instruments the existing offline
  migration-wrapper fixture. The actual wrapper receives a synthetic password
  URI; owned `psql`/`pg_dump` stubs record only whether that synthetic value
  reached arguments. Pending, ready, bad-history and changed-history scenarios
  reach the credential-bearing CLI arguments. Earlier refusal controls do not.
  No native database client connects and no real URI is read or printed.
  Receipt: `database-uri-argv.json`. Restore argv handling is source-verified,
  not separately dynamically instrumented in this audit.
- **GA-04:** Gitleaks 8.30.1 scans a source-only snapshot of 723 text files with
  the existing configuration and original relative paths. Three remaining
  alerts were inspected as non-secret metadata/filenames. An initial scan from
  the outer directory also flagged three public RFC 6238 fixture seeds because
  the snapshot prefix prevented the existing narrow path exception matching;
  rerunning from the snapshot root restored those exact exceptions. No scanner
  policy was changed. Final redacted receipt: `gitleaks-rooted.redacted.json`.

## Database release defects handled concurrently in Task 5

The parent agent's final fixture is
`runtime/launch-evidence/database-release-c08c5d1b573c09f3/report.json`
(fourteen groups). Its findings are separate from the four audited items above:

1. The old Windows Plan path required an entirely applied migration history and
   rejected a valid 12-applied/3-pending state. It now reuses the canonical
   read-only history inspector.
2. A direct Windows Migrate shortcut could bypass the canonical backup/history/
   exact-release procedure. The shortcut is closed; it does not authorize live
   migration through the new Plan path.
3. Reapplying broad staging grants after the email migration could permit
   complaint-block deletion and future-table writes. The actual old primitives
   reproduced this in the owned fixture. Explicit table allowlists, narrow email
   privileges and denied future-object defaults replace broad grants. Incremental
   12-to-15 migration/data-fence checks, repeated grants, wrong-target refusal and
   restoration of the twelve-migration backup passed locally. The final policy
   also limits access to eighteen named sequences, denies an existing unknown
   sequence, and preserves CRUD for all twenty-six ordinary application models.
   The generic role fixture independently passed five groups in
   `runtime/launch-evidence/database-role-70a5b250666f/report.json`.

Fresh read-only Neon Plan evidence reported by the parent remains twelve applied
and three pending migrations; no live migrations/grants were executed. These
local fixes are not independent retest and do not establish deployed acceptance.
GA-03 has since been fixed locally with private passfiles and credential-free native argv.
Host/release/backup acceptance and authorization still precede any live execution.
See [the final Task 5 record](database-release-task5-2026-10-31.md) for the
execution hold, release procedure and full local launch-regression results.

## Repository scope and test results

Inventory basis: Git tracked plus non-ignored untracked filenames at audit start,
recorded in `inventory.json`:

| Category | Files |
| --- | ---: |
| Application/source/config | 246 |
| Deployment, scripts and tests | 298 |
| Documentation/text | 179 |
| Media or binaries | 19 |
| Other metadata | 19 |
| **Total inventoried** | **761** |

This inventory covers each included filename/classification, not individual
manual/dynamic verification of every file. Ignored secrets, node_modules,
virtual environments, Git objects, build output, runtime customer data and model
weights were not opened. Media/binaries were classified, not decoded or licensed.
No credential-bearing file contents were requested. Zero credential candidates
in the non-ignored inventory does **not** establish absence of ignored or
external secrets; the previous known Prelaunch credential inventory still matters.

The 723 copied source/deployment/document text files were scanned for secrets;
the source subset received contextual risk-pattern searches. Syntax checks parsed
285 JS/TS and 130 Python files without syntax diagnostics. Syntax and pattern
checks are not semantic/type proofs. Reviewed runtime API routes/services/libs
had no matched unsafe raw SQL call; matches occurred in operator/test scripts and
require their own fixed-target/fixture review. The raw HTML match was the escaped
structured-data renderer. No matched shell-enabled execution or disabled TLS
validation assignment was found in the searched source; this limited pattern
set cannot establish absence of every injection or transport weakness.

Fresh tests under **Node v24.22.1**, sanitized environment, synthetic unreachable
database URL and no SMTP/cloud credentials:

- **18/18 suites passed:** authorization, account terms, storefront tokens,
  origin-cache/CORS, input validation, image upload, log privacy, billing security,
  Shopify foundation, email event policy, email templates, Neon target/TLS guards,
  try-on quality guards, admin MFA, shopper-media inventory, storage erasure,
  storage credentials and security-harness refusal tests.
- **95/95 security-boundary cases**, **21/21 password-security cases**, and
  **23/23 security-tooling authorization/refusal tests** passed. These include
  adapters/owned local fixtures, not deployed production behavior.
- The first diagnostic batch picked system Node 20.19, outside the package's
  declared supported range. Sixteen suites passed and two owned loopback storage
  fixtures failed sandbox EACCES. All eighteen passed when rerun under explicit
  supported Node 24 with permitted loopback. Initial logs are preserved; they are
  neither represented as target-runtime acceptance nor counted as app bugs.

Evidence: `node24-safe-unit-tests.json`, per-suite logs,
`security-boundaries.log`, `password-security.log`, `security-tooling.log`,
`static-review.json`, `python-syntax.json`. Parent edits may continue; exact
release checks must run again on the final clean candidate/artifacts. Passing
unit fixtures do not negate the separately reproduced open design gaps.

## Remaining launch gaps, not newly discovered exploits

| Area | What remains unverified or blocked |
| --- | --- |
| Live staging / isolation | Workstation still pending. No complete hosted HTTPS/proxy/auth/upload/tenant/storage/runtime acceptance; default-private/indexing controls are not a substitute. |
| Database | Three migrations/grants pending live; private network/provider restrictions, actual app connection, current backup/recovery and production secret rotation acceptance remain. Authentication is still needed to reach the Internet-accessible provider endpoint; do not describe it as hacker-proof. |
| Secret ownership / email | Historical all-domain key consumer cutover remains open. Fresh Resend MFA/scopes/TLS were checked by the parent; Zoho mailbox/client/recovery policies need refresh. No hosted bounce/complaint callback, retention/alert drill or stronger-DKIM rollout completed. |
| Dependency / model supply chain | No fresh external vulnerability feed or exact final-image audit was run by this agent. The existing Accelerate/runtime review candidate and GPU compatibility/quality acceptance remain unresolved; old clean audit dates do not close today's gate. |
| Privacy / backups | Local S3-compatible erasure tests passed; deployed schedulers, legacy prefixes, provider/backups, restored data and GPU spool lifecycle still need evidence. An independent encrypted backup outside this laptop and actual recovery ownership remain open. |
| Billing / reporting | Razorpay onboarding remains owner-deferred pending documents. Provider-specific live/test-mode lifecycle, invoice delivery, tax/commercial approval and private reporting sync are not certified by the billing unit suite. |
| Shopify | App/Dev store exist, but real installation, embedded session/callbacks, catalog/theme/SDK, uninstall/privacy and operational acceptance remain. |
| Quality / four requests | No target GPU run. All four independent outputs scoring at least 0.95, calibrated visual realism, ownership/isolation, latency, headroom and soak evidence remain required. The original three-tenant gate does not replace the separately documented four-request requirement. No Standard model/profile/steps/scoring or SDK change was made by this audit. |
| Commercial/legal | Owner has no written CatVTON commercial permission. Supporting model/asset rights and global privacy/guardian/refund/vendor terms still need qualified review. Free pilots do not automatically resolve commercial model rights. |
| Independent assessment / pilot | No qualified independent assessor or legal/runtime reviewer appointed; no live authorized independent pentest/retest or controlled pilot exit evidence. This delegated engineering review cannot stand in for them. |
| Release integrity | Dirty worktree, clean exact-release/image binding, final CI and approved deployment remain open. This audit did not commit, stage, push or publish. |

## Next remediation order

1. Keep the live migration hold for GA-03; implement private libpq credential
   handling and verify argv/log negative controls before using the wrappers.
2. Fix GA-01 and GA-02 together with explicit transport/job lifecycle semantics.
   Test stalled/truncated/oversized responses, cancellation while work continues,
   lease renewal/loss, restart and cross-tenant fairness. Preserve Standard
   numerical/model behavior and require target-GPU acceptance afterward.
3. Resolve the three narrow scan false positives with negative controls and rerun
   source/history scans against the clean release candidate.
4. Complete hosted/provider, rights/reviewer and target-GPU gates using actual
   evidence; retain each unresolved risk in the launch decision.

Credential-handling primary references supplied by the Task 5 agent:
[PostgreSQL connection environment variables](https://www.postgresql.org/docs/current/libpq-envars.html)
and [private password files](https://www.postgresql.org/docs/current/libpq-pgpass.html).
No external source was contacted by this audit agent.
