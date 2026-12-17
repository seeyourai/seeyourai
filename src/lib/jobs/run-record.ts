// The RUN RECORD: what ran, where, and what it cost, as fields of a job (job-store.ts). Kept apart
// and free of Node, so the dashboard's pages can use the types and the one helper. A record written
// before these fields existed still reads: what can be worked out is worked out, billing and cost
// are left absent. A cost is only ever a number a runner reported, never a guess.

import type { JobManifest } from './package-manifest.ts'
import type { DiffStat } from './diff-stat.ts'

/** What a job ran with, as the record names it (the job's `harness` is the setting; this is the label). */
export const JOB_RUNNERS = ['claude-code', 'agent-sdk', 'antigravity', 'grok', 'codex', 'ollama'] as const
export type JobRunner = (typeof JOB_RUNNERS)[number]
export const JOB_BILLINGS = ['plan', 'api-key'] as const
export type JobBilling = (typeof JOB_BILLINGS)[number]
export const JOB_OUTCOMES = ['done', 'blocked', 'failed', 'interrupted'] as const
export type JobOutcome = (typeof JOB_OUTCOMES)[number]

/** Token counts as a runner reported them (Anthropic's usage block). */
export interface JobTokens { input: number; output: number; cacheRead?: number; cacheCreation?: number }

/** What the record keeps of the agent package a job was sent (the package itself is deleted with the job folder). */
export interface JobPackage {
  /** SHA-256 of the .tar.gz, as the worker checked it. */
  sha256: string
  files: number
  /** The files' bytes together. */
  bytes: number
  /** What it carried (names and sizes, never contents); absent on jobs sent before this was kept. */
  manifest?: JobManifest
}

/** A question a job asked its agent (job-tools.ts): open until answered. */
export interface JobQuestion {
  id: string
  text: string
  askedAt: number
  /** It asked for a secret (a password, token, key, login): never auto-answered; an alarm is on the card. */
  alarm?: true
  answer?: string
  answeredAt?: number
  /** Who answered: the agent, the owner, or how (mail, answer command). */
  answeredBy?: string
}

/** The words of a question for comparing two: lower case, three letters or more. */
const questionWords = (t: string): Set<string> => new Set(t.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])

/** Two questions are the same one asked again when nearly all their words are shared (Jaccard 0.8 or more). */
export function sameQuestion(a: string, b: string): boolean {
  const x = questionWords(a)
  const y = questionWords(b)
  if (!x.size || !y.size) return false
  let both = 0
  for (const w of x) if (y.has(w)) both++
  return both / (x.size + y.size - both) >= 0.8
}

/**
 * The later question, already answered, that superseded this unanswered one, or undefined. A job that asks the same thing
 * again (nearly all the words shared) and gets that answered has moved on: it no longer waits on the first ask. Only a
 * near-duplicate counts: a job may ask two different things before waiting on either, and answering one must not hide the
 * other. An alarm is never superseded. The question stays on the record as it was; it only stops counting as blocking.
 */
export function supersededBy(questions: readonly JobQuestion[] | undefined, q: JobQuestion): JobQuestion | undefined {
  // An alarm (it asked for a secret) is never superseded: it stays open and in front of the owner until the owner answers it.
  if (q.alarm) return undefined
  if (q.answer !== undefined || !questions) return undefined
  const at = questions.indexOf(q)
  return at < 0 ? undefined : questions.slice(at + 1).find(l => l.answer !== undefined && sameQuestion(q.text, l.text))
}

/** The questions the job is still waiting on: not answered, and not superseded by a later answered one. */
export function waitingQuestions<Q extends JobQuestion>(j: { questions?: Q[] }): Q[] {
  const qs = j.questions ?? []
  return qs.filter(q => q.answer === undefined && !supersededBy(qs, q))
}

/** What a job proposed to its agent (the content went by mail; only this stays on the job). */
export interface JobProposal {
  kind: 'skill' | 'note'
  name: string
  bytes: number
  at: number
  /** The change record it became (lib/jobs/brain-changes.ts). */
  change?: string
}

