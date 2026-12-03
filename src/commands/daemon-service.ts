// The dashboard daemon as a service: start, stop and restart it through launchd or systemd
// (daemonServiceAction), the self-heal every `seeyourai` command runs (ensureDaemonRunning),
// and what `seeyourai dashboard` checks before it serves in the foreground. The server itself
// is daemon.ts.

import { existsSync } from 'node:fs'
import { assertDaemonOurs, DAEMON_LABEL, DAEMON_UNIT, DEFAULT_PORT, daemonUnit, daemonUnitPath, type DaemonUnit } from '../lib/system/daemon-unit.ts'
import { execCapture } from '../lib/system/proc.ts'
import { assertUnitKeepsTmux } from '../lib/system/service-manager.ts'
import { DEFAULT_APP_API_PORT } from './app-api.ts'

type Exec = (cmd: string[]) => Promise<{ code: number; stdout: string; stderr: string }>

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
  spawnDetached: (cmd: string[]) => void
  warn: (line: string) => void
}

const defaultEnsureDeps: EnsureDaemonDeps = {
  running: daemonRunning,
  serviceStart: () => daemonServiceAction('start'),
  unitPath: () => daemonUnitPath(),
  exists: existsSync,
  unit: () => daemonUnit(),
  spawnDetached: cmd => {
    Bun.spawn({ cmd, stdout: 'ignore', stderr: 'ignore', stdin: 'ignore' }).unref()
  },
  warn: line => process.stderr.write(line + '\n'),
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
export function foregroundRefusal(unit: DaemonUnit, port: number, portGiven: boolean, answering = false): string | null {
  if (unit.file === null || !(unit.port === port || (unit.port === null && !portGiven))) return null
  if (unit.whose !== 'ours') return `port ${port} is another harness home's. ${unit.why} Give another one: seeyourai dashboard --port N`
  if (answering) return null
  return `port ${port} is this home's dashboard service (${unit.file}), which is not running. Start it: seeyourai daemon start. Or run one here on another port: seeyourai dashboard --port N`
}

export async function ensureDaemonRunning(
  opts: { port: number; selfRun: string[] },
  deps: Partial<EnsureDaemonDeps> = {},
): Promise<EnsureDaemonOutcome> {
  const d = { ...defaultEnsureDeps, ...deps }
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
  if (unit !== null && its.whose === 'ours') {
    d.warn(
      `seeyourai: daemon not answering on port ${opts.port} and its supervised unit is not running ` +
        `(${unit} is installed but not loaded/started). Not spawning an unsupervised daemon — ` +
        `load the unit, or run \`seeyourai daemon start\`.`,
    )
    return 'left-to-supervisor'
  }
  try {
    d.spawnDetached([...opts.selfRun, 'internal', 'daemon'])
    return 'spawned-detached'
  } catch {
    return 'spawn-failed' // best-effort only
  }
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
