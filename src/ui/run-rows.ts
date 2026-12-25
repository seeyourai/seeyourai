// A run (a job's record) as the Runs lists draw it, from the data only: the runner, what it was
// billed to, what it cost, how long it took. A fact the record does not have is said to be unknown,
// never filled in. Pure, so the tests compile it. (The record: workers/job-store.ts.)

import { BILLING_NAMES, type JobOutcome, lostLine, RUNNER_NAMES, type RunRecordJob as Job, type Tier, TIER_NAMES, tokenWords, withRunRecord } from '../workers/view.ts'
import { computerLabel } from '../lib/core/local-worker.ts'
import { relative } from './format.ts'

export { RUNNER_NAMES }

/** Newest first, each with its record filled in as far as the data allows. */
export const runsOf = (jobs: Job[]): Job[] => jobs.map(withRunRecord).sort((a, b) => b.createdAt - a.createdAt)

export function durationWords(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`
}

export const costWords = (c: number | undefined): string => (typeof c === 'number' ? `$${c.toFixed(2)}` : 'cost unknown')

/** How long it ran: start to end, or start to now while it is open; nothing when it never started. */
export function runDuration(j: Job, now = Date.now()): string | null {
  const from = j.startedAt ?? j.claimedAt
  if (from === undefined) return null
  return durationWords((j.endedAt ?? now) - from)
}

/** "Package: 7 files, 12 KB, 3fa9c1d2e4b5", or null when the job had none. */
export function packageLine(j: Job): string | null {
  const p = j.package
  if (!p) return null
  const kb = p.bytes < 1024 ? `${p.bytes} bytes` : `${(p.bytes / 1024).toFixed(p.bytes < 10240 ? 1 : 0)} KB`
  return `Package: ${p.files} file${p.files === 1 ? '' : 's'}, ${kb}, ${p.sha256.slice(0, 12)}`
}

/** "Workhorse (sonnet)", "opus" or null: the tier and model the job was asked to run with. */
export function modelWords(j: Pick<Job, 'tier' | 'model'>): string | null {
  const tier = j.tier && j.tier in TIER_NAMES ? TIER_NAMES[j.tier as Tier] : null
  if (tier) return j.model ? `${tier} (${j.model})` : tier
  return j.model ?? null
}

/** "Claude Code · plan · cost unknown · 14m", "Agent SDK · API key · $0.04 · 1.2k tokens · claude-example-1 · 3m". A plan's cost is the list price of what it used, not a charge. */
export function runLine(j: Job, now = Date.now()): string {
  const parts = [(j.runner && RUNNER_NAMES[j.runner]) || 'unknown runner', j.billing ? BILLING_NAMES[j.billing]! : 'billing unknown', (j.harness === 'ollama' ? 'free (local)' : typeof j.costUsd !== 'number' && typeof j.equivCostUsd === 'number' ? `≈ $${j.equivCostUsd.toFixed(2)} (list price)` : costWords(j.costUsd)) + (j.billing === 'plan' && typeof j.costUsd === 'number' ? ' list price' : '')]
  if (j.claudeAccount) parts.push(`account ${j.claudeAccount}`)
  const tk = tokenWords(j.tokens)
  if (tk) parts.push(tk)
  const asked = modelWords(j)
  if (asked) parts.push(asked)
  if (j.modelUsed) parts.push(j.modelUsed)
  if (j.limitHit) parts.push(j.limitHit === 'budget' ? 'stopped at its spending cap' : 'stopped at its turn cap')
  const d = runDuration(j, now)
  if (d) parts.push(d)
  return parts.join(' · ')
}

/** "2h ago", and why when it did not go well: "2h ago · the worker disconnected". A job that has not ended says when it started. */
export function whenLine(j: Job, now = Date.now()): string {
  return `${relative(new Date(j.endedAt ?? j.startedAt ?? j.createdAt).toISOString(), now)}${j.reason && j.outcome !== 'done' ? ` · ${j.reason}` : ''}`
}

type Tone = 'ok' | 'warn' | 'destructive' | 'outline'
export const OUTCOME_WORDS: Record<JobOutcome, string> = { done: 'Done', blocked: 'Blocked', failed: 'Failed', interrupted: 'Interrupted' }
export const OUTCOME_TONE: Record<JobOutcome, Tone> = { done: 'ok', blocked: 'warn', failed: 'destructive', interrupted: 'outline' }

/** The state to show: the outcome once it has ended, else where it is. */
export function runState(j: Job): { text: string; tone: Tone } {
  if (j.outcome === 'done' && j.unansweredQuestion) return { text: 'Done, ended asking a question', tone: 'warn' }
  if (j.outcome) return { text: OUTCOME_WORDS[j.outcome], tone: OUTCOME_TONE[j.outcome] }
  if (j.away && j.status !== 'queued') return { text: 'Worker away', tone: 'warn' }
  return { text: j.status === 'queued' ? 'Queued' : 'Running', tone: j.status === 'queued' ? 'outline' : 'ok' }
}

/** What the row names besides its state: only the facts the page does not already say. */
export type RunHide = 'agent' | 'card' | 'card+agent' | 'computer'
export function runWhat(j: Job, hide: RunHide): string[] {
  const out: string[] = []
  if (hide !== 'card' && hide !== 'card+agent' && j.card) out.push(j.card.id)
  if (hide !== 'agent' && hide !== 'card+agent' && j.agent) out.push(j.agent)
  if (hide !== 'computer') out.push(`on ${computerLabel(j.worker)}`)
  return out
}

/** The same facts as `runWhat`, with the computer kept apart so a page can link it: `computer` is the worker's name. */
export function runWhatParts(j: Job, hide: RunHide): { text: string[]; computer?: { name: string; label: string } } {
  const text = runWhat(j, 'computer')
  return hide === 'computer' ? { text } : { text, computer: { name: j.worker, label: computerLabel(j.worker) } }
}

/** That a run lost its worker, and why a queued one has not started: its worker is being updated or not connected. Null when that is not the reason (or not known). */
export function awayLine(j: Job, now = Date.now()): string | null {
  const lost = lostLine(j, undefined, now)
  const waits = waitsLine(j, now)
  const first = lost ? `${lost[0]!.toUpperCase()}${lost.slice(1)}` : null
  return first && waits ? `${first}. ${waits}` : first ?? waits
}
function waitsLine(j: Job, now: number): string | null {
  if (j.status === 'queued' && j.waitsFor) return `${j.waitsFor[0]!.toUpperCase()}${j.waitsFor.slice(1)}`
  if (j.status === 'queued' && j.updating) return `${j.updating[0]!.toUpperCase()}${j.updating.slice(1)}`
  // This computer, Auto: no room on the machine yet, and why.
  if (j.status === 'queued' && j.waiting) return `${j.waiting[0]!.toUpperCase()}${j.waiting.slice(1)}; it starts when there is`
  if (j.status !== 'queued' || !j.workerAway) return null
  const seen = j.workerAway.lastSeen
  const ago = seen === null ? 'not seen since this computer started' : `last seen ${durationWords(now - seen)} ago`
  return `Waiting for ${computerLabel(j.worker)} to connect (${ago}); it runs when it does`
}
