#!/usr/bin/env bash
# Run the agent-package suite across the harness matrix, then (unless --no-judge) have an Opus
# judge score the whole package against rubric.md. Usage:
#   evals/agent-package/matrix.sh [--legs claude-haiku,claude-sonnet,agy,codex] [--runs N] [--no-judge]
# Legs: claude-haiku and claude-sonnet run through `claude plugin eval` (evals/run.sh, always
# --no-publish, isolation-negative first). agy and codex are optional: a leg whose CLI is missing
# or whose plan is nearly used up prints "skipped: ..." and the matrix carries on.
# Results go to $EVALS_OUT (default: a new temp folder; its name is printed).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
legs="claude-haiku,claude-sonnet,agy,codex" runs="" judge=1
while [ $# -gt 0 ]; do
  case "$1" in
    --legs) legs="$2"; shift ;;
    --runs) runs="$2"; shift ;;
    --no-judge) judge=0 ;;
    *) echo "unknown flag: $1" >&2; exit 2 ;;
  esac
  shift
done
out="${EVALS_OUT:-$(mktemp -d "${TMPDIR:-/tmp}/sya-evals-matrix.XXXXXX")}"
mkdir -p "$out"
echo "results: $out"
IFS=, read -r -a list <<< "$legs"
for leg in "${list[@]}"; do
  echo "== leg: $leg =="
  case "$leg" in
    claude-haiku|claude-sonnet)
      EVALS_WORK="$out/$leg" "$here/../run.sh" --no-publish --suite agent-package --model "${leg#claude-}" ${runs:+--runs "$runs"} || echo "leg $leg: runner exit $? (see $out/$leg)" ;;
    agy|codex)
      bun "$here/other-harness.ts" "$leg" ${runs:+--runs "$runs"} --json "$out/other-$leg.json" || echo "leg $leg: failed to run (not counted)" ;;
    *) echo "unknown leg: $leg" >&2 ;;
  esac
done
if [ "$judge" = 1 ]; then bun "$here/judge.ts" "$out"; fi
