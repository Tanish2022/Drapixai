# DrapixAI project failure and risk review — 3 November 2026

**Six new failure cases reproduced. Thirty-two tracked items cover those cases, existing launch gaps and conditional risks.** These are not thirty-two independently verified security exploits. Launch remains blocked. No application/model/provider state was changed; only private review evidence and this report were written.

Coverage: inventoried 784 project files, pattern-scanned 728 text files, and manually traced selected critical paths across API, SDK/web, AI queue/worker, schema/migrations, storage/privacy, billing/Shopify, CI and operations. This is a focused engineering review, not line-by-line semantic certification of every file or an independent penetration test. Secrets, ignored dependencies/build/runtime data and media/model contents were excluded from source scanning.

Priority is an engineering/business urgency label. “Launch blocker” is a release obligation, not a CVSS Critical vulnerability rating. Each item states whether it was reproduced, freshly observed, previously documented or conditional.

**Current verification**

- Fresh read-only staging Neon Plan: 12 applied migrations, 3 pending; no migration, permission or production change.
- Rechecked exact hosted review run 41521841246: application, secret/history scan, API/web image scan, offline ZAP fixture and model-backport jobs pass. Mandatory AI dependency audit fails on Accelerate/rembg; two historical exceptions remain. Passing fixtures do not close the new fault cases below.
- Existing GA-01 HTTP transport, GA-02 conservative admission, GA-03 credential-argv and GA-04 source-scan corrections are not reclassified as unfixed. NEW-01 is the distinct Python Redis path; conservative uncertain-work holds remain necessary safety controls.
- No target-GPU work, real payment/refund, customer email, external attack, model download or live production query was performed. Provider/cloud settings beyond the staging Plan were not freshly re-audited.

**Newly reproduced failure cases**

| ID | Priority | Finding | Verified effect |
| --- | --- | --- | --- |
| NEW-01 | High | AI Redis operations have no configured socket/connect deadline | An accepting but silent Redis peer stalls the real AI client. Synchronous Redis calls also run directly inside the async readiness route, so a dependency stall can block that event loop. Node-side Redis hardening does not cover this separate Python client. |
| NEW-02 | High | AI allowance conflicts with paid-plan allowances | The same merchant ID reaches an AI calendar-month counter capped at 1,200 by default, while API Growth/Pro quotas are 7,500/25,000. With committed defaults the AI refuses attempt 1,201 even though the API can show paid quota remaining. A private live override was not inspected. |
| NEW-03 | Medium | Pre-enqueue failures consume the separate AI allowance | The limiter increments before the first spool write. Injected spool-full failure creates no job but leaves the AI count consumed. The API can return/refund a no-result outcome while this separate counter remains reduced; conservative admission may also require operator reconciliation. |
| NEW-04 | High | AI timeout branch can cancel/delete an already completed job | After the polling loop the method refreshes the job but checks only not-started. A job finishing at that boundary has an output but is not started, so it enters cancellation/deletion rather than completed-result handling. The 504 receipt remains uncertain and can leave capacity/quota held. |
| NEW-05 | Medium | SDK request timer does not cover the complete request lifecycle | The timeout is cleared after response headers, before blob/json consumption. A stalled body outlives the configured deadline. On network rejection the timer is not cleared; finalization sets activeController to null and the later timer raises TypeError. Initial validation and token-provider waits also lack the try-on deadline. |
| NEW-06 | High | Public API completion receipt and webhook can be lost after HTTP success | The V1 route updates idempotency and queues its merchant webhook in a fire-and-forget finish callback. Injected DB failure leaves a successful response with processing receipt and no durable webhook row; only an error log remains. A process crash in this window has the same unverified durability risk. |

**Detailed evidence and next fixes**

**NEW-01 — AI Redis operations have no configured socket/connect deadline**

Status: Reproduced. Source: [drapixai_ai/queue/redis_queue.py:16](C:/Users/tanis/OneDrive/Desktop/Drapixai/drapixai_ai/queue/redis_queue.py:16).

