// The Chat view's timeline, as a list of things to draw. In: the web thread's lines and what the
// bot did on its other channels (chat-activity.ts), and the chip chosen. Out, in time order:
//
//   bubble  a message between the operator and the bot, on the web or on the operator's own
//           Telegram or Buzz chat: a full chat bubble with a tag for each channel it was on
//   event   anything else, as background: mail between bots, schedule ticks, Telegram from other
//           people. One dimmed line, opened on tap
//   runs    a schedule that ran two or more times in a row with no message between: one "12 runs since the last message" line
//   fold    a run of two or more events in a row (on "All"), as one "+N background events" line
//
// The store is never changed. A bot turn that answered one message on two channels (the same
// text, sent on the web and on Telegram, seconds apart) was recorded as two sends; here, and
// only here, they are drawn as one bubble tagged with both channels.
//
// Pure and import-free, so the tests compile it.

import { stripCodeMarks } from './chat-code.ts'
import { interleave, type ChannelItem } from './chat-activity.ts'

export type ChatFilter = 'all' | 'us' | 'telegram' | 'buzz' | 'mail' | 'schedule'
export const FILTERS: readonly { id: ChatFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'us', label: 'Just us' },
  { id: 'telegram', label: 'Telegram' },
  { id: 'buzz', label: 'Buzz' },
  { id: 'mail', label: 'Mail' },
  { id: 'schedule', label: 'Schedules' },
]
export const DEFAULT_FILTER: ChatFilter = 'all'

/** What the filter's button says: the chosen filter's name ("All", "Just us"…). */
export const filterLabel = (f: ChatFilter): string => FILTERS.find(x => x.id === f)?.label ?? FILTERS[0]!.label

/**
 * Whether the bot page shows the filter, at the right of its tab row: on the Chat tab only, and
 * only for a bot that can have other channels (channelsView's `can`).
 */
export const showsChatFilter = (tab: string, can: boolean): boolean => tab === 'chat' && can

/** Where a bubble was sent or read. */
export type Channel = 'web' | 'telegram' | 'buzz'
export const CHANNEL_TAG: Record<Channel, string> = { web: 'Web', telegram: 'Telegram', buzz: 'Buzz' }

/** A web thread line, as far as the timeline needs it. */
export interface TimelineLine { id: string; ts: string; direction: 'in' | 'out'; text: string }

export type TimelineEntry<L extends TimelineLine> =
  | { kind: 'bubble'; key: string; ts: string; direction: 'in' | 'out'; channels: Channel[]; line?: L; item?: ChannelItem }
  | { kind: 'event'; key: string; item: ChannelItem }
  | { kind: 'fold'; key: string; items: ChannelItem[] }
  | { kind: 'runs'; key: string; schedule: string; items: ChannelItem[] }

/** The chip's id from what was stored; anything else is the default. */
export function parseFilter(v: string | null | undefined): ChatFilter {
  return FILTERS.some(f => f.id === v) ? (v as ChatFilter) : DEFAULT_FILTER
}

/** Where the chip is kept: one per bot. */
export const filterKey = (bot: string) => `sya:chat-filter:${bot}`

/** Storage, as a chat needs it (talk-sdk's KV has the same shape). */
export interface FilterStore { get(key: string): string | null; set(key: string, value: string): void }

export const readFilter = (kv: FilterStore, bot: string): ChatFilter => parseFilter(kv.get(filterKey(bot)))
export const saveFilter = (kv: FilterStore, bot: string, f: ChatFilter): void => kv.set(filterKey(bot), f)

/** The operator's own Telegram or Buzz chat with the bot: one of "us". Everything else on another channel is background. */
export const isUs = (item: ChannelItem): boolean => (item.source === 'telegram' || item.source === 'buzz') && item.operator === true

/** Does the chip show this item? The web thread's lines show on All and Just us only. */
function wants(filter: ChatFilter, item: ChannelItem): boolean {
  switch (filter) {
    case 'all': return true
    case 'us': return isUs(item)
    case 'telegram': return item.source === 'telegram'
    case 'buzz': return item.source === 'buzz'
    case 'mail': return item.source === 'mail'
    case 'schedule': return item.source === 'schedule'
  }
}
const showsLines = (filter: ChatFilter) => filter === 'all' || filter === 'us'

/** Two sends of one reply are this far apart at most. */
export const SAME_TURN_MS = 2 * 60_000

const norm = (s: string) => s.replace(/\s+/g, ' ').trim()
const msOf = (ts: string) => { const t = Date.parse(ts); return Number.isFinite(t) ? t : null }

/**
 * For each of the operator's Telegram replies that repeats a web reply (same words, within
 * `windowMs`), the web line it repeats: the two are one answer to one turn. Each line is claimed once.
 */
