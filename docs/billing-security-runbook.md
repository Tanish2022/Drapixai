# DrapixAI Billing Security Runbook

For a subscription support request, use the merchant's permanent Customer ID
to find their verified access status and validity date. See [Find a merchant
by Customer ID](client-billing-records.md#find-a-merchant-by-customer-id).

## Before a launch rehearsal

Keep checkout closed. The [planned trial](public-api-v1.md#api-usage-pricing) is distinct from both the free pilot and the older Razorpay fixture below. Existing invoices and acceptance records retain their original terms. Run `npm run test:product-catalog` before comparing the proposed offer with checkout.

1. Verify the store and billing country before requesting a mandate. Check one trial across a brand's parent domain and aliases. Use the verified shop identity for independent Shopify stores.
2. Test ₹10 in India and a US$1 equivalent abroad for 50 confirmed Standard deliveries over ten days. Check the chosen recurring plan, quality, currency, mandate, consent version and conversion date against the quote.
3. Verify the 48-hour reminder and cancellation. At the usage limit, pause until scheduled conversion or an explicit early upgrade. Race both conversion paths and verify one first payment and one invoice.
4. Reconcile SDK and subscription API usage with delivery confirmations. Test prepaid and postpaid developer keys separately. A failed charge must not reset a postpaid budget. Keep historical pay-by-link tests separate from the planned AutoPay flow.

## Earlier Razorpay Subscriptions sandbox

For monthly postpaid REST access, apply migration `20261207000000_metered_api_billing` and grant the API SELECT, INSERT and UPDATE on `ApiUsageBill`. Enable `DRAPIXAI_METERED_API_ENABLED=1` in the intended environment for enrollment and new metered renders. Existing monthly subscriptions retain their quota rules. The scheduled API process issues all closed, nonempty months every minute, including after downtime. The dashboard shows the bill even if payment processing is disabled. For optional one-time Test Mode settlement, subscribe the existing signed Razorpay webhook to `payment_link.paid` and `refund.processed`. Verify delivery before enabling merchant access.

DrapixAI offers Razorpay Test Mode checkout to eligible, signed-in merchants in a configured sandbox. Public enrollment stays closed. On 4 December 2026 the team created and verified the monthly Starter and Growth INR plans in the Razorpay Test Mode dashboard. A provider-hosted payment, signed webhook delivery and account-level USD acceptance still need verification.

The December 4 Growth plan used the previous price. Before enabling Growth checkout, configure a new provider plan or price ID for each supported currency and verify the amount in hosted checkout. The API reads the Growth allowance from the shared catalog. If any merchant already paid for 5,000 try-ons, preserve that allowance through the paid period before rolling out the lower quota.

If a merchant cancels before the first payment notification arrives, verify the subscription and trial invoice together. Once the API confirms the captured trial payment on the merchant's canceled mandate, it records the trial as non-renewing through its original expiry. A repeated notification preserves that date. The disposable billing rehearsal covers this order of events.

1. In a dedicated billing sandbox, apply the reviewed Prisma migration `20261124090000_razorpay_test_subscriptions`. Keep the workstation's private CPU stage on its existing billing-disabled profile.
2. In Razorpay **Test Mode**, create a monthly plan with interval 1 for each offer you want to test. Starter costs ₹2,999 or US$39 per month for 500 successful try-ons. Growth costs ₹5,999 or US$79 per month for 2,000. Use a separate plan ID for each tier and currency, and record the agreed number of monthly charges. Check that the account supports INR cards or UPI AutoPay and any USD card offer under **Subscriptions → Settings**. [Razorpay plans API](https://razorpay.com/docs/api/payments/subscriptions/create-plan/) · [Razorpay subscription settings](https://razorpay.com/docs/payments/subscriptions/faqs/)
3. Configure the API variables shown in `deploy/env/api.sandbox.example` and inject the test key secret and a separate webhook signing secret via the sandbox secret provider. Set `DRAPIXAI_API_ENVIRONMENT=sandbox` and `DRAPIXAI_RAZORPAY_BILLING_ENABLED=1`. A Razorpay-only sandbox can set `DRAPIXAI_STRIPE_BILLING_ENABLED=0` and `DRAPIXAI_STRIPE_LIVE_MODE=0`. The API reads the recurring price from the plan catalog and verifies the hosted plan's currency, amount and monthly interval before checkout. If an older deployment still specifies a `DRAPIXAI_RAZORPAY_AMOUNT_*` value, it must match the catalog exactly in paise or cents. Existing subscriptions continue to reconcile against their original payment agreements.
4. Register `https://<your-billing-sandbox-api>/billing/webhooks/razorpay` in the Test Mode dashboard. Subscribe to `subscription.authenticated`, `subscription.activated`, `subscription.charged`, `subscription.updated`, `subscription.pending`, `subscription.halted`, `subscription.paused`, `subscription.resumed`, `subscription.cancelled`, `subscription.completed`, `payment.captured`, `order.paid`, `payment_link.paid` and `refund.processed`. The endpoint verifies the signature over the original request bytes and checks the configured account ID. Use a sandbox API URL reachable from Razorpay. [Webhook validation](https://razorpay.com/docs/webhooks/validate-test/)
5. Sign in to a fresh test merchant workspace, open **Subscription**, review the trial fee, monthly amount and billing cycles, then authorize the hosted test checkout. The upfront item is ₹1 or US$1. Verify the paid trial invoice in the same currency. Confirm that returning from checkout alone grants no entitlement. The hosted link has a 15-minute authorization window. Its first monthly charge is scheduled ten days after that window closes, giving a successful payment at least ten full days. [Razorpay's upfront payment workflow](https://razorpay.com/docs/payments/subscriptions/workflow/)
6. Before opening public enrollment, record provider evidence for successful and failed authorization, the first paid renewal, cancellation before renewal, delivery of the trial invoice and a duplicate notification. Test INR UPI AutoPay and any USD card offer separately. Retain IDs, amounts, states and times in the private evidence log. If checkout creation times out, reconcile the original attempt against its subscription note before retrying a creation. [Test subscriptions](https://razorpay.com/docs/payments/subscriptions/test/)

## Existing Stripe implementation boundary

The prepared code uses Stripe-hosted Checkout and the Stripe customer portal. Card data,
tax identifiers, billing addresses, raw webhook payloads, checkout URLs, and
customer portal URLs are never persisted by DrapixAI. The API stores only the
provider identifiers and subscription state needed to enforce plan access.

Checkout completion does not activate a paid plan. Only a verified Stripe
subscription state can grant paid access. Invoice events retrieve the current
subscription, require matching customer/mode and latest invoice, and use its
configured price/status/period; a paid historical invoice does not reactivate
a canceled subscription. Unknown prices cannot fall back to metadata. Failed, paused,
incomplete, unpaid, and canceled subscriptions fail closed in plan enforcement.

## Stripe setup only if separately selected

1. Create separate Stripe test and live products and recurring Prices for
   Starter and Growth.
2. Configure the live webhook endpoint as
   `https://api.drapixai.com/billing/webhooks/stripe`.
3. Subscribe it to checkout session, customer subscription, invoice paid,
   invoice payment failed, and charge refund events.
4. Set `DRAPIXAI_STRIPE_PRICE_STARTER` and `DRAPIXAI_STRIPE_PRICE_GROWTH` to their respective live price IDs.
5. Put the live `sk_live_...` key and endpoint-specific `whsec_...` signing
   secret only in the managed secret provider.
6. Keep `DRAPIXAI_STRIPE_LIVE_MODE=1` in production and `0` in sandbox/staging.
7. Run `bash deploy/scripts/validate-env.sh api` against the resolved runtime
   environment before starting the API.
8. Run `npm --prefix apps/api run billing:verify-catalog` and retain its PASS
   output. Every Price must be active, monthly, licensed, per-unit, in the
   configured currency, and attached to an active Product.
9. Verify the actual portal configuration allows cancellation at period end
   without proration. The existing portal call uses the provider's default
   configuration; this policy is not yet enforced or verified by the code.
   If plan switching is enabled in the portal, restrict its catalog to Starter and Growth.

Fresh installations need only the Starter and Growth prices. If an installation
already has Pro subscriptions or outstanding Pro checkout sessions, keep its
original `DRAPIXAI_STRIPE_PRICE_PRO` mapping so their payments and cancellations
can be reconciled. Before rollout, check the provider for outstanding Pro sessions
and retire any purchase links that still offer Pro. A checkout issued before
retirement can still settle against its original recorded session.

## Verification

Run `npm --prefix apps/api run test:billing-security`. Run the database fixture
only against a separate, disposable loopback PostgreSQL database with migrations
applied and `DRAPIXAI_DISPOSABLE_DB_APPROVAL=I_ACKNOWLEDGE_DISPOSABLE_DATABASE`.
Its database name must include a `test`, `p0` or `disposable` segment, or be the
CI-only `drapixai_launch_gate`. Set `DATABASE_URL` explicitly in the test process;
never use an application's normal environment or point this cleanup fixture at
staging/production data. Launch CI provides its own disposable service and runs
the target-refusal checks before the positive fixture. See
`docs/billing-verification-2026-10-17.md` for the verification scope.

`node scripts/verify-billing-runtime.mjs` creates its own fresh loopback-only
PostgreSQL and Redis, applies the existing SQL migrations, runs accounting and
actual billing routes with real SDK signatures, and removes its own fixtures.
The fixture exercises the Stripe and Razorpay routes with simulated provider responses. A provider Test Mode run separately verifies the dashboard configuration, hosted checkout, delivered webhooks and invoices.

Against the approved staging billing integration, separately prove one
successful purchase, one canceled checkout, one failed-payment event,
one duplicate event, one stale signature, and one test/live mode mismatch. Save
redacted evidence containing event IDs and outcomes only. Never save raw event
payloads or Stripe secrets.

## Rotation

1. Create a restricted replacement Stripe key.
2. Update the managed secret version and restart one API replica as a canary.
3. Complete a test Checkout and portal launch.
4. Roll the remaining replicas, revoke the old key, and record the rotation in
   the immutable security audit and operator evidence.
5. For a webhook-secret rotation, create a replacement endpoint or use Stripe's
   controlled signing-secret rotation window. Keep overlap as short as possible,
   verify delivery, then remove the old secret.

## Refunds And Disputes

Refund events are authenticated and audited but do not silently cancel an active
subscription. Operators process refunds through the approved policy, then cancel
or adjust the subscription in Stripe. The resulting signed subscription event is
the source of truth for DrapixAI access.

## Incident Response

If a Stripe key or webhook secret may be exposed, disable billing intake at the
edge, rotate and revoke the credential, inspect immutable audit entries and
provider event delivery, and verify that no entitlement changed without a signed
event. Do not delete webhook-event records during the investigation. Follow the
main security operations runbook for notification, evidence preservation, and
post-incident review.

## Remaining event and invoice work

Subscription snapshot ordering still uses provider event timestamps with a
conservative tie priority. The 1 November local follow-up now commits entitlement/audit/receipt together,
fences reclaimed attempts and re-reads tenant linkage under a lock; its 27-group
HTTP/SQL fixture passes. See [Task 6](billing-reliability-task6-2026-11-01.md).
Full provider reconciliation, payload binding, parallel checkout/cross-event
ordering and actual host/process-death recovery remain unqualified. Invoice state refresh addresses
the tested historical-invoice issue; it does not close these broader gaps.
Refund webhook audit is not a refund executor. Invoice snapshots, tax/issuer
review, a durable delivery outbox and Sheets synchronization are not implemented.
