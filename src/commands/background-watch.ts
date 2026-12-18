// Background running: the every-minute job that fires schedules and applies updates. If it stops
// (a LaunchAgent unloaded, a crontab line lost) nothing else says so, so the dashboard daemon
// watches it: when the last run is over 5 minutes old it first repairs it the way
// `seeyourai background on` does (only our own LaunchAgent or crontab line), checks again, and
// if it is still stopped it tells the owner: a banner on Home and one alert a day.

import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expand, real, serviceSays } from '../lib/system/service-file.ts'
import { execCapture } from '../lib/system/proc.ts'
import { lastTickAt, machineWatchdogDir, tickedBy, TICK_STALE_MS } from './ops-alert.ts'
import { cronTickBlock, tickAgentPath } from './register-cron.ts'

export const BACKGROUND_ALERT_EVERY_MS = 24 * 60 * 60_000
/** After an automatic repair that did not bring it back, wait this long before trying again. */
export const BACKGROUND_REPAIR_BACKOFF_MS = 60 * 60_000

/** Whose every-minute job is installed on this machine: this home's, another home's, or none. */
export type InstalledTick = 'this' | 'other' | 'none'

/** Reads the installed tick (the LaunchAgent on macOS, the crontab block elsewhere) and says which home it serves. */
export async function installedTickServes(seeyouraiHome: string, o: { platform?: NodeJS.Platform; env?: Record<string, string | undefined>; home?: string; crontab?: () => Promise<string> } = {}): Promise<InstalledTick> {
  const home = o.home ?? homedir()
  const usual = join(home, '.seeyourai')
  const mine = real(seeyouraiHome)
  const named = (says: string | null) => (real(says === null ? usual : expand(says, home)) === mine ? 'this' : 'other')
  if ((o.platform ?? process.platform) === 'darwin') {
    const file = tickAgentPath(o.env ?? process.env, home)
    if (!existsSync(file)) return 'none'
    const says = serviceSays(file, 'SEEYOURAI_HOME', home)
    return says === undefined ? 'other' : named(says)
  }
  const text = await (o.crontab ?? (async () => { const r = await execCapture(['crontab', '-l']); return r.code === 0 ? r.stdout : '' }))().catch(() => '')
  const block = cronTickBlock(text)
  if (block === null) return 'none'
  if (block === 'unterminated') return 'other'
  return named(block.seeyouraiHome)
}

/**
 * May the dashboard running from `root` run the every-minute tick and repair its job by itself? `binary`: the release binary it runs as,
 * which has no bin/seeyourai beside its files; null = it runs from source, where only an installed copy
 * may (never a dev checkout or worktree, which has a .git).
 */
export const isInstalledCopy = (root: string, binary: string | null): boolean =>
  binary !== null || (!existsSync(join(root, '.git')) && existsSync(join(root, 'bin', 'seeyourai')))

export interface BackgroundStatus {
  /** True when the background job ran in the last 5 minutes. */
  running: boolean
  /** When it last ran (ms since epoch); null = never. */
  lastAt: number | null
  /** Whole hours since it last ran, rounded down; null when it never ran. */
  hoursAgo: number | null
  /** Who ticked in the last 5 minutes: the daemon, the background job (LaunchAgent / crontab line), both, or neither. */
  source: 'daemon' | 'job' | 'both' | null
  /** The one line the Home banner shows; null when running. */
  message: string | null
  /** What to run in a terminal if the button does not work. */
  command: string
}

