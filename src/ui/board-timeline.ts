// The board timeline's rules, with no React and no clock of its own: what one line of the board
// feed says in plain words (a change to a card, from lib/bot/board-feed.ts), which lines a filter
// keeps, how lines are grouped by day, where a line's card link goes, and how pages of the feed
// are put together. components/Timeline.tsx draws it. The tests import this file directly.

import { assigneeKind, isDone, isHuman, laneName } from '../lib/bot/board-model.ts'
import type { FeedBy, FeedEvent } from '../lib/bot/board-feed-event.ts'
import { botTabHref, taskHref } from './bot-tabs.ts'

/** The statuses a board starts with; used to name a lane when the board's own are not known (the all-bots timeline). */
const DEFAULT_STATUSES = ['To Do', 'In Progress', 'Done']

/** One line, in words. The card's title is a link set between `lead` and `tail`. */
export interface Sentence {
  /** What happened, up to the card's title ("Started: "). */
  lead: string
  /** Anything after the title (" (was “Old name”)"). */
  tail: string
  /** A status change: the lines that tell where things stand, drawn stronger than the rest. */
  strong: boolean
  /** On a status line: work finished (green), or started. */
  tone?: 'done' | 'start'
  /** The reason the one who did it gave. */
  why?: string
  /** What a note says. */
  text?: string
}

const STARTED = /\b(in progress|doing|started|active|working)\b/i

/** An assignee as a person reads it: you, or the bot's name without its @. */
const who = (a: string) => (isHuman(a) ? 'you' : a.trim().replace(/^@/, ''))

/** The assignees of an `assignee` line (`@a, @b`, or `nobody`). */
const assignees = (list: string | undefined) => (list ?? '').split(',').map(s => s.trim()).filter(s => s && s !== 'nobody')

/** One feed line in plain words. `statuses` are the board's own, when known, so a lane is called what the board calls it. */
export function sentenceOf(e: FeedEvent, statuses: readonly string[] = []): Sentence {
  const all = statuses.length ? [...statuses] : DEFAULT_STATUSES
  const lane = (s: string) => laneName(s, all)
  const base = { tail: '', strong: false }
  const to = e.to ?? ''
  const from = e.from ?? ''
  switch (e.kind) {
    case 'status': {
      const done = isDone(to, all)
      const start = !done && STARTED.test(to)
      const lead = done ? 'Finished: ' : start ? 'Started: ' : `Moved to ${lane(to)}: `
      return { ...base, lead, strong: true, ...(done ? { tone: 'done' as const } : start ? { tone: 'start' as const } : {}), ...reason(e) }
    }
    case 'added': return { ...base, lead: `New card${to ? ` in ${lane(to)}` : ''}: `, ...reason(e) }
    case 'removed': return { ...base, lead: from === 'idea' ? 'Idea removed: ' : 'Removed: ' }
    case 'title': return { ...base, lead: 'Renamed: ', tail: from ? ` (was “${from}”)` : '' }
    case 'priority': return { ...base, lead: `Priority ${from} → ${to}: ` }
    case 'assignee': {
      const now = assignees(to)
      const lead = now.some(a => assigneeKind(a, e.bot) === 'human') ? 'Waiting on you: '
        : now.length ? `Assigned to ${now.map(who).join(', ')}: ` : 'Unassigned: '
      return { ...base, lead }
    }
    case 'labels': return { ...base, lead: !to || to === 'none' ? 'Labels cleared: ' : `Labels now ${to}: ` }
    case 'dependencies': return { ...base, lead: !to || to === 'none' ? 'Dependencies cleared: ' : `Now depends on ${to}: ` }
    case 'reorder': {
      const a = Number(from)
      const b = Number(to)
      const lead = Number.isFinite(a) && Number.isFinite(b) && a !== b ? `Moved ${b < a ? 'up' : 'down'} the queue (${a} → ${b}): ` : 'Moved in the queue: '
      return { ...base, lead }
    }
    case 'note': return { ...base, lead: 'Note on ', ...(e.text ? { text: e.text } : {}) }
    case 'description': {
      const what = /^(\w+) changed$/.exec(e.text ?? '')?.[1]
      return { ...base, lead: what ? `Edited the ${what}: ` : 'Edited: ' }
    }
    case 'idea': return { ...base, lead: 'Idea noted: ' }
    case 'accepted': return { ...base, lead: 'Accepted into the queue: ' }
    case 'sent-back': return { ...base, lead: 'Sent back to ideas: ' }
    default: return { ...base, lead: 'Changed: ' }
  }
}

/** The reason the one who did it gave, when they gave one. */
function reason(e: FeedEvent): { why?: string } {
  const why = e.why?.trim()
  return why ? { why } : {}
}

