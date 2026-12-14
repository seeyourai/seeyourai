// Start, stop and remove a declared bot: the one implementation behind the CLI
// verbs and the dashboard's buttons.
//
// Stopping has to outlast what starts bots. The watchdog lives INSIDE the bot's
// tmux session, so ending the session ends it; a cron tick never starts a session.
// That leaves the OS service: launchd KeepAlive / systemd Restart=always run
// `seeyourai bot launch <bot>`, which ends with the session and is run again. So a
// supervised bot's service is unloaded FIRST, then the session is ended. The
// service file is left in place: at the next login (or `seeyourai bot restart`)
// the bot comes back, and every caller says so.

import { DISABLED_KEY, assertNotDisabled, isDisabled } from '../lib/bot/disabled.ts'
import { SleepRefusedError, sleepNote, sleepRefusal } from '../lib/bot/sleep-rules.ts'
import { clearWakeRequest, requestWake, sleepStateOf, sleepWatcherAlive, writeSleepState } from '../lib/bot/sleep-state.ts'
import { devCliRun } from '../lib/core/dev-run.ts'
import { existsSync, rmSync } from 'node:fs'
import { harnessOf, launchCmdOf } from '../lib/harness/harness.ts'
import { readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { withBotLock } from '../lib/bot/bot-lock.ts'
import { resolveBotContext, watchdogEnv, declaredBotDir, type BotContext } from '../lib/bot/config.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { isCompiledPath } from '../lib/core/harness-root.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { botEnvPath, botsDirOf, declaredFiles, sessionOf } from '../lib/bot/bot-roster.ts'
import { execCapture, sleep, type ExecResult } from '../lib/system/proc.ts'
import { assertProviderLaunchable } from '../lib/bot/provider.ts'
import { ENV_MARKER, isProvisionedEnv } from '../lib/bot/provision.ts'
import { billingDir } from '../lib/bot/billing.ts'
import { schedulerDir } from '../lib/bot/schedule-runs.ts'
import { assertSure, real, serviceFiles, type ServiceFile } from '../lib/system/service-file.ts'
import { assertUnitKeepsTmux, serviceLoaded } from '../lib/system/service-manager.ts'
import { assertSessionOurs, sessionHome } from '../lib/system/session-owner.ts'
import { currentSessionName, hasSession, killSession, newSession, serverPath, tmuxAvailable } from '../lib/system/tmux.ts'
import { missingProgram, missingProgramSays, type ReadyDeps } from './bot-ready.ts'
import { overSsh } from './ask-daemon.ts'
import { configSet, configUnset, removeBot } from './bots.ts'
import { retireBotId } from '../lib/bot/retired-bots.ts'
import { forgetShortcut, notedShortcut, removeAlias } from './bot-shortcut.ts'
import { addService, defaultServiceDir, retireService } from './bot-service.ts'

export interface LifecycleDeps {
  seeyouraiHome: string
  botsDir?: string
  harnessDir: string
  platform?: NodeJS.Platform
  uid?: number
  /** Where `~` is. */
  home?: string
  /** Where per-bot service files are. */
  serviceDir?: string
  /** The seeyourai command a new service runs. */
  launcher?: string
  /** launchctl / systemctl. Never the real one in a test. */
  exec?: (cmd: string[]) => Promise<ExecResult>
  hasSession?: (session: string) => Promise<boolean>
  killSession?: (session: string) => Promise<boolean>
  newSession?: typeof newSession
  currentSession?: () => Promise<string | null>
  /** The harness home a session says it is of. */
  sessionHome?: (session: string) => Promise<string | null>
  tmuxAvailable?: () => boolean
  sleep?: (ms: number) => Promise<void>
  /** A tmux server is running, so a new session joins it whoever asks. */
  tmuxServer?: () => Promise<boolean>
  /** Has the dashboard start it; null = it cannot be asked. Given to the CLI only. */
  askDaemon?: (bot: string) => Promise<string[] | null>
  env?: NodeJS.ProcessEnv
  /** How the launched program is looked for. */
  ready?: Pick<ReadyDeps, 'which' | 'path'>
}

function fill(d: LifecycleDeps) {
  const platform = d.platform ?? process.platform
  return {
    platform,
    uid: d.uid ?? process.getuid?.() ?? 0,
    serviceDir: d.serviceDir ?? defaultServiceDir(platform),
    exec: d.exec ?? ((cmd: string[]) => execCapture(cmd)),
    hasSession: d.hasSession ?? hasSession,
    killSession: d.killSession ?? killSession,
    newSession: d.newSession ?? newSession,
    currentSession: d.currentSession ?? (async () => (process.env.TMUX ? currentSessionName() : null)),
    sessionHome: d.sessionHome ?? sessionHome,
    tmuxAvailable: d.tmuxAvailable ?? tmuxAvailable,
    tmuxServer: d.tmuxServer ?? (async () => (await serverPath()) !== null),
    sleep: d.sleep ?? sleep,
  }
}

// --- what a bot is -----------------------------------------------------------

export interface DeclaredBot {
  name: string
  envPath: string
  dir: string
  session: string
  botCmd: string
  raw: Record<string, string>
  /** Made by `seeyourai provision add`; that command manages it. */
  provisioned: boolean
}

/** A declared bot by name, or null when there is no declaration. */
export async function declaredBot(seeyouraiHome: string, name: string, botsDir = botsDirOf(seeyouraiHome)): Promise<DeclaredBot | null> {
  if (!name || name.startsWith('.') || /[\/\\\x00]/.test(name)) return null // a file name, not a path
  const envPath = botEnvPath(botsDir, name)
  const text = await readFile(envPath, 'utf8').catch(() => null)
  if (text === null) return null
  const raw = parseEnvFile(text) as Record<string, string>
  return {
    name,
    envPath,
    dir: declaredBotDir(seeyouraiHome, name, raw),
    session: sessionOf(name, raw),
    botCmd: launchCmdOf(raw, harnessOf(raw).harness).cmd,
    raw,
    provisioned: Boolean(raw[ENV_MARKER]) || isProvisionedEnv(raw),
  }
}

// --- the OS service ----------------------------------------------------------

export interface BotService {
  manager: 'launchd' | 'systemd'
  /** launchd label or systemd unit. */
  id: string
  file: string
  /** Loaded right now, so it would start the bot again. */
  loaded: boolean
  whose?: ServiceFile['whose']
}

/** Every service of this harness home that launches the bot; loaded ones first. */
export async function botServices(name: string, deps: LifecycleDeps): Promise<BotService[]> {
  // A named launchd/systemd service runs the CLI, which resolves names in the default roster.
  if (deps.botsDir && real(deps.botsDir) !== real(botsDirOf(deps.seeyouraiHome))) return []
  const d = fill(deps)
  const mac = d.platform === 'darwin'
  if (!mac && d.platform !== 'linux') return []
  const found = await serviceFiles(name, d.serviceDir, mac ? '.plist' : '.service', { seeyouraiHome: deps.seeyouraiHome, home: deps.home })
  const out: BotService[] = []
  for (const f of found) {
    const s: BotService = { manager: mac ? 'launchd' : 'systemd', id: f.id, file: f.path, loaded: false, whose: f.whose }
    s.loaded = await isLoaded(s, d)
    out.push(s)
  }
  return out.sort((x, y) => Number(y.loaded) - Number(x.loaded))
}

export async function botService(name: string, deps: LifecycleDeps): Promise<BotService | null> {
  return (await botServices(name, deps)).find(s => s.whose !== 'unsure') ?? null
}

type Filled = ReturnType<typeof fill>

const isLoaded = (s: BotService, d: Filled) => serviceLoaded(s, d)

/** All of them, or none when one cannot be. */
async function unload(services: BotService[], d: Filled): Promise<BotService[]> {
  const on = services.filter(s => s.loaded)
  for (const s of on) if (s.manager === 'systemd') await assertUnitKeepsTmux(s.id, { exec: d.exec, file: s.file })
  const done: BotService[] = []
  for (const s of on) {
    const cmd = s.manager === 'launchd' ? ['launchctl', 'bootout', `gui/${d.uid}/${s.id}`] : ['systemctl', '--user', 'stop', s.id]
    const r = await d.exec(cmd)
    // bootout can report "in progress" and still succeed: what counts is whether it is gone.
    for (let i = 0; await isLoaded(s, d); i++) {
      if (i < 20) await d.sleep(250)
      else throw new Error(`could not unload its service '${s.id}' (${cmd.join(' ')}${r.stderr ? `: ${r.stderr}` : ''}), so it would only be started again. ${done.length ? `Unloaded before that: ${done.map(x => x.id).join(', ')}. Its session was not touched.` : 'Nothing was stopped.'}`)
    }
    done.push(s)
  }
  return done
}

/** A session is found by its name alone: not one of another home's bot of that name. */
const ours = (bot: DeclaredBot, deps: LifecycleDeps, d: Filled) =>
  assertSessionOurs(bot.session, bot.name, { seeyouraiHome: deps.seeyouraiHome, home: deps.home, serviceDir: d.serviceDir, platform: d.platform, sessionHome: d.sessionHome })

// --- start -------------------------------------------------------------------

/** The bot's session, started and left running. False = tmux could not. */
export async function startDetached(
  ctx: Pick<BotContext, 'tmuxSession' | 'botDir' | 'seeyouraiHome' | 'botName' | 'botEnvPath'> & { raw?: BotContext['raw'] },
  watchdogCommand: string[],
  start: typeof newSession = newSession,
): Promise<boolean> {
  // Every new session of an agent begins here: a disabled one never gets one.
  assertNotDisabled(ctx.botName, ctx.raw)
  // Forward the bot's identity: tmux gives a new session the SERVER's environment,
  // not ours, and the watchdog would then resolve some other bot.
  return start(ctx.tmuxSession, { cwd: ctx.botDir, command: watchdogCommand, env: watchdogEnv(ctx) })
}

/** The argv that runs a bot's watchdog. */
function watchdogCommandFor(harnessDir: string): string[] {
  if (isCompiledPath(import.meta.path)) return [process.execPath, 'internal', 'watchdog']
  return [...devCliRun(process.execPath, harnessDir), 'internal', 'watchdog']
}

export interface LifecycleResult {
  ok: true
  /** What was done, one plain sentence each. */
  did: string[]
}

type StartDeps = LifecycleDeps & { watchdogCommand?: string[] }

type StartResult = LifecycleResult & { alreadyRunning?: true }

export async function startBot(name: string, deps: StartDeps, { onlyStopped = false } = {}): Promise<StartResult> {
  const locked = (viaDaemon: boolean) => withBotLock(deps.seeyouraiHome, name, 'start', () => start(name, deps, viaDaemon, onlyStopped))
  assertNotDisabled(name, (await mustBe(name, deps)).raw)
  const first = await locked(true)
  if (first.ok) return first
  // The dashboard takes the lock itself.
  const asked = await deps.askDaemon?.(name)
  if (asked) return { ok: true, did: [...first.did, 'Over SSH, so the dashboard was asked to start it.', ...asked] }
  const r = await locked(false)
  return r.ok ? r : { ok: true, did: r.did }
}

/** Start the local declarations in roster order, reporting each before moving on. */
export async function startFleet(deps: StartDeps, report: (line: string) => void): Promise<0 | 1> {
  const files = await declaredFiles(deps.botsDir ?? botsDirOf(deps.seeyouraiHome), { sort: true })
  if (!files?.length) report('no agents declared')
  let exitCode: 0 | 1 = 0
  for (const { name } of files ?? []) {
    try {
      // An app-provisioned agent is started by its app, as with the other lifecycle verbs.
      const declared = await declaredBot(deps.seeyouraiHome, name, deps.botsDir ?? botsDirOf(deps.seeyouraiHome))
      const elsewhere = declared ? managedElsewhere(declared) : null
      if (elsewhere) { report(`${name}: skipped — ${elsewhere}`); continue }
      if (declared && isDisabled(declared.raw)) { report(`${name}: skipped — disabled (seeyourai agent enable ${name})`); continue }
      const result = await startBot(name, deps, { onlyStopped: true })
      report(`${name}: ${result.alreadyRunning ? 'already running' : 'started'}`)
      for (const line of result.did) report(`  ${line}`)
    } catch (err) {
      report(`${name}: failed — ${err instanceof Error ? err.message : String(err)}`)
      exitCode = 1
    }
  }
  return exitCode
}

/** ok: false = not started: ask the dashboard to. */
async function start(name: string, deps: StartDeps, viaDaemon: boolean, onlyStopped: boolean): Promise<StartResult | { ok: false; did: string[] }> {
  const d = fill(deps)
  const bot = await mustBe(name, deps)
  assertNotDisabled(name, bot.raw) // it may have been disabled while this waited for the lock
  const alreadyRunning: StartResult = { ok: true, alreadyRunning: true, did: [] }
  if (onlyStopped && await d.hasSession(bot.session)) return alreadyRunning
  if (!d.tmuxAvailable()) throw new Error('tmux is not installed')
  const services = await botServices(name, deps)
  assertSure(name, services)
  if (await d.hasSession(bot.session)) {
    if (onlyStopped) return alreadyRunning
    await ours(bot, deps, d)
    // Asleep (idle-sleep.ts): its session is there, waiting; Start wakes it.
    if (sleepStateOf(bot.dir) !== 'awake') return { ok: true, did: await wakeBot(name, deps) }
    const did = [`${name} was already running.`]
    // After a Stop and a `run`, nothing supervises it. Loading its service adopts the session.
    if (services.length === 1 && !services[0]!.loaded && (await d.exec(loadCommand(services[0]!, d))).code === 0) did.push(`Its service '${services[0]!.id}' was not loaded; it is again.`)
    return { ok: true, did }
  }
  if (services.length > 1 && !services[0]!.loaded) throw new Error(`several services launch ${name} (${services.map(s => s.file).join(', ')}). Keep one of them.`)
  if (!existsSync(bot.dir)) {
    throw new Error(`its folder does not exist: ${bot.dir}` + (bot.raw.BOT_REPO ? `. Clone it with: seeyourai agent run ${name}` : ''))
  }
  const ctx = await resolveBotContext({
    selfHarnessDir: bot.raw.SEEYOURAI_DIR ? expandTilde(bot.raw.SEEYOURAI_DIR) : deps.harnessDir,
    botEnvPath: bot.envPath,
    botNameOverride: name,
    env: { ...(deps.env ?? process.env), SEEYOURAI_HOME: deps.seeyouraiHome },
  })
  assertProviderLaunchable(ctx)
  const service = services[0]
  const missing = await missingProgram(bot.botCmd, bot.raw.EXTRA_PATH, deps.ready, { dir: bot.dir, service: Boolean(service) })
  if (missing) throw new Error(missingProgramSays(missing))

  const did: string[] = []
  if (service) {
    const cmd = loadCommand(service, d)
    const r = await d.exec(cmd)
    const failed = r.code === 0 ? null : `${cmd.join(' ')}${r.stderr ? `: ${r.stderr}` : ` (exit ${r.code})`}`
    if (!failed) {
      did.push(`Started its ${service.manager} service '${service.id}'.`)
      for (let i = 0; i < 60; i++) {
        if (await d.hasSession(bot.session)) return { ok: true, did }
        await d.sleep(250)
      }
      did.push('The service did not start a session within 15 seconds, so it was started directly.')
    } else {
      did.push(`Its service could not be started (${failed}), so it was started directly and nothing supervises it.`)
    }
  }
  // The first session makes the tmux server, and every bot in it has that server's
  // rights. Made from SSH on macOS, that is without the login keychain.
  let sshNote: string | null = null
  if (d.platform === 'darwin' && overSsh(deps.env ?? process.env) && !(await d.tmuxServer())) {
    if (viaDaemon && deps.askDaemon) return { ok: false, did }
    sshNote = `It was started from an SSH session, where macOS keeps the login keychain shut, so it may come up signed out. If it does: seeyourai agent stop ${name}, then start it from the dashboard or at the machine.`
  }
  // Right after the last session ended the tmux server is exiting, and a session
  // asked for at that moment can fail.
  for (let i = 0; i < 5; i++) {
    if (i) await d.sleep(500)
    if (await startDetached(ctx, deps.watchdogCommand ?? watchdogCommandFor(deps.harnessDir), d.newSession)) {
      if (!service) did.push(`Started session '${bot.session}'.`)
      if (sshNote) did.push(sshNote)
      return { ok: true, did }
    }
    if (await d.hasSession(bot.session)) return onlyStopped ? { ...alreadyRunning, did } : { ok: true, did }
  }
  throw new Error(`tmux could not start a session called '${bot.session}'`)
}

/** Starts the service: loads it when it is not. */
const loadCommand = (s: BotService, d: Filled): string[] =>
  s.manager === 'systemd' ? ['systemctl', '--user', 'start', s.id]
    : s.loaded ? ['launchctl', 'kickstart', `gui/${d.uid}/${s.id}`]
      : ['launchctl', 'bootstrap', `gui/${d.uid}`, s.file]

/** A bot that was just made: its service when asked for, and its first start. */
export async function bringUp(name: string, service: boolean | undefined, deps: LifecycleDeps & { watchdogCommand?: string[] }, o: { notNow?: string } = {}): Promise<{ did: string[]; notStarted?: string }> {
  const did: string[] = []
  const why = (e: unknown) => (e instanceof Error ? e.message : String(e))
  if (service) {
    try {
      did.push(`Wrote ${await addService(name, deps)}: it starts at login, and again when it ends.`)
    } catch (e) {
      did.push(`It does not start at login: ${why(e)}.`)
    }
  }
  // Held back on purpose (Claude is not signed in): the service waits for the next login or start.
  if (o.notNow) return { did, notStarted: o.notNow }
  try {
    return { did: [...did, ...(await startBot(name, deps)).did] }
  } catch (e) {
    return { did, notStarted: why(e) }
  }
}

// --- wake --------------------------------------------------------------------

/** Wake an agent that sleeps when idle (commands/idle-sleep.ts): its watchdog launches it within seconds. */
export async function wakeBot(name: string, deps: LifecycleDeps): Promise<string[]> {
  const d = fill(deps)
  const bot = await mustBe(name, deps)
  if (!(await d.hasSession(bot.session))) return [`${name} is not running, so there is nothing to wake. Start it instead.`]
  const state = sleepStateOf(bot.dir)
  if (state === 'awake') return [`${name} is awake.`]
  if (state === 'waking') return [`${name} is waking up.`]
  requestWake(bot.dir, 'woken by its owner')
  return [`${name} was asleep; it is waking up and answers in a few seconds.`]
}

/** What a hand sleep records as its reason (sleep record `why`, the watchdog log). */
export const SLEPT_BY_HAND = 'put to sleep by hand'
/** What a sleep the agent asked for itself records. */
export const SLEPT_BY_ITSELF = 'went to sleep when asked'

/**
 * Put a running agent to sleep now, as the idle timer would, without SLEEP_AFTER_MINUTES. It writes the same
 * `sleeping` record the tick does; the watchdog stops it (after the same busy check) and wakes it on a web
 * message, mail or schedule. Refused with sleepRefusal's reason for the Telegram plugin; allowed with Remote Control (the result says the Claude app can't reach it while asleep).
 */
export async function sleepBot(name: string, deps: LifecycleDeps, o: { now?: number; watcher?: (dir: string) => boolean; afterTurn?: boolean } = {}): Promise<string[]> {
  const d = fill(deps)
  const bot = await mustBe(name, deps)
  const harness = harnessOf(bot.raw).harness
  const refusal = sleepRefusal(bot.botCmd, harness.kind, { explicit: true })
  if (refusal) throw new SleepRefusedError(refusal)
  if (!(await d.hasSession(bot.session))) return [`${name} is not running, so there is nothing to put to sleep. Start it first.`]
  const state = sleepStateOf(bot.dir)
  if (state === 'asleep' || state === 'sleeping') return [`${name} is already asleep.`]
  if (state === 'waking') return [`${name} is waking up; try again in a few seconds.`]
  if (!(o.watcher ?? sleepWatcherAlive)(bot.dir)) throw new Error(`${name}'s watchdog runs older code that cannot put it to sleep: restart it first`)
  const now = o.now ?? Date.now()
  const rc = sleepNote(bot.botCmd)
  const warn = rc ? ` ${rc}.` : ''
  clearWakeRequest(bot.dir)
  if (o.afterTurn) {
    // The agent asked for it from inside its own turn: the watchdog stops it once the turn is over, so its reply goes out.
    writeSleepState(bot.dir, { state: 'sleeping', at: now, activeUntil: now, why: SLEPT_BY_ITSELF, afterTurn: true })
    return [`${name} will go to sleep when this turn ends. A web chat message, mail or a schedule wakes it.${warn}`]
  }
  writeSleepState(bot.dir, { state: 'sleeping', at: now, activeUntil: now, why: SLEPT_BY_HAND })
  return [`${name} is going to sleep (${SLEPT_BY_HAND}). A web chat message, mail or a schedule wakes it; Stop would keep it off. If it is in the middle of work, it stays awake: try again when it is done.${warn}`]
}

// --- stop --------------------------------------------------------------------

export async function stopBot(name: string, deps: LifecycleDeps): Promise<LifecycleResult> {
  await mustBe(name, deps)
  return withBotLock(deps.seeyouraiHome, name, 'stop', async () => ({ ok: true, did: (await stop(name, deps)).did }))
}

async function stop(name: string, deps: LifecycleDeps): Promise<LifecycleResult & { services: BotService[] }> {
  const d = fill(deps)
  const bot = await mustBe(name, deps)
  if ((await d.currentSession()) === bot.session) throw new Error(`this is running inside ${name}'s own session; stop it from somewhere else`)
  const did: string[] = []
  const services = await botServices(name, deps)
  assertSure(name, services)
  if (await d.hasSession(bot.session)) await ours(bot, deps, d)
  // All of them: one left loaded would start it again.
  for (const s of await unload(services, d)) {
    did.push(`Unloaded its ${s.manager} service '${s.id}', so nothing starts it again now.`)
  }
  if (await d.hasSession(bot.session)) {
    await d.killSession(bot.session)
    for (let i = 0; i < 20 && (await d.hasSession(bot.session)); i++) await d.sleep(100)
    if (await d.hasSession(bot.session)) throw new Error(`its session '${bot.session}' is still running`)
    did.push(`Ended its session '${bot.session}' (the agent and its watchdog).`)
  } else did.push('It had no session running.')
  // Stopped is not asleep: nothing is left waiting to wake it.
  writeSleepState(bot.dir, { state: 'awake', at: Date.now() })
  clearWakeRequest(bot.dir)
  for (const s of services) did.push(staysSays(s.file))
  return { ok: true, did, services }
}

// --- disable / enable --------------------------------------------------------

/** Stops it as `agent stop` does, then writes AGENT_DISABLED=1 into its declaration. Idempotent. */
export async function disableBot(name: string, deps: LifecycleDeps): Promise<LifecycleResult> {
  const first = await mustBe(name, deps)
  const elsewhere = managedElsewhere(first)
  if (elsewhere) throw new Error(elsewhere)
  return withBotLock(deps.seeyouraiHome, name, 'stop', async () => {
    const d = fill(deps)
    const bot = await mustBe(name, deps)
    const did: string[] = []
    const services = await botServices(name, deps)
    // Stopped first: when it cannot be stopped (this is its own session) nothing is changed.
    if ((await d.hasSession(bot.session)) || services.some(s => s.loaded)) {
      const stopped = await stop(name, deps)
      did.push(...stopped.did.filter(l => !stopped.services.some(s => l === staysSays(s.file))))
    }
    if (isDisabled(bot.raw)) return { ok: true, did: [`${name} is already disabled.`, ...did] }
    await configSet(deps.botsDir ?? botsDirOf(deps.seeyouraiHome), name, DISABLED_KEY, '1')
    did.push(`${name} is disabled: its settings, folder and history stay, and nothing starts it (not a message, mail or schedule either). Turn it on with: seeyourai agent enable ${name}`)
    return { ok: true, did }
  })
}

/** Takes AGENT_DISABLED out of its declaration. Starts it only with `start`. Idempotent. */
export async function enableBot(name: string, deps: StartDeps, o: { start?: boolean } = {}): Promise<LifecycleResult> {
  const first = await mustBe(name, deps)
  const elsewhere = managedElsewhere(first)
  if (elsewhere) throw new Error(elsewhere)
  const did: string[] = []
  await withBotLock(deps.seeyouraiHome, name, 'start', async () => {
    const bot = await mustBe(name, deps)
    if (!isDisabled(bot.raw)) { did.push(`${name} is not disabled.`); return }
    await configUnset(deps.botsDir ?? botsDirOf(deps.seeyouraiHome), name, DISABLED_KEY)
    did.push(`${name} is enabled again, with its settings as they were.`)
  })
  if (o.start) did.push(...(await startBot(name, deps)).did)
  else if (!(await fill(deps).hasSession(first.session))) did.push(`It is not running. Start it with: seeyourai agent start ${name}`)
  return { ok: true, did }
}

const staysSays = (file: string) => `${file} stays, so it starts again at your next login. To prevent that, delete the file.`

/** Longer than launchd or systemd takes to start something again. */
export const STAYS_MS = 12_000

/** Whether a stopped bot is still stopped: something that was not found may start it again. */
export async function stayedStopped(name: string, deps: LifecycleDeps, ms = STAYS_MS): Promise<boolean> {
  const d = fill(deps)
  const bot = await mustBe(name, deps)
  for (let waited = 0; waited < ms; waited += 500) {
    await d.sleep(500)
    if (await d.hasSession(bot.session)) return false
  }
  return true
}

// --- remove ------------------------------------------------------------------

export interface RemoveResult extends LifecycleResult {
  dir: string
}

/** The declaration and the shortcut. Shared by `seeyourai bot remove` and the dashboard.
 *  `bindir` is where a shortcut is looked for that no one noted down. */
export async function removeDeclaration(botsDir: string, name: string, bindir: string | null): Promise<{ envPath: string; alias: string | null }> {
  const envPath = await removeBot(botsDir, name)
  const home = dirname(botsDir)
  await retireBotId(home, name) // this ID is never given to a new bot
  const noted = await notedShortcut(home, name)
  const at = noted ? dirname(noted) : bindir
  const alias = at ? await removeAlias(at, name) : null
  await forgetShortcut(home, name)
  if (!name.includes('/')) rmSync(schedulerDir(home, name), { recursive: true, force: true }) // its schedule runs are none of a later bot of that name
  if (!name.includes('/')) rmSync(billingDir(home, name), { recursive: true, force: true }) // its API key file: not for a later agent of that name
  return { envPath, alias }
}

/** Unloads what launches a bot that is being removed, and puts the files away: left
 *  alone they would launch nothing, over and over. Its session is not touched. */
export async function retireServices(name: string, deps: LifecycleDeps): Promise<string[]> {
  const d = fill(deps)
  const services = await botServices(name, deps)
  assertSure(name, services)
  await unload(services, d)
  const did: string[] = []
  for (const s of services) did.push(await retireService(name, s, deps))
  return did
}

/** Changes what starts at login without starting or ending the agent's session. */
export async function setBotService(name: string, enabled: boolean, deps: LifecycleDeps): Promise<{ enabled: boolean; did: string[] }> {
  return withBotLock(deps.seeyouraiHome, name, 'service', async () => {
    const bot = await mustBe(name, deps)
    const elsewhere = managedElsewhere(bot)
    if (elsewhere) throw new Error(elsewhere)
    if (!enabled) return { enabled, did: await retireServices(name, deps) }
    const services = await botServices(name, deps)
    assertSure(name, services)
    if (services.length) return { enabled, did: [] }
    const file = await addService(name, deps)
    return { enabled, did: [`Wrote ${file}: it starts at login.`] }
  })
}

/** Stops it, and puts away what would start it again. Run under the bot's lock. */
async function stopRetired(name: string, deps: LifecycleDeps): Promise<string[]> {
  const stopped = await stop(name, deps)
  const did = stopped.did.filter(l => !stopped.services.some(s => l === staysSays(s.file)))
  did.push(...(await retireServices(name, deps)))
  return did
}

/** Stop a bot and put its services away, as `seeyourai uninstall` does: nothing is left to
 *  start it again. Its declaration and its folder stay. */
export async function stopAndRetire(name: string, deps: LifecycleDeps): Promise<LifecycleResult> {
  await mustBe(name, deps)
  return withBotLock(deps.seeyouraiHome, name, 'stop', async () => ({ ok: true, did: await stopRetired(name, deps) }))
}

/** Stop a bot, then remove its declaration. Its folder is never touched. */
export async function stopAndRemove(name: string, deps: LifecycleDeps & { bindir: string | null }): Promise<RemoveResult> {
  const bot = await mustBe(name, deps)
  return withBotLock(deps.seeyouraiHome, name, 'remove', async () => {
    const did = await stopRetired(name, deps)
    const { envPath, alias } = await removeDeclaration(botsDirOf(deps.seeyouraiHome), name, deps.bindir)
    did.push(`Removed ${envPath}.`)
    if (alias) did.push(`Removed the '${name}' command (${alias}).`)
    did.push(`Its folder stays: ${bot.dir}`)
    return { ok: true, did, dir: bot.dir }
  })
}

/** Why this bot is not managed here, or null. */
export function managedElsewhere(bot: DeclaredBot): string | null {
  return bot.provisioned ? `${bot.name} was made by an app through provisioning. It is managed there, or with: seeyourai provision remove --bot ${bot.name}` : null
}

async function mustBe(name: string, deps: LifecycleDeps): Promise<DeclaredBot> {
  const bot = await declaredBot(deps.seeyouraiHome, name, deps.botsDir)
  if (!bot) throw new Error(`no such agent: ${name}`)
  return bot
}
