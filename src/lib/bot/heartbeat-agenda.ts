// The heartbeat agenda: the agent's own calendar for its heartbeat, `schedules/heartbeat-agenda.md`.
// One line per entry: `- HH:MM [days] text`, or `- HH:MM-HH:MM [days] text` for a stretch of the day
// (it may cross midnight). The file is the agent's: the framework reads it and never rewrites it.
// Times are the computer's local time. This module is the pure part.

import { heartbeatCron, type HeartbeatCadence } from './heartbeat.ts'

export const AGENDA_NAME = 'heartbeat-agenda'
const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const

export interface AgendaEntry {
  /** Minute of the day it starts, 0-1439. */
  start: number
  /** Minute of the day a range ends; null for a single time. */
  end: number | null
  /** Days of the week (0 = Sunday) it applies to, ascending. Every day when all seven. */
  days: number[]
  text: string
  /** The line in the file (0-based), so an edit finds it again. */
  line: number
}

export interface ParsedAgenda { entries: AgendaEntry[]; warnings: string[] }

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6]

/** The days a word names (`weekdays`, `weekends`, `daily`, `mon,wed`), or null when it is not one. */
export function parseDays(word: string): number[] | null {
  const w = word.toLowerCase()
  if (w === 'daily' || w === 'everyday') return ALL_DAYS
  if (w === 'weekdays') return [1, 2, 3, 4, 5]
  if (w === 'weekends') return [0, 6]
  const out = new Set<number>()
  for (const p of w.split(',')) {
    if (!/^(sun|mon|tue|wed|thu|fri|sat)(day|sday|nesday|rsday|urday)?$/.test(p) && !/^(tues|thur|thurs)$/.test(p)) return null
    out.add(DAY_NAMES.indexOf(p.slice(0, 3) as (typeof DAY_NAMES)[number]))
  }
  return [...out].sort((a, b) => a - b)
}

const clock = (s: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s)
  if (!m) return null
  const h = Number(m[1]), min = Number(m[2])
  return h < 24 && min < 60 ? h * 60 + min : null
}

/** The entries in the file's text. A line that is not an entry is ignored; one that starts like one but is wrong is warned about. */
export function parseAgenda(text: string): ParsedAgenda {
  const entries: AgendaEntry[] = []
  const warnings: string[] = []
  text.split(/\r?\n/).forEach((raw, line) => {
    const m = /^\s*[-*]\s+(\d{1,2}:\d{2})(?:\s*-\s*(\d{1,2}:\d{2}))?\s*(.*)$/.exec(raw)
    if (!m) {
      if (/^\s*[-*]\s+\d/.test(raw)) warnings.push(`agenda line ${line + 1} ignored: expected "- HH:MM [days] text"`)
      return
    }
    const start = clock(m[1]!)
    const end = m[2] ? clock(m[2]) : null
    let rest = (m[3] ?? '').trim()
    if (start === null || (m[2] && end === null)) { warnings.push(`agenda line ${line + 1} ignored: not a time of day`); return }
    let days = ALL_DAYS
    const first = rest.split(/\s+/)[0] ?? ''
    const named = first ? parseDays(first) : null
    if (named) { days = named; rest = rest.slice(first.length).trim() }
    if (!rest) { warnings.push(`agenda line ${line + 1} ignored: no text`); return }
    entries.push({ start, end, days, text: rest, line })
  })
  return { entries, warnings }
}

