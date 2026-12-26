// The Activity list, as data: what a row says, which rows a filter keeps, and where a row leads.
// The same list is the top-level Activity page and a bot's Activity tab (filtered to it), so both
// read from here. Pure, and imports only other pure modules, so the tests compile it (api.ts
// reads `location`).

import { stripMarkdown } from '../lib/core/plain-words.ts'
import type { ChannelItem } from './chat-activity.ts'
import { botTabHref } from '../lib/core/bot-tabs.ts'
import { clock, relative } from './format.ts'
import { labelOf } from '../agents/view.ts'

/** One event (GET /api/activity, commands/activity.ts — by hand: no server import here). */
export interface ActivityEvent {
  ts: string
  bot: string
  kind: string
  text: string
  detail?: string
  /** mail: the recipient (`bot` is the sender). */
  peer?: string
  subject?: string
  /** mail: still in the recipient's inbox, or delivered. */
  state?: 'pending' | 'processed'
  /** schedule: its name and cron, and what became of the run. */
  schedule?: string
  cron?: string
  outcome?: 'delivered' | 'skipped' | 'failed'
  /** learning: what became of it. */
  change?: string
  /** Something went wrong: a short label. The text says what. */
  problem?: string
  /** A run of watchdog lines folded into this one event (activity-groups.ts), oldest first. */
  lines?: ActivityEvent[]
  /** Nothing to look at: a start or restart that came up fine, or upkeep. Hidden by default. */
  routine?: boolean
}

/** How a kind looks. A new source adds its kind here; an unknown kind shows under its own name. */
export interface KindLook { label: string; tone: string }
export const KINDS: Record<string, KindLook> = {
  chat: { label: 'chat', tone: 'var(--brand)' },
  telegram: { label: 'telegram', tone: 'var(--info)' },
  mail: { label: 'mail', tone: 'var(--info)' },
  schedule: { label: 'schedule', tone: 'var(--violet)' },
  system: { label: 'system', tone: 'var(--text-faint)' },
  tool: { label: 'tool', tone: 'var(--text-faint)' },
  learning: { label: 'learning', tone: 'var(--ok)' },
}
export const kindLook = (kind: string): KindLook => KINDS[kind] ?? { label: kind, tone: 'var(--text-faint)' }

export interface ActivityFilter {
  /** Only events this bot took part in (it, or mail to it). */
  bot: string | null
  kind: string | null
  problemsOnly: boolean
  /** Show routine events too (starts, restarts that came up fine). A problem always shows. */
  showRoutine: boolean
  /** Only this hour (its start, ms), picked in the chart. */
  hour: number | null
}
/** What the page opens on: chat, mail and anything that went wrong; routine starts hidden. */
export const NO_FILTER: ActivityFilter = { bot: null, kind: null, problemsOnly: false, showRoutine: false, hour: null }

/** An event the default view leaves out. */
export const isRoutine = (e: ActivityEvent): boolean => !!e.routine && !e.problem

/** It is this bot's event, or mail to it. */
export const involves = (e: ActivityEvent, bot: string): boolean => e.bot === bot || e.peer === bot

export function filterActivity(events: readonly ActivityEvent[], f: ActivityFilter): ActivityEvent[] {
  return events.filter(e =>
    (!f.bot || involves(e, f.bot)) && (!f.kind || e.kind === f.kind) && (!f.problemsOnly || !!e.problem)
    && (f.showRoutine || !isRoutine(e)) && (f.hour === null || inHour(e, f.hour)))
}

const inHour = (e: ActivityEvent, start: number): boolean => {
  const t = Date.parse(e.ts)
  return t >= start && t < start + 3600_000
}

/**
 * What the filter chips count: the events the list would show for each choice, so a chip's
 * number is the rows it gives. Everything but the kind and "Problems only" applies (the bot, the
 * hour, Show routine); `routine` is how many routine events there are (hidden unless shown).
 */
export function chipCounts(events: readonly ActivityEvent[], f: ActivityFilter): {
  all: number; problems: number; kinds: [string, number][]; routine: number
} {
  const base = filterActivity(events, { ...f, kind: null, problemsOnly: false })
  const kinds = kindCounts(base)
  if (f.kind && !kinds.some(([k]) => k === f.kind)) kinds.push([f.kind, 0])
  const routine = filterActivity(events, { ...f, kind: null, problemsOnly: false, showRoutine: true }).filter(isRoutine).length
  return { all: base.length, problems: base.filter(e => e.problem).length, kinds, routine }
}

/** Every bot in the list (senders and recipients), for the bot filter. */
export function activityBots(events: readonly ActivityEvent[]): string[] {
  return [...new Set(events.flatMap(e => (e.peer ? [e.bot, e.peer] : [e.bot])))].filter(Boolean).sort()
}

