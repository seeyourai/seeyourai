#!/usr/bin/env bash
# Run one suite of the eval slice with `claude plugin eval`. Usage:
#   evals/run.sh --no-publish --suite <suite> [--model haiku|sonnet] [--runs N] [--record] [--compare <sha|last>] [-- extra runner flags]
# Suites: triggers, isolation, brain-tidy, svm-cli (skill + CLI arm), svm-mcp (MCP arm), agent-package, recall (does a saved memory change a fresh session), dreaming (does the nightly consolidation lose a fact), recall-session-start (recall, but `claude -p` run directly with no pointer: does CLAUDE.md load by itself), start-load (no model: start-up size of fixture brains), remembers (a 300-note brain, 40 questions in everyday words: one 0-100 score; --search [--cmd "<command>"] runs no model), unasked (does an agent act on a rule nobody mentions, fresh and deep in a long session: one 0-100 score; --hook "<command>" adds a note picker).
# --live (agent-package only): run `claude -p` the way a worker starts a job (the worker's own argv and settings, skills live via --plugin-dir, the Skill tool) instead of the plugin runner with a prompt pointer.
# --record appends the run to the ledger outside the repo; --compare <sha|last> shows the change per case and fails on a drop of 1/3 or more (evals/README.md).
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

no_publish=0 suite=triggers model="" runs="" skip_gate=0 live=0 extra=() sum_flags=()
while [ $# -gt 0 ]; do
  case "$1" in
    --no-publish) no_publish=1 ;;
    --publish-report) echo "refusing: --publish-report is not allowed here" >&2; exit 2 ;;
    --suite) suite="$2"; shift ;;
    --model) model="$2"; shift ;;
    --runs) runs="$2"; shift ;;
    --skip-isolation-gate) skip_gate=1 ;;
    --live) live=1 ;;
    --record) sum_flags+=(--record) ;;
    --compare) sum_flags+=(--compare "$2"); shift ;;
    --) shift; extra+=("$@"); break ;;
    *) extra+=("$1") ;;
  esac
  shift
done
if [ "$no_publish" != 1 ]; then
  echo "refusing to run without --no-publish (the runner would publish transcripts to claude.ai)" >&2
  exit 2
fi
case "$suite" in triggers|isolation|brain-tidy|svm-cli|svm-mcp|agent-package|recall|dreaming|start-load|recall-session-start|remembers|unasked) ;; *) echo "unknown suite: $suite" >&2; exit 2 ;; esac

# start-load runs no model and needs no plugin folder: it measures fixture brains with the framework's own code.
if [ "$suite" = start-load ]; then
  exec bun "$here/start-load/measure.ts" ${sum_flags[@]+"${sum_flags[@]}"}
fi

# remembers: --search runs a search command over the generated brain (no model, seconds); without it, a `claude -p` session per
# question in a fresh copy of the brain, after the isolation gate. It scores and records itself (evals/remembers/run.ts).
if [ "$suite" = remembers ]; then
  case " ${extra[*]-} " in
    *" --search "*) exec bun "$here/remembers/run.ts" ${extra[@]+"${extra[@]}"} ${sum_flags[@]+"${sum_flags[@]}"} ;;
  esac
  if ! command -v claude >/dev/null 2>&1; then echo "skipped: the claude CLI is not on PATH (--search runs without it)"; exit 0; fi
  if [ "$skip_gate" != 1 ]; then
    echo "== isolation gate =="
    env -u EVALS_WORK "$0" --no-publish --suite isolation --runs 1 >&2 || { echo "isolation gate failed: not running $suite" >&2; exit 3; }
  fi
  out="${EVALS_WORK:-$(mktemp -d "${TMPDIR:-/tmp}/sya-evals.XXXXXX")}"
  rflags=(--out "$out" --model "${model:-haiku}")
  [ -n "$runs" ] && rflags+=(--runs "$runs")
  exec bun "$here/remembers/run.ts" "${rflags[@]}" ${extra[@]+"${extra[@]}"} ${sum_flags[@]+"${sum_flags[@]}"}
