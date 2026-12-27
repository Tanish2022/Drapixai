# DrapixAI system architecture

DrapixAI connects a merchant’s catalog, a shopper’s browser and a private GPU workstation. The merchant links a ready garment to a product. The shopper opens try-on on the store and supplies a photo. DrapixAI checks access and allowance, generates a preview, and decides whether to show it. Buying the garment stays with the merchant’s store. DrapixAI’s own billing covers the merchant’s service subscription.

The deployment profiles below reflect the **30 November 2026** review. The delivery sequence was checked against the local code on **19 December 2026**. The optional queue and developer funding controls require matching deployments and migrations. See the [release checklist](launch-remaining.md) for outstanding verification. The [product guide](public-api-v1.md#api-usage-pricing) separates closed sandbox offers from launch plans.

## 1. Who connects to what

```mermaid
flowchart TD
    Shopper["Shopper on the merchant site"] -->|Opens try-on| Widget["DrapixAI storefront widget"]
    Staff["Merchant or DrapixAI operator"] -->|Signs in| Web["Next.js website and dashboards"]
    Widget -->|Product token and photo| API["DrapixAI product API"]
    Web -->|Authenticated account and admin requests| API
    Merchant["Merchant backend"] -->|Scoped public API requests| API
    API -->|Accounts, products, usage and decisions| DB[(PostgreSQL)]
    API -->|Limits and capacity leases| EdgeRedis[(API Redis)]
    API -->|Catalog assets| Storage["Object storage"]
    API -->|Private authenticated inference request| GPU["Python AI service and GPU worker"]
```

The **product API** is where storefront and account requests meet. It decides who can request a preview and whether the result counts toward the merchant’s plan. The **AI service** owns image processing and returns the preview with quality signals. The browser receives the result through the product API. This is also how a shopper in another country uses the service in the public design. Their device needs HTTPS access to the store and DrapixAI’s public endpoints. The connection to the workstation belongs to the API. [API server](../apps/api/src/server.ts) · [Browser SDK](../apps/web/public/sdk.js) · [Private production network](private-production-network.md)

| Entry point | How the connection works |
| --- | --- |
| Merchant dashboard and operator console | Next.js keeps the browser session in a sealed HTTP-only cookie and forwards permitted requests to Express. The admin path requires an authorized operator with MFA. Support can look up the merchant’s permanent customer ID to read their plan and validity. [Merchant session](../apps/web/app/api/dashboard/session/route.ts) · [Operator session](../apps/web/app/api/admin/session/route.ts) · [Admin lookup](../apps/api/src/routes/admin.ts) |
| Merchant website with the SDK | The merchant’s backend keeps its server key and calls `POST /sdk/storefront-token`. The browser receives a short-lived product token and calls `POST /sdk/tryon`. The installer helps wire the widget and token endpoint into the merchant’s project. [Integration examples](../apps/web/app/lib/storefront-install-snippets.ts) · [Installer](../packages/storefront-installer/cli.mjs) · [SDK routes](../apps/api/src/routes/sdk.ts) |
| Shopify product page | The theme block calls the store’s `/apps/drapixai` proxy. Shopify forwards a signed request. DrapixAI verifies the store and product, returns widget configuration and a token, and the widget uses the same SDK try-on route. [Theme script](../apps/shopify/extensions/drapixai-tryon/assets/drapixai-theme.js) · [Shopify proxy handler](../apps/api/src/routes/shopify-storefront.ts) |
| Direct merchant API | The backend exchanges its server key at `POST /v1/tokens`, then calls `POST /v1/tryons` with a scoped token and an idempotency key. The public router checks permissions and repeat submissions before handing the request to the same try-on handler as the widget. [Public router](../apps/api/src/routes/v1.ts) · [Public API contract](public-api-v1.md) |

## 2. How a product becomes a preview

**Before the shopper arrives**, the merchant can save tops, bottoms and one-piece products. Catalog membership does not grant preview or publishing rights. Onboarding checks one direct upload for up to a minute and confirms the exact product and photo only when both match and the photo is ready and cached. Bulk uploads need manual matching.

[Shopify setup](shopify-launch.md#from-shopify-to-storefront-try-on) syncs all three eligible families. Bottoms and one-pieces stay catalog only, without image URLs or preparation jobs. With preparation available and no ready tops, the guide requests up to five queued tops. Sync and cache preparation use no try-on credits. An operator reviews pending photos. Store ownership, merchant approval and release approval are separate checks. See the [garment list and exclusions](brand_launch_package.md#supported-garments). [Catalog jobs](../apps/api/src/services/shopify-preparation-jobs.ts) · [Operator review](../apps/api/src/routes/admin.ts) · [Product matching](../apps/api/src/lib/catalog-matching.ts) · [Onboarding checklist](../apps/web/app/lib/merchant-onboarding.ts)

**When the shopper presses Try on**, the browser waits for one HTTP response while the AI service uses a queue internally. The diagram follows a Standard request for a ready product.

```mermaid
sequenceDiagram
    participant S as Storefront
    participant A as Product API
    participant D as PostgreSQL
    participant I as Private AI service
    participant W as GPU worker
    S->>A: Send product token, photo and consent
    A->>A: Check consent and approved product access
    A->>D: Reserve one unit of merchant quota
    A->>A: Acquire a capacity lease in API Redis
    A->>I: Submit request to /ai/tryon/base64
    I->>W: Enqueue input file references via GPU Redis
    W->>W: Load images, run model, score output
    W-->>I: Publish output reference and scores via GPU Redis
    I-->>A: Return image bytes and quality signals
    alt Preview passes
        A->>D: Save metadata and hold quota pending delivery
        A-->>S: Return preview, result ID and delivery nonce
        alt Client confirms within five minutes
            S->>A: Send proof after receiving the preview
            A->>D: Verify account, key, product and proof, commit usage once
            A-->>S: HTTP 204 including a valid repeat confirmation
        else No confirmation by deadline
            A->>D: Release expired delivery hold during cleanup and record a miss
        end
    else Quality gate rejects preview
        A->>D: Record rejection and release reserved quota
        A-->>S: Return HTTP 422
    end
```

Two exceptions matter in support. **If the connection drops after dispatch**, the worker may still be rendering. The reservation can remain pending until the outcome is reconciled. **The public website demo** has a separate route and demo allowance. It settles a receipt after quality and image validation. A demo request does not use a merchant’s subscription. [Try-on dispatch](../apps/api/src/lib/tryon-dispatch.ts) · [Quota lifecycle](quota-reservations.md) · [Public demo](../apps/api/src/routes/public.ts) · [Demo settlement](../apps/api/src/lib/public-demo-result.ts)

## 3. What each component owns

| Component | Responsibility and data |
| --- | --- |
| PostgreSQL via Prisma | The durable record of merchants, customer IDs, catalog mappings, entitlements, usage reservations, result metadata, provider event IDs and security audits. The API writes these records. Private CPU staging uses a restricted Neon runtime role. [Schema](../apps/api/prisma/schema.prisma) · [Staging database permissions](../deploy/staging/neon-runtime-grants.sql) |
| API Redis | Handles short-lived coordination such as rate limits and GPU capacity leases across API processes. The durable record of a merchant’s quota reservation lives in PostgreSQL. [Concurrency leases](../apps/api/src/lib/tryon-concurrency.ts) · [Quota reservations](../apps/api/src/lib/quota-reservations.ts) |
| GPU Redis, temporary files and worker | Python queues job and file references in its own Redis instance in the split deployment. The AI service writes temporary inputs, the worker reads them and writes the result, and the AI service reads the result. Cleanup removes temporary files, including expired leftovers. The normal try-on record stores metadata about the result. Shopper photos and preview bytes are transient and excluded from training. [Queue and result handling](../drapixai_ai/services/tryon_service.py) · [Worker](../drapixai_ai/worker/gpu_worker.py) · [Temporary files](../drapixai_ai/services/transient_spool.py) · [Privacy contract](public-api-v1.md) |
| Catalog storage and model files | The API uses object storage for merchant assets. CPU staging uses a restricted S3 identity. The GPU service has a reusable garment cache, and the workstation profile mounts model files read-only. The cache and weights have a longer lifetime than a shopper’s request. [API storage](../apps/api/src/lib/storage.ts) · [Garment cache](../drapixai_ai/services/garment_cache.py) · [Workstation cache mounts](../deploy/staging/docker-compose.workstation-cache.yml) |
| Billing | New checkout uses Razorpay in INR or USD. Signed events and provider reads reconcile invoices and payments. The retired Stripe checkout returns 503. Historical account servicing and reconciliation remain available. [Razorpay events](../apps/api/src/routes/razorpay.ts) |
| Email and merchant callbacks | Outbound email uses SMTP. Signed Resend events update delivery and suppression records. Merchants using the direct `/v1/tryons` API can subscribe to signed completion or rejection events at their own endpoints. The API schedules delivery retries. [Email delivery](../apps/api/src/services/emailer.ts) · [Resend events](../apps/api/src/routes/email-webhooks.ts) · [Public API completion](../apps/api/src/lib/public-tryon-completion.ts) · [Callback delivery](../apps/api/src/services/webhooks.ts) |

### Founder registration and developer funding

The [founder registration step](../apps/api/src/lib/founders.ts) runs after email and store verification. Both `DRAPIXAI_PUBLIC_REGISTRATION_ENABLED` and `DRAPIXAI_FOUNDER_REGISTRATION_ENABLED` default to off. A trusted eligibility import must bind a verified account to its historical rank, canonical store hash from `trialIdentities` and actual invitation time. The API role can only read invitations. Waitlist signup reserves nothing.

The authenticated dashboard posts the selected plan to `/billing/razorpay/founders/register` within 72 hours. The API locks inventory, claims every verified alias and returns the same slot on retry. Ranks 1–20 keep 25%. Later replacements receive 20% Standard or 15% HD when released. Checkout requires a separate, verified monthly plan such as `DRAPIXAI_RAZORPAY_FOUNDER_PLAN_STARTER_INR_STANDARD_25`. The discount covers twelve monthly charges from the first recurring start. A missing plan suppresses checkout. Cancellation permanently consumes the slot. A late payment at or beyond 72 hours after the due date requires provider reconciliation and cannot extend discounted access.

Developers can enroll at `/billing/metered/enroll` without a store. The account retains one currency and the accepted tax-inclusive unit price. INR uses the catalog. USD enrollment requires an approved price in cents via `DRAPIXAI_METERED_USD_UNIT_MINOR`. Each currency needs four approved gross postpaid ceilings in `DRAPIXAI_POSTPAID_CEILINGS_INR_MINOR` or `DRAPIXAI_POSTPAID_CEILINGS_USD_MINOR`, separated by commas. These cover zero, one, three and six fully paid cycles. The account approval and each key budget still apply. Missing or malformed schedules block postpaid spend.

The [sandbox funding worker](../apps/api/src/scripts/reconcile-sandbox-funding.ts) accepts signed statements through stdin under a [separate database role](../deploy/staging/funding-grants.sql). A deposit includes `provider=razorpay`, `mode=test`, the configured `accountId`, payment ID in `sourceRef`, currency and gross minor units. A fresh payment read must confirm capture, no refund, no invoice, matching amount and currency, and the account customer ID in `notes.drapixai_wallet_customer`. Minimum deposits are ₹1,000 or US$10. All prepaid keys share the non-expiring balance. A change of funding method requires a new MFA-authorized key.

## 4. Where it runs

### Offline DRAP-VTON evaluation

Standard and HD use separate fresh Linux processes with the [offline dependencies](../drapixai_ai/requirements.drap-vton.txt) and their reviewed local wheels. The [V3 package identity](../drapixai_ai/services/fashn_package.py) includes the quality-specific wheel version, export inventory, both DWPose files and the version 1 `drap_vton` support manifest. V2 receipts and caches cannot be reused.

Provide a separate read-only support directory containing exactly these files.

- `garment-preprocessing/u2net.onnx`
- `output-safety/feature_extractor/preprocessor_config.json`
- `output-safety/safety_checker/config.json`
- `output-safety/safety_checker/model.fp16.safetensors`

Keep the stock six-file support directory separate. Extra files, including a parser directory, fail verification. For lower-body validation use `OfflineDrapEngine.lower_body_pose_estimator()` to share the verified wheel's CPU sessions. The stock service still requires its own parser and model checks. The offline adapter issues non-billable receipts only. Commercial approval and the public quality gates remain pending.

#### Offline CPU overlap experiment

`DrapixAITryOnPipeline.offline_drap(engine, assets)` uses the verified engine in a single private process. In the offline evaluator, CPU overlap is on by default. One CPU worker prepares the next request while the GPU renders one image and a second CPU worker screens and encodes the previous image. Set `DRAPIXAI_DRAP_CPU_OVERLAP=0` before creating the pipeline to return to serial execution. Unset it or set it to `1` to restore overlap. Leave the flag unset on HTTP servers, which never run this evaluator and refuse an explicit `1`. The scheduler never publishes output, issues billable receipts or writes images to the spool.

Use the [six-request benchmark](../drapixai_ai/scripts/benchmark_drap_overlap.py) with a clean LF checkout, the reviewed Linux environment and no other GPU users. Set `DRAPIXAI_ENV=offline-evaluation`, `NODE_ENV=test` and `DRAPIXAI_TRYON_INTAKE_ENABLED=0`. Run a fresh process for each quality, passing the matching export and four-file support directory.

```sh
python -I -B drapixai_ai/scripts/benchmark_drap_overlap.py --tier standard --export "$STANDARD_EXPORT" --assets "$SUPPORT" --demo apps/web/app/demo/examples
python -I -B drapixai_ai/scripts/benchmark_drap_overlap.py --tier hd --export "$HD_EXPORT" --assets "$SUPPORT" --demo apps/web/app/demo/examples
```

The evaluator requires an idle RTX PRO 6000 below 70 °C and stops admitting work if another compute process appears, telemetry fails or the temperature reaches 80 °C. Each quality uses six seeds on the approved green-shirt demo. Compare the warmed serial and overlapped end-to-end runs, which both include CPU screening, PNG encoding and the verification sink. The original adapter provides an independent pixel reference. Compare decoded RGB with lossless PNG because XMP identifiers vary and WebP quality 90 is lossy. Require zero pixel differences, correct tenant routing and a definite safety pass on every request. This experiment does not qualify the model or authorize rollout.

### Private staging decision

The target is to host the website and merchant API on separate Oracle VMs. Keep account, billing and dashboard access independent of the GPU workstation and the deployment laptop. A tester may use Bastion to reach private staging.

| Component | Target location | If the workstation is offline |
| --- | --- | --- |
| Next.js website, sign-in, 2FA, dashboard and admin UI | Private Oracle E2.1.Micro web VM | Continue serving authorized users |
| Express API, API Redis, usage accounting and scheduled application jobs | Separate private Oracle A1.Flex backend VM | Continue serving account, catalog and billing data |
| Merchant records, product metadata, billing and account security | Staging Neon | Remain accessible to the Oracle API |
| Private inference, try-on cache and merchant garment photos | GPU workstation, pending a separate private storage integration | Report generation and photo operations unavailable. Keep metadata readable. Do not charge credits or claim to have saved a photo. |

**Transition status, 21 December 2026.** The [private store2 release](launch-remaining.md#private-oracle-merchant-signup) runs on the Oracle website and Arm API VMs with an isolated Neon database at migration 28. The original staging database remains at 27 migrations and has separate authentication and audit continuity requirements. Leave the legacy Windows relay disconnected and the workstation out of the [cutover](launch-remaining.md#oracle-staging-cutover). The planned garment storage boundary does not change shopper photo retention rules or authorize moving any files.

Store setup saves a pending domain on the merchant record. New dashboard sessions inherit that domain when rotating keys. Only the ownership check can mark a pending domain verified. Changing it clears the old proof and rotates the challenge. With Shopify disabled, only the authenticated status read is mounted for the setup guide. Installation and sync stay unavailable.

### Deployment profiles

| Environment | Connections and feature state |
| --- | --- |
| Windows development | Local Compose provides PostgreSQL, Redis and MinIO. The Windows launcher can run the web app, API, Python service and worker as separate processes. Developers can exercise account or UI changes with only the components they need. [Local Compose](../docker-compose.yml) · [Windows launcher](../deploy/scripts/start-local-stack.ps1) |
| First private CPU stage on Ubuntu | The profile starts **web, API and API Redis**. Web calls the API on the Compose network. The API connects to external staging Neon and S3. Web and API bind to host loopback for private access. Inference intake, GPU queue monitoring, real email, billing and Shopify are disabled. A healthy CPU stage can therefore serve dashboard requests with the GPU offline. [Staging runbook](../deploy/staging/README.md) · [CPU override](../deploy/staging/docker-compose.neon-cpu.yml) |
| GPU-enabled design | The API reaches the workstation through a private VPN and a proxy using mutual TLS. The Python service also requires the service token. The GPU stack has its own Redis, AI service and worker. The Standard worker runs stock FASHN VTON v1.5 with category `tops`. Lower-body requests use a separately gated worker. The selected configuration loads no learned adapter. The current AI endpoint rejects full-body requests. [Private proxy](../deploy/workstation/internal-proxy/README.md) · [GPU Compose](../deploy/docker-compose.ai.yml) · [Release profile](../deploy/release/standard-fashn-v15-upper-v1.env) · [Engine adapter](../drapixai_ai/engines/fashn_vton.py) · [AI input validation](../drapixai_ai/api/ai_server.py) |
| Public production design | The edge design puts Cloudflare in front of the public origin. Nginx routes web and API hostnames to different services. The API retains the private connection to the GPU. Public enrollment is closed in the current website offer. A release decision requires evidence tied to the exact candidate. [Edge design](private-production-network.md) · [Nginx routing](../deploy/nginx/drapixai.conf) · [Trial availability](../apps/web/app/lib/trial-offer.ts) · [Release checks](security-release-gate.md) |

**How the GPU containers exchange photos.** Each GPU deployment gives its AI API and worker a shared, 256 MiB RAM-backed volume at `/dev/shm/drapixai-tryon-spool`. Staging and production use separate volumes. Redis carries a reference, the worker reads the input from the volume, and the API reads and removes the output after rendering. The workstation’s SSD holds model and garment caches. A two-container test exercises both directions and checks cleanup using synthetic bytes. When rolling out this change, check that both running containers mount the same volume at that path. The private CPU stage runs independently. [Staging GPU Compose](../deploy/staging/docker-compose.ai.yml) · [Workstation override](../deploy/staging/docker-compose.workstation-cache.yml) · [Production GPU Compose](../deploy/docker-compose.ai.yml) · [Cross-container test](../deploy/scripts/test-shared-transient-spool.py)

### Private FASHN checkpoint evaluation

The default remains stock FASHN v1.5 on `tops:standard`, with `DRAPIXAI_TRYON_INTAKE_ENABLED=0`. The following settings apply only to an isolated evaluation service and its worker. They grant no release approval. HD, bottoms and one-piece remain closed for public use pending the 300-attempt human review and the other release gates.

| Setting | Contract for an authorized evaluation |
| --- | --- |
| `DRAPIXAI_FASHN_PACKAGE_MODE` | Use `finetuned` only with a full v1.5 checkpoint. A failed check stops loading and readiness. |
| `DRAPIXAI_FASHN_WEIGHTS_DIR` and `U2NET_HOME` | Mount the dedicated package root read-only and point U²-Net at its `garment-preprocessing` subdirectory. Keep caches outside the package. |
| `DRAPIXAI_FASHN_PACKAGE_SHA256` | Pin the SHA-256 of the exact UTF-8 bytes of `model-manifest.json` from an independently reviewed release record. Never derive the trusted pin from the candidate mount at startup. |
| `DRAPIXAI_FASHN_RELEASE_CELLS` | List authorized `category:quality` pairs separated by commas without spaces. Each must appear in the manifest. Bottoms also require `DRAPIXAI_ENABLE_LOWER_BODY=1` and a matching worker on the lower queue. |

The [version 1 schema](../deploy/scripts/fashn-package-v1.schema.json) lists every required file and runtime field. Generate the preprocessing and scorer digests with [`code_digests()`](../drapixai_ai/services/fashn_package.py) in the candidate image. With those settings, run `python deploy/scripts/verify-model-artifacts.py <package-root>` against the single read-only root. The worker additionally verifies installed versions, precision and the loaded package before registering. Replace a package by starting a fresh service and worker on an immutable mount.

The private request specifies `category` (`tops`, `bottoms`, `one-piece`), `quality` (`standard`, `hd`) and optionally `garment_photo_type` (`flat-lay`, `model`). Use the same values for preprocessing and rendering. The package digest, cell, photo type and native dimensions travel through the cache, queue and result. The [pinned FASHN pipeline](https://github.com/fashn-AI/fashn-vton-1.5/blob/7c0f10af3f91ad4048fe9729c470a13ef905d25a/src/fashn_vton/pipeline.py) removes padding after sampling. The worker checks the 576×864 or 864×1296 sampling grid before that crop and skips final upscaling for fine-tuned renders.

Output safety always has veto power, including on the final pixels. [Perceptual evaluators](../drapixai_ai/quality/tryon_scorer.py) are disabled by default. Inject only blinded-data-calibrated evaluators with explicit minimum scores. A missing, invalid or below-threshold score withholds the result. Keep embeddings inside the evaluator. One-piece renders carry a review warning and still use the upper-body heuristic pending calibration.

## 5. Where to start when something fails

| What someone reports | First place to look |
| --- | --- |
| “The dashboard opens, but try-on is unavailable.” | Check the intake flag for that environment. The product API’s `/health` reports process liveness. Its `/ready` checks PostgreSQL and Redis, and checks AI readiness when intake is enabled. Then check the private Python `/health` and `/ready` endpoints. [Product API](../apps/api/src/server.ts) · [AI health and readiness](../drapixai_ai/api/ai_server.py) |
| “The API is ready, but the staging catalog cannot read a garment.” | Check the separate S3 storage probe and credential refresh on Ubuntu. The API uses a restricted Neon login for database records and short-lived AWS credentials for garment assets. Its readiness endpoint does not exercise S3. [Staging storage identity and probe](../deploy/staging/README.md) · [API readiness](../apps/api/src/server.ts) |
| “The GPU queue says zero, but shoppers are waiting.” | Identify the counter first. The admin panel’s **Render Queue** reads `render_queue` on API Redis and can show zero on a read failure. GPU queue depth comes from the Python service’s `/internal/queue-depth`, exposed through the product API’s protected `/internal/metrics`. Check the availability signal alongside the count. [Admin panel data](../apps/api/src/routes/admin.ts) · [GPU queue measurement](../drapixai_ai/api/monitoring.py) · [API metrics](../apps/api/src/lib/operational-metrics.ts) · [Prometheus example](../deploy/monitoring/prometheus.yml.example) |
| “The garment looks wrong, or a preview was withheld.” | Follow the product-to-garment match and cached input first. Then check the engine’s output and the Python quality measurements. The TypeScript API makes the final publish-or-reject decision. [Pipeline](../drapixai_ai/pipeline/tryon_pipeline.py) · [Python scorer](../drapixai_ai/quality/tryon_scorer.py) · [API quality rules](../apps/api/src/lib/tryon-quality.ts) |
| “A merchant paid, but their plan looks wrong.” | Start with the customer ID in the admin lookup. Trace the merchant’s checkout attempt and signed provider event to the stored subscription status. The invoice reference identifies the individual bill. [Admin lookup](../apps/api/src/routes/admin.ts) · [Razorpay events](../apps/api/src/routes/razorpay.ts) · [Billing runbook](billing-security-runbook.md) |

When a change introduces a new service, moves data between stores, or enables a previously disabled path, update the relevant diagram and environment row in the same change. The [developer guide](../README.md) lists the builds and tests for each part of the system.
