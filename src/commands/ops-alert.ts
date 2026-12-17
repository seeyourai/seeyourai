// Machine-level operational alerts — make a broken cron LOUD instead of letting
// it rot in the local mail spool. For example, cron's minimal PATH may not find
// `bun`, so `seeyourai tick` dies 127 every minute; the only trace is one
// failure mail per minute in a spool
// nobody reads, and not a single schedule fires. A failure that reports itself
// to an audience-less place is indistinguishable from silence.
//
// So: tick failures and unexplained stretches of cron silence surface through
// the same notify() channel as PUSH_FAILED and the back-online ping (Telegram),
// deduped so a per-minute failure can't spam. The alert is machine-level (not
// tied to one bot), so it targets the first declared bot with a live channel.

import { writeFile, mkdir } from 'node:fs/promises'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { resolveBotContext, type BotContext } from '../lib/bot/config.ts'
import { botsDirOf, declaredFiles } from '../lib/bot/bot-roster.ts'
import type { Logger } from '../lib/core/log.ts'
import { timestamp } from '../lib/core/log.ts'
import { detectSleepMs } from '../lib/system/sleep-history.ts'
import { notify, throttled } from './notify.ts'

// Default: alert at most once per 30 min for a sustained failure (a persistent
// per-minute tick failure must not become a per-minute Telegram flood).
const FAILURE_COOLDOWN_MS = 30 * 60_000
// Check for a cron outage after a gap of more than 10 minutes.
// Override with SEEYOURAI_TICK_GAP_ALERT_MIN.
const DEFAULT_GAP_ALERT_MIN = 10

export function machineWatchdogDir(seeyouraiHome: string): string {
  return join(seeyouraiHome, '.watchdog')
}

/** A tick that ran within this long ago counts as "the tick is installed and running". */
export const TICK_STALE_MS = 5 * 60_000

/** When the every-minute tick last ran (ms since epoch), or null if it never has. */
export function lastTickAt(seeyouraiHome: string): number | null {
  try {
    return statSync(join(machineWatchdogDir(seeyouraiHome), 'last_tick')).mtimeMs
  } catch {
    return null
  }
}

/** True when the tick has run recently, i.e. it is installed and working. */
export function tickIsRunning(seeyouraiHome: string, now: number = Date.now()): boolean {
  const at = lastTickAt(seeyouraiHome)
  return at !== null && now - at < TICK_STALE_MS
}

// Pure: given the gap since the previous tick, return the operator-facing alert
// text, or null if the gap is within tolerance. Separated out so the threshold
// logic is unit-testable without touching the filesystem or a clock.
export function tickGapAlert(gapMs: number, thresholdMin: number): string | null {
  if (!(gapMs > thresholdMin * 60_000)) return null
  const mins = Math.round(gapMs / 60_000)
  const human = mins >= 120 ? `~${(mins / 60).toFixed(1)} hours` : `~${mins} min`
  return (
    `⚠️ seeyourai: cron was SILENT for ${human} — no tick ran, so no schedules ` +
    `fired in that window. Ticks have just resumed.`
  )
}

// Find a bot whose notify channel is configured, so a machine-level alert has
// somewhere to land. Mirrors tickAll's `*.env` filter (so `*.env.pre-ts-cutover`
// backups are ignored) and its skip-malformed tolerance. `accept` lets a caller
// narrow the pick further (auth-health-check skips the broken bot itself and any
// bot whose channel would still drop the message).
export async function resolveAlertContext(
  seeyouraiHome: string,
  selfHarnessDir: string,
  accept: (ctx: BotContext) => boolean = () => true,
): Promise<BotContext | null> {
  const files = await declaredFiles(botsDirOf(seeyouraiHome), { sort: true })
  if (files === null) return null
  for (const { name, envPath } of files) {
    try {
      const ctx = await resolveBotContext({
        selfHarnessDir,
        botEnvPath: envPath,
        botNameOverride: name,
      })
      if (ctx.notifyCmd && accept(ctx)) return ctx
    } catch {
      // malformed env — skip, keep looking for a reachable channel.
    }
  }
  return null
}

export interface OpsAlertDeps {
  log?: Logger
  // Injectable for tests; defaults to the real notify() + channel resolution.
  send?: (message: string) => Promise<boolean>
}

interface TickLivenessDeps extends OpsAlertDeps {
  detectSleepMs?: typeof detectSleepMs
}

