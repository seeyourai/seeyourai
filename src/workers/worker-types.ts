// The shapes the worker's pieces pass around: what it keeps of its primary, its dependencies, the job it is handed.

import type { TailscaleParts } from '../keep-tailscale/index.ts'
import type { GroupMembers } from './job-groups.ts'
import type { KeyError } from './plan-limit.ts'
import type { CarriedVerdict } from './job-verdict.ts'
import type { Tailnet } from '../access/index.ts'
import { probeCert } from './worker-trust.ts'
import { runOllamaTags } from '../harness/index.ts'
import { type HostResolver } from './allow-hosts.ts'
import { type SetupGrant } from './setup-phase.ts'
import type { Dial } from './egress-proxy.ts'
import type { JobTokens, RunnerChoice } from './job-runner.ts'
import { type ToolResult } from './job-tools.ts'
import { type JobEvent, type JobHarness, type JobNeed, type JobPackage } from './job-store.ts'
import { findJobBrowser } from './browser-check.ts'
import { browserPreflight } from './browser-preflight.ts'
import type { SendTerminal } from './terminal-feed.ts'
import type { TakeOverOrder, TakeOverReport } from './take-over-view.ts'
import type { runCheck } from './check-phase.ts'
import type { OpenJobUnit } from './job-unit.ts'
import type { linuxCard } from './gpu-check.ts'
import type { checkSandboxRefusal } from './job-sandbox.ts'
import { type SelfCheckRun } from './worker-self-check.ts'
import { type WorkerInfo } from './worker-commands.ts'
import type { StewardLoopDeps } from './steward-loop.ts'
import { type BundleGit } from './job-bundle.ts'
import type { DiffStat } from './diff-stat.ts'
import { type GitExec } from './repo.ts'
import type { InboxFile } from './job-files.ts'
import { type OutputLeftOut } from './job-outputs.ts'
import type { MachineSample } from './local-jobs.ts'
import type { AiSetup } from '../ai-setup/view.ts'
import type { AccountSignIns, LoginDeps } from '../ai-setup/index.ts'
import type { DialTerminal, WorkerTerminal } from './worker-terminal.ts'
import type { OpenShell } from './terminal-shell.ts'
import type { StewardSession } from '../host/view.ts'
import { type JobSandboxChoice } from './job-sandbox-apparmor.ts'

export interface PrimaryFile {
  /** The primary's worker port, https, by tailnet address (never a name a resolver could move). */
  url: string
  /** `sha256-…` of the primary's certificate key, from the join link. */
  pin: string
  /** The primary's certificate, checked against the pin at join: the one certificate trusted. */
  cert: string
  token: string
  /** This worker's own Ed25519 private key (PKCS#8 PEM): every call is signed with it. */
  privateKey: string
  /** The primary machine's stable Tailscale node id: this worker takes work from it alone. */
  primaryNodeId: string
  /** This worker's name there. */
  name: string
  joinedAt: number
  /**
   * Set when the primary is signed in to ANOTHER person's Tailscale account (docs/WORKERS.md): the person here said yes to it
   * at join, and every later check accepts that one node (primaryNodeId) and nothing else of that account.
   */
  otherAccount?: { login: string }
}

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>

export interface JoinDeps {
  home: string
  tailnet: Tailnet
  fetch?: Fetch
  /** A host name to an address; default the system resolver. */
  resolve?: (host: string) => Promise<string>
  /** Fetch the primary's certificate and check it against the pin (default: a TLS connection). */
  probe?: typeof probeCert
  now?: () => number
  /**
   * The primary is signed in to another person's Tailscale account: ask the person at this computer (docs/WORKERS.md).
   * true joins, false refuses, null: there is nobody to ask (no terminal). Absent = refused, as on the setup page.
   */
  confirmOtherAccount?: (p: { primary: string; login: string; localUser: string }) => Promise<boolean | null>
  /** Said while the join waits for the owner's approval on the primary. */
  say?: (line: string) => void
  /** Wait between asking the primary again while its owner has not approved yet (tests: no wait). */
  pause?: (ms: number) => Promise<void>
  /** How long a join waits for the owner's approval before it gives up (default 15 minutes). */
  approvalWaitMs?: number
  /** This computer's user, named in the question (default: the user running this). */
  localUser?: string
}

