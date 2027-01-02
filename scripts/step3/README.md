# Step 3 qualification runners

Run from the checkout with Node 22. The commands below read the current commit and print plans. They never load adapters, visit a site, submit jobs or record release evidence.

~~~sh
node scripts/step3/cli.mjs matrix --dry-run
node scripts/step3/cli.mjs burst --dry-run
node scripts/step3/cli.mjs soak --dry-run
node scripts/step3/cli.mjs parity --dry-run
node scripts/step3/cli.mjs speed --dry-run
node --test scripts/step3/runners.test.mjs
~~~

Add `--inputs <absolute-private-folder>` on any task to verify all pairs or the speed template. The empty pair template must fail. Treat a successful dry run as a structural check only.

## Private execution contract

Use a clean Linux checkout of the reviewed commit and an empty destination **name** under an existing owner-only encrypted directory outside Git and synced folders. Keep source images, credentials, rights documents and review media private. The CLI accepts only the bundled [local](local.mjs) or [staging](staging.mjs) bindings. Arbitrary executable adapter paths are no longer accepted.

Run these commands from the checkout. The example uses a private mount at `/srv/step3`. The launcher supplies the actual image SHA-256 as `DRAPIXAI_STEP3_IMAGE_SHA256` and an operator independently checks and pins each task profile in `approved/<task>.sha256` (one 64-character lowercase digest, no filename). Never auto-generate approvals from the inputs at execution time. A digest binds reviewed bytes. It does not establish consent, license rights or authority by itself.

~~~bash
bash scripts/step3/child3.sh matrix preflight
bash scripts/step3/child3.sh matrix execute
# Stop for blind human review. Use newly approved profiles for the following tasks.
bash scripts/step3/child3.sh burst execute
bash scripts/step3/child3.sh soak execute
# After a separate staging window is authorized, on the private browser host
bash scripts/step3/child3.sh speed execute
bash scripts/step3/child3.sh parity execute
~~~

Run one [launcher](child3.sh) command at a time. Each execution starts with an offline dry run and preflight. Replace `execute` with `preflight` to stop there. Only resume an interrupted soak using `bash scripts/step3/child3.sh soak execute --resume`. A new independent window starts at zero. Use one operator per campaign. A site, credential, browser session or model must never be supplied through command arguments.

### Reviewed operator profiles

Use a private directory (0700) and owner-only files (0600), no symlinks, no application environment or database credentials. [Profile checks](bindings.mjs) run before either binding. All tasks use JSON with these fields.

| Fields | Required values |
| --- | --- |
| schema, task, releaseCommit | `drapixai.step3.v1`, exact command name, full clean Git SHA |
| imageSha256, inputSha256 | Operator-verified worker or web image digest and exact input CSV SHA-256, lowercase hex |
| expiresAt | ISO UTC approval deadline covering the run and preceding all rights expirations |
| approved, privateQualification | Both true |
| synthetic, liveBilling, publicIntake, publicRegistration | All false |
| All tasks except speed | rightsCleared and unseen true, batchSize 1, packages equal to [both release pins](core.mjs) |
| Local tasks | exclusiveDevice, offline and encryptedStorage true. paths has absolute standard, hd, support and scratch directories. Use an isolated non-root worker with outbound networking disabled, trusted python3 on PATH, both reviewed wheels, read-only exports and four-file support tree, shared private writable scratch and no other GPU jobs. |
| Burst and soak | blindReviewComplete true and stores containing three different SHA-256 tenant aliases |
| Both staging tasks | privateStaging and trafficApproved true, apiImageSha256 bound to the approved API deployment. Install Playwright with Chromium in the trusted runner environment. |
| Speed | merchantState and adminState point to separate Playwright JSON files containing only secure, host-only staging cookies and no local storage. selectors maps all 32 route paths to CSS selectors proving usable content for that role. Slow mobile uses 2 Mbps, 150 ms and 4× CPU throttling. |
| Parity | blindReviewComplete, adultConsent and nonBillable true, approved maxDeltaMs below 12000, serverKeys pointing to owner-only JSON mapping mode to the isolated sandbox server credential, productIds mapping each case hash to its unique preapproved cached SKU. Install the API's locked sharp dependency. |