Evidence: python-reproductions.json: actual Redis module/client; healthy RESP peer passed, blackhole required the external two-second watchdog. Both configured socket deadlines were null.

Next fix: Bound AI Redis connection/command/pool waits and offload blocking readiness operations. Preserve uncertain-work holds and GPU job budgets; do not refund/release merely because a network deadline expired.

**NEW-02 — AI allowance conflicts with paid-plan allowances**

Status: Reproduced with default configuration. Source: [drapixai_ai/limits/usage_limiter.py:39](C:/Users/tanis/OneDrive/Desktop/Drapixai/drapixai_ai/limits/usage_limiter.py:39).

Evidence: python-reproductions.json: actual UsageLimiter class with a recording counter; 1,200 of 1,201 attempts admitted. SDK passes String(user.id); no BASIC_LIMIT override found in committed deploy examples.

Next fix: Define one authoritative plan/period entitlement and a separately documented abuse budget. Bind any downstream allowance to server-authenticated tenant state; do not accept browser-supplied paid limits or simply raise all limits.

**NEW-03 — Pre-enqueue failures consume the separate AI allowance**

Status: Reproduced. Source: [drapixai_ai/services/tryon_service.py:47](C:/Users/tanis/OneDrive/Desktop/Drapixai/drapixai_ai/services/tryon_service.py:47).

Evidence: python-reproductions.json: actual enqueue method, synthetic spool failure before any queue call, zero jobs and one consumed AI count.

Next fix: Separate abuse-attempt accounting from billable quota and compensate only proven pre-dispatch failures using idempotent proof. Keep ambiguous enqueue acknowledgements fail-closed.

**NEW-04 — AI timeout branch can cancel/delete an already completed job**

Status: Reproduced terminal-state boundary. Source: [drapixai_ai/services/tryon_service.py:107](C:/Users/tanis/OneDrive/Desktop/Drapixai/drapixai_ai/services/tryon_service.py:107).

Evidence: python-reproductions.json: actual wait method with a completed-at-deadline Job double; cancel and delete called while output exists. Installed RQ 1.16.2 cancel source was inspected: it rejects already-canceled jobs, not finished jobs. Full RQ/GPU race not executed.

Next fix: Re-check finished/failed/queued states after the final refresh, retrieve completed output consistently, and make queue cancellation conditional on authoritative state. Test claim/finish races without shortening inference or releasing unknown GPU work.

**NEW-05 — SDK request timer does not cover the complete request lifecycle**

Status: Reproduced; related startup gap source-confirmed. Source: [apps/web/public/sdk.js:772](C:/Users/tanis/OneDrive/Desktop/Drapixai/apps/web/public/sdk.js:772).

Evidence: sdk-reproduction.json: original request-through-blob source block, real Fetch and owned loopback server; normal control passes, a 100ms budget remains pending at 400ms, and network failure produces the old-timer null-abort TypeError. This is not a full browser DOM test.

Next fix: Keep a bounded deadline through body reading; clear timers in finally and capture a controller per attempt. Bound startup/token acquisition and response bytes; test close, withdrawal, retry and malformed/stalled responses in the real browser.

**NEW-06 — Public API completion receipt and webhook can be lost after HTTP success**

Status: Reproduced fault-injection gap. Source: [apps/api/src/routes/v1.ts:267](C:/Users/tanis/OneDrive/Desktop/Drapixai/apps/api/src/routes/v1.ts:267).

Evidence: api-reproductions.json: actual finish callback with synthetic persistence adapters; healthy control completes/queues once, failed write leaves processing/zero queued messages. Real process-kill/host drill not performed.

Next fix: Persist result-linked completion and a stable, deduplicated outbox in the same durable transaction before success. Add reconciliation and conditional/fenced receipt writes. Preserve the no-photo-retention policy rather than storing preview bytes for replay.

**Existing blockers and delivery gaps**

