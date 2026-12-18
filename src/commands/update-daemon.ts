// How `seeyourai update` restarts THIS home's dashboard, decided before the checkout (or the
// binary) is touched. Which kind it is comes from daemonHow, as for `seeyourai daemon`:
// - A service: restarted only when it is this home's, installed, loaded, and runs THIS
//   checkout, or THIS binary file (a worktree or a dev checkout updating itself must not
//   restart the one the service runs, and then claim it runs new code); on Linux only a unit
//   that keeps the bots' tmux alive.
// - A background process (no service here): restarted when one of this home's runs, and runs
//   this checkout or binary.
// Anything else is left to the operator, and the update says so.

import { devCliRun } from '../lib/core/dev-run.ts'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { daemonHow, daemonServiceAction } from './daemon-service.ts'
import { backgroundDeps, backgroundPids, startBackground, stopBackground, type BackgroundDeps } from './daemon-background.ts'
import { DAEMON_LABEL, DAEMON_UNIT } from '../lib/system/daemon-unit.ts'
import { daemonUnit, type DaemonUnit } from '../lib/system/daemon-unit.ts'
import { execCapture } from '../lib/system/proc.ts'
import { assertUnitKeepsTmux, serviceLoaded, userServicesUp, type Exec } from '../lib/system/service-manager.ts'
import { real, serviceCheckout } from '../lib/system/service-file.ts'
import { ensureProcessType } from './daemon-process-type.ts'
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
  processTypeRetryMs?: number
  userHome?: string
  fetcher?: typeof fetch
  health?: { withinMs?: number; graceMs?: number; everyMs?: number }
  /** Can the service manager be asked (userServicesUp)? */
  servicesUp?: () => Promise<boolean>
  /** The background dashboard's process table, where it has no service. */
  background?: BackgroundDeps
}): Promise<DaemonControl> {
  const unit = o.unit ?? daemonUnit()
  const platform = o.platform ?? process.platform
  if (unit.whose !== 'ours') return { service: false, why: unit.why || "the dashboard service here is not this harness home's" }
  const how = await daemonHow({ unit, servicesUp: o.servicesUp ?? (() => userServicesUp({ platform, exec: o.exec })) })
  if (how.how === 'background') return backgroundControl(o)
  if (unit.file === null) return { service: false, why: 'the dashboard is not installed as a service here' }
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
      const domain = `gui/${o.uid ?? process.getuid!()}`
      // An install from before the dashboard asked for ProcessType Interactive gets it now, once: that takes a
      // bootout and bootstrap, which also starts the new code, so no kickstart is needed after it.
      const typed = await ensureProcessType({ file: unit.file!, label: id, domain, exec, ...(o.processTypeRetryMs !== undefined ? { retryMs: o.processTypeRetryMs } : {}) })
      if (typed.did === 'loaded' || typed.did === 'restored') return
      const target = `${domain}/${id}`
      const r = await (exec ?? (cmd => execCapture(cmd)))(['launchctl', 'kickstart', '-k', target])
      if (r.code !== 0) throw new Error(`launchctl kickstart -k ${target} failed${r.stderr ? `: ${r.stderr}` : ''}`)
    },
    healthy: want => pollHealthy(port, o.home, want, { ...o.health, fetcher: o.fetcher }),
  }
}

/** The background dashboard: stopped and started again from the same file, which now holds the new code. */
async function backgroundControl(o: { port: number; home: string; dir: string; binary?: string; fetcher?: typeof fetch; health?: { withinMs?: number; graceMs?: number; everyMs?: number }; background?: BackgroundDeps }): Promise<DaemonControl> {
  const bg = o.background ?? backgroundDeps(o.port, o.home)
  const [pid] = await backgroundPids(o.home, bg)
  if (pid === undefined) return { service: false, why: "no background dashboard of this home's is running" }
  const target = o.binary ?? o.dir
  const cmd = await bg.command(pid)
  if (!commandRuns(cmd, o.binary ?? join(o.dir, 'src', 'cli.ts'))) {
    return { service: false, why: `the background dashboard (pid ${pid}) runs ${cmd || 'what it was started with'}, not ${target}; it was not restarted and still runs that code` }
  }
  const selfRun = o.binary ? [o.binary] : devCliRun(process.execPath, o.dir)
  return {
    service: true,
    describe: `the background process, pid ${pid}`,
    status: async () => {
      const a = await askDaemon(o.port, o.home, o.fetcher)
      return a?.ours ? { pid: a.pid, sha: a.sha, version: a.version } : null
    },
    restart: async () => {
      await stopBackground(o.home, bg)
      // Started by the tick meanwhile is as good: from the same file.
      await startBackground({ home: o.home, selfRun, port: o.port, wait: false }, bg)
    },
    healthy: want => pollHealthy(o.port, o.home, want, { ...o.health, fetcher: o.fetcher }),
  }
}

/**
 * Does the command line `cmd` run `file`: one of its words IS that file, through any symlink.
 * Whole words only, so a worktree or a second binary whose path starts with this one's
 * (…/seeyourai-dev, …/checkout-wt/src/cli.ts) is not taken for it. A path with a space in it
 * is matched as a whole, space-bounded run of the line.
 */
export function commandRuns(cmd: string, file: string): boolean {
  const want = real(file)
  if (cmd.split(/\s+/).some(w => w.startsWith('/') && (w === file || real(w) === want))) return true
  const line = ` ${cmd} `
  return line.includes(` ${file} `) || line.includes(` ${want} `)
}