function repeatedOnWeb(items: readonly ChannelItem[], lines: readonly TimelineLine[], windowMs: number): Map<string, string> {
  const claimed = new Set<string>()
  const out = new Map<string, string>() // item key -> line id
  for (const it of items) {
    if (!isUs(it) || it.direction !== 'out') continue
    const t = msOf(it.ts)
    const text = norm(it.text)
    if (t === null || !text) continue
    const line = lines.find(l => {
      const lt = msOf(l.ts)
      return l.direction === 'out' && !claimed.has(l.id) && lt !== null && Math.abs(lt - t) <= windowMs && norm(l.text) === text
    })
    if (line) { claimed.add(line.id); out.set(it.key, line.id) }
  }
  return out
}

export interface TimelineOpts {
  filter?: ChatFilter
  /** Show the schedules' runs (default yes). Off hides them on every chip but "Schedules", which asks for them. */
  showSchedules?: boolean
  /** For the tests; see SAME_TURN_MS. */
  sameTurnMs?: number
}

/** A run of background events as one entry, from this many. */
const FOLD_FROM = 2

export function buildTimeline<L extends TimelineLine>(lines: readonly L[], items: readonly ChannelItem[], o: TimelineOpts = {}): TimelineEntry<L>[] {
  const filter = o.filter ?? DEFAULT_FILTER
  const shownLines = showsLines(filter) ? lines : []
  const hideRuns = o.showSchedules === false && filter !== 'schedule'
  const shownItems = items.filter(i => wants(filter, i) && !(hideRuns && i.source === 'schedule'))
  const repeats = repeatedOnWeb(shownItems, shownLines, o.sameTurnMs ?? SAME_TURN_MS)
  const alsoOnTelegram = new Set(repeats.values())
  const rest = shownItems.filter(i => !repeats.has(i.key))

  const out: TimelineEntry<L>[] = []
  for (const row of interleave(shownLines, rest)) {
    if (row.kind === 'line') {
      const l = row.line
      out.push({ kind: 'bubble', key: `l:${l.id}`, ts: l.ts, direction: l.direction, channels: alsoOnTelegram.has(l.id) ? ['web', 'telegram'] : ['web'], line: l })
    } else if (isUs(row.item)) {
      out.push({ kind: 'bubble', key: `o:${row.item.key}`, ts: row.item.ts, direction: row.item.direction, channels: [row.item.source === 'buzz' ? 'buzz' : 'telegram'], item: row.item })
    } else {
      out.push({ kind: 'event', key: `o:${row.item.key}`, item: row.item })
    }
  }
  const grouped = groupRuns(out)
  return filter === 'all' ? foldRuns(grouped) : grouped
}

/** The schedule a run belongs to: its name. */
export const scheduleOf = (item: ChannelItem): string => item.from || 'a schedule'

/** The same schedule firing again and again, with nothing said between, is one line: "12 runs since the last message". */
function groupRuns<L extends TimelineLine>(entries: TimelineEntry<L>[]): TimelineEntry<L>[] {
  const out: TimelineEntry<L>[] = []
  for (const e of entries) {
    const prev = out[out.length - 1]
    if (e.kind === 'event' && e.item.source === 'schedule') {
      const name = scheduleOf(e.item)
      if (prev?.kind === 'runs' && prev.schedule === name) { prev.items.push(e.item); continue }
      if (prev?.kind === 'event' && prev.item.source === 'schedule' && scheduleOf(prev.item) === name) {
        out[out.length - 1] = { kind: 'runs', key: `r:${prev.item.key}`, schedule: name, items: [prev.item, e.item] }
        continue
      }
    }
    out.push(e)
  }
  return out
}

/**
 * What the chip says, counting only what it holds: the runs since the last message, never the day's.
 * `times` are the runs' clock times as shown, oldest first ("10:00 AM"). One run: "ran at 10:00 AM";
 * several: "5 runs since the last message · 10:00 AM–2:00 PM" (one time if they share it).
 */
export function runsLine(times: readonly string[]): string {
  const t = times.filter(Boolean)
  const from = t[0] ?? ''
  const to = t[t.length - 1] ?? ''
  const span = from && from !== to ? `${from}–${to}` : to
  if (times.length <= 1) return span ? `ran at ${span}` : 'ran'
  return `${times.length} runs since the last message${span ? ` · ${span}` : ''}`
}