| ID | Priority | Gap | Failure if launched early / next evidence |
| --- | --- | --- | --- |
| KNOWN-01 | Launch blocker | Two AI dependency findings and two historical exceptions remain | The exact sanitized review commit still fails the mandatory AI audit on Accelerate and rembg. Review-only backports are tested but not approved/integrated. The resolved reference graph is not the actual Blackwell image; its inherited Torch/setuptools and other serving pins still need their own audit. Next: Obtain independent patch review, integrate supported fixes into an isolated exact Blackwell image, scan its actual packages/OS, then qualify Standard GPU parity. Keep the blocking audit and remaining applicability decisions visible. |
| KNOWN-02 | Launch blocker | Staging database has 12 applied migrations and 3 pending | Current source expects expiring Shopify tokens, catalog reliability and email-event tables/fields that the inspected staging schema does not yet provide. Enabling those new flows against it risks database errors. Local fixture migrations passing do not migrate Neon. Next: Review/freeze the exact release, verify an encrypted recoverable backup and target, then execute only the separately approved migration/grant workflow and hosted acceptance. |
| GAP-01 | Launch blocker | Private CPU staging is not deployed on the intended workstation | The latest confirmed workstation status remains pending. HTTPS/VPN/private listeners, actual container identity and release acceptance are not demonstrated. Next: Perform hardware/host handover, private CPU deployment with inference intake off, then staged certification. |
| GAP-02 | High | Chosen payment provider is not integrated/qualified | Owner-deferred Razorpay onboarding needs documents; the implemented payment code is Stripe-only. No production Stripe account or Razorpay/Shopify-billing acceptance is established. Next: Resume the existing provider onboarding when documents are available; implement and test payments, renewal, cancellation, mistaken-charge correction and reconciliation before taking money. |
| GAP-03 | High | Invoice generation/delivery and Sheets sync remain unimplemented | A tested sender and empty private Sheet do not create durable invoices, issuer/tax snapshots, retry delivery or a reporting outbox. Next: Implement immutable invoice records and a scoped, idempotent reporting/delivery outbox after tax/privacy review. No internal finance recipient is selected yet. |
| GAP-04 | High | Shopify installation/catalog/storefront lifecycle is not accepted live | Synthetic-provider fixtures cannot establish real App Bridge, OAuth permissions, refresh tokens, catalog media, theme proxy, uninstall/redaction or merchant-domain behavior. Next: Migrate staging, configure reviewed HTTPS callbacks/scopes, then test the development store lifecycle end to end. |
| GAP-05 | Launch blocker | Standard GPU quality, latency and four-request capability are unproven | No target-GPU direct/SDK parity, real 50-case exit or three/four-tenant acceptance exists. Current defaults admit three globally/one per tenant; AI batch max is capped at three. Hardware specifications do not establish four simultaneous >=0.95 outputs. Next: Use rights-cleared inputs and exact candidate artifacts for quality/VRAM/latency/isolation/soak tests. Keep Standard thresholds, model pins and safety controls unchanged. |
| GAP-06 | High | Live privacy/retention coverage remains incomplete | CPU deletion fixtures passed, but live cron/log exports, GPU spool/downtime recovery and backup retention are unverified. The scoped staging IAM identity does not cover legacy session/outputs inventory/purge. Permission denial cannot prove absence. Next: Review necessary identity scope and actual data inventory, deploy/observe cleanup, verify retries/versions/backups and obtain privacy sign-off. |
| GAP-07 | High | Company recovery/off-host backup is not proven | Local snapshots and synthetic restores do not prove a recoverable encrypted off-host company backup, target-host disaster recovery or agreed RPO/RTO. Managed provider backup features were not freshly inspected. Next: Verify a real encrypted backup outside this laptop, restore it in an approved isolated target and record recovery timing/operators. |
| GAP-08 | High | Critical alert delivery and response ownership are unverified | Admin/support destinations were chosen, but delivery, acknowledgement, coverage and escalation have not been demonstrated. Conservative unknown-work holds need a trained operator. Next: Test authorized alerts and emergency intake disable/reconciliation; assign owners, coverage and escalation. |
| GAP-09 | High | Credential cutover and Ubuntu identity handover are unfinished | Historical mail-key consumers/retirement and production rotations are not closed. Windows DPAPI/CNG stores are user/machine-bound and cannot serve as portable Ubuntu credentials. Next: Map consumers, perform coordinated cutover/revocation drills, and provision distinct Linux/staging/production identities without exporting private stores. |
| GAP-10 | Launch blocker | Commercial model rights and qualified legal approval remain unresolved | The owner confirmed no separate written CatVTON commercial permission. Supporting model/checkpoint/media rights, worldwide/all-ages handling and exact policies/contracts lack qualified sign-off. A free business pilot does not itself supply permission. Next: Appoint qualified reviewers and resolve permissions for the exact commercial use, assets, subprocessors, consent/guardian handling and policies. Preserve the realism pipeline while resolving rights. |
| GAP-11 | Launch blocker | Independent penetration testing/remediation acceptance is absent | No appointed independent assessor or completed authorized staging/GPU assessment/retest exists. Local engineering fixtures and the unqualified/truncated Strix model are not that evidence. Next: Appoint an assessor, agree exact authorized targets/rules, test staging, remediate and independently retest. |
| GAP-12 | Launch blocker | Controlled pilot exit evidence is absent | No permitted target-GPU merchant pilot, measured quality/reliability outcomes or signed exact-release go-live decision is established. Next: Secure permitted pilot inputs/partners, run the approved onboarding/support/stop plan and record results before approval. |
| GAP-13 | Medium | Human accessibility and per-asset provenance remain incomplete | Earlier automated accessibility/layout checks pass, but they do not establish screen-reader/human acceptance or documentary commercial rights for every depicted person, garment and asset. Next: Complete human assistive-technology checks and source/permission records for the current assets; retain approved branding. |
| GAP-14 | High | Review branch passing subsets is not company release approval | The sanitized branch is clean and tested, but the original workspace has extensive uncommitted work and private operator presets. No merge/deployment/company approval occurred. Deploying an arbitrary working tree or treating the reference audit as GPU clearance risks mismatched code/config/artifacts. Next: Freeze/review one exact release, preserve private work and bind all host/config/migration/image evidence to it; use the approved release process. |

