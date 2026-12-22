// The chat search's rules on the page, as plain functions (no DOM; the clock is injected):
//   debounce   a search is sent once typing has paused
//   stepping   up goes to an older hit, down to a newer one, round the ends
//   label      "3 of 12", "3 of 50+", "No matches"
//   reaching   what to do to show a hit: it is held, older pages must be read, or it cannot be had
//
// Hits come newest first (index 0 is the newest message).

import { normalizeQuery, worthSearching } from '../chat/view.ts'

/** Typing pause before a search is sent, in ms. */
export const SEARCH_DELAY_MS = 300
/** The most older pages read to reach one hit (200 messages each). */
export const REACH_MAX_PAGES = 40

/** Timers the debounce uses: setTimeout and clearTimeout, or a test's own. */
export interface Timers {
  set(fn: () => void, ms: number): unknown
  clear(handle: unknown): void
}
export const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: h => clearTimeout(h as ReturnType<typeof setTimeout>) }

/** `fire` runs once, `delay` ms after the last `call`; `cancel` drops a waiting one. */
export function debounce<A extends unknown[]>(fire: (...a: A) => void, delay: number, timers: Timers = realTimers) {
  let handle: unknown = null
  const cancel = () => { if (handle !== null) { timers.clear(handle); handle = null } }
  const call = (...a: A) => {
    cancel()
    handle = timers.set(() => { handle = null; fire(...a) }, delay)
  }
  return { call, cancel }
}

/** What to ask the server for what is typed: the normalised words, or null when it is too short to search. */
export function queryToSend(typed: string): string | null {
  return worthSearching(typed) ? normalizeQuery(typed) : null
}

/** The next hit: `older` (the up arrow) moves toward the past, else toward the newest; it wraps. */
export function stepIndex(count: number, index: number, older: boolean): number {
  if (count <= 0) return -1
  if (index < 0 || index >= count) return 0 // nothing chosen yet: the newest
  return (index + (older ? 1 : -1) + count) % count
}

/** The counter beside the arrows. `more`: the server held back other hits. */
export function hitLabel(count: number, index: number, more: boolean): string {
  if (count <= 0) return 'No matches'
  return `${Math.max(0, index) + 1} of ${count}${more ? '+' : ''}`
}

export type Reach = 'here' | 'load' | 'missing'

/**
 * Showing the hit `id` among the lines held (`heldIds`): it is `here`; or older pages must be
 * read (`load`) while the start is not reached (`startReached` false); or it is `missing` (the
 * start is reached and it is not there, e.g. the thread changed).
 */
export function reachHit(heldIds: readonly string[], id: string, startReached: boolean): Reach {
  if (heldIds.includes(id)) return 'here'
  return startReached ? 'missing' : 'load'
}

/** A date for "searched back to": "Nov 3", or "Nov 3, 2025" for another year. Empty when the time does not read. */
export function backLabel(ts: string | null, now: Date = new Date()): string {
  const d = ts ? new Date(ts) : null
  if (!d || Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })
}

/** What the bar says about how far an all-threads search went (null: it went everywhere, or it is not one). */
export function reachNoteAll(more: boolean, searchedBack: string | null, now?: Date): string | null {
  if (!more) return null
  const when = backLabel(searchedBack, now)
  return when ? `Searched back to ${when}.` : 'Showing the newest matches.'
}

/** A message to show when an agent's chat opens: a hit of the search on Home. */
export interface FoundMessage { id: string; thread: string }

/** The address of an agent's chat at a found message. */
export const foundHref = (agent: string, found: FoundMessage): string =>
  `/bot/${encodeURIComponent(agent)}?${new URLSearchParams({ msg: found.id, thread: found.thread })}`

/** The message an address names (its query), if it names one. */
export function foundIn(query: URLSearchParams): FoundMessage | undefined {
  const id = query.get('msg'), thread = query.get('thread')
  return id && thread ? { id, thread } : undefined
}
