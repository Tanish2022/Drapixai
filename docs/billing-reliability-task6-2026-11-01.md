# Next-work Task 6 — local billing reliability, 1 November 2026

The local billing foundation now commits entitlement changes, the immutable
audit entry and webhook completion receipt in one database transaction. Claims
are fenced by attempt count, and tenant subscription bindings are re-read under
a per-account transaction lock. Local verification passes; the paid-launch gate
remains open.

This hardens the existing Stripe foundation. It does not add Razorpay support,
resume the owner's deferred Razorpay onboarding, create a payment account or
qualify the chosen production provider. No real charge, refund, invoice, email,
Google Sheets write, live database change or CatVTON inference occurred. Real
billing settings and credentials were not read or changed.

## Reproduction and changes

| Finding / boundary | Evidence and correction |
| --- | --- |
| Partial billing commit on audit failure | A real PostgreSQL trigger rejected the billing audit insert. The old handler returned HTTP 500 but left `planType=starter` committed instead of `none`. Receipt: `runtime/launch-evidence/billing-ff2fdba27603d01a/report.json`. The new handler uses the existing transaction/audit-chain helpers for state, audit and processed receipt; the injected failure rolls them back together and exact-event retry commits once. |
| Reclaimed worker could affect a newer attempt | Every initial/reclaimed claim now returns its attempt count. Reclamation uses compare-and-swap on the previous count. Before applying any entitlement, a conditional receipt write verifies/locks the exact processing attempt; completion and failure updates use the same fence. Tests hold synthetic provider reads, reclaim the aged receipt and release the previous successful/failed worker. Only the newer attempt commits one audit/receipt. This race protection was verified after the change; only the audit-failure defect has a retained pre-change dynamic reproduction. |
| Stale concurrent tenant linkage | Webhook processing try-locks the resolved account, re-reads its current binding and performs the mutation in that transaction. Checkout-completion events also reject replacing a different nonterminal subscription. An owned SQL delay forces two active-binding events to overlap; one commits and the conflicting binding is refused. |
| Conflicting replay identity | A known event ID must retain its type, mode and provider-created timestamp. A mismatch returns HTTP 409 rather than a successful duplicate response. This is not a full payload-hash binding. |
| Provider latency and database locks | Invoice subscription retrieval runs before the transaction and outside its retry callback. SQL retries do not repeat provider reads or hold database locks while waiting for the provider. The final transaction revalidates local tenant/customer/subscription linkage. |

Implementation is in `apps/api/src/routes/billing.ts`; regression cases are in
`apps/api/src/scripts/billing-http-database-tests.ts`. No new Prisma schema,
migration, runtime grant, dependency or provider API-version change was needed.
The existing five-minute claim timeout and billing quotas remain unchanged.

## Verification

- **27 real accounting/HTTP/SQL groups pass** in
  `runtime/launch-evidence/billing-0cb759dc42ddd552/report.json`. They use fresh
  owned loopback PostgreSQL/Redis, all current migrations, the actual billing
  routers and signature SDK. Outbound provider methods are synthetic; every
  other provider HTTP operation is explicitly blocked. Temporary error/delay
  triggers exist only in that disposable database. Owned fixtures were removed.
- **18 billing security checks**, the production API build, **95 security-boundary
  cases**, **21 password cases** and launch contract checks pass. Initial broad
  attempts were blocked by sandbox loopback restrictions and then launched from
  the wrong directory; both are retained. The final run used the required API
  working directory with owned loopback sockets available. No security assertion
  was removed to obtain a pass.
- The existing delegated engineering reviewer reported no concrete new blocker
  in the scoped transaction/fencing changes. This is not an independent security
  assessment or legal/commercial approval.
- The aggregate index is
  `runtime/launch-evidence/billing-reliability-20261101/report.json`, including
  source hashes, the failing-before receipt and passing-after receipts.

All 76 protected files are byte-identical against this task's starting snapshot:
Standard model/profile/worker/pipeline/scoring, SDK, current terms and launch
gate definitions were preserved. This snapshot already includes the earlier
documented AI request-boundary receipt changes; it does not erase their history.
No GPU quality, direct/SDK parity or four-request capacity evidence was produced.

## Remaining billing and release requirements

Task 6 and original Task 12 are not fully closed. The following still precede
public paid access:

1. Resume the existing Razorpay onboarding only when the owner has the required
   documents. Implement and qualify the chosen provider; Shopify app charges
   also require their applicable Shopify billing path. The current Stripe
   fixture is not proof of either integration.
2. Review actual plan prices, currencies, amount/quantity, renewal periods,
   cancellations, duplicate/mistaken-charge corrections, account approval and
   commercial/tax requirements. The existing tests do not make or refund money.
3. Complete canonical provider reconciliation, full event-content binding,
   parallel-checkout handling and cross-event ordering. Existing subscription
   ordering still uses event-created timestamps and conservative status priority.
   Stripe documents [unordered/duplicate webhook delivery](https://docs.stripe.com/webhooks);
   these fields are not proof of a total state order. The local transaction fix
   does not solve every remote snapshot race.
4. Qualify actual process death, lost HTTP acknowledgement, provider outages,
   replay/recovery and hosted operational monitoring. The new fault injection is
   a database failure, not a completed host/process-kill drill.
5. Implement verified invoice snapshots/delivery only after issuer/tax/retention
   review, and private Sheets reporting under its existing data-minimization,
   credential and outbox contract. Sender/Reply-To and no-internal-CC/BCC decisions
   remain unchanged; no additional test send is authorized by this work.
6. Freeze/review a clean exact release, deploy under the approved private-staging
   procedure and record selected-provider, tenant, permissions and recovery
   acceptance. GitHub CI and a live deployment were not executed here.

Keep billing disabled until those requirements are met. Preserve receipts and
audit records during recovery; do not delete event state or bypass the existing
invoice, provider, legal or public-launch holds.
