// What the day and the week draw, worked out before anything is drawn. Pure, so the tests read it without a page.
//
//   planDay      one day's runs: upkeep folded to a count, the same schedule of several agents in one half hour as one block,
//                the always-on schedules, and those of them that had a run fail
//   layoutDays   where the blocks go. Time runs in half-hour rows: an empty one is thin, a full one as tall as it needs, and all
//                days share the heights. A week has at most two blocks side by side and the rest as "+3"; a day puts them in more rows.
//
// The server says what is upkeep and which runs failed (schedules/view.ts). Neither is ever told from a name here.

import { localDateKey } from '../lib/core/dates.ts'
import { scheduleLabel } from '../schedules/names.ts'
import { wallDate, type Zone } from './schedule-zone.ts'

/** The parts of api.ts's CalEvent, CalDay and Recurring that are read here. */
export interface Run { iso: string; endIso?: string; continued?: boolean; bot: string; schedule: string; upkeep?: true; problem?: string }
export interface Frequent { bot: string; schedule: string; human: string; perDay: number; daysActive: string[]; upkeep?: true; failed?: { day: string; count: number; last: string; outcome: string }[] }

export interface Block {
  key: string
  schedule: string
  /** One, or the same schedule of several agents (or of one agent more than once). */
  runs: Run[]
  bots: string[]
  /** The half hour of the day it starts in, 0 to 47. */
  from: number
  /** Where it ends, in half hours, up to 48. A run with no end takes its own half hour. */
  to: number
  /** It has an end time: drawn from its start to its end. */
  window: boolean
  problem?: string
}

export interface AlwaysOn { schedule: string; upkeep: boolean; perDay: number; items: Frequent[] }
export interface FailedOften { schedule: string; count: number; items: { bot: string; count: number; last: string; outcome: string }[] }

export interface DayPlan {
  blocks: Block[]
  /** Upkeep runs of the day that did not fail, folded or not. */
  upkeep: number
  always: AlwaysOn[]
  /** Always-on schedules with runs that failed. Never folded, upkeep or not. */
  failed: FailedOften[]
}

