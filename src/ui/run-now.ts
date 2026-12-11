// The Run now part of a card's page: which job is the card's, what to say about it, and where a press will run.
// Pure, so the tests compile it. (The button and the job: components/RunNowBox.tsx, commands/job-routes.ts.)

import { cardWorker } from '../lib/jobs/card-where.ts'
import { computerLabel, withRunRecord, type RunRecordJob as Job } from '../lib/jobs/run-record.ts'
import { durationWords } from './run-rows.ts'

const ENDED = ['done', 'failed', 'cancelled']
export const isOpenJob = (j: Pick<Job, 'status'>): boolean => !ENDED.includes(j.status)

/** The card's job that is still open (at most one), else the newest that ended, else none. */
export function jobOfCard(jobs: readonly Job[]): Job | null {
  const sorted = [...jobs].sort((a, b) => b.createdAt - a.createdAt)
  return sorted.find(isOpenJob) ?? sorted[0] ?? null
}

/** "Queued for demo-linux", "Running on this computer · 6m", "Done on demo-linux · 14m", "Blocked: needs an answer", "Failed on demo-linux (the worker disconnected)". */
export function jobWords(job: Job, now: number): string {
  const j = withRunRecord(job)
  const where = computerLabel(j.worker)
  const from = j.startedAt ?? j.claimedAt
  const time = from !== undefined ? ` · ${durationWords((j.endedAt ?? now) - from)}` : ''
  if (j.status === 'queued') return `Queued for ${where}`
  if (isOpenJob(j)) return `Running on ${where}${time}`
  if (j.outcome === 'blocked') return `Blocked on ${where}: needs an answer${time}`
  if (j.status === 'done') return `Done on ${where}${time}`
  if (j.status === 'cancelled') return `Stopped on ${where}${j.reason && j.reason !== 'cancelled' ? ` (${j.reason})` : ''}`
  return `Failed on ${where}${j.reason ? ` (${j.reason})` : ''}`
}

/** Before a press, when an API key pays for it: the terms, in words (up to what, from which key). Null = not an API-key job. */
export function billedWords(t: { billed: boolean; maxBudgetUsd?: number; maxTurns?: number; keyFrom?: string; worker?: string; problem?: string } | null | undefined): string | null {
  if (!t?.billed) return null
  const from = t.keyFrom === 'agent' ? "from the agent's key." : t.keyFrom === 'jobs' ? "from this computer's jobs key." : t.keyFrom === 'worker' ? `from a key on ${t.worker ?? 'that computer'}.` : `but it will be refused: ${t.problem ?? 'this computer has no key for it yet.'}`
  return `Billed to an API key (Agent SDK), not your plan: up to $${t.maxBudgetUsd ?? '?'}, ${t.maxTurns ?? '?'} turns, ${from}`
}

/** Where a press runs the card, in words: its label `on:<computer>`, else this computer. */
export function runsOnWords(task: { labels?: readonly string[] }): string {
  const w = cardWorker(task)
  return w ? `${w} (this card's label)` : 'this computer'
}
