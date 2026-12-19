// How a Board lane is ordered, what a card says about its dates, and how many Done cards show.
// Pure: the page sorts what the daemon sent (the files and the API keep their own order), nothing
// here reads the clock (the page passes `now`) or the DOM, and the tests compile it as it is.
//
// THE KEY IS A CONTRACT: sya:board-sort = 'queue' | 'priority' | 'newest' | 'oldest' | 'title'
// (one choice for every bot's board on this device; anything else reads back as the default).

import { byPosition, compareIds, isWaitingOnYou, PRIORITIES, priorityOf, type BoardTask } from '../lib/bot/board-model.ts'
import { relative } from './format.ts'

export const SORT_KEY = 'sya:board-sort'

export const SORT_MODES = ['queue', 'priority', 'newest', 'oldest', 'title'] as const
export type SortMode = (typeof SORT_MODES)[number]
export const DEFAULT_SORT: SortMode = 'queue'

/** What each choice is called in the control, and what it does, in a line a phone can show. */
export const SORT_INFO: Record<SortMode, { label: string; hint: string }> = {
  queue: { label: 'Queue', hint: 'Done top to bottom. Open a card to move it' },
  priority: { label: 'Priority', hint: 'Yours first, then high to low, then last updated' },
  newest: { label: 'Newest', hint: 'Last updated first' },
  oldest: { label: 'Oldest first', hint: 'Created first' },
  title: { label: 'Title (A to Z)', hint: 'By title' },
}

export const isSortMode = (v: unknown): v is SortMode => typeof v === 'string' && (SORT_MODES as readonly string[]).includes(v)

interface KVLike { get(key: string): string | null; set(key: string, value: string): void }

/** The remembered choice; nothing saved, or something that is not a choice, is the default. */
export function readSort(kv: KVLike): SortMode {
  const v = kv.get(SORT_KEY)
  return isSortMode(v) ? v : DEFAULT_SORT
}

export const writeSort = (kv: KVLike, mode: SortMode): void => kv.set(SORT_KEY, mode)

// ---------------------------------------------------------------- dates

/**
 * A date as the task files write it ("2026-12-05 20:41", "2026-12-05", or ISO with a T and a
 * zone) as milliseconds, or null when it is empty or not a real date (month 13, "soon").
 * One written without a zone is local time, as Backlog.md writes it, date-only included.
 */
export function parseTaskDate(s: string | undefined): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec((s ?? '').trim())
  if (!m) return null
  const [y, mo, d, h, mi, se] = [m[1], m[2], m[3], m[4] ?? '0', m[5] ?? '0', m[6] ?? '0'].map(Number) as [number, number, number, number, number, number]
  const zone = m[7]
  const date = zone ? new Date(Date.UTC(y, mo - 1, d, h, mi, se)) : new Date(y, mo - 1, d, h, mi, se)
  const ok = zone
    ? date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d && h < 24 && mi < 60 && se < 60
    : date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d && h < 24 && mi < 60 && se < 60
  if (!ok) return null
  if (!zone || zone === 'Z') return date.getTime()
  const sign = zone[0] === '-' ? -1 : 1
  const digits = zone.slice(1).replace(':', '')
  return date.getTime() - sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2))) * 60_000
}

/** When a task was last touched: its updated date, else its created date. */
export const updatedAt = (t: Pick<BoardTask, 'updated' | 'created'>): number | null => parseTaskDate(t.updated) ?? parseTaskDate(t.created)
/** When a task was made: its created date, else its updated date. */
export const createdAt = (t: Pick<BoardTask, 'updated' | 'created'>): number | null => parseTaskDate(t.created) ?? parseTaskDate(t.updated)

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const two = (n: number) => String(n).padStart(2, '0')

/** "Dec 3", or "Dec 3, 2025" in another year than `now`'s. Local time, like the dates themselves. */
export function shortDate(ms: number, now: number): string {
  const d = new Date(ms)
  const sameYear = d.getFullYear() === new Date(now).getFullYear()
  return `${MONTHS[d.getMonth()]} ${d.getDate()}${sameYear ? '' : `, ${d.getFullYear()}`}`
}

/** "Dec 5, 2026, 20:41": for the sheet. A task file with no clock time ("2026-12-05") has none shown. */
export function fullDate(s: string | undefined): string {
  const ms = parseTaskDate(s)
  if (ms === null) return ''
  const d = new Date(ms)
  const day = `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`
  return /^\d{4}-\d{2}-\d{2}$/.test((s ?? '').trim()) ? day : `${day}, ${two(d.getHours())}:${two(d.getMinutes())}`
}

/** Within this long, a change reads as "3h 5m ago"; older, as the day it was. */
const RELATIVE_FOR_MS = 7 * 24 * 3_600_000

export interface DatePart { kind: 'updated' | 'created'; text: string }

/**
 * What a card says about when: "updated 2h 5m ago" and "created Dec 3", as parts so the one the
 * order follows can be marked. Both the same moment: only "created". One missing or not a date:
 * only the other. None: nothing (an empty list), never a placeholder.
 */
