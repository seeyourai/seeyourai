// Whether an agent that was asked to restart onto new code may be restarted now (restart-after-update.ts), from its screen alone.
// Pure: the channel watch (channels/watch.ts) asks the same question.

import { lookAt } from '../screen/look.ts'

// Long on purpose: an idle prompt does not mean no work is in flight (background helpers, waits). The agent's
// own ready mark is the normal path; this is the fallback for an agent that never answers.
export const RESTART_GRACE_MS = 2 * 3600_000
export const RESTART_GIVE_UP_MS = 6 * 3600_000

export interface RestartPending {
  version: string
  askedAt: number
  /** When the agent said it is ready. */
  readyAt?: number
  /** The agent was launched without a shell tool, so it cannot run the ready command: it is restarted at its first quiet moment. */
  noShell?: boolean
}

export type RestartDecision = 'none' | 'wait-not-ready' | 'in-use' | 'busy' | 'blocked' | 'restart' | 'give-up'

/**
 * Pure: what to do with a pending ask right now. `pane` is captured with escapes. Idle means
 * Claude Code's empty input box is on screen (paneTypable): a question, also one in words
 * nobody here knows, or someone's unsent draft holds the restart, which would lose either.
 */
export function decideRestart(p: RestartPending | null, pane: string | null, now: number, inUse = false, claudeCode = true, turnOpen?: boolean): RestartDecision {
  if (!p) return 'none'
  const age = now - p.askedAt
  const t = lookAt(pane).typable({ claudeCode, turnOpen })
  const idle = t === 'free' && !lookAt(pane).background
  if (!idle) return age >= RESTART_GIVE_UP_MS ? 'give-up' : t === 'blocked' ? 'blocked' : 'busy'
  if (p.noShell) return inUse && age < RESTART_GRACE_MS ? 'in-use' : 'restart'
  if (p.readyAt === undefined && age < RESTART_GRACE_MS) return 'wait-not-ready'
  return 'restart'
}
