// The jobs this computer has handed to workers, on disk, and the waiting around them.
//
//   <home>/jobs/<id>.json          the job (job-store.ts)
//   <home>/jobs/<id>.events.jsonl  its events, one per line, in order
//   <home>/jobs/<id>.terminal.jsonl  what its terminal showed (terminal-store.ts)
//
// One service per daemon: it does one change at a time, wakes long polls when something changes,
// and turns events into notes on the job's card (job-card.ts) with the board code that already
// exists (board/store.ts changeBoard), signed as the job.

import { byLine, isCloneJob, keyOf, lineOf, starterOf } from './job-lines.ts'
import { boardOf, checkCardPrs, type PrCheckOpts } from '../board/index.ts'
import { createReadStream } from 'node:fs'
import { appendFile, copyFile, cp, lstat, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { BUNDLE_MAX_BYTES, bundleLostWhy, commitsWords, dropJobBranch, dropLooks, earlierBundlePath, fetchJobBundle, fetchMissing, firstBundlePath, inspectBundle, isAncestor, type KeptCheckout, mainTouched, remoteDefaultTip, type RemoteFetch, type RemoteTip, jobBundlePath, packBundlePath, startBundlePath } from './job-bundle.ts'
import { goOnRefusal, queueAgain, RESTARTED } from './job-restart.ts'
import { againMail, asFirstRun, firstTakes, lookForWorker, lostRefusal, maySendFirst, NOT_LOOKING_MS, queueLost, reachedEnd, stoppedWithWorker, tooSoonFor, withoutFirst } from './job-lost.ts'
import { earlierCommand, limitMail, limitNote, limitRefusal, limitReport, mayHaveKey, queueLimited, roomAgain, setAside } from './job-limit.ts'
import type { KeyStop, PlanLimit } from './plan-limit.ts'
import { renewPackage } from '../link/agent-package.ts'
import { localTime } from '../lib/core/dates.ts'
import { switchedOffNow } from './switched-off.ts'
import { notTakenWords, waitingWords, type WaitState } from './job-wait-words.ts'
import { ANOTHER_AGENT, copyRefusal, HELPER_LIMITS, helperRefusal, helperResultText, helpersOf, helperTime, helperVerdict, jobEnding, ofThisRun, parentLeft, reviewsOf, VERDICT_WORDS, type CopyHooks } from './job-helper.ts'
import { firstOutputsDir, jobOutputPath, jobOutputsDir, OUTPUT_LIMITS, outputType, sameName, sizeWords } from './job-outputs.ts'
import { loadWorkers } from './worker-tokens.ts'
import { computerLabel, isCloudWorker, switchedOffCloneWords } from '../lib/core/local-worker.ts'
import { LOCAL_WORKER } from './local-jobs.ts'
import { normalizeRepoUrl } from './trusted-repos.ts'
import { CLOUD_REFUSAL, cloudWorkerName, loadCloudAccounts } from './cloud/accounts.ts'
import { spentCloudWorkers } from './cloud/limits.ts'
import { KEEP_MS } from './workspace.ts'
import { createTerminalStore, terminalFile, type TerminalRead } from './terminal-store.ts'
import { JobEventReader } from './job-events-read.ts'
import { askHandBack, askStopTurn, askTakeOver, heardTakeOver, orderOf, sayToTaken } from './take-over-record.ts'
import { agentIdNow, agentStillHere } from '../agents/names.ts'
import { cleanReport, type TakeOverOrder } from './take-over-view.ts'
import { typedMessage } from './instance.ts'
import type { TranscriptFs } from '../lib/claude/transcript-cache.ts'
import { endsCard, firstLines, jobAuthor, mayFinishCard, planCard } from './job-card.ts'
import { isLookup, lookupAgentOf, lookupLog, lookupRefusal, runLookup, type BrainLookup, type LookupCall } from './brain-lookup.ts'
import { computerTrustedFor, jobTrustedComputer, onOutsideInput } from './trusted-computers.ts'
import { answerHoldsSecret, asksForSecret, SECRET_NOT_SENT, SecretTextError } from './secret-ask.ts'
import { cloneMail, cloneMailRefusal, endsWithQuestion, MAIL_ONLY_CLONES, openQuestions, parseToolCall, agentMayKeep, proposalMail, questionMail, settledBy, TOOL_LIMITS, UNANSWERED_NOTE, type ToolResult } from './job-tools.ts'
import { maskSecrets, secretKinds } from '../lib/core/mask-secrets.ts'
import { maskTerminal, maskWhole } from './terminal-feed.ts'
import { carriedVerdict, strictestCarried } from './job-verdict.ts'
import { brainHead, CHANGE_LIMITS, deleteChange, inTurn, listChanges, makeChange, newChangeId, saveChange, teachExpired } from '../brain/brain-changes.ts'
import { dropChange, quarantineChange } from '../brain/quarantine.ts'
import { inQuietHours, LAND_UNKNOWN, noticeKind, noticeText, summaryText } from './job-notice.ts'
import type { BuiltPackage } from '../link/agent-package.ts'
import { jobManifestOf } from './package-manifest.ts'
import { notWords, ruledOut, updatingWords, type WorkerUpdate } from './placement.ts'
import { createJobRecords, isShort, jobRecords, withLongParts } from './job-records.ts'
import { claim, dialsOf, finish, finishLate, heldOffAt, isFinal, movable, moveJob, moveUnreached, reachMovable, requeueJob, waitingMovable, JOB_ID_RE, KEPT_DAYS, LATE_DELIVERY_MS, LATE_LINE, lateOpen, MAX_JOB_EVENT_BYTES, MAX_RESULT_BYTES, MAX_PROMPT_BYTES, newJob, planHolds, requestCancel, type SessionMessage, startsOver, sweep, takeEvents, takesSlot, withRunRecord, type GoesOnFrom, type HelperOf, type Job, type JobBilling, type JobEvent, type JobHarness, type JobNeed, type JobRunner, type LocalOk, type Step, queueWaitMs, MAX_QUEUE_TTL_MS } from './job-store.ts'
import { checkLandingFile, endLandProcess, LAND_LIMITS, landDir, type LandingEntry, landingFor, landRefusal, landRunnerAlive, landText, loadLandings, runLanding, writeLandInputs, type LandResult, type StartOf } from './job-landing.ts'
import { hasNews, lateAnswers, NEWS_LIMITS, newComments, newsLine, newsText, type LandNews, type LandSeen } from './land-news.ts'
import { type AccountStanding, chooseAccount, type KeyStanding } from '../ai-setup/view.ts'
import { apiKeysAt, KEY_FAILS, type KeyDesk, type StartedBy, type TakenKey } from '../api-keys/index.ts'
import { findJobApiKey } from './job-key.ts'
import { type JobKey, type MayKey, onKey, wasOnKey } from './job-payer.ts'
import { jobLimits } from './job-runner.ts'
import { processStart } from '../service/index.ts'
import { noteHostReach, noteRepoAccess, repoRefused } from './repo-access.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { digest, randomToken, timingSafeEqual } from '../lib/core/secrets.ts'

/** How the owner and the main agent hear a job ended (workers/job-notice-send.ts); tests pass fakes. */
export interface JobNotifier {
  /** Tell the owner through the agent's own channel (its chat, and Telegram if it has it). True = it reached them. */
  tell(agent: string, text: string): Promise<boolean>
  /** Mail the agent the result, from the job's plus-address (`agent+j-xxxx`). Best effort. */
  mail?(agent: string, job: Job, text: string): Promise<void>
}

export interface JobServiceOpts {
  home: string
  authDirPath: string
  /** The folder of a bot on this computer, for writing on its board; null = no such bot. */
  botDir: (bot: string) => Promise<string | null>
  /** Is this computer's own runner on (workers/local-jobs.ts)? Then it counts as an enrolled worker. */
  localEnabled?: () => Promise<boolean>
  /** Nothing can be said of this job of this computer now (its own runner has not started yet, or is stopping), so time does not change it (local-jobs-service.ts pending). */
  localPending?: (id: string) => boolean
  /** Tests: how a landing reads the remote's default branch, and when a process started (workers/job-landing.ts). */
  landing?: { remoteTip?: RemoteTip; remoteFetch?: RemoteFetch; startOf?: StartOf }
  /** Tests: how the pull requests on a card are asked about before a merged job's card is done (board/pr-checks.ts). */
  prChecks?: PrCheckOpts
  /** Mail with the agent a job belongs to (workers/job-mail.ts); absent = questions and proposals stay on the card only. */
  mail?: {
    send(o: { agent: string; jobId: string; subject: string; body: string }): Promise<void>
    replies(agent: string, jobId: string): Promise<{ from: string; body: string }[]>
    /** Mail from a clone to any agent (workers/job-mail.ts); absent = clones cannot send mail. */
    sendAs?(o: { from: string; conversationId: string; to: string; subject: string; body: string }): Promise<{ ok: true; id: string; to: string } | { ok: false; error: string; status: number }>
  }
  /** Looks in an agent's brain for its running job (brain-api/lookup.ts); absent = a job cannot look anything up. */
  lookUp?: BrainLookup
  /** The brain's git HEAD for an agent folder, recorded on each job as the base of what it proposes (default: git rev-parse). */
  brainHead?: (dir: string) => Promise<string | undefined>
  now?: () => number
  /** The owner's API keys (src/api-keys); default: those of this home. */
  keys?: KeyDesk
  log?: (line: string) => void
  /** Who is told, once, when a card's job ends. Absent = nobody is. */
  notifier?: JobNotifier
  /** Is it quiet hours now (default 21:30 to 07:00 local)? Notices wait for the morning. */
  quiet?: (ms: number) => boolean
  /** Also tell the owner (web chat line + Telegram) when a card's job ends. Off by default: the job's mail goes to its agent, which reads it and decides what the owner needs to hear; the owner sees that mail as a small row in the chat. */
  ownerNotices?: boolean
  /** How event files are read (tests pass one that counts bytes). */
  eventFs?: TranscriptFs
  /** The look at a job's record file before it is read or not (tests pass one that counts). */
  recordStat?: (path: string) => Promise<{ ino: number; size: number; ctimeMs: number; mtimeMs: number }>
  /**
   * How often the daemon's own loop sweeps the jobs (ms). Set only where that loop runs: a sweep much later than this means this
   * computer stalled (it slept, or ran out of memory), and every open job then gets a fresh heartbeat window before it is judged lost.
   */
  loopMs?: number
}

/** What the job service asks about the owner's API keys (bindKeys). `accounts` must not call it back. */
export interface KeyHooks {
  accounts(computer: string): Promise<{ list: readonly AccountStanding[]; next: boolean } | null>
  tell(message: string): Promise<unknown>
}

export type TakeOverAct = { do: 'start'; by: string } | { do: 'say'; text: string } | { do: 'stop-turn' } | { do: 'hand-back' }

export interface JobService {
  create(o: {
    worker: string
    prompt: string
    repo?: string
    ref?: string
    withMain?: true
    allowHosts?: string[]
    /** The owner's setup command (a repo on the trusted list only; job-routes checks both). */
    setupRun?: string
    /** The owner's `job run --web` (job-routes checks who asked). */
    web?: boolean
    /** What the computer must have (`job run --needs`); the placement chose one that has it. */
    needs?: JobNeed[]
    notOn?: string[]
    harness?: JobHarness
    model?: string
    tier?: string
    placed?: string
    /** Whoever started it could have run it on this computer (job-start.ts localOkFor). */
    localOk?: LocalOk
    asked?: string[]
    startedBy?: string
    startedByOwner?: boolean
    startedByClone?: string
    parent?: string
    /** It is a helper of `parent` (job-helper-start.ts), on the commits `parent` last sent up. */
    helper?: HelperOf
    /** It goes on from this finished job (job-pick-up-start.ts), on these commits when that job's change was not merged. */
    continues?: string
    start?: GoesOnFrom
    ownerDecides?: string
    timeoutSec?: number
    /** How long it may wait queued for a worker (seconds; 3 hours when absent, at most 24). */
    queueTimeoutSec?: number
    askedBy?: string
    card?: { bot: string; id: string }
    runner?: JobRunner
    billing?: JobBilling
    maxBudgetUsd?: number
    maxTurns?: number
    /** It may run on one of the owner's API keys (job-payer.ts; job-start.ts decides). */
    mayKey?: MayKey
    /** The queue run starting it (workers/work-queue.ts): the owner gets no notice of its own. */
    queue?: string
    /** The job works on input from outside the owner (a label such as 'mail'): what it proposes is quarantined. */
    outside?: string
    /** An instance job (instances/instances.ts): a live copy of an agent, kept until ended. Only a worker that says it runs instances may take it. */
    instance?: string
    /** Makes the agent package for the job once its id is known; an error refuses the job (nothing is saved). */
    buildPackage?: (jobId: string) => Promise<BuiltPackage>
    /** A package built before taking the placement lock, with the id in its manifest. */
    preparedPackage?: BuiltPackage
    /** Runs inside the jobs chain right after the job is saved (the card moves here, so nothing can end the job between). Must not throw. */
    afterCreate?: (job: Job) => Promise<void>
  }): Promise<Step>
  get(id: string): Promise<Job | null>
  /** Every kept job, oldest first. An ended one comes without its long parts (the whole prompt, the result, the done call's words, the package's file list): `whole` reads them. */
  list(o?: { card?: string; worker?: string; agent?: string }): Promise<Job[]>
  /** These jobs of a list with everything in their records. For the few that are shown. */
  whole(listed: readonly Job[]): Promise<Job[]>
  /** Events from number `after` on, waiting up to `waitMs` for one (or for the job to end). */
  events(id: string, after: number, waitMs?: number): Promise<{ job: Job; events: JobEvent[]; next: number } | null>
  /** Stop it. A job that waits for its end after a lost connection (`job.lost`) declines that end instead. `by`: who, for its log. */
  cancel(id: string, reason?: string, by?: string): Promise<Job | null>
  /**
   * Run next: move a waiting job to the front of its computer's line. `agent` set: an agent asks, so it only reorders its own
   * waiting jobs there (the job takes the first of their places). `place` of `of`: where it stands among the jobs that wait.
   */
  runNext(id: string, by: string, agent?: string): Promise<{ ok: true; job: Job; place: number; of: number; moved: boolean } | { ok: false; error: string; status: number }>
  /** The worker asks for work, waiting up to `waitMs`. `instance`: it runs live copies of an agent (an older worker does not say so, and is never given one). */
  claimNext(worker: string, waitMs?: number, cap?: number, features?: { package?: boolean; packageV2?: boolean; tools?: boolean; sdk?: boolean; apiKey?: boolean; instance?: boolean; steer?: boolean; web?: boolean; browserPreflight?: boolean; late?: boolean; start?: boolean; pickUp?: boolean; terminal?: boolean; takeOver?: boolean; withMain?: boolean; /** Its CPU share is used up: it takes nothing but the reviewer of a job that waits for it there. */ reviewerOnly?: boolean; /** It has no kept end to send: a job it lost may be given to it at once. */ nothingLate?: boolean; /** It ends a first run of a job that still goes on there before it starts the second (job-lost.ts). */ secondStart?: boolean; /** Of its queued jobs, only those this says yes to (workers/cloud: its start limits). */ eligible?: (job: Job) => boolean }, /** The caller's token hash (a worker on another computer): kept as `claimedBy`. */ enrollment?: string, /** Asked right before a job is given: is whoever asked still there? A job given to a process that is gone would only be lost. */ there?: () => Promise<boolean>): Promise<{ job: Job; jobKey: string; /** The key that pays for this run: for the worker that runs it, and nobody else. */ key?: { key: string; workspaceId?: string } } | null>
  /** The worker asked for something to do on its other poll (its commands): it is there, also while it has no slot free to ask for a job. */
  polled(worker: string): void
  /**
   * Put a message in an instance job's inbox (already framed by the caller). False = no such open instance job, or its inbox is full.
   * Throws SecretTextError for text that looks like it holds a secret, unless `cleared`: a person typed it signed in, or it was checked before.
   * For a Claude cloud job it is kept on the job's record (`toSession`) for the runner to send, never cut: false too when it is too long.
   */
  message(id: string, text: string, files?: InboxFile[], o?: { cleared?: boolean; /** Who says it, for the record. */ by?: string }): Promise<boolean>
  /** The runner of a Claude cloud job says what became of a message to its session, or that the session went on without the answer to a question. A job that has ended still takes what became of a message tried before its end. */
  sessionHeard(id: string, worker: string, jobKey: string | null, what: { n: number; state: Exclude<SessionMessage['state'], 'waiting'>; why?: string } | { unasked: string }): Promise<Step>
  /** An instance job's events below number `upTo` have been read by the primary: drop them, so a chatty copy never fills the log. */
  pruneEvents(id: string, upTo: number): Promise<void>
  /** The worker's long poll for its instance's messages after number `after`. `ended`: the instance is over (ended, cancelled, finished): stop. Only the job's own worker, with its key. */
  inbox(id: string, worker: string, jobKey: string | null, after: number, waitMs?: number, turnDone?: boolean): Promise<Step<{ messages: { n: number; text: string; files?: InboxFile[] }[]; ended: boolean; timedOut?: true }>>
  /** The package of a job, for the worker it is on and only with the job's key; null when there is none (any more). */
  getPackage(id: string, worker: string, jobKey: string | null): Promise<Buffer | null>
  /** A repo job's commits (workers/job-bundle.ts), sent by its worker with the job's key before it ends. The header is checked; the bundle is kept with the record. */
  putBundle(id: string, worker: string, jobKey: string | null, data: Buffer | { file: string }, commits: number, enrollment?: string, unfinished?: boolean): Promise<Step>
  /** The commits a running job has so far, sent by its worker before a call that needs them (workers/job-helper.ts). Kept until the job ends or sends newer ones. */
  putPack(id: string, worker: string, jobKey: string | null, data: Buffer | { file: string }, commits: number, base: string, from?: string): Promise<Step>
  /** The commits a helper is to review, or a job goes on from, for the worker it is on and only with its key; null when there are none. */
  getStart(id: string, worker: string, jobKey: string | null): Promise<Buffer | null>
  /** What a job's helper call needs from the program (job-helper-start.ts copyHooks). Until it is given, the call is refused. */
  bindCopies(hooks: CopyHooks): void
  /** Is this worker's update on its way (worker-updating.ts workerUpdate)? While it is, the worker is given no job. It must not call this service. Until it is given: no. */
  bindUpdates(ask: (worker: string) => Promise<WorkerUpdate | null>): void
  /** Why a computer has not taken a job that waits for it (job-wait-words.ts), given how many hold a place there. It must not call this service. Until it is given: not known. */
  bindWaits(ask: (computer: string, busy: number, repo?: string) => Promise<WaitState | null>): void
  /**
   * What the owner's API keys need to know: the Claude accounts of a computer (null: nothing is known, so no key goes before or after
   * them there), and how the owner is told of a key that is no good. Until it is given, no job of the accounts runs on a key.
   */
  bindKeys(hooks: KeyHooks): void
  /** Has this worker said that it takes a key with a job? Not known since this program started: no. */
  takesKeys(worker: string): boolean
  /** Why a queued job waits when no account and no key can pay for it where it is, and when one of them is back; null for any other job. */
  payerWait(id: string): Promise<{ why: string; until: number | null } | null>
  /** How `job list` words why a queued job waits (job-route-kit.ts listWaitWords). It may call this service. */
  bindListWords(ask: (job: Job) => Promise<string | null>): void
  /** Why a queued job has not started, in those words; null when it is not queued. */
  whyWaiting(id: string): Promise<string | null>
  /** The job's kept bundle, or null. */
  getBundle(id: string): Promise<Buffer | null>
  /**
   * One file the job brings back (workers/job-outputs.ts), sent by its worker with the job's key before it ends. The name, the size
   * and the job's count and total are checked here again; the type comes from the name. Kept with the record like the bundle.
   */
  putFile(id: string, worker: string, jobKey: string | null, name: string, data: Buffer | { file: string }, enrollment?: string): Promise<Step>
  report(id: string, worker: string, jobKey: string | null, seq: number, events: unknown[], /** How a take over stands on the worker (take-over-view.ts TakeOverReport). */ takeOver?: unknown): Promise<Step<{ cancel: boolean; timedOut?: true; stopCommand?: { id: string; at: number }; takeOver?: TakeOverOrder }>>
  /** A batch of what the job's terminal shows (workers/terminal-feed.ts), from its worker with the job's key while it runs. It changes nothing else. */
  putTerminal(id: string, worker: string, jobKey: string | null, batch: { seq?: unknown; sentAt?: unknown; entries?: unknown; running?: unknown }): Promise<Step<null>>
  /** The kept terminal from entry `after` on, or the newest with 'end'. Nothing runs in an ended job. Null = no such job. */
  terminal(id: string, after: number | 'end'): Promise<{ job: Job; page: TerminalRead; now: number } | null>
  /** Ask the job's worker to end the running command (`command`: its tool call's id; absent = the only one). The caller has checked it is the owner. */
  stopCommand(id: string, command: string | undefined, by: string): Promise<Step>
  /** The owner takes a running job over, writes to it, stops what it does with a message, or hands it back (take-over-record.ts). The caller has checked, this time too, that it is the owner. */
  takeOver(id: string, act: TakeOverAct): Promise<Step>
  /**
   * The worker's end. A job ended only by a lost connection (`job.lost`) takes it once more, late, from the same enrollment with the
   * same key within LATE_DELIVERY_MS (`enrollment`: the caller's token hash; without it nothing late is taken). So do putBundle and putFile.
   */
  finish(id: string, worker: string, jobKey: string | null, body: { status?: unknown; result?: unknown; resultCut?: unknown; rawVerdict?: unknown; exitCode?: unknown; costUsd?: unknown; billing?: unknown; claudeAccount?: unknown; claudeAccountId?: unknown; blocked?: unknown; tokens?: unknown; modelUsed?: unknown; limitHit?: unknown; planLimit?: unknown; signInRefused?: unknown; keyError?: unknown; keyAnswered?: unknown; reason?: unknown; commitsLost?: unknown; diffStat?: unknown; filesLeft?: unknown; mainNote?: unknown }, enrollment?: string): Promise<Step>
  /**
   * The worker refused the job's setup step and the router found it another computer: the job is queued there, once (job-store.ts movable).
   * Only with the job's own key. Returns the moved job, or the reason it was not moved (the caller then ends it as the worker said).
   */
  move(id: string, worker: string, jobKey: string | null, to: { computer: string; placed: string }, note: string): Promise<Step>
  /**
   * The worker got no connection to `host`, the host of the job's repo, before any agent started: the job is queued on another computer, once
   * (job-store.ts reachMovable). As for moveWaiting, everything is asked again inside the chain, `still` last (it must not call this service).
   */
  moveUnreached(id: string, worker: string, jobKey: string | null, host: string, to: { computer: string; placed: string }, note: string, still: (job: Job) => Promise<string | null>): Promise<Step>
  /**
   * A job that waits on `from`, never taken by any worker, goes to `to.computer`'s queue (workers/job-queue-move.ts chose it). One step
   * inside the chain claimNext uses: everything is asked again there, `still` last (why not, or null; it must not call this service).
   * `to.cap`: the most jobs that computer runs at once (absent for this computer, whose own runner says).
   */
  moveWaiting(id: string, from: string, to: { computer: string; cap?: number; placed: string }, note: string, still: (job: Job) => Promise<string | null>): Promise<Step>
  /**
   * A job of this computer that the dashboard stopped under (local-jobs-service.ts, at its start). `kept`: where its folder is now.
   * `stays`: it could not be moved, so it is still there, and stays (Job.leftAt). `not`: why this computer may not go on with it. With
   * neither it may be queued again, once (job-restart.ts); else it ends, saying why and where its work is.
   */
  restarted(id: string, o: { kept: KeptCheckout | null; stays?: { computer: string; dir: string; why: string }; not: string | null }): Promise<Step>
  /** The worker could not read the job's repo (workers/repo-access.ts): remembered, once the job's key is checked. */
  repoUnreadable(id: string, worker: string, jobKey: string | null): Promise<boolean>
  /** The worker got no connection to the host of the job's repo: remembered for a while, once the job's key is checked. */
  hostUnreachable(id: string, worker: string, jobKey: string | null): Promise<boolean>
  /** A job's tool call (workers/job-tools.ts): only with the job's own key, only about that job. */
  tool(id: string, worker: string, jobKey: string | null, call: unknown): Promise<ToolResult>
  /** The AI plan of `worker` has room again, or it is signed in again, for a job queued again for that (job-limit.ts): it may start there. `why`: a line for its log. */
  roomAgain(id: string, worker: string, why: string): Promise<void>
  /** The agent or owner answers a question (the oldest open one when none is named). */
  answer(id: string, o: { question?: string; text: string; by: string; force?: boolean }): Promise<{ ok: true; job: Job; question: string } | { ok: false; error: string; status: number }>
  /**
   * The agent declined a change this job proposed: the reason goes on its card, and a job still running gets it with
   * the result of its next tool call (like an answer). `delivered`: 'job' = it will be told, 'card' = the job has ended.
   */
  declined(id: string, change: string, reason: string): Promise<{ ok: true; delivered: 'job' | 'card' } | { ok: false; error: string; status: number }>
  /** Run `fn` inside the job service's one-at-a-time chain (the change queue's accept and decline). `fn` must not call another method of this service. */
  exclusive<T>(fn: () => Promise<T>): Promise<T>
  /** When this computer could last begin to hear its workers (its start, or waking from a stall); 0 = it does not watch that. */
  awakeSince(): number
  /** Time's effects on every open job (lost, timed out, revoked), and late card notes. */
  sweepAll(): Promise<void>
  /** Wait until the notices sent so far have gone (the daemon never needs this; tests do). */
  flushNotices(): Promise<void>
}

/** How long a job's commits are kept for `job fetch`. */
export const BUNDLE_KEEP_MS = 14 * 24 * 3600_000
/** The SHA-256 of a file, read as a stream (a bundle is never held whole in memory by the service). */
const sha256OfFile = (file: string): Promise<string> => new Promise((resolve, reject) => { const h = createHash('sha256'); createReadStream(file).on('data', c => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject) })
export const jobsDir = (home: string): string => join(home, 'jobs')
/** Ended jobs older than this move (record and events) to the archive folder beside the jobs folder: `job list` and the dashboard read only recent ones. */
export const ARCHIVE_AFTER_MS = 30 * 24 * 3600_000
export const jobsArchiveDir = (home: string): string => join(home, 'jobs-archive')
/** Live instances one worker runs at once (they are apart from its one job at a time). */
export const MAX_INSTANCES_PER_WORKER = 3
/** A file the owner sent with a message to an instance on a worker: its bytes ride in the inbox message (base64) and the worker saves them in the job's folder. */
export interface InboxFile { name: string; type: string; data: string }
/** The most file bytes one inbox message carries (the same cap as a chat upload). */
export const INBOX_FILES_MAX_BYTES = 25 * 1024 * 1024

/** An instance's inbox: messages kept, and the longest one (characters). */
export const INBOX_LIMITS = { messages: 500, chars: 8000, /** To a Claude cloud session, answers aside: they stay on the job's record. */ toSession: 50 } as const
export const newJobId = (): string => `j-${randomBytes(5).toString('hex')}`

/** `list` sweeps first unless a sweep ended this recently (ms): how old the time-based part of a listing (lost, timed out) may be. */
export const LIST_SWEEP_FRESH_MS = 2_000

export function createJobService(o: JobServiceOpts): JobService {
  const dir = jobsDir(o.home)
  const now = o.now ?? Date.now
  const log = o.log ?? ((l: string) => process.stderr.write(`daemon: jobs: ${l}\n`))
  const file = (id: string) => join(dir, `${id}.json`)
  const evFile = (id: string) => join(dir, `${id}.events.jsonl`)
  const archDir = jobsArchiveDir(o.home)
  /** Where to read a job's events: the jobs folder, or the archive once the job has moved there. */
  const evFileForRead = async (id: string) => ((await stat(evFile(id)).catch(() => null)) || !(await stat(join(archDir, `${id}.events.jsonl`)).catch(() => null)) ? evFile(id) : join(archDir, `${id}.events.jsonl`))
  const terminals = createTerminalStore({ dir, archive: archDir, now })
  const pkgFile = (id: string) => join(dir, `${id}.package.tar.gz`)
  const inboxFile = (id: string) => join(dir, `${id}.inbox.jsonl`)
  /** What each worker said it can do on its last poll: an instance is refused up front for one that said it cannot. */
  const lastFeatures = new Map<string, { instance: boolean; apiKey: boolean }>()
  /** When each worker last asked for work (in memory): what a queued job that no worker took says it last saw. */
  const lastPoll = new Map<string, number>()
  /** The same, its polls for commands counted in: a lost job is not given away while its worker is there (job-lost.ts). */
  const lastThere = new Map<string, number>()
  /** Since when each worker has been asking without a gap: one that was away may first have the end of a lost job to send. */
  const thereSince = new Map<string, number>()
  const isThere = (worker: string): void => {
    const t = now()
    const last = lastThere.get(worker)
    if (last === undefined || Math.abs(t - last) > NOT_LOOKING_MS || (thereSince.get(worker) ?? t) > t) thereSince.set(worker, t)
    lastThere.set(worker, t)
  }
  /** The inbox: `base` is the highest number already read and trimmed away (numbers never go back), `msgs` what is left. */
  const readInboxState = async (id: string): Promise<{ base: number; msgs: { n: number; text: string; files?: InboxFile[] }[] }> => {
    const msgs: { n: number; text: string; files?: InboxFile[] }[] = []
    let base = 0
    for (const line of (await readFile(inboxFile(id), 'utf8').catch(() => '')).split('\n')) {
      if (!line) continue
      try {
        const m = JSON.parse(line) as { n?: unknown; text?: unknown; base?: unknown; files?: unknown }
        if (typeof m.base === 'number') base = m.base
        else if (typeof m.n === 'number' && typeof m.text === 'string') {
          const files = Array.isArray(m.files) ? (m.files as InboxFile[]).filter(f => f && typeof f.name === 'string' && typeof f.type === 'string' && typeof f.data === 'string') : []
          msgs.push({ n: m.n, text: m.text, ...(files.length ? { files } : {}) })
        }
      } catch { /* a torn last line */ }
    }
    return { base, msgs }
  }
  const readInbox = async (id: string) => (await readInboxState(id)).msgs
  /** Drop what the worker has read (number <= upTo). Inside serial. */
  const trimInbox = async (id: string, upTo: number): Promise<void> => {
    const { base, msgs } = await readInboxState(id)
    if (!msgs.some(m => m.n <= upTo)) return
    const keep = msgs.filter(m => m.n > upTo)
    const newBase = Math.max(base, ...msgs.filter(m => m.n <= upTo).map(m => m.n))
    await writeFileAtomic(inboxFile(id), `${JSON.stringify({ base: newBase })}\n${keep.map(m => JSON.stringify(m) + '\n').join('')}`, { mode: 0o600 })
  }

  /** Put a message at the end of a job's inbox; false when it is full (only what the worker has not read counts: it trims what it has read). Inside serial. */
  const addToInbox = async (job: Job, text: string, sent: InboxFile[] = []): Promise<boolean> => {
    const { base, msgs } = await readInboxState(job.id)
    if (msgs.length >= INBOX_LIMITS.messages) return false
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await appendFile(inboxFile(job.id), `${JSON.stringify({ n: Math.max(base, msgs.at(-1)?.n ?? 0) + 1, text, ...(sent.length ? { files: sent } : {}), at: now() })}\n`, { mode: 0o600 })
    return true
  }

  // One change at a time.
  const waiting = new Set<string>()
  let chain: Promise<unknown> = Promise.resolve()
  /** Best effort: a memory that cannot be written never changes how a job ends. */
  const noteRepo = (job: Job, readable: boolean): Promise<void> =>
    noteRepoAccess(o.home, job.worker, job.repo!, readable, now()).catch(e => log(`job ${job.id}: repo access not remembered: ${e instanceof Error ? e.message : String(e)}`))
  const noteReach = (job: Job, reached: boolean, at = now()): Promise<void> =>
    noteHostReach(o.home, job.worker, job.repo!, reached, at).catch(e => log(`job ${job.id}: whether its repo's host was reached is not remembered: ${e instanceof Error ? e.message : String(e)}`))
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn)
    chain = run.catch(() => {})
    // What the change decided to send goes after it, outside the chain: a slow Telegram never holds the jobs.
    void run.then(kick, kick)
    return run
  }
  const quiet = o.quiet ?? inQuietHours
  const ownerNotices = o.ownerNotices ?? false
  /** Notices decided inside the chain, waiting to go. The `sending` marker is already saved for each. */
  const outbox: { agent: string; /** For the owner; absent = only the mail goes (held for the morning). */ text?: string; ids: string[]; mail?: { job: Job; text: string } }[] = []
  let flushing: Promise<void> = Promise.resolve()
  function kick(): void {
    if (outbox.length) flushing = flushing.then(flush)
  }
  async function flush(): Promise<void> {
    const note = o.notifier
    for (const n of outbox.splice(0)) {
      let reached = n.text === undefined
      if (n.text !== undefined) {
        try { reached = note ? await note.tell(n.agent, n.text) : false } catch (e) { log(`notice for ${n.ids.join(', ')}: ${e instanceof Error ? e.message : String(e)}`) }
      }
      if (n.mail) await note?.mail?.(n.agent, n.mail.job, n.mail.text).catch(e => log(`mail for ${n.mail!.job.id}: ${e instanceof Error ? e.message : String(e)}`))
      if (reached) {
        // Delivered: only now is it `sent` (a crash before this leaves `sending`, which is never sent again).
        if (n.ids.length) await serial(async () => {
          for (const id of n.ids) {
            const j = await read(id)
            if (j?.notice?.state === 'sending') await save({ ...j, notice: { ...j.notice, state: 'sent', at: now() } })
          }
        }).catch(() => {})
        continue
      }
      // Said out loud, never silently: the owner was not reached. It is not tried again (that could send twice).
      log(`NOTICE NOT DELIVERED for ${n.ids.join(', ')} (agent ${n.agent}): ${n.text}`)
      await serial(async () => {
        for (const id of n.ids) {
          const j = await read(id)
          if (j?.notice?.state === 'sending') await save({ ...j, notice: { ...j.notice, state: 'unreached', at: now() } })
        }
      }).catch(() => {})
    }
  }
  // Long polls wait for a change, not on a clock of their own.
  let waiters: (() => void)[] = []
  const wake = () => { const w = waiters; waiters = []; for (const f of w) f() }
  const changed = (ms: number) => new Promise<void>(done => {
    const t = setTimeout(() => { waiters = waiters.filter(f => f !== go); done() }, ms)
    const go = () => { clearTimeout(t); done() }
    waiters.push(go)
  })
  async function waitUntil<T>(waitMs: number, check: () => Promise<T | null>): Promise<T | null> {
    const until = now() + Math.max(0, Math.min(waitMs, 60_000))
    for (;;) {
      const hit = await check()
      const left = until - now()
      if (hit !== null || left <= 0) return hit
      await changed(left)
    }
  }

  /** The records as last read (job-records.ts). The objects are shared: never change one. */
  const records = o.recordStat ? createJobRecords(dir, { stat: o.recordStat }) : jobRecords(dir)
  const read = async (id: string): Promise<Job | null> => {
    if (!JOB_ID_RE.test(id)) return null
    // An archived job is still found by id (status, logs); only the list leaves it out.
    const here = await records.one(id)
    if (here !== undefined) return here
    try { return JSON.parse(await readFile(join(archDir, `${id}.json`), 'utf8')) as Job } catch { return null }
  }
  /** While a sweep runs: the records written since it last looked, which it reads again (sweepOnce). */
  let written: Set<string> | null = null
  const save = async (given: Job) => {
    // One that came from a list: its long parts are put back before it is written.
    const job = isShort(given) ? withLongParts(given, await read(given.id)) : given
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await records.write(job.id, () => writeFileAtomic(file(job.id), `${JSON.stringify(job, null, 2)}\n`, { mode: 0o600 }))
    written?.add(job.id)
    // Every end of a job comes through here, however it ended. Said again with the cost (a late end), the count is put right.
    if (isFinal(job.status) && job.apiKey) await settleRun(job, job.costUsd)
    // The package lives as long as the job is open; the record keeps only its hash.
    if (isFinal(job.status)) { await rm(pkgFile(job.id), { force: true }).catch(() => {}); await rm(inboxFile(job.id), { force: true }).catch(() => {}); for (const f of [packBundlePath, startBundlePath]) await rm(f(o.home, job.id), { force: true }).catch(() => {}) }
  }
  const desk = o.keys ?? apiKeysAt(o.home)
  let keyHooks: KeyHooks | null = null
  /** The run of a job on a key is over, and cost this. */
  const settleRun = async (job: Job, cost: number | undefined): Promise<void> => {
    if (job.apiKey) await desk.settle(job.apiKey.run, cost).catch(e => log(`job ${job.id}: what its API key used could not be counted (${e instanceof Error ? e.message : String(e)}): no key is used until the count can be read`))
  }
  /** What a run on a key may spend: the job's own caps, or those it was made with for this. */
  const capsOf = (job: Job): { maxBudgetUsd: number; maxTurns: number } => {
    const least = jobLimits({})
    return { maxBudgetUsd: job.maxBudgetUsd ?? job.mayKey?.maxBudgetUsd ?? least.maxBudgetUsd, maxTurns: job.maxTurns ?? job.mayKey?.maxTurns ?? least.maxTurns }
  }
  const byOf = (job: Job): StartedBy | null => job.runner === 'agent-sdk' ? 'owner' : mayHaveKey(job)
  /**
   * Who pays for each of these jobs on that computer now: a key, an account, or nothing yet. Null for a job the list has nothing to do with:
   * it starts as ever. A worker that does not say it takes keys is never given one. `enrollment` is what the owner chose it by.
   */
  const payersOn = async (worker: string, enrollment: string | undefined, jobs: readonly Job[]): Promise<(job: Job) => { key: KeyStanding } | { waits: { why: string; until: number | null } } | { account: true } | null> => {
    const at = worker === LOCAL_WORKER ? LOCAL_WORKER : enrollment
    // One that had its run on a key, or was sent a message, is for the accounts alone from there on, and waits for them, whatever keys there are.
    const noKey = (j: Job): boolean => wasOnKey(j) || (!!j.mayKey && !!j.said)
    const asking = jobs.filter(j => j.status === 'queued' && (byOf(j) || noKey(j)) && !isCloneJob(j))
    if (!at || !asking.length || (worker !== LOCAL_WORKER && !lastFeatures.get(worker)?.apiKey)) return () => null
    const keys = { owner: asking.some(j => byOf(j) === 'owner') ? await desk.offered(at, 'owner') : [], agents: asking.some(j => byOf(j) === 'agents') ? await desk.offered(at, 'agents') : [] }
    if (!keys.owner.length && !keys.agents.length && !asking.some(noKey)) return () => null
    const accounts = await keyHooks?.accounts(worker).catch(() => null) ?? null
    // A job the owner started on the Agent SDK: a key the agent has of its own goes first, as ever.
    const own = new Set<string>()
    for (const j of asking) if (j.runner === 'agent-sdk' && await findJobApiKey({ home: o.home, agent: j.agent, local: true }).then(k => !!k && k.from !== 'this computer', () => true)) own.add(j.id)
    return job => {
      const by = byOf(job)
      const mine = by ? keys[by] : []
      if (job.apiKey || own.has(job.id) || (!mine.length && !noKey(job))) return null
      if (job.runner === 'agent-sdk') {
        const { key } = chooseAccount([], { next: false, now: now(), keys: mine })
        return key ? { key } : null
      }
      if (!accounts) return null
      const hold = planHolds(job, worker, now()) ? job.interrupted?.limit?.holds.find(h => h.worker === worker) : undefined
      const c = chooseAccount(accounts.list, { next: accounts.next, now: now(), keys: mine, ...(hold ? { held: hold.until === undefined ? {} : { until: hold.until } } : {}) })
      return c.key ? { key: c.key } : c.waits ? { waits: c.waits } : { account: true }
    }
  }
  /** Set the run's money aside and get the key; null when it may not be used any more. */
  const takeKey = async (job: Job, key: JobKey, worker: string, enrollment: string | undefined): Promise<TakenKey | null> => {
    const at = worker === LOCAL_WORKER ? LOCAL_WORKER : enrollment
    if (!at) return null
    // A run this computer stopped in the middle of is not left counted as one that goes on.
    await desk.settleStrays(new Set((await unfinished()).flatMap(j => j.apiKey ? [j.apiKey.run] : []))).catch(() => {})
    return desk.take(key.id, { computer: at, by: byOf({ ...job, ...(key.spare ? { runner: 'claude-code' as const } : {}) }) ?? 'agents', run: key.run, usd: job.maxBudgetUsd ?? 0 })
  }
  const payerWait = async (job: Job): Promise<{ why: string; until: number | null } | null> => {
    if (job.status !== 'queued' || !job.mayKey) return null
    const p = (await payersOn(job.worker, job.worker === LOCAL_WORKER ? undefined : (await loadWorkers(o.authDirPath)).workers.find(w => w.name === job.worker)?.tokenHash, [job]))(job)
    return p && 'waits' in p ? p.waits : null
  }
  /**
   * What the end of a run says of its key, before the run is settled: refused, resting, or good. The owner hears of one that is out until
   * they do something, once. Returns why the run ended, when it was an error of the API; a kind not known here is one too.
   */
  const keyEnded = async (job: Job, body: { status?: unknown; keyError?: unknown; keyAnswered?: unknown }): Promise<Exclude<KeyStop, 'cap'> | null> => {
    if (!job.apiKey) return null
    const is = body.status !== 'failed' || body.keyError === undefined || body.keyError === null ? null
      : (['credit', 'wrong', 'busy', 'job'] as const).find(k => k === body.keyError) ?? 'error'
    const news = await desk.ended(job.apiKey.run, { error: is, answered: body.keyAnswered === true || body.status === 'done' }).catch(() => null)
    if (news) {
      log(`the API key called ${news.name} ${news.is === 'credit' ? 'has no credit left: it is not used until its month begins again' : news.is === 'wrong' ? 'was refused as a wrong key: it is not used any more' : `failed ${KEY_FAILS} jobs in a row: it is not used any more`}`)
      if (news.is !== 'credit') void keyHooks?.tell(`${news.is === 'wrong' ? `Anthropic refused the API key called ${news.name} as a wrong key` : `The last ${KEY_FAILS} jobs on the API key called ${news.name} all ended on an error from Anthropic`}, so no job uses it any more. ${news.is === 'wrong' ? 'Paste a new one, or say that it is good' : 'Look at it in the Claude Console, then say that it is good'}, on the Usage page (API keys).`).catch(() => log('the owner could not be told of an API key that is out'))
    }
    return is === 'credit' || is === 'wrong' ? is : is && 'error'
  }
  const eventReader = new JobEventReader(o.eventFs)
  /** For the cards: a job's events from the first one its card does not have yet. */
  const cardReader = new JobEventReader(o.eventFs, 'from')
  const allEvents = async (id: string): Promise<JobEvent[]> => {
    const text = await readFile(evFile(id), 'utf8').catch(() => '')
    const out: JobEvent[] = []
    for (const line of text.split('\n')) {
      if (!line) continue
      try { out.push(JSON.parse(line) as JobEvent) } catch { /* a torn last line */ }
    }
    return out
  }
  const oldestFirst = (jobs: Job[]): Job[] => jobs.sort((a, b) => a.createdAt - b.createdAt)
  /** Every kept job, oldest first, an ended one without its long parts. Not for what runs at each event: that asks `unfinished`. */
  const all = async (o: { fresh?: boolean } = {}): Promise<Job[]> => oldestFirst(await records.all(o))
  /**
   * The jobs that have not ended, without a look at the files of those known to have. An ended job stays ended here, and
   * `save` forgets the record it writes; a change by anything else is seen by the next sweep. `since`: when it was asked for, by a caller that waited its turn (job-ids.ts).
   */
  const unfinished = async (since?: number): Promise<Job[]> => oldestFirst(await records.unfinished(since))
  const keyOk = async (job: Job, key: string | null) => !!key && !!job.jobKeyHash && key.length < 200 && timingSafeEqual(await digest(key), job.jobKeyHash)

  /** The links the job added that are not on its card yet: a note that waits its minute holds them back too. */
  const linksToCome = async (job: Job): Promise<{ url: string; label: string }[]> => (await allEvents(job.id)).slice(job.card?.written ?? 0).flatMap(e => (e.type === 'link' ? [{ url: e.url, label: e.label ?? `job ${job.id}` }] : []))

  /**
   * Ask GitHub about the other pull requests of a job whose change is merged (`url`), before its end is taken: the board keeps the answer for a
   * minute, so finishCard, which looks at the card again, does not hold every job while GitHub is asked. Outside serial.
   */
  const askPrs = async (id: string, url: string | undefined): Promise<void> => {
    try {
      const job = await read(id)
      const botDir = job?.card && !job.card.done ? await o.botDir(job.card.bot) : null
      if (!job?.card || !botDir) return
      const found = await boardOf({ dir: botDir, name: job.card.bot }).find(job.card.id)
      if (!('error' in found)) await checkCardPrs([...(found.card.links ?? []), ...await linksToCome(job)], { ...o.prChecks, ...(url ? { merged: [url] } : {}) })
    } catch { /* finishCard asks itself, and says what is wrong */ }
  }

  /** The job's change is merged and it ended done: its card is marked done, once (job-card.ts says when). Any trouble leaves the card where it is, and the closing note proposes it. Inside serial. */
  const finishCard = async (job: Job): Promise<Job> => {
    if (!job.card || job.card.closed || job.card.done || !isFinal(job.status)) return job
    const sent = job.bundle ? await inspectBundle(jobBundlePath(o.home, job.id), job.id).catch(() => null) : undefined
    const tip = sent === undefined ? undefined : sent?.ok && sent.refs.length === 1 ? sent.refs[0]!.sha : null
    // The same gate as the landing, asked again now: a trusted computer, no outside input, an agent that is not locked down.
    if (!endsCard(job, tip) || await copyGate(job)) return job
    const botDir = await o.botDir(job.card.bot)
    if (!botDir) return job
    const { url } = job.land!
    try {
      const board = boardOf({ dir: botDir, name: job.card.bot })
      const found = await board.find(job.card.id)
      if ('error' in found || found.idea || !mayFinishCard(found.card, found.board.statuses)) return job
      const note = { now: new Date(now()), who: jobAuthor(job), by: 'bot' as const }
      // The links still to come go on first: the board checks the pull requests that are on the card, not one added with the move or after it.
      for (const l of await linksToCome(job)) await board.change({ action: 'link', id: found.card.id, ...l }, note)
      await board.change({ action: 'done', id: found.card.id, why: firstLines(job.result ?? 'its change is merged'), ...(url ? { links: [url] } : {}) }, { ...note, prChecks: { ...o.prChecks, ...(url ? { merged: [url] } : {}) } })
    } catch (e) {
      log(`job ${job.id}: its change is merged, but card ${job.card.id} was not marked done: ${e instanceof Error ? e.message : String(e)}`)
      return job
    }
    const next: Job = { ...job, card: { ...job.card, done: true } }
    await save(next)
    return next
  }

  /** Write what is due on the job's card, then remember it. Inside serial. */
  const toCard = async (job0: Job): Promise<Job> => {
    const job = await finishCard(job0)
    if (!job.card) return job
    if (job.card.closed) {
      // The card was closed before the job settled: nothing more is written on it, but the job's usage still counts.
      if (isFinal(job.status)) {
        const dir = await o.botDir(job.card.bot)
        if (dir) await boardOf({ dir, name: job.card.bot }).recordJob(job).catch(e => log(`job ${job.id}: could not record its usage: ${e instanceof Error ? e.message : String(e)}`))
      }
      return job
    }
    // Each event of a job and each sweep comes here: only what the card does not have yet is read, and the whole log once, at the end.
    const from = isFinal(job.status) ? 0 : job.card.written
    if (isFinal(job.status)) cardReader.forget(evFile(job.id))
    const plan = planCard(job, from ? await cardReader.from(evFile(job.id), 0, from).catch(() => []) : await allEvents(job.id), now(), from)
    if (!plan) return job
    const botDir = await o.botDir(job.card.bot)
    if (!botDir) {
      log(`job ${job.id}: agent ${job.card.bot} is gone; its card is not written`)
    } else {
      for (const act of plan.actions) {
        try {
          await boardOf({ dir: botDir, name: job.card.bot }).change(act, { now: new Date(now()), who: jobAuthor(job), by: 'bot' })
        } catch (e) {
          log(`job ${job.id}: could not write on card ${job.card.id}: ${e instanceof Error ? e.message : String(e)}`)
        }
      }
    }
    // The job's tokens and cost go in the board's usage ledger once, by its key, so settling it again adds nothing.
    if (botDir && isFinal(job.status)) await boardOf({ dir: botDir, name: job.card.bot }).recordJob(job).catch(e => log(`job ${job.id}: could not record its usage: ${e instanceof Error ? e.message : String(e)}`))
    const next = { ...job, card: plan.card }
    await save(next)
    return next
  }

  /**
   * A card's job has ended and the owner is not told yet: work out what to say and save that it is being said, then
   * queue it (or hold it for the morning). The main agent's mail goes at once either way: it is not a ping. A queue run's job is
   * mailed about the same, and the owner hears of it in the run's one summary only. Inside serial.
   */
  const planNotice = async (job: Job): Promise<Job> => {
    if (!o.notifier || !job.card || job.notice?.state !== 'due' || !isFinal(job.status)) return job
    const events = await allEvents(job.id)
    const kind = noticeKind(job, events)
    if (!kind) {
      const next = { ...job, notice: { state: 'skipped' as const, at: now() } }
      await save(next)
      return next
    }
    let title: string | undefined
    const botDir = await o.botDir(job.card.bot)
    if (botDir) title = (await boardOf({ dir: botDir, name: job.card.bot }).read().catch(() => null))?.tasks.find(t => t.id.toLowerCase() === job.card!.id.toLowerCase())?.title
    const text = noticeText({ job, kind, ...(title ? { title } : {}), events })
    const tellOwner = ownerNotices && !job.queue
    const held = tellOwner && quiet(now())
    const next: Job = { ...job, notice: { state: held ? 'held' : 'sending', at: now(), text } }
    await save(next)
    // Held: only the mail goes now; the owner's message waits (see releaseHeld).
    outbox.push({ agent: job.card.bot, ...(tellOwner && !held ? { text } : {}), ids: held ? [] : [job.id], mail: { job: next, text } })
    return next
  }

  /** Quiet hours are over: every held notice of an agent goes as ONE message. Inside serial. */
  const releaseHeld = async (jobs: Job[]) => {
    if (!o.notifier || quiet(now())) return
    const byAgent = new Map<string, Job[]>()
    for (const j of jobs) if (j.notice?.state === 'held' && j.card) byAgent.set(j.card.bot, [...(byAgent.get(j.card.bot) ?? []), j])
    for (const [agent, held] of byAgent) {
      held.sort((a, b) => (a.endedAt ?? 0) - (b.endedAt ?? 0))
      for (const j of held) await save({ ...j, notice: { ...j.notice!, state: 'sending', at: now() } })
      outbox.push({ agent, text: summaryText(held.map(j => j.notice!.text ?? `job ${j.id} ended`)), ids: held.map(j => j.id) })
    }
  }

  /** Sweep one job: revoked, lost, timed out; then its card, then telling the owner. Inside serial. */
  const settle = async (job0: Job, enrolled: Awaited<ReturnType<typeof enrolledNow>>): Promise<Job> => {
    let job = job0
    if (job.worker === LOCAL_WORKER && !job.clone && o.localPending?.(job.id)) return job
    // A helper lives only as long as the job that waits for it.
    if (job.helper && !isFinal(job.status) && !job.cancelRequested) {
      const parent = job.parent ? await read(job.parent) : null
      // One that lost its worker starts from the beginning: nobody waits for the review of its first commits.
      const why = !parent || jobEnding(parent) ? 'the job that started it ended' : !ofThisRun(parent, job) ? `the job that started it ${parent.interrupted?.lost ? 'lost its worker' : parent.interrupted?.limit?.key ? 'had its run on an API key stopped' : 'reached the limit of its AI plan'} and starts again` : null
      if (why) { job = requestCancel(job, now(), why); await save(job); wake() }
    }
    // Nothing ends a queued one for its time while nothing could take it for this reason; a cancel still does. Its wait counts anew after
    // it: written down once a minute at most (sooner for one that may only wait briefly), so a restart knows it too.
    if (job.status === 'queued' && !job.cancelRequested && enrolled.held(job.worker)) {
      if (now() - (job.waitFrom ?? 0) >= Math.min(60_000, queueWaitMs(job) / 2)) { job = { ...job, waitFrom: now() }; await save(job) }
      return planNotice(await toCard(job))
    }
    // Nor one that waits for a computer the owner switched off: it starts when that is on again. A reviewer and a clone are waited for by somebody: their own limits stay.
    if (job.status === 'queued' && !job.cancelRequested && !job.helper && !job.instance && !job.clone && enrolled.off(job.worker)) {
      if (!job.heldOff || now() - (job.waitFrom ?? 0) >= Math.min(60_000, queueWaitMs(job) / 2)) { job = heldOffAt(job, now()); await save(job) }
      return planNotice(await toCard(job))
    }
    // Nor, for up to a day in all, one that waits for the plan of its cloud account.
    if (job.status === 'queued' && !job.cancelRequested && enrolled.spent(job.worker) && now() - job.createdAt < MAX_QUEUE_TTL_MS) {
      if (now() - (job.waitFrom ?? 0) >= Math.min(60_000, queueWaitMs(job) / 2)) { job = { ...job, waitFrom: now() }; await save(job) }
      return planNotice(await toCard(job))
    }
    // Nor, for as long, one that nothing can pay for yet: no account and none of the owner's API keys.
    if (job.status === 'queued' && !job.cancelRequested && !job.helper && now() - job.createdAt < MAX_QUEUE_TTL_MS && await payerWait(job)) {
      if (!job.heldOff || now() - (job.waitFrom ?? 0) >= Math.min(60_000, queueWaitMs(job) / 2)) { job = heldOffAt(job, now()); await save(job) }
      return planNotice(await toCard(job))
    }
    const late = job.status === 'queued' && now() - job.createdAt > queueWaitMs(job)
    const update = late ? await updateOf(job.worker).catch(() => null) : null
    // This computer is not asked: it would measure its load while everything here waits.
    const state = late && !update && job.worker !== LOCAL_WORKER ? await waitStateNow(job) : null
    const alive = aliveSince()
    const here = enrolled.has(job.worker)
    // A worker that went quiet: its job waits for it, is queued again, or ends, saying why it is not (job-lost.ts).
    const look = here ? lookForWorker(job, now(), { aliveSince: alive, wokeAt, loop: !!o.loopMs, polled: Math.max(lastThere.get(job.worker) ?? 0, startedAt) }) : { do: 'nothing' as const }
    if (look.do === 'again') return queueLostJob(job)
    if (look.do === 'wait') {
      if (look.job !== job) { await save(look.job); if (!job.away) { log(`job ${job.id}: ${job.worker} is not heard from; it has 10 minutes to come back, and 5 more to send the job's end if it is there`); wake() } }
      return toCard(look.job)
    }
    if (look.do === 'back') { job = await addEvent(look.job, { type: 'progress', text: `${job.worker} is back: the job goes on.` }); await save(job); wake() }
    let swept = sweep(job, now(), here, state?.is === 'away' ? state.lastSeen : lastPoll.get(job.worker), look.do === 'end' ? 0 : alive, update ? updatingWords(update).replace(/^is /, 'is still ') : notTakenWords(state))
    if (look.do === 'end' && swept.status === 'failed') swept = { ...swept, reason: `${swept.reason}; it was not started again by itself: ${look.why}` }
    if (swept !== job) { await save(swept); wake() }
    return planNotice(await toCard(swept))
  }
  /** Its worker did not come back (or said that it stopped): the job is queued again, once ever, and its first key opens nothing from here on. Inside serial. */
  const queueLostJob = async (job: Job, stopped = false, cost?: number): Promise<Job> => {
    const at = stopped ? now() : job.away?.at ?? now()
    // The record first: once it is written the step is done, and nothing after it may undo or repeat it.
    const by = job.claimedBy
    const trusted = by?.trusted && await computerTrustedFor(o.home, job.worker, by.enrollment).catch(() => false) ? by.enrollment : undefined
    const again = queueLost(job, now(), { at, unread: (await readInbox(job.id)).length, stopped, ...(trusted ? { trusted } : {}) })
    await save(again)
    // What its run on a key cost may still come, late (firstEnd): until then all of it counts.
    await settleRun(job, cost)
    log(`job ${job.id}: ${job.worker} ${stopped ? 'stopped while it ran' : 'did not come back'}; queued again`)
    return startsAgain(again, `Lost its worker ${job.worker} (${stopped ? 'it was stopped' : 'last heard from'} at ${localTime(at)}). It is queued again, once, and starts from the beginning.`, 'lost its worker and starts again', againMail)
  }
  /** Its AI plan hit its limit, or its sign-in was refused (job-limit.ts): queued again under the rule of the caller, its commits set aside first. Null: that could not be written, and nothing changed. Inside serial. */
  const queueLimitedJob = async (job: Job, limit: PlanLimit, body: { claudeAccount?: unknown; claudeAccountId?: unknown; commitsLost?: unknown; costUsd?: unknown }): Promise<Job | null> => {
    const by = job.claimedBy
    const trusted = by?.trusted && await computerTrustedFor(o.home, job.worker, by.enrollment).catch(() => false) ? by.enrollment : undefined
    const commitsLost = !job.bundle && typeof body.commitsLost === 'string' && body.commitsLost.trim() ? oneLine(body.commitsLost.slice(0, 4000), 500) : undefined
    const account = typeof body.claudeAccount === 'string' && /^[A-Za-z0-9][A-Za-z0-9 _-]{0,23}$/.test(body.claudeAccount) ? body.claudeAccount : undefined
    const again = queueLimited(job, now(), limit, { unread: (await readInbox(job.id)).length, ...(account ? { account } : {}), ...(typeof body.claudeAccountId === 'string' && /^(?:first|a-[0-9a-f]{8})$/.test(body.claudeAccountId) ? { accountId: body.claudeAccountId } : {}), ...(commitsLost ? { commitsLost: true } : {}), ...(trusted ? { trusted } : {}) })
    // The copy, then the record that names it, then the first file goes: a stop in between loses no commit.
    const aside = setAside(job, limit)
    try {
      if (aside) await copyFile(jobBundlePath(o.home, job.id), earlierBundlePath(o.home, job.id, aside.run))
      await save(again)
    } catch (e) {
      log(`job ${job.id}: could not be queued again: ${e instanceof Error ? e.message : String(e)}`)
      return null
    }
    await settleRun(job, typeof body.costUsd === 'number' ? body.costUsd : undefined)
    if (aside) await rm(jobBundlePath(o.home, job.id), { force: true }).catch(() => {})
    if (job.files?.length) await rm(jobOutputsDir(o.home, job.id), { recursive: true, force: true }).catch(() => {})
    log(`job ${job.id}: ${limit.key === 'cap' ? 'its run on an API key reached its cap' : limit.key ? 'its run on an API key ended on an error of the API' : limit.signIn ? `the sign-in on ${job.worker} had expired` : `the AI plan of ${job.worker} hit its limit`}; queued again`)
    return startsAgain(again, limitNote(again), limit.key === 'cap' ? 'it reached the cap of an API key, and starts again on an account' : limit.key ? 'its API key failed, and it starts again on an account' : limit.signIn ? `waits: the sign-in on ${computerLabel(job.worker)} had expired` : 'waits: its AI plan hit its limit', j => limitMail(j, commitsLost, job.files?.length))
  }
  /** What follows once the record of a job that starts from the beginning again is saved: what is left of its run goes, and its card and its agent are told. Inside serial. */
  const startsAgain = async (job: Job, note: string, subject: string, mail: (j: Job) => string[]): Promise<Job> => {
    // A look at what is new, begun for the first run's landing: it may land nothing, and says nothing to the second run.
    landings.get(job.id)?.abort()
    landings.delete(job.id)
    looks.delete(job.id)
    wake()
    await rm(packBundlePath(o.home, job.id), { force: true }).catch(() => {})
    await terminals.reset(job.id).catch(() => {})
    const noted = await addEvent(job, { type: 'note', text: note }).then(async n => { await save(n); return n }).catch(() => job)
    await mailAgent(noted, subject, mail(noted))
    return toCard(urgent(noted)).catch(() => noted)
  }
  /** A call that proved the job's key is its worker heard from, whatever it asks for. */
  const heard = (job: Job): Job => (job.away ? { ...job, beatAt: now() } : job)
  /**
   * This computer's own liveness (opts.loopMs): when it was last back from a stall. A gap between two looks of more than twice the
   * loop (at least 30 s) is a stall of its own (it slept, or it was starved), as is its start; from then each open job gets a fresh window.
   */
  let lastLook: number | null = null
  let backAt = 0
  /** When this program first looked. Who polled before that it does not know (job-lost.ts). */
  let startedAt = 0
  /** The same, but only for a stall while this program ran: not its start. */
  let wokeAt = 0
  const aliveSince = (): number => {
    if (!o.loopMs) return 0
    const t = now()
    if (lastLook === null || t - lastLook > Math.max(2 * o.loopMs, 30_000)) {
      if (lastLook !== null) { wokeAt = t; log(`this computer was stalled for ${Math.round((t - lastLook) / 1000)} s: open jobs get a fresh heartbeat window before any is judged lost`) }
      else startedAt = t
      backAt = t
    }
    // The clock went back: the mark is never in the future, or no job would be judged lost until the clock caught up.
    if (backAt > t) backAt = t
    if (wokeAt > t) wokeAt = t
    lastLook = t
    return backAt
  }
  /**
   * Why a late report for a job ended by a lost connection is refused, or null when it may be taken: the same worker and
   * enrollment, the same attempt's key, within the window, still enrolled, and not untrusted since. Inside serial.
   */
  const lateRefusal = async (job: Job, worker: string, jobKey: string | null, enrollment: string | undefined): Promise<string | null> =>
    job.lost && !(await keyOk({ ...job, jobKeyHash: job.lost.keyHash }, jobKey)) ? await lateStanding(job, worker, enrollment) ?? 'wrong job key' : lateStanding(job, worker, enrollment)
  /** The same without the key. */
  const lateStanding = async (job: Job, worker: string, enrollment: string | undefined): Promise<string | null> => {
    const lost = job.lost
    if (!lost || !lateOpen(job, worker, now())) return `the job is over (${job.status}): this report was refused`
    if (!enrollment || !lost.enrollment || !timingSafeEqual(enrollment, lost.enrollment)) return 'the job is over: it was lost by another enrollment of this worker'
    if (!(await loadWorkers(o.authDirPath)).workers.some(w => w.name === worker && w.tokenHash === enrollment)) return 'the job is over: this worker is no longer enrolled as it was'
    if (lost.trusted && !(await computerTrustedFor(o.home, worker, enrollment).catch(() => false))) return 'the job is over: the owner no longer trusts this computer'
    // Its card was run again since: the newer attempt wins, never two results on one card.
    if (job.card && (await all()).some(j => j.id !== job.id && j.createdAt > job.createdAt && j.card?.bot === job.card!.bot && j.card.id.toLowerCase() === job.card!.id.toLowerCase())) return 'the job is over: its card was run again since'
    return null
  }
  /** Is this the key of the job's first run, which lost its worker (job-lost.ts)? Then that run as a job ended only for it, and why it may deliver nothing. Inside serial. */
  const firstRunOf = async (job: Job, worker: string, jobKey: string | null, enrollment: string | undefined): Promise<{ run: Job; why: string | null } | null> => {
    const lost = job.interrupted?.lost
    if (!lost?.first || lost.worker !== worker || !(await keyOk({ ...job, jobKeyHash: lost.first.keyHash }, jobKey))) return null
    const run = asFirstRun(job)
    return { run, why: firstTakes(job) ? await lateRefusal(run, worker, jobKey, enrollment) : 'the job was cancelled' }
  }
  /** The first run's key opens nothing any more. `keep`: the commits it sent stay, as those of an earlier run, and the job, its card and its agent get one line. Inside serial. */
  const closeFirst = async (job: Job, keep: boolean, how: string): Promise<Job> => {
    const { job: closed, aside } = withoutFirst(job, keep)
    // The copy, then the record that names it, then what it was copied from.
    if (aside) await copyFile(firstBundlePath(o.home, job.id), earlierBundlePath(o.home, job.id, aside.run))
    await save(closed)
    await dropFirstFiles(job.id)
    if (!aside) return closed
    const text = `The first run, on ${aside.worker}, ${how}. ${commitsWords(aside.commits)} of it ${aside.commits === 1 ? 'is' : 'are'} kept apart: ${earlierCommand(job.id, aside.run)}. The job itself is as it was.`
    log(`job ${job.id}: ${text}`)
    let noted = await addEvent(closed, { type: 'note', text })
    // The job's closing note is on its card already: this line alone goes after it.
    if (noted.card?.closed) {
      const botDir = await o.botDir(noted.card.bot)
      if (botDir) await boardOf({ dir: botDir, name: noted.card.bot }).change({ action: 'note', id: noted.card.id, text }, { now: new Date(now()), who: jobAuthor(noted), by: 'bot' }).catch(e => log(`job ${job.id}: could not write on card ${noted.card!.id}: ${e instanceof Error ? e.message : String(e)}`))
      noted = { ...noted, card: { ...noted.card, written: noted.events } }
    }
    await save(noted)
    wake()
    await mailAgent(noted, 'has commits of its first run', [text])
    return toCard(urgent(noted))
  }
  const dropFirstFiles = async (id: string): Promise<void> => {
    await rm(firstBundlePath(o.home, id), { force: true }).catch(() => {})
    await rm(firstOutputsDir(o.home, id), { recursive: true, force: true }).catch(() => {})
  }
  /**
   * A run that asks or reports with the first run's key still goes on there, and is told to stop, as ever: what it sends as it stops is no
   * finished work, and its worker keeps its folder when that is refused. One whose commits are here is over. Inside serial.
   */
  const firstGoesOn = async (job: Job, worker: string, jobKey: string | null): Promise<Job> => {
    const lost = job.interrupted?.lost
    if (!lost?.first || lost.worker !== worker || lost.first.bundle || lost.first.files || !(await keyOk({ ...job, jobKeyHash: lost.first.keyHash }, jobKey))) return job
    return closeFirst(job, false, '')
  }
  /** The end of the first run, with that run's own key: the job's end, or commits kept, or refused; whichever, once. Inside serial. */
  const firstEnd = async (job: Job, first: { run: Job; why: string | null }, worker: string, body: Parameters<JobService['finish']>[3]): Promise<Step> => {
    const over = (why: string): Step => { log(`job ${job.id}: a late end report of its first run REFUSED: ${why}`); return { ok: false, error: `the job was started again: this report was refused (${why})`, status: 403 } }
    if (first.why) return over(first.why)
    const takes = firstTakes(job)
    if (takes === 'end' && reachedEnd(body)) {
      const step = finishLate(first.run, worker, body, now())
      if (!step.ok) return over(step.error)
      if (step.job.bundle) await copyFile(firstBundlePath(o.home, job.id), jobBundlePath(o.home, job.id))
      if (step.job.files?.length) await cp(firstOutputsDir(o.home, job.id), jobOutputsDir(o.home, job.id), { recursive: true })
      // Its length counts to when its worker was last heard from; the 24 hours count from when it was queued again.
      const taken = await tookLate({ ...step.job, endedAt: job.interrupted!.lost!.at }, job.status === 'queued' ? 'its second start, which nobody had taken yet, is dropped' : 'the earlier "no worker took it" is replaced')
      await dropFirstFiles(job.id)
      return { ok: true, job: taken }
    }
    const { bundle: had, files, was } = job.interrupted!.lost!.first!
    // The job is another run's now, but what this one used of a key is known at last.
    if (was.apiKey && typeof body.costUsd === 'number') await settleRun({ ...job, apiKey: was.apiKey }, body.costUsd)
    const said = reachedEnd(body) ? 'had finished' : body.status === 'cancelled' ? 'was stopped' : 'had failed'
    if (files?.length) log(`job ${job.id}: files its first run had sent are not kept, the job is another run's now: ${files.map(x => x.name).join(', ')}. They are in the checkout its worker keeps, when it still has one`)
    const next = await closeFirst(job, true, takes === 'end' ? `${said} there` : `${said} there, after the job had started again`)
    // Taken only when nothing is left to keep there: the worker then removes its checkout.
    return had && !files?.length && reachedEnd(body) ? { ok: true, job: next } : over(takes === 'end' ? 'that run did not finish the job' : 'the job has started again')
  }
  /** A late end is the job's end now: the log, the card, whoever was told otherwise. `instead`: what it takes the place of. Inside serial. */
  const tookLate = async (ended: Job, instead: string): Promise<Job> => {
    log(`job ${ended.id}: its end was ${LATE_LINE} (${ended.status})`)
    let late = await addEvent(ended, { type: 'progress', text: `Job ${ended.id} on ${ended.worker}: ${LATE_LINE}. It ended ${ended.status}; ${instead}.` })
    // Its card gets a new closing note, and whoever was told it failed is told once more (a queue run's summary is not sent again).
    late = { ...late, ...(late.card ? { card: { ...late.card, closed: false } } : {}), ...(late.notice && late.notice.state !== 'skipped' ? { notice: { state: 'due' as const } } : {}) }
    await save(late)
    wake()
    return planNotice(await toCard(late))
  }
  /** Commits a worker sent, checked and put at `path`. */
  const storeBundle = async (id: string, path: string, data: Buffer | { file: string }, commits: number): Promise<{ ok: true; bundle: NonNullable<Job['bundle']> } | { ok: false; error: string; status: number }> => {
    const size = Buffer.isBuffer(data) ? data.length : (await stat(data.file).catch(() => null))?.size ?? 0
    if (size === 0 || size > BUNDLE_MAX_BYTES) return { ok: false, error: `a bundle is 1 byte to ${BUNDLE_MAX_BYTES / 1024 / 1024} MB`, status: 413 }
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const tmp = `${path}.part`
    // A file on this computer (the local runner) is copied, never read into the daemon's memory.
    if (Buffer.isBuffer(data)) await writeFile(tmp, data, { mode: 0o600 })
    else await copyFile(data.file, tmp)
    const seen = await inspectBundle(tmp, id)
    if (!seen.ok) { await rm(tmp, { force: true }).catch(() => {}); return { ok: false, error: seen.error, status: 422 } }
    const sha256 = await sha256OfFile(tmp)
    await rename(tmp, path)
    const n = Number.isInteger(commits) && commits > 0 && commits <= 100_000 ? commits : 1
    return { ok: true, bundle: { bytes: size, commits: n, sha256, branches: seen.refs.map(r => r.ref.replace(/^refs\/heads\//, '')), at: now() } }
  }
  /** May this end report add the final words to a job ended done before it came (`tailKeyHash`)? Inside serial. */
  const tailOk = async (job: Job, jobKey: string | null, enrollment: string | undefined): Promise<boolean> => {
    if (!job.tailKeyHash || job.lost || job.deliveredLate || now() - (job.endedAt ?? 0) > LATE_DELIVERY_MS) return false
    // The enrollment that claimed it; this computer's own runner has none on either side. A job claimed before claims were
    // recorded: an enrollment that is this worker's now (the job's own key is needed either way).
    const same = job.claimedBy ? !!enrollment && timingSafeEqual(enrollment, job.claimedBy.enrollment)
      : job.worker === LOCAL_WORKER ? enrollment === undefined
      : !!enrollment && (await loadWorkers(o.authDirPath)).workers.some(w => w.name === job.worker && w.tokenHash === enrollment)
    if (!same) return false
    // As for a late end: not from a computer the owner trusted then and no longer does.
    if (job.claimedBy?.trusted && !(await computerTrustedFor(o.home, job.worker, job.claimedBy.enrollment).catch(() => false))) return false
    return keyOk({ ...job, jobKeyHash: job.tailKeyHash }, jobKey)
  }
  /** May a job be moved there: enrolled, and not switched off. */
  const takesJobs = async (worker: string): Promise<boolean> => { const e = await enrolledNow(); return e.has(worker) && !e.off(worker) }
  const enrolledNow = async () => {
    const names = new Set((await loadWorkers(o.authDirPath)).workers.map(w => w.name))
    const accounts = await loadCloudAccounts(o.authDirPath)
    for (const a of accounts ?? []) names.add(cloudWorkerName(a.name))
    // A list of cloud accounts that cannot be read takes none away: their jobs are held, not ended as revoked, and not handed out.
    const held = (worker: string) => !accounts && isCloudWorker(worker)
    const off = await switchedOffNow(o.home, o.authDirPath)
    // This computer switched off is still here: what runs goes on, and what names it waits.
    if (off.has(LOCAL_WORKER)) names.add(LOCAL_WORKER)
    // Last, with nothing waited for after it: the runner of this computer may start meanwhile, and an old "off" would fail the job it just put back in the queue.
    if (await o.localEnabled?.().catch(() => false)) names.add(LOCAL_WORKER)
    const spent = await spentCloudWorkers(o.home, accounts ?? [], now())
    return { has: (worker: string) => names.has(worker) || held(worker), held, off: (worker: string) => off.has(worker), spent: (worker: string) => spent.has(worker) }
  }

  /** Add an event written by the primary itself (a tool's note, an answer); inside serial. */
  const addEvent = async (job: Job, ev: JobEvent): Promise<Job> => {
    const line = JSON.stringify(ev) + '\n'
    const n = Buffer.byteLength(line)
    if (job.eventBytes + n > MAX_JOB_EVENT_BYTES) return { ...job, truncated: true }
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await appendFile(evFile(job.id), line, { mode: 0o600 })
    return { ...job, events: job.events + 1, eventBytes: job.eventBytes + n }
  }

  // Masked whole, then cut: these lines are stored and shown.
  const oneLine = (s: string, max = 600) => { const t = maskWhole(s).replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max)}…` : t }

  /** An answer by mail to the job's plus-address becomes the answer to its oldest open question. Inside serial. */
  const pullMail = async (job: Job): Promise<Job> => {
    if (!o.mail || !job.agent || isFinal(job.status)) return job
    let replies: { from: string; body: string }[] = []
    try { replies = await o.mail.replies(job.agent, job.id) } catch (e) { log(`job ${job.id}: could not read its mail: ${e instanceof Error ? e.message : String(e)}`) }
    let next = job
    for (const r of replies) {
      // Only the agent itself (or the dashboard): any other sender's mail is not an answer.
      if (r.from !== job.agent && r.from !== 'dashboard') { log(`job ${job.id}: mail from '${r.from}' is not an answer`); continue }
      const target = openQuestions(next).find(q => !q.alarm)
      if (!target) continue
      const text = r.body.trim().slice(0, TOOL_LIMITS.questionBytes * 2)
      if (!text) continue
      if (answerHoldsSecret(text, target.text)) { next = await toCard(urgent(await addEvent(next, { type: 'note', text: `The answer to ${target.id} was refused. ${SECRET_NOT_SENT}` }))); await save(next); continue }
      next = await applyAnswer(next, target.id, text, `mail from ${r.from}`)
    }
    return next
  }

  /** One more message for a cloud session, with the next number. */
  const withSessionMessage = (job: Job, text: string, by: string, question?: string): Job => {
    const list = job.toSession ?? []
    return { ...job, toSession: [...list, { n: list.length + 1, text, at: now(), by, ...(question ? { question } : {}), state: 'waiting' }] }
  }

  /** A question or answer goes on the card at once, not at the card's one-note-a-minute pace. */
  const urgent = (job: Job): Job => (job.card ? { ...job, card: { ...job.card, noteAt: 0 } } : job)

  const applyAnswer = async (job: Job, qid: string, text: string, by: string): Promise<Job> => {
    const asked = job.questions ?? []
    const target = asked.find(q => q.id === qid)
    const settled = target ? settledBy(asked, target) : []
    const questions = asked.map(q => (settled.includes(q) ? { ...q, answer: text, answeredAt: now(), answeredBy: by } : q))
    // The answer of a Claude cloud job goes into its session as a message, kept in the same write as the answer: never one without the other.
    const told = isCloudWorker(job.worker) ? withSessionMessage({ ...job, questions }, text, by, qid) : { ...job, questions }
    const next = await addEvent(told, { type: 'note', text: `Answer to ${qid} (from ${by}): ${oneLine(text)}` })
    await save(next)
    wake()
    return toCard(urgent(next))
  }

  const refuse = (error: string, status: number): ToolResult => ({ ok: false, error, status })

  let copies: CopyHooks | null = null
  let updateOf: (worker: string) => Promise<WorkerUpdate | null> = async () => null
  let waitOf: (computer: string, busy: number, repo?: string) => Promise<WaitState | null> = async () => null
  const waitStateNow = async (job: Job): Promise<WaitState | null> => waitOf(job.worker, (await unfinished()).filter(j => j.worker === job.worker && takesSlot(j)).length, job.repo).catch(() => null)
  let listWordsOf: (job: Job) => Promise<string | null> = async () => null
  /** Jobs whose helper is being started: the start runs outside the chain, and a second call must not pass its checks meanwhile. */
  const startingHelper = new Set<string>()
  /** May this job use the calls about its own commits? Asked again at every step, from the records and lists as they are now. */
  const copyGate = async (job: Job): Promise<string | null> => {
    if (!copies) return 'not available on this computer'
    return copyRefusal(job, {
      trusted: await jobTrustedComputer(o.home, job, job.claimedBy?.enrollment).catch(() => false),
      restricted: job.agent ? await copies.restricted(job.agent).catch(() => true) : true,
    })
  }

  const startHelper = async (id: string, first: () => Promise<{ job: Job } | { fail: ToolResult }>, call: { task: string; tier?: string; minutes?: number }): Promise<ToolResult> => {
    const ready = await serial(async (): Promise<{ job: Job; timeoutSec: number; waitSec: number } | { fail: ToolResult }> => {
      const g = await first()
      if ('fail' in g) return g
      if (startingHelper.has(id)) return { fail: refuse('a helper is already being started', 429) }
      const why = await copyGate(g.job)
      if (why) return { fail: refuse(why, 403) }
      const full = helperRefusal(helpersOf(await all(), g.job))
      if (full) return { fail: refuse(full, 429) }
      if (!g.job.pack) return { fail: refuse('there is no commit of yours here: commit your work, then call helper again', 409) }
      if (secretKinds(call.task).length) return { fail: refuse('the task looks like it holds a secret; no helper was started', 422) }
      const t = helperTime(g.job, now(), call.minutes)
      if (!t.ok) return { fail: refuse(t.error, 409) }
      startingHelper.add(id)
      return { job: g.job, timeoutSec: t.timeoutSec, waitSec: t.waitSec }
    })
    if ('fail' in ready) return ready.fail
    try {
      const made = await copies!.startHelper(ready.job, { task: call.task, timeoutSec: ready.timeoutSec, waitSec: ready.waitSec, ...(call.tier ? { tier: call.tier } : {}) })
      if (!made.ok) return refuse(made.error, made.status)
      const state = await waitStateNow(made.job)
      const waits = state && state.is !== 'free' ? ` It has not started: ${waitingWords(made.job.worker, state, now())}.` : ''
      return await serial(async (): Promise<ToolResult> => {
        const job = await read(id)
        if (job && !isFinal(job.status)) {
          const n = helpersOf(await all(), job).length
          const noted = await addEvent(job, { type: 'note', text: `Started reviewer ${made.job.id} on ${made.job.worker} for commit ${ready.job.pack!.commit.slice(0, 12)} (${n} of ${HELPER_LIMITS.perJob}).${waits}` })
          await save(noted)
          await toCard(noted)
        }
        return { ok: true, job: made.job.id }
      })
    } finally { startingHelper.delete(id) }
  }

  /** A finished helper, told once: its verdict on the card of the job that started it, and OWNER DECIDES to the agent. Inside serial. */
  const tellHelper = async (job: Job, h: Job): Promise<Job> => {
    if (!h.helper || h.helper.told || !isFinal(h.status)) return job
    await save({ ...h, helper: { ...h.helper, told: true } })
    const v = helperVerdict(h)
    const what = h.status === 'done' ? `finished: ${v ? VERDICT_WORDS[v] : 'it gave no verdict'}` : `ended ${h.status}${h.reason ? ` (${oneLine(h.reason, 120)})` : ''}`
    const noted = await addEvent(job, { type: 'note', text: `Reviewer ${h.id} ${what}, for commit ${h.helper.commit.slice(0, 12)}.${v === 'owner' ? ' This job may not land its change: the agent or the owner does.' : ''}` })
    await save(noted)
    if (v === 'owner') await mailAgent(noted, 'needs a decision', [`A reviewer of job ${job.id}'s change said OWNER DECIDES, so the job cannot land it. Read the review, ask the owner if it is theirs to decide, and land it yourself if the answer is yes.`, '', helperResultText(h), '', ofThisRun(noted, h) ? `The commits, once the job has ended: seeyourai job fetch ${job.id}` : `It is about the commits of an earlier run${noted.interrupted?.lost ? ', that lost its worker; they are not kept here' : ', whose AI plan hit its limit'}. The job started again, and may not land what it makes now either.`])
    return toCard(noted)
  }
  const mailAgent = async (job: Job, what: string, lines: string[]): Promise<void> => {
    if (!o.mail || !job.agent) return
    await o.mail.send({ agent: job.agent, jobId: job.id, subject: `Job ${job.id}${job.card ? ` on card ${job.card.id}` : ''} ${what}`, body: lines.join('\n') }).catch(e => log(`job ${job.id}: could not mail ${job.agent}: ${e instanceof Error ? e.message : String(e)}`))
  }

  const startOf: StartOf = o.landing?.startOf ?? processStart
  /** Landings under way in this program, and how to stop each. */
  const landings = new Map<string, AbortController>()
  /** How a landing ended: on the record and the card, and by mail when the job's own end no longer says it. Inside serial. */
  const landingOver = async (id: string, r: LandResult): Promise<void> => {
    const job = await read(id)
    if (!job?.land || job.land.state !== 'running') return
    let next: Job = { ...job, land: { ...job.land, endedAt: now(), ...(r.ok ? { state: 'landed' as const, ...(r.url ? { url: r.url } : {}) } : { state: r.unknown ? 'unknown' as const : 'stopped' as const, why: oneLine(r.why, 400), ...(r.output ? { output: r.output } : {}) }) } }
    const short = job.land.commit.slice(0, 12)
    if (r.ok && r.url) next = await addEvent(next, { type: 'link', url: r.url, label: 'merged' })
    next = await addEvent(next, { type: 'note', text: r.ok ? `Merged: commit ${short}${job.land.tip ? `, as one commit ${job.land.tip.slice(0, 12)}` : ''}${r.url ? `, ${r.url}` : ''}.` : r.unknown ? `Landing ${LAND_UNKNOWN} (${oneLine(r.why, 400)}; commit ${short}${job.land.tip ? `, as one commit ${job.land.tip.slice(0, 12)}` : ''}).` : `Landing stopped, not merged: ${oneLine(r.why, 400)} (commit ${short}).` })
    // The job ended first: its card gets a new closing note, as for an end that came late.
    if (isFinal(next.status) && next.card) next = { ...next, card: { ...next.card, closed: false } }
    await save(next)
    wake()
    if (isFinal(next.status) || !next.card) await mailAgent(next, r.ok ? 'merged' : r.unknown ? 'may be merged: look at the repo' : 'was not merged', [landText(next.land!)])
    await toCard(urgent(next))
  }

  /** A look at what is new (land-news.ts), under way or with its answer: what `land {"wait":true}` reads until the landing itself has begun. */
  const looks = new Map<string, { text?: string; seen?: LandSeen; /** The questions whose answers it tells. */ answers?: string[] }>()
  const looking = (id: string): boolean => looks.has(id) && looks.get(id)!.text === undefined

  /** Everything that must be true to land this job's change, asked of the records as they are now. Inside serial. */
  const mayLand = async (job0: Job, call: { title: string; text: string }): Promise<{ job: Job; entry: LandingEntry; file: { path: string; sha256: string } } | { fail: ToolResult }> => {
    let job = job0
    const id = job.id
    const no = (error: string, status: number) => ({ fail: refuse(error, status) })
    const why = await copyGate(job)
    if (why) return no(why, 403)
    const entry = await landingFor(o.home, job)
    if (!entry) return no(`landing is off for ${job.agent} in this repo: only the owner turns it on (seeyourai job landing allow). Call done and say the change is ready to land`, 403)
    const everyone = await all({ fresh: true })
    const reviews = await Promise.all(reviewsOf(everyone, job).map(async helper => ({ helper, trusted: await jobTrustedComputer(o.home, helper, helper.claimedBy?.enrollment).catch(() => false) })))
    for (const r of reviews) job = await tellHelper(job, r.helper)
    const refusal = landRefusal(job, reviews, everyone)
    if (refusal) return no(refusal, 409)
    if (secretKinds(`${call.title}\n${call.text}`).length) return no('the title or text looks like it holds a secret: nothing was landed. Take it out and call land again', 422)
    const botDir = await o.botDir(job.agent!)
    const file = botDir ? await checkLandingFile(botDir) : { ok: false as const, error: 'the agent has no folder on this computer' }
    if (!file.ok) return no(`${file.error}. Call done and say the change is ready to land`, 409)
    if (await sha256OfFile(packBundlePath(o.home, id)).catch(() => '') !== job.pack!.sha256) return no('your commits are not here any more: call land again', 409)
    return { job, entry, file }
  }

  /** `land`: checked, then looked at for what is new, and only when there is nothing does the landing begin. The answer comes through `land {"wait":true}`: a fetch may take longer than one call does. */
  const land = async (id: string, first: () => Promise<{ job: Job } | { fail: ToolResult }>, call: { title: string; text: string }): Promise<ToolResult> => serial(async (): Promise<ToolResult> => {
    const g = await first()
    if ('fail' in g) return g.fail
    if (looking(id)) return refuse('your change is already landing: call land with {"wait":true}', 409)
    const ready = await mayLand(await pullMail(g.job), call)
    if ('fail' in ready) return ready.fail
    const ac = new AbortController()
    landings.set(id, ac)
    looks.set(id, {})
    const pack = ready.job.pack!
    void lookThenLand(ready.job, ready.entry, call, ac)
      .catch(e => { log(`job ${id}: its landing broke: ${e instanceof Error ? e.message : String(e)}`); if (landings.get(id) === ac && looks.has(id)) looks.set(id, { text: 'Not landed: what is new could not be looked up. Call land again.' }) })
      .finally(() => { if (landings.get(id) === ac) landings.delete(id) })
    return { ok: true, commit: pack.commit }
  })

  /** Were the refs that looks of an earlier run of this program left in the checkouts taken away? */
  let looksCleared = false

  /** What is new in the default branch and the notes, and the default branch's commit it was looked at. Outside the chain: it asks the remote and reads the brain. */
  const gatherNews = async (job: Job, entry: LandingEntry, signal: AbortSignal): Promise<{ ok: true; news: Pick<LandNews, 'commits' | 'moreCommits' | 'notes' | 'moreNotes' | 'notesFailed'>; seen: LandSeen; tip: Awaited<ReturnType<RemoteTip>> } | { ok: false; error: string }> => {
    const pack = job.pack!
    const was = job.landSeen
    // From before anything is read: what changes meanwhile is told the next time.
    const at = now()
    const news: Pick<LandNews, 'commits' | 'moreCommits' | 'notes' | 'moreNotes' | 'notesFailed'> = { commits: [], notes: [] }
    const tip = await (o.landing?.remoteTip ?? remoteDefaultTip)(entry.into, job.id, signal)
    // A remote that cannot be asked, or a base that is not merged: the landing itself stops on it and says so.
    // It is no look then: the next one compares from the start of the change.
    let compared = false
    if (tip.ok && !signal.aborted && await isAncestor(entry.into, pack.base, tip.sha)) {
      try {
        const got = await fetchJobBundle({ bundleFile: packBundlePath(o.home, job.id), jobId: job.id, repoDir: entry.into, expectRepo: job.repo!, look: true, remoteFetch: o.landing?.remoteFetch ?? fetchMissing(signal) })
        // Not looked at is never "nothing new".
        if (!got.ok) return { ok: false, error: `your commits could not be compared with the default branch: ${got.error}. If a second call says the same, call done and report it` }
        // Only the commits since the last look, when it was this very change that was looked at: a new one may touch other files.
        const r = await mainTouched({ repoDir: entry.into, base: pack.base, commit: pack.commit, tip: tip.sha, ...(was?.main && was.commit === pack.commit ? { since: was.main } : {}) })
        if (!r.ok) return { ok: false, error: 'the default branch could not be compared with your change' }
        news.commits = r.commits
        compared = true
        if (r.more) news.moreCommits = true
      } finally { if (!await dropLooks(entry.into, { jobId: job.id }).catch(() => false)) looksCleared = false }
    }
    const rounds = was?.noteRounds ?? 0
    if (o.lookUp && rounds < NEWS_LIMITS.noteRounds && !lookupRefusal(job, { trusted: await jobTrustedComputer(o.home, job, job.claimedBy?.enrollment).catch(() => false) })) {
      const r = await runLookup(o.lookUp, lookupAgentOf(job), { tool: 'find', kind: 'note', words: '', since: was?.at ?? job.createdAt }, l => log(`job ${job.id}: ${l}`))
      if (r.ok && Array.isArray(r.items)) { news.notes = (r.items as { id: string; line: string }[]).map(i => ({ id: String(i.id), line: String(i.line) })); if (r.more) news.moreNotes = true }
      // 403: this brain is closed to jobs. Anything else is a brain that could not be read.
      else if (r.ok || r.status !== 403) news.notesFailed = true
    }
    const looked = tip.ok && compared ? { main: tip.sha, commit: pack.commit } : { ...(was?.main ? { main: was.main } : {}), ...(was?.commit ? { commit: was.commit } : {}) }
    return { ok: true, news, tip, seen: { at, ...looked, noteRounds: rounds + (news.notes.length || news.notesFailed ? 1 : 0) } }
  }

  /** What was said to this job that it has not been told: comments on its card, late answers, that a message came. Read as the landing would begin, so what came during the look counts. Inside serial. */
  const saidToJob = async (job: Job): Promise<{ news: Pick<LandNews, 'comments' | 'answers' | 'message'>; seen: Pick<LandSeen, 'comments' | 'said'> }> => {
    const was = job.landSeen
    const said = job.said ?? 0
    const news = { comments: [] as LandNews['comments'], answers: lateAnswers(job), message: said > (was?.said ?? 0) }
    let comments = was?.comments
    const botDir = job.card ? await o.botDir(job.card.bot) : null
    if (job.card && botDir) {
      const found = await boardOf({ dir: botDir, name: job.card.bot }).find(job.card.id).catch(() => null)
      if (found && !('error' in found)) { news.comments = newComments(found.card.comments, job, jobAuthor(job)); comments = found.card.comments.length }
    }
    return { news, seen: { ...(comments !== undefined ? { comments } : {}), said } }
  }

  const lookThenLand = async (job0: Job, entry: LandingEntry, call: { title: string; text: string }, ac: AbortController): Promise<void> => {
    const id = job0.id
    // The job was queued again meanwhile: whatever is there now is the second run's.
    const say = (text: string, told?: { seen: LandSeen; answers: string[] }) => { if (landings.get(id) !== ac) return; looks.set(id, { text, ...told }); wake() }
    const got = await gatherNews(job0, entry, ac.signal)
    if (!got.ok) return say(`Not landed: ${got.error}. Call land again.`)
    const go = await serial(async () => {
      const found = await read(id)
      // It ended, or was stopped, while this looked: nothing is landed for it.
      if (!found || jobEnding(found) || ac.signal.aborted) { say('Not landed: the job was stopped.'); return null }
      // An answer, a comment or a message that came while this looked may say stop.
      const job = await pullMail(found)
      const said = await saidToJob(job)
      const news: LandNews = { ...got.news, ...said.news }
      const seen: LandSeen = { ...got.seen, ...said.seen }
      if (hasNews(news)) {
        const noted = await addEvent(job, { type: 'note', text: newsLine(news) })
        await save(noted)
        await toCard(noted)
        say(newsText(news), { seen, answers: news.answers.map(q => q.id) })
        return null
      }
      // Asked again: the look took time, and the job, its reviews or the owner's switch may be different now.
      const ready = await mayLand(job, call)
      if ('fail' in ready) { say(`Not landed: ${ready.fail.ok ? '' : ready.fail.error}`); return null }
      if (ready.job.pack!.sha256 !== job0.pack!.sha256 || ready.entry.into !== entry.into) { say('Not landed: your commits, or where they land, changed meanwhile. Call land again.'); return null }
      const begun = await beginLanding({ ...ready.job, landSeen: seen }, ready.entry, ready.file, call, ac, got.tip)
      looks.delete(id)
      wake()
      return begun
    })
    await go?.run
  }

  /** The landing itself, on the record before it runs. Inside serial; what it gives back is the run, which is waited for outside. */
  const beginLanding = async (job0: Job, entry: LandingEntry, file: { path: string; sha256: string }, call: { title: string; text: string }, ac: AbortController, tip: Awaited<ReturnType<RemoteTip>>): Promise<{ run: Promise<void> }> => {
    let job = job0
    const id = job.id
    const pack = job.pack!
    const title = maskWhole(call.title)
    await writeLandInputs(o.home, id, packBundlePath(o.home, id), title, maskWhole(call.text))
    const attempt = (job.land?.attempt ?? 0) + 1
    const before = [job.land?.commit, job.land?.tip].filter(x => x !== undefined)
    job = { ...job, land: { state: 'running', commit: pack.commit, title, attempt, file: file.sha256, pid: process.pid, pidStart: startOf(process.pid), at: now() } }
    job = await addEvent(job, { type: 'note', text: `Landing commit ${pack.commit.slice(0, 12)}, reviewed SHIP: "${oneLine(title, 200)}" (try ${attempt} of ${LAND_LIMITS.perJob}, landing file ${file.sha256.slice(0, 12)}).` })
    await save(job)
    await toCard(job)
    // Outside the chain: it may take many minutes. It goes on when the job ends, and stops when the job is cancelled.
    // On the very commit of the default branch that was looked at, so nothing comes in between unseen.
    const run = runLanding({ home: o.home, job, commit: pack.commit, base: pack.base, into: entry.into, file: file.path, signal: ac.signal, before, remoteTip: async () => tip, ...(o.landing?.remoteFetch ? { remoteFetch: o.landing.remoteFetch } : {}),
      // On the record before the landing file runs: whoever finds this landing after a crash can end it.
      started: ({ pid, tip }) => {
        const start = startOf(pid)
        return serial(async () => {
          const cur = await read(id)
          if (cur?.land?.state !== 'running' || cur.land.attempt !== attempt) throw new Error('this landing is over')
          await save({ ...cur, land: { ...cur.land, tip, proc: { pid, start } } })
        })
      },
    })
      .then(async r => {
        // The job ended first: this is what marks its card done.
        if (r.ok && isFinal((await read(id))?.status ?? 'queued')) await askPrs(id, r.url)
        return serial(() => landingOver(id, r))
      })
      .catch(e => log(`job ${id}: its landing could not be recorded: ${e instanceof Error ? e.message : String(e)}`))
    return { run }
  }

  /**
   * `find` and `read`: a look in the brain of the job's own agent. Counted before it starts and apart from the job's other calls;
   * the search runs outside the chain (it reads many files), and the job is looked at once more before it gets the answer.
   */
  const lookupCall = async (id: string, open: () => Promise<{ job: Job; fail?: undefined } | { fail: ToolResult }>, call: LookupCall): Promise<ToolResult> => {
    const allowed = async (): Promise<{ job: Job; fail?: undefined } | { fail: ToolResult }> => {
      const g = await open()
      if (g.fail) return g
      const why = lookupRefusal(g.job, { trusted: await jobTrustedComputer(o.home, g.job, g.job.claimedBy?.enrollment).catch(() => false) })
      return why ? { fail: refuse(why, 403) } : g
    }
    const look = o.lookUp
    if (!look) return refuse('this computer cannot look things up in the brain: use ask', 403)
    const first = await serial(async () => {
      const g = await allowed()
      if (g.fail) return g
      const full = await countLookup(g.job)
      return full ? { fail: full } : g
    })
    if (first.fail) return first.fail
    const r = await runLookup(look, lookupAgentOf(first.job), call, l => log(`job ${id}: ${l}`))
    return serial(async (): Promise<ToolResult> => {
      const g = await allowed()
      if (g.fail) return g.fail
      const text = lookupLog(call, r)
      const next = await addEvent(g.job, { type: 'tool', text })
      // A job whose log is full still leaves a line here.
      if (next.events === g.job.events) log(`job ${id}: ${text}`)
      await save(next)
      wake()
      return r
    })
  }
  /** One look-up more on the job's record, or the refusal when it has used them all. Inside serial. */
  const countLookup = async (job: Job): Promise<ToolResult | null> => {
    const use = { ask: 0, propose: 0, note: 0, link: 0, total: 0, ...job.toolUse }
    const lookups = use.lookups ?? 0
    if (lookups >= TOOL_LIMITS.lookups) return refuse(`this job has used its ${TOOL_LIMITS.lookups} look-ups in the brain: use ask`, 429)
    await save({ ...job, toolUse: { ...use, lookups: lookups + 1 } })
    return null
  }

  const toolCall = async (id: string, worker: string, jobKey: string | null, raw: unknown): Promise<ToolResult> => {
    const parsed = parseToolCall(raw)
    const pre = async (): Promise<{ job: Job; fail?: undefined } | { fail: ToolResult }> => {
      const job = await read(id)
      if (!job || job.worker !== worker) return { fail: refuse('no such job', 404) }
      // An ended job has dropped its key: say it has ended (to its own worker) rather than 'wrong key'.
      if (isFinal(job.status)) return { fail: refuse(`the job has ended (${job.status}); its tools are closed`, 409) }
      if (!(await keyOk(job, jobKey))) return { fail: refuse('wrong job key', 403) }
      if (job.doneCall) return { fail: refuse('the job already called done; its tools are closed', 409) }
      const there = heard(job)
      if (there !== job) await save(there)
      return { job: there }
    }
    if (!parsed.ok) {
      // A call that makes no sense still costs one of the job's calls, so a loop of them runs out.
      return serial(async (): Promise<ToolResult> => {
        const g = await pre()
        if (g.fail) return g.fail
        // A look-up asked wrongly is one of the look-ups, never one of the job's other calls.
        if (raw && typeof raw === 'object' && isLookup((raw as { tool?: unknown }).tool)) return await countLookup(g.job) ?? refuse(parsed.error, 400)
        const use = { ask: 0, propose: 0, note: 0, link: 0, total: 0, ...g.job.toolUse }
        if (use.total >= TOOL_LIMITS.total) return refuse(`this job has used its ${TOOL_LIMITS.total} tool calls`, 429)
        use.total++
        await save({ ...g.job, toolUse: use })
        return refuse(parsed.error, 400)
      })
    }
    const call = parsed.call
    if (call.tool === 'find' || call.tool === 'read') {
      return lookupCall(id, async () => {
        const g = await pre()
        // Cancelled, though its worker has not stopped it yet: it is over.
        return !g.fail && g.job.cancelRequested ? { fail: refuse('the job was cancelled; its tools are closed', 409) } : g
      }, call)
    }
    if (call.tool === 'wait') {
      // Waiting changes nothing and does not count against the limits; the primary holds it up to 25 s.
      const until = now() + (call.waitS ?? TOOL_LIMITS.waitS) * 1000
      const wkey = `${id}:${call.question}`
      if (waiting.has(wkey)) return refuse('this question is already being waited on', 429)
      waiting.add(wkey)
      try {
      for (;;) {
        const r = await serial(async (): Promise<ToolResult | null> => {
          const g = await pre()
          if (g.fail) return !g.fail.ok && g.fail.status === 409 ? { ok: true, answered: false, ended: true } : g.fail
          const job = await pullMail(g.job)
          const q = job.questions?.find(x => x.id === call.question)
          if (!q) return refuse('no such question', 404)
          if (q.answer !== undefined) {
            if (!q.told) await save({ ...job, questions: job.questions!.map(x => (x.id === q.id ? { ...x, told: true as const } : x)) })
            return { ok: true, answered: true, answer: q.answer }
          }
          return null
        })
        if (r) return r
        const left = until - now()
        if (left <= 0) return { ok: true, answered: false }
        await changed(Math.min(left, 3000))
      }
      } finally { waiting.delete(wkey) }
    }
    if (call.tool === 'helper_wait') {
      // Like `wait`: held up to 25 s, costs nothing. Only a helper this very job started.
      const until = now() + (call.waitS ?? TOOL_LIMITS.waitS) * 1000
      let queued: Job | null = null
      for (;;) {
        const r = await serial(async (): Promise<ToolResult | null> => {
          const g = await pre()
          if (g.fail) return !g.fail.ok && g.fail.status === 409 ? { ok: true, ended: true, text: 'The job has ended; stop now.' } : g.fail
          const h = await read(call.job)
          if (!h?.helper || h.parent !== id || !ofThisRun(g.job, h)) return refuse('no such helper of this job', 404)
          queued = h.status === 'queued' ? h : null
          if (!isFinal(h.status)) return null
          await tellHelper(g.job, h)
          return { ok: true, ended: true, text: helperResultText(h) }
        })
        if (r) return r
        const left = until - now()
        if (left <= 0) {
          const h = queued as Job | null
          if (!h) return { ok: true, ended: false }
          const more = Math.max(1, Math.round((h.createdAt + queueWaitMs(h) - now()) / 60_000))
          return { ok: true, ended: false, waiting: `${waitingWords(h.worker, await waitStateNow(h), now())}. It starts by itself on the first computer your owner trusts that has room, and gives up in ${more}m, when too little of your time is left for a review` }
        }
        await changed(Math.min(left, 3000))
      }
    }
    if (call.tool === 'land_wait') {
      const until = now() + (call.waitS ?? TOOL_LIMITS.waitS) * 1000
      for (;;) {
        const g = await serial(pre)
        if (g.fail) return !g.fail.ok && g.fail.status === 409 ? { ok: true, ended: true, text: 'The job has ended; stop now.' } : g.fail
        const look = looks.get(id)
        if (look?.text !== undefined) {
          // Told: only now does it count as seen, so a restart in between tells it again.
          if (look.seen) await serial(async () => {
            // Another wait told it already, or the job has called land again: what is there now is not this look.
            if (looks.get(id) !== look) return
            const job = await read(id)
            if (!job || isFinal(job.status)) return
            const known = new Set(look.answers)
            await save({ ...job, landSeen: look.seen!, ...(known.size ? { questions: job.questions!.map(q => (known.has(q.id) ? { ...q, told: true as const } : q)) } : {}) })
            looks.set(id, { text: look.text! })
          })
          return { ok: true, ended: true, text: look.text }
        }
        if (look) {
          const left = until - now()
          if (left <= 0) return { ok: true, ended: false }
          await changed(Math.min(left, 3000))
          continue
        }
        if (!g.job.land) return refuse('this job has not started to land anything', 404)
        if (g.job.land.state !== 'running') return { ok: true, ended: true, text: landText(g.job.land) }
        const left = until - now()
        if (left <= 0) return { ok: true, ended: false }
        await changed(Math.min(left, 3000))
      }
    }
    if (call.tool === 'helper' || call.tool === 'land') {
      const counted = async () => {
        const g = await pre()
        if (g.fail) return { fail: g.fail }
        const use = { ask: 0, propose: 0, note: 0, link: 0, total: 0, ...g.job.toolUse }
        if (use.total >= TOOL_LIMITS.total) return { fail: refuse(`this job has used its ${TOOL_LIMITS.total} tool calls`, 429) }
        const job = { ...g.job, toolUse: { ...use, total: use.total + 1 } }
        await save(job)
        return { job }
      }
      return call.tool === 'land' ? land(id, counted, call) : startHelper(id, counted, call)
    }
    // `reply` is a local clone's Stop hook (instances.ts); a job has no thread of its own to post to.
    if (call.tool === 'reply') return refuse('a job cannot send a reply', 400)
    return serial(async (): Promise<ToolResult> => {
      const g = await pre()
      if (g.fail) return g.fail
      let job = g.job
      const use = { ask: 0, propose: 0, note: 0, link: 0, total: 0, ...job.toolUse }
      if (use.total >= TOOL_LIMITS.total) return refuse(`this job has used its ${TOOL_LIMITS.total} tool calls`, 429)
      const kind = call.tool === 'done' || call.tool === 'mail' || call.tool === 'rename' ? null : call.tool
      if (kind && use[kind] >= TOOL_LIMITS[kind]) return refuse(`this job has used its ${TOOL_LIMITS[kind]} ${kind} calls`, 429)
      use.total++
      if (kind) use[kind]++
      job = { ...job, toolUse: use }

      if (call.tool === 'rename') return refuse('rename is for a clone on this computer: a one-shot job, or a clone on a worker, is renamed by the owner in the dashboard', 403)
      if (call.tool === 'mail') {
        // Clones only. The sender is made here from the job's own record (its agent and its instance id), never from the call.
        if (!job.instance || !job.agent) return refuse(MAIL_ONLY_CLONES, 403)
        if (!o.mail?.sendAs) return refuse('this computer cannot send mail for a clone', 501)
        const why = cloneMailRefusal({ agent: job.agent, outside: job.outside }, call.to)
        if (why) return refuse(why, 403)
        if (secretKinds(`${call.subject}\n${call.body}`).length) return refuse('the mail looks like it holds a secret (a token, key or password); it was not sent. Take it out and send again.', 422)
        const task = /(?:^|\n)Your task: ([^\n]*)/.exec(job.prompt)?.[1] ?? ''
        const env = cloneMail({ agent: job.agent, id: job.instance, task, ...(job.outside ? { outside: job.outside } : {}) }, call)
        const sent = await o.mail.sendAs({ from: env.from, conversationId: job.instance, to: call.to, subject: env.subject, body: env.body })
        if (!sent.ok) return refuse(sent.error, sent.status)
        job = await addEvent(job, { type: 'note', text: `Clone ${job.instance} mailed ${sent.to}${onOutsideInput(job.outside) ? ` (marked as outside input: ${job.outside})` : ''}: ${oneLine(call.subject || call.body, 200)}` })
        await save(job)
        await toCard(job)
        return { ok: true, sent: sent.to, id: sent.id }
      }
      if (call.tool === 'ask') {
        const alarm = asksForSecret(call.question)
        const qid = `q${(job.questions?.length ?? 0) + 1}`
        const q = { id: qid, text: maskWhole(call.question), askedAt: now(), ...(alarm ? { alarm: true as const } : {}), ...(job.claimedBy?.trusted ? { trusted: true as const } : {}) }
        job = { ...job, questions: [...(job.questions ?? []), q] }
        const text = alarm
          ? `ALARM: job ${job.id} asked for something that looks like a secret (a password, token, key or login). It was NOT sent to the agent and is not answered by itself; only the owner can answer it. Question ${qid}: ${oneLine(call.question, 300)}`
          : `Question ${qid}, the job is blocked until it is answered: ${oneLine(call.question)}`
        job = await addEvent(job, { type: 'note', text })
        if (!alarm && o.mail && job.agent) {
          try { await o.mail.send({ agent: job.agent, jobId: job.id, ...questionMail(job, q) }) }
          catch (e) { log(`job ${job.id}: could not mail its question to ${job.agent}: ${e instanceof Error ? e.message : String(e)}`) }
        }
        await save(job)
        wake()
        job = await toCard(urgent(job))
        return { ok: true, question: qid, ...(alarm ? { alarm: true } : {}) }
      }
      if (call.tool === 'propose') {
        if (secretKinds(call.content).length) return refuse('the content looks like it holds a secret (a token, key or password); it was not sent. Take it out and propose again.', 422)
        if (!o.mail || !job.agent) return refuse('this job has no agent to send a proposal to', 409)
        const change = newChangeId()
        const content = maskWhole(call.content)
        // The record first, then the mail that names it: a mail never points at nothing. A mail that fails takes the record back.
        // Its source and worker come from this job's record, never from what the job wrote.
        const made = makeChange({ id: change, agent: job.agent, kind: call.kind, name: call.name, op: call.op, content, job, now: now() })
        const agent = job.agent
        const mine = job.instance ? `instance:${job.instance}` : `job:${job.id}`
        // The cap check and the save are one turn with the decisions about this agent (inside this chain: nothing in a turn waits for it).
        const no = await inTurn(o.home, agent, async (): Promise<ToolResult | null> => {
          const all = await listChanges(o.home, agent, now())
          // An expired teach proposal is not waiting: it must not fill the cap.
          const waiting = all.filter(r => (r.state === 'queued' || r.state === 'stale' || r.state === 'quarantined') && !teachExpired(r, now()))
          if (waiting.filter(r => r.state !== 'quarantined').length >= CHANGE_LIMITS.queued) return refuse(`the agent already has ${CHANGE_LIMITS.queued} changes waiting: it must accept or decline some first`, 429)
          if (waiting.filter(r => r.source === mine).length >= CHANGE_LIMITS.perJob) return refuse(`this job already has ${CHANGE_LIMITS.perJob} changes waiting: wait for the agent to decide them`, 429)
          if (made.trust === 'untrusted') {
            // Outside input: kept in the agent's quarantine folder, never queued for accept, never loaded.
            if (all.filter(r => r.state === 'quarantined').length >= CHANGE_LIMITS.quarantined) return refuse(`the agent already has ${CHANGE_LIMITS.quarantined} held changes from outside input: the owner must keep or drop some first`, 429)
            const q = await quarantineChange(made, { home: o.home })
            if (!q.ok) return refuse(q.error, q.status)
          } else await saveChange(o.home, made)
          return null
        })
        if (no) return no
        try { await o.mail.send({ agent: job.agent, jobId: job.id, ...proposalMail(job, { ...call, content, change }, made.trust === 'untrusted') }) }
        catch (e) {
          if (made.trust === 'untrusted') await dropChange({ ...made, state: 'quarantined' }, { home: o.home, now: now() }).catch(() => {})
          await deleteChange(o.home, job.agent, change); return refuse(`the proposal could not be mailed: ${e instanceof Error ? e.message : String(e)}`, 502) }
        job = { ...job, proposals: [...(job.proposals ?? []), { kind: call.kind, name: call.name, bytes: Buffer.byteLength(call.content), at: now(), change }] }
        const held = made.trust === 'untrusted'
        job = await addEvent(job, { type: 'note', text: `Proposed ${call.op === 'add' ? '' : `${call.op} of `}${call.kind} '${call.name}' as change ${change}. ${held ? `It came from outside input, so it is held in quarantine: nothing is loaded unless ${agentMayKeep(job, call) ? 'the agent or ' : ''}the owner keeps it.` : 'It waits for the agent to accept or decline; nothing is saved until it accepts.'}` })
        await save(job)
        await toCard(job)
        return { ok: true, change }
      }
      if (call.tool === 'note' || call.tool === 'link') {
        if (call.tool === 'note' && secretKinds(call.text).length) return refuse('the note looks like it holds a secret; it was not written to the card', 422)
        if (call.tool === 'link' && maskSecrets(call.url) !== call.url) return refuse('the link looks like it holds a secret; it was not written to the card', 422)
        job = await addEvent(job, call.tool === 'note' ? { type: 'note', text: maskWhole(call.text), ...(call.choices?.length ? { choices: call.choices.map(c => maskWhole(c)) } : {}) } : { type: 'link', url: call.url, ...(call.label ? { label: maskWhole(call.label) } : {}) })
        await save(job)
        wake()
        await toCard(job)
        return { ok: true }
      }
      // done
      if (job.takeOver) return refuse('your owner has taken over this job: answer them here and wait. It is yours to end once they hand it back', 409)
      if (job.land?.state === 'running' || looking(id)) return refuse('your change is landing: wait for it with land {"wait":true}, then call done', 409)
      // A summary that ends on a question, with ask never called: nobody could answer it. Say so where the result is read.
      const lost = !call.blocked && !(job.questions?.length) && endsWithQuestion(call.summary)
      const summary = maskTerminal(call.summary, { head: TOOL_LIMITS.summaryBytes }).text
      const result = lost ? `${UNANSWERED_NOTE}\n${summary}` : summary
      const rawVerdict = carriedVerdict(call.summary, summary)
      // A job a worker (or this computer's runner) runs is ended by that runner's finish, after it has sent the commits: record the call, end nothing.
      if (!job.instance && dialsOf(job).lifetime !== 'open') {
        const held: Job = { ...job, turnDone: true, doneCall: { summary: result, ...(call.blocked ? { blocked: true as const } : {}), ...(lost ? { lost: true as const } : {}), ...(rawVerdict ? { rawVerdict } : {}), at: now() } }
        await save(held)
        wake()
        await toCard(held)
        return { ok: true, ended: true, outcome: call.blocked ? 'blocked' : 'done' }
      }
      const step = finish(job, worker, { status: 'done', result, rawVerdict, exitCode: 0, ...(call.blocked ? { blocked: true } : {}) }, now())
      if (!step.ok) return refuse(step.error, step.status)
      // Its worker's end report may still add the model's final words, once, with this key.
      const tail = job.jobKeyHash ? { tailKeyHash: job.jobKeyHash } : {}
      const ended = lost ? { ...step.job, unansweredQuestion: true, ...tail } : { ...step.job, ...tail }
      await save(ended)
      wake()
      await toCard(ended)
      return { ok: true, ended: true, outcome: call.blocked ? 'blocked' : 'done' }
    })
  }

  const unreachedThere = (job: Job): string => `${job.unreached!.worker} could not reach ${job.unreached!.host} for it before`

  const svc: JobService = {
    create: c => serial(async () => {
      const enrolled = await enrolledNow()
      if (enrolled.held(c.worker)) return { ok: false, error: `${CLOUD_REFUSAL} No job was started`, status: 503 }
      if (!enrolled.has(c.worker)) {
        return { ok: false, error: c.worker === LOCAL_WORKER ? 'jobs on this computer are off: turn them on under Computers, then run it again' : `no worker called '${c.worker}' (seeyourai worker list)`, status: 404 }
      }
      if (ruledOut(c.notOn, c.worker)) return { ok: false, error: `the job says ${notWords(c.notOn!)}`, status: 409 }
      // Somebody waits for a clone or a reviewer, so it is refused; any other job is taken, and waits.
      if ((c.instance || c.helper) && enrolled.off(c.worker)) return { ok: false, error: c.instance ? switchedOffCloneWords(c.worker) : `${computerLabel(c.worker)} is switched off: no reviewer starts there`, status: 409 }
      // One open job per card, decided here inside the chain so two presses at once cannot both start one.
      if (c.card) {
        const open = (await all()).find(j => !isFinal(j.status) && j.card && j.card.id.toLowerCase() === c.card!.id.toLowerCase() && j.card.bot.toLowerCase() === c.card!.bot.toLowerCase())
        if (open) return { ok: false, error: `${c.card.id} already has a job (${open.id}, ${open.status} on ${open.worker}): wait for it, or cancel it first`, status: 409 }
      }
      if (c.instance) {
        if (isCloudWorker(c.worker)) return { ok: false, error: 'an instance cannot run on Claude cloud', status: 400 }
        if (c.worker === LOCAL_WORKER) return { ok: false, error: 'an instance runs on a worker computer, not as a job on this one (start it here with seeyourai instance start)', status: 400 }
        if (lastFeatures.get(c.worker)?.instance === false) return { ok: false, error: `'${c.worker}' is too old to run instances: update it (seeyourai update) and start the instance again`, status: 409 }
      }
      // A helper: the job that asked is looked at once more, here in the chain, and the commits must still be the ones it was started for.
      const parent = c.helper && c.parent ? await read(c.parent) : null
      if (c.helper) {
        if (!parent || jobEnding(parent)) return { ok: false, error: 'the job that asked has ended', status: 409 }
        const why = await copyGate(parent) ?? helperRefusal(helpersOf(await all(), parent))
        if (why) return { ok: false, error: why, status: 403 }
        if (parent.pack?.sha256 !== c.helper.sha256 || await sha256OfFile(packBundlePath(o.home, parent.id)).catch(() => '') !== c.helper.sha256) return { ok: false, error: 'the commits changed while the helper was started: try again', status: 409 }
      }
      // It goes on from a finished job: that one, and the commits it was looked at with, must still be there.
      const first = c.continues ? await read(c.continues) : null
      if (c.continues && (!first || !isFinal(first.status))) return { ok: false, error: `${c.continues} is no finished job`, status: 409 }
      const source = c.start ? await read(c.start.parent) : null
      if (c.start && (source?.bundle?.sha256 !== c.start.sha256 || await sha256OfFile(jobBundlePath(o.home, c.start.parent)).catch(() => '') !== c.start.sha256)) return { ok: false, error: `the commits of ${c.start.parent} changed while the job was started: try again`, status: 409 }
      const agent = c.askedBy ?? c.card?.bot
      const agentId = agent ? agentIdNow(o.home, agent) : undefined
      if (first?.agentId && first.agentId !== agentId) return { ok: false, error: ANOTHER_AGENT, status: 403 }
      // Else the helper would carry the brain of an agent its parent never worked for.
      if (parent?.agentId && parent.agentId !== agentId) return { ok: false, error: ANOTHER_AGENT, status: 403 }
      if (!c.prompt.trim()) return { ok: false, error: 'a job needs a prompt', status: 400 }
      if (Buffer.byteLength(c.prompt) > MAX_PROMPT_BYTES) return { ok: false, error: `the prompt is over ${MAX_PROMPT_BYTES / 1024} KB`, status: 400 }
      let id = c.preparedPackage?.manifest.job ?? newJobId()
      if (!JOB_ID_RE.test(id)) return { ok: false, error: 'invalid job id in the package', status: 422 }
      while (await read(id)) {
        if (c.preparedPackage) return { ok: false, error: 'job id already in use: try starting the job again', status: 409 }
        id = newJobId()
      }
      let built = c.preparedPackage
      if (c.buildPackage) {
        try { built = await c.buildPackage(id) } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e), status: 422 } }
      }
      const { buildPackage: _b, preparedPackage: _p, afterCreate, ...rest } = c
      const agentDir = agent ? await o.botDir(agent).catch(() => null) : null
      const brainBase = agentDir ? await (o.brainHead ?? (d => brainHead(d)))(agentDir).catch(() => undefined) : undefined
      // Loaded here: the every-minute tick loads this file, and never makes a repo job.
      const setupAllowed = c.repo ? await (await import('./setup-phase.ts')).setupAllowedNow(o.home, c) : false
      const job = newJob({ id, ...rest, setupAllowed, ...(agentId ? { agentId } : {}), ...(built ? { package: { ...built.record, manifest: jobManifestOf(built) } } : {}), ...(brainBase ? { brainBase } : {}) }, now())
      if (built) {
        await mkdir(dir, { recursive: true, mode: 0o700 })
        await writeFile(pkgFile(id), built.gz, { mode: 0o600 })
      }
      if (parent) await copyFile(packBundlePath(o.home, parent.id), startBundlePath(o.home, id))
      if (c.start) { await mkdir(dir, { recursive: true, mode: 0o700 }); await copyFile(jobBundlePath(o.home, c.start.parent), startBundlePath(o.home, id)) }
      // No package file without a saved job: if the save fails, the file goes too.
      try { await save(job) } catch (e) { for (const f of [pkgFile(id), startBundlePath(o.home, id)]) await rm(f, { force: true }).catch(() => {}); throw e }
      if (first) await save({ ...first, continuedBy: [...(first.continuedBy ?? []), id] }).catch(e => log(`job ${first.id}: could not note that ${id} goes on from it: ${e instanceof Error ? e.message : String(e)}`))
      wake()
      if (afterCreate) await afterCreate(job).catch(e => log(`job ${id}: after create: ${e instanceof Error ? e.message : String(e)}`))
      return { ok: true, job }
    }),
    get: async id => {
      const j = await read(id)
      if (!j || isFinal(j.status)) return j
      return serial(async () => { const fresh = await read(id); return fresh ? settle(fresh, await enrolledNow()) : null })
    },
    list: async (f = {}) => {
      // Time's effects (a lost worker, a timeout) as of at most LIST_SWEEP_FRESH_MS ago; every record is read as it is now.
      if (now() - lastSweepAt > LIST_SWEEP_FRESH_MS || now() < lastSweepAt) await sharedSweep()
      return (await all()).filter(j => (!f.card || j.card?.id.toLowerCase() === f.card.toLowerCase()) && (!f.worker || j.worker === f.worker) && (!f.agent || withRunRecord(j).agent?.toLowerCase() === f.agent.toLowerCase()))
    },
    whole: listed => records.whole(listed),
    events: async (id, after, waitMs = 0) => {
      const from = Math.max(0, Math.floor(after) || 0)
      const hit = await waitUntil(waitMs, async () => {
        const job = await svc.get(id)
        if (!job) return { job: null }
        if (job.events > from || isFinal(job.status)) return { job }
        return null
      })
      const job = hit?.job ?? (await read(id))
      if (!job) return null
      const base = job.eventBase ?? 0
      const events = await eventReader.from(await evFileForRead(id), base, Math.max(from, base))
      return { job, events, next: Math.max(from, base) + events.length }
    },
    cancel: (id, reason, by) => serial(async () => {
      let job = await read(id)
      if (!job) return null
      landings.get(id)?.abort()
      // The end of a first run that lost its worker is declined too. For a job that ended in the queue that is all there is to cancel.
      if (firstTakes(job) && (!isFinal(job.status) || firstTakes(job) === 'end')) {
        job = await closeFirst(job, false, '')
        if (isFinal(job.status)) {
          job = await addEvent(job, { type: 'note', text: `${by ? `Cancelled by ${by}` : 'Cancelled'}: an end its first run may still send is refused.` })
          await save(job)
          return toCard(job.card ? { ...job, card: { ...job.card, closed: false } } : job)
        }
      }
      if (job.lost) {
        // Waiting for its end after a lost connection: cancelling declines that end, for good.
        const { lost: _l, ...rest } = job
        let declined: Job = { ...rest, reason: 'the worker disconnected; its late delivery was cancelled', ...(job.commitsLost ? { commitsLost: `its late delivery was cancelled; the commits are kept on ${job.worker} for ${KEPT_DAYS} days` } : {}) }
        declined = await addEvent(declined, { type: 'progress', text: `${by ? `Cancelled by ${by}` : 'Cancelled'}: its late delivery is declined. An end its worker sends after a lost connection is refused.${job.bundle ? ' The commits that came before this are kept.' : ''}` })
        log(`job ${id}: its late delivery was cancelled${by ? ` by ${by}` : ''}`)
        // The card was told the work would still come: say it will not. (A job that called done made no such promise there.)
        if (declined.card && declined.status !== 'done') declined = { ...declined, card: { ...declined.card, closed: false } }
        await save(declined)
        wake()
        return toCard(declined)
      }
      const next = requestCancel(job, now(), reason)
      if (next !== job) { await save(next); wake() }
      return planNotice(await toCard(next))
    }),
    runNext: (id, by, agent) => serial(async () => {
      let job = await read(id)
      const bad = (error: string, status = 409) => ({ ok: false as const, error, status })
      if (!job) return bad('no such job', 404)
      if (job.instance) return bad(`${id} is a live instance: it has no place in line to change`)
      if (isCloneJob(job)) return bad(`${id} is a clone: it has no place in line to change`)
      if (job.status !== 'queued') return bad(`${id} is ${job.status}: only a waiting job can be run next`)
      if (job.cancelRequested) return bad(`${id} is being cancelled`)
      if (agent !== undefined && starterOf(job) !== agent) return bad(`${id} is not a job ${agent} started`, 403)
      const at = now()
      const worker = job.worker
      const waiting = (await unfinished()).filter(j => j.id !== id && j.worker === worker && j.status === 'queued' && !isCloneJob(j))
      // Reviewers have their own order, before everything.
      const peers = waiting.filter(j => !!j.helper === !!job!.helper)
      let moved = true
      if (agent === undefined) job = { ...job, lineAt: Math.min(lineOf(job), ...peers.map(lineOf)) - 1 }
      else {
        // Only the places its own jobs hold change hands, and only of those that could start now: one held back (by its plan, a run
        // that was lost, or a repo a cloud account may not start) gives nobody else its turn. What the owner moved stays.
        const gives = (j: Job) => starterOf(j) === agent && !planHolds(j, worker, at) && !j.interrupted?.lost && !(j.movedUp && !j.movedUp.agent)
          && (!isCloudWorker(worker) || (!!j.repo && normalizeRepoUrl(j.repo) === normalizeRepoUrl(job!.repo)))
        const own = [...peers.filter(gives), job].sort(byLine)
        const i = own.findIndex(j => j.id === id)
        moved = i > 0
        const places = own.slice(0, i + 1).map(j => ({ lineAt: lineOf(j), lineKey: keyOf(j) }))
        if (moved) {
          for (let k = 0; k < i; k++) { const { movedUp: _by, ...rest } = own[k]!; await save({ ...rest, ...places[k + 1]! }) }
          job = { ...job, ...places[0]! }
        }
      }
      if (moved) {
        job = await addEvent({ ...job, movedUp: { by, at, ...(agent === undefined ? {} : { agent: true as const }) } }, { type: 'note', text: `Moved to run next by ${by}.` })
        await save(job)
        wake()
      }
      const line = [...(await unfinished()).filter(j => j.id !== id && j.worker === worker && j.status === 'queued' && !isCloneJob(j) && !planHolds(j, worker, at)), job].sort(byLine)
      return { ok: true as const, job, place: line.findIndex(j => j.id === id) + 1, of: line.length, moved }
    }),
    claimNext: (worker, waitMs = 0, cap = 1, features = {}, enrollment, there) => waitUntil<{ job: Job; jobKey: string; key?: { key: string; workspaceId?: string } } | 'gone'>(waitMs, () => { const asked = performance.now(); return serial(async () => {
      const enrolled = await enrolledNow()
      if (!enrolled.has(worker) || enrolled.held(worker)) return null
      lastFeatures.set(worker, { instance: features.instance === true, apiKey: features.apiKey === true })
      lastPoll.set(worker, now())
      isThere(worker)
      // A clone on this computer is never handed to a runner and takes none of its slots: it runs in its own tmux session.
      const open = (await unfinished(asked)).filter(j => j.worker === worker && !j.clone)
      // One job at a time per worker (this computer's own runner may be allowed more); live instances are counted apart.
      for (const j of open) await settle(j, enrolled)
      const still = oldestFirst(await records.some(open.map(j => j.id))).filter(j => j.worker === worker && !isFinal(j.status) && !j.clone)
      const jobsFull = still.filter(takesSlot).length >= Math.max(1, cap)
      const instancesFull = still.filter(j => j.instance && j.status !== 'queued').length >= MAX_INSTANCES_PER_WORKER
      // A worker whose update is on its way gets no new job, so it can update. Not held: a live copy, and a helper, whose parent
      // holds a slot (maybe there) until it answers.
      const waitsForUpdate = (j: Job) => !j.instance && !j.helper
      const tooSoon = new Set<string>()
      if (features.secondStart !== true) for (const j of still) {
        const r = tooSoonFor(j, worker, now())
        if (r.job !== j) await save(r.job)
        if (r.wait) tooSoon.add(j.id)
      }
      else if (features.nothingLate !== true) for (const j of still) if (maySendFirst(j, worker, enrollment, thereSince.get(worker) ?? now(), now())) tooSoon.add(j.id)
      // The commits a reviewer reads go only to a computer the owner trusts now, however long ago it was chosen.
      const noReviewer = still.some(j => j.status === 'queued' && j.helper) && !(await computerTrustedFor(o.home, worker, enrollment).catch(() => false))
      const mayTake = (j: Job) => features.eligible && !features.eligible(j) ? false : j.helper ? !noReviewer && (!features.reviewerOnly || still.some(p => p.id === j.parent && takesSlot(p))) : !features.reviewerOnly
      const held = !jobsFull && still.some(j => j.status === 'queued' && waitsForUpdate(j)) && !!await updateOf(worker).catch(() => null)
      // Who pays, by what is known now: a key of the owner's list may take a job that its plan holds, and one that nothing can pay for waits.
      const payer = await payersOn(worker, enrollment, still)
      const startsNow = (j: Job): boolean => { const p = payer(j); return p ? 'key' in p || (!('waits' in p) && !planHolds(j, worker, now())) : !planHolds(j, worker, now()) }
      // Switched off: nothing new is handed out, whatever the worker's release asks.
      const next = enrolled.off(worker) ? [] : still.filter(j => j.status === 'queued' && mayTake(j) && (j.instance ? !instancesFull : !jobsFull) && !(held && waitsForUpdate(j)) && !tooSoon.has(j.id) && startsNow(j))
      // In the order of the line (job-lines.ts): a reviewer first, as the job it is for holds a place until it answers.
      let job = next.sort(byLine)[0]
      if (!job) return null
      const pay = payer(job)
      if (job.helper) {
        // It may have waited long: never longer than its parent has left now.
        const parent = job.parent ? await read(job.parent) : null
        if (parent) job = { ...job, timeoutSec: Math.max(60, Math.min(job.timeoutSec, parentLeft(parent, now()))) }
      }
      // Its wait ends here, not at its time: one that is there after all (its version arrived just after its first request) asks again at once.
      if (there && !await there()) return 'gone'
      // A worker that does not say it runs instances is never handed one: the instance ends with the reason.
      if (job.instance && features.instance !== true) {
        const ended = finish({ ...job, status: 'claimed', claimedAt: now(), beatAt: now() }, worker, { status: 'failed', result: 'this job is a live instance of an agent, and this worker is too old to run one: update it (seeyourai update) and start the instance again', exitCode: null }, now())
        if (ended.ok) { await save(ended.job); wake() }
        return null
      }
      const jobKey = randomToken(24)
      const step = claim(job, worker, await digest(jobKey), now())
      if (!step.ok) return null
      if (pay && 'key' in pay) step.job = onKey(step.job, { id: pay.key.id, name: pay.key.name, run: `${job.id}.${randomToken(6)}`, ...(job.runner === 'agent-sdk' ? {} : { spare: true as const }) }, capsOf(job))
      // A worker that does not say it reads agent packages would drop one without a word: end the job with the reason instead.
      if (step.job.package && features.packageV2 === false) {
        const ended = finish(step.job, worker, { status: 'failed', result: 'this job carries the full agent package (CLAUDE.md, live skills, the shared index, the MCP list, also for a job with a repo), and this worker is too old to read it: update it (seeyourai update) and run the job again', exitCode: null }, now())
        if (ended.ok) { await save(ended.job); wake() }
        return null
      }
      if (step.job.package && features.package === false) {
        const ended = finish(step.job, worker, { status: 'failed', result: 'this job carries an agent package, and this worker is too old to read one: update it (seeyourai update) and run the job again', exitCode: null }, now())
        if (ended.ok) { await save(ended.job); wake() }
        return null
      }
      // Likewise a job for an agent expects the job tools (ask, propose, done): an older worker has none to give it.
      if (step.job.agent && features.tools === false && ['claude', 'ollama'].includes(step.job.harness ?? 'claude')) {
        const ended = finish(step.job, worker, { status: 'failed', result: 'this job is for an agent and expects the job tools (ask, propose, done), and this worker is too old to give them: update it (seeyourai update) and run the job again', exitCode: null }, now())
        if (ended.ok) { await save(ended.job); wake() }
        return null
      }
      // An older worker would review the code from before the change, and say it is fine.
      if (step.job.helper && features.start === false) {
        const ended = finish(step.job, worker, { status: 'failed', result: 'this worker is too old to be given the commits to review: update it (seeyourai update)', exitCode: null }, now())
        if (ended.ok) { await save(ended.job); wake() }
        return null
      }
      // One that knows only a reviewer's start would count this job's commits from the wrong place, and its review would miss the first job's.
      if (step.job.start && features.pickUp === false) {
        const ended = finish(step.job, worker, { status: 'failed', result: 'this job goes on from the commits of a finished one, and this worker is too old to put them in place: update it (seeyourai update) and pick the job up again', exitCode: null }, now())
        if (ended.ok) { await save(ended.job); wake() }
        return null
      }
      // The Agent SDK runner is new: an older worker would run the job with `claude -p` and the record would say otherwise.
      if (step.job.runner === 'agent-sdk' && features.sdk === false) {
        const ended = finish(step.job, worker, { status: 'failed', result: 'this job asks for the Agent SDK runner, and this worker is too old to run it: update it (seeyourai update) and run the job again, or set the runner to claude-code', exitCode: null }, now())
        if (ended.ok) { await save(ended.job); wake() }
        return null
      }
      // A worker that does not say it gives web search would run a --web job without it, and the job would fail looking for it.
      if (step.job.withMain && features.withMain === false) {
        const ended = finish(step.job, worker, { status: 'failed', result: 'this job was started with main merged in (--with-main), and this worker is too old to do it: update it (seeyourai update) and run the job again', exitCode: null }, now())
        if (ended.ok) { await save(ended.job); wake() }
        return null
      }
      if (step.job.web && features.web === false) {
        const ended = finish(step.job, worker, { status: 'failed', result: 'this job was started with web search (--web), and this worker is too old to give it: update it (seeyourai update) and run the job again', exitCode: null }, now())
        if (ended.ok) { await save(ended.job); wake() }
        return null
      }
      if (step.job.needs?.includes('browser') && features.browserPreflight === false) {
        const ended = finish(step.job, worker, { status: 'failed', result: 'this job needs a browser sandbox preflight, and this worker is too old to run it: update it (seeyourai update) and run the job again', exitCode: null }, now())
        if (ended.ok) { await save(ended.job); wake() }
        return null
      }
      // A worker that reads the inbox runs a Claude Code job so that `job say` reaches it at its next turn.
      const steered = features.steer === true && !step.job.instance && step.job.runner !== 'agent-sdk' && (step.job.harness ?? 'claude') === 'claude' ? { ...step.job, steerable: true as const } : step.job
      // A worker that says it delivers late keeps a one-shot job's end when it cannot send it, and sends it when it is back (never an instance's).
      const late: Job = features.late === true && !steered.instance ? { ...steered, lateOk: true } : steered
      // Who took it, and whether the owner trusted that computer then: only that enrollment may end it late or add to its end.
      const claimed: Job = enrollment ? { ...late, claimedBy: { enrollment, ...(await computerTrustedFor(o.home, worker, enrollment).catch(() => false) ? { trusted: true as const } : {}) } } : late
      if (features.terminal === true) claimed.terminal = true
      // Only a one-shot Claude Code job on the worker's sign-in, and only where its terminal can be watched.
      if (features.takeOver === true && claimed.terminal && !claimed.instance && claimed.runner !== 'agent-sdk' && (claimed.harness ?? 'claude') === 'claude') claimed.takeable = true
      // The first computer may have lost the owner's trust while the job waited: then its words stay behind too (job-lost.ts).
      const { lost, limit } = claimed.interrupted ?? {}
      const gone = async (b: { worker: string; trusted?: true; enrollment?: string } | undefined) => !!b?.trusted && !(await computerTrustedFor(o.home, b.worker, b.enrollment).catch(() => false))
      if (lost && await gone(lost)) { const { trusted: _t, enrollment: _e, ...rest } = lost; claimed.interrupted = { ...claimed.interrupted!, lost: rest } }
      if (limit && await gone(limit)) { const { trusted: _t, enrollment: _e, ...rest } = limit; claimed.interrupted = { ...claimed.interrupted!, limit: rest } }
      // It may have waited longer, for its plan or on a second computer, than its package is good for. The file first: when the record is not written, this is done again.
      if ((limit || claimed.unreached || claimed.heldOff) && claimed.package) {
        try {
          if (!agentStillHere(o.home, job)) throw new Error('its agent is no longer on this computer')
          const good = renewPackage(await readFile(pkgFile(job.id)), { jobId: job.id, now: now() })
          await writeFileAtomic(pkgFile(job.id), good.gz, { mode: 0o600 })
          claimed.package = { ...claimed.package, sha256: good.sha256, bytes: good.bytes }
          claimed.packageAt = now()
        } catch (e) {
          const ended = finish(claimed, worker, { status: 'failed', reason: 'its agent package could not be made good again', result: `the job was queued again, and its agent package could not be made good again: ${e instanceof Error ? e.message : String(e)}`, exitCode: null }, now())
          if (ended.ok) { await save(ended.job); wake() }
          return null
        }
      }
      // The key last, when nothing else can stop the job: from here its money is set aside, and it is asked again whether it may be used.
      const paid = claimed.apiKey && await takeKey(claimed, claimed.apiKey, worker, enrollment)
      if (claimed.apiKey && !paid) return null
      if (paid) claimed.maxBudgetUsd = paid.usd
      try {
        const noted = claimed.apiKey?.spare ? await addEvent(claimed, { type: 'note', text: `Runs on the Agent SDK, billed to the API key called ${claimed.apiKey.name}.` }) : claimed
        const given = startsOver(claimed) ? urgent(await addEvent(noted, { type: 'note', text: `Started again on ${worker === LOCAL_WORKER ? 'this computer' : worker}, from the beginning.` })) : noted
        await save(given)
        wake()
        return { job: await toCard(given), jobKey, ...(paid ? { key: { key: paid.key, ...(paid.workspaceId ? { workspaceId: paid.workspaceId } : {}) } } : {}) }
      } catch (e) {
        // Not handed out: nothing was used of it.
        if (paid) await settleRun(claimed, 0)
        throw e
      }
    }) }).then(got => got === 'gone' ? null : got),
    polled: isThere,
    message: (id, text, files, how) => serial(async () => {
      if (!how?.cleared && answerHoldsSecret(text)) throw new SecretTextError()
      const job = await read(id)
      if (job && isCloudWorker(job.worker)) {
        const words = text.replace(/\0/g, '').trim()
        if (isFinal(job.status) || job.cancelRequested || !words || words.length > INBOX_LIMITS.chars || files?.length || (job.toSession?.length ?? 0) >= INBOX_LIMITS.toSession) return false
        await save(withSessionMessage(job, words, how?.by ?? 'the owner'))
        wake()
        return true
      }
      if (!job || !(job.instance || job.steerable || job.status === 'queued') || isFinal(job.status) || job.cancelRequested || job.turnDone) return false
      const raw = text.replace(/\0/g, '')
      const clean = raw.length > INBOX_LIMITS.chars ? `${raw.slice(0, INBOX_LIMITS.chars - 20)} [cut: too long]` : raw
      const sent = (files ?? []).filter(f => f.data)
      if (!clean.trim() && !sent.length) return false
      // A cap on what one message carries: base64 is 4 bytes for every 3.
      if (sent.reduce((n, f) => n + f.data.length, 0) > Math.ceil(INBOX_FILES_MAX_BYTES * 4 / 3)) return false
      if (!await addToInbox(job, clean, sent)) return false
      if (!job.instance) await save({ ...job, said: (job.said ?? 0) + 1 })
      wake()
      return true
    }),
    sessionHeard: (id, worker, jobKey, what) => serial(async () => {
      const job = await read(id)
      if (!job || job.worker !== worker || !isCloudWorker(worker)) return { ok: false, error: 'no such job', status: 404 }
      // An ended job keeps no key. No route leads here: only this computer's own runner calls it.
      if (isFinal(job.status)) { if ('unasked' in what || !job.toSession?.some(m => m.n === what.n && m.state === 'waiting')) return { ok: false, error: `the job has ended (${job.status})`, status: 409 } }
      else if (!(await keyOk(job, jobKey))) return { ok: false, error: 'wrong job key', status: 403 }
      const next: Job = 'unasked' in what
        ? { ...job, questions: (job.questions ?? []).map(q => q.id === what.unasked && q.answer === undefined ? { ...q, answer: 'The session went on without an answer from here.', answeredAt: now(), answeredBy: 'the session' } : q) }
        : { ...job, toSession: (job.toSession ?? []).map(m => {
          if (m.n !== what.n) return m
          const { why: _w, ...rest } = m
          return { ...rest, state: what.state, ...(what.why ? { why: oneLine(what.why, 500) } : {}) }
        }) }
      await save(next)
      wake()
      return { ok: true, job: next }
    }),
    inbox: async (id, worker, jobKey, after, waitMs = 0, turnDone = false) => {
      const from = Math.max(0, Math.floor(after) || 0)
      // Checked on every look, as the other worker routes are: this job's worker, with this job's key, and nothing else.
      const gate = async (): Promise<Step<{ job: Job }>> => {
        const found = await read(id)
        const job = found && await firstGoesOn(found, worker, jobKey)
        if (!job || job.worker !== worker || !(job.instance || job.steerable)) return { ok: false, error: 'no such job', status: 404 }
        if (!isFinal(job.status) && !(await keyOk(job, jobKey))) return { ok: false, error: 'wrong job key', status: 403 }
        return { ok: true, job: { job } }
      }
      // The key and what it opens in one turn of the chain: a poll of a run that is over marks, trims and reads nothing of the one after it.
      const hit = await waitUntil(waitMs, () => serial(async () => {
        const g = await gate()
        if (!g.ok) return g
        const job = g.job.job
        // The owner or the end of the job: the worker stops within this one poll. A claimed job is heard from.
        const over = isFinal(job.status) || !!job.cancelRequested
        if (!isFinal(job.status)) {
          // The worker closed the job's input after its result: nothing said from now on would be read.
          const closes = turnDone && !job.instance && !job.turnDone
          const beats = Math.abs(now() - (job.beatAt ?? 0)) > 5000
          if (closes || beats) await save({ ...job, ...(closes ? { turnDone: true as const } : {}), ...(beats ? { beatAt: now() } : {}) })
        }
        if (!over && from > 0) await trimInbox(id, from)
        // Its owner has taken it over: what others wrote waits until it is handed back.
        const messages = over || job.takeOver ? [] : (await readInbox(id)).filter(m => m.n > from)
        return over || messages.length ? { ok: true as const, job: { messages, ended: over, ...(over && job.timedOut ? { timedOut: true as const } : {}) } } : null
      }))
      return hit ?? { ok: true, job: { messages: [], ended: false } }
    },
    pruneEvents: (id, upTo) => serial(async () => {
      const job = await read(id)
      if (!job || !job.instance) return
      const base = job.eventBase ?? 0
      const drop = Math.min(Math.max(0, Math.floor(upTo) - base), job.events - base)
      if (drop <= 0) return
      const keep = await eventReader.from(evFile(id), base, base + drop)
      const lines = keep.map(e => JSON.stringify(e) + '\n')
      await writeFileAtomic(evFile(id), lines.join(''), { mode: 0o600 })
      eventReader.forget(evFile(id))
      await save({ ...job, eventBase: base + drop, eventBytes: lines.reduce((n, l) => n + Buffer.byteLength(l), 0) })
    }),
    getPackage: (id, worker, jobKey) => serial(async () => {
      const job = await read(id)
      if (!job || job.worker !== worker || isFinal(job.status) || !(await keyOk(job, jobKey))) return null
      return readFile(pkgFile(id)).catch(() => null)
    }),
    bindCopies: hooks => { copies = hooks },
    bindUpdates: ask => { updateOf = ask },
    bindWaits: ask => { waitOf = ask },
    bindKeys: hooks => { keyHooks = hooks },
    takesKeys: worker => worker === LOCAL_WORKER || lastFeatures.get(worker)?.apiKey === true,
    payerWait: async id => { const job = await read(id); return job ? payerWait(job) : null },
    bindListWords: ask => { listWordsOf = ask },
    whyWaiting: async id => {
      const job = await read(id)
      if (!job || job.status !== 'queued') return null
      const state = await waitStateNow(job)
      // Live copies have places of their own (claimNext), which the job places say nothing of.
      const copies = job.instance && state?.is !== 'away' ? (await unfinished()).filter(j => j.worker === job.worker && j.instance && !j.clone && j.status !== 'queued').length : 0
      if (copies >= MAX_INSTANCES_PER_WORKER) return waitingWords(job.worker, { is: 'full', running: copies }, now())
      return (await listWordsOf(job).catch(() => null)) ?? waitingWords(job.worker, state, now())
    },
    getStart: (id, worker, jobKey) => serial(async () => {
      const job = await read(id)
      if (!(job?.helper || job?.start) || job.worker !== worker || isFinal(job.status) || !(await keyOk(job, jobKey))) return null
      return readFile(startBundlePath(o.home, id)).catch(() => null)
    }),
    putPack: (id, worker, jobKey, data, commits, base, from) => serial(async () => {
      const job = await read(id)
      if (!job || job.worker !== worker) return { ok: false, error: 'no such job', status: 404 }
      if (isFinal(job.status)) return { ok: false, error: `the job has ended (${job.status})`, status: 409 }
      if (!(await keyOk(job, jobKey))) return { ok: false, error: 'wrong job key', status: 403 }
      if (jobEnding(job)) return { ok: false, error: 'the job is ending', status: 409 }
      const why = await copyGate(job)
      if (why) return { ok: false, error: why, status: 403 }
      if ((job.pack?.n ?? 0) >= HELPER_LIMITS.packs) return { ok: false, error: `this job has sent its commits ${HELPER_LIMITS.packs} times: call done and say what is still open`, status: 429 }
      if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(base)) return { ok: false, error: 'the commit the job started from is not a commit id', status: 400 }
      if (from !== undefined && !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(from)) return { ok: false, error: 'the commit the job started from is not a commit id', status: 400 }
      // Counted from anywhere else, a review would not show what the job it goes on from had done.
      if (job.start && (base !== job.start.base || from !== job.start.from)) return { ok: false, error: `these commits are not counted from ${job.start.base.slice(0, 12)}, where the work of ${job.start.parent} began`, status: 409 }
      const size = Buffer.isBuffer(data) ? data.length : (await stat(data.file).catch(() => null))?.size ?? 0
      if (size === 0 || size > BUNDLE_MAX_BYTES) return { ok: false, error: `a bundle is 1 byte to ${BUNDLE_MAX_BYTES / 1024 / 1024} MB`, status: 413 }
      const path = packBundlePath(o.home, id)
      const tmp = `${path}.part`
      if (Buffer.isBuffer(data)) await writeFile(tmp, data, { mode: 0o600 })
      else await copyFile(data.file, tmp)
      // The commit is the one the bundle itself names, never a claim beside it.
      const seen = await inspectBundle(tmp, id)
      if (!seen.ok || seen.refs.length !== 1) { await rm(tmp, { force: true }).catch(() => {}); return { ok: false, error: seen.ok ? 'the bundle holds more than the job\'s own branch' : seen.error, status: 422 } }
      const sha256 = await sha256OfFile(tmp)
      await rename(tmp, path)
      const n = Number.isInteger(commits) && commits > 0 && commits <= 100_000 ? commits : 1
      const next: Job = { ...job, beatAt: now(), pack: { commit: seen.refs[0]!.sha, base, ...(from && (job.withMain || job.start) ? { from } : {}), commits: n, sha256, bytes: size, at: now(), n: (job.pack?.n ?? 0) + 1 } }
      await save(next)
      return { ok: true, job: next }
    }),
    putBundle: (id, worker, jobKey, data, commits, enrollment, unfinished) => serial(async () => {
      const job = await read(id)
      const first = job && await firstRunOf(job, worker, jobKey, enrollment)
      if (first) {
        // They wait beside the job: what they are is decided by the end that follows, in one step (firstEnd).
        if (first.why) return { ok: false, error: `the job was started again, so these commits were refused (${first.why})`, status: 403 }
        if (!job.repo) return { ok: false, error: 'this job has no repo', status: 409 }
        const { lost } = job.interrupted!
        if (lost!.first!.bundle || unfinished) return { ok: false, error: 'this job already sent its commits', status: 409 }
        const got = await storeBundle(id, firstBundlePath(o.home, id), data, commits)
        if (!got.ok) return got
        const next: Job = { ...job, interrupted: { ...job.interrupted!, lost: { ...lost!, first: { ...lost!.first!, bundle: got.bundle } } } }
        await save(next)
        return { ok: true, job: next }
      }
      if (!job || job.worker !== worker) return { ok: false, error: 'no such job', status: 404 }
      if (isFinal(job.status)) {
        // Ended only by a lost connection: its own worker may still send this attempt's commits, once, before its late end.
        const why = job.lost ? await lateRefusal(job, worker, jobKey, enrollment) : 'not late'
        if (why) {
          log(`job ${id}: commits REFUSED, the job already ended (${job.status}${job.endedAt ? ` at ${new Date(job.endedAt).toISOString()}` : ''})${job.lost ? `: ${why}` : ''}; they did not come here, but the worker keeps the job's checkout (with its commits) for ${KEEP_MS / 86_400_000} days in its jobs/.kept/${id} folder`)
          return { ok: false, error: `the job already ended (${job.status}), so its commits were refused`, status: 403 }
        }
      } else if (!(await keyOk(job, jobKey))) return { ok: false, error: 'wrong job key', status: 403 }
      if (!job.repo) return { ok: false, error: 'this job has no repo', status: 409 }
      // Once, while the job is still open: the same commits with the unfinished one on top take the place of the job's own.
      const adds = !!unfinished && !isFinal(job.status) && !!job.bundle && !job.bundle.unfinished && commits === job.bundle.commits + 1
      if (job.bundle && !adds) return { ok: false, error: 'this job already sent its commits', status: 409 }
      const got = await storeBundle(id, jobBundlePath(o.home, id), data, commits)
      if (!got.ok) return got
      // Commits arriving are the worker heard from, also when it was not away.
      const next: Job = { ...job, ...(isFinal(job.status) ? {} : { beatAt: now() }), bundle: { ...got.bundle, ...(unfinished ? { unfinished: true as const } : {}) } }
      await save(next)
      return { ok: true, job: next }
    }),
    getBundle: id => serial(async () => (JOB_ID_RE.test(id) ? readFile(jobBundlePath(o.home, id)).catch(() => null) : null)),
    putFile: (id, worker, jobKey, name, data, enrollment) => serial(async () => {
      const job = await read(id)
      const first = job && await firstRunOf(job, worker, jobKey, enrollment)
      if (first) {
        if (first.why || firstTakes(job) !== 'end') return { ok: false, error: `the job was started again, so the files of its first run were refused${first.why ? ` (${first.why})` : ''}`, status: 403 }
      } else if (!job || job.worker !== worker) return { ok: false, error: 'no such job', status: 404 }
      else if (isFinal(job.status)) {
        if (!job.lost || await lateRefusal(job, worker, jobKey, enrollment)) return { ok: false, error: `the job already ended (${job.status}), so its files were refused`, status: 403 }
      } else if (!(await keyOk(job, jobKey))) return { ok: false, error: 'wrong job key', status: 403 }
      if (!jobOutputPath(o.home, id, name)) return { ok: false, error: 'that file name is not allowed (letters, digits, . _ - only, at most 100)', status: 400 }
      const have = (first ? first.run.files : job.files) ?? []
      if (have.some(f => sameName(f.name, name))) return { ok: false, error: `${name} was already sent`, status: 409 }
      if (have.length >= OUTPUT_LIMITS.files) return { ok: false, error: `over the limit of ${OUTPUT_LIMITS.files} files`, status: 413 }
      const size = Buffer.isBuffer(data) ? data.length : (await stat(data.file).catch(() => null))?.size ?? 0
      if (size === 0 || size > OUTPUT_LIMITS.fileBytes) return { ok: false, error: `a file is 1 byte to ${sizeWords(OUTPUT_LIMITS.fileBytes)}`, status: 413 }
      if (have.reduce((n, f) => n + f.bytes, 0) + size > OUTPUT_LIMITS.jobBytes) return { ok: false, error: `over the limit of ${sizeWords(OUTPUT_LIMITS.jobBytes)} for one job`, status: 413 }
      const fdir = first ? firstOutputsDir(o.home, id) : jobOutputsDir(o.home, id)
      // The folder is ours (made here, mode 700); a link at its name (never made by us) is refused rather than followed.
      const at = await lstat(fdir).catch(() => null)
      if (at && (at.isSymbolicLink() || !at.isDirectory())) return { ok: false, error: 'the files folder is not a plain folder', status: 500 }
      await mkdir(fdir, { recursive: true, mode: 0o700 })
      const tmp = join(fdir, `.${name}.part`)
      if (Buffer.isBuffer(data)) await writeFile(tmp, data, { mode: 0o600 })
      else await copyFile(data.file, tmp)
      const sha256 = await sha256OfFile(tmp)
      await rename(tmp, join(fdir, name))
      const files = [...have, { name, type: outputType(name), bytes: size, sha256, at: now() }]
      const lost = job.interrupted?.lost
      // A file arriving is the worker heard from: a slow upload of several files never reads as a lost worker.
      const next: Job = first ? { ...job, interrupted: { ...job.interrupted!, lost: { ...lost!, first: { ...lost!.first!, files } } } }
        : { ...job, ...(isFinal(job.status) ? {} : { beatAt: now() }), files }
      await save(next)
      return { ok: true, job: next }
    }),
    report: (id, worker, jobKey, seq, events, takeOver) => serial(async () => {
      const found = await read(id)
      const job = found && await firstGoesOn(found, worker, jobKey)
      if (!job || job.worker !== worker) return { ok: false, error: 'no such job', status: 404 }
      if (!isFinal(job.status) && !(await keyOk(job, jobKey))) return { ok: false, error: 'wrong job key', status: 403 }
      const step = takeEvents(job, worker, seq, Array.isArray(events) ? events : [], now())
      if (!step.ok) return step
      const { take, cancel } = step.job
      if (take.length) {
        await mkdir(dir, { recursive: true, mode: 0o700 })
        await appendFile(evFile(id), take.map(e => JSON.stringify(e) + '\n').join(''), { mode: 0o600 })
      }
      if (job.repo && take.some(e => e.type === 'progress' && e.fetched)) await noteReach(job, true)
      const heard = heardTakeOver(step.job.job, cleanReport(takeOver), now())
      let next = heard.job
      if (next !== job) await save(next)
      if (heard.back) {
        // Messages that crossed with its going back to work: read at its next turn where it reads messages, else said to be unread.
        for (const text of heard.unread) if (next.steerable) await addToInbox(next, typedMessage('the owner', text))
        if (heard.unread.length && !next.steerable) { next = await addEvent(next, { type: 'note', text: `Not read, it had just gone back to work by itself: ${oneLine(heard.unread.join(' / '), 400)}` }); await save(next) }
        wake()
      }
      next = await settle(next, await enrolledNow())
      if (take.length || next.status !== job.status) wake()
      return { ok: true, job: { cancel: cancel || isFinal(next.status) || !!next.cancelRequested, ...(next.timedOut ? { timedOut: true as const } : {}), ...(next.stopCommand ? { stopCommand: { id: next.stopCommand.id, at: next.stopCommand.at } } : {}), ...(next.takeOver && !isFinal(next.status) ? { takeOver: orderOf(next.takeOver) } : {}) } }
    }),
    putTerminal: async (id, worker, jobKey, batch) => {
      // Outside the one-at-a-time chain: a chatty terminal never holds up the jobs. The store keeps its own order.
      const job = await read(id)
      if (!job || job.worker !== worker) return { ok: false, error: 'no such job', status: 404 }
      if (isFinal(job.status)) return { ok: false, error: `the job has ended (${job.status})`, status: 409 }
      if (!(await keyOk(job, jobKey))) return { ok: false, error: 'wrong job key', status: 403 }
      if (!job.terminal) return { ok: false, error: 'this job was taken without a terminal', status: 409 }
      // Asked once more in the terminal's own turn: a batch of a run that is over would stand before the next one's, and hide it.
      const r = await terminals.add(id, batch, async () => { const j = await read(id); return !!j && j.worker === worker && !isFinal(j.status) && keyOk(j, jobKey) })
      return r.ok ? { ok: true, job: null } : { ok: false, error: r.error, status: 400 }
    },
    terminal: async (id, after) => {
      const job = await svc.get(id)
      if (!job) return null
      const page = await terminals.read(id, after)
      return { job, page: isFinal(job.status) ? { ...page, running: [] } : page, now: now() }
    },
    stopCommand: (id, command, by) => serial(async () => {
      const job = await read(id)
      if (!job) return { ok: false, error: 'no such job', status: 404 }
      if (isFinal(job.status) || job.cancelRequested) return { ok: false, error: `${id} has ended`, status: 409 }
      if (!job.terminal) return { ok: false, error: `${job.worker} is too old to stop one command (update it): stop the whole job instead`, status: 409 }
      const can = (await terminals.running(id)).filter(r => r.stop)
      const target = command === undefined ? (can.length === 1 ? can[0] : undefined) : can.find(r => r.id === command)
      if (!target) return { ok: false, error: command === undefined && can.length > 1 ? 'several commands run now: say which' : 'that command is not running any more', status: 409 }
      let next: Job = { ...job, stopCommand: { id: target.id, at: now(), by } }
      next = await addEvent(next, { type: 'note', text: `${by[0]!.toUpperCase()}${by.slice(1)} asked to stop the running command: ${oneLine(target.text, 200)}` })
      await save(next)
      wake()
      return { ok: true, job: await toCard(next) }
    }),
    takeOver: (id, act) => serial(async () => {
      const job = await read(id)
      if (!job) return { ok: false, error: 'no such job', status: 404 }
      const step = act.do === 'start' ? askTakeOver(job, act.by, now()) : act.do === 'say' ? sayToTaken(job, act.text) : act.do === 'stop-turn' ? askStopTurn(job) : askHandBack(job)
      if (!step.ok) return step
      const next = act.do === 'start' ? await addEvent(step.job, { type: 'note', text: `${act.by[0]!.toUpperCase()}${act.by.slice(1)} took over this job.` }) : step.job
      await save(next)
      wake()
      return { ok: true, job: act.do === 'start' ? await toCard(next) : next }
    }),
    finish: async (id, worker, jobKey, body, enrollment) => {
      const was = await read(id)
      // Only for an end that will be taken: GitHub is not asked for a report with a wrong key, or one that comes too late.
      if (was?.worker === worker && was.land?.state === 'landed' && body.status === 'done' && (was.lost ? await lateRefusal(was, worker, jobKey, enrollment) === null : await keyOk(was, jobKey))) await askPrs(id, was.land.url)
      return serial(async () => {
        const job = await read(id)
        const first = job && await firstRunOf(job, worker, jobKey, enrollment)
        if (first) return firstEnd(job, first, worker, body)
        if (!job || job.worker !== worker) return { ok: false, error: 'no such job', status: 404 }
        if (job.lost) {
          // Ended only by a lost connection: the same enrollment, with this attempt's key, in time, once. Anything else is refused.
          const why = await lateRefusal(job, worker, jobKey, enrollment)
          if (why) {
            log(`job ${id}: a late end report REFUSED: ${why}`)
            return { ok: false, error: why === 'wrong job key' ? why : `the job already ended (${job.status}): this report was refused (${why})`, status: why === 'wrong job key' ? 403 : 409 }
          }
          await keyEnded(job, body)
          const step = finishLate(job, worker, body, now())
          if (!step.ok) { log(`job ${id}: a late end report REFUSED: ${step.error}`); return step }
          return { ok: true, job: await tookLate(step.job, 'the earlier "the worker disconnected" is replaced') }
        }
        // A job that ended itself with the done tool has only its summary as the result; the model's final words after it
        // arrive here, from the worker's stream. Keep them too (up to the cap), once.
        // Only with the job's own key, from the enrollment that claimed it, once, within LATE_DELIVERY_MS; never after a lost connection.
        const tail = typeof body.result === 'string' ? maskTerminal(body.result, { head: MAX_RESULT_BYTES }).text.trim() : ''
        const rawVerdict = tail ? strictestCarried(job.rawVerdict, body.rawVerdict, carriedVerdict(body.result as string, tail)) : job.rawVerdict
        // Words already there are not added twice, but what they said before masking still counts.
        const news = !!tail && !(job.result ?? '').includes(tail)
        if (isFinal(job.status) && job.status === 'done' && body.status === 'done' && (news || rawVerdict !== job.rawVerdict) && await tailOk(job, jobKey, enrollment)) {
          const { tailKeyHash: _t, ...rest } = job
          const all = news ? `${job.result ? `${job.result}\n\n` : ''}${tail}` : job.result ?? ''
          const merged: Job = { ...rest, result: all.slice(0, MAX_RESULT_BYTES), ...(rawVerdict ? { rawVerdict } : {}), ...(body.resultCut === true || all.length > MAX_RESULT_BYTES ? { resultCut: true } : {}) }
          await save(merged)
          return { ok: true, job: merged }
        }
        if (isFinal(job.status)) {
          log(`job ${id}: the worker's end report REFUSED, the job already ended (${job.status})${body.commitsLost ? '; it said commits were lost' : ''}`)
          return { ok: false, error: `the job already ended (${job.status}): this report was too late and was refused`, status: 409 }
        }
        if (!(await keyOk(job, jobKey))) return { ok: false, error: 'wrong job key', status: 403 }
        // Its worker was stopped, nobody ended the job: it starts again by the same rule as after a lost connection, but at once.
        const stays = stoppedWithWorker(job, body) ? lostRefusal(job, now()) : undefined
        if (stays === null) return { ok: true, job: await queueLostJob(job, true, typeof body.costUsd === 'number' ? body.costUsd : undefined) }
        // Its AI plan hit a limit, or its sign-in was refused: it waits for room and starts again, by the same rule, at most twice (job-limit.ts).
        // Or its run on an API key ended on an error of the API, or at the cap of one job. One that was to run on the accounts goes on, once, on
        // the accounts alone: nobody asked for a key, so nobody's job fails for one.
        const refused = stays === undefined ? await keyEnded(job, body) : null
        const capped = body.status === 'failed' && (body.limitHit === 'budget' || body.limitHit === 'turns')
        const stop = refused ?? (capped ? 'cap' as const : null)
        const limit = stays !== undefined ? null : job.apiKey ? (stop && job.apiKey.spare ? { key: stop } : null) : limitReport(job, body, now())
        let noMore = limit ? limitRefusal(job, now(), limit) : null
        if (limit && !noMore) {
          const again = await queueLimitedJob(job, limit, body)
          if (again) return { ok: true, job: again }
          noMore = 'its record or its commits could not be written'
        }
        const step = finish(job, worker, body, now())
        if (step.ok && noMore && step.job.status === 'failed') step.job = { ...step.job, reason: `${step.job.reason}; it was not started again by itself: ${noMore}` }
        if (step.ok && stays && step.job.status === 'failed') step.job = { ...step.job, reason: `${step.job.reason}; it was not started again by itself: ${stays}` }
        if (!step.ok) { log(`job ${id}: the worker's end report REFUSED: ${step.error}`); return step }
        await save(step.job)
        if (step.job.repo && (step.job.status === 'done' || repoRefused(body))) await noteRepo(step.job, step.job.status === 'done')
        // An older worker does not say that a fetch worked: this one did, just after the job was taken.
        if (step.job.repo && step.job.status === 'done') await noteReach(step.job, true, step.job.claimedAt)
        wake()
        return { ok: true, job: await planNotice(await toCard(step.job)) }
      })
    },
    restarted: (id, r) => serial(async () => {
      const job = await read(id)
      if (!job || job.worker !== LOCAL_WORKER || job.clone) return { ok: false, error: 'no such job', status: 404 }
      if (isFinal(job.status) || job.status === 'queued') return { ok: false, error: `the job is ${job.status}`, status: 409 }
      const no = goOnRefusal(job, now()) ?? r.not ?? (r.stays ? 'its folder could not be moved aside' : null)
      if (!no) {
        // The record first: when it cannot be written nothing has happened, and this is asked again. After it, nothing may fail the step.
        const again = queueAgain(job, now())
        await save(again)
        await settleRun(job, undefined)
        const next = await addEvent(again, { type: 'note', text: `Interrupted: ${RESTARTED}. It is queued again, once, and starts from the work it had${r.kept ? ` (kept at ${r.kept.dir} until then)` : ' (none was found)'}.` }).then(async noted => { await save(noted); return noted }).catch(() => again)
        await terminals.reset(id).catch(() => {})
        log(`job ${id}: ${RESTARTED}; queued again`)
        wake()
        return { ok: true, job: await toCard(urgent(next)).catch(() => next) }
      }
      // Its commits may have come before the end: then only what it had not committed is in the folder.
      const stays = r.stays && `Its folder is still on ${r.stays.computer} at ${r.stays.dir}, and stays there until you remove it: it could not be moved aside (${r.stays.why}). Do not run git in it: copy only plain files out of it, no links and no .git folder.`
      const lost = job.repo && !job.bundle ? stays ?? bundleLostWhy({ kind: 'failed', why: RESTARTED }, null, [], r.kept) : null
      const where = lost ?? stays ?? (r.kept ? `Its folder was kept on ${r.kept.computer} at ${r.kept.dir} for ${r.kept.days} days: copy only plain files out of it, no links.` : '')
      const step = finish(job, LOCAL_WORKER, { status: 'failed', reason: RESTARTED, result: `${RESTARTED[0]!.toUpperCase()}${RESTARTED.slice(1)}. It was not started again by itself: ${no}.${where ? `\n\n[${where}]` : ''}`, exitCode: null, ...(lost ? { commitsLost: lost } : {}) }, now())
      if (!step.ok) return step
      if (r.stays) step.job.leftAt = r.stays.dir
      await save(step.job)
      log(`job ${id}: ${RESTARTED}; ended ${step.job.status} (${no})`)
      wake()
      // The end of a card's job is mailed by its notice; any other job's agent is told here.
      if (!step.job.card) await mailAgent(step.job, `ended ${step.job.status}`, [`${RESTARTED}. It was not started again by itself: ${no}.`, ...(where ? ['', where] : []), '', `Log: seeyourai job logs ${id}`])
      return { ok: true, job: await planNotice(await toCard(step.job)) }
    }),
    repoUnreadable: (id, worker, jobKey) => serial(async () => {
      const job = await read(id)
      if (!job?.repo || job.worker !== worker || !(await keyOk(job, jobKey))) return false
      await noteRepo(job, false)
      return true
    }),
    hostUnreachable: (id, worker, jobKey) => serial(async () => {
      const job = await read(id)
      if (!job?.repo || job.worker !== worker || isFinal(job.status) || !(await keyOk(job, jobKey))) return false
      await noteReach(job, false)
      return true
    }),
    moveUnreached: (id, worker, jobKey, host, to, note, still) => serial(async () => {
      const job = await read(id)
      if (!job || job.worker !== worker) return { ok: false, error: 'no such job', status: 404 }
      if (!(await keyOk(job, jobKey))) return { ok: false, error: 'wrong job key', status: 403 }
      const why = reachMovable(job, worker)
        ?? (to.computer === worker ? 'it is there already' : ruledOut(job.notOn, to.computer) ? `the job says ${notWords(job.notOn!)}` : null)
        ?? (await takesJobs(to.computer) ? null : `${to.computer} takes no jobs now`)
        // As for a job that waits: this computer's own jobs read no inbox.
        ?? (to.computer === LOCAL_WORKER && (await readInbox(id)).length ? 'a message waits for it, and jobs on this computer read none' : null)
        ?? await still(job)
      if (why) return { ok: false, error: why, status: 409 }
      const moved = moveUnreached(await addEvent(job, { type: 'note', text: note }), to.computer, to.placed, host, now())
      await save(moved)
      // No agent had started there, so nothing was used.
      await settleRun(job, 0)
      await terminals.reset(id).catch(() => {})
      log(`job ${id}: moved from ${worker} to ${to.computer}: ${note}`)
      wake()
      return { ok: true, job: moved }
    }),
    move: (id, worker, jobKey, to, note) => serial(async () => {
      const job = await read(id)
      if (!job || job.worker !== worker) return { ok: false, error: 'no such job', status: 404 }
      if (!(await keyOk(job, jobKey))) return { ok: false, error: 'wrong job key', status: 403 }
      const why = movable(job, worker) ?? (ruledOut(job.notOn, to.computer) ? `the job says ${notWords(job.notOn!)}` : job.unreached?.worker === to.computer ? unreachedThere(job) : null)
      if (why) return { ok: false, error: why, status: 409 }
      const noted = await addEvent(job, { type: 'progress', text: note })
      const moved = moveJob(noted, to.computer, to.placed, now())
      await save(moved)
      // No agent had started there, so nothing was used.
      await settleRun(job, 0)
      await terminals.reset(id).catch(() => {})
      log(`job ${id}: moved from ${worker} to ${to.computer}: ${note}`)
      wake()
      return { ok: true, job: moved }
    }),
    moveWaiting: (id, from, to, note, still) => serial(async () => {
      const no = (error: string): Step => ({ ok: false, error, status: 409 })
      const job = await read(id)
      if (!job) return { ok: false, error: 'no such job', status: 404 }
      const why = waitingMovable(job, from)
      if (why) return no(why)
      if (to.computer === from) return no('it is there already')
      if (ruledOut(job.notOn, to.computer)) return no(`the job says ${notWords(job.notOn!)}`)
      if (job.unreached?.worker === to.computer) return no(unreachedThere(job))
      if (!(await takesJobs(to.computer))) return no(`${to.computer} takes no jobs now`)
      if (planHolds(job, to.computer, now())) return no(`the AI plan or the sign-in of ${to.computer} refused it, and is not back`)
      const there = (await all()).filter(j => j.worker === to.computer && !isFinal(j.status) && !j.clone && !j.instance && !j.away && !(j.status === 'queued' && planHolds(j, j.worker, now())))
      if (there.some(j => j.status === 'queued') || (to.cap !== undefined && there.length >= to.cap)) return no(`${to.computer} has no free slot any more`)
      // This computer's own jobs read no inbox: a message kept for its start would be lost.
      if (to.computer === LOCAL_WORKER && (await readInbox(id)).length) return no('a message waits for it, and jobs on this computer read none')
      const changed = await still(job)
      if (changed) return no(changed)
      const moved = requeueJob(await addEvent(job, { type: 'progress', text: note }), to.computer, to.placed, now())
      await save(moved)
      log(`job ${id}: moved from ${from} to ${to.computer} while it waited: ${note}`)
      wake()
      return { ok: true, job: moved }
    }),
    tool: async (id, worker, jobKey, raw) => {
      const r = await toolCall(id, worker, jobKey, raw)
      if (!r.ok) return r
      // A decline the job has not heard yet rides on this result, once.
      return serial(async (): Promise<ToolResult> => {
        const job = await read(id)
        const fresh = job?.declines?.filter(d => !d.told) ?? []
        // A call of a run that is over takes nothing from the one after it.
        if (!job || !fresh.length || (!isFinal(job.status) && !(await keyOk(job, jobKey)))) return r
        await save({ ...job, declines: job.declines!.map(d => (d.told ? d : { ...d, told: true as const })) })
        return { ...r, declined: fresh.map(d => ({ change: d.change, reason: d.reason })) }
      })
    },
    roomAgain: (id, worker, why) => serial(async () => {
      const job = await read(id)
      const next = job && roomAgain(job, worker, now())
      if (!next || next === job) return
      await save(await addEvent(next, { type: 'progress', text: why }))
      log(`job ${id}: ${why}`)
      wake()
    }),
    exclusive: fn => serial(fn),
    declined: (id, change, reason) => serial(async () => {
      const job0 = await read(id)
      if (!job0) return { ok: false as const, error: 'no such job', status: 404 }
      const ended = isFinal(job0.status)
      let job: Job = { ...job0, ...(ended ? {} : { declines: [...(job0.declines ?? []), { change, reason, at: now() }] }) }
      job = await addEvent(job, { type: 'note', text: `The agent declined change ${change}: ${oneLine(reason)}` })
      await save(job)
      wake()
      await toCard(urgent(job))
      return { ok: true as const, delivered: ended ? ('card' as const) : ('job' as const) }
    }),
    answer: (id, a) => serial(async () => {
      const job0 = await read(id)
      if (!job0) return { ok: false as const, error: 'no such job', status: 404 }
      if (isFinal(job0.status)) return { ok: false as const, error: `the job has ended (${job0.status}) ${job0.unansweredQuestion ? 'with an unanswered question: it was written in the reply, not asked through the ask tool' : 'without asking through the ask tool (a question in plain text ends a job unanswered)'}, so there is nothing to answer; start it again with the answer in the task: seeyourai job run`, status: 409 }
      const text = a.text.trim()
      if (!text) return { ok: false as const, error: 'an answer needs text', status: 400 }
      if (Buffer.byteLength(text) > TOOL_LIMITS.questionBytes * 2) return { ok: false as const, error: 'the answer is too long', status: 400 }
      const open = openQuestions(job0)
      const q = a.question ? job0.questions?.find(x => x.id === a.question) : open[0]
      if (!q) return { ok: false as const, error: a.question ? `no question '${a.question}' on this job` : 'this job has no open question', status: 404 }
      if (answerHoldsSecret(text, q.text)) return { ok: false as const, error: SECRET_NOT_SENT, status: 422 }
      if (q.answer !== undefined) return { ok: false as const, error: `${q.id} is already answered`, status: 409 }
      if (q.alarm && !a.force) return { ok: false as const, error: `${q.id} asked for a secret: only the owner answers it`, status: 403 }
      const job = await applyAnswer(job0, q.id, text, a.by)
      return { ok: true as const, job, question: q.id }
    }),
    awakeSince: () => aliveSince(),
    sweepAll: () => sharedSweep(),
    flushNotices: async () => { kick(); await flushing },
  }
  /** One sweep waiting its turn in the chain at a time: whoever asks before it starts shares it (it reads everything as it is when it runs). */
  let queuedSweep: Promise<void> | null = null
  let lastSweepAt = Number.NEGATIVE_INFINITY
  function sharedSweep(): Promise<void> {
    if (queuedSweep) return queuedSweep
    const run = serial(async () => {
      queuedSweep = null
      await sweepOnce()
      lastSweepAt = now()
    })
    queuedSweep = run
    // A sweep that fails must not leave the next caller waiting on it.
    run.catch(() => { if (queuedSweep === run) queuedSweep = null })
    return run
  }
  /** Time's effects on every open job, late card notes, expired bundles, the archive. Inside serial. */
  async function sweepOnce(): Promise<void> {
    const changed = written = new Set<string>()
    try { await sweepJobs(changed) } finally { written = null }
  }
  /** `changed`: the records written since the last look, filled by `save`. */
  async function sweepJobs(changed: Set<string>): Promise<void> {
    aliveSince()
    const enrolled = await enrolledNow()
    // The folder is gone through once, not once per step: with thousands of kept jobs that is most of what an idle service does.
    let kept = await all()
    const jobsNow = async (): Promise<Job[]> => {
      if (changed.size) {
        const again = [...changed]
        changed.clear()
        kept = oldestFirst([...kept.filter(j => !again.includes(j.id)), ...await records.some(again)])
      }
      return kept
    }
    /** One step: what it is for is looked at again right before it is done, as something else may have written it meanwhile. */
    const each = async (wanted: (j: Job) => boolean, act: (j: Job) => Promise<unknown>): Promise<void> => {
      for (const seen of await jobsNow()) {
        if (!wanted(seen)) continue
        const j = await records.one(seen.id)
        if (j && wanted(j)) await act(j)
      }
    }
    const pastKeeping = (j: Job): boolean => j.endedAt !== undefined && now() - j.endedAt > BUNDLE_KEEP_MS
    // A kept bundle goes after two weeks (the owner has had time to fetch it).
    await each(j => !!j.bundle && pastKeeping(j), async j => {
      await rm(jobBundlePath(o.home, j.id), { force: true }).catch(() => {})
      const { bundle: _b, ...rest } = j
      await save({ ...rest, bundleExpired: true })
    })
    // And the commits of its earlier runs.
    await each(j => !!j.earlier && pastKeeping(j), async j => {
      for (const e of j.earlier!) await rm(earlierBundlePath(o.home, j.id, e.run), { force: true }).catch(() => {})
      const { earlier: _e, ...rest } = j
      await save(rest)
    })
    // So do the files it brought back, at the same time.
    await each(j => !!j.files && pastKeeping(j), async j => {
      await rm(jobOutputsDir(o.home, j.id), { recursive: true, force: true }).catch(() => {})
      const { files: _f, ...rest } = j
      await save({ ...rest, filesExpired: true })
    })
    // A landing whose program is gone (this computer restarted). What it left running is ended first, and until that is gone the record
    // stays `running`, so nothing else lands in the repo. Nobody saw its end, so it is called neither merged nor not merged.
    await each(j => j.land?.state === 'running' && !landings.has(j.id), async j => {
      if (j.land?.state !== 'running') return
      const late = now() - j.land.at > LAND_LIMITS.timeoutMs + 15 * 60_000
      if (!late && landRunnerAlive(j.land, startOf)) return
      const left = j.land.proc ? await endLandProcess(j.land.proc, startOf) : 'gone'
      if (left === 'ours' || (left === 'maybe' && !late)) return
      await rm(landDir(o.home, j.id), { recursive: true, force: true })
      const entry = await landingFor(o.home, j)
      if (entry) await dropJobBranch(entry.into, j.id, [j.land.commit, j.land.tip ?? '']).catch(() => {})
      await landingOver(j.id, { ok: false, ...(j.land.proc ? { unknown: true as const, why: 'the dashboard stopped while it was landing' } : { why: 'the dashboard stopped before the landing file ran' }) })
    })
    // What a look left in a checkout when this program was stopped in the middle of it: once after a start, and again when one could not be taken away.
    if (!looksCleared) {
      const gone = await Promise.all((await loadLandings(o.home)).map(e => dropLooks(e.into, { keep: looking }).catch(() => false)))
      looksCleared = gone.every(Boolean)
    }
    for (const id of looks.keys()) if (!looking(id) && isFinal((await read(id))?.status ?? 'done')) looks.delete(id)
    // The same for the first run of a job that was started again. Commits it sent with no end after them are kept.
    await each(j => !!j.interrupted?.lost?.first, async j => {
      const first = j.interrupted!.lost!.first!
      if (firstTakes(j) && now() - first.at <= LATE_DELIVERY_MS) return
      const run = asFirstRun(j)
      const keep = !!firstTakes(j) && await lateStanding({ ...run, lost: { ...run.lost!, at: now() } }, run.worker, first.enrollment) === null
      await closeFirst(j, keep, 'had sent commits and never said how it ended').catch(e => log(`job ${j.id}: could not let go of its first run: ${e instanceof Error ? e.message : String(e)}`))
    })
    // A late end that did not come in its window never can: the kept key hash goes.
    const lostOver = (j: Job): boolean => !!j.lost && now() - j.lost.at > LATE_DELIVERY_MS
    const tailOver = (j: Job): boolean => !!j.tailKeyHash && now() - (j.endedAt ?? 0) > LATE_DELIVERY_MS
    await each(j => lostOver(j) || tailOver(j), async j => {
      const { lost: _l, tailKeyHash: _t, ...rest } = j
      await save({ ...rest, ...(j.lost && !lostOver(j) ? { lost: j.lost } : {}), ...(j.tailKeyHash && !tailOver(j) ? { tailKeyHash: j.tailKeyHash } : {}) })
    })
    // OWNER DECIDES from a reviewer of a run that lost its worker: the second run never asks for it, so the agent is told here, once.
    const everyone = await jobsNow()
    for (const h of everyone) {
      if (!h.helper || h.helper.told || !isFinal(h.status) || helperVerdict(h) !== 'owner') continue
      const parent = everyone.find(j => j.id === h.parent)
      if (parent && !ofThisRun(parent, h)) await tellHelper((await read(parent.id)) ?? parent, h)
    }
    await each(j => !isFinal(j.status) || (!!j.card && !j.card.closed) || j.notice?.state === 'due', j => settle(j, enrolled))
    // An old ended job, settled, moves to the archive (record and events; nothing is deleted).
    await each(j => isFinal(j.status) && j.endedAt !== undefined && now() - j.endedAt > ARCHIVE_AFTER_MS && !(j.card && !j.card.closed) && j.notice?.state !== 'due' && !j.bundle && !j.files && !j.earlier, async j => {
      await mkdir(archDir, { recursive: true, mode: 0o700 })
      await rename(evFile(j.id), join(archDir, `${j.id}.events.jsonl`)).catch(() => {})
      await rename(terminalFile(dir, j.id), terminalFile(archDir, j.id)).catch(() => {})
      let moved = true
      await records.write(j.id, () => rename(file(j.id), join(archDir, `${j.id}.json`)).catch(e => { moved = false; log(`job ${j.id}: could not archive: ${e instanceof Error ? e.message : String(e)}`) }))
      changed.add(j.id)
      if (moved) log(`job ${j.id}: archived (ended more than 30 days ago)`)
    })
    await releaseHeld(await jobsNow())
  }
  return svc
}
