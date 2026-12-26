// What the job routes share: their options, the owner and caller checks, and the reads each side uses (job-routes.ts picks the side).

import type { KeyComputer } from '../api-keys/index.ts'
import { accountStandings, usesNextAccount, withoutAccounts } from '../ai-setup/index.ts'
import { type AccountStanding, backWords } from '../ai-setup/view.ts'
import { readFile } from 'node:fs/promises'
import { computerKeyFile } from './job-key.ts'
import { accountsKnown } from './job-payer.ts'
import { starterOf } from './job-lines.ts'
import { authDir, fromThisComputer, type NodeIdentifier, ownerSessionRefusal, requireFullScope, requireOwner, type RouteCtx, type Tailnet, terminalRefusalResponse, accessAt } from '../access/index.ts'
import type { GhRunner } from '../board/index.ts'
import { buildAgentPackage } from '../link/agent-package.ts'
import { loadGlobalConfig } from '../lib/core/global-config.ts'
import type { AiSetup } from '../ai-setup/view.ts'
import type { JobService } from './job-files.ts'
import type { WaitState } from './job-wait-words.ts'
import { usageWords } from './worker-commands.ts'
import { heldInUse } from './in-use.ts'
import { workerHasRoom, workerHoldWords } from './worker-list.ts'
import { planHolds, takesSlot, withRunRecord, type Job, waitingMovable } from './job-store.ts'
import { hostname } from 'node:os'
import type { WorkerCommandService } from './worker-commands.ts'
import type { BusyHistory } from './busy-history.ts'
import type { TerminalRelay } from './terminal-relay.ts'
import type { TerminalOpen } from './terminal-rules.ts'
import type { TerminalSwitch } from './terminal-switch.ts'
import type { WorkerStewards } from './steward-hub.ts'
import type { InstanceCallerDeps } from './job-caller.ts'
import type { SlotsAskDeps } from './slots-ask.ts'
import { LOCAL_WORKER } from './local-jobs.ts'
import { isCloudWorker, switchedOffMovableWords, switchedOffWords } from '../lib/core/local-worker.ts'
import { type CloudFetch, type CloudVoice, cloudLabelsOf, cloudWaitState, loadCloudAccounts, withCloudWaits } from './cloud/index.ts'
import { viewOf } from './take-over-record.ts'
import type { TakeOverView } from './take-over-view.ts'
import type { LocalJobRunner } from './local-jobs-service.ts'
import { loadWorkers, workerCapacity } from './worker-tokens.ts'
import { switchedOffNow } from './switched-off.ts'
import { updateWaitWords, workerUpdateOf } from './worker-updating.ts'
import type { WorkerUpdate } from './placement.ts'
import type { WorkerEndpoint } from './worker-invite.ts'
import type { BrainChangeOpts } from '../brain-care/index.ts'
import { homeOf } from '../commands/route-kit.ts'

export interface WorkerServiceStatus {
  joined: { name: string; url: string } | null
  paused: boolean
  running: boolean
  currentJob: string | null
  /** Every job running now, when the worker runs several. Absent from an older worker. */
  currentJobs?: string[]
  /** Live instances running on this worker (apart from its jobs). */
  instances?: number
  lastError: string | null
  /** The last run ended in an error (lastError) and the loop tries again at this time (ms). */
  retryAt?: number
  /** When the primary last answered a job poll (ms); null = not yet in this run of the dashboard. Absent from an older worker. */
  lastPollAt?: number | null
  /** The owner's terminal on this computer: its own switch, and since when one is open. Absent from an older dashboard. */
  terminal?: { setting: TerminalSwitch; since: number | null } & TerminalOpen
  /** Set while the service runs but its job loop has heard nothing from the primary for minutes, outside a job: it is not taking jobs. */
  stuck?: string
}

