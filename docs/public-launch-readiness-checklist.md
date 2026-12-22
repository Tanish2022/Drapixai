# DrapixAI Public Launch Readiness Checklist

Last updated 21 December 2026 · [Public launch roadmap](https://chatgpt.com/space/page_08162c6b01108191974751620261113a) · [Current staging and remaining work](launch-remaining.md)

For the current execution order and GPU dependencies, see the
[non-GPU-first P0 plan](p0-execution-plan.md).

Start with the [implementation audit](launch-progress.md) and run
`npm run launch:status` to read existing evidence without launching tests or writing a report.
Stock FASHN Standard tops remain a private reference. The [stock migration checks](releases/fashn-v15-switch-plan.md)
still apply to that baseline. A checked item indicates implementation only.
Public approval requires evidence from the exact clean release commit.

## Launch Decision

- [ ] Every P0 item below is complete.
- [ ] `npm run launch:report` reports `PASS` for the exact clean release commit.
- [ ] No unresolved critical or high security finding exists.
- [ ] The founders sign the release record and approve public traffic.

If any item above is incomplete, the decision is **NO-GO**.

## 1. Freeze The Public Product Scope

- [x] The [scope record](../deploy/release/launch-scope.json) starts in private staging with no approved fine-tuned packages.
- [ ] Identify the stage, markets, audiences, integrations, billing choices and immutable model package for every selected category and quality. Keep unapproved combinations disabled. Exclude saris and complex layered outfits.
- [ ] Verify actual storefront, SDK, API, worker, cache and catalog routing against the record. Test denials for disabled combinations. The record itself grants no access.
- [ ] Test store eligibility, guest access and verified guardian approval before accepting photos from minors.
- [ ] Record approved garment types separately for tops, bottoms and one-piece garments in Standard and HD. Include India and approved international markets in the same public opening. Verify each market's privacy, support, payment and delivery requirements.
- [ ] Remove or revise every website claim that exceeds the verified launch
      scope, latency, garment coverage, or quality evidence.

Evidence:

- Release commit and redacted configuration summary without secret values
- Screenshot or export of final public claims
- Feature-flag verification showing future try-on modes disabled

## 2. Freeze The Release Commit

- [ ] Separate intended launch changes from unrelated or experimental changes.
- [ ] Confirm no secret, `.env` file, model weight, shopper image, customer
      data, runtime output, or test result is tracked by Git.
- [ ] Commit the exact release candidate and record its 40-character SHA.
- [ ] Tag the approved release.
- [ ] Copy `deploy/launch-evidence.example.json` to
      `runtime/launch-evidence/approved-evidence.json`.
- [ ] Put the release SHA, verifier, timestamp, artifact path, and SHA-256 digest on every
      external gate. Store redacted artifacts only beneath `runtime/launch-evidence/`.

Required command:

```bash
npm run launch:report:repository
```

## 3. Repository And CI Gates

- [x] Executable repository gates are defined in `deploy/launch-gates.json`.
- [x] GitHub Actions covers builds, migrations, authorization, storefront
      tokens, CORS, upload security, Shopify contracts, dependency audits,
      Python contracts, secret scanning, and container scanning.
- [ ] All repository gates pass on the exact clean release commit.
- [ ] GitHub Actions is green on the exact release commit.
- [ ] API and web production dependency audits have no unresolved high or
      critical finding.
- [ ] API, web, and exact AI production image scans have no unresolved high or
      critical finding.
- [ ] Prisma migrations apply to a disposable PostgreSQL database.
- [ ] Immutable audit database triggers reject update and delete operations.
- [ ] Hardened edge and AI Compose manifests render from production templates.
- [ ] Production CSP passes and contains no `unsafe-inline`.

Required commands:

```bash
npm run launch:report:repository
npm --prefix apps/api run test:p0-database
npm --prefix apps/api run test:audit-immutability
```

The non-GPU database suite exercises the real Prisma storefront CORS query,
revoked/unverified-origin rejection, retention dry-run and physical deletion,
recovery after deletion but before URL clearing, path boundaries, and audit
chain integrity. It requires a migrated, loopback disposable database with no
try-on rows and `DRAPIXAI_DISPOSABLE_DB_APPROVAL=I_ACKNOWLEDGE_DISPOSABLE_DATABASE`.
Use a database name containing a `p0`, `test`, or `disposable` component, or the
CI name `drapixai_launch_gate`. Run it before `test:audit-immutability`, whose
deliberately invalid hash fixture remains in the append-only audit table.
These local tests do not certify staging retention, SDK image quality, GPU
concurrency, legal approval, pilot results, or an independent penetration test.

## 4. AI Quality And Target GPU

- [ ] Compare the same 50 rights-cleared unseen pairs per family in Standard and HD on the target GPU. Tops, bottoms and one-piece garments give 300 attempts across six independent decisions.
- [ ] Each enabled combination requires at least 45 approved results out of 50. Count withheld and failed attempts. One unacceptable result shown blocks that combination. Require human review of wearer, garment and background together.
- [ ] Verify the fine-tuned package, selected quality and approved garment cache for each request. No automatic fallback to stock.
- [ ] Every public matrix result meets the approved `0.95` quality threshold.
- [ ] No public matrix result contains a warning.
- [ ] Face, body, pose, hands, background, garment color, print/logo, texture,
      sleeve, collar, and hem preservation pass manual review.
- [ ] Set separate delivery targets after benchmarking both modes. Prove each advertised target under load.
- [ ] SDK output matches direct output in each enabled mode for identical person, product,
      cache, seed/settings, and generation environment.
- [ ] Benchmark one through four simultaneous requests per mode and mixed traffic. Choose the highest measured safe limit for each mode and a separately measured shared limit. Keep unqualified modes off. Check memory, worker stability, queue ordering and output quality.
- [ ] Use the maximum safely measured parallelism. Prove at least 398 technical completions in 100 bursts of four requests across three stores. Count a failed original even if a retry succeeds. Measure actual GPU overlap separately.
- [ ] Complete a separate 48-hour continuous load test with sandbox billing. Check thermal stability, memory, queue recovery, usage accounting and deletion.
- [ ] Cold start, model reload, malformed input, GPU OOM, worker restart, and
      queue recovery behavior are tested.
- [ ] Human reviewers approve the final catalog; automated score alone is not
      sufficient.

Evidence:

- [Quality evidence format](launch-progress.md#quality-evidence) in `release-record/quality-matrix.json`
- Before/garment/after catalog
- Direct-versus-SDK comparison
- Three-user latency, VRAM, GPU utilization, and failure report

## 5. SDK, Shopify And Public API

- [x] Browser SDK supports upload, consent, close, reset, download, buy, and
      brand-adaptive styling.
- [x] Storefront credentials are short-lived and product-scoped.
- [x] Permanent server keys are forbidden in browsers and mobile binaries.
- [x] Public REST API is versioned under `/v1`.
- [x] OpenAPI, idempotency, usage reporting, and signed webhooks exist.
- [x] Product mapping and DrapixAI-Ready garment cache are required.
- [ ] Install the Shopify app and Theme App Extension on a real test store.
- [ ] Prove automatic product and variant synchronization.
- [ ] Prove garment preprocessing, review, approval, cache regeneration, and
      storefront publication with real products.
- [ ] Test SDK modal close, consent, upload, retry, download, buy, and error
      states on Chrome, Edge, Safari, Android, and iOS.
- [ ] Test responsive behavior at phone, tablet, laptop, and wide desktop
      widths.
- [ ] Check cold and repeat visits per route using the real staging API and database. Require 95% usable under one second on standard desktop and mobile, and test the 2.5-second slow-mobile target separately. Include errors and time to a working primary action. Check keyboard navigation, zoom and screen readers.
- [ ] Run REST API onboarding from a clean customer account using only public
      documentation.
- [ ] Verify API and SDK return identical quality and latency metadata.
- [ ] Verify idempotent retries never consume quota twice.
- [ ] Verify HTTP 422 quality rejection never consumes quota.
- [ ] Verify quota exhaustion returns HTTP 429 without automatic overage.
- [ ] Deliver one working mobile integration example before marketing native
      mobile-app support.

## 6. Pricing, Billing And Commercial Controls

- [x] Public pricing lists Starter and Growth allowances and custom Enterprise terms.
- [ ] Prove subscription SDK and API calls share the subscription allowance. Keep developer prepaid and postpaid keys separate. Exercise exactly one settlement after confirmed delivery across lost acknowledgements, replay and disconnection. Pause only the affected integration after repeated missing receipts.
- [ ] Verify monthly anniversary renewals, one mode per subscription, next-cycle mode changes, manual top-ups from 80 whole credits and earliest expiry first. Check one credit per Standard delivery and two per HD, 90-day expiry, carryover and cancellation.
- [ ] Verify the store-free developer path, 2FA before production keys, ten keys total, fixed funding method and quality per key, shared prepaid wallet and tax-inclusive per-key limits. Reconcile postpaid AutoPay, account ceiling and one monthly invoice. Require payment before resetting postpaid limits.
- [ ] Verify stable local prices, USD or EUR fallback and approved market-specific taxes. Rehearse mandate withdrawal, early upgrade and the 48-hour reminder without collecting real payments.
- [ ] Verify each paid subscription meets its own minimum gross margin at full quota and the largest eligible discount simultaneously. Require at least 40% for Enterprise including GPU rental.
- [ ] Separate the 14-day free pilot (120 successful deliveries) from the 10-day public trial (50 Standard deliveries, ₹10 in India or US$1 equivalent elsewhere). Verify trial eligibility, explicit AutoPay consent, advance notice and cancellation in sandbox.
- [x] Hosted Checkout and customer portal are implemented without DrapixAI
      receiving card data.
- [x] Signed billing webhooks are raw-body verified, replay-safe, mode-separated,
      ordered monotonically, and prevented from activating non-subscription invoices.
- [x] Paid quota enforcement follows the exact provider billing period and fails
      closed after an expired entitlement grace window.
- [ ] Connect the production payment provider.
- [ ] Test subscription creation, renewal, upgrade, downgrade, cancellation,
      failed payment, invoice, refund, and webhook replay.
- [ ] Confirm dashboard quota and billing records match successful API usage.
- [ ] Configure GST/tax handling, invoice identity, currency, and accounting
      process with a qualified professional.
- [ ] Approve enterprise order form, data-processing terms, support scope,
      service limits, and any SLA.
- [ ] Verify pricing, terms, refund policy, dashboard, invoices, and sales
      material use the same plan names and limits.

## 7. Production Infrastructure And Network

- [ ] Provision physically separate production and sandbox PostgreSQL, Redis,
      object-storage buckets, secrets, keys, and private AI endpoints.
- [ ] Put an upstream DDoS/WAF edge in front of public HTTPS. Cloudflare Free
      or another reviewed equivalent is acceptable for the initial launch.
- [ ] Configure the hardware firewall with deny-by-default inbound rules.
- [ ] Permit public traffic only to HTTPS through the approved edge.
- [ ] Permit SSH and administrative services only through Tailscale or another
      approved VPN with MFA.
- [ ] Keep PostgreSQL, Redis, object-storage administration, model services,
      RQ workers, and GPU management off the public internet.
- [ ] Put the GPU workstation, office devices, management interfaces, and
      guest Wi-Fi on separate VLANs.
- [ ] Use private DNS and authenticated TLS or mTLS between Node API and AI.
- [ ] Store production secrets in a managed secret store or permission-checked
      read-only secret mount.
- [ ] Configure UPS monitoring, automatic recovery, temperature alerts, and a
      safe GPU shutdown procedure.
- [ ] Verify domain, DNS, HTTPS certificates, origin firewall, and email DNS.

Evidence:

- Network diagram and firewall export
- Private-listener verification
- Sandbox/production isolation report
- VPN and operator-access test

## 8. Security And Abuse Resistance

- [x] IP, server-key, API-key, tenant, quota, and GPU-concurrency controls exist.
- [x] Tenant-scoped data access and immutable security audit logging exist.
- [x] Image signature and decompression-bomb defenses exist.
- [x] Webhook secrets are encrypted and deliveries are signed.
- [ ] Run the live two-tenant security harness against production-like staging.
- [ ] Test IDOR, cross-tenant access, expired/replayed token, wrong-origin
      token, privilege escalation, forged upload, SSRF, CSRF, CORS, and rate
      limit bypass.
- [ ] Run the approved staging web/API scanner.
- [ ] Commission an authorized independent penetration test.
- [ ] Remediate and retest every critical and high finding.
- [ ] Assign an owner, accepted-risk rationale, and remediation date to every
      accepted medium finding.
- [ ] Verify the immutable staging audit chain after attack testing.
- [ ] Test server-key, webhook-key, JWT, database, storage, and operator-key
      rotation and revocation.

Required commands:

```bash
npm --prefix apps/api run test:security:live
npm --prefix apps/api run security:audit:verify
```

## 9. Privacy, Retention And Legal

- [x] Privacy, terms, refund, and cookie pages exist.
- [x] Shopper consent language exists in the SDK.
- [x] Retention purge and customer-deletion tooling exist.
- [ ] Obtain legal review for India and each intended launch market covering privacy, terms, refunds, cookies, data processing, consent and international subprocessors.
- [ ] Verify separate store-specific guardian approval for try-on before a minor uploads a photo. Waitlist consent is insufficient. Test withdrawal, expiration, cross-store and sibling separation, verified returning shoppers and guest access. Keep shopping available on denial.
- [ ] Confirm the public policy and SDK use the same retention periods.
- [ ] Schedule the production retention purge and monitor every run.
- [ ] Test encrypted temporary copies, browser session clearing, five-minute reconnect and 30-minute delivered preview expiry. Verify physical removal within 60 seconds of each deadline and alert both operators on the first failure. Check URL clearing, retries and audit records. The existing 15-minute interrupted-job failsafe alone cannot prove this.
- [ ] Prove account deletion, Shopify uninstall/redact, and brand data export.
- [ ] Exclude shopper photos from training, analytics and logs. Verify the same policy in published notices, code and storage.
- [ ] Document breach notification, privacy request, and law-enforcement
      request handling.

Required commands:

```bash
npm --prefix apps/api run tryon:purge-review-retention -- --dry-run
npm --prefix apps/api run tryon:purge-review-retention -- --confirm
```

## 10. Reliability, Monitoring And Operations

- [ ] Deploy health, latency, quality, authentication, quota, queue, GPU,
      storage, database, webhook, and worker metrics.
- [ ] Alert the founder and technical lead immediately by email, WhatsApp and Admin Dashboard. Repeat at 5, 15, 30, 90 minutes and hourly thereafter until either acknowledges. Test separate MFA accounts, audited pause and resume, and continuing cleanup. Deletion failure alone requires operator approval to pause intake.
- [ ] Publish and monitor the status page.
- [ ] Define warning and critical thresholds for queue depth and failure rate.
- [ ] Run backup, restore, rollback, worker-restart, and database-failover
      drills.
- [ ] Test key rotation, breach response, customer deletion, and outage
      tabletop exercises with named operators.
- [ ] Document deploy, rollback, emergency disable, GPU maintenance, and
      customer communication procedures.
- [ ] Confirm support and privacy inboxes are monitored.
- [ ] Staff Monday–Saturday, 10 AM–7 PM IST. Verify two-business-day callback and three-business-day email response targets. Test 24/7 monitoring, escalation and reminders to the founder and designated technical lead.
- [ ] Rehearse automatic rollback for verified critical deployment failures affecting security, functionality or performance. Preserve manual pauses and customer records.
- [ ] Maintain spare storage, replacement parts, and a temporary rented-GPU
      fallback plan for workstation failure.

## 11. Brand Onboarding And Support

- [ ] A new brand can register, verify email, connect a store, sync products,
      prepare a garment, approve its cache, install the widget, and complete a
      test try-on without DrapixAI engineering access.
- [ ] Failed onboarding states explain the problem and provide a recovery path.
- [ ] Public documentation covers Shopify, HTML, React, REST API, webhooks,
      image requirements, cache rules, billing, security, and troubleshooting.
- [ ] Prepare a brand onboarding checklist and one realistic integration guide.
- [ ] Prepare before/garment/after examples using rights-cleared assets.
- [ ] Prepare the supported-garment certification explanation.
- [ ] Prepare a demo video and sales demo account with no customer data.
- [ ] Train the founder and designated technical lead to perform onboarding, cache regeneration, rollback,
      and first-line support without developer assistance.

## 12. Controlled Rollout

- [ ] Complete internal testing on the exact production stack.
- [ ] Start with one store's staff after fine-tuned qualification. Require staff, merchant and DrapixAI approvals before inviting shoppers. Review the first store before expanding to five and all five before expanding to twenty.
- [ ] Use a tenant feature flag and traffic cap.
- [ ] Review quality, warnings, latency, queue time, failures, conversion
      events, privacy requests, and support tickets daily.
- [ ] Reach five successful pilots (two Shopify, two custom sites and one mobile app). Each requires at least 20 unique shoppers and 50 successful deliveries. Confirm all technical requirements and at least three willing to pay before paid invitations.
- [ ] Reach 20 pilot brands, then observe a complete monthly cycle with at least ten paying brands at the start and 80% or more renewing. Do not replace churned brands in the denominator.
- [ ] Open founder invitations only at public registration. Respect prior promises, store verification, waitlist priority, the shared 20-slot limit and 72-hour invitation expiry.
- [ ] Keep a one-command or one-control emergency disable for try-on creation.
- [ ] Keep the previous production image and database rollback evidence.
- [ ] Rehearse returning to the waitlist, preserving existing links and stopping new try-ons. Check signup, public links and monitoring after cutover. Announce general availability only after the pilot exit criteria pass.

## Required P0 Evidence Files

The release record must contain, at minimum:

- `release-record/release-commit.txt`
- `release-record/repository-gates.json`
- `release-record/migrations.md`
- `release-record/container-scan.json`
- `release-record/live-security-boundaries.json`
- `release-record/audit-chain.json`
- `release-record/retention.md`
- `release-record/network-exposure.md`
- `release-record/backup-restore.md`
- `release-record/secret-rotation.md`
- `release-record/alert-delivery.md`
- `release-record/sdk-quality-parity.json`
- `release-record/quality-matrix.json`
- `release-record/three-user-gpu-report.json`
- `release-record/billing-e2e.md`
- `release-record/pentest-final-report.pdf`
- `release-record/edge-operator-access.md`
- `release-record/environment-isolation.json`
- `release-record/auth-lifecycle.json`
- `release-record/log-privacy.json`
- `release-record/controlled-pilot-approval.json` with the hash of the signed founder decision
- `release-record/failure-containment.json`
- `release-record/legal-privacy-approval.pdf`

## Final Go-Live Command

Run only after every evidence file is attached to the exact release commit:

```bash
npm run launch:report
```

The command must exit successfully. A visually good try-on, a passing local
build, or a successful single smoke test is not sufficient public-launch
evidence.
