// What a held canvas does on its own, as one pure rule (no DOM, no store, no clock: `now` is passed in):
//   open   - it pops up by itself (new to this viewer: not closed, and recent)
//   bar    - it stays put away, with the "Show canvas" bar above the composer (not closed, a little old)
//   hidden - nothing offered here (closed by the person, or too old); the agent's menu still brings it back
// A canvas the person closed stays closed until the agent shows something new (store.ts `shown`).

export type Presence = 'open' | 'bar' | 'hidden'

/** A canvas set within this long ago may open by itself. */
export const AUTO_OPEN_MS = 30 * 60_000
/** Older than this, not even the bar is drawn (the menu still reaches it). */
export const BAR_MAX_MS = 3 * 60 * 60_000

export function presence(a: { held: boolean; dismissed: boolean; ts: string; now: number; forced?: boolean }): Presence {
  if (!a.held) return 'hidden'
  if (a.forced) return 'open'
  if (a.dismissed) return 'hidden'
  const t = Date.parse(a.ts)
  // A time that is not one cannot be called old.
  const age = Number.isFinite(t) ? Math.max(0, a.now - t) : 0
  if (age <= AUTO_OPEN_MS) return 'open'
  return age <= BAR_MAX_MS ? 'bar' : 'hidden'
}
