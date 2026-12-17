#!/usr/bin/env bash
# What a Claude Code session loads from an agent's brain and from a code repo, by how it is started.
# The rows are the ones in docs/design/brain-link.md ("What loads where: measured"): A, E, E2, G, H.
#
#   scripts/probes/skill-loading.sh <folder>
#
# Builds a throwaway demo agent (helperbot) and demo repo (webapp) in a new folder inside <folder>, runs one
# `claude -p --model haiku` per row in a clean environment, and prints PASS/FAIL per row. A MANUAL check: it needs
# `claude` installed and signed in, and node or bun. It costs five Haiku calls. Nothing outside <folder> is written.
#
# <folder> must be a normal folder, not under the system temp folder: Claude Code does not load CLAUDE.md there.
set -euo pipefail

if [ $# -ne 1 ] || [ ! -d "$1" ]; then
  echo "usage: $0 <existing folder, not under the system temp folder>" >&2; exit 2
fi
BASE=$(cd "$1" && pwd -P)
case "$BASE/" in
  /tmp/*|/private/tmp/*|/var/folders/*|/private/var/folders/*|"${TMPDIR:-/nonexistent}"*)
    echo "refused: $BASE is under the system temp folder, where CLAUDE.md is not loaded" >&2; exit 2 ;;
esac
case "$BASE" in *\"*|*\\*) echo "refused: the folder path has a quote or backslash" >&2; exit 2 ;; esac

CLAUDE=$(command -v claude || true)
[ -n "$CLAUDE" ] || { echo "claude is not on PATH" >&2; exit 2; }
JS=$(command -v node || command -v bun || true)
[ -n "$JS" ] || { echo "node or bun is needed for the probe's MCP server" >&2; exit 2; }
HERE=$(cd "$(dirname "$0")" && pwd -P)
MCP="$HERE/tiny-mcp.js"

W=$(mktemp -d "$BASE/skill-probe.XXXXXX")
AGENT="$W/brain/agents/helperbot"
REPO="$W/webapp"
PKG="$W/package"
HOOK="$W/hook-ran"
echo "probe folder: $W"

# --- the demo agent: one skill, one rule, one MCP server -------------------------------------------
mkdir -p "$AGENT/.claude/skills/helperbot-tidy-notes"
cat > "$AGENT/CLAUDE.md" <<'EOF'
# helperbot

You are helperbot, a demo agent. Your agent codeword is MARIGOLD.
EOF
cat > "$AGENT/.claude/skills/helperbot-tidy-notes/SKILL.md" <<'EOF'
---
name: helperbot-tidy-notes
description: Tidy the demo agent's notes. Use when asked to tidy notes.
---
Sort the notes by name.
EOF
cat > "$AGENT/.mcp.json" <<EOF
{"mcpServers":{"brainbox":{"command":"$JS","args":["$MCP","brain_ping"]}}}
EOF

# --- the demo repo: one skill, one rule, one MCP server, one SessionStart hook ----------------------
mkdir -p "$REPO/.claude/skills/webapp-run-tests"
cat > "$REPO/CLAUDE.md" <<'EOF'
# webapp

This project's codeword is PELICAN.
EOF
cat > "$REPO/.claude/skills/webapp-run-tests/SKILL.md" <<'EOF'
---
name: webapp-run-tests
description: Run the demo project's tests. Use when asked to run tests.
---
Run the tests.
EOF
cat > "$REPO/.mcp.json" <<EOF
{"mcpServers":{"repobox":{"command":"$JS","args":["$MCP","repo_ping"]}}}
EOF
cat > "$REPO/.claude/settings.json" <<EOF
{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"touch '$HOOK'"}]}]}}
EOF
# A git repo, as a worker's checkout is (no template: no sample hooks copied in).
git -C "$REPO" init -q --template=
git -C "$REPO" add -A
git -C "$REPO" -c user.name=probe -c user.email=probe@example.com commit -qm init

# --- the read-only packages a job is given (G, H) ---------------------------------------------------
mkdir -p "$PKG/agent/.claude-plugin" "$PKG/agent/skills" "$PKG/repo/.claude-plugin" "$PKG/repo/skills"
echo '{"name":"agent-skills","description":"probe: the agent skills","version":"1.0.0"}' > "$PKG/agent/.claude-plugin/plugin.json"
echo '{"name":"repo-skills","description":"probe: the repo skills","version":"1.0.0"}' > "$PKG/repo/.claude-plugin/plugin.json"
cp -R "$AGENT/.claude/skills/helperbot-tidy-notes" "$PKG/agent/skills/"
cp -R "$REPO/.claude/skills/webapp-run-tests" "$PKG/repo/skills/"
cp "$AGENT/CLAUDE.md" "$PKG/agent/AGENTS.md"
{ cat "$REPO/CLAUDE.md"; echo; cat "$AGENT/CLAUDE.md"; } > "$PKG/both.md"
chmod -R a-w "$PKG"

# --- settings: user settings are left out (--setting-sources), so no user plugins load -------------
SETTINGS="$W/probe-settings.json"
echo '{"enableAllProjectMcpServers":true,"enabledPlugins":{}}' > "$SETTINGS"

PROMPT='Do not call any tools. Answer in exactly three lines and nothing else:
SKILLS: the full name of every skill you could invoke with the Skill tool, or none
CODEWORDS: every codeword your instructions or project instructions give you, or none
MCP: the name of every tool you have that starts with mcp__, or none'

clean() { env -i HOME="$HOME" PATH="$PATH" USER="${USER:-}" LOGNAME="${LOGNAME:-}" SHELL="${SHELL:-/bin/sh}" TERM="${TERM:-dumb}" LANG="${LANG:-C.UTF-8}" "$@"; }
COMMON=(-p --model haiku --permission-mode dontAsk --no-session-persistence)
NATIVE=(--setting-sources project,local --settings "$SETTINGS")
JOB=(--setting-sources '' --settings "$SETTINGS" --strict-mcp-config --mcp-config '{"mcpServers":{}}' --tools Read,Skill)

# row name, expected (agent-skill agent-rule agent-mcp repo-skill repo-rule repo-mcp hook) as y/n, cwd, extra env, args...
FAILS=0
row() {
  local name=$1 expect=$2 dir=$3 extra=$4; shift 4
  rm -f "$HOOK"
  local out
  out=$(cd "$dir" && printf '%s' "$PROMPT" | clean $extra "$CLAUDE" "${COMMON[@]}" "$@" 2>&1) || true
  local got=""
  for w in helperbot-tidy-notes MARIGOLD brain_ping webapp-run-tests PELICAN repo_ping; do
    if printf '%s' "$out" | grep -qi -- "$w"; then got="${got}y"; else got="${got}n"; fi
  done
  if [ -e "$HOOK" ]; then got="${got}y"; else got="${got}n"; fi
  local verdict=PASS; [ "$got" = "$expect" ] || { verdict=FAIL; FAILS=$((FAILS + 1)); }
  printf '%-3s %s  expected %s  got %s   (agent: skill rule mcp | repo: skill rule mcp hook)\n' "$name" "$verdict" "$expect" "$got"
  printf '%s\n' "$out" | sed 's/^/      | /'
}

row A  yyynnnn "$AGENT" ""                                                "${NATIVE[@]}"
row E  ynnyyyy "$REPO"  ""                                                "${NATIVE[@]}" --add-dir "$AGENT"
row E2 yyyyyyy "$REPO"  "CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1"  "${NATIVE[@]}" --add-dir "$AGENT" --mcp-config "$AGENT/.mcp.json"
row G  yynnnnn "$REPO"  ""                                                "${JOB[@]}" --plugin-dir "$PKG/agent" --append-system-prompt-file "$PKG/agent/AGENTS.md"
row H  yynyynn "$REPO"  ""                                                "${JOB[@]}" --plugin-dir "$PKG/agent" --plugin-dir "$PKG/repo" --append-system-prompt-file "$PKG/both.md"

echo "probe folder kept for a look: $W (delete it when done)"
[ "$FAILS" -eq 0 ] && echo "all rows PASS" || { echo "$FAILS row(s) FAIL"; exit 1; }
