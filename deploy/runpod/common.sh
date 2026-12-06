#!/usr/bin/env bash
set -euo pipefail

export DRAPIXAI_APP_ROOT="${DRAPIXAI_APP_ROOT:-/workspace/drapixai}"

DRAPIXAI_AI_ENV_FILE="${DRAPIXAI_AI_ENV_FILE:-$DRAPIXAI_APP_ROOT/deploy/env/ai.runpod.env}"
if [[ -f "$DRAPIXAI_AI_ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$DRAPIXAI_AI_ENV_FILE"
  set +a
fi

export DRAPIXAI_VENV="${DRAPIXAI_VENV:-$DRAPIXAI_APP_ROOT/.venv}"

if [[ -x "$DRAPIXAI_VENV/bin/python" ]]; then
  export VIRTUAL_ENV="$DRAPIXAI_VENV"
  export PATH="$DRAPIXAI_VENV/bin:$PATH"
fi
export DRAPIXAI_AI_VALIDATION_PROFILE="${DRAPIXAI_AI_VALIDATION_PROFILE:-ai}"

export DRAPIXAI_TRYON_ENGINE="${DRAPIXAI_TRYON_ENGINE:-fashn_vton}"
export DRAPIXAI_FASHN_WEIGHTS_DIR="${DRAPIXAI_FASHN_WEIGHTS_DIR:-$DRAPIXAI_APP_ROOT/models/fashn-vton-1.5}"
export DRAPIXAI_GARMENT_CACHE_DIR="${DRAPIXAI_GARMENT_CACHE_DIR:-$DRAPIXAI_APP_ROOT/runtime/garments}"
export DRAPIXAI_TRANSIENT_SPOOL_DIR="${DRAPIXAI_TRANSIENT_SPOOL_DIR:-/dev/shm/drapixai-tryon-spool}"
export DRAPIXAI_GPU_PRESET="${DRAPIXAI_GPU_PRESET:-runpod-a100}"
export DRAPIXAI_RUNTIME_CACHE_ROOT="${DRAPIXAI_RUNTIME_CACHE_ROOT:-$DRAPIXAI_APP_ROOT/runtime/cache}"
export HF_HOME="${HF_HOME:-$DRAPIXAI_RUNTIME_CACHE_ROOT/huggingface}"
export HUGGINGFACE_HUB_CACHE="${HUGGINGFACE_HUB_CACHE:-$HF_HOME/hub}"
export TRANSFORMERS_CACHE="${TRANSFORMERS_CACHE:-$HF_HOME/transformers}"
export TORCH_HOME="${TORCH_HOME:-$DRAPIXAI_RUNTIME_CACHE_ROOT/torch}"
export U2NET_HOME="${U2NET_HOME:-$DRAPIXAI_FASHN_WEIGHTS_DIR/garment-preprocessing}"
export PYTHONPATH="${DRAPIXAI_APP_ROOT}${PYTHONPATH:+:${PYTHONPATH}}"

if [[ "$DRAPIXAI_TRYON_ENGINE" != "fashn_vton" ]]; then
  echo "Unsupported engine. Set DRAPIXAI_TRYON_ENGINE=fashn_vton." >&2
  exit 1
fi
if ! printf '%s  %s\n' 8d10d2f3bb75ae3b6d527c77944fc5e7dcd94b29809d47a739a7a728a912b491 "$U2NET_HOME/u2net.onnx" | sha256sum --check --status; then
  echo "The pinned U2-Net garment preprocessor is missing or invalid in U2NET_HOME." >&2
  exit 1
fi

mkdir -p \
  "$DRAPIXAI_APP_ROOT/models" \
  "$DRAPIXAI_APP_ROOT/runtime/logs" \
  "$DRAPIXAI_GARMENT_CACHE_DIR" \
  "$DRAPIXAI_TRANSIENT_SPOOL_DIR" \
  "$DRAPIXAI_RUNTIME_CACHE_ROOT" \
  "$HF_HOME" \
  "$HUGGINGFACE_HUB_CACHE" \
  "$TRANSFORMERS_CACHE" \
  "$TORCH_HOME"

cd "$DRAPIXAI_APP_ROOT"
