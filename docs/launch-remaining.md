# DrapixAI launch checklist

21 December 2026 · Main app · [Prior evidence](launch-progress.md) · [Release requirements](public-launch-readiness-checklist.md)

**Hold public launch.** The private Oracle website and merchant API work together against an isolated Neon database. The existing merchant database still needs a separate cutover. Leave the old workstation relay disconnected. Keep live payments, public shopper intake and the optional queue disabled. The separate public prelaunch waitlist stays unchanged.

## Roadmap review

Reviewed against the [public launch roadmap](https://chatgpt.com/space/page_08162c6b01108191974751620261113a) on 21 December. The saved evidence refers to `b9cc281e`. At the local review of `93f05573` with uncommitted changes, all 22 release checks were pending. New local tests cannot transfer approval between commits. Preserve the earlier record.

| Roadmap step | Current position | What allows the next step |
| --- | --- | --- |
| 1. Set release scope | Private only. Zero of six fine-tuned packages selected. | Verify the selected packages, allowed markets, audiences, integrations and billing on the actual web, API, cache and worker paths. No stock substitution. |
| 2. Prove merchant onboarding | [Private Oracle email signup](#private-oracle-merchant-signup), [HTTPS store ownership](#oracle-store-ownership-and-account-recovery) and [account isolation, email recovery and first catalog import](#oracle-account-isolation-and-first-product) passed. | Test photo preparation, matching, preview approval, publication and each live integration independently. Complete the cutover below and measure each route. |
| 3. Prove privacy and recovery | Component checks and database restore exist. | Prove consent before upload, withdrawal, encrypted temporary storage, timely deletion, delivery recovery, both operators' alerts and rollback on staging. Clear rights and market-specific privacy reviews. |
| 4. Qualify models | Waiting for the exact fine-tuned release. | Record 300 attempts, qualify each combination independently and measure capacity, delivery time and cost. Keep failed combinations closed. |
| 5. First five brands | No approved pilot cohort here. | Start with staff at one brand. Obtain separate merchant and DrapixAI approval before invited shoppers. Review store one before expanding. Require five technical passes and three price acceptances plus approved margins before paid invitations. |
| 6. Twenty pilot brands | Blocked on step 5. | Observe a reconciled monthly cycle after the twentieth brand with at least ten initial payers and 80% renewal. Preserve the starting cohort. |
| 7. Public registration | Closed. Keep the waitlist available. | Require all 22 checks on a clean candidate, independent review, no unresolved high or critical findings and founder sign-off. Rehearse a return to the waitlist. Verify regional pricing, support, public links and monitoring. |

The [verification guide](private-launch-verification.md#model-capacity-and-pilot-evidence) describes the evidence fields. Count pilot places separately from founder slots. Before opening registration, reconcile the prelaunch eligibility timestamps and terms with the main site, outreach, invitations, invoices and checkout. Do not award a founder slot on waitlist signup.

## Oracle staging cutover

**21 December preflight.** The restricted Neon connection matched the staging branch, database and runtime role. Ten accounts had ten distinct customer IDs. Both authenticator records belonged to inactive synthetic Oracle test accounts, with no active API keys. Preserve the rows. The old encryption key was unavailable locally. A new key can test a fresh, isolated merchant but cannot recover earlier enrollments.

The 740 audit entries had no broken references to their predecessors. Verification with the local staging audit secret returned `ENTRY_HASH_MISMATCH`. Continuity of references alone cannot establish authenticity. Verify the original signing key or previous signing keys before writing to that history. If they are unavailable, keep that database unchanged and use a separately authorized isolated Neon test environment. Never re-sign the old history to force a pass.

The Arm archive matched its recorded SHA-256. The Neon fixture passed its read-only preflight. The isolated test below does not clear the remaining checks for the existing database. Avoid a second scheduler against the same database while the prior API's status is unknown.

### Original Neon continuity recheck

21 December 2026 · Read-only staging checks · Cutover blocked

- The original staging branch and restricted role matched. All 755 audit entries linked to their predecessors, but none verified with the Windows staging signing profile. The profile contained no previous signing keys. This result cannot distinguish an unrelated key from altered records.
- The encrypted pre-migration backup passed its recorded checksum and restored into temporary network-isolated PostgreSQL. All **737** backed-up audit rows matched the current prefix. Account IDs, customer IDs, email addresses, password hashes, MFA flags and both complete authenticator rows matched. The temporary container was removed. This comparison establishes preservation since backup, separate from signature verification.
- All 18 rows after that backup were labelled `retention.tryon_review.completed` between 20 December 20:30 and 21 December 01:00 UTC. None had a user ID. The API schedules this task every 15 minutes. Treat the database as active until the writing service is identified. The event names alone do not identify the host or authenticate the events.
- Both enrolled test accounts still had corresponding authenticator rows. The Windows profile had no merchant encryption key. Readability is unproven. Neither a code nor a recovery token was consumed.
- All 27 applied migration checksums matched the local files. Only `20261221000000_merchant_store_domain` was pending. Keep the seven already completed migrations intact.

**Follow-up at 11:06 UTC.** A new comparison found 795 rows. The original 737 entries, account identity fields and both authenticator records still matched the protected backup. All 58 later rows carried the scheduled retention label with no user ID. An active writer must be accounted for before handoff. These comparisons alone cannot verify the signing key.

**Original service check.** A second read-only check with the original service keys verified **795 of 796** signatures with zero link breaks. It could read both existing factors and the two enabled accounts matched the two stored factors. No factors were consumed or reset. Only audit row 463 failed. The isolated Oracle profile still needs independent verification before it can use the original database.

#### Staging audit incident 463

**Disposition — source identified, signature unverified, original cutover blocked.** The row records a successful logout at 00:27:05.024 UTC on 16 December 2026. Its position is 425 in the 737-row prefix that matched the encrypted pre-migration backup. The mismatch therefore predates the December 20 migration. Both adjacent references are intact.

- A read-only join matched exactly one account to the Phase 3 signup test tag. The logout targeted a dashboard key belonging to that account. It was revoked less than one second before the event. The recorded test ended with HTTP 200 on logout, zero active test keys, zero bills and zero renders.
- The saved Phase 3 runner connected to the original staging database and set a fresh in-memory audit secret for that process. It imported the API database directly, outside normal startup. The runner exited without persisting that secret. The private evidence is under `runtime/launch-evidence/phase3-otp-staging/` in `run.cjs` and `signup-status.json`. Preserve the evidence and do not rerun the old harness.
- These facts corroborate the event. They cannot authenticate its signature. Do not re-sign, remove, exempt or silently trust this row. If an authorized copy of that run's signing key is located, verify it through the protected historical-key mechanism against the full chain. Without that key, retain the original database as unresolved and keep testing on the separate isolated database. No approval transfers to that environment from the original.

**Regression protection.** The application database module now refuses a direct import targeting the original Neon endpoint without a verified bootstrap. The audit append path also checks that profile before it writes. The tests exercise missing approval, both endpoint variants, an independent process key and zero inserted rows. These controls apply only to the updated application build. Database permissions are unchanged. After this fix the isolated merchant and billing suite passed 88 checks and removed its fixtures. See `runtime/launch-evidence/billing-635b181f2906f541/report.json`.

**Startup protection in the release candidate.** With `DRAPIXAI_REQUIRE_NEON_STAGING=1`, the API pins the original Neon database and role. The isolated Oracle service uses a different database and runtime role on that same branch. It requires sandbox mode, both billing providers disabled and try-on intake disabled. Both services verify the branch, database, runtime role, signatures, links and enrolled factors in a read-only transaction before importing the server or starting scheduled work. A failed or unavailable check blocks startup.

**Isolated staging inventory.** A read-only query with the isolated API role confirmed 24 accounts, eight enabled enrollments, eight stored factors, 165 audit entries with zero broken links and the store domain column. The role lacked table-level update, delete and truncate privileges on audit history. The inventory did not test the Oracle signing and encryption keys. Run the [isolated check](../deploy/staging/README.md#isolated-oracle-continuity-check) in the candidate API environment before switching traffic. No live deployment is implied.

The original startup floor is 755 entries and two factors. Release evidence requires at least 796 and two factors, with every signature valid. The isolated minimum is now 242 entries and eight factors. Preserve a trusted checkpoint outside the database and compare the full signed prefix on the next check. See the [candidate procedure](../deploy/staging/README.md#isolated-oracle-continuity-check).

**Retirement pending.** The [original Neon disposition draft](compliance/2026-12-22-original-neon-retirement-disposition.md) records the verified S3 upload and independent KMS restore. The restored fingerprint of row 463 matches, but its signature remains unverified. Legacy access revocation and Founder and Technical Lead sign-offs remain pending. Keep both sites under the audit gate.

**Local rehearsal on 93f05573 with working changes.** On an isolated restore of the protected pre-migration backup, SQL migrations 21 through 28 preserved the protected identity fields, both authenticator records and the audit history after each step. This offline SQL replay did not change the live ledger. Separate synthetic runs passed the following checks under `runtime/launch-evidence/`.

| Verification | Checks | Local report |
| --- | ---: | --- |
| Prisma migrations, pending-domain preservation and backup | 16 | `database-release-6a1fcfbd756c787b/report.json` |
| Restricted runtime permissions | 6 | `database-role-3be8fb081045/report.json` |
| PostgreSQL recovery and injected failure | 10 | `restore-21d983156641/report.json` |
| Merchant authentication, API safeguards and billing fixtures | 88 | `billing-7b509d9f716027a8/report.json` |
| Versioned media deletion, blocked deletion and audit continuity | 9 | `versioned-retention-4dac30ff032f/report.json` |

The synthetic merchant retained its enrollment across a key rotation. The preflight left the replay counter and recovery details unchanged. A fresh code worked once, and a replay failed. No legacy merchant was signed in by this test.

Run `npm --prefix apps/api run verify:staging-continuity` with a protected JSON runtime profile piped to standard input by the approved secret manager. Use the original staging runtime URL, current audit signing and merchant MFA keys and any configured previous keys from the same installation. Never paste a profile into a terminal command, chat or issue. The tool pins the target, uses one repeatable-read, read-only transaction and reports counts, checks and the first failing audit row number. Exit 1 indicates a failed check execution. Exit 2 blocks continuity. Exit 0 confirms verification of the records present, subject to the baseline count checks. Compare with a trusted backup independently to detect missing or replaced history.

Before moving traffic, identify the current writer, agree a single scheduler handoff, and verify the final database snapshot with the destination profile. Preserve previous keys for reading historical records. Confirm both enrollments against the protected inventory, perform a controlled authorized sign-in and repeat the check after the handoff. Require a fresh encrypted backup and isolated restore before applying the pending migration. If keys are unavailable, escalate to the security owner and keep the original database isolated. Do not clear factors or re-sign history.

**Release evidence.** For `audit-chain-staging`, assemble `release-record/audit-chain.json` under the private evidence directory. Include the full `releaseCommit`, `privateStaging` set to true, `livePayments` set to false and the two unedited JSON results in `original` and `isolated`. The latest original inventory had 796 rows, so release review must reject fewer rows even though the older startup floor is 755. Both results must verify independently with no broken links, signature errors or unreadable factors. The reviewer must check the sources, target deployments and latest inventories before recording the artifact digest. A successful synthetic test cannot serve as that evidence. Do not include keys, account details or raw audit events.

### Private Oracle merchant signup

21 December 2026 IST · Private `store2` build based on `93f05573` plus local changes · Isolated Neon only

The earlier `auth1` test lost a saved domain after sign-in and received HTTP 404 on the Shopify status read. Both regressions passed on web build `yTNPNpQyYpruNCcWGww6I` with API image `sha256:2fe423e6a0f278d156397949e9a60f24e7718d17618226e662e649fea2827126`. Only the isolated database received migration 28. Compare the complete migration history and back up any other target before deploying these binaries there.

- Gmail received one signup code and one welcome message. The tester entered the code in Chrome. Neon recorded one verified merchant, one consumed signup code and one terms acceptance. Starter stayed a preference. There was no trial, store approval, subscription, bill or usage. The dashboard customer ID matched Neon on load and refresh. Sign-out denied billing access.
- The availability refresh passed with photo preparation paused. The HTML, React and WooCommerce guides showed the prerequisite checklist. These were guide checks only.
- **Saved domain.** The pending store and verification challenge survived refresh, logout and password sign-in. An independent MFA fixture rejected a wrong password and missing or wrong factors. A valid factor restored the correct domain and challenge. Changing the domain rotated the challenge and left ownership unverified.
- **Disabled Shopify setup.** The authenticated status endpoint returned HTTP 200 with `enabled: false` and no installation. The page displayed help and a working return to onboarding without an install action. A signed-out read returned 401. A real installation still needs a development store.
- The original staging API returned HTTP 200 on readiness after restoration. Mail, payment providers and GPU intake were off. Test logins were retired. Photo processing, preview approval and storefront publication remain untested.

### Oracle store ownership and account recovery

21 December 2026 IST · Same private `store2` web and API builds · Isolated Neon only

- **Initial email test.** The first real email reached Gmail, but the reset form timed out before submission. Cleanup invalidated that code. The [subsequent private test](#oracle-account-isolation-and-first-product) completed the reset.

- **Store ownership.** Once a temporary public HTTPS homepage resolved from Oracle, the missing tag returned 400. Adding the first workspace's exact meta tag returned 200. The verified status survived refresh with no trial, plan access or quota. A second workspace could neither reuse that tag (400) nor take over the verified domain with its own valid tag (409). The original owner stayed connected. Changing the owner's domain cleared verification. The temporary page was closed and both test logins were retired.

- **Password reset with a synthetic code.** A disposable merchant with 2FA signed in using a backup code. The project test fixture issued a reset code for this merchant in isolated Neon. Oracle rejected an incorrect six-digit code without ending the session. The correct code worked once and replay returned 400. The reset advanced the credential version once, revoked all active test keys and invalidated the old session (401). The old password and the new password alone were both rejected. The new password with the original authenticator restored the same dashboard and customer ID. The test signed out and retired this login.

### Oracle account isolation and first product

21 December 2026 IST · Web `store2` and private ARM API `limit3` · Isolated Neon only

- **Account throttling fixed.** The previous shared source-IP counter blocked a different merchant's authenticator enrollment after store checks. API image `sha256:c788607a70e81810038521a5b5f900a047f81d51ed64e8d3468de2fdc51cf26c` uses the authenticated merchant ID across sessions. Every 15 minutes it permits 120 reads and separate limits of 20 for store changes, profile edits and security operations. Each group has a shared gateway limit of ten times its individual allowance. The direct IP and invalid-session limits remain 20. Sign-in and reset limits are unchanged.
- **Two-merchant retest.** After 20 invalid store submissions through the same proxy, the first merchant's next attempt received 429. Its profile and security reads worked. The second merchant could still reach store validation and start authenticator enrollment. The first remained throttled. Both test logins were retired. The local regression also checks that switching keys and changing submitted IDs does not reset the merchant counter.
- **Real email recovery.** The disposable merchant enrolled in 2FA and signed in with a backup code. A malformed reset attempt left the session intact. The tester entered the emailed code in Chrome. The old session returned 401 and the old password failed. The new password alone failed, then succeeded with the original authenticator and the same Neon customer ID. Neon recorded one sent email, one reset code, two attempts and no open codes, active keys or bills after retirement. The normal API returned 200 on readiness with mail, payment providers and GPU intake disabled.
- **First catalog product.** With photo intake paused, the first-product screen explained the pause. A test merchant imported one Blue Oxford Shirt using dashboard CSV discovery. Two imports returned 200. Refresh and reimport kept one upper-body product. Another merchant's list stayed empty. The paused upload route returned 503 with `TRYON_TEMPORARILY_UNAVAILABLE`. No photo was submitted. Both logins were retired. This verifies the catalog path only. Test the photo form, garment preparation, matching, private rendering, review and publication once the engine is approved.

### Remaining cutover checks

- [x] Deploy the website to the private Oracle VM and verify signed-out access controls on build `93f05573`.
- [x] Compare the saved Oracle web build inputs with the release. All 155 website files and the three shared catalog files matched. The old workstation API package predates six migrations.
- [x] Verify the encrypted backup, rehearse a restore in isolated PostgreSQL, apply the seven pending migrations to staging and check the runtime grants. Compare the account and factor records against the immediate pre-migration dump.
- [x] Run the saved web build and Arm API on the Windows PC in disposable containers. Check password sign-in, 2FA enrollment and rejection, customer ID on dashboard load and refresh, disabled checkout and logout.
- [ ] Validate [Oracle network access and capacity](../deploy/staging/README.md#oracle-staging-placement) on the separate A1 backend. Verify existing authenticator key continuity before routing existing merchants.
- [ ] Deploy the matching API and private API Redis in Oracle. Preserve existing sessions and queued work where compatible. Keep scheduled jobs single-owner and retain a tested rollback path.
- [ ] Point the web server at the Oracle API. Test with the workstation relay disconnected and inference unavailable, without stopping training. Verify sign-in, 2FA, customer ID against Neon on first load and refresh, catalog access, billing in test mode and logout. Verify unavailable try-ons consume no credits.
- [ ] Confirm a new tester session works independently of the deployment laptop. Keep workstation changes outside the Oracle release. Separately test private inference, cache and merchant garment storage before enabling photo operations.

## Website and documentation

Review the [API guide](public-api-v1.md#api-usage-pricing), [delivery sequence](architecture.md), [quota lifecycle](quota-reservations.md) and [billing rehearsal](billing-security-runbook.md). The changelog and Help Center describe the private test path. Verify the matching API, SDK, consent, reminder and provider configuration on private staging before inviting anyone.

## Local developer billing checks

The disposable database passed 83 billing checks including simultaneous deposit retries, closure refunds, disputed deposits and revocation ordering. The migration and role checks passed separately. Reports under `runtime/launch-evidence/` are `billing-926a385781135ba4/report.json`, `migration-preflight-d52ca325fcb3e067/report.json` and `database-role-108d1f21863c/report.json`.

The offline worker requires `DRAPIXAI_API_ENVIRONMENT=sandbox`, a private `DRAPIXAI_FUNDING_DATABASE_URL` for the funding role and the operator's Ed25519 public PEM in `DRAPIXAI_FUNDING_PUBLIC_KEY`. Keep the signing key outside both processes. Pass one JSON envelope on stdin with `bodyBase64` and `signatureBase64` over the decoded statement bytes. The [test fixtures](../apps/api/src/scripts/developer-funding-database-tests.ts) show the required fields. Reuse the original operation reference on retries. Statements expire after five minutes. This records simulated events only and cannot send funds.

## Remaining work in order

Each row stays open until the proof in its last column exists. Work through rows 1–10 on private infrastructure or with test providers. Rows 11–14 depend on approved model packages, people or time. Never use synthetic evidence for approval.

| Order | Area | Implemented or tested locally | What remains and who can close it |
| --- | --- | --- | --- |
| 1 | Private release and database | The original Neon database has 27 of 28 migrations. The isolated Oracle test database has all 28. All 10 customer IDs, credential fields and both encrypted factors matched the backup. The original API could read both factors. | **Operator and engineering.** Resolve the [audit discrepancy and destination key checks](#original-neon-continuity-recheck), coordinate a single scheduler, rehearse rollback including open holds, and apply the pending migration after a fresh backup and restore. Deploy the API, SDK and receipt-capable clients together behind tester authentication. Verify unauthorized access fails and inspect deployed bundles. |
| 2 | Google login and account security | Synthetic identity, Google subject binding, terms, recovery, password and MFA checks. | **Google project owner and tester.** Configure a web client on the exact private HTTPS origin and callback. Keep secrets server-side. Prove signup, existing-account collision handling, recovery, revocation, 2FA and two-tenant isolation. Compare the dashboard ID to staging on first load and refresh. |
| 3 | Shopify | Simulated provider and merchant lifecycle tests. | **Store owner and engineering.** Install on a real development store. Check least scopes, theme block, product mapping, signed events, retries, uninstall and reinstalls. Confirm the permanent Shopify name and its primary domain resolve to the same trial eligibility on the development store. |
| 4 | Custom storefront and mobile | The installer ran twice on a disposable Next.js store. A browser exercised the generated component and [mobile example](../examples/mobile-storefront/README.md) with simulated services. | **Integration team and test merchants.** Repeat on a merchant-controlled origin and in a real mobile application on iOS and Android. Check camera permissions, navigation restrictions, consent, lost connections, backgrounding and tab cleanup. Verify exactly one charge after confirmation using the real staging backend. |
| 5 | Developer API and AutoPay | Standard prepaid and postpaid key controls, MFA, up to ten active keys, adjustable per-key monthly limits including holds, shared INR wallet, mandate and unpaid-bill checks. | **Billing engineering and provider owner.** The local [sandbox worker](../apps/api/src/scripts/reconcile-sandbox-funding.ts) accepts signed INR test statements for deposits, closure, refunds, chargebacks and mandate changes using a [separate database role](../deploy/staging/funding-grants.sql). The settings page shows per-key spending, holds and remaining budget. Still required are independently verified payment provider events, signer provisioning and real sandbox reconciliation including unbilled usage before closure. Test manual funding from ₹1,000 or $10, non-expiring balance, eligible closure refunds, hard tax-inclusive caps, revoked mandates and earned limits. Require a new key for a new funding method. Test independent developers without a store. HD stays closed. |
| 6 | Monthly invoices and regional pricing | Confirmed usage feeds the existing monthly ledger. Synthetic retries, incorrect receipts and credit holds were tested. | **Finance and engineering.** Approve risk ceilings, taxes, stable local prices, USD/EUR fallback, per-service minimum margins and refund rules. Reconcile one consolidated invoice across keys and time boundaries. Repeat sandbox restart, competing-worker, crash and Redis-loss tests against the new release. Verify a failed payment keeps postpaid spend blocked. |
| 7 | Standard, HD and public trial | Pricing toggle, private trial and renewal rules, anniversary calculations and a margin check. The sandbox reminder claims once in the final 48 hours and checks the recorded terms. HD shows unavailable. | **Product and engineering.** After benchmarking, approve costs, generation times, quotas and rates at full usage with the largest eligible discount. Rehearse the locally tested single-quality checkout and next-cycle switch against the actual payment provider and approved inference packages. Version the public trial separately from the existing ₹1/120 terms. Implement ₹10 in India or $1 equivalent elsewhere for 50 Standard deliveries over 10 days, explicit AutoPay consent, delivered price/date reminders and a voluntary early upgrade with provider reconciliation. Pause at 50. Reconcile historical trials before opening checkout. Repeat the local duplicate-domain and independent Shopify tests against a sandbox provider. |
| 8 | Top-ups and founder offers | Credit reservations, earliest expiry, cancellation, 80-credit minimum, 90-day packs, Standard debits and HD arithmetic. Tested invitation, discount and grace calculations. | **Product, finance and engineering.** Repeat the simulated order, settlement, balance and cancellation tests through hosted Razorpay test checkout. Prove one credit per Standard and two per HD, including pack rollover. Implement atomic allocation of at most 20 slots at public registration. Prioritize the waitlist, verify ownership and preserve the original 25% promise for the first 20 eligible verified registrations with valid store URLs. Confirm revised 20% Standard and 15% HD terms. Enforce 72-hour invitations, three-day renewal grace, original plan, 12 months and permanent loss on cancellation. Check Enterprise GPU rental terms and at least 40% margin. |
| 9 | Queue and delivery | Opt-in Redis FIFO and five-minute waiting priority. The [recovery migration](../apps/api/prisma/migrations/20261222000000_tryon_recovery/migration.sql) links the SQL reservation to the Redis lease. Local fixtures exercise scoped reconnects, single settlement, late receipt rejection and [proof-based cleanup](../apps/api/src/services/tryon-reconciliation.ts). | **Engineering.** Review and deploy the migration before running the new API. Test real worker failures across hosts, the anonymous demo and old-client migration before opening the queue. A timeout leaves uncertain GPU work held. With intake paused, verify the exact worker job has terminated before using the existing operator release command. Escalate legacy jobs without a lease mapping or loss of both stores for manual review. |
| 10 | Privacy, support and incidents | The [private preview rehearsal](../apps/api/src/services/preview-recovery.ts) binds encrypted results to the reservation and session. Before confirmation the limit is five minutes, shortened by any known disconnect. The first confirmed delivery sets a fixed 30-minute deadline. Independent cache expiry and ten-second verification sweeps protect against API downtime. Local tests simulate the founder and technical lead receiving email, WhatsApp and dashboard alerts until either acknowledges with MFA. | **Privacy owner and engineering.** Public bootstrap retains no preview bytes. Approve the privacy notice, withdrawal flow, key management and dedicated backup-free storage before activation. Verify every copy disappears within 60 seconds of expiry on staging. Connect and rehearse real alert transports, operator access, reminders, emergency controls and rollback. Verify guardian consent, returning shoppers, image rights, regional terms and support coverage. |
| 11 | Fine-tuned model | Existing release checks keep unapproved category and quality combinations closed. | **Training lead and human reviewers.** After training, verify provenance, rights, immutable weights and rollback. Test each of tops, bottoms and one-piece outfits independently in Standard and HD. Require at least 45 acceptable results out of 50 per enabled combination, with garment and wearer both correct. Keep saris and complex layers excluded. Set actual latency and safe parallelism from measurements. |
| 12 | Performance and independent security | Local production build passed the browser checks below. Release validators check evidence structure and commit binding. | **Operations and independent reviewer.** Measure each route on private staging with real APIs, cold and repeat visits, at least 95% under one second on standard connections. Test slow mobile, keyboard, zoom and assistive technology. Demonstrate three-store isolation, at least 398 of 400 successful requests, a separate 48-hour load test, and rollback on verified critical failures. Independently review authorization, secrets, logging, uploads, webhooks and retention. Resolve critical findings and rerun affected tests. |
| 13 | Staff and first five brands | Pilot evidence validation tested with synthetic fixtures only. | **Founder and pilot team.** Invite waitlisted brands first, with 72 hours to accept. Start with two Shopify, two custom and one mobile brand. Staff must approve before real shoppers participate. Each free pilot runs up to 14 days with at most 120 successful deliveries. Require 20 unique shoppers and at least 50 deliveries per brand. All five must succeed and at least three must be willing to pay before paid enrollment, subject to all technical gates and separate payment authorization. |
| 14 | Public launch | The status report distinguishes missing evidence from approval. | **Founder and release reviewers.** After reaching 20 pilot brands, reconcile one full successful monthly cycle with at least 10 paying brands and 80% renewal. Check the original evidence for this exact commit, complete the full launch gate report and record approval. Open public registration and allocate founder slots only then. |

### Private recovery checks for rows 9 and 10

Use `POST /sdk/tryon-recovery` or `POST /v1/tryons/recover` with the same authenticated merchant key, authorized `productId` and original `Idempotency-Key`. A queued SDK request uses its original `queueNonce` in the JSON body. The opaque `reservationId` from `x-drapixai-reservation-id` also supports metadata lookup. Do not upload the photo again. A pending job returns 202, a completed receipt returns 200 and an expired hold returns 410. A 202 with `reconciliation_required` needs worker evidence. The client must not initiate a replacement render.

For a consented sandbox rehearsal only, inject `installPrivateRecovery` with a dedicated ephemeral Redis cache, an independent 32-byte server key and test alert transports. Send the public `PREVIEW_RETENTION_POLICY` value from `apps/api/src/services/preview-recovery.ts` in `x-drapixai-preview-consent` and the same random 32-byte lowercase hexadecimal `x-drapixai-preview-session` on generation and recovery. Never log either the session secret or the returned delivery nonce. Byte retrieval requires the original request key or SDK nonce as well. Confirm with the existing delivery proof within five minutes. Expired confirmations fail even if a previous confirmation committed. Replaying a valid confirmation cannot move the retention deadline.

## Phase 3 merchant onboarding

The customer journey now starts in the workspace. The merchant can verify the final HTTPS homepage with the generated tag in its head or connect Shopify. Store proof is required before the sandbox trial. Product preparation can start independently when intake is enabled. Preview, review and installation eligibility use the same product and garment photo. The dashboard checks the last confirmed SDK delivery for each of up to 50 recent pairs. A later warned or rejected review cannot borrow another product's approval.

**Deployment sequence.** Use the private staging backup and role procedure in row 1. Upgrade the API and website together. Preserve the original checkout attempts and Google records during the following checks.

- Custom websites need fresh proof because the previous timestamp did not identify the verified host. A store already held by another workspace requires support review. Never transfer ownership from an emailed claim alone.
- The new trial ledger hashes registrable domains using the public suffix list, including private suffixes. Each Shopify store is independent. All verified domains linked to the account at checkout contribute to the reservation. A closed, expired attempt without payment can be retried. Paid claims survive cancellation. The application cannot update or delete claim rows. A domain hash is pseudonymous and needs retention review.
- Earlier trial attempts do not contain a reliable historical domain. Reconcile them against trusted store records before enabling checkout. Avoid inferring the original store from a workspace's current domain. Quarantine ambiguous cases for review.
- Register the exact HTTPS callback ending in `/api/auth/callback/google`. Supply `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `NEXTAUTH_URL`, `NEXTAUTH_SECRET` and the server-to-server `DRAPIXAI_AUTH_SYNC_TOKEN` using the private deployment's secret manager. Verify `DRAPIXAI_GOOGLE_AUTH_ENABLED` and the private API origin. Never paste values into a report. Existing accounts without a bound Google identifier must use their original login or verified email recovery. Explicit linking still needs an authenticated flow.
- Repeat the private merchant checks with a controlled inbox and two isolated test stores. Exercise the actual Google consent screen and development store before inviting real brands. Verify the first product against the approved model after training. The mobile example covers an embedded browser, with actual device testing still required.

Phase 3 local evidence includes `migration-preflight-fa36b036434cb98a/report.json`, `database-role-a537b61963e5/report.json`, `account-terms-5416d6af20f739e5.json`, `merchant-a241e3b732f6aa9a/report.json` and `website-experience-8fdf3a908319/report.json`. Provider responses were simulated. Earlier test receipts remain scoped to their source files.

## After merchant onboarding

Read the [private verification guide](private-launch-verification.md) before upgrading. New uploads require an adult declaration and the existing consent fields. Roll the matching API, demo, SDK and direct clients together on the protected site. Guardian enrollment and stored-result retrieval remain closed.

The next private tests need the staging operator, OAuth client and real test merchants. During model training, prioritize those and payment sandbox reconciliation. Use the six-model review matrix only after receiving approved packages. The release record still needs real measurements and independent approvals.

## Reusable local evidence

Private paths below are relative to the ignored `runtime/launch-evidence/` directory. Recheck hashes against the target build before relying on any report. The test fixtures used synthetic users and payments.

| Test | Result | Local evidence directory or file |
| --- | --- | --- |
| Billing, delivery, spending, packs and preview controls | 78 checks passed, fixture cleanup confirmed | `billing-679ce6d9ad974871/report.json` |
| Merchant workflows | 46 checks passed | `merchant-a241e3b732f6aa9a/report.json` |
| Terms and account boundaries | 10 checks passed | `account-terms-5416d6af20f739e5.json` |
| Redis admission and simulated responder escalation | 15 groups passed | `admission-d4e2f7f184478c8c/report.json` |
| Disposable two-tenant backup and recovery | Passed with synthetic data | `restore-ee4f898e067f/report.json` |
| Website journey and mobile speed | 44 checks, 50 states, no automated accessibility violations detected | `website-experience-2523048f7c76/report.json` |
| Database permissions | Local restricted role verified | `database-role-a537b61963e5/report.json` |
| Versioned deletion | 9 checks passed | `versioned-retention-0ea97abc4090/report.json` |
| Build contexts | Root and stock exclusion probes | `docker-context-VkkNAv/report.json`, `docker-context-bJ4w4g/report.json` |
| Desktop | 32 routes, 96 loads, p95 536 ms, maximum 636 ms | `website-experience-9e4978155247/speed.json` |
| Mobile | 32 routes, 96 loads, p95 740 ms, maximum 884 ms | `website-experience-2523048f7c76/speed.json` |

Both browser runs used a simulated API delay of 100 ms. Three loads per route cannot establish real-world p95. The desktop run used 25 Mbps and 40 ms latency. Mobile used 10 Mbps, 80 ms latency and 2× CPU slowdown.

## Local security recheck on the working copy of 93f05573

Keep public enrollment closed. These tests ran on disposable local services with synthetic payment and mail providers. They do not certify a clean release or the deployed Oracle configuration. The updated authorization checks still need deployment and a private staging rehearsal.

| Check | Result | Local evidence under `runtime/launch-evidence/` |
| --- | --- | --- |
| Billing and queue authorization | 87 checks. Revocation, expiry, paused delivery, a lowered limit, funding changes, AutoPay withdrawal and 2FA removal prevented dispatch and released the hold. | `billing-7ca32eaf84420dd9/report.json` |
| Merchant integrations and email | 46 merchant checks and 13 email-event checks. No live providers used. | `merchant-445de5501d396022/report.json`, `email-events-ee63915c062a5f98/report.json` |
| Packaged authentication and services | 10 HTTP checks plus password, MFA, retention, CSP and protected onboarding fixtures. | `auth-http-f6e934fbd3504460.json`, `edge-runtime-736ee2e4e18c.json` |
| Data safety | Versioned storage deletion, backup restore and migration checks passed. | `versioned-retention-7974d0b2a5a4/report.json`, `restore-c59f31148aeb/`, `migration-preflight-de1eb6a66cacefeb/report.json` |
| Resource limits and discovery | Local cgroup containment passed. The 11 public pages and private noindex behavior passed after fixing the duplicate pilot link. | `container-resources-2c45573f1627c0f9/report.json`, `discovery-ff50497e95e47c1f/report.json` |
| Mobile timing | On a 10 Mbps connection with 80 ms latency, 2× CPU slowdown and a simulated 100 ms API delay, 95 of 96 cold opens across 32 routes finished under one second. Observed p95 was 844 ms. One dashboard open took 1,004 ms. Settings data finished in 1,020 and 1,031 ms on two loads. Repeat on staging with real dependencies. | `website-experience-efadaf92e743/speed.json` |
| Browser checks | 48 checks passed. No automated accessibility violations in 50 states. At 1.6 Mbps and 4× CPU slowdown the homepage first painted at 1,068 ms and loaded in 1,716 ms. Test with assistive technology separately. | `website-experience-efadaf92e743/report.json` |

The local API and web images had zero high or critical Trivy findings under the repository VEX policy. The compiled client scan covered 99 files and reported no secret findings or prohibited files. Rebuild and scan the exact clean candidate before release. See the [key exposure procedure](security-operations-runbook.md#suspected-developer-key-exposure) for limits on what revocation can prevent.

## Razorpay subscription and credit rehearsal

Scheduled changes and top-up orders run only in Razorpay sandbox mode. The current plan, quality, period and usage stay in force until a new paid invoice matches the agreed provider plan and renewal period. Trials stay Standard. HD requires a reviewed release scope and package match. Keep HD closed pending qualification and pricing approval.

For sandbox orders, configure the tax-inclusive price per credit in minor units using `DRAPIXAI_TEST_TOPUP_UNIT_INR` or `DRAPIXAI_TEST_TOPUP_UNIT_USD`. Missing rates disable purchases for that currency. The signed capture or paid-order event triggers a provider recheck. The browser return only navigates back to the balance. A payment grants one pack of at least 80 credits. Earliest expiry wins, then purchase order. Credits last 90 days from capture, capped at effective cancellation. Confirmed Standard and HD deliveries cost one and two purchased credits respectively.

Before a provider rehearsal, review migration `20261223000000_subscription_quality_orders` and the matching restricted grants. Reconcile ambiguous orders or schedule requests against the existing provider references before retrying. Require actual Razorpay sandbox checkout, webhook delivery, a cycle change, cancellation and refund with the restricted database role before approving the integration. Local simulations provide no release approval.

## Private test settings to revisit

The queue defaults to off. Current test assumptions are 100 total pending jobs, 10 per merchant, a 20-second heartbeat timeout, an initial 12-second time estimate, and four simultaneous uploads per API process. Three consecutive missed acknowledgements pause a key by default. The optional postpaid ceiling schedule steps up after 1, 3 and 6 paid cycles. These are engineering assumptions pending operating data and approval. No price or capacity commitment follows from them.

Use `npm run launch:status` to inspect the release record. A successful status command only means the inspection ran. Do not alter prior approval records or attach synthetic test results as independent evidence.