export interface RunDeps {
  home: string
  tailnet: Tailnet
  resolve?: JoinDeps['resolve']
  fetch?: Fetch
  /** The `claude` to run (a test passes a fake script). */
  claudeBin?: string
  /** Override harness binaries (`null` = not installed, for tests). */
  bins?: Partial<Record<'claude' | 'antigravity' | 'grok' | 'codex' | 'ollama', string | null>>
  /** Override the worker's Ollama URL or model inventory probe. */
  ollama?: { url?: string; tags?: typeof runOllamaTags }
  /** Allow file:// / local repo paths (tests only; production refuses them). */
  allowLocalRepo?: boolean
  gitExec?: GitExec
  /** Git for looking through a finished instance's folder for work to keep (tests only; production runs it in the sandbox, workers/unsaved-work.ts). */
  scanGit?: BundleGit
  /** The most a job's commits may weigh (tests). */
  maxBundleBytes?: number
  /** Own limit for each clone or fetch of a job's repo (default 15 min). */
  checkoutTimeoutMs?: number
  /** The environment the worker was started with; a job gets only the allowlist of it (workers/job-command). */
  env: Record<string, string | undefined>
  /** The user's home, for the places a job may not read. */
  userHome: string
  /** Tests substitute discovery and the sandbox probe without starting a browser or Claude Code. */
  findBrowser?: typeof findJobBrowser
  /** Tests: look up a program on PATH, and the platform it is on (the Linux sandbox tools check). */
  which?: (name: string, o?: { PATH?: string }) => string | null
  platform?: NodeJS.Platform
  /** Tests: which bwrap Claude Code gets on Linux (default: the real check, docs/WORKERS.md#linux-ubuntus-user-namespace-restriction). */
  jobSandbox?: () => Promise<JobSandboxChoice>
  browserPreflight?: typeof browserPreflight
  /** Tests: a stand-in for running a check. */
  runCheck?: typeof runCheck
  /** Tests: the systemd unit a job's program runs in (Linux). */
  jobUnit?: OpenJobUnit
  /** Tests: does the sandbox of a check work here, and which graphics card is there (Linux)? */
  checkRefusal?: typeof checkSandboxRefusal
  checkCard?: typeof linuxCard
  /** Bots' folders on this computer: a job may not read them, and cleanup never touches them. */
  botDirs: string[]
  /** Where this job's folder goes (default `<home>/jobs`); the runner for this computer's own jobs gives each slot its own root. */
  jobsRoot?: string
  /** Tests: where the temp folders of jobs' commands go instead of /tmp (job-tmp.ts). */
  tmpBase?: string
  /** How hosts a job is allowed to reach are resolved before it starts (tests give their own). */
  resolveHost?: HostResolver
  /** How the setup step's proxy connects to an address it checked (tests point it at a local stand-in). */
  setupDial?: Dial
  /** The shared places setup may not read beyond the job's own list (default: setupDenyExtras). A test whose folders live in the shared temp folder leaves those out, to see the rest of the list at work. */
  setupDenyExtras?: (userHome: string) => Promise<string[]>
  /** The setup step's time limit: call `fn` once after `ms`; returns how to cancel. Tests fire it by hand. */
  setupTimer?: (ms: number, fn: () => void) => () => void
  /** More places the job may not read (the local runner: the job store and the other slots' folders). */
  extraPrivate?: string[]
  /** Only these harnesses may run (the local runner: claude and ollama); any other fails the job. */
  onlyHarnesses?: readonly string[]
  now?: () => number
  /** Tests: this machine's memory and CPU, for the room check. */
  machine?: () => Promise<MachineSample | null>
  /** How long ago the last key or mouse input was on this computer, in ms, or null when it cannot be told (person-here.ts lastInputAgo). Absent = never told: nobody is there. */
  lastInput?: () => Promise<number | null>
  /** Since when a person has been using this computer, for the info report (worker-agent.ts gives it). */
  inUseSince?: () => number | null
  /** Call `fn` every so often (default every 10 s); returns how to stop. A test calls it by hand. */
  beat?: (fn: () => void) => () => void
  /** The same, for the setup before the run starts (its own, so a test driving the run's beat is not caught by it). */
  setupBeat?: (fn: () => void) => () => void
  /** Tests: who is in a process group, for what an earlier run of the worker left (workers/job-groups.ts; default ps and lsof). */
  groupMembers?: GroupMembers
  /** Wait before asking again after the primary could not be reached. */
  pause?: (ms: number) => Promise<void>
  log?: (line: string) => void
  /** Told as a job moves along (tests wait on it instead of a clock). */
  onState?: (s: { job: string; /** setup-started: the repo's setup step was spawned (its pid is its process group). */ state: 'setup-started' | 'started' | 'reported' | 'killed' | 'finished' | 'cleaned'; pid?: number; detail?: string; /** A live instance, not the machine's one job. */ instance?: boolean }) => void
  /** Told each time the primary answers a poll (it is reachable and accepts this worker). */
  onConnected?: () => void
  /**
   * Told how the job loop is doing: Tailscale asked who the primary is (before each poll), a poll sent, answered (any reply at all) or failed (no reply), and
   * a claimed job begun and ended. The worker service watches it to tell a live loop from a stuck one.
   */
  onJobLoop?: (e: 'identity' | 'sent' | 'answered' | 'failed' | 'job-start' | 'job-end' | 'instance-start' | 'instance-end' | 'held') => void
  /**
   * A signal that fires once a poll has gone unanswered for `ms` (default AbortSignal.timeout). A
   * connection can die without a word (this computer slept, the network moved, the primary
   * restarted for an update): the long poll would then wait forever. Tests fire it by hand.
   */
  pollDeadline?: (ms: number) => AbortSignal
  /** The same, for asking Tailscale who the primary is (IDENTITY_DEADLINE_MS): a lookup that hangs is taken as 'cannot say right now'. Tests fire it by hand. */
  identityDeadline?: (ms: number) => AbortSignal
  /** Stop after this many jobs (tests). */
  maxJobs?: number
  signal?: AbortSignal
  /** Asked when `signal` ended the job: true = the dashboard is stopping, so nothing is reported and its folder stays as it is for the next start (local-jobs-service.ts). */
  leave?: () => boolean
  /** Asked when `signal` ended the job: did this computer leave its primary (`worker leave`)? Its job is then not started again. */
  leftPrimary?: () => Promise<boolean>
  /** The jobs root whose `.kept` holds this job's earlier folder: an interrupted job that goes on finds it in its new one (workspace.ts takeBefore). */
  before?: string
  /** Long-poll seconds (default 25; tests 0). */
  waitS?: number
  /** How long an instance may hear nothing from the primary before it ends itself (tests shorten it). */
  instanceLostMs?: number
  /** This computer's Steward, for the primary's owner to talk to (steward-loop.ts). Absent = it is not asked. */
  steward?: StewardLoopDeps
  /** The owner's terminal on this worker, while the loop runs (worker-agent.ts makes it). */
  terminal?: WorkerTerminal
  /** Told of that terminal when the loop starts, and null when it is over: the service shows and ends it (worker-service.ts). */
  onTerminal?: (t: WorkerTerminal | null) => void
  /** Tests: another shell and connection for it, and its clock. */
  terminalParts?: { shell?: OpenShell; attach?: (s: StewardSession) => OpenShell; dial?: DialTerminal; every?: (fn: () => void) => () => void }
  /** The Claude sign-ins the owner does here from the primary, while the loop runs (worker-agent.ts makes it). */
  signIn?: AccountSignIns
  /** Tests: a made-up Claude Code for them (a test run has none by itself). */
  signInParts?: LoginDeps & { waitMs?: number }
  /** Management command handlers (executed outside the job sandbox). */
  manage?: WorkerManageDeps
  /** Call `fn` every so often to serve the job's tool calls (default every 200 ms); returns how to stop. A test calls it by hand. */
  bridgeEvery?: (fn: () => void) => () => void
  /** The argv that starts `seeyourai internal job-tools` (default: this seeyourai); `null` = give jobs no tool server (tests). */
  toolServer?: readonly string[] | null
  /** The argv that starts an Agent SDK job (default: this seeyourai; its `internal job-sdk` follows). Tests give a stand-in. */
  jobSdk?: readonly string[]
  /** The API key for an Agent SDK job, found on this computer (default: workers/job-key.ts); null = none. Tests give a fake. */
  /** Tests: this computer's 10-minute equivalent-cost buckets (default: read from its own Claude Code transcripts). */
  costBuckets?: () => Promise<Record<string, number>>
  /** Tests: how this worker repeats its info report (cost buckets and meter samples) while it runs; default every 10 minutes. */
  reportEvery?: (fn: () => void) => () => void
  /** Tests: what a Claude Code job on this computer is paid with (default: read from the worker's own settings). */
  authKind?: () => Promise<'plan' | 'api-key' | undefined>
  apiKey?: (agent: string | undefined) => Promise<{ key: string; from: string; workspaceId?: string } | null>
  /**
   * Check a real job works on this release before claiming any (workers/worker-self-check.ts). Off unless
   * given (the worker service gives `{}`); a test gives `run`, so no real Claude Code is started.
   */
  selfCheck?: { run?: SelfCheckRun }
  /** The main computer this worker takes work from: an agent's own key is used only if the agent allows jobs from it (BOT_JOBS_FROM). */
  primaryNodeId?: string
  /** The jobs are this computer's own (local-jobs.ts): its agents' keys are theirs to use here. */
  localJobs?: boolean
  /** A job's end was kept to send later (workers/late-delivery.ts): the worker's delivery loop tries it now. */
  lateKept?: () => void
  /** lateEnrollment() of the primary this job came from: a kept end is for it alone. Without it nothing is kept. */
  lateEnrollment?: string
}

