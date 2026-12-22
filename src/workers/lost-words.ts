// What the dashboard and the terminal say of an open job that lost its worker (job-lost.ts). Pure, with no Node: the pages use it.

import { computerLabel } from '../lib/core/local-worker.ts'

/** The parts of a job these words need. */
export interface LostParts {
  status: string
  worker: string
  away?: { at: number }
  interrupted?: { at: number; lost?: { worker: string; at: number } }
}

/** "14:05", on the clock of whoever reads it. */
function clock(ms: number, tz?: string): string {
  return new Intl.DateTimeFormat('en-GB', { ...(tz ? { timeZone: tz } : {}), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms))
}

/**
 * "lost its worker at 14:05, starts again on demo-linux"; while its worker may still come back, that it waits for it; once it runs
 * again, that this is its second start. Null for any other job, and for one that has ended.
 */
export function lostLine(j: LostParts, tz?: string): string | null {
  const where = computerLabel(j.worker)
  if (j.status !== 'queued' && j.status !== 'claimed' && j.status !== 'running') return null
  if (j.away && j.status !== 'queued') return `no word from ${where} since ${clock(j.away.at, tz)}: if it is not back in 10 minutes, the job starts again by itself`
  const lost = j.interrupted?.lost
  if (!lost) return null
  return j.status === 'queued' ? `lost its worker at ${clock(lost.at, tz)}, starts again on ${where}` : `second start: it lost ${lost.worker} at ${clock(lost.at, tz)}`
}