/** The parts of a job the record needs: a job, as the dashboard receives it, fits. */
export interface RunRecordJob {
  id: string
  /** The computer it ran (or runs) on: the worker's name. */
  worker: string
  status: string
  harness?: string
  createdAt: number
  claimedAt?: number
  startedAt?: number
  endedAt?: number
  cancelRequested?: boolean
  reason?: string
  askedBy?: string
  card?: { bot: string; id: string }
  /** The agent the run is for: the one that asked, or owns the card. */
  agent?: string
  runner?: JobRunner
  billing?: JobBilling
  /** What the runner reported it cost, in US dollars; absent = not known. */
  costUsd?: number
  /** What its tokens would cost at list price, worked out when the runner gave tokens and a model but no cost. Kept apart from costUsd, which is only ever what the runner said. */
  equivCostUsd?: number
  /** What the runner reported it used; absent = not reported. */
  tokens?: JobTokens
  /** The model the runner said it ran (its start-up report), as opposed to the one asked for. */
  modelUsed?: string
  /** The model asked for, and the tier it came from (lib/jobs/model-tiers.ts). */
  model?: string
  tier?: string
  /** Why it is on this computer, when the placement chose it (lib/jobs/placement.ts). */
  placed?: string
  /** The Agent SDK stopped it at its spending or length cap. */
  limitHit?: 'budget' | 'turns'
  /** How it ended; absent while it is open. */
  outcome?: JobOutcome
  /** It ended with a question written in its reply instead of asked through the ask tool: nobody could answer it. */
  unansweredQuestion?: boolean
  /** The agent package it was sent, when it had one. */
  package?: JobPackage
  /** Questions the job asked, in order (job-tools.ts). */
  questions?: JobQuestion[]
  proposals?: JobProposal[]
  /** Waiting on an answer right now (derived: an open question and the job still open). */
  blocked?: boolean
  /** Queued for a worker that is not connected now (derived when listed): when it last was, if ever. */
  workerAway?: { lastSeen: number | null }
  /** A job queued on this computer: why it has not started yet (no room on the machine). */
  waiting?: string
}

/** A job as GET /api/jobs/<id> sends it: the run record and what the detail view shows (lib/jobs/job-store.ts has the whole record). */
export interface JobFull extends RunRecordJob {
  prompt?: string
  repo?: string
  result?: string
  steerable?: true
  turnDone?: true
  instance?: string
  /** A clone's job (an interactive session, not a task): its id and chat thread. It writes no event log; its record is its conversation. */
  clone?: { id: string; thread?: string }
  bundle?: { bytes: number; commits: number; branches: string[]; at: number }
  commitsLost?: string
  diffStat?: DiffStat
  bundleExpired?: true
  /** Files it brought back (lib/jobs/job-output-words.ts), what was left out, and whether they were removed after their keeping time. */
  files?: { name: string; type: string; bytes: number; at: number }[]
  filesLeft?: { name: string; why: string }[]
  filesExpired?: true
}
/** One line of a job's event log. */
export type JobEventView = { type: 'text' | 'tool' | 'progress' | 'note' | 'error'; text: string } | { type: 'link'; url: string; label?: string }

/** The record's runner label for a harness setting (none = Claude Code, the default); a harness it does not know is undefined, never guessed. */
export const runnerOf = (h?: string): JobRunner | undefined => (!h || h === 'claude' ? 'claude-code' : ((JOB_RUNNERS as readonly string[]).includes(h) ? (h as JobRunner) : undefined))

export const RUNNER_NAMES: Record<string, string> = {
  'claude-code': 'Claude Code',
  'agent-sdk': 'Claude Agent SDK',
  antigravity: 'Antigravity',
  grok: 'Grok',
  codex: 'Codex',
  ollama: 'Ollama',
}
export const BILLING_NAMES: Record<string, string> = { plan: 'plan', 'api-key': 'API key' }

