#!/usr/bin/env bun
/**
 * telegram: a bot's Telegram chat, as a channel of seeyourai (`server:telegram`).
 *
 * seeyourai's copy of Anthropic's official Telegram plugin, with patches: see ./telegram.ts and
 * ./UPSTREAM.md. Messages arrive as <channel source="telegram" chat_id="…" message_id="…"
 * user="…" ts="…">, with the plugin's tools: reply, react, edit_message, download_attachment.
 * State (access.json, inbox/, the token's .env) is the bot's TELEGRAM_STATE_DIR, as for the plugin.
 *
 * A module that serves from the moment it is loaded, like the other channel servers
 * (`seeyourai internal channel telegram` imports it).
 */
import { startTelegramChannel } from './telegram.ts'

try {
  await startTelegramChannel({ background: true })
} catch (e) {
  process.stderr.write(`telegram channel: ${e instanceof Error ? e.message : e}\n`)
  process.exit(1)
}
