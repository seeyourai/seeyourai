// How `seeyourai update` restarts THIS home's dashboard, decided before the checkout (or the
// binary) is touched. Restarted only when the service is this home's, installed, loaded, and
// runs THIS checkout, or THIS binary file (a worktree or a dev checkout updating itself must
// not restart the one the service runs, and then claim it runs new code); on Linux only a
// unit that keeps the bots' tmux alive. Anything else is left to the operator, and the update
// says so.

import { homedir } from 'node:os'
import { daemonServiceAction } from './daemon-service.ts'
import { DAEMON_LABEL, DAEMON_UNIT } from '../lib/system/daemon-unit.ts'
import { daemonUnit, type DaemonUnit } from '../lib/system/daemon-unit.ts'
import { execCapture } from '../lib/system/proc.ts'
import { assertUnitKeepsTmux, serviceLoaded, type Exec } from '../lib/system/service-manager.ts'
import { real, serviceCheckout } from '../lib/system/service-file.ts'
import { askDaemon, pollHealthy, type DaemonControl } from './update-apply.ts'

export async function daemonControl(o: {
  port: number
  /** This harness home: the dashboard must prove it holds this home's key. */
  home: string
  /** The checkout being updated. */
  dir: string
  /** Instead of a checkout: the release binary being replaced. The service must run that file. */
  binary?: string
  unit?: DaemonUnit
  platform?: NodeJS.Platform
  exec?: Exec
  uid?: number
  userHome?: string
  fetcher?: typeof fetch
  health?: { withinMs?: number; graceMs?: number; everyMs?: number }
}): Promise<DaemonControl> {
  const unit = o.unit ?? daemonUnit()
  const platform = o.platform ?? process.platform
  if (unit.whose !== 'ours') return { service: false, why: unit.why || "the dashboard service here is not this harness home's" }
  if (unit.file === null) return { service: false, why: 'the dashboard is not installed as a service here (seeyourai dashboard, or ./install.sh --with-daemon)' }
  const manager = platform === 'darwin' ? 'launchd' : platform === 'linux' ? 'systemd' : null
  if (!manager) return { service: false, why: `no supported service manager on ${platform}` }
  // Which checkout the service runs, through any symlinked launcher.
  const runs = serviceCheckout(unit.file, o.userHome ?? homedir())
  if (o.binary !== undefined) {
    if (!runs.files.includes(real(o.binary))) {
      return { service: false, why: `the dashboard service (${unit.file}) does not run ${o.binary}; it was not restarted and still runs ${runs.checkout ?? runs.files[0] ?? 'what it ran'}` }
    }
  } else if (!runs.checkout) {
    return { service: false, why: `${runs.why}, so it was not restarted` }
  } else if (real(runs.checkout) !== real(o.dir)) {
    return { service: false, why: `the dashboard service (${unit.file}) runs ${runs.checkout}, not this checkout (${o.dir}); it was not restarted and still runs that code` }
  }
  // launchd: the label the file declares, which is the one loaded.
  const id = manager === 'launchd' ? (runs.label ?? DAEMON_LABEL) : DAEMON_UNIT
  if (!(await serviceLoaded({ manager, id }, { exec: o.exec, uid: o.uid }))) return { service: false, why: `${unit.file} is installed but not running` }
  if (manager === 'systemd') {
    try {
      await assertUnitKeepsTmux(DAEMON_UNIT, { exec: o.exec, file: unit.file })
    } catch (e) {
      return { service: false, why: e instanceof Error ? e.message : String(e) }
    }
  }
  const port = unit.port ?? o.port
  const exec = o.exec
  return {
    service: true,
    describe: manager === 'launchd' ? `launchd ${id}` : `systemd --user ${DAEMON_UNIT}`,
    status: async () => {
      const a = await askDaemon(port, o.home, o.fetcher)
      return a?.ours ? { pid: a.pid, sha: a.sha, version: a.version } : null
    },
    restart: async () => {
      if (manager === 'systemd') {
        await daemonServiceAction('restart', { unit, platform, exec })
        return
      }
      const target = `gui/${o.uid ?? process.getuid!()}/${id}`
      const r = await (exec ?? (cmd => execCapture(cmd)))(['launchctl', 'kickstart', '-k', target])
      if (r.code !== 0) throw new Error(`launchctl kickstart -k ${target} failed${r.stderr ? `: ${r.stderr}` : ''}`)
    },
    healthy: want => pollHealthy(port, o.home, want, { ...o.health, fetcher: o.fetcher }),
  }
}
