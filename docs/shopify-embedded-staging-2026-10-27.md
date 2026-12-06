# Embedded Shopify onboarding and staging acceptance — 27 October 2026

Status: **local implementation verified; live staging blocked on workstation
delivery, as reconfirmed by the owner on 27 October**. This record neither
closes Task 13 nor substitutes for any of the original 22 public-launch gates.
Razorpay remains deferred. No Neon migration, DNS update, tunnel, deployment,
Shopify configuration release, merchant grant or paid resource was performed.

## Local implementation

- `/shopify/app` serves a small App Bridge home from the existing API host.
  A signed, recent launch query or verified ID token establishes shop-specific
  iframe ancestry. Unsigned/invalid document launches fail closed. The HTML
  contains public app metadata only, with nonce scripts/styles, no-store,
  no-referrer and noindex headers. The frame exception is limited to this page;
  the rest of the application keeps its existing protections.
- Every embedded data/action request carries a fresh App Bridge ID token in
  Authorization; it does not use dashboard cookies in the iframe. Existing
  `jsonwebtoken` verifies HS256, client audience, expiry/not-before/issued time,
  bounded lifetime, canonical HTTPS issuer/destination and user identifier.
  The tenant comes from the validated destination, never query/body parameters.
- Connecting is an explicit action. A short-lived online token exchange must
  identify the same Shopify subject as account_owner=true before acquiring an
  expiring offline pair. The online token/profile/email are not persisted or
  returned. The two approved scopes remain exactly read_products/write_app_proxy.
- Acquisition shares the durable per-shop lease with refresh and code exchange.
  Store info and encrypted tokens commit under its ownership guard. A signed
  uninstall now invalidates that lease even before an installation row exists.
- The external DrapixAI sign-in/terms flow is preserved. A server-validated
  preview shows the shop domain; a native button confirms the workspace link.
  Opening a handoff URL does not automatically link or import products. The
  existing one-use token transaction still governs the final operation.
  The handoff is protected by the current account/terms guard. Handoff/auth
  pages send no-referrer, no-store and noindex, including sign-in redirects,
  to limit leakage of the one-use token carried through the sign-in URL.
- Connection attempts have existing Redis-backed per-IP/per-shop limits.
  UI errors are fixed messages; provider bodies/credentials are not serialized.
  Native controls, live status announcements, focus placement and tested text
  contrast support keyboard use. No analytics or new dependencies were added.