export interface WorkerServiceControl {
  status: () => Promise<WorkerServiceStatus>
  start: () => Promise<{ ok: true } | { ok: false; error: string }>
  stop: () => Promise<void>
  /** End the terminal the primary's owner has open here. False when none was open. */
  endTerminal?: () => Promise<boolean>
  /** Join the primary a join link names, then start taking work from it. */
  join?: (link: string) => Promise<{ ok: true; name: string; url: string } | { ok: false; error: string }>
}

export interface JobRouteOpts {
  botsDir?: string
  seeyouraiHome?: string
  jobs: JobService
  /** Which machine a tailnet address is (access/host-credential), for enrolment. */
  identify: NodeIdentifier
  /**
   * The same, but also answering a machine on ANOTHER person's Tailscale account in this tailnet (host-credential.ts
   * otherAccountPeer), for enrolment only: such a join waits for the owner's approval (workers/worker-approvals.ts).
   * Absent: such a computer is refused as before.
   */
  identifyOtherAccount?: NodeIdentifier
  /** Is that computer hidden here (remote-services.ts)? Then its calls are refused. */
  hidden?: (ref: { name?: string; ip?: string }) => { name: string } | undefined
  workerService?: WorkerServiceControl
  /** This computer's own AI tools and their meters (ai-setup/local.ts); absent = no meter known, nothing greyed out. */
  readAiSetup?: () => Promise<AiSetup>
  /** This computer's own job runner (workers/local-jobs-service.ts); absent = not available here. */
  localJobs?: LocalJobRunner
  workerCommands?: WorkerCommandService
  /** How busy each computer is and has been (busy-history.ts); absent = not kept here. */
  busy?: BusyHistory
  /** The owner's terminals on the workers (terminal-relay.ts); absent = not available here. */
  terminals?: TerminalRelay
  /** The workers' Stewards the owner talks to from here (steward-hub.ts); absent = not available here. */
  stewards?: WorkerStewards
  /** Tell the owner (the operator channel of this computer's agents); false = no channel. Tests give a fake. */
  ownerAlert?: (message: string) => Promise<boolean>
  /** Where workers reach this computer and the certificate pin, for a join link; absent = no worker port here. */
  workerEndpoint?: WorkerEndpoint
  /** How a repo of a Claude cloud account is asked about at GitHub (cloud/routes.ts); tests pass fakes. */
  cloud?: { fetch?: CloudFetch; githubToken?: () => Promise<string | null>; signInEmails?: () => Promise<string[]>; /** Writes into a session. */ voice?: CloudVoice }
  /** Tailscale, for the names Add worker suggests; tests pass a fake. */
  tailnet?: Tailnet
  /** Does the tailnet list this machine online, as computer discovery last read it (computers/services.ts)? Undefined = not known. */
  tailnetOnline?: (nodeId: string) => boolean | undefined
  log?: (line: string) => void
  now?: () => number
  /** Is this request made from inside a job (workers/job-caller.ts)? Tests pass a fake. */
  fromJob?: (req: Request) => Promise<boolean>
  /** Process and pane lookups for tracing a clone caller. */
  instanceCaller?: InstanceCallerDeps
  /** Is this request made from inside an instance (workers/job-caller.ts)? Tests pass a fake; the jobs guard prefers instanceCaller, which also names the clone. */
  fromInstance?: (req: Request) => Promise<boolean>
  /** How the caller and the owner's words are looked up for an agent's change to jobs at once (slots-ask.ts); tests pass fakes. */
  slotsAsk?: SlotsAskDeps
  /** git for the change queue's stale check; tests pass a fake. */
  brainGit?: BrainChangeOpts['brainGit']
  /** Does this computer have a usable browser (workers/browser-check.ts)? Tests pass a fake; absent = look. */
  localBrowser?: () => Promise<boolean>
  /** The same for a graphics device (workers/gpu-check.ts). */
  localGpu?: () => Promise<boolean>
  /** This computer's operating system, for placing a job with a setup step (default: the real one; tests pass another). */
  localPlatform?: () => string
  /** This computer's release version, to leave out workers behind it; tests pass a fake. Absent = read the build. */
  localVersion?: () => string | null
  /** This computer's clones (instances/instances.ts): `job say` on a clone job types into its pane, as the dashboard thread does. */
  instances?: { say(id: string, from: string, text: string, files?: undefined, o?: { typed?: boolean }): Promise<boolean> }
  /** Asks GitHub whether a finished job's pull request was merged (job-pick-up-start.ts); tests pass a fake. */
  gh?: GhRunner
  /** Builds the agent package for a job start. Tests can pause the build. */
  buildPackage?: typeof buildAgentPackage
}

