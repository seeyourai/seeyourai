// Background running: the every-minute tick that fires schedules and applies updates. The dashboard
// daemon runs it from its own timer (it is restarted by its service if it dies), so there is no
// system job to put back. The daemon watches the ticks: when the last one is over 5 minutes old it
// tells the owner: a banner on Home and one alert a day. The Fix button makes sure the daemon is a service.

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expand, real, serviceSays } from './service-file.ts'
import { execCapture } from '../lib/core/proc.ts'
import { lastTickAt, tickedBy, TICK_STALE_MS } from '../lib/core/clock-stamp.ts'
import { cronTickBlock, tickAgentPath } from './register-cron.ts'

export const BACKGROUND_ALERT_EVERY_MS = 24 * 60 * 60_000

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
  /** Who ticked in the last 5 minutes: the daemon, an old background job (LaunchAgent / crontab line), both, or neither. */
  source: 'daemon' | 'job' | 'both' | null
  /** The one line the Home banner shows; null when running. */
  message: string | null
  /** What to run in a terminal if the button does not work. */
  command: string
}

export interface BackgroundWatchDeps {
  seeyouraiHome: string
  now?: () => number
  /** When it last ran; default: the stamp the ticks leave. */
  lastAt?: () => number | null
  /** Who ticked lately; default: read the stamps. */
  source?: () => BackgroundStatus['source']
  /** True when the launcher is the installed binary, not a source checkout; only then does a stop alert the owner. */
  launcherInstalled?: boolean
  /** The Fix button: make sure the dashboard runs as a service, which is what keeps schedules going. Returns what it did; throws if it could not. */
  repair: () => Promise<string>
  /** Tell the owner; true = delivered. */
  alert?: (text: string) => Promise<boolean>
  log?: (line: string) => void
}

export interface BackgroundWatch {
  status(): BackgroundStatus
  /** One check: alert (once a day) if schedules stopped. It puts nothing back by itself. */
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
  return { running, lastAt, hoursAgo, source: running ? source : null, message, command: BACKGROUND_COMMAND }
}

export function createBackgroundWatch(d: BackgroundWatchDeps): BackgroundWatch {
  const now = d.now ?? Date.now
  const last = d.lastAt ?? (() => lastTickAt(d.seeyouraiHome))
  const log = d.log ?? (() => {})
  const launcherInstalled = d.launcherInstalled ?? true
  let alertedAt: number | null = null
  let repairing: Promise<{ did: string | null; error?: string }> | null = null

  const status = () => describeBackground(last(), now(), d.source ? d.source() : d.lastAt ? null : tickedBy(d.seeyouraiHome, now()))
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
      const s = status()
      if (s.running) { alertedAt = null; return s }
      // Nothing is put back here: the dashboard service restarts the daemon, which ticks. Only say so,
      // and only for an installed copy that has ticked before (a source checkout or a never-started home: banner only).
      if (s.lastAt === null || !launcherInstalled) return s
      if (d.alert && (alertedAt === null || now() - alertedAt >= BACKGROUND_ALERT_EVERY_MS)) {
        const sent = await d.alert(`⚠️ ${s.message} Fix it from the dashboard's Home page, or run: ${s.command}`).catch(() => false)
        if (sent) alertedAt = now()
      }
      return s
    },
    async fix() {
      const r = await repair()
      return { ...status(), ...r }
    },
  }
}
