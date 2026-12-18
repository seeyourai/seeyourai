// The dashboard's web routes: the sign-in page and its API, the router's own sign-in
// check when no daemon gate stands in front, device approval, then each area's
// routes in turn (the *-routes.ts files). The daemon serves it (daemon.ts).

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assets } from '../lib/core/assets.ts'
import { memberAllows, memberDeniedResponse } from '../lib/access/member-policy.ts'
import { anySession, authDir, checkSession, loadAuth, signInMode } from '../lib/access/auth-store.ts'
import type { RosterOpts } from '../lib/bot/bot-roster.ts'
import { clientAddress } from '../lib/access/caller.ts'
import { notifierFromEnv, type DeviceNotifier } from '../lib/access/device-notifier.ts'
import { sanitizeOwnerName, type SeenTracker } from '../lib/access/device-requests.ts'
import { createPasswordGuard, type PasswordGuard } from '../lib/access/password-guard.ts'
import { createPinGuard, type PinGuard } from '../lib/access/pin-guard.ts'
import type { RemotePeer } from '../lib/channels/remote-bots.ts'
import { safeNext } from '../lib/access/safe-next.ts'
import type { SpeechDeps, SpeechSetup } from '../lib/voice/speech-setup.ts'
import { createThrottle, type Throttle } from '../lib/access/throttle.ts'
import { createVoiceService, type VoiceService } from '../lib/voice/voice.ts'
import { authRoutes, parseCookies, SESSION_COOKIE } from './auth-routes.ts'
import { localAiSetupReader } from './ai-setup.ts'
import { aiSetupRoutes } from './ai-setup-routes.ts'
import { computerInsightsRoutes } from './computer-insights-routes.ts'
import { createInsightsCache, measureUsage, type InsightsCache } from '../lib/insights/computer-insights.ts'
import type { AiSetup } from '../lib/ai-setup/types.ts'
import { aboutRoutes } from './about-routes.ts'
import { dataFolderRoutes } from './data-folder-routes.ts'
import { notePickerRoutes } from './note-picker-routes.ts'
import { heartbeatRoutes } from './heartbeat-routes.ts'
import { contextRoutes } from './context-routes.ts'
import { checksRoutes } from './checks-routes.ts'
import { androidRoutes } from './android-routes.ts'
import { avatarRoutes } from './avatar-routes.ts'
import { botLeadRoutes } from './bot-lead.ts'
import { brainFolderRoutes } from './brain-folder-routes.ts'
import { aboutYouRoutes } from './about-you-routes.ts'
import { botGroupsRoutes } from './bot-groups.ts'
import { botNameRoutes } from './bot-rename.ts'
import { boardRoutes } from './board-routes.ts'
import { boardsRoutes } from './boards-routes.ts'
import { canvasRoutes } from './canvas-routes.ts'
import { browserRoutes } from './browser-routes.ts'
import type { AgentBrowserManager } from '../lib/browser/agent-browser.ts'
import type { BrowserHub } from './browser-ws.ts'
import { createPermissionRoutes } from './permission-routes.ts'
import { botAdminRoutes, type BotAdminDeps } from './bot-admin-routes.ts'
import { shortcutTarget } from './bot-shortcut.ts'
import { chatRoutes } from './chat-routes.ts'
import { chatFeedFor, type ChatFeed } from './chat-feed.ts'
import { notifyRoutes } from './notify-routes.ts'
import { createPush, type PushDeps, type PushService } from './push.ts'
import { sessionScope } from '../lib/access/scope-policy.ts'
import { personAgentNamesNow } from '../lib/access/people.ts'
import { memberRoutes } from './member-routes.ts'
import { pushRoutes } from './push-routes.ts'
import { sessionHandleOf } from './session-handle.ts'
import { botEnvPath, botRefs, botsDirOf } from '../lib/bot/bot-roster.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { deviceKeyRoutes } from './device-key-routes.ts'
import { createDeviceRequestStore, createPollLimiter, deviceRoutes } from './device-routes.ts'
import { peopleRoutes } from './people-routes.ts'
import { insightRoutes } from './insight-routes.ts'
import { historyRoutes } from './history-routes.ts'
import { loginPage } from './login-page.ts'
import { mailRoutes } from './mail-routes.ts'
import { quietWatchRoutes } from './quiet-watch-routes.ts'
import { createRemoteServices, refuseHiddenCaller, type RemoteServices, type RemoteServicesOpts } from './remote-services.ts'
import { homeOf, knownBots, NO_STORE, nostore, type RouteCtx } from './route-kit.ts'
import { setupRoutes, type SetupDeps } from './setup-routes.ts'
import { speechRoutes } from './speech-routes.ts'
import { staticRoutes } from './static-routes.ts'
import { scheduleRoutes } from './schedule-routes.ts'
import { terminalRoutes } from './terminal-routes.ts'
import { updateRoutes, type UpdateRouteDeps } from './update-routes.ts'
import { releaseNotesRoutes, type ReleaseNotesDeps } from './release-notes-routes.ts'
import { botNames, dashboardSpeech, voiceRoutes } from './voice-routes.ts'
import { forwardedHttps } from '../lib/access/request-guard.ts'
import { createNodeIdentifier, type NodeIdentifier } from '../lib/access/host-credential.ts'
import { resolveBotRef } from '../lib/bot/bot-roster.ts'
import { jobNotifier } from './job-notice-send.ts'
import { createJobService, type JobService } from '../lib/jobs/job-files.ts'
import { createJobMail } from './job-mail.ts'
import { createWorkerCommandService, type WorkerCommandService } from '../lib/jobs/worker-commands.ts'
import { loadLocalJobs } from '../lib/jobs/local-jobs.ts'
import type { LocalJobRunner } from './local-jobs.ts'
import { instanceRoutes } from './instance-routes.ts'
import { createInstanceService, type InstanceService } from './instances.ts'
import { jobRoutes, startQueuedJob, type JobRouteOpts, type WorkerServiceControl } from './job-routes.ts'
import { readOwnerLimits } from '../lib/jobs/job-limits.ts'
import { accessSnapshot, queueAccessRefusal } from './queue-access.ts'
import { queueRoutes } from './queue-routes.ts'
import { createWorkQueue, type WorkQueue } from './work-queue.ts'
import { planLimits } from '../lib/claude/plan-limits.ts'
import type { WorkerEndpoint } from '../lib/jobs/worker-invite.ts'
import { accessRoutes } from './access-routes.ts'
import { backgroundRoutes } from './background-routes.ts'
import { gapNoticeRoutes } from './gap-notice-routes.ts'
import type { BackgroundWatch } from './background-watch.ts'
import type { PeerAccessOpts } from '../lib/access/peer-access.ts'
import type { HostVerifier } from '../lib/access/host-credential.ts'
import { scopeAllows, scopeDeniedResponse } from '../lib/access/scope-policy.ts'
import { getBrand } from '../lib/core/brand.ts'