/** The longest a long poll is held, in seconds. */
export const MAX_WAIT_S = 25

export const waitOf = (url: URL) => Math.max(0, Math.min(MAX_WAIT_S, Number(url.searchParams.get('wait')) || 0)) * 1000

/** A job as this computer's own callers see it (no key hash). */
export function jobView(j: Job): Omit<Job, 'jobKeyHash' | 'setupRun' | 'setupAllowed' | 'lost' | 'claimedBy' | 'tailKeyHash' | 'takeOver' | 'apiKey' | 'mayKey'> & { /** The API key that paid for it: its name only. */ apiKey?: { name: string }; /** Nobody chose how it is paid, so it may wait for an account or one of the owner's API keys. */ mayKey?: true; takeOver?: TakeOverView; setup?: 'owner command'; lost?: { at: number } } {
  // The owner's setup command goes to the worker only: whoever reads the job (agents too) sees that there is one, not its text.
  // A lost job's kept key hash and enrollment stay here too: readers see only when it was lost.
  // Nor the owner's words to a job they have taken over: readers see how it stands.
  const { jobKeyHash: _k, setupRun, setupAllowed: _s, lost, claimedBy: _c, tailKeyHash: _t, takeOver, interrupted, apiKey, mayKey, ...rest } = withRunRecord(j)
  const { enrollment: _e, by: _b, first: _f, ...lostRun } = interrupted?.lost ?? {}
  const { enrollment: _n, ...limitRun } = interrupted?.limit ?? {}
  return { ...rest, ...(apiKey ? { apiKey: { name: apiKey.name } } : {}), ...(mayKey ? { mayKey: true as const } : {}), ...(interrupted ? { interrupted: { ...interrupted, ...(interrupted.lost ? { lost: lostRun as typeof interrupted.lost } : {}), ...(interrupted.limit ? { limit: limitRun as typeof interrupted.limit } : {}) } } : {}), ...(takeOver ? { takeOver: viewOf(takeOver) } : {}), ...(setupRun ? { setup: 'owner command' as const } : {}), ...(lost ? { lost: { at: lost.at } } : {}) }
}

/**
 * A queued job waits for its worker to ask for work. When that worker is not connected, say so on
 * the job (and when it was last seen), so the run row explains why nothing happens: it runs once
 * the worker is back. This computer's own runner is never away. A connected worker with free slots
 * that does not ask (Auto: its memory or load is over the owner's share) says that, never "behind" a job. One whose update is
 * on its way takes no job before it (worker-updating.ts): the job says so.
 */
