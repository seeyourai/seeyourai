// Jobs on worker computers (docs/WORKERS.md): two families of routes, never mixed.
//
// WORKER routes, /api/worker/*: what an enrolled worker calls, admitted by the gate on its token,
// its signature and its machine (lib/jobs/worker-auth.ts), and nothing else is open to it. The
// daemon serves them on the worker port only, over the pinned HTTPS (lib/jobs/worker-trust.ts).
//   POST /api/worker/enroll {token, publicKey}                   → {token, name}   (the join token is the credential)
//   GET  /api/worker/next?wait=25                                → 204, or {job: {id, prompt, timeoutSec, jobKey}}
//   POST /api/worker/jobs/<id>/events  (x-job-key) {seq, events} → {cancel}   (also the heartbeat)
//   POST /api/worker/jobs/<id>/finish  (x-job-key) {status, result, exitCode}
//   POST /api/worker/jobs/<id>/tool    (x-job-key) {tool: ask|wait|propose|note|link|done, ...}   (lib/jobs/job-tools.ts)
//   GET  /api/worker/jobs/<id>/inbox?after=N&wait=25  (x-job-key)   → {messages, ended}   a live instance's messages (docs/WORKERS.md)
//
// THIS computer's routes, for its own bots (loopback) and its signed-in owner; never a worker
// token, never another computer:
//   POST /api/jobs {on, prompt, card?, bot?, timeoutSec?}  GET /api/jobs[?card=&worker=&agent=]  GET /api/jobs/<id>
//   GET  /api/jobs/<id>/events?after=N&wait=25             POST /api/jobs/<id>/cancel
//   POST /api/jobs/<id>/answer {text, question?, bot?}     answers a blocked job's question
//   POST /api/jobs/<id>/fetch {into}                       owner session only: land a repo job's commits as branch job/<id> in that checkout (what `job fetch` does)
//   POST /api/worker/jobs/<id>/bundle (x-job-key, x-commits)  raw git bundle of a repo job's commits, before finish
//   POST /api/worker/jobs/<id>/file?name=<name> (x-job-key)   raw bytes of one file the job brings back, before finish (lib/jobs/job-outputs.ts)
//   GET  /api/jobs/<id>/files/<name>[?download=1]           a file a job brought back: pictures and videos as themselves, everything else as a download
//   GET  /api/workers   and, for the owner's full signed-in session only (a bot, this machine's
//   programs and a limited device must not grant trust):
//   POST /api/workers/invite {name} → {link, command, expiresAt}
//   POST /api/workers/<name>/slots {slots}                  how many jobs a worker runs at once (owner only, 1-10)
//   POST /api/workers/<name>/cancel-invite                 POST /api/workers/<name>/revoke
//   POST /api/workers/<name>/approve {nodeId}              a computer on another person's Tailscale account may join as <name> (lib/jobs/worker-approvals.ts)
//   POST /api/workers/<name>/decline {nodeId}              ...or may not: its request and the invite go
//   GET|POST /api/workers/auto-update {enabled}           do enrolled workers follow this computer's release (lib/jobs/worker-auto-update.ts)
// On a computer that is (or becomes) a worker, the owner's session only:
//   POST /api/worker-service/join {link}                   (the link from the primary's Add worker)

import { dirname, join } from 'node:path'
import { assets } from '../lib/core/assets.ts'
import { repoVersion } from '../lib/core/release-version.ts'
import { workerBehind, workerUnfit } from '../lib/jobs/worker-fit.ts'
import { authDir, loadAuth, terminalOn } from '../lib/access/auth-store.ts'
import { localTailnet, type NodeIdentifier, type Tailnet } from '../lib/access/host-credential.ts'
import { suggestWorkerNames } from '../lib/jobs/worker-name.ts'
import { approvalFor, approveWorker, declineRequest, loadApprovals, openRequests, otherAccountWords, requestApproval, revokeApproval, type WorkerIdentity } from '../lib/jobs/worker-approvals.ts'
import { botEnvPath, botRefs, botsDirOf, resolveBotRef } from '../lib/bot/bot-roster.ts'
import { LEAD_KEY } from '../lib/bot/lead-bot.ts'
import { open, readFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { readOwnerLimits } from '../lib/jobs/job-limits.ts'
import { agentAllowsJobsFrom, findJobApiKey } from '../lib/jobs/job-key.ts'
import { cardRunner, chooseRunner, isRunnerChoice, jobLimits, RUNNER_CHOICES, type RunnerChoice } from '../lib/jobs/job-runner.ts'
import { changeBoard, loadBoard, resolveCardId } from '../lib/bot/board.ts'
import { HUMAN, isDone, isHuman } from '../lib/bot/board-model.ts'
import { kindOfLabels, normalizeKind, WORK_KINDS } from '../lib/bot/work-kind.ts'
import { cardBrief } from '../lib/jobs/job-card.ts'
import { cardTier, cardWorker, inProgressLane } from '../lib/jobs/card-where.ts'
import { relatedCardsOf } from '../lib/jobs/package-cards.ts'
import { gatherRecentMessages } from './recent-messages.ts'
import { buildAgentPackage, JOB_TOOL_NAMES, packageView, PackageError, parseMemoryList, type BuiltPackage } from '../lib/jobs/agent-package.ts'
import type { BoardTask } from '../lib/bot/board-model.ts'
import { loadAllowedHosts, saveAllowedHosts, validateAllowHosts } from '../lib/jobs/allow-hosts.ts'
import { loadTrustedRepos, saveTrustedRepos, validateTrustedRepos } from '../lib/jobs/trusted-repos.ts'
import { computerTrustedFor, forgetTrustedComputer, jobTrustedComputer, OWNER_AGENT_OUTSIDE, readTrustedComputersNow, readTrustedMarks, saveTrustedComputers, validateTrustedComputers } from '../lib/jobs/trusted-computers.ts'
import { endUntrustedClones, recordBeforeUnmark } from '../lib/jobs/trusted-sweep.ts'
import { setupRunProblem } from '../lib/jobs/job-setup.ts'
import { setupGrantFor, trustedForSetup } from '../lib/jobs/setup-phase.ts'
import { normalizeJobHarness, repoHarnessRefusal, REPO_HARNESSES, validateJobModel } from '../lib/jobs/job-command.ts'
import { parseTier, readAutoMode, readTierRoutes, resolveTier, TIER_ROUTES, type TierRoutes } from '../lib/jobs/model-tiers.ts'
import { API_KEY_PLAN_ID, apiKeyPlan, parseApiKeyBudget, parsePlanCaps, parsePlanHardWork, parsePlanNames, parsePlanOrder, plansFromAiSetup, unmeteredPlanKey } from '../lib/jobs/plan-capacity.ts'
import { loadGlobalConfig } from '../lib/channels/operator.ts'
import type { AiSetup } from '../lib/ai-setup/types.ts'
import { lowCreditReason, outOfCreditReason } from '../lib/ai-setup/credit.ts'
import { placedWords } from '../lib/jobs/run-record.ts'
import { HARNESS_NAMES, missingNeed, NEED_FIX, NEED_WORDS, pickPlacement, placedNote, type AutoPlacement, type Placement, type PlacementCandidate, type PlacementRequest } from '../lib/jobs/placement.ts'
import { newJobId, type JobService } from '../lib/jobs/job-files.ts'
import { typedMessage } from '../lib/jobs/instance.ts'
import { ago, BRIEFLY_AWAY_MS, workerHoldWords } from '../lib/jobs/worker-list.ts'
import { DEFAULT_TIMEOUT_S, isFinal, JOB_BILLINGS, JOB_HARNESSES, JOB_ID_RE, JOB_NEEDS, withRunRecord, type Job, type JobBilling, type JobHarness, type JobNeed } from '../lib/jobs/job-store.ts'
import { hasUsableBrowser } from '../lib/jobs/browser-check.ts'
import { validateRepoRef, validateRepoUrl } from '../lib/jobs/repo.ts'
import { homedir, hostname, platform } from 'node:os'
import { isWorkerPath, verifiedBodies, WORKER_API } from '../lib/jobs/worker-auth.ts'
import { alertSelfCheckOnce, selfCheckWords } from '../lib/jobs/worker-self-check.ts'
import { resolveAlertContext } from './ops-alert.ts'
import { notify } from './notify.ts'
import { sendPlanNotices } from './plan-notice-send.ts'
import { autoUpdateWords, readAutoUpdateState, setWorkerAutoUpdate, workerAutoUpdateOn } from '../lib/jobs/worker-auto-update.ts'
import { commandErrorWords } from '../lib/jobs/worker-command-words.ts'
import { jobUsageReport } from '../lib/jobs/job-usage.ts'
import { forgetRemoteBuckets, parseWireBuckets, parseWireSamples, recordRemoteBuckets, recordRemoteSamples } from '../lib/claude/plan-meter.ts'
import { COMMAND_NONCE_RE, commandProof, parseCommandClaim, isCommandFinal, WORKER_CMD_ID_RE, type WorkerCommandService, parseWorkerInfo, publicWorkerCommand } from '../lib/jobs/worker-commands.ts'
import { hasLegacyPrimary } from './worker-agent.ts'
import { callerInstance, callerIsJob, isOwnAddress, type CloneCaller, type InstanceCallerDeps } from '../lib/jobs/job-caller.ts'
import { LOCAL_HARNESSES, LOCAL_WORKER, MAX_SHARE_PCT, MIN_SHARE_PCT } from '../lib/jobs/local-jobs.ts'
import type { LocalJobRunner } from './local-jobs.ts'
import { capacityHeader, capacityWords, cancelInvite, consumeInvite, consumeInviteByCode, countLegacyWorkers, loadWorkers, MAX_WORKER_SLOTS, revokeWorker, setWorkerCapacity, WORKER_NAME_RE, workerCapacity, workerSlots } from '../lib/jobs/worker-tokens.ts'
import { BUNDLE_MAX_BYTES, fetchJobBundle, jobBundlePath } from '../lib/jobs/job-bundle.ts'
import { checkOutputName, jobOutputPath, OUTPUT_LIMITS, servedType, shownKind, sizeWords } from '../lib/jobs/job-outputs.ts'
import { contentDisposition, parseRange } from './chat.ts'
import { inviteWorker, type WorkerEndpoint } from '../lib/jobs/worker-invite.ts'
import { TERMINAL_REFUSAL_TEXT, terminalPermission, terminalRefusalResponse } from './terminal-access.ts'
import { brainChangeRoutes, isBrainChangePath, type BrainChangeOpts } from './brain-changes-routes.ts'
import { fromThisComputer, homeOf, isOwnerSession, knownBots, ownerSessionRefusal, no, nostore, requireFull, requireFullScope, requireOwner, requireOwnerSession, type RouteCtx } from './route-kit.ts'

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
  /** Set while the service runs but its job loop has heard nothing from the primary for minutes, outside a job: it is not taking jobs. */
  stuck?: string
}

export interface WorkerServiceControl {
  status: () => Promise<WorkerServiceStatus>
  start: () => Promise<{ ok: true } | { ok: false; error: string }>
  stop: () => Promise<void>
  /** Join the primary a join link names, then start taking work from it. */
  join?: (link: string) => Promise<{ ok: true; name: string; url: string } | { ok: false; error: string }>
}

export interface JobRouteOpts {
  botsDir?: string
  seeyouraiHome?: string
  jobs: JobService
  /** Which machine a tailnet address is (lib/access/host-credential), for enrolment. */
  identify: NodeIdentifier
  /**
   * The same, but also answering a machine on ANOTHER person's Tailscale account in this tailnet (host-credential.ts
   * otherAccountPeer), for enrolment only: such a join waits for the owner's approval (lib/jobs/worker-approvals.ts).
   * Absent: such a computer is refused as before.
   */
  identifyOtherAccount?: NodeIdentifier
  /** Is that computer hidden here (remote-services.ts)? Then its calls are refused. */
  hidden?: (ref: { name?: string; ip?: string }) => { name: string } | undefined
  workerService?: WorkerServiceControl
  /** This computer's own AI tools and their meters (commands/ai-setup.ts); absent = no meter known, nothing greyed out. */
  readAiSetup?: () => Promise<AiSetup>
  /** This computer's own job runner (commands/local-jobs.ts); absent = not available here. */
  localJobs?: LocalJobRunner
  workerCommands?: WorkerCommandService
  /** Tell the owner (the operator channel of this computer's agents); false = no channel. Tests give a fake. */
  ownerAlert?: (message: string) => Promise<boolean>
  /** Where workers reach this computer and the certificate pin, for a join link; absent = no worker port here. */
  workerEndpoint?: WorkerEndpoint
  /** Tailscale, for the names Add worker suggests; tests pass a fake. */
  tailnet?: Tailnet
  log?: (line: string) => void
  now?: () => number
  /** Is this request made from inside a job (lib/jobs/job-caller.ts)? Tests pass a fake. */
  fromJob?: (req: Request) => Promise<boolean>
  /** Process and pane lookups for tracing a clone caller. */
  instanceCaller?: InstanceCallerDeps
  /** Is this request made from inside an instance (lib/jobs/job-caller.ts)? Tests pass a fake; the jobs guard prefers instanceCaller, which also names the clone. */
  fromInstance?: (req: Request) => Promise<boolean>
  /** git for the change queue's stale check; tests pass a fake. */
  brainGit?: BrainChangeOpts['brainGit']
  /** Does this computer have a usable browser (lib/jobs/browser-check.ts)? Tests pass a fake; absent = look. */
  localBrowser?: () => Promise<boolean>
  /** This computer's release version, to leave out workers behind it; tests pass a fake. Absent = read the build. */
  localVersion?: () => string | null
  /** This computer's clones (commands/instances.ts): `job say` on a clone job types into its pane, as the dashboard thread does. */
  instances?: { say(id: string, from: string, text: string): Promise<boolean> }
  /** Builds the agent package for a job start. Tests can pause the build. */
  buildPackage?: typeof buildAgentPackage
}

/** The longest a long poll is held, in seconds. */
export const MAX_WAIT_S = 25

const waitOf = (url: URL) => Math.max(0, Math.min(MAX_WAIT_S, Number(url.searchParams.get('wait')) || 0)) * 1000

/** A job as this computer's own callers see it (no key hash). */
export function jobView(j: Job): Omit<Job, 'jobKeyHash' | 'setupRun'> & { setup?: 'owner command' } {
  // The owner's setup command goes to the worker only: whoever reads the job (agents too) sees that there is one, not its text.
  const { jobKeyHash: _k, setupRun, ...rest } = withRunRecord(j)
  return { ...rest, ...(setupRun ? { setup: 'owner command' as const } : {}) }
}

/**
 * A queued job waits for its worker to ask for work. When that worker is not connected, say so on
 * the job (and when it was last seen), so the run row explains why nothing happens: it runs once
 * the worker is back. This computer's own runner is never away. A connected worker with free slots
 * that does not ask (Auto: its memory or load is over the owner's share) says that, never "behind" a job.
 */
async function withWorkerAway<T extends { worker: string; status: string }>(jobs: T[], o: Pick<JobRouteOpts, 'workerCommands' | 'seeyouraiHome' | 'localJobs' | 'jobs' | 'now'>): Promise<(T & { workerAway?: { lastSeen: number | null }; waiting?: string })[]> {
  // A job waiting on this computer says why it has not started (Auto: no room yet).
  if (o.localJobs && jobs.some(j => j.status === 'queued' && j.worker === LOCAL_WORKER)) {
    const why = (await o.localJobs.status().catch(() => null))?.waiting
    if (why) jobs = jobs.map(j => (j.status === 'queued' && j.worker === LOCAL_WORKER ? { ...j, waiting: why } : j))
  }
  const queued = new Set(jobs.filter(j => j.status === 'queued' && j.worker !== LOCAL_WORKER).map(j => j.worker))
  if (!queued.size || !o.workerCommands) return jobs
  const enrolled = (await loadWorkers(authDir(homeOf(o)))).workers
  const away = new Map<string, { lastSeen: number | null }>()
  const held = new Map<string, string>()
  for (const name of queued) {
    const w = enrolled.find(x => x.name === name)
    if (!w) continue
    const st = await o.workerCommands.cachedInfo(name, w.tokenHash)
    if (!st.connected) { away.set(name, { lastSeen: st.lastSeen }); continue }
    // Job slots only, as claimNext counts them: live instances and clones have their own limits.
    const busy = (await o.jobs.list({ worker: name })).filter(j => !isFinal(j.status) && j.status !== 'queued' && !j.instance && !j.clone).length
    const why = workerHoldWords({ worker: name, busy, capacity: workerCapacity(w), info: st.info, now: (o.now ?? Date.now)() })
    if (why) held.set(name, why)
  }
  return jobs.map(j => (j.status !== 'queued' ? j : away.has(j.worker) ? { ...j, workerAway: away.get(j.worker)! } : held.has(j.worker) ? { ...j, waiting: held.get(j.worker)! } : j))
}