const hhmm = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`
const DAY_LABEL = (days: number[]) =>
  days.length === 7 ? '' : days.join() === '1,2,3,4,5' ? 'weekdays ' : days.join() === '0,6' ? 'weekends ' : `${days.map(d => DAY_NAMES[d]).join(',')} `

/** One entry as it reads in a list. */
export const describeEntry = (e: AgendaEntry): string =>
  `${hhmm(e.start)}${e.end === null ? '' : `-${hhmm(e.end)}`} ${DAY_LABEL(e.days)}${e.text}`

/** The entries for this moment: a single time that is this minute, or a range that covers it (across midnight too). */
export function agendaFor(entries: AgendaEntry[], date: Date): AgendaEntry[] {
  const now = date.getHours() * 60 + date.getMinutes()
  const today = date.getDay()
  const yesterday = (today + 6) % 7
  return entries.filter(e => {
    if (e.end === null) return e.start === now && e.days.includes(today)
    if (e.end > e.start) return e.days.includes(today) && now >= e.start && now < e.end
    // Across midnight: the evening part is on its day, the morning part belongs to the day before.
    return (e.days.includes(today) && now >= e.start) || (e.days.includes(yesterday) && now < e.end)
  })
}

/** The block put above the beat's instructions; '' when nothing is on the calendar. A guide, never a checklist. */
export function agendaPromptBlock(found: AgendaEntry[]): string {
  if (!found.length) return ''
  const lines = found.map(e => `- ${e.end === null ? '' : `(${hhmm(e.start)}-${hhmm(e.end)}) `}${e.text}`).join('\n')
  return `On your calendar around now, as a guide:\n${lines}\n\nUse your judgment: do what matters most right now, skip what does not fit today, and change your agenda when it stops serving you.\n\n`
}

export interface BeatCron { /** The schedule's name. */ name: string; cron: string }

const cadenceHours = (c: HeartbeatCadence): number[] => {
  const step = Number(c.slice(0, -1))
  return Array.from({ length: Math.ceil(24 / step) }, (_, i) => i * step)
}

/**
 * Every cron the heartbeat fires on. The first (`heartbeat`) is the cadence, plus agenda times that fall on its
 * minute on every day. An agenda time on another minute, or on some days only, gets a schedule of its own
 * (`heartbeat-m30`, `heartbeat-m0-d1_2_3_4_5`), because one cron cannot say both. A range starts a beat at its start.
 */
export function heartbeatCrons(cadence: HeartbeatCadence, minute: number, entries: AgendaEntry[]): BeatCron[] {
  const groups = new Map<string, { minute: number; dow: string; hours: Set<number> }>()
  for (const e of entries) {
    const dows = e.days.length === 7 ? '*' : e.days.join(',')
    const m = e.start % 60
    const key = `${m}|${dows}`
    const g = groups.get(key) ?? { minute: m, dow: dows, hours: new Set<number>() }
    g.hours.add(Math.floor(e.start / 60))
    groups.set(key, g)
  }
  const out: BeatCron[] = []
  const main = groups.get(`${minute}|*`)
  groups.delete(`${minute}|*`)
  if (main && cadence !== '1h') {
    const hours = [...new Set([...cadenceHours(cadence), ...main.hours])].sort((a, b) => a - b)
    out.push({ name: 'heartbeat', cron: `${minute} ${hours.join(',')} * * *` })
  } else out.push({ name: 'heartbeat', cron: heartbeatCron(cadence, minute) })
  for (const g of [...groups.values()].sort((a, b) => a.minute - b.minute || a.dow.localeCompare(b.dow))) {
    const name = `heartbeat-m${g.minute}${g.dow === '*' ? '' : `-d${g.dow.replace(/,/g, '_')}`}`
    out.push({ name, cron: `${g.minute} ${[...g.hours].sort((a, b) => a - b).join(',')} * * ${g.dow}` })
  }
  return out
}

/** The text of the agenda with a new line added at the end. */
export function addAgendaLine(text: string, time: string, days: number[] | null, body: string): string {
  const [a, b] = time.split('-').map(s => s.trim())
  const s = clock(a ?? ''), e = b === undefined ? null : clock(b)
  if (s === null || (b !== undefined && e === null)) throw new Error(`"${time}" is not a time: use HH:MM or HH:MM-HH:MM`)
  const t = body.trim().replace(/\s*\r?\n\s*/g, ' ')
  if (!t) throw new Error('the agenda entry needs text')
  const line = `- ${hhmm(s)}${e === null ? '' : `-${hhmm(e)}`} ${days && days.length < 7 ? DAY_LABEL(days) : ''}${t}`
  const base = text === '' ? '# Heartbeat agenda\n\nOne line per entry: `- HH:MM [days] text`. This is my calendar; I change it as I see fit.\n\n' : text.endsWith('\n') ? text : `${text}\n`
  return `${base}${line}\n`
}

/** The text with entry number `n` (1-based, as `heartbeat show` lists them) taken out; null when there is no such entry. */
export function removeAgendaEntry(text: string, n: number): { text: string; removed: AgendaEntry } | null {
  const { entries } = parseAgenda(text)
  const e = entries[n - 1]
  if (!e) return null
  const lines = text.split('\n')
  lines.splice(e.line, 1)
  return { text: lines.join('\n'), removed: e }
}