fi

# unasked: a `claude -p` session per scenario, fresh and deep (resumed turns), after the isolation gate. It scores and records
# itself (evals/unasked/run.ts); --hook "<command>", --depth, --warmups, --nightly and --only pass through.
if [ "$suite" = unasked ]; then
  if ! command -v claude >/dev/null 2>&1; then echo "skipped: the claude CLI is not on PATH"; exit 0; fi
  if [ "$skip_gate" != 1 ]; then
    echo "== isolation gate =="
    env -u EVALS_WORK "$0" --no-publish --suite isolation --runs 1 >&2 || { echo "isolation gate failed: not running $suite" >&2; exit 3; }
  fi
  out="${EVALS_WORK:-$(mktemp -d "${TMPDIR:-/tmp}/sya-evals.XXXXXX")}"
  rflags=(--out "$out" --model "${model:-haiku}")
  [ -n "$runs" ] && rflags+=(--runs "$runs")
  exec bun "$here/unasked/run.ts" "${rflags[@]}" ${extra[@]+"${extra[@]}"} ${sum_flags[@]+"${sum_flags[@]}"}
fi

# recall-session-start runs `claude -p` directly in a fresh copy of the fixture brain (no plugin runner, no system-prompt pointer).
if [ "$suite" = recall-session-start ]; then
  if ! command -v claude >/dev/null 2>&1; then echo "skipped: the claude CLI is not on PATH"; exit 0; fi
  out="${EVALS_WORK:-$(mktemp -d "${TMPDIR:-/tmp}/sya-evals.XXXXXX")}"
  bun "$here/session-start/run.ts" --out "$out" --model "${model:-haiku}" --runs "${runs:-3}" ${extra[@]+"${extra[@]}"}
  rc=0
  bun "$here/summarize.ts" "$out/result-$suite.json" --suite "$suite" --model "${model:-haiku}" ${sum_flags[@]+"${sum_flags[@]}"} || rc=$?
  [ "$rc" = 6 ] && echo "$suite: the pass rule failed (see the PASS/FAIL lines above)" >&2
  echo "result: $out/result-$suite.json"
  exit "$rc"
fi

# agent-package --live: the worker's own flags (agent-package/live.ts reuses jobArgs + jobSettings); the package is unpacked with live skills.
if [ "$live" = 1 ]; then
  [ "$suite" = agent-package ] || { echo "--live is only for --suite agent-package" >&2; exit 2; }
  if ! command -v claude >/dev/null 2>&1; then echo "skipped: the claude CLI is not on PATH"; exit 0; fi
  out="${EVALS_WORK:-$(mktemp -d "${TMPDIR:-/tmp}/sya-evals.XXXXXX")}"
  mkdir -p "$out/evals"
  bun "$here/check-cases.ts" "$here/cases/agent-package" >&2 || { echo "stopping: a case file of the agent-package suite does not load" >&2; exit 4; }
  cp -R "$here/cases/agent-package" "$out/evals/agent-package"
  cp "$here/cases/seed.sh" "$out/evals/seed.sh"
  bun build --compile "$here/agent-package/build.ts" --outfile "$out/evals/pkg-build" >/dev/null
  bun "$here/agent-package/live.ts" --out "$out" --evals "$out/evals" --model "${model:-haiku}" --runs "${runs:-3}" ${extra[@]+"${extra[@]}"}
  rc=0
  bun "$here/summarize.ts" "$out/result-agent-package-live.json" --suite agent-package-live --model "${model:-haiku}" ${sum_flags[@]+"${sum_flags[@]}"} || rc=$?
  [ "$rc" = 6 ] && echo "agent-package live: the pass rule failed (see the PASS/FAIL lines above)" >&2
  echo "result: $out/result-agent-package-live.json"
  exit "$rc"
fi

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
  dreaming) copy_skill memory-consolidation || { echo "skipped: .agents/skills/memory-consolidation is not in this checkout"; exit 0; } ;;
