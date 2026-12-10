// Send a slash command into a running bot's REPL from the dashboard. (Telegram reserves
// `/` for its own bot commands, so it cannot be typed there.)
//
// SAFETY: these agents run with --dangerously-skip-permissions. If the pane is BLOCKED on
// a permission dialog, Enter ANSWERS it, usually with yes, so that is always refused. If
// the pane is BUSY the keys wait in the input box: see WhenBusy.

import { looksBlockedOnPrompt } from './prompt-detect.ts'
import { showsTurn } from '../claude/turn.ts'

/** A command name: letters, digits, `_`/`-`, and `:` for plugin namespacing. */
const COMMAND_NAME = /^[A-Za-z0-9][A-Za-z0-9_:-]*$/

export type SendDecision =
  | { send: false; reason: 'not-running' | 'busy' | 'blocked' | 'invalid'; detail: string }
  | { send: true; text: string; queued: boolean }

/** When the pane is mid-turn: `queue` types it anyway and Claude Code submits it after the
 *  turn; `refuse` is for callers where later would be wrong (idle-clear). */
export type WhenBusy = 'queue' | 'refuse'

/** Operator input ("clear", "/compact focus on x") as the line to type, or a rejection. The
 *  COMMAND is charset-checked; a newline is rejected, because send-keys submits at it. */
export function normalizeCommand(raw: string): { ok: true; text: string } | { ok: false; detail: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false, detail: 'empty command' }
  if (/[\n\r]/.test(trimmed)) return { ok: false, detail: 'command must be a single line' }
  const body = trimmed.startsWith('/') ? trimmed.slice(1) : trimmed
  const spaceAt = body.indexOf(' ')
  const name = spaceAt === -1 ? body : body.slice(0, spaceAt)
  const args = spaceAt === -1 ? '' : body.slice(spaceAt + 1).trim()
  if (!COMMAND_NAME.test(name)) return { ok: false, detail: `not a valid command name: "${name}"` }
  return { ok: true, text: args ? `/${name} ${args}` : `/${name}` }
}

/**
 * May we type this command into this pane right now? `pane === null` (capture failed) and a
 * blocked pane are always refused, even with `queue`: Enter would answer a permission prompt.
 * A race remains: the pane can reach a prompt between our capture and the send-keys.
 */
export function decideSend(args: {
  raw: string
  pane: string | null
  running: boolean
  whenBusy?: WhenBusy
}): SendDecision {
  const norm = normalizeCommand(args.raw)
  if (!norm.ok) return { send: false, reason: 'invalid', detail: norm.detail }
  if (!args.running) return { send: false, reason: 'not-running', detail: 'no tmux session for this agent' }
  if (args.pane === null) return { send: false, reason: 'busy', detail: 'could not read the pane' }
  if (looksBlockedOnPrompt(args.pane)) {
    return {
      send: false,
      reason: 'blocked',
      detail: 'session is waiting on a permission prompt — Enter would answer it. Clear the prompt first.',
    }
  }
  if (showsTurn(args.pane, { spinner: false })) {
    if ((args.whenBusy ?? 'queue') === 'refuse') {
      return { send: false, reason: 'busy', detail: 'session is mid-turn — try again when it settles' }
    }
    return { send: true, text: norm.text, queued: true }
  }
  return { send: true, text: norm.text, queued: false }
}
