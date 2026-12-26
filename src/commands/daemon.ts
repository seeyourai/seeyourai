// The all-in-one daemon: one HTTP server hosting the dashboard, the JSON API
// (/api/*), /healthz and the MCP surface (/mcp). Meant to run under launchd/systemd.

import { serviceMemory } from '../lib/system/own-memory.ts'
import { type AccessProfile, type Admitted, ALARM_WHEN_DAYS_LEFT, checkHttpsOnly, checkShortSignIn, createGate, createRequestGuard, createSeenTracker, createTlsListener, drainOwnerNotices, ensureCert, ignoredWideningNote, loginOnlyFromEnv, type LoginOnlyOpts, loopbackRisks, markEnforced, notifierFromEnv, parseTrustedCidrs, peerAccessFromEnv, RENEW_WHEN_DAYS_LEFT, renewalLogLine, resetNote, settleAccessProfile, syncProfileMarker, TLS_WATCH_MS, type TlsListener, withFrameGuard } from '../access/app.ts'
import { authDir, clientAddress, createHostVerifier, createNodeIdentifier, daemonProof, declaredHosts, ensureDaemonKey, type HostVerifier, isLoopback, isOwnOrigin, loadAuth, localTailnet, NONCE_RE, type OwnerNoticeSend, publicDashboardUrl, requireFullDevice, type RouteCtx, sessionTokenOf, signInMode, type Tailnet, terminalOn, terminalRefusalResponse, accessAt, accessIn } from '../access/index.ts'
import { peerDashboardUrl, WINDOW_WS_PROTOCOL } from '../access/view.ts'
import { maybeGzip } from './compress.ts'
import { createSwitchWatch, realSwitchWatchDeps, type SwitchWatch, type SwitchWatchDeps } from '../session/app.ts'
import { sleepStateOf } from '../session/index.ts'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { hostEnsureDeps, restartAgentDefault } from './bot-admin-routes.ts'
import { setAgentRestarter, stewardForPrimary, sweepTrashDaily } from '../host/app.ts'
import { hostDoor } from '../host/index.ts'
import { localAiSetupReader } from '../ai-setup/index.ts'
import { assets, compiledBinary, launcherOf } from '../lib/core/assets.ts'
import { join } from 'node:path'
import { statfs } from 'node:fs/promises'
import { daemonUnit, createDaemonTick, everyMinute, spawnTick, type DaemonTick, createBackgroundWatch, isInstalledCopy, type BackgroundWatch } from '../service/index.ts'
import { CRON_WAITS, daemonServiceInstalled, installDaemonService, retireTickJob } from '../service/app.ts'
import { BUNDLE_MAX_BYTES, checkComputerDisks, diskComputers, cloneGraceMs, cloneMaxWaitMs, computerTrustedFor, createBusyHistory, keepBusyHistory, createCloudRunner, CLOUD_TICK_MS, type CloudRunner, createLocalJobRunner, createWorkerAutoUpdater, createTerminalRelay, createWorkerService, createWorkerVerifier, type DaemonWorkerService, ensureWorkerCert, isUpdateNotice, lastInputAgo, loadApprovals, type LocalJobRunner, type MachineSample, matchWorkerTerminalWs, moveOnRepoRefusal, moveOnUnreachable, moveWaitingJobs, notePeerPort, OFFICIAL_RELEASE_SOURCE, pageSocket, probeCert, probedEndpoint, type RelayPeer, type RelaySocket, RESERVED_WORKER_NAMES, terminalAudit, workerAutoUpdateOn, workerEndpoint, workerOfAddress, workerSocket, workerStewardSocket, type WorkerServiceOpts } from '../workers/app.ts'
import { isWorkerPath, workersAt, createJobMail } from '../workers/index.ts'
import { LOCAL_WORKER } from '../lib/core/local-worker.ts'
import { botsDirOf } from '../lib/core/declared.ts'
import { INSTANCE_ID_RE, type InstanceService } from '../instances/index.ts'
import { loadGlobalConfig } from '../lib/core/global-config.ts'
import { type ChatSocketData, chatWebSocketHandler, makeChatSocketData, makeRemoteChatSocketData, matchChatWs, type RemoteChatSocketData, readThreadTail, remoteChatWebSocketHandler } from '../chat/app.ts'
import { brainLookup, localChatFeed, localComputerInsights, localJobs, localPush, localWorkerCommands, localWorkerStewards, localWorkQueue, webRoute, type DashboardOpts } from './web-routes.ts'
import { FEED_IDLE_S, NOTIFY_FEED_PATH } from '../notifications/app.ts'
import { createRemoteServices, quietWatchTick, createQuietWatch } from '../computers/app.ts'
import { dashboardSpeech } from '../voice/app.ts'
import { parseRemoteBot } from '../computers/index.ts'
import { startPeriodic, type IntervalClock } from '../lib/core/periodic.ts'
import { createVoiceService } from '../voice/index.ts'
import { createMcpHandler } from './mcp.ts'
import { startBrainSocket } from '../brain-api/socket.ts'
import { APP_API_BASE, appApiPortFromEnv, apiError, startAppApiListener, type AppApiListener } from './app-api.ts'
import { createTerminalHub, matchTerminalWs, termSize, type TerminalSocketData } from './terminal-ws.ts'
import { type AgentBrowserManagerOpts, type BrowserSocketData, type CdpConnector, createAgentBrowserManager, createBrowserHub, dropNote, loadPins, matchBrowserWs, recordNote } from '../browser/app.ts'
import { homeOf, knownBots } from './route-kit.ts'
import { chatOf } from '../chat/index.ts'
import { permissionsAt } from '../permissions/index.ts'
import { resolveBotRef } from '../agents/index.ts'
import { ownerAlertSender, ownerHere, ownerNoticeSender } from '../owner/index.ts'
import { alertClock } from '../lib/core/alert-clock.ts'
import { startTailscaleKeeper } from '../keep-tailscale/index.ts'
import { checkLowDisk, toldLowDisk } from '../insights/app.ts'
import { machineWatchdogDir } from '../lib/core/clock-stamp.ts'
import { cloneTerminalTarget, sdkAgents, terminalTarget } from './terminal-routes.ts'
import { extendHold } from '../lib/core/hold-timeout.ts'
import { shortHostName } from '../lib/system/system-info.ts'
import { mailTrustedComputers, mailTrustedComputersWith, runMailTrustMigration } from '../migrations/004-mail-trusted-computers.ts'
import type { WorkQueue } from './work-queue.ts'
import { createInstanceService } from '../instances/app.ts'
import { boardSpaces } from '../board/index.ts'
import { boardWatchFor, startBoardWatch, type BoardWatchDeps } from '../board/app.ts'
import type { ServerWebSocket } from 'bun'
import { realTelegramSleepWatch } from '../telegram/app.ts'