/** Who made the change, as a short word; nothing when it is not known. */
export function byLabel(by: FeedBy | undefined): { word: string; title: string } | null {
  if (by === 'bot') return { word: 'bot', title: 'Changed by the bot' }
  if (by === 'person') return { word: 'you', title: 'Changed from the dashboard' }
  return null
}

// ---------------------------------------------------------------- filter

export type TimelineFilter = 'all' | 'status'
/** What the timeline shows until a choice is made: where things stand; the rest opens from each line. */
export const DEFAULT_FILTER: TimelineFilter = 'status'
export const FILTERS: readonly { id: TimelineFilter; label: string }[] = [
  { id: 'status', label: 'Status changes' },
  { id: 'all', label: 'All' },
]

/** The lines a filter keeps, in their order. */
export const filterEvents = (events: readonly FeedEvent[], filter: TimelineFilter): FeedEvent[] =>
  filter === 'status' ? events.filter(e => e.kind === 'status') : [...events]

/** The line a status row opens to: the other lines of the same card (same bot and id) since its status last changed. */
export function detailsOf(events: readonly FeedEvent[], row: FeedEvent): FeedEvent[] {
  const mine = events.filter(e => e.bot === row.bot && e.id === row.id)
  // The card's previous status change: the latest one before this row.
  let since = ''
  for (const e of mine) if (e.kind === 'status' && e.ts < row.ts && e.ts > since) since = e.ts
  return mine
    .filter(e => e.kind !== 'status' && e.ts <= row.ts && (!since || e.ts > since))
    .sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))
}

// ---------------------------------------------------------------- days

export interface DayGroup { key: string; label: string; events: FeedEvent[] }

const localKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** "Today", "Yesterday", or "Mon, Nov 30" (with the year when it is not this one), by the viewer's own calendar. */
export function dayLabel(day: Date, now: Date): string {
  const key = localKey(day)
  if (key === localKey(now)) return 'Today'
  const before = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (key === localKey(before)) return 'Yesterday'
  return day.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', ...(day.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })
}

/** Lines grouped by the day they happened, in the order given (newest first stays newest first). A line with no readable time is left out. */
export function groupByDay(events: readonly FeedEvent[], now: Date): DayGroup[] {
  const groups: DayGroup[] = []
  for (const e of events) {
    const at = new Date(e.ts)
    if (Number.isNaN(at.getTime())) continue
    const key = localKey(at)
    const last = groups[groups.length - 1]
    if (last && last.key === key) last.events.push(e)
    else groups.push({ key, label: dayLabel(at, now), events: [e] })
  }
  return groups
}

// ---------------------------------------------------------------- links

/** Where a line's title goes: that card's page. A card that is gone, or was only an idea, has no page, so the title goes to the board. */
export function cardHref(e: Pick<FeedEvent, 'bot' | 'id' | 'kind'>): string {
  return e.kind === 'removed' || e.kind === 'idea' || e.kind === 'sent-back' ? botTabHref(e.bot, 'board') : taskHref(e.bot, e.id)
}

// ---------------------------------------------------------------- pages

/** The address of a feed page: one bot's, or every bot's on this computer; `before` is the `next` of the page before it; `id` keeps one card's lines. */
export function feedUrl(bot: string | undefined, o: { limit?: number; before?: string; id?: string } = {}): string {
  const q = new URLSearchParams()
  if (o.limit) q.set('limit', String(o.limit))
  if (o.before) q.set('before', o.before)
  if (o.id && bot) q.set('id', o.id) // one card's lines: only on a bot's own feed
  const qs = q.toString()
  return `${bot ? `/api/bot/${encodeURIComponent(bot)}` : '/api'}/board/feed${qs ? `?${qs}` : ''}`
}

const same = (a: FeedEvent, b: FeedEvent) => a.ts === b.ts && a.bot === b.bot && a.id === b.id && a.kind === b.kind && a.to === b.to && a.from === b.from

/**
 * The newest page (read again every few seconds) and the older ones loaded by hand, as one list,
 * newest first. A line in both is kept once, so a refresh that moved the edge between them does
 * not show a line twice.
 */
export function joinPages(newest: readonly FeedEvent[], older: readonly FeedEvent[]): FeedEvent[] {
  const out = [...newest]
  for (const e of older) if (!out.some(x => same(x, e))) out.push(e)
  return out.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0))
}

/** What to ask for to go further back: the cursor the last loaded page left, else the newest page's own; none when there is no more. */
export const olderCursor = (newest: { next?: string } | null, older: { next?: string } | null): string | undefined =>
  older ? older.next : newest?.next