export interface WorkerManageDeps {
  version?: string
  botsDir?: string
  harnessDir?: string
  hasSession?: (session: string) => Promise<boolean>
  port?: number
  selfRun?: readonly string[]
  collectInfo?: () => Promise<WorkerInfo>
  /** Tests: a made-up Tailscale (a test run has none by itself). */
  tailscale?: TailscaleParts
  readAiSetup?: () => Promise<AiSetup>
  runUpdate?: (version?: string) => Promise<{ ok: true; oldVersion: string; newVersion: string; updated: boolean; summary?: string } | { ok: false; error: string }>
  restartService?: () => Promise<{ ok: true; summary?: string } | { ok: false; error: string }>
  controlAgent?: (agent: string, action: 'start' | 'stop') => Promise<{ ok: true; did: string[] } | { ok: false; error: string }>
}

export type RunOutcome = { stopped: 'revoked' | 'signal' | 'done' } | { error: string }

/**
 * How a running job talks to the computer that owns it: events out (which is also the heartbeat),
 * and the end. A worker does it over its pinned HTTPS; this computer's own runner (local-jobs.ts)
 * calls the job service directly. The sandbox that runs the job is the same either way.
 */
export interface JobLink {
  /** `cancel`: told to stop; `revoked`: the worker is no longer accepted; `gone`: the job is not there (or not this runner's) any more. */
  report(batch: { seq: number; events: JobEvent[]; /** How a take over stands here (workers/take-over.ts). */ takeOver?: TakeOverReport }): Promise<{ cancel: boolean; /** The cancel is the job's own time limit. */ timedOut?: true; /** The owner has taken the job over: what they want of it. */ takeOver?: TakeOverOrder; /** The owner asked to end this one running command (its tool call's id), at that time. */ stopCommand?: { id: string; at: number } } | 'revoked' | 'gone'>
  /** A batch of what the job's terminal shows (workers/terminal-feed.ts), apart from its events; only used when the job came with `terminal`. */
  terminal?: SendTerminal
  finish(body: { status: string; result: string; resultCut?: true; /** job-verdict.ts */ rawVerdict?: CarriedVerdict; billing?: 'plan' | 'api-key'; /** The name of the Claude account it ran on (ai-setup/claude-accounts.ts), when that computer has more than one. */ claudeAccount?: string; /** Its id. */ claudeAccountId?: string; reason?: string; commitsLost?: string; diffStat?: DiffStat; filesLeft?: OutputLeftOut[]; /** `--with-main`: why main is not in the job's branch (main-note.ts). */ mainNote?: string; exitCode: number | null; costUsd?: number; tokens?: JobTokens; modelUsed?: string; limitHit?: 'budget' | 'turns'; /** The AI plan it ran on hit a limit (plan-limit.ts), and when it is back, when the tool said so. */ planLimit?: { resetsAt?: number }; /** The error of the API that its run on the key it came with ended on, and whether that key got it any real answer (plan-limit.ts). */ keyError?: KeyError; keyAnswered?: true; /** The sign-in it ran on was refused (plan-limit.ts). Apart from `planLimit`: a primary that does not know it ends the job as before. */ signInRefused?: true; /** This computer got no connection to the host of the job's repo, so no agent started (repo.ts HostUnreachable). */ unreachable?: true }): Promise<void>
  /** The job's agent package, fetched with the job's key; null when the primary has none for it. Only asked when the job names one. */
  fetchPackage?(): Promise<Buffer | null>
  /** A repo job's commits (a git bundle file, workers/job-bundle.ts) sent before the end; the primary checks them and keeps them with the job. */
  sendBundle?(b: { file: string; commits: number; /** The last commit is the unfinished one: these take the place of the job's own, sent before. */ unfinished?: true; /** The most time it may take. */ ms?: number }): Promise<{ ok: true } | { ok: false; error: string; /** Not refused: the primary could not take them now. */ retry?: true }>
  /** The commits a running job has so far, sent before a call that needs them (workers/job-helper.ts): `base` is the commit it was given. */
  sendPack?(b: { file: string; commits: number; base: string; /** `base` is a merge commit only this job has: the branch's own commit it was made on. */ from?: string }): Promise<{ ok: true } | { ok: false; error: string; status?: number }>
  /** The commits it starts on, fetched with its own key; null when there are none. Only asked when the job has `start`. */
  fetchStart?(): Promise<Buffer | null>
  /** One file the job brings back (workers/job-outputs.ts), sent before the end; the primary checks it again and keeps it with the job. */
  sendFile?(f: { name: string; data: Buffer }): Promise<{ ok: true } | { ok: false; error: string }>
  /** One call of the job's tool server (workers/job-tools.ts), sent to the primary with the job's key. */
  tool?(call: unknown): Promise<ToolResult>
  /** A live instance's inbox: messages after number `after` (waiting up to `waitS`), or `ended` when the primary says the job is over (`timedOut`: by its time limit). An instance has one, and a job that takes `job say`. */
  inbox?(after: number, waitS: number, signal?: AbortSignal, turnDone?: boolean): Promise<{ messages: { n: number; text: string; files?: InboxFile[] }[]; ended: boolean; timedOut?: true } | 'revoked' | 'gone'>
}