const clock12 = (h: number, m: number) => `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
const DOW = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays']

/** A cron as a short plain phrase ("hourly", "daily at 9:00 PM"), or '' for anything odd: better none than wrong. */
export function cadenceOf(cron: string | null | undefined): string {
  const f = (cron ?? '').trim().split(/\s+/)
  if (f.length !== 5) return ''
  const [mi, ho, dom, mon, dow] = f as [string, string, string, string, string]
  const num = (x: string) => /^\d+$/.test(x)
  if (mon !== '*' || dom !== '*') return ''
  if (dow === '*') {
    if (mi === '*' && ho === '*') return 'every minute'
    const step = mi.match(/^\*\/(\d+)$/)
    if (step && ho === '*') return Number(step[1]) > 1 && Number(step[1]) < 60 ? `every ${step[1]} minutes` : ''
    if (num(mi) && Number(mi) < 60) {
      if (ho === '*') return 'hourly'
      const hs = ho.match(/^\*\/(\d+)$/)
      if (hs) return Number(hs[1]) > 1 && Number(hs[1]) < 24 ? `every ${hs[1]} hours` : ''
      if (num(ho) && Number(ho) < 24) return `daily at ${clock12(Number(ho), Number(mi))}`
    }
    return ''
  }
  if (!num(mi) || !num(ho) || Number(mi) > 59 || Number(ho) > 23) return ''
  const at = clock12(Number(ho), Number(mi))
  if (dow === '1-5') return `weekdays at ${at}`
  if (dow === '0,6' || dow === '6,0') return `weekends at ${at}`
  if (/^[0-7]$/.test(dow)) return `${DOW[Number(dow) % 7]} at ${at}`
  return ''
}

/** The schedule's own instructions, for a tap: what it told the bot, without the scheduler's header. */
export const promptOf = (item: ChannelItem): string => afterTickHeader(item.text).trim()

/** Where "show schedule runs" is kept: one choice for this browser. */
export const SCHEDULES_KEY = 'sya:chat-schedules'
export const readShowSchedules = (kv: FilterStore): boolean => kv.get(SCHEDULES_KEY) !== 'off'
export const saveShowSchedules = (kv: FilterStore, on: boolean): void => kv.set(SCHEDULES_KEY, on ? 'on' : 'off')

/** Runs of FOLD_FROM or more events in a row become one fold; a lone event stays a line. */
function foldRuns<L extends TimelineLine>(entries: TimelineEntry<L>[]): TimelineEntry<L>[] {
  const out: TimelineEntry<L>[] = []
  let run: Extract<TimelineEntry<L>, { kind: 'event' }>[] = []
  const flush = () => {
    if (run.length >= FOLD_FROM) out.push({ kind: 'fold', key: `f:${run[0]!.item.key}`, items: run.map(e => e.item) })
    else out.push(...run)
    run = []
  }
  for (const e of entries) {
    if (e.kind === 'event') run.push(e)
    else { flush(); out.push(e) }
  }
  flush()
  return out
}

/** "+3 background events". */
export const foldLabel = (n: number) => `+${n} background ${n === 1 ? 'event' : 'events'}`

/** A schedule's text opens with the scheduler's own sentence; the schedule's instructions follow it. */
const afterTickHeader = (text: string) => {
  const i = text.indexOf('\n\n')
  return text.startsWith('[scheduled-tick') && i >= 0 && text.slice(i).trim() ? text.slice(i) : text
}

/** The one line a background row shows: a mail's subject, else the first words of the text (a schedule's instructions). */
export function previewOf(item: ChannelItem, max = 120): string {
  const s = norm(stripCodeMarks(item.subject || (item.source === 'schedule' ? afterTickHeader(item.text) : item.text)))
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

/** A bot on another computer: `<bot>@<host>`. */
export const isRemoteBot = (bot: string): boolean => bot.includes('@')

/** A read of the other channels that failed, kept as data so its HTTP status survives (ChatChannels.tsx). */
export interface FailedRead { bot: string; failed: number; error: string }

/**
 * What the Chat tab makes of its last read of the other channels (GET /api/bot/<bot>/activity).
 * A bot on this computer always has them: the chips show, and a failed read is said. A bot on another
 * host has them only once its host has answered: an older host (no such route) or one that does
 * not let this one read them leaves the chat as just the web thread, with no chips, no error, and
 * one plain line (`note`) saying why. `data` for another bot (the page moved on) counts as nothing
 * read yet.
 */
export function channelsView<I>(
  bot: string | null, data: { bot: string; items: readonly I[] } | FailedRead | null | undefined, error: string | null,
): { can: boolean; others: readonly I[] | undefined; error: string | null; note: string | null } {
  if (!bot) return { can: false, others: undefined, error: null, note: null }
  const mine = data && data.bot === bot ? data : null
  const ours = mine && 'items' in mine ? mine.items : undefined
  if (!isRemoteBot(bot)) return { can: true, others: ours, error: error ?? (mine && 'failed' in mine ? mine.error : null), note: null }
  if (ours) return { can: true, others: ours, error, note: null }
  return { can: false, others: undefined, error: null, note: mine && 'failed' in mine ? remoteFailureNote(bot, mine) : null }
}

/** Why a bot on another computer shows only its web chat, in one plain line; null when there is nothing to say. */
export function remoteFailureNote(address: string, f: { failed: number; error: string }): string | null {
  const at = address.indexOf('@')
  const bot = address.slice(0, at)
  const host = address.slice(at + 1)
  const what = `${bot}'s Telegram, mail and schedules`
  if (f.failed === 404 && !/no reachable seeyourai host/.test(f.error)) return `${host} needs an update to show ${what} here.`
  if (f.failed === 404 || f.failed === 504) return `${host} is not answering.`
  if (f.failed === 502 && /refused this computer/.test(f.error)) return `${host} needs an update, or has to let this computer read its chats, to show ${what} here.`
  if (f.failed === 502 && /not JSON/.test(f.error)) return `${host} needs an update to show ${what} here.`
  if (f.failed === 502) return `${host} is not answering.`
  return null
}
