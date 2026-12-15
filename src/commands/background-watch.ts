// Background running: the every-minute job that fires schedules and applies updates. If it stops
// (a LaunchAgent unloaded, a crontab line lost) nothing else says so, so the dashboard daemon
// watches it: when the last run is over 5 minutes old it first repairs it the way
// `seeyourai background on` does (only our own LaunchAgent or crontab line), checks again, and
// if it is still stopped it tells the owner: a banner on Home and one alert a day.

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expand, real, serviceSays } from '../lib/system/service-file.ts'
import { execCapture } from '../lib/system/proc.ts'
import { lastTickAt, TICK_STALE_MS } from './ops-alert.ts'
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

export interface BackgroundStatus {
  /** True when the background job ran in the last 5 minutes. */
  running: boolean
  /** When it last ran (ms since epoch); null = never. */
  lastAt: number | null
  /** Whole hours since it last ran, rounded down; null when it never ran. */
  hoursAgo: number | null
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

export function describeBackground(lastAt: number | null, now: number): BackgroundStatus {
  const running = lastAt !== null && now - lastAt < TICK_STALE_MS
  const hoursAgo = lastAt === null ? null : Math.floor((now - lastAt) / 3_600_000)
  let message: string | null = null
  if (!running) {
    const when = lastAt === null ? 'Background running has never started'
      : hoursAgo! >= 1 ? `Background running stopped ${hoursAgo} hour${hoursAgo === 1 ? '' : 's'} ago`
      : `Background running stopped ${Math.max(1, Math.floor((now - lastAt) / 60_000))} minutes ago`
    message = `${when}: schedules and updates are paused.`
  }
  return { running, lastAt, hoursAgo, message, command: BACKGROUND_COMMAND }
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
  let repairing: Promise<{ did: string | null; error?: string }> | null = null

  const status = () => describeBackground(last(), now())
  const repair = (): Promise<{ did: string | null; error?: string }> => {
    repairing ??= d.repair().then(
      did => { log(`background running: repaired (${did})`); return { did } },
      (e: unknown) => { const error = e instanceof Error ? e.message : String(e); log(`background running: repair failed: ${error}`); return { did: null, error } },
    ).finally(() => { repairing = null })
    return repairing
  }
  return {
    status,
    async tick() {
      let s = status()
      if (s.running) { alertedAt = null; return s }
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
