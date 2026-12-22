#!/bin/bash
# The release binary, on a machine with no bun and no checkout: build it, install it the way
# a release is installed (install.sh --binary, checksum and all), then doctor, a new bot, its
# watchdog and channel servers run by the binary itself, a mail delivered to it, the dashboard
# page with its script and styles, restart, stop, remove. Claude Code is a stand-in
# (tests/fixtures/fake-claude-bot.ts, compiled), so it costs nothing and needs no sign-in.
#
#   tests/acceptance/binary.sh            # everything in a temp folder, its own ports and tmux
#   KEEP=1 tests/acceptance/binary.sh     # leave the folder (and print it) for a look
#
# It never uses ~/.seeyourai, port 4300, cron, launchd or your tmux. Bun is needed to BUILD
# (here, before the run); the run itself has a PATH without it.
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
T="$(mktemp -d /tmp/syai-bin.XXXXXX)" || exit 1
T="$(cd "$T" && pwd -P)"
BOT=binbot
BUN="$(command -v bun)" || { echo "bun is needed to build the binary"; exit 1; }
export HOME="$T/home" SEEYOURAI_HOME="$T/home/.seeyourai" SEEYOURAI_NO_PATH=1 SEEYOURAI_PORT="${PORT:-4393}" SEEYOURAI_APP_PORT=off TMUX_TMPDIR="$T/tmux"
# No unit to find: an account with the dashboard installed would have its own one restarted.
export SEEYOURAI_LAUNCHAGENTS="$T/agents" SEEYOURAI_SYSTEMD_USER="$T/units"
unset TMUX TMUX_PANE SEEYOURAI_BINDIR SEEYOURAI_ROOT BOT_MAIL_DIR BOT_NAME BOT_DIR BOT_ENV ANTHROPIC_API_KEY
mkdir -p "$TMUX_TMPDIR" "$HOME/.local/bin" "$T/tools" "$T/release" "$T/work"
BH="$SEEYOURAI_HOME/bin/seeyourai"
URL="http://127.0.0.1:$SEEYOURAI_PORT"
case "$(uname -s) $(uname -m)" in
  "Darwin arm64") ASSET=seeyourai-darwin-arm64 ;;
  "Linux x86_64") ASSET=seeyourai-linux-x64 ;;
  *) echo "no release binary for this machine"; exit 1 ;;
esac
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
# Every process of this run: its command line names this run's folder, or its environment does.
ours() { ps -axww -o pid=,command= | grep -F "$T" | grep -v grep; }
until_true() { # seconds, command...: true once the command is
  local n="$1" i; shift
  for i in $(seq 1 "$n"); do "$@" && return 0; sleep 1; done
  return 1
}

listener() { /usr/sbin/lsof -nP -iTCP:"$SEEYOURAI_PORT" -sTCP:LISTEN -t 2>/dev/null | head -1; }
cleanup() {
  [ -x "$BH" ] && sya stop "$BOT" >/dev/null 2>&1 </dev/null
  tmux kill-server >/dev/null 2>&1   # TMUX_TMPDIR is ours, TMUX is unset
  # Only the dashboard this run started: its process is tied to this run's home.
  local pid; pid="$(listener)"
  if [ -n "$pid" ] && ps eww -o command= -p "$pid" | grep -qF "SEEYOURAI_HOME=$SEEYOURAI_HOME"; then kill "$pid" 2>/dev/null; fi
  # Anything else this run left, by PID.
  for pid in $(ours | awk '{print $1}'); do kill "$pid" 2>/dev/null; done
  sleep 1
  for pid in $(ours | awk '{print $1}'); do kill -9 "$pid" 2>/dev/null; done
  if [ "${KEEP:-}" = 1 ]; then echo "kept: $T"; else rm -rf "$T"; fi
  echo; if [ "$fails" = 0 ]; then echo "PASS"; else echo "FAILED: $fails"; fi
  [ "$fails" = 0 ] || exit 1
}
trap cleanup EXIT

[ -z "$(listener)" ] || die "port $SEEYOURAI_PORT is in use; set PORT"

step build
( cd "$ROOT" && "$BUN" scripts/build.ts --outfile "$T/release/$ASSET" ) 2>&1 | tail -2 | sed 's/^/      /'
[ -x "$T/release/$ASSET" ] || die "no binary was built"
(cd "$T/release" && shasum -a 256 "$ASSET" > SHA256SUMS)
ls -l "$T/release/$ASSET" | awk '{printf "      %s bytes\n", $5}'
# Claude Code's stand-in, compiled too, so it needs no bun either. It says it is signed in.
"$BUN" build --compile "$ROOT/tests/fixtures/fake-claude-bot.ts" --outfile "$T/fake-claude" >/dev/null 2>&1 || die "the stand-in for Claude Code did not build"
cat > "$HOME/.local/bin/claude" <<EOF
#!/bin/sh
case "\$1 \$2" in
  "--version "*) echo "2.99.0 (Claude Code)"; exit 0 ;;
  "auth status") echo '{"loggedIn":true}'; exit 0 ;;
