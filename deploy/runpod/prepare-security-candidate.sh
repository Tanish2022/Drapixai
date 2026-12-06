#!/usr/bin/env bash
set -euo pipefail

# Build and audit the same pinned stock image used by the serving release.
# A disposable review tag keeps the result separate from any running service.
if [[ $# -ne 0 ]]; then
  echo "Usage: bash deploy/runpod/prepare-security-candidate.sh" >&2
  exit 2
fi
repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
bash "$repo_root/deploy/workstation/build-security-candidate.sh"
commit="$(git -C "$repo_root" rev-parse HEAD)"
image="${DRAPIXAI_RTX_SECURITY_CANDIDATE_TAG:-drapixai/ai:${commit}-rtx-security-candidate}"
DRAPIXAI_CONTAINER_SCAN_EVIDENCE="$repo_root/runtime/security-candidate/rtx-pro-6000/container-scan.json" \
  bash "$repo_root/deploy/scripts/scan-container-images.sh" "$image"
