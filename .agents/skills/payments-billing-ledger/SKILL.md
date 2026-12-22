---
name: payments-billing-ledger
description: Use for trial and founder rules, subscriptions, payment events, invoices, developer spending, quota holds or top-ups in DrapixAI.
---

# Prove each charge exactly once

Trace `apps/api/src/routes/billing.ts`, `razorpay.ts` and `metered-api.ts` through `apps/api/src/lib/quota-reservations.ts`, `developer-spend.ts` and `apps/api/prisma/schema.prisma`. Keep live collection disabled. Use isolated ledgers and test-mode providers only.

## Payment and accounting checklist

- [ ] Resolve tenant, currency, tax, plan version and amount in integer minor units server-side. Bind idempotency keys to tenant, operation and request hash. Reject changed payloads for an existing key. Persist the result transactionally.
- [ ] Verify original bytes with the correct endpoint secret before parsing. Use [Stripe signature verification](https://docs.stripe.com/webhooks/signature) with timestamp tolerance and [Razorpay webhook validation](https://razorpay.com/docs/webhooks/validate-test/) with constant-time HMAC comparison. Enforce test environment and account identity. Deduplicate provider events and payment effects using separate database uniqueness constraints. Reconcile delayed, duplicate and reordered events.
- [ ] Record explicit AutoPay consent. Require verified mandate activation, suspend postpaid authorization on revocation or unpaid bills, reconcile renewals and reset spend only after successful payment. Count pending holds and taxes against hard caps. Separate developer prepaid money from subscription credits.
- [ ] Reserve atomically before rendering. Consume once after confirmed delivery. Release failed or expired holds and reject replayed receipts. Issue one immutable invoice per account, service and period. Preserve customer ID and unique invoice number. Snapshot jurisdiction, tax registration, amounts, rates and rounding. Apply approved India GST or international tax rules. USD alone never determines tax. Correct with ledger adjustments.

## Versioned launch rules

- [ ] Check `apps/api/src/lib/launch-offers.json` against the sandbox catalog before quoting. The planned public trial is ₹10 in India or US$1 internationally, 50 Standard deliveries over 10 days. Verify one trial per canonical store, 48-hour notice, quota pause and explicit early upgrade. Preserve legacy terms and separate free 14-day/120 pilot claims.
- [ ] Use earliest expiry first, then FIFO for ties. Purchased packs start at 80 credits, roll across renewal for 90 days from purchase, cost 1 per Standard or 2 per HD, and expire on effective cancellation. Test exact time boundaries.
- [ ] Allocate at public registration only. Verify ownership, eligibility snapshot and 72-hour invitation. Lock inventory and enforce unique store and slot in one transaction. Race for slot 20. Honor original eligible 25% terms, otherwise reviewed Standard 20% or HD 15% for 12 months on the original plan. Check 72-hour grace and cancellation forfeiture.

Run `npm run test:product-catalog` and `npm --prefix apps/api run test:billing-security`. Reconcile bill IDs, totals and balances across retries, concurrent workers and crashes.

**Never** trust checkout redirects, use Redis alone for uniqueness, merge trial histories or award slots on waitlist signup.
