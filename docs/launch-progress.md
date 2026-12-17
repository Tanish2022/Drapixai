# DrapixAI launch work and evidence

17 December 2026 · [Roadmap](https://chatgpt.com/space/page_08162c6b01108191974751620261113a) · [Release checklist](public-launch-readiness-checklist.md)

**Private staging only.** The public waitlist is a separate project. No fine-tuned combination has been approved here. Keep paid checkout and shopper intake closed. Leave training and the GPU alone while working through the merchant journey.

## Start here before repeating a test

Run `npm run launch:status` using a supported Node runtime. It reads the existing release record and checks the commit, reviewer metadata, file locations and hashes. It skips the 72 repository checks, starts no services, writes no reports and grants no approval. A successful status command means the inventory ran. Use the full release report for a launch decision.

At review, HEAD was `9ef9a1f` with 164 pre-existing uncommitted entries. The local release record matched HEAD but had **22 pending approvals**. Preserve the working copy, review its diff and separate intended work before freezing a candidate. No prior receipt should be copied to a different build as a fresh approval.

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
3. **Queue and billing.** The current [SDK route](../apps/api/src/routes/sdk.ts) commits usage before sending the result. Add confirmed-delivery settlement for subscriptions and metered calls. Test retries, missing acknowledgements, the five-minute reconnect window, strict arrival order, queue limits and recovery. Implement trial eligibility and renewal notices, quality-specific subscriptions, top-ups, founder offers, currency controls and developer prepaid/postpaid limits. Test with payments off.
4. **Model handoff.** Verify exact package hashes, route binding, refusal of disabled combinations and rollback. Run the quality panels below. Benchmark quality, speed, capacity and full-quota margins before setting prices. Test the three-store burst and 48-hour load requirements before public registration.
5. **Pilot and public decision.** Follow the [controlled rollout](public-launch-readiness-checklist.md#12-controlled-rollout). Require five completed pilots and three willing to pay before paid enrollment, then 20 pilot brands and the renewal test before public registration. Require all technical, commercial and security approvals.

## Quality evidence

The [scope record](../deploy/release/launch-scope.json) is a review input. It never changes a live route, payment setting or model. Empty lists mean no public markets, audiences, integrations or billing options. A null package means that combination is excluded. Record each selected fine-tuned inference package's SHA-256 in the reviewed candidate commit before testing. Compare the deployment to that record separately.

Use `release-record/quality-matrix.json` under the private evidence directory. Include the full `releaseCommit` and a `reviews` object keyed by exactly the selected combinations. Each entry records `model` equal to `fine-tuned`, `packageSha256`, `humanReviewer`, affirmative `rightsCleared` and `unseen` booleans, and an `outcomes` object. Use a stable opaque SHA-256 case identifier for each of 50 unique pairs per family. Match the identifiers across Standard and HD. Keep the source manifest and named review records private.

Use `approved` only for a shown result that passed human review of garment, person and background together. Record `withheld`, `technical-failure` or `unsafe` honestly. Never relabel an unsafe shown result as withheld. Require at least 45 approved per selected combination and zero unsafe or unknown outcomes. A failed review can be recorded as FAIL. A public PASS requires the public scope and is checked on recording and when reading evidence. The check validates the submitted record. Independent reviewers must still verify rights, unseen cases, deployed weights, delivery behavior and actual images.
