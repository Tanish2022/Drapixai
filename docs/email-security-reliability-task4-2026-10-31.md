# Follow-on Task 4 — email security and reliability

31 October 2026, India time. Local implementation and fixture verification passed;
hosted/provider acceptance remains open. This is priority 4 in
[the follow-on list](pre-workstation-next-work.md), distinct from original Task 4
(Neon). It does not close a public-launch gate.

## Verified findings and changes

| Finding | Evidence and action | Remaining acceptance |
| --- | --- | --- |
| SMTP acceptance did not establish downstream delivery or enforce local bounce/complaint suppression. | Added authenticated raw-body callbacks, a durable event ledger and persistent recipient blocking. Actual sender checks suppression before constructing SMTP transport; a failed check denies sending. | Disabled by default. Live callback registration, provider payload/SMTP correlation and approved delivery/failure drills need the host. No exploited vulnerability is asserted. |
| Callback replay/race and log leakage needed explicit controls before activation. | Five-minute signature timestamp bound, 64 KiB body limit, no compressed bodies, bounded headers, sender allowlist, rate limiting, unique event IDs, serializable transactions and conflicting-payload refusal. Only event metadata, keyed digests and IDs persist. | Deployed proxy, HTTPS routing, rate limits, database credentials and log acceptance remain. |
| Runtime credentials must not undo a complaint block. | Restricted proposed grants deny DELETE/TRUNCATE on suppression. A database trigger rejects recipient-hash moves and complaint downgrades. Delivered events do not release blocks. | Live migration/grants are unapplied; owner-reviewed release procedures remain necessary. |
| Callback metadata and email failure monitoring needed lifecycle controls. | Thirty-day metadata retention, bounded 500-record purge every fifteen minutes, durable recent failure/complaint gauges, bounded private metrics and proposed alerts. | Actual scheduling, restart/backlog behavior, alert delivery and operators need hosted acceptance. Suppression is deliberately not auto-expired. |
| Bare-recipient validation admitted ASCII controls beyond whitespace. | Shared validation now rejects ASCII controls, including embedded NUL, before SMTP; policy and actual-sender regressions pass. | No external exploit or delivery is asserted. |
| Historical Resend key retirement has incomplete consumer evidence. | Bounded six-path inventory found one SMTP credential value in the older Prelaunch env file; no configured SMTP host in the checked env files. Existing replacement and staging encrypted credentials both authenticate over certificate-verified TLS. | Inventory cannot identify the historical named key from that env value or exclude external consumers. Map active consumers and perform a controlled cutover before retiring it. |
| Current DNS still offers strengthening opportunities. | Fresh read-only DNS receipt confirms Zoho MX, one root SPF and DMARC quarantine policy; four checked RSA DKIM keys are 1024-bit. No MTA-STS/TLS reporting records found. | Provider-supported 2048-bit rollover, monitored DMARC tuning and a public HTTPS MTA-STS endpoint need reviewed rollout. No DNS changes made. |

## Affected implementation

- `apps/api/src/lib/email-delivery-policy.ts`: config, signatures, minimized event parsing and HMAC bindings.
- `apps/api/src/routes/email-webhooks.ts`: `/email/webhooks/resend`, raw parser and sanitized errors.
- `apps/api/src/services/email-delivery-events.ts`: transactional replay/suppression and retention.
- `apps/api/src/services/emailer.ts`: actual pre-SMTP guard and fixed-label outcome metrics.
- `apps/api/prisma/schema.prisma` and migration `20261031090000_email_delivery_events`:
  two tables, constraints, indexes and monotonic suppression trigger.
- `apps/api/src/server.ts`: raw callback mount, conditional readiness and cleanup job.
- `apps/api/src/lib/external-secrets.ts`: allowlisted conditional secrets.
- `apps/api/src/lib/operational-metrics.ts`, `deploy/monitoring/drapixai-alerts.yml`:
  private counters, durable gauges and inactive alert rules.
- Deployment examples, staging-only proposed grants, CI and isolated test harness.
  No new dependencies were added.

The source now contains **15 migrations**; prior live Neon evidence covers 12.
The two Shopify migrations and this email migration remain pending on Neon.
Prisma client generation was local. No live migration, grants, provider callback,
secret, key revocation, mailbox policy or DNS update was performed.

## Verification and evidence

Evidence directory: `runtime/launch-evidence/email-task4-20261031/`.

- Nine policy groups: published independent Svix signature vector, raw-byte and
  timestamp refusal, overlapping keys, sender/recipient validation, minimized
  data and actual sender denial before SMTP.
