// The dashboard daemon as a service: start, stop and restart it through launchd or systemd
// (daemonServiceAction), or as a background process where it has no service (daemonAction
// decides, daemon-background.ts runs it), the self-heal every `seeyourai` command runs
// (ensureDaemonRunning), and what `seeyourai dashboard` checks before it serves in the
// foreground. The server itself is daemon.ts.

import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { otherDaemon, type DaemonOwner } from '../lib/access/daemon-proof.ts'
import { assertDaemonOurs, DAEMON_LABEL, DAEMON_UNIT, DEFAULT_PORT, daemonUnit, daemonUnitPath, type DaemonUnit } from '../lib/system/daemon-unit.ts'
import { execCapture } from '../lib/system/proc.ts'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { compiledBinary } from '../lib/core/assets.ts'
import { xmlEscape } from '../lib/core/xml.ts'
import { assertUnitKeepsTmux, NO_USER_SYSTEMD, userServicesUp } from '../lib/system/service-manager.ts'
import { DEFAULT_APP_API_PORT } from './app-api.ts'
import { tickIsRunning } from './ops-alert.ts'
import { backgroundDeps, startBackground, stopBackground, type BackgroundDeps } from './daemon-background.ts'

type Exec = (cmd: string[]) => Promise<{ code: number; stdout: string; stderr: string }>

export interface DaemonInstallOpts {
  harnessDir: string
  seeyouraiHome: string
  port: number
  platform?: NodeJS.Platform
  home?: string
  env?: NodeJS.ProcessEnv
  exec?: Exec
}

function installEnv(o: DaemonInstallOpts): NodeJS.ProcessEnv {
  // Keep the test backstop in daemonUnit unless the caller supplied an isolated OS home.
  return { ...o.env ?? process.env, SEEYOURAI_HOME: o.seeyouraiHome }
}

function installUnit(o: DaemonInstallOpts): DaemonUnit {
  if (process.env.SEEYOURAI_TEST_SANDBOX === '1' && (!o.home || !o.exec)) return daemonUnit()
  return daemonUnit({ platform: o.platform, home: o.home, env: installEnv(o) })
}

export async function daemonServiceInstalled(o: DaemonInstallOpts): Promise<boolean> {
  const unit = installUnit(o)
  if (unit.whose !== 'ours' || !unit.file) return false
  if ((o.platform ?? process.platform) === 'darwin') return true
  const r = await (o.exec ?? execCapture)(['systemctl', '--user', 'is-enabled', DAEMON_UNIT])
  return r.stdout.trim() === 'enabled'
}

