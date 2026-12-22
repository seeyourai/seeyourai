// The "last 7 days" totals per computer, from job records. Pure: the jobs route works them out over the whole
// history (so a page need not download it), and the dashboard does the same for a computer that sends the list instead.

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000

export interface WeekTrend {
  /** Jobs that ended in the last 7 days on this computer. */
  jobs: number
  /** Their run time together, from start to end (ms). 0 when no record has both times. */
  runMs: number
}

/** Keyed by the job's worker name, lower-cased; a computer with nothing that week has no entry. */
export type WeekByWorker = Record<string, WeekTrend>

export function weekByWorker(jobs: readonly { worker: string; startedAt?: number; endedAt?: number }[], now: number): WeekByWorker {
  const out = new Map<string, WeekTrend>()
  for (const j of jobs) {
    if (j.endedAt === undefined || now - j.endedAt > WEEK_MS) continue
    const name = j.worker.toLowerCase()
    const t = out.get(name) ?? { jobs: 0, runMs: 0 }
    const ran = j.startedAt !== undefined && j.endedAt >= j.startedAt ? j.endedAt - j.startedAt : 0
    out.set(name, { jobs: t.jobs + 1, runMs: t.runMs + ran })
  }
  return Object.fromEntries(out)
}
