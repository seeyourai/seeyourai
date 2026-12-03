#!/bin/bash
# Speech to text, for real: what is missing, set it up, transcribe. Downloads 488 MB,
# and installs ffmpeg and whisper-cpp with Homebrew if they are missing: run it on a
# machine (or account) where that is wanted, not in CI.
#
#   tests/acceptance/speech.sh            # the model goes to a temp folder
#   KEEP=1 tests/acceptance/speech.sh     # leave the folder (and print it) for a look
#   ONLY_STATUS=1 tests/acceptance/speech.sh   # up to the first change: says what it would do
#
# It never uses ~/.seeyourai, ~/.local, a dashboard, cron, launchd or tmux. What
# Homebrew installs stays.
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
T="$(mktemp -d /tmp/syai-speech.XXXXXX)" || exit 1
# Port 1 is nobody's: no dashboard is asked.
export SEEYOURAI_HOME="$T/bh" SEEYOURAI_PORT=1 SEEYOURAI_APP_PORT=off
unset TMUX TMUX_PANE SEEYOURAI_FFMPEG SEEYOURAI_WHISPER SEEYOURAI_WHISPER_MODEL SEEYOURAI_WHISPER_MODEL_ALT BOT_MAIL_DIR BOT_NAME BOT_DIR BOT_ENV
PATH="$PATH:$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin"
BUN="$(command -v bun)" || { echo "bun is not on PATH"; exit 1; }
mkdir -p "$T/home"
MODEL="$T/home/.local/share/whisper/ggml-small.en.bin"
SHA=c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d
fails=0

# HOME decides where the model goes. Homebrew gets the same one: it only keeps its cache there.
bh()   { HOME="$T/home" "$BUN" "$ROOT/src/cli.ts" "$@"; }
step() { printf '\n== %s\n' "$1"; t0=$SECONDS; }
ok()   { printf 'ok    %s (%ss)\n' "$1" $((SECONDS - t0)); }
bad()  { printf 'FAIL  %s\n' "$1"; fails=$((fails + 1)); }
run()  { # name, expected exit code, command...
  local name="$1" want="$2" code; shift 2
  "$@" </dev/null > "$T/out" 2>&1; code=$?
  sed 's/^/      /' "$T/out"
  if [ "$code" = "$want" ]; then ok "$name"; else bad "$name: exit $code, expected $want"; fi
}
sha()  { if command -v shasum >/dev/null; then shasum -a 256 "$1"; else sha256sum "$1"; fi | cut -d' ' -f1; }
cleanup() {
  if [ "${KEEP:-}" = 1 ]; then echo "kept: $T"; else rm -rf "$T"; fi
  echo; if [ "$fails" = 0 ]; then echo "PASS"; else echo "FAILED: $fails"; fi
  [ "$fails" = 0 ] || exit 1
}
trap cleanup EXIT

step status;   run "not set up: exit 1" 1 bh speech
step "no yes"; run "no terminal, no --yes: refused" 1 bh speech setup
grep -q -- --yes "$T/out" && ok "says --yes" || bad "does not say --yes"
[ ! -e "$T/home/.local" ] && ok "nothing done" || bad "something was made"
[ "${ONLY_STATUS:-}" = 1 ] && exit 0

step setup;    run "setup --yes" 0 bh speech setup --yes
[ "$fails" = 0 ] || exit 1 # nothing below can work without it
grep -q "Speech to text works" "$T/out" && ok "says it works" || bad "does not say it works"
step model
[ -f "$MODEL" ] && [ "$(sha "$MODEL")" = "$SHA" ] && ok "the right file" || bad "$MODEL is not it"
[ ! -e "$MODEL.part" ] && ok "no part left" || bad "a part was left"
step status;   run "set up: exit 0" 0 bh speech
step again;    run "setup again: nothing to fetch" 0 bh speech setup --yes
grep -qi "download" "$T/out" && bad "downloaded again" || ok "not downloaded again"
step cut
head -c 1000000 "$MODEL" > "$T/cut" && mv "$MODEL" "$T/whole" && mv "$T/cut" "$MODEL"
run "half a model: the trial finds out" 1 bh speech setup --yes
grep -q "move it away" "$T/out" && ok "says what to do" || bad "does not say what to do"
[ "$(wc -c < "$MODEL" | tr -d ' ')" = 1000000 ] && ok "left alone" || bad "it was changed"
step "not a model"
echo "an error page" > "$MODEL"; run "not a model: exit 1" 1 bh speech
mv "$T/whole" "$MODEL.part"
run "set up again, from the whole part" 0 bh speech setup --yes
[ -f "$MODEL.old" ] && [ "$(sha "$MODEL")" = "$SHA" ] && ok "replaced, the old one kept" || bad "not replaced, or not kept"
[ ! -e "$T/home/.seeyourai" ] && ok "no ~/.seeyourai" || bad "made a ~/.seeyourai"
