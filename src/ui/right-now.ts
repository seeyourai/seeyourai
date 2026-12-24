// "Right now" on a bot's page: what it is working on, what runs for it, what it finished today and
// what is next, worked out from what the dashboard already reads (the bot's board, its board feed,
// and the fleet's sub-agent count). Pure, with no React in it, so the tests compile it; the panel
// is components/RightNow.tsx.

import { isDone, isWaitingOnYou, type Board } from '../lib/core/board-model.ts'
import type { FeedEvent } from '../board/view.ts'
import { updatedAt } from './board-sort.ts'
import { botTabHref, taskHref } from '../lib/core/bot-tabs.ts'
import type { RunRecordJob } from '../workers/view.ts'
import { computerLabel } from '../lib/core/local-worker.ts'

/** Rows "Up next" and "Just finished" show. */
export const NEXT_ROWS = 3
export const FINISHED_ROWS = 3
/** One browser-wide key: the panel opened or closed by the owner on this device. */
export const PANEL_KEY = 'sya:right-now'

export interface RightNowCard {
  id: string
  title: string
  /** The card's page. */
  href: string
  /** The card waits on the person (assigned to them, or labelled needs-you). */
  waiting?: true
  /** When: started (from the board feed), else last updated, else finished (Done). Absent: not a date. */
  at?: { kind: 'started' | 'updated' | 'finished'; ms: number }
}

/** The parts of a helper (api.ts Helper) the list reads. */
export interface HelperLike { id: string; description: string | null; agentType: string | null; startedAt: string; running: boolean }

/** One thing running for the bot right now: a helper (sub-agent) in its session, or a job on a computer. */
export interface RunningItem {
  id: string
  kind: 'helper' | 'job'
  /** What it is doing, in a few words. */
  label: string
  /** Which agent or computer: a helper's kind of agent, a job's "on <computer>". */
  who: string
  /** When it started (ms). */
  since: number
  /** A job's id: tapping its row opens its page (components/JobPage.tsx). Helpers have none. */
  jobId?: string
}

/** The run a row opens when tapped: a job's id; null for a helper (not tappable yet). */
export const openJobId = (i: RunningItem): string | null => (i.kind === 'job' && i.jobId ? i.jobId : null)

/** The panel's sections that are one line until opened. */
export type FoldSection = 'running' | 'finished' | 'next'
/** One browser-wide key each: the section was opened on this device (closed unless opened). */
export const foldKey = (s: FoldSection): string => `sya:right-now-${s}`

/**
 * The live list from the bot's helpers (what its session is running) and its jobs (what workers run for it).
 * `helpers` null = not readable (a chat-only device, or not answered): the list is unknown, so null.
 * Finished and queued work is left out; the longest-running is first.
 */
export function runningOf(helpers: readonly HelperLike[] | null, jobs: readonly RunRecordJob[] | null): RunningItem[] | null {
  if (helpers === null) return null
  const out: RunningItem[] = []
  for (const h of helpers) {
    if (!h.running) continue
    const since = Date.parse(h.startedAt)
    out.push({ id: `helper:${h.id}`, kind: 'helper', label: h.description ?? h.agentType ?? 'Helper', who: h.agentType ?? 'helper', since: Number.isFinite(since) ? since : 0 })
  }
  for (const j of jobs ?? []) {
    if (j.outcome || (j.status !== 'claimed' && j.status !== 'running')) continue
    out.push({ id: `job:${j.id}`, kind: 'job', jobId: j.id, label: j.card ? `Job for ${j.card.id}` : 'Job', who: `on ${computerLabel(j.worker)}`, since: j.startedAt ?? j.claimedAt ?? j.createdAt })
  }
  return out.sort((a, b) => a.since - b.since)
}

type Read = Pick<Storage, 'getItem'> | null
type Write = Pick<Storage, 'setItem' | 'removeItem'> | null
const device = (): Storage | null => (typeof localStorage === 'undefined' ? null : localStorage)

export function readFoldOpen(section: FoldSection, store?: Read): boolean {
  try { return (store === undefined ? device() : store)?.getItem(foldKey(section)) === 'open' } catch { return false }
}

export function writeFoldOpen(section: FoldSection, open: boolean, store?: Write): void {
  try {
    const s = store === undefined ? device() : store
    if (open) s?.setItem(foldKey(section), 'open')
    else s?.removeItem(foldKey(section))
  } catch { /* not remembered */ }
}

export interface RightNow {
  /** In Progress, in the board's order. */
  working: RightNowCard[]
  /** How many things are running for it: the live list's length, else the fleet's sub-agent count (0 when not known). */
  running: number
  /** The live list, or null when it could not be read (then only the count is known). */
  runningItems: RunningItem[] | null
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
 * Home's "Working on now" and "Queue" read (board/work.ts): In Progress and To Do by name,
 * and Done as the board defines it.
 */
export function rightNowOf(bot: string, board: Board | null, now: number, o: { feed?: readonly FeedEvent[]; agents?: number; items?: RunningItem[] | null } = {}): RightNow {
  const boardHref = botTabHref(bot, 'board')
  const items = o.items ?? null
  const running = items ? items.length : Math.max(0, o.agents ?? 0)
  const empty: RightNow = { working: [], running, runningItems: items, finished: [], finishedCount: 0, next: [], queued: 0, boardHref }
  if (!board) return empty
  const card = (t: Board['tasks'][number], at?: RightNowCard['at']): RightNowCard => ({ id: t.id, title: t.title, href: taskHref(bot, t.id), ...(isWaitingOnYou(t) ? { waiting: true as const } : {}), ...(at ? { at } : {}) })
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
    running,
    runningItems: items,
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

/** What the owner chose on this device: open or closed. Null = never chosen (or unreadable): the room there is decides (panel-widths.ts rightNowOpens). */
export function readPanelChoice(store?: Read): 'open' | 'closed' | null {
  try {
    const v = (store === undefined ? device() : store)?.getItem(PANEL_KEY)
    return v === 'open' || v === 'closed' ? v : null
  } catch { return null }
}

export function writePanelChoice(choice: 'open' | 'closed', store?: Pick<Storage, 'setItem'> | null): void {
  try { (store === undefined ? device() : store)?.setItem(PANEL_KEY, choice) } catch { /* not remembered */ }
}
