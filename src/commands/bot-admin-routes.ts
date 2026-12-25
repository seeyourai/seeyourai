// The dashboard's routes for one bot: restart it, type a command into it, read and
// write its .env, and what it runs on; and create / start / stop / remove, and
// "This machine". Every decision is made in new-agent/make.ts, bot-lifecycle.ts,
// bot-ready.ts, agent-settings/provider.ts and machine-check.ts, which the CLI calls too.

import { ACTS_KEY, actsOnItsOwn, hiddenFrom, isMaintainerEnv, MAINTAINER_FIXED, maintainerWriteGate } from '../host/index.ts'
import { clearSwitchRecord, fitThreshold, gapsForBotDir, newSwitchRecord, readSleepWhy, readSwitchRecord, switchStatusOf, writeSwitchRecord } from '../session/app.ts'
import { agentControl, botNow, botTrouble, interruptBot, type LifecycleDeps, type ReadyDeps, RestartQueue, staleBots, useSharedRestartQueue } from '../session/control.ts'
import { requestWake, SleepRefusedError, sleepStateOf } from '../session/index.ts'
import { SLEEP_KEY, sleepMinutes } from '../session/view.ts'
import { asleepRefusal } from './terminal-routes.ts'
import { isDisabled, BotBusyError, botBusy, renameUsername, UsernameError, declaredBot, managedElsewhere, AGENT_TUNING_KEYS, configSet, configUnset, isSecretKey, protectedWrite, shortcutTarget } from '../agents/index.ts'
import { devCliRun } from '../lib/core/dev-run.ts'
import { readFile, realpath } from 'node:fs/promises'
import { homedir, hostname, userInfo } from 'node:os'
import { agentsDirOf, brainRoot, legacyBotsDirOf } from '../brain/brain-root.ts'
import { tildeify } from '../lib/core/paths.ts'
import { isCompiledPath } from '../lib/core/harness-root.ts'
import { botEnvPath, botsDirOf, declaredBotDir } from '../lib/core/declared.ts'
import { changesBilling, dropHandSettings, isBillingKey, permissionModeOf, turnsBypassOn, chosenBypass, decideDefault, PERMISSIONS_KEY } from '../agent-settings/launch.ts'
import { providerStateDir } from '../screen/session-notes.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { hideCredentials } from '../lib/core/hide-credentials.ts'
import { execCapture } from '../lib/core/proc.ts'
import { hasFullAccess, isOwnerSession, ownerSessionRefusal, requireFreshProof, requireFull, requireFullScope, requireOwner, requireOwnerSession, requirePower, type RouteCtx, terminalRefusalResponse, accessAt } from '../access/index.ts'
import { clearTrustGrant, DEFAULT_OLLAMA_URL, sdkAuthFileOf, sdkKeyConfigured, harnessNamed, stateInsideBotDir } from '../harness/index.ts'
import { aboutOf, harnessOf, kindUnlessDefault } from '../harness/which.ts'
import { decideSend } from '../screen/index.ts'
import { capturePane, sendEnter, sendEscape, sendKeysLiteral } from '../lib/system/tmux.ts'
import { channelsCheckRoute, type ProbeDeps } from '../channels/app.ts'
import { modelTierRoute } from '../workers/app.ts'
import { runtimeRoute } from './runtime-routes.ts'
import { guardInheritedBypass, installDefaultsRoute, withKey } from '../agent-settings/app.ts'
import { readDefaults } from '../agent-settings/defaults.ts'
import { maintainerRoute, ensureMaintainer, hostSwitchState, inJobOrCopy, type EnsureDeps } from '../host/app.ts'
import { exposureRoute } from '../exposure/app.ts'
import { OWN_RESPONSIBILITY_KEY } from '../lib/bot/own-responsibility.ts'
import { ownResponsibilityRoute } from './own-responsibility-route.ts'
import { keepTailscaleRoute } from '../keep-tailscale/app.ts'
import type { TailscaleParts } from '../keep-tailscale/index.ts'
import { daemonServiceInstalled, installDaemonService, type DaemonInstallOpts } from '../service/app.ts'
import { CONSENT, createBot, isNewAgentProgram, nameError, NewBotError, NOT_SIGNED_IN_YET, planBot, type NewBotDeps, type NewBotRequest } from '../new-agent/index.ts'
import { ProviderSaveError, REPLIES, readProviderState, saveProvider, type ProviderChoice, claudeImports, HarnessError, modelInCmd, PICKS, pickedOf, preflight, readHarnessState, realPreflightDeps, realProbe, switchHarness, type PreflightDeps, type Picked, type HarnessChoice, type HarnessProbe, BillingError, readBilling, setBilling, type BillingChange, PermissionsError, readPermissionState, setPermissions } from '../agent-settings/index.ts'
import { listModels, listProviderModels, MIN_CONTEXT } from '../ai-setup/index.ts'
import type { AiSetup } from '../ai-setup/view.ts'
import { fleetRequestRoutes } from '../agents/app.ts'
import { BuzzError, buzzStatus, retryRestart, setBuzz, type BuzzChange, type BuzzDeps } from '../buzz/index.ts'
import { assets } from '../lib/core/assets.ts'
import { repoVersion } from '../lib/core/release-version.ts'
import { skillsRoutes } from '../skills/app.ts'
import { sdkRoutes } from './sdk-routes.ts'
import { machineChecks, machineOk, type MachineCheck, type MachineDeps } from './machine-check.ts'
import { botFromPath, errorText, failed, homeOf } from './route-kit.ts'
import { no, nostore } from '../lib/core/refusal.ts'
import { type FetchLike } from '../telegram/index.ts'
import { changeTelegramAccess, readTelegramState, setTelegramEnabled, TelegramError, testTelegram, useBuiltInTelegram } from '../telegram/app.ts'

export interface BotAdminDeps {
  lifecycle?: Partial<LifecycleDeps> & { watchdogCommand?: string[] }
  /** A test's probe of Claude Code (channels-check.ts). */
  channelsProbe?: Partial<ProbeDeps>
  /** Which system the owner-only "agents answer for themselves" setting believes it is on (a test or example). */
  ownResponsibilityPlatform?: NodeJS.Platform
  /** Tests and the picture tool: a made-up Tailscale. */
  tailscale?: TailscaleParts
  daemonService?: Pick<DaemonInstallOpts, 'platform' | 'home' | 'env' | 'exec'>
  create?: Partial<NewBotDeps>
  ready?: ReadyDeps
  machine?: Partial<MachineDeps>
  /** Answer 202 when an action takes longer than this. */
  answerWithinMs?: number
  /** Settles when the answer time is up. Default a real timer; a test passes its own clock. */
  timeUp?: (ms: number) => Promise<unknown>
  /** What the Telegram test asks Telegram with. Default the real fetch; a test passes its own. */
  telegramFetch?: FetchLike
  /** This machine's name, as the New bot page shows it. Default the system's. */
  hostName?: () => string
  /** Which agent tools this computer has (Settings → Runs on). Default: the PATH and a look at Ollama. */
  harnessProbe?: HarnessProbe
  /** What this computer's AI tools report (sign-in, plan left): the pre-flight reads it. Default: the daemon's own reader. */
  readAiSetup?: () => Promise<AiSetup>
  /** What the pre-flight reads for folder trust. Default: the real files. */
  preflightDeps?: (to: Picked) => PreflightDeps
  /** The user's home folder, where Codex and Antigravity keep their trust lists. Default the real one; a test passes a temp folder. */
  userHome?: string
  /** Restart an agent after a switch ("Switch & restart"). Default the same path as the restart route. */
  restartAgent?: (bot: string) => Promise<{ ok: boolean; error?: string }>
  /** When a session began, to tell who runs old code. Default tmux's. */
  sessionCreated?: (session: string) => Promise<string | null>
  /** An agent's screen, as the Buzz restart reads it to wait for the end of a turn. Default tmux's. */
  capturePane?: (session: string) => Promise<string | null>
}

const realTimer = (ms: number): Promise<unknown> => new Promise(r => setTimeout(r, ms))

