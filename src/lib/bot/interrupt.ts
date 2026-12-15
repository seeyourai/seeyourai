// Interrupt: stop what an agent is doing right now, the way Esc does in Claude Code, instead of
// a "stop" message it only reads after its turn. Only when Claude Code itself says a turn is
// running, read where it writes (readScreen), never from an answer that quotes "esc to interrupt":
// an idle pane is left alone, because Esc there clears the input box (twice: opens the rewind
// menu). A question or permission prompt is left alone too: Esc would answer it, and the
// dashboard has its own buttons for those.

import { ON_A_TURN, readScreen } from '../claude/turn.ts'

export type InterruptState = 'interrupted' | 'not working' | 'on a prompt' | 'not supported' | 'not running' | 'unreadable'

export interface InterruptResult { ok: boolean; state: InterruptState; detail: string }

export interface InterruptDeps {
  /** The tmux session (an agent's, or a clone's). */
  session: string
  /** False: another tool (not Claude Code) runs in the pane; nothing is sent. */
  claudeCode: boolean
  has: (session: string) => Promise<boolean>
  capture: (session: string) => Promise<string | null>
  /** Press Escape in the pane; false = tmux refused. */
  escape: (session: string) => Promise<boolean>
}

const result = (state: InterruptState, detail: string): InterruptResult => ({ ok: state === 'interrupted', state, detail })

export async function interruptAgent(d: InterruptDeps): Promise<InterruptResult> {
  if (!d.claudeCode) return result('not supported', 'interrupt works for Claude Code only')
  if (!(await d.has(d.session))) return result('not running', 'no tmux session for it')
  const pane = await d.capture(d.session)
  if (pane === null) return result('unreadable', 'its screen could not be read')
  const screen = readScreen(pane)
  if (screen.idle) return result('not working', 'it is not working on a turn right now')
  if (screen.why !== ON_A_TURN.why) return result('on a prompt', 'a question or permission prompt is open: answer it instead')
  if (!(await d.escape(d.session))) return result('unreadable', 'tmux refused the Escape key')
  return result('interrupted', 'Escape sent: its turn stops now')
}
