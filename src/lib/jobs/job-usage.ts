// What jobs and clones cost, from the job records themselves, so a job on another computer counts whether or not it
// belongs to a card (the per-card ledger, lib/bot/board-usage.ts, only holds jobs that have one). Numbers and ids only:
// never a prompt, a result, a file name or a transcript line.
//
// A cost is what the runner reported; a job that reported tokens and a model but no cost carries a list-price
// equivalent (equivCostUsd) instead, and that part is counted apart as `approxUsd` so it is never read as a charge.

import { hostOfWorker, localHost } from '../bot/usage-where.ts'
import type { RunRecordJob } from './run-record.ts'

export const JOB_USAGE_DAYS = 30
export const TOP_JOBS = 10

type JobLike = Pick<RunRecordJob, 'id' | 'worker' | 'status' | 'createdAt' | 'endedAt' | 'agent' | 'askedBy' | 'card' | 'costUsd' | 'tokens' | 'modelUsed' | 'billing' | 'runner'> & { equivCostUsd?: number; clone?: { id: string } }

export interface JobUsageTokens { input: number; output: number; cacheRead: number; cacheWrite: number }
export interface JobUsageTotals { jobs: number; costUsd: number; approxUsd: number; unpriced: number; tokens: JobUsageTokens }
export interface JobUsageRow {
  /** A job's id, or a clone's. */
  id: string; kind: 'job' | 'clone'; computer: string; agent: string; card?: string
  /** Real plus list-price dollars; `approxUsd` is the list-price part of it, so real = costUsd - approxUsd. */
  costUsd: number | null; approxUsd: number; approx: boolean; tokens: JobUsageTokens; model: string | null; at: string
}
export interface JobUsageReport {
  days: number
  /** Finished jobs with something reported, grouped by the computer that ran them, dearest first. */
  computers: (JobUsageTotals & { computer: string; jobKind: { job: number; clone: number } })[]
  kinds: { job: JobUsageTotals; clone: JobUsageTotals }
  topJobs: JobUsageRow[]
  topClones: JobUsageRow[]
  /** Part of the totals above: jobs and clones that belong to no card. */
  noCard: JobUsageTotals
}

const zero = (): JobUsageTotals => ({ jobs: 0, costUsd: 0, approxUsd: 0, unpriced: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } })

function add(t: JobUsageTotals, r: JobUsageRow): void {
  t.jobs++
  if (r.costUsd === null) t.unpriced++
  else { t.approxUsd += r.approxUsd; t.costUsd += r.costUsd - r.approxUsd }
  for (const k of Object.keys(t.tokens) as (keyof JobUsageTokens)[]) t.tokens[k] += r.tokens[k]
}

export function jobUsageReport(jobs: readonly JobLike[], o: { now: number; days?: number; local?: string }): JobUsageReport {
  const days = o.days ?? JOB_USAGE_DAYS
  const local = o.local ?? localHost()
  const from = o.now - days * 86_400_000
  // A clone may have run several jobs: they add up under the clone's id.
  const rows = new Map<string, JobUsageRow>()
  for (const j of jobs) {
    if (j.status !== 'done' && j.status !== 'failed' && j.status !== 'cancelled') continue
    const when = j.endedAt ?? j.createdAt
    if (when < from) continue
    const real = typeof j.costUsd === 'number' ? j.costUsd : null
    const equiv = real === null && typeof j.equivCostUsd === 'number' ? j.equivCostUsd : null
    if (!j.tokens && real === null && equiv === null) continue
    const tokens = { input: j.tokens?.input ?? 0, output: j.tokens?.output ?? 0, cacheRead: j.tokens?.cacheRead ?? 0, cacheWrite: j.tokens?.cacheCreation ?? 0 }
    const kind = j.clone ? 'clone' : 'job'
    const id = j.clone?.id ?? j.id
    const key = `${kind}:${id}`
    const cost = real ?? equiv
    const prev = rows.get(key)
    if (!prev) {
      rows.set(key, { id, kind, computer: hostOfWorker(j.worker, local), agent: j.agent ?? j.askedBy ?? j.card?.bot ?? '', ...(j.card ? { card: j.card.id } : {}), costUsd: cost, approxUsd: equiv ?? 0, approx: equiv !== null, tokens, model: j.modelUsed ?? null, at: new Date(when).toISOString() })
      continue
    }
    if (cost !== null) { prev.costUsd = (prev.costUsd ?? 0) + cost; prev.approxUsd += equiv ?? 0; prev.approx = prev.approxUsd > 0 }
    for (const k of Object.keys(tokens) as (keyof JobUsageTokens)[]) prev.tokens[k] += tokens[k]
    if (when > Date.parse(prev.at)) prev.at = new Date(when).toISOString()
  }
  const kinds = { job: zero(), clone: zero() }
  const noCard = zero()
  const by = new Map<string, JobUsageTotals & { computer: string; jobKind: { job: number; clone: number } }>()
  for (const r of rows.values()) {
    add(kinds[r.kind], r)
    if (!r.card) add(noCard, r)
    const c = by.get(r.computer) ?? { ...zero(), computer: r.computer, jobKind: { job: 0, clone: 0 } }
    add(c, r)
    c.jobKind[r.kind]++
    by.set(r.computer, c)
  }
  const dearest = (a: JobUsageRow, b: JobUsageRow) => (b.costUsd ?? -1) - (a.costUsd ?? -1) || a.id.localeCompare(b.id)
  const all = [...rows.values()]
  return {
    days,
    computers: [...by.values()].sort((a, b) => b.costUsd + b.approxUsd - (a.costUsd + a.approxUsd) || a.computer.localeCompare(b.computer)),
    kinds,
    topJobs: all.filter(r => r.kind === 'job').sort(dearest).slice(0, TOP_JOBS),
    topClones: all.filter(r => r.kind === 'clone').sort(dearest).slice(0, TOP_JOBS),
    noCard,
  }
}
