// Why a queued job has not started on the computer it waits for, in true words: that computer is away, every place is taken, or it is
// too busy. For a job that waits for its reviewer (job-files.ts helper_wait), and for the reason a job nobody took ends with. Which of these it is: job-route-kit.ts waitStateOf.

import { computerLabel } from '../lib/core/local-worker.ts'
import { inUseWords, noNewJobWords } from './in-use.ts'
import { seenWords } from './job-store.ts'

export type WaitState =
  /** The owner switched it off (switched-off.ts). */
  | { is: 'off' }
  /** Not connected now; when it was last heard from, if ever. */
  | { is: 'away'; lastSeen: number | null }
  | { is: 'full'; running: number }
  /** Someone is using it, so it runs fewer jobs, and that many run. */
  | { is: 'in-use'; most: number }
  /** Places free, but its memory, CPU or disk is over the owner's share; `usage`: "memory 41% · CPU 89%". */
  | { is: 'busy'; usage: string | null }
  /** Nothing says it has no room: it takes the job at its next request. */
  | { is: 'free' }

/** "waiting for room on demo-linux (memory 41% · CPU 89%)". */
export function waitingWords(computer: string, s: WaitState | null, now: number): string {
  const name = computerLabel(computer)
  if (s?.is === 'off') return `waiting: ${name} is switched off`
  if (s?.is === 'away') return `waiting for ${name}, which is not connected (${s.lastSeen === null ? 'not seen since this computer started' : `last seen ${seenWords(now - s.lastSeen)}`})`
  if (s?.is === 'full') return `waiting for a free place on ${name} (all ${s.running} taken)`
  if (s?.is === 'in-use') return `waiting: ${inUseWords(name, s.most)}`
  if (s?.is === 'busy') return `waiting for room on ${name}${s.usage ? ` (${s.usage})` : ''}`
  return `waiting for ${name} to take it`
}

/** What a computer that is there did instead of taking the job, in words that follow its name; null when it is away or nothing is known. */
export const notTakenWords = (s: WaitState | null): string | null =>
  !s || s.is === 'away' ? null : s.is === 'off' ? 'is switched off' : s.is === 'full' ? `had no free place for it (all ${s.running} taken)` : s.is === 'in-use' ? `had no room for it (someone was using it, so it started ${noNewJobWords(s.most).replace(/runs?$/, 'ran')})` : s.is === 'busy' ? `had no room for it${s.usage ? ` (${s.usage})` : ''}` : 'is connected but did not take it'
