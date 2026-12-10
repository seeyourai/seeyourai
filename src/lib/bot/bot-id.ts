// An agent's permanent ID: `agent_` and 32 hex digits, a random UUID's 128 bits, so two installs (or one moved to
// shared storage) never produce the same one. Chosen over a bare UUID so it reads as an agent's in a log or a
// path and cannot be mistaken for a computer's (`host_…`, lib/system/computer-id.ts), and over a short ID
// because nothing here is typed by a person: people use the username. It is kept as BOT_ID in the agent's
// declaration (bots/<name>.env), next to BOT_DISPLAY_NAME, and never changes. Today everything on disk is
// still keyed by the agent's current name (its folder, mail box, tmux session); re-keying by ID is a later step.
// IDs made before the rename start with `bot_` and stay valid and unchanged: they are read and accepted, never
// rewritten. New IDs start with `agent_`.
// Part of the dashboard's sources only as a plain string, so it imports nothing but crypto.

import { randomUUID } from 'node:crypto'

export const BOT_ID_KEY = 'BOT_ID'
export const AGENT_ID_RE = /^(agent|bot)_[0-9a-f]{32}$/
export const BOT_ID_RE = AGENT_ID_RE

export const newAgentId = (): string => `agent_${randomUUID().replaceAll('-', '')}`
export const newBotId = newAgentId