Design references: [Shopify ID tokens](https://shopify.dev/docs/apps/build/authentication-authorization/id-tokens),
[token exchange](https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens),
[iframe protection](https://shopify.dev/docs/apps/build/security/app-server/set-up-iframe-protection).

## Reviewed configuration shape

Production template now points to `https://api.drapixai.com/shopify/app` and
embedded=true. Separate development example proposes
`https://staging-api.drapixai.com/shopify/app`; the hostname is not provisioned.
Both retain managed installation, exactly two scopes, all mandatory privacy and
operational webhooks, app proxy apps/drapixai, and the tested 2026-07 API pin.
The actual dashboard app remains the original setup-only shell.

The validator rejects standalone mode, an OAuth application_url, automatic dev
URL changes, extra/missing scopes, foreign callback/proxy/webhook hosts, wrong
handler paths, query/fragment/credential-bearing URLs, non-443 ports, API drift
and missing mandatory topics. Both examples still refuse real deployment until
their placeholder client ID and actual environment are resolved. Validator
success is a configuration-shape check, not deployment approval or reachability.

## Local evidence

`runtime/launch-evidence/merchant-64287468b38edbc0/report.json` passes **25 groups**
with actual HTTP routes, Helmet, PostgreSQL and Redis. These are test groups,
not the launch gates. Its digest-pinned owned containers were removed.
The new groups cover invalid ID-token claims/signatures, iframe CSP/bootstrap,
foreign-tenant input, non-owner/mismatched online identity, initial uninstall
race, concurrent acquisition, preview/explicit link/replay, connection limiting,
and execution of the exact shipped browser bootstrap in a DOM/App Bridge adapter.
All provider, CDN/feed and storage responses remain synthetic. The adapter is
not a real Shopify iframe or browser-engine accessibility audit.

Aggregate evidence: `runtime/launch-evidence/task13-embedded-20261027/report.json`.
Earlier Task 12 and both Task 13 receipts remain frozen. Two failed fixture
attempts are retained: malformed-token signing with an undefined exp claim,
then a TypeScript declaration in the browser adapter. Neither is a provider
failure; the final fixture passes. Standard CatVTON, AI sources and original
22 release-evidence definitions remain unchanged.

## Workstation / live acceptance sequence

1. Verify delivered Ubuntu host, private operator access, release artifacts,
   certificate/workload identity and environment separation. Keep inference and
   automatic garment preparation disabled. Do not reuse production credentials.
2. On the exact Neon staging endpoint/branch, back up/inspect migration history
   and apply reviewed migration 20261027130000 through the guarded migration
   workflow. Review the new table grant proposal
   `deploy/staging/neon-shopify-token-grants.proposed.sql` before execution.
   It names only staging and grants DML on ShopifyTokenLease; it changes no
   default privileges. The proposal has not been executed or qualified on Neon.
   Verify allowed runtime operations, denied DDL/evidence mutations and old
   credential rejection; then deploy the matching Prisma client/API artifact.
3. Review the HTTPS ingress design before DNS/firewall changes. Operator/admin,
   database, Redis and GPU access stay private. Shopify must reach the selected
   app-home/embedded endpoints, signed proxy and webhook routes; an outer login
   wall on webhooks would break delivery. Expose only reviewed routes, authenticate
   their requests, require TLS and bound bodies/rates. No wildcard API exposure.
   Preserve noindex on staging. Redact full query strings (including id_token,
   code/state and handoff tokens), Authorization and cookies in every edge log.
4. Privately install development client credentials, link/import the existing
   app into a separate CLI configuration, inspect the diff and validate it.
   Check actual staging web/API origins; do not deploy example hostnames or
   change API versions silently. Review the exact version before release and
   obtain the owner's installation grant on DrapixAI Integration Test.
5. Verify real managed install and declined grants; current App Bridge load,
   fresh/expired ID tokens, blocked third-party cookies, iframe ancestry, owner
   versus staff behavior, external sign-in/terms and explicit workspace selection.
   Exercise supported browsers and a real keyboard/screen-reader pass. Check
   repeated opening, loading errors, renewal and account switching.
6. Verify actual offline response/refresh rotation, revocation, reinstall,
   network/SQL failure recovery and uninstall during both first acquisition and
   renewal. Confirm no tokens/profile data in browser responses/logs/backups
   beyond the approved encrypted credential retention policy.
7. With rights-cleared synthetic products, test catalog/variant pagination,
   updates/deletes, CDN ingestion, theme-extension installation/save, signed
   proxy, SDK renewal/domain isolation and privacy webhooks with retry/replay.
   Capture artifact hashes, provider delivery IDs, expected/actual results and
   cleanup. Never permanently delete real merchant/customer data for a drill.
8. Shopify App Pricing/Billing, production distribution, full embedded UX review,
   independent assessment and GPU quality/concurrency remain separate blockers.
   A working connection does not qualify the model pipeline or turn inference on.

Known limits: signed bootstrap/HMAC launch behavior needs actual provider proof;
current setup restricts account linking to the store owner. The account/terms
handoff remains outside Shopify Admin and requires review for the intended
distribution. Long-running catalog versus uninstall/redaction side effects are
not comprehensively fenced by the token lease. Incomplete initial sync recovery,
per-tenant queue capacity, key rotation and lost acquisition reconciliation are
not solved by these local tests. No claim of App Store approval is made.
