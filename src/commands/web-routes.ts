// The dashboard's web routes: the sign-in page and its API, the router's own sign-in
// check when no daemon gate stands in front, device approval, then each area's
// routes in turn (the *-routes.ts files). The daemon serves it (daemon.ts).

import { findHarnessBin } from '../harness/index.ts'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assets } from '../lib/core/assets.ts'
import {
  accessRoutes, anySession, authRoutes, checkSession, createDeviceRequestStore, createPasswordGuard, createPinGuard, createPollLimiter, createThrottle, createTlsSetupCheck, deviceKeyRoutes,
  type DeviceNotifier, deviceRoutes, forwardedHttps, isNearCaller, loginPage, memberRoutes, notifierFromEnv, type PasswordGuard, type PeerAccessOpts, peopleRoutes, type PinGuard, someoneCanApprove,
  safeNext, sanitizeOwnerName, type SeenTracker, type Throttle, type TlsSetupCheck,
} from '../access/app.ts'
import {
  accessSnapshot, authDir, clientAddress, createNodeIdentifier, type HostVerifier, loadAuth, memberAllows, memberDeniedResponse, type NodeIdentifier,
  personAgentNamesNow, queueAccessRefusal, type RouteCtx, scopeDeniedResponse, sessionScope, sessionTokenOf, signInMode, accessIn,
} from '../access/index.ts'
import { scopeAllows } from '../access/view.ts'
import { type RosterOpts, botRefs, resolveBotRef, shortcutTarget } from '../agents/index.ts'
import type { RemotePeer, RemoteServices, RemoteServicesOpts } from '../computers/index.ts'
import { botNames, dashboardSpeech, speechRoutes, voiceRoutes, type SpeechDeps, type SpeechSetup } from '../voice/app.ts'
import { createVoiceService, type VoiceService } from '../voice/index.ts'
import { apiKeyRoutes, apiKeysAt } from '../api-keys/index.ts'
import { ownerAlertSender } from '../owner/index.ts'
import { aiSetupRoutes, claudeAccountRoutes } from '../ai-setup/app.ts'
import { chosenWeekUsed, localAiSetupReader } from '../ai-setup/index.ts'
import type { AiSetup } from '../ai-setup/view.ts'
import { computerInsightsRoutes } from '../insights/app.ts'
import { createInsightsCache, measureUsage, type InsightsCache } from '../insights/index.ts'
import { aboutRoutes } from './about-routes.ts'
import { dataFolderRoutes } from './data-folder-routes.ts'
import { notePickerRoutes } from '../reminders/app.ts'
import { heartbeatRoutes, scheduleRoutes } from '../schedules/app.ts'
import { contextRoutes } from './context-routes.ts'
import { brainChangeRoutes, checksRoutes, brainFolderRoutes } from '../brain-care/app.ts'
import { lookUpIn } from '../brain-api/lookup.ts'
import { createBrainViewRoutes } from '../brain-api/owner/routes.ts'
import { androidRoutes } from './android-routes.ts'
import { avatarRoutes } from '../pictures/app.ts'
import { botLeadRoutes, botGroupsRoutes, botNameRoutes } from '../agents/app.ts'
import { aboutYouRoutes } from './about-you-routes.ts'
import { boardRoutes, boardsRoutes } from '../board/app.ts'
import { canvasRoutes } from '../canvas/app.ts'
import { type AgentBrowserManager, type BrowserHub, browserRoutes } from '../browser/app.ts'
import { createPermissionRoutes } from '../permissions/app.ts'
import { botAdminRoutes, type BotAdminDeps } from './bot-admin-routes.ts'
import type { ChatFeed } from '../chat/index.ts'
import { chatFeedFor, chatRoutes } from '../chat/app.ts'
import { hostDoor } from '../host/index.ts'
import { readBotNames } from '../agents/names.ts'
import { notifyRoutes, pushRoutes } from '../notifications/app.ts'
import { createPush, type PushDeps, type PushService, readMarksOf } from '../notifications/index.ts'
import { botEnvPath, botsDirOf } from '../lib/core/declared.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { insightRoutes } from './insight-routes.ts'
import { historyRoutes } from '../history/app.ts'
import { reportsRoutes } from '../reports/app.ts'
import { mailRoutes } from '../mail/app.ts'
import { computerNameRoutes, quietWatchRoutes, createRemoteServices, peerPortFor, refuseHiddenCaller } from '../computers/app.ts'
import { homeOf, knownBots } from './route-kit.ts'
import { NO_STORE, nostore } from '../lib/core/refusal.ts'
import { setupRoutes, type SetupDeps } from './setup-routes.ts'
import { staticRoutes } from './static-routes.ts'
import { terminalRoutes } from './terminal-routes.ts'
import { type UpdateRouteDeps, updateRoutes } from '../update/app.ts'
import { releaseNotesRoutes, type ReleaseNotesDeps } from './release-notes-routes.ts'
import { queueRoutes } from './queue-routes.ts'
import { createWorkQueue, type WorkQueue } from './work-queue.ts'
import {
  type BusyHistory, claudeAccountUsers, copyHooks, createJobService, createMainDashboard, type MainDashboardDeps, createWorkerCommandService, createWorkerStewards, jobNotifier, type JobRouteOpts, jobRoutes, loadLocalJobs, type LocalJobRunner, startQueuedJob, listWaitWords, waitStateOf, accountsOn, keyComputers, oldJobsKey, weekUsedOf, workerUpdate, type WorkerCommandService,
  TELL_MAIN_ADDRESS, type TerminalRelay, type WorkerEndpoint, type WorkerServiceControl, type WorkerStewards, withWorkerStewards, WORKER_WORDS, workerStewardChat,
} from '../workers/app.ts'
import { createJobMail, type JobService, loadWorkers, LOCAL_WORKER, readOwnerLimits, workersAt } from '../workers/index.ts'
import { createInstanceService, instanceRoutes } from '../instances/app.ts'
import type { InstanceService } from '../instances/index.ts'
import { backgroundRoutes } from '../service/app.ts'
import { gapNoticeRoutes } from '../clock/app.ts'
import type { BackgroundWatch } from '../service/index.ts'
import { getBrand } from '../lib/core/brand.ts'

