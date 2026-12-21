// The dashboard's service file, and whose it is. Only what Bun brings: install.sh
// runs this before the packages are there.

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { expand, real, servicePort, serviceSays } from './service-file.ts'

// The daemon runs under the OS service manager (see src/templates/services/{macos,linux}); these
// names must match those unit files.
export const DAEMON_LABEL = 'ai.seeyour.daemon' // macOS launchd Label
export const DAEMON_UNIT = 'seeyourai-daemon' // Linux systemd --user unit

// Where install.sh puts the supervised unit (see its `--with-daemon` branch,
// which honours the same two override env vars). `null` on an OS with no
// supported service manager. Only the on-disk FILE is checked — that is the
// operator's declaration that a supervisor owns this daemon, whether or not the
// job happens to be loaded right now.
export function daemonUnitPath(
  platform: NodeJS.Platform = process.platform,
  env: Record<string, string | undefined> = process.env,
  home: string = homedir(),
): string | null {
  if (platform === 'darwin') {
    return join(env.SEEYOURAI_LAUNCHAGENTS || join(home, 'Library', 'LaunchAgents'), `${DAEMON_LABEL}.plist`)
  }
  if (platform === 'linux') {
    return join(env.SEEYOURAI_SYSTEMD_USER || join(home, '.config', 'systemd', 'user'), `${DAEMON_UNIT}.service`)
  }
  return null
}

export const DEFAULT_PORT = 4300

// The service's label is one name per account, so asking launchd or systemd for it from a
// second home (or a test's) would start, stop or restart the first one's dashboard.
export interface DaemonUnit {
  whose: 'ours' | 'other' | 'unsure'
  /** The service file; null = there is none. */
  file: string | null
  /** The port its dashboard takes; null = cannot be told, or there is no service. */
  port: number | null
  /** Why nothing is done to it. */
  why: string
}

export function daemonUnit(
  opts: { platform?: NodeJS.Platform; env?: Record<string, string | undefined>; home?: string } = {},
): DaemonUnit {
  if (!opts.env && process.env.SEEYOURAI_TEST_SANDBOX === '1') return { whose: 'other', file: null, port: null, why: 'test sandbox: no service is touched' }
  const env = opts.env ?? process.env
  const home = opts.home ?? homedir()
  const usual = real(join(home, '.seeyourai'))
  const mine = env.SEEYOURAI_HOME ? real(expand(env.SEEYOURAI_HOME, home)) : usual
  const unit = daemonUnitPath(opts.platform, env, home)
  if (unit === null) return { whose: 'ours', file: null, port: null, why: '' }
  // Looking elsewhere does not change the label: what is installed for the account counts.
  const usually = daemonUnitPath(opts.platform, {}, home)!
  const main = usually !== unit && existsSync(usually) ? readDaemonUnit(usually, mine, usual, home) : null
  if (main && main.whose !== 'ours') return main
  if (existsSync(unit)) return readDaemonUnit(unit, mine, usual, home)
  if (main) return { ...main, whose: 'other', why: `${usually} was left alone: services are looked for in ${dirname(unit)}.` }
  const own = mine === usual && usually === unit
  return { whose: own ? 'ours' : 'other', file: null, port: null, why: own ? '' : `This harness home (${mine}) has no dashboard service.` }
}

function readDaemonUnit(file: string, mine: string, usual: string, home: string): DaemonUnit {
  const says = servicePort(file, home)
  const n = says === undefined ? NaN : Number(says ?? DEFAULT_PORT)
  const port = Number.isInteger(n) && n > 0 ? n : null
  const its = serviceSays(file, 'SEEYOURAI_HOME', home)
  if (its === undefined) {
    return mine === usual
      ? { whose: 'ours', file, port, why: '' }
      : { whose: 'unsure', file, port, why: `It cannot be told from ${file} which harness home it is for, so it was left alone. Set SEEYOURAI_HOME in it, and nowhere the shell it starts reads.` }
  }
  const theirs = its === null ? usual : real(its)
  return theirs === mine ? { whose: 'ours', file, port, why: '' } : { whose: 'other', file, port, why: `${file} is the dashboard of ${theirs}, not of ${mine}, and was left alone. If that is wrong, set SEEYOURAI_HOME in that file.` }
}

/** Throws unless the dashboard's service is this home's. */
export function assertDaemonOurs(unit: DaemonUnit = daemonUnit()): void {
  if (unit.whose !== 'ours') throw new Error(unit.why)
}

// For install.sh: why the service here is not this home's to write; nothing = it is, or there is none.
if (import.meta.main) {
  const u = daemonUnit()
  if (u.file !== null && u.whose !== 'ours') process.stdout.write(u.why + '\n')
}
