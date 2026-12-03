#!/bin/bash
# From a checkout to a bot that answers, with the real Claude Code: install, doctor,
# new, a message and its reply on the dashboard's chat and on the Talk thread,
# restart, stop, start, remove. Costs a few short messages on your plan.
#
#   tests/acceptance/first-bot.sh            # everything in a temp folder, its own ports and tmux
#   KEEP=1 tests/acceptance/first-bot.sh     # leave the folder (and print it) for a look
#
# It never uses ~/.seeyourai, port 4300, cron, launchd or your tmux. It does use your
# Claude sign-in. Run it on a machine (or account) that is signed in, not in CI.
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
T="$(mktemp -d /tmp/syai-acc.XXXXXX)" || exit 1
BOT=acceptbot
export SEEYOURAI_HOME="$T/home" SEEYOURAI_NO_PATH=1 SEEYOURAI_PORT="${PORT:-4391}" SEEYOURAI_APP_PORT=off TMUX_TMPDIR="$T/tmux"
# No unit to find: an account with the dashboard installed would have its own one restarted.
export SEEYOURAI_LAUNCHAGENTS="$T/agents" SEEYOURAI_SYSTEMD_USER="$T/units"
unset TMUX TMUX_PANE SEEYOURAI_BINDIR BOT_MAIL_DIR BOT_NAME BOT_DIR BOT_ENV ANTHROPIC_API_KEY
mkdir -p "$TMUX_TMPDIR"
BH="$SEEYOURAI_HOME/bin/seeyourai"
URL="http://127.0.0.1:$SEEYOURAI_PORT"
PATH="$PATH:$HOME/.bun/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin"
fails=0

step() { printf '\n== %s\n' "$1"; t0=$SECONDS; }
ok()   { printf 'ok    %s (%ss)\n' "$1" $((SECONDS - t0)); }
bad()  { printf 'FAIL  %s\n' "$1"; fails=$((fails + 1)); }
run()  { # name, expected exit code, command...
  local name="$1" want="$2" out code; shift 2
  out="$("$@" 2>&1 </dev/null)"; code=$?
  printf '%s\n' "$out" | sed 's/^/      /'
  if [ "$code" = "$want" ]; then ok "$name"; else bad "$name: exit $code, expected $want"; fi
}
die() { bad "$1"; exit 1; }

listener() { lsof -nP -iTCP:"$SEEYOURAI_PORT" -sTCP:LISTEN -t 2>/dev/null | head -1; }
cleanup() {
  [ -x "$BH" ] && "$BH" stop "$BOT" >/dev/null 2>&1 </dev/null
  tmux kill-server >/dev/null 2>&1   # TMUX_TMPDIR is ours, TMUX is unset
  # Only the dashboard this run started: its process is tied to this run's home.
  local pid; pid="$(listener)"
  if [ -n "$pid" ] && ps eww -o command= -p "$pid" | grep -qF "SEEYOURAI_HOME=$SEEYOURAI_HOME"; then kill "$pid" 2>/dev/null; fi
  if [ "${KEEP:-}" = 1 ]; then echo "kept: $T"; else rm -rf "$T"; fi
  echo; if [ "$fails" = 0 ]; then echo "PASS"; else echo "FAILED: $fails"; fi
  [ "$fails" = 0 ] || exit 1
}
trap cleanup EXIT

# A message on a chat thread, then wait for the bot's own line with the word in it.
ask() { # thread, word
  local body i
  body="$(printf '{"text":"Reply with exactly this one word and nothing else: %s"}' "$2")"
  curl -fsS -m 10 -X POST -H 'content-type: application/json' -d "{\"id\":\"$1\"}" "$URL/api/chat/$BOT/threads" >/dev/null || { bad "$1: no thread"; return; }
  curl -fsS -m 10 -X POST -H 'content-type: application/json' -d "$body" "$URL/api/chat/$BOT/threads/$1/send" >/dev/null || { bad "$1: send refused"; return; }
  for i in $(seq 1 90); do
    if curl -fsS -m 10 "$URL/api/chat/$BOT/threads/$1" | W="$2" bun -e '
        const { messages } = await Bun.stdin.json()
        process.exit(messages.some(m => m.direction === "out" && String(m.text).includes(process.env.W)) ? 0 : 1)' 2>/dev/null; then
      ok "$1: answered"; return; fi
    sleep 2
  done
  bad "$1: no answer in 180 s"; "$BH" peek "$BOT" </dev/null 2>&1 | tail -15 | sed 's/^/      /'
}

[ -z "$(listener)" ] || die "port $SEEYOURAI_PORT is in use; set PORT"

step install;  run "install.sh" 0 "$ROOT/install.sh"
[ -x "$BH" ] || die "no command was installed"
step doctor;   "$BH" doctor </dev/null 2>&1 | sed 's/^/      /' # cron and the service are rightly missing here
step new;      run "new" 0 "$BH" new "$BOT" --dir "$T/bot" --purpose "You are a test bot. Answer in one word, with your reply tool." --yes --no-alias
[ "$fails" = 0 ] || exit 1 # nothing below can work without it
[ -f "$T/bot/AGENTS.md" ] || die "no bot folder"
step chat;     ask main PELICAN
step talk;     ask voice HERON
step restart;  run "restart" 0 "$BH" restart "$BOT"; run "up again" 0 "$BH" start "$BOT"; ask main CURLEW
step stop;     run "stop" 0 "$BH" stop "$BOT"
sleep 20; "$BH" list </dev/null | grep -q "$BOT.*stopped" && ok "stays stopped" || bad "came back after stop"
step start;    run "start" 0 "$BH" start "$BOT"; ask main PLOVER
step remove;   run "remove" 0 "$BH" remove "$BOT" --stop
[ ! -e "$SEEYOURAI_HOME/bots/$BOT.env" ] && ok "declaration gone" || bad "declaration left"
[ -f "$T/bot/AGENTS.md" ] && ok "its folder stays" || bad "its folder is gone"
tmux has-session -t "=$BOT" 2>/dev/null && bad "still running" || ok "not running"