export const HALF_HOURS = 48
const halfHour = (d: Date) => d.getHours() * 2 + (d.getMinutes() >= 30 ? 1 : 0)
/** Map.groupBy, which phones of a few years ago do not have. */
function groupBy<T, K>(xs: readonly T[], of: (x: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>()
  for (const x of xs) {
    const had = out.get(of(x))
    if (had) had.push(x)
    else out.set(of(x), [x])
  }
  return out
}
const unique = (xs: string[]) => [...new Set(xs)]

/** Is there anything but upkeep? When not, there is nothing to fold it behind (an agent with only a heartbeat). */
export const hasOwnWork = (days: readonly { events: readonly Run[] }[], recurring: readonly Frequent[]): boolean =>
  days.some(d => d.events.some(e => !e.upkeep)) || recurring.some(r => !r.upkeep)

export function planDay(day: { key: string; events: readonly Run[] }, recurring: readonly Frequent[], o: { fold: boolean; zone?: Zone }): DayPlan {
  let upkeep = 0
  const blocks = new Map<string, Block>()
  for (const e of day.events) {
    if (e.upkeep && !e.problem) {
      if (!e.continued) upkeep++
      if (o.fold) continue
    }
    const from = e.continued ? 0 : halfHour(wallDate(e.iso, o.zone))
    let to = from + 1
    if (e.endIso) {
      const end = wallDate(e.endIso, o.zone)
      // Past midnight it goes on the next day. When the clocks go back an end can read earlier than the start.
      to = localDateKey(end) > day.key ? HALF_HOURS : Math.max(to, end.getHours() * 2 + end.getMinutes() / 30)
    }
    const key = [e.schedule, from, to, e.endIso ? 'window' : '', e.problem ?? ''].join('\n')
    const b = blocks.get(key)
    if (b) b.runs.push(e)
    else blocks.set(key, { key, schedule: e.schedule, runs: [e], bots: [], from, to, window: !!e.endIso, ...(e.problem ? { problem: e.problem } : {}) })
  }
  const always = new Map<string, AlwaysOn>()
  const failed = new Map<string, FailedOften>()
  for (const r of recurring) {
    const bad = r.failed?.find(f => f.day === day.key)
    if (bad) {
      const f = failed.get(r.schedule) ?? { schedule: r.schedule, count: 0, items: [] }
      failed.set(r.schedule, { ...f, count: f.count + bad.count, items: [...f.items, { bot: r.bot, count: bad.count, last: bad.last, outcome: bad.outcome }] })
    }
    if (!r.daysActive.includes(day.key)) continue
    if (r.upkeep) {
      upkeep += Math.max(0, r.perDay - (bad?.count ?? 0))
      if (o.fold) continue
    }
    const key = `${r.schedule}\n${r.upkeep ?? ''}`
    const a = always.get(key) ?? { schedule: r.schedule, upkeep: !!r.upkeep, perDay: 0, items: [] }
    always.set(key, { ...a, perDay: a.perDay + r.perDay, items: [...a.items, r] })
  }
  return {
    blocks: [...blocks.values()].map(b => ({ ...b, bots: unique(b.runs.map(r => r.bot)) })).sort(inOrder),
    upkeep,
    always: [...always.values()],
    failed: [...failed.values()],
  }
}

const inOrder = (a: Block, b: Block) => a.from - b.from || a.runs[0]!.iso.localeCompare(b.runs[0]!.iso) || a.schedule.localeCompare(b.schedule)
/** Which of a half hour are kept when they do not all fit: a failed run first (it must not end up behind "+3"), then what most agents do. */
const byWeight = (a: Block, b: Block) => Number(!!b.problem) - Number(!!a.problem) || b.bots.length - a.bots.length || inOrder(a, b)

// --- where they go -------------------------------------------------------------------

/** A half hour with nothing in it. An hour is then just tall enough for its label. */
export const EMPTY_PX = 9
const LINE_PX = 15
/** Padding, and the space under a block. */
const BLOCK_PX = 6
const MORE_PX = 18
/** The border, the padding and the space beside a block, and about what a letter takes at this size. */
const SIDE_PX = 9
const LETTER_PX = 6.4
/** Shown even when empty: 6:00 to 22:00. */
const DAY_FROM = 12
const DAY_TO = 44

/** The most blocks side by side in a week. */
export const WEEK_LANES = 2
/** The narrowest day of a week: two blocks side by side still show eight letters each. */
export const MIN_DAY_PX = Math.ceil(WEEK_LANES * (8 * LETTER_PX + SIDE_PX))

export interface Placed { block: Block; lane: number; lanes: number; top: number; height: number; nameLines: number }
/** What did not fit in a half hour of a week. `span` is how many lanes the "+3" goes over. */
export interface More { count: number; problem: boolean; lane: number; span: number; lanes: number; top: number; from: number }
export interface Layout { hours: { hour: number; top: number }[]; height: number; days: { placed: Placed[]; more: More[] }[] }

/** How many lines a name takes in a width: it breaks after a hyphen or at a space, and inside a word too long for a line. */
export function linesOf(name: string, letters: number): number {
  const width = Math.max(1, Math.floor(letters))
  let lines = 1
  let used = 0
  for (const part of name.split(/(?<=[-\s])/)) {
    if (used && used + part.trimEnd().length > width) { lines++; used = 0 }
    used += part.length
    while (used > width && part.trimEnd().length > width) { lines++; used -= width }
  }
  return lines
}

interface Cell { block: Block; lane: number; lanes: number; row: number; nameLines: number; px: number }

/** One day's blocks in lanes and rows, before the heights are known. */
function cellsOf(blocks: readonly Block[], width: number, week: boolean): { cells: Cell[]; more: Omit<More, 'top'>[] } {
  const cells: Cell[] = []
  const more: Omit<More, 'top'>[] = []
  // Blocks that touch the same stretch of time share its lanes; a block alone in its time has the whole day's width.
  const groups: Block[][] = []
  let end = -1
  for (const b of [...blocks].sort((a, c) => a.from - c.from)) {
    if (b.from >= end) groups.push([])
    groups.at(-1)!.push(b)
    end = Math.max(end, Math.ceil(b.to))
  }
  for (const group of groups) {
    const windows = group.filter(b => b.window).sort((a, b) => a.from - b.from || byWeight(a, b))
    const points = groupBy(group.filter(b => !b.window), b => b.from)
    const most = Math.max(0, ...[...points.values()].map(p => p.length))
    const cap = week ? WEEK_LANES : Infinity
    const hidden: Block[] = []
    const until: number[] = []
    const lane = new Map<Block, number>()
    for (const w of windows) {
      let l = until.findIndex(t => t <= w.from)
      if (l === -1 && until.length < cap) l = until.push(0) - 1
      if (l === -1) { hidden.push(w); continue }
      until[l] = Math.ceil(w.to)
      lane.set(w, l)
    }
    const used = until.length
    const wide = week ? WEEK_LANES : Math.max(1, Math.floor(width / 220))
    const lanes = Math.max(1, Math.min(used + most, week ? wide : Math.max(wide, used + (most ? 1 : 0))))
    const letters = (width / lanes - SIDE_PX) / LETTER_PX
    const put = (block: Block, l: number, row: number) => {
      const nameLines = Math.min(week ? 2 : 4, linesOf(scheduleLabel(block.schedule), letters))
      cells.push({ block, lane: l, lanes, row, nameLines, px: (nameLines + 1) * LINE_PX + BLOCK_PX })
    }
    for (const [w, l] of lane) put(w, l, 0)
    const taken = (slot: number) => new Set([...lane].filter(([w]) => w.from <= slot && Math.ceil(w.to) > slot).map(([, l]) => l))
    for (const [slot, ps] of points) {
      const busy = taken(slot)
      const free = Array.from({ length: lanes }, (_, i) => i).filter(l => !busy.has(l))
      const kept = week ? new Set([...ps].sort(byWeight).slice(0, free.length)) : new Set(ps)
      hidden.push(...ps.filter(p => !kept.has(p)))
      ;[...kept].sort(inOrder).forEach((p, i) => put(p, free[i % free.length]!, Math.floor(i / free.length)))
    }
    for (const [from, hs] of groupBy(hidden, b => b.from)) {
      const busy = taken(from)
      const free = Array.from({ length: lanes }, (_, i) => i).filter(l => !busy.has(l))
      more.push({ count: hs.length, problem: hs.some(h => h.problem), lane: free[0] ?? lanes - 1, span: Math.max(1, free.length), lanes, from })
    }
  }
  return { cells, more }
}

/** Every block of these days in px. `width` is one day's. All days share the row heights, so an hour is one line across the week. */
export function layoutDays(days: readonly (readonly Block[])[], o: { width: number; week: boolean }): Layout {
  const laid = days.map(d => cellsOf(d, o.width, o.week))
  const need = Array.from({ length: HALF_HOURS }, () => EMPTY_PX)
  const rowTops = laid.map(({ cells, more }) => {
    const tops = new Map<number, number[]>()
    for (const [slot, cs] of groupBy(cells, c => c.block.from)) {
      const rows: number[] = []
      for (const c of cs) rows[c.row] = Math.max(rows[c.row] ?? 0, c.px)
      const at = [0]
      for (const px of rows) at.push(at.at(-1)! + px)
      tops.set(slot, at)
      need[slot] = Math.max(need[slot]!, at.at(-1)!)
    }
    for (const m of more) need[m.from] = Math.max(need[m.from]!, (tops.get(m.from)?.at(-1) ?? 0) + MORE_PX)
    return tops
  })
  const all = days.flat()
  const first = Math.min(DAY_FROM, ...all.map(b => b.from - (b.from % 2)))
  const last = Math.max(DAY_TO, ...all.map(b => Math.ceil(b.to / 2) * 2))
  const y: number[] = []
  let at = 0
  for (let i = 0; i <= HALF_HOURS; i++) {
    y.push(at)
    if (i >= first && i < last) at += need[i] ?? 0
  }
  const pos = (t: number) => { const i = Math.floor(t); return y[i]! + (t - i) * ((y[i + 1] ?? y[i]!) - y[i]!) }
  return {
    hours: Array.from({ length: (last - first) / 2 }, (_, i) => ({ hour: first / 2 + i, top: y[first + i * 2]! })),
    height: at,
    days: laid.map(({ cells, more }, d) => ({
      placed: cells.map(c => {
        const top = y[c.block.from]! + rowTops[d]!.get(c.block.from)![c.row]!
        return { block: c.block, lane: c.lane, lanes: c.lanes, top, height: Math.max(c.block.window ? pos(c.block.to) - top : 0, c.px) - 2, nameLines: c.nameLines }
      }),
      more: more.map(m => ({ ...m, top: y[m.from + 1]! - MORE_PX })),
    })),
  }
}

// --- words, and what is remembered -----------------------------------------------------

const PROBLEM_WORDS: Record<string, string> = { missed: 'missed', error: 'error', 'no-reply': 'no reply', 'check-error': 'check error' }
export const problemWord = (outcome: string): string => PROBLEM_WORDS[outcome] ?? 'failed'
/** "3 missed", "2 errors". */
export const problemCount = (n: number, outcome: string): string => `${n} ${problemWord(outcome)}${n > 1 && outcome.endsWith('error') ? 's' : ''}`

export const UPKEEP_KEY = 'sya:calendar-upkeep'
interface KVLike { get(key: string): string | null; set(key: string, value: string): void }
/** Does the day show upkeep? Remembered on this browser; off until it is turned on. */
export const readShowUpkeep = (kv: KVLike): boolean => kv.get(UPKEEP_KEY) === '1'
export const writeShowUpkeep = (kv: KVLike, on: boolean): void => kv.set(UPKEEP_KEY, on ? '1' : '0')