async function body(req: Request): Promise<Record<string, unknown> | null> {
  const b = await req.json().catch(() => null)
  return b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : null
}

export async function jobRoutes(req: Request, url: URL, ctx: RouteCtx, o: JobRouteOpts): Promise<Response | null> {
  const p = url.pathname
  if (isWorkerPath(p)) return (await workerSide(req, url, ctx, o)) ?? no('not found', 404)
  // A worker token is good for its own routes only.
  if (ctx.via === 'worker' || ctx.access === 'worker') return no('a worker may only call /api/worker/*', 403)
  if (p === '/api/jobs' || p.startsWith('/api/jobs/') || isBrainChangePath(p) || p === '/api/local-jobs' || p === '/api/workers' || p.startsWith('/api/workers/') || p === '/api/worker-service' || p.startsWith('/api/worker-service/')) {
    // A job never starts a job, nor manages workers: refused by the calling PROCESS, which a job cannot leave out like a header.
    // Whatever `via` says (loopback, or the network alone when sign-in is off), a caller on one of this machine's own
    // addresses is traced while a local job runs, and one that cannot be traced is refused too. Writes only: reads and long polls are not traced.
    // A signed-in browser session is not a job (a job holds no session cookie), so the owner's dashboard over HTTPS or
    // Tailscale Serve, which arrive from 127.0.0.1 with an untraceable peer, is never refused while a job runs.
    let clone: CloneCaller | undefined
    if (req.method !== 'GET' && req.method !== 'HEAD' && ctx.via !== 'session' && (ctx.via === 'loopback' || isOwnAddress(ctx.peerIp))) {
      const job = await (o.fromJob ?? (r => callerIsJob(r, o.seeyouraiHome)))(req)
      // A fake fromInstance (tests) answers yes/no without naming the clone: yes is refused like an untraceable caller.
      const instance = job ? 'no' : o.fromInstance && !o.instanceCaller ? ((await o.fromInstance(req)) ? 'unknown' : 'no') : await callerInstance(req, o.seeyouraiHome, { ...(o.log ? { log: o.log } : {}), ...o.instanceCaller })
      const cloneMayCall = req.method === 'POST' && (p === '/api/jobs' || p === '/api/jobs/placement')
      if (job || instance === 'unknown' || (instance !== 'no' && !cloneMayCall)) {
        ;(o.log ?? ((l: string) => console.error(l)))(`daemon: jobs: refused ${req.method} ${p} from a job, clone or untraceable caller`)
        return no('jobs and untraceable callers cannot start jobs or manage workers. A traced copy may only start a one-shot job', 403, { reason: 'from-job' })
      }
      if (instance !== 'no') clone = instance
    }
    return primarySide(req, url, ctx, o, clone)
  }
  return null
}

// ---------------------------------------------------------------- the worker's side

async function workerSide(req: Request, url: URL, ctx: RouteCtx, o: JobRouteOpts): Promise<Response | null> {
  const p = url.pathname
  const aDir = authDir(o.seeyouraiHome)
  if (ctx.access !== undefined && ctx.via !== 'worker') return no('worker routes take a worker token', 401)
  if (p === `${WORKER_API}enroll`) {
    if (req.method !== 'POST') return no('POST only', 405)
    const b = await body(req)
    const token = typeof b?.token === 'string' ? b.token : ''
    const code = typeof b?.code === 'string' ? b.code : ''
    const publicKey = typeof b?.publicKey === 'string' ? b.publicKey : ''
    if ((!token && !code) || !publicKey) return no('send {token, publicKey} or {code, publicKey}', 400)
    const log = o.log ?? ((l: string) => console.error(l))
    let who = await o.identify(ctx.peerIp)
    // Not one of the owner's own: a machine on another person's account in this tailnet may still ask, and wait for the owner.
    if (!who && o.identifyOtherAccount) {
      const other = await o.identifyOtherAccount(ctx.peerIp)
      if (other?.otherAccount) who = other
    }
    const from = who ? `'${who.node.name}' (${ctx.peerIp})` : (ctx.peerIp ?? '<unknown>')
    if (!who || who.node.nodeId === who.me.nodeId) {
      log(`daemon: WORKER JOIN REFUSED from ${from}: not one of the owner's own untagged computers`)
      return no("Tailscale does not say this is one of the owner's own untagged computers", 403)
    }
    if (o.hidden?.({ name: who.node.name }) || o.hidden?.({ ip: ctx.peerIp ?? '' })) return no('this computer is hidden here, so it cannot join', 403)
    const now = (o.now ?? Date.now)()
    const node = who.node
    const identity: WorkerIdentity = { kind: 'tailscale-node', nodeId: node.nodeId }
    const machine = { machine: node.name || node.hostname, login: node.login ?? '' }
    // Only asked once the invite is found valid: no code, no request, so nobody on the tailnet can fill the owner's list.
    const hold = who.otherAccount ? async (name: string): Promise<boolean | string> => {
      if (approvalFor(await loadApprovals(aDir), identity, name)) return false
      const asked = await requestApproval(aDir, { name, identity, ...machine }, now)
      // Another machine already asked under this name: this one is refused, never put in its place (the owner saw that one).
      if (!asked.ok) {
        log(`daemon: WORKER JOIN REFUSED from ${from}, ${otherAccountWords(machine)}: another computer already asked to join as '${name}'`)
        return asked.error
      }
      const { isNew } = asked
      const line = `${otherAccountWords(machine)} wants to join as the worker '${name}': approve it on Computers (or: seeyourai worker approve ${name})`
      if (isNew) {
        log(`daemon: WORKER JOIN WAITING: ${line}`)
        void (o.ownerAlert ?? (async message => {
          const alertCtx = await resolveAlertContext(homeOf(o), assets().root())
          if (!alertCtx) return false
          await notify(alertCtx, message)
          return true
        }))(line).catch(() => {})
      }
      return true
    } : undefined
    const caller = { nodeId: node.nodeId, publicKey, ...(hold ? { hold } : {}) }
    const r = token ? await consumeInvite(aDir, token, caller, now) : await consumeInviteByCode(aDir, code, caller, now)
    if (!r.ok && r.held) {
      const here = who.me.name || 'the primary'
      return no(`waiting for the owner to approve this computer on ${here}: there, open Computers and choose Approve for '${r.name}' (or run: seeyourai worker approve ${r.name})`, 403, { pending: true })
    }
    if (!r.ok) {
      log(`daemon: WORKER JOIN REFUSED from ${from}: ${r.error}`)
      return no(r.error, 403)
    }
    log(`daemon: WORKER JOINED: '${r.worker.name}' from ${from}${who.otherAccount ? `, ${otherAccountWords(machine)}, approved by the owner` : ''}`)
    return Response.json({ token: r.token, name: r.worker.name }, nostore)
  }
  const worker = ctx.worker?.name
  const enrollment = ctx.worker?.tokenHash
  if (!worker || !enrollment) return no('not an enrolled worker', 401)
  if (o.hidden?.({ name: worker }) || o.hidden?.({ ip: ctx.peerIp ?? '' })) return no('this computer is hidden here, so it takes no work from here', 403)
  // Any call the worker's own token signed is contact: a worker running a job does not ask for work, but its heartbeat
  // (events), tool calls and bundle still arrive. Counting only the polls made a busy worker read "not connected" after
  // a minute, and placement refused jobs that should have queued behind it.
  o.workerCommands?.touchWorker(enrollment)
  if (p === `${WORKER_API}next`) {
    if (req.method !== 'GET') return no('GET only', 405)
    const said = (req.headers.get('x-worker-features') ?? '').split(',').map(x => x.trim())
    const features = { package: said.includes('package'), packageV2: said.includes('package-v2'), tools: said.includes('job-tools'), sdk: said.includes('sdk-runner'), instance: said.includes('instance'), steer: said.includes('steer'), web: said.includes('web-tools'), browserPreflight: said.includes('browser-preflight') }
    // The owner's job-slot setting for this worker: how many jobs it may have open at once (default: Auto, up to 10). It is also told to the worker.
    const capacity = workerCapacity((await loadWorkers(aDir)).workers.find(w => w.tokenHash === enrollment))
    const slots = capacity.cap
    const told = { 'x-worker-slots': String(slots), 'x-worker-capacity': capacityHeader(capacity) }
    const got = await o.jobs.claimNext(worker, waitOf(url), slots, features)
    if (!got) return new Response(null, { status: 204, headers: { 'cache-control': 'no-store', ...told } })
    // ONE trust decision per handout, recorded first, then used for both the setup step and the agent's network.
    const marked = await jobTrustedComputer(homeOf(o), got.job, enrollment)
    // A copy (instance) has no timeout, so its network grant is written on it, and unmarking the computer ends the ones that have
    // it (lib/jobs/trusted-sweep.ts). A copy gets the network (setup included) only when that record was saved: never a grant
    // the sweep cannot see. The claim already wrote `trustedNet: false`, so a record that fails here leaves "not granted".
    const recorded = got.job.instance ? await (o.jobs.noteNetwork?.(got.job.id, marked) ?? Promise.resolve(false)).catch(() => false) : true
    const netTrusted = marked && recorded
    return Response.json({
      job: {
        id: got.job.id, prompt: got.job.prompt, timeoutSec: got.job.timeoutSec, jobKey: got.jobKey,
        ...(got.job.repo ? { repo: got.job.repo } : {}),
        ...(got.job.ref ? { ref: got.job.ref } : {}),
        ...(got.job.allowHosts?.length ? { allowHosts: got.job.allowHosts } : {}),
        ...(got.job.web ? { web: true } : {}),
        ...(got.job.needs?.length ? { needs: got.job.needs } : {}),
        // Decided here and now, from this computer's lists: is the repo trusted to run a setup step, and which hosts may setup ask for.
        // A mark counts only for the enrollment it was made for (a name enrolled again is not trusted) and never for a job on outside input.
        ...(got.job.repo ? { setup: await setupGrantFor(homeOf(o), got.job, enrollment, netTrusted) } : {}),
        // The owner marked this computer trusted (decided here, never by the worker): its agent gets normal network.
        ...(netTrusted ? { trustedComputer: true } : {}),
        ...(got.job.harness ? { harness: got.job.harness } : {}),
        ...(got.job.model ? { model: got.job.model } : {}),
        ...(got.job.runner === 'agent-sdk' ? { runner: 'agent-sdk', ...(got.job.maxBudgetUsd ? { maxBudgetUsd: got.job.maxBudgetUsd } : {}), ...(got.job.maxTurns ? { maxTurns: got.job.maxTurns } : {}) } : {}),
        ...(got.job.agent ? { agent: got.job.agent } : {}),
        ...(got.job.package ? { package: { sha256: got.job.package.sha256, files: got.job.package.files, bytes: got.job.package.bytes } } : {}),
        ...(got.job.instance ? { instance: got.job.instance, lifetime: 'open' } : {}),
        ...(got.job.steerable ? { steerable: true } : {}),
        // This computer keeps files a one-shot job brings back (lib/jobs/job-outputs.ts): the worker makes the folder and tells the job. An older worker ignores it.
        ...(got.job.instance ? {} : { files: true }),
      },
    }, { headers: { ...nostore.headers, ...told } })
  }
  if (p === `${WORKER_API}info`) {
    if (req.method !== 'POST') return no('POST only', 405)
    if (!o.workerCommands) return no('worker management is not available', 404)
    const raw = await body(req)
    const info = parseWorkerInfo(raw)
    if (!info) return no('expected worker info', 400)
    await o.workerCommands.reportInfo(worker, info, enrollment)
    // The worker's plan meter samples (meter numbers and a masked account label only) join this computer's history under its name.
    try { recordRemoteSamples(homeOf(o), worker, parseWireSamples((raw as { planMeter?: unknown } | null)?.planMeter)) } catch { /* a missed sample is not a failed report */ }
    // Its own 10-minute cost buckets (numbers only) let the meter see usage on that computer. An old worker sends none.
    // The answer says how many were taken, so a worker talking to an older primary (which answers ok and drops them) sends them again.
    let costBuckets: number | undefined
    try {
      const at = (o.now ?? Date.now)()
      const sent = parseWireBuckets((raw as { costBuckets?: unknown } | null)?.costBuckets, at)
      recordRemoteBuckets(homeOf(o), worker, sent, at)
      costBuckets = Object.keys(sent).length
    } catch { /* a missed bucket is not a failed report */ }
    // A worker whose self-check failed is paused: the owner hears of it once per release (worker-self-check.ts).
    await alertSelfCheckOnce(homeOf(o), worker, info.selfCheck, o.ownerAlert ?? (async message => {
      const alertCtx = await resolveAlertContext(homeOf(o), assets().root())
      if (!alertCtx) return false
      await notify(alertCtx, message)
      return true
    })).catch(() => {})
    return Response.json({ ok: true, ...(costBuckets !== undefined ? { costBuckets } : {}) }, nostore)
  }
  if (p === `${WORKER_API}commands/next`) {
    if (req.method !== 'GET') return no('GET only', 405)
    if (!o.workerCommands) return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
    o.workerCommands.pollerEnter(enrollment)
    try {
      const cmd = await o.workerCommands.claimNext(worker, enrollment, waitOf(url))
      if (!cmd) return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
      return Response.json({
        deliveryNonce: cmd.deliveryNonce,
        command: {
          id: cmd.id,
          kind: cmd.kind,
          ...(cmd.agent ? { agent: cmd.agent } : {}),
          ...(cmd.action ? { action: cmd.action } : {}),
          ...(cmd.version ? { version: cmd.version } : {}),
          ...(cmd.source ? { source: cmd.source } : {}),
        },
      }, nostore)
    } finally {
      o.workerCommands.pollerLeave(enrollment)
    }
  }
  const check = /^\/api\/worker\/commands\/([^/]+)$/.exec(p)
  if (check && WORKER_CMD_ID_RE.test(check[1]!)) {
    if (req.method !== 'POST') return no('POST only', 405)
    const request = await body(req)
    const nonce = request?.nonce
    const deliveryNonce = request?.deliveryNonce
    const claim = parseCommandClaim(request?.command)
    if (typeof nonce !== 'string' || !COMMAND_NONCE_RE.test(nonce) ||
        typeof deliveryNonce !== 'string' || !COMMAND_NONCE_RE.test(deliveryNonce) || !claim || claim.id !== check[1]) {
      return no('invalid authorization request', 400)
    }
    if (!(await o.workerCommands?.authorize(worker, enrollment, claim, deliveryNonce))) return no('no matching active command', 404)
    return Response.json({ proof: commandProof(enrollment, nonce, claim, deliveryNonce) }, nostore)
  }
  const cm = /^\/api\/worker\/commands\/([^/]+)\/finish$/.exec(p)
  if (cm && WORKER_CMD_ID_RE.test(cm[1]!)) {
    if (req.method !== 'POST') return no('POST only', 405)
    if (!o.workerCommands) return no('worker management is not available', 404)
    const b = (await body(req)) ?? {}
    const r = await o.workerCommands.finish(cm[1]!, worker, enrollment, { nonce: b.nonce, ok: b.ok, result: b.result, error: b.error, auditWriteFailed: b.auditWriteFailed })
    return r.ok ? Response.json({ ok: true, status: r.command.status }, nostore) : no(r.error, r.status)
  }
  const m = /^\/api\/worker\/jobs\/([^/]+)\/(events|finish|package|tool|inbox|bundle|file)$/.exec(p)
  if (!m || !JOB_ID_RE.test(m[1]!)) return null
  if (m[2] === 'inbox') {
    if (req.method !== 'GET') return no('GET only', 405)
    const after = Number(url.searchParams.get('after') ?? 0)
    const r = await o.jobs.inbox(m[1]!, worker, req.headers.get('x-job-key'), Number.isFinite(after) ? after : 0, waitOf(url), url.searchParams.get('done') === '1')
    return r.ok ? Response.json(r.job, nostore) : no(r.error, r.status)
  }
  if (m[2] === 'package') {
    if (req.method !== 'GET') return no('GET only', 405)
    const gz = await o.jobs.getPackage(m[1]!, worker, req.headers.get('x-job-key'))
    return gz ? new Response(gz, { headers: { 'content-type': 'application/gzip', 'cache-control': 'no-store' } }) : no('no package for this job', 404)
  }
  if (m[2] === 'bundle') {
    // A repo job's commits (lib/jobs/job-bundle.ts): raw bytes, the job's own key, before it ends. The gate (lib/jobs/worker-auth.ts) refused
    // an oversize content-length before reading anything, and read the body once for the signature: it is taken from there, not read again.
    if (req.method !== 'POST') return no('POST only', 405)
    const len = Number(req.headers.get('content-length'))
    if (!Number.isFinite(len) || len <= 0 || len > BUNDLE_MAX_BYTES) return no(`a bundle is 1 byte to ${BUNDLE_MAX_BYTES / 1024 / 1024} MB`, 413)
    const got = verifiedBodies.get(req) ?? new Uint8Array(await req.arrayBuffer())
    if (got.length > BUNDLE_MAX_BYTES) return no(`a bundle is 1 byte to ${BUNDLE_MAX_BYTES / 1024 / 1024} MB`, 413)
    const data = Buffer.from(got.buffer, got.byteOffset, got.length)
    const r = await o.jobs.putBundle(m[1]!, worker, req.headers.get('x-job-key'), data, Number(req.headers.get('x-commits')))
    return r.ok ? Response.json({ ok: true }, nostore) : no(r.error, r.status)
  }
  if (m[2] === 'file') {
    // One file the job brings back (lib/jobs/job-outputs.ts): raw bytes, the job's own key, before it ends; the name is in the signed URL.
    // Like the bundle, the gate checked the content-length first and left the body it read for the signature.
    if (req.method !== 'POST') return no('POST only', 405)
    const name = url.searchParams.get('name') ?? ''
    if (!checkOutputName(name)) return no('that file name is not allowed (letters, digits, . _ - only, at most 100)', 400)
    const len = Number(req.headers.get('content-length'))
    const tooBig = `a file is 1 byte to ${sizeWords(OUTPUT_LIMITS.fileBytes)}`
    if (!Number.isFinite(len) || len <= 0 || len > OUTPUT_LIMITS.fileBytes) return no(tooBig, 413)
    const got = verifiedBodies.get(req) ?? new Uint8Array(await req.arrayBuffer())
    if (got.length > OUTPUT_LIMITS.fileBytes) return no(tooBig, 413)
    const r = await o.jobs.putFile(m[1]!, worker, req.headers.get('x-job-key'), name, Buffer.from(got.buffer, got.byteOffset, got.length))
    return r.ok ? Response.json({ ok: true }, nostore) : no(r.error, r.status)
  }
  if (req.method !== 'POST') return no('POST only', 405)
  const b = (await body(req)) ?? {}
  const key = req.headers.get('x-job-key')
  if (m[2] === 'tool') {
    // The job tool server's calls, through the worker that runs the job: this job's key, this job only.
    const r = await o.jobs.tool(m[1]!, worker, key, b)
    return r.ok ? Response.json(r, nostore) : no(r.error, r.status)
  }
  if (m[2] === 'events') {
    const r = await o.jobs.report(m[1]!, worker, key, Number(b.seq), Array.isArray(b.events) ? b.events : [])
    return r.ok ? Response.json({ cancel: r.job.cancel }, nostore) : no(r.error, r.status)
  }
  const r = await o.jobs.finish(m[1]!, worker, key, { status: b.status, result: b.result, exitCode: b.exitCode, costUsd: b.costUsd, billing: b.billing, blocked: b.blocked, tokens: b.tokens, modelUsed: b.modelUsed, limitHit: b.limitHit, reason: b.reason, commitsLost: b.commitsLost, diffStat: b.diffStat, filesLeft: b.filesLeft })
  return r.ok ? Response.json({ ok: true, status: r.job.status }, nostore) : no(r.error, r.status)
}