/** Which harness ran and what paid for it: "Claude Agent SDK · API key · $0.42" or "Claude Code · plan". */
export function harnessBillingLabel(j: Pick<RunRecordJob, 'runner' | 'harness' | 'billing' | 'costUsd'>): string {
  const runner = j.runner ?? runnerOf(j.harness)
  const name = (runner && RUNNER_NAMES[runner]) || 'unknown harness'
  const billing = j.billing ?? (runner === 'agent-sdk' ? 'api-key' : undefined)
  const paid = j.harness === 'ollama' || runner === 'ollama'
    ? 'free (local)'
    : billing
      ? BILLING_NAMES[billing]!
      : 'billing unknown'
  const parts = [name, paid]
  if (billing === 'api-key' && typeof j.costUsd === 'number') parts.push(`$${j.costUsd.toFixed(2)}`)
  return parts.join(' · ')
}

/** A package is good for this long from the moment it is built; a queued job waits at most this long for a worker (job-store.ts sweep). */
export const PACKAGE_TTL_MS = 3 * 60 * 60 * 1000

/** Does this final summary end on a question? A trailing quote, bracket or emphasis mark does not hide it. */
export const endsWithQuestion = (summary: string): boolean => /\?[\s"'`)\]*_]*$/.test(summary.trimEnd())

/** How a job's own timeout is worded in its reason ("timed out after 60s"). */
export const TIMED_OUT = 'timed out after'

/** The ONE reading of a job's status for people: a cancel that the job's own timeout asked for (records written before that was a failure) reads as failed, like a new one. */
export function displayStatus(j: { status: string; reason?: string }): string {
  return j.status === 'cancelled' && j.reason?.startsWith(TIMED_OUT) ? 'failed' : j.status
}

/** displayStatus in words: "done, ended asking a question" for a job that ended with a question nobody could answer. */
export function statusWords(j: { status: string; reason?: string; unansweredQuestion?: boolean; outcome?: string }): string {
  const s = displayStatus(j)
  if (s === 'done' && j.outcome === 'blocked') return 'blocked'
  return s === 'done' && j.unansweredQuestion ? 'done, ended asking a question' : s
}

/** A job with its run fields filled in as far as the record allows (agent, runner, outcome); billing and cost stay absent unless set. */
export function withRunRecord<T extends RunRecordJob>(j: T): T {
  const agent = j.agent ?? j.askedBy ?? j.card?.bot
  const ended = j.status === 'done' || j.status === 'failed' || j.status === 'cancelled'
  const shown = displayStatus(j)
  const outcome = j.outcome ?? (ended ? (shown === 'done' ? 'done' : shown === 'failed' ? 'failed' : 'interrupted') : undefined)
  const runner = j.runner ?? runnerOf(j.harness)
  const blocked = !ended && waitingQuestions(j).length > 0
  return { ...j, ...(runner ? { runner } : {}), ...(agent ? { agent } : {}), ...(outcome ? { outcome } : {}), ...(blocked ? { blocked: true } : {}) }
}

/** The worker name of this computer's own job runner (a valid worker name, never enrollable): jobs on the primary itself. */
export const LOCAL_WORKER = 'this-computer'
/** What a page calls the computer a job ran on. */
export const computerLabel = (worker: string): string => (worker === LOCAL_WORKER ? 'this computer' : worker)

/**
 * A job's placement note as shown later: the reason it was placed, with no age frozen from the moment it was placed.
 * "because it is not connected (last seen 3m ago), so the job waits…" would still say 3m an hour on, so the age goes
 * and the worker's state is put in the past; the live "waiting for … to connect, last seen …" line says how it is now.
 * Idempotent: a note stored already cleaned reads the same.
 */
export function placedWords(placed: string): string {
  return placed
    .replace(/\s*\(last seen [^)]*\)/g, '')
    .replace(/\bit is not connected( right now)?/g, 'it was not connected when the job was placed')
    .replace(/\bit has not connected yet\b/g, 'it had not connected yet when the job was placed')
}
