// The Schedules page's list ("Did they run?"): which rows there are, which are problems, and what a
// filter keeps and in what order. Pure (it imports types only), so the tests compile it (the page passes
// localStorage as the KV, like chat-seen.ts).
//
// THE KEY IS A CONTRACT: sya:schedules-list = JSON { "bot": "<name>" | null, "problemsFirst": true | false }.

import { scheduleLabel } from '../schedules/names.ts'
import type { RunTally, RunView } from './format.ts'

/** One schedule's line in the list. */
export interface ListRow {
  bot: string
  name: string
  last: RunView | null
  paused?: boolean
  at?: string | null
  ran?: string | null
  missed?: string | null
  ended?: boolean
  invalid?: string | null
  human?: string
  checkStatus?: 'pending' | 'declined'
  builtIn?: { note: string; enabled: boolean }
}

/** The part of GET /api/schedules/runs read here (api.ts ScheduleRuns has it). */
interface RunsShape {
  lastDay: RunTally
  bots: {
    bot: string
    schedules: {
      name: string
      last: RunView | null
      lastDay: RunTally
      paused?: boolean
      at?: string | null
      ran?: string | null
      missed?: string | null
      ended?: boolean
      invalid?: string | null
      human?: string
      checkStatus?: 'pending' | 'declined'
      builtIn?: { note: string; enabled: boolean }
    }[]
  }[]
}

/** What went wrong in the newest run or slot: missed, an error, no reply, or a check that failed. Still running, and a check that found nothing, are not. */
export const isProblem = (r: Pick<RunView, 'outcome'> | null): boolean =>
  r?.outcome === 'missed' || r?.outcome === 'error' || r?.outcome === 'no-reply' || r?.outcome === 'check-error'

/** Whether a schedule row has a problem (bad run, missed one-time, or invalid file). */
export const rowIsProblem = (r: Pick<ListRow, 'last' | 'missed' | 'invalid'>): boolean => isProblem(r.last) || !!r.missed || !!r.invalid

/** Every schedule of every bot, bots in the order given and each bot's schedules in theirs. */
export function listRows(data: RunsShape): ListRow[] {
  return data.bots.flatMap(b =>
    b.schedules.map(s => ({
      bot: b.bot,
      name: s.name,
      last: s.last,
      ...(s.paused ? { paused: true } : {}),
      ...(s.at ? { at: s.at } : {}),
      ...(s.ran ? { ran: s.ran } : {}),
      ...(s.missed ? { missed: s.missed } : {}),
      ...(s.ended ? { ended: true } : {}),
      ...(s.invalid ? { invalid: s.invalid } : {}),
      ...(s.human ? { human: s.human } : {}),
      ...(s.checkStatus ? { checkStatus: s.checkStatus } : {}),
      ...(s.builtIn ? { builtIn: s.builtIn } : {}),
    })),
  )
}

export interface ListFilter {
  /** Only this bot's, or null for all. */
  bot: string | null
  /** Words in the name, any case; every word must be in it. */
  query: string
  /** Problems on top, the rest after them; each group in its own order. */
  problemsFirst: boolean
}

export const NO_FILTER: ListFilter = { bot: null, query: '', problemsFirst: false }

/** Does the name hold every word of the query. */
export function nameMatches(name: string, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const n = scheduleLabel(name).toLowerCase()
  return words.every(w => n.includes(w))
}

/** The rows a filter keeps, in order. The sort is stable: a tie keeps the order the rows came in. */
export function visibleRows(rows: readonly ListRow[], f: ListFilter): ListRow[] {
  const kept = rows.filter(r => (!f.bot || r.bot === f.bot) && nameMatches(r.name, f.query))
  return f.problemsFirst ? [...kept.filter(r => rowIsProblem(r)), ...kept.filter(r => !rowIsProblem(r))] : kept
}

/** The bots in the list, with how many schedules each has and how many of them are problems. */
export function botChips(rows: readonly ListRow[]): { bot: string; count: number; problems: number }[] {
  const out = new Map<string, { bot: string; count: number; problems: number }>()
  for (const r of rows) {
    const c = out.get(r.bot) ?? { bot: r.bot, count: 0, problems: 0 }
    c.count++
    if (rowIsProblem(r)) c.problems++
    out.set(r.bot, c)
  }
  return [...out.values()]
}

/** The page's runs for one bot: its schedules only, and its last-24-hours line counted over those. */
export function runsOfBot<D extends RunsShape>(data: D, bot: string): D {
  const bots = data.bots.filter(b => b.bot === bot)
  const lastDay: RunTally = { ran: 0, running: 0, noReply: 0, error: 0, missed: 0 }
  let checked = 0
  let checkError = 0
  for (const s of bots.flatMap(b => b.schedules)) {
    for (const k of ['ran', 'running', 'noReply', 'error', 'missed'] as const) lastDay[k] += s.lastDay[k] ?? 0
    checked += s.lastDay.checked ?? 0
    checkError += s.lastDay.checkError ?? 0
  }
  if (checked) lastDay.checked = checked
  if (checkError) lastDay.checkError = checkError
  return { ...data, bots, lastDay }
}

// --- what is remembered ------------------------------------------------------------

export const PREFS_KEY = 'sya:schedules-list'

interface KVLike { get(key: string): string | null; set(key: string, value: string): void }
export type ListPrefs = Pick<ListFilter, 'bot' | 'problemsFirst'>

/** The remembered choices; anything that does not read back (nothing saved, a changed format) is the default. */
export function readPrefs(kv: KVLike): ListPrefs {
  try {
    const v = JSON.parse(kv.get(PREFS_KEY) ?? 'null') as { bot?: unknown; problemsFirst?: unknown } | null
    return {
      bot: typeof v?.bot === 'string' && v.bot ? v.bot : null,
      problemsFirst: v?.problemsFirst === true,
    }
  } catch {
    return { bot: null, problemsFirst: false }
  }
}

export function writePrefs(kv: KVLike, p: ListPrefs): void {
  kv.set(PREFS_KEY, JSON.stringify({ bot: p.bot, problemsFirst: p.problemsFirst }))
}

/** A remembered bot that is no longer in the list is not a filter: the page shows every bot then. */
export const botStillThere = (bot: string | null, rows: readonly { bot: string }[]): string | null =>
  bot && rows.some(r => r.bot === bot) ? bot : null
