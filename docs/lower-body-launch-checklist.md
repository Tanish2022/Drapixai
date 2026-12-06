# Lower-Body Public Launch Checklist

Assessment date: 2026-10-16. Source commit: `fc324cd13266de22bba94f8d5da2ae5bd5726d69`.

Decision: **NO-GO for public launch.** Lower-body generation has run on an
A100, but current output quality and release evidence do not establish a
production-ready service. No live GPU or deployed environment was checked in
this assessment. A completed implementation item below means code exists,
not that the deployed system or photographic quality is certified.

## Verified Current State

- [x] Category routes/profiles exist for jeans, pants, trousers, joggers,
      shorts, skirts (`skirt` internally), and leggings.
- [x] Dedicated lower-body queue/worker and FASHN VTON 1.5 adapter exist.
      The project selects FASHN for upper and enabled lower-body workers.
      CatVTON appears in historical benchmark results.
- [x] Category masks, regional scoring, cache separation, admin review, and
      benchmark/release evaluation tooling exist.
- [x] Production examples disable lower-body; the Node production startup
      guard explicitly requires `DRAPIXAI_ENABLE_LOWER_BODY=0`.
- [x] Earlier A100 diagnostics rendered all seven categories with both engines.
- [x] Release-evidence unit tests passed again on 2026-10-16: four tests.
- [ ] Real benchmark intake passes. Fresh validation fails with **0 eligible
      cases** across all categories.
- [ ] Photographic quality passes. The saved FASHN v3 re-scoring reports
      7 scored diagnostic cases, mean 0.8473, and **0 automated passes**.
      Re-scoring old outputs is not a fresh inference run. These diagnostic
      assets are not eligible release evidence, and the scorer needs calibration.

## P0: Model And Benchmark Inputs

- [ ] Choose and freeze the commercially approved lower-body engine. Record
      code, weights, parser, pose-model revisions, dependency lock and image
      digest. Do not silently fall back to a different engine at deployment.
- [ ] Attach named approval and evidence for FASHN code/weights, human-parser
      model, DWPose attribution, asset rights, privacy/retention and security.
      Existing approval requirements do not constitute legal clearance.
- [ ] Populate `runtime/test_assets/lower_body_benchmark/manifest.json` with
      at least 12 cleared cases per category: **84 total minimum**, targeting
      24 each: **168 total**. Each case needs real person/product photos,
      consent, rights records, source IDs and content hashes.
- [ ] Cover at least two poses, body shapes, backgrounds, color families,
      textures and fits per category. Add difficult colors, seams, prints,
      cuffs, loose/tight fits and visible shoes.
- [ ] Rerun benchmark intake until valid; exclude synthetic/unknown-rights
      diagnostic images from release decisions.

## P0: Intake And Category Quality

- [ ] Strengthen person intake with pose/keypoint checks, person counting,
      occlusion/framing checks and sitting/crossed-leg rejection. DWPose intake,
      single-person and geometric pose rules are implemented and unit-tested
      (2026-10-17); real ONNX inference, semantic occlusions and reviewed-photo
      accuracy remain pending. See `lower-body-person-validation.md`.
- [ ] Verify garment-only onboarding, full waist/hem visibility, both pant
      legs where applicable, category recognition, crop rejection and image
      quality using accepted/rejected real examples for every category.
- [ ] Tune waist, crotch, knee, hem, ankle and shoe regions on reviewed photos.
      Inspect masks and prove preservation of face, hands, upper clothes,
      background and footwear; handle skirt geometry separately.
- [ ] Fix and review color, texture, seams, silhouette, fabric detail, edge
      blending, retained original garments, exposed skin and anatomical defects.
- [ ] Calibrate automated scoring against approved AND rejected real examples.
      Verify that wrong silhouettes and blurred texture fail, and valid changes
      of fit are not incorrectly penalized. Automated scores alone cannot prove
      realism or guarantee every generated attempt will score 9.5/10.
- [x] Reconcile benchmark thresholds with the required **minimum 0.95 public
      result score**. Implemented 2026-10-17: all seven category score floors
      are >=0.95, with boundary/invalid-score tests, fixed minimum sample/run
      counts, exact intake case identities and case-level release revalidation.
      Exactly 0.95 passes the score boundary under the active goal's minimum
      requirement. Public-route verification and real photographic calibration
      remain separate pending items.