export async function withWorkerAway<T extends ReturnType<typeof jobView>>(jobs: T[], o: Pick<JobRouteOpts, 'workerCommands' | 'seeyouraiHome' | 'localJobs' | 'jobs' | 'now' | 'localVersion'>): Promise<(T & { workerAway?: { lastSeen: number | null }; waiting?: string; updating?: string; waitsFor?: string; switchedOff?: true })[]> {
  // One that waits for a plan (job-limit.ts) says that, not that its computer is away or has not asked.
  const nowMs = (o.now ?? Date.now)()
  const waits = (j: T) => j.status === 'queued' && !planHolds(j as unknown as Job, j.worker, nowMs)
  // Switched off comes before every other reason, on every kind of computer.
  const off = jobs.some(j => j.status === 'queued') ? await switchedOffNow(homeOf(o), authDir(homeOf(o))) : new Set<string>()
  if (off.size) jobs = jobs.map(j => (j.status === 'queued' && off.has(j.worker)
    ? { ...j, switchedOff: true as const, waitsFor: !j.instance && !j.helper && waitingMovable(j as unknown as Job, j.worker) === null ? switchedOffMovableWords(j.worker) : switchedOffWords(j.worker) }
    : j))
  // One that no account and no API key can pay for yet: why, and when the first of them is back.
  if (jobs.some(j => j.status === 'queued' && j.mayKey && !off.has(j.worker))) {
    jobs = await Promise.all(jobs.map(async j => {
      const w = j.status === 'queued' && j.mayKey && !off.has(j.worker) ? await o.jobs.payerWait?.(j.id).catch(() => null) : null
      return w ? { ...j, waitsFor: `${w.why}. ${w.until === null ? 'It starts when one of them has something left' : `It starts when the first is back, ${backWords(w.until)}`}` } : j
    }))
  }
  const elsewise = (j: T) => waits(j) && !off.has(j.worker)
  // A job waiting on this computer says why it has not started (Auto: no room yet).
  if (o.localJobs && jobs.some(j => elsewise(j) && j.worker === LOCAL_WORKER)) {
    const why = (await o.localJobs.status().catch(() => null))?.waiting
    if (why) jobs = jobs.map(j => (elsewise(j) && j.worker === LOCAL_WORKER ? { ...j, waiting: why } : j))
  }
  // One for a Claude cloud account says which of its limits it waits for.
  if (jobs.some(j => elsewise(j) && isCloudWorker(j.worker))) {
    jobs = await withCloudWaits({ home: homeOf(o), authFolder: authDir(homeOf(o)) }, jobs, async w => (await o.jobs.list({ worker: w })).filter(takesSlot).length, nowMs)
  }
  const queued = new Set(jobs.filter(j => elsewise(j) && j.worker !== LOCAL_WORKER && !isCloudWorker(j.worker)).map(j => j.worker))
  if (!queued.size || !o.workerCommands) return jobs
  const enrolled = (await loadWorkers(authDir(homeOf(o)))).workers
  const away = new Map<string, { lastSeen: number | null }>()
  const held = new Map<string, string>()
  const updates = new Map<string, WorkerUpdate>()
  for (const name of queued) {
    const w = enrolled.find(x => x.name === name)
    if (!w) continue
    const st = await o.workerCommands.cachedInfo(name, w.tokenHash)
    const update = await workerUpdateOf(o, w, st)
    if (update) updates.set(name, update)
    if (!st.connected) { away.set(name, { lastSeen: st.lastSeen }); continue }
    // Job slots only, as claimNext counts them: live instances and clones have their own limits.
    const busy = (await o.jobs.list({ worker: name })).filter(takesSlot).length
    const why = workerHoldWords({ worker: name, busy, capacity: workerCapacity(w), info: st.info, now: (o.now ?? Date.now)() })
    if (why) held.set(name, why)
  }
  return jobs.map(j => (!elsewise(j) ? j : updates.has(j.worker) && !j.instance && !j.helper ? { ...j, updating: updateWaitWords(j as unknown as Job, updates.get(j.worker)!) } : away.has(j.worker) ? { ...j, workerAway: away.get(j.worker)! } : held.has(j.worker) ? { ...j, waiting: held.get(j.worker)! } : j))
}

/** What `job list` says a queued job waits for, when it says more than that the computer is away or busy with others. */
export async function listWaitWords(o: Parameters<typeof withWorkerAway>[1], job: Job): Promise<string | null> {
  const [v] = await withWorkerAway([jobView(job)], o)
  return v?.waiting ?? v?.updating ?? v?.waitsFor ?? null
}

