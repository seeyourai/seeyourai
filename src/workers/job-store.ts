// A JOB's life, as pure functions: no files, no clock of its own, so every transition is testable.
//
//   queued → claimed → running → done | failed | cancelled
//
// "Running" = the worker has sent its first events. Cancel works in any state: a queued job
// ends at once; a claimed or running one is told on its next heartbeat reply and ends when the
// worker reports back (or is lost). The files and the waiting are in job-files.ts.

import { inNewLine } from './job-lines.ts'
import { mainNoteOf } from './main-note.ts'
import { maskSecrets } from '../lib/core/mask-secrets.ts'
import { carriedVerdict, strictestCarried, type CarriedVerdict } from './job-verdict.ts'
import { maskTerminal } from './terminal-feed.ts'
import { JOB_NEEDS, type JobNeed } from './needs.ts'
import { breakTotal, costParts } from '../plan/cost.ts'
import { type JobKey, type MayKey, offKey, startedOnKey } from './job-payer.ts'
import { billingOfRunner, cleanTokens } from './job-runner.ts'
import type { WorkKind } from '../lib/bot/work-kind.ts'
import { cleanDiffStat, type DiffStat } from './diff-stat.ts'
import { cleanLeftOut, type JobOutput, type OutputLeftOut } from './job-output-words.ts'
import { endsWithQuestion, runnerOf, type JobBilling, type JobOutcome, type JobProposal, type JobQuestion, type JobRunner, type JobTokens, type SessionMessage } from './run-record.ts'
import { type JobPackage } from '../link/package-view-types.ts'
import { pausedMs, type TakeOver } from './take-over-record.ts'
import { PACKAGE_TTL_MS } from '../link/package-names.ts'
import { isCloudWorker, LOCAL_WORKER } from '../lib/core/local-worker.ts'
import { namedComputer, planHolds } from './lost-words.ts'
export { namedComputer, planHolds } from './lost-words.ts'
export { runnerOf, withRunRecord, type SessionMessage, JOB_BILLINGS, JOB_OUTCOMES, JOB_RUNNERS, type JobBilling, type JobOutcome, type JobProposal, type JobQuestion, type JobRunner, type JobTokens } from './run-record.ts'
export { type JobPackage } from '../link/package-view-types.ts'

export type JobStatus = 'queued' | 'claimed' | 'running' | 'done' | 'failed' | 'cancelled'
export const FINAL: readonly JobStatus[] = ['done', 'failed', 'cancelled']
export const isFinal = (s: JobStatus): boolean => FINAL.includes(s)

/** No heartbeat for this long: the worker is lost. */
export const HEARTBEAT_LOST_MS = 60_000
/** A silent job past its timeout is held at most this long while this computer keeps stalling or restarting; then it is lost. */
export const HELD_MAX_MS = 60 * 60_000
/** A job that ended only because its worker was lost may still be completed by that worker, once, for this long. */
export const LATE_DELIVERY_MS = 24 * 3600_000
/** How long a worker keeps a job's checkout when its commits did not get away (workers/workspace.ts KEEP_MS). */
export const KEPT_DAYS = 3
/** The plain line a job delivered after a lost connection carries (its card note, its notice, its log). */
export const LATE_LINE = 'delivered late, after a lost connection'
/** Why a job ended when its worker was lost; a worker that delivers late keeps the work and sends it when it is back. */
export const lostReason = (job: Pick<Job, 'worker' | 'lateOk'>): string =>
  job.lateOk ? `the worker disconnected; its work is kept on ${job.worker} for ${KEPT_DAYS} days and is delivered by itself when it reconnects` : 'the worker disconnected'
export const DEFAULT_TIMEOUT_S = 30 * 60
export const MAX_TIMEOUT_S = 2 * 60 * 60
/** After a timeout cancel, how long the worker has to report before the job is failed anyway. */
export const CANCEL_GRACE_MS = 60_000
/** Per job, all events together (bytes of JSON). */
export const MAX_JOB_EVENT_BYTES = 1024 * 1024
/** A queued instance expires after this (well before its agent package does). */
export const QUEUED_INSTANCE_MS = 2 * 60 * 60 * 1000
/** How long a queued job waits for a worker before it ends failed, when `--queue-timeout` does not say. */
export const QUEUE_TTL_MS = PACKAGE_TTL_MS
/** The longest queue wait a caller may ask for. The agent package waiting with the job is good for as long. */
export const MAX_QUEUE_TTL_MS = 24 * 60 * 60 * 1000
/** The shortest queue wait a caller may ask for. */
export const MIN_QUEUE_TIMEOUT_S = 10

/** How long this job may wait queued, from when it was made. */
export const queueWaitMs = (job: Pick<Job, 'queueTimeoutSec'>): number => Math.min(MAX_QUEUE_TTL_MS, (job.queueTimeoutSec ?? QUEUE_TTL_MS / 1000) * 1000)

/** "3h", "90m", "45s": a span said the way it was typed. */
export function spanWords(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return s % 3600 === 0 && s >= 3600 ? `${s / 3600}h` : s % 60 === 0 && s >= 60 ? `${s / 60}m` : `${s}s`
}