These gap statuses come from current source, the fresh staging Plan, exact CI evidence and the named prior task records. They do not assert that an uninspected live provider is currently compromised.

**Conditional failure modes**

| ID | Priority | Potential failure | What is established / required next |
| --- | --- | --- | --- |
| POT-01 | High | Independent Prisma pools have no demonstrated aggregate budget | Seventeen production module-level PrismaClient instances were found. Per-instance pools multiply with API replicas and host CPU-based defaults; actual Neon/application connection exhaustion has not been load-tested. Next: Review a shared/purpose-budgeted client design, runtime connection_limit/pool_timeout settings and target-load measurements. Do not assume all 17 pools are full. |
| POT-02 | Medium | An old outgoing-webhook attempt can overwrite a newer success | Claims can be reclaimed, but delivered/retry updates use only delivery ID. In a synthetic suspended-old-owner scenario, delivered/attempt 2 becomes retrying/attempt 1. Duplicate notifications or incorrect retry exhaustion can follow. Next: Add a monotonic claim token/attempt and conditional completion/failure updates; run a real multi-worker lease-expiry test. |
| POT-03 | High | Billing ordering, parallel checkouts and full payload binding need qualification | Checkout exclusion is not a serialized per-tenant active-checkout constraint; different idempotency keys can pass before a subscription is linked. Subscription ordering uses event timestamps/priorities, not canonical total state, and receipt identity is not a complete event-content digest. Next: Use provider reconciliation, payload/tenant binding and per-tenant checkout coordination; test event reordering, lost acknowledgements and competing keys in the chosen provider. |
| POT-04 | Medium | Per-process scheduled jobs can duplicate/overlap across replicas | Trial reminders and housekeeping schedules start in every API process; the notifier has no durable reminder-date claim. node-cron 4.2.1 catches rejected callbacks (so no process-crash claim is made), but that does not coordinate replicas or backfill downtime. Next: Use a single scheduler/leader or durable per-operation claims, bounded overlap, retry/backfill and deduplicated notification dates. |
| POT-05 | Medium | AI S3-cache initialization silently falls back to local storage | If configured S3 client initialization fails, the cache constructor changes backend to local even in production. That can violate the intended topology or make caches disappear between replicas/restarts. Current committed production cache is local, so this is conditional, not a proven current outage. Next: Fail closed when a required backend cannot initialize, or explicitly authorize/monitor the fallback topology and retention. |
| POT-06 | Medium | Startup can re-apply stale administrator credentials/role | ensureAdminUser treats configured bootstrap credentials and operator role as authoritative on every boot. A password change/demotion not coordinated with environment secrets can be reversed on restart. This may be intentional managed configuration; its lifecycle needs explicit acceptance. Next: Define the authoritative rotation/offboarding procedure or make bootstrap one-time; test password change, restart and offboarding with MFA/session revocation. |
| POT-07 | Medium | Legacy stored-object replay reads are unbounded | readStoredObject concatenates the entire S3 body and synchronously reads local files without a byte/deadline budget. An oversized/corrupted legacy object or stalled stream can exhaust resources. No attacker-writable current object path or live exploit was demonstrated. Next: Bound streaming bytes/time, validate allowed bucket/key/type and keep local reads off the event loop where appropriate. |
| POT-08 | Medium | Billing-period start is inferred instead of recorded from provider | A previous-month calculation cannot fully express month-end anchors, proration or provider changes. This can mislabel billing/reporting periods; current wrong customer charging or quota bypass was not established. Next: Persist validated provider period boundaries and test 28/29/30/31-day transitions and changes before enabling live billing. |
| POT-09 | Medium | Business/event metadata growth and retention are not fully governed | Email callback metadata has a bounded purge, but no corresponding deletion scheduler was located for EmailLog, WebhookDelivery or billing receipts. Indefinite growth and excess personal/business metadata retention are conditional risks; legally required accounting/audit records must not be erased indiscriminately. Next: Define per-record legal/operational retention, minimal fields, archive and bounded cleanup; monitor row growth and rehearse restore/deletion interactions. |
| POT-10 | High | A single self-hosted workstation has shared power/network/host failure exposure | CPU, GPU, edge availability and operational access depend on one location unless failover is designed. UPS capacity/runtime, ISP uptime, remote recovery and backup-host operation are not proven by purchase specifications. Next: Measure the actual electrical/network load and outage behavior; define recovery/failover and capacity/backpressure budgets with intake containment. |