export interface DashboardOpts {
  /** A page saw that Claude is signed in here, or the brain's place was chosen: the Steward may be made now (host/make.ts stewardOnSignIn). */
  onSignedIn?: () => void
  /** The clock the worker routes use (invites, bucket ages); default the real one. A test passes a fixed one. */
  workerClock?: () => number
  /** Network perimeter rules; defaults to the environment (see access/peer-access). */
  peerAccess?: PeerAccessOpts
  port: number
  /** interface to bind. Default 0.0.0.0 so it's reachable on the LAN/Tailscale. */
  hostname?: string
  botsDir?: string
  seeyouraiHome?: string
  hasSession: RosterOpts['hasSession']
  /** Harness version, surfaced on /api/identity so peers can compare builds. */
  version?: string
  /** This computer's own https dashboard address, as last worked out (the daemon keeps it); null = none. Reported on /api/identity. */
  ownUrl?: () => string | null
  /** This harness clone's dir, for actions that run its own cli.ts. */
  harnessDir?: string
  /** Local speech (whisper/kokoro/piper) for /talk; injectable so tests never spawn binaries. */
  voice?: VoiceService
  /** Login-only CIDRs (access/login-only) — a sign-in from inside them is a short one. */
  loginOnlyCidrs?: string[]
  /** The shared-secret guess throttle (password, recovery, enrollment, device secrets); one per server. */
  throttle?: Throttle
  /** The PIN's own limits (access/pin-guard); one per server. */
  pinGuard?: PinGuard
  passwordGuard?: PasswordGuard
  /** Who hears about a device-approval request; default from SEEYOURAI_APPROVER (access/device-notifier). */
  deviceNotifier?: DeviceNotifier
  /** Last-seen times for sessions, fed by the daemon's gates (in memory). */
  deviceSeen?: SeenTracker
  /** Reverse DNS for device requests; injectable so tests never touch the network. */
  resolveHostname?: (ip: string) => Promise<string | null>
  /** Shown on the login page ("Ask <name> for access"); default SEEYOURAI_OWNER_NAME. */
  ownerName?: string | null
  /** How a worker finds its main dashboard's name (workers/main-dashboard.ts); injectable so tests never touch the tailnet. */
  mainDashboard?: Pick<MainDashboardDeps, 'nameAt' | 'answers'>
  /** Port other computers' daemons are probed on; default SEEYOURAI_PEER_PORT, else `port`. */
  peerPort?: number
  /** Remote bots, prebuilt (the daemon shares one with its chat socket); default built from the options below. */
  remote?: RemoteServices
  /** Which other computer an address is (access/host-credential), shared with the daemon's gate: mail is taken only from trusted ones. */
  verifyHost?: HostVerifier
  /** The discovered peer list; injectable so tests never touch the tailnet. */
  remotePeers?: () => Promise<RemotePeer[]>
  /** The computers that answer right now, this one marked `self` (remote-services.ts); injectable so tests never touch the tailnet. */
  findComputers?: RemoteServicesOpts['findComputers']
  /** What making, starting and stopping bots touches; injectable so tests touch nothing real. */
  botAdmin?: BotAdminDeps
  /** This computer’s AI inventory reader. */
  readAiSetup?: () => Promise<AiSetup>
  /** Specs, disk and sizes of this computer (tests and the media stages pass their own). */
  insights?: InsightsCache
  /** What the setup page touches; the same. */
  setup?: SetupDeps
  /** The Update button's plan and spawn (update/routes.ts); injectable for tests. */
  harnessUpdate?: UpdateRouteDeps
  /** Where "What's new" reads the releases (tests give a stub). */
  releaseNotes?: ReleaseNotesDeps
  /** What setting up speech to text touches; injectable so tests install nothing. */
  speech?: SpeechDeps
  /** The daemon's own, so that it can end a run when it stops. */
  speechSetup?: SpeechSetup
  /** fetch() for calls to peers; injectable for tests. */
  remoteFetch?: (input: string, init?: RequestInit) => Promise<Response>
  /** The phone's message feed (chat/feed.ts), one per server; the daemon passes its own so it can stop it. */
  chatFeed?: ChatFeed
  /** Web Push (notifications/push.ts), one per server; the daemon passes its own so it can start and stop it. */
  push?: PushService
  /** Instances you can talk to (instances/instances.ts); the daemon passes its own so it can tick it. */
  instances?: InstanceService
  /** Jobs on worker computers (workers/job-files.ts), one per server; the daemon passes its own so it can sweep them. */
  jobs?: JobService
  /** Work the queue (commands/work-queue.ts), one per server; the daemon passes its own so it can tick it. Absent = the routes say it is not available. */
  workQueue?: WorkQueue
  /** Background running's watch (service/background-watch.ts); the daemon passes its own so it can check it. Absent = the routes say it is not available. */
  background?: BackgroundWatch
  /** Which machine a tailnet address is (access/host-credential); injectable so tests never ask Tailscale. */
  identifyNode?: NodeIdentifier
  /** Enrolment from a machine on another person's Tailscale account (job-routes.ts); absent = refused. */
  identifyOtherAccount?: NodeIdentifier
  /** The daemon's open full terminals (commands/terminal-ws), so a switch turned off ends them at once. */
  terminals?: { closeHandle(handle: string, why: string): number }
  /** The Owner-grant notices waiting to be told (access/owner-notice): the daemon's sender, so a grant is told at once. */
  ownerNotices?: { drain(): Promise<unknown> }
  /** Background worker loop control (workers/worker-service.ts). */
  workerService?: WorkerServiceControl
  /** This computer's own job runner (workers/local-jobs-service.ts); the daemon passes its own so it can start and stop it. */
  localRunner?: LocalJobRunner
  /** Whom a Claude cloud account's repo is asked about, and with which sign-in; tests pass a stand-in for GitHub. */
  cloud?: JobRouteOpts['cloud']
  /** Where workers reach this computer, for a join link (commands/daemon.ts: the worker port). */
  workerEndpoint?: WorkerEndpoint
  /** Management commands for enrolled workers (daemon passes its own so it can close its watcher). */
  workerCommands?: WorkerCommandService
  /** How busy each computer is and has been; the daemon passes the one it fills. Absent = the pages do not show it. */
  busyHistory?: BusyHistory
  /** The owner's terminals on the workers (the daemon passes its own, whose sockets it owns). */
  workerTerminals?: TerminalRelay
  /** The workers' Stewards the owner talks to from here (the daemon passes its own, which its live chats read too). */
  stewards?: WorkerStewards
  /** Whether the daemon's TLS listener is currently serving. */
  tlsServing?: () => boolean
  /** With no certificate: whether this computer can get one (access/tls-setup-check). A test passes its own. */
  tlsSetup?: TlsSetupCheck
  /** Per-agent headless browser manager (commands/daemon.ts). */
  browserManager?: AgentBrowserManager
  /** Live-view WebSocket hub (browser/hub.ts). */
  browserHub?: BrowserHub
}

