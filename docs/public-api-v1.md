# DrapixAI Public API v1

Merchants can enable an authenticator app in **Settings → Two-factor authentication**. Save the six recovery codes in a password manager. Each recovery code works once. After enrollment, sign in with your DrapixAI password and a fresh authenticator or recovery code. Changing the authenticator signs out existing dashboard sessions.

In **Settings → Server API key**, create, rotate or revoke the server credential. When two-factor authentication is enabled these actions require a fresh code. Generate an RSA-3072 or RSA-4096 key pair on the integrating server. Paste its PEM public key into Settings. Creation and rotation return a base64 ciphertext encrypted with RSA-OAEP and SHA-256. Follow the OpenSSL commands in Settings to decrypt the credential on that server and import it into its secret store. The private key belongs on that server throughout. Give the browser only the scoped shopper token. Revoking or rotating the server key also invalidates its outstanding public API access tokens.

The public REST API and storefront SDK use the same Standard stock FASHN v1.5 try-on handler. API versioning changes the integration contract, not the generation model, preprocessing, garment cache, or quality gate.

## Prepare products in your workspace

Enter the product name and store ID or SKU, choose the garment and product types, then upload one photo. Keep the page open for up to a minute. When the photo is approved, Onboarding matches it to that SKU automatically. If it takes longer, refresh progress and check the match.