export function dateParts(t: Pick<BoardTask, 'updated' | 'created'>, now: number): DatePart[] {
  const u = parseTaskDate(t.updated)
  const c = parseTaskDate(t.created)
  const parts: DatePart[] = []
  if (u !== null && u !== c) {
    const age = now - u
    // The helper says "2h 0m ago" and "3d 0h ago"; a card has no room for the zero.
    const ago = age >= 0 && age < RELATIVE_FOR_MS ? relative(new Date(u).toISOString(), now).replace(/ 0[hm] ago$/, ' ago') : ''
    parts.push({ kind: 'updated', text: `updated ${ago === 'now' ? 'just now' : ago || shortDate(u, now)}` })
  }
  if (c !== null) parts.push({ kind: 'created', text: `created ${shortDate(c, now)}` })
  return parts
}

/** Both dates of a task in full, as the sheet shows them: only "created" when they are the same moment, nothing when neither is a date. */
export function fullDates(t: Pick<BoardTask, 'updated' | 'created'>): string[] {
  const [c, u] = [parseTaskDate(t.created), parseTaskDate(t.updated)]
  return [...(c !== null ? [`Created ${fullDate(t.created)}`] : []), ...(u !== null && u !== c ? [`Last updated ${fullDate(t.updated)}`] : [])]
}

/** The same as one line, parts joined with " · ". */
export const dateLine = (t: Pick<BoardTask, 'updated' | 'created'>, now: number): string => dateParts(t, now).map(p => p.text).join(' · ')

// ---------------------------------------------------------------- order

/** Later first; a card with no date after those that have one. */
const later = (a: number | null, b: number | null): number => (a === b ? 0 : a === null ? 1 : b === null ? -1 : b - a)
/** Earlier first; no date last. */
const earlier = (a: number | null, b: number | null): number => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a - b)

const rank = (t: BoardTask): number => PRIORITIES.indexOf(priorityOf(t.priority))
/** Waits on the person (the one rule, isWaitingOnYou: a commitment they owe does not). */
const forHuman = (t: BoardTask): boolean => isWaitingOnYou(t)
const byTitle = (a: BoardTask, b: BoardTask): number => a.title.trim().localeCompare(b.title.trim(), 'en', { numeric: true, sensitivity: 'base' })

/**
 * One lane's cards in the order a choice gives. `finished`: this is the Done lane, where Queue and Priority
 * are the last-updated order (what was finished matters by when, not by how urgent it had been or where it stood).
 * A new array; every order ends on the id, so a tie never shuffles between polls.
 */
export function sortLane(cards: readonly BoardTask[], mode: SortMode, finished = false): BoardTask[] {
  const by = (cmp: (a: BoardTask, b: BoardTask) => number) => [...cards].sort((a, b) => cmp(a, b) || compareIds(a.id, b.id))
  switch (mode) {
    // The queue is Backlog.md's own order (ordinal, then priority, then id): what a bot's work is done in.
    // The Done lane is not a queue: newest finished first.
    case 'queue': return finished ? by((a, b) => later(updatedAt(a), updatedAt(b))) : [...cards].sort(byPosition)
    case 'newest': return by((a, b) => later(updatedAt(a), updatedAt(b)))
    case 'oldest': return by((a, b) => earlier(createdAt(a), createdAt(b)))
    case 'title': return by(byTitle)
    case 'priority':
      return finished
        ? by((a, b) => later(updatedAt(a), updatedAt(b)))
        : by((a, b) => Number(forHuman(b)) - Number(forHuman(a)) || rank(b) - rank(a) || later(updatedAt(a), updatedAt(b)))
  }
}

/** The date a choice's order follows, for the card to mark: Newest and a Done lane by when it was last updated, Oldest by when it was made. */
export function followedDate(mode: SortMode, finished: boolean): 'updated' | 'created' | null {
  return mode === 'newest' || (mode === 'priority' && finished) ? 'updated' : mode === 'oldest' ? 'created' : null
}

/** Whether a lane's cards can be put in another place within it: the Queue's lanes, not Done (which is by date). */
export const reorderable = (mode: SortMode, finished: boolean): boolean => mode === 'queue' && !finished

/** The ways a card in the queue moves by one action from its sheet. */
export type QueueStep = 'up' | 'down' | 'top'

/**
 * Where a card goes for a step: its place among the lane's OTHER cards (the number the daemon's
 * `move` takes), or null when it is already there (the top card cannot go up, the last cannot go down).
 */
export function queueIndex(lane: readonly { id: string }[], id: string, step: QueueStep): number | null {
  const at = lane.findIndex(t => t.id === id)
  if (at < 0) return null
  if (step === 'down') return at < lane.length - 1 ? at + 1 : null
  return at > 0 ? (step === 'top' ? 0 : at - 1) : null
}

/** How many Done cards show before "Show all". */
export const DONE_SHOWN = 10

/** The cards a lane draws: all of them, or in a long Done lane the first `limit` until it is expanded. `hidden` is how many are left out. */
export function cutLane<T>(cards: readonly T[], finished: boolean, expanded: boolean, limit = DONE_SHOWN): { shown: T[]; hidden: number } {
  if (!finished || expanded || cards.length <= limit) return { shown: [...cards], hidden: 0 }
  return { shown: cards.slice(0, limit), hidden: cards.length - limit }
}