export interface DaemonOpts extends Omit<DashboardOpts, 'workerService' | 'localRunner'> {
  version: string
  /** How often open sockets are asked whether they would still be let in (ms). */
  socketSweepMs?: number
  /** How an Owner grant is told (access/owner-notice); tests pass their own so nothing real is sent. */
  ownerNoticeSend?: OwnerNoticeSend
  socketSweepClock?: IntervalClock
  /** How often an open chat with an agent on another computer is read (ms; default 2500, chat/ws.ts). */
  remoteChatPollMs?: number
  /** Where the gate and the worker verifier log refusals (default: stderr); tests pass a quiet one. */
  log?: (line: string) => void
  /** Bun's idle limit in seconds (default 10). Tests lower it; per-request holds are in lib/core/hold-timeout. */
  idleTimeoutS?: number
  /** Told whenever a request is given a longer idle limit (tests; Bun's own timer needs ~5 s to show it). */
  onHold?: (method: string, path: string, seconds: number) => void
  /** Addresses held to the sign-in page; defaults to the environment (see access/login-only). */
  loginOnly?: LoginOnlyOpts
  /** Which other host an address is (access/host-credential); default asks the local Tailscale. */
  verifyHost?: HostVerifier
  /** What could make another device arrive as 127.0.0.1 (access/loopback-risks); default asks the local Tailscale. */
  loopbackRisks?: () => Promise<string[]>
  /** The tailnet that says which machine a worker is (workers/worker-auth); default the local Tailscale. */
  tailnet?: Tailnet
  /** How often open jobs are swept for lost, timed-out and revoked workers (ms; default 15 s). */
  jobSweepMs?: number
  /** How often to check whether an enrolled worker runs an older release than this computer (default 60 s; 0 = never). */
  workerAutoUpdateMs?: number
  /** After "Switch & restart": checks the agent came up and switches it back if not (session/switch-watch.ts). false = none; an object replaces parts of it, for a test. */
  switchWatch?: false | Partial<SwitchWatchDeps>
  /** Instances you can talk to (instances/instances.ts); default one on this home. */
  instances?: InstanceService
  /** How often their tool calls and mail are served (ms; default 500; 0 = never, tests). */
  instanceTickMs?: number
  /** Milliseconds between looks at sleeping agents' Telegram (default 3000; 0 = off). */
  telegramSleepWatchMs?: number
  /**
   * The access profile for a home never used before (access/access-profile); a home used
   * before keeps 'home'. `seeyourai daemon` passes 'locked'. Unset: nothing is decided here, and
   * a home with no profile is 'home' (tests, the picture tool).
   */
  freshInstallProfile?: AccessProfile
  /** Set false to skip automatic TLS certificate renewal (tests, air-gapped hosts). */
  tlsAutoRenew?: boolean
  /** Milliseconds between looks for a new certificate to serve (default 5000). */
  tlsWatchMs?: number
  /** Works out this computer's https dashboard address; default asks Tailscale (only where a certificate exists). A test passes its own. */
  lookupOwnUrl?: (ports: { local: number; tls: number }) => Promise<string | null>
  /** The private brain socket (brain-api/socket): false = off (tests). On when seeyouraiHome is set. */
  brainSocket?: false
  /** Loopback-only app talk API port (commands/app-api); null = off. Default SEEYOURAI_APP_PORT, else 4302. */
  appApiPort?: number | null
  /** The talk journal's once-a-minute check (journal/timer). Unset = none. */
  journalCheck?: () => Promise<unknown>
  journalEveryMs?: number
  /** What the journal check keeps time by; a test passes a fake one. */
  journalClock?: IntervalClock
  /** The board watcher (board/watch.ts): false = none; an object replaces parts of it, for a test. */
  boardWatch?: false | Partial<BoardWatchDeps>
  /** Claude Code memory inboxes (brain-care/inbox-check): unset = none. */
  memoryInboxCheck?: () => Promise<unknown>
  /** Background running's watch; default one on this home. false = none (tests). */
  backgroundWatch?: BackgroundWatch | false
  /** The every-minute tick the daemon runs itself (service/daemon-tick.ts); default: spawns `seeyourai tick` when this is the installed launcher's daemon. false = none (tests). */
  daemonTick?: DaemonTick | false
  memoryInboxEveryMs?: number
  memoryInboxClock?: IntervalClock
  /** Skill-use counting from Claude Code transcripts (skills/usage-check): unset = none. */
  skillUsageCheck?: () => Promise<unknown>
  skillUsageEveryMs?: number
  skillUsageClock?: IntervalClock
  /** The registry check-in's once-a-minute pass (portal/registry-pass). Unset = none. */
  registryCheck?: () => Promise<unknown>
  registryEveryMs?: number
  registryClock?: IntervalClock
  /** The portal check-in's pass, every 20 seconds (portal/commands); it decides itself when to send. Unset = none. */
  portalCheck?: () => Promise<unknown>
  portalEveryMs?: number
  portalClock?: IntervalClock
  /** Agent browser manager overrides (tests). */
  browserIdleMs?: number
  spawnBrowser?: AgentBrowserManagerOpts['spawn']
  connectCdp?: CdpConnector
  /** How long the live view trusts a positive owner check. Tests set 0 to re-check on every message. */
  browserAdmitCacheMs?: number
  /** The commit this daemon started on, for `update`'s health check; default the checkout's HEAD now. */
  startedOn?: string | null
  /** Background worker loop: false = off; or overrides for tests. */
  workerService?: false | Partial<WorkerServiceOpts> | DaemonWorkerService
  /** This computer's CPU and memory for its graph (default: read them every minute); false = never read. */
  readMachine?: false | (() => Promise<MachineSample | null>)
  /** This computer's own job runner: false = none; or one (tests pass a fake). Default: one on this home, taking jobs only when the owner has turned it on. */
  localRunner?: false | LocalJobRunner
  /** The runner of Claude cloud jobs (workers/cloud): false = none. */
  cloudRunner?: false | CloudRunner
  /**
   * The worker port: worker traffic only, over HTTPS with this home's own self-signed
   * certificate, whose key a join link pins (workers/worker-trust.ts). Unset or null = none
   * (tests, the picture tool); `seeyourai daemon` passes SEEYOURAI_WORKER_PORT, else 4303.
   */
  workerPort?: number | null
  /**
   * When the worker port opens. 'now' (default): at start. 'needed' (`seeyourai daemon`): only
   * once sign-in is required and a worker or an open invite exists, or when the owner makes the
   * first invite, so an install that never uses workers listens on nothing extra.
   */
  workerPortWhen?: 'now' | 'needed'
  /**
   * The address the worker port binds to; default every interface. `seeyourai daemon` passes a
   * function that returns this computer's tailnet address, or null (or `{ waiting: why }`) while Tailscale is not up:
   * the port then waits, and is bound by a later retry (never to loopback, where no worker could reach it).
   */
  workerHost?: string | (() => Promise<string | { waiting: string } | null>)
  /** Runs `tick` now and then until the returned function is called; default every 30 s. Tests drive it. */
  workerRetry?: (tick: () => Promise<void>) => () => void
  /** Checks that the worker port answers at the address a join link names; default a pinned TLS probe. */
  workerProbe?: typeof probeCert
}

/** HEAD of the checkout this code runs from, read once at start: `update` waits for the new one. */
function headAtStart(dir: string): string | null {
  try {
    const r = Bun.spawnSync(['git', '--no-optional-locks', '-C', dir, 'rev-parse', 'HEAD'], { stdout: 'pipe', stderr: 'ignore' })
    const sha = r.stdout.toString().trim()
    return r.exitCode === 0 && /^[0-9a-f]{40,64}$/.test(sha) ? sha : null
  } catch {
    return null
  }
}

// Log each refused source address once an hour with a count, so a legitimate
// client blocked by a bad CIDR is visible without a scanner burying the log.
function refusalLogger(): (ip: string | undefined | null, path: string) => void {
  const lastLogged = new Map<string, { at: number; suppressed: number }>()
  const HOUR = 3_600_000
  return (ip, path) => {
    const key = ip ?? '<unknown>'
    const now = Date.now()
    const prev = lastLogged.get(key)
    if (prev && now - prev.at < HOUR) {
      prev.suppressed++
      return
    }
    const also = prev?.suppressed ? ` (+${prev.suppressed} more since)` : ''
    lastLogged.set(key, { at: now, suppressed: 0 })
    process.stderr.write(
      `daemon: REFUSED ${key} -> ${path}${also} — not let in from that address. ` +
        `Who may get in is the owner's decision, made from a signed-in dashboard (Access page), never on request.\n`,
    )
  }
}

export interface DaemonServer {
  port: number
  url: string
  /** The TLS listener's port, when HTTPS is serving. */
  tlsPort?: number
  /** The app talk API's loopback port, when it is listening. */
  appApiPort?: number
  /** The worker port, when it is listening. */
  workerPort?: number
  /** End the programs of the jobs running here and leave those jobs for the next start (workers/local-jobs-service.ts stop): a few seconds at most. */
  leaveJobs: () => Promise<void>
  stop: () => void
}

/** Whatever throws: no page of ours, and none of Bun's, which shows paths and source to anyone. */
const quietErrors = {
  development: false,
  error(e: Error) {
    process.stderr.write(`daemon: a request failed: ${e.stack ?? e.message}\n`)
    return new Response('something went wrong', { status: 500 })
  },
}
const badRequest = () => new Response('bad request', { status: 400 })
/** Worker calls go to the worker port, over its pinned HTTPS; never the dashboard's listeners. */
const notOnWorkerPort = () => Response.json({ error: 'worker calls go to the worker port over pinned https: join again with a join link (Computers page, Add worker)' }, { status: 404, headers: { 'cache-control': 'no-store' } })