export interface BackgroundWatchDeps {
  seeyouraiHome: string
  now?: () => number
  /** When it last ran; default: the stamp the job leaves. */
  lastAt?: () => number | null
  /** Who ticked lately; default: read the stamps. */
  source?: () => BackgroundStatus['source']
  /** True when the background job (LaunchAgent / crontab line) has ticked here before; default: its own stamp exists. */
  jobRanBefore?: () => boolean
  /** Whose job is installed; default: read it. Anything but this home's is never touched by the automatic repair. */
  installed?: () => Promise<InstalledTick>
  /** True when the launcher is the installed binary, not a source checkout; only then may the daemon repair by itself. */
  launcherInstalled?: boolean
  /** Reload or reinstall our own LaunchAgent / crontab line. Returns what it did; throws if it could not. */
  repair: () => Promise<string>
  /** Tell the owner; true = delivered. */
  alert?: (text: string) => Promise<boolean>
  /** Wait for a repaired job to run once; default 5 seconds. */
  settle?: () => Promise<void>
  log?: (line: string) => void
}

export interface BackgroundWatch {
  status(): BackgroundStatus
  /** One check: repair if stale, check again, alert (once a day) if still stopped. */
  tick(): Promise<BackgroundStatus>
  /** The Fix button: repair now, then say how it stands. `error` set when the repair failed. */
  fix(): Promise<BackgroundStatus & { did: string | null; error?: string }>
}

export const BACKGROUND_COMMAND = 'seeyourai background on'

export function describeBackground(lastAt: number | null, now: number, source: BackgroundStatus['source'] = null): BackgroundStatus {
  const running = lastAt !== null && now - lastAt < TICK_STALE_MS
  const hoursAgo = lastAt === null ? null : Math.floor((now - lastAt) / 3_600_000)
  let message: string | null = null
  if (!running) {
    const when = lastAt === null ? 'Background running has never started'
      : hoursAgo! >= 1 ? `Background running stopped ${hoursAgo} hour${hoursAgo === 1 ? '' : 's'} ago`
      : `Background running stopped ${Math.max(1, Math.floor((now - lastAt) / 60_000))} minutes ago`
    message = `${when}: schedules and updates are paused.`
  }
  // Only the daemon ticking: it works, but nothing ticks if the daemon stops or after a restart of the computer.
  if (running && source === 'daemon') message = 'Schedules are running from the dashboard daemon, but the background job is not on, so nothing runs them if the daemon stops.'
  return { running, lastAt, hoursAgo, source: running ? source : null, message, command: BACKGROUND_COMMAND }
}

