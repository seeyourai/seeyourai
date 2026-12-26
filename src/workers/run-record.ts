// The RUN RECORD: what ran, where, and what it cost, as fields of a job (job-store.ts). Kept apart
// and free of Node, so the dashboard's pages can use the types and the one helper. A record written
// before these fields existed still reads: what can be worked out is worked out, billing and cost
// are left absent. A cost is only ever a number a runner reported, never a guess.

import type { DiffStat } from './diff-stat.ts'
import type { TakeOverView } from './take-over-view.ts'
import type { JobPackage } from '../link/package-view-types.ts'

/** What a job ran with, as the record names it (the job's `harness` is the setting; this is the label). */
export const JOB_RUNNERS = ['claude-code', 'agent-sdk', 'antigravity', 'grok', 'codex', 'ollama'] as const
export type JobRunner = (typeof JOB_RUNNERS)[number]
export const JOB_BILLINGS = ['plan', 'api-key'] as const
export type JobBilling = (typeof JOB_BILLINGS)[number]
export const JOB_OUTCOMES = ['done', 'blocked', 'failed', 'interrupted'] as const
export type JobOutcome = (typeof JOB_OUTCOMES)[number]

/** Token counts as a runner reported them (Anthropic's usage block). */
export interface JobTokens { input: number; output: number; cacheRead?: number; cacheCreation?: number }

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
  /** The job has read the answer. */
  told?: true
  /** The worker it was asked on was one the owner trusted when it took the job (job-lost.ts). */
  trusted?: true
}

/**
 * A message for the session of a Claude cloud job (workers/cloud), kept with the job. `waiting`: not tried yet. `sent`: Claude took
 * it. `read`: the session says so. `refused`: it did not go. `unsure`: nobody can say, and it is not sent again.
 */
export interface SessionMessage {
  n: number
  text: string
  at: number
  by: string
  /** The question it answers. */
  question?: string
  state: 'waiting' | 'sent' | 'read' | 'unsure' | 'refused'
  why?: string
}

/** What a job proposed to its agent (the content went by mail; only this stays on the job). */
export interface JobProposal {
  kind: 'skill' | 'note'
  name: string
  bytes: number
  at: number
  /** The change record it became (brain/brain-changes.ts). */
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
  /** Its place in its computer's line, once moved (job-lines.ts byLine), and who moved it last. */
  lineAt?: number
  lineKey?: string
  movedUp?: { by: string; at: number; agent?: true }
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
  /** The Claude account it ran on, on a computer that has more than one. */
  claudeAccount?: string
  /** The API key of the owner's list that paid for it (src/api-keys): its name only. */
  apiKey?: { name: string }
  /** What the runner reported it cost, in US dollars; absent = not known. */
  costUsd?: number
  /** What its tokens would cost at list price, worked out when the runner gave tokens and a model but no cost. Kept apart from costUsd, which is only ever what the runner said. */
  equivCostUsd?: number
  /** What the runner reported it used; absent = not reported. */
  tokens?: JobTokens
  /** The model the runner said it ran (its start-up report), as opposed to the one asked for. */
  modelUsed?: string
  /** The model asked for, and the tier it came from (workers/model-tiers.ts). */
  model?: string
  tier?: string
  /** Why it is on this computer, when the placement chose it (workers/placement.ts). */
  placed?: string
  /** What whoever started it asked for by name (`host ...`: its computer). */
  asked?: string[]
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
  /** What was said to its Claude cloud session. */
  toSession?: SessionMessage[]
  proposals?: JobProposal[]
  /** Waiting on an answer right now (derived: an open question and the job still open). */
  blocked?: boolean
  /** Queued for a worker that is not connected now (derived when listed): when it last was, if ever. */
  workerAway?: { lastSeen: number | null }
  /** Its worker is not heard from, or was lost and it is queued again (job-lost.ts), or its plan hit its limit or its sign-in had expired (job-limit.ts): lost-words.ts says it. */
  away?: { at: number }
  interrupted?: { at: number; lost?: { worker: string; at: number }; limit?: { worker: string; at: number; times: number; most: number; signIn?: true; key?: 'credit' | 'wrong' | 'error' | 'cap'; keys?: number; holds: readonly { worker: string; until?: number; signIn?: true }[] } }
  /** The commits of its runs that ended on a plan limit or a refused sign-in, set aside. */
  earlier?: { run: number; worker: string; at: number; commits: number; signIn?: true; lost?: true; key?: true }[]
  /** A job queued on this computer: why it has not started yet (no room on the machine). */
  waiting?: string
  /** Its worker's update is on its way: what the job waits for and what ends the wait, one line (derived when listed). */
  updating?: string
  /** Queued for a Claude cloud account: which of its limits it waits for, one line (derived when listed). */
  waitsFor?: string
  /** It waits on a computer the owner switched off: `waitsFor` says so. */
  switchedOff?: true
}

