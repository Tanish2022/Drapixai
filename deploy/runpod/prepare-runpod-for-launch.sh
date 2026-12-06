#!/usr/bin/env bash
set -Eeuo pipefail

APP_ROOT="${DRAPIXAI_APP_ROOT:-/workspace/drapixai}"
PYTHON_SHIM_DIR="${DRAPIXAI_PYTHON_SHIM_DIR:-/tmp/drapixai-python312}"
CURRENT_BRANCH="$(git -C "$APP_ROOT" branch --show-current 2>/dev/null || true)"
REPO_BRANCH="${DRAPIXAI_REPO_BRANCH:-${CURRENT_BRANCH}}"

log() {
  printf '\n[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

ensure_python_312_path() {
  if command -v python >/dev/null 2>&1; then
    if python - <<'PY' >/dev/null 2>&1
import sys
raise SystemExit(0 if sys.version_info[:2] == (3, 12) else 1)
PY
    then
      return
    fi
  fi

  if ! command -v python3.12 >/dev/null 2>&1; then
    echo "python3.12 is required. Use the approved PyTorch 2.11 CUDA 12.8 image." >&2
    exit 1
  fi

  mkdir -p "$PYTHON_SHIM_DIR"
  ln -sf "$(command -v python3.12)" "$PYTHON_SHIM_DIR/python"
  export PATH="$PYTHON_SHIM_DIR:$PATH"
}

model_assets_exist() {
  local weights="${DRAPIXAI_FASHN_WEIGHTS_DIR:-$APP_ROOT/models/fashn-vton-1.5}"
  [[ -f "$weights/model-manifest.json" && -f "$weights/model.safetensors" &&
     -f "$weights/dwpose/yolox_l.onnx" && -f "$weights/dwpose/dw-ll_ucoco_384.onnx" &&
     -f "$weights/human_parser/model.safetensors" && -f "$weights/human_parser/config.json" &&
     -f "$weights/output-safety/safety_checker/model.fp16.safetensors" &&
     -f "$weights/garment-preprocessing/u2net.onnx" ]]
}

main() {
  ensure_python_312_path
  cd "$APP_ROOT"

  local skip_model_download="${DRAPIXAI_SETUP_SKIP_MODEL_DOWNLOAD:-auto}"
  if [[ "${DRAPIXAI_SETUP_SKIP_MODEL_DOWNLOAD:-auto}" == "auto" ]]; then
    skip_model_download=0
    if model_assets_exist; then
      skip_model_download=1
    fi
  fi

  log "Preparing AI stack"
  DRAPIXAI_REPO_BRANCH="$REPO_BRANCH" \
  DRAPIXAI_SETUP_SKIP_MODEL_DOWNLOAD="$skip_model_download" \
  DRAPIXAI_SETUP_RUN_SMOKE="${DRAPIXAI_SETUP_RUN_SMOKE:-0}" \
    bash "$APP_ROOT/deploy/runpod/setup-fresh-runpod.sh"

  log "Preparing SDK/API stack"
  bash "$APP_ROOT/deploy/runpod/setup-sdk-api-stack.sh"

  cat <<EOF

============================================================
DrapixAI RunPod launch environment is ready
============================================================

AI:
  http://127.0.0.1:8080

API / SDK:
  http://127.0.0.1:8000

Place test assets:
  ${APP_ROOT}/runtime/test_assets/person.jpg
  ${APP_ROOT}/runtime/test_assets/garment.jpg

Run direct + SDK validation:
  cd ${APP_ROOT}
  bash deploy/runpod/run-launch-tryon-test.sh

EOF
}

main "$@"