// ---------------------------------------------------------------- this computer's side

async function primarySide(req: Request, url: URL, ctx: RouteCtx, o: JobRouteOpts, clone?: CloneCaller): Promise<Response | null> {
  const denied = requireFull(ctx.access)
  if (denied) return denied
  if (ctx.via === 'host') return no('not for another computer', 403)
  const p = url.pathname
  const aDir = authDir(o.seeyouraiHome)

  if (isBrainChangePath(p)) return brainChangeRoutes(req, url, ctx, { ...(o.botsDir ? { botsDir: o.botsDir } : {}), ...(o.seeyouraiHome ? { seeyouraiHome: o.seeyouraiHome } : {}), jobs: o.jobs, ...(o.now ? { now: o.now } : {}), ...(o.brainGit ? { brainGit: o.brainGit } : {}), ...(o.log ? { log: o.log } : {}), ...(o.fromInstance ? { fromInstance: o.fromInstance } : {}) })

  if (p === '/api/workers') {
    if (req.method !== 'GET') return no('GET only', 405)
    const f = await loadWorkers(aDir)
    const open = await o.jobs.list()
    const auto = await readAutoUpdateState(homeOf(o))
    const approvals = await loadApprovals(aDir)
    const workers = await Promise.all(f.workers.map(async w => {
      const a = auto[w.name]?.enrollment === w.tokenHash ? auto[w.name] : undefined
      const cached = o.workerCommands ? await o.workerCommands.cachedInfo(w.name, w.tokenHash) : { info: null, lastSeen: null, connected: false }
      return {
        name: w.name,
        // Owner only: the machine's stable tailnet id, how the Computers page knows a worker is a computer it already lists.
        ...(isOwnerSession(ctx) ? { nodeId: w.nodeId } : {}),
        // Owner only: a worker on another person's Tailscale account, approved by the owner (lib/jobs/worker-approvals.ts).
        ...(isOwnerSession(ctx) && approvalFor(approvals, { kind: 'tailscale-node', nodeId: w.nodeId }, w.name)
          ? { otherAccount: { login: approvalFor(approvals, { kind: 'tailscale-node', nodeId: w.nodeId }, w.name)!.login } } : {}),
        createdAt: w.createdAt,
        job: open.find(j => j.worker === w.name && (j.status === 'claimed' || j.status === 'running'))?.id ?? null,
        slots: workerSlots(w),
        capacity: workerCapacity(w),
        capacityText: capacityWords(workerCapacity(w)),
        busy: open.filter(j => j.worker === w.name && !j.instance && !j.clone && (j.status === 'claimed' || j.status === 'running')).length,
        connected: cached.connected,
        lastSeen: cached.lastSeen,
        info: isOwnerSession(ctx) ? cached.info : null,
        // Owner only: it names releases, as info does.
        selfCheck: isOwnerSession(ctx) && cached.info?.selfCheck ? { status: cached.info.selfCheck.status, text: selfCheckWords(cached.info.selfCheck) } : null,
        autoUpdate: a && isOwnerSession(ctx) ? { status: a.status, target: a.target, at: a.at, text: autoUpdateWords(a, e => commandErrorWords(e, w.name)) } : null,
      }
    }))
    return Response.json({
      isOwner: isOwnerSession(ctx),
      autoUpdate: workerAutoUpdateOn(loadGlobalConfig(homeOf(o))),
      legacyWorkers: await countLegacyWorkers(aDir),
      workers,
      invites: f.invites.filter(i => i.expiresAt > (o.now ?? Date.now)()).map(i => ({ name: i.name, expiresAt: i.expiresAt })),
      // Owner only: computers on another person's Tailscale account waiting for the owner's approval to join.
      ...(isOwnerSession(ctx) ? { requests: openRequests(approvals, (o.now ?? Date.now)()).map(r => ({ name: r.name, nodeId: r.identity.nodeId, machine: r.machine, login: r.login, requestedAt: r.requestedAt })) } : {}),
    }, nostore)
  }
  if (p === '/api/workers/candidates') {
    // The owner's own tailnet computers that are not workers yet, by the name Tailscale gives them: what Add worker offers as the name.
    if (req.method !== 'GET') return no('GET only', 405)
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    const st = await (o.tailnet ?? localTailnet).status().catch(() => null)
    return Response.json({ names: suggestWorkerNames(st, (await loadWorkers(aDir)).workers) }, nostore)
  }
  if (p === '/api/workers/invite') {
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    if (!o.workerEndpoint) return no('this computer does not serve workers (no worker port)', 409)
    const b = await body(req)
    const r = await inviteWorker({ authDirPath: aDir, name: typeof b?.name === 'string' ? b.name : '', endpoint: o.workerEndpoint, now: (o.now ?? Date.now)() })
    if (!r.ok) return no(r.error, 409, r.reason ? { reason: r.reason } : undefined)
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: WORKER INVITE for '${r.name}' made by the owner from ${ctx.peerIp ?? 'this computer'}, until ${new Date(r.expiresAt).toISOString()}`)
    return Response.json({ ...r, version: assets().build()?.version ?? repoVersion(assets().root()).version }, nostore)
  }
  if (p === '/api/workers/auto-update') {
    // Install-wide: do enrolled workers follow this computer's release? Changed by the owner's session.
    if (req.method === 'POST') {
      const owner = requireOwnerSession(ctx)
      if (owner) return owner
      const b = await body(req)
      if (typeof b?.enabled !== 'boolean') return no('send {enabled: true | false}', 400)
      await setWorkerAutoUpdate(homeOf(o), b.enabled)
    } else if (req.method !== 'GET') return no('GET or POST only', 405)
    return Response.json({ enabled: workerAutoUpdateOn(loadGlobalConfig(homeOf(o))) }, nostore)
  }
  const sl = /^\/api\/workers\/([^/]+)\/slots$/.exec(p)
  if (sl) {
    // How many jobs this worker runs at once: the owner's session only, 1 to MAX_WORKER_SLOTS.
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    const name = decodeURIComponent(sl[1]!)
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    const b = await body(req)
    // {slots: N} is a fixed number; {auto: true|false, cap, memoryPct, cpuPct, minFreeDiskGb} change how it takes jobs. Each is made safe.
    const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : undefined
    const patch = {
      ...(typeof b?.auto === 'boolean' ? { auto: b.auto } : {}),
      ...(num(b?.cap) !== undefined ? { cap: num(b?.cap)! } : {}),
      ...(num(b?.memoryPct) !== undefined ? { memoryPct: num(b?.memoryPct)! } : {}),
      ...(num(b?.cpuPct) !== undefined ? { cpuPct: num(b?.cpuPct)! } : {}),
      ...(num(b?.minFreeDiskGb) !== undefined ? { minFreeDiskGb: num(b?.minFreeDiskGb)! } : {}),
      ...(num(b?.slots) !== undefined ? { auto: false, cap: num(b?.slots)! } : {}),
    }
    if (!Object.keys(patch).length) return no(`send {slots: 1-${MAX_WORKER_SLOTS}} or {auto, cap, memoryPct, cpuPct, minFreeDiskGb}`, 400)
    const kept = await setWorkerCapacity(aDir, name, patch)
    if (!kept) return no(`no worker called '${name}'`, 404)
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: WORKER CAPACITY for '${name}' set by the owner: ${capacityWords(kept)}`)
    return Response.json({ slots: kept.cap, capacity: kept, text: capacityWords(kept) }, nostore)
  }
  const ci = /^\/api\/workers\/([^/]+)\/cancel-invite$/.exec(p)
  if (ci) {
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    const name = decodeURIComponent(ci[1]!)
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    if (!(await cancelInvite(aDir, name, (o.now ?? Date.now)()))) return no(`no open invite for '${name}'`, 404)
    // An approval or request under that invite goes with it: a later invite for the name needs a fresh approval.
    await revokeApproval(aDir, name)
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: WORKER INVITE for '${name}' revoked by the owner`)
    return Response.json({ ok: true }, nostore)
  }
  const ap = /^\/api\/workers\/([^/]+)\/approve$/.exec(p)
  if (ap) {
    // A computer on another person's Tailscale account may join as this worker: the owner's full session only.
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    const name = decodeURIComponent(ap[1]!)
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    // The machine the owner was shown: approved only if it is still the one waiting, exactly.
    const nodeId = (await body(req))?.nodeId
    if (typeof nodeId !== 'string' || !nodeId) return no('send {nodeId}: the node id of the request you are approving', 400)
    const r = await approveWorker(aDir, name, nodeId, (o.now ?? Date.now)())
    if (!r.ok) return no(r.error, r.status)
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: WORKER APPROVED by the owner from ${ctx.peerIp ?? 'this computer'}: '${name}', ${otherAccountWords(r.approval)}`)
    return Response.json({ ok: true, name: r.approval.name, machine: r.approval.machine, login: r.approval.login }, nostore)
  }
  const dc = /^\/api\/workers\/([^/]+)\/decline$/.exec(p)
  if (dc) {
    // The owner says no to the computer they were shown waiting to join as <name>: its request goes, and so does the invite.
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    const name = decodeURIComponent(dc[1]!)
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    const nodeId = (await body(req))?.nodeId
    if (typeof nodeId !== 'string' || !nodeId) return no('send {nodeId}: the node id of the request you are declining', 400)
    const now = (o.now ?? Date.now)()
    const r = await declineRequest(aDir, name, nodeId, now)
    if (!r.ok) return no(r.error, r.status)
    await cancelInvite(aDir, r.request.name, now)
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: WORKER DECLINED by the owner: '${r.request.name}', ${otherAccountWords(r.request)}; its invite is withdrawn`)
    return Response.json({ ok: true }, nostore)
  }
  const rv = /^\/api\/workers\/([^/]+)\/revoke$/.exec(p)
  if (rv) {
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    const name = decodeURIComponent(rv[1]!)
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    const enrolled = await revokeWorker(aDir, name)
    // An approval for a computer on another person's account goes with it (and an open request is declined).
    const gone = (await revokeApproval(aDir, name)) || enrolled
    // Its trusted mark goes with it: a computer enrolled again under this name is a new one, strict until the owner marks it.
    const unmarked = await forgetTrustedComputer(homeOf(o), name)
    // So are its cost buckets: they would keep counting in the plan meter, and a worker enrolled again under this name would inherit them.
    if (gone) forgetRemoteBuckets(homeOf(o), name)
    if (unmarked) {
      (o.log ?? ((l: string) => console.error(l)))(`daemon: TRUSTED COMPUTERS: '${name}' unmarked (revoked)`)
      await endUntrustedClones({ home: homeOf(o), authDir: aDir, jobs: o.jobs, justRemoved: [name], ...(o.log ? { log: o.log } : {}) }).catch(() => {})
    }
    await o.jobs.sweepAll()
    await o.workerCommands?.sweep()
    return gone ? Response.json({ ok: true }, nostore) : no(`no worker called '${name}'`, 404)
  }
  const wi = /^\/api\/workers\/([^/]+)\/info$/.exec(p)
  if (wi) {
    const owner = requireOwner(ctx)
    if (owner) return owner
    const cached = url.searchParams.get('cached') === '1'
    if (cached ? req.method !== 'GET' : req.method !== 'POST') return no(cached ? 'GET only' : 'POST only', 405)
    const name = decodeURIComponent(wi[1]!).trim().toLowerCase()
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    if (!o.workerCommands) return no('worker management is not available', 404)
    if (cached) {
      const enrolled = (await loadWorkers(aDir)).workers.find(w => w.name === name)
      if (!enrolled) return no(`no worker called '${name}'`, 404)
      return Response.json({ worker: name, ...(await o.workerCommands.cachedInfo(name, enrolled.tokenHash)) }, nostore)
    }
    const enq = await o.workerCommands.enqueue({ worker: name, kind: 'info' })
    if (!enq.ok) return no(enq.error, enq.status)
    const waitMs = waitOf(url) || 15_000
    const done = await o.workerCommands.get(enq.command.id, waitMs)
    const warning = (done ?? enq.command).auditWriteFailed ? ' (audit write failed)' : ''
    if (!done || !isCommandFinal(done.status)) return no(`worker '${name}' did not respond in time${warning}`, 504)
    if (done.status === 'failed') return no((done.error ?? 'info failed') + warning, 502)
    return Response.json({ worker: name, info: done.result, command: publicWorkerCommand(done) }, nostore)
  }
  const ins = /^\/api\/workers\/([^/]+)\/inspect$/.exec(p)
  if (ins) {
    // Read-only, and as strict as info: the owner's signed-in session. The request carries nothing: no body is read.
    const owner = requireOwner(ctx)
    if (owner) return owner
    if (req.method !== 'POST') return no('POST only', 405)
    const name = decodeURIComponent(ins[1]!).trim().toLowerCase()
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    if (!o.workerCommands) return no('worker management is not available', 404)
    // Refused at once for a worker whose last report does not list `inspect` (an older release): it is told to update.
    const enq = await o.workerCommands.enqueue({ worker: name, kind: 'inspect' })
    if (!enq.ok) return no(enq.error, enq.status)
    const done = await o.workerCommands.get(enq.command.id, waitOf(url) || 15_000)
    const warning = (done ?? enq.command).auditWriteFailed ? ' (audit write failed)' : ''
    if (!done || !isCommandFinal(done.status)) {
      // Never left waiting: withdrawn if the worker has not taken it, so it cannot hold up the commands behind it.
      const offered = done?.status === 'queued' && done.deliveryNonce !== undefined
      const { connected } = await o.workerCommands.cachedInfo(name, enq.command.enrollment)
      await o.workerCommands.cancel(enq.command.id)
      return no(offered
        ? `${name} was sent the inspect but did not take it up: it is probably on an older release. Update it: seeyourai worker update ${name}${warning}`
        : connected ? `${name} did not answer in time${warning}` : `${name} is not connected, so it cannot be inspected now${warning}`, 504)
    }
    if (done.status === 'failed') return no(commandErrorWords(done.error, name) + warning, 502)
    return Response.json({ worker: name, inspect: done.result, command: publicWorkerCommand(done) }, nostore)
  }
  const wm = /^\/api\/workers\/([^/]+)\/(update|restart|agent|resume)$/.exec(p)
  if (wm) {
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwner(ctx)
    if (owner) return owner
    if (!o.workerCommands) return no('worker management is not available', 404)
    const name = decodeURIComponent(wm[1]!).trim().toLowerCase()
    if (!WORKER_NAME_RE.test(name)) return no('bad worker name', 400)
    const kind = wm[2] as 'update' | 'restart' | 'agent' | 'resume'
    let enq: Awaited<ReturnType<WorkerCommandService['enqueue']>>
    if (kind === 'agent') {
      const b = await body(req)
      const agent = typeof b?.agent === 'string' ? b.agent.trim() : ''
      const action = b?.action === 'start' || b?.action === 'stop' ? b.action : null
      if (!agent || !action) return no('send {agent, action: "start" | "stop"}', 400)
      enq = await o.workerCommands.enqueue({ worker: name, kind: 'agent', agent, action })
    } else {
      enq = await o.workerCommands.enqueue({ worker: name, kind })
    }
    if (!enq.ok) return no(enq.error, enq.status)
    const waitMs = waitOf(url)
    // `connected`: is the worker there to take it now? If not, it is delivered when it connects (or fails after the timeout).
    const connected = async () => (await o.workerCommands!.cachedInfo(name, enq.command.enrollment)).connected
    if (waitMs > 0) {
      const done = await o.workerCommands.get(enq.command.id, waitMs)
      return Response.json({ ok: true, command: publicWorkerCommand(done ?? enq.command), connected: await connected() }, nostore)
    }
    return Response.json({ ok: true, command: publicWorkerCommand(enq.command), connected: await connected() }, { status: 202, ...nostore })
  }
  const wc = /^\/api\/workers\/([^/]+)\/commands\/([^/]+)$/.exec(p)
  if (wc) {
    const owner = requireOwner(ctx)
    if (owner) return owner
    if (req.method !== 'GET') return no('GET only', 405)
    if (!o.workerCommands) return no('worker management is not available', 404)
    const name = decodeURIComponent(wc[1]!).trim().toLowerCase()
    const id = wc[2]!
    if (!WORKER_NAME_RE.test(name) || !WORKER_CMD_ID_RE.test(id)) return no('no such command', 404)
    const cmd = await o.workerCommands.get(id, waitOf(url))
    if (!cmd || cmd.worker !== name) return no('no such command', 404)
    return Response.json({ command: publicWorkerCommand(cmd), connected: (await o.workerCommands.cachedInfo(name, cmd.enrollment)).connected }, nostore)
  }

  if (p === '/api/local-jobs') {
    if (!o.localJobs) return no('jobs on this computer are not available here', 404)
    if (req.method === 'GET') return Response.json({ isOwner: isOwnerSession(ctx), worker: LOCAL_WORKER, trusted: await computerTrustedFor(homeOf(o), LOCAL_WORKER), ...(await o.localJobs.status()) }, nostore)
    if (req.method !== 'POST') return no('GET or POST', 405)
    // Letting jobs run on this computer is the owner's own hand, never a bot's or a limited device's.
    const owner = await requireOwnerTerminal(req, ctx, o)
    if (owner) return owner
    const b = await body(req)
    const share = (v: unknown) => v === undefined || (typeof v === 'number' && Number.isInteger(v) && v >= MIN_SHARE_PCT && v <= MAX_SHARE_PCT)
    if (!b || (b.enabled !== undefined && typeof b.enabled !== 'boolean') || !share(b.memoryPct) || !share(b.cpuPct) || b.max !== undefined) {
      return no(`send {enabled?: true|false, memoryPct?: ${MIN_SHARE_PCT}-${MAX_SHARE_PCT}, cpuPct?: ${MIN_SHARE_PCT}-${MAX_SHARE_PCT}} (a count at once is not a setting: jobs start while there is room)`, 400)
    }
    const st = await o.localJobs.configure({ ...(b.enabled !== undefined ? { enabled: b.enabled } : {}), ...(b.memoryPct !== undefined ? { memoryPct: b.memoryPct as number } : {}), ...(b.cpuPct !== undefined ? { cpuPct: b.cpuPct as number } : {}) })
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: LOCAL JOBS ${st.enabled ? `ON (Auto: up to ${st.memoryPct}% memory, ${st.cpuPct}% CPU)` : 'OFF'} set by the owner from ${ctx.peerIp ?? 'this computer'}`)
    return Response.json({ isOwner: true, worker: LOCAL_WORKER, trusted: await computerTrustedFor(homeOf(o), LOCAL_WORKER), ...st }, nostore)
  }
  if (p === '/api/worker-service') {
    if (req.method !== 'GET') return no('GET only', 405)
    if (!o.workerService) return no('worker service is not available', 404)
    return Response.json({ ...(await o.workerService.status()), isOwner: isOwnerSession(ctx), legacyPrimary: await hasLegacyPrimary(homeOf(o)) }, nostore)
  }
  if (p === '/api/worker-service/join') {
    if (req.method !== 'POST') return no('POST only', 405)
    // Joining puts this computer under another's management: the owner's own hand, never a bot.
    const owner = requireOwner(ctx)
    if (owner) return owner
    if (!o.workerService?.join) return no('worker service is not available', 404)
    const b = await body(req)
    const link = typeof b?.link === 'string' ? b.link : ''
    if (!link) return no('send {link}', 400)
    const r = await o.workerService.join(link)
    return r.ok ? Response.json({ ok: true, name: r.name, url: r.url, ...(await o.workerService.status()) }, nostore) : no(r.error, 409)
  }
  if (p === '/api/worker-service/start') {
    if (req.method !== 'POST') return no('POST only', 405)
    if (!o.workerService) return no('worker service is not available', 404)
    const r = await o.workerService.start()
    return r.ok ? Response.json({ ok: true, ...(await o.workerService.status()) }, nostore) : no(r.error, 409)
  }
  if (p === '/api/worker-service/stop') {
    if (req.method !== 'POST') return no('POST only', 405)
    if (!o.workerService) return no('worker service is not available', 404)
    await o.workerService.stop()
    return Response.json({ ok: true, ...(await o.workerService.status()) }, nostore)
  }

  if (p === '/api/jobs') {
    if (req.method === 'GET') {
      const jobs = await o.jobs.list({ card: url.searchParams.get('card') ?? undefined, worker: url.searchParams.get('worker') ?? undefined, agent: url.searchParams.get('agent') ?? undefined })
      return Response.json({ jobs: await withWorkerAway(jobs.map(jobView), o) }, nostore)
    }
    if (req.method !== 'POST') return no('GET or POST', 405)
    return createJob(req, ctx, o, { clone })
  }
  if (p === '/api/jobs/usage') {
    // What jobs and clones cost, by computer and kind, with or without a card (numbers and ids only; lib/jobs/job-usage.ts).
    if (req.method !== 'GET') return no('GET only', 405)
    const days = Number(url.searchParams.get('days'))
    return Response.json(jobUsageReport(await o.jobs.list(), { now: Date.now(), ...(Number.isFinite(days) && days > 0 && days <= 365 ? { days } : {}) }), nostore)
  }
  if (p === '/api/jobs/run-now') {
    // The Run now button: the owner's signed-in hand only. A bot starts a job with POST /api/jobs, and a worker never starts one.
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwner(ctx)
    if (owner) return owner
    const b = await body(req)
    if (!b || typeof b.bot !== 'string' || typeof b.card !== 'string') return no('send {bot, card, on?}', 400)
    // The caps the page showed before the press ride along, so a job is never started on terms the owner did not see.
    return createJob(req, ctx, o, { parsed: {
      bot: b.bot, card: b.card, ...(typeof b.on === 'string' && b.on ? { on: b.on } : {}),
      // Run with: a tier or a model, checked by the same code as the CLI's --tier and --model.
      ...(typeof b.tier === 'string' && b.tier ? { tier: b.tier } : {}),
      ...(typeof b.model === 'string' && b.model ? { model: b.model } : {}),
      ...(typeof b.runner === 'string' && b.runner ? { runner: b.runner } : b.harness === 'claude-agent-sdk' ? { runner: 'agent-sdk' } : {}),
      ...(typeof b.maxBudgetUsd === 'number' ? { shownBudgetUsd: b.maxBudgetUsd } : {}),
      ...(typeof b.maxTurns === 'number' ? { shownTurns: b.maxTurns } : {}),
    } })
  }
  if (p === '/api/jobs/placement') {
    // Where a job would run, and why: nothing is made. The Run now box and `seeyourai job run` ask before they start one.
    if (req.method !== 'POST') return no('POST only', 405)
    return previewPlacement(req, ctx, o, clone)
  }
  if (p === '/api/jobs/allowed-hosts') {
    // The hosts any agent may ask a job to reach; the owner's signed-in session changes the list.
    if (req.method === 'GET') return Response.json({ hosts: await loadAllowedHosts(homeOf(o)) }, nostore)
    if (req.method !== 'POST') return no('GET or POST only', 405)
    const refused = requireOwnerSession(ctx)
    if (refused) return refused
    const v = validateAllowHosts((await body(req))?.hosts)
    if (!v.ok) return no(v.error, 400)
    await saveAllowedHosts(homeOf(o), v.hosts)
    return Response.json({ hosts: v.hosts }, nostore)
  }
  if (p === '/api/jobs/trusted-repos') {
    // The repos trusted to install (run their own setup before a job); any agent reads, only the owner's signed-in session changes it.
    if (req.method === 'GET') return Response.json({ repos: await loadTrustedRepos(homeOf(o)) }, nostore)
    if (req.method !== 'POST') return no('GET or POST only', 405)
    const refused = requireOwnerSession(ctx)
    if (refused) return refused
    const v = validateTrustedRepos((await body(req))?.repos)
    if (!v.ok) return no(v.error, 400)
    await saveTrustedRepos(homeOf(o), v.repos)
    return Response.json({ repos: v.repos }, nostore)
  }
  if (p === '/api/jobs/trusted-computers') {
    // The computers the owner trusts (normal network for their jobs, trusted-computers.ts); any agent reads, only the owner's signed-in session changes it.
    // A list that cannot be read is said (503), never shown as "nothing is trusted": a save built from that would drop every mark.
    if (req.method === 'GET') {
      const now = await readTrustedComputersNow(homeOf(o), aDir)
      return now.ok ? Response.json({ computers: now.computers }, nostore) : no(`${now.error}: nothing can be changed until it is fixed (or the file job-trusted-computers.json is removed, which unmarks every computer)`, 503)
    }
    if (req.method !== 'POST') return no('GET or POST only', 405)
    const refused = requireOwnerSession(ctx)
    if (refused) return refused
    // The whole list is sent each time, and leaving a computer out ends copies there: a body with no list is a mistake, never "none".
    const sent = (await body(req))?.computers
    if (!Array.isArray(sent)) return no('send the whole list: { computers: [...] } (an empty list unmarks every computer)', 400)
    const v = validateTrustedComputers(sent)
    if (!v.ok) return no(v.error, 400)
    // Each worker is marked with the enrollment it has now (the owner sends the list the page shows, trustedComputersNow), so a
    // computer revoked and enrolled again under its name is not trusted until marked again. A name that is not an enrolled
    // worker cannot be marked.
    const enrolled = new Map((await loadWorkers(aDir)).workers.map(w => [w.name, w.tokenHash]))
    const enrollments: Record<string, string> = {}
    for (const c of v.computers) {
      if (c === LOCAL_WORKER) continue
      const now = enrolled.get(c)
      if (!now) return no(`'${c}' is not an enrolled worker here (seeyourai worker list): add it first, then mark it`, 400)
      enrollments[c] = now
    }
    // A stored list that cannot be read is never written over: the owner's list was built without it, and it could drop marks.
    const stored = await readTrustedMarks(homeOf(o))
    if (!stored.ok) return no(`${stored.error}: nothing was changed (or the file job-trusted-computers.json is removed, which unmarks every computer)`, 503)
    const removed = stored.marks.computers.filter(c => !v.computers.includes(c))
    // The open copies there with no record yet (handed out by an older release) are written down as granted BEFORE the save, so a
    // crash between the save and their end still leaves the daemon's check something to end. If that cannot be written, no save.
    const pre = await recordBeforeUnmark(o.jobs, removed)
    if (!pre.ok) return no(`${pre.error}: nothing was changed, try again`, 503)
    await saveTrustedComputers(homeOf(o), v.computers, enrollments)
    // A copy's network is decided when it is handed out and it has no timeout: end the open copies on a computer that is no longer
    // trusted (all of them, against the list now, so an earlier save that failed half way is finished by this one).
    const swept = await endUntrustedClones({ home: homeOf(o), authDir: aDir, jobs: o.jobs, justRemoved: removed, ...(o.log ? { log: o.log } : {}) })
      .catch(e => ({ ended: [] as string[], assumed: [] as string[], recorded: [] as string[], failed: [] as { id: string; error: string }[], skipped: e instanceof Error ? e.message : String(e) }))
    // Nothing checked is said as a failure too: the owner must not read silence as "ended".
    const failed = [...swept.failed, ...(swept.skipped ? [{ id: 'every copy', error: swept.skipped }] : [])]
    // Asked to end without a record of their own: written down as granted just above (or by this sweep).
    const assumed = swept.ended.filter(id => pre.recorded.includes(id) || swept.assumed.includes(id))
    // This computer's jobs are on by default when it is trusted: the runner follows (unless the owner set it themselves).
    await o.localJobs?.configure({}).catch(() => {})
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: TRUSTED COMPUTERS set by the owner: ${v.computers.length ? v.computers.join(', ') : 'none'}`)
    return Response.json({ computers: v.computers, ...(swept.ended.length ? { ended: swept.ended } : {}), ...(assumed.length ? { assumed } : {}), ...(failed.length ? { failed } : {}) }, nostore)
  }
  if (p === '/api/jobs/credit') {
    // Which tool is out of credit on which computer (from the meters already read): the pickers grey those out.
    if (req.method !== 'GET') return no('GET only', 405)
    const tools = (await placementCandidates(o)).flatMap(c => Object.entries(c.outOfCredit ?? {}).map(([harness, reason]) => ({ computer: c.computer, local: !!c.local, harness, reason })))
    return Response.json({ tools }, nostore)
  }
  if (p === '/api/jobs/terms') {
    if (req.method !== 'GET') return no('GET only', 405)
    return sdkTerms(url, o)
  }
  if (p === '/api/jobs/package') {
    if (req.method === 'GET') {
      // The Package view on an agent's page: the same package with every file's text, so only the owner reads it.
      const refused = requireOwnerSession(ctx)
      if (refused) return refused
      return previewPackage({ bot: url.searchParams.get('bot') ?? '', ...(url.searchParams.get('card') ? { card: url.searchParams.get('card')! } : {}), ...(url.searchParams.get('memory') ? { memory: url.searchParams.get('memory')! } : {}) }, o, true)
    }
    if (req.method !== 'POST') return no('GET or POST only', 405)
    return previewPackage(await body(req), o, false)
  }
  const fm = /^\/api\/jobs\/([^/]+)\/files\/([^/]+)$/.exec(p)
  if (fm) {
    // A file a job brought back: the same reach as its log (GET /api/jobs/<id>/events). Only names the record lists are served.
    if (req.method !== 'GET' && req.method !== 'HEAD') return no('GET only', 405)
    const id = fm[1]!
    const name = (() => { try { return decodeURIComponent(fm[2]!) } catch { return '' } })()
    const job = JOB_ID_RE.test(id) ? await o.jobs.get(id) : null
    const kept = job?.files?.find(f => f.name === name)
    const path = kept ? jobOutputPath(homeOf(o), id, name) : null
    if (!job || !kept || !path) return no(job?.filesExpired ? 'its files were kept two weeks and have been removed' : 'no such file', 404)
    return outputResponse(path, name, req.headers.get('range'), url.searchParams.get('download') === '1')
  }
  const m = /^\/api\/jobs\/([^/]+)(?:\/(events|cancel|answer|say|fetch))?$/.exec(p)
  if (!m || !JOB_ID_RE.test(m[1]!)) return no('no such job', 404)
  const id = m[1]!
  if (!m[2]) {
    if (req.method !== 'GET') return no('GET only', 405)
    const j = await o.jobs.get(id)
    return j ? Response.json({ job: (await withWorkerAway([jobView(j)], o))[0] }, nostore) : no('no such job', 404)
  }
  if (m[2] === 'events') {
    if (req.method !== 'GET') return no('GET only', 405)
    const r = await o.jobs.events(id, Number(url.searchParams.get('after')) || 0, waitOf(url))
    return r ? Response.json({ job: jobView(r.job), events: r.events, next: r.next }, nostore) : no('no such job', 404)
  }
  if (m[2] === 'fetch') {
    // The same function `seeyourai job fetch` runs, for the dashboard: the owner's signed-in session names the checkout (an absolute path on this computer).
    if (req.method !== 'POST') return no('POST only', 405)
    const owner = requireOwnerSession(ctx)
    if (owner) return owner
    const b = await body(req)
    const into = typeof b?.into === 'string' ? b.into.trim() : ''
    if (!into.startsWith('/') || into.includes('\0')) return no('send {into: "/path/to/your/checkout"}', 400)
    const job = await o.jobs.get(id)
    if (!job?.bundle) return no(job ? 'this job has no commits to fetch' : 'no such job', job ? 409 : 404)
    const r = await fetchJobBundle({ bundleFile: jobBundlePath(homeOf(o), id), jobId: id, repoDir: into, ...(job.repo ? { expectRepo: job.repo } : {}) })
    return r.ok ? Response.json({ ok: true, branches: r.branches }, nostore) : no(r.error, 409)
  }
  if (m[2] === 'answer' || m[2] === 'say') {
    if (req.method !== 'POST') return no('POST only', 405)
    const b = await body(req)
    const text = typeof b?.text === 'string' ? b.text : ''
    if (!text.trim()) return no('send {text, question?}', 400)
    if (b?.question !== undefined && (typeof b.question !== 'string' || !/^q[0-9]{1,3}$/.test(b.question))) return no('question must be a question id like q1', 400)
    const job = await o.jobs.get(id)
    if (!job) return no('no such job', 404)
    const who = steerer(ctx, job, b, true)
    if (!who.ok) return no(who.error, 403)
    if (m[2] === 'say') {
      // The job reads the message at its next turn, labelled with who sent it (a Claude Code job on a worker that reads its inbox, or a
      // copy of an agent). A question the job is waiting on is answered through the same plumbing as `job answer`.
      const open = (job.questions ?? []).some(q => q.answer === undefined)
      if (isFinal(job.status) || job.cancelRequested) return no(`${job.id} has ended`, 409)
      // A clone on this computer: typed into its pane when it is free, held until it is (the same path as its thread).
      if (job.clone && o.instances) {
        if (job.turnDone) return no(`${job.id} has finished its turn: it reads no more messages (it ends in a moment)`, 409)
        const sent = await o.instances.say(job.clone.id, who.by, text)
        return sent ? Response.json({ job: jobView(job), delivered: true }, nostore) : no('the clone is not running or its terminal could not be typed into: try again in a moment', 409)
      }
      const canTake = job.instance || job.steerable || (job.status === 'queued' && job.worker !== LOCAL_WORKER && (job.harness ?? 'claude') === 'claude' && job.runner !== 'agent-sdk')
      if (!canTake && !open) return no(`${job.id} cannot take a message while it runs: ${job.worker === LOCAL_WORKER ? 'jobs on this computer have no inbox' : job.runner === 'agent-sdk' ? 'the Agent SDK runner has no inbox' : (job.harness ?? 'claude') !== 'claude' ? `${job.harness} jobs have no inbox` : 'its worker is too old to read one (update it)'}. Cancel it and run it again with the new words (seeyourai job cancel ${job.id})`, 409)
      if (canTake) {
        if (job.turnDone) return no(`${job.id} has finished its turn: it reads no more messages (it ends in a moment)`, 409)
        const sent = await o.jobs.message(id, typedMessage(who.by, text))
        // A job still waiting for its worker has no reader yet: say it is queued, not delivered.
        if (sent && job.status === 'queued' && !job.instance) return Response.json({ job: jobView(job), delivered: false, queued: true, note: 'queued: delivered when it starts, if its worker can read messages' }, nostore)
        return sent ? Response.json({ job: jobView(job), delivered: true }, nostore) : no('its inbox is full or it has ended: try again in a moment', 409)
      }
    }
    const r = await o.jobs.answer(id, { text, by: who.by, force: who.owner, ...(typeof b?.question === 'string' ? { question: b.question } : {}) })
    return r.ok ? Response.json({ job: jobView(r.job), question: r.question }, nostore) : no(r.error, r.status)
  }
  if (req.method !== 'POST') return no('POST only', 405)
  const target = await o.jobs.get(id)
  if (!target) return no('no such job', 404)
  const bc = await body(req)
  const who = steerer(ctx, target, bc)
  if (!who.ok) return no(who.error, 403)
  const j = await o.jobs.cancel(id)
  return j ? Response.json({ job: jobView(j) }, nostore) : no('no such job', 404)
}

/**
 * Who may steer, answer or cancel a job: the owner's signed-in session, or the agent that started it (`bot`, self-declared like
 * brain changes: it stops the wrong agent acting, not a hostile program on this computer) calling from this computer. Nobody else.
 * A job nobody's agent started (the owner's own, from the terminal) is cancelled by a call that names no agent: an agent's CLI always names itself.
 */
function dashboardHand(ctx: RouteCtx): boolean {
  return ctx.via === 'session' || ctx.via === 'perimeter'
}

/**
 * Who may steer, answer or cancel a job: the owner's signed-in session; the dashboard's other hands (a signed-in device, or the network with
 * sign-in off), which name no agent and are recorded as what they are, not as the owner; or the agent that STARTED it (`bot`, self-declared like
 * brain changes: it stops the wrong agent acting, not a hostile program on this computer) calling from this computer. The brain a job carries
 * (`--bot`) is not who started it. `needsFull`: saying and answering take a Full device or better; cancelling may be done by any signed-in one.
 */
function steerer(ctx: RouteCtx, job: Job, b: Record<string, unknown> | null, needsFull = false): { ok: true; by: string; owner: boolean } | { ok: false; error: string; status?: number } {
  const owner = ownerSessionRefusal(ctx) === null
  if (owner) return { ok: true, by: 'the owner', owner: true }
  if (dashboardHand(ctx)) {
    if (needsFull && requireFullScope(ctx)) return { ok: false, error: 'this device may look and cancel, but not talk to a job: it needs Full access to do that' }
    return { ok: true, by: ctx.via === 'session' ? 'a signed-in device' : 'the network (sign-in is off)', owner: false }
  }
  const named = typeof b?.bot === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(b.bot) ? b.bot : ''
  // The starter, not the brain it carries (a job from before this was kept has only `agent`).
  const starter = job.startedBy ?? (job.startedByOwner ? undefined : job.agent)
  if (starter) {
    if (named === starter && fromThisComputer(ctx)) return { ok: true, by: named, owner: false }
    return { ok: false, error: `only the agent that started ${job.id} (${starter}) or the owner may steer, answer or cancel it` }
  }
  return { ok: false, error: `${job.id} was started by the owner: only the owner (signed in) may steer, answer or cancel it` }
}

/**
 * The owner's hand AND the Terminal: a job on this computer is a shell here, so it follows the
 * Terminal switch of the whole computer and of the device, like the terminal itself.
 */
async function requireOwnerTerminal(req: Request, ctx: RouteCtx, o: JobRouteOpts): Promise<Response | null> {
  const owner = requireOwner(ctx)
  if (owner) return owner
  const t = await terminalPermission(req, ctx, authDir(homeOf(o)))
  return t.ok ? null : terminalRefusalResponse(t)
}

/**
 * What an owner's queue run is allowed (commands/work-queue.ts): the owner started it from an owner session and its limits
 * were checked then, so each card it takes is made as Run now would be, without the owner's session being there at 3 a.m.
 * `apiKey`: that session may bill an API key. `remainingUsd`: what is left of the run's API-key budget; a job whose cap
 * (worked out here, with the owner's own ceilings) is more than that is refused. Never reachable from a request: only the
 * queue service builds one.
 */
export interface QueueGrant { queue: string; apiKey: boolean; remainingUsd?: number; runner?: RunnerChoice }

/** One card of a queue run as a job, through the same checks as Run now (card, runner, where, package). */
export async function startQueuedJob(o: JobRouteOpts, bot: string, card: string, grant: QueueGrant): Promise<{ ok: true; job: Job } | { ok: false; error: string }> {
  const res = await createJob(new Request('http://127.0.0.1/api/jobs'), { access: 'full', via: 'loopback' }, o, { parsed: { bot, card, ...(grant.runner ? { runner: grant.runner } : {}) }, grant })
  const b = (await res.json().catch(() => null)) as { job?: Job; error?: string } | null
  return res.ok && b?.job ? { ok: true, job: b.job } : { ok: false, error: b?.error ?? `refused (${res.status})` }
}

/** Is a new job working on outside input? Its own label if given; else yes ('agent') unless the owner's signed-in session or an owner-started queue run made it. */
export const outsideOf = (ctx: RouteCtx, queueRun: boolean, label?: string): string | undefined =>
  label ?? (queueRun || ownerSessionRefusal(ctx) === null ? undefined : OWNER_AGENT_OUTSIDE)

type CreateJobOpts = { parsed?: Record<string, unknown>; grant?: QueueGrant; clone?: CloneCaller | undefined }
const autoStarts = new WeakMap<JobService, Promise<unknown>>()

const configOf = (o: JobRouteOpts): Record<string, string> => { try { return loadGlobalConfig(homeOf(o)) } catch { return {} } }

function serialAutoStart<T>(jobs: JobService, start: () => Promise<T>): Promise<T> {
  // Keep a second start from taking the same snapshot before the first has saved its job.
  const result = (autoStarts.get(jobs) ?? Promise.resolve()).then(start)
  const settled = result.catch(() => {})
  autoStarts.set(jobs, settled)
  void settled.then(() => { if (autoStarts.get(jobs) === settled) autoStarts.delete(jobs) })
  return result
}

type PlacedJob = Extract<Placement, { ok: true }>
type JobStart = Parameters<JobService['create']>[0]
const refusePlacement = (p: Extract<Placement, { ok: false }>) =>
  no(p.error, p.invalid ? 400 : 409, p.invalid ? undefined : { reason: 'no-placement' })

const jobAgentDecl = (o: JobRouteOpts, agent: string | undefined) =>
  agent && o.botsDir ? readFile(botEnvPath(o.botsDir, agent), 'utf8').then(parseEnvFile, () => undefined) : undefined

function allowsApiKeyPlacement(b: Record<string, unknown>, card: BoardTask | undefined, agentHarness: string | undefined): boolean {
  if (b.runner !== undefined || b.web === true) return false
  const pick = chooseRunner({ card, agentHarness })
  return pick.ok && pick.from === 'default'
}

/**
 * May this caller start a job on THIS computer? null when yes, else the refusal. The one rule for a named computer and for
 * placement (which never picks this computer for a caller who would then be refused).
 * A job here is a shell with the owner's own git credentials: the owner's hand only. A bot on loopback, a no-terminal or
 * limited device are refused (the network alone, sign-in off, is not a session). On a computer the owner marked trusted, the
 * owner's own agents may start jobs here too (a full-access caller on this computer); a limited or No Terminal device is still
 * refused, and the Terminal switch still applies. A queue run stands in for the owner's session, but not for the Terminal switch.
 */
async function localJobsRefusal(req: Request, ctx: RouteCtx, o: JobRouteOpts, grant: QueueGrant | undefined, clone: CloneCaller | undefined): Promise<Response | null> {
  if (grant) return terminalOn(await loadAuth(authDir(homeOf(o)))) ? null : terminalRefusalResponse({ ok: false, reason: 'instance-off', error: TERMINAL_REFUSAL_TEXT['instance-off'] })
  const trustedHere = await computerTrustedFor(homeOf(o), LOCAL_WORKER)
  const agentHere = trustedHere && ctx.access === 'full' && (ctx.via === 'loopback' || (!!clone && fromThisComputer(ctx)))
  if (agentHere) {
    return terminalOn(await loadAuth(authDir(homeOf(o)))) ? null : terminalRefusalResponse({ ok: false, reason: 'instance-off', error: TERMINAL_REFUSAL_TEXT['instance-off'] })
  }
  return requireOwnerTerminal(req, ctx, o)
}

/** Why this caller may not run jobs here, in words that follow "this computer"; null when it may. */
async function localJobsRefusedWords(req: Request, ctx: RouteCtx, o: JobRouteOpts, grant: QueueGrant | undefined, clone: CloneCaller | undefined): Promise<string | null> {
  const r = await localJobsRefusal(req, ctx, o, grant, clone)
  if (!r) return null
  const text = (await r.clone().json().catch(() => null) as { error?: string } | null)?.error
  return `is not open to this caller for jobs${text ? ` (${text})` : ''}`
}

async function createJob(req: Request, ctx: RouteCtx, o: JobRouteOpts, { parsed, grant, clone }: CreateJobOpts = {}): Promise<Response> {
  const config = configOf(o)
  const auto = readAutoMode(config)
  const ownerCanPlaceApiKey = !grant && !clone && ownerSessionRefusal(ctx) === null
  // A queue run's grant stands in for the owner's session it was started from (only for the API key, which asks for it).
  if (grant?.apiKey) ctx = { ...ctx, access: 'full', via: 'session', scope: 'owner', signIn: true }
  let b = parsed ?? await body(req)
  if (!b) return no('expected a JSON body', 400)
  const extra = typeof b.prompt === 'string' ? b.prompt : ''
  const timeoutSec = typeof b.timeoutSec === 'number' ? b.timeoutSec : DEFAULT_TIMEOUT_S
  const queueTimeoutSec = typeof b.queueTimeoutSec === 'number' && Number.isFinite(b.queueTimeoutSec) ? b.queueTimeoutSec : undefined
  const askedBy = typeof b.bot === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(b.bot) ? b.bot : undefined
  // A clone works for its own agent only: it may not carry another agent's brain or work another agent's card.
  if (clone && askedBy !== undefined && clone.agent !== undefined && askedBy !== clone.agent) return no(`a clone of ${clone.agent} may only start jobs for ${clone.agent}`, 403, { reason: 'clone-other-agent' })
  // Who started it, apart from whose brain it carries (`bot`): the owner's session, or the agent that asked (self-declared, over
  // loopback, like `job answer`; an older caller names only `bot`, which then counts as both).
  // No agent named as the one asking (a terminal with no agent identity, or the dashboard) = the owner's hand, whichever brain `bot` carries.
  const namedStarter = typeof b.startedBy === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(b.startedBy) ? b.startedBy : undefined
  const startedByOwner = !clone && (!!grant || ownerSessionRefusal(ctx) === null || dashboardHand(ctx) || !namedStarter)
  const startedBy = clone ? clone.agent : startedByOwner ? undefined : namedStarter
  // Input from outside the owner: any job made without the owner's signed-in session is outside ('agent') unless it is a queue run
  // the owner started; a caller may only tighten it (a label of its own, for example mail). What such a job proposes is quarantined.
  // The owner's own Run now (a signed-in session) and an owner-started queue run are not outside.
  const label = typeof b.outside === 'string' && /^[a-z0-9-]{1,32}$/.test(b.outside) ? b.outside : undefined
  if (b.outside !== undefined && !label) return no('outside must be a short channel label (lowercase letters, digits, dashes), for example mail', 400)
  const outside = outsideOf(ctx, !!grant, label)
  if (b.kind !== undefined && !(typeof b.kind === 'string' && normalizeKind(b.kind))) return no(`kind must be one of ${WORK_KINDS.join(', ')}`, 400)
  let prompt = extra
  let card: { bot: string; id: string } | undefined
  let cardTask: BoardTask | undefined
  let cardBot: { dir: string; statuses: string[] } | undefined
  let memory: string[] = []
  try { memory = memoryOf(b.memory) } catch (e) { return no(e instanceof Error ? e.message : String(e), 400) }
  if (b.card !== undefined) {
    if (typeof b.card !== 'string' || !b.card.trim()) return no('card must be a card id', 400)
    // The card must be on a board the asking bot may write: its own.
    if (!askedBy) return no('a job from a card needs the asking agent: send {bot}', 400)
    const ref = await resolveBotRef(askedBy, knownBots({ botsDir: o.botsDir, seeyouraiHome: homeOf(o) }))
    if (!ref) return no(`no agent called '${askedBy}' on this computer; add one with: seeyourai agent add`, 404)
    const board = await loadBoard(ref.dir, ref.name)
    const pick = resolveCardId(board.tasks, board.ideas ?? [], b.card, board.prefix, board.prefixAliases)
    if ('error' in pick) return no(pick.error, 404)
    if (pick.idea) return no(`${pick.card.id} is an idea, not in the queue yet`, 400)
    card = { bot: ref.name, id: pick.card.id }
    cardTask = pick.card
    // Run now only starts work that is open and not waiting on the person: a Done card, or one assigned to them, is refused.
    if (parsed) {
      if (isDone(pick.card.status, board.statuses)) return no(`${pick.card.id} is already done: move it back before running it again`, 409)
      if (pick.card.assignee.some(isHuman)) return no(`${pick.card.id} is assigned to you, it is waiting on you: assign it to the agent first`, 409)
    }
    cardBot = { dir: ref.dir, statuses: board.statuses }
    prompt = cardBrief(pick.card, extra)
  }
  // What it needs: a card that asks for nothing reads its `tier:<id>` label; a queued one with no label is a Workhorse job
  // (its runner label, the Agent SDK, is Claude Code only and keeps that).
  let cardTierOnly = false
  if (cardTask && b.tier === undefined && b.model === undefined && b.harness === undefined) {
    const t = cardTier(cardTask) ?? (grant && cardRunner(cardTask) === null ? 'workhorse' : null)
    if (t) { b = { ...b, tier: t }; cardTierOnly = true }
  }
  // Where: what was asked, else the card's own choice (a label `on:<computer>`), else this computer.
  let worker = typeof b.on === 'string' ? b.on.trim().toLowerCase() : ''
  if (!worker && cardTask) worker = cardWorker(cardTask) ?? ''
  // Still nothing said: the SERVER picks (lib/jobs/placement.ts): a connected worker with a free slot and the tool the job needs
  // (Claude Code unless told), the least busy first; this computer only when no worker can take it. Naming `on` still forces one.
  let placed: PlacedJob | undefined
  const vn = needsOf(b.needs)
  if (!vn.ok) return no(vn.error, 400)
  const needs = vn.needs
  const askedWhat = placementRequest(b)
  const agentDecl = await jobAgentDecl(o, askedBy)
  if (ownerCanPlaceApiKey && allowsApiKeyPlacement(b, cardTask, agentDecl?.BOT_HARNESS)) askedWhat.allowApiKey = true
  const tellPlanLimits = async (placement: Placement) => {
    if (!auto || !placement.planSkips?.length) return
    const home = homeOf(o)
    const log = o.log ?? ((line: string) => console.error(line))
    try {
      const agents = card ? [] : await botRefs(knownBots({ botsDir: o.botsDir, seeyouraiHome: home }))
      const agent = card && cardBot ? { name: card.bot, dir: cardBot.dir }
        : agents.find(r => r.name === (askedBy ?? startedBy)) ?? agents.find(r => r.name === config[LEAD_KEY]?.trim()) ?? agents[0]
      if (!agent) {
        log('auto mode: no agent has a main chat for the plan notice')
        return
      }
      const declared = await readFile(botEnvPath(botsDirOf(home), agent.name), 'utf8').then(parseEnvFile, () => undefined)
      const raw = declared ?? await readFile(join(agent.dir, 'config', 'bot.env'), 'utf8').then(parseEnvFile, () => undefined)
      await sendPlanNotices({
        home, agent: agent.name, placement, now: (o.now ?? Date.now)(), log,
        config: { ALERT_TIMEZONE: raw?.ALERT_TIMEZONE ?? config.ALERT_TIMEZONE },
        ...(card && cardBot ? { card: { ...card, dir: cardBot.dir } } : {}),
      })
    } catch (e) {
      log(`auto mode: plan notice failed: ${String(e)}`)
    }
  }
  if (!worker) {
    // A caller who may not run jobs on this computer is never placed on it (it would be refused after being picked).
    const noLocal = await localJobsRefusedWords(req, ctx, o, grant, clone)
    if (noLocal) askedWhat.localRefused = noLocal
    const pk = await placeJob(o, askedWhat, config, askedBy)
    if (!pk.ok) {
      await tellPlanLimits(pk)
      return refusePlacement(pk)
    }
    placed = pk
  }
  const finish = async (result: Awaited<ReturnType<JobService['create']>>) =>
    result.ok
      ? Response.json({ job: (await withWorkerAway([jobView(result.job)], o))[0] }, { status: 201, ...nostore })
      : no(result.error, result.status)

  // A placement that keeps moving while it is prepared is retried a few times, never forever.
  for (let attempt = 0; ; attempt++) {
    if (attempt >= 4) return no('the placement kept changing while the job was prepared: try again', 409, { reason: 'no-placement' })
    const start = await prepareJobStart(req, ctx, o, {
      b, parsed, grant, clone, worker: placed?.computer ?? worker, placed, needs, askedBy, startedBy,
      startedByOwner, label, outside, prompt, timeoutSec, queueTimeoutSec, card, cardTask, cardBot, memory, cardTierOnly, agentDecl,
    })
    if (start instanceof Response) return start
    if (!auto) return finish(await o.jobs.create(start))
    if (start.buildPackage) {
      try { start.preparedPackage = await start.buildPackage(newJobId()) }
      catch (e) { return no(e instanceof Error ? e.message : String(e), 422) }
      delete start.buildPackage
    }
    const result = await serialAutoStart(o.jobs, async () => {
      let final = placed
      if (placed && askedWhat.tier) {
        const fresh = await placeJob(o, askedWhat, config.API_KEY_BUDGET?.trim() ? configOf(o) : config, askedBy)
        if (!fresh.ok) return { refusal: fresh }
        // A different route can change permissions, runner, and package contents. Prepare it outside the chain.
        if (fresh.computer !== placed.computer || fresh.harness !== placed.harness || fresh.model !== placed.model || fresh.tier !== placed.tier
          || fresh.runner !== placed.runner) {
          return { retry: fresh }
        }
        start.placed = placedWords(placedNote(fresh))
        final = fresh
      }
      return { created: await o.jobs.create(start), final }
    })
    if (result.refusal) {
      await tellPlanLimits(result.refusal)
      return refusePlacement(result.refusal)
    }
    if (result.created) {
      if (result.created.ok && result.final) await tellPlanLimits(result.final)
      return finish(result.created)
    }
    placed = result.retry
  }
}

async function prepareJobStart(req: Request, ctx: RouteCtx, o: JobRouteOpts, p: {
  b: Record<string, unknown>
  parsed: CreateJobOpts['parsed']
  grant: CreateJobOpts['grant']
  clone: CreateJobOpts['clone']
  worker: string
  placed: PlacedJob | undefined
  needs: JobNeed[]
  askedBy: string | undefined
  startedBy: string | undefined
  startedByOwner: boolean
  label: string | undefined
  outside: string | undefined
  prompt: string
  timeoutSec: number
  queueTimeoutSec: number | undefined
  card: { bot: string; id: string } | undefined
  cardTask: BoardTask | undefined
  cardBot: { dir: string; statuses: string[] } | undefined
  memory: string[]
  cardTierOnly: boolean
  agentDecl: Record<string, string> | undefined
}): Promise<JobStart | Response> {
  const { b, parsed, grant, clone, placed, needs, askedBy, startedBy, startedByOwner, label, outside, prompt,
    timeoutSec, queueTimeoutSec, card, cardTask, cardBot, memory, cardTierOnly, agentDecl } = p
  let { worker } = p
  if (worker === 'local' || worker === 'this') worker = LOCAL_WORKER
  if (!WORKER_NAME_RE.test(worker)) return no('which worker? send {on: <name>}, or leave it out and the dashboard picks one', 400)
  // A computer named outright must still have what the job needs (the placement only ever picks one that has it).
  if (needs.length && !placed) {
    const c = (await placementCandidates(o)).find(x => x.computer === worker)
    const lack = missingNeed(c ?? {}, needs)
    if (lack) return no(`${worker === LOCAL_WORKER ? 'this computer' : worker} does not report ${NEED_WORDS[lack]}, and the job needs one, so it was not started: ${NEED_FIX[lack]}, or leave out --on and a computer that has one is picked`, 409, { reason: 'no-placement' })
  }
  // A job on this computer is a shell here, with the owner's own git credentials: the owner's hand
  // only. A bot on loopback, a no-terminal or limited device are refused (the network alone, sign-in off, is not a session and is refused here too);
  // jobs for other workers keep the full-access rule above.
  // On a computer the owner marked trusted, the owner's own agents may start jobs here too (a full-access caller on this
  // computer: an agent on loopback). A limited or No Terminal device is still refused, and the Terminal switch still applies.
  if (worker === LOCAL_WORKER) {
    const refused = await localJobsRefusal(req, ctx, o, grant, clone)
    if (refused) return refused
  }
  let repo: string | undefined
  if (b.repo !== undefined) {
    if (typeof b.repo !== 'string') return no('repo must be a URL string', 400)
    const vr = validateRepoUrl(b.repo)
    if (!vr.ok) return no(vr.error, 400)
    repo = vr.url
  }
  let ref: string | undefined
  if (b.ref !== undefined) {
    if (typeof b.ref !== 'string') return no('ref must be a branch, tag, or commit', 400)
    if (!repo) return no('--ref requires --repo', 400)
    const vf = validateRepoRef(b.ref)
    if (!vf.ok) return no(vf.error, 400)
    ref = vf.ref
  }
  const va = validateAllowHosts(b.allowHosts)
  if (!va.ok) return no(va.error, 400)
  const allowHosts = va.hosts
  let harness: JobHarness | undefined
  if (b.harness !== undefined) {
    if (typeof b.harness !== 'string') return no('harness must be a string', 400)
    const h = normalizeJobHarness(b.harness)
    if (!h) return no(`unknown harness '${b.harness}' (${JOB_HARNESSES.join(', ')})`, 400)
    harness = h
  }
  // A tool the placement chose (a model that only one tool lists) stands as if it was asked for.
  if (placed && !harness && placed.harness !== 'claude') harness = placed.harness
  // The primary supports only jobs that use Claude Code's sandbox and private-path rules.
  if (worker === LOCAL_WORKER && harness && !LOCAL_HARNESSES.includes(harness)) {
    return no(`jobs on this computer run with ${LOCAL_HARNESSES.join(' or ')} only: use a worker computer for ${harness}`, 400)
  }
  // Those same harnesses run commands without asking (bypass flags) on the worker: below a signed-in Full device
  // (No Terminal, Chat) they are refused, as the shell is; a caller that is no session (loopback, the network alone with sign-in off) is not asked, as before. A queue run (grant) is the owner's.
  if (!grant && harness && !LOCAL_HARNESSES.includes(harness)) {
    const full = requireFullScope(ctx)
    if (full) return full
  }
  let model: string | undefined
  if (b.model !== undefined) {
    if (typeof b.model !== 'string') return no('model must be a string', 400)
    const vm = validateJobModel(b.model)
    if (!vm.ok) return no(vm.error, 400)
    model = vm.model
  }
  // A tier stands for a model of the tool that runs the job. Asking for both is allowed only for Local, which names no model of its own.
  let tier: string | undefined
  if (b.tier !== undefined) {
    if (typeof b.tier !== 'string') return no('tier must be a string', 400)
    const routes = tierRoutesOf(o)
    // Placed: the route the placement chose. Not placed (a worker was named): the first route this tier has for the tool asked, else Claude Code's.
    const rt = placed?.tier ? { ok: true as const, tier: parseTier(b.tier) ?? placed.tier, harness: placed.harness, model: placed.model } : resolveTier(b.tier, harness, undefined, routes)
    if (!rt.ok) return no(rt.error, 400)
    if (model && rt.model) return no('ask for a tier or a model, not both', 400)
    tier = rt.tier
    harness ??= rt.harness === 'claude' ? undefined : rt.harness
    if (rt.model) model = rt.model
    // A harness the tier implied (Local = Ollama) meets the same checks as one asked for by name.
    if (harness && !LOCAL_HARNESSES.includes(harness)) {
      if (worker === LOCAL_WORKER) return no(`jobs on this computer run with ${LOCAL_HARNESSES.join(' or ')} only: use a worker computer for ${harness}`, 400)
      if (!grant) { const full = requireFullScope(ctx); if (full) return full }
    }
  }
  // A repo is untrusted content: its job needs a tool that runs it in a sandbox. Codex and Antigravity jobs run with theirs off.
  if (repo && harness && !REPO_HARNESSES.includes(harness)) return no(repoHarnessRefusal(harness), 400, { reason: 'unsandboxed-harness' })
  // Network hosts: only for the tools whose sandbox is the one that carries them, never for a job on outside input,
  // and a host off the install-wide list needs the owner's signed-in session (an agent may ask only for listed ones).
  if (allowHosts.length) {
    const h = harness ?? 'claude'
    if (h !== 'claude' && h !== 'ollama') return no(`--allow-host works for Claude Code and Ollama jobs only; ${h} runs under its own sandbox and would ignore it`, 400)
    if (label) return no('a job on outside input (an outside label) cannot be given network hosts', 403)
    const listed = await loadAllowedHosts(homeOf(o))
    const extra = allowHosts.filter(x => !listed.includes(x))
    if (extra.length && ownerSessionRefusal(ctx) !== null) return no(`only the owner's signed-in session may allow ${extra.join(', ')} (on the owner's allowed list: ${listed.length ? listed.join(', ') : 'none'}). Ask the owner to add it to the allowed hosts list in the signed-in dashboard, or to run the job themselves`, 403, { reason: 'owner-only' })
  }
  // A setup command (`--setup`) runs on the worker with network, before the agent: the owner's signed-in session only, for a
  // repo on the list of repos trusted to install (lib/jobs/setup-phase.ts). A repo's own .seeyourai/job.json needs no flag.
  let setupRun: string | undefined
  if (b.setup !== undefined) {
    const why = setupRunProblem(b.setup)
    if (why) return no(`setup ${why}`, 400)
    if (!repo) return no('--setup needs --repo: setup runs in the repo checkout', 400)
    if (label) return no('a job on outside input (an outside label) cannot be given a setup command', 403)
    if (ownerSessionRefusal(ctx) !== null) return no('only the owner\'s signed-in session may give a job a setup command (--setup): it runs on the worker with network. Ask the owner to run the job, or put the command in the repo\'s .seeyourai/job.json', 403, { reason: 'owner-only' })
    // (A job on outside input never reaches here: refused above.)
    if (!await jobTrustedComputer(homeOf(o), { worker, ...(outside ? { outside } : {}) }) && !trustedForSetup(await loadTrustedRepos(homeOf(o)), repo)) return no(`${repo} is not on the list of repos trusted to install (over https or ssh), so no setup runs for it. Add it first: seeyourai job repos allow <url> (or Computers, "Repos trusted to install", signed in)`, 409, { reason: 'not-trusted' })
    setupRun = b.setup as string
  }
  // A tool named (or implied) with no credit left on the computer it would run on: fail now with the meter's reason, not after a start.
  if (harness && !placed) {
    const c = (await placementCandidates(o)).find(x => x.computer === worker)
    const why = c?.outOfCredit?.[harness]
    if (why) return no(`${HARNESS_NAMES[harness]} on ${worker === LOCAL_WORKER ? 'this computer' : worker} has no credit left (${why}): pick another tool or computer, or wait for it`, 409, { reason: 'out-of-credit' })
  }
  // The runner: what was asked, the card's label, the agent's "Runs on", auto placement, then Claude Code.
  let asked: RunnerChoice | undefined
  if (b.runner !== undefined) {
    if (!isRunnerChoice(b.runner)) return no(`runner must be one of ${RUNNER_CHOICES.join(', ')}`, 400)
    asked = b.runner
  }
  // An Ollama job uses the Claude Code binary with the worker's local model.
  const agentHarness = harness === 'ollama' ? undefined : agentDecl?.BOT_HARNESS
  const pick = chooseRunner({ asked, card: cardTask, agentHarness, placed: placed?.runner })
  if (!pick.ok) return no(pick.error, 400)
  // Web search (`--web`): the owner's say only, as a setup command is. It runs on Anthropic's side (no network is opened on the
  // worker), but what the job reads could go out in a search, and what comes back is outside input. Claude Code by `claude -p` only.
  // WebFetch is never given (Claude Code fetches the page from the worker, which could reach this computer or the LAN).
  if (b.webFetch !== undefined && b.webFetch !== false) return no('web fetch (--web-fetch) is not available yet: Claude Code fetches each page from the worker itself, outside the job\'s sandbox, so it could reach this computer, the LAN or the tailnet. Use --web (web search, which runs on Anthropic\'s side), or --allow-host for the hosts the job must reach', 400, { reason: 'web-fetch-off' })
  if (b.web !== undefined && typeof b.web !== 'boolean') return no('web must be true or false', 400)
  const web = b.web === true
  if (web) {
    if (harness && harness !== 'claude') return no(`--web works for Claude Code jobs only: web search is a tool of Anthropic's API, and ${HARNESS_NAMES[harness]} would not have it`, 400)
    if (label) return no('a job on outside input (an outside label) cannot be given web search', 403)
    if (ownerSessionRefusal(ctx) !== null) return no('only the owner\'s signed-in session may give a job web search (--web). Ask the owner to run the job with --web, or to do the web part for you. No job was started', 403, { reason: 'owner-only' })
  }
  // An API key pays for this job. Who is asking is self-declared for an agent (`bot`), so only the owner's own signed-in
  // session may start one: an agent cannot bill its own key, another agent's, or this computer's jobs key by asking.
  if (pick.runner === 'agent-sdk' && ownerSessionRefusal(ctx) !== null) return no('a job billed to an API key can only be started from the owner\'s signed-in session (the Run now button, or the dashboard): an agent cannot start one. An agent whose Runs on is the Agent SDK must send runner: claude-code to start its own jobs', 403)
  if (pick.runner === 'agent-sdk' && harness && harness !== 'claude') return no(`the Agent SDK runner runs Claude Code jobs only, not ${harness}`, 400)
  if (pick.runner === 'agent-sdk' && web) return no('--web is not available with the Agent SDK runner: run the job with runner claude-code', 400)
  let billing: JobBilling | undefined
  if (b.billing !== undefined) {
    if (typeof b.billing !== 'string' || !(JOB_BILLINGS as readonly string[]).includes(b.billing)) return no(`billing must be one of ${JOB_BILLINGS.join(', ')}`, 400)
    billing = b.billing as JobBilling
  }
  // The agent package: instructions, skills, card, MCP list and chosen notes of the asking bot. A job
  // with a repo gets it too (read-only, outside the checkout: nothing of it can be committed). One run
  // by another harness than Claude Code or Ollama goes without one; asking for notes for such a job
  // is refused rather than dropped.
  const packable = !harness || harness === 'claude' || harness === 'ollama'
  if (!packable && memory.length) return no('--memory needs a job run by Claude Code or Ollama', 400)
  const agentRef = askedBy && packable ? await resolveBotRef(askedBy, knownBots({ botsDir: o.botsDir, seeyouraiHome: homeOf(o) })) : null
  if (!agentRef && memory.length) return no('--memory needs the asking agent: send {bot}', 400)
  const buildPackage = agentRef
    ? async (jobId: string) => (o.buildPackage ?? buildAgentPackage)({ id: agentRef.name, name: agentRef.name, dir: agentRef.dir }, cardTask, memory, { jobId, brief: prompt, ...(await relatedCardsOf(agentRef.dir, agentRef.name, prompt, cardTask ? [cardTask.id] : [])), now: (o.now ?? Date.now)(), sharedMemoryDir: join(dirname(agentRef.dir), 'shared', 'memory'), worker, primary: primaryName(), tools: JOB_TOOL_NAMES, ...(repo ? { repo: true } : {}), ...(web ? { web: true } : {}), ...(typeof b.state === 'string' && b.state.trim() ? { state: b.state } : {}), messages: await gatherRecentMessages(homeOf(o), agentRef.name, { now: (o.now ?? Date.now)() }) })
    : undefined
  // An API-key job the owner pressed Run now on: refused if its caps are now higher than the ones the page showed.
  const limits = pick.runner === 'agent-sdk' ? jobLimits({ ...(cardTask ? { card: cardTask } : {}), ...(agentDecl ? { decl: agentDecl } : {}), owner: await readOwnerLimits(homeOf(o)) }) : undefined
  if (limits && ((typeof b.shownBudgetUsd === 'number' && limits.maxBudgetUsd > b.shownBudgetUsd) || (typeof b.shownTurns === 'number' && limits.maxTurns > b.shownTurns))) {
    return no('the limits changed since you looked, check and press again', 409)
  }
  // A queue run's budget is held to the same caps (the owner's ceilings included): one source of truth.
  if (grant && limits && grant.remainingUsd !== undefined && limits.maxBudgetUsd > grant.remainingUsd + 0.005) {
    return no(`its API-key cap ($${limits.maxBudgetUsd.toFixed(2)}) does not fit in what is left of the queue's budget ($${grant.remainingUsd.toFixed(2)})`, 409)
  }
  return {
    worker, prompt, timeoutSec,
    ...(queueTimeoutSec !== undefined ? { queueTimeoutSec } : {}),
    ...(buildPackage ? { buildPackage } : {}),
    ...(placed?.runner === 'agent-sdk' ? { billing: 'api-key' as const } : billing ? { billing } : {}),
    ...(limits ? { runner: 'agent-sdk' as const, ...limits } : {}),
    ...(repo ? { repo } : {}),
    ...(ref ? { ref } : {}),
    ...(allowHosts.length ? { allowHosts } : {}),
    ...(setupRun ? { setupRun } : {}),
    ...(web ? { web: true } : {}),
    ...(needs.length ? { needs } : {}),
    ...(harness ? { harness } : {}),
    ...(model ? { model } : {}),
    ...(tier ? { tier } : {}),
    // Stored without the worker's age ("last seen 3m ago"): that is only true the moment it was placed.
    ...(placed ? { placed: placedWords(placedNote(placed)) } : {}),
    asked: [...(typeof b.on === 'string' && b.on.trim() ? ['host'] : cardTask && cardWorker(cardTask) ? ['host (card label)'] : []), ...(b.tier !== undefined && !cardTierOnly ? ['tier'] : []), ...(b.model !== undefined ? ['model'] : []), ...(b.harness !== undefined ? ['tool'] : []), ...(askedBy ? ['brain'] : [])],
    ...(askedBy ? { askedBy } : {}),
    ...(startedBy ? { startedBy } : {}),
    ...(startedByOwner ? { startedByOwner: true } : {}),
    ...(clone ? { startedByClone: clone.id, ...(clone.job ? { parent: clone.job } : {}) } : {}),
    ...(outside ? { outside } : {}),
    ...(card ? { card } : {}),
    // The kind of work, kept on the job: what was asked (--kind), else the card's own, else none.
    ...((normalizeKind(typeof b.kind === 'string' ? b.kind : null) ?? kindOfLabels(cardTask?.labels)) ? { workKind: (normalizeKind(typeof b.kind === 'string' ? b.kind : null) ?? kindOfLabels(cardTask?.labels))! } : {}),
    ...(grant ? { queue: grant.queue } : {}),
    // The card is In Progress while its job is open: moved inside the jobs chain, right after the job is saved, so the
    // board says so before anything can end the job.
    ...(parsed && card && cardBot ? { afterCreate: () => startCard(cardBot, card, ctx, o) } : {}),
  }
}