/** A job as GET /api/jobs/<id> sends it: the run record and what the detail view shows (workers/job-store.ts has the whole record). */
export interface JobFull extends RunRecordJob {
  prompt?: string
  /** A queued one: does no other job wait before it on its computer? */
  firstInLine?: boolean
  /** The finished job it goes on from, and the jobs that go on from it (job-pick-up.ts). */
  continues?: string
  continuedBy?: string[]
  outside?: string
  helper?: object
  repo?: string
  result?: string
  steerable?: true
  terminal?: true
  stopCommand?: { id: string; at: number }
  /** Its owner may take it over, has (take-over-view.ts), and for how long before now, in all. */
  takeable?: true
  takeOver?: TakeOverView
  pausedMs?: number
  turnDone?: true
  instance?: string
  /** A clone's job (an interactive session, not a task): its id and chat thread. It writes no event log; its record is its conversation. */
  clone?: { id: string; thread?: string }
  bundle?: { bytes: number; commits: number; branches: string[]; at: number; unfinished?: true }
  commitsLost?: string
  diffStat?: DiffStat
  bundleExpired?: true
  /** Files it brought back (workers/job-output-words.ts), what was left out, and whether they were removed after their keeping time. */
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
export function harnessBillingLabel(j: Pick<RunRecordJob, 'runner' | 'harness' | 'billing' | 'costUsd' | 'claudeAccount'>): string {
  const runner = j.runner ?? runnerOf(j.harness)
  const name = (runner && RUNNER_NAMES[runner]) || 'unknown harness'
  const billing = j.billing ?? (runner === 'agent-sdk' ? 'api-key' : undefined)
  const paid = j.harness === 'ollama' || runner === 'ollama'
    ? 'free (local)'
    : billing
      ? BILLING_NAMES[billing]!
      : 'billing unknown'
  const parts = [name, paid, ...(j.claudeAccount ? [`account ${j.claudeAccount}`] : [])]
  if (billing === 'api-key' && typeof j.costUsd === 'number') parts.push(`$${j.costUsd.toFixed(2)}`)
  return parts.join(' · ')
}

/** Said wherever commits are shown when the last one is what the job had not committed when its time ran out (job-unfinished.ts). */
export const UNFINISHED_WORDS = 'the last commit is UNFINISHED: the job ran out of time, and it holds what was not committed'

/** The result without the trailing "[N commits came back…]" note: the "N commits ready" line says it once. */
export function resultWithoutCommitsNote(j: { result?: string; bundle?: unknown }): string {
  const r = j.result ?? ''
  return j.bundle ? r.replace(/\n*\[\d+ commits? came back with this job: [^\]]*\]\s*$/, '') : r
}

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
  const blocked = !ended && !!j.questions?.some(q => q.answer === undefined)
  return { ...j, ...(runner ? { runner } : {}), ...(agent ? { agent } : {}), ...(outcome ? { outcome } : {}), ...(blocked ? { blocked: true } : {}) }
}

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
    .replace(/\bit is being updated\b/g, 'it was being updated when the job was placed')
    .replace(/\bit has not connected yet\b/g, 'it had not connected yet when the job was placed')
}
