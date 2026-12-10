// An agent's context window: CONTEXT_WINDOW_TOKENS in its .env becomes Claude Code's
// `--autocompact <tokens>` at launch (lib/bot/config.ts). Unset = Claude Code's own default.
// Claude Code only: another tool ignores it. Takes effect at the agent's next restart.

export const CONTEXT_WINDOW_KEY = 'CONTEXT_WINDOW_TOKENS'
export const MIN_CONTEXT_WINDOW = 100_000
export const MAX_CONTEXT_WINDOW = 1_000_000
/** At or over this window, an idle clear/compact should land before the cache goes cold. */
export const BIG_WINDOW_TOKENS = 400_000
/** Minutes of idle that lands inside the roughly one-hour prompt cache with room to spare. */
export const BIG_WINDOW_IDLE_MINUTES = 45

/** The window in tokens, or null when unset. Throws a plain message for a value that is not allowed. */
export function parseContextWindow(raw: string | undefined): number | null {
  const v = (raw ?? '').trim()
  if (!v) return null
  const n = /^\d+$/.test(v) ? Number(v) : NaN
  if (!Number.isInteger(n) || n < MIN_CONTEXT_WINDOW || n > MAX_CONTEXT_WINDOW) {
    throw new Error(`${CONTEXT_WINDOW_KEY} must be a whole number of tokens from ${MIN_CONTEXT_WINDOW} to ${MAX_CONTEXT_WINDOW} (got "${v}")`)
  }
  return n
}

/** Same, but an unusable value reads as unset (the UI and the launch must not throw). */
export function contextWindowOf(raw: string | undefined): number | null {
  try { return parseContextWindow(raw) } catch { return null }
}

/** BOT_CMD plus `--autocompact <n>` when the agent sets a window and BOT_CMD does not already name the flag. */
export function contextWindowLaunchCmd(botCmd: string, raw: Readonly<Record<string, string | undefined>>): string {
  const n = contextWindowOf(raw[CONTEXT_WINDOW_KEY])
  if (n === null || /(^|\s)--autocompact(\s|=)/.test(botCmd)) return botCmd
  return `${botCmd} --autocompact ${n}`
}

export const windowLabel = (n: number): string => (n >= 1_000_000 ? `${n / 1_000_000}M` : `${Math.round(n / 1000)}k`)

/** The hint for a big window with Clear when idle on at a time that may land after the cache is cold; null = nothing to say. */
export function bigWindowHint(window: number | null, idleMinutes: number): string | null {
  if (window === null || window < BIG_WINDOW_TOKENS || idleMinutes <= 0 || idleMinutes <= BIG_WINDOW_IDLE_MINUTES) return null
  return `A ${windowLabel(window)} window is expensive to re-send. Clearing or compacting after ${BIG_WINDOW_IDLE_MINUTES} min lands before the cache goes cold; ${idleMinutes} min may not.`
}