export async function startDaemon(opts: DaemonOpts): Promise<DaemonServer> {
  // Boards live in spaces under the brain root (board/spaces.ts); the folder exists only after `seeyourai boards move` (or the owner makes it); until then boards are read as before.
  if (opts.seeyouraiHome) {
    boardSpaces.useHome(opts.seeyouraiHome)
  }
  // First, before anything here writes to the home: is it a new install?
  if (opts.freshInstallProfile) {
    const p = await settleAccessProfile(opts.seeyouraiHome ?? defaultHarnessHome(), opts.freshInstallProfile)
    if (p.decided && p.kept) console.error(`daemon: ACCESS: ${resetNote(p.profile)}`)
    else if (p.decided) console.error(`daemon: ACCESS: ${p.profile === 'locked' ? 'a new install, so this computer is LOCKED: every browser signs in, Terminal is off' : 'this home was used before, so it keeps working as it did (the Home profile); the dashboard offers to lock it down'}`)
  }
  const peerAccess = opts.peerAccess ?? peerAccessFromEnv()
  // Before the router, so sign-in routes and the gate share one list.
  const loginOnly = opts.loginOnly ?? loginOnlyFromEnv()
  const deviceNotifier = opts.deviceNotifier ?? notifierFromEnv(process.env, {
    seeyouraiHome: opts.seeyouraiHome ?? defaultHarnessHome(),
    port: opts.port,
  })
  console.error(`daemon: device approval requests → ${deviceNotifier.describe}`)
  const deviceSeen = opts.deviceSeen ?? createSeenTracker()
  // Carry the retired device map over once; a missing or damaged short sign-in list
  // makes every sign-in short (access/short-signin).
  {
    const m = await checkShortSignIn(authDir(opts.seeyouraiHome)).catch(e => ({ note: `SHORT SIGN-IN LIST: ${e instanceof Error ? e.message : String(e)}` }))
    if (m.note) console.error(`daemon: ${m.note}`)
  }
  // Created here so stop() can shut its Kokoro worker down.
  const voice = opts.voice ?? createVoiceService()
  const remote = opts.remote ?? createRemoteServices(opts)
  const daemonKey = opts.seeyouraiHome ? ensureDaemonKey(opts.seeyouraiHome) : null
  const startedOn = opts.startedOn !== undefined ? opts.startedOn : headAtStart(opts.harnessDir ?? assets().root())
  const speechSetup = dashboardSpeech(voice, opts.speech)
  // This computer's https address, kept for /api/identity: worked out at start and again
  // with the daily certificate check, never per request (it runs tailscale).
  let ownUrl: string | null = null
  // The phone's message feed: one watcher for every listening phone, stopped with the daemon.
  const chatFeed = opts.chatFeed ?? localChatFeed(opts)
  // Web Push: reads that feed while any device is subscribed.
  const push = opts.push ?? localPush(opts, chatFeed)
  push.start()
  // Jobs on worker computers: one service, swept on a timer so a lost worker's job ends.
  let localRunnerRef: LocalJobRunner | undefined
  // Until its runner has started, this computer cannot say which of its jobs still run: no sweep may end one meanwhile.
  let localStaysOff = opts.localRunner === false || !opts.seeyouraiHome
  const jobs = opts.jobs ?? localJobs({ ...opts, localActive: () => localRunnerRef?.active() ?? false, localPending: id => !localStaysOff && (localRunnerRef?.pending(id) ?? true), loopMs: opts.jobSweepMs ?? 15_000 })
  const workerCommands = opts.workerCommands ?? localWorkerCommands(opts)
  const stewards = opts.stewards ?? localWorkerStewards(opts, workerCommands)
  // How busy each computer is: this one read here every minute, a worker's with its own calls (workers/busy-history.ts).
  const busyHistory = opts.busyHistory ?? (opts.seeyouraiHome ? createBusyHistory({ home: opts.seeyouraiHome, authDirPath: authDir(opts.seeyouraiHome) }) : undefined)
  const busyKeeper = busyHistory && opts.readMachine !== false ? keepBusyHistory({ history: busyHistory, jobs, ...(opts.readMachine ? { machine: opts.readMachine } : {}), ...(opts.seeyouraiHome ? { diskFree: () => statfs(opts.seeyouraiHome!).then(s => Number(s.bavail) * Number(s.bsize)) } : {}) }) : undefined
  // The owner's terminals on the workers: the sessions and their limits (workers/terminal-relay.ts); the sockets are below.
  const workerTerminals = createTerminalRelay({
    audit: line => { console.error(`daemon: ${line}`); return terminalAudit(homeOf(opts), line) },
    workerStill: async (name, enrollment, trusted) => {
      if (!(await workersAt(homeOf(opts)).list()).some(w => w.name === name && w.tokenHash === enrollment) || remote.computers.hiddenAs({ name })) return 'worker-removed'
      return !trusted || await computerTrustedFor(homeOf(opts), name, enrollment) ? true : 'turned-off'
    },
  })
  // Instances you can talk to: the daemon answers their tool calls and hands them their mail, twice a second.
  const instances = opts.instances ?? (opts.seeyouraiHome ? createInstanceService({ home: opts.seeyouraiHome, exclusive: jobs.exclusive, jobs, lookUp: brainLookup(opts.seeyouraiHome), ...(opts.botsDir ? { botsDir: opts.botsDir } : {}) }) : undefined)
  let instanceBusy = false
  const instanceTimer = instances && opts.instanceTickMs !== 0 ? setInterval(() => {
    if (instanceBusy) return
    instanceBusy = true
    void instances.tick().catch(e => console.error('daemon: instances:', e)).finally(() => { instanceBusy = false })
  }, opts.instanceTickMs ?? 500) : undefined
  instanceTimer?.unref?.()
  // Telegram for sleeping agents on the built-in channel: the daemon looks for a message and wakes them.
  let telegramWatchBusy = false
  const telegramWatch = opts.seeyouraiHome && opts.telegramSleepWatchMs !== 0 ? realTelegramSleepWatch(opts.seeyouraiHome, { botsDir: opts.botsDir }) : undefined
  const telegramWatchTimer = telegramWatch ? setInterval(() => {
    if (telegramWatchBusy) return
    telegramWatchBusy = true
    void telegramWatch.tick().catch(e => console.error('daemon: telegram sleep watch:', e instanceof Error ? e.message : String(e))).finally(() => { telegramWatchBusy = false })
  }, opts.telegramSleepWatchMs ?? 3000) : undefined
  telegramWatchTimer?.unref?.()
  const identifyNode = opts.identifyNode ?? createNodeIdentifier(opts.tailnet ?? localTailnet)
  // Worker traffic only (never mail or listed hosts): also a machine on another person's Tailscale account in this tailnet,
  // for enrolment (it then waits for the owner) and, once the owner approved that machine, for its calls (workers/worker-approvals.ts).
  const identifyOtherAccount = opts.identifyNode ? undefined : createNodeIdentifier(opts.tailnet ?? localTailnet, { otherAccounts: () => true })
  const identifyWorker = opts.identifyNode ?? createNodeIdentifier(opts.tailnet ?? localTailnet, {
    otherAccounts: async n => (await loadApprovals(authDir(opts.seeyouraiHome))).approved.some(a => a.identity.kind === 'tailscale-node' && a.identity.nodeId === n.nodeId),
  })
  // One answer to "which computer is this?" for the gate and for mail (access/mail-trust).
  const verifyHost = opts.verifyHost ?? createHostVerifier(opts.tailnet ?? localTailnet)
  // Mail from other computers is taken only from trusted ones: the one-time migration that keeps an existing
  // fleet trusted runs here too, so it never waits for `seeyourai migrate` (it is recorded, so it runs once).
  void (async () => {
    const home = opts.seeyouraiHome ?? defaultHarnessHome()
    const migration = opts.tailnet ? mailTrustedComputersWith(opts.tailnet, () => true) : mailTrustedComputers
    for (const r of await runMailTrustMigration(home, opts.version ?? 'unknown', migration)) {
      console.error(`daemon: migration ${r.id} ${r.status}${r.error ? `: ${r.error}` : ''}${r.lines.map(l => `\n  ${l}`).join('')}`)
    }
  })().catch(e => console.error(`daemon: mail-trust migration: ${e instanceof Error ? e.message : String(e)}`))
  let workQueue: WorkQueue | undefined
  const switchHome = opts.seeyouraiHome ?? defaultHarnessHome()
  const switchWatch: SwitchWatch | null = opts.switchWatch === false ? null : createSwitchWatch({
    ...realSwitchWatchDeps({
      home: switchHome, botsDir: opts.botsDir, harnessDir: opts.harnessDir ?? assets().root(),
      readAiSetup: localAiSetupReader({ home: switchHome, claude: 'first' }),
      restart: restartAgentDefault({ seeyouraiHome: switchHome, harnessDir: opts.harnessDir ?? assets().root(), givenHarnessDir: opts.harnessDir, botsDir: opts.botsDir, port: opts.port, hasSession: opts.hasSession }, switchHome),
    }),
    ...(opts.switchWatch ?? {}),
  })
  // The Steward's proposals that restart an agent use the same restart as the Restart button; its trash is emptied daily.
  setAgentRestarter(restartAgentDefault({ seeyouraiHome: switchHome, harnessDir: opts.harnessDir ?? assets().root(), givenHarnessDir: opts.harnessDir, botsDir: opts.botsDir, port: opts.port, hasSession: opts.hasSession }, switchHome))
  // A job the router placed that still waits goes to a computer with room (workers/job-queue-move.ts). One look at a time.
  let moveWaiting: (() => Promise<unknown>) | undefined
  let moving = false
  const jobTimer = setInterval(() => {
    void sweepTrashDaily(switchHome).catch(e => console.error('daemon: trash sweep failed:', e))
    void switchWatch?.tick().catch(e => console.error('daemon: harness switch check failed:', e))
    void jobs.sweepAll().catch(e => console.error('daemon: jobs: sweep failed:', e))
    if (moveWaiting && !moving) {
      moving = true
      void moveWaiting().catch(e => console.error('daemon: jobs: moving waiting jobs failed:', e)).finally(() => { moving = false })
    }
    void workerCommands.sweep().catch(e => console.error('daemon: worker management: sweep failed:', e))
    serviceMemory.look()
    void workQueue?.tick()
  }, opts.jobSweepMs ?? 15_000)
  jobTimer.unref?.()
  // Enrolled workers follow this computer's release (workers/worker-auto-update.ts): checked on a
  // timer, so a worker behind is asked once this daemon starts on the new release, and again later.
  const autoHome = opts.seeyouraiHome ?? defaultHarnessHome()
  const workerAutoUpdate = createWorkerAutoUpdater({
    home: autoHome, authDirPath: authDir(opts.seeyouraiHome), service: workerCommands,
    version: () => opts.version,
    source: () => process.env.SEEYOURAI_RELEASE_URL?.trim() || OFFICIAL_RELEASE_SOURCE,
    enabled: () => workerAutoUpdateOn(loadGlobalConfig(autoHome)),
    // The longest a job running there may still take: its time limit from when it was claimed.
    left: async worker => Math.max(0, ...(await jobs.list()).filter(j => j.worker === worker && !j.instance && (j.status === 'claimed' || j.status === 'running')).map(j => (j.claimedAt ?? Date.now()) + j.timeoutSec * 1000 - Date.now())),
    // A clone never finishes by itself: it is not "busy", and is dealt with apart (worker-auto-update.ts).
    busy: async worker => (await jobs.list()).some(j => j.worker === worker && !j.instance && (j.status === 'claimed' || j.status === 'running')),
    clones: async worker => (await jobs.list()).filter(j => j.worker === worker && j.instance && (j.status === 'claimed' || j.status === 'running')).map(j => j.instance!),
    graceMs: () => cloneGraceMs(loadGlobalConfig(autoHome)),
    maxWaitMs: () => cloneMaxWaitMs(loadGlobalConfig(autoHome)),
    // A clone's last activity: the newest message in its thread to or from it (this updater's own notices do not count).
    ...(instances ? { activity: async (id: string) => {
      const inst = await instances.get(id)
      if (!inst) return {}
      const msgs = (await readThreadTail(autoHome, inst.agent, inst.thread, { newest: 40 })).filter(m => !(m.direction === 'out' && isUpdateNotice(m.text)))
      const ms = (m: { ts: string }) => Date.parse(m.ts)
      const at = Math.max(...msgs.map(ms).filter(Number.isFinite))
      const ownerAt = Math.max(...msgs.filter(m => m.direction === 'in').map(ms).filter(Number.isFinite))
      return { ...(Number.isFinite(at) ? { at } : {}), ...(Number.isFinite(ownerAt) ? { ownerAt } : {}) }
    } } : {}),
    ...(instances ? {
      tellClone: async (id: string, text: string) => { await instances.announce(id, text) },
      endClone: async (id: string, reason: string) => { await instances.end(id, { reason, by: 'seeyourai' }) },
    } : {}),
  })
  const autoUpdate = () => void workerAutoUpdate.tick().catch(e => console.error('daemon: worker auto-update failed:', e))
  const autoUpdateTimer = opts.workerAutoUpdateMs === 0 ? undefined : setInterval(autoUpdate, opts.workerAutoUpdateMs ?? 60_000)
  // Also now: after this computer's own update, whose turn it is is decided before a worker behind asks for more work.
  if (autoUpdateTimer) autoUpdate()
  autoUpdateTimer?.unref?.()
  // The open full terminals: the devices page ends a browser's at once when its switch goes off.
  const terminals = createTerminalHub()
  // Per-agent headless browser + owner-only live view hub.
  let browserHub!: ReturnType<typeof createBrowserHub>
  const agentBrowsers = createAgentBrowserManager({
    seeyouraiHome: opts.seeyouraiHome ?? defaultHarnessHome(),
    ...(opts.browserIdleMs !== undefined ? { idleMs: opts.browserIdleMs } : {}),
    ...(opts.spawnBrowser ? { spawn: opts.spawnBrowser } : {}),
    ...(opts.connectCdp ? { connectCdp: opts.connectCdp } : {}),
    onStart: (bot, wsEndpoint) => browserHub.onBrowserStart(bot, wsEndpoint),
    onStop: bot => browserHub.onBrowserStop(bot),
  })
  browserHub = createBrowserHub({
    manager: agentBrowsers,
    ...(opts.browserAdmitCacheMs !== undefined ? { admitCacheMs: opts.browserAdmitCacheMs } : {}),
    ...(opts.connectCdp ? { connectCdp: opts.connectCdp } : {}),
    // Notes on the live view: stored and told to the agent in the daemon's own home (browser/notes-store.ts).
    notes: {
      pins: bot => loadPins(opts.seeyouraiHome ?? defaultHarnessHome(), bot),
      add: (bot, input, sender) => recordNote(opts.seeyouraiHome ?? defaultHarnessHome(), bot, input, new Date(), sender),
      drop: (bot, n) => dropNote(opts.seeyouraiHome ?? defaultHarnessHome(), bot, n),
    },
  })
  const workerService: DaemonWorkerService | undefined = opts.workerService === false
    ? undefined
    : opts.workerService && 'startIfReady' in opts.workerService
      ? opts.workerService
      : opts.seeyouraiHome
        ? createWorkerService({
            home: opts.seeyouraiHome,
            botsDir: opts.botsDir,
            harnessDir: opts.harnessDir,
            hasSession: opts.hasSession,
            version: opts.version,
            port: opts.port,
            tailnet: opts.tailnet,
            selfCheck: {},
            lastInput: lastInputAgo,
            // The primary's owner may talk to this computer's Steward over the worker's own connection (host/owner-link.ts).
            steward: { port: stewardForPrimary({
              home: opts.seeyouraiHome,
              ensure: () => hostEnsureDeps({ seeyouraiHome: opts.seeyouraiHome!, harnessDir: opts.harnessDir ?? assets().root(), hasSession: opts.hasSession, port: opts.port }),
              status: async bot => {
                const ref = await resolveBotRef(bot, { ...knownBots(opts), seeyouraiHome: opts.seeyouraiHome! })
                const running = !!ref && await opts.hasSession(ref.session)
                const asking = running ? permissionsAt(chatOf(opts.seeyouraiHome!, bot).paths.dir).settle(ref.dir, {}).filter(r => r.state === 'pending').length : 0
                return { running, ...(asking ? { asking } : {}) }
              },
              // Its session as its own Terminal page here opens it: woken when it sleeps, and only ever a declared agent's (a folder of its own).
              session: async bot => {
                const t = await terminalTarget(bot, opts)
                if (!t?.dir) return null
                const { dir, session, running } = t
                return { session, running, asleep: () => sleepStateOf(dir) !== 'awake', terminal: !(await sdkAgents(opts.seeyouraiHome!)).has(bot) }
              },
            }) },
            ...(opts.workerService ?? {}),
          })
        : undefined
  const localRunner: LocalJobRunner | undefined = opts.localRunner === false ? undefined : (opts.localRunner ?? (opts.seeyouraiHome ? createLocalJobRunner({
    home: opts.seeyouraiHome, jobs,
    moveElsewhere: async (id, jobKey, body) => {
      const o = { botsDir: opts.botsDir ?? botsDirOf(opts.seeyouraiHome!), seeyouraiHome: opts.seeyouraiHome!, jobs, identify: identifyNode, workerCommands, hidden: (c: Parameters<typeof remote.computers.hiddenAs>[0]) => remote.computers.hiddenAs(c) }
      if ((await moveOnRepoRefusal(o, id, LOCAL_WORKER, jobKey, body)).moved) return true
      const r = await moveOnUnreachable(o, id, LOCAL_WORKER, jobKey, body)
      return r.moved || (r.reason ? { reason: r.reason } : false)
    },
  }) : undefined))
  localRunnerRef = localRunner
  // Jobs for Claude cloud accounts (workers/cloud). Nothing is read or called until the owner adds one.
  const cloudRunner: CloudRunner | undefined = opts.cloudRunner === false || !opts.seeyouraiHome ? undefined
    : (opts.cloudRunner ?? createCloudRunner({ home: opts.seeyouraiHome, jobs, mail: createJobMail({ home: opts.seeyouraiHome, botsDir: opts.botsDir }) }))
  let cloudTimer: ReturnType<typeof setInterval> | undefined
  const readJobSetup = opts.readAiSetup ?? localAiSetupReader({ home: homeOf(opts) })
  moveWaiting = () => moveWaitingJobs({ ...(opts.botsDir ? { botsDir: opts.botsDir } : {}), ...(opts.seeyouraiHome ? { seeyouraiHome: opts.seeyouraiHome } : {}), jobs, identify: identifyNode, workerCommands, readAiSetup: readJobSetup, ...(localRunner ? { localJobs: localRunner } : {}), hidden: c => remote.computers.hiddenAs(c), ...(opts.workerClock ? { now: opts.workerClock } : {}) })
  workQueue = opts.workQueue ?? localWorkQueue({ botsDir: opts.botsDir, seeyouraiHome: opts.seeyouraiHome, jobs, identify: identifyNode, workerCommands, ...(localRunner ? { localRunner } : {}) })
  // Background running (the every-minute job): checked each minute below, repaired if it stopped, shown on Home.
  const backgroundHome = homeOf(opts)
  const background: BackgroundWatch | undefined = opts.backgroundWatch === false ? undefined : (opts.backgroundWatch ?? (opts.seeyouraiHome ? createBackgroundWatch({
    seeyouraiHome: backgroundHome,
    // A source checkout (a dev worktree, bun src/cli.ts) never repairs the machine's job by itself.
    launcherInstalled: isInstalledCopy(opts.harnessDir ?? assets().root(), compiledBinary()),
    // The Fix button: schedules run from this daemon, so what keeps them going is its service.
    repair: async () => {
      const service = { harnessDir: opts.harnessDir ?? assets().root(), seeyouraiHome: backgroundHome, port: opts.port }
      if (await daemonServiceInstalled(service)) return 'the dashboard is already installed as a service'
      await installDaemonService(service, { fromWeb: true })
      return 'installed the dashboard as a service'
    },
    alert: async message => (await ownerHere(backgroundHome, opts.harnessDir ?? assets().root()).tell(message)) ?? false,
    log: line => console.error(`daemon: ${line}`),
  }) : undefined))
  // The HTTPS listener, made once what it serves is (below).
  let https: TlsListener<{ stop: (force?: boolean) => unknown; port?: number }> | undefined
  const tlsPort = Number(process.env.SEEYOURAI_TLS_PORT) || 4301
  let workerServer: { stop: (force?: boolean) => void; port?: number } | undefined
  // A join link names this computer's tailnet address and the worker port, and pins its certificate.
  let startWorkerPort: () => Promise<boolean> = async () => false
  // Why the port is not open yet, when it is waiting for something (the tailnet) rather than off.
  let workerWaiting: string | null = null
  // Quiet reconcile checks in a row; reset whenever the port is used or started, so it is never closed under a fresh invite.
  let quietChecks = 0
  const joinEndpoint = probedEndpoint(async () => (quietChecks = 0, workerServer?.port || (await startWorkerPort()))
    ? workerEndpoint({ authDirPath: authDir(opts.seeyouraiHome), tailnet: opts.tailnet ?? localTailnet, port: workerServer!.port! })()
    : { error: workerWaiting ?? 'this computer is not serving workers (its worker port is off or did not start; see the dashboard log)' }, opts.workerProbe ?? probeCert)
  // Open chats and terminals by session: signing a device out ends its own, now. A person's chats too: the owner changing a person's
  // agents or name (access/people-routes) ends each of their devices' chats this way, and the sweep re-asks the gate at once.
  const chatWs = chatWebSocketHandler()
  // Then every other kind (agent-browser live view, remote chats) is asked again whether it is still admitted, at once.
  const sessionSockets = { closeHandle: (handle: string, why: string) => { const n = terminals.closeHandle(handle, why) + chatWs.closeHandle(handle, why) + workerTerminals.closeHandle(handle); void sweepSockets(); return n } }
  // Owner grants waiting to be told (access/owner-notice): at once after a grant, and on the sweep below.
  const ownerNoticeSend = opts.ownerNoticeSend ?? ownerNoticeSender({ push, seeyouraiHome: opts.seeyouraiHome ?? defaultHarnessHome(), botsDir: opts.botsDir, log: l => console.error(`daemon: ${l}`) })
  const ownerNotices = { drain: () => drainOwnerNotices(authDir(opts.seeyouraiHome), ownerNoticeSend) }
  const insights = localComputerInsights(opts)
  const web = webRoute({ ...opts, verifyHost, insights, ownerNotices, workerEndpoint: opts.workerEndpoint ?? joinEndpoint, peerAccess, ownUrl: () => ownUrl, voice, speechSetup, remote, loginOnlyCidrs: loginOnly.cidrs, deviceNotifier, deviceSeen, chatFeed, push, jobs, instances, workQueue, ...(background ? { background } : {}), workerCommands, workerTerminals, identifyNode, ...(identifyOtherAccount ? { identifyOtherAccount } : {}), terminals: sessionSockets, workerService, localRunner, tlsServing: () => Boolean(https?.server()), browserManager: agentBrowsers, stewards, ...(busyHistory ? { busyHistory } : {}), browserHub })
  const mcp = createMcpHandler({
    botsDir: opts.botsDir,
    seeyouraiHome: opts.seeyouraiHome,
    hasSession: opts.hasSession,
    version: opts.version,
  })

  // Both WebSocket kinds share one handler; `kind` picks the dispatch.
  // `admitted` asks again whether the request that opened the socket would still be let in.
  type WsData = (ChatSocketData | RemoteChatSocketData | TerminalSocketData | BrowserSocketData | (RelaySocket & { peer?: RelayPeer })) & { admitted: () => Promise<boolean>; refusal?: () => Promise<{ code: number; reason: string } | undefined> }
  const sockets = new Set<ServerWebSocket<WsData>>()
  // A worker's Steward is not read here: such a socket has its own source (chatUpgrade).
  const remoteChatWs = remoteChatWebSocketHandler((addr, thread, o) => remote.proxy.read(addr, thread, o), { pollMs: opts.remoteChatPollMs })
  // Host and Origin, for every request on both listeners (access/request-guard).
  const guard = createRequestGuard({ tailnetName: shortHostName })

  // Resolved once at startup. Applied at the top of both listeners, above the
  // WebSocket upgrades and /mcp, which are matched before the HTTP router.
  const logRefusal = refusalLogger()

  const gate = createGate({
    authDirPath: authDir(opts.seeyouraiHome),
    botsHome: opts.seeyouraiHome ?? defaultHarnessHome(),
    peerAccess,
    loginOnly,
    verifyHost,
    verifyWorker: createWorkerVerifier(authDir(opts.seeyouraiHome), identifyWorker, { log: opts.log ?? (l => console.error(l)) }),
    ...(opts.log ? { log: opts.log } : {}),
    tokenOf: req => sessionTokenOf(req),
    touched: token => deviceSeen.touch(token),
    logRefusal,
    loopbackRisks: opts.loopbackRisks ?? (() => loopbackRisks({ ...process.env, SEEYOURAI_PORT: String(opts.port) })),
  })

  // Print what the perimeter resolved to: an entry that does not parse is dropped,
  // so a device the operator thinks is allowed is silently refused. (Locked ignores them all,
  // and says so below.)
  if ((await loadAuth(authDir(opts.seeyouraiHome))).profile !== 'locked') {
    const { cidrs, invalid } = parseTrustedCidrs(peerAccess.extraCidrs)
    if (invalid.length) {
      console.error(
        `daemon: IGNORING ${invalid.length} unparseable SEEYOURAI_TRUSTED_CIDRS ` +
          `entr${invalid.length === 1 ? 'y' : 'ies'}: ${invalid.join(' | ')} — ` +
          `those callers WILL be refused. Expected e.g. 192.168.1.5/32 or 192.168.1.0/24, ` +
          `optionally followed by "# a label".`,
      )
    }
    if (cidrs.length) console.error(`daemon: trusting ${cidrs.length} configured CIDR(s) beyond loopback + tailnet: ${cidrs.join(', ')}`)
  }
  // Same for login-only networks, where a dropped entry fails open.
  if (loginOnly.invalid.length) {
    console.error(
      `daemon: IGNORING ${loginOnly.invalid.length} unparseable SEEYOURAI_LOGIN_ONLY_CIDRS ` +
        `entr${loginOnly.invalid.length === 1 ? 'y' : 'ies'}: ${loginOnly.invalid.join(' | ')} — ` +
        `those devices are NOT held to the sign-in page. Expected e.g. 192.168.1.5/32, ` +
        `optionally followed by "# a label".`,
    )
  }
  if (loginOnly.cidrs.length) console.error(`daemon: sign-in page only for ${loginOnly.cidrs.join(', ')}`)
  {
    const auth = await loadAuth(authDir(opts.seeyouraiHome))
    const mode = signInMode(auth)
    // An install from before the marker existed: a missing file must not read as "never set up".
    if ((auth.enforce || auth.profile === 'locked') && !auth.damaged) await markEnforced(authDir(opts.seeyouraiHome), true).catch(err => console.error(`daemon: could not write the sign-in marker: ${err instanceof Error ? err.message : String(err)}`))
    await syncProfileMarker(authDir(opts.seeyouraiHome), auth).catch(err => console.error(`daemon: could not write the profile record: ${err instanceof Error ? err.message : String(err)}`))
    const ignored = ignoredWideningNote(auth, peerAccess)
    if (ignored) console.error(ignored)
    console.error(`daemon: ACCESS: profile ${auth.profile === 'locked' ? 'LOCKED' : 'HOME'}, Terminal ${terminalOn(auth) ? 'on' : 'off'}`)
    if (mode !== 'off') console.error(`daemon: sign-in is ${mode === 'on' ? 'REQUIRED' : 'being WATCHED (nobody is refused)'}; other computers let in: ${auth.hosts.map(h => h.name).join(', ') || 'none'}`)
  }

  // Live chat WebSocket /ws/chat/<bot>/<thread>, for requests past `guard` and
  // `gate`. false = not a chat path; undefined = upgraded.
  type Upgrader = { upgrade(req: Request, o: { data: WsData; headers?: Record<string, string> }): boolean; timeout?(req: Request, seconds: number): void }
  const chatUpgrade = async (req: Request, url: URL, peer: string | undefined, g: Admitted, s: Upgrader, reGate: () => ReturnType<typeof gate>, admitted: () => Promise<boolean>): Promise<Response | undefined | false> => {
    const chat = matchChatWs(url.pathname)
    if (!chat) return false
    // `<bot>@<host>`: a bot on another computer, polled through the chat proxy.
    let addr: ReturnType<typeof parseRemoteBot> = null
    try { addr = parseRemoteBot(chat.bot) } catch { return new Response('bad agent address', { status: 400 }) }
    // A worker's Steward: the owner's own signed-in session, asked again at every read and every sweep.
    const again = async () => { const fresh = await reGate(); return 'response' in fresh ? null : { peerIp: peer, ...fresh } }
    const worker = addr ? workerOfAddress(`${addr.bot}@${addr.host}`) : null
    const steward = worker ? await workerStewardSocket(stewards, worker, { peerIp: peer, ...g }, again) : null
    if (steward && 'refused' in steward) return steward.refused
    const own = steward ?? { admitted } // the gate and this computer's own Steward's door
    const data = { ...(addr ? makeRemoteChatSocketData(addr, chat.thread, (/^[A-Za-z0-9_-]{1,64}$/.test(url.searchParams.get('after') ?? '') ? url.searchParams.get('after') : null) ?? undefined) : makeChatSocketData(chat.bot, chat.thread, opts.seeyouraiHome, (/^[A-Za-z0-9_-]{1,64}$/.test(url.searchParams.get('after') ?? '') ? url.searchParams.get('after') : null) ?? undefined)), handle: await accessAt(opts.seeyouraiHome).sessionHandleOf(req), ...own }
    return s.upgrade(req, { data }) ? undefined : new Response('websocket upgrade failed', { status: 400 })
  }
  // The full terminal, /ws/terminal/<bot> (commands/terminal-ws). Past `guard` and `gate`, it
  // also needs an Origin from one of our own pages (the guard lets a program with none through;
  // a terminal is only ever opened by our page), and terminal-access's yes for this browser.
  // false = not a terminal path; undefined = upgraded.
  const authDirPath = authDir(opts.seeyouraiHome)
  const terminalUpgrade = async (req: Request, url: URL, peer: string | undefined, g: Admitted, s: Upgrader, admitted: () => Promise<boolean>): Promise<Response | undefined | false> => {
    const bot = matchTerminalWs(url.pathname)
    if (bot === null) return false
    const at = clientAddress(req, peer) ?? peer ?? null
    if (req.headers.get('origin') === null || !isOwnOrigin(req, peer, declaredHosts())) {
      console.error(`daemon: TERMINAL REFUSED ${bot} from ${at ?? '<unknown>'}: not opened by a page of this dashboard`)
      return Response.json({ error: 'refused: a terminal opens only from this dashboard', reason: 'origin' }, { status: 403, headers: { 'cache-control': 'no-store' } })
    }
    const ctx = { peerIp: peer, ...g }
    const v = await accessIn(authDirPath).terminalPermission(req, ctx)
    if (!v.ok) {
      console.error(`daemon: TERMINAL REFUSED ${bot} from ${at ?? '<unknown>'}: ${v.reason}`)
      return terminalRefusalResponse(v)
    }
    const target = INSTANCE_ID_RE.test(bot) ? await cloneTerminalTarget(bot, instances) : await terminalTarget(bot, opts)
    if (!target) return Response.json({ error: `unknown agent or session '${bot}'` }, { status: 404 })
    if (!target.running) return Response.json({ error: `'${bot}' is not running` }, { status: 409 })
    const asked = new Request(req.url, { headers: req.headers })
    const data: TerminalSocketData & { admitted: () => Promise<boolean>; refusal: () => Promise<{ code: number; reason: string } | undefined> } = {
      kind: 'terminal', bot, session: target.session, ...termSize(url.searchParams.get('cols'), url.searchParams.get('rows')),
      ...(target.dir ? { asleep: () => sleepStateOf(target.dir!) !== 'awake' } : {}),
      handle: v.handle, who: v.who, ip: at,
      // The sweep asks again: still let in, and this browser still has the switch on.
      admitted: async () => (await admitted()) && (await accessIn(authDirPath).terminalPermission(asked, ctx, Date.now(), { held: true })).ok,
      // Told apart from a sign-out: the switch for this browser went off, which is what its terminal is closed for.
      refusal: async () => {
        const v = await accessIn(authDirPath).terminalPermission(asked, ctx, Date.now(), { held: true })
        return !v.ok && v.reason === 'device-off' ? { code: 4403, reason: 'Terminal was turned off for this device' } : undefined
      },
    }
    // The window key came in the offered protocols (a socket cannot set headers): pick the plain one, never the entry that holds the key.
    const offered = (req.headers.get('sec-websocket-protocol') ?? '').split(',').some(p => p.trim() === WINDOW_WS_PROTOCOL)
    return s.upgrade(req, { data, ...(offered ? { headers: { 'sec-websocket-protocol': WINDOW_WS_PROTOCOL } } : {}) }) ? undefined : new Response('websocket upgrade failed', { status: 400 })
  }
  // The owner's terminal on a worker (workers/terminal-door.ts): the page's socket, and the worker's own connection for it
  // (on the worker port only: the other listeners refuse its path). false = neither path; undefined = upgraded.
  const relayUpgrade = async (req: Request, url: URL, peer: string | undefined, g: Admitted, s: Upgrader, again: () => Promise<RouteCtx | null>): Promise<Response | undefined | false> => {
    const ctx = { peerIp: peer, ...g }
    const name = matchWorkerTerminalWs(url.pathname)
    if (name !== null && (req.headers.get('origin') === null || !isOwnOrigin(req, peer, declaredHosts()))) {
      return Response.json({ error: 'refused: a terminal opens only from this dashboard', reason: 'origin' }, { status: 403, headers: { 'cache-control': 'no-store' } })
    }
    const r = name !== null
      ? await pageSocket(workerTerminals, homeOf(opts), name, url.searchParams.get('session') ?? '', new Request(req.url, { headers: req.headers }), ctx, again)
      : await workerSocket(workerTerminals, req, url, ctx)
    if (r === null) return false
    if ('refused' in r) return r.refused
    const offered = (req.headers.get('sec-websocket-protocol') ?? '').split(',').some(p => p.trim() === WINDOW_WS_PROTOCOL)
    return s.upgrade(req, { data: r, ...(offered ? { headers: { 'sec-websocket-protocol': WINDOW_WS_PROTOCOL } } : {}) }) ? undefined : new Response('websocket upgrade failed', { status: 400 })
  }
  // Live view of an agent's headless browser, /ws/browser/<bot> (browser/hub.ts).
  // Full or Owner (requireFullDevice: signed-in Full-or-above session; loopback is NOT owner) + own Origin.
  const browserUpgrade = async (
    req: Request,
    url: URL,
    peer: string | undefined,
    g: Admitted,
    s: Upgrader,
    reGate: () => ReturnType<typeof gate>,
  ): Promise<Response | undefined | false> => {
    const bot = matchBrowserWs(url.pathname)
    if (bot === null) return false
    const at = clientAddress(req, peer) ?? peer ?? null
    if (req.headers.get('origin') === null || !isOwnOrigin(req, peer, declaredHosts())) {
      return Response.json({ error: 'refused: browser live view opens only from this dashboard', reason: 'origin' }, { status: 403, headers: { 'cache-control': 'no-store' } })
    }
    const ctx = { peerIp: peer, ...g }
    const notOwner = requireFullDevice(ctx)
    if (notOwner) return notOwner
    const ref = await resolveBotRef(bot, knownBots({ botsDir: opts.botsDir, seeyouraiHome: opts.seeyouraiHome }))
    if (!ref) return Response.json({ error: `unknown agent '${bot}' (unknown bot)` }, { status: 404 })
    const data: BrowserSocketData & { admitted: () => Promise<boolean> } = {
      kind: 'browser',
      bot: ref.name,
      who: g.via ?? 'session',
      ip: at,
      sender: await accessAt(opts.seeyouraiHome).callerOf(req, ctx).catch(() => undefined),
      // Re-check both gate admission and owner status on each sweep so sign-out/revocation
      // closes an open live-view socket even if sign-in is later turned off or watched.
      admitted: async () => {
        const fresh = await reGate()
        return !('response' in fresh) && requireFullDevice({ peerIp: peer, ...fresh }, { held: true }) === null
      },
    }
    // The window key came in the offered protocols: answer with the plain one only, never the entry that holds the key.
    const offered = (req.headers.get('sec-websocket-protocol') ?? '').split(',').some(p => p.trim() === WINDOW_WS_PROTOCOL)
    return s.upgrade(req, { data, ...(offered ? { headers: { 'sec-websocket-protocol': WINDOW_WS_PROTOCOL } } : {}) }) ? undefined : new Response('websocket upgrade failed', { status: 400 })
  }
  const websocket = {
    // Nothing sent here is bigger: keys, sizes, and a terminal's output in pieces. A bigger message ends its socket.
    maxPayloadLength: 1024 * 1024,
    open(ws: ServerWebSocket<WsData>) {
      sockets.add(ws)
      if (ws.data.kind === 'relay') {
        ws.data.peer = { send: d => { ws.send(d) }, queued: () => ws.getBufferedAmount(), close: (code, reason) => ws.close(code, reason) }
        return ws.data.join(ws.data.peer)
      }
      if (ws.data.kind === 'terminal') terminals.open(ws as ServerWebSocket<TerminalSocketData>)
      else if (ws.data.kind === 'browser') void browserHub.open(ws as ServerWebSocket<BrowserSocketData>)
      else if (ws.data.kind === 'remote-chat') remoteChatWs.open(ws as ServerWebSocket<RemoteChatSocketData>)
      else void chatWs.open(ws as ServerWebSocket<ChatSocketData>)
    },
    message(ws: ServerWebSocket<WsData>, msg: string | Buffer) {
      if (ws.data.kind === 'relay') return ws.data.peer && ws.data.message(ws.data.peer, msg)
      if (ws.data.kind === 'terminal') terminals.message(ws as ServerWebSocket<TerminalSocketData>, msg)
      else if (ws.data.kind === 'browser') void browserHub.message(ws as ServerWebSocket<BrowserSocketData>, msg)
      else if (ws.data.kind === 'remote-chat') remoteChatWs.message()
      else chatWs.message()
    },
    close(ws: ServerWebSocket<WsData>, code: number = 1006) {
      sockets.delete(ws)
      if (ws.data.kind === 'relay') return ws.data.peer && ws.data.left(ws.data.peer, code)
      if (ws.data.kind === 'terminal') terminals.close(ws as ServerWebSocket<TerminalSocketData>)
      else if (ws.data.kind === 'browser') browserHub.close(ws as ServerWebSocket<BrowserSocketData>)
      else if (ws.data.kind === 'remote-chat') remoteChatWs.close(ws as ServerWebSocket<RemoteChatSocketData>)
      else chatWs.close(ws as ServerWebSocket<ChatSocketData>)
    },
  }

  // Both listeners, after their own /healthz: the guard, the gate, the chat socket, then
  // `own` (what only that listener serves; null = not its path), then the web routes.
  const pastHealthzInner = async (
    req: Request,
    url: URL,
    peer: string | undefined,
    s: Upgrader,
    own: (ctx: RouteCtx) => Response | Promise<Response> | null = () => null,
    isPlainHttp = false,
  ): Promise<Response | undefined> => {
    // Is the page asking one of ours? Before the gates below, which only see an address.
    const foreign = await guard(req, peer)
    if (foreign) return foreign
    // The app talk API lives only on its own 127.0.0.1 listener (see commands/app-api).
    if (url.pathname === APP_API_BASE || url.pathname.startsWith(`${APP_API_BASE}/`)) {
      return apiError(404, 'not_found', 'the app API is served on its own loopback port, not this one')
    }
    if (isPlainHttp) {
      const blocked = await checkHttpsOnly({
        req,
        url,
        peer,
        authDirPath,
        tlsServing: Boolean(https?.server()),
        tlsPort: https?.server()?.port ?? tlsPort,
      })
      if (blocked) return blocked
    }
    const g = await gate(req, url, peer)
    if ('response' in g) return g.response
    // Only a request that got past the gate may be held longer than Bun's 10 s default.
    const held = extendHold(s, req, url)
    if (held !== null) opts.onHold?.(req.method, url.pathname, held)
    // A socket outlives the request that opened it, so it keeps the question (see the sweep
    // below). The copy holds only the address and headers, no body.
    const asked = new Request(req.url, { headers: req.headers })
    const reGate = () => gate(asked, url, peer, { held: true })
    // The Steward's door, before the sockets (web-routes asks it for the routes, with their body): and again while a socket is open, so signing out ends it.
    const door = (a: Admitted) => hostDoor(asked, url, { peerIp: peer, ...a }, opts.seeyouraiHome ?? defaultHarnessHome(), async id => (await instances?.get(id))?.agent)
    const closed = await door(g)
    if (closed) return closed
    const admitted = async () => {
      const again = await reGate()
      return !('response' in again) && (await door(again)) === null
    }
    const chat = await chatUpgrade(req, url, peer, g, s, reGate, admitted)
    if (chat !== false) return chat
    const term = await terminalUpgrade(req, url, peer, g, s, admitted)
    if (term !== false) return term
    const relayed = await relayUpgrade(req, url, peer, g, s, async () => {
      const fresh = await reGate()
      return 'response' in fresh || (await door(fresh)) !== null ? null : { peerIp: peer, ...fresh }
    })
    if (relayed !== false) return relayed
    const br = await browserUpgrade(req, url, peer, g, s, reGate)
    if (br !== false) return br
    const mine = own({ peerIp: peer, ...g })
    if (mine) return mine
    // The feed is a long poll: Bun cuts a request idle for 10 s unless told otherwise.
    if (url.pathname === NOTIFY_FEED_PATH) s.timeout?.(req, FEED_IDLE_S)
    // peer is the source IP; mail ingest derives the origin host from it, never from the payload.
    // Text answers go gzipped to a browser that takes it (compress.ts): a phone pays for every byte.
    return maybeGzip(req, (await web(req, { peerIp: peer, ...g })) ?? new Response('not found', { status: 404 }))
  }

  // Every HTML answer, gate pages and login redirects included, refuses to be framed by another
  // origin. The dashboard frames its own pages (canvas views, the live browser, link embeds that
  // point at it), so 'self' / SAMEORIGIN, not none. A page already carrying its own policy keeps it
  // (/login sends 'none').
  const pastHealthz: typeof pastHealthzInner = async (...args) => {
    const res = await pastHealthzInner(...args)
    return res ? withFrameGuard(res) : res
  }

  const server = Bun.serve<WsData>({
    port: opts.port,
    hostname: opts.hostname ?? '0.0.0.0',
    ...(opts.idleTimeoutS !== undefined ? { idleTimeout: opts.idleTimeoutS } : {}),
    ...quietErrors,
    async fetch(req, server) {
      const url = URL.parse(req.url)
      if (!url) return badRequest()
      const peer = server.requestIP(req)?.address
      // The full connection (caller address and port, our port), so a trace finds exactly this socket (workers/job-caller).
      notePeerPort(req, (server.requestIP(req) as { port?: number } | null)?.port, { ...(peer ? { ip: peer } : {}), ...(server.port ? { local: server.port } : {}) })
      // /healthz answers everyone, login-only peers included. The CLI reads a refusal
      // as "daemon down" and kickstarts it, so a login-only CIDR covering this machine
      // must not make the daemon look dead.
      if (url.pathname === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
        const nonce = url.searchParams.get('nonce') ?? ''
        const proof = daemonKey && isLoopback(peer) && NONCE_RE.test(nonce) ? daemonProof(daemonKey, nonce) : undefined
        // Which process, on which commit: only beside a proof, so only to this home's own commands.
        return Response.json({ ok: true, service: 'seeyourai', version: opts.version, ...(proof ? { proof, pid: process.pid, sha: startedOn, tls: Boolean(https?.server()) } : {}) })
      }
      if (isWorkerPath(url.pathname)) return notOnWorkerPort()
      return pastHealthz(req, url, peer, server, ctx =>
        url.pathname === '/mcp' ? mcp(req, ctx)
        : url.pathname === '/healthz' ? Response.json({ ok: true, service: 'seeyourai', version: opts.version })
        : null,
      true)
    },
    websocket,
  })

  // The HTTPS listener, on its own port (default 4301) and delegating to the same route
  // handler. It starts once cert and key exist in ~/.seeyourai/tls/.
  // Beside another home's service, only ports that were asked for: these are its own.
  const its = daemonUnit()
  const beside = its.file !== null && its.whose !== 'ours'
  const tlsDir = join(opts.seeyouraiHome ?? defaultHarnessHome(), 'tls')

  const tlsFetch = async (req: Request, s: Upgrader & { requestIP(r: Request): { address: string } | null }) => {
    const url = URL.parse(req.url)
    if (!url) return badRequest()
    const peerIp = s.requestIP(req)?.address
    if (url.pathname === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
      return Response.json({ ok: true, service: 'seeyourai', tls: true, version: opts.version })
    }
    // Same gate as the plain listener. TLS proves the SERVER's identity, never
    // the caller's — so encryption must not be mistaken for authorization.
    // No /mcp here: the plain listener only serves it.
    if (isWorkerPath(url.pathname)) return notOnWorkerPort()
    return pastHealthz(req, url, peerIp, s)
  }

  // The worker port: /api/worker/* and its own /healthz, nothing else, over this home's own
  // pinned certificate. Same guard and gate as the others; a worker is still token + signature + machine.
  const workerFetch = async (req: Request, s: Upgrader & { requestIP(r: Request): { address: string } | null }) => {
    const url = URL.parse(req.url)
    if (!url) return badRequest()
    if (url.pathname === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) return Response.json({ ok: true, service: 'seeyourai', worker: true })
    if (!isWorkerPath(url.pathname)) return new Response('not found', { status: 404 })
    return pastHealthz(req, url, s.requestIP(req)?.address, s)
  }
  const wantWorkerPort = opts.workerPort ?? null
  let startingWorkerPort: Promise<boolean> | null = null
  // One start at a time: the retry timer and an invite may ask together.
  startWorkerPort = () => (startingWorkerPort ??= openWorkerPort().finally(() => { startingWorkerPort = null }))
  const openWorkerPort = async (): Promise<boolean> => {
    quietChecks = 0
    if (workerServer?.port) return true
    if (wantWorkerPort === null || (beside && !process.env.SEEYOURAI_WORKER_PORT)) return false
    let host: string
    try {
      const want = opts.workerHost ?? opts.hostname ?? '0.0.0.0'
      const got = typeof want === 'function' ? await want() : want
      if (!got || typeof got === 'object') {
        const msg = typeof got === 'object' && got ? got.waiting : 'the worker port is waiting for Tailscale to come up on this computer (it retries by itself); workers cannot reach this computer until it does'
        if (workerWaiting !== msg) console.error(`daemon: ${msg}`)
        workerWaiting = msg
        return false
      }
      host = got
    } catch (err) {
      console.error(`daemon: worker port: could not find this computer's tailnet address: ${err instanceof Error ? err.message : String(err)}`)
      return false
    }
    try {
      const c = await ensureWorkerCert(authDir(opts.seeyouraiHome))
      workerServer = Bun.serve<WsData>({
        port: wantWorkerPort,
        hostname: host,
        tls: { cert: c.cert, key: c.key },
        // Nothing a worker sends is bigger than a bundle (BUNDLE_MAX_BYTES plus a little); the server drops a larger body before the handler reads it.
        maxRequestBodySize: BUNDLE_MAX_BYTES + 2 * 1024 * 1024,
        ...(opts.idleTimeoutS !== undefined ? { idleTimeout: opts.idleTimeoutS } : {}),
        ...quietErrors,
        fetch: workerFetch,
        websocket,
      })
      workerWaiting = null
      console.error(`daemon: worker port :${workerServer.port} on ${host} (https, certificate ${c.pin})`)
      return true
    } catch (err) {
      // Never let it take the dashboard down: workers just cannot join or call until it starts (the retry tries again).
      workerWaiting = `the worker port could not start on ${host}:${wantWorkerPort} (${err instanceof Error ? err.message : String(err)}); it retries by itself`
      console.error(`daemon: ${workerWaiting}`)
      return false
    }
  }
  // Open it now, or (needed) when there is something for it to serve: sign-in on, and a worker or an open invite.
  const workersNeedPort = async (): Promise<boolean> => {
    const a = await loadAuth(authDir(opts.seeyouraiHome)).catch(() => null)
    if (!a || a.damaged || signInMode(a) !== 'on') return false
    const f = await workersAt(opts.seeyouraiHome).file()
    return !!f && (f.workers.length > 0 || f.invites.some(i => i.expiresAt > Date.now()))
  }
  if (wantWorkerPort !== null && (opts.workerPortWhen !== 'needed' || await workersNeedPort())) await startWorkerPort()
  // Keep it true to what is needed: bind late when the tailnet was not up at start, and (when it
  // opens only as needed) close it once no worker or open invite remains. Closed only after two
  // quiet checks in a row, so an invite being made at this moment is never cut off.
  const reconcileWorkerPort = async () => {
    if (wantWorkerPort === null) return
    const needed = opts.workerPortWhen !== 'needed' || await workersNeedPort()
    if (needed) {
      quietChecks = 0
      if (!workerServer?.port) await startWorkerPort()
    } else if (workerServer?.port && ++quietChecks >= 2 && !(await workersNeedPort()) && workerServer?.port) {
      workerServer.stop(true)
      workerServer = undefined
      quietChecks = 0
      console.error('daemon: worker port closed: no workers and no open invites')
    }
  }
  const stopWorkerRetry = wantWorkerPort === null ? undefined
    : (opts.workerRetry ?? ((tick: () => Promise<void>) => { const t = setInterval(() => { void tick().catch(() => {}) }, 30_000); return () => clearInterval(t) }))(() => reconcileWorkerPort().catch(e => console.error(`daemon: worker port check failed: ${e instanceof Error ? e.message : String(e)}`)))

  https = createTlsListener({
    tlsDir,
    serve: pair => Bun.serve<WsData>({
      port: tlsPort,
      hostname: opts.hostname ?? '0.0.0.0',
      tls: pair,
      ...(opts.idleTimeoutS !== undefined ? { idleTimeout: opts.idleTimeoutS } : {}),
      ...quietErrors,
      fetch: tlsFetch,
      websocket,
    }),
    log: line => process.stderr.write(`daemon: ${line} (port ${tlsPort})\n`),
  })
  const syncTls = async (): Promise<boolean> => (beside && !process.env.SEEYOURAI_TLS_PORT ? false : https!.sync())

  // Renew before binding. A Bun.serve keeps the certificate it was built with, so a
  // renewal must rebind the listener or the socket keeps serving the expired one.
  // Auto-renewal only runs on hosts that already have TLS: issuing a certificate
  // names the host in Certificate Transparency logs, which the daemon must not do
  // unasked. It also keeps `tailscale cert` out of tests.
  // A certificate that arrives while this runs (the owner ran `tls setup`) counts from then on.
  let hasCert = await Bun.file(join(tlsDir, 'cert.pem')).exists()
  const autoRenew = () => opts.tlsAutoRenew ?? hasCert

  let warnedSelfSignedExpiry = false
  const refreshCert = async (reason: 'startup' | 'daily') => {
    if (!autoRenew()) return
    const r = await ensureCert({ tlsDir }).catch(err => ({
      renewed: false,
      state: { daysLeft: null, notAfter: null, missing: false },
      note: `renewal errored: ${err instanceof Error ? err.message : String(err)}`,
    }))
    const isSelfSigned = r.note.startsWith('self-signed cert ')
    const selfSignedNearExpiry = isSelfSigned && (r.state.daysLeft ?? 99) <= RENEW_WHEN_DAYS_LEFT
    // Startup always reports once, so a healthy path is distinguishable from
    // renewal not being wired in. For self-signed certs, near-expiry logs once.
    const notable = isSelfSigned
      ? selfSignedNearExpiry && !warnedSelfSignedExpiry
      : r.renewed || r.note.includes('FAILED') || r.note.includes('errored') || (r.state.daysLeft ?? 99) <= ALARM_WHEN_DAYS_LEFT
    if (reason === 'startup' || notable) {
      if (selfSignedNearExpiry) warnedSelfSignedExpiry = true
      process.stderr.write(`${renewalLogLine(r)} (${reason})\n`)
    }
    if (r.renewed) await syncTls()
  }

  await refreshCert('startup')
  await syncTls()

  // Only where this daemon really serves the certificate, and (unless a test supplies its
  // own) only where renewal is on, which keeps `tailscale` out of tests. A failure keeps the last answer.
  const refreshOwnUrl = async () => {
    const lookupOwnUrl = opts.lookupOwnUrl ?? (autoRenew() ? (p: { local: number; tls: number }) => publicDashboardUrl(p.local, p.tls) : null)
    if (!lookupOwnUrl || !https?.server()) { ownUrl = null; return }
    ownUrl = peerDashboardUrl(await lookupOwnUrl({ local: opts.port, tls: tlsPort }).catch(() => ownUrl))
  }
  if (https.server()) await refreshOwnUrl()
  // A first certificate, or a new one, is served without a restart: the files are looked at every few seconds, so it does
  // not matter who wrote them, and there is no route to ask for it. A restart would serve the same (access/tls-listener.ts).
  const stopTlsWatch = startPeriodic(async () => {
    if (!(await syncTls())) return
    hasCert = true
    console.error(`daemon: HTTPS is on, port ${https?.server()?.port ?? tlsPort} (a new certificate; no restart needed)`)
    await refreshOwnUrl()
  }, opts.tlsWatchMs ?? TLS_WATCH_MS)

  // Renewal opens 30 days before expiry, so a daily check gives ~30 chances to
  // recover from a transient failure. `tailscale cert` returns its cache until near expiry.
  // Signing a browser out must also end what it has open: a chat socket whose session was
  // revoked, expired or logged out, or that sign-in (turned on since) would now refuse, is
  // closed within a few seconds. The client reconnects and is judged like anyone else.
  // Also run at once when a dashboard revoke ends a session (sessionSockets above); a revoke made at a
  // terminal in another process is picked up by the next sweep, within a few seconds.
  async function sweepSockets() {
    for (const ws of [...sockets]) {
      if (await ws.data.admitted().catch(() => false)) continue
      sockets.delete(ws)
      // The sweep can run between the switch being saved and the terminal being told: it must say the same thing.
      const why = await ws.data.refusal?.().catch(() => undefined)
      try { ws.close(why?.code ?? 4401, why?.reason ?? 'signed out') } catch { /* already closed */ }
      // A peer that never answers the close must not keep the line open.
      setTimeout(() => { try { ws.terminate() } catch { /* gone */ } }, 1000).unref?.()
    }
  }
  const stopSocketSweep = startPeriodic(async () => {
    // Who may go on is asked first: a notice that is slow to send must not keep a terminal or a socket open.
    await workerTerminals.tick().catch(e => console.error('daemon: worker terminals:', e))
    await sweepSockets()
    // A grant made at a terminal (another process) is told here, within a few seconds. Not waited for: the next sweep only comes when this one is over.
    void ownerNotices.drain().catch(() => {})
  }, opts.socketSweepMs ?? 3000, undefined, opts.socketSweepClock)
  const renewTimer = setInterval(() => void refreshCert('daily').then(refreshOwnUrl), 24 * 60 * 60 * 1000)
  renewTimer.unref?.()
  const home = homeOf(opts)
  // "Tell me if it goes quiet" (computers/quiet-watch.ts): the computers the owner asked this one to watch.
  const quietWatch = createQuietWatch({
    file: join(machineWatchdogDir(home), 'quiet-watch.json'),
    send: ownerAlertSender({ push, seeyouraiHome: home, botsDir: opts.botsDir, title: 'Computers', url: '/machines', log: l => console.error(`daemon: ${l}`) }),
    clock: () => alertClock(loadGlobalConfig(home)),
    log: l => console.error(`daemon: ${l}`),
  })
  const stopMinuteSweep = startPeriodic(async () => {
    // A slow alert channel must not delay the browser sweep.
    if (!beside) {
      void checkLowDisk({
        home, insights,
        send: async message => (await ownerHere(home, opts.harnessDir ?? assets().root()).tell(message)) ?? false,
      }).catch(err => console.error('daemon: low disk check failed:', err))
    }
    // Every computer's disk, this one's and the workers', by the busy history (workers/disk-notice.ts).
    if (!beside && busyHistory && opts.seeyouraiHome) {
      void checkComputerDisks({
        dir: machineWatchdogDir(home),
        computers: () => diskComputers(opts.seeyouraiHome!),
        points: name => busyHistory.points(name, 1),
        send: async message => (await ownerHere(home, opts.harnessDir ?? assets().root()).tell(message)) ?? false,
        toldElsewhere: async name => name === LOCAL_WORKER && await toldLowDisk(home),
      }).catch(err => console.error('daemon: computer disk check failed:', err))
    }
    if (!beside) void background?.tick().catch(err => console.error('daemon: background running check failed:', err))
    if (!beside) void quietWatchTick(remote.computers, quietWatch).catch(err => console.error('daemon: quiet watch failed:', err))
    browserHub.sweepControl()
    await agentBrowsers.sweepIdle()
  }, 60_000)
  // "Keep Tailscale connected" (src/keep-tailscale), on the main computer and on every worker: this service runs on both.
  const stopTailscaleKeeper = beside || !opts.seeyouraiHome ? null : startTailscaleKeeper({
    home,
    tell: ownerAlertSender({ push, seeyouraiHome: home, botsDir: opts.botsDir, title: 'Tailscale', url: '/machines', what: 'tailscale', log: l => console.error(`daemon: ${l}`) }),
    log: l => console.error(`daemon: tailscale: ${l}`),
  })
  // The every-minute tick, run here while the daemon is up; the LaunchAgent / crontab line is the fallback.
  // Only for an installed copy's own daemon (isInstalledCopy): a source checkout or a daemon beside a proven one does not tick.
  const tickRoot = opts.harnessDir ?? assets().root()
  const daemonTick: DaemonTick | undefined = opts.daemonTick === false || beside ? undefined
    : (opts.daemonTick ?? (opts.seeyouraiHome && isInstalledCopy(tickRoot, compiledBinary())
      ? createDaemonTick({ run: spawnTick([launcherOf(tickRoot), 'tick'], process.env, opts.seeyouraiHome), log: line => console.error(line) })
      : undefined))
  // After a tick of its own has worked, the old every-minute job of the system goes (only when the service is installed; retire-tick-job.ts).
  // Asked again every 10 minutes while the job has to stay, once nothing is left to retire, never again.
  let retireAfter = 0
  let retired = false
  let saidRetire = ''
  const retireOldJob = async () => {
    if (retired || !opts.seeyouraiHome || Date.now() < retireAfter) return
    retireAfter = Date.now() + 10 * 60_000
    const line = await retireTickJob({ seeyouraiHome: opts.seeyouraiHome, harnessDir: tickRoot, port: opts.port })
    if (line && line !== saidRetire) { saidRetire = line; console.error(`daemon: ${line}`) }
    // Done, or it waits for the person (macOS asks before the crontab changes), or it failed: asking again would only bring the
    // system's question back every 10 minutes. The next start of the daemon tries once more.
    if (line === null || line.startsWith('The dashboard runs schedules itself') || line.includes(CRON_WAITS) || line.startsWith('The background job was left as it is')) retired = true
  }
  const stopDaemonTick = daemonTick ? everyMinute(() => { void daemonTick.tick().then(ok => ok ? retireOldJob() : undefined).catch(() => {}) }) : undefined
  const stopJournal = opts.journalCheck ? startPeriodic(opts.journalCheck, opts.journalEveryMs ?? 60_000, undefined, opts.journalClock) : null
  const stopRegistry = opts.registryCheck ? startPeriodic(opts.registryCheck, opts.registryEveryMs ?? 60_000, undefined, opts.registryClock) : null
  const stopPortal = opts.portalCheck ? startPeriodic(opts.portalCheck, opts.portalEveryMs ?? 20_000, undefined, opts.portalClock) : null
  const stopSkillUsage = opts.skillUsageCheck ? startPeriodic(opts.skillUsageCheck, opts.skillUsageEveryMs ?? 10 * 60_000, undefined, opts.skillUsageClock) : null
  const stopMemoryInbox = opts.memoryInboxCheck ? startPeriodic(opts.memoryInboxCheck, opts.memoryInboxEveryMs ?? 60_000, undefined, opts.memoryInboxClock) : null

  // Log every bot's card changes in its feed, whoever made them; one look at every bot first.
  const boardWatch = opts.boardWatch === false ? null : startBoardWatch(boardWatchFor({ botsDir: opts.botsDir, seeyouraiHome: opts.seeyouraiHome }, opts.boardWatch ?? {}))

  // The app talk API: a separate socket, always on 127.0.0.1. With no tokens it
  // answers 401 to everything. SEEYOURAI_APP_PORT=off disables it.
  const appPort = opts.appApiPort !== undefined ? opts.appApiPort : beside && !process.env.SEEYOURAI_APP_PORT ? null : appApiPortFromEnv()
  const appApi: AppApiListener | null = appPort === null ? null : startAppApiListener({
    port: appPort,
    botsDir: opts.botsDir,
    seeyouraiHome: opts.seeyouraiHome,
    hasSession: opts.hasSession,
    voice,
  })

  // The brain functions on a private socket in this home (never on a TCP route). Only after the port above is bound: that bind
  // is what keeps two daemons from sharing a home. A test passes false, or no home.
  const brainSocket = opts.brainSocket === false || !opts.seeyouraiHome ? null : startBrainSocket({ home: opts.seeyouraiHome })

  const port = server.port ?? opts.port
  // Awaited so the loop is running when startDaemon returns; a failure here must not stop the dashboard.
  await workerService?.startIfReady().catch(err => console.error('worker service did not start:', err))
  // A worker already enrolled under a name this computer's runner uses would be confused with it: say so, and stay off.
  const clash = opts.seeyouraiHome ? (await workersAt(opts.seeyouraiHome).file())?.workers.filter(w => RESERVED_WORKER_NAMES.includes(w.name)).map(w => w.name) ?? [] : []
  localStaysOff ||= clash.length > 0
  if (clash.length) console.error(`daemon: LOCAL JOBS stay off: a worker is enrolled as ${clash.join(', ')}, a name reserved for this computer's own runner (seeyourai worker revoke ${clash[0]})`)
  else await localRunner?.startIfReady().catch(err => console.error('local jobs did not start:', err))
  const cloudTick = () => void cloudRunner?.tick().catch(err => console.error('daemon: cloud jobs:', err instanceof Error ? err.message : err))
  if (cloudRunner) { cloudTick(); cloudTimer = setInterval(cloudTick, CLOUD_TICK_MS); cloudTimer.unref?.() }
  return {
    port,
    url: `http://localhost:${port}`,
    // Live: a first certificate starts it while the dashboard runs.
    get tlsPort() { return https?.server()?.port },
    appApiPort: appApi?.port,
    // Live: the port may open late (tailnet came up) or close (nothing needs it).
    get workerPort() { return workerServer?.port },
    // The primary's owner may have a terminal open here: what runs in it is ended too, never left behind.
    leaveJobs: async () => { clearInterval(cloudTimer); cloudRunner?.stop(); workerTerminals.close(); await Promise.all([localRunner?.stop(), workerService?.endTerminal?.(), busyKeeper?.stop()]) },
    stop: () => {
      clearInterval(renewTimer)
      stopTlsWatch()
      stopSocketSweep()
      clearInterval(jobTimer)
      busyKeeper?.cancel()
      if (instanceTimer) clearInterval(instanceTimer)
      if (telegramWatchTimer) clearInterval(telegramWatchTimer)
      telegramWatch?.stop()
      stopMinuteSweep()
      stopTailscaleKeeper?.()
      stopDaemonTick?.()
      browserHub.shutdown()
      void agentBrowsers.stopAll()
      stopJournal?.()
      boardWatch?.stop()
      push.stop()
      chatFeed.stop()
      stopRegistry?.()
      stopPortal?.()
      stopMemoryInbox?.()
      stopSkillUsage?.()
      workerTerminals.close()
      void workerService?.stop()
      void localRunner?.stop()
      clearInterval(cloudTimer)
      cloudRunner?.stop()
      stopWorkerRetry?.()
      if (autoUpdateTimer) clearInterval(autoUpdateTimer)
      workerCommands.close()
      stewards.close()
      if (speechSetup.cancel()) console.error('daemon: stopping the speech setup; what Homebrew is in the middle of is let finish')
      server.stop(true)
      https?.stop()
      workerServer?.stop(true)
      appApi?.stop()
      brainSocket?.stop()
      void voice.close?.()  // optional: test fakes predate close()
    },
  }
}