/** The sign-in page and what it needs, for a router used without the daemon's gate. */
function isLoginAsset(pathname: string): boolean {
  return pathname === '/login' || pathname === '/icon.svg' || pathname === '/icon-small.svg' || pathname === '/manifest.webmanifest' || pathname.startsWith('/auth/') ||
    // "Ask the owner for access" — the requester has, by definition, no session.
    pathname === '/api/devices/request' || pathname === '/api/devices/status'
}

export function localComputerInsights(opts: Pick<DashboardOpts, 'insights' | 'seeyouraiHome' | 'botsDir'>): InsightsCache {
  return opts.insights ?? createInsightsCache({
    measure: async () => measureUsage({ home: homeOf(opts), agents: (await botRefs(knownBots(opts))).map(r => ({ name: r.name, dir: r.dir })) }),
  })
}

export function webRoute(opts: DashboardOpts): (req: Request, ctx?: RouteCtx) => Promise<Response | null> {
  // One throttle and one PIN guard per server, shared by every request — their
  // whole job is to remember across requests.
  const throttle = opts.throttle ?? createThrottle()
  const pinGuard = opts.pinGuard ?? createPinGuard()
  const passwordGuard = opts.passwordGuard ?? createPasswordGuard()
  // Device approval: one request store (it serializes its own writes), one poll
  // limiter, one notifier per server.
  const deviceStore = createDeviceRequestStore(authDir(opts.seeyouraiHome))
  const devicePolls = createPollLimiter()
  const tlsSetup = opts.tlsSetup ?? createTlsSetupCheck()
  const deviceNotifier = opts.deviceNotifier ?? notifierFromEnv(process.env, { seeyouraiHome: homeOf(opts), port: opts.port })
  const ownerName = sanitizeOwnerName(opts.ownerName === undefined ? process.env.SEEYOURAI_OWNER_NAME : opts.ownerName)
  const mainDashboard = createMainDashboard({ home: homeOf(opts), port: peerPortFor(opts), tlsPort: Number(process.env.SEEYOURAI_TLS_PORT) || 4301, ...opts.mainDashboard })
  // What the sign-in page says besides the ways to sign in, to somebody close by only (access/near-caller). It is seen before
  // any sign-in: that this computer is a worker, the way to its main dashboard, and nothing else (tests/worker-login-page.test.ts).
  const signInExtras = async (req: Request, ctx: RouteCtx): Promise<Pick<NonNullable<Parameters<typeof loginPage>[0]>, 'worker' | 'noApprover'>> => {
    if (!isNearCaller(req, ctx.peerIp)) return {}
    const home = homeOf(opts)
    const noApprover = !someoneCanApprove(await loadAuth(authDir(opts.seeyouraiHome)))
    const href = await mainDashboard.at()
    if (!href) return { noApprover }
    // Its own agents (the Steward is every computer's), or workers of its own, make it more than a worker: then its sign-in comes first.
    const more = ctx.via === 'session' || readBotNames(home).some(b => !b.maintainer) || (await workersAt(home).list()).length > 0
    return { noApprover, worker: { words: WORKER_WORDS, href: TELL_MAIN_ADDRESS ? href : null, first: !more } }
  }
  const extraHosts = (process.env.SEEYOURAI_DASHBOARD_HOSTS ?? '').split(',').map(h => h.trim()).filter(Boolean)
  // Created once per server: the whisper serializer has to be shared by every
  // request, or "one transcription at a time" would hold per-request only.
  const voice = opts.voice ?? createVoiceService()
  const speech = opts.speechSetup ?? dashboardSpeech(voice, opts.speech)
  const remote = opts.remote ?? createRemoteServices(opts)
  const readAiSetup = opts.readAiSetup ?? localAiSetupReader({ home: homeOf(opts) })
  // An always-on agent runs on this computer's first Claude account: what its page checks before a switch is about that one.
  const readFirstSetup = opts.readAiSetup ?? localAiSetupReader({ home: homeOf(opts), claude: 'first' })
  const accountRoutes = claudeAccountRoutes({ home: homeOf(opts), users: () => claudeAccountUsers(homeOf(opts)) })
  const insights = localComputerInsights(opts)
  const roster = botNames(opts)
  const feed = opts.chatFeed ?? localChatFeed(opts)
  const push = opts.push ?? localPush(opts, feed)
  const harnessDir = opts.harnessDir ?? assets().root()
  // One per server: it keeps the answer rate.
  const permissionRoutes = createPermissionRoutes({ botsDir: opts.botsDir, seeyouraiHome: opts.seeyouraiHome })
  const jobs = opts.jobs ?? localJobs(opts)
  // One per server: it keeps the notes it read.
  const brainViewRoutes = createBrainViewRoutes({
    botsDir: opts.botsDir, seeyouraiHome: opts.seeyouraiHome,
    changes: (req, url, ctx) => brainChangeRoutes(req, url, ctx, { ...(opts.botsDir ? { botsDir: opts.botsDir } : {}), ...(opts.seeyouraiHome ? { seeyouraiHome: opts.seeyouraiHome } : {}), jobs }),
    chat: (req, url, ctx) => chatRoutes(req, url, ctx, { ...opts, remote, ...(instances ? { instances } : {}) }),
  })
  const instances = opts.instances ?? (opts.seeyouraiHome ? createInstanceService({ home: opts.seeyouraiHome, ...(opts.botsDir ? { botsDir: opts.botsDir } : {}) }) : undefined)
  const workerCommands = opts.workerCommands ?? localWorkerCommands(opts)
  const stewards = opts.stewards ?? localWorkerStewards(opts, workerCommands)
  const identify = opts.identifyNode ?? createNodeIdentifier()
  const jobOpts: JobRouteOpts = { botsDir: opts.botsDir, seeyouraiHome: opts.seeyouraiHome, jobs, identify, ...(opts.identifyOtherAccount ? { identifyOtherAccount: opts.identifyOtherAccount } : {}), hidden: remote.computers.hiddenAs, tailnetOnline: id => remote.computers.onTailnet(id), workerService: opts.workerService, readAiSetup, localJobs: opts.localRunner, ...(instances ? { instances } : {}), workerCommands, stewards, ...(opts.busyHistory ? { busy: opts.busyHistory } : {}), ...(opts.workerTerminals ? { terminals: opts.workerTerminals } : {}), workerEndpoint: opts.workerEndpoint, ...(opts.workerClock ? { now: opts.workerClock } : {}), ...(opts.cloud ? { cloud: opts.cloud } : {}) }
  // A running job's reviewer starts through these same routes' checks (workers/job-helper-start.ts).
  jobs.bindCopies?.(copyHooks(jobOpts))
  jobs.bindUpdates?.(worker => workerUpdate(jobOpts, worker))
  jobs.bindWaits?.((computer, busy, repo) => waitStateOf(jobOpts, computer, busy, repo))
  jobs.bindKeys?.({ accounts: computer => accountsOn(jobOpts, computer), tell: ownerAlertSender({ push, seeyouraiHome: homeOf(opts), ...(opts.botsDir ? { botsDir: opts.botsDir } : {}), title: 'API keys', url: '/usage', log: (l: string) => console.error(`daemon: ${l}`) }) })
  const keyRoutes = apiKeyRoutes({ desk: apiKeysAt(homeOf(opts)), computers: () => keyComputers(jobOpts), oldKey: oldJobsKey(homeOf(opts)) })
  jobs.bindListWords?.(job => listWaitWords(jobOpts, job))
  return async (req, ctx = {}) => {
    const url = new URL(req.url)

    // --- identity ---------------------------------------------------------
    // The origin as the CLIENT sees it, which is what WebAuthn binds to: a
    // signature is scoped to the exact scheme+host+port in the address bar, so
    // reconstructing it from anything but the Host header would silently break
    // every ceremony.
    //
    // When Tailscale terminates TLS on :443 and proxies to us over plain HTTP,
    // the scheme we observe is http while the browser's address bar — and
    // therefore the origin every signature is bound to — says https. So the
    // forwarded scheme has to be honoured, but ONLY from loopback: an
    // X-Forwarded-Proto header from anywhere else is just a claim by the caller,
    // and trusting it would let someone inside the perimeter assert an https
    // origin they never used.
    // A request with no peer address is a network request, never loopback.
    const proto = forwardedHttps(req, ctx.peerIp) || url.protocol === 'https:' ? 'https' : 'http'
    const origin = `${proto}://${req.headers.get('host') ?? url.host}`
    const aDir = authDir(opts.seeyouraiHome)

    if (url.pathname === '/login') {
      // The page checks it too; a link that names another site does not even get that far.
      const next = url.searchParams.get('next')
      if (next && safeNext(next, url.origin) === '/') return new Response(null, { status: 302, headers: { location: '/login', ...NO_STORE } })
      return new Response(loginPage({ ownerName, brand: await getBrand(), ...await signInExtras(req, ctx) }), { headers: { 'content-type': 'text/html; charset=utf-8', ...NO_STORE } })
    }
    const authState = await loadAuth(aDir)
    // Once there is a PIN or sign-in is required, a proxy here must not make every
    // caller behind it one address: they would share (and use up) each other's tries.
    const clientIp = authState.pinHash !== null || authState.enforce ? clientAddress(req, ctx.peerIp) : ctx.peerIp ?? null
    const authed = await authRoutes(req, url, ctx, { authDirPath: aDir, origin, peerIp: clientIp, loginOnlyCidrs: opts.loginOnlyCidrs, throttle, pinGuard, passwordGuard, placeIp: clientAddress(req, ctx.peerIp) })
    if (authed) return authed

    // The daemon's gate has already decided (access/gate). Used without it, this
    // router asks for a session itself, and enforces limited session scopes as defense-in-depth.
    if (!ctx.access && signInMode(authState) === 'on' && !isLoginAsset(url.pathname)) {
      const token = sessionTokenOf(req)
      if (!(await checkSession(authState, token ?? null))) return Response.json({ error: 'sign-in is required', login: '/login' }, { status: 401 })
    }
    // A member is held to its own list (access/member-policy): the person and their agents come from the gate, so
    // without them (used with no gate) a member is refused everything.
    if (ctx.scope === 'member') {
      if (!ctx.person || !memberAllows({ personId: ctx.person.id, agents: ctx.person.agents }, req.method, url)) return memberDeniedResponse()
    } else if (ctx.scope && ctx.scope !== 'owner' && !scopeAllows(ctx.scope, req.method, url.pathname)) {
      return scopeDeniedResponse(ctx.scope, req.method, url.pathname, ctx.signInHave)
    }
    // This computer's Steward answers this computer and its signed-in owner only: asked here once, for every route below.
    const closed = await hostDoor(req, url, ctx, homeOf(opts))
    if (closed) return closed
    // Worker computers' calls, and this computer's jobs for them (job-routes.ts). A worker token
    // goes no further than this.
    {
      const r = await jobRoutes(req, url, ctx, jobOpts)
      if (r) return r
    }
    {
      const r = await instanceRoutes(req, url, ctx, { instances, home: opts.seeyouraiHome })
      if (r) return r
    }
    {
      const r = await queueRoutes(req, url, ctx, { botsDir: opts.botsDir, seeyouraiHome: opts.seeyouraiHome, ...(opts.workQueue ? { queue: opts.workQueue } : {}) })
      if (r) return r
    }
    {
      const r = await backgroundRoutes(req, url, ctx, { watch: opts.background })
      if (r) return r
    }
    {
      const r = await gapNoticeRoutes(req, url, ctx, { seeyouraiHome: homeOf(opts) })
      if (r) return r
    }
    // How locked this computer is, and the owner's switches (access-routes.ts).
    {
      const r = await accessRoutes(req, url, ctx, { terminals: opts.terminals, ownerNotices: opts.ownerNotices, seeyouraiHome: opts.seeyouraiHome, peerAccess: opts.peerAccess, tlsServing: opts.tlsServing, pinGuard, placeIp: clientAddress(req, ctx.peerIp) })
      if (r) return r
    }
    // People the owner lets in (people-routes.ts): owner only.
    {
      const r = await peopleRoutes(req, url, ctx, { seeyouraiHome: opts.seeyouraiHome, seen: opts.deviceSeen, terminals: opts.terminals, push, extraHosts })
      if (r) return r
    }
    // The fingerprint key of an Owner session on a phone (device-key-routes.ts).
    {
      const r = await deviceKeyRoutes(req, url, ctx, { authDirPath: aDir, origin, throttle, peerIp: clientIp, extraHosts, ownerNotices: opts.ownerNotices })
      if (r) return r
    }
    // Device approval: request/status (login surface) and the owner's side.
    {
      const r = await deviceRoutes(req, url, ctx, {
        authDirPath: aDir,
        store: deviceStore,
        notifier: deviceNotifier,
        throttle,
        peerIp: clientIp,
        // Owner is granted only when this is true. It is true on the daemon's own https listener, and for a
        // loopback caller that says x-forwarded-proto: https (how Tailscale Serve arrives). The two cannot be told
        // apart, so a program on this computer can claim it too: it can collect only what the owner approved as
        // Owner, with a fresh proof, for a request made over https, and the other Owner devices are told.
        secure: origin.startsWith('https://'),
        seen: opts.deviceSeen,
        polls: devicePolls,
        resolveHostname: opts.resolveHostname,
        extraHosts,
        terminals: opts.terminals,
        ownerNotices: opts.ownerNotices,
        tlsDir: join(homeOf(opts), 'tls'),
        tlsSetup,
      })
      if (r) return r
    }
    // A call in from a computer hidden here is refused (remote-services.ts).
    const fromHidden = await refuseHiddenCaller(req, url, ctx, remote.computers.hiddenAs)
    if (fromHidden) return fromHidden
    // Then each area in turn. Each answers only its own paths and passes on the rest.
    return (
      (await aiSetupRoutes(req, url, ctx, { read: readAiSetup, computers: remote.computers, fetch: opts.remoteFetch })) ??
      (await accountRoutes(req, url, ctx, {})) ??
      (await keyRoutes(req, url, ctx, {})) ??
      (await computerInsightsRoutes(req, url, ctx, { cache: insights, home: homeOf(opts), computers: remote.computers, fetch: opts.remoteFetch })) ??
      (await insightRoutes(req, url, ctx, { ...opts, remote, withStewards: bots => withWorkerStewards(bots, ctx, stewards) })) ??
      (await historyRoutes(req, url, ctx, opts)) ??
      (await reportsRoutes(req, url, ctx, opts)) ??
      (await quietWatchRoutes(req, url, ctx, { seeyouraiHome: opts.seeyouraiHome, botsDir: opts.botsDir, remote, ...(opts.push ? { push: opts.push } : {}) })) ??
      (await computerNameRoutes(req, url, ctx, { seeyouraiHome: opts.seeyouraiHome, remote, workers: async () => (await loadWorkers(authDir(opts.seeyouraiHome))).workers })) ??
      (await mailRoutes(req, url, ctx, { ...opts, remote })) ??
      (await permissionRoutes(req, url, ctx)) ??
      (await boardRoutes(req, url, ctx, { ...opts, remote })) ??
      (await boardsRoutes(req, url, ctx, opts)) ??
      (await scheduleRoutes(req, url, ctx, { ...opts, harnessDir })) ??
      (await canvasRoutes(req, url, ctx, opts)) ??
      (await browserRoutes(req, url, ctx, opts)) ??
      (await terminalRoutes(req, url, ctx, opts)) ??
      (await voiceRoutes(req, url, ctx, { seeyouraiHome: opts.seeyouraiHome, voice, roster, ...(opts.version ? { version: opts.version } : {}) })) ??
      (await workerStewardChat(req, url, ctx, stewards)) ??
      (await chatRoutes(req, url, ctx, { ...opts, remote, instances })) ??
      (await notifyRoutes(req, url, ctx, { feed, settings: { home: homeOf(opts), bots: async () => (await botRefs(knownBots(opts))).map(r => r.name) } })) ??
      (await pushRoutes(req, url, ctx, { push, handleOf: r => accessIn(aDir).sessionHandleOf(r) })) ??
      (await botAdminRoutes(req, url, ctx, {
        seeyouraiHome: homeOf(opts), harnessDir, givenHarnessDir: opts.harnessDir, botsDir: opts.botsDir, port: opts.port, hasSession: opts.hasSession, deps: { readAiSetup: readFirstSetup, ...opts.botAdmin }, onSignedIn: opts.onSignedIn,
      })) ??
      (await avatarRoutes(req, url, ctx, { ...opts, remote })) ??
      (await aboutRoutes(req, url, ctx, opts)) ??
      (await dataFolderRoutes(req, url, ctx, opts)) ??
      (await notePickerRoutes(req, url, ctx, opts)) ??
      (await heartbeatRoutes(req, url, ctx, opts)) ??
      (await contextRoutes(req, url, ctx, opts)) ??
      (await checksRoutes(req, url, ctx, { ...opts, harnessDir })) ??
      (await brainViewRoutes(req, url, ctx)) ??
      (await botNameRoutes(req, url, ctx, opts)) ??
      (await botLeadRoutes(req, url, ctx, opts)) ??
      (await botGroupsRoutes(req, url, ctx, opts)) ??
      (await brainFolderRoutes(req, url, ctx, { seeyouraiHome: homeOf(opts), onSet: opts.onSignedIn })) ??
      (await aboutYouRoutes(req, url, ctx, { seeyouraiHome: homeOf(opts) })) ??
      (await androidRoutes(req, url, ctx, opts)) ??
      (await setupRoutes(req, url, ctx, { seeyouraiHome: homeOf(opts), port: opts.port, hasSession: opts.hasSession, deps: opts.setup, onSignedIn: opts.onSignedIn })) ??
      (await updateRoutes(req, url, ctx, {
        harnessDir, seeyouraiHome: homeOf(opts), port: opts.port, runner: shortcutTarget(homeOf(opts), harnessDir).runner, deps: opts.harnessUpdate,
      })) ??
      (await releaseNotesRoutes(req, url, ctx, { deps: opts.releaseNotes })) ??
      (await speechRoutes(req, url, ctx, speech)) ??
      (await applogRoutes(req, url, ctx, opts)) ??
      (await memberRoutes(req, url, ctx, { botsDir: opts.botsDir, seeyouraiHome: opts.seeyouraiHome, hasSession: opts.hasSession, voice, push })) ??
      (await staticRoutes(req, url, ctx, opts))
    )
  }
}

