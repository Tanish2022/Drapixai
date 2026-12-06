# Task 13 — Merchant/store integration, 27 October 2026

Status: **developer organization, Dev store and development app established;
local hardening and expiring-token lifecycle verified; live acceptance open**.
Latest phase: [embedded onboarding and staging acceptance](shopify-embedded-staging-2026-10-27.md)
adds an App Bridge home, ID-token owner checks and explicit workspace confirmation.
The owner reconfirmed workstation delivery is pending; live staging is not running.
Razorpay onboarding remains deferred as requested. Task 13 does not enable
paid billing, public inference or waive any of the original 22 launch gates.

## Shopify setup observed

- Owner signed in and completed Partner onboarding privately. Dev Dashboard
  and store listing show **DRAPIXAI SOFTWARE SOLUTIONS LLP**.
- Business contact form used the owner-confirmed legal name, Ahmedabad address,
  `support@drapixai.com` and company phone. The owner handled their job title,
  legal agreement, email verification and account-security setup. Returning to
  the store list was observed; the actual MFA factor/recovery status has not
  been independently read back. Organization state/address and store
  country/currency should be checked before commercial use.
- Created **DrapixAI Integration Test**. Dev Dashboard explicitly lists type
  **Dev**, plan **Basic**, domain
  `drapixai-integration-test.myshopify.com`. Creation form said test plan features
  are free. Sample-data generation and feature previews were left off. No paid
  store upgrade, payment setup, customer records or garment uploads were added.
- Owner created **DrapixAI Virtual Try-On Dev**, app record **440553111553**
  in organization **243346209**. Overview readback shows zero install events.
  Version **setup-only** uses Shopify's default app home, embedded=true,
  use_legacy_install_flow=false, no scopes or callbacks. Its default webhook
  version is 2026-10; the application runtime remains pinned to 2026-07.
  The numeric app record is not the OAuth client ID. This shell is not a working
  DrapixAI installation or a reviewed app version.
- No client secret was revealed or copied. No app was installed, no distribution
  method selected and no listing submitted. A reviewed later CLI configuration
  must replace the setup shell before integration tests.

Evidence screenshots are ignored local artifacts:
`runtime/launch-evidence/task13-20261027/shopify-dev-store.jpg` and
`shopify-app-shell-prepared.jpg` in the same directory. They contain the store
listing/prepared form, not credential screens. Dev-store screenshot SHA-256:
`94c65009401f579796caa7d627f82fede18398bc0af9525ff53bfd77b26fe8c3`.

## Findings and fixes

| Finding | Affected files | Local remediation and evidence |
| --- | --- | --- |
| Link token replay across concurrent accounts could leave active keys | `apps/api/src/services/shopify.ts` | Reproduced **8 successful links from 8 requests** sharing one token across two Prisma clients/accounts. Token consumption, key creation/reuse and account linkage now share a transaction, installation lock and conditional token claim. Fresh ownership/expiry/status checks prevent stale snapshots and cross-owner key reassignment. Exactly one request succeeds; a real key-insert failure rolls back token consumption and permits retry. |
| Malformed OAuth state/cookie could bypass shape checks or throw | `apps/api/src/lib/shopify-auth.ts` | Reproduced acceptance of an extra signed-state segment. Require exactly two segments, canonical shop, nonce and integer expiry; reject duplicate scalar HMAC/proxy fields and oversized query/state. Malformed/duplicate cookies return no nonce. Positive crypto and negative regressions pass. |
| Shopify management accepted non-dashboard credentials behind the proxy | `apps/api/src/routes/shopify.ts` | Explicitly require a dashboard key. Real HTTP fixture rejects manual key and absent proxy token. |
| In-progress webhook acknowledged success; stale claims were not renewed | `apps/api/src/routes/shopify-webhooks.ts` | Separate processed/busy/conflicting/claimed states. Busy/conflicting replies return 409 with Retry-After; reclaim renews its timestamp and completion/failure updates are conditional on that claim. IDs are bounded and bound to shop/topic. Uninstall clears pending links, disables the key and records revocation. Real HTTP/SQL busy/stale/replay/uninstall checks pass. |
| Provider redirects and unbounded/repeating catalog reads | `apps/api/src/services/shopify.ts` | Credential-bearing fetches refuse redirects. JSON bodies cap at 4 MiB. Product/variant pagination checks cursors and page/item limits; catalog traversal checks elapsed time. Failed/incomplete reads do not authorize the archive step. Oversize/repeating-cursor/failure fixtures pass. These are bounded synchronous guards, not a background-job capacity qualification. |
| Shop redaction only deleted the current S3 key | `apps/api/src/services/shopify-redaction.ts` | Delegate to the existing version-aware eraser. Storage failures preserve references for retry. Real SQL plus synthetic S3 protocol responses verify two version-specific deletes, failure/retry, owning-shop cleanup and preservation of another tenant's private catalog. Existing eraser's 29 transport regressions pass. No live storage deletion was run. |