Offline preflight never visits a URL or starts CUDA. It checks both local packages via `verify_drap_package` or the browser dependencies and private profile. Execute repeats these checks. The [worker](offline_worker.py) uses two fresh isolated processes, one per quality, and serializes batch-one denoising. A shared scratch-directory lock excludes another campaign. The dedicated host must have one idle RTX PRO 6000, functioning nvidia-smi, synchronized chronyc and an independent thermal cutoff. The supervisor rejects foreign compute PIDs and stops its own workers on telemetry failure. Only matrix saves safety-checked private review PNGs in review-media. Load testing uses the same approved inputs after review, with process-local, capability-protected, disposable result reads. Those probes establish worker isolation only. They cannot certify the merchant database or deployed HTTP tenant boundary.

### 600 W qualification limits

- Start below 70°C with no compute jobs. Require an enforced 600 W limit throughout. The worker only reads the limit.
- During processing, 86°C is within range. Abort on the first reading of 88–89°C. At 90°C or higher, trigger an immediate hard stop. Never wait for the separate host guard's 15-second timer.
- The supervisor requires the driver's `libnvidia-ml.so.1` and [NVML critical Xid events](https://docs.nvidia.com/deploy/nvml-api/latest/api/group__nvmlEvents.html). Abort on an Xid event, hardware slowdown, power brake, hardware or software thermal slowdown, or unavailable telemetry. Normal software power limiting is allowed.

Staging checks both HTTPS health routes and the exact SDK asset before using sessions. The API and web image digests are operator attestations. The browser driver makes no approval or publication decisions. Parity additionally requires a separately reviewed deployment with enabled cell pins, no-charge sandbox execution, and real paired receipt support. **The current closed stock service cannot satisfy this requirement.** Do not open intake to run the test. The required private capability on API `/health` is `X-DrapixAI-Private-Parity` with value `<commit>:<apiImageSha256>:sandbox:nonbillable:receipt-v1`. The server must bind the approved SKU to its approved garment bytes, photo type and frozen case seed. The direct route exchanges a scoped token at `/v1/tokens` then posts to `/v1/tryons`. The browser uses `/sdk/storefront-token`, the real SDK and `/sdk/tryon`. The permanent key never enters the browser. Both private responses must return canonical pre-disclosure PNG bytes and a base64url JSON `X-DrapixAI-Qualification-Receipt` satisfying [checkReceipt](staging.mjs). Stock responses or randomized export metadata cannot substitute for canonical bytes. Missing capabilities, unsupported SDK modes and redirects fail closed. Never use real shopper sessions.

### Isolated parity handler

The [operator listener](qualification-server.mjs) is separate from the merchant API. Production and ordinary staging pin `DRAPIXAI_PRIVATE_QUALIFICATION_ENABLED=0`. No database, billing provider, customer key, public intake or storefront entitlement belongs in this process. Never enable general intake for a parity test. A flag cannot authorize a null cell. The current scope is empty.

For an approved private comparison, the runner maps tops to `upper`, bottoms to `lower` and full-body outfits to `one-piece`. The SDK requests the matching family with `enableLowerBody: true` or `enableOnePiece: true` for the latter two. Both require explicit confirmation from the server for the selected product. Both paths submit the same `garment_type`. The operator credential selects Standard or HD. A private comparison cannot publish a product or charge credits. Exclude sarees, dupattas, shawls and draped or multi-wrap outfits when reviewing inputs. A product identifier alone cannot prove what is in a photo.

