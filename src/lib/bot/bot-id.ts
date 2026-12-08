// A bot's permanent ID: `bot_` and 32 hex digits, a random UUID's 128 bits, so two installs (or one moved to
// shared storage) never produce the same one. Chosen over a bare UUID so it reads as a bot's in a log or a
// path and cannot be mistaken for a computer's (`host_…`, lib/system/computer-id.ts), and over a short ID
// because nothing here is typed by a person: people use the username. It is kept as BOT_ID in the bot's
// declaration (bots/<name>.env), next to BOT_DISPLAY_NAME, and never changes. Today everything on disk is
// still keyed by the bot's current name (its folder, mail box, tmux session); re-keying by ID is a later step.
// Part of the dashboard's sources only as a plain string, so it imports nothing but crypto.

import { randomUUID } from 'node:crypto'

export const BOT_ID_KEY = 'BOT_ID'
export const BOT_ID_RE = /^bot_[0-9a-f]{32}$/

export const newBotId = (): string => `bot_${randomUUID().replaceAll('-', '')}`
