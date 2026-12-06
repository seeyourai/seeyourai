// "Right now" on a bot's page: what it is working on, what runs for it, what it finished today and
// what is next, worked out from what the dashboard already reads (the bot's board, its board feed,
// and the fleet's sub-agent count). Pure, with no React in it, so the tests compile it; the panel
// and the phone's one line are components/RightNow.tsx.

import { isDone, type Board } from '../lib/bot/board-model.ts'
import type { FeedEvent } from '../lib/bot/board-feed-event.ts'
import { updatedAt } from './board-sort.ts'
import { botTabHref, taskHref } from './bot-tabs.ts'

/** Rows "Up next" and "Just finished" show. */
export const NEXT_ROWS = 3
export const FINISHED_ROWS = 3
/** One browser-wide key: the panel folded away on this device. */
export const COLLAPSED_KEY = 'sya:right-now'

export interface RightNowCard {
  id: string
  title: string
  /** The card's page. */
  href: string
  /** When: started (from the board feed), else last updated, else finished (Done). Absent: not a date. */
  at?: { kind: 'started' | 'updated' | 'finished'; ms: number }
}

export interface RightNow {
  /** In Progress, in the board's order. */
  working: RightNowCard[]
  /** Sub-agents running in its session, as the fleet counts them (0 when not known). */
  running: number
  /** Done today (the viewer's day), newest first, capped at FINISHED_ROWS. */
  finished: RightNowCard[]
  /** How many were finished today in all. */
  finishedCount: number
  /** The first NEXT_ROWS of the queue (To Do, in queue order). */
  next: RightNowCard[]
  /** The queue's true length. */
  queued: number
  /** The bot's Board tab: "Show all", and where the phone's line goes. */
  boardHref: string
}

const lane = (status: string) => status.trim().toLowerCase()
const sameDay = (a: number, b: number) => {
  const x = new Date(a), y = new Date(b)
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate()
}

/** When each card last moved into In Progress, from the feed (newest first, as the daemon sends it). */
function startedAt(feed: readonly FeedEvent[] | undefined): Map<string, number> {
  const out = new Map<string, number>()
  for (const e of feed ?? []) {
    if (e.kind !== 'status' || lane(e.to ?? '') !== 'in progress' || out.has(e.id)) continue
    const ms = Date.parse(e.ts)
    if (Number.isFinite(ms)) out.set(e.id, ms)
  }
  return out
}

/**
 * What the panel shows for one bot. `board` null (not read yet) gives nothing. The lanes are the ones
 * Home's "Working on now" and "Queue" read (lib/bot/board-work.ts): In Progress and To Do by name,
 * and Done as the board defines it.
 */
export function rightNowOf(bot: string, board: Board | null, now: number, o: { feed?: readonly FeedEvent[]; agents?: number } = {}): RightNow {
  const boardHref = botTabHref(bot, 'board')
  const empty: RightNow = { working: [], running: 0, finished: [], finishedCount: 0, next: [], queued: 0, boardHref }
  if (!board) return { ...empty, running: Math.max(0, o.agents ?? 0) }
  const card = (t: Board['tasks'][number], at?: RightNowCard['at']): RightNowCard => ({ id: t.id, title: t.title, href: taskHref(bot, t.id), ...(at ? { at } : {}) })
  const started = startedAt(o.feed)
  const working = board.tasks.filter(t => lane(t.status) === 'in progress').map(t => {
    const s = started.get(t.id)
    const u = updatedAt(t)
    return card(t, s !== undefined ? { kind: 'started', ms: s } : u !== null ? { kind: 'updated', ms: u } : undefined)
  })
  const queue = board.tasks.filter(t => lane(t.status) === 'to do')
  const done = board.tasks
    .filter(t => isDone(t.status, board.statuses))
    .map(t => ({ t, ms: updatedAt(t) }))
    .filter((x): x is { t: typeof x.t; ms: number } => x.ms !== null && x.ms <= now + 60_000 && sameDay(x.ms, now))
    .sort((a, b) => b.ms - a.ms)
  return {
    working,
    running: Math.max(0, o.agents ?? 0),
    finished: done.slice(0, FINISHED_ROWS).map(x => card(x.t, { kind: 'finished', ms: x.ms })),
    finishedCount: done.length,
    next: queue.slice(0, NEXT_ROWS).map(t => card(t)),
    queued: queue.length,
    boardHref,
  }
}

/** Whether there is anything to show at all: an idle bot gets no panel. */
export const hasAnything = (r: RightNow): boolean => r.working.length > 0 || r.running > 0 || r.finished.length > 0 || r.queued > 0

/** "18 min", "2 h 5 min", "3 days": how long ago, short. */
export function shortAgo(ms: number, now: number): string {
  const min = Math.max(0, Math.floor((now - ms) / 60_000))
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`
  const d = Math.floor(h / 24)
  return d === 1 ? '1 day' : `${d} days`
}

/** What a card says about when, in plain words: "started 18 min ago", "updated 2 h ago", "2 h ago". */
export function whenText(at: RightNowCard['at'], now: number): string {
  if (!at) return ''
  const ago = shortAgo(at.ms, now)
  const tail = ago === 'just now' ? ago : `${ago} ago`
  return at.kind === 'finished' ? tail : `${at.kind} ${tail}`
}

/**
 * The phone's one line above the chat: what it is on and how many wait. Null when it has neither,
 * so nothing is drawn. "Working on: Order batteries · 3 queued", "Working on: A +1 more", "3 queued".
 */
export function lineText(r: RightNow): string | null {
  const parts: string[] = []
  const [first, ...rest] = r.working
  if (first) parts.push(`Working on: ${first.title}${rest.length ? ` +${rest.length} more` : ''}`)
  if (r.queued) parts.push(`${r.queued} queued`)
  return parts.length ? parts.join(' · ') : null
}

/** Whether the panel was folded away on this device; anything unreadable is open. */
export function readCollapsed(store?: Pick<Storage, 'getItem'> | null): boolean {
  try {
    const s = store === undefined ? (typeof localStorage === 'undefined' ? null : localStorage) : store
    return s?.getItem(COLLAPSED_KEY) === 'closed'
  } catch { return false }
}

export function writeCollapsed(collapsed: boolean, store?: Pick<Storage, 'setItem' | 'removeItem'> | null): void {
  try {
    const s = store === undefined ? (typeof localStorage === 'undefined' ? null : localStorage) : store
    if (collapsed) s?.setItem(COLLAPSED_KEY, 'closed')
    else s?.removeItem(COLLAPSED_KEY)
  } catch { /* not remembered */ }
}
