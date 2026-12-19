# DrapixAI

DrapixAI lets a shopper preview a merchant’s garment on their own photo. The storefront widget starts the request, the TypeScript API checks whether the shopper and product can use try-on, and a private Python worker generates the preview.

New to the project? Start with the [system architecture](docs/architecture.md) for the service diagram, a shopper request from start to finish, data ownership and the differences between local development, private staging and the public deployment design.

## Follow one try-on

A useful first request to trace is a shopper clicking **Try it on** on a Shopify product page.

1. **Find the product.** The theme block reads the Shopify product ID. Its browser script requests a short-lived token for that product from the store’s app proxy, loads the DrapixAI SDK, and gives it a function to refresh the token. [Theme block](apps/shopify/extensions/drapixai-tryon/blocks/tryon-button.liquid) · [Theme script](apps/shopify/extensions/drapixai-tryon/assets/drapixai-theme.js) · [Browser SDK](apps/web/public/sdk.js)
2. **Admit the request.** The SDK calls `POST /sdk/tryon`. The API checks access, consent, garment readiness, and quota before dispatching to the AI service. Merchants using `POST /v1/tryons` enter the same handler after the public API checks their token and idempotency key. [SDK route](apps/api/src/routes/sdk.ts) · [Public API route](apps/api/src/routes/v1.ts) · [Integration contract](docs/public-api-v1.md)
3. **Generate the preview.** The API calls the private Python endpoint `/ai/tryon/base64`. Python temporarily stores the inputs, enqueues references in Redis, and waits for the result. The GPU worker runs the selected engine through the try-on pipeline. The storefront receives the result in the original HTTP response. [AI endpoint](drapixai_ai/api/ai_server.py) · [Queue submission and result handling](drapixai_ai/services/tryon_service.py) · [GPU worker](drapixai_ai/worker/gpu_worker.py) · [Image pipeline](drapixai_ai/pipeline/tryon_pipeline.py)
4. **Decide what the shopper sees.** The API checks quality and records the outcome. An approved result returns image bytes and reserves usage. The SDK confirms after decoding. Direct API clients must [confirm delivery](docs/public-api-v1.md#standard-try-on) within five minutes. The first valid confirmation counts once. An automatic quality rejection returns HTTP 422. For an unexpected rejection, start with the quality rules. For an interrupted request or a disputed quota charge, start with dispatch and the reservation lifecycle. [Quality rules](apps/api/src/lib/tryon-quality.ts) · [Dispatch](apps/api/src/lib/tryon-dispatch.ts) · [Quota reservations](docs/quota-reservations.md)

## Product and launch information

See the [launch checklist](docs/launch-remaining.md) for pending work and the [API guide](docs/public-api-v1.md#api-usage-pricing) for the pilot, trial and monthly offers. Edit [planned offers](apps/api/src/lib/launch-offers.json) separately from the [closed sandbox catalog](apps/api/src/lib/public-plan-catalog.json). Run `npm run sync:product-docs`, review the generated changes and run `npm run test:product-catalog`. Keep accepted terms and past invoices intact.

## Where to make a change

| If you are changing… | Start here |
| --- | --- |
| Homepage, merchant dashboard or settings | [Next.js pages](apps/web/app), [merchant dashboard](apps/web/app/dashboard/page.tsx), [profile and settings](apps/web/app/settings/page.tsx). The page for each URL lives under the matching route directory. |
| Sign-in or admin access | [Merchant session route](apps/web/app/api/dashboard/session/route.ts), [admin session route](apps/web/app/api/admin/session/route.ts), and [API authentication](apps/api/src/routes/auth.ts). Browser-facing session handling lives in Next.js. The API checks account permissions. |
| Customer IDs and support lookup | Start at the [operator lookup form](apps/web/app/admin/CustomerLookup.tsx), follow `POST /admin/customers/lookup` in the [admin router](apps/api/src/routes/admin.ts), then find `User.customerId` in the [Prisma schema](apps/api/prisma/schema.prisma). The [account route](apps/api/src/routes/account.ts) supplies the ID shown to merchants. |
| Subscriptions, trial payments or payment events | [Billing routes](apps/api/src/routes/billing.ts), [Razorpay webhook handling](apps/api/src/routes/razorpay.ts), and the [billing runbook](docs/billing-security-runbook.md). The [API server](apps/api/src/server.ts) registers signed payment webhooks before the general JSON parser. |
| Adding try-on to a merchant site | [Storefront installer](packages/storefront-installer/cli.mjs), [copyable integration examples](apps/web/app/lib/storefront-install-snippets.ts), and [Shopify integration guide](apps/shopify/README.md). The public browser script is served from [sdk.js](apps/web/public/sdk.js). |
| A Shopify product that stays in “being prepared” | First check whether [staging has automatic preparation disabled](deploy/staging/docker-compose.neon-cpu.yml). When enabled, the [catalog preparation job](apps/api/src/services/shopify-preparation-jobs.ts) calls `/ai/garment/preprocess/base64`. The [Python endpoint](drapixai_ai/api/ai_server.py) checks the [reusable garment cache](drapixai_ai/services/garment_cache.py) and calls the [preprocessor](drapixai_ai/services/garment_preprocessor.py) on a cache miss. Shopper photos go into a separate [temporary image store](drapixai_ai/services/transient_spool.py). |
| Garment appearance, engine selection or rejection | [Pipeline](drapixai_ai/pipeline/tryon_pipeline.py), [engine adapters](drapixai_ai/engines), [Python quality scorer](drapixai_ai/quality/tryon_scorer.py), and [API quality decision](apps/api/src/lib/tryon-quality.ts). Check the [release profile](deploy/release/standard-fashn-v15-upper-v1.env) to see which settings ship. |
| Database records and migrations | [Prisma schema](apps/api/prisma/schema.prisma) and [migration history](apps/api/prisma/migrations). The [API bootstrap](apps/api/src/bootstrap.ts) loads configured secrets before starting the HTTP server. |
| Staging, monitoring or release approval | [Private staging guide](deploy/staging/README.md), [monitoring rules](deploy/monitoring/drapixai-alerts.yml), [release checks](deploy/launch-gates.json), and [CI workflow](.github/workflows/launch-readiness.yml). The first CPU staging profile keeps inference intake, real email and live billing disabled. |

If the operations dashboard shows **AI unreachable**, start with the [admin health checks](apps/api/src/routes/admin.ts). The API reports its own readiness at [`/ready`](apps/api/src/server.ts), and the Python service exposes separate [`/health` and `/ready` endpoints](drapixai_ai/api/ai_server.py). This lets you trace which service answered before investigating a model or a queue.

## Check a change locally

Run these commands from the repository root. Use Node 22, the version used in CI. On a fresh checkout, install the API and web dependencies using their separate lockfiles.

```sh
node scripts/verify-node-runtime.mjs
npm --prefix apps/api ci
npm --prefix apps/web ci
```

Choose a check that exercises what you changed.

| Change | Local check | What it verifies |
| --- | --- | --- |
| Web or API TypeScript | `npm run build` | Compiles the API and produces the website production build. |
| Try-on dispatch or quality | `npm --prefix apps/api run test:tryon-dispatch` and `npm --prefix apps/api run test:tryon-quality` | Exercises failure handling and the rules used to judge a preview. |
| Merchant integration snippets | `node --test scripts/test-storefront-install-snippets.cjs` | Runs generated snippets against simulated storefront inputs. |
| Image pipeline or worker batching | `python -m unittest drapixai_ai.tests.test_adaptive_batching drapixai_ai.tests.test_lower_body_engine_routing` | Exercises batch and engine selection with test doubles. Use a Python environment with the AI dependencies installed. Visual changes also need a comparison on the same wearer and garment. |
| Temporary image storage between GPU services | `python deploy/scripts/test-shared-transient-spool.py` | Sends synthetic inputs and a result between two Linux containers, then verifies cleanup. The [staging runbook](deploy/staging/README.md#workstation-cache-placement) lists the pinned test image. |
| Release report CLI | `node --test scripts/launch-gate-report-cli.test.mjs` | Exercises command-line validation using temporary fixtures. |

For a configured development environment, the [root package scripts](package.json) include `dev:web` and `dev:api` for starting each app separately. To work on deployment, follow the [private staging runbook](deploy/staging/README.md), which lists the required services, secrets and access checks.
