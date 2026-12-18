// The all-in-one daemon: one HTTP server hosting the dashboard, the JSON API
// (/api/*), /healthz and the MCP surface (/mcp). Meant to run under launchd/systemd.

import { WINDOW_WS_PROTOCOL } from '../lib/access/window-key.ts'
import { realTelegramSleepWatch } from './telegram-sleep-service.ts'
import { maybeGzip } from './compress.ts'
import { withFrameGuard } from './frame-guard.ts'
import { sleepStateOf } from '../lib/bot/sleep-state.ts'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { createSwitchWatch, realSwitchWatchDeps, type SwitchWatch, type SwitchWatchDeps } from './harness-switch-watch.ts'
import { restartAgentDefault } from './bot-admin-routes.ts'
import { setAgentRestarter, sweepTrashDaily } from './maintainer-actions.ts'
import { localAiSetupReader } from './ai-setup.ts'
import { assets, compiledBinary, launcherOf } from '../lib/core/assets.ts'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { daemonUnit } from '../lib/system/daemon-unit.ts'
import { readFile } from 'node:fs/promises'
import { daemonProof, ensureDaemonKey, NONCE_RE } from '../lib/access/daemon-proof.ts'
import { isLoopback } from '../lib/access/request-guard.ts'
import { cloneGraceMs, cloneMaxWaitMs, createWorkerAutoUpdater, isUpdateNotice, workerAutoUpdateOn } from '../lib/jobs/worker-auto-update.ts'
import { loadGlobalConfig } from '../lib/channels/operator.ts'
import { appendMessage, readThreadTail, sanitizeId } from './chat.ts'
import { OFFICIAL_RELEASE_SOURCE } from '../lib/jobs/worker-commands.ts'
import { localChatFeed, localComputerInsights, localJobs, localPush, localWorkerCommands, localWorkQueue, webRoute, type DashboardOpts } from './web-routes.ts'
import { FEED_IDLE_S, NOTIFY_FEED_PATH } from './notify-routes.ts'
import { createRemoteServices } from './remote-services.ts'
import { dashboardSpeech } from './voice-routes.ts'
import { parseRemoteBot } from '../lib/channels/remote-bots.ts'
import { startPeriodic, type IntervalClock } from './journal-timer.ts'
import { createDaemonTick, everyMinute, spawnTick, type DaemonTick } from './daemon-tick.ts'
import { createVoiceService } from '../lib/voice/voice.ts'
import { createMcpHandler } from './mcp.ts'
import { APP_API_BASE, appApiPortFromEnv, apiError, startAppApiListener, type AppApiListener } from './app-api.ts'
import {
  chatWebSocketHandler,
  makeChatSocketData,
  makeRemoteChatSocketData,
  matchChatWs,
  remoteChatWebSocketHandler,
  type ChatSocketData,
  type RemoteChatSocketData,
} from './chat-ws.ts'
import { createTerminalHub, matchTerminalWs, termSize, type TerminalSocketData } from './terminal-ws.ts'
import { dropNote, loadPins, recordNote } from './page-notes.ts'
import { agentLockedDown } from './browser-routes.ts'
import { LOCKED_DOWN_NO_SIGN_IN, signedInMessage } from '../lib/browser/signed-in.ts'
import { senderOf } from '../lib/channels/sender-request.ts'
import { createBrowserHub, matchBrowserWs, type BrowserSocketData } from './browser-ws.ts'
import { createAgentBrowserManager, type AgentBrowserManagerOpts } from '../lib/browser/agent-browser.ts'
import type { CdpConnector } from '../lib/browser/cdp-screencast.ts'
import { homeOf, knownBots, requireFullDevice } from './route-kit.ts'
import { resolveBotRef } from '../lib/bot/bot-roster.ts'
import { sessionHandleOf } from './session-handle.ts'
import { ownerAlertSender, ownerNoticeSender } from './owner-notice-send.ts'
import { quietWatchTick } from './quiet-watch-routes.ts'
import { createQuietWatch } from '../lib/system/quiet-watch.ts'
import { alertClock } from '../lib/claude/auth-health.ts'
import { checkLowDisk } from './low-disk-notice.ts'
import { machineWatchdogDir, resolveAlertContext } from './ops-alert.ts'
import { createBackgroundWatch, isInstalledCopy, type BackgroundWatch } from './background-watch.ts'
import { registerTick } from './register-cron.ts'
import { notify } from './notify.ts'
import { drainOwnerNotices, type OwnerNoticeSend } from '../lib/access/owner-notice.ts'
import { terminalPermission, terminalRefusalResponse } from './terminal-access.ts'
import { cloneTerminalTarget, terminalTarget } from './terminal-routes.ts'
import { INSTANCE_ID_RE } from '../lib/jobs/instance.ts'
import { clientAddress } from '../lib/access/caller.ts'
import { extendHold } from '../lib/core/hold-timeout.ts'
import { createRequestGuard, declaredHosts, isOwnOrigin } from '../lib/access/request-guard.ts'
import { shortHostName } from '../lib/system/system-info.ts'
import { parseTrustedCidrs, peerAccessFromEnv } from '../lib/access/peer-access.ts'
import { ignoredWideningNote, resetNote, settleAccessProfile, type AccessProfile } from '../lib/access/access-profile.ts'
import { loginOnlyFromEnv, type LoginOnlyOpts } from '../lib/access/login-only.ts'
import { authDir, loadAuth, markEnforced, syncProfileMarker, signInMode, terminalOn } from '../lib/access/auth-store.ts'
import { checkHttpsOnly } from '../lib/access/https-only.ts'
import { createGate, type Admitted } from '../lib/access/gate.ts'
import { createHostVerifier, createNodeIdentifier, localTailnet, type HostVerifier, type Tailnet } from '../lib/access/host-credential.ts'
import { loadApprovals } from '../lib/jobs/worker-approvals.ts'
import { mailTrustedComputers, mailTrustedComputersWith, runMailTrustMigration } from '../migrations/004-mail-trusted-computers.ts'
import { createWorkerVerifier, isWorkerPath } from '../lib/jobs/worker-auth.ts'
import { loadWorkers } from '../lib/jobs/worker-tokens.ts'
import { probedEndpoint, workerEndpoint } from '../lib/jobs/worker-invite.ts'
import { ensureWorkerCert, probeCert } from '../lib/jobs/worker-trust.ts'
import { RESERVED_WORKER_NAMES } from '../lib/jobs/local-jobs.ts'
import { notePeerPort } from '../lib/jobs/job-caller.ts'
import { BUNDLE_MAX_BYTES } from '../lib/jobs/job-bundle.ts'
import { loopbackRisks } from '../lib/access/loopback-risks.ts'
import { createInstanceService, type InstanceService } from './instances.ts'
import { createLocalJobRunner, type LocalJobRunner } from './local-jobs.ts'
import type { WorkQueue } from './work-queue.ts'
import { createWorkerService, type DaemonWorkerService, type WorkerServiceOpts } from './worker-service.ts'
import { parseCookies, SESSION_COOKIE } from './auth-routes.ts'
import { checkShortSignIn } from '../lib/access/short-signin.ts'
import { createSeenTracker } from '../lib/access/device-requests.ts'
import { notifierFromEnv } from '../lib/access/device-notifier.ts'
import { peerDashboardUrl } from '../lib/access/peer-url.ts'
import { ALARM_WHEN_DAYS_LEFT, ensureCert, publicDashboardUrl, renewalLogLine, RENEW_WHEN_DAYS_LEFT } from '../lib/access/tls-cert.ts'
import { boardsRootOf, setBoardsRoot } from '../lib/bot/board-spaces.ts'
import { boardWatchFor, startBoardWatch, type BoardWatchDeps } from './board-watch.ts'
import type { ServerWebSocket } from 'bun'



