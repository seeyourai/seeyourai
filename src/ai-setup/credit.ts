// Is an AI tool out of credit? Read from the usage windows its meter already reported (ToolSetup.usage), never a new
// poll. Unknown is not empty: no reading, an old reading or no windows all answer "not known out", so the tool stays on.
// No imports of Node: the dashboard uses it too.

import type { ProviderLimitWindow } from '../plan/view.ts'

/** A reading older than this no longer says the tool is out (the meter is read about once a minute). */
export const CREDIT_READING_MAX_AGE_MS = 15 * 60_000

/** A window is spent when nothing remains and its reset has not come yet (no reset time: still spent). */
function spent(w: ProviderLimitWindow, now: number): boolean {
  if (!(w.remainingPct <= 0)) return false
  const reset = w.resetsAt ? Date.parse(w.resetsAt) : NaN
  return !Number.isFinite(reset) || reset > now
}

/**
 * The windows stopping the whole tool. Tool-wide windows (no model group) each stop it. Without those,
 * the tool is out only when every window is spent.
 */
export function outOfCreditWindows(
  usage: readonly ProviderLimitWindow[] | null | undefined,
  now = Date.now(),
  readAt?: string | number | null,
): readonly ProviderLimitWindow[] {
  if (!usage?.length) return []
  if (readAt !== undefined && readAt !== null) {
    const at = typeof readAt === 'number' ? readAt : Date.parse(readAt)
    if (Number.isFinite(at) && now - at > CREDIT_READING_MAX_AGE_MS) return []
  }
  const overall = usage.filter(w => !w.group)
  return overall.length ? overall.filter(w => spent(w, now)) : usage.every(w => spent(w, now)) ? usage : []
}

/** Why the tool cannot take work now, or null when it can or the meter is unknown. */
export function outOfCreditReason(
  usage: readonly ProviderLimitWindow[] | null | undefined,
  now = Date.now(),
  readAt?: string | number | null,
): string | null {
  const stops = outOfCreditWindows(usage, now, readAt)
  if (!stops.length) return null
  const resets = stops.map(w => (w.resetsAt ? Date.parse(w.resetsAt) : NaN)).filter(Number.isFinite)
  if (!resets.length || resets.length < stops.length) return 'out of credit'
  // Back when the LAST spent window resets.
  return `limit reached, back ${backWords(Math.max(...resets))}`
}

/** "Dec 15 22:34", on the clock of whoever reads it. */
export function backWords(at: number): string {
  const back = new Date(at)
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][back.getMonth()]
  const p = (n: number) => String(n).padStart(2, '0')
  return `${mon} ${back.getDate()} ${p(back.getHours())}:${p(back.getMinutes())}`
}

/** Under this share left, a tool still works but a tier route that names it goes to the back. */
export const LOW_CREDIT_PCT = 10

/**
 * Why a tool is nearly out ("7% left"), or null: some window that stops the whole tool has under 10% left (and is not spent:
 * that is outOfCreditReason). Unknown or old readings name nothing, as there.
 */
export function lowCreditReason(
  usage: readonly ProviderLimitWindow[] | null | undefined,
  now = Date.now(),
  readAt?: string | number | null,
): string | null {
  if (!usage?.length || outOfCreditReason(usage, now, readAt)) return null
  if (readAt !== undefined && readAt !== null) {
    const at = typeof readAt === 'number' ? readAt : Date.parse(readAt)
    if (Number.isFinite(at) && now - at > CREDIT_READING_MAX_AGE_MS) return null
  }
  const overall = usage.filter(w => !w.group)
  const low = (overall.length ? overall : usage).filter(w => w.remainingPct > 0 && w.remainingPct < LOW_CREDIT_PCT)
  if (!low.length) return null
  return `${Math.round(Math.min(...low.map(w => w.remainingPct)))}% left`
}
