// Is an AI tool out of credit? Read from the usage windows its meter already reported (ToolSetup.usage), never a new
// poll. Unknown is not empty: no reading, an old reading or no windows all answer "not known out", so the tool stays on.
// No imports of Node: the dashboard uses it too.

import type { ProviderLimitWindow } from '../harness/provider-limit-window.ts'

/** A reading older than this no longer says the tool is out (the meter is read about once a minute). */
export const CREDIT_READING_MAX_AGE_MS = 15 * 60_000

/** A window is spent when nothing remains and its reset has not come yet (no reset time: still spent). */
function spent(w: ProviderLimitWindow, now: number): boolean {
  if (!(w.remainingPct <= 0)) return false
  const reset = w.resetsAt ? Date.parse(w.resetsAt) : NaN
  return !Number.isFinite(reset) || reset > now
}

/**
 * Why the tool cannot take work now, or null (it can, or this is not known). The tool-wide windows (no model group) each
 * stop the whole tool; with none of those, the tool is out only when every window is spent (one model's own cap is
 * not the whole tool's).
 */
export function outOfCreditReason(
  usage: readonly ProviderLimitWindow[] | null | undefined,
  now = Date.now(),
  readAt?: string | number | null,
): string | null {
  if (!usage?.length) return null
  if (readAt !== undefined && readAt !== null) {
    const at = typeof readAt === 'number' ? readAt : Date.parse(readAt)
    if (Number.isFinite(at) && now - at > CREDIT_READING_MAX_AGE_MS) return null
  }
  const overall = usage.filter(w => !w.group)
  const stops = overall.length ? overall.filter(w => spent(w, now)) : usage.every(w => spent(w, now)) ? [...usage] : []
  if (!stops.length) return null
  const resets = stops.map(w => (w.resetsAt ? Date.parse(w.resetsAt) : NaN)).filter(Number.isFinite)
  if (!resets.length || resets.length < stops.length) return 'out of credit'
  // Back when the LAST spent window resets.
  const back = new Date(Math.max(...resets))
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][back.getMonth()]
  const p = (n: number) => String(n).padStart(2, '0')
  return `limit reached, back ${mon} ${back.getDate()} ${p(back.getHours())}:${p(back.getMinutes())}`
}