/** The Claude accounts of a computer as far as this one knows (job-files.ts bindKeys). It never calls the job service, which asks this. */
export async function accountsOn(o: Pick<JobRouteOpts, 'seeyouraiHome' | 'workerCommands' | 'readAiSetup' | 'now'>, computer: string): Promise<{ list: readonly AccountStanding[]; next: boolean } | null> {
  const now = (o.now ?? Date.now)()
  if (computer === LOCAL_WORKER) {
    const setup = await o.readAiSetup?.().catch(() => null)
    return accountsKnown({ list: accountStandings(homeOf(o), now), next: usesNextAccount(homeOf(o)), setup: setup ? withoutAccounts(setup) : null }, now)
  }
  const w = (await loadWorkers(authDir(homeOf(o)))).workers.find(x => x.name === computer)
  const info = w && (await o.workerCommands?.cachedInfo(w.name, w.tokenHash))?.info
  return info ? accountsKnown({ ...(info.claudeAccounts && info.claudeNext !== undefined ? { list: info.claudeAccounts, next: info.claudeNext } : {}), setup: info.aiSetup ?? null }, now) : null
}

/** The computers the owner may give an API key to, for their page (src/api-keys). */
export async function keyComputers(o: Pick<JobRouteOpts, 'seeyouraiHome' | 'workerCommands' | 'jobs' | 'hidden'>): Promise<KeyComputer[]> {
  const home = homeOf(o)
  const here = await readFile(computerKeyFile(home)).then(() => true, () => false)
  const out: KeyComputer[] = [{ id: LOCAL_WORKER, name: LOCAL_WORKER, here: true, ...(here ? { ownKey: true as const } : {}) }]
  for (const w of (await loadWorkers(authDir(home))).workers) {
    if (o.hidden?.({ name: w.name })) continue
    const seen = await o.workerCommands?.cachedInfo(w.name, w.tokenHash)
    out.push({ id: w.tokenHash, name: w.name, ...(seen?.info?.jobsApiKey ? { ownKey: true as const } : {}), ...(seen?.connected && !o.jobs.takesKeys?.(w.name) ? { old: true as const } : {}) })
  }
  return out
}

/** Why a queued job has not started on that computer, for its words (job-wait-words.ts). `busy`: the jobs that hold a place on it now, as the job service counts them. It never calls that service, which asks this. */
export async function waitStateOf(o: Pick<JobRouteOpts, 'seeyouraiHome' | 'workerCommands' | 'localJobs' | 'now'>, computer: string, busy: number, repo?: string): Promise<WaitState | null> {
  if ((await switchedOffNow(homeOf(o), authDir(homeOf(o)))).has(computer)) return { is: 'off' }
  if (isCloudWorker(computer)) return cloudWaitState({ home: homeOf(o), authFolder: authDir(homeOf(o)) }, computer, repo, busy, (o.now ?? Date.now)())
  if (computer === LOCAL_WORKER) {
    const st = await o.localJobs?.status().catch(() => null)
    if (!st) return null
    return st.running.length >= st.maxAtOnce ? { is: 'full', running: st.running.length } : st.room === 0 || (st.room === null && st.running.length > 0) ? { is: 'busy', usage: null } : { is: 'free' }
  }
  const w = (await loadWorkers(authDir(homeOf(o)))).workers.find(x => x.name === computer)
  const seen = w && await o.workerCommands?.cachedInfo(w.name, w.tokenHash)
  if (!w || !seen) return null
  if (!seen.connected) return { is: 'away', lastSeen: seen.lastSeen }
  const capacity = workerCapacity(w)
  const held = heldInUse(capacity, seen.info)
  if (held !== null && busy >= held) return { is: 'in-use', most: held }
  if (busy >= capacity.cap) return { is: 'full', running: busy }
  return workerHasRoom({ busy, capacity, info: seen.info }) ? { is: 'free' } : { is: 'busy', usage: usageWords(seen.info) }
}