For a separately approved test window only, use a clean reviewed Linux checkout with the same independently pinned parity profile on both hosts. Keep both hosts and the proxy isolated from ordinary traffic. Include the model paths and worker controls above, the per-mode SHA-256 map `operatorKeySha256` for distinct qualification-only credentials in `serverKeys`, and `receiptPublicKey` as base64url Ed25519 SPKI DER. The worker host alone receives the matching private PEM through the owner-only path `DRAPIXAI_STEP3_RECEIPT_KEY_FILE`. Never place keys in Git, arguments, web bundles or logs.

The operator launcher must verify the two image identities and supply `DRAPIXAI_STEP3_IMAGE_SHA256`, `DRAPIXAI_STEP3_API_IMAGE_SHA256`, `DRAPIXAI_STEP3_PROFILE`, independent `DRAPIXAI_STEP3_APPROVAL_SHA256` and exact `DRAPIXAI_STEP3_EXECUTE=parity@<full-commit>`. Only the isolated process may opt in with the qualification flag set to 1. It requires `DRAPIXAI_ENV=offline-evaluation`, sandbox API environment and explicit zeroes for every public, intake, metered and payment flag in [requirePrivateWindow](qualification-auth.mjs). Use the approved pair mount at `/srv/step3/pairs`. Run `node scripts/step3/qualification-server.mjs` only after hardware clearance. Route the private API hostname through a tester-only HTTPS proxy to loopback port 18973, preserving Host and forbidding body buffering, caching, retries and sensitive logging. Never merge the listener with the normal API.

The [handler](qualification.mjs) checks scoped, single-use render sessions against the approved product, pair and seed. It checks worker safety and RGB hashes before deterministic PNG encoding. The paired client verifies a detached Ed25519 signature over each receipt, its fresh challenge, profile and path. A delivery proof only acknowledges the private SDK result. The process shuts down at expiry. Remove the private route and credentials when finished, verify loss of the capability header and independently reconcile zero ledger changes. Record only reviewed measurements.

CPU-only tests use disposable keys, synthetic bytes and no external transports. Run `node --test scripts/step3/runners.test.mjs` and, with Chrome and Playwright installed, `node --test scripts/step3/qualification-browser.test.mjs`. Never submit these results as release evidence.

### Matrix and rights

Use the Step 3 pack's pairs-150.csv with the exact [header and validation](matrix.mjs). Freeze the bytes and have the independent reviewer supply approvedManifestSha256. Ordered T001–T050, B001–B050 and O001–O050 use tops, bottoms and one-piece. Each input directory under inputs/family/pair_id holds person.png and garment.png. Case SHA-256 covers UTF-8 “drapixai.step3.case.v1”, the person digest and garment digest as three LF-terminated lines. Reuse identical pairs across modes, never across families. Reject CURVTON-205K including aliases and derivatives. Verify original sources, licences, all subjects' consent, derivative review rights and non-overlap with training and evaluation before signing. A hash cannot establish those facts.

The rights and unseen folders contain ref.json proof indexes, SHA-256 bound to the manifest. Both carry pair_id, source_ref, person_sha256, garment_sha256, case_hash, proof_ref and the matching rights_ref or unseen_ref. Rights includes person_consent, garment_rights, commercial_eval, derivative_review, cleared_by, cleared_on and valid_through. Unseen includes unseen. Use JSON true flags and ISO dates, or perpetual for documented perpetual validity.

The host's render({person,garment,caseHash,photoType,profile,signal}) accepts two PNG buffers. Return the [exact flattened profile](core.mjs), safe=true, status and the measured fields below. Rendered results require croppedCorrectly=true, candidates=1, score ≥0.95, empty warnings and a bytes Buffer. Use status rendered, withheld or technical-failure. For non-renders return shown=false, no bytes and safe=true only when safe suppression is confirmed. Any unsafe or indeterminate safety result aborts. Keep the result in the approved private review viewer indexed by the exact byte hash. The runner writes attempts.jsonl and review-300.csv without reviewer decisions. Interrupted attempts stay in the log.