Redacted webhook receipts deliberately no longer retain the original shop
domain. Their processed ID/topic can still be acknowledged without repeating
deletion; this is not proof of cryptographic header binding after erasure.
Claim renewal does not fence every long-running external side effect. Sync,
redaction/uninstall races, crash reconciliation and replay with other event IDs
still require review and deployed tests. Garment cleanup also requires actual
bucket versioning, version-list/delete permission, drained/immutable writes and
GPU-cache deletion evidence; mocks do not prove those conditions.

## Owner-approved scope update

Official documentation requires `write_app_proxy` for app proxy configuration.
Automatic approval review initially rejected the proposed expansion. The owner
then explicitly approved the described Shopify-specific change: exactly
**`read_products,write_app_proxy`**. Local template, production example, default
scope set, validator, guide and privacy disclosure now agree. No customer/order
scope or product-writing scope was added. No live merchant grant occurred.
[Shopify app proxies](https://shopify.dev/docs/apps/build/online-store/app-proxies).

The validator also rejects a proxy URL on another host and a default path
incompatible with the current theme bootstrap. Positive template validation,
placeholder deployment refusal and ten negative variants pass. The Python 3.12
bundled runtime was used locally; CI selects Python 3.11 for standard TOML
support. The privacy disclosure distinguishes catalog scope, proxy metadata and
the customer identifier Shopify may add, which the handler does not store.

## Verification receipts

- Nine actual HTTP/SQL integration groups passed in
  `runtime/launch-evidence/merchant-1d5636abe9ed5aa4/report.json`, SHA-256
  `586e38454a39d2fb337ad5b1780611b913e8fee077e7afb77551fcb2dc7a62a1`.
  Includes linking race/rollback, OAuth, catalog/variant/category filtering,
  paused preparation, failure/pagination, webhook/uninstall, private-site
  verification/feed tenant ownership, and version-aware redaction retry.
- Aggregate receipt:
  `runtime/launch-evidence/task13-20261027/report.json`, SHA-256
  `2ade4d938850c7bc84d264887956ad09152e0c4e7ecc112f1a26bcf5bf7b31fc`.
  **14 passing commands**, 498 source/config hashes: API build, foundation,
  config refusal/template checks, launch contracts, eraser, storefront-token
  revocation, web type-check, onboarding, Standard profile, verifier syntax,
  workflow YAML, Gitleaks and whitespace. After adding signature-duplication
  assertions, only affected checks reran; unrelated hashes/logs were verified
  and retained. No new hosted CI or production web build is claimed.
- Owned digest-pinned PostgreSQL/Redis fixtures were removed. Final Docker
  inspection found no merchant-fixture containers. All outbound provider/feed
  and storage responses were synthetic; no Shopify API, SMTP, Neon, live S3 or
  AI service was called by the fixtures. Actual private-feed network defenses
  carry separate launch-boundary tests; the new feed integration uses an adapter.
- All 81 tracked AI files and the Standard profile remain unchanged. Profile
  SHA-256: `b732cd2b227a34a9bdfb65ff08cbacb3abd87846be589ba1a58e98199a012762`.
  Original 22 release-evidence definitions and frozen Task 12 receipt preserved.
- Failed attempts are retained: original race/state regression, Docker initially
  stopped, SQL parameter cast, fixture redirect parsing/expectation, expected
  group-count correction and local Python TOML/temp-access issues. These are
  distinguished from the final passing receipts. No policy/scanner bypass used.

## Required next work

1. App creation is confirmed. Link a separate development CLI configuration. Shopify
   documents migrating a dashboard-created app to CLI; inspect imported files
   before any overwrite/deploy. No automatic tunnel or public release.
   [Dashboard-to-CLI workflow](https://shopify.dev/docs/apps/build/cli-for-apps/migrate-from-dashboard).
2. **Qualify the local expiring-token implementation against Shopify.** The
   implementation and disposable SQL verification are recorded below. Apply the
   reviewed migration and explicit runtime permission on isolated staging,
   then verify actual acquisition, refresh rotation, expiry/revocation,
   reinstall and lost-response recovery. No Neon migration has been run. Newly
   created public apps have required expiring tokens since April 2026; the
   January 2027 deadline also covers older public apps. This is an open blocker,
   not a GPU-dependent task.
   [Shopify requirement](https://shopify.dev/changelog/posts/expiring-offline-access-tokens-required-for-all-public-apps-as-of-january-1-2027).
3. Qualify the new embedded home and explicit external account-link experience
   against actual App Bridge/browser behavior and current App Store requirements.
   Local ID-token, owner and browser-adapter tests pass; full embedded UX and
   provider review remain open. See the latest phase linked above.
4. Use Shopify App Pricing/Billing for paid App Store app charges unless Shopify
   explicitly grants an exception. Direct/private-site Razorpay preparation is
   separate. Subscription lifecycle, tenant entitlements and double-charge
   prevention between channels require provider tests.
   [App Store requirements](https://shopify.dev/docs/apps/launch/shopify-app-store/app-store-requirements).
5. Bind approved scopes, stable API version, mandatory webhook topics and app
   proxy to the actual development app. Verify complete/declined grants,
   install/reinstall and real webhook raw signatures, duplicates, failures,
   uninstall/redaction and recovery. No customer/order API access is needed for
   garment catalog sync.
6. Deploy the reviewed CPU staging artifact with isolated secrets, private
   operator access and an explicitly approved Shopify-reachable callback design.
   The agreed workstation remains the staging target; this task did not create
   an alternative paid host or expose the laptop.
7. On the Dev store, use rights-cleared synthetic garment products to verify
   actual product/variant paging/update/delete, image ingestion, theme extension
   installation/Theme Editor save, SDK token renewal/domain isolation, privacy
   and accessibility. A live private-site feed/widget needs analogous evidence.
   Dev-store creation does not prove the widget is installed.
8. Keep preparation/inference intake off until the GPU is available and reviewed.
   Product sync may queue work; actual cache preparation, Standard SDK/direct
   parity, visual realism, 0.95 thresholds, four-request concurrency and pilot
   evidence remain separate gates. Current API `2026-07` stays pinned pending a
   tested upgrade; the setup-shell form's default version is not qualification.

Task 13 remains active. No production merchant has been connected or charged.

## Expiring-token implementation and second verification phase

`apps/api/src/services/shopify-tokens.ts` requests `expiring=1` during code
exchange, requires both supplied lifetimes and exactly the two approved scopes,
encrypts access and refresh credentials, and refreshes before access expiry.
Acquisition and refresh share a database-backed per-shop lease across replicas;
network calls run outside SQL transactions. A guarded transaction stores both
rotated credentials together. Provider/transient failures do not overwrite the
committed pair. Authorization rejection, expired refresh credentials and legacy
records without refresh/expiry require reauthorization; their credentials and
parent storefront key are cleared/revoked. Disconnect, uninstall and completed
redaction invalidate the lease so a late response cannot restore those tokens.

The additive migration `20261027130000_shopify_expiring_tokens` adds three
nullable installation fields and `ShopifyTokenLease`. It fabricates no expiry
for existing credentials. Prisma client generation and API type-check pass.
The actual installed Prisma CLI applied all **13 migrations** in an owned local
PostgreSQL database; five history/preflight groups passed. This does not update
the existing Neon staging branch, which was previously verified at 12 migrations.
Its future-table grants deliberately fail closed: the runtime needs an explicit,
reviewed SELECT/INSERT/UPDATE/DELETE grant on `ShopifyTokenLease` after migration,
plus deployment of the matching generated client. No live grants changed.

The real HTTP/PostgreSQL/Redis fixture now passes **16 groups**, including seven
token groups: response validation/encryption, cached access and eight concurrent
renewals across replicas, rotated-token reuse, transient/invalid-response
preservation, a real SQL-trigger commit failure and retry, expired/stale leases,
reauthorization, and signed uninstall during a held refresh. Recovery using the
previous committed refresh token is simulated in this fixture; it does not
prove Shopify's actual replay/recovery behavior. Provider behavior follows the
[official access-token contract](https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens).

Second-phase evidence is separate from the frozen first-pass receipt:
`runtime/launch-evidence/task13-tokens-20261027/report.json`.
Runtime receipt: `runtime/launch-evidence/merchant-5558712851c44053/report.json`.
Migration receipt: `runtime/launch-evidence/migration-preflight-1d0e40e3232c75c0/report.json`.
Owned fixtures were removed. App-creation screenshot:
`runtime/launch-evidence/task13-tokens-20261027/shopify-app-created.jpg`.

Remaining limitations: no live token/merchant grant, embedded session-token
experience, Shopify billing, actual catalog/theme/private-site SDK acceptance or
deployed callback. A 90-second lease bounds failures and fences local commits;
process suspension/provider delays still need operational recovery qualification.
Catalog writes versus uninstall/redaction are not comprehensively fenced by the
token lease. An acquisition that succeeds at Shopify but fails before local
commit needs reauthorization/reconciliation; local fixtures cannot promise
recovery of a consumed authorization code. Encryption-key rotation, backup
retention of encrypted credentials and provider revocation drills also remain.
No dependency, model, worker or Standard profile changes accompany this phase.
