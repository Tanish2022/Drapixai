#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/common.sh"

ENV_FILE="${1:-$DRAPIXAI_APP_ROOT/deploy/env/ai.runpod.env}"

redact_url_credentials() {
  printf '%s' "$1" | sed -E 's#(://)([^/@]+@)#\1[redacted]@#'
}

if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

bash "$SCRIPT_DIR/../scripts/validate-env.sh" "$DRAPIXAI_AI_VALIDATION_PROFILE"

echo "== Repo Version =="
if [[ -d "$DRAPIXAI_APP_ROOT/.git" ]]; then
  git -C "$DRAPIXAI_APP_ROOT" status -sb
  echo "branch=$(git -C "$DRAPIXAI_APP_ROOT" branch --show-current)"
  echo "commit=$(git -C "$DRAPIXAI_APP_ROOT" rev-parse --short=12 HEAD)"
  if [[ -n "${DRAPIXAI_EXPECTED_GIT_REF:-}" ]]; then
    expected_commit="$(git -C "$DRAPIXAI_APP_ROOT" rev-parse "${DRAPIXAI_EXPECTED_GIT_REF}^{commit}" 2>/dev/null || true)"
    current_commit="$(git -C "$DRAPIXAI_APP_ROOT" rev-parse HEAD)"
    if [[ -z "$expected_commit" ]]; then
      echo "Could not resolve DRAPIXAI_EXPECTED_GIT_REF=${DRAPIXAI_EXPECTED_GIT_REF}" >&2
      exit 1
    fi
    if [[ "$expected_commit" != "$current_commit" ]]; then
      echo "Repo is not at expected launch ref ${DRAPIXAI_EXPECTED_GIT_REF}." >&2
      echo "Expected: $expected_commit" >&2
      echo "Current:  $current_commit" >&2
      exit 1
    fi
  fi
else
  echo "Missing git repository at $DRAPIXAI_APP_ROOT" >&2
  exit 1
fi

echo
echo "== GPU =="
nvidia-smi || true

echo
echo "== Python =="
python --version
python - <<'PY'
import sys

if sys.version_info[:2] != (3, 12):
    raise SystemExit("Stock FASHN v1.5 requires the approved Python 3.12 runtime.")
PY

echo
echo "== Disk =="
df -h "$DRAPIXAI_APP_ROOT" || true

echo
echo "== Key Paths =="
echo "APP_ROOT=$DRAPIXAI_APP_ROOT"
echo "FASHN_WEIGHTS_DIR=$DRAPIXAI_FASHN_WEIGHTS_DIR"
echo "GARMENT_CACHE_DIR=$DRAPIXAI_GARMENT_CACHE_DIR"
echo "HF_HOME=$HF_HOME"
echo "TORCH_HOME=$TORCH_HOME"
echo "U2NET_HOME=$U2NET_HOME"

python "$DRAPIXAI_APP_ROOT/deploy/scripts/verify-model-artifacts.py" "$DRAPIXAI_FASHN_WEIGHTS_DIR"
python - "$DRAPIXAI_FASHN_WEIGHTS_DIR" <<'PY'
import sys
from pathlib import Path
from drapixai_ai.services.lower_body_artifacts import verify_lower_body_artifacts
from drapixai_ai.services.output_safety import verify_output_safety

root = Path(sys.argv[1])
verify_lower_body_artifacts(root)
verify_output_safety(root)
print("Stock model, parser, pose and output safety hashes verified.")
PY

echo "== Torch / CUDA =="
python - <<'PY'
import torch
print(f"torch={torch.__version__}")
print(f"cuda_available={torch.cuda.is_available()}")
if torch.cuda.is_available():
    print(f"cuda_device_count={torch.cuda.device_count()}")
    print(f"cuda_device_name={torch.cuda.get_device_name(0)}")
PY

echo
echo "== Pinned Python Stack =="
python - <<'PY'
from importlib import metadata


pins = {"torch": "2.11.0", "torchvision": "0.26.0", "fashn-vton": "1.5.0", "fashn-human-parser": "0.1.1"}
for package, expected in pins.items():
    actual = metadata.version(package).split("+")[0]
    if actual != expected:
        raise SystemExit(f"{package}: expected {expected}, found {actual}")
PY
python -m pip check

echo "== CPU Quality Regressions =="
python -m drapixai_ai.scripts.validate_garment_skin_detection
python -m drapixai_ai.scripts.validate_tryon_scorer_neutral_garments

echo
echo "== Launch Script Syntax =="
for script in \
  "$DRAPIXAI_APP_ROOT/deploy/scripts/smoke-test.sh" \
  "$DRAPIXAI_APP_ROOT/deploy/runpod/setup-fresh-runpod.sh" \
  "$DRAPIXAI_APP_ROOT/deploy/runpod/setup-sdk-api-stack.sh" \
  "$DRAPIXAI_APP_ROOT/deploy/runpod/start-redis.sh" \
  "$DRAPIXAI_APP_ROOT/deploy/runpod/start-all.sh" \
  "$DRAPIXAI_APP_ROOT/deploy/runpod/run-launch-tryon-test.sh"; do
  [[ -f "$script" ]] || { echo "Missing launch script: $script" >&2; exit 1; }
  bash -n "$script"
  echo "syntax ok: ${script#$DRAPIXAI_APP_ROOT/}"
done

python "$DRAPIXAI_APP_ROOT/deploy/runpod/validate_upper_body_50_tooling.py"
echo
echo "== Redis target =="
redact_url_credentials "$DRAPIXAI_REDIS_URL"

echo
echo "Preflight passed. Next:"
echo "1. bash deploy/runpod/start-all.sh"
echo "2. curl http://127.0.0.1:8080/health"
echo "3. curl http://127.0.0.1:8080/ready"
