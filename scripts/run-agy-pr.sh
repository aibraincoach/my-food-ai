#!/usr/bin/env bash
# Run one AGY pass for a my-food-ai PR (docs/agy-review-procedure.md).
set -euo pipefail

PR="${1:?PR number required}"
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TIMEOUT="${AGY_TIMEOUT:-45m}"

cd "$REPO_ROOT"
MODEL="${AGY_MODEL:-$(node -p 'require("./config/agy-review-policy.json").preferred_models[0]')}"
EFFORT="${AGY_EFFORT:-$(node -p 'require("./config/agy-review-policy.json").effort')}"
git fetch origin --quiet
git fetch origin "pull/$PR/head" --quiet
HEAD=$(gh pr view "$PR" --json headRefOid --jq .headRefOid)
BASE=$(gh pr view "$PR" --json baseRefOid --jq .baseRefOid)
MERGE_BASE=$(git merge-base "$BASE" "$HEAD")

echo "PR #$PR head=$HEAD base=$BASE merge-base=$MERGE_BASE model=$MODEL effort=$EFFORT"

PACKET_PARENT="$(mktemp -d "${TMPDIR:-/tmp}/mfa-agy-pr-XXXXXXXX")"
OUT_DIR="$PACKET_PARENT/packet"

set +e
node scripts/review/agy-review.mjs \
  --base "$MERGE_BASE" \
  --head "$HEAD" \
  --pr "$PR" \
  --model "$MODEL" \
  --effort "$EFFORT" \
  --timeout "$TIMEOUT" \
  --out "$OUT_DIR"
STATUS=$?
set -e

OUT="$OUT_DIR/receipt.md"
if [[ -f "$OUT" ]]; then
  gh pr comment "$PR" --body-file "$OUT"
  echo "COMMENTED on PR #$PR from $OUT (agy-review exit $STATUS)"
else
  echo "No receipt at $OUT (agy-review exit $STATUS)" >&2
  if [[ "$STATUS" == 0 ]]; then exit 1; fi
fi
exit "$STATUS"
