# Three-user GPU batching

## Launch decision

DrapixAI's first concurrency target is three simultaneous Standard try-ons on one
RTX PRO 6000 Blackwell Workstation Edition. Batch four is intentionally blocked
until a separate quality, latency, stability, and memory review approves it.

The stock FASHN profile uses one candidate, disables adaptive batching and sets `DRAPIXAI_GPU_BATCH_MAX=1`. Concurrent requests enter the queue and are processed individually. Three simultaneous shoppers and a true three-image GPU batch are separate measurements. The existing worker reports per-request results.

## Future batching experiment

Enable batching only on a separate candidate after implementing and validating tensor batching in the FASHN wrapper. The tests below describe that future candidate. The ordinary stock profile stays at one image per job.

## Three-user acceptance test

Prepare three front-facing people and three approved FASHN garment-cache keys in a
copy of:

```text
deploy/examples/three-user-benchmark-manifest.json
```

Run the AI API and worker with adaptive batching enabled, then execute:

```bash
python deploy/scripts/benchmark-three-user-tryon.py \
  --manifest runtime/three-user-manifest.json \
  --endpoint http://127.0.0.1:8000/ai/tryon \
  --service-token "$DRAPIXAI_AI_SERVICE_TOKEN" \
  --output-dir runtime/three-user-benchmark
```

The command sends all three requests concurrently through the public AI route,
saves every PNG, and writes `summary.json`.

After that private GPU batch passes, run the real multi-tenant public path with
three different 15-minute `/v1` access tokens and three tenant-owned products:

```bash
python deploy/scripts/benchmark-three-tenant-public-api.py \
  --manifest deploy/examples/three-tenant-public-api-manifest.json \
  --base-url https://api.staging.drapixai.com/v1 \
  --output-dir runtime/three-tenant-public-api
```

Tokens are read from the three environment-variable names in the manifest and
must never be written into the file. By default the benchmark writes only its redacted
summary and does not retain result PNGs. Add `--retain-output-images` only for a
consented internal visual review, then delete those PNGs after approval. The test
submits all three requests together, checks quality, latency, warnings, privacy
headers, and unique result IDs, then proves that each tenant can read its own
metadata while all six cross-tenant lookups return 404.

## Approval gates

The three-user mode remains non-production until all conditions pass:

1. Every response reports `worker_batch_size=3`.
2. Every response reports `candidate_count=1`.
3. Every quality score is at least `0.95`.
4. No response contains warnings.
5. p95 end-to-end latency is at most 12 seconds after model warm-up.
6. Peak reserved VRAM leaves at least 20% headroom.
7. Colour, texture, print/logo, pose, face, sleeve, collar, hem, and background
   match the approved single-request Standard reference.
8. A mixed-garment 100-batch soak test finishes without CUDA OOM, worker restart,
   missing result, cross-user result mix-up, or transient-file leak.

Batch four may be planned only after three-user mode passes these gates on the
physical RTX PRO 6000 workstation.
