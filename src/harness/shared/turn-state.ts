// Busy, idle or waiting, as a program's own hooks write it: one small file, one shape for every program with hooks.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { HarnessStatus } from '../adapter.ts'

export type TurnStateName = 'busy' | 'idle' | 'waiting'

export interface TurnState {
  state: TurnStateName
  /** ms since epoch, when a hook wrote it. */
  at: number
  conversationId?: string
  transcriptPath?: string
  /** The model agy says it called, e.g. "gemini-4-hydrogen-medium". */
  model?: string
}

/** A state file's text, or undefined when it is not one. */
export function parseTurnState(text: string | null): TurnState | undefined {
  if (!text) return undefined
  try {
    const v = JSON.parse(text) as TurnState
    return (v.state === 'busy' || v.state === 'idle' || v.state === 'waiting') && typeof v.at === 'number' ? v : undefined
  } catch {
    return undefined
  }
}

/** A busy state older than this is not believed: the hook that would have ended it may never have run (a crash). */
export const BUSY_BELIEVED_MS = 30 * 60_000

/** A missing completion hook can leave a busy state behind after the turn ends. */
export function atRest(s: TurnState, now: number): boolean {
  return s.state === 'idle' || (s.state === 'busy' && now - s.at > BUSY_BELIEVED_MS)
}

/** On a turn right now? true / false, or undefined when nothing says (no state yet, or a busy too old to trust). */
export function turnWorking(s: TurnState | undefined, now: number): boolean | undefined {
  if (!s) return undefined
  if (s.state === 'busy') return now - s.at <= BUSY_BELIEVED_MS ? true : undefined
  return s.state === 'waiting'
}

/** A program's `status` when its hooks write this file. */
export const statusFrom = (file: string) => (stateDir: string, now = Date.now()): HarnessStatus => {
  const st = parseTurnState(readState(stateDir, file))
  return { working: turnWorking(st, now) === true, ...(st?.model ? { model: st.model, at: st.at } : {}) }
}

/** A state file's text, or null when nothing was said yet. */
export function readState(stateDir: string, file: string): string | null {
  try {
    return readFileSync(join(stateDir, file), 'utf8')
  } catch {
    return null
  }
}
