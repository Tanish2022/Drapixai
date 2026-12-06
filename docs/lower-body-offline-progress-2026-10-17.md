# Lower-Body Offline Preparation - 2026-10-17

Public decision: NO-GO. The GPU is offline according to the user. Work in this
record verifies local code and evidence controls; it is not a new photographic
quality result or an A100 timing measurement.

## Photo Inventory

The prior tests' person photos are present locally beneath:

`drapixai_ai/third_party/CatVTON/resource/demo/example/person/`

The seven-category diagnostic references four distinct photos:

- `men/Simon_1.png`
- `men/Yifeng_0.png`
- `women/model_8.png`
- `women/049713_0.jpg`

Generated garment fixtures are beneath:

`runtime/test_assets/lower_body/photographic_garments/`

There is one generated garment per category: jeans, pants, trousers, joggers,
shorts, skirt and leggings. The older drawn workflow fixtures and people are
under `runtime/test_assets/lower_body/garments/` and
`runtime/test_assets/lower_body/person_front_standing_*.png`.

Classification comes from the saved diagnostic manifests and result reports,
not a new photographic review. The all-category manifest explicitly marks
each case `benchmark_eligible: false` and identifies generated garments.
CatVTON demo availability does not supply commercial model releases or rights
for DrapixAI's release benchmark. No real asset approval was inferred.

The actual release benchmark is here:

`runtime/test_assets/lower_body_benchmark/manifest.json`

It still has zero cases. That folder contains examples for intake, reviews and
approvals, but no populated `intake.json` or completed approval document. Fresh
intake validation remains FAIL with zero eligible cases for all categories.

## Completed Local Changes

- All seven benchmark category overall score floors are now >=0.95, replacing
  the old 0.89-0.92 floors. Exactly 0.95 satisfies the minimum score boundary.
- Invalid, missing, boolean, non-finite and out-of-range scores fail. Component
  metrics cannot hide NaN behind a minimum calculation or a preserved region.
- Visual warnings block acceptance, including color/texture drift, anatomy,
  retained garments and category hem defects. The two explicit internal
  category/review labels remain informational.
- The shared API publication helper now also rejects non-finite/out-of-range
  scores and severe lower-body warnings. Its effective threshold cannot be
  configured below 0.95. SDK and public demo use that helper; REST delegates
  to the SDK path. Live route and GPU verification remain pending.
- Release decisions recompute per-category rates from case scores, metrics,
  preprocessing and named review evidence rather than trusting aggregate rates.
- Lowering a report's sample count cannot bypass the 12-case category floor.
  Requesting fewer than two runs or a weaker admin-review rate is rejected.
- Intake records exact eligible slug/category identities. Evaluated runs must
  contain those cases, without duplicates. Duplicate run IDs and invalid
  latency evidence also block release.
- Policy regressions are wired into repository launch gates and CI. This does
  not claim a remotely executed CI run or a full platform gate run today.
- Older quality-plan averages and approval percentages now refer to the strict
  per-category benchmark policy.

## Verification

Local Python policy/intake/release tests: 22 passed. Existing engine routing
tests: 5 passed. The intake tests use temporary unit-only records; none were
added to the real benchmark. Existing garment skin-detection regression passed.
The API quality-boundary/warning tests, API TypeScript build and launch-contract
suite also passed. Neutral-garment scoring regression and Python compilation
passed. No full repository launch report, live route test or new CI result is
claimed by these local checks.

Re-run with the local virtual environment, or with the deployed Python runtime
after installing its dependencies:

```powershell
.\.venv\Scripts\python.exe -m unittest drapixai_ai.tests.test_lower_body_benchmark_policy drapixai_ai.tests.test_lower_body_benchmark_intake drapixai_ai.tests.test_lower_body_release_evidence drapixai_ai.tests.test_lower_body_engine_routing -v
npm --prefix apps/api run test:tryon-quality
npm --prefix apps/api run build
```

## Next Work

1. Strengthen offline pose/person-count and occlusion validation, then test it
   on reviewed real photos. Heuristic checks are still insufficient for launch.
2. Prepare a rights-cleared photo shoot or merchant-authorized dataset with
   consent and approval records; the examples are a schema, not evidence.
3. Bind future run reports to frozen model/runtime/settings and artifact hashes.
4. When the user supplies a live A100, run the persistent runtime, postprocessing
   A/B test, two real benchmark passes, independent reviews and capacity drills.
5. Complete public integration, operational, licensing and pilot sign-offs from
   `docs/lower-body-launch-checklist.md` before any public enablement.

Scorer calibration, region-mask tuning and improved garment realism still need
real images and human judgments. Increasing a threshold does not improve an
image or prove that a model meets that threshold.

## Follow-Up: Pose Intake

The subsequent offline pass implemented strict DWPose intake, conservative
standing/visibility/person-count rules, fail-closed checkpoint verification and
API/pipeline integration. Single and batched worker inputs are checked before
diffusion. The API runs the lower pose check off its event loop. Upper-body
single/batch behavior has regression coverage.

FASHN source availability was checked against the official source archive and
PyPI: the model code has source version 1.5.0 but no PyPI distribution was
available. The internal lower Docker recipe now installs the verified commit
archive plus a checksum-pinned parser wheel. No container build, GPU run or
commercial permission is claimed from this change.

See `docs/lower-body-person-validation.md` for exact source pins, tests and
limitations. Learned detector accuracy, semantic occlusion, deployment runtime
alignment and reviewed real photographs remain pending.

Follow-up verification: 39 policy/intake/release/pose unit tests and 15
engine-routing/adaptive-batching regressions passed locally (54 total). The
heuristic-only scaffold, API launch-contract suite and changed Python compile
checks passed. ONNX inference was mocked; no real pose weights, GPU, container
build, full repository gate report or deployed HTTP route was certified.