- [ ] Prove SDK, REST and any public demo reject sub-threshold, missing-score,
      non-finite-score and severe-warning outputs. Measure accepted-result
      rate as well as scores; rejecting everything is not usable quality.

## P0: A100 Release Evidence

- [ ] Provision a current A100 environment and verify the exact persistent
      lower-worker runtime with the approved model/weights loaded. Reconcile
      the current lower Docker Blackwell base with the older Torch 2.4 runtime
      verifier; neither has current A100 certification. The unavailable PyPI
      model install has been replaced by a verified immutable source reference.
- [ ] Compare postprocessing off/on using identical real inputs and seeds;
      freeze the reviewed winner before release runs.
- [ ] Execute the same eligible manifest twice with distinct seeds and the
      same frozen model/configuration. Save inputs' hashes, output images,
      masks, metrics, warnings, configuration, GPU/image identity and timing.
- [ ] Review every case in both runs with named reviewers. Existing policy
      requires ratings >=4/5 across four review dimensions, no severe failures,
      >=90% automated and >=95% admin/combined category pass rates, with no
      inference failures. Reconcile these with the 0.95 result gate above.
- [ ] Measure cold start, warm p50/p95/p99 and full request-to-image latency.
      The lower release evaluator currently permits p95 <=35 seconds, while
      the upper-body public profile uses tighter targets. Approve and enforce
      a lower-body product latency target before advertising it.
- [ ] Test concurrent tenants, VRAM limits/OOM recovery, queue saturation,
      fairness, duplicate requests, cancellation, timeouts, worker restarts and
      Redis/cache/storage failures. Record failure rate and accepted throughput.
- [ ] Run upper-body visual/regression tests alongside the dedicated lower
      worker to prove isolation and absence of quality/latency regressions.
- [ ] Generate reviewed summaries and a release decision with
      `deploy/runpod/evaluate_lower_body_release.py`. Require all approvals
      and passing runs; its output never enables public traffic automatically.

## P0: Public Integration And Operations

- [ ] Implement a reviewed promotion path for production lower-body enablement:
      current Node startup requires it disabled. Gate changes must validate
      the release evidence and preserve the existing upper-body launch path.
- [ ] Exercise onboarding, admin approval, product mapping, SDK/REST generation,
      rejection, retries and user-facing failures end to end in staging.
- [ ] Prove lower-body tenant isolation, private GPU ingress, upload limits,
      cache expiry/deletion, shopper-media cleanup and model-container security.
- [ ] Finish applicable platform release gates on the exact clean release:
      image scans, independent penetration testing, alerts, access controls,
      backup/restore, secret rotation and incident/rollback drills. Shared
      repository tests do not certify these external operating controls.
- [ ] Run an internal allowlisted pilot, record defects/rejection rates,
      establish per-category acceptance and obtain product/operations sign-off.
- [ ] Publish only approved categories through a controlled rollout with
      monitoring and a tested server-side kill switch. The current evaluator
      expects all seven categories; a subset rollout requires an explicit
      category-scoped release design and tests first.

## Execution Order

1. Freeze model rights/runtime and obtain real assets.
2. Establish jeans/pants quality, then trousers/joggers, shorts, skirts, leggings.
3. Calibrate scoring and align release thresholds with the public quality target.
4. Run the two A100 matrices, independent reviews and capacity/failure tests.
5. Complete staging security and operational evidence, then internal pilot.
6. Approve production gate changes and controlled public promotion.

## Evidence Sources

- `docs/lower_body_real_benchmark.md`
- `docs/lower_body_a100_diagnostic_20260722.md`
- `runtime/runpod_lower_body_all_category_fashn_a100/drapixai_score_summary_v3.json`
- `runtime/lower_body_benchmark_validation.json`
- `runtime/lower_body_model_decision.json` (older baseline decision; not a FASHN approval)
- `drapixai_ai/services/lower_body_validator.py`
- `drapixai_ai/quality/lower_body_benchmark.py`
- `drapixai_ai/quality/lower_body_release.py`
- `docs/public-launch-readiness-checklist.md`

This checklist records pending work; it does not enable lower-body or claim
that historical GPU output verifies today's deployment.
