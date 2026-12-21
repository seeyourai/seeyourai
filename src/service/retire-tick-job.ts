// The dashboard daemon fires schedules itself, so the every-minute job of the operating system
// (macOS LaunchAgent, Linux crontab block) is only a fallback. This takes OUR old job away, but only
// when something else is certain to run schedules: the daemon is an installed service (it starts at
// login, is restarted when it dies, and is not ended by a logout) AND it has ticked itself in the last 90 s. Otherwise the job
// stays and one plain line says why. Everything outside the process is a parameter.

import { daemonServiceInstalled } from './daemon-service.ts'
import { daemonTickedWithin } from '../lib/core/clock-stamp.ts'
import { execCapture } from '../lib/core/proc.ts'
import { ourTickJob, removeTickJob, type RemoveTickOpts } from './register-cron.ts'

export const DAEMON_TICK_FRESH_MS = 90_000

export interface RetireDeps extends RemoveTickOpts {
  harnessDir: string
  port: number
  /** Is the dashboard installed as a service here? Default: ask the service files. */
  serviceInstalled?: () => Promise<boolean>
  /** Does the service keep running after its user logs out? Default: yes on macOS; on Linux ask loginctl. A crontab line does. */
  outlivesLogout?: () => Promise<boolean>
  /** Did the daemon tick itself within `ms`? Default: read its stamp. */
  daemonTicked?: (ms: number) => boolean
  /**
   * May the crontab be changed? On macOS any change to it makes the system ask the person ("would like to administer your
   * computer"), so only a command they run themselves passes true; the daemon and updates never do. Elsewhere it is always allowed.
   */
  crontabOk?: boolean
}

/** The line when our crontab line has to wait for the person (macOS); the daemon stops asking once it has said it. */
export const CRON_WAITS = 'The old every-minute line in your crontab stays for now'

/** Unknown counts as no: the job then stays. */
async function servicesOutliveLogout(d: Pick<RetireDeps, 'platform' | 'env' | 'exec'>): Promise<boolean> {
  if ((d.platform ?? process.platform) !== 'linux') return true
  const env = d.env ?? process.env
  const user = env.USER || env.LOGNAME || ''
  if (!user) return false
  const r = await (d.exec ?? execCapture)(['loginctl', 'show-user', user, '-p', 'Linger'])
  return r.code === 0 && /^Linger=yes$/m.test(r.stdout)
}

/** One plain line, or null when there is no job of this home's to retire (another home's job is never mentioned, nor touched). Never throws. */
export async function retireTickJob(d: RetireDeps): Promise<string | null> {
  try {
    const found = await ourTickJob(d)
    if (!found.agent && !found.cron) return null
    const service = await (d.serviceInstalled ?? (() => daemonServiceInstalled({ harnessDir: d.harnessDir, seeyouraiHome: d.seeyouraiHome, port: d.port, platform: d.platform, home: d.home, env: d.env as NodeJS.ProcessEnv | undefined, exec: d.exec })))().catch(() => false)
    if (!service) return 'The background job stays: the dashboard is not installed as a service here, so nothing else would run schedules. Turn it on with: seeyourai background on'
    // Without linger systemd ends the user's services at logout, and cron does not: there the crontab line is what runs schedules.
    if (found.cron && !(await (d.outlivesLogout ?? (() => servicesOutliveLogout(d)))().catch(() => false))) return 'The background job stays: this computer stops the dashboard when you log out, and the job keeps schedules running then. To run without it: sudo loginctl enable-linger $USER'
    if (!(d.daemonTicked ?? (ms => daemonTickedWithin(d.seeyouraiHome, ms)))(DAEMON_TICK_FRESH_MS)) return 'The background job stays until the dashboard has run schedules itself for a minute; it is removed then.'
    const cronWaits = found.cron && !d.crontabOk && (d.platform ?? process.platform) === 'darwin'
    await removeTickJob({ ...d, skipCron: cronWaits })
    const waits = `${CRON_WAITS}: macOS asks you before any program changes the crontab, so it is removed only when you run: seeyourai background on. It does no harm meanwhile.`
    if (cronWaits) return found.agent ? `The old every-minute background job was removed. ${waits}` : waits
    return 'The dashboard runs schedules itself now, so the old every-minute background job was removed.'
  } catch (e) {
    return `The background job was left as it is: ${e instanceof Error ? e.message : String(e)}`
  }
}

export interface BackgroundOnDeps {
  /** Is the dashboard installed as a service here? */
  installed: () => Promise<boolean>
  /** Is a service possible here: not another home's in the way, and the system runs user services. Null = yes, else why not, in plain words. */
  blocked: () => Promise<string | null>
  /** Null = this system runs user services. Else (a container, WSL) no service can start the dashboard, so the crontab line does: put it there and return what was done. */
  withoutServices: () => Promise<string | null>
  /** Install the service (the way `seeyourai daemon start` does). Throws when it cannot. */
  install: () => Promise<void>
  /** Start it now; returns what it did. Throws when it did not start. */
  start: () => Promise<string>
  /** Take the old job away (retireTickJob), or say why it stays. */
  retire: () => Promise<string | null>
}

/**
 * `seeyourai background on`: schedules run from the dashboard daemon, so what is needed is its service.
 * The service goes first; the old every-minute job is removed only after that. If the service cannot be
 * installed the job stays and the person is told that schedules need it. `ok` false = it could not be turned on.
 */
export async function backgroundOn(d: BackgroundOnDeps): Promise<{ lines: string[]; ok: boolean }> {
  const lines: string[] = []
  const cannot = (why: string) => ({ lines: [`Schedules need the dashboard to run as a service, and it could not be installed here: ${why} Any older every-minute job was left as it is.`], ok: false })
  try {
    if (!(await d.installed())) {
      const cron = await d.withoutServices()
      if (cron) return { lines: [`This system cannot run user services, so a crontab line starts the dashboard and runs schedules. ${cron}`], ok: true }
      const why = await d.blocked()
      if (why) return cannot(why)
      await d.install()
    }
  } catch (e) {
    return cannot(`${e instanceof Error ? e.message.replace(/\.$/, '') : String(e)}.`)
  }
  lines.push('The dashboard is installed as a service: it starts at login and again if it stops.')
  try {
    lines.push(await d.start())
  } catch (e) {
    lines.push(`The dashboard did not start just now (${e instanceof Error ? e.message : String(e)}); it starts at your next login, or with: seeyourai daemon start`)
  }
  const line = await d.retire()
  if (line) lines.push(line)
  return { lines, ok: true }
}
