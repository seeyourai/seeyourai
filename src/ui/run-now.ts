// The Run now part of a card's page: which job is the card's, what to say about it, and where a press will run.
// Pure, so the tests compile it. (The button and the job: components/RunNowBox.tsx, workers/job-routes.ts.)

import { cardWorker, displayStatus, lostLine, type RunRecordJob as Job, type Tier, TIER_NAMES, withRunRecord } from '../workers/view.ts'
import { computerLabel } from '../lib/core/local-worker.ts'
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
  const lost = lostLine(j)
  if (j.status === 'queued') return `Queued for ${where}${lost ? ` (${lost})` : ''}`
  if (isOpenJob(j)) return j.away ? `Waiting for ${where} (${lost})` : `Running on ${where}${time}${lost ? ` (${lost})` : ''}`
  if (j.outcome === 'blocked') return `Blocked on ${where}: needs an answer${time}`
  if (j.status === 'done') return `${j.unansweredQuestion ? 'Done, ended asking a question' : 'Done'} on ${where}${time}`
  if (displayStatus(j) === 'cancelled') return `Stopped on ${where}${j.reason && j.reason !== 'cancelled' ? ` (${j.reason})` : ''}`
  return `Failed on ${where}${j.reason ? ` (${j.reason})` : ''}`
}

/** Before a press: what the card's labels build, so the owner sees it. Null = they name nothing. */
export function buildWords(b: { repo?: string; ref?: string; model?: string } | undefined): string | null {
  if (b?.repo) return `Builds ${b.repo}${b.ref ? ` at ${b.ref}` : ''}${b.model ? `, with model ${b.model}` : ''} (the card's labels).`
  return b?.model ? `Uses model ${b.model} (the card's label).` : null
}

/** Before a press, when an API key pays for it: the terms, in words (up to what, from which key). Null = not an API-key job. */
export function billedWords(t: { billed: boolean; maxBudgetUsd?: number; maxTurns?: number; keyFrom?: string; worker?: string; problem?: string } | null | undefined): string | null {
  if (!t?.billed) return null
  const from = t.keyFrom === 'agent' ? "from the agent's key." : t.keyFrom === 'list' ? 'from your list of API keys.' : t.keyFrom === 'jobs' ? "from this computer's jobs key." : t.keyFrom === 'worker' ? `from a key on ${t.worker ?? 'that computer'}.` : `but it will be refused: ${t.problem ?? 'this computer has no key for it yet.'}`
  return `Billed to an API key (Agent SDK), not your plan: up to $${t.maxBudgetUsd ?? '?'}, ${t.maxTurns ?? '?'} turns, ${from}`
}

/** Where a press runs the card, in words: its label `on:<computer>`, else this computer. */
export function runsOnWords(task: { labels?: readonly string[] }): string {
  const w = cardWorker(task)
  return w ? `${w} (this card's label)` : 'this computer'
}

/** What the Run now box says about where the job goes: "Runs on demo-linux (Workhorse · sonnet) because …", or why nothing fits. */
export function placementWords(p: { ok: true; computer: string; local?: boolean; label?: boolean; tier?: string | null; model?: string | null; harness?: string; reason: string; autoSkipped?: string[] } | { ok: false; why: string } | null, chosen: string, task: { labels?: readonly string[] }): string {
  if (chosen) return `Runs on ${computerLabel(chosen)}, as you chose.`
  if (!p) return `Runs on ${runsOnWords(task)}.`
  if (!p.ok) return `${p.why}.`
  const what = [p.tier && p.tier in TIER_NAMES ? TIER_NAMES[p.tier as Tier] : null, p.model ?? (p.harness && p.harness !== 'claude' ? p.harness : null)].filter(Boolean).join(' · ')
  // A computer the owner keeps for jobs that name it is said, so nobody wonders why it was not picked.
  const left = p.autoSkipped?.length ? ` (${p.autoSkipped.join('; ')})` : ''
  // This computer is the usual answer: no reason to give. Anywhere else, say what pushed it there.
  if (p.local || p.label) return `Runs on ${computerLabel(p.computer)}${what ? ` (${what})` : ''}${p.label ? ` (the card's label)` : ''}${left}.`
  return `Runs on ${computerLabel(p.computer)}${what ? ` (${what})` : ''} because ${p.reason}${left}.`
}
