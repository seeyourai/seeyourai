// Tells the owner when the every-minute clock stood still for longer than the computer slept.

import { lastTickAt } from '../lib/core/clock-stamp.ts'
import { detectSleepMs } from './sleep-history.ts'
import { type AlertDeps, ownerHere } from '../owner/index.ts'

// Check for a cron outage after a gap of more than 10 minutes.
// Override with SEEYOURAI_TICK_GAP_ALERT_MIN.
const DEFAULT_GAP_ALERT_MIN = 10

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

interface TickLivenessDeps extends AlertDeps {
  detectSleepMs?: typeof detectSleepMs
}

function gapThresholdMin(): number {
  const raw = Number(process.env.SEEYOURAI_TICK_GAP_ALERT_MIN)
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_GAP_ALERT_MIN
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
  await ownerHere(seeyouraiHome, selfHarnessDir).alert(message, {
    dedupKey: 'tick_gap',
    cooldownMs: 5 * 60_000,
    send: deps.send,
    log: deps.log,
  })
}