export interface BotAdminOpts {
  seeyouraiHome: string
  /** The harness clone: the daemon's own, else the one this file is in. */
  harnessDir: string
  /** The harness dir the daemon was given, if it was. Restart runs its cli.ts and is refused without one. */
  givenHarnessDir?: string
  /** The daemon's --bots-dir: a bot's config and provider read `<botsDir>/<bot>.env`, else `<home>/bots/<bot>.env`. */
  botsDir?: string
  port: number
  hasSession: (session: string) => Promise<boolean>
  /** The pane reads and the Escape key of the interrupt route (a test passes fakes). Default: tmux. */
  interruptTmux?: { capture: (session: string) => Promise<string | null>; escape: (session: string) => Promise<boolean> }
  deps?: BotAdminDeps
  /** Clock for the fresh-proof check, for tests; defaults to Date.now. */
  clock?: () => number
  /** A page saw that Claude is signed in here (host/make.ts stewardOnSignIn). */
  onSignedIn?: () => void
}

type What = 'create' | 'start' | 'stop' | 'remove' | 'service'
const DOING: Record<What, string> = { create: 'made', start: 'started', stop: 'stopped', remove: 'removed', service: 'configured' }

// One thing at a time per bot: a Stop must not meet a Start half way. The server
// drops a connection that is silent for 10 seconds, and a clone or a service can
// take longer: then the answer is 202 and the outcome is in /state.
interface Job {
  what: What
  done?: { status: number; body: Record<string, unknown> }
}
const jobs = new Map<string, Job>()

async function run(key: string, name: string, what: What, fn: () => Promise<object>, timeUp: () => Promise<unknown>): Promise<Response> {
  const before = jobs.get(key)
  if (before && !before.done) return no(`${name} is being ${DOING[before.what]} right now`, 409)
  const job: Job = { what }
  jobs.set(key, job)
  const outcome = fn().then(
    body => ({ status: 200, body: body as Record<string, unknown> }),
    e => ({
      status: e instanceof NewBotError ? e.status : e instanceof BotBusyError ? 409 : 500,
      body: { error: errorText(e), ...(e instanceof NewBotError && e.field ? { field: e.field } : {}) } as Record<string, unknown>,
    }),
  ).then(done => (job.done = done))
  const first = await Promise.race([outcome, timeUp().then(() => null)])
  return first ? Response.json(first.body, { status: first.status, ...nostore }) : Response.json({ pending: true }, { status: 202, ...nostore })
}

/** What the Steward's switch needs to make one now: started like any agent, as the command does. */
export function hostEnsureDeps(o: Pick<BotAdminOpts, 'seeyouraiHome' | 'harnessDir' | 'hasSession' | 'port' | 'deps'>): Omit<EnsureDeps, 'seeyouraiHome'> {
  const life = { seeyouraiHome: o.seeyouraiHome, harnessDir: o.harnessDir, hasSession: o.hasSession, currentSession: async () => null, ...o.deps?.lifecycle }
  return { harnessDir: o.harnessDir, lifecycle: life, newBotDeps: { hasSession: o.hasSession, signedIn: () => signedInNow(o), ...o.deps?.create }, bringUp: agentControl(life).bringUp }
}

const jobState = (key: string) => {
  const j = jobs.get(key)
  if (!j) return {}
  return { job: j.done ? { what: j.what, running: false, ...(j.done.status === 200 ? { result: j.done.body } : { failed: j.done.body }) } : { what: j.what, running: true } }
}

let machineCache: { key: string; at: number; checks: Promise<MachineCheck[]> } | undefined

/** This machine's checks, a few seconds old at most: the New bot page asks for them, and for its plan, often. */
function machineNow(o: Pick<BotAdminOpts, 'seeyouraiHome' | 'port' | 'deps'>): Promise<MachineCheck[]> {
  const key = o.seeyouraiHome
  if (!machineCache || machineCache.key !== key || Date.now() - machineCache.at > 5000) {
    machineCache = { key, at: Date.now(), checks: machineChecks({ seeyouraiHome: o.seeyouraiHome, port: o.port, ...o.deps?.machine }) }
  }
  return machineCache.checks
}
/** The same "Logged in to Claude" the page shows. */
const signedInNow = async (o: Pick<BotAdminOpts, 'seeyouraiHome' | 'port' | 'deps'>): Promise<MachineCheck | null> => (await machineNow(o)).find(c => c.id === 'login') ?? null

const BOT_RE = /^\/api\/bot\/([A-Za-z0-9._-]+)\/(state|start|stop|disable|enable|remove|rename-id|wake|sleep|service)$/
const NEW_RE = /^\/api\/(new-bot|new-bot\/plan|new-bot\/models|machine)$/
/** GET ?bots=a,b,c: those agents' states at once, as /api/bot/<name>/state answers each. */
export const STATES_PATH = '/api/bot-states'
const MAX_STATES = 200

export async function botAdminRoutes(req: Request, url: URL, ctx: RouteCtx, o: BotAdminOpts): Promise<Response | null> {
  return (
    (await controlRoutes(req, url, ctx, o)) ??
    (await lifecycleRoutes(req, url, ctx, o)) ??
    (await dashboardServiceRoute(req, url, ctx, o)) ??
    (await channelsCheckRoute(req, url, ctx, { seeyouraiHome: o.seeyouraiHome, harnessDir: o.harnessDir, probe: o.deps?.channelsProbe })) ??
    (await installDefaultsRoute(req, url, ctx, { seeyouraiHome: o.seeyouraiHome, botsDir: o.botsDir, clock: o.clock })) ??
    (await maintainerRoute(req, url, ctx, { seeyouraiHome: o.seeyouraiHome, clock: o.clock, ensure: () => hostEnsureDeps(o), restartAgent: o.deps?.restartAgent ?? (o.givenHarnessDir ? restartAgentDefault(o, homeOf(o)) : undefined) })) ??
    (await exposureRoute(req, url, ctx, { seeyouraiHome: o.seeyouraiHome })) ??
    (await modelTierRoute(req, url, ctx, { seeyouraiHome: o.seeyouraiHome })) ??
    (await runtimeRoute(req, url, ctx, { seeyouraiHome: o.seeyouraiHome })) ??
    (await ownResponsibilityRoute(req, url, ctx, { seeyouraiHome: o.seeyouraiHome, platform: o.deps?.ownResponsibilityPlatform })) ??
    (await keepTailscaleRoute(req, url, ctx, { home: homeOf(o), tailscale: o.deps?.tailscale })) ??
    (await providerRoutes(req, url, ctx, o)) ??
    (await telegramRoutes(req, url, ctx, o)) ??
    (await buzzRoutes(req, url, ctx, o)) ??
    (await sdkRoutes(req, url, ctx, o)) ??
    (await billingRoutes(req, url, ctx, o)) ??
    (await permissionModeRoutes(req, url, ctx, o)) ??
    (await skillsRoutes(req, url, ctx, o)) ??
    // A fleet change the owner approves restarts each bot when it is idle, as "Restart when idle" does.
    (await fleetRequestRoutes(req, url, ctx, {
      ...o,
      restart: async bot => {
        if (!o.givenHarnessDir) return 'restart it to apply (this dashboard cannot)'
        idleQueue(o).add(bot)
        return 'restarts when idle'
      },
    }))
  )
}

async function dashboardServiceRoute(req: Request, url: URL, ctx: RouteCtx, o: BotAdminOpts): Promise<Response | null> {
  if (url.pathname !== '/api/daemon-service') return null
  const refused = requireFull(ctx.access) ?? (req.method === 'POST' ? requireOwner(ctx) : null)
  if (refused) return refused
  if (req.method !== 'GET' && req.method !== 'POST') return no('GET or POST only', 405)
  const service = { harnessDir: o.harnessDir, seeyouraiHome: o.seeyouraiHome, port: o.port, ...o.deps?.daemonService }
  try {
    let installed = await daemonServiceInstalled(service)
    if (req.method === 'POST' && !installed) {
      await installDaemonService(service, { fromWeb: true })
      installed = await daemonServiceInstalled(service)
    }
    return Response.json({ installed, isOwner: isOwnerSession(ctx) }, nostore)
  } catch (e) {
    return no(errorText(e), 500)
  }
}

/**
 * How the daemon runs its own CLI. A binary install is one file whose own argv is the CLI
 * (there is no src/cli.ts beside it); a checkout runs bun on its cli.ts. Restart used the
 * checkout form everywhere, so on a binary install the button answered 500.
 */
