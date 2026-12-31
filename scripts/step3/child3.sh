#!/usr/bin/env bash
# Run from the clean qualification checkout. No default execution.
set -euo pipefail
umask 077
ROOT=/srv/step3
COMMIT=$(git rev-parse HEAD)
export DRAPIXAI_ENV=offline-evaluation
unset DRAPIXAI_STEP3_EXECUTE
if (( $# < 1 || $# > 3 )); then exit 2; fi
task=$1
mode=${2:-preflight}
if [[ "$mode" != execute && "$mode" != preflight ]]; then exit 2; fi
if (( $# == 3 )) && [[ "$task:$mode:$3" != soak:execute:--resume ]]; then exit 2; fi
driver=local
inputs="$ROOT/pairs"
case "$task" in
  speed) driver=staging; inputs="$ROOT/routes" ;;
  parity) driver=staging ;;
  matrix|burst|soak) ;;
  *) exit 2 ;;
esac
export DRAPIXAI_STEP3_PROFILE="$ROOT/profiles/$task.json"
DRAPIXAI_STEP3_APPROVAL_SHA256=$(cat "$ROOT/approved/$task.sha256")
export DRAPIXAI_STEP3_APPROVAL_SHA256
node scripts/step3/cli.mjs "$task" --dry-run --inputs "$inputs"
node scripts/step3/cli.mjs "$task" --preflight --adapter "$driver" --inputs "$inputs"
if [ "$mode" = execute ]; then
  DRAPIXAI_STEP3_EXECUTE="$task@$COMMIT" node scripts/step3/cli.mjs "$task" \
    --execute --adapter "$driver" --inputs "$inputs" --out "$ROOT/runs/$COMMIT-$task" "${@:3}"
fi