/** The message feed over this computer's own bots (as the chat routes find them). It starts with its first reader. */
export function localChatFeed(o: { botsDir?: string; seeyouraiHome?: string }): ChatFeed {
  return chatFeedFor({ home: homeOf(o), bots: async () => (await botRefs(knownBots(o))).map(r => r.name) })
}

/** How a running job or clone looks something up in its own agent's brain (workers/brain-lookup.ts says who may). */
export const brainLookup = (home: string) => (agent: Parameters<typeof lookUpIn>[1], call: Parameters<typeof lookUpIn>[2]) => lookUpIn(home, agent, call)

/** Jobs handed to this computer's workers, kept in <home>/jobs; their cards are on this computer's bots' boards. */
export function localJobs(o: { botsDir?: string; seeyouraiHome?: string; localActive?: () => boolean; /** Nothing can be said of this job now: that runner has not started yet, or is stopping. */ localPending?: (id: string) => boolean; /** The daemon's job sweep interval (ms), only where that loop runs: it lets the service tell its own stall from a lost worker. */ loopMs?: number }): JobService {
  const home = homeOf(o)
  return createJobService({
    home, authDirPath: authDir(o.seeyouraiHome),
    botDir: async bot => (await resolveBotRef(bot, knownBots(o)))?.dir ?? null,
    // On in the setting AND the runner is taking jobs: never a job nobody will run.
    localEnabled: async () => (await loadLocalJobs(home)).enabled && (o.localActive?.() ?? true),
    ...(o.localPending ? { localPending: o.localPending } : {}),
    // A job's questions and proposals reach its agent as mail from the job's own plus-address.
    mail: createJobMail({ home, botsDir: o.botsDir }),
    lookUp: brainLookup(home),
    // The owner is told once, at the end, through the agent's own channel (workers/job-notice-send.ts).
    notifier: jobNotifier({ seeyouraiHome: home, botsDir: o.botsDir, log: l => console.error(`daemon: jobs: ${l}`) }),
    ...(o.loopMs ? { loopMs: o.loopMs } : {}),
  })
}