export function createBackgroundWatch(d: BackgroundWatchDeps): BackgroundWatch {
  const now = d.now ?? Date.now
  const last = d.lastAt ?? (() => lastTickAt(d.seeyouraiHome))
  const log = d.log ?? (() => {})
  const installed = d.installed ?? (() => installedTickServes(d.seeyouraiHome))
  const launcherInstalled = d.launcherInstalled ?? true
  let backoffUntil = 0
  const settle = d.settle ?? (() => new Promise<void>(r => setTimeout(r, 5000)))
  let alertedAt: number | null = null
  let repairAlertedAt: number | null = null
  /** Since when only the daemon has been ticking (null = it is not, or not yet seen). */
  let daemonOnlySince: number | null = null
  const stamped = (name: string) => { try { statSync(join(machineWatchdogDir(d.seeyouraiHome), name)); return true } catch { return false } }
  /** When the last automatic repair of a daemon-only machine was done and is still to be judged (null = none). */
  let repairedAt: number | null = null
  // Machines upgrading have only the old last_tick stamp: it counts when the installed job is ours.
  const jobRanBefore = d.jobRanBefore ?? (() => stamped('last_tick_job'))
  const legacyJobRan = d.jobRanBefore ? () => false : () => stamped('last_tick')
  let repairing: Promise<{ did: string | null; error?: string }> | null = null

  const status = () => describeBackground(last(), now(), d.source ? d.source() : d.lastAt ? null : tickedBy(d.seeyouraiHome, now()))
  const repair = (): Promise<{ did: string | null; error?: string }> => {
    repairing ??= d.repair().then(
      did => { log(`background running: repaired (${did})`); return { did } },
      (e: unknown) => { const error = e instanceof Error ? e.message : String(e); log(`background running: repair failed: ${error}`); return { did: null, error } },
    ).finally(() => { repairing = null })
    return repairing
  }
  // The daemon keeps schedules running, but the background job is gone: put it back (it starts the daemon
  // after a reboot). Same gates and backoff as a full outage; schedules still run, so no outage alert,
  // only one alert a day if the repair keeps failing.
  const repairMissingJob = async (s: BackgroundStatus): Promise<BackgroundStatus> => {
    // A repaired job may not have ticked yet (its tick stamps at the end, cron waits for the next minute):
    // judge it on a later check, alert only if the daemon is still alone TICK_STALE_MS after the repair.
    if (repairedAt !== null) {
      if (now() - repairedAt < TICK_STALE_MS) return s
      repairedAt = null
      if (d.alert && (repairAlertedAt === null || now() - repairAlertedAt >= BACKGROUND_ALERT_EVERY_MS)) {
        const sent = await d.alert(`⚠️ ${s.message} Automatic repair did not work. Run: ${s.command}`).catch(() => false)
        if (sent) repairAlertedAt = now()
      }
      return s
    }
    daemonOnlySince ??= now()
    // Right after the daemon starts the job may just not have ticked yet: give it the stale window.
    if (now() - daemonOnlySince < TICK_STALE_MS) return s
    const ours = launcherInstalled && (jobRanBefore() || legacyJobRan()) && (await installed().catch(() => 'other' as InstalledTick)) !== 'other'
    if (!ours || now() < backoffUntil) return s
    const r = await repair()
    if (r.did) await settle()
    const after = status()
    if (after.source !== 'daemon') { repairAlertedAt = null; return after }
    if (!r.error) { repairedAt = now(); backoffUntil = repairedAt + BACKGROUND_REPAIR_BACKOFF_MS; return after }
    // The repair itself failed: say so now.
    backoffUntil = now() + BACKGROUND_REPAIR_BACKOFF_MS
    if (d.alert && (repairAlertedAt === null || now() - repairAlertedAt >= BACKGROUND_ALERT_EVERY_MS)) {
      const sent = await d.alert(`⚠️ ${s.message} Automatic repair did not work (${r.error}). Run: ${s.command}`).catch(() => false)
      if (sent) repairAlertedAt = now()
    }
    return after
  }
  return {
    status,
    async tick() {
      let s = status()
      if (s.running && s.source === 'daemon') return await repairMissingJob(s)
      daemonOnlySince = null
      repairedAt = null
      if (s.running) { alertedAt = null; repairAlertedAt = null; return s }
      // Repair by itself only for this home's own job that has run before, from the installed binary,
      // and not again within the hour after a repair that did not help. Otherwise: banner and alert only.
      // Not this home's job to look after (never ran, another home's, a source checkout): banner only, no alert.
      const ours = s.lastAt !== null && launcherInstalled && (await installed().catch(() => 'other' as InstalledTick)) !== 'other'
      if (!ours) return s
      if (now() >= backoffUntil) {
        const r = await repair()
        // A loaded job runs at once: look again after a moment.
        if (r.did) await settle()
        s = status()
        if (s.running) return s
        backoffUntil = now() + BACKGROUND_REPAIR_BACKOFF_MS
      }
      if (d.alert && (alertedAt === null || now() - alertedAt >= BACKGROUND_ALERT_EVERY_MS)) {
        const sent = await d.alert(`⚠️ ${s.message} Fix it from the dashboard's Home page, or run: ${s.command}`).catch(() => false)
        if (sent) alertedAt = now()
      }
      return s
    },
    async fix() {
      // Another home's installed job is not this home's to replace; with none installed, install it.
      if ((await installed().catch(() => 'other' as InstalledTick)) === 'other') {
        const error = 'The every-minute job installed on this computer belongs to another home, so it was left alone.'
        log(`background running: ${error}`)
        return { ...status(), did: null, error }
      }
      const r = await repair()
      if (r.did) await settle()
      return { ...status(), ...r }
    },
  }
}
