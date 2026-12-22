// Plan spend of one-shot jobs, as 10-minute cost buckets per computer.
//
// The buckets the plan meter uses come from Claude Code transcripts (plan/usage.ts gatherUsage). A job runs with
// `--no-session-persistence` (workers/job-command.ts jobArgs), so it leaves none, and a computer that only runs jobs
// would show almost no work. (One whose owner may take it over keeps its session until it ends, workers/job-session.ts: the
// scans of transcripts leave those folders out, isJobSessionDir, so it is counted here like the rest.) The primary keeps each job's record (worker, start, end, cost), so the cost is spread
// over the buckets of its run here. Pure: no files, no clock of its own.
//
// What counts (everything else is left out, never guessed):
//   - a finished job whose runner is Claude Code. The Agent SDK is billed to a key, other harnesses are not Claude's plan.
//   - billing `plan`, or not recorded. A Claude Code job's environment is an allowlist with no API key (job-command.ts
//     PASS_ENV: it signs in with the worker's own Claude login), so unknown billing means the computer's plan; the worker
//     records `api-key` when its sign-in is a key, and that job is left out (it spends no plan).
//   - not a clone (`clone` part). A clone is Claude Code run in the agent's own folder with session persistence
//     (workers/instance.ts instanceArgs has no --no-session-persistence), so its transcript is already in the buckets.
//     A live instance JOB on a worker (`instance`) uses jobArgs like any job: no transcript, so it counts.
//   - a reported cost above zero, and a start and an end that make sense (end not before start, a run no longer than
//     MAX_SPAN_MS). A running job has no cost yet, and is left out.
//   - a computer that can be told: an enrolled worker's name is the name its samples and buckets are kept under
//     (job-routes.ts worker info), and LOCAL_WORKER is this computer (hostOfWorker).

import { hostOfWorker } from './usage-where.ts'
import { isFinal, type JobStatus, runnerOf } from '../workers/index.ts'
import type { RunRecordJob } from '../workers/view.ts'
import type { CostBuckets } from './meter.ts'

const BUCKET_MS = 10 * 60_000
/** A job longer than this has bad times (a lost one the sweep never ended, say): its cost is not spread. */
export const MAX_SPAN_MS = 14 * 86_400_000

type JobLike = Pick<RunRecordJob, 'worker' | 'startedAt' | 'endedAt' | 'costUsd' | 'harness' | 'runner' | 'billing'> & { status: JobStatus | string; clone?: unknown }

/** Whether a job's cost came from the Claude plan and left no transcript. */
export function countsTowardPlan(j: JobLike): boolean {
  if (!isFinal(j.status as JobStatus)) return false
  if (j.clone) return false
  if ((j.runner ?? runnerOf(j.harness)) !== 'claude-code') return false
  return j.billing !== 'api-key'
}

/**
 * Finished jobs as cost buckets per computer: each job's cost split over the 10-minute buckets of its run in
 * proportion to the time it spent in each. Buckets that start before `from` are left out.
 */
export function jobCostBuckets(jobs: readonly JobLike[], o: { computer: string; from: number }): Record<string, CostBuckets> {
  const out: Record<string, CostBuckets> = {}
  for (const j of jobs) {
    if (!countsTowardPlan(j)) continue
    const cost = j.costUsd
    const start = j.startedAt, end = j.endedAt
    if (typeof cost !== 'number' || !Number.isFinite(cost) || cost <= 0) continue
    if (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end) || start <= 0 || end < start || end - start > MAX_SPAN_MS) continue
    if (end < o.from) continue
    if (typeof j.worker !== 'string' || !j.worker) continue
    const computer = hostOfWorker(j.worker, o.computer)
    if (!computer) continue
    const buckets = (out[computer] ??= {})
    const add = (at: number, v: number) => {
      if (at < o.from) return
      const k = String(at)
      buckets[k] = (buckets[k] ?? 0) + v
    }
    if (end === start) { add(Math.floor(start / BUCKET_MS) * BUCKET_MS, cost); continue }
    for (let b = Math.floor(start / BUCKET_MS) * BUCKET_MS; b < end; b += BUCKET_MS) {
      const overlap = Math.min(end, b + BUCKET_MS) - Math.max(start, b)
      if (overlap > 0) add(b, cost * overlap / (end - start))
    }
  }
  return out
}

/**
 * Adds job buckets to the transcript buckets. A computer with no transcript entry is not given one: the meter names a
 * computer with no entry as missing, and that stays true when only its jobs are known (its other work is not).
 */
export function mergeJobBuckets(transcripts: Readonly<Record<string, CostBuckets>>, jobs: Readonly<Record<string, CostBuckets>>): Record<string, CostBuckets> {
  const out: Record<string, CostBuckets> = {}
  for (const [c, b] of Object.entries(transcripts)) out[c] = { ...b }
  for (const [c, b] of Object.entries(jobs)) {
    const into = out[c]
    if (!into) continue
    for (const [k, v] of Object.entries(b)) into[k] = (into[k] ?? 0) + v
  }
  return out
}