/** The owner's tier routes (install-wide, in the global config), or the defaults. */
export function tierRoutesOf(o: JobRouteOpts): TierRoutes {
  try { return readTierRoutes(loadGlobalConfig(homeOf(o))) } catch { return TIER_ROUTES }
}

/** What a job needs of its computer (`needs`: one name or a list, each one of JOB_NEEDS); none when absent. */
export function needsOf(raw: unknown): { ok: true; needs: JobNeed[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, needs: [] }
  const list = typeof raw === 'string' ? raw.split(',') : Array.isArray(raw) ? raw : null
  if (!list || list.length > JOB_NEEDS.length * 2) return { ok: false, error: `needs must be one of ${JOB_NEEDS.join(', ')}, or a list of them` }
  const out: JobNeed[] = []
  for (const x of list) {
    const n = typeof x === 'string' ? x.trim().toLowerCase() : ''
    if (!(JOB_NEEDS as readonly string[]).includes(n)) return { ok: false, error: `unknown need '${typeof x === 'string' ? x.trim().slice(0, 40) : String(x)}' (${JOB_NEEDS.join(', ')})` }
    if (!out.includes(n as JobNeed)) out.push(n as JobNeed)
  }
  return { ok: true, needs: out }
}

function placementRequest(b: Record<string, unknown>): PlacementRequest {
  const h = typeof b.harness === 'string' && b.harness.trim() ? normalizeJobHarness(b.harness) ?? b.harness.trim() : undefined
  const vn = needsOf(b.needs)
  return {
    ...(vn.ok && vn.needs.length ? { needs: vn.needs } : {}),
    ...(typeof b.tier === 'string' && b.tier.trim() ? { tier: b.tier.trim() } : {}),
    ...(typeof b.model === 'string' && b.model.trim() ? { model: b.model.trim() } : {}),
    ...(h ? { harness: h } : {}),
  }
}

