// Send a slash command into a running bot's REPL from the dashboard. (Telegram reserves
// `/` for its own bot commands, so it cannot be typed there.)
//
// SAFETY: these agents run with --dangerously-skip-permissions. If the pane is BLOCKED on
// a dialog, Enter ANSWERS it, usually with yes, so that is always refused. Blocked means
// Claude Code's input box is not on screen (paneTypable), so a question in words nobody here
// knows is refused too. If the pane is BUSY the keys wait in the input box: see WhenBusy.

import { paneTypable } from './pane-free.ts'
import { showsTurn } from '../claude/turn.ts'

/** A command name: letters, digits, `_`/`-`, and `:` for plugin namespacing. */
const COMMAND_NAME = /^[A-Za-z0-9][A-Za-z0-9_:-]*$/

export type SendDecision =
  | { send: false; reason: 'not-running' | 'busy' | 'blocked' | 'draft' | 'invalid'; detail: string }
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
 * May we type this command into this pane right now? `pane` is captured with escapes.
 * `pane === null` (capture failed), a pane with no input box and one whose box holds someone's
 * draft are always refused, even with `queue`: Enter would answer a question, or send their words.
 * A race remains: the pane can reach a prompt between our capture and the send-keys.
 */
export function decideSend(args: {
  raw: string
  pane: string | null
  running: boolean
  whenBusy?: WhenBusy
  /** False: another agent tool (BOT_HARNESS) runs in the pane, which draws no input box. */
  claudeCode?: boolean
}): SendDecision {
  const norm = normalizeCommand(args.raw)
  if (!norm.ok) return { send: false, reason: 'invalid', detail: norm.detail }
  if (!args.running) return { send: false, reason: 'not-running', detail: 'no tmux session for this agent' }
  if (args.pane === null) return { send: false, reason: 'busy', detail: 'could not read the pane' }
  const typable = paneTypable(args.pane, { busyOk: true, claudeCode: args.claudeCode ?? true })
  if (typable === 'blocked') {
    return {
      send: false,
      reason: 'blocked',
      detail: 'session is not at its input box: a question is open (perhaps one seeyourai does not recognise), or it is still starting. Enter would answer it. Clear it first.',
    }
  }
  if (typable === 'draft') {
    return { send: false, reason: 'draft', detail: 'there is unsent text in its input box — send or clear it in its terminal first.' }
  }
  if (showsTurn(args.pane.replace(/\x1b\[[0-9;:]*m/g, ''), { spinner: false })) {
    if ((args.whenBusy ?? 'queue') === 'refuse') {
      return { send: false, reason: 'busy', detail: 'session is mid-turn — try again when it settles' }
    }
    return { send: true, text: norm.text, queued: true }
  }
  return { send: true, text: norm.text, queued: false }
}