export function cliCommand(compiled: boolean, harnessDir: string, args: readonly string[]): string[] {
  return compiled ? [process.execPath, ...args] : [...devCliRun(process.execPath, harnessDir), ...args]
}

/** The restart every "restart this agent" path uses (the button, Switch & restart, and a switch rolled back). */
export const restartAgentDefault = (o: BotAdminOpts, home: string) => async (b: string): Promise<{ ok: boolean; error?: string }> => {
  if (!o.givenHarnessDir) return { ok: false, error: 'this dashboard cannot restart it' }
  const busy = await botBusy(home, b)
  if (busy) return { ok: false, error: busy }
  const res = await restartNow(o, b)
  return { ok: res.code === 0, ...(res.code === 0 ? {} : { error: `restart failed (code ${res.code})` }) }
}

const restartNow = (o: BotAdminOpts, name: string) =>
  execCapture(cliCommand(isCompiledPath(import.meta.path), o.givenHarnessDir!, ['bot', 'restart', name]))

/** The queue of "restart when idle" bots: one restart at a time, each on an idle pane. */
const idleQueue = (o: BotAdminOpts): RestartQueue => useSharedRestartQueue(() => new RestartQueue({
  now: Date.now,
  paneOf: async bot => {
    const session = (await declaredBot(homeOf(o), bot))?.session ?? bot
    return (await o.hasSession(session)) ? capturePane(session, { escapes: true }) : null
  },
  claudeCode: async bot => {
    const raw = (await declaredBot(homeOf(o), bot))?.raw
    return raw ? harnessOf(raw).harness.drawsInputBox : true
  },
  // Asleep: its agent is stopped, so no question can be open on it and nothing is typed. Restarted as it always was.
  asleep: async bot => {
    const dir = (await declaredBot(homeOf(o), bot))?.dir
    return dir ? sleepStateOf(dir) === 'asleep' : false
  },
  restart: async bot => {
    // A bot that someone else is already restarting is left to them.
    if (await botBusy(homeOf(o), bot)) return
    await restartNow(o, bot)
  },
}))