/** The computers a job could run on now: this one (when jobs here are on and a slot is free) and each enrolled worker (when connected). */
/** The tools of a computer's AI setup whose meter shows no credit, by job harness. Unknown or old readings name nothing. */
export function creditOf(setup: AiSetup | null | undefined, now: number): Partial<Record<JobHarness, string>> {
  const out: Partial<Record<JobHarness, string>> = {}
  for (const t of setup?.tools ?? []) {
    const key = t.id === 'claude-code' ? 'claude' : t.id
    if (!(JOB_HARNESSES as readonly string[]).includes(key)) continue
    const why = t.installed ? outOfCreditReason(t.usage, now, setup!.readAt) : null
    if (why) out[key as JobHarness] = why
  }
  return out
}

/** The tools of a computer's AI setup with under 10% of their plan left, by job harness ("7% left"). */
export function lowCreditOf(setup: AiSetup | null | undefined, now: number): Partial<Record<JobHarness, string>> {
  const out: Partial<Record<JobHarness, string>> = {}
  for (const t of setup?.tools ?? []) {
    const key = t.id === 'claude-code' ? 'claude' : t.id
    if (!(JOB_HARNESSES as readonly string[]).includes(key) || !t.installed) continue
    const why = lowCreditReason(t.usage, now, setup!.readAt)
    if (why) out[key as JobHarness] = why
  }
  return out
}