/** "2h 10m ago", "5m ago", "under a minute ago": when a worker was last heard from. */
export function seenWords(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000))
  return m < 1 ? 'under a minute ago' : m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''} ago`
}

/** The line a job that no worker took ends with, and a submit warns with: "demo-linux last seen 2h 10m ago" or "no worker connected". */
export const seenLine = (worker: string, lastSeen: number | null | undefined, now: number): string =>
  typeof lastSeen === 'number' && lastSeen > 0 ? `${worker} last seen ${seenWords(now - lastSeen)}` : 'no worker connected'

/** One event (bytes of JSON). */
export const MAX_EVENT_BYTES = 96 * 1024
export const MAX_PROMPT_BYTES = 64 * 1024
export const MAX_RESULT_BYTES = 64 * 1024

export const JOB_ID_RE = /^j-[a-z0-9]{6,32}$/

/** What a worker may send. Anything else is dropped: a worker never names a board action. */
export type JobEvent =
  | { type: 'text'; text: string }
  | { type: 'tool'; text: string }
  | { type: 'progress'; text: string; /** `--with-main`: the line saying main was not merged in. */ mainNote?: true; /** The repo's host was reached from the worker. */ fetched?: true }
  | { type: 'note'; text: string; /** A clone's note call with choices: the owner's thread shows it as a tap decision card. */ choices?: string[] }
  | { type: 'link'; url: string; label?: string }
  | { type: 'error'; text: string }
  /** The clone's newest turn failed with the plan-limit error (a structural flag, never worded); resetsAt in ms when known. An older primary drops it. */
  | { type: 'limit'; resetsAt?: number }

export const EVENT_TYPES = ['text', 'tool', 'progress', 'note', 'link', 'error', 'limit'] as const

/** The card a job came from, and how far its events have been written onto it (job-card.ts). */
export interface JobCard {
  bot: string
  id: string
  /** Events [0, written) are on the card (or were deliberately left off). */
  written: number
  /** When the last note went on (ms), for the one-a-minute limit. */
  noteAt: number
  started: boolean
  closed: boolean
  /** The job's change was merged and its end moved the card to Done (job-card.ts mayFinishCard). */
  done?: true
}

/**
 * Whether the owner was told how this job ended (workers/job-notice.ts). Only a job from a card has one, set when
 * it is made, so a record from before this existed is never told about. `sending` is written BEFORE the message
 * goes: a crash in between loses one notice and never sends two.
 */
export interface JobNotice {
  state: 'due' | 'held' | 'sending' | 'sent' | 'skipped' | 'unreached'
  /** When the state last changed (ms). */
  at?: number
  /** The text, kept while it is held for the morning and once it is sent. */
  text?: string
}

export const JOB_HARNESSES = ['claude', 'antigravity', 'grok', 'codex', 'ollama'] as const
export type JobHarness = (typeof JOB_HARNESSES)[number]

export { JOB_NEEDS }
export type { JobNeed }

export interface Job {
  id: string
  worker: string
  prompt: string
  repo?: string
  ref?: string
  /** `job run --with-main`: the worker merges the default branch into `ref` first. */
  withMain?: true
  /** It could not: the one line that says so (main-note.ts). */
  mainNote?: string
  /** Hosts the job's sandbox may reach (none by default). */
  allowHosts?: string[]
  /** The owner's `job run --setup` command for a repo on the trusted list (workers/setup-phase.ts). */
  setupRun?: string
  /** A repo job that could have had a setup step when it was made: if it no longer may when it starts, it says so (workers/setup-phase.ts). */
  setupAllowed?: true
  /** The owner's `job run --web`: the job has web search (workers/job-command.ts WEB_TOOLS). Absent = no web tools. */
  web?: true
  /** What the computer it runs on must have (`job run --needs browser`): it was placed only on one that reports it (workers/placement.ts). */
  needs?: JobNeed[]
  /** Computers it may never run on (`job run --not`): a worker's name, or `this-computer`. Held through every move. */
  notOn?: string[]
  harness?: JobHarness
  model?: string
  /** The model tier it was asked for (workers/model-tiers.ts); `model` is what that meant for this tool. Absent when a model (or nothing) was asked for. */
  tier?: string
  /** Moved once, after its first computer refused its setup step (workers/setup-platform.ts): from where, and when. Never moved a second time. */
  moved?: { from: string; at: number }
  /** Moved once because its computer got no connection to its repo's host, before any agent started (workers/job-reach-move.ts): which computer, which host, when. That computer is never chosen for it again. */
  unreached?: { worker: string; host: string; at: number }
  /** Moved while it waited, never taken by any worker, to a computer with a free slot (workers/job-queue-move.ts): from where, when, and how many times in all. */
  requeued?: { from: string; at: number; times: number }
  /**
   * It went back to the queue while it ran, once: the dashboard on this computer restarted (workers/job-restart.ts), or its worker was
   * `lost` (workers/job-lost.ts): which one, when it was last heard from, and how many messages only the first run had read. Or its AI
   * plan hit a `limit` or its sign-in was refused (workers/job-limit.ts), which may happen twice in all.
   */
  interrupted?: { at: number; /** It ran on one of the owner's API keys (job-payer.ts wasOnKey): only the accounts pay from there on. */ onKey?: true; limit?: JobLimited; lost?: { worker: string; at: number; gone?: number; /** Who ran it, as `claimedBy` was then: only that enrollment, trusted as it was, is told to hand over the folder it kept (job-lost.ts getsBefore). */ by?: { enrollment: string; trusted?: true }; /** Its worker said itself that it stopped. */ stopped?: true; /** The owner trusted that computer, as this enrollment, when it took the job and when it lost it; asked again when the job is taken anew. */ trusted?: true; enrollment?: string; /** When that worker, too old to end the first run itself, first asked for work again. */ back?: number; /** What that run may still deliver, once (job-lost.ts). */ first?: FirstRun } }
  /** The commits of its runs that ended on a plan limit or a refused sign-in, or lost their worker, set aside: `seeyourai job fetch <id> --run <n>`. Kept as long as the job's own. */
  earlier?: EarlierCommits[]
  /** When its agent package was made good again (job-limit.ts); absent = when the job was made. */
  packageAt?: number
  /** Its worker is not heard from (job-lost.ts): since when, from when its ten minutes count, and when this computer last looked. Gone once the worker is back. */
  away?: { at: number; from: number; looked: number }
  /** Interrupted like that, and its folder could not be moved to `.kept`: it is still here, and no start of the dashboard removes it. */
  leftAt?: string
  /** Whoever started it could have run it on this computer: by the owner's own right (`owner`), or because this computer is trusted (`trusted`). Absent = it could not, or nobody asked. Only a job nobody placed has it. */
  localOk?: LocalOk
  /** Why it is on this computer, when the placement chose it (workers/placement.ts); absent when someone named the computer. */
  placed?: string
  /** The agent that started this job (who may steer, answer and cancel it, with the owner), apart from `agent`, the brain it carries (--bot). Absent with `startedByOwner`: the owner. Neither (a job from before this was kept): `agent`. */
  startedBy?: string
  startedByOwner?: true
  /** The clone that delegated this task, and its job when the clone has a job record. */
  startedByClone?: string
  parent?: string
  /** A HELPER (workers/job-helper.ts): the job `parent` started it to review these commits of its own, and is waiting for its words. `told`: that job has read its end. */
  helper?: HelperOf & { told?: true }
  /** The finished job this one goes on from (workers/job-pick-up.ts), and the jobs that go on from this one. Each keeps its own end. */
  continues?: string
  continuedBy?: string[]
  /** The commits it was started on, when it goes on from a job whose change was not merged. */
  start?: GoesOnFrom
  /** A reviewer of this job said OWNER DECIDES about the change it goes on with: it may not land it (job-landing.ts landRefusal). */
  ownerDecides?: string
  /** The commits this job last sent up while it runs, for its helper (`<id>.pack.bundle`); `n`: how many times it has. Read from the bundle, not from what the job says. */
  pack?: { commit: string; base: string; /** `base` is a merge commit only the job has (`--with-main`): the commit it was made on, which the remote has. */ from?: string; commits: number; sha256: string; bytes: number; at: number; n: number }
  /** Its landing (workers/job-landing.ts): the last try, its `attempt` number, the hash of the landing file it ran, and how it ended (`unknown`: nobody saw the end, it may be merged). `commit`: what was reviewed. `tip`: the one commit made of it, which is what lands. `pid`: the program that runs it; `proc`: the landing file's own process, written down before it runs. Starts are in seconds since the epoch, null when they could not be read. */
  land?: { state: 'running' | 'landed' | 'stopped' | 'unknown'; commit: string; tip?: string; title: string; attempt: number; file: string; pid: number; pidStart?: number | null; proc?: { pid: number; start: number | null }; at: number; endedAt?: number; url?: string; why?: string; output?: string }
  /** What it was told before landing (workers/land-news.ts): when, the default branch's commit then, how many comments its card had and messages it was sent, and how often changed notes held it back. */
  landSeen?: { at: number; main?: string; /** The job's commit that was looked at then. */ commit?: string; comments?: number; said?: number; noteRounds?: number }
  /** How many messages were put in its inbox. Never the words. */
  said?: number
  /** The worker said it reads this job's inbox (a Claude Code job): `job say` reaches it at its next turn. */
  steerable?: true
  /** Its worker sends what the job's terminal shows (workers/terminal-feed.ts), kept beside its events. */
  terminal?: true
  /** The owner asked to end this one running command (the id of its tool call); its worker hears it with each heartbeat's answer. */
  stopCommand?: { id: string; at: number; by: string }
  /** Its worker keeps its session, so the owner may take it over (workers/take-over.ts). */
  takeable?: true
  /** The owner has taken it over (take-over-record.ts). Gone once it works by itself again. */
  takeOver?: TakeOver
  /** How long it was taken over before, in all: its time limit stood still (take-over-record.ts pausedMs). */
  pausedMs?: number
  /** The job's turn is over (its result came; its input is closed): a message now would be lost. */
  turnDone?: true
  /** The job called its done tool; its worker has not reported the end yet. The worker's finish (or the lost-worker sweep) ends the job with this summary, so its commits can still arrive. */
  doneCall?: { summary: string; blocked?: true; lost?: true; at: number; rawVerdict?: CarriedVerdict }
  /** What the request itself named (`host`, `tier`, `model`, `tool`, `brain`); everything else was left to the router and defaulted. */
  asked?: string[]
  status: JobStatus
  createdAt: number
  /** Its place in line, once moved (Run next; job-lines.ts byLine); absent = createdAt. `lineKey`: its id there, for two of the same moment. */
  lineAt?: number
  lineKey?: string
  /** `agent`: moved by the agent that started it, among its own jobs. */
  movedUp?: { by: string; at: number; agent?: true }
  /** Until when nothing could take it, because the list of Claude cloud accounts could not be read: its wait counts from then. */
  waitFrom?: number
  /** It waited for a computer that was switched off (switched-off.ts): its package is made good again when it is taken, however long that was. */
  heldOff?: true
  claimedAt?: number
  startedAt?: number
  endedAt?: number
  /** Last time the worker was heard from about this job. */
  beatAt?: number
  timeoutSec: number
  /** How long it may wait queued for a worker (seconds); absent = QUEUE_TTL_MS. Never more than MAX_QUEUE_TTL_MS. */
  queueTimeoutSec?: number
  /** SHA-256 of the per-job key the worker presents on its events; dropped when the job ends. */
  jobKeyHash?: string
  /** Both sides can deliver this job's end late (the worker said 'late-delivery' when it took it; it was told `late`). */
  lateOk?: true
  /**
   * The job ended ONLY because its worker was lost, and its worker delivers late: the same enrollment may still send this
   * attempt's end (with the same key) once, until LATE_DELIVERY_MS after `at`. Dropped when it comes or the time is over.
   */
  lost?: { at: number; keyHash: string; /** The enrollment (token hash) that claimed it (`claimedBy`). */ enrollment?: string; /** The owner had marked that enrollment trusted when it claimed the job. */ trusted?: true }
  /** When it was first past its timeout but not ended for it, because this computer was just back from a stall (see HELD_MAX_MS). */
  heldAt?: number
  /** The enrollment (token hash) of the worker that claimed it, and whether the owner trusted that computer then. Absent on this computer's own runner. */
  claimedBy?: { enrollment: string; trusted?: true }
  /**
   * SHA-256 of the job's key, kept when the job was ended done (its done tool) before its worker's own end report came: that report
   * may still add the model's final words, once, with this key, from the enrollment that claimed it, within LATE_DELIVERY_MS.
   */
  tailKeyHash?: string
  /** When the end arrived late, after a lost connection. */
  deliveredLate?: number
  /** The highest event batch number taken; a batch at or below it is a repeat. */
  seq: number
  /** How many events are stored. */
  events: number
  /** Events pruned off the front of an instance's file after the primary read them: event number n is line n - eventBase. */
  eventBase?: number
  eventBytes: number
  /** Some events were dropped for size. */
  truncated?: boolean
  cancelRequested?: boolean
  /** The cancel came from the job's own timeout: the worker's report of it ends the job failed ("timed out after Ns"), not cancelled. */
  timedOut?: true
  /** When the cancel was asked. */
  cancelAt?: number
  /** Why it failed or was cancelled, in a few words. */
  reason?: string
  result?: string
  /** The result was cut at the size limit, by the worker or here: what is missing may be its end, so nothing is decided from it (helperVerdict). */
  resultCut?: true
  /** What a reviewer's words said before masking, when masking changed it (job-verdict.ts). */
  rawVerdict?: CarriedVerdict
  exitCode?: number | null
  /** The commits a `--repo` job made, packed by its worker and kept here (workers/job-bundle.ts): `seeyourai job fetch <id>` lands them as branch `job/<id>`. */
  bundle?: { bytes: number; commits: number; sha256: string; branches: string[]; at: number; /** The last commit is what the job had not committed when its time ran out (job-unfinished.ts). */ unfinished?: true }
  /** Why a repo job's commits did not come back (one plain sentence from the worker), shown by `job fetch` and `job status`. */
  commitsLost?: string
  /** What the commits changed (counts and the biggest files, never contents), worked out by the worker; set only with commits that came back. */
  diffStat?: DiffStat
  /** The bundle was removed after its keeping time. */
  bundleExpired?: true
  /** Files the job brought back besides its commits (workers/job-outputs.ts), kept in `<home>/jobs/<id>.files/`: `seeyourai job fetch <id> --files <folder>`. */
  files?: JobOutput[]
  /** Files the job made that did not come back, and why (the worker's list, cleaned). */
  filesLeft?: OutputLeftOut[]
  /** The files were removed after their keeping time (the same as the commits'). */
  filesExpired?: true
  /** The bot that asked, if a bot did. */
  askedBy?: string
  card?: JobCard
  /** The kind of work (lib/bot/work-kind.ts): the card's kind, or --kind. Stored when the job is made. */
  workKind?: WorkKind
  /** Told once at the end, by the harness (job-notice.ts). Absent = this job is not told about. */
  notice?: JobNotice
  /** The queue run that started it (workers/work-queue.ts): the owner hears its end in that run's one summary, not alone; its agent gets the mail of any job. */
  queue?: string
  // The run record (what ran, where, what it cost). All optional: records written before them still load.
  /** The agent the run is for: the one that asked, or owns the card. */
  agent?: string
  /** That agent's lasting ID (BOT_ID) when the job was made: an agent made again under the same name is another one. Absent = it had none, or an older record. */
  agentId?: string
  runner?: JobRunner
  billing?: JobBilling
  /** It may run on one of the owner's API keys (job-payer.ts); absent = never. */
  mayKey?: MayKey
  /** The key of the owner's list that pays for the run it is in, or ended in. */
  apiKey?: JobKey
  /** The name of the Claude account it ran on, on a computer that has more than one (ai-setup/claude-accounts.ts). */
  claudeAccount?: string
  /** What the runner reported it cost, in US dollars; absent = not known (never a guess). */
  costUsd?: number
  /** List-price equivalent of the tokens, when the runner gave tokens and a model but no cost (never written into costUsd). */
  equivCostUsd?: number
  /** What the runner reported it used (input, output, cache); absent = not reported. */
  tokens?: JobTokens
  /** The model the runner said it ran, as opposed to `model`, the one asked for. */
  modelUsed?: string
  /** The caps an Agent SDK job runs under (the worker clamps them again), and which one stopped it. */
  maxBudgetUsd?: number
  maxTurns?: number
  limitHit?: 'budget' | 'turns'
  /** How it ended; absent while it is open. */
  outcome?: JobOutcome
  /** It ended with a question written in its reply instead of asked through the ask tool: nobody could answer it. */
  unansweredQuestion?: boolean
  /** The agent package sent with it (hash, files, bytes); the package itself is deleted when the job ends. */
  package?: JobPackage
  /** What the job asked and proposed through its tools (job-tools.ts); counts are the limits' memory. */
  questions?: JobQuestion[]
  /** What was said to its Claude cloud session, answers too, in order (workers/cloud/talk.ts sends them). */
  toSession?: SessionMessage[]
  proposals?: JobProposal[]
  /** The agent's brain git HEAD when the job was made; absent = not known (a change then has base 'unknown'). */
  brainBase?: string
  /** A short label (a channel such as 'mail' or 'chatapp') when the job works on input from outside the owner; what it proposes is quarantined, never queued for accept. Set by whoever starts the job, never by the job. */
  outside?: string
  /** The agent declined a change this job proposed; `told` once the job's next tool result carried it. */
  declines?: { change: string; reason: string; at: number; told?: true }[]
  toolUse?: { ask: number; propose: number; note: number; link: number; total: number; /** Look-ups in the brain; not in `total`. */ lookups?: number }
  /** An INSTANCE job (instances/instances.ts): a live copy of an agent on a worker. It has no timeout; it lives until it is ended, its worker is lost, or it says done. */
  lifetime?: 'open' | 'persistent'
  /** A person can talk to it live (a clone in tmux); default false. */
  interactive?: boolean
  /** 'brain' = it works with the agent's brain; 'sandboxed' (default) = it does not. */
  trust?: 'sandboxed' | 'brain'
  /** The instance this job runs (`i-xxxxxxxx`): what its proposals are signed with (`instance:<id>`), and the key of its inbox. */
  instance?: string
  /** A CLONE on this computer (clones on job rails, slice 4): the job is the clone's only record. Absent for every other job. */
  clone?: JobClone
}

export type LocalOk = 'owner' | 'trusted'

/** A computer whose plan refused the job: it is not given to it again before `until` (the reset the tool named), or, without one, before its meter shows room. Or (`signIn`) its sign-in was refused: not before it says that it is signed in. */
export interface LimitHold { worker: string; at: number; until?: number; signIn?: true; /** The name of the Claude account that refused, on a computer with more than one. */ account?: string; /** Its id, which a new name does not change; absent from an older worker. */ accountId?: string }

/** Its AI plan hit a limit while it ran, or its sign-in was refused, and it was queued again (workers/job-limit.ts). */
export interface JobLimited {
  /** Where, and when. */
  worker: string
  at: number
  /** How many times it was queued again for this, this one counted. */
  times: number
  /** The last of them was a refused sign-in, no limit; and how many of `times` were. */
  signIn?: true
  signIns?: number
  /** The last of them was a run on an API key: an error of the API, or the cap of one job; and how many of these there were, not counted in `times`. */
  key?: 'credit' | 'wrong' | 'error' | 'cap'
  keys?: number
  holds: LimitHold[]
  /** It ends when it has not started by then. */
  most: number
  /** As in `lost`: messages only that run had read, and the enrollment, when the owner trusted that computer. */
  gone?: number
  trusted?: true
  enrollment?: string
  /** How many commits that run sent back (in `earlier`), or that they could not be sent. */
  commits?: number
  commitsLost?: true
}

export interface EarlierCommits { run: number; worker: string; at: number; commits: number; bytes: number; sha256: string; /** That run ended on a refused sign-in, not on a plan's limit. */ signIn?: true; /** Its run on an API key was stopped. */ key?: true; /** That run lost its worker, which sent them after the job had started again. */ lost?: true }

/**
 * The run of a job that lost its worker, once the job is queued again: its worker may have finished it all the same, and may send that
 * end once, with this run's key, from the same enrollment, until LATE_DELIVERY_MS after `at` (job-lost.ts firstTakes says what it is
 * worth). Gone once it came, was declined, or that run was heard to be still going. The key opens nothing else.
 */
export interface FirstRun {
  at: number
  keyHash: string
  enrollment: string
  trusted?: true
  /** The parts of the record that said how that run went, for when its end is the job's after all. */
  was: Pick<Job, 'claimedAt' | 'startedAt' | 'placed' | 'mainNote' | 'moved' | 'unreached' | 'requeued' | 'interrupted' | 'runner' | 'billing' | 'apiKey' | 'maxBudgetUsd' | 'maxTurns'>
  /** What it sent before its end, not the job's yet: `<id>.first.bundle` and `<id>.first.files/`. */
  bundle?: Job['bundle']
  files?: JobOutput[]
  /** The job ended only because no worker took its second start in time. */
  untaken?: true
}

/** Does its next run begin from the start, on whatever computer? (Interrupted by this computer's own restart, it goes on where its folder is.) */
export const startsOver = (job: Pick<Job, 'interrupted'>): boolean => !!(job.interrupted?.lost || job.interrupted?.limit)

/** Until when a queued job may wait: its queue time from when it was queued, and for one that waits for a plan, from when that is back (a day in all). */
export function queuedUntil(job: Job): number {
  const wait = queueWaitMs(job)
  // Counted anew when it was moved for the network; not for a reviewer, whose wait is cut to the time its parent has.
  const from = Math.max(job.interrupted?.at ?? job.createdAt, job.waitFrom ?? 0, job.helper ? 0 : job.unreached?.at ?? 0)
  const limit = job.interrupted?.limit
  if (!limit) return from + wait
  if (limit.holds.some(h => h.until === undefined)) return limit.most
  return Math.min(limit.most, Math.max(from, job.requeued?.at ?? 0, ...limit.holds.map(h => h.until!)) + wait)
}

/** A queued job whose computer is switched off (or cannot be asked): its wait counts from now, and one that waits for a plan has a whole queue time left after it. */
export function heldOffAt(job: Job, now: number): Job {
  const i = job.interrupted
  const most = now + queueWaitMs(job)
  return { ...job, waitFrom: now, heldOff: true, ...(i?.limit && i.limit.most < most ? { interrupted: { ...i, limit: { ...i.limit, most } } } : {}) }
}

/** The commits a helper looks at: `commit` on top of `base`, in the bundle with this hash. */
export interface HelperOf { commit: string; base: string; commits: number; sha256: string }

/** The commits a job goes on from: those of the kept bundle of job `parent`. It is counted from `base`, where that job's work began, so a review and a landing show all of it. */
export interface GoesOnFrom extends HelperOf { parent: string; /** `base` is a merge commit only those jobs have (`--with-main`): the commit it was made on, which the remote has. */ from?: string }

/** What the worker of this job is told to put in its checkout before it starts. */
export const startOfJob = (job: Pick<Job, 'helper' | 'parent' | 'start'>): { start?: { parent: string; commit: string; base?: string; from?: string } } =>
  job.helper && job.parent ? { start: { parent: job.parent, commit: job.helper.commit } }
    : job.start ? { start: { parent: job.start.parent, commit: job.start.commit, base: job.start.base, ...(job.start.from ? { from: job.start.from } : {}) } } : {}

/**
 * The clone part of a clone job (instances/instances.ts). The `i-` id stays the clone's name: its address
 * `<agent>+<id>`, its thread, its tmux session `<agent>--<id>` and its proposals' source `instance:<id>`.
 */
export interface JobClone {
  id: string
  task: string
  title?: string
  session: string
  address: string
  thread: string
  tool?: string
  forkSession?: string
  /** The Claude account it runs on, on a computer with more than one: where its transcript is, too. */
  claudeAccount?: { id: string; name: string }
  /** The seeyourai version it started on (absent: unknown). */
  startedOn?: string
  /** The id of the clone that replaced it when it was restarted. */
  restartedAs?: string
  /** The ended clone this one continues (a new clone seeded with its chat). */
  continuedFrom?: string
  /** The Claude Code session its own transcript is (reported by its Stop hook with its first reply): how its spend is told from the agent's. */
  sessionId?: string
  questions: { id: string; text: string; at: number; answer?: string }[]
  /** Its card on the agent's own board (the clone's notes; not a job card, so the job service never writes on it). */
  card?: { id: string; bot: string }
  /** The kind of work (lib/bot/work-kind.ts), from the card or --kind. */
  workKind?: WorkKind
}

export type JobDials = { interactive: boolean; lifetime: 'task' | 'open'; trust: 'sandboxed' | 'brain' }

/** The job's dials with their defaults. A record that says lifetime 'persistent' (the old word) reads as 'open'. */
export function dialsOf(job: Pick<Job, 'interactive' | 'trust' | 'lifetime'>): JobDials {
  return {
    interactive: job.interactive === true,
    lifetime: job.lifetime === 'open' || job.lifetime === 'persistent' ? 'open' : 'task',
    trust: job.trust === 'brain' ? 'brain' : 'sandboxed',
  }
}

export type Step<T = Job> = { ok: true; job: T } | { ok: false; error: string; status: number }

const bad = (error: string, status = 409): { ok: false; error: string; status: number } => ({ ok: false, error, status })

/** A queued job. */
export function newJob(
  o: {
    id: string
    worker: string
    prompt: string
    repo?: string
    ref?: string
    withMain?: true
    allowHosts?: string[]
    setupRun?: string
    setupAllowed?: boolean
    web?: boolean
    needs?: JobNeed[]
    notOn?: string[]
    harness?: JobHarness
    model?: string
    tier?: string
    placed?: string
    localOk?: LocalOk
    asked?: string[]
    startedBy?: string
    startedByOwner?: boolean
    startedByClone?: string
    parent?: string
    helper?: HelperOf
    continues?: string
    start?: GoesOnFrom
    ownerDecides?: string
    timeoutSec?: number
    queueTimeoutSec?: number
    askedBy?: string
    card?: { bot: string; id: string }
    workKind?: WorkKind
    runner?: JobRunner
    billing?: JobBilling
    maxBudgetUsd?: number
    maxTurns?: number
    mayKey?: MayKey
    package?: JobPackage
    agentId?: string
    queue?: string
    brainBase?: string
    outside?: string
    lifetime?: 'open'
    interactive?: boolean
    trust?: 'sandboxed' | 'brain'
    instance?: string
  },
  now: number,
): Job {
  const t = Math.round(o.timeoutSec ?? DEFAULT_TIMEOUT_S)
  const runner = o.runner ?? runnerOf(o.harness)
  return {
    id: o.id, worker: o.worker, prompt: o.prompt, status: 'queued', createdAt: now,
    timeoutSec: Math.min(MAX_TIMEOUT_S, Math.max(10, Number.isFinite(t) ? t : DEFAULT_TIMEOUT_S)),
    seq: 0, events: 0, eventBytes: 0,
    ...(typeof o.queueTimeoutSec === 'number' && Number.isFinite(o.queueTimeoutSec) ? { queueTimeoutSec: Math.min(MAX_QUEUE_TTL_MS / 1000, Math.max(MIN_QUEUE_TIMEOUT_S, Math.round(o.queueTimeoutSec))) } : {}),
    ...(o.repo ? { repo: o.repo } : {}),
    ...(o.ref ? { ref: o.ref } : {}),
    ...(o.withMain ? { withMain: true as const } : {}),
    ...(o.allowHosts?.length ? { allowHosts: o.allowHosts } : {}),
    ...(o.repo && o.setupRun ? { setupRun: o.setupRun } : {}),
    ...(o.repo && o.setupAllowed ? { setupAllowed: true as const } : {}),
    ...(o.web ? { web: true as const } : {}),
    ...(o.needs?.length ? { needs: [...o.needs] } : {}),
    ...(o.notOn?.length ? { notOn: [...o.notOn] } : {}),
    ...(o.harness ? { harness: o.harness } : {}),
    ...(o.model ? { model: o.model } : {}),
    ...(o.tier ? { tier: o.tier } : {}),
    ...(o.placed ? { placed: o.placed.slice(0, 240) } : {}),
    ...(o.localOk ? { localOk: o.localOk } : {}),
    ...(o.asked ? { asked: o.asked } : {}),
    ...(o.startedBy ? { startedBy: o.startedBy } : {}),
    ...(o.startedByOwner ? { startedByOwner: true as const } : {}),
    ...(o.startedByClone ? { startedByClone: o.startedByClone } : {}),
    ...(o.parent ? { parent: o.parent } : {}),
    ...(o.helper ? { helper: o.helper } : {}),
    ...(o.continues ? { continues: o.continues } : {}),
    ...(o.start ? { start: o.start } : {}),
    ...(o.ownerDecides ? { ownerDecides: o.ownerDecides } : {}),
    ...(o.askedBy ? { askedBy: o.askedBy } : {}),
    ...(o.askedBy || o.card ? { agent: o.askedBy ?? o.card!.bot } : {}),
    ...(o.agentId ? { agentId: o.agentId } : {}),
    ...(runner ? { runner } : {}),
    ...((o.billing ?? billingOfRunner(runner)) ? { billing: o.billing ?? billingOfRunner(runner) } : {}),
    ...(runner === 'agent-sdk' && o.maxBudgetUsd ? { maxBudgetUsd: o.maxBudgetUsd } : {}),
    ...(runner === 'agent-sdk' && o.maxTurns ? { maxTurns: o.maxTurns } : {}),
    ...(o.mayKey ? { mayKey: o.mayKey } : {}),
    ...(o.package ? { package: o.package } : {}),
    ...(o.brainBase ? { brainBase: o.brainBase } : {}),
    ...(o.outside ? { outside: o.outside } : {}),
    ...(o.instance ? { lifetime: 'open' as const, instance: o.instance } : {}),
    ...(o.card ? { card: { bot: o.card.bot, id: o.card.id, written: 0, noteAt: 0, started: false, closed: false }, notice: { state: 'due' as const } } : {}),
    ...(o.queue ? { queue: o.queue } : {}),
    ...(o.workKind ? { workKind: o.workKind } : {}),
  }
}

/** The worker takes it. Only a queued job of its own. */
export function claim(job: Job, worker: string, jobKeyHash: string, now: number): Step {
  if (job.worker !== worker) return bad('not your job', 404)
  if (job.status !== 'queued') return bad(`the job is ${job.status}`)
  // A job queued again merges again: what its earlier start said about main no longer stands.
  const { mainNote: _mn, ...rest } = job
  return { ok: true, job: { ...rest, status: 'claimed', claimedAt: now, beatAt: now, jobKeyHash } }
}

/**
 * A job whose worker refused its setup step (the sandbox there cannot run one) goes back to the queue on another computer,
 * once. Only a job the router placed (nobody named a computer), that has not moved, is not an instance or a clone, and is held by `worker`.
 */
export function movable(job: Job, worker: string): string | null {
  if (job.worker !== worker) return 'not your job'
  if (job.status !== 'claimed' && job.status !== 'running') return `the job is ${job.status}`
  if (job.cancelRequested) return 'it was cancelled'
  if (job.moved) return 'it was moved once already'
  // These moves do not ask whether the owner trusts the new computer.
  if (job.helper) return 'a reviewer a worker has had is not moved'
  return pinned(job)
}

/**
 * May a job whose computer cannot reach its repo's host go to another one? null when yes. No agent started, so nothing was done that
 * could be done twice; a reviewer may too, as the caller asks for the owner's trust in the new computer (workers/job-reach-move.ts).
 */
export function reachMovable(job: Job, worker: string): string | null {
  if (job.worker !== worker) return 'not your job'
  if (job.status !== 'claimed' && job.status !== 'running') return `the job is ${job.status}`
  if (job.cancelRequested) return 'it was cancelled'
  if (job.unreached) return 'it was moved for this once already'
  if (job.toolUse || job.doneCall || job.pack || job.bundle || job.files?.length) return 'its agent had started'
  if (job.takeOver) return 'its owner had taken it over'
  if (startedOnKey(job)) return 'it is billed to an API key of the computer it was placed on'
  return pinned(job)
}

/** Why a job stays on the computer it is on, whatever its state; null when the router chose it and may choose again. */
function pinned(job: Job): string | null {
  if (job.instance || job.clone) return 'an instance or a clone is not moved'
  if (job.interrupted && !startsOver(job)) return 'it goes on where its earlier work is kept'
  if (namedComputer(job)) return 'a computer was named for it'
  return null
}

/** How many times a waiting job may move in all. */
export const MAX_QUEUE_MOVES = 3

/**
 * May this job, still waiting on `from`, move to another computer's queue? null when yes. The safe part of a job's life is
 * from its creation until claim() turns `queued` into `claimed`: until then no worker was given it, its key or its package.
 * A job that went back to the queue after a worker had it (`moved`) is out: "never taken" cannot be said of it. One that lost its
 * worker since, or was queued again for its plan's limit or its sign-in, is in: that worker's key is worth nothing any more, and no other had it after.
 * Asked again inside the job service's one-at-a-time chain, where claim() runs too, so a job is moved or claimed, never both.
 */
export function waitingMovable(job: Job, from: string): string | null {
  if (job.worker !== from) return `the job is not on ${from}`
  if (job.status !== 'queued') return `the job is ${job.status}`
  const gaveBack = job.moved && !(startsOver(job) && job.interrupted!.at >= job.moved.at) && !(job.unreached && job.unreached.at >= job.moved.at)
  if (gaveBack || job.claimedAt || job.claimedBy || job.jobKeyHash || job.startedAt || job.seq > 0) return 'a worker has had it'
  if (job.cancelRequested) return 'it was cancelled'
  if (job.runner === 'agent-sdk') return 'it is billed to an API key of the computer it was placed on'
  if ((job.requeued?.times ?? 0) >= MAX_QUEUE_MOVES) return `it was moved ${MAX_QUEUE_MOVES} times already`
  return pinned(job)
}

/** The waiting job in `to`'s queue. Its age, its package and everything asked of it stay. */
export const requeueJob = (job: Job, to: string, placed: string, now: number): Job =>
  ({ ...inNewLine(job), worker: to, placed: placed.slice(0, 240), requeued: { from: job.worker, at: now, times: (job.requeued?.times ?? 0) + 1 } })

/** The job as it is when queued on `to`: nothing of its first attempt's claim is kept. */
export function moveJob(job: Job, to: string, placed: string, now: number): Job {
  const { mainNote: _mn, jobKeyHash: _k, claimedBy: _c, claimedAt: _a, startedAt: _s, beatAt: _b, steerable: _st, lateOk: _l, heldAt: _h, terminal: _te, stopCommand: _sc, takeable: _ta, takeOver: _to, pausedMs: _p, away: _aw, ...rest } = offKey(job)
  return { ...inNewLine(rest), worker: to, status: 'queued', seq: 0, placed: placed.slice(0, 240), moved: { from: job.worker, at: now } }
}

/** The same for a job whose computer could not reach `host`. Its other move, for a setup step or a repo's access, is not used up by it. */
export function moveUnreached(job: Job, to: string, placed: string, host: string, now: number): Job {
  const { moved: _m, requeued: _r, ...rest } = moveJob(job, to, placed, now)
  const { interrupted } = rest
  return {
    ...rest, ...(job.moved ? { moved: job.moved } : {}), unreached: { worker: job.worker, host, at: now },
    ...(interrupted?.limit ? { interrupted: { ...interrupted, limit: { ...interrupted.limit, most: now + MAX_QUEUE_TTL_MS } } } : {}),
  }
}

/** The most of a short field from the wire that is masked before it is cut to its own length. */
const WIRE_WORDS = 4_000

/** One event as stored, or null to drop it: unknown types, empty text, a link that is not http(s), over the size cap. */
export function cleanEvent(raw: unknown): JobEvent | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const type = r.type
  let ev: JobEvent | null = null
  if (type === 'link') {
    const url = typeof r.url === 'string' ? r.url.trim() : ''
    if (!/^https?:\/\/[^\s]{1,2000}$/i.test(url) || maskSecrets(url) !== url) return null
    try { if (!['http:', 'https:'].includes(new URL(url).protocol)) return null } catch { return null }
    const label = typeof r.label === 'string' ? maskSecrets(r.label.slice(0, WIRE_WORDS)).replace(/\s+/g, ' ').trim().slice(0, 80) : ''
    ev = { type, url, ...(label ? { label } : {}) }
  } else if (type === 'limit') {
    const at = typeof r.resetsAt === 'number' && Number.isFinite(r.resetsAt) && r.resetsAt > 0 ? Math.round(r.resetsAt) : undefined
    ev = { type, ...(at !== undefined ? { resetsAt: at } : {}) }
  } else if (typeof type === 'string' && (EVENT_TYPES as readonly string[]).includes(type)) {
    // A worker masks what it sends; this computer does not count on it (an older one does less).
    // Too long to be stored is dropped before it is masked: masking is what costs.
    const text = typeof r.text === 'string' && r.text.length <= MAX_EVENT_BYTES ? maskTerminal(r.text, { head: MAX_EVENT_BYTES }).text : ''
    if (!text.trim()) return null
    ev = { type: type as Exclude<JobEvent['type'], 'link' | 'limit'>, text } as JobEvent
    if (ev.type === 'progress' && r.mainNote === true && mainNoteOf(text)) ev.mainNote = true
    if (ev.type === 'progress' && r.fetched === true) ev.fetched = true
  }
  if (!ev) return null
  return Buffer.byteLength(JSON.stringify(ev)) > MAX_EVENT_BYTES ? null : ev
}

/**
 * A batch of events (also the heartbeat). A batch number at or below the last taken is a repeat:
 * its events are dropped, but it still counts as a heartbeat. Returns the events to store and
 * whether the worker should stop.
 */
/** A job that called done has this long to exit by itself; after it the worker is told to stop it (it still sends its commits and finishes, ending done). */
export const DONE_GRACE_MS = 30_000
export const doneGraceOver = (job: Job, now: number): boolean => !!job.doneCall && now - job.doneCall.at > DONE_GRACE_MS

export function takeEvents(job: Job, worker: string, seq: number, raw: unknown[], now: number): Step<{ job: Job; take: JobEvent[]; cancel: boolean }> {
  if (job.worker !== worker) return bad('not your job', 404)
  if (isFinal(job.status)) return { ok: true, job: { job, take: [], cancel: true } }
  if (job.status === 'queued') return bad('the job was not claimed')
  const beat = { ...job, beatAt: now }
  // 0 is a heartbeat alone: it takes no number, so it may hold no events (they could not be told from a repeat).
  if (!Number.isInteger(seq) || seq < 0 || (seq === 0 && raw.length > 0)) return bad('seq must be a whole number from 1 (0: a heartbeat with no events)', 400)
  if (seq <= job.seq) return { ok: true, job: { job: beat, take: [], cancel: !!job.cancelRequested || doneGraceOver(job, now) } }
  const take: JobEvent[] = []
  let bytes = job.eventBytes
  let truncated = job.truncated
  for (const r of raw.slice(0, 1000)) {
    // Past what the job may keep: not masked, as this is the dashboard's own process.
    const size = (r as { text?: unknown } | null)?.text
    if (typeof size === 'string' && size.length > MAX_JOB_EVENT_BYTES - bytes) { truncated = true; continue }
    const ev = cleanEvent(r)
    if (!ev) { if (r) truncated = true; continue }
    const n = Buffer.byteLength(JSON.stringify(ev)) + 1
    if (bytes + n > MAX_JOB_EVENT_BYTES) { truncated = true; continue }
    bytes += n
    take.push(ev)
  }
  const said = job.withMain ? take.find(e => e.type === 'progress' && e.mainNote) : undefined
  const next: Job = {
    ...beat, seq, events: job.events + take.length, eventBytes: bytes,
    ...(said?.type === 'progress' ? { mainNote: mainNoteOf(said.text)! } : {}),
    ...(truncated ? { truncated: true } : {}),
    ...(job.status === 'claimed' ? { status: 'running' as const, startedAt: now } : {}),
  }
  return { ok: true, job: { job: next, take, cancel: !!job.cancelRequested || doneGraceOver(job, now) } }
}

/** Stop it: a queued job ends now, and so does one whose worker is away; a claimed or running one is told on its next heartbeat reply. */
export function requestCancel(job: Job, now: number, reason = 'cancelled', o: { timedOut?: boolean } = {}): Job {
  if (isFinal(job.status)) return job
  if (job.status === 'queued' || job.away) return end(job, o.timedOut ? 'failed' : 'cancelled', now, reason)
  return job.cancelRequested ? job : { ...job, cancelRequested: true, reason, cancelAt: now, ...(o.timedOut ? { timedOut: true as const } : {}) }
}

function end(job: Job, status: JobStatus, now: number, reason?: string, more: Partial<Job> = {}): Job {
  const { jobKeyHash: _gone, takeOver: _over, away: _away, ...rest } = job
  const outcome: JobOutcome = status === 'done' ? 'done' : status === 'failed' ? 'failed' : 'interrupted'
  return { ...rest, outcome, ...more, status, endedAt: now, ...(reason ? { reason } : {}) }
}

/** A reason as the record keeps it: our own words from the worker, on one line, at most 200 characters; anything else is dropped. */
export function cleanReason(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  // eslint-disable-next-line no-control-regex
  const one = maskTerminal(v, { head: 2000 }).text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return one ? (one.length > 200 ? `${one.slice(0, 199)}…` : one) : undefined
}

/** A done-tool summary, then the model's words after it (when new), as one result. */
function withTail(summary: string, tail: unknown): string {
  const t = typeof tail === 'string' ? tail.trim() : ''
  return t && !summary.includes(t) ? `${summary}\n\n${t}` : summary
}

/** The worker reports the end. Asked to stop, anything short of done counts as cancelled. */
/** Text from a worker or a job, safe to print: C0, DEL and C1 controls (an 8-bit CSI too) become spaces, and the length is capped. */
export function cleanText(s: string, max = 6000): string {
  return s.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, max)
}

function equivCost(model: string, t: JobTokens, at: number): number | undefined {
  const { parts, priced } = costParts(model, { input_tokens: t.input, output_tokens: t.output, cache_read_input_tokens: t.cacheRead ?? 0, cache_creation_input_tokens: t.cacheCreation ?? 0 }, undefined, new Date(at))
  const v = breakTotal(parts)
  return priced && Number.isFinite(v) && v > 0 ? Math.round(v * 1e6) / 1e6 : undefined
}

export function finish(job: Job, worker: string, o0: { status?: unknown; result?: unknown; resultCut?: unknown; rawVerdict?: unknown; exitCode?: unknown; costUsd?: unknown; billing?: unknown; claudeAccount?: unknown; blocked?: unknown; tokens?: unknown; modelUsed?: unknown; limitHit?: unknown; reason?: unknown; commitsLost?: unknown; diffStat?: unknown; filesLeft?: unknown; mainNote?: unknown }, now: number): Step {
  if (job.worker !== worker) return bad('not your job', 404)
  if (isFinal(job.status)) return bad(`the job is already ${job.status}: this report (a result or commits) came too late and was refused`)
  if (job.status === 'queued') return bad('the job was not claimed')
  // The job called its done tool: that summary is the result, and the job is done, whatever the process did on its way out.
  const dc = job.doneCall
  const o = dc ? { ...o0, status: 'done', result: withTail(dc.summary, o0.result), blocked: dc.blocked === true } : o0
  const said = o.status === 'done' || o.status === 'failed' || o.status === 'cancelled' ? o.status : 'failed'
  // A cancel the job's own timeout asked for is a failure ("timed out after Ns", exit 1), not a cancel.
  const status: JobStatus = job.cancelRequested && said !== 'done' ? (job.timedOut ? 'failed' : 'cancelled') : said
  const result = typeof o.result === 'string' ? maskTerminal(o.result, { head: MAX_RESULT_BYTES }).text.slice(0, MAX_RESULT_BYTES) : ''
  const resultCut = o0.resultCut === true || (typeof o.result === 'string' && o.result.length > MAX_RESULT_BYTES)
  // A claim of the worker's, what its done tool said, and this computer's own reading of what came in.
  const rawVerdict = strictestCarried(dc?.rawVerdict, o0.rawVerdict, typeof o.result === 'string' ? carriedVerdict(o.result, result) : undefined)
  const exitCode = job.timedOut && status === 'failed' ? 1 : typeof o.exitCode === 'number' && Number.isInteger(o.exitCode) ? o.exitCode : null
  // Cost only when the runner gave a real number; a blocked run is a done one that stopped on a question.
  // A local model costs nothing: Claude Code reports a list price even when it talks to Ollama, so none is kept.
  const costUsd = job.harness !== 'ollama' && typeof o.costUsd === 'number' && Number.isFinite(o.costUsd) && o.costUsd >= 0 && o.costUsd < 1e6 ? o.costUsd : undefined
  const tokens = cleanTokens(o.tokens)
  // What the worker says paid for it fills a gap only: a billing set at creation is never replaced.
  const billing = !job.billing && (o.billing === 'plan' || o.billing === 'api-key') && job.harness !== 'ollama' ? o.billing : undefined
  const claudeAccount = typeof o.claudeAccount === 'string' && /^[A-Za-z0-9][A-Za-z0-9 _-]{0,23}$/.test(o.claudeAccount) ? o.claudeAccount : undefined
  const modelUsed = typeof o.modelUsed === 'string' && /^[\w.:/@+-]{1,120}$/.test(o.modelUsed) ? o.modelUsed : undefined
  // No cost but tokens and a known Anthropic model: the list price of those tokens, in its own field.
  const equivCostUsd = costUsd === undefined && tokens && modelUsed && job.harness !== 'ollama' ? equivCost(modelUsed, tokens, now) : undefined
  const limitHit = o.limitHit === 'budget' || o.limitHit === 'turns' ? o.limitHit : undefined
  const commitsLost = typeof o.commitsLost === 'string' && o.commitsLost.trim() ? cleanText(maskSecrets(o.commitsLost.slice(0, WIRE_WORDS)), 500).replace(/ +/g, ' ').trim() : undefined
  // Only a repo job whose commits came back has commits to describe (workers/diff-stat.ts); the worker's numbers are checked and capped again here.
  const diffStat = job.repo && job.bundle ? cleanDiffStat(o.diffStat) : undefined
  // The files the worker could not send, by name with why (workers/job-outputs.ts); data from the wire, cleaned and capped.
  const filesLeft = cleanLeftOut(o.filesLeft)
  const mainNote = job.withMain ? mainNoteOf(o.mainNote) : undefined
  // No done tool, and the plain result ends on a question with nothing asked through the ask tool: nobody could answer it.
  const plainQuestion = status === 'done' && !dc && o.blocked !== true && !job.questions?.length && endsWithQuestion(result)
  const more: Partial<Job> = { result, ...(resultCut ? { resultCut } : {}), ...(rawVerdict ? { rawVerdict } : {}), exitCode, ...(commitsLost ? { commitsLost } : {}), ...(diffStat ? { diffStat } : {}), ...(filesLeft ? { filesLeft } : {}), ...(mainNote ? { mainNote } : {}), ...(limitHit ? { limitHit } : {}), ...(costUsd !== undefined ? { costUsd } : {}), ...(tokens ? { tokens } : {}), ...(billing ? { billing } : {}), ...(claudeAccount ? { claudeAccount } : {}), ...(equivCostUsd !== undefined ? { equivCostUsd } : {}), ...(modelUsed ? { modelUsed } : {}), ...(status === 'done' && o.blocked === true ? { outcome: 'blocked' as const } : {}), ...(dc?.lost || plainQuestion ? { unansweredQuestion: true } : {}) }
  return { ok: true, job: end(job, status, now, status === 'done' ? undefined : (job.reason ?? cleanReason(o.reason) ?? (said === 'failed' ? 'the job failed' : 'cancelled')), more) }
}

/**
 * What time alone does to a job: its worker was revoked; no heartbeat for a minute (lost);
 * past its timeout (cancelled, and failed if the worker does not report within a minute); asked
 * to stop and silent about it for a minute (ended anyway).
 * `updating`: what its worker did instead of taking it, in words that follow its name ("is still being updated", "had no room for it"); the reason a job nobody took ends with.
 */
export function sweep(job: Job, now: number, workerEnrolled: boolean, workerSeen?: number | null, aliveSince = 0, updating?: string | null): Job {
  const out = sweepInner(job, now, workerEnrolled, workerSeen, aliveSince, updating)
  // A job that called done and then lost its worker (or ran out of time) still ends done, with its summary.
  const dc = job.doneCall
  if (dc && !isFinal(job.status) && isFinal(out.status) && out.status !== 'done') {
    const commitsLost = out.lost ? `the worker lost its connection before it sent the commits; they are kept on ${job.worker} for ${KEPT_DAYS} days and delivered by itself when it reconnects` : 'the worker stopped before it sent the commits'
    // Ended because it was asked to stop and did not say it had, while its worker is still heard from: its own end may still bring the final words.
    const heard = workerEnrolled && now - Math.max(job.beatAt ?? job.claimedAt ?? 0, aliveSince) <= HEARTBEAT_LOST_MS
    const tail = !out.lost && heard && job.cancelRequested && job.jobKeyHash ? { tailKeyHash: job.jobKeyHash } : {}
    return end(job, 'done', now, out.reason, { result: dc.summary.slice(0, MAX_RESULT_BYTES), ...(dc.rawVerdict ? { rawVerdict: dc.rawVerdict } : {}), exitCode: 0, ...(job.repo ? { commitsLost } : {}), outcome: dc.blocked ? 'blocked' : 'done', ...(dc.lost ? { unansweredQuestion: true } : {}), ...(out.lost ? { lost: out.lost } : {}), ...tail })
  }
  return out
}

/**
 * The worker's end, arriving after the job was ended for a lost connection (`job.lost`): the job gets its real end exactly as
 * if the report had come in time (the same checks and limits, through `finish`), and says it came late. The caller has checked
 * the key, the enrollment, the trust and the time. A late "cancelled" is the worker stopping the job when it heard the job had
 * ended: nobody cancelled it, so it is a failure. Anything not ended by the lost check is refused.
 */
export function finishLate(job: Job, worker: string, body: Parameters<typeof finish>[2], now: number): Step {
  if (job.worker !== worker) return bad('not your job', 404)
  const lost = job.lost
  if (!lost || !isFinal(job.status)) return bad(`the job is over (${job.status}): this report was refused`)
  if (now - lost.at > LATE_DELIVERY_MS) return bad('the job is over: its late delivery window has closed')
  const { outcome: _o, endedAt: _e, reason: _r, result: _res, resultCut: _rc, rawVerdict: _v, exitCode: _x, commitsLost: _c, unansweredQuestion: _u, lost: _l, tailKeyHash: _t, ...open } = job
  const said = body.status === 'cancelled' ? 'failed' : body.status
  // It ended, for its cost and length, when it was lost; `deliveredLate` is when its end arrived.
  const step = finish({ ...open, status: 'running', jobKeyHash: lost.keyHash }, worker, { ...body, status: said, ...(body.status === 'cancelled' ? { reason: 'the worker disconnected; it stopped the job when it reconnected' } : {}) }, lost.at)
  return step.ok ? { ok: true, job: { ...step.job, deliveredLate: now } } : step
}

/** How long a question of a Claude cloud job waits for its answer before the job ends. */
export const CLOUD_ANSWER_WAIT_MS = 24 * 60 * 60_000

/** How long a Claude cloud job has waited for answers by now: its session had ended its turn, so its time limit stands still. Two questions open at once count once. */
export function askedMs(job: Pick<Job, 'worker' | 'questions'>, now: number): number {
  if (!isCloudWorker(job.worker)) return 0
  let total = 0, upTo = 0
  for (const q of [...(job.questions ?? [])].sort((a, b) => a.askedAt - b.askedAt)) {
    const from = Math.max(q.askedAt, upTo), to = Math.min(q.answeredAt ?? now, q.askedAt + CLOUD_ANSWER_WAIT_MS)
    if (to > from) { total += to - from; upTo = to }
  }
  return total
}

/** Is a late end from this worker still possible for this job (its record only; the key, enrollment and trust are checked by the caller)? */
export const lateOpen = (job: Job, worker: string, now: number): boolean =>
  !!job.lost && isFinal(job.status) && job.worker === worker && now - job.lost.at <= LATE_DELIVERY_MS

/** Does it take one of its computer's job slots? Live copies have their own limits, and one whose worker went away takes none (a worker that still runs it asks only while it has another free). */
export const takesSlot = (j: Pick<Job, 'status' | 'away' | 'instance' | 'clone'>): boolean => (j.status === 'claimed' || j.status === 'running') && !j.away && !j.instance && !j.clone

/** Has a claimed or running job's worker been silent for too long? */
export function workerSilent(job: Job, now: number, aliveSince = 0): boolean {
  // A computer that stalls or restarts again and again must not hold a silent job open for ever.
  const heldOut = aliveSince > (job.beatAt ?? job.claimedAt ?? 0) && job.heldAt !== undefined && now - job.heldAt > HELD_MAX_MS
  return heldOut || now - Math.max(job.beatAt ?? job.claimedAt ?? now, aliveSince) > HEARTBEAT_LOST_MS
}

/** A queued job that ends because nobody took it. Marked for the run before it: its end may still be the job's. */
function untaken(job: Job): Job {
  const lost = job.interrupted?.lost
  return lost?.first ? { ...job, interrupted: { ...job.interrupted!, lost: { ...lost, first: { ...lost.first, untaken: true } } } } : job
}

function sweepInner(job: Job, now: number, workerEnrolled: boolean, workerSeen?: number | null, aliveSince = 0, updating?: string | null): Job {
  if (isFinal(job.status)) return job
  // A clone on this computer has no worker heartbeat and no timeout: its tmux session is its life, and the instance
  // tick (instances/instances.ts) ends it when the session goes, it stalls, it is ended or cancelled, or it calls done.
  if (job.clone) return job
  if (!workerEnrolled) return end(job, 'failed', now, job.worker === LOCAL_WORKER ? 'jobs on this computer are off' : 'worker revoked')
  // A copy nobody took in time never starts later on a stale package (it is good for 3 hours): it ends, saying why.
  if (job.status === 'queued' && dialsOf(job).lifetime === 'open' && now - job.createdAt > QUEUED_INSTANCE_MS) return end(job, 'failed', now, 'no worker took the instance in time: start it again')
  if (job.status === 'queued') {
    // No worker took it in time: it ends failed, saying who was last seen, instead of waiting for ever on a stale package.
    const wait = queueWaitMs(job)
    // A job that was interrupted counts its wait again, but its package does not start again: it ends no later than that.
    // (One that waits for a plan, or was moved for the network, gets its package made good again when it is taken: job-files.ts claimNext.)
    const limit = job.interrupted?.limit
    const packageGone = !!job.package && !limit && !job.unreached && !job.heldOff && now - (job.packageAt ?? job.createdAt) > Math.max(PACKAGE_TTL_MS, wait)
    const over = now > queuedUntil(job)
    if (limit && over && planHolds(job, job.worker, now)) return end(untaken(job), 'failed', now, limit.signIn ? `the sign-in on ${job.worker} had expired while it ran, and that computer did not say that it is signed in again within ${spanWords(limit.most - limit.at)}`
      : `the AI plan of ${job.worker} hit its limit while it ran, and had no room again within ${spanWords(limit.most - limit.at)}`)
    const twice = job.interrupted?.lost ? `it lost its worker ${job.interrupted.lost.worker} and was queued again; ` : limit ? `the ${limit.signIn ? `sign-in on ${limit.worker} had expired` : `AI plan of ${limit.worker} hit its limit`} and it was queued again; ` : job.unreached ? `${job.unreached.worker} could not reach ${job.unreached.host} and it was queued again; ` : ''
    return packageGone || over ? end(untaken(job), 'failed', now, `${twice}no worker took it in ${spanWords(wait)}: ${updating ? `${job.worker} ${updating}` : seenLine(job.worker, workerSeen, now)}`) : job
  }
  // `aliveSince`: when this computer was last back from a stall of its own (it slept, or its loop ran late). Its silence is not the worker's.
  const started = job.claimedAt ?? job.createdAt
  const silent = aliveSince > (job.beatAt ?? job.claimedAt ?? 0)
  if (workerSilent(job, now, aliveSince)) {
    // Only a job nobody asked to stop, on a worker that delivers late, may still get its end; it keeps its key's hash for that.
    const late = !!job.lateOk && !job.cancelRequested && !!job.jobKeyHash && dialsOf(job).lifetime !== 'open'
    const by = job.claimedBy ? { enrollment: job.claimedBy.enrollment, ...(job.claimedBy.trusted ? { trusted: true as const } : {}) } : {}
    return end(job, 'failed', now, lostReason({ worker: job.worker, ...(late ? { lateOk: true as const } : {}) }), late ? { lost: { at: now, keyHash: job.jobKeyHash!, ...by } } : {})
  }
  // Asked to stop and it has not said it did: end it anyway.
  if (job.cancelRequested && job.cancelAt !== undefined && now - job.cancelAt > CANCEL_GRACE_MS) {
    return end(job, job.timedOut ? 'failed' : 'cancelled', now, job.reason ?? 'cancelled', job.timedOut ? { exitCode: 1 } : {})
  }
  // An instance has no timeout: it ends when it is ended.
  if (dialsOf(job).lifetime === 'open') return job
  // This computer is back from a stall and has not heard the worker since: no timeout until it does, or until the lost check
  // above ends it, so finished work is never lost to this computer's own sleep. Never longer than HELD_MAX_MS.
  const over = now - started - pausedMs(job, now) - askedMs(job, now) > job.timeoutSec * 1000
  if (silent) return over && job.heldAt === undefined ? { ...job, heldAt: now } : job
  if (over) return requestCancel(job, now, `timed out after ${job.timeoutSec}s`, { timedOut: true })
  return job
}

/** Exit code for `job run`: 0 done, 130 cancelled, 1 anything else. */
export const exitCodeFor = (s: JobStatus, outcome?: JobOutcome): number => (s === 'done' ? (outcome === 'blocked' ? 1 : 0) : s === 'cancelled' ? 130 : 1)