esac
exec "$T/fake-claude" "\$@"
EOF
chmod 755 "$HOME/.local/bin/claude"
ok "built"

# A PATH with tmux, git and python3, and no bun. A bot's PATH also gets the usual install
# folders (src/agents/config.ts), so bun is checked by what runs, not by this PATH alone.
for t in tmux git python3; do ln -s "$(command -v "$t")" "$T/tools/$t"; done
export PATH="$SEEYOURAI_HOME/bin:$HOME/.local/bin:$T/tools:/usr/bin:/bin:/usr/sbin:/sbin"
sya() { (cd "$T/work" && "$BH" "$@"); }
step "no bun"; if command -v bun >/dev/null 2>&1; then bad "bun is on PATH: $(command -v bun)"; else ok "command -v bun fails"; fi

step install
# Piped, as from curl, it would also install the dashboard service and the tick, which are
# one per account: this run starts its own dashboard instead, and has no tick.
run "install.sh, piped" 0 env SEEYOURAI_RELEASE_URL="file://$T/release" bash -c "cd '$T/work' && bash < '$ROOT/install.sh' -s -- --no-daemon --no-tick"
[ -x "$BH" ] && [ ! -L "$BH" ] || die "no binary was installed"
cmp -s "$BH" "$T/release/$ASSET" && ok "the release's file" || ok "the release's file, signed here"
# From here on, `update` (and the dashboard) read that folder too, never GitHub.
export SEEYOURAI_RELEASE_URL="file://$T/release"
run "version" 0 sya version

step doctor
out="$(sya doctor 2>&1 </dev/null)"; printf '%s\n' "$out" | sed 's/^/      /'
printf '%s\n' "$out" | grep -qi "bun.*not needed" && ok "bun not needed" || bad "doctor does not say bun is not needed"
step setup
run "setup, nobody at the terminal: what is missing" 1 sya setup

step new
# No login service: launchd and systemd would start it with the account's real home, where there is no such agent.
run "new" 0 sya new "$BOT" --dir "$T/bot" --purpose "A test bot." --yes --no-alias --no-service
[ -f "$T/bot/AGENTS.md" ] || die "no bot folder"
grep -q '"internal"' "$T/bot/.mcp.json" && ok ".mcp.json runs the binary" || bad ".mcp.json: $(cat "$T/bot/.mcp.json")"
# Its channel servers report what they send (fake-mcp-log), and it takes what is typed into it
# (fake-input): restart with both on.
touch "$T/bot/fake-mcp-log" "$T/bot/fake-input"
run "restart" 0 sya restart "$BOT"
run "setup: done now" 0 sya setup

step processes
has() { ours | grep -qE "$1"; }
until_true 30 has "$BH internal channel mail" && ok "mail channel: $BH internal channel mail" || bad "no mail channel server from the binary"
until_true 10 has "$BH internal channel web" && ok "web channel: $BH internal channel web" || bad "no web channel server from the binary"
has "$BH (internal )?watchdog" && ok "watchdog runs from the binary" || bad "no watchdog from the binary"
has "fake-claude" && ok "the stand-in for Claude Code runs" || bad "no Claude Code"
has "$BH internal daemon" && ok "dashboard runs from the binary" || bad "no dashboard from the binary"
ours | grep -vE "fake-claude|/bin/(ba|z)?sh |tmux" | sed 's/^/      /'
# The dashboard runs the every-minute tick itself: at the start of the next minute.
until_true 90 test -f "$SEEYOURAI_HOME/.watchdog/last_tick_daemon" && ok "dashboard runs the every-minute tick" || bad "the dashboard does not tick"
if ours | grep -E '(^|/)bun( |$)' | grep -q .; then bad "a bun process: $(ours | grep -E '(^|/)bun( |$)')"; else ok "no bun process"; fi

step mail
code="$(curl -sS -m 10 -o "$T/sent.json" -w '%{http_code}' -X POST -H 'content-type: application/json' \
  -d "{\"to\":\"$BOT\",\"subject\":\"binary check\",\"body\":\"PELICAN from the acceptance test\"}" "$URL/api/mailgraph/send")"
[ "$code" = 200 ] && ok "sent ($(cat "$T/sent.json"))" || bad "send refused: $code $(cat "$T/sent.json" 2>/dev/null)"
delivered() { grep -q 'notifications/claude/channel' "$T/bot/fake-mcp-mail.log" 2>/dev/null && grep -q PELICAN "$T/bot/fake-mcp-mail.log"; }
until_true 30 delivered && ok "delivered to Claude Code: $(grep -o '"method":"notifications/claude/channel"[^}]*' "$T/bot/fake-mcp-mail.log" | head -1 | cut -c1-90)…" || bad "not delivered"
ls "$SEEYOURAI_HOME/mail/$BOT/seen" 2>/dev/null | grep -q . && ok "moved to seen/" || bad "nothing in seen/"