- Thirteen actual Express/raw HTTP/Redis/Prisma/Postgres groups:
  `runtime/launch-evidence/email-events-d1c6961376859134/report.json`.
  Includes concurrent first claims and retries, conflicting replay, fresh-client
  suppression, immutable complaint priority, SQL rollback, sanitized outages,
  retention, restricted grants and private durable metrics. All fifteen source
  migrations applied only in the owned fixture; its containers were removed.
- Fourteen delivery groups, nine template variants, three vendor parser
  regressions plus ordinary parsing, metrics/privacy/intake fixtures, API type
  check and the full launch-readiness suite passed. The full suite includes
  95 security-boundary and 21 password-security cases.
- Two existing secret-file separation tests passed with permitted temporary-file
  operations. The sandbox initially denied hard-link/atomic-replace operations;
  no policy was weakened.
- Gitleaks 8.30.1 scoped API source scan reports zero findings. Initial detections
  were static synthetic HMAC fixtures, replaced by random per-run keys without
  adding scanner exceptions. This scan does not certify all external secret stores.
- `dns.json`: observed `2026-10-30T22:44:55Z` (31 October IST), read-only public DNS.
- `consumer-inventory.json`: presence and in-memory equality only; no key values,
  prefixes or credential hashes copied.
- Both existing encrypted SMTP stores passed certificate-verified authentication
  against `smtp.resend.com:465`, **zero messages sent**, neither connected to an app.
  This does not independently verify named-key scope or end-to-end delivery.

One final fixture attempt failed because its tag-plus-digest reference was not
available under that local tag. The repository-plus-digest reference was verified
and the final fixture passed. A new metrics assertion initially ran after its
intentional series-cap exhaustion; it now checks the callback route before
exhaustion while retaining cap and global-counter checks. Failed receipts/logs
are retained, not represented as passes. CI changes are prepared but not run on
GitHub in this task.

## Open risks and activation dependencies

The owner completed fresh Resend sign-in after the local checks. The
[authenticated follow-up](email/resend-provider-review-2026-10-31.md) verifies
current MFA, one Admin member, no authorized apps, both domain-limited keys,
the historical all-domain key, enforced transactional TLS, opportunistic
sales/marketing TLS and no registered callbacks. Zoho settings were not refreshed;
their last authenticated evidence remains 23 October. Current mailbox
forwarding/filter/client/recovery acceptance still needs a separate review.

Stage and production still share the verified `mail.drapixai.com` domain.
Separate senders, secrets and callback filtering reduce accidental crossover;
they do not prevent a compromised domain-scoped staging key impersonating another
sender on that domain. Stronger provider isolation needs a separately reviewed
domain/account permission and plan decision.

`EmailLog.status=sent` still means SMTP accepted. The new provider ledger is not
automatically correlated to individual legacy sends/OTP attempts; actual SMTP
Message-ID mapping and recipient evidence must be reconciled before claiming
delivered status. Provider delivery also does not prove placement in Inbox.
No automatic resend, bulk outreach, invoice outbox or exactly-once send promise
is introduced. A callback arriving after a suppression check cannot recall a
message already in flight.

Keyed digests remain pseudonymous personal data. Existing EmailLog, provider
logs, backups, support mail and aggregate reports have separate retention duties.
The proposed thirty-day event policy and sticky suppression review require
qualified privacy approval; see the proposed addendum. Suppression retention is
not silently equated with account-deletion compliance. The return-path MX points
to an SES Tokyo hostname, and the authenticated provider UI now confirms Tokyo
as the three domains' sending region. Neither establishes every processing or
storage location. Verify subprocessors and contractual safeguards separately.

Use [the rollout/runbook](email-delivery-events-runbook.md) and
[the DNS proposal](email/email-dns-hardening-proposal-2026-10-31.md).
Standard CatVTON, worker/model/profile files, SDK, current accepted terms and the
22-gate definitions are protected against this task's baseline. No GPU inference,
public launch, legal sign-off or independent assessment was performed.

## Primary technical references

- [Resend SMTP](https://resend.com/docs/send-with-smtp).
- [Resend raw webhook verification](https://resend.com/docs/webhooks/verify-webhooks-requests)
  and [Svix manual signature verification](https://docs.svix.com/receiving/verifying-payloads/how-manual).
- [Vendor event/schema definitions](https://github.com/resend/resend-openapi/blob/main/resend.yaml)
  and [vendor webhook handling reference](https://github.com/resend/resend-skills/blob/main/skills/resend/references/webhooks.md).
- [Resend Message-ID availability](https://resend.com/changelog/message-id-for-sent-emails).