POT-02 additionally has a synthetic stale-owner counterexample in api-reproductions.json: delivered/attempt 2 is overwritten by retrying/attempt 1. A real multi-process lease-expiry test remains required. Other potential items are source-backed risks, not claimed production incidents.

**All 22 public-launch evidence gates**

These are distinct from the 18 preparation tasks and this 32-item risk register. No gate is marked publicly closed by this review; local preparation can be passing while hosted, GPU or qualified approval evidence remains open.

| Gate | Current disposition |
| --- | --- |
| clean-release-commit | Clean sanitized review head exists; company approval and exact deployed/private configuration binding remain open. |
| disposable-db-migration | Disposable migration/immutability fixtures pass; live staging still has three pending migrations. |
| container-image-scan | API/web image jobs pass; actual integrated Blackwell AI image remains unqualified. |
| two-tenant-staging | Local tenant fixtures pass; live deployed two-tenant acceptance open. |
| audit-chain-staging | Local immutable audit fixtures pass; exact deployed chain acceptance open. |
| retention-staging | Local/versioned fixtures pass; full live legacy-prefix/GPU/backup acceptance open. |
| private-services | Topology guards pass; actual workstation listeners/firewall/VPN not verified. |
| backup-restore | Synthetic restore passes; actual encrypted off-host/host recovery and RPO/RTO open. |
| secret-rotation | Partial provider/key preparation exists; complete consumer cutover/revocation drill open. |
| alerts | Private metrics/fixtures pass; actual operator delivery/acknowledgement open. |
| sdk-quality-parity | CPU image/scorer contracts pass; target-GPU direct/SDK realism/latency evidence open. |
| three-tenant-gpu | Default admission policy is three global/one tenant; real GPU acceptance open. |
| quality-matrix | Tooling passes; rights-cleared 50-case target-GPU matrix open. |
| authorized-pentest | Preparation only; independent engagement/remediation/retest open. |
| edge-operator-access | Source controls prepared; actual host/VPN/firewall/operator acceptance open. |
| environment-isolation | Some AWS/Neon preparations exist; exact hosted runtime and production isolation open. |
| auth-lifecycle | Strong local HTTP/SQL/crypto fixtures pass; deployed Google/operator/offboarding acceptance open. |
| log-privacy | Local redaction tests pass; real proxy/AI/observability exports and retention open. |
| billing-security | Stripe synthetic fixtures pass; chosen-provider billing/tax/invoice acceptance open. |
| failure-containment | Local admission/transport fixtures pass; new CPU faults identified; actual GPU/OOM/host recovery open. |
| legal-privacy-approval | Qualified approval and commercial model rights open. |
| controlled-pilot-approval | Preparation only; permitted pilot exit evidence and founder go-live approval open. |