/** A key with the workspace it needs, if any. */
export interface SentKey { key: string; workspaceId?: string }

export interface WorkerJobPayload {
  id: string
  prompt: string
  timeoutSec: number
  jobKey: string
  repo?: string
  ref?: string
  /** `job run --with-main`: the default branch is merged into `ref` before anything of the job runs (workers/repo.ts). */
  withMain?: true
  /** Hosts the job's sandbox may reach; none when absent. */
  allowHosts?: string[]
  /** The owner's `job run --web`: the job has web search (WEB_TOOLS), a Claude Code job only. */
  web?: boolean
  needs?: JobNeed[]
  /** A repo job: whether the computer that queued it trusts the repo to run a setup step, and with what (workers/setup-phase.ts). */
  setup?: SetupGrant
  /** The primary says the owner marked this computer trusted (workers/trusted-computers.ts): the agent gets normal network. Never decided here. */
  trustedComputer?: true
  harness?: JobHarness
  model?: string
  /** The runner the card or agent chose; absent = Claude Code (`claude -p`). */
  runner?: RunnerChoice
  /** An Agent SDK job's caps (spend and turns); the worker clamps them and falls back to the defaults. */
  maxBudgetUsd?: number
  maxTurns?: number
  /** The API key the main computer sends for this one run, out of the owner's list; taken out of here as soon as the job starts. 'unreadable': one came that cannot be used. */
  apiKey?: SentKey | 'unreadable'
  /** The agent the job is for (its key is looked up by this name, on this computer only). */
  agent?: string
  /** The agent package the job comes with: its hash is checked on arrival. */
  package?: Pick<JobPackage, 'sha256' | 'files' | 'bytes'>
  /** A live instance of the agent (not a job): run apart from the one job at a time, with stdin kept open and no timeout. */
  instance?: string
  /** An ordinary Claude Code job whose inbox the primary will fill (`job say`): its input stays open, and its end closes it. */
  steerable?: boolean
  /** The primary keeps files the job brings back (workers/job-outputs.ts): make the folder, tell the job, send them at the end. Absent (an older primary) = none. */
  files?: true
  /** Put the checkout at `commit`, from the bundle of job `parent`, before it starts: a helper (workers/job-helper.ts), or, with `base`, a job that goes on from `parent` (workers/job-pick-up.ts) and is counted from there (`from`: `base` is a merge made on it). */
  start?: { parent: string; commit: string; base?: string; from?: string }
  /** The primary keeps what the job's terminal shows (workers/terminal-feed.ts). Absent (an older primary) = it is not sent. */
  terminal?: true
  /** The owner may take this job over from the primary: keep its session (workers/job-session.ts). Absent (an older primary) = nothing is kept. */
  takeOver?: true
  /** The primary takes this job's end late, after a lost connection (workers/late-delivery.ts). Absent (an older primary) = an end that cannot be sent is lost, as before. */
  late?: true
  /** The primary knows an unfinished commit (workers/job-unfinished.ts) and marks it. Absent (an older primary) = none is sent: it would look like any other. */
  unfinished?: true
  /** This worker lost the job, and it starts here again: when the folder it kept of that run is there (workspace.ts takeBefore), the task is this text in place of `prompt`. Absent (an older primary, another computer, changed trust) = nothing is handed over. */
  before?: { prompt: string }
}