[Shopify setup](shopify-launch.md#from-shopify-to-storefront-try-on) imports eligible tops, bottoms and one-pieces. Shopify bottoms and one-pieces have `status: catalog_only` and no photo URL. Only eligible tops can enter preparation. The guide requests up to five queued tops when available and none are ready. Syncing and caching use no try-on credits. Check the product match and approve the preview before publishing.

CSV uploads accept `upper`, `lower` and `one-piece` in `garmentType`. See [supported garments and exclusions](brand_launch_package.md#supported-garments). The public try-on endpoint still requires a ready photo, a confirmed product match and an approved preview category.

## Security boundary

- Permanent server keys stay on the brand backend.
- `POST /v1/tokens` exchanges a server key for a 15-minute access token.
- Access tokens contain explicit scopes and at most 50 product IDs.
- Every try-on product must already have a confirmed, DrapixAI-Ready garment mapping.
- Live and sandbox are separate deployments with separate PostgreSQL, Redis, object storage, secrets, and keys.
- `DRAPIXAI_API_ENVIRONMENT` must be explicitly set to `live` or `sandbox` in production.
- Production never accepts a sandbox access token.
- Try-on creation requires a 16-128 character `Idempotency-Key`.
- Idempotency records are tenant-scoped and retained for 24 hours.
- Shopper consent and the current privacy-policy version are required on every try-on.
- Person photos and generated previews are transient-only, excluded from logs, and never used for model training.
- Results and metadata are always queried with the authenticated tenant ID.
- Webhook endpoints require HTTPS, reject local/private literal addresses, and are revalidated with DNS pinning during delivery.
- Webhooks use AES-256-GCM encrypted secrets and HMAC-SHA256 signatures.

## Authentication

Use the API origin assigned to your approved environment. The examples use the planned public origin for illustration. Exchange the server key on your backend.

```bash
curl -X POST https://api.drapixai.com/v1/tokens \
  -H "Authorization: Bearer $DRAPIXAI_SERVER_KEY" \
  -H "Content-Type: application/json" \
  -d '{"scopes":["api:tryon"],"product_ids":["SH-1042"]}'
```

The server key requires `api:token:issue`. Requested scopes must also exist on that key. Supported access-token scopes are:

- `api:tryon`
- `api:usage`
- `api:webhooks`

## Standard try-on

Obtain an adult declaration and explicit photo permission first. Use a private temporary file for `PRIVATE_RESPONSE_HEADERS`. Never log it. After full receipt, read the lowercase hexadecimal nonce in `x-drapixai-delivery-nonce` and the numeric `x-drapixai-tryon-result-id`. Hash the exact returned bytes with SHA-256 to lowercase hex, then SHA-256 the UTF-8 string `nonce:hexHash` to lowercase hex. Within five minutes post JSON `{"proof":"<digest>"}` with the same scoped bearer credential to `/v1/tryons/{id}/confirm`. HTTP 204 confirms settlement, including repeat acknowledgements. Retry only the proof on transient errors. Delete the temporary headers even on failure. A completed webhook records generation only. The browser SDK handles the equivalent `/sdk/delivery` exchange after successful image decoding.

```bash
curl -X POST https://api.drapixai.com/v1/tryons \
  -H "Authorization: Bearer $DRAPIXAI_ACCESS_TOKEN" \
  -H "Idempotency-Key: ${REQUEST_ID:?Set a unique ID per logical request}" \
  -F "person_image=@person.jpg" \
  -F "productId=SH-1042" \
  -F "garment_type=upper" \
  -F "quality=standard" \
  -H "X-DrapixAI-Eligibility: adult" \
  -F "shopper_consent=true" \
  -F "privacy_policy_version=2026-10-18" \
  --dump-header "$PRIVATE_RESPONSE_HEADERS" --output result.png
```

Successful responses contain PNG bytes and the same `x-drapixai-*` quality and latency headers returned to the storefront SDK. `x-drapixai-media-retention: transient-only` and `x-drapixai-training-use: none` make the privacy contract machine-readable. Auto-rejected results return HTTP 422 and are not suitable for shopper display.

## API usage pricing

The storefront SDK and subscription REST API share the merchant’s allowance. Independent developer keys have separate funding rules. The current test path uses Standard. Public access and HD pricing are pending approval.

<!-- product-catalog:start -->
### Planned offers · enrollment closed

The first 5 invited brands get 14 days and up to 120 confirmed try-ons each, free of charge. Your team tests first, then invites shoppers. Pilot invitations last 72 hours. The free pilot has no automatic conversion.

At public launch, the 10-day trial will include up to 50 Standard try-ons for ₹10 in India or US$1 equivalent elsewhere. The merchant selects a paid plan and authorizes AutoPay at checkout. Send the amount and conversion date 48 hours before charging. Hitting the allowance early pauses try-ons until a voluntary upgrade or scheduled conversion.

One subscription covers one quality at a time. Changes apply at renewal. Manual top-ups start at 80 credits and last 90 days from purchase while subscribed. Each confirmed Standard delivery costs 1 top-up credit and HD costs 2.

Developer accounts require two-factor authentication before the first production key. Up to 10 active keys can each have a tax-inclusive spending limit. Prepaid keys share a wallet with manual funding from ₹1,000 in India or US$10 internationally. Postpaid keys require active AutoPay.

We’re testing tops, bottoms and one-piece outfits separately in Standard and HD. Only approved combinations will open to shoppers. Not supported in this version: Sarees, dupattas, shawls, and other draped or multi-wrap garments (as well as complex multi-layer outfits and outerwear).

### Closed sandbox and earlier agreements

Use these values only for the existing test configuration and reconciliation. Preserve each signed agreement. The older trial requires a recurring card mandate or eligible INR UPI AutoPay. Trial enrollment is currently closed.

| Sandbox plan | Price | Included confirmed deliveries |
| --- | --- | ---: |
| Trial | ₹1 or US$1 for 10 days | 120 |
| Starter | ₹2,999 or US$39 per month | 500 |
| Growth | ₹5,999 or US$79 per month | 2,000 |
| Pay-as-you-go API | ₹8 per confirmed REST delivery, billed monthly in INR | Metered, no subscription or base fee |
| Enterprise | Custom | By agreement |

You can add Tops, Bottoms, Full Body / One-Pieces to your catalog. Standard previews support approved tops. Bottoms and one-pieces are catalog only for shoppers. Private tests won’t turn on the try-on button in your store. Items that need extra review include short kurti, hoodie, sweatshirt. Long kurtas are excluded. Not supported in this version: Sarees, dupattas, shawls, and other draped or multi-wrap garments (as well as complex multi-layer outfits and outerwear).
<!-- product-catalog:end -->

One unit is consumed on the first valid delivery confirmation for a successful, publishable result. The following do not consume another unit:

- HTTP 422 results rejected by the quality gate
- validation, authentication, rate-limit, or upstream generation failures
- a duplicate idempotency key after an already-counted result
- token exchange, usage reads, webhook operations, and OpenAPI access

Monthly plans cover approved upper-body garments and use a hard quota aligned to the subscription billing period, with no automatic overage billing at launch. Trial access requires a recorded expiry. When quota is exhausted, try-on creation returns HTTP 429. Use `GET /v1/usage` to read current usage, quota, remaining capacity, `period_start`, and `period_end`.

### Shopper eligibility

Collect an explicit adult declaration and photo permission before submitting a request. Set `X-DrapixAI-Eligibility: adult` only for that request. The declaration is self-reported. It cannot verify age or guardian authority. Do not upload images of minors. No parental approval flow is enabled in this release. Leave other shopping features available when permission is declined.

### Private queue and developer controls

If the API returns HTTP 403 with `TRYON_AUTHORIZATION_CHANGED`, the queued request stopped before generation. It incurs no usage charge. Check the key, spending limit, two-factor authentication and funding status before starting a new request. Do not retry this error automatically. A budget reduction or revocation cannot recall work already dispatched.

These changes need the December 17 schema and matching API and SDK versions. The optional FIFO queue is disabled by default. Where enabled, call `POST /v1/queue` with the scoped bearer credential and JSON containing `productId` and `queueNonce`. Generate 32 random bytes as 64 lowercase hexadecimal characters for each job. Keep them private. Poll with the same pair every three seconds while connected. On `ready: true`, include the same `queueNonce` in the try-on multipart form. Recheck the response for capacity contention. A stale poll loses active priority after 20 seconds. The original position is recoverable for five minutes from the most recent successful heartbeat. A wait estimate uses configured service time and capacity. A ready response is advisory. The final Redis acquisition decides admission.

To withdraw a pending request, repeat the queue POST with the original product and nonce plus `"cancel": true`. HTTP 204 acknowledges cancellation even on retry. A late poll for a consumed or cancelled ticket receives 410 during the five-minute replay window. Stop polling and use a fresh nonce for any new request. Cancellation here releases a pending place only. It cannot reverse a confirmed delivery.

For a funded Standard developer key, `GET /v1/usage` returns the key’s funding mode, quality, monthly limit, committed spend, in-flight holds and remaining budget in INR minor units. The dashboard endpoints under `/analytics/developer-keys` require a dashboard session through the authenticated proxy. Use `create`, `limit` or `revoke` with a fresh authenticator or recovery code. The server requires an RSA public key for creation. The account shares prepaid funds and a postpaid credit ceiling. Postpaid admission checks the current mandate and prior bills. No client may grant itself a deposit, mandate, approved limit or purchased credit pack.

### Monthly billing for third-party apps

The historical monthly sandbox uses **Subscription** to opt in. Postpaid API keys belonging to that account share one bill. Prepaid usage never enters that invoice. The first valid delivery confirmation adds the applicable rate to the settlement month. Failed and quality-rejected requests cost ₹0. Calls authenticated through the storefront cannot spend on this plan.

The billing period starts at midnight on the 1st in Asia/Kolkata. The merchant dashboard shows current usage, the running INR total and issued bills with the customer ID and a unique bill number. Zero usage generates no bill. A bill can be paid individually in a configured Razorpay sandbox. There is no recurring debit. Use the calculator at `/pricing#calculator` on the main app to estimate a bill. The public prelaunch site hosts the waitlist.

For the legacy monthly billing fixture, `GET /v1/usage` returns `billing_mode: "monthly_metered"`, `currency: "INR"`, the current rate in paise as `unit_amount_minor`, and `accrued_amount_minor`. The `quota` and `remaining` fields are null. Duplicate requests use the existing 24-hour idempotency policy below.

## Idempotency

Generate a new idempotency key for each logical try-on. Concurrent duplicates return HTTP 409 with `Retry-After`. After the first response completes, DrapixAI keeps the metadata idempotency record but does not retain the shopper preview bytes. A later replay therefore returns `IDEMPOTENT_RESPONSE_NOT_RETAINED` instead of silently generating and charging for a second result. Clients must save the original successful response locally when they need it.

Never reuse a key for a different person image or product.

## Signed webhooks

Supported events:

- `tryon.completed`
- `tryon.rejected`

The endpoint secret is returned only at creation. DrapixAI sends:

- `DrapixAI-Event-Id`
- `DrapixAI-Event-Type`
- `DrapixAI-Timestamp`
- `DrapixAI-Signature: v1=<hex digest>`

Verify the signature over:

```text
<timestamp>.<event-id>.<raw-request-body>
```

Reject timestamps older than five minutes and persist event IDs to prevent replay. Delivery retries use bounded exponential delays and stop after six attempts.

## OpenAPI

The machine-readable contract is available from:

```text
GET /v1/openapi.json
```

Deployment evidence must verify the sandbox and live endpoints independently before the REST API is advertised as generally available.

Webhook endpoint listings return up to 50 endpoints per request. Pass the returned `next_cursor` as the next request's `cursor` query parameter until it is null.
