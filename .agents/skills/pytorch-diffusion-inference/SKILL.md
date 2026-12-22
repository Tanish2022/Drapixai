---
name: pytorch-diffusion-inference
description: Use when profiling or optimizing PyTorch or Diffusers inference, memory, reproducibility, batching or GPU evaluators on Blackwell.
---

# Benchmark one inference change

Inspect `drapixai_ai/engines/fashn_vton.py`, `drapixai_ai/worker/gpu_worker.py` and `drapixai_ai/docker/Dockerfile.fashn-stock` first. Verify the actual architecture and installed libraries. Use only an authorized idle benchmark GPU isolated from training.

## Baseline and experiments

- [ ] Freeze package digest, input hashes, seed per request, steps, guidance, dimensions and library versions. Use `eval()`, `torch.inference_mode()` and seeded device generators where supported. Seed Python and NumPy too. Verify same-seed repeats and batch reordering. Record nondeterministic kernels and tolerances. [PyTorch reproducibility](https://docs.pytorch.org/docs/stable/notes/randomness.html)
- [ ] Measure eager BF16 first. Check native SDPA backend selection for real shapes, masks and dtypes. Compare one change at a time. Test `torch.compile` per stable shape, tracking cold compile, recompiles and warm execution separately.
- [ ] Trial FP8 only on supported kernels with calibrated scales and finite-output checks. Keep sensitive operations at validated precision. Use VAE tiling only for pipelines with a compatible VAE. Compare seams, text, fine fabric, hands, color and safety to baseline.
- [ ] For lightweight ONNX Runtime GPU evaluators behind `drapixai_ai/quality/tryon_scorer.py` verify pinned graph, CUDA provider, actual node placement, normalization, reference score parity and memory cost. Reject unexpected fallback or missing required scores.

## Bound concurrency

- [ ] Warm up, synchronize measurement boundaries and reset peak counters. Record cold/warm p50/p95, throughput, peak allocated/reserved VRAM and device free memory including evaluator and workspace peaks. Measure Standard and HD separately.
- [ ] Start at batch one. Group compatible shapes only within approved queue order. Increase one step at a time under a measured free-memory reserve for transient peaks and safety checks. Cap at the last stable size. If headroom is unknown, do not increase.
- [ ] On CUDA OOM release failed tensors, reduce the batch, retry bounded splits with original IDs and seeds, and preserve single delivery and charging. Fail safely at batch one. Verify fallback with a local simulated OOM and run the root Python and dispatch checks.

**Never** assume bitwise parity across hardware, clear caches per request, lower image quality silently, skip safety evaluators or start benchmarking beside training.