**Recommended CPU-only fix order**

1. Bound Python Redis waits and complete SDK timeout/timer handling (NEW-01, NEW-05).
2. Align authoritative paid quota and no-dispatch failure accounting (NEW-02/03).
3. Correct the completed-at-deadline state race (NEW-04), preserving uncertain-work safety.
4. Make V1 completion/idempotency/outbox durable and fence old webhook attempts (NEW-06, POT-02).
5. Budget database connections and coordinate scheduled jobs; continue provider/invoice preparation without taking live payments.
6. Independently review AI backports and resolve legal/model permissions in parallel; qualify exact GPU artifacts only on the delivered host.

Do not lower the 0.95 Standard quality threshold, change model pins/masks/scoring, enable four-request intake, or release uncertain GPU work to make tests look green. The existing source and protected serving pipeline were preserved. Final hash comparison found all 728 previously inventoried text files unchanged; the new report and ignored evidence are the only review outputs.

**Evidence and sources**

Private machine-readable register: [report.json](C:/Users/tanis/OneDrive/Desktop/Drapixai/runtime/launch-evidence/project-failure-review-20261103/report.json). Raw reproductions, source hashes, safe Neon summary and coverage inventory are alongside it. Reports remain local; no public push or provider mutation was performed for this review.

- [Exact hosted run](https://github.com/Tanish2022/Drapixai/actions/runs/41521841246)
- [Accelerate advisory](https://osv.dev/vulnerability/PYSEC-2026-3804): High under CVSS 3.1, Medium under CVSS 4; malicious checkpoint index paths/pipes.
- [rembg advisory](https://github.com/danielgatis/rembg/security/advisories/GHSA-qr6x-7v33-6qmg): upstream SAM public-server model injection. The app does not expose that server interface; applicability and backport approval remain separate from version matching.
- [Prisma client/pool background](https://www.prisma.io/docs/orm/v6/prisma-client/setup-and-configuration/instantiate-prisma-client). The app manifest uses Prisma 5 (`^5.0.0`); the finding is the observed 17 client constructions and an unverified aggregate budget, not a claim that Prisma 6/7 defaults or a computed connection count were measured here.
- Prior local records: AI security remediation, project-gap remediation, billing reliability, privacy/retention, company release review, workstation handover and the pre-workstation tracker.

No direct exploitable SQL injection, XSS or TLS-verification-disable finding was established by this pass. Static matches were reviewed as leads rather than counted as vulnerabilities. This does not establish absence of such flaws outside the inspected paths.