/** The installed tools of a computer's AI setup that say they are not signed in (an unknown state names nothing). */
export function signedOutOf(setup: AiSetup | null | undefined): Partial<Record<JobHarness, true>> {
  const out: Partial<Record<JobHarness, true>> = {}
  for (const t of setup?.tools ?? []) {
    const key = t.id === 'claude-code' ? 'claude' : t.id
    if ((JOB_HARNESSES as readonly string[]).includes(key) && t.installed && t.signedIn === null) out[key as JobHarness] = true
  }
  return out
}

export async function placementCandidates(o: JobRouteOpts): Promise<PlacementCandidate[]> {
  return (await placementSnapshot(o, configOf(o))).candidates
}

async function placeJob(o: JobRouteOpts, request: PlacementRequest, config: Record<string, string>, agent?: string): Promise<Placement> {
  const snapshot = await placementSnapshot(o, config, !!request.tier, request.allowApiKey ? { agent } : undefined)
  if (snapshot.error) return { ok: false, error: snapshot.error }
  let routes: TierRoutes
  try { routes = readTierRoutes(config) } catch { routes = TIER_ROUTES }
  return pickPlacement(request, snapshot.candidates, routes, snapshot.auto)
}

async function placementSnapshot(o: JobRouteOpts, config: Record<string, string>, tierPlacement = true, apiKey?: { agent?: string }): Promise<{
  candidates: PlacementCandidate[]
  auto?: AutoPlacement
  error?: string
}> {
  const autoMode = tierPlacement && readAutoMode(config)
  const budget = parseApiKeyBudget(autoMode ? config.API_KEY_BUDGET ?? '' : '')
  const sdkComputers: string[] = []
  const out: PlacementCandidate[] = []
  const reports: AiSetup[] = []
  const report = (candidate: PlacementCandidate, setup?: AiSetup | null) => {
    if (!autoMode) return
    const tools = (setup?.tools ?? []).filter(t => t.installed)
    for (const h of candidate.harnesses) {
      if (h === 'ollama') continue
      const id = h === 'claude' ? 'claude-code' : h
      // Older workers have no AI setup report. They still have a pool with an unknown meter.
      if (!tools.some(t => t.id === id)) tools.push({ id, installed: { version: null }, signedIn: 'unknown', usage: null, models: [] })
    }
    reports.push({ computer: candidate.computer, readAt: setup?.readAt ?? '', tools })
  }
  const nowMs = (o.now ?? Date.now)()
  const localVersion = (() => { try { return o.localVersion ? o.localVersion() : assets().build()?.version ?? repoVersion(assets().root()).version } catch { return null } })()
  const localSetup = await o.readAiSetup?.().catch(() => null)
  const localCredit = creditOf(localSetup, nowMs)
  const withCredit = <T extends PlacementCandidate>(c: T, credit: Partial<Record<JobHarness, string>>, setup?: AiSetup | null): T => {
    const low = lowCreditOf(setup, nowMs)
    const out = signedOutOf(setup)
    return { ...c, ...(Object.keys(credit).length ? { outOfCredit: credit } : {}), ...(Object.keys(low).length ? { lowCredit: low } : {}), ...(Object.keys(out).length ? { signedOut: out } : {}) }
  }
  const localBrowser = await (o.localBrowser ?? (() => hasUsableBrowser({ env: process.env, userHome: homedir(), platform: platform() })))().catch(() => false)
  const open = await o.jobs.list()
  // Job slots only: live instances and clones have their own limits (the same count claimNext uses).
  const busyOn = (w: string) => open.filter(j => j.worker === w && !j.instance && !j.clone && (j.status === 'claimed' || j.status === 'running')).length
  if (!o.localJobs) {
    // No runner to ask here (a daemon without one): this computer stays the default, and the job service says if it cannot take it.
    out.push(withCredit({ computer: LOCAL_WORKER, local: true, harnesses: LOCAL_HARNESSES as PlacementCandidate['harnesses'], busy: 0, available: true, browser: localBrowser }, localCredit, localSetup))
  } else {
    const st = await o.localJobs.status()
    // Auto: room on the machine now (null: it could not be read, so one job at a time).
    const free = st.room === null || st.room === undefined ? st.running.length === 0 : st.room > 0
    out.push(withCredit({
      computer: LOCAL_WORKER, local: true, harnesses: LOCAL_HARNESSES as PlacementCandidate['harnesses'], busy: st.running.length, browser: localBrowser,
      available: st.enabled && free,
      ...(!st.enabled ? { unavailable: 'has jobs turned off' } : !free ? { unavailable: 'has no room now (memory or CPU)' } : {}),
    }, localCredit, localSetup))
  }
  report(out[0]!, localSetup)
  const aDir = authDir(o.seeyouraiHome)
  for (const w of (await loadWorkers(aDir)).workers) {
    if (o.hidden?.({ name: w.name })) continue // a hidden computer takes no work from here, so it is never a candidate
    const cached = o.workerCommands ? await o.workerCommands.cachedInfo(w.name, w.tokenHash) : { info: null, lastSeen: null, connected: false }
    const hs = cached.info?.harnesses
    const models: Partial<Record<JobHarness, string[]>> = {}
    for (const t of cached.info?.aiSetup?.tools ?? []) {
      const key = t.id === 'claude-code' ? 'claude' : t.id
      if (t.models.length && (JOB_HARNESSES as readonly string[]).includes(key)) models[key as JobHarness] = t.models.map(m => m.id)
    }
    // Not connected this moment: say for how long, and when it was heard from lately (or has a job of its own open) a job
    // placed now waits in its queue for it rather than being refused.
    const busy = busyOn(w.name)
    const slots = workerSlots(w)
    const away = cached.connected ? null : cached.lastSeen === null ? 'has not connected yet' : `is not connected (last seen ${ago(nowMs - cached.lastSeen)})`
    const queueable = !cached.connected && (busy > 0 || (cached.lastSeen !== null && nowMs - cached.lastSeen < BRIEFLY_AWAY_MS))
    // A worker that cannot run jobs (paused by a failed self-check, behind this version) is never picked, not even to queue.
    const unfit = workerUnfit(cached.info, localVersion)
    const onlyBehind = cached.connected && !!unfit && workerUnfit(cached.info) === null && workerBehind(cached.info, localVersion)
    const known = cached.connected || queueable
    // A worker on an older version reports no meters: nothing is known, so nothing is greyed out.
    out.push(withCredit({
      computer: w.name, harnesses: hs ? JOB_HARNESSES.filter(h => hs[h]) : ['claude'], models, busy, slots,
      ...(cached.info?.browser === true ? { browser: true } : {}),
      available: cached.connected && !unfit,
      ...(onlyBehind ? { behind: true as const } : {}),
      ...(unfit ? { unavailable: unfit, unfit: true as const } : away ? { unavailable: away } : {}), ...(queueable && !unfit ? { queueable: true } : {}),
    }, known ? creditOf(cached.info?.aiSetup, nowMs) : {}, known ? cached.info?.aiSetup : null))
    report(out[out.length - 1]!, cached.info?.aiSetup)
    if (apiKey && known && hs?.claude && cached.info?.jobsApiKey === true) sdkComputers.push(w.name)
  }
  if (!autoMode) return { candidates: out }

  const names = parsePlanNames(config.PLAN_NAMES ?? '')
  const nameSettings = 'names' in names ? names : {}
  const plans = await plansFromAiSetup(reports, nameSettings)
  const caps = parsePlanCaps(config.PLAN_CAPS ?? '')
  const hardWork = config.PLAN_HARD_WORK === undefined ? null : parsePlanHardWork(config.PLAN_HARD_WORK)
  if ('error' in budget) return { candidates: out, error: budget.error }
  if (budget.budget && budget.budget.startsAt === undefined) {
    return { candidates: out, error: 'API_KEY_BUDGET needs a start date after the expiry field (amount in USD, expiry YYYY-MM-DD, start YYYY-MM-DD)' }
  }
  const keyPlan = budget.budget && apiKeyPlan(budget.budget, open, sdkComputers, nameSettings, nowMs)
  if (keyPlan) {
    const localKey = apiKey && await findJobApiKey({ home: homeOf(o), agent: apiKey.agent, local: true }).catch(() => null)
    plans.push(localKey ? { ...keyPlan, computers: [...keyPlan.computers, LOCAL_WORKER] } : keyPlan)
  }
  // A plan named in the order but not seen now (its computer hidden, its tool signed out) is skipped here, never a refusal of every job.
  const seen = new Set<string>(['*', ...plans.map(p => p.name), ...Object.values('names' in names ? names.names : {})])
  const order = parsePlanOrder((config.PLAN_ORDER ?? '').split(/[,\n]/).map(n => n.trim()).filter(n => seen.has(n)).join(','), [...seen])
  const byComputer = new Map(out.map(c => [c.computer, c]))
  for (const plan of plans) {
    if (plan.id === API_KEY_PLAN_ID) continue
    const h = plan.tool === 'claude-code' ? 'claude' : plan.tool
    for (const computer of plan.computers) (byComputer.get(computer)!.planIds ??= {})[h] = plan.id
  }
  if ('error' in names) return { candidates: out, error: names.error }
  if ('error' in order) return { candidates: out, error: order.error }
  if ('error' in caps) return { candidates: out, error: caps.error }
  if (hardWork && 'error' in hardWork) return { candidates: out, error: hardWork.error }

  const openJobs = new Map<string, number>()
  for (const job of open) {
    if (isFinal(job.status)) continue
    if (keyPlan && job.runner === 'agent-sdk') {
      openJobs.set(keyPlan.id, (openJobs.get(keyPlan.id) ?? 0) + 1)
      continue
    }
    const harness = job.harness ?? 'claude'
    const id = byComputer.get(job.worker)?.planIds?.[harness]
    if (id && job.runner === 'agent-sdk') continue
    const key = id ?? unmeteredPlanKey(job.worker, harness)
    openJobs.set(key, (openJobs.get(key) ?? 0) + 1)
  }
  return {
    candidates: out,
    auto: { plans: new Map(plans.map(p => [p.id, p])), openJobs, settings: { ...order, ...caps, ...hardWork }, now: nowMs },
  }
}

