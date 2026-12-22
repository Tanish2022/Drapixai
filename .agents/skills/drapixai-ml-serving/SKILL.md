---
name: drapixai-ml-serving
description: Use for DrapixAI FASHN routing, checkpoint packaging, readiness, quality scoring or Standard and HD serving changes.
---

# Qualify a serving package

Read `AGENTS.md`, `drapixai_ai/engines/fashn_vton.py`, `drapixai_ai/configs/settings.py` and `drapixai_ai/docker/Dockerfile.fashn-stock`. The stock path is the baseline. Treat the following fine-tuned contract as a target until implemented and approved.

## Before dispatch

- [ ] Trace API → `drapixai_ai/api/ai_server.py` → `drapixai_ai/worker/gpu_worker.py` → engine. Validate explicit category and quality at each boundary. Map upper to `tops`, allowlisted lower to `bottoms` and approved full-body dresses to `one-piece` only after adding explicit engine support. Reject ambiguous, unsupported, sari or multilayer inputs before reserving work.
- [ ] Pass verified `garment_photo_type` with each job. Distinguish `flat-lay` catalog shots from `model` images. Resolve `auto` only with a supported, tested classifier or native implementation. Reject uncertain inputs. Include resolved type, package digest, category, quality, dimensions, seed and render settings in cache identity.
- [ ] Require a versioned manifest binding package ID, architecture, base revision, checkpoint, auxiliary artifacts, preprocessing, scorer, supported cells and runtime to approved SHA-256 digests. Verify against the trusted release pin before load and readiness. Extend `deploy/scripts/verify-model-artifacts.py` and `drapixai_ai/services/lower_body_artifacts.py` tests for missing, swapped, incompatible and corrupt files. Fail closed without stock fallback.

## Measure and decide

- [ ] Target Linux RTX PRO 6000 Blackwell, 96 GB VRAM, CUDA 12.8 and PyTorch 2.11. Start at one worker and one image. Batch only compatible jobs after profiling each cell with the inference skill.
- [ ] Check width × height Standard 576×864 and HD 864×1296 against the checkpoint. Rebuild RoPE positions for the actual patch grid and conditioning offsets. Verify aspect padding and inverse crop. At fixed patch stride HD has 2.25× image tokens and about 5.06× dense image-to-image attention pairs. Measure actual memory and timing.
- [ ] In `drapixai_ai/quality/tryon_scorer.py` test nonnegative finite weights totaling 1.00 within numerical tolerance per profile. Calibrate optional ArcFace identity, SigLIP garment similarity and DINOv2 local-detail hooks against blinded labels on separate calibration data. Require approved rights and consent. Discard embeddings. Block missing required metrics and keep `drapixai_ai/services/output_safety.py` as a veto.
- [ ] Run root Python and try-on checks. Report routing, digest, per-cell defects, false accepts/rejects and open evidence gaps. Follow the human matrix in `AGENTS.md`.

**Never** resize a Standard result to claim HD, guess RoPE scale, silently route to tops, tune on the release set or approve a model from aggregate scores.