/** Installs for future logins. The CLI can then start it through daemonAction. */
export async function installDaemonService(o: DaemonInstallOpts, { fromWeb = false } = {}): Promise<void> {
  const unit = installUnit(o)
  assertDaemonOurs(unit)
  const installed = join(o.seeyouraiHome, 'bin', 'seeyourai')
  const launcher = existsSync(installed) ? installed : compiledBinary()
  if (fromWeb && !launcher) throw new Error('Run the installed seeyourai to install the dashboard service.')
  const platform = o.platform ?? process.platform
  if (!(await userServicesUp({ platform, exec: o.exec }))) throw new Error(NO_USER_SYSTEMD)
  const env = installEnv(o)
  const file = daemonUnitPath(platform, env, o.home)!
  const exec = o.exec ?? execCapture
  let created = false
  if (!unit.file) {
    const mac = platform === 'darwin'
    const command = launcher ?? join(o.harnessDir, 'bin', 'seeyourai')
    const vars = Object.entries({ SEEYOURAI_HOME: o.seeyouraiHome, SEEYOURAI_PORT: String(o.port),
      SEEYOURAI_APP_PORT: env.SEEYOURAI_APP_PORT, SEEYOURAI_TLS_PORT: env.SEEYOURAI_TLS_PORT, SEEYOURAI_WORKER_PORT: env.SEEYOURAI_WORKER_PORT,
      ...(!fromWeb ? {
        SEEYOURAI_TRUST_LOOPBACK: env.SEEYOURAI_TRUST_LOOPBACK, SEEYOURAI_LOGIN_ONLY_CIDRS: env.SEEYOURAI_LOGIN_ONLY_CIDRS,
        SEEYOURAI_TRUSTED_CIDRS: env.SEEYOURAI_TRUSTED_CIDRS, SEEYOURAI_ALLOW_ANY_PEER: env.SEEYOURAI_ALLOW_ANY_PEER,
      } : {}),
    }).filter((entry): entry is [string, string] => entry[1] !== undefined)
    const template = join(o.harnessDir, 'src/templates/services', mac ? 'macos/ai.seeyour.daemon.plist.example' : 'linux/seeyourai-daemon.service.example')
    const source = await readFile(template, 'utf8')
    const quote = (value: string) => `"${value.replace(/[\\"]/g, '\\$&').replaceAll('%', '%%').replaceAll('\n', '\\n')}"`
    const text = mac
      ? source.replace('exec "$HOME/.seeyourai/bin/seeyourai"', () => `exec ${xmlEscape(`'${command.replaceAll("'", "'\\''")}'`)}`)
        .replace('    <key>PATH</key>', () => vars.map(([key, value]) => `    <key>${key}</key><string>${xmlEscape(value)}</string>\n`).join('') + '    <key>PATH</key>')
      : source.replace('ExecStart=%h/.seeyourai/bin/seeyourai', () => vars.map(([key, value]) => `Environment=${quote(`${key}=${value}`)}\n`).join('') + `ExecStart=${quote(command.replaceAll('$', '$$$$'))}`)
    if (/[\x00-\x1f\x7f]/.test(command)) throw new Error('the dashboard launcher path has control characters')
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, text, { mode: 0o600, flag: 'wx' })
    created = true
  }
  const commands = platform === 'darwin'
    ? [['launchctl', 'enable', `gui/${process.getuid!()}/${DAEMON_LABEL}`]]
    : [['systemctl', '--user', 'daemon-reload'], ['systemctl', '--user', 'enable', DAEMON_UNIT]]
  try {
    for (const cmd of commands) {
      const r = await exec(cmd)
      if (r.code !== 0) throw new Error(`${cmd.join(' ')} failed${r.stderr ? `: ${r.stderr}` : ''}`)
    }
  } catch (e) {
    if (created) await rm(file, { force: true })
    throw e
  }
}

/** The sessions of bots started from the dashboard are its children. */
async function assertDaemonStoppable(o: { exec?: Exec; platform?: NodeJS.Platform } = {}): Promise<void> {
  if ((o.platform ?? process.platform) === 'linux') await assertUnitKeepsTmux(DAEMON_UNIT, { exec: o.exec })
}

// Control the supervised daemon through the OS service manager. Restarting it
// does not touch any bot.
//
// `bootstrapIfUnloaded` is only for an explicit `daemon start`: on macOS `daemon
// stop` is a `bootout`, so a later `kickstart` fails. The self-heal path
// (ensureDaemonRunning) must never pass it.
export type DaemonAction = 'start' | 'stop' | 'restart'
export async function daemonServiceAction(
  action: DaemonAction,
  opts: { bootstrapIfUnloaded?: boolean; exec?: Exec; unitPath?: string | null; unitExists?: (p: string) => boolean; platform?: NodeJS.Platform; unit?: DaemonUnit } = {},
): Promise<string> {
  const exec = opts.exec ?? execCapture
  const its = opts.unit ?? daemonUnit({ platform: opts.platform })
  assertDaemonOurs(its)
  const platform = opts.platform ?? process.platform
  // The label may be loaded all the same, from a home directory that is not this one.
  if (platform === 'darwin' && its.file === null) throw new Error('the dashboard is not installed as a service here (./install.sh --with-daemon)')
  if (platform === 'darwin') {
    const domain = `gui/${process.getuid!()}`
    const target = `${domain}/${DAEMON_LABEL}`
    const cmd =
      action === 'restart' ? ['launchctl', 'kickstart', '-k', target]
      : action === 'stop' ? ['launchctl', 'bootout', target]
      : ['launchctl', 'kickstart', target]
    const r = await exec(cmd)
    if (r.code !== 0) {
      const unit = opts.unitPath !== undefined ? opts.unitPath : daemonUnitPath()
      const installed = unit !== null && (opts.unitExists ?? existsSync)(unit)
      if (action === 'start' && opts.bootstrapIfUnloaded && installed) {
        const b = await exec(['launchctl', 'bootstrap', domain, unit!])
        if (b.code === 0) return `daemon start → ${DAEMON_LABEL} (launchd; re-loaded ${unit})`
        throw new Error(`launchctl bootstrap ${domain} ${unit} failed${b.stderr ? `: ${b.stderr}` : ''}`)
      }
      throw new Error(
        `${cmd.join(' ')} failed${r.stderr ? `: ${r.stderr}` : ''} — ` +
          (installed
            ? `${unit} is installed but the job is not loaded (launchctl bootstrap ${domain} ${unit})`
            : 'is the daemon installed? (./install.sh --with-daemon)'),
      )
    }
    return `daemon ${action} → ${DAEMON_LABEL} (launchd)`
  }
  if (platform === 'linux') {
    if (action !== 'start') await assertDaemonStoppable({ exec, platform })
    const r = await exec(['systemctl', '--user', action, DAEMON_UNIT])
    if (r.code !== 0) {
      throw new Error(`systemctl --user ${action} ${DAEMON_UNIT} failed${r.stderr ? `: ${r.stderr}` : ''}`)
    }
    return `daemon ${action} → ${DAEMON_UNIT} (systemd --user)`
  }
  throw new Error(`unsupported OS: ${platform} — control the daemon manually`)
}