/**
 * Work the queue for this computer's agents (commands/work-queue.ts): the run is kept in <home>/queue, a card is taken
 * through the same checks as Run now, and the owner hears once at the end, through the agent's own channel.
 */
export function localWorkQueue(o: { botsDir?: string; seeyouraiHome?: string; jobs: JobService; identify: NodeIdentifier; workerCommands?: WorkerCommandService; localRunner?: LocalJobRunner }): WorkQueue {
  const home = homeOf(o)
  const route: JobRouteOpts = { botsDir: o.botsDir, seeyouraiHome: o.seeyouraiHome, jobs: o.jobs, identify: o.identify, ...(o.localRunner ? { localJobs: o.localRunner } : {}), ...(o.workerCommands ? { workerCommands: o.workerCommands } : {}) }
  const notifier = jobNotifier({ seeyouraiHome: home, botsDir: o.botsDir, log: l => console.error(`daemon: queue: ${l}`) })
  const decl = async (bot: string) => {
    const ref = await resolveBotRef(bot, knownBots(o))
    return ref ? await readFile(botEnvPath(o.botsDir ?? botsDirOf(home), ref.name), 'utf8').then(parseEnvFile, () => undefined) : undefined
  }
  return createWorkQueue({
    home, jobs: o.jobs,
    botDir: async bot => (await resolveBotRef(bot, knownBots(o)))?.dir ?? null,
    decl,
    start: (bot, card, grant) => startQueuedJob(route, bot, card, grant),
    // The account that computer's jobs run on, asked each time: the owner may choose another one in the middle of a run. A worker's is what it last reported.
    plan: async computer => {
      if (computer === LOCAL_WORKER) return chosenWeekUsed({ home, env: process.env, claude: () => findHarnessBin('claude', process.env.PATH), now: Date.now })
      const w = (await loadWorkers(authDir(o.seeyouraiHome))).workers.find(x => x.name === computer)
      return w && o.workerCommands ? weekUsedOf((await o.workerCommands.cachedInfo(w.name, w.tokenHash)).info?.aiSetup, Date.now()) : null
    },
    notify: (bot, text) => notifier.tell(bot, text),
    ownerLimits: () => readOwnerLimits(home),
    access: run => (run.access ? queueAccessRefusal(o.seeyouraiHome, run.access) : Promise.resolve('no record of what the start had')),
    snapshot: () => accessSnapshot(o.seeyouraiHome),
  })
}

