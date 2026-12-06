# Email delivery event rollout and incident procedure

Prepared 31 October 2026. Local fixture evidence only; feature defaults to
`DRAPIXAI_EMAIL_EVENTS_ENABLED=0`. This document is not authorization to migrate,
publish a callback, send messages or retire credentials.

## Activation order

1. Name an owner and backup for mail operations, support escalation and privacy.
   Confirm access to Resend/Zoho MFA and privately held recovery material. Refresh
   key metadata, From identities, forwarding/filter/client policies and retention.
2. Map historical key consumers by account and host, without exporting secret
   values into tickets. Include the older Prelaunch copy, external tools and any
   provider/auth integration. Both private replacement stores authenticate, but
   no application cutover has been established. Keep the old key until each
   consumer is accounted for, updated and verified; then coordinate revocation
   and rejection tests. Never put SMTP keys in arguments, git, screenshots or logs.
3. On the approved isolated host, back up and verify the current migration
   ledger/artifacts. Review all pending Shopify/email migrations and proposed
   grants. Apply them only under the separately approved database release plan;
   do not run a broad schema push. Staging-only grants are in
   `deploy/staging/neon-email-events-grants.proposed.sql`. Production needs its
   own reviewed identity/grants, not a renamed staging execution.
4. Prepare separate deployment secrets for the callback signing key and a random
   recipient HMAC key (at least 32 bytes of randomness), delivered privately
   through the existing managed-secret channel. Do not reuse SMTP/JWT keys.
   Signing key configuration accepts the provider's `whsec_` format. HMAC output
   must remain accessible for support/privacy lookups without exposing the key.
5. Set exact `DRAPIXAI_EMAIL_EVENT_SENDERS` and matching `SMTP_FROM`. The staging
   example uses `no-reply-staging@mail.drapixai.com`; production uses its approved
   identities. This changes examples only, not already deployed senders.
   Strong domain/account isolation is still pending because the mail domain is
   shared. No orders, customer lists or marketing tracking are needed here.
6. Review an exception allowing only HTTPS POST `/email/webhooks/resend` through
   the private staging boundary for the provider. Keep the website and all other
   routes private; do not disable whole-site authentication to make callbacks
   work. Verify proxy/body logs omit payloads and headers, limits apply, and the
   callback is mounted before general JSON parsing. Configure the reviewed seven
   event types; omit click/open/inbound tracking. Enable only after DB readiness,
   network and secret checks. Provider registration creates a signing credential
   and needs a private owner handoff; none has been registered here.
7. Under a new explicit recipient/message scope, test accepted, delivered,
   provider-approved bounce/complaint simulation, delayed/failure, duplicate,
   invalid signature, stale timestamp and database outage/retry. Use only owned
   test identities/provider test facilities; do not intentionally damage sending
   reputation by reporting real users' mail as spam. Confirm actual provider
   payload shapes and suppression behavior. Check SMTP/provider Message-ID
   correspondence before adding any automatic per-message delivery claim.
8. Verify cleanup on the deployed scheduler, process restart, backlog and bounded
   drain. Prove thirty-day event expiry leaves suppression intact; check provider
   and backup retention separately. No broad production deletion test is implied.
9. Wire private metrics/alerts to named operators. The owner selected admin and
   support for critical alerts. Keep an independent incident channel if email
   itself is unavailable; Resend cannot be the sole mail-outage alert path.
   Test alert delivery/recovery only with the agreed recipients and scope.
10. Record exact artifact digests, migration hashes, provider configuration,
    recipient-controlled evidence and qualified reviewer acceptance. Repeat the
    staging process for production with separate approval and credentials.

## Response rules

- Accepted by SMTP: avoid automatic resend, especially after a timeout or log
  failure. Reconcile provider evidence using time, sender, authorized recipient
  and provider/SMTP IDs. Check privacy before copying provider diagnostics.
- Permanent bounce or complaint: keep blocked. Delivered or temporary-failure
  events never release a block. Support may verify a corrected address/account
  recovery through existing authenticated flows. Do not disclose account
  existence through public recovery responses or bypass suppression to send OTPs.
- Suppression store unavailable: sending fails closed while the feature is on.
  Restore database access; do not switch the feature off simply to evade blocks.
  An emergency rollback must preserve the ledger and block set and pause affected
  sending until an equivalent guard is restored. Schema rollback must not drop
  collected suppression records.
- Callback outage: return a sanitized retryable error, investigate queue/provider
  retries and reconcile gaps. Do not acknowledge lost events as persisted or
  create unbounded local retries. A signature/payload conflict is an incident,
  not a reason to disable verification.
- Block release: no application user/API/runtime DELETE privilege is provided.
  Obtain identity/address verification, provider approval where required and an
  authorized operator decision. Use a scoped owner transaction after reviewing
  the exact keyed recipient match, all retained HMAC generations and related
  provider suppression. Record reason/time/operator in the approved audit system;
  never release all records or promise that deleting a local block overrides the
  provider's block. No release was performed in this task.

## Key overlap and retention

The configuration accepts a current signing key plus up to three previous keys
and a current recipient HMAC key plus up to three previous keys. Signing overlap
must follow provider retries/cutover. Recipient-key overlap must preserve every
live suppression lookup and retained event's replay binding. Do not remove an old
HMAC key while records still depend on it. After three historical generations,
stop and design an owner-reviewed rekey/mapping strategy; hashes cannot be
converted back to addresses. Key loss can break block matching even when database
rows remain. Never substitute an unkeyed email hash.

Only callback metadata expires automatically: at most 500 old rows per fifteen
minute pass, by receipt time, after thirty days. Suppression has no automatic
expiry in this implementation. Review purpose, access/deletion requests and
appropriate retention with the privacy reviewer before activation. Event IDs,
provider IDs and HMAC values belong only in restricted operational tools, not
public metrics labels, public responses or routine logs.

