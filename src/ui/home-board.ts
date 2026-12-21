// Home's Board view: one board across every bot, in three lanes: Now (In Progress), Queue (To Do)
// and Done. Pure, with no React and no clock: the page passes what GET /api/board/work read
// (this computer's bots, and the other computers' beside them) and the tests compile it as it is.
//
// THE KEY IS A CONTRACT: sya:home-view = 'feed' | 'list' | 'board' (what Home shows: the feed, the agents, or the board;
// nothing chosen opens on the Feed when it has something recent, else on the Agents list: homeViewFor).
//
// Order: a card that waits on the person is first in its lane (high priority first among them); then
// Now by priority, Queue by place in its bot's queue (every bot's next card before any bot's second,
// so no bot's long queue buries the rest), Done newest first.

import { priorityOf, type Priority } from '../lib/core/board-model.ts'
import { cutLane, parseTaskDate } from './board-sort.ts'

/** What is read of one bot's work (api.ts BotWork, which the tests' compile cannot load): its cards in each lane and the true counts. */
export interface BotWork {
  bot: string; host?: string
  now: { id: string; title: string; priority?: string; waiting?: boolean }[]
  queue: { id: string; title: string; priority?: string; waiting?: boolean; position?: number }[]
  done?: { id: string; title: string; updated?: string }[]
  counts: { now: number; queue: number; done?: number; waiting?: number }
}

export const VIEW_KEY = 'sya:home-view'
export const HOME_VIEWS = ['feed', 'list', 'board'] as const
export type HomeViewMode = (typeof HOME_VIEWS)[number]

interface KVLike { get(key: string): string | null; set(key: string, value: string): void }

/** What the owner chose on this device, or null when nothing (or anything unknown) is stored. */
export const storedHomeView = (kv: KVLike): HomeViewMode | null => { const v = kv.get(VIEW_KEY); return v === 'feed' || v === 'board' || v === 'list' ? v : null }

/**
 * What Home shows: the owner's own choice when there is one. With none, the Feed only once it is known to have something
 * recent; until then (still reading, could not read, or a new install with nothing yet) the Agents list, so a first run
 * never lands on an empty page with no agent in sight.
 */
export const homeViewFor = (stored: HomeViewMode | null, feedRecent: boolean | null): HomeViewMode => stored ?? (feedRecent ? 'feed' : 'list')

/** The stored choice, else the Agents list (homeViewFor with no feed read yet). */
export const readHomeView = (kv: KVLike): HomeViewMode => homeViewFor(storedHomeView(kv), null)

export const writeHomeView = (kv: KVLike, v: HomeViewMode): void => kv.set(VIEW_KEY, v)

export const LANES = ['now', 'queue', 'done'] as const
export type Lane = (typeof LANES)[number]
export const LANE_TITLE: Record<Lane, string> = { now: 'Now', queue: 'Queue', done: 'Done' }
/** Cards a lane shows before "Show more". */
export const LANE_SHOWN: Record<Lane, number> = { now: 8, queue: 8, done: 5 }

export interface HomeCard {
  /** Unique across computers and bots. */
  key: string
  bot: string
  host?: string
  id: string
  title: string
  lane: Lane
  priority: Priority
  /** It is assigned to the person. */
  waiting: boolean
  /** Place in its bot's queue, from 1 (Queue lane only). */
  position?: number
  updated?: string
}

/** One bot's name on a computer: the chip key and what keeps same-named bots on two computers apart. */
export const botKey = (b: { bot: string; host?: string }): string => `${b.host ?? ''}/${b.bot}`

/** Every card of the bots given, unordered. A computer on an older version sends no priority, waiting or Done: those cards just have none. */
export function cardsOf(work: readonly BotWork[]): HomeCard[] {
  const out: HomeCard[] = []
  for (const b of work) {
    const base = { bot: b.bot, ...(b.host ? { host: b.host } : {}) }
    const make = (lane: Lane, t: { id: string; title: string; priority?: string; waiting?: boolean; position?: number; updated?: string }, i: number): HomeCard => ({
      ...base, key: `${botKey(b)}/${lane}/${t.id || i}`, id: t.id, title: t.title, lane,
      priority: priorityOf(t.priority), waiting: t.waiting === true,
      ...(lane === 'queue' ? { position: t.position ?? i + 1 } : {}),
      ...(t.updated ? { updated: t.updated } : {}),
    })
    b.now.forEach((t, i) => out.push(make('now', t, i)))
    b.queue.forEach((t, i) => out.push(make('queue', t, i)))
    ;(b.done ?? []).forEach((t, i) => out.push(make('done', { ...t, waiting: false }, i)))
  }
  return out
}