esac

# A case file the runner cannot load is skipped by it with only a note, which would quietly shrink the suite: stop instead.
bun "$here/check-cases.ts" "$here/cases/$suite" >&2 || { echo "stopping: a case file of the $suite suite does not load" >&2; exit 4; }
cp -R "$here/cases/$suite" "$plugin/evals/$suite"
flags=(--ablation none --trust-plugin --no-publish --output-dir "$work/results/$suite" --json "$work/result-$suite.json" --max-cost-usd "${EVALS_MAX_COST_USD:-6}" --keep-temp)
[ -n "$model" ] && flags+=(--model "$model")
[ -n "$runs" ] && flags+=(--runs "$runs")

if [ "$suite" != triggers ] && [ "$suite" != isolation ]; then
  cp "$here/cases/seed.sh" "$plugin/evals/seed.sh"
  if [ "$suite" = recall ] || [ "$suite" = dreaming ]; then
    : # the fixture brain is copied by each scaffold: no binary needed
  elif [ "$suite" = agent-package ]; then
    # The packer itself builds each case's package, so a case sees the layout a worker gives a job.
    bun build --compile "$here/agent-package/build.ts" --outfile "$plugin/evals/pkg-build" >/dev/null
  else
    bun build --compile "$repo/src/cli.ts" --outfile "$plugin/evals/sya-bin" >/dev/null
  fi
  flags+=(--scaffold)
fi
case "$suite" in
  isolation|svm-cli) flags+=(--allow-tools Bash) ;;
  brain-tidy|agent-package|dreaming) flags+=(--allow-tools Bash Write Edit) ;;
  recall) flags+=(--allow-tools Bash Read Glob Grep) ;;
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
  # The gate makes its own work folder: EVALS_WORK (set by matrix.sh) would point it at this run's folder.
  env -u EVALS_WORK "$0" --no-publish --suite isolation --runs 1 >&2 || { echo "isolation gate failed: not running $suite" >&2; exit 3; }
fi

echo "work dir: $work"
rc=0
set +e
claude plugin eval "$plugin" "${flags[@]}" ${extra[@]+"${extra[@]}"} 2>&1 | tee "$work/runner-$suite.log"
rc=${PIPESTATUS[0]}
set -e
# The runner keeps each run's folder (/private/tmp/e-XXXXXX, sealed). summarize removes them by exact path, read from the result
# and from the runner's own "kept <path>" lines (so a run that stopped early leaves none behind either).
set +e
bun "$here/summarize.ts" "$work/result-$suite.json" --cleanup --kept-log "$work/runner-$suite.log" --suite "$suite" --model "${model:-default}" ${sum_flags[@]+"${sum_flags[@]}"} | tee "$work/summary-$suite.txt"
# A --compare that found a drop of 1/3 or more exits 1 from summarize; without --compare its exit is not the run's verdict.
sum_rc=${PIPESTATUS[0]}
set -e
if [ "$sum_rc" = 6 ]; then echo "$suite: the pass rule failed (see the PASS/FAIL lines above)" >&2; rc=6
elif [ "$sum_rc" != 0 ] && [ ${#sum_flags[@]} -gt 0 ]; then echo "summary: a case dropped by 1/3 or more against the ledger" >&2; rc=5; fi
# After the run: a case file the runner dropped, or one that is missing from its result, fails the run.
if grep -q "Couldn't load" "$work/runner-$suite.log"; then echo "runner could not load a case file: failing the run" >&2; rc=4; fi
case " ${extra[*]-} " in
  *" --case "*|*" --tag "*) ;;
  *) if [ -f "$work/result-$suite.json" ]; then bun "$here/check-cases.ts" "$here/cases/$suite" --result "$work/result-$suite.json" >&2 || rc=4; else echo "no result file: failing the run" >&2; rc=4; fi ;;
esac
echo "result: $work/result-$suite.json (runner exit $rc)"
exit "$rc"
