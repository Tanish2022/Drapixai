#!/usr/bin/env bash
# Provision stock weights while online, before switching to the offline runtime.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"
weights="${DRAPIXAI_FASHN_WEIGHTS_DIR:-$root/models/fashn-vton-1.5}"
export U2NET_HOME="$weights/garment-preprocessing"
HF_HUB_OFFLINE=0 python -m drapixai_ai.scripts.download_fashn_vton --weights-dir "$weights"
HF_HUB_OFFLINE=0 python -m drapixai_ai.scripts.prepare_output_safety --weights-dir "$weights"
mkdir -p "$U2NET_HOME"
python -c 'from rembg.sessions.u2net import U2netSession; U2netSession.download_models()'
printf '%s  %s\n' 8d10d2f3bb75ae3b6d527c77944fc5e7dcd94b29809d47a739a7a728a912b491 "$U2NET_HOME/u2net.onnx" | sha256sum --check --status