/** Management commands for this computer's workers, kept in <home>/worker-commands. */
export function localWorkerCommands(o: { seeyouraiHome?: string }): WorkerCommandService {
  return createWorkerCommandService({ home: homeOf(o), authDirPath: authDir(o.seeyouraiHome) })
}

/** The Stewards of this computer's trusted workers (workers/steward-hub.ts). */
export function localWorkerStewards(o: { seeyouraiHome?: string }, commands: WorkerCommandService): WorkerStewards {
  return createWorkerStewards({ home: homeOf(o), authDirPath: authDir(o.seeyouraiHome), connected: async (w, enrollment) => (await commands.cachedInfo(w, enrollment)).connected })
}

/**
 * What a push subscription's session is now, read from the sign-in file each time: still signed in,
 * and may it answer an agent's prompt (a Full or Owner session, sign-in required: what the answer route needs).
 */
export function sessionsOf(dir: string): PushDeps['sessions'] {
  return async key => {
    const auth = await loadAuth(dir)
    const rec = anySession(auth, key)
    if (!rec || rec.expiresAt <= Date.now()) return { live: false, answers: false }
    // A person's device is signed in, and never answers an agent's prompt.
    if (rec.person) return { live: true, answers: false }
    const scope = sessionScope(rec)
    return { live: true, answers: signInMode(auth) === 'on' && (scope === 'full' || scope === 'owner') }
  }
}

