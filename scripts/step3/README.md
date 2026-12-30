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

Add `--inputs <absolute-private-folder>` to the matrix or parity dry run to verify actual input files, or to the speed dry run to verify the route template. The empty pair template must fail. Treat a successful dry run as a structural check only.

## Private execution contract

Use a clean serving checkout, a reviewed external ES module and an empty destination **name** under an existing, owner-only encrypted directory outside the checkout. Keep source images, credentials, rights documents and private review media in protected storage. Never hand this CLI an untrusted module. There is no adapter discovery, model installation, automatic approval or launch-record writer.

~~~text
node scripts/step3/cli.mjs <task> --execute --adapter <absolute-host-module> --out <new-private-path> [--inputs <private-folder>]
~~~

Only resume an interrupted soak using its existing destination plus `--resume`. A new independent window starts at zero. Use one operator per campaign. Do not run on a training GPU. A site, credential, browser session or model must never be supplied through command arguments.

The trusted module exports async open({task,commit}) and returns an adapter with releaseCommit, imageSha256, privateQualification=true, synthetic=false, liveBilling=false and optional close(). Check actual image attestation, model licences, safety checks, no public intake, staging authorization, host isolation and teardown in the host. Use abort signals to cancel operations. Never log credentials, raw exceptions or image bytes. These are operator bindings, not bundled live integrations. Dry runs and mocks cannot qualify an image.

### Matrix and rights

Use the Step 3 pack's pairs-150.csv with the exact [header and validation](matrix.mjs). Freeze the bytes and have the independent reviewer supply approvedManifestSha256. Ordered T001–T050, B001–B050 and O001–O050 use tops, bottoms and one-piece. Each input directory under inputs/family/pair_id holds person.png and garment.png. Case SHA-256 covers UTF-8 “drapixai.step3.case.v1”, the person digest and garment digest as three LF-terminated lines. Reuse identical pairs across modes, never across families. Reject CURVTON-205K including aliases and derivatives. Verify original sources, licences, all subjects' consent, derivative review rights and non-overlap with training and evaluation before signing. A hash cannot establish those facts.

The rights and unseen folders contain ref.json proof indexes, SHA-256 bound to the manifest. Both carry pair_id, source_ref, person_sha256, garment_sha256, case_hash, proof_ref and the matching rights_ref or unseen_ref. Rights includes person_consent, garment_rights, commercial_eval, derivative_review, cleared_by, cleared_on and valid_through. Unseen includes unseen. Use JSON true flags and ISO dates, or perpetual for documented perpetual validity.

The host's render({person,garment,caseHash,photoType,profile,signal}) accepts two PNG buffers. Return the [exact flattened profile](core.mjs), safe=true, status and the measured fields below. Rendered results require croppedCorrectly=true, candidates=1, score ≥0.95, empty warnings and a bytes Buffer. Use status rendered, withheld or technical-failure. For non-renders return shown=false, no bytes and safe=true only when safe suppression is confirmed. Any unsafe or indeterminate safety result aborts. Keep the result in the approved private review viewer indexed by the exact byte hash. The runner writes attempts.jsonl and review-300.csv without reviewer decisions. Interrupted attempts stay in the log.

After independent review, call checkHumanReview(attempts,evidence,commit,scope) with parsed attempts and the [review JSON contract](../lib/launch-quality.mjs). Preserve the original garment, wearer and background judgments and actual shown decisions separately. Record resultSha256 even for a rendered but withheld candidate. Require all six panels, 45/50 each and zero unsafe. Only the existing public validator can assess public scope.

### Burst and soak

The [capacity runners](capacity.mjs) issue four overlapping clients across three hashed stores with a rotating fourth client. Keep the worker on CPU preparation → serialized BF16 batch one → CPU safety and export. Do not change worker batch size to accommodate a burst.

- Provide stores (three distinct opaque SHA-256 IDs), sample(signal) and request({id,store,profile,signal}). Use owned, private, approved inputs. Echo verified worker receipt fields including the exact profile, store, id, completed, transientOnly and safe. Successful work requires the same quality checks as the matrix and a unique hashed resultId. Failed requests require shown=false and no resultId.
- sample and each request's peak object report usedMiB, totalMiB, temperatureC and offsetMs. Measure a warmed, quiescent baseline and final state. Monitor continuously in the host with independent thermal shutdown. Return the highest absolute time offset and peak reserved VRAM and temperature in the interval. Require <82°C, absolute offset <1 ms, ≥20% headroom, zero final VRAM drift and ≤12 s per request.
- access({store,resultId,signal}) must actually verify owner access and denial to both other test stores. Return a map keyed by the three store digests with owner or denied. Missing measurements block certification.
- The burst requires ≥398/400 and overlapping client intervals. Run the separate 48-hour soak with continuous demand. The journal records start, checkpoints at the first completed burst at each ten-minute boundary, stops, restarts and completion. SIGINT/SIGTERM requests a controlled stop after the current group. Crashes cannot earn elapsed credit. Each window has its own log. A fresh continuous window must independently reach ≥99.5% completions.
- After verifying private source logs, call combineCapacity(burst,soak,speed,commit) on the three completed summaries. It checks the existing [rollout validator](../lib/rollout-evidence.mjs), including non-overlap. Review time series, operational limits and hashes independently before submitting any evidence.

### Paired parity

The [paired runner](parity.mjs) uses the same frozen manifest after blindReviewComplete=true. Set an approved maxDeltaMs below 12 seconds. Only [selected release cells](../../deploy/release/launch-scope.json) can run. An empty selection blocks execution. Supply sdk and direct methods taking the render arguments. Use a real browser SDK flow and a separate direct client. Alternate order. Measure end-to-end wallMs, include transport, and return path, unique hashed requestId, cacheHit=false, verified personSha256, garmentSha256, photoType and the same measured quality and profile fields. Supply canonical pre-disclosure bytes and packed RGB8 rgb Buffers plus actual width and height from each path. Require identical bytes, dimensions and pixels. Every pair must meet both absolute and delta latency targets.

### Route speed

Provide route-speed-192.csv from the prep pack and use [browserAdapter](speed.mjs) with an authorized Chromium browser, isolated merchant and admin storage states, a readySelector(route,role) that proves usable content, and the approved slow network profile (mbps, latencyMs, cpu). The browser binding is limited to the two staging origins. Use it only after a separately authorized staging window. Regenerate template rows from routePlan() and speedHeader if [route inventory](../lib/website-routes.mjs) changes.

The collector runs 20 fresh sessions per route and profile, with one cold and one repeat navigation each. It spaces starts by at least five seconds, stops on throttling, counts errors as misses and reports per-group nearest-rank p95. Budget at least 5 h 20 min for 3,840 visits. Require 19/20 strictly below 1,000 ms on standard connections or 2,500 ms on slow mobile in each group. Review website.jsonl and route-summary.json for failures. Do not run private staging collection while conserving idle database quota.