export async function daemonRunning(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://localhost:${port}/healthz`, { signal: AbortSignal.timeout(700) })
    if (!res.ok) return false
    const j = (await res.json()) as { service?: string }
    return j.service === 'seeyourai'
  } catch {
    return false
  }
}

// Self-heal, called from every `seeyourai` invocation. Never throws.
//
// The detached fallback spawn is only for hosts with no supervised unit. With a
// unit installed the supervisor owns the daemon: a stray spawned during an
// operator's bootout/bootstrap would hold the port, and it inherits the caller's
// environment instead of the plist's, so it could serve with a looser access posture.
//
// An unloaded but installed job is the operator's decision (mid-edit, or a
// deliberate `daemon stop`), so we do not bootstrap it, only say so once on stderr.
export type EnsureDaemonOutcome =
  | 'running' // healthz answered; nothing to do
  | 'started' // the service manager accepted a start (kickstart / systemctl start)
  | 'left-to-supervisor' // unit installed but start failed — deliberately NO spawn
  | 'spawned-detached' // no unit installed — unsupervised fallback spawn
  | 'spawn-failed'

export interface EnsureDaemonDeps {
  running: (port: number) => Promise<boolean>
  serviceStart: () => Promise<unknown>
  unitPath: () => string | null
  exists: (path: string) => boolean
  unit: () => DaemonUnit
  /** Can the service manager be asked at all (userServicesUp)? */
  servicesUp: () => Promise<boolean>
  /** Starts the background dashboard (daemon-background.ts) without waiting for it. */
  spawnDetached: () => Promise<unknown>
  warn: (line: string) => void
}

function defaultEnsureDeps(opts: { port: number; selfRun: string[]; home?: string }): EnsureDaemonDeps {
  const home = opts.home ?? expandTilde(process.env.SEEYOURAI_HOME || defaultHarnessHome())
  return {
    running: daemonRunning,
    serviceStart: () => daemonServiceAction('start'),
    unitPath: () => daemonUnitPath(),
    exists: existsSync,
    unit: () => daemonUnit(),
    servicesUp: () => userServicesUp(),
    spawnDetached: () => startBackground({ home, selfRun: opts.selfRun, port: opts.port, wait: false }, backgroundDeps(opts.port, home)),
    warn: line => process.stderr.write(line + '\n'),
  }
}

/** Does something listen on 127.0.0.1:`port`? A doubt (no answer in time) counts as yes. */
export async function portHeld(port: number, timeoutMs = 700): Promise<boolean> {
  return new Promise<boolean>(resolve => {
    const done = (held: boolean) => {
      clearTimeout(timer)
      resolve(held)
    }
    const timer = setTimeout(() => done(true), timeoutMs)
    Bun.connect({
      hostname: '127.0.0.1',
      port,
      socket: { open: s => { s.end(); done(true) }, data: () => {}, error: () => done(true), connectError: () => done(false) },
    }).catch(() => done(false))
  })
}