/** Web Push over this computer's own chat feed; its keys and subscriptions live in <home>/push. */
export function localPush(o: { seeyouraiHome?: string }, feed: ChatFeed): PushService {
  return createPush({ dir: join(homeOf(o), 'push'), feed, reads: readMarksOf(homeOf(o)), log: l => console.error(`daemon: ${l}`), sessions: sessionsOf(authDir(o.seeyouraiHome)), people: peopleOf(o.seeyouraiHome) })
}

/** A person NOW, for push: the agents they may still reach, or null when they are gone or no longer a member. */
export function peopleOf(seeyouraiHome?: string): NonNullable<PushDeps['people']> {
  return async id => {
    const auth = await loadAuth(authDir(seeyouraiHome))
    const p = Object.hasOwn(auth.people ?? {}, id) ? auth.people![id] : undefined
    return p?.role === 'member' ? { agents: personAgentNamesNow(p, homeOf({ seeyouraiHome })) } : null
  }
}

async function applogRoutes(req: Request, url: URL, _ctx: RouteCtx, o: { seeyouraiHome?: string }): Promise<Response | null> {
  // Log and crash sink for the mobile app. GET returns recent entries (?limit); GET ?clear=1 truncates.
  if (url.pathname === '/api/applog') {
    const home = homeOf(o)
    const dir = join(home, 'applog')
    const file = join(dir, 'applog.jsonl')
    if (req.method === 'POST') {
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
      if (!body || typeof body !== 'object') return Response.json({ error: 'expected a JSON body' }, { status: 400 })
      await mkdir(dir, { recursive: true })
      await writeFile(file, JSON.stringify({ ...body, receivedAt: Date.now() }) + '\n', { flag: 'a' })
      return Response.json({ ok: true }, nostore)
    }
    if (url.searchParams.get('clear') === '1') {
      await writeFile(file, '').catch(() => {})
      return Response.json({ ok: true, cleared: true }, nostore)
    }
    const raw = await readFile(file, 'utf8').catch(() => '')
    const limit = Math.min(2000, Math.max(1, Number(url.searchParams.get('limit')) || 200))
    const entries = raw
      .split('\n')
      .filter(Boolean)
      .slice(-limit)
      .map(line => {
        try {
          return JSON.parse(line) as Record<string, unknown>
        } catch {
          return { raw: line }
        }
      })
    return Response.json({ count: entries.length, entries }, nostore)
  }
  return null
}
