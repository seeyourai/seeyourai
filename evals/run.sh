#!/usr/bin/env bash
# Run one suite of the eval slice with `claude plugin eval`. Usage:
#   evals/run.sh --no-publish --suite <suite> [--model haiku|sonnet] [--runs N] [-- extra runner flags]
# Suites: triggers, isolation, brain-tidy, svm-cli (skill + CLI arm), svm-mcp (MCP arm), agent-package.
#
# The runner publishes its HTML report to claude.ai by default, and transcripts can show paths
# and names, so this script refuses to run unless --no-publish is passed. It builds a throwaway
# plugin folder in a temp directory (copies of the skills under test, the suite's cases, a compiled
# CLI, and for svm-mcp the prototype server) and evaluates that. Nothing in the repo changes.
#
# Suites that run commands (everything but triggers) first run the isolation case and stop if a
# run can reach the live dashboard or the real home.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/.." && pwd)"

no_publish=0 suite=triggers model="" runs="" skip_gate=0 extra=()
while [ $# -gt 0 ]; do
  case "$1" in
    --no-publish) no_publish=1 ;;
    --publish-report) echo "refusing: --publish-report is not allowed here" >&2; exit 2 ;;
    --suite) suite="$2"; shift ;;
    --model) model="$2"; shift ;;
    --runs) runs="$2"; shift ;;
    --skip-isolation-gate) skip_gate=1 ;;
    --) shift; extra+=("$@"); break ;;
    *) extra+=("$1") ;;
  esac
  shift
done
if [ "$no_publish" != 1 ]; then
  echo "refusing to run without --no-publish (the runner would publish transcripts to claude.ai)" >&2
  exit 2
fi
case "$suite" in triggers|isolation|brain-tidy|svm-cli|svm-mcp|agent-package) ;; *) echo "unknown suite: $suite" >&2; exit 2 ;; esac

# EVALS_EXTRA_SKILLS: a folder with more skills to copy in (for a skill not merged yet).
copy_skill() { # name
  for base in "$repo/.agents/skills" "${EVALS_EXTRA_SKILLS:-/nonexistent}"; do
    if [ -d "$base/$1" ]; then cp -R "$base/$1" "$plugin/skills/$1"; return 0; fi
  done
  return 1
}

work="${EVALS_WORK:-$(mktemp -d "${TMPDIR:-/tmp}/sya-evals.XXXXXX")}"
plugin="$work/plugin"
mkdir -p "$plugin/.claude-plugin" "$plugin/skills" "$plugin/evals"
cat > "$plugin/.claude-plugin/plugin.json" <<'J'
{ "name": "sya-evals", "version": "0.0.0", "description": "Throwaway wrapper around the built-in skills, for evals only." }
J

case "$suite" in
  triggers) copy_skill seeyourai; copy_skill claude-plan-limits ;;
  brain-tidy)
    if ! copy_skill brain-tidy; then echo "skipped: .agents/skills/brain-tidy is not in this checkout yet"; exit 0; fi ;;
  svm-cli) copy_skill seeyourai ;;
esac

cp -R "$here/cases/$suite" "$plugin/evals/$suite"
flags=(--ablation none --trust-plugin --no-publish --output-dir "$work/results/$suite" --json "$work/result-$suite.json" --max-cost-usd "${EVALS_MAX_COST_USD:-6}" --keep-temp)
[ -n "$model" ] && flags+=(--model "$model")
[ -n "$runs" ] && flags+=(--runs "$runs")

if [ "$suite" != triggers ] && [ "$suite" != isolation ]; then
  cp "$here/cases/seed.sh" "$plugin/evals/seed.sh"
  if [ "$suite" = agent-package ]; then
    # The packer itself builds each case's package, so a case sees the layout a worker gives a job.
    bun build --compile "$here/agent-package/build.ts" --outfile "$plugin/evals/pkg-build" >/dev/null
  else
    bun build --compile "$repo/src/cli.ts" --outfile "$plugin/evals/sya-bin" >/dev/null
  fi
  flags+=(--scaffold)
fi
case "$suite" in
  isolation|svm-cli) flags+=(--allow-tools Bash) ;;
  brain-tidy|agent-package) flags+=(--allow-tools Bash Write Edit) ;;
  svm-mcp)
    bun build --compile "$here/mcp/server.ts" --outfile "$work/mcp-server" >/dev/null
    cat > "$plugin/.mcp.json" <<J
{ "mcpServers": { "sya": { "command": "$work/mcp-server", "env": {
  "SYA_MCP_HOME": "$work/sya-evals-mcp-home", "SYA_BIN": "$plugin/evals/sya-bin", "SYA_SEED_SH": "$plugin/evals/seed.sh" } } } }
J
    flags+=(--allow-real-servers --allow-tools 'mcp__plugin_sya-evals_sya__*') ;;
esac

if [ "$suite" != triggers ] && [ "$suite" != isolation ] && [ "$skip_gate" != 1 ]; then
  echo "== isolation gate =="
  "$0" --no-publish --suite isolation --runs 1 >&2 || { echo "isolation gate failed: not running $suite" >&2; exit 3; }
fi

echo "work dir: $work"
rc=0
claude plugin eval "$plugin" "${flags[@]}" ${extra[@]+"${extra[@]}"} || rc=$?
bun "$here/summarize.ts" "$work/result-$suite.json" --cleanup | tee "$work/summary-$suite.txt" || true
echo "result: $work/result-$suite.json (runner exit $rc)"
exit "$rc"