/**
 * What `seeyourai dashboard` (in the foreground) does about the app API. Asked for, by
 * SEEYOURAI_APP_PORT: as asked (undefined). On a port that is not the default, which is a
 * dashboard beside the usual one: off. On the default one, off when another daemon has the
 * app port already, which it would otherwise try to take.
 */
export async function foregroundAppApi(o: { port: number; env: Record<string, string | undefined>; held?: (port: number) => Promise<boolean> }): Promise<{ appApiPort?: null; note?: string }> {
  if ((o.env.SEEYOURAI_APP_PORT ?? '').trim()) return {}
  if (o.port !== DEFAULT_PORT) return { appApiPort: null, note: `the app API is off on a dashboard on port ${o.port}; SEEYOURAI_APP_PORT=N turns it on` }
  if (await (o.held ?? portHeld)(DEFAULT_APP_API_PORT)) return { appApiPort: null, note: `the app API is off: port ${DEFAULT_APP_API_PORT} is taken (another dashboard?); SEEYOURAI_APP_PORT=N gives it another` }
  return {}
}

/**
 * Why `seeyourai dashboard` will not run on `port`: the port is another home's service's,
 * answering or not, or this home's, not answering. null = it may (this home's, `answering`, is
 * left to say it is already running). Starting the service is left to the person.
 */
export function foregroundRefusal(unit: DaemonUnit, port: number, portGiven: boolean, answering = false, servicesUp = true): string | null {
  if (unit.file === null || !(unit.port === port || (unit.port === null && !portGiven))) return null
  if (unit.whose !== 'ours') return `port ${port} is another harness home's. ${unit.why} Give another one: seeyourai dashboard --port N`
  // Nothing can run that service here (no systemd --user), so its port is free to use.
  if (answering || !servicesUp) return null
  return `port ${port} is this home's dashboard service (${unit.file}), which is not running. Start it: seeyourai daemon start. Or run one here on another port: seeyourai dashboard --port N`
}

/**
 * What `seeyourai dashboard` says when a dashboard already answers on its port: plainly, that
 * it is running and how to stop it. Another account's or home's is an error: this one cannot
 * run there.
 */
export function alreadyAnswering(port: number, owner: DaemonOwner): { text: string; error: boolean } {
  if (owner === 'other') return { text: otherDaemon(port), error: true }
  return { text: `seeyourai: the dashboard is already running at http://localhost:${port}. Stop it with: seeyourai daemon stop`, error: false }
}

export async function ensureDaemonRunning(
  opts: { port: number; selfRun: string[]; home?: string },
  deps: Partial<EnsureDaemonDeps> = {},
): Promise<EnsureDaemonOutcome> {
  const d = { ...defaultEnsureDeps(opts), ...deps }
  if (await d.running(opts.port)) return 'running'
  try {
    await d.serviceStart()
    return 'started'
  } catch {
    // fall through — decide below whether a supervisor owns the daemon
  }
  let unit: string | null = null
  try {
    unit = d.unitPath()
    if (unit !== null && !d.exists(unit)) unit = null
  } catch {
    unit = null
  }
  const its = d.unit()
  // Another home's dashboard may be down for a moment: its port is never taken, and one
  // whose port cannot be told might be on ours.
  if (its.whose !== 'ours' && its.file !== null && (its.port === null || its.port === opts.port)) {
    const how = its.port === null ? 'Its port cannot be told either; set SEEYOURAI_PORT in that file.' : `Its port is ${opts.port}; set SEEYOURAI_PORT to another one for this home.`
    d.warn(`seeyourai: no dashboard was started. ${its.why} ${how}`)
    return 'left-to-supervisor'
  }
  // A service file nothing can run (no systemd --user here) supervises nothing: the
  // background process is how the dashboard runs, as when there is no file.
  if (unit !== null && its.whose === 'ours' && (await d.servicesUp().catch(() => true))) {
    d.warn(
      `seeyourai: daemon not answering on port ${opts.port} and its supervised unit is not running ` +
        `(${unit} is installed but not loaded/started). Not spawning an unsupervised daemon — ` +
        `load the unit, or run \`seeyourai daemon start\`.`,
    )
    return 'left-to-supervisor'
  }
  try {
    await d.spawnDetached()
    return 'spawned-detached'
  } catch {
    return 'spawn-failed' // best-effort only
  }
}