export interface DashboardOpts {
  /** The clock the worker routes use (invites, bucket ages); default the real one. A test passes a fixed one. */
  workerClock?: () => number
  /** Network perimeter rules; defaults to the environment (see lib/access/peer-access). */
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
  /** Login-only CIDRs (lib/access/login-only) — a sign-in from inside them is a short one. */
  loginOnlyCidrs?: string[]
  /** The shared-secret guess throttle (password, recovery, enrollment, device secrets); one per server. */
  throttle?: Throttle
  /** The PIN's own limits (lib/access/pin-guard); one per server. */
  pinGuard?: PinGuard
  passwordGuard?: PasswordGuard
  /** Who hears about a device-approval request; default from SEEYOURAI_APPROVER (lib/access/device-notifier). */
  deviceNotifier?: DeviceNotifier
  /** Last-seen times for sessions, fed by the daemon's gates (in memory). */
  deviceSeen?: SeenTracker
  /** Reverse DNS for device requests; injectable so tests never touch the network. */
  resolveHostname?: (ip: string) => Promise<string | null>
  /** Shown on the login page ("Ask <name> for access"); default SEEYOURAI_OWNER_NAME. */
  ownerName?: string | null
  /** Port other computers' daemons are probed on; default SEEYOURAI_PEER_PORT, else `port`. */
  peerPort?: number
  /** Remote bots, prebuilt (the daemon shares one with its chat socket); default built from the options below. */
  remote?: RemoteServices
  /** Which other computer an address is (lib/access/host-credential), shared with the daemon's gate: mail is taken only from trusted ones. */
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
  /** The Update button's plan and spawn (commands/update-routes.ts); injectable for tests. */
  harnessUpdate?: UpdateRouteDeps
  /** Where "What's new" reads the releases (tests give a stub). */
  releaseNotes?: ReleaseNotesDeps
  /** What setting up speech to text touches; injectable so tests install nothing. */
  speech?: SpeechDeps
  /** The daemon's own, so that it can end a run when it stops. */
  speechSetup?: SpeechSetup
  /** fetch() for calls to peers; injectable for tests. */
  remoteFetch?: (input: string, init?: RequestInit) => Promise<Response>
  /** The phone's message feed (commands/chat-feed.ts), one per server; the daemon passes its own so it can stop it. */
  chatFeed?: ChatFeed
  /** Web Push (commands/push.ts), one per server; the daemon passes its own so it can start and stop it. */
  push?: PushService
  /** Instances you can talk to (commands/instances.ts); the daemon passes its own so it can tick it. */
  instances?: InstanceService
  /** Jobs on worker computers (lib/jobs/job-files.ts), one per server; the daemon passes its own so it can sweep them. */
  jobs?: JobService
  /** Work the queue (commands/work-queue.ts), one per server; the daemon passes its own so it can tick it. Absent = the routes say it is not available. */
  workQueue?: WorkQueue
  /** Background running's watch (commands/background-watch.ts); the daemon passes its own so it can check it. Absent = the routes say it is not available. */
  background?: BackgroundWatch
  /** Which machine a tailnet address is (lib/access/host-credential); injectable so tests never ask Tailscale. */
  identifyNode?: NodeIdentifier
  /** Enrolment from a machine on another person's Tailscale account (job-routes.ts); absent = refused. */
  identifyOtherAccount?: NodeIdentifier
  /** The daemon's open full terminals (commands/terminal-ws), so a switch turned off ends them at once. */
  terminals?: { closeHandle(handle: string, why: string): number }
  /** The Owner-grant notices waiting to be told (lib/access/owner-notice): the daemon's sender, so a grant is told at once. */
  ownerNotices?: { drain(): Promise<unknown> }
  /** Background worker loop control (commands/worker-service.ts). */
  workerService?: WorkerServiceControl
  /** This computer's own job runner (commands/local-jobs.ts); the daemon passes its own so it can start and stop it. */
  localRunner?: LocalJobRunner
  /** Where workers reach this computer, for a join link (commands/daemon.ts: the worker port). */
  workerEndpoint?: WorkerEndpoint
  /** Management commands for enrolled workers (daemon passes its own so it can close its watcher). */
  workerCommands?: WorkerCommandService
  /** Whether the daemon's TLS listener is currently serving. */
  tlsServing?: () => boolean
  /** Per-agent headless browser manager (commands/daemon.ts). */
  browserManager?: AgentBrowserManager
  /** Live-view WebSocket hub (commands/browser-ws.ts). */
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
  const deviceNotifier = opts.deviceNotifier ?? notifierFromEnv(process.env, { seeyouraiHome: homeOf(opts), port: opts.port })
  const ownerName = sanitizeOwnerName(opts.ownerName === undefined ? process.env.SEEYOURAI_OWNER_NAME : opts.ownerName)
  const extraHosts = (process.env.SEEYOURAI_DASHBOARD_HOSTS ?? '').split(',').map(h => h.trim()).filter(Boolean)
  // Created once per server: the whisper serializer has to be shared by every
  // request, or "one transcription at a time" would hold per-request only.
  const voice = opts.voice ?? createVoiceService()
  const speech = opts.speechSetup ?? dashboardSpeech(voice, opts.speech)
  const remote = opts.remote ?? createRemoteServices(opts)
  const readAiSetup = opts.readAiSetup ?? localAiSetupReader({ home: homeOf(opts) })
  const insights = localComputerInsights(opts)
  const roster = botNames(opts)
  const feed = opts.chatFeed ?? localChatFeed(opts)
  const push = opts.push ?? localPush(opts, feed)
  const harnessDir = opts.harnessDir ?? assets().root()
  // One per server: it keeps the answer rate.
  const permissionRoutes = createPermissionRoutes({ botsDir: opts.botsDir, seeyouraiHome: opts.seeyouraiHome })
  const jobs = opts.jobs ?? localJobs(opts)
  const instances = opts.instances ?? (opts.seeyouraiHome ? createInstanceService({ home: opts.seeyouraiHome, ...(opts.botsDir ? { botsDir: opts.botsDir } : {}) }) : undefined)
  const workerCommands = opts.workerCommands ?? localWorkerCommands(opts)
  const identify = opts.identifyNode ?? createNodeIdentifier()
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
      return new Response(loginPage({ ownerName, brand: await getBrand() }), { headers: { 'content-type': 'text/html; charset=utf-8', ...NO_STORE } })
    }
    const authState = await loadAuth(aDir)
    // Once there is a PIN or sign-in is required, a proxy here must not make every
    // caller behind it one address: they would share (and use up) each other's tries.
    const clientIp = authState.pinHash !== null || authState.enforce ? clientAddress(req, ctx.peerIp) : ctx.peerIp ?? null
    const authed = await authRoutes(req, url, ctx, { authDirPath: aDir, origin, peerIp: clientIp, loginOnlyCidrs: opts.loginOnlyCidrs, throttle, pinGuard, passwordGuard, placeIp: clientAddress(req, ctx.peerIp) })
    if (authed) return authed

    // The daemon's gate has already decided (lib/access/gate). Used without it, this
    // router asks for a session itself, and enforces limited session scopes as defense-in-depth.
    if (!ctx.access && signInMode(authState) === 'on' && !isLoginAsset(url.pathname)) {
      const token = parseCookies(req.headers.get('cookie'))[SESSION_COOKIE]
      if (!(await checkSession(authState, token ?? null))) return Response.json({ error: 'sign-in is required', login: '/login' }, { status: 401 })
    }
    // A member is held to its own list (lib/access/member-policy): the person and their agents come from the gate, so
    // without them (used with no gate) a member is refused everything.
    if (ctx.scope === 'member') {
      if (!ctx.person || !memberAllows({ personId: ctx.person.id, agents: ctx.person.agents }, req.method, url)) return memberDeniedResponse()
    } else if (ctx.scope && ctx.scope !== 'owner' && !scopeAllows(ctx.scope, req.method, url.pathname)) {
      return scopeDeniedResponse(ctx.scope, req.method, url.pathname, ctx.signInHave)
    }
    // Worker computers' calls, and this computer's jobs for them (job-routes.ts). A worker token
    // goes no further than this.
    {
      const r = await jobRoutes(req, url, ctx, { botsDir: opts.botsDir, seeyouraiHome: opts.seeyouraiHome, jobs, identify, ...(opts.identifyOtherAccount ? { identifyOtherAccount: opts.identifyOtherAccount } : {}), hidden: remote.computers.hiddenAs, workerService: opts.workerService, readAiSetup, localJobs: opts.localRunner, ...(instances ? { instances } : {}), workerCommands, workerEndpoint: opts.workerEndpoint, ...(opts.workerClock ? { now: opts.workerClock } : {}) })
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
      })
      if (r) return r
    }
    // A call in from a computer hidden here is refused (remote-services.ts).
    const fromHidden = await refuseHiddenCaller(req, url, ctx, remote.computers.hiddenAs)
    if (fromHidden) return fromHidden
    // Then each area in turn. Each answers only its own paths and passes on the rest.
    return (
      (await aiSetupRoutes(req, url, ctx, { read: readAiSetup, computers: remote.computers, fetch: opts.remoteFetch })) ??
      (await computerInsightsRoutes(req, url, ctx, { cache: insights, computers: remote.computers, fetch: opts.remoteFetch })) ??
      (await insightRoutes(req, url, ctx, { ...opts, remote })) ??
      (await historyRoutes(req, url, ctx, opts)) ??
      (await quietWatchRoutes(req, url, ctx, { seeyouraiHome: opts.seeyouraiHome, botsDir: opts.botsDir, remote, ...(opts.push ? { push: opts.push } : {}) })) ??
      (await mailRoutes(req, url, ctx, { ...opts, remote })) ??
      (await permissionRoutes(req, url, ctx)) ??
      (await boardRoutes(req, url, ctx, { ...opts, remote })) ??
      (await boardsRoutes(req, url, ctx, opts)) ??
      (await scheduleRoutes(req, url, ctx, { ...opts, harnessDir })) ??
      (await canvasRoutes(req, url, ctx, opts)) ??
      (await browserRoutes(req, url, ctx, opts)) ??
      (await terminalRoutes(req, url, ctx, opts)) ??
      (await voiceRoutes(req, url, ctx, { seeyouraiHome: opts.seeyouraiHome, voice, roster, ...(opts.version ? { version: opts.version } : {}) })) ??
      (await chatRoutes(req, url, ctx, { ...opts, remote, instances, jobs })) ??
      (await notifyRoutes(req, url, ctx, { feed, settings: { home: homeOf(opts), bots: async () => (await botRefs(knownBots(opts))).map(r => r.name) } })) ??
      (await pushRoutes(req, url, ctx, { push, handleOf: r => sessionHandleOf(aDir, r) })) ??
      (await botAdminRoutes(req, url, ctx, {
        seeyouraiHome: homeOf(opts), harnessDir, givenHarnessDir: opts.harnessDir, botsDir: opts.botsDir, port: opts.port, hasSession: opts.hasSession, deps: { readAiSetup, ...opts.botAdmin },
      })) ??
      (await avatarRoutes(req, url, ctx, { ...opts, remote })) ??
      (await aboutRoutes(req, url, ctx, opts)) ??
      (await dataFolderRoutes(req, url, ctx, opts)) ??
      (await notePickerRoutes(req, url, ctx, opts)) ??
      (await heartbeatRoutes(req, url, ctx, opts)) ??
      (await contextRoutes(req, url, ctx, opts)) ??
      (await checksRoutes(req, url, ctx, { ...opts, harnessDir })) ??
      (await botNameRoutes(req, url, ctx, opts)) ??
      (await botLeadRoutes(req, url, ctx, opts)) ??
      (await botGroupsRoutes(req, url, ctx, opts)) ??
      (await brainFolderRoutes(req, url, ctx, { seeyouraiHome: homeOf(opts) })) ??
      (await aboutYouRoutes(req, url, ctx, { seeyouraiHome: homeOf(opts) })) ??
      (await androidRoutes(req, url, ctx, opts)) ??
      (await setupRoutes(req, url, ctx, { seeyouraiHome: homeOf(opts), port: opts.port, hasSession: opts.hasSession, deps: opts.setup })) ??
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

/** Jobs handed to this computer's workers, kept in <home>/jobs; their cards are on this computer's bots' boards. */
export function localJobs(o: { botsDir?: string; seeyouraiHome?: string; localActive?: () => boolean; /** The daemon's job sweep interval (ms), only where that loop runs: it lets the service tell its own stall from a lost worker. */ loopMs?: number }): JobService {
  const home = homeOf(o)
  return createJobService({
    home, authDirPath: authDir(o.seeyouraiHome),
    botDir: async bot => (await resolveBotRef(bot, knownBots(o)))?.dir ?? null,
    // On in the setting AND the runner is taking jobs: never a job nobody will run.
    localEnabled: async () => (await loadLocalJobs(home)).enabled && (o.localActive?.() ?? true),
    // A job's questions and proposals reach its agent as mail from the job's own plus-address.
    mail: createJobMail({ home, botsDir: o.botsDir }),
    // The owner is told once, at the end, through the agent's own channel (commands/job-notice-send.ts).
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
    plan: async () => { const r = await planLimits({ ttlMs: 300_000, home }); return r.ok ? r.sevenDay.pct : null },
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
  return createPush({ dir: join(homeOf(o), 'push'), feed, log: l => console.error(`daemon: ${l}`), sessions: sessionsOf(authDir(o.seeyouraiHome)), people: peopleOf(o.seeyouraiHome) })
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