// Restart, send-command and config, with errors answered as the dashboard always has. Each checks
// for itself as well as the daemon's gate: full access, and for what is a shell or a secret (a
// launch command written, a token shown) the owner's session in Locked (route-kit requirePower).
// send-command also asks the device's Terminal switch (terminalPermission).
const CONTROL_RE = /^\/api\/(bot\/[^/]+\/(restart-when-idle|restart|send-command|config)|bots\/restart-stale-when-idle)$/
async function controlRoutes(req: Request, url: URL, ctx: RouteCtx, o: BotAdminOpts): Promise<Response | null> {
  if (CONTROL_RE.test(url.pathname)) {
    const refused = requireFull(ctx.access)
    if (refused) return refused
  }
  // Restart when idle: queue the bot (or take it out with {cancel:true}). The queue restarts them
  // one at a time, each only when its pane is neither busy nor on a prompt (restart-queue.ts).
  // Restart-all: every bot that runs old code.
  if (url.pathname.startsWith('/api/bot/') && url.pathname.endsWith('/restart-when-idle')) {
    if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
    const name = botFromPath(url.pathname, 'restart-when-idle')
    if (!name) return Response.json({ error: 'invalid agent name' }, { status: 400 })
    if (!o.givenHarnessDir) return Response.json({ error: 'harness dir unknown on this daemon' }, { status: 500 })
    const body = (await req.json().catch(() => ({}))) as { cancel?: boolean }
    const q = idleQueue(o)
    if (body.cancel) q.cancel(name)
    else {
      if (!(await declaredBot(homeOf(o), name))) return Response.json({ error: `unknown agent: ${name} (unknown bot)` }, { status: 404 })
      q.add(name)
    }
    return Response.json({ ok: true, state: q.stateOf(name) }, nostore)
  }
  if (url.pathname === '/api/bots/restart-stale-when-idle') {
    if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
    if (!o.givenHarnessDir) return Response.json({ error: 'harness dir unknown on this daemon' }, { status: 500 })
    const hidden = hiddenFrom(ctx, homeOf(o))
    const queued = (await staleBots(homeOf(o), o.hasSession, o.deps?.sessionCreated)).filter(b => !hidden(b))
    const q = idleQueue(o)
    for (const b of queued) q.add(b)
    return Response.json({ ok: true, queued }, nostore)
  }
  // Restart one bot's session, same path as `seeyourai bot restart <bot>`. The name
  // is passed as a spawn arg (no shell) and validated.
  if (url.pathname.startsWith('/api/bot/') && url.pathname.endsWith('/restart')) {
    if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
    const name = botFromPath(url.pathname, 'restart')
    if (!name) return Response.json({ error: 'invalid agent name' }, { status: 400 })
    if (!o.givenHarnessDir) return Response.json({ error: 'harness dir unknown on this daemon' }, { status: 500 })
    // The command takes the same lock; asked here so that the answer is a plain no.
    const busy = await botBusy(homeOf(o), name)
    if (busy) return Response.json({ error: busy }, { status: 409 })
    try {
      const r = await restartNow(o, name)
      const log = `${r.stdout}\n${r.stderr}`.trim().split('\n').filter(Boolean).slice(-15)
      return Response.json(
        { ok: r.code === 0, code: r.code, log },
        { status: r.code === 0 ? 200 : 500, ...nostore },
      )
    } catch (err) {
      return failed(err)
    }
  }
  // Interrupt: Esc in the agent's pane, only while it works on a turn (session/interrupt.ts). The owner's signed-in session only.
  if (/^\/api\/bot\/[^/]+\/interrupt$/.test(url.pathname)) {
    if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
    const name = botFromPath(url.pathname, 'interrupt')
    if (!name) return Response.json({ error: 'invalid agent name' }, { status: 400 })
    const notOwner = requireOwnerSession(ctx)
    if (notOwner) return notOwner
    try {
      const r = await interruptBot(homeOf(o), name, {
        has: o.hasSession,
        capture: o.interruptTmux?.capture ?? (s => capturePane(s)),
        escape: o.interruptTmux?.escape ?? sendEscape,
      })
      if (r.status === 404) return Response.json({ ok: false, state: r.state, error: r.detail }, { status: 404, ...nostore })
      return Response.json({ ok: r.ok, state: r.state, detail: r.detail }, nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // Type a slash command into a bot's REPL (Telegram reserves `/`). decideSend
  // (screen/send-command.ts) refuses unless the empty input box is on screen, since a
  // stray Enter would answer whatever question took its place. A mid-turn pane is only a timing problem:
  // the command is typed and runs as the next message (`queued: true`). A refusal
  // is a 409 with a reason the UI shows.
  if (url.pathname.startsWith('/api/bot/') && url.pathname.endsWith('/send-command')) {
    if (req.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 })
    const name = botFromPath(url.pathname, 'send-command')
    if (!name) return Response.json({ error: 'invalid agent name' }, { status: 400 })
    // It types into the bot's REPL, so it follows the device's Terminal switch (access/terminal-access).
    const allowed = await accessAt(homeOf(o)).terminalPermission(req, ctx)
    if (!allowed.ok) return terminalRefusalResponse(allowed)
    // The Steward takes nothing typed into its session from a person's device or another computer.
    const closed = maintainerWriteGate(homeOf(o), name, ctx)
    if (closed) return closed
    try {
      const body = (await req.json().catch(() => ({}))) as { command?: string }
      // Asleep: its pane is the watchdog's. Wake it and say so; never type there.
      const declared = await declaredBot(o.seeyouraiHome, name)
      if (declared && sleepStateOf(declared.dir) !== 'awake') {
        if (sleepStateOf(declared.dir) !== 'waking') requestWake(declared.dir, 'a command was sent to it')
        return asleepRefusal(name)
      }
      const running = await o.hasSession(name)
      const pane = running ? await capturePane(name, { escapes: true }) : null
      const claudeCode = declared ? harnessOf(declared.raw).harness.drawsInputBox : true
      const decision = decideSend({ raw: String(body.command ?? ''), pane, running, claudeCode })
      if (!decision.send) {
        // `error` duplicates `detail` because the client helper only reads `error`.
        return Response.json(
          { ok: false, reason: decision.reason, detail: decision.detail, error: decision.detail },
          { status: decision.reason === 'invalid' ? 400 : 409, ...nostore },
        )
      }
      await sendKeysLiteral(name, decision.text)
      await sendEnter(name)
      return Response.json(
        { ok: true, sent: decision.text, queued: decision.queued },
        nostore,
      )
    } catch (err) {
      return failed(err)
    }
  }
  // What `seeyourai idle-fit` would recommend for this agent's own history: a number of minutes, or none.
  if (url.pathname.startsWith('/api/bot/') && url.pathname.endsWith('/idle-fit')) {
    if (req.method !== 'GET') return Response.json({ error: 'GET only' }, { status: 405 })
    const name = botFromPath(url.pathname, 'idle-fit')
    if (!name) return Response.json({ error: 'invalid agent name' }, { status: 400 })
    const home = homeOf(o)
    const f = botEnvPath(o.botsDir ?? botsDirOf(home), name)
    if (!(await Bun.file(f).exists())) return Response.json({ error: `unknown agent: ${name} (unknown bot)` }, { status: 404 })
    try {
      const raw = parseEnvFile(await readFile(f, 'utf8'))
      const fit = fitThreshold(gapsForBotDir(declaredBotDir(home, name, raw)))
      return Response.json({ bot: name, recommended: fit.recommended, reason: fit.reason }, nostore)
    } catch (err) {
      return failed(err)
    }
  }
  // Read and write one bot's declaration .env (bots/<name>.env). This widens the
  // dashboard: .env files are blocked in the file browser. Secret-named keys are
  // masked unless ?reveal=1, writes go through setLiveEnvLine (keeps comments and
  // order, chmod 600), and edits apply on the bot's next restart.
  if (url.pathname.startsWith('/api/bot/') && url.pathname.endsWith('/config')) {
    const name = botFromPath(url.pathname, 'config')
    if (!name) return Response.json({ error: 'invalid agent name' }, { status: 400 })
    const home = homeOf(o)
    const botsDir = o.botsDir ?? botsDirOf(home)
    const f = botEnvPath(botsDir, name)
    if (!(await Bun.file(f).exists())) return Response.json({ error: `unknown agent: ${name} (unknown bot)` }, { status: 404 })
    if (req.method === 'GET') {
      try {
        const reveal = url.searchParams.get('reveal') === '1'
        const secretRefused = reveal ? requirePower(ctx) ?? requireFullScope(ctx) : null
        if (secretRefused) return secretRefused
        // What an agent is billed to is the owner's alone: a reveal by anyone else leaves these masked.
        const ownerReveal = reveal && requireOwner(ctx) === null
        const rec = parseEnvFile(await readFile(f, 'utf8'))
        const entries = Object.entries(rec).map(([key, value]) => {
          const secret = isSecretKey(key) || hideCredentials(value) !== value
          const masked = secret && (!reveal || (isBillingKey(key) && !ownerReveal))
          return { key, secret, masked, value: masked ? '' : value }
        })
        return Response.json({ bot: name, path: f, entries }, nostore)
      } catch (err) {
        return failed(err)
      }
    }
    if (req.method === 'POST') {
      const writeRefused = requirePower(ctx)
      if (writeRefused) return writeRefused
      try {
        const body = (await req.json().catch(() => null)) as { key?: string; value?: string; unset?: boolean } | null
        const key = body?.key
        if (!key || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
          return Response.json({ error: 'missing or invalid key (must match [A-Za-z_][A-Za-z0-9_]*)' }, { status: 400 })
        }
        // Below Full scope (No Terminal, Chat) only a few display and tuning keys may change, set or unset, in every profile: the launch command, secrets, paths and the like are Full's.
        if (!SAFE_CONFIG_KEYS.has(key)) {
          const lowScope = requireFullScope(ctx)
          if (lowScope) return lowScope
        }
        // Billing and the Owner-only "agents answer for themselves" setting: a full session may not go around their switches.
        if (isBillingKey(key) || key === OWN_RESPONSIBILITY_KEY) {
          const notOwner = requireOwnerSession(ctx)
          if (notOwner) return notOwner
        }
        // Turning permission checks off is the owner's own call (permissionModeRoutes): not this
        // machine's other processes, the bot itself included, nor a device without a session.
        const before = parseEnvFile(await readFile(f, 'utf8'))
        // The role is set once, when the agent is made; the Steward's permission mode stays the one its launch command pins.
        // Only an owner session may switch the Steward's own checks off (and bypass below asks for a fresh proof as well).
        const byOwner = requireOwnerSession(ctx) === null
        const protectedWhy = protectedWrite(before, key, body?.unset ? null : body?.value ?? '', byOwner)
        if (protectedWhy) return no(protectedWhy, 403)
        const ownerBypass = !body?.unset && bypassKey(key, body?.value ?? '', before)
        // A launch command that adds, removes or swaps a settings file, apiKeyHelper or Anthropic key/endpoint variable can switch who pays: Bill to's rule.
        if (key === 'BOT_CMD' && changesBilling(before.BOT_CMD ?? '', body?.unset ? '' : body?.value ?? '')) {
          const refused = requireOwnerSession(ctx)
          if (refused) return refused
        }
        // "Act on its own" is on by default: turning it (back) on, by unsetting it or writing an on value, is the owner's, with a fresh proof, as bypass is. Turning it off needs no more than the normal config rights.
        if (key === ACTS_KEY && (body?.unset || actsOnItsOwn({ [ACTS_KEY]: body?.value ?? '' }))) {
          const refused = requireOwnerSession(ctx) ?? requireFreshProof(ctx, (o.clock ?? Date.now)(), 'let the Steward act on its own', 'bypass')
          if (refused) return refused
        }
        if (ownerBypass) {
          const refused = requireOwnerSession(ctx) ?? requireFreshProof(ctx, (o.clock ?? Date.now)(), 'turn bypass permissions on', 'bypass')
          if (refused) return refused
        }
        // With the computer default on bypass, dropping the permission flag (or unsetting BOT_CMD) leaves this agent skipping every check: the owner's call too.
        const inherits = guardInheritedBypass(ctx, (o.clock ?? Date.now)(), home, before, withKey(before, key, body?.unset ? null : body?.value ?? ''))
        if (inherits) return inherits
        if (body?.unset) {
          await configUnset(botsDir, name, key, byOwner)
          return Response.json({ ok: true, path: f, unset: key }, nostore)
        }
        await configSet(botsDir, name, key, body?.value ?? '', byOwner)
        // The owner turned bypass on in the launch command: recorded as their choice, so the switch
        // from the old default (agent-settings/permission-default.ts) leaves it.
        if (ownerBypass && key === 'BOT_CMD') await configSet(botsDir, name, PERMISSIONS_KEY, 'bypass', true)
        return Response.json({ ok: true, path: f, key }, nostore)
      } catch (err) {
        if (err instanceof SleepRefusedError) return no(err.message, 409)
        return failed(err)
      }
    }
    return Response.json({ error: 'GET or POST only' }, { status: 405 })
  }
  return null
}

// Create / start / stop / remove, and "This machine": full access only, behind the
// same Host/Origin guard as every other route.
async function lifecycleRoutes(req: Request, url: URL, ctx: RouteCtx, o: BotAdminOpts): Promise<Response | null> {
  const botPath = BOT_RE.exec(url.pathname)
  const newPath = NEW_RE.exec(url.pathname)?.[1]
  const statesPath = url.pathname === STATES_PATH
  if (!botPath && !newPath && !statesPath) return null
  const refused = requireFull(ctx.access) ?? (botPath?.[2] === 'service' ? requireOwner(ctx) : null)
  if (refused) return refused

  const d = o.deps ?? {}
  // Asked for from a page, so never from inside a bot's session, whatever started this process.
  const life = { seeyouraiHome: o.seeyouraiHome, harnessDir: o.harnessDir, hasSession: o.hasSession, currentSession: async () => null, ...d.lifecycle }
  const create: NewBotDeps = {
    seeyouraiHome: o.seeyouraiHome, harnessDir: o.harnessDir, hasSession: o.hasSession,
    shortcut: shortcutTarget(o.seeyouraiHome, o.harnessDir),
    signedIn: () => signedInNow(o),
    ...d.create,
    trustAgy: isOwnerSession(ctx),
  }
  const ready: ReadyDeps = { hasSession: o.hasSession, ...d.ready }
  const jobKey = (name: string) => `${o.seeyouraiHome}\0${name}`
  const within = () => (d.timeUp ?? realTimer)(d.answerWithinMs ?? 7000)
  // What /api/bot/<name>/state answers: null for no such agent (and no job about one).
  const stateOf = async (name: string): Promise<Record<string, unknown> | null> => {
    const bot = await declaredBot(o.seeyouraiHome, name)
    if (!bot) {
      const job = jobState(jobKey(name))
      return 'job' in job ? { bot: name, state: 'none', detail: 'There is no such agent.', channels: [], ...job } : null
    }
    const elsewhere = managedElsewhere(bot)
    const service = await agentControl(life).service(name)
    // Disabled: nothing starts it, so it is not "stopped, start it": its own state, with Enable to say.
    if (isDisabled(bot.raw)) {
      return {
        bot: name, state: 'stopped', disabled: true, detail: 'Disabled: nothing starts it, not a message, mail or a schedule. Enable it to use it again.',
        channels: [], dir: bot.dir, session: bot.session, envPath: bot.envPath,
        ...jobState(jobKey(name)),
        canSetService: isOwnerSession(ctx) && !elsewhere,
        ...(elsewhere ? { managed: elsewhere } : {}),
        ...(service ? { service: { manager: service.manager, id: service.id, file: service.file, loaded: service.loaded } } : {}),
      }
    }
    const now = await botNow(bot, { service: service !== null, ...ready })
    // When it is not fine: what is wrong, for the help banner on its page (bot-trouble.ts).
    const trouble = botTrouble(bot, now, { seeyouraiHome: o.seeyouraiHome, nowMs: ready.now?.() })
    return {
      bot: name, ...now, dir: bot.dir, session: bot.session, envPath: bot.envPath,
      ...(trouble ? { trouble } : {}),
      // Sleep when idle is on and it is awake: why it has not gone to sleep (idle-sleep.ts).
      ...(now.state === 'ready' && sleepMinutes(bot.raw[SLEEP_KEY]) > 0 && readSleepWhy(bot.dir) ? { sleepWhy: readSleepWhy(bot.dir) } : {}),
      ...jobState(jobKey(name)),
      canSetService: isOwnerSession(ctx) && !elsewhere,
      ...(elsewhere ? { managed: elsewhere } : {}),
      ...(service ? { service: { manager: service.manager, id: service.id, file: service.file, loaded: service.loaded } } : {}),
    }
  }
  // Many agents' states in one request (?bots=a,b,c): the bot list asks for every agent's every 15 s,
  // and one request each held a phone's few connections while its chat was opening.
  if (statesPath) {
    if (req.method !== 'GET') return no('GET only', 405)
    // Left out rather than refused: another computer asks for every agent it lists.
    const hidden = hiddenFrom(ctx, o.seeyouraiHome)
    const names = [...new Set((url.searchParams.get('bots') ?? '').split(',').map(n => n.trim()).filter(Boolean))].slice(0, MAX_STATES).filter(n => !hidden(n))
    const states = await Promise.all(names.map(n => stateOf(n).catch(() => null)))
    return Response.json({ states: states.filter((st): st is Record<string, unknown> => st !== null) }, nostore)
  }
  const method = botPath ? (botPath[2] === 'state' ? 'GET' : 'POST') : newPath === 'new-bot/plan' ? 'POST' : newPath === 'new-bot' ? null : 'GET'
  if (method ? req.method !== method : !['GET', 'POST'].includes(req.method)) return no(`${method ?? 'GET or POST'} only`, 405)

  try {
    if (newPath === 'machine') {
      const checks = await machineNow(o)
      // Signed in, however that was done (the page, or a terminal): the Steward can be made now.
      if (checks.some(c => c.id === 'login' && c.state === 'ok')) o.onSignedIn?.()
      // steward: the welcome's last step is hello to it (it is here, or is made when that is tapped).
      return Response.json({ ok: machineOk(checks), checks, steward: hostSwitchState(o.seeyouraiHome) === 'on' }, nostore)
    }
    if (newPath === 'new-bot/models') {
      // A program whose new agent is made with a model chosen in the form lists its own; else Ollama's.
      const asked = aboutOf(url.searchParams.get('harness'))
      const models = asked?.page.newAgent === 'with-model' ? harnessNamed(asked.kind).models : undefined
      if (models) return Response.json({ choices: await models.list(models.fresh) }, nostore)
      const l = await listModels(DEFAULT_OLLAMA_URL)
      // Not `error`: the page's fetch takes that for a failed request.
      return Response.json(l.ok ? { models: l.models } : { models: [], reason: l.reason }, nostore)
    }
    if (newPath === 'new-bot' && req.method === 'GET') {
      const home = create.home ?? homedir()
      const hs = await readHarnessState('', d.harnessProbe ?? realProbe)
      return Response.json({ host: (d.hostName ?? hostname)().split('.')[0], user: userInfo().username, agentsFolder: tildeify(agentsDirOf(brainRoot(create.seeyouraiHome)), home), botsFolder: tildeify(legacyBotsDirOf(brainRoot(create.seeyouraiHome)), home), // botsFolder: kept for a dashboard page older than this daemon
        consent: CONSENT, replies: REPLIES, minContext: MIN_CONTEXT, harnesses: hs.harnesses }, nostore)
    }
    if (newPath) {
      const body = request(await req.json().catch(() => null), { service: readDefaults(o.seeyouraiHome).startAtLogin ?? false })
      if (!body) return no('that is not a request for an agent', 400)
      if (newPath === 'new-bot/plan') return Response.json(await planBot(body, create), nostore)
      // Another tool, a provider other than Claude, or a folder or repo of its own is launch control: Full's.
      if ((body.harness && kindUnlessDefault(body.harness)) || body.provider !== 'claude' || body.dir || body.repo) {
        const lowScope = requireFullScope(ctx)
        if (lowScope) return lowScope
      }
      const name = body.name.trim()
      const bad = nameError(name)
      if (bad) return no(bad, 400, { field: 'name' })
      return await run(jobKey(name), name, 'create', async () => {
        const made = await createBot(body, create)
        // Made, not up: whether it is up, only /state says.
        // Not signed in to Claude: made (and its service written), but not started.
        const up = await agentControl(life).bringUp(made.name, body.service, made.notSignedIn ? { notNow: NOT_SIGNED_IN_YET } : {})
        // This computer's Steward, once it has an agent (docs/STEWARD.md): in the background, never this request's failure.
        // Not under the test sandbox: a test's agent must not grow a second one behind its back (tests/maintainer.test.ts covers it).
        if (process.env.SEEYOURAI_TEST_SANDBOX !== '1' && !inJobOrCopy(process.env)) void ensureMaintainer({ seeyouraiHome: o.seeyouraiHome, harnessDir: create.harnessDir, newBotDeps: { ready: create.ready, signedIn: create.signedIn, hasSession: create.hasSession, probe: create.probe }, bringUp: agentControl(life).bringUp })
          .catch(e => process.stderr.write(`maintainer: not made: ${errorText(e)}\n`))
        return { made, ...up }
      }, within)
    }

    const [, name, what] = botPath as unknown as [string, string, string]
    if (what === 'state') {
      const st = await stateOf(name)
      return st ? Response.json(st, nostore) : no(`unknown agent: ${name} (unknown bot)`, 404)
    }
    const bot = await declaredBot(o.seeyouraiHome, name)
    if (!bot) return no(`unknown agent: ${name} (unknown bot)`, 404)
    const elsewhere = managedElsewhere(bot)
    if (elsewhere && what !== 'start') return no(elsewhere, 409)
    const body = (await req.json().catch(() => null)) as { start?: unknown; confirm?: unknown; to?: unknown; dryRun?: unknown; enabled?: unknown } | null
    if (what === 'service') {
      const enabled = body?.enabled
      if (typeof enabled !== 'boolean') return no('send { enabled: true or false }', 400)
      return await run(jobKey(name), name, 'service', () => agentControl(life).setAtLogin(name, enabled), within)
    }
    if (what === 'rename-id') {
      // The username only: instant, nothing restarts. `dryRun` lists what changes, for the page's confirmation.
      const to = typeof body?.to === 'string' ? body.to.trim() : ''
      if (!to) return no('send { to } (the new username)', 400)
      try {
        return Response.json(await renameUsername(o.seeyouraiHome, name, to, { dryRun: Boolean(body?.dryRun) }), nostore)
      } catch (e) {
        return no(errorText(e), e instanceof UsernameError ? e.status : 500)
      }
    }
    if (what === 'sleep') {
      // Putting an agent to sleep by hand is the owner's call; the refusal (Telegram, Remote Control) is a 409 with its reason.
      const denied = requireOwner(ctx)
      if (denied) return denied
      try {
        return Response.json({ ok: true, did: await agentControl(life).sleep(name) }, nostore)
      } catch (e) {
        if (e instanceof SleepRefusedError) return no(e.message, 409, { reason: 'sleep-refused' })
        throw e
      }
    }
    if (what === 'disable' || what === 'enable') {
      // The same people as Stop and Start (full access, checked above): disabling is a stop that stays.
      try {
        const did = (what === 'disable' ? await agentControl(life).disable(name) : await agentControl(life).enable(name, { start: body?.start === true })).did
        return Response.json({ ok: true, did }, nostore)
      } catch (e) {
        return no(errorText(e), 409)
      }
    }
    if (what === 'wake') {
      // Asleep (idle-sleep.ts): its watchdog launches it within seconds. Awake: nothing to do.
      return Response.json({ ok: true, did: await agentControl(life).wake(name) }, nostore)
    }
    if (what === 'remove' && body?.confirm !== name) return no(`type its name (${name}) to remove it`, 400)
    return await run(jobKey(name), name, what as What, () =>
      what === 'start' ? agentControl(life).start(name) : what === 'stop' ? agentControl(life).stop(name) : agentControl(life).remove(name, create.shortcut?.bindir ?? null), within)
  } catch (e) {
    if (e instanceof NewBotError) return no(e.message, e.status, e.field ? { field: e.field } : {})
    return no(errorText(e), 500)
  }
}

async function providerRoutes(req: Request, url: URL, ctx: RouteCtx, o: BotAdminOpts): Promise<Response | null> {
  // What the bot runs on (Claude, or Ollama): read, list models, save. Full access
  // only, checked here as the lifecycle routes do. (/config has no check of its own
  // and relies on the daemon's gate.) The model list asks only the address the .env
  // names.
  const preflightPath = /^\/api\/bot\/([A-Za-z0-9._-]+)\/harness\/preflight$/.exec(url.pathname)
  if (preflightPath) {
    // The checklist before a switch: installed, signed in, plan left, folder trusted, what it stops doing. Read only; full access like the switch itself.
    if (!hasFullAccess(ctx.access)) return Response.json({ error: 'not allowed from this device' }, { status: 403 })
    if (req.method !== 'GET') return Response.json({ error: 'GET only' }, { status: 405 })
    const home = homeOf(o)
    const bot = preflightPath[1]!
    const envPath = botEnvPath(o.botsDir ?? botsDirOf(home), bot)
    if (!(await Bun.file(envPath).exists())) return Response.json({ error: `unknown agent: ${bot} (unknown bot)` }, { status: 404 })
    const to = PICKS.find(id => id === url.searchParams.get('to'))
    if (!to) return Response.json({ error: `to: one of ${PICKS.join(', ')}` }, { status: 400 })
    if (!o.deps?.readAiSetup) return Response.json({ error: 'this computer cannot read its AI tools here' }, { status: 501 })
    try {
      const text = await readFile(envPath, 'utf8')
      const raw = parseEnvFile(text)
      const dir = declaredBotDir(home, bot, raw)
      const state = await readHarnessState(text, o.deps?.harnessProbe ?? realProbe, claudeImports(dir), await sdkKeyConfigured(sdkAuthFileOf(home, bot, raw)))
      const items = preflight(state, await o.deps.readAiSetup(), dir, (o.deps.preflightDeps ?? realPreflightDeps)(to))
      return Response.json({ bot, to, items, blocked: items.some(i => i.level === 'block') }, nostore)
    } catch (err) {
      return failed(err, 500)
    }
  }
  const switchPath = /^\/api\/bot\/([A-Za-z0-9._-]+)\/harness\/switch$/.exec(url.pathname)
  if (switchPath) {
    // How the last "Switch & restart" is going: starting, working, or switched back and why. Same gate as the other harness routes.
    if (!hasFullAccess(ctx.access)) return Response.json({ error: 'not allowed from this device' }, { status: 403 })
    if (req.method !== 'GET') return Response.json({ error: 'GET only' }, { status: 405 })
    const home = homeOf(o)
    const bot = switchPath[1]!
    if (!(await Bun.file(botEnvPath(o.botsDir ?? botsDirOf(home), bot)).exists())) return Response.json({ error: `unknown agent: ${bot} (unknown bot)` }, { status: 404 })
    return Response.json({ bot, ...switchStatusOf(providerStateDir(home, bot)) }, nostore)
  }
  const harnessPath = /^\/api\/bot\/([A-Za-z0-9._-]+)\/harness$/.exec(url.pathname)
  if (harnessPath) {
    // Which tool the bot runs on: the ones this computer has, and a switch (agent-settings/runs-on.ts). Full access only.
    if (!hasFullAccess(ctx.access)) return Response.json({ error: 'not allowed from this device' }, { status: 403 })
    const home = homeOf(o)
    const bot = harnessPath[1]!
    const envPath = botEnvPath(o.botsDir ?? botsDirOf(home), bot)
    if (!(await Bun.file(envPath).exists())) return Response.json({ error: `unknown agent: ${bot} (unknown bot)` }, { status: 404 })
    const probe = o.deps?.harnessProbe ?? realProbe
    try {
      if (req.method === 'GET') return Response.json({ bot, ...(await (async () => { const text = await readFile(envPath, 'utf8'); const raw = parseEnvFile(text); return readHarnessState(text, probe, claudeImports(declaredBotDir(home, bot, raw)), await sdkKeyConfigured(sdkAuthFileOf(home, bot, raw))) })()) }, nostore)
      if (req.method !== 'POST') return Response.json({ error: 'GET or POST only' }, { status: 405 })
      if (isMaintainerEnv(parseEnvFile(await readFile(envPath, 'utf8')))) return Response.json({ error: MAINTAINER_FIXED }, { status: 403 })
      const body = (await req.json().catch(() => null)) as HarnessChoice | null
      const lowScope = requireFullScope(ctx)
      if (lowScope) return lowScope
      // A signed-in session below Owner may not; no session at all (this computer itself) is as before.
      if (ctx.via === 'session' && typeof body?.harness === 'string' && skipsApprovals(body.harness)) {
        const notOwner = requireOwnerSession(ctx)
        if (notOwner) return notOwner
      }
      // Going back to Claude Code with the computer default on bypass can leave the agent skipping every check: the owner's call.
      if (readDefaults(home).permissionMode === 'bypass') {
        const notOwner = requireOwnerSession(ctx) ?? requireFreshProof(ctx, (o.clock ?? Date.now)(), 'change the tool this agent runs on while the computer skips permission checks', 'bypass')
        if (notOwner) return notOwner
      }
      const want = body as (HarnessChoice & { trust?: unknown; restart?: unknown }) | null
      const stateDir = providerStateDir(home, bot)
      let wantTrust: Exclude<Picked, 'ollama'> | null = null
      // Trusting a folder is the owner's own hand: a signed-in Owner session, like a tool that skips approvals.
      if (want?.trust === true) {
        const notOwner = requireOwnerSession(ctx)
        if (notOwner) return notOwner
        const to = PICKS.find(id => id === want.harness)
        if (!to || to === 'ollama' || !harnessNamed(to).folderTrust) return Response.json({ error: 'trust: only for Antigravity, Codex or Grok Build' }, { status: 400 })
        wantTrust = to
      }
      const before = await readFile(envPath, 'utf8')
      const raw = parseEnvFile(before)
      const was = pickedOf(raw)
      if (want?.restart === true && stateInsideBotDir(stateDir, declaredBotDir(home, bot, raw))) return Response.json({ error: 'the agent state folder is inside the agent folder' }, { status: 400 })
      const pending = readSwitchRecord(stateDir) // a switch still being checked: its way back stays the original
      const r = await switchHarness({ envPath, bot, seeyouraiHome: home, harnessDir: o.harnessDir }, body ?? {}, probe)
      if (r.changed && want?.restart !== true) clearSwitchRecord(stateDir) // a change with no restart is not a switch to check
      if (r.changed) clearTrustGrant(stateDir) // a grant is for the switch that made it, nothing earlier
      // Only for a real move to that tool, and after the switch is saved; if trusting fails the switch is undone.
      if (wantTrust && r.changed && wantTrust !== was) {
        const dir = declaredBotDir(home, bot, raw)
        try {
          await harnessNamed(wantTrust).folderTrust!.grant({ userHome: o.deps?.userHome ?? homedir(), dir, stateDir, now: (o.clock ?? Date.now)() })
        } catch (e) {
          await writeFileAtomic(await realpath(envPath), before, { mode: 0o600 }).catch(() => {})
          throw e
        }
      }
      // "Switch & restart": the same path as the restart route, only when something changed and the agent is not busy being restarted.
      let restarted = false
      let restartError: string | undefined
      if (want?.restart === true && r.changed) {
        // Kept so a tick can check the agent came up and switch it back if not (harness-switch-watch.ts).
        const fromModel = was === 'ollama' ? raw.BOT_PROVIDER_MODEL ?? null : harnessNamed(was).model.setting ? null : modelInCmd(was, raw.BOT_CMD)
        writeSwitchRecord(stateDir, newSwitchRecord({ from: pending?.from ?? was, fromModel: pending ? pending.fromModel : fromModel, to: r.current, model: r.model }, (o.clock ?? Date.now)()))
        const did = await (o.deps?.restartAgent ?? restartAgentDefault(o, home))(bot).catch(e => ({ ok: false, error: e instanceof Error ? e.message : String(e) }))
        restarted = did.ok
        restartError = did.error
        if (!did.ok) clearSwitchRecord(stateDir) // nothing was started: nothing to check
      }
      return Response.json({ ok: true, ...r, restart: r.changed && !restarted, restarted, ...(restartError ? { restartError } : {}) }, nostore)
    } catch (err) {
      return failed(err, err instanceof HarnessError ? err.status : 500)
    }
  }
  const providerPath = /^\/api\/bot\/([A-Za-z0-9._-]+)\/provider(\/models)?$/.exec(url.pathname)
  if (providerPath) {
    if (!hasFullAccess(ctx.access)) return Response.json({ error: 'not allowed from this device' }, { status: 403 })
    const home = homeOf(o)
    const bot = providerPath[1]!
    const envPath = botEnvPath(o.botsDir ?? botsDirOf(home), bot)
    if (!(await Bun.file(envPath).exists())) return Response.json({ error: `unknown agent: ${bot} (unknown bot)` }, { status: 404 })
    const paths = { envPath, bot, seeyouraiHome: home, harnessDir: o.harnessDir }
    try {
      if (providerPath[2]) {
        if (req.method !== 'GET') return Response.json({ error: 'GET only' }, { status: 405 })
        return Response.json(await listProviderModels(envPath), nostore)
      }
      if (req.method === 'GET') return Response.json(await readProviderState(paths), nostore)
      if (req.method !== 'POST') return Response.json({ error: 'GET or POST only' }, { status: 405 })
      const lowScope = requireFullScope(ctx)
      if (lowScope) return lowScope
      const body = (await req.json().catch(() => null)) as ProviderChoice | null
      if (readDefaults(home).permissionMode === 'bypass') {
        const notOwner = requireOwnerSession(ctx) ?? requireFreshProof(ctx, (o.clock ?? Date.now)(), 'change the model provider while the computer skips permission checks', 'bypass')
        if (notOwner) return notOwner
      }
      const saved = saveProvider(paths, body ?? {})
      clearSwitchRecord(providerStateDir(home, bot)) // saved with no restart: not a switch to check
      return Response.json({ ok: true, ...saved }, nostore)
    } catch (err) {
      return failed(err, err instanceof ProviderSaveError ? err.status : 500)
    }
  }
  return null
}

// Bill to (agent-settings/billing-change.ts): GET what it shows, POST one change, a signed-in owner session's alone (requireOwnerSession,
// as the bypass switch: loopback is any local program, an agent included). The key goes in and never comes back: the state says only whether one is saved.
const BILLING_RE = /^\/api\/bot\/([A-Za-z0-9._-]+)\/billing$/
async function billingRoutes(req: Request, url: URL, ctx: RouteCtx, o: BotAdminOpts): Promise<Response | null> {
  const m = BILLING_RE.exec(url.pathname)
  if (!m) return null
  const refused = req.method === 'GET' ? requireFull(ctx.access) : requireOwnerSession(ctx)
  if (refused) return refused
  const home = homeOf(o)
  const paths = { seeyouraiHome: home, botsDir: o.botsDir ?? botsDirOf(home), bot: m[1]! }
  try {
    if (req.method === 'GET') return Response.json(await readBilling(paths), nostore)
    if (req.method !== 'POST') return no('GET or POST only', 405)
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!b) return no('a JSON body is needed', 400)
    const str = (k: string) => (typeof b[k] === 'string' ? (b[k] as string) : undefined)
    const change: BillingChange = {
      to: str('to') as BillingChange['to'],
      key: str('key'),
      workspace: str('workspace'),
      removeKey: b.removeKey === true,
      dropHandSettings: b.dropHandSettings === true,
    }
    // Taking a hand-written --settings out can leave the agent following a computer default of bypass: a fresh sign-in too.
    if (change.dropHandSettings) {
      const envPath = botEnvPath(paths.botsDir, paths.bot)
      const before = parseEnvFile(await readFile(envPath, 'utf8'))
      if (before.BOT_CMD) {
        const stale = guardInheritedBypass(ctx, (o.clock ?? Date.now)(), home, before, withKey(before, 'BOT_CMD', dropHandSettings(before.BOT_CMD)))
        if (stale) return stale
      }
    }
    return Response.json({ ok: true, ...(await setBilling(paths, change)), ...(await readBilling(paths)) }, nostore)
  } catch (e) {
    return no(e instanceof BillingError ? e.message : 'could not change Bill to', e instanceof BillingError ? e.status : 500)
  }
}

// The Telegram section (telegram/settings.ts): GET what it shows, POST one change. Full access only,
// as the provider routes. The token goes out of this machine only to Telegram's getMe, and
// never back to the page.
/** The keys a session below Full may write (agents/declaration.ts). */
const SAFE_CONFIG_KEYS = AGENT_TUNING_KEYS
/** A program whose stock launch command skips approvals: switching to one turns bypass on, so it is the Owner's. */
const skipsApprovals = (kind: string): boolean => !!kind && aboutOf(kind)?.stockSkipsApprovals === true

const TELEGRAM_RE = /^\/api\/bot\/([A-Za-z0-9._-]+)\/telegram$/
async function telegramRoutes(req: Request, url: URL, ctx: RouteCtx, o: BotAdminOpts): Promise<Response | null> {
  const m = TELEGRAM_RE.exec(url.pathname)
  if (!m) return null
  const refused = requireFull(ctx.access)
  if (refused) return refused
  const home = homeOf(o)
  const paths = { seeyouraiHome: home, botsDir: o.botsDir ?? botsDirOf(home), bot: m[1]! }
  try {
    if (req.method === 'GET') return Response.json(await readTelegramState(paths), nostore)
    if (req.method !== 'POST') return no('GET or POST only', 405)
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null
    const str = (k: string) => (typeof b?.[k] === 'string' ? (b[k] as string) : '')
    switch (b?.action) {
      case 'enable':
      case 'disable':
        return Response.json({ ok: true, ...(await setTelegramEnabled(paths, b.action === 'enable')), ...(await readTelegramState(paths)) }, nostore)
      case 'builtin':
        return Response.json({ ok: true, ...(await useBuiltInTelegram(paths)), ...(await readTelegramState(paths)) }, nostore)
      case 'test':
        return Response.json(await testTelegram(paths, str('token') || undefined, { fetch: o.deps?.telegramFetch }), nostore)
      case 'policy': {
        const lowScope = requireFullScope(ctx)
        if (lowScope) return lowScope
        return Response.json({ ok: true, access: await changeTelegramAccess(paths, { policy: str('policy') }) }, nostore)
      }
      case 'allow': {
        const lowScope = requireFullScope(ctx)
        if (lowScope) return lowScope
        return Response.json({ ok: true, access: await changeTelegramAccess(paths, { add: str('id') }) }, nostore)
      }
      case 'disallow':
        return Response.json({ ok: true, access: await changeTelegramAccess(paths, { remove: str('id') }) }, nostore)
      default:
        return no('action must be one of: enable, disable, test, policy, allow, disallow', 400)
    }
  } catch (e) {
    return no(errorText(e), e instanceof TelegramError ? e.status : 500)
  }
}

// Buzz, the chat app, for the whole computer (lib/buzz): GET who it may reach and where each
// agent stands (channel running, or a restart under way); POST one change: {mode:'all'},
// {mode:'pick', agents?} or {agent, on}, or {retry: agent} to restart one again. It writes agents'
// launch commands and the `buzz` app token's agent list, so reading is full access and changing
// is the owner's. A running agent it changes is restarted in the background, once it is between
// turns (buzz/restart.ts); the answer lists them and GET says where each stands.
async function buzzRoutes(req: Request, url: URL, ctx: RouteCtx, o: BotAdminOpts): Promise<Response | null> {
  if (url.pathname !== '/api/buzz') return null
  const refused = requireFull(ctx.access) ?? (req.method === 'POST' ? requireOwner(ctx) : null)
  if (refused) return refused
  const home = homeOf(o)
  const sessionOf = async (agent: string) => (await declaredBot(home, agent))?.session ?? agent
  const deps: BuzzDeps = {
    home, botsDir: o.botsDir ?? botsDirOf(home), harnessDir: o.harnessDir, hasSession: o.hasSession, version: assets().build()?.version ?? repoVersion(o.harnessDir).version,
    // Without the harness dir this daemon was given it cannot restart anything: the answer says "restart needed", as it always did.
    ...(o.givenHarnessDir || o.deps?.restartAgent ? {
      restart: o.deps?.restartAgent ?? restartAgentDefault(o, home),
      running: async agent => o.hasSession(await sessionOf(agent)),
      paneOf: async agent => { const s = await sessionOf(agent); return (await o.hasSession(s)) ? (o.deps?.capturePane ?? capturePane)(s) : null },
    } : {}),
  }
  try {
    if (req.method === 'GET') {
      const st = await buzzStatus(deps)
      const hidden = hiddenFrom(ctx, home)
      return Response.json({ ...st, agents: st.agents.filter(a => !hidden(a.agent)) }, nostore)
    }
    if (req.method !== 'POST') return no('GET or POST only', 405)
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (typeof b?.retry === 'string') {
      const r = await retryRestart(deps, [b.retry], 'background')
      return Response.json({ ok: true, results: r.results, ...r.status }, nostore)
    }
    let change: BuzzChange
    if (b?.mode === 'all') change = { mode: 'all' }
    else if (b?.mode === 'pick') {
      if (b.agents !== undefined && !(Array.isArray(b.agents) && b.agents.every(a => typeof a === 'string'))) return no('agents must be a list of names', 400)
      change = { mode: 'pick', ...(b.agents ? { agents: b.agents as string[] } : {}) }
    } else if (typeof b?.agent === 'string' && typeof b.on === 'boolean') change = { agent: b.agent, on: b.on }
    else return no("send {mode: 'all'}, {mode: 'pick', agents?} or {agent, on}", 400)
    const r = await setBuzz(deps, change, { restart: 'background' })
    return Response.json({ ok: true, results: r.results, ...r.status }, nostore)
  } catch (e) {
    return no(errorText(e), e instanceof BuzzError ? e.status : 500)
  }
}

/** Would setting `key` to `value` turn permission checks off for this bot? */
function bypassKey(key: string, value: string, before: Record<string, string>): boolean {
  if (key === 'BOT_CMD') return turnsBypassOn(before.BOT_CMD || 'claude', value) || escapesDefaultSwitch(before, value)
  if (key === 'BOT_HARNESS') return skipsApprovals(value.trim()) && !skipsApprovals((before.BOT_HARNESS ?? '').trim())
  if (key === 'BOT_PROVIDER_ALLOW_BYPASS') return value.trim() === '1' && before.BOT_PROVIDER_ALLOW_BYPASS !== '1'
  // The record that keeps bypass (PERMISSIONS=bypass): written only by the owner.
  if (key === PERMISSIONS_KEY) return value.trim().toLowerCase() === 'bypass' && !chosenBypass(before)
  return false
}

/**
 * Would this launch command take a bot that is on bypass by default out of the switch to auto
 * mode, keeping bypass (adding `--settings` beside the skip flag, say)? That keeps checks off,
 * so it is the owner's call too.
 */
function escapesDefaultSwitch(before: Record<string, string>, botCmd: string): boolean {
  const was = decideDefault(before).action
  if (was !== 'switch' && was !== 'warn') return false
  return permissionModeOf(botCmd).mode === 'bypass' && decideDefault({ ...before, BOT_CMD: botCmd }).action === 'keep'
}

// How the bot answers permission prompts (agent-settings/permissions.ts). GET: full access. POST auto: full
// access (it only turns checks back on). POST bypass: the owner's own signed-in session only, as
// answering a permission prompt is: never this machine's other processes (a bot included), the
// network alone, or another computer.
const PERMISSION_MODE_RE = /^\/api\/bot\/([A-Za-z0-9._-]+)\/permission-mode$/
async function permissionModeRoutes(req: Request, url: URL, ctx: RouteCtx, o: BotAdminOpts): Promise<Response | null> {
  const m = PERMISSION_MODE_RE.exec(url.pathname)
  if (!m) return null
  const refused = requireFull(ctx.access)
  if (refused) return refused
  const home = homeOf(o)
  const paths = { botsDir: o.botsDir ?? botsDirOf(home), bot: m[1]! }
  try {
    if (req.method === 'GET') {
      return Response.json({ ...(await readPermissionState(paths)), bypassHere: ownerSessionRefusal(ctx) === null, bypassRefusal: ownerSessionRefusal(ctx) }, nostore)
    }
    if (req.method !== 'POST') return no('GET or POST only', 405)
    const b = (await req.json().catch(() => null)) as { mode?: unknown } | null
    const mode = b?.mode
    if (mode !== 'auto' && mode !== 'bypass') return no('mode must be auto or bypass', 400)
    if (mode === 'bypass') {
      const notOwner = requireOwnerSession(ctx)
      if (notOwner) return notOwner
      // Turning checks OFF asks again, even from an Owner browser: a sign-in under 5 minutes old.
      const stale = requireFreshProof(ctx, (o.clock ?? Date.now)(), 'turn bypass permissions on', 'bypass')
      if (stale) return stale
    }
    const r = await setPermissions(paths, mode, true)
    return Response.json({ ok: true, ...r, ...(await readPermissionState(paths)) }, nostore)
  } catch (e) {
    return no(errorText(e), e instanceof PermissionsError ? e.status : 500)
  }
}

/** Only the fields a request has, and only of the type they have. */
function request(v: unknown, fallback: { service: boolean }): NewBotRequest | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const b = v as Record<string, unknown>
  const str = (k: string) => (typeof b[k] === 'string' ? (b[k] as string) : undefined)
  const provider = str('provider')
  const harness = str('harness')
  return {
    name: str('name') ?? '', where: (str('where') ?? '') as NewBotRequest['where'],
    ...(str('template') !== undefined ? { template: str('template') } : {}),
    ...(str('displayName') !== undefined ? { displayName: str('displayName') } : {}),
    ...(str('id') !== undefined ? { id: str('id') } : {}),
    purpose: str('purpose'), dir: str('dir'), repo: str('repo'),
    provider: provider === 'ollama' ? 'ollama' : 'claude',
    ...(isNewAgentProgram(harness) ? { harness } : {}),
    model: str('model'), effort: str('effort'), context: str('context'), replies: str('replies'),
    noThinking: b.noThinking === true,
    // Not said: follows the computer's setting (Computers → Defaults for every agent); only a choice made here is the agent's own.
    ...(typeof b.remoteControl === 'boolean' ? { remoteControl: b.remoteControl } : {}),
    ...(typeof b.gitSync === 'boolean' ? { gitSync: b.gitSync } : {}),
    // Not said: the computer's own default (Computers → Defaults for every agent).
    service: typeof b.service === 'boolean' ? b.service : fallback.service,
    consent: b.consent === true,
    ...(str('board') === 'shared' ? { board: 'shared' as const } : {}),
  }
}
