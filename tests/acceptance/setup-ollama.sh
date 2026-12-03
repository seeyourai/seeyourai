#!/bin/bash
# Setup on Ollama, as the page does it, with a real Ollama and Claude Code: qwen3.5:2b
# (pulled, or the one that is there), a copy of it with room, a bot, one message and
# any answer. No Claude plan is used.
#
#   tests/acceptance/setup-ollama.sh            # everything in a temp folder, its own port and tmux
#   KEEP=1 tests/acceptance/setup-ollama.sh     # leave the folder (and print it) for a look
#
# It LOADS A MODEL: about 5 GB of memory. Not on a small machine that runs other bots.
# It never uses ~/.seeyourai, port 4300, cron, launchd or your tmux. It asks your Ollama
# at its default address; the model stays there, a copy this run made is removed.
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
T="$(mktemp -d /tmp/syai-ollama.XXXXXX)" || exit 1
BOT=ollamabot
MODEL="${MODEL:-qwen3.5:2b}"
OLLAMA=http://127.0.0.1:11434
export SEEYOURAI_HOME="$T/home" SEEYOURAI_NO_PATH=1 SEEYOURAI_PORT="${PORT:-4393}" SEEYOURAI_APP_PORT=off SEEYOURAI_TLS_PORT="${TLS_PORT:-4394}" TMUX_TMPDIR="$T/tmux"
# No unit to find: an account with the dashboard installed would have its own one restarted.
export SEEYOURAI_LAUNCHAGENTS="$T/agents" SEEYOURAI_SYSTEMD_USER="$T/units"
unset TMUX TMUX_PANE SEEYOURAI_BINDIR BOT_MAIL_DIR BOT_NAME BOT_DIR BOT_ENV ANTHROPIC_API_KEY
mkdir -p "$TMUX_TMPDIR"
BH="$SEEYOURAI_HOME/bin/seeyourai"
URL="http://127.0.0.1:$SEEYOURAI_PORT"
PATH="$PATH:$HOME/.bun/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin"
fails=0
COPY=

step() { printf '\n== %s\n' "$1"; t0=$SECONDS; }
ok()   { printf 'ok    %s (%ss)\n' "$1" $((SECONDS - t0)); }
bad()  { printf 'FAIL  %s\n' "$1"; fails=$((fails + 1)); }
die()  { bad "$1"; exit 1; }
get()  { curl -fsS -m 30 "$URL$1"; }
post() { curl -sS -m 120 -X POST -H 'content-type: application/json' -d "$2" "$URL$1"; }
js()   { bun -e "const d = await Bun.stdin.json(); const v = $1; console.log(v === undefined || v === null ? '' : v)" 2>/dev/null; }

listener() { lsof -nP -iTCP:"$SEEYOURAI_PORT" -sTCP:LISTEN -t 2>/dev/null | head -1; }
cleanup() {
  [ -x "$BH" ] && "$BH" stop "$BOT" >/dev/null 2>&1 </dev/null
  tmux kill-server >/dev/null 2>&1   # TMUX_TMPDIR is ours, TMUX is unset
  # Only the dashboard this run started: its process is tied to this run's home.
  local pid; pid="$(listener)"
  if [ -n "$pid" ] && ps eww -o command= -p "$pid" | grep -qF "SEEYOURAI_HOME=$SEEYOURAI_HOME"; then kill "$pid" 2>/dev/null; fi
  [ -n "$COPY" ] && curl -fsS -m 30 -X DELETE -d "{\"model\":\"$COPY\"}" "$OLLAMA/api/delete" >/dev/null 2>&1 && echo "removed the copy $COPY"
  if [ "${KEEP:-}" = 1 ]; then echo "kept: $T"; else rm -rf "$T"; fi
  echo; if [ "$fails" = 0 ]; then echo "PASS"; else echo "FAILED: $fails"; fi
  [ "$fails" = 0 ] || exit 1
}
trap cleanup EXIT

[ -z "$(listener)" ] || die "port $SEEYOURAI_PORT is in use; set PORT"
[ -z "$(lsof -nP -iTCP:"$SEEYOURAI_TLS_PORT" -sTCP:LISTEN -t 2>/dev/null)" ] || die "port $SEEYOURAI_TLS_PORT is in use; set TLS_PORT"
curl -fsS -m 5 "$OLLAMA/api/version" >/dev/null 2>&1 || die "Ollama does not answer at $OLLAMA. Install it (https://ollama.com/download) and start it."

