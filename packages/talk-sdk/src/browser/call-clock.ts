// The call's clock: how long Live talk has been on. Pure formatting plus a ticker over an injected
// clock (no real timers in tests). The start time is the SDK's (`live.startedAt`).

/** Whole seconds in `ms`; anything that is not a finite, positive time is 0. */
const whole = (ms: number): number => (Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0)

/** `4:05`, and `1:02:09` from an hour on. Whole seconds, rounded down; a bad or negative time is `0:00`. */
export function callClock(ms: number): string {
  const s = whole(ms)
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  const two = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${two(m)}:${two(r)}` : `${m}:${two(r)}`
}

/** The same said in words, for a screen reader: `4 minutes 12 seconds`, `1 hour 2 minutes 9 seconds`, `0 seconds`. */
export function callClockWords(ms: number): string {
  const s = whole(ms)
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  const part = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`
  const out: string[] = []
  if (h > 0) out.push(part(h, 'hour'))
  if (m > 0) out.push(part(m, 'minute'))
  if (r > 0 || out.length === 0) out.push(part(r, 'second'))
  return out.join(' ')
}

export interface CallTickerDeps {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(t: unknown): void
}

/**
 * Calls `onTick(elapsedMs)` at once and then on every whole second of the call (timed from
 * `startedAt`, so it does not drift). Returns the function that stops it.
 */
export function startCallTicker(startedAt: number, onTick: (elapsedMs: number) => void, deps: CallTickerDeps): () => void {
  let timer: unknown = null
  let over = false
  const tick = () => {
    if (over) return
    const elapsed = Math.max(0, deps.now() - startedAt)
    onTick(elapsed)
    timer = deps.setTimeout(tick, 1000 - (elapsed % 1000))
  }
  tick()
  return () => { over = true; if (timer !== null) deps.clearTimeout(timer) }
}