/** What the owner calls their Claude cloud accounts, for a page that names a job's computer (lib/core/local-worker.ts computerLabel); nothing without one. */
export async function cloudLabelsPart(o: Pick<JobRouteOpts, 'seeyouraiHome'>): Promise<{ cloudLabels?: Record<string, string> }> {
  const accounts = await loadCloudAccounts(authDir(homeOf(o)))
  return accounts?.length ? { cloudLabels: cloudLabelsOf(accounts) } : {}
}

export async function body(req: Request): Promise<Record<string, unknown> | null> {
  const b = await req.json().catch(() => null)
  return b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : null
}

/**
 * Who may steer, answer or cancel a job: the owner's signed-in session, or the agent that started it (`bot`, self-declared like
 * brain changes: it stops the wrong agent acting, not a hostile program on this computer) calling from this computer. Nobody else.
 * A job nobody's agent started (the owner's own, from the terminal) is cancelled by a call that names no agent: an agent's CLI always names itself.
 */
export function dashboardHand(ctx: RouteCtx): boolean {
  return ctx.via === 'session' || ctx.via === 'perimeter'
}

/**
 * Who may steer, answer or cancel a job: the owner's signed-in session; the dashboard's other hands (a signed-in device, or the network with
 * sign-in off), which name no agent and are recorded as what they are, not as the owner; or the agent that STARTED it (`bot`, self-declared like
 * brain changes: it stops the wrong agent acting, not a hostile program on this computer) calling from this computer. The brain a job carries
 * (`--bot`) is not who started it. `needsFull`: saying and answering take a Full device or better; cancelling may be done by any signed-in one.
 */
export function steerer(ctx: RouteCtx, job: Job, b: Record<string, unknown> | null, needsFull = false, o: { /** With sign-in off, a caller that names an agent is held to that agent's reach. */ namedIsAgent?: boolean } = {}): { ok: true; by: string; owner: boolean; agent?: true } | { ok: false; error: string; status?: number } {
  const owner = ownerSessionRefusal(ctx) === null
  if (owner) return { ok: true, by: 'the owner', owner: true }
  if (dashboardHand(ctx) && !(o.namedIsAgent && ctx.via === 'perimeter' && b?.bot !== undefined)) {
    if (needsFull && requireFullScope(ctx)) return { ok: false, error: 'this device may look and cancel, but not talk to a job: it needs Full access to do that' }
    return { ok: true, by: ctx.via === 'session' ? 'a signed-in device' : 'the network (sign-in is off)', owner: false }
  }
  const named = typeof b?.bot === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(b.bot) ? b.bot : ''
  // The starter, not the brain it carries (a job from before this was kept has only `agent`).
  const starter = starterOf(job)
  if (starter) {
    if (named === starter && fromThisComputer(ctx)) return { ok: true, by: named, owner: false, agent: true }
    return { ok: false, error: `only the agent that started ${job.id} (${starter}) or the owner may steer, answer or cancel it` }
  }
  return { ok: false, error: `${job.id} was started by the owner: only the owner (signed in) may steer, answer or cancel it` }
}

/**
 * The owner's hand AND the Terminal: a job on this computer is a shell here, so it follows the
 * Terminal switch of the whole computer and of the device, like the terminal itself.
 */
export async function requireOwnerTerminal(req: Request, ctx: RouteCtx, o: JobRouteOpts): Promise<Response | null> {
  const owner = requireOwner(ctx)
  if (owner) return owner
  const t = await accessAt(homeOf(o)).terminalPermission(req, ctx)
  return t.ok ? null : terminalRefusalResponse(t)
}

export const configOf = (o: JobRouteOpts): Record<string, string> => { try { return loadGlobalConfig(homeOf(o)) } catch { return {} } }

/** This computer's own name, for the words a job reads about where its agent lives. */
export const primaryName = (): string => hostname().replace(/\.local$/i, '')