// Send a deduped machine-level alert. Returns true if an alert was actually
// dispatched (not throttled and a channel existed). Never throws — an alert
// path that itself explodes must not take the tick down with it.
export async function opsAlert(
  seeyouraiHome: string,
  selfHarnessDir: string,
  message: string,
  opts: { dedupKey: string; cooldownMs?: number } & OpsAlertDeps,
): Promise<boolean> {
  try {
    const marker = join(machineWatchdogDir(seeyouraiHome), `alert_${opts.dedupKey}`)
    if (opts.cooldownMs !== 0 && (await throttled(marker, opts.cooldownMs ?? FAILURE_COOLDOWN_MS))) return false

    const send =
      opts.send ??
      (async (msg: string) => {
        const ctx = await resolveAlertContext(seeyouraiHome, selfHarnessDir)
        if (!ctx) return false
        await notify(ctx, msg)
        return true
      })

    const sent = await send(message)
    await opts.log?.(sent ? `ops-alert sent: ${message}` : `ops-alert (no channel): ${message}`)
    return sent
  } catch (err) {
    await opts.log?.(`ops-alert error: ${err instanceof Error ? err.message : String(err)}`)
    return false
  }
}

function gapThresholdMin(): number {
  const raw = Number(process.env.SEEYOURAI_TICK_GAP_ALERT_MIN)
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_GAP_ALERT_MIN
}

// Record that a tick ran. Call in a `finally` so even a failing tick stamps —
// the gap check is about cron/runtime being ALIVE (a tick executed at all), not
// about the tick succeeding. A failing tick is caught by opsAlert separately.
export async function stampTick(seeyouraiHome: string, by: TickSource = 'job'): Promise<void> {
  const dir = machineWatchdogDir(seeyouraiHome)
  await mkdir(dir, { recursive: true })
  const line = `${timestamp()}\n`
  await writeFile(join(dir, 'last_tick'), line)
  // Who ticked, kept apart: the dashboard daemon's own tick must not hide that the background job is gone.
  await writeFile(join(dir, `last_tick_${by}`), line)
}

/** Who runs the every-minute tick: the dashboard daemon, or the background job (LaunchAgent / crontab line). */
export type TickSource = 'daemon' | 'job'

/** True when the daemon's own tick stamped within `ms` (the background job then only has to fall back). */
export function daemonTickedWithin(seeyouraiHome: string, ms: number, now: number = Date.now()): boolean {
  try {
    return now - statSync(join(machineWatchdogDir(seeyouraiHome), 'last_tick_daemon')).mtimeMs < ms
  } catch {
    return false
  }
}

/** Which of the two ticked in the last 5 minutes: 'both', one of them, or null when neither did. */
export function tickedBy(seeyouraiHome: string, now: number = Date.now()): 'both' | TickSource | null {
  const fresh = (by: TickSource) => {
    try {
      return now - statSync(join(machineWatchdogDir(seeyouraiHome), `last_tick_${by}`)).mtimeMs < TICK_STALE_MS
    } catch {
      return false
    }
  }
  const d = fresh('daemon')
  const j = fresh('job')
  return d && j ? 'both' : d ? 'daemon' : j ? 'job' : null
}

// Check a long gap against sleep history before reporting a cron outage.
export async function checkTickLiveness(
  seeyouraiHome: string,
  selfHarnessDir: string,
  deps: TickLivenessDeps = {},
): Promise<void> {
  const last = lastTickAt(seeyouraiHome)
  if (last === null) return
  const now = Date.now()
  const gapMs = now - last
  const message = tickGapAlert(gapMs, gapThresholdMin())
  if (!message) return

  let asleepMs: number | null = null
  try {
    asleepMs = await (deps.detectSleepMs ?? detectSleepMs)(last, now)
  } catch {
    // An unavailable detector leaves the original alert in place.
  }
  if (asleepMs !== null && asleepMs > gapMs / 2 && asleepMs <= gapMs) {
    const asleepMin = Math.round(asleepMs / 60_000)
    const gapMin = Math.round(gapMs / 60_000)
    await deps.log?.(`tick resumed after computer sleep (${asleepMin} of ${gapMin} min asleep)`).catch(() => {})
    return
  }
  await opsAlert(seeyouraiHome, selfHarnessDir, message, {
    dedupKey: 'tick_gap',
    cooldownMs: 5 * 60_000,
    send: deps.send,
    log: deps.log,
  })
}
