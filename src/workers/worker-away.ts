// A worker that has gone silent, and the work stuck on it, for the owner's Home and that computer's page (GET /api/workers,
// Owner session only). Pure: the caller says when the worker was heard from (the same figure as `connected`), when this
// computer was last back from a stall of its own, and whether the tailnet lists that computer online. The words are the
// page's (ui/worker-away.ts). Counts only: no job ids, prompts or repo names.

import { LOCAL_WORKER } from '../lib/core/local-worker.ts'
import { planHolds, waitingMovable, type Job } from './job-store.ts'
import { usageOf, type UsageFigures } from './worker-commands.ts'

/** A worker silent this long is away. Well past a missed report or two, so the line cannot flicker. */
export const AWAY_AFTER_MS = 5 * 60_000

export interface WorkerAway {
  /** When it was last heard from. */
  since: number
  /** Jobs that run on it by our record. */
  running: number
  /** Jobs that wait for it and cannot go elsewhere. */
  waiting: number
  /** Does the tailnet list that computer online? Absent: not known. */
  online?: boolean
  /** What its last report said, in percent. */
  report?: { memoryPct: number; cpuPct: number | null }
}

/**
 * The jobs stuck on `worker`. A waiting job cannot go elsewhere when the router may not move it (job-store.ts waitingMovable),
 * or when there is no other place at all (`elsewhere` false). One that waits for its AI plan waits for that, not the computer.
 */
export function stuckOn(jobs: readonly Job[], worker: string, elsewhere: boolean, now: number): { running: number; waiting: number } {
  const mine = jobs.filter(j => j.worker === worker && worker !== LOCAL_WORKER && !j.instance)
  return {
    running: mine.filter(j => j.status === 'claimed' || j.status === 'running').length,
    waiting: mine.filter(j => j.status === 'queued' && !planHolds(j, worker, now) && (!elsewhere || waitingMovable(j, worker) !== null)).length,
  }
}

export function workerAway(o: {
  worker: string
  jobs: readonly Job[]
  connected: boolean
  lastSeen: number | null
  /** This computer could not hear anyone before this (it slept, or its dashboard just started): 0 = no such time. */
  awakeSince: number
  elsewhere: boolean
  online?: boolean
  info: UsageFigures | null
  now: number
}): WorkerAway | null {
  if (o.connected) return null
  // A job's heartbeat is being heard from too.
  const beats = o.jobs.filter(j => j.worker === o.worker && (j.status === 'claimed' || j.status === 'running')).map(j => j.beatAt ?? 0)
  const since = Math.max(o.lastSeen ?? 0, ...beats)
  if (!since || o.now - Math.max(since, o.awakeSince) < AWAY_AFTER_MS) return null
  const report = usageOf(o.info)
  return { since, ...stuckOn(o.jobs, o.worker, o.elsewhere, o.now), ...(o.online === undefined ? {} : { online: o.online }), ...(report ? { report } : {}) }
}