const RANK: Record<Priority, number> = { none: 0, low: 1, medium: 2, high: 3 }

/** The cards of one lane, in the order the lane is read. Stable: equal cards keep the order the bots came in. */
export function orderLane(cards: readonly HomeCard[], lane: Lane): HomeCard[] {
  const all = cards.filter(c => c.lane === lane).map((c, n) => ({ c, n }))
  const when = (c: HomeCard) => parseTaskDate(c.updated) ?? -Infinity
  const rest = (a: { c: HomeCard; n: number }, b: { c: HomeCard; n: number }): number =>
    lane === 'queue' ? (a.c.position ?? 0) - (b.c.position ?? 0) || RANK[b.c.priority] - RANK[a.c.priority]
      : lane === 'now' ? RANK[b.c.priority] - RANK[a.c.priority]
        : when(b.c) - when(a.c)
  return all.sort((a, b) => Number(b.c.waiting) - Number(a.c.waiting) || (a.c.waiting && b.c.waiting ? RANK[b.c.priority] - RANK[a.c.priority] : 0) || rest(a, b) || a.n - b.n).map(e => e.c)
}

/** A bot with something on the board, for the filter chips. */
export interface BoardBot { key: string; bot: string; host?: string; count: number; waiting: number }

/** The bots that have cards, in the order given, with how many each has and how many wait on the person. */
export function botsOnBoard(cards: readonly HomeCard[]): BoardBot[] {
  const m = new Map<string, BoardBot>()
  for (const c of cards) {
    const k = botKey(c)
    const e = m.get(k) ?? { key: k, bot: c.bot, ...(c.host ? { host: c.host } : {}), count: 0, waiting: 0 }
    e.count++
    if (c.waiting) e.waiting++
    m.set(k, e)
  }
  return [...m.values()]
}

/** The true number of cards in each lane (the bots' own counts, which can be more than were listed), for the lanes' headings. */
export function laneTotals(work: readonly BotWork[], only?: string | null): Record<Lane, number> {
  const t = { now: 0, queue: 0, done: 0 }
  for (const b of work) {
    if (only && botKey(b) !== only) continue
    t.now += Math.max(b.counts.now, b.now.length)
    t.queue += Math.max(b.counts.queue, b.queue.length)
    t.done += Math.max(b.counts.done ?? 0, b.done?.length ?? 0)
  }
  return t
}

export interface BoardLanes {
  lane: Lane
  /** The cards drawn (the first LANE_SHOWN until opened). */
  shown: HomeCard[]
  /** Cards listed and not drawn: what "Show more" opens. */
  hidden: number
  /** The true count, which can be above what was listed; the difference is only on the bots' own boards. */
  total: number
}

/** The three lanes for the bots given: one bot only when `only` is its key, each lane ordered and cut. */
export function homeLanes(work: readonly BotWork[], opts: { only?: string | null; open?: ReadonlySet<Lane> } = {}): BoardLanes[] {
  const cards = cardsOf(work).filter(c => !opts.only || botKey(c) === opts.only)
  const totals = laneTotals(work, opts.only)
  return LANES.map(lane => {
    const ordered = orderLane(cards, lane)
    const { shown, hidden } = cutLane(ordered, true, opts.open?.has(lane) ?? false, LANE_SHOWN[lane])
    return { lane, shown, hidden, total: Math.max(totals[lane], ordered.length) }
  })
}

/** Cards waiting on the person: the true number (the agents' own counts, the one the waiting list shows) and how many of them are listed
 *  here, which is fewer when an agent has more cards than it lists. An older version sends no count: its listed ones are counted. */
export function waitingTotals(work: readonly BotWork[], only?: string | null): { total: number; listed: number } {
  const t = { total: 0, listed: 0 }
  for (const b of work) {
    if (only && botKey(b) !== only) continue
    const listed = [...b.now, ...b.queue].filter(c => c.waiting).length
    t.listed += listed
    t.total += Math.max(b.counts.waiting ?? 0, listed)
  }
  return t
}

/** What to say, quietly, about the computers whose cards are not on the board: one line each. */
export function hostNotes(hosts: readonly { host: string; reachable: boolean; error?: string }[] | undefined): string[] {
  return (hosts ?? []).filter(h => !h.reachable).map(h =>
    /older version/.test(h.error ?? '') ? `${h.host} is on an older version, so its cards are not shown.` : `${h.host} did not answer, so its cards are not shown.`)
}