async function previewPlacement(req: Request, ctx: RouteCtx, o: JobRouteOpts, clone?: CloneCaller): Promise<Response> {
  let b = await body(req)
  if (!b) return no('expected a JSON body', 400)
  const config = configOf(o)
  const budgeted = readAutoMode(config) && !!config.API_KEY_BUDGET?.trim()
  let cardTask: BoardTask | undefined
  const askedBy = typeof b.bot === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(b.bot) ? b.bot : undefined
  // A card's own label is where it runs: that is not a choice to make.
  if (askedBy && typeof b.card === 'string' && b.card) {
    const ref = await resolveBotRef(askedBy, knownBots({ botsDir: o.botsDir, seeyouraiHome: homeOf(o) }))
    if (!ref) return no(`no agent called '${askedBy}' on this computer; add one with: seeyourai agent add`, 404)
    const board = await loadBoard(ref.dir, ref.name)
    const pick = resolveCardId(board.tasks, board.ideas ?? [], b.card, board.prefix, board.prefixAliases)
    if ('error' in pick) return no(pick.error, 404)
    cardTask = pick.card
    const label = cardWorker(pick.card)
    if (label) return Response.json({ ok: true, computer: label === 'local' || label === 'this' ? LOCAL_WORKER : label, label: true, reason: "the card's label says so" }, nostore)
  }
  if (budgeted && cardTask && b.tier === undefined && b.model === undefined && b.harness === undefined) {
    const tier = cardTier(cardTask)
    if (tier) b = { ...b, tier }
  }
  const request = placementRequest(b)
  const noLocal = await localJobsRefusedWords(req, ctx, o, undefined, clone)
  if (noLocal) request.localRefused = noLocal
  if (budgeted && ownerSessionRefusal(ctx) === null && request.tier) {
    const decl = await jobAgentDecl(o, askedBy)
    request.allowApiKey = allowsApiKeyPlacement(b, cardTask, decl?.BOT_HARNESS)
  }
  const pk = await placeJob(o, request, config, askedBy)
  // A refusal is an answer, not an error: `why`, because a page treats any `error` field as a failed call.
  const { planSkips: _skips, ...preview } = pk
  if (!preview.ok) return Response.json({ ok: false, why: preview.error }, nostore)
  const { fallback: _fallback, ...pick } = preview
  return Response.json(pick, nostore)
}

