# DrapixAI Public API v1

Merchants can enable an authenticator app in **Settings → Two-factor authentication**. Save the six recovery codes in a password manager. Each recovery code works once. After enrollment, sign in with your DrapixAI password and a fresh authenticator or recovery code. Changing the authenticator signs out existing dashboard sessions.

In **Settings → Server API key**, create, rotate or revoke the server credential. When two-factor authentication is enabled these actions require a fresh code. Generate an RSA-3072 or RSA-4096 key pair on the integrating server. Paste its PEM public key into Settings. Creation and rotation return a base64 ciphertext encrypted with RSA-OAEP and SHA-256. Follow the OpenSSL commands in Settings to decrypt the credential on that server and import it into its secret store. The private key belongs on that server throughout. Give the browser only the scoped shopper token. Revoking or rotating the server key also invalidates its outstanding public API access tokens.

The public REST API and storefront SDK use the same Standard stock FASHN v1.5 try-on handler. API versioning changes the integration contract, not the generation model, preprocessing, garment cache, or quality gate.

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

Exchange the server key:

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

```bash
curl -X POST https://api.drapixai.com/v1/tryons \
  -H "Authorization: Bearer $DRAPIXAI_ACCESS_TOKEN" \
  -H "Idempotency-Key: 1f564712-2b77-4a1f-9953-93374977bb16" \
  -F "person_image=@person.jpg" \
  -F "productId=SH-1042" \
  -F "garment_type=upper" \
  -F "quality=standard" \
  -F "shopper_consent=true" \
  -F "privacy_policy_version=2026-10-18" \
  --output result.png
```

Successful responses contain PNG bytes and the same `x-drapixai-*` quality and latency headers returned to the storefront SDK. `x-drapixai-media-retention: transient-only` and `x-drapixai-training-use: none` make the privacy contract machine-readable. Auto-rejected results return HTTP 422 and are not suitable for shopper display.

## API usage pricing

The storefront SDK and REST API share one account quota for each subscription billing period. All public plans use the same Standard generation pipeline.

<!-- product-catalog:start -->
Starter and Growth require a recurring card mandate or, for eligible INR payments, UPI AutoPay. The one-time trial invoice is ₹1 or US$1 for 10 days. The selected monthly plan renews after day 10 unless canceled before renewal. Trial enrollment is currently closed. Eligible merchants can review the Razorpay Test Mode offer under **Subscription** in a configured billing sandbox.

| Plan | Price | Included successful try-ons |
| --- | --- | ---: |
| Trial | ₹1 or US$1 for 10 days | 120 |
| Starter | ₹2,999 or US$39 per month | 500 |
| Growth | ₹5,999 or US$79 per month | 2,000 |
| Pay-as-you-go API | ₹8 per successful REST try-on, billed monthly in INR | Metered, no subscription or base fee |
| Enterprise | Custom | By agreement |

Standard previews support approved tops. Selected bottoms require private beta access and individual approval. Dresses and other one-piece garments are in development. Beta categories requiring extra review include short kurti, hoodie, sweatshirt. Unsupported product types include outerwear, long kurta, sari, complex layered outfits.
<!-- product-catalog:end -->

One unit is consumed only when `POST /v1/tryons` produces its first successful, publishable HTTP 200 result. The following do not consume another unit:

- HTTP 422 results rejected by the quality gate
- validation, authentication, rate-limit, or upstream generation failures
- a duplicate idempotency key after an already-counted result
- token exchange, usage reads, webhook operations, and OpenAPI access

Monthly plans cover approved upper-body garments and use a hard quota aligned to the subscription billing period, with no automatic overage billing at launch. Trial access requires a recorded expiry. When quota is exhausted, try-on creation returns HTTP 429. Use `GET /v1/usage` to read current usage, quota, remaining capacity, `period_start`, and `period_end`.

### Monthly billing for third-party apps

An eligible verified account opts in under **Subscription**. API keys belonging to that account share one bill. Each first publishable result adds the published unit price to the month in which the result settles. Failed and quality-rejected requests cost ₹0. Calls authenticated through the storefront cannot spend on this plan.

The billing period starts at midnight on the 1st in Asia/Kolkata. The merchant dashboard shows current usage, the running INR total and issued bills with the customer ID and a unique bill number. Zero usage generates no bill. A bill can be paid individually in a configured Razorpay sandbox. There is no recurring debit. Use the [monthly calculator](https://drapixai.com/pricing#calculator) to estimate a bill.

For metered accounts, `GET /v1/usage` returns `billing_mode: "monthly_metered"`, `currency: "INR"`, the current rate in paise as `unit_amount_minor`, and `accrued_amount_minor`. The `quota` and `remaining` fields are null. Duplicate requests use the existing 24-hour idempotency policy below.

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