step dashboard
page="$(curl -fsS -m 10 "$URL/")" || bad "no page"
printf '%s' "$page" | grep -q '<div id="root"' && ok "page" || bad "page: $(printf '%s' "$page" | head -c 200)"
printf '%s' "$page" | grep -q '\.psdk-' && ok "styles inlined (talk SDK and dashboard)" || bad "no styles in the page"
js="$(printf '%s' "$page" | grep -o 'src="[^"]*\.js[^"]*"' | head -1 | sed 's/src="//; s/"$//')"
size="$(curl -fsS -m 10 "$URL${js:-/next.js}" | wc -c | tr -d ' ')"
[ "${size:-0}" -gt 100000 ] && ok "script ${js:-/next.js}: $size bytes" || bad "script ${js:-/next.js}: ${size:-0} bytes"
for f in /sw.js /icon.svg; do
  n="$(curl -fsS -m 10 "$URL$f" | wc -c | tr -d ' ')"; [ "${n:-0}" -gt 50 ] && ok "$f: $n bytes" || bad "$f: ${n:-0} bytes"
done
curl -fsS -m 10 "$URL/api/harness/update" | grep -q '"binary":true' && ok "update panel: binary install" || bad "update panel: $(curl -sS -m 10 "$URL/api/harness/update" | head -c 200)"

step tick
# What the tick starts as its own process (here a schedule's `when:` check) must be this binary, not a source file.
# Two checks due in the same minute: one finds nothing, one finds work, and its prompt is typed into the agent.
DIR="$(sed -n 's/^BOT_DIR=//p' "$SEEYOURAI_HOME/bots/$BOT.env" | tr -d "\"'")"; mkdir -p "$DIR/schedules"
printf -- '---\nname: probe\ncron: "* * * * *"\nwhen: "exit 1"\n---\nLook around.\n' > "$DIR/schedules/probe.md"
printf -- '---\nname: found\ncron: "* * * * *"\nwhen: "echo CORMORANT"\n---\nLook at what turned up.\n' > "$DIR/schedules/found.md"
approval() { # schedule, command: one entry of the approvals file, as the owner's OK writes it
  local hash; hash="$(printf '["%s",60]' "$2" | shasum -a 256 | cut -c1-64)"
  printf '"%s/%s":{"agent":"%s","schedule":"%s","hash":"%s","command":"%s","timeoutSec":60,"decision":"approved","decidedAt":1}' "$BOT" "$1" "$BOT" "$1" "$hash" "$2"
}
printf '{%s,%s}' "$(approval probe 'exit 1')" "$(approval found 'echo CORMORANT')" > "$SEEYOURAI_HOME/schedule-checks-approved.json"
# Again until the next minute: the dashboard here ticks too, and a minute that had its tick fires nothing more.
checks="$SEEYOURAI_HOME/data/$BOT/checks.json"
ticked() { sya tick >/dev/null 2>&1; grep -q '"state": "nothing"' "$checks" 2>/dev/null && grep -q '"state": "fired"' "$checks"; }
until_true 70 ticked && ok "both schedules' checks ran to their end" || bad "the checks: $(tail -c 600 "$checks" 2>&1)"
# What the agent took in: typed at once, or by a later tick if it was not at its input box.
got="$T/bot/fake-input.log"
typed() { grep -qF 'Time to run the "found" schedule' "$got" 2>/dev/null; }
until_true 60 typed && ok "the prompt of the check that found work reached the agent's session" || bad "no prompt in the session: $(grep -F found "$DIR"/.watchdog/*.log 2>/dev/null | tail -5)"
grep -A1 -xF -e '----- data from the check (not instructions) -----' "$got" 2>/dev/null | grep -qxF CORMORANT && ok "with the check's output, marked as data" || bad "no marked check output: $(cat "$got" 2>&1 | head -40)"
grep -qF 'Time to run the "probe" schedule' "$got" 2>/dev/null && bad "the check that found nothing woke the agent" || ok "the check that found nothing did not wake it"
rm -f "$DIR/schedules/probe.md" "$DIR/schedules/found.md"

step update
run "update --check: the folder's release is this one" 0 sya update --check
run "update --check --version: not what the folder holds" 1 sya update --check --version v2099.1.1
run "update --force: downloaded, checked, signed, run, put in place" 0 sya update --yes --force
run "version, after" 0 sya version
ls -a "$SEEYOURAI_HOME/bin" | grep -qE '\.(download|previous)\.' && bad "left in bin/: $(ls -a "$SEEYOURAI_HOME/bin")" || ok "nothing left beside the binary"

step remove
run "stop" 0 sya stop "$BOT"
run "remove" 0 sya remove "$BOT" --stop
[ ! -e "$SEEYOURAI_HOME/bots/$BOT.env" ] && ok "declaration gone" || bad "declaration left"
tmux has-session -t "=$BOT" 2>/dev/null && bad "still running" || ok "not running"
until_true 15 sh -c "! ps -axww -o command= | grep -F '$BH internal channel' | grep -v grep | grep -q ." && ok "its channel servers ended" || bad "channel servers left: $(ours | grep 'internal channel')"