/**
 * What a press of Run now would cost and be paid with, before the press: the runner (the same order createJob uses), the
 * caps, and where the key comes from. Nothing is made, and no key is read out: only where it is from.
 */
async function sdkTerms(url: URL, o: JobRouteOpts): Promise<Response> {
  const bot = url.searchParams.get('bot') ?? ''
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(bot)) return no('which agent? send ?bot=', 400)
  const ref = await resolveBotRef(bot, knownBots({ botsDir: o.botsDir, seeyouraiHome: homeOf(o) }))
  if (!ref) return no(`no agent called '${bot}' on this computer; add one with: seeyourai agent add`, 404)
  let cardTask: BoardTask | undefined
  const cardId = url.searchParams.get('card')
  if (cardId) {
    const board = await loadBoard(ref.dir, ref.name)
    const pick = resolveCardId(board.tasks, board.ideas ?? [], cardId, board.prefix, board.prefixAliases)
    if ('error' in pick) return no(pick.error, 404)
    if (!pick.idea) cardTask = pick.card
  }
  const decl = o.botsDir ? await readFile(botEnvPath(o.botsDir, ref.name), 'utf8').then(parseEnvFile, () => undefined) : undefined
  const askedRaw = url.searchParams.get('runner') ?? undefined
  if (askedRaw !== undefined && !isRunnerChoice(askedRaw)) return no(`runner must be one of ${RUNNER_CHOICES.join(', ')}`, 400)
  const pick = chooseRunner({ ...(askedRaw ? { asked: askedRaw } : {}), ...(cardTask ? { card: cardTask } : {}), ...(decl?.BOT_HARNESS ? { agentHarness: decl.BOT_HARNESS } : {}) })
  if (!pick.ok || pick.runner !== 'agent-sdk') return Response.json({ billed: false }, nostore)
  const limits = jobLimits({ ...(cardTask ? { card: cardTask } : {}), ...(decl ? { decl } : {}), owner: await readOwnerLimits(homeOf(o)) })
  const worker = (cardTask && cardWorker(cardTask)) || LOCAL_WORKER
  let keyFrom: 'agent' | 'jobs' | 'none' | 'worker' = 'worker'
  let problem: string | undefined
  if (decl) { try { agentAllowsJobsFrom(decl, undefined) } catch (e) { problem = e instanceof Error ? e.message : String(e) } } // the real rule (BOT_JOBS_FROM=*), not a vague "no key"
  if (worker === LOCAL_WORKER) {
    keyFrom = await findJobApiKey({ home: homeOf(o), agent: ref.name, local: true }).then(f => (f ? (f.from === 'this computer' ? 'jobs' : 'agent') : 'none'), (e: unknown) => { problem ??= e instanceof Error ? e.message : String(e); return 'none' as const })
  }
  return Response.json({ billed: true, ...limits, keyFrom, ...(problem ? { problem } : {}), ...(worker === LOCAL_WORKER ? {} : { worker }) }, nostore)
}

/** Move the card to In Progress, as the person when they pressed Run now. A card already there, or a board with no such lane, stays. */
async function startCard(b: { dir: string; statuses: string[] }, card: { bot: string; id: string }, ctx: RouteCtx, o: JobRouteOpts): Promise<void> {
  const lane = inProgressLane(b.statuses)
  if (!lane) return
  try {
    const now = new Date((o.now ?? Date.now)())
    const board = await loadBoard(b.dir, card.bot)
    if (board.tasks.find(t => t.id === card.id)?.status === lane) return
    await changeBoard(b.dir, { action: 'move', id: card.id, status: lane, why: 'Run now' }, now, isOwnerSession(ctx) ? HUMAN : 'Run now', { bot: card.bot, by: isOwnerSession(ctx) ? 'person' : 'bot' })
  } catch (e) {
    ;(o.log ?? ((l: string) => console.error(l)))(`daemon: jobs: could not move ${card.id} to ${lane}: ${e instanceof Error ? e.message : String(e)}`)
  }
}

function memoryOf(raw: unknown): string[] {
  if (raw === undefined) return []
  if (typeof raw === 'string') return parseMemoryList(raw)
  if (Array.isArray(raw) && raw.every(x => typeof x === 'string')) return parseMemoryList(raw.join(','))
  throw new PackageError('memory must be a list of note names')
}

/** This computer's own name, for the words a job reads about where its agent lives. */
const primaryName = (): string => hostname().replace(/\.local$/i, '')

/** `seeyourai job package`: what would be sent for this agent, card and notes, built the way a job's is, and not sent. */
async function previewPackage(b: Record<string, unknown> | null | undefined, o: JobRouteOpts, content: boolean): Promise<Response> {
  const bot = typeof b?.bot === 'string' ? b.bot : ''
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(bot)) return no('which agent? send {bot}', 400)
  const ref = await resolveBotRef(bot, knownBots({ botsDir: o.botsDir, seeyouraiHome: homeOf(o) }))
  if (!ref) return no(`no agent called '${bot}' on this computer; add one with: seeyourai agent add`, 404)
  let cardTask: BoardTask | undefined
  if (b?.card !== undefined) {
    if (typeof b.card !== 'string' || !b.card.trim()) return no('card must be a card id', 400)
    const board = await loadBoard(ref.dir, ref.name)
    const pick = resolveCardId(board.tasks, board.ideas ?? [], b.card, board.prefix, board.prefixAliases)
    if ('error' in pick) return no(pick.error, 404)
    if (pick.idea) return no(`${pick.card.id} is an idea, not in the queue yet`, 400)
    cardTask = pick.card
  }
  let built: BuiltPackage
  try {
    const text = typeof b?.prompt === 'string' ? b.prompt : ''
    built = await buildAgentPackage({ id: ref.name, name: ref.name, dir: ref.dir }, cardTask, memoryOf(b?.memory), { jobId: 'j-preview', ...(await relatedCardsOf(ref.dir, ref.name, text, cardTask ? [cardTask.id] : [])), now: (o.now ?? Date.now)(), sharedMemoryDir: join(dirname(ref.dir), 'shared', 'memory'), ...(typeof b?.on === 'string' && b.on.trim() ? { worker: b.on.trim().toLowerCase() } : {}), primary: primaryName(), tools: JOB_TOOL_NAMES, messages: await gatherRecentMessages(homeOf(o), ref.name, { now: (o.now ?? Date.now)() }) })
  } catch (e) {
    return no(e instanceof Error ? e.message : String(e), e instanceof PackageError ? 422 : 500)
  }
  return Response.json(packageView(built, { content }), nostore)
}

/**
 * A file a job brought back, from the dashboard's own address. It came from another computer, so it is never served as a page:
 * only the shown list (pictures, mp4 and webm) goes out as its own type, for an <img> or a <video>; everything else (HTML,
 * SVG, a zip) is application/octet-stream as an attachment. nosniff, and a sandbox with nothing allowed, either way. Ranges
 * are answered, so a video can be played and sought. Opened without following a link, and only a plain file.
 */
export async function outputResponse(path: string, name: string, range: string | null, download: boolean): Promise<Response> {
  const fh = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null)
  if (!fh) return no('no such file', 404)
  const st = await fh.stat().catch(() => null)
  await fh.close().catch(() => {})
  if (!st || !st.isFile()) return no('no such file', 404)
  const shown = !download && shownKind(name) !== null
  const headers: Record<string, string> = {
    'content-type': shown ? servedType(name) : 'application/octet-stream',
    'accept-ranges': 'bytes',
    'cache-control': 'private, no-store',
    'x-content-type-options': 'nosniff',
    // As chat attachments (commands/chat.ts): a picture or a video opened in its own tab loads; a video needs allow-same-origin there
    // (Chrome gives a bare sandbox's media document an opaque origin), which is harmless without allow-scripts, never granted.
    'content-security-policy': `${shown && shownKind(name) === 'video' ? 'sandbox allow-same-origin' : 'sandbox'}; default-src 'none'; img-src 'self'; media-src 'self'`,
    'cross-origin-resource-policy': 'same-origin',
    ...(shown ? {} : { 'content-disposition': contentDisposition(name) ?? 'attachment' }),
  }
  const r = parseRange(range, st.size)
  if (r === 'unsatisfiable') return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${st.size}` } })
  const f = Bun.file(path)
  if (r) return new Response(f.slice(r.start, r.end + 1), { status: 206, headers: { ...headers, 'content-range': `bytes ${r.start}-${r.end}/${st.size}`, 'content-length': String(r.end - r.start + 1) } })
  return new Response(f, { headers: { ...headers, 'content-length': String(st.size) } })
}