/** The kinds in the list, each with how many. */
export function kindCounts(events: readonly ActivityEvent[]): [string, number][] {
  const n = new Map<string, number>()
  for (const e of events) n.set(e.kind, (n.get(e.kind) ?? 0) + 1)
  return [...n].sort(([a], [b]) => a.localeCompare(b))
}

/**
 * A bot's Telegram traffic (its transcripts, GET /api/bot/<name>/activity) as events, for its
 * Activity tab. Its mail is already in the list from the mail log, and its schedules have their
 * own history, so only Telegram is taken.
 */
export function telegramEvents(items: readonly ChannelItem[], bot: string): ActivityEvent[] {
  return items
    .filter(i => i.source === 'telegram')
    .map(i => ({ ts: i.ts, bot, kind: 'telegram', text: `${i.direction === 'in' ? `${i.from || 'someone'} →` : `${bot} →`} ${i.direction === 'out' ? stripMarkdown(i.text) : i.text}` }))
}

/**
 * The page with no bot picked has no Telegram of its own: reading every bot's transcripts for
 * it would be far too much. Each bot's newest line on any channel (GET /api/bots lastActivity) is
 * there already, so when that line is a Telegram message it joins the list: the newest per bot,
 * so a bot that talked on Telegram an hour ago is not silent here. A bot on another computer
 * shows its own when that computer sends it.
 */
export function newestTelegramEvents(bots: readonly { bot: string; displayName?: string; lastActivity?: { source: string; direction: 'in' | 'out'; text: string; ts: string; who?: string } }[]): ActivityEvent[] {
  return bots.flatMap(b => {
    const a = b.lastActivity
    return a && a.source === 'telegram' ? [{ ts: a.ts, bot: b.bot, kind: 'telegram', text: `${a.direction === 'in' ? `${a.who || 'someone'} →` : `${labelOf(b.bot, b.displayName)} →`} ${a.direction === 'out' ? stripMarkdown(a.text) : a.text}` }] : []
  })
}

/** Two lists as one, newest first. */
export function mergeActivity(...lists: readonly (readonly ActivityEvent[])[]): ActivityEvent[] {
  return lists.flat().sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0))
}

/** What a row shows. */
export interface ActivityRow {
  key: string
  /** "4:15 PM"; `full` is the date and time. */
  time: string
  full: string
  ago: string
  bot: string
  /** mail: who it went to. */
  to?: string
  kind: KindLook
  problem: string | null
  /** mail: "pending" while it waits in the inbox. A proposed or held change: "to review". */
  state?: string
  subject?: string
  text: string
  /** Where tapping it goes, or nowhere. */
  href: string | null
  /** A problem's link, said out loud ("Open homebot ›"). */
  open: string | null
}

const remote = (bot: string) => bot.includes('@')

/**
 * Where a row leads. Chat and Telegram: the bot's chat. A problem: the bot's page, where what
 * is wrong is explained and Restart is (on its own page already: its live session, in Terminal);
 * mail that was not picked up: the recipient's page. Anything else, from the whole-fleet list:
 * the bot's own Activity. A bot on another computer is not linked.
 */
export function rowHref(e: ActivityEvent, scopedTo: string | null): string | null {
  const who = e.problem && e.kind === 'mail' && e.peer ? e.peer : e.bot
  if (!who || remote(who)) return null
  if (e.kind === 'learning') return botTabHref(who, 'memory')
  if (e.kind === 'chat' || e.kind === 'telegram') return botTabHref(who, 'chat')
  if (e.kind === 'schedule' && e.schedule && !e.problem) return `/schedules/${encodeURIComponent(who)}/${encodeURIComponent(e.schedule)}`
  if (e.problem) return who === scopedTo ? `/terminal?bot=${encodeURIComponent(who)}` : botTabHref(who, 'chat')
  return scopedTo ? null : botTabHref(who, 'activity')
}

export function activityRow(e: ActivityEvent, i: number, o: { now: number; scopedTo?: string | null }): ActivityRow {
  const href = rowHref(e, o.scopedTo ?? null)
  return {
    key: `${e.ts}-${e.kind}-${i}`,
    time: clock(e.ts),
    full: new Date(e.ts).toLocaleString(),
    ago: relative(e.ts, o.now),
    bot: e.bot,
    ...(e.kind === 'mail' && e.peer ? { to: e.peer } : {}),
    kind: kindLook(e.kind),
    problem: e.problem ?? null,
    ...(e.state === 'pending' ? { state: 'pending' } : e.kind === 'learning' && (e.change === 'proposed' || e.change === 'held') ? { state: 'to review' } : {}),
    ...(e.subject ? { subject: e.subject } : {}),
    text: e.text,
    href,
    open: !e.problem || !href ? null : href.startsWith('/terminal') ? 'Open its terminal ›' : `Open ${e.kind === 'mail' && e.peer ? e.peer : e.bot} ›`,
  }
}