export interface DaemonOpts extends Omit<DashboardOpts, 'workerService' | 'localRunner'> {
  version: string
  /** How often open sockets are asked whether they would still be let in (ms). */
  socketSweepMs?: number
  /** How an Owner grant is told (lib/access/owner-notice); tests pass their own so nothing real is sent. */
  ownerNoticeSend?: OwnerNoticeSend
  socketSweepClock?: IntervalClock
  /** Where the gate and the worker verifier log refusals (default: stderr); tests pass a quiet one. */
  log?: (line: string) => void
  /** Bun's idle limit in seconds (default 10). Tests lower it; per-request holds are in lib/core/hold-timeout. */
  idleTimeoutS?: number
  /** Told whenever a request is given a longer idle limit (tests; Bun's own timer needs ~5 s to show it). */
  onHold?: (method: string, path: string, seconds: number) => void
  /** Addresses held to the sign-in page; defaults to the environment (see lib/access/login-only). */
  loginOnly?: LoginOnlyOpts
  /** Which other host an address is (lib/access/host-credential); default asks the local Tailscale. */
  verifyHost?: HostVerifier
  /** What could make another device arrive as 127.0.0.1 (lib/access/loopback-risks); default asks the local Tailscale. */
  loopbackRisks?: () => Promise<string[]>
  /** The tailnet that says which machine a worker is (lib/jobs/worker-auth); default the local Tailscale. */
  tailnet?: Tailnet
  /** How often open jobs are swept for lost, timed-out and revoked workers (ms; default 15 s). */
  jobSweepMs?: number
  /** How often to check whether an enrolled worker runs an older release than this computer (default 60 s; 0 = never). */
  workerAutoUpdateMs?: number
  /** After "Switch & restart": checks the agent came up and switches it back if not (commands/harness-switch-watch.ts). false = none; an object replaces parts of it, for a test. */
  switchWatch?: false | Partial<SwitchWatchDeps>
  /** Instances you can talk to (commands/instances.ts); default one on this home. */
  instances?: InstanceService
  /** How often their tool calls and mail are served (ms; default 500; 0 = never, tests). */
  instanceTickMs?: number
  /** Milliseconds between looks at sleeping agents' Telegram (default 3000; 0 = off). */
  telegramSleepWatchMs?: number
  /**
   * The access profile for a home never used before (lib/access/access-profile); a home used
   * before keeps 'home'. `seeyourai daemon` passes 'locked'. Unset: nothing is decided here, and
   * a home with no profile is 'home' (tests, the picture tool).
   */
  freshInstallProfile?: AccessProfile
  /** Set false to skip automatic TLS certificate renewal (tests, air-gapped hosts). */
  tlsAutoRenew?: boolean
  /** Works out this computer's https dashboard address; default asks Tailscale (only where a certificate exists). A test passes its own. */
  lookupOwnUrl?: (ports: { local: number; tls: number }) => Promise<string | null>
  /** Loopback-only app talk API port (commands/app-api); null = off. Default SEEYOURAI_APP_PORT, else 4302. */
  appApiPort?: number | null
  /** The talk journal's once-a-minute check (commands/journal-timer). Unset = none. */
  journalCheck?: () => Promise<unknown>
  journalEveryMs?: number
  /** What the journal check keeps time by; a test passes a fake one. */
  journalClock?: IntervalClock
  /** The board watcher (commands/board-watch.ts): false = none; an object replaces parts of it, for a test. */
  boardWatch?: false | Partial<BoardWatchDeps>
  /** Claude Code memory inboxes (commands/memory-inbox-check): unset = none. */
  memoryInboxCheck?: () => Promise<unknown>
  /** Background running's watch; default one on this home. false = none (tests). */
  backgroundWatch?: BackgroundWatch | false
  /** The every-minute tick the daemon runs itself (commands/daemon-tick); default: spawns `seeyourai tick` when this is the installed launcher's daemon. false = none (tests). */
  daemonTick?: DaemonTick | false
  memoryInboxEveryMs?: number
  memoryInboxClock?: IntervalClock
  /** Skill-use counting from Claude Code transcripts (commands/skill-usage-check): unset = none. */
  skillUsageCheck?: () => Promise<unknown>
  skillUsageEveryMs?: number
  skillUsageClock?: IntervalClock
  /** The registry check-in's once-a-minute pass (commands/registry-checkin). Unset = none. */
  registryCheck?: () => Promise<unknown>
  registryEveryMs?: number
  registryClock?: IntervalClock
  /** The portal check-in's pass, every 20 seconds (commands/portal); it decides itself when to send. Unset = none. */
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
  /** This computer's own job runner: false = none; or one (tests pass a fake). Default: one on this home, taking jobs only when the owner has turned it on. */
  localRunner?: false | LocalJobRunner
  /**
   * The worker port: worker traffic only, over HTTPS with this home's own self-signed
   * certificate, whose key a join link pins (lib/jobs/worker-trust.ts). Unset or null = none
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
  // Boards live in spaces under the brain root (lib/bot/board-spaces.ts); the folder exists only after `seeyourai boards move` (or the owner makes it); until then boards are read as before.
  if (opts.seeyouraiHome) {
    setBoardsRoot(boardsRootOf(opts.seeyouraiHome))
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
  // makes every sign-in short (lib/access/short-signin).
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
  const jobs = opts.jobs ?? localJobs({ ...opts, localActive: () => localRunnerRef?.active() ?? false })
  const workerCommands = opts.workerCommands ?? localWorkerCommands(opts)
  // Instances you can talk to: the daemon answers their tool calls and hands them their mail, twice a second.
  const instances = opts.instances ?? (opts.seeyouraiHome ? createInstanceService({ home: opts.seeyouraiHome, exclusive: jobs.exclusive, jobs, ...(opts.botsDir ? { botsDir: opts.botsDir } : {}) }) : undefined)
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
  // for enrolment (it then waits for the owner) and, once the owner approved that machine, for its calls (lib/jobs/worker-approvals.ts).
  const identifyOtherAccount = opts.identifyNode ? undefined : createNodeIdentifier(opts.tailnet ?? localTailnet, { otherAccounts: () => true })
  const identifyWorker = opts.identifyNode ?? createNodeIdentifier(opts.tailnet ?? localTailnet, {
    otherAccounts: async n => (await loadApprovals(authDir(opts.seeyouraiHome))).approved.some(a => a.identity.kind === 'tailscale-node' && a.identity.nodeId === n.nodeId),
  })
  // One answer to "which computer is this?" for the gate and for mail (lib/access/mail-trust).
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
      readAiSetup: localAiSetupReader({ home: switchHome }),
      restart: restartAgentDefault({ seeyouraiHome: switchHome, harnessDir: opts.harnessDir ?? assets().root(), givenHarnessDir: opts.harnessDir, botsDir: opts.botsDir, port: opts.port, hasSession: opts.hasSession }, switchHome),
    }),
    ...(opts.switchWatch ?? {}),
  })
  // The Host's proposals that restart an agent use the same restart as the Restart button; its trash is emptied daily.
  setAgentRestarter(restartAgentDefault({ seeyouraiHome: switchHome, harnessDir: opts.harnessDir ?? assets().root(), givenHarnessDir: opts.harnessDir, botsDir: opts.botsDir, port: opts.port, hasSession: opts.hasSession }, switchHome))
  const jobTimer = setInterval(() => {
    void sweepTrashDaily(switchHome).catch(e => console.error('daemon: trash sweep failed:', e))
    void switchWatch?.tick().catch(e => console.error('daemon: harness switch check failed:', e))
    void jobs.sweepAll().catch(e => console.error('daemon: jobs: sweep failed:', e))
    void workerCommands.sweep().catch(e => console.error('daemon: worker management: sweep failed:', e))
    void workQueue?.tick()
  }, opts.jobSweepMs ?? 15_000)
  jobTimer.unref?.()
  // Enrolled workers follow this computer's release (lib/jobs/worker-auto-update.ts): checked on a
  // timer, so a worker behind is asked once this daemon starts on the new release, and again later.
  const autoHome = opts.seeyouraiHome ?? defaultHarnessHome()
  const workerAutoUpdate = createWorkerAutoUpdater({
    home: autoHome, authDirPath: authDir(opts.seeyouraiHome), service: workerCommands,
    version: () => opts.version,
    source: () => process.env.SEEYOURAI_RELEASE_URL?.trim() || OFFICIAL_RELEASE_SOURCE,
    enabled: () => workerAutoUpdateOn(loadGlobalConfig(autoHome)),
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
  const autoUpdateTimer = opts.workerAutoUpdateMs === 0 ? undefined
    : setInterval(() => void workerAutoUpdate.tick().catch(e => console.error('daemon: worker auto-update failed:', e)), opts.workerAutoUpdateMs ?? 60_000)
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
    onSignInEnd: (bot, site, how) => browserHub.onSignInEnd(bot, site, how),
  })
  browserHub = createBrowserHub({
    manager: agentBrowsers,
    ...(opts.browserAdmitCacheMs !== undefined ? { admitCacheMs: opts.browserAdmitCacheMs } : {}),
    ...(opts.connectCdp ? { connectCdp: opts.connectCdp } : {}),
    // Sign-in mode: never for an agent launched locked down. Done tells the agent the site's name, and nothing else.
    canSignIn: async bot => (await agentLockedDown({ seeyouraiHome: opts.seeyouraiHome }, bot)) ? LOCKED_DOWN_NO_SIGN_IN : null,
    signedIn: async (bot, site, thread, sender) => {
      await appendMessage(opts.seeyouraiHome ?? defaultHarnessHome(), bot, sanitizeId(thread), 'in', signedInMessage(site), undefined, undefined, undefined, sender)
    },
    // Notes on the live view: stored and told to the agent in the daemon's own home (commands/page-notes.ts).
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
            ...(opts.workerService ?? {}),
          })
        : undefined
  const localRunner: LocalJobRunner | undefined = opts.localRunner === false ? undefined : (opts.localRunner ?? (opts.seeyouraiHome ? createLocalJobRunner({ home: opts.seeyouraiHome, jobs }) : undefined))
  localRunnerRef = localRunner
  workQueue = opts.workQueue ?? localWorkQueue({ botsDir: opts.botsDir, seeyouraiHome: opts.seeyouraiHome, jobs, identify: identifyNode, workerCommands, ...(localRunner ? { localRunner } : {}) })
  // Background running (the every-minute job): checked each minute below, repaired if it stopped, shown on Home.
  const backgroundHome = homeOf(opts)
  const background: BackgroundWatch | undefined = opts.backgroundWatch === false ? undefined : (opts.backgroundWatch ?? (opts.seeyouraiHome ? createBackgroundWatch({
    seeyouraiHome: backgroundHome,
    // A source checkout (a dev worktree, bun src/cli.ts) never repairs the machine's job by itself.
    launcherInstalled: isInstalledCopy(opts.harnessDir ?? assets().root(), compiledBinary()),
    repair: async () => {
      const launcher = launcherOf(opts.harnessDir ?? assets().root())
      return registerTick(existsSync(launcher) ? launcher : process.execPath, { reload: true })
    },
    alert: async message => {
      const ctx = await resolveAlertContext(backgroundHome, opts.harnessDir ?? assets().root())
      return ctx ? notify(ctx, message) : false
    },
    log: line => console.error(`daemon: ${line}`),
  }) : undefined))
  let tlsServer: { stop: (force?: boolean) => void; port?: number } | undefined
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
  // agents or name (commands/people-routes) ends each of their devices' chats this way, and the sweep re-asks the gate at once.
  const chatWs = chatWebSocketHandler()
  // Then every other kind (agent-browser live view, remote chats) is asked again whether it is still admitted, at once.
  const sessionSockets = { closeHandle: (handle: string, why: string) => { const n = terminals.closeHandle(handle, why) + chatWs.closeHandle(handle, why); void sweepSockets(); return n } }
  // Owner grants waiting to be told (lib/access/owner-notice): at once after a grant, and on the sweep below.
  const ownerNoticeSend = opts.ownerNoticeSend ?? ownerNoticeSender({ push, seeyouraiHome: opts.seeyouraiHome ?? defaultHarnessHome(), botsDir: opts.botsDir, log: l => console.error(`daemon: ${l}`) })
  const ownerNotices = { drain: () => drainOwnerNotices(authDir(opts.seeyouraiHome), ownerNoticeSend) }
  const insights = localComputerInsights(opts)
  const web = webRoute({ ...opts, verifyHost, insights, ownerNotices, workerEndpoint: opts.workerEndpoint ?? joinEndpoint, peerAccess, ownUrl: () => ownUrl, voice, speechSetup, remote, loginOnlyCidrs: loginOnly.cidrs, deviceNotifier, deviceSeen, chatFeed, push, jobs, instances, workQueue, ...(background ? { background } : {}), workerCommands, identifyNode, ...(identifyOtherAccount ? { identifyOtherAccount } : {}), terminals: sessionSockets, workerService, localRunner, tlsServing: () => Boolean(tlsServer), browserManager: agentBrowsers, browserHub })
  const mcp = createMcpHandler({
    botsDir: opts.botsDir,
    seeyouraiHome: opts.seeyouraiHome,
    hasSession: opts.hasSession,
    version: opts.version,
  })

  // Both WebSocket kinds share one handler; `kind` picks the dispatch.
  // `admitted` asks again whether the request that opened the socket would still be let in.
  type WsData = (ChatSocketData | RemoteChatSocketData | TerminalSocketData | BrowserSocketData) & { admitted: () => Promise<boolean>; refusal?: () => Promise<{ code: number; reason: string } | undefined> }
  const sockets = new Set<ServerWebSocket<WsData>>()
  const remoteChatWs = remoteChatWebSocketHandler((addr, thread, o) => remote.proxy.read(addr, thread, o))
  // Host and Origin, for every request on both listeners (lib/access/request-guard).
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
    tokenOf: req => parseCookies(req.headers.get('cookie'))[SESSION_COOKIE],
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
  const chatUpgrade = async (req: Request, url: URL, s: Upgrader, admitted: () => Promise<boolean>): Promise<Response | undefined | false> => {
    const chat = matchChatWs(url.pathname)
    if (!chat) return false
    // `<bot>@<host>`: a bot on another computer, polled through the chat proxy.
    let addr: ReturnType<typeof parseRemoteBot> = null
    try { addr = parseRemoteBot(chat.bot) } catch { return new Response('bad agent address', { status: 400 }) }
    const data = { ...(addr ? makeRemoteChatSocketData(addr, chat.thread, (/^[A-Za-z0-9_-]{1,64}$/.test(url.searchParams.get('after') ?? '') ? url.searchParams.get('after') : null) ?? undefined) : makeChatSocketData(chat.bot, chat.thread, opts.seeyouraiHome, (/^[A-Za-z0-9_-]{1,64}$/.test(url.searchParams.get('after') ?? '') ? url.searchParams.get('after') : null) ?? undefined)), handle: await sessionHandleOf(authDir(opts.seeyouraiHome), req), admitted }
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
    const v = await terminalPermission(req, ctx, authDirPath)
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
      admitted: async () => (await admitted()) && (await terminalPermission(asked, ctx, authDirPath, Date.now(), { held: true })).ok,
      // Told apart from a sign-out: the switch for this browser went off, which is what its terminal is closed for.
      refusal: async () => {
        const v = await terminalPermission(asked, ctx, authDirPath, Date.now(), { held: true })
        return !v.ok && v.reason === 'device-off' ? { code: 4403, reason: 'Terminal was turned off for this device' } : undefined
      },
    }
    // The window key came in the offered protocols (a socket cannot set headers): pick the plain one, never the entry that holds the key.
    const offered = (req.headers.get('sec-websocket-protocol') ?? '').split(',').some(p => p.trim() === WINDOW_WS_PROTOCOL)
    return s.upgrade(req, { data, ...(offered ? { headers: { 'sec-websocket-protocol': WINDOW_WS_PROTOCOL } } : {}) }) ? undefined : new Response('websocket upgrade failed', { status: 400 })
  }
  // Live view of an agent's headless browser, /ws/browser/<bot> (commands/browser-ws).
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
      sender: await senderOf(req, ctx, await loadAuth(authDir(opts.seeyouraiHome)), authDir(opts.seeyouraiHome)).catch(() => undefined),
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
    open(ws: ServerWebSocket<WsData>) {
      sockets.add(ws)
      if (ws.data.kind === 'terminal') terminals.open(ws as ServerWebSocket<TerminalSocketData>)
      else if (ws.data.kind === 'browser') void browserHub.open(ws as ServerWebSocket<BrowserSocketData>)
      else if (ws.data.kind === 'remote-chat') remoteChatWs.open(ws as ServerWebSocket<RemoteChatSocketData>)
      else void chatWs.open(ws as ServerWebSocket<ChatSocketData>)
    },
    message(ws: ServerWebSocket<WsData>, msg: string | Buffer) {
      if (ws.data.kind === 'terminal') terminals.message(ws as ServerWebSocket<TerminalSocketData>, msg)
      else if (ws.data.kind === 'browser') void browserHub.message(ws as ServerWebSocket<BrowserSocketData>, msg)
      else if (ws.data.kind === 'remote-chat') remoteChatWs.message()
      else chatWs.message()
    },
    close(ws: ServerWebSocket<WsData>) {
      sockets.delete(ws)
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
    own: () => Response | Promise<Response> | null = () => null,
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
        tlsServing: Boolean(tlsServer),
        tlsPort: tlsServer?.port ?? tlsPort,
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
    const admitted = async () => {
      return !('response' in (await reGate()))
    }
    const chat = await chatUpgrade(req, url, s, admitted)
    if (chat !== false) return chat
    const term = await terminalUpgrade(req, url, peer, g, s, admitted)
    if (term !== false) return term
    const br = await browserUpgrade(req, url, peer, g, s, reGate)
    if (br !== false) return br
    const mine = own()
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
      // The full connection (caller address and port, our port), so a trace finds exactly this socket (lib/jobs/job-caller).
      notePeerPort(req, (server.requestIP(req) as { port?: number } | null)?.port, { ...(peer ? { ip: peer } : {}), ...(server.port ? { local: server.port } : {}) })
      // /healthz answers everyone, login-only peers included. The CLI reads a refusal
      // as "daemon down" and kickstarts it, so a login-only CIDR covering this machine
      // must not make the daemon look dead.
      if (url.pathname === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
        const nonce = url.searchParams.get('nonce') ?? ''
        const proof = daemonKey && isLoopback(peer) && NONCE_RE.test(nonce) ? daemonProof(daemonKey, nonce) : undefined
        // Which process, on which commit: only beside a proof, so only to this home's own commands.
        return Response.json({ ok: true, service: 'seeyourai', version: opts.version, ...(proof ? { proof, pid: process.pid, sha: startedOn, tls: Boolean(tlsServer) } : {}) })
      }
      if (isWorkerPath(url.pathname)) return notOnWorkerPort()
      return pastHealthz(req, url, peer, server, () =>
        url.pathname === '/mcp' ? mcp(req)
        : url.pathname === '/healthz' ? Response.json({ ok: true, service: 'seeyourai', version: opts.version })
        : null,
      true)
    },
    websocket,
  })

  // Optional self-signed HTTPS listener for the mobile app, on its own port (default
  // 4443) and delegating to the same route handler. Starts only when cert and key
  // exist in ~/.seeyourai/tls/.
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
    const f = await loadWorkers(authDir(opts.seeyouraiHome)).catch(() => null)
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

  // Returns false when there is no usable certificate.
  const startTls = async (): Promise<boolean> => {
    if (beside && !process.env.SEEYOURAI_TLS_PORT) return false
    const certPem = await readFile(join(tlsDir, 'cert.pem'), 'utf8').catch(() => null)
    const keyPem = await readFile(join(tlsDir, 'key.pem'), 'utf8').catch(() => null)
    if (!certPem || !keyPem) return false
    try {
      tlsServer?.stop(true)
      tlsServer = Bun.serve<WsData>({
        port: tlsPort,
        hostname: opts.hostname ?? '0.0.0.0',
        tls: { cert: certPem, key: keyPem },
        ...(opts.idleTimeoutS !== undefined ? { idleTimeout: opts.idleTimeoutS } : {}),
        ...quietErrors,
        fetch: tlsFetch,
        websocket,
      })
      return true
    } catch (err) {
      // Never let a TLS misconfig take down the daemon — log loudly and carry on.
      process.stderr.write(
        `daemon: HTTPS listener on :${tlsPort} failed to start: ${err instanceof Error ? err.message : String(err)}\n`,
      )
      return false
    }
  }

  // Renew before binding. A Bun.serve keeps the certificate it was built with, so a
  // renewal must rebind the listener or the socket keeps serving the expired one.
  // Auto-renewal only runs on hosts that already have TLS: issuing a certificate
  // names the host in Certificate Transparency logs, which the daemon must not do
  // unasked. It also keeps `tailscale cert` out of tests.
  const hasCertOnDisk = await Bun.file(join(tlsDir, 'cert.pem')).exists()
  const autoRenew = opts.tlsAutoRenew ?? hasCertOnDisk

  let warnedSelfSignedExpiry = false
  const refreshCert = async (reason: 'startup' | 'daily') => {
    if (!autoRenew) return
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
    if (r.renewed) await startTls()
  }

  await refreshCert('startup')
  const tlsUp = await startTls()

  // Only where this daemon really serves the certificate, and (unless a test supplies its
  // own) only where renewal is on, which keeps `tailscale` out of tests. A failure keeps the last answer.
  const lookupOwnUrl = opts.lookupOwnUrl ?? (autoRenew ? (p: { local: number; tls: number }) => publicDashboardUrl(p.local, p.tls) : null)
  const refreshOwnUrl = async () => {
    if (!lookupOwnUrl || !tlsServer) { ownUrl = null; return }
    ownUrl = peerDashboardUrl(await lookupOwnUrl({ local: opts.port, tls: tlsPort }).catch(() => ownUrl))
  }
  if (tlsUp) await refreshOwnUrl()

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
    // A grant made at a terminal (another process) is told here, within a few seconds.
    await ownerNotices.drain().catch(() => {})
    await sweepSockets()
  }, opts.socketSweepMs ?? 3000, undefined, opts.socketSweepClock)
  const renewTimer = setInterval(() => void refreshCert('daily').then(refreshOwnUrl), 24 * 60 * 60 * 1000)
  renewTimer.unref?.()
  const home = homeOf(opts)
  // "Tell me if it goes quiet" (lib/system/quiet-watch.ts): the computers the owner asked this one to watch.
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
        send: async message => {
          const ctx = await resolveAlertContext(home, opts.harnessDir ?? assets().root())
          return ctx ? notify(ctx, message) : false
        },
      }).catch(err => console.error('daemon: low disk check failed:', err))
    }
    if (!beside) void background?.tick().catch(err => console.error('daemon: background running check failed:', err))
    if (!beside) void quietWatchTick(remote.computers, quietWatch).catch(err => console.error('daemon: quiet watch failed:', err))
    browserHub.sweepControl()
    await agentBrowsers.sweepIdle()
  }, 60_000)
  // The every-minute tick, run here while the daemon is up; the LaunchAgent / crontab line is the fallback.
  // Only for an installed copy's own daemon (isInstalledCopy): a source checkout or a daemon beside a proven one does not tick.
  const tickRoot = opts.harnessDir ?? assets().root()
  const daemonTick: DaemonTick | undefined = opts.daemonTick === false || beside ? undefined
    : (opts.daemonTick ?? (opts.seeyouraiHome && isInstalledCopy(tickRoot, compiledBinary())
      ? createDaemonTick({ run: spawnTick([launcherOf(tickRoot), 'tick'], process.env, opts.seeyouraiHome), log: line => console.error(line) })
      : undefined))
  const stopDaemonTick = daemonTick ? everyMinute(() => { void daemonTick.tick().catch(() => {}) }) : undefined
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

  const port = server.port ?? opts.port
  // Awaited so the loop is running when startDaemon returns; a failure here must not stop the dashboard.
  await workerService?.startIfReady().catch(err => console.error('worker service did not start:', err))
  // A worker already enrolled under a name this computer's runner uses would be confused with it: say so, and stay off.
  const clash = opts.seeyouraiHome ? (await loadWorkers(authDir(opts.seeyouraiHome)).catch(() => null))?.workers.filter(w => RESERVED_WORKER_NAMES.includes(w.name)).map(w => w.name) ?? [] : []
  if (clash.length) console.error(`daemon: LOCAL JOBS stay off: a worker is enrolled as ${clash.join(', ')}, a name reserved for this computer's own runner (seeyourai worker revoke ${clash[0]})`)
  else await localRunner?.startIfReady().catch(err => console.error('local jobs did not start:', err))
  return {
    port,
    url: `http://localhost:${port}`,
    ...(tlsServer?.port ? { tlsPort: tlsServer.port } : {}),
    appApiPort: appApi?.port,
    // Live: the port may open late (tailnet came up) or close (nothing needs it).
    get workerPort() { return workerServer?.port },
    stop: () => {
      clearInterval(renewTimer)
      stopSocketSweep()
      clearInterval(jobTimer)
      if (instanceTimer) clearInterval(instanceTimer)
      if (telegramWatchTimer) clearInterval(telegramWatchTimer)
      telegramWatch?.stop()
      stopMinuteSweep()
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
      void workerService?.stop()
      void localRunner?.stop()
      stopWorkerRetry?.()
      if (autoUpdateTimer) clearInterval(autoUpdateTimer)
      workerCommands.close()
      if (speechSetup.cancel()) console.error('daemon: stopping the speech setup; what Homebrew is in the middle of is let finish')
      server.stop(true)
      tlsServer?.stop(true)
      workerServer?.stop(true)
      appApi?.stop()
      void voice.close?.()  // optional: test fakes predate close()
    },
  }
}