step install
"$ROOT/install.sh" 2>&1 </dev/null | sed 's/^/      /'
[ -x "$BH" ] || die "no command was installed"
"$BH" list >/dev/null 2>&1 </dev/null   # starts the dashboard
for _ in $(seq 1 20); do get /healthz >/dev/null 2>&1 && break; sleep 1; done
"$BH" setup </dev/null | sed 's/^/      /'
[ "${PIPESTATUS[0]}" = 1 ] && ok "setup without a terminal says what is missing" || bad "setup without a terminal: expected exit 1"

step "model $MODEL"
OUT="$(post /api/setup/pull "{\"model\":\"$MODEL\"}")"
[ -z "$(printf '%s' "$OUT" | js d.error)" ] || die "pull: $(printf '%s' "$OUT" | js d.error)"
last=
while :; do
  P="$(get /api/setup)" || die "the dashboard stopped answering"
  state="$(printf '%s' "$P" | js d.pull.state)"
  now="$(printf '%s' "$P" | js "(d.pull.step ?? '') + (d.pull.total ? ' ' + Math.floor(10 * d.pull.done / d.pull.total) * 10 + '%' : '')")"
  [ "$now" = "$last" ] || { echo "      $now"; last="$now"; }
  [ "$state" = running ] || break
  sleep 2
done
[ "$state" = done ] && ok "here" || die "pull: $state: $(printf '%s' "$P" | js d.pull.detail)"
had="$(curl -fsS -m 10 "$OLLAMA/api/tags")" && [ -n "$(printf '%s' "$had" | js 'Array.isArray(d.models) ? 1 : ""')" ] || die "Ollama did not list its models"
OUT="$(post /api/setup/model "{\"model\":\"$MODEL\"}")"
NAME="$(printf '%s' "$OUT" | js d.model)"
[ -n "$NAME" ] || die "copy: $OUT"
echo "      $(printf '%s' "$OUT" | js d.did)"
# Ours to remove: it says it made it, and it was not there before.
if [ "$(printf '%s' "$OUT" | js 'd.made === true')" = true ] && [ "$(printf '%s' "$had" | N="$NAME" js 'd.models.some(m => m.name.replace(/:latest$/, "") === process.env.N.replace(/:latest$/, ""))')" = false ]; then COPY="$NAME"; fi
[ "$(printf '%s' "$OUT" | js 'd.context >= 32768')" = true ] && ok "$NAME has room" || die "context: $OUT"

step bot
"$BH" new "$BOT" --dir "$T/bot" --purpose "You are a test bot. Answer in one short sentence." \
  --provider ollama --model "$NAME" --context "$(printf '%s' "$OUT" | js d.context)" --replies text --no-thinking --no-remote-control --yes --no-alias 2>&1 </dev/null | sed 's/^/      /'
code="${PIPESTATUS[0]}"
[ "$code" = 0 ] && ok "up" || { bad "new: exit $code"; get "/api/setup/screen/$BOT" | js d.screen?.text | sed 's/^/      /'; exit 1; }

step "one message, five minutes"
post "/api/chat/$BOT/threads" '{"id":"voice"}' >/dev/null
post "/api/chat/$BOT/threads/voice/send" '{"text":"Hello! Who are you?"}' >/dev/null || die "send refused"
for _ in $(seq 1 100); do
  A="$(get "/api/chat/$BOT/threads/voice" | js 'd.messages.find(m => m.direction === "out" && !m.unmatched && !m.unsure && !/^\[See Your AI\]/.test(String(m.text)))?.text')"
  [ -n "$A" ] && break
  sleep 3
done
if [ -n "$A" ]; then echo "      $A"; ok "answered"; else bad "no answer in 5 min"; "$BH" peek "$BOT" </dev/null 2>&1 | tail -15 | sed 's/^/      /'; fi
"$BH" setup </dev/null | sed 's/^/      /'
[ "${PIPESTATUS[0]}" = 0 ] && ok "setup says it is done" || bad "setup: expected exit 0"