After independent review, call checkHumanReview(attempts,evidence,commit,scope) with parsed attempts and the [review JSON contract](../lib/launch-quality.mjs). Preserve the original garment, wearer and background judgments and actual shown decisions separately. Record resultSha256 even for a rendered but withheld candidate. Require all six panels, 45/50 each and zero unsafe. Only the existing public validator can assess public scope.

### Burst and soak

The [capacity runners](capacity.mjs) issue four overlapping clients across three hashed stores with a rotating fourth client. Keep the worker on CPU preparation → serialized BF16 batch one → CPU safety and export. Do not change worker batch size to accommodate a burst.

- Provide stores (three distinct opaque SHA-256 IDs), sample(signal) and request({id,store,profile,signal}). Use owned, private, approved inputs. Echo verified worker receipt fields including the exact profile, store, id, completed, transientOnly and safe. Successful work requires the same quality checks as the matrix and a unique hashed resultId. Failed requests require shown=false and no resultId.
- sample and each request's peak object report usedMiB, totalMiB, temperatureC, powerLimitW and offsetMs. Measure a warmed, quiescent baseline and final state. Monitor continuously in the host with independent thermal shutdown. Return the highest absolute time offset and peak reserved VRAM and temperature in the interval. Apply the [600 W qualification limits](#600-w-qualification-limits). Require absolute offset <1 ms, ≥20% headroom, zero final VRAM drift and ≤12 s per request.
- access({store,resultId,signal}) must actually verify owner access and denial to both other test stores. Return a map keyed by the three store digests with owner or denied. Missing measurements block certification.
- The burst requires ≥398/400 and overlapping client intervals. Run the separate 48-hour soak with continuous demand. The journal records start, checkpoints at the first completed burst at each ten-minute boundary, stops, restarts and completion. SIGINT/SIGTERM requests a controlled stop after the current group. Crashes cannot earn elapsed credit. Each window has its own log. A fresh continuous window must independently reach ≥99.5% completions.
- After verifying private source logs, call combineCapacity(burst,soak,speed,commit) on the three completed summaries. It checks the existing [rollout validator](../lib/rollout-evidence.mjs), including non-overlap. Review time series, operational limits and hashes independently before submitting any evidence.

### Paired parity

The [paired runner](parity.mjs) uses the same frozen manifest after blindReviewComplete=true. Set an approved maxDeltaMs below 12 seconds. Only [selected release cells](../../deploy/release/launch-scope.json) can run. An empty selection blocks execution. Supply sdk and direct methods taking the render arguments. Use a real browser SDK flow and a separate direct client. Alternate order. Measure end-to-end wallMs, include transport, and return path, unique hashed requestId, cacheHit=false, verified personSha256, garmentSha256, photoType and the same measured quality and profile fields. Supply canonical pre-disclosure bytes and packed RGB8 rgb Buffers plus actual width and height from each path. Require identical bytes, dimensions and pixels. Every pair must meet both absolute and delta latency targets.

### Route speed

Provide route-speed-192.csv from the prep pack and use [browserAdapter](speed.mjs) with an authorized Chromium browser, isolated merchant and admin storage states, a readySelector(route,role) that proves usable content, and the approved slow network profile (mbps, latencyMs, cpu). The browser binding is limited to the two staging origins. Use it only after a separately authorized staging window. Regenerate template rows from routePlan() and speedHeader if [route inventory](../lib/website-routes.mjs) changes.

The collector runs 20 fresh sessions per route and profile, with one cold and one repeat navigation each. It spaces starts by at least five seconds, stops on throttling, counts errors as misses and reports per-group nearest-rank p95. Budget at least 5 h 20 min for 3,840 visits. Require 19/20 strictly below 1,000 ms on standard connections or 2,500 ms on slow mobile in each group. Review website.jsonl and route-summary.json for failures. Do not run private staging collection while conserving idle database quota.
