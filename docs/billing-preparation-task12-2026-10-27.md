# Task 12 — Billing preparation, 27 October 2026

Status: **local billing hardening and fixture verification; provider launch gate open**.

Owner update, 27 October 2026: **Razorpay onboarding is deferred at the owner's
request until power-of-attorney documents are available.** The owner reports
that these documents are not currently available. Resume from the existing
company onboarding flow when the owner is ready; do not create a replacement
account, submit substitute documents or bypass the verification step. This
records the owner's blocker, not a legal determination about which documents
Razorpay must accept. Completed local evidence is preserved; payment-provider
acceptance remains open. Other pre-GPU tasks may continue independently.

The owner confirmed no Stripe account and that a new company account is needed.
Razorpay signup was opened with India selected and left for the owner; no account
creation, terms acceptance, KYC submission, credential creation, charge or email
was performed by this task.

## Provider recommendation

Task 13 clarification: Razorpay is a candidate for direct/private-website
subscriptions. It is not the default billing route for a paid Shopify App Store
app. Shopify requires App Pricing/Billing for app charges unless it explicitly
provides an exception; that integration remains open.
[Shopify billing requirement](https://shopify.dev/docs/apps/launch/shopify-app-store/app-store-requirements#bill-through-the-shopify-billing-api-or-managed-pricing).

Recommend **Razorpay Subscriptions first** for small Indian Shopify/private-site
pilot merchants. This is a recommendation based on published product coverage,
not an account approval or a measured reliability comparison.

| Candidate | Fit for DrapixAI | Account-specific evidence still needed |
| --- | --- | --- |
| Razorpay | Indian subscription customers, UPI AutoPay, cards; published international recurring support and INR settlements | LLP approval, Subscriptions activation, international recurring cards/currencies, permitted business use, actual fees/FX, payout timing and documents |
| Cashfree | Alternative Indian recurring provider with UPI AutoPay and card subscriptions | Same business approval, method/currency availability, international recurring activation and total mandate/presentation/payment costs |
| Paddle | Candidate if global merchant-of-record tax handling becomes the priority | Seller/product approval, Indian buyer payment/recurring experience, payout/FX, seller accounting and compatibility with invoice/refund decisions |

Razorpay documents foreign-currency subscriptions through cards and INR
settlement; UPI does not use foreign currencies. It must be tested on the approved
account rather than inferred from ordinary international one-time acceptance.
[Subscription documentation](https://razorpay.com/docs/payments/subscriptions/),
[currency FAQ](https://razorpay.com/docs/payments/subscriptions/faqs/).

Razorpay's subscriptions product page currently advertises a limited 0.5% add-on
plus the underlying platform fee and GST. Its pricing explainer instead describes
0.99% plus payment-method fees. Do not promise either rate: obtain the approved
merchant quote, including international/FX/refund/dispute/settlement charges.
Temporary gateway promotions do not prove free recurring billing.
[Product pricing](https://razorpay.com/subscriptions/),
[pricing explainer](https://razorpay.com/blog/razorpay-payment-gateway-pricing-explained/).

Cashfree publishes separate mandate/presentation pricing as well as payment fees;
its promotional gateway offer excludes subscription and international transactions.
[Recurring product](https://www.cashfree.com/recurring-payment/),
[pricing and exclusions](https://www.cashfree.com/payment-gateway-charges/).
Paddle publishes 5% plus US$0.50 per checkout transaction and provides a
merchant-of-record service; it does not replace review of the LLP's own taxes,
accounts, model rights or customer policies.
[Paddle pricing](https://www.paddle.com/pricing),
[seller country eligibility](https://www.paddle.com/help/start/account-verification/which-countries-are-supported-by-paddle).

Stripe's India restriction is invite-only onboarding, not an absence of INR.
Waiting for an invite is not required to prepare an alternative.
[Stripe India FAQ](https://support.stripe.com/questions/india-faq),
[supported currencies](https://docs.stripe.com/currencies).

## Local findings and remediation

1. **Unconfigured price could select a paid plan from metadata.**
   `apps/api/src/lib/billing.ts` previously used the metadata plan when no
   configured Stripe price matched. Reproduced by a failing regression:
   an unknown price with `metadata.plan=pro` produced `pro`. The snapshot now
   requires a single supported plan item (quantity one when supplied) and
   a configured price, without metadata fallback or cross-item maximum period.
2. **Missing/unknown Stripe entitlement fields could leave access active.**
   `apps/api/src/lib/plans.ts` now requires active/trialing status and a valid
   period for Stripe access. The webhook also rejects active state without
   a valid period. Existing expiration grace is unchanged.
3. **Delayed invoice could revive canceled access.**
   `apps/api/src/routes/billing.ts` previously converted every paid invoice into
   active state and could fall back to the stored plan. It now retrieves the
   subscription, checks customer, mode and latest-invoice linkage, then applies
   the current subscription snapshot. Read failures remain retryable and do not
   grant access. Historical invoice events do not replace current entitlement.
4. **Success query parameter implied payment received.**
   The subscription-page return notice now says checkout returned and awaits
   billing verification. A URL query parameter is not proof of payment.

These fixes harden the existing **Stripe code only**. Razorpay cannot use its
signature algorithm, webhook parser, IDs, environment names or hosted redirects.
No provider was activated or replaced. No schema/migration, prices, quota limits,
AI source, model pins or Standard CatVTON settings were changed.

## Verification

- `test:billing-security`: 18 groups including the reproduced price issue and
  missing/unknown access boundaries.
- `node scripts/verify-billing-runtime.mjs`: 22 checks passed against a fresh
  PostgreSQL/Redis pair with all existing migrations. This covers concurrent
  final-quota admission across replicas/keys, exactly-once settlement, real
  counter/audit rollback and retry, old-period replay, quality rejection,
  real-router checkout authorization/idempotency, real raw-body signatures,
  mode/stale-signature refusal, durable event replay, tenant mapping, scheduled
  and terminal cancellation, invoice reconciliation/read failure, refund-event
  audit, valid audit chain and disabled intake. Both owned services were removed.
- Stripe outbound operations were synthetic adapters and its SDK request sender
  was disabled in the fixture. No real provider cancellation/refund/payment,
  production/staging journey, invoice email or Sheets write is established.
- The runtime verifier is required by repository checks and launch CI; no new
  hosted CI result or clean exact-release artifact is claimed.
- Final local command logs/source hashes are recorded under
  `runtime/launch-evidence/task12-20261027/`; source reports are ignored artifacts,
  not automatically portable release approval.

Final local verification records **11 passing commands** (API build, billing
groups, disposable-target refusals, launch contracts, public API contracts, web
types, Standard profile, verifier syntax, workflow YAML, changed-source Gitleaks
and whitespace). The 22 runtime checks are retained as a separately hashed
receipt with matching source hashes; already passing checks were not repeated
after evidence-only corrections.

- Aggregate receipt: `runtime/launch-evidence/task12-20261027/report.json`, SHA-256
  `616d80f9607137cf3e107d06ed5e2fa100982a0df598d127b2275e91b1daecdd`.
- Final runtime receipt: `runtime/launch-evidence/billing-050347e6b8f17e14/report.json`,
  SHA-256 `78eaae9c6565dea72e997016827b346571494cc632a61a09a23c4c8a4f2743aa`.
- All **81 tracked AI files** match the task-start baseline. Standard profile
  SHA-256 remains `b732cd2b227a34a9bdfb65ff08cbacb3abd87846be589ba1a58e98199a012762`.
- Original 22 release-evidence definitions and the frozen Task 11 receipt are
  unchanged. A final read-only Docker check found no billing-fixture containers.

Attempt records retain the initial metadata regression, restricted loopback
refusals, an evidence-script file-count assertion correction and a scanner
false positive on a synthetic idempotency label. That label was replaced with a
runtime-generated UUID, with the affected HTTP fixture rebuilt/rerun and the
secret scan passing; no scanner rule or allowlist was weakened.

Stripe documents unordered delivery and warns that snapshot timestamps are not
a reliable total order. Existing subscription timestamp/tie handling, atomicity
across entitlement/audit/event receipt, cross-event races and crash reconciliation
need further work before enabling a provider. The invoice fix is scoped to the
tested problem. [Stripe webhook behavior](https://docs.stripe.com/webhooks).

## 1 November follow-up

[Next-work Task 6](billing-reliability-task6-2026-11-01.md) locally reproduces and
fixes audit-failure partial entitlement commits, adds attempt fencing and locked
tenant revalidation, and verifies 27 accounting/HTTP/SQL groups. No real provider
or database was changed. The original evidence above remains historical; the
follow-up does not close provider reconciliation, full payload binding,
parallel checkout/total ordering, actual host crash recovery or the owner's
Razorpay document hold.

## Account and integration sequence

1. Owner completes official company signup, account terms, MFA/recovery and
   required KYC privately. Confirm Subscriptions test mode and permitted
   international recurring use; do not buy add-ons or create a bank account as
   a side effect of onboarding.
2. Approve currency-specific actual plan prices. Keep monthly amount/currency/
   quotas server-owned, distinct test/live catalogs, no automatic FX conversion
   of today's advertised plan prices and no card data in DrapixAI/Sheets.
3. Implement the selected provider's checkout, subscription ownership and
   raw-body signature verification. Persist provider-qualified IDs/events and
   billing periods. Review schema/migrations on an isolated Neon branch first.
   Current generic ID columns are not proof of multi-provider support.
4. Durable idempotent processing must bind tenant, subscription, plan, amount,
   currency and verified payment state. Cover parallel checkouts, duplicate and
   out-of-order events, stale signatures, failure/retry/crash reconciliation,
   test/live separation, nonpayment and canceled mandates. Browser callbacks
   alone must never grant paid access.
5. Cancellation must stop the next monthly renewal and preserve already-paid
   access until its end. Verify actual provider state and absence of the next
   debit, including mandate revocation and provider outages; the synthetic
   cancellation tests do not establish that.
6. Ordinary correctly billed fees are non-refundable, subject to mandatory law.
   Verified duplicate/mistaken charges and overcharge excess are corrected under
   the owner's policy. Use payment-linked, authorized and idempotent refund
   operations; prove pending/success/failure and prevent duplicate refunds in
   provider test mode. Obtain commercial/tax/legal review.
7. Add durable verified invoice snapshots and an invoice-delivery outbox only
   after issuer/tax/retention requirements are reviewed. Sender remains
   `DrapixAI Billing <noreplybilling@mail.drapixai.com>`, Reply-To
   `support@drapixai.com`, purchaser's authorized billing recipient only,
   **no internal CC/BCC**. Provider-generated invoice mail must not silently
   violate this setting or duplicate invoices. No additional test sends approved.
8. The database remains authoritative. Implement the private Sheets outbox,
   allowlist, RAW writes, stable IDs, retry/reconciliation/deletion and restricted
   backend authorization described in [client billing records](client-billing-records.md).
   No automatic sync or credentials were installed here.

Task 12 stays open until selected-provider integration, controlled provider
tests, invoice delivery, reporting, reconciliation and qualified reviews pass.
Public paid launch remains disabled; Tasks 13–18 and the 22 release evidence
gates remain separate.
