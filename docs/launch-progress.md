# DrapixAI launch work and evidence

21 December 2026 · [Roadmap](https://chatgpt.com/space/page_08162c6b01108191974751620261113a) · [Release checklist](public-launch-readiness-checklist.md) · [Oracle cutover](launch-remaining.md#oracle-staging-cutover)

**Private staging only.** The public waitlist is a separate project. No fine-tuned combination has been approved here. Keep paid checkout and shopper intake closed. Leave training and the GPU alone while working through the merchant journey.

## Local website review on 19 December

**Documentation follow-up.** The refreshed [API guide](public-api-v1.md), [architecture diagram](architecture.md), [usage rules](quota-reservations.md), [billing rehearsal](billing-security-runbook.md) and [support playbook](../deploy/launch-support-playbook.md) now distinguish confirmed delivery from generation and launch targets from active settings. The Help Center points to the versioned REST test and shows a Python example. The updated build passed 44 browser checks with zero automated accessibility violations in 50 states. See `runtime/launch-evidence/website-experience-d398754d391a/report.json`. The local link check resolved 168 file references. The Python example passed a simulated consent, rejection and delivery check. No external transaction was attempted.

The main site separates the free invitation pilot (14 days, up to 120 confirmed deliveries per brand) from the planned public trial (10 days, 50 Standard deliveries, ₹10 in India or US$1 equivalent elsewhere). The website and private quote helpers read [launch offers](../apps/api/src/lib/launch-offers.json). Earlier agreements keep their recorded fees. Existing checkout settings are unchanged. The API reference now describes the confirmation step that counts usage.

The local production build passed 43 browser checks across 50 audited states, including mobile reflow, registration, onboarding, billing explanations and API access. The test used simulated services. The catalog, launch pricing, launch readiness and API type checks passed. The separate loopback preview returned HTTP 200 for nine public routes and both homepage photos decoded. Local evidence is in `runtime/launch-evidence/website-experience-ba3debe98095/report.json`.

Keep private staging unchanged pending review. Before enabling payments, verify the provider offer, consent version, renewal reminder, and delivery accounting together on staging. The HD rate and speed still need benchmarks. The reconnect and deletion timelines in the Trust Center are launch targets pending operational verification.

## Roadmap review on 19 December

**Hold the pilot.** The review started at `a470c2f` with 16 pre-existing uncommitted entries. The release evidence targets `b9cc281`. All 22 evidence requirements remain pending for this candidate. Keep the prior record intact. The [release scope](../deploy/release/launch-scope.json) is private, with no approved fine-tuned packages across the six category and quality combinations.

| Area | Verified in this review | Next evidence |
| --- | --- | --- |
| Workstation API | The loopback health check returned 200. Readiness reported database and Redis ready and inference disabled. | Confirm the running image, staging database identity and payment flags with the operator. Docker inspection required additional access. |
| Oracle website | The console required sign-in. No existing local SSH tunnel was visible. | Use a private tester session to match the web and API builds, check anonymous denial, and verify signup, store ownership, tenant isolation and dashboard ID on refresh. |
| Latest changes | The local tree contains six migrations newer than the archived summary-v3 API source. The live schema was not inspected. | Compare migration history before applying anything. Rehearse backup restoration and restricted roles on an isolated copy first. |
| Local checks | Release validators, catalog consistency, trial and pricing rules, temporary preview privacy, launch readiness, authorization, billing security, log privacy, Shopify foundation and tracked-file secret checks passed. | Run the complete repository checks on a clean candidate. Measure page speed, deletion, delivery, recovery and payment reconciliation in private staging. |

The current closed catalog still carries the older ₹1 and 120 delivery terms. The public trial calculation is separate and requires 50 Standard deliveries over ten days at ₹10 in India or US$1 equivalent elsewhere. Test checkout, reminders and voluntary upgrade in sandbox before opening that offer. Preserve historical agreements.

## Pilot evidence for the release reviewer

The [rollout validator](../scripts/lib/rollout-evidence.mjs) runs when recording and reading public approval. It checks submitted records. A reviewer must reconcile these with the original invitations, provider ledger and delivery receipts. It cannot enforce checkout or grant access.

- Record explicit `staffApproved` and the approval timestamp for every participating brand. Record `freePilot: true` and `reviewedAt` for each of the first five. Review the first brand before starting the second. Record `firstPaidInvitationAt` after all five successful reviews with at least three affirmative responses.
- For each free evaluation, count only unique invited shoppers and confirmed shopper deliveries. Staff checks and retries do not count. Require at least 20 shoppers and 50 deliveries at each brand. Cap deliveries at 120. For more than 14 usable days, attach the agreed extension using `extension.agreementSha256`, `extension.extraDays` and `extension.deliveredAtApproval`. Time extensions cannot restore a spent allowance.
- After 20 participating brands, match the full monthly starting group to the ledger. Require at least ten payers and 80% renewal from that same group. A later pilot cannot replace a starting payer. Keep founder invitations closed until public registration.

## Start here before repeating a test

Use the [current implementation and remaining work](launch-remaining.md) for the ordered checklist. The evidence below records the earlier baseline and remains useful for regression comparison.

Run `npm run launch:status` using a supported Node runtime. It reads the existing release record and checks the commit, reviewer metadata, file locations and hashes. It skips the 72 repository checks, starts no services, writes no reports and grants no approval. A successful status command means the inventory ran. Use the full release report for a launch decision.

The initial audit found 164 changes at `9ef9a1f`. Those changes were organized in local history through `b9cc281`. Keep prior receipts attached to their original builds. A new release needs fresh evidence.

### What we can reuse

Receipt paths below are relative to the private, ignored `runtime/launch-evidence/` directory. Keep customer data, tokens, screenshots and logs out of Git.

| Area | What the evidence establishes | What still needs proof |
| --- | --- | --- |
| Product information | The shared catalog, pricing calculator, API guide, terms checks and excluded garment rules passed local tests. Store installation snippets passed 6/6. | The current closed trial still says ₹1 and 120. Version the new public terms separately from the free pilot. Keep prior agreements intact. |
| Merchant signup | `phase3-otp-staging/signup-status.json` and its audit show one verified merchant, one accepted agreement, one welcome, logout working, no bills, no checkouts and no renders. | Store verification remained false. Continue with a controlled store, without sending another OTP just to repeat signup. |
| Merchant security | `dashboard-staging-9ef9a1f/dashboard-report.json` records 2FA enrollment, password-only denial and successful authenticator login. The synthetic test was rolled back. Local tests passed 100/100 security and 21/21 password cases plus browser privacy checks. | Recovery, revoked sessions, second-merchant isolation, customer ID on refresh and Google sign-in on the intended deployment. Check whether an OAuth client is configured before testing. |
| Website speed | `website-experience-984698dc70d2/report.json` passed its four checks. All 112 recorded source hashes matched at audit. Across 32 rows in `phase3-speed-review/timings.csv`, the slowest desktop and phone observations were 613 and 892 ms with simulated API delays. | Time every signed-in route with real staging services, cold and repeat visits. Require 95% usable under 1 s per page on standard connections. Test the 2.5 s slow-mobile target and manual keyboard, zoom and screen reader use. |
| Billing resilience | Earlier private reports passed for service restart, concurrent workers, crashes before and after commit, and Redis restart. Find the five `billing-{restart,concurrency,crash,postcommit,redis-restart}-*/report.json` receipts. | The 62-check billing fixture `billing-98ad04d9a02f1f33` has 9 of 38 source hashes changed. Retest affected plans, reservations, invoices and payment events locally with test doubles, then on sandbox. Repeat resilience drills when relevant dependencies change or for final certification. |
| Merchant integrations | The 45-check fixture `merchant-6b6eeb26b11a2ba5` passed with simulated providers. Four of 46 source hashes changed in catalog feed, matching, schema and server. | Retest these changes. Verify a real Shopify development store, custom SDK installation, mobile backend and independent API client separately. |
| Rights and privacy | [Homepage asset review](compliance/website-release-review-2026-12-08.md) connects the two deployed WebP portraits to the retained originals. Consent pages and retention tools exist. | Obtain private rights evidence, separate guardian approval for try-on and market-specific review. Test temporary data removal and alerts. |

### Next work in order

1. **Merchant journey on CPU staging.** Verify the current candidate and staging identity before writing. Use an approved synthetic merchant and controlled store. Check domain ownership, reject a second merchant claiming that store, save the first product and verify a second tenant cannot read it. Confirm onboarding, customer ID, recovery and installation after refresh. Use sandbox billing. Keep rendering disabled until the handoff.
2. **Privacy, access and recovery.** Verify guest and minor eligibility, encryption, deletion within 60 seconds of expiry, first-failure alerts to both administrators, isolation, backup restore and emergency controls. Complete the independent security and rights reviews.
3. **Queue and billing.** The [SDK route](../apps/api/src/routes/sdk.ts) now holds quota until confirmation. Follow the [integration checklist](launch-remaining.md) for rollout, provider reconciliation and recovery. Keep live payments off.
4. **Model handoff.** Verify exact package hashes, route binding, refusal of disabled combinations and rollback. Run the quality panels below. Benchmark quality, speed, capacity and full-quota margins before setting prices. Test the three-store burst and 48-hour load requirements before public registration.
5. **Pilot and public decision.** Follow the [controlled rollout](public-launch-readiness-checklist.md#12-controlled-rollout). Require five completed pilots and three willing to pay before paid enrollment, then 20 pilot brands and the renewal test before public registration. Require all technical, commercial and security approvals.

## Quality evidence

The [scope record](../deploy/release/launch-scope.json) is a review input. It never changes a live route, payment setting or model. Empty lists mean no public markets, audiences, integrations or billing options. A null package means that combination is excluded. Record each selected fine-tuned inference package's SHA-256 in the reviewed candidate commit before testing. Compare the deployment to that record separately.

Use `release-record/quality-matrix.json` under the private evidence directory. Include the full `releaseCommit` and a `reviews` object keyed by exactly the selected combinations. Each entry records `model` equal to `fine-tuned`, `packageSha256`, `humanReviewer`, affirmative `rightsCleared` and `unseen` booleans, and an `outcomes` object. Use a stable opaque SHA-256 case identifier for each of 50 unique pairs per family. Match the identifiers across Standard and HD. Keep the source manifest and named review records private.

Use `approved` only for a shown result that passed human review of garment, person and background together. Record `withheld`, `technical-failure` or `unsafe` honestly. Never relabel an unsafe shown result as withheld. Require at least 45 approved per selected combination and zero unsafe or unknown outcomes. A failed review can be recorded as FAIL. A public PASS requires the public scope and is checked on recording and when reading evidence. The check validates the submitted record. Independent reviewers must still verify rights, unseen cases, deployed weights, delivery behavior and actual images.

For public review list approved markets as uppercase two-letter country codes including `IN` and at least one international market. Independently confirm market eligibility. Put every excluded combination in `excludedReviews` with its actual benchmark package hash and the same review fields as above. Keep the corresponding release package null. Report any unsafe result shown in the private comparison with `shown: true` and its result hash. These comparisons complete the 300-attempt record without approving a disabled mode. Partial private reviews can still be used for diagnosis.