/**
 * How this home's dashboard runs here: by the service manager when its service is installed
 * and the manager can be asked, otherwise as a background process (`why` says which). Another
 * home's service is left to daemonServiceAction, which refuses it; a home with no service
 * file at all (a custom SEEYOURAI_HOME, say) runs in the background like any other.
 */
export type DaemonHow = { how: 'service' } | { how: 'background'; why: string }

export async function daemonHow(o: { unit?: DaemonUnit; servicesUp?: () => Promise<boolean> } = {}): Promise<DaemonHow> {
  const unit = o.unit ?? daemonUnit()
  if (unit.file !== null && unit.whose !== 'ours') return { how: 'service' }
  if (!(await (o.servicesUp ?? (() => userServicesUp()))())) return { how: 'background', why: NO_USER_SYSTEMD }
  if (unit.file === null) return { how: 'background', why: 'The dashboard is not installed as a service here.' }
  return { how: 'service' }
}

/** What `seeyourai daemon start|stop|restart` does: through the service, or the background process. */
export interface DaemonActionDeps {
  how: () => Promise<DaemonHow>
  service: (action: DaemonAction) => Promise<string>
  background: BackgroundDeps
  home: string
  selfRun: string[]
  port: number
  /** Is the every-minute tick running here? Defaults to reading when it last ran. */
  tickRunning?: () => boolean
}

export async function daemonAction(action: DaemonAction, d: DaemonActionDeps): Promise<string> {
  const how = await d.how()
  const url = `http://localhost:${d.port}`
  if (how.how === 'service') {
    // A background one from before the service was installed holds the port: it goes first.
    const stray = action === 'stop' ? null : await stopBackground(d.home, d.background).catch(() => null)
    const said = await d.service(action)
    return stray === null ? said : `${said}\n  (stopped the background dashboard, pid ${stray}, that held the port)`
  }
  const tickOn = (d.tickRunning ?? (() => tickIsRunning(d.home)))()
  const tick = tickOn
    ? 'The every-minute tick starts it again if it stops, and after a reboot.'
    : 'The every-minute tick is not running, so nothing starts it again if it stops or after a reboot. Install it with install.sh, or: seeyourai install-cron'
  if (action === 'stop') {
    const pid = await stopBackground(d.home, d.background)
    if (pid !== null) return `daemon stop → stopped the background dashboard (pid ${pid}). ${tickOn ? 'The tick starts it again within a minute unless it is removed.' : 'The tick is not running, so it stays stopped until you start it.'}`
    if (await d.background.running()) throw new Error(`a dashboard answers on port ${d.port}, but this did not start it, so it was left alone. Stop it by its pid: lsof -nP -iTCP:${d.port} -sTCP:LISTEN`)
    return 'daemon: not running; nothing to stop'
  }
  if (action === 'restart') await stopBackground(d.home, d.background)
  else if (await d.background.running()) return `daemon: already running at ${url}`
  const r = await startBackground({ home: d.home, selfRun: d.selfRun, port: d.port, wait: true }, d.background)
  if (r.state === 'started') return `daemon ${action} → a background process (pid ${r.pid}) at ${url}\n  ${how.why} ${tick}`
  if (r.state === 'running') return `daemon: already running at ${url}`
  return `daemon: already starting${r.pid === null ? '' : ` (pid ${r.pid})`}: another seeyourai command, or the tick, is starting it. It answers at ${url} in a moment (seeyourai daemon status).`
}

// Who holds the daemon port, so a supervised instance that finds a daemon already
// answering can name the rival. Best-effort; null if lsof/ps cannot say.
export async function describePortHolder(port: number, exec: Exec = execCapture): Promise<string | null> {
  const l = await exec(['lsof', '-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'])
  const pids = l.code === 0 ? [...new Set(l.stdout.split(/\s+/).filter(Boolean))] : []
  if (pids.length === 0) return null
  const parts: string[] = []
  for (const pid of pids) {
    const p = await exec(['ps', '-o', 'pid=,ppid=,lstart=,command=', '-p', pid])
    parts.push(p.code === 0 && p.stdout ? p.stdout.replace(/\s+/g, ' ').trim() : `pid ${pid}`)
  }
  return parts.join(' | ')
}
