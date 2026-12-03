#!/usr/bin/env bash
# Example NOTIFY_CMD — send a message to Telegram via the Bot API.
#
# To use: copy this somewhere (e.g. config/notify.sh, which is gitignored) and
# point NOTIFY_CMD at it in config/bot.env. It reads the token + chat id from an
# env file OUTSIDE this repo so no secret is ever committed.
#
# The env file (default ~/.config/seeyourai/telegram.env, chmod 600) must set:
#   TELEGRAM_BOT_TOKEN=123456:ABC...
#   TELEGRAM_CHAT_ID=111111111
#
# This uses the Bot API sendMessage endpoint, independent of any getUpdates
# poller a channel plugin runs — so it won't conflict with a live bot.

set -u

MSG="${1:?usage: notify-telegram.sh <message>}"
ENV_FILE="${TELEGRAM_ENV_FILE:-$HOME/.config/seeyourai/telegram.env}"

[ -r "$ENV_FILE" ] || exit 0
# shellcheck disable=SC1090
. "$ENV_FILE"
[ -n "${TELEGRAM_BOT_TOKEN:-}" ] && [ -n "${TELEGRAM_CHAT_ID:-}" ] || exit 0

curl -sS --max-time 10 \
  "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage" \
  --data-urlencode "chat_id=${TELEGRAM_CHAT_ID}" \
  --data-urlencode "text=${MSG}" \
  >/dev/null 2>&1 || true

exit 0
