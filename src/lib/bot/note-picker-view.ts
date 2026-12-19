// What the dashboard's "Reminders from its notes" card shows for one agent: the NOTE_PICKER setting, whether this agent
// can use it at all, and what the picker did in the last 7 days, from the picks log (names of notes, never message text).
// Never throws: a missing or damaged log shows nothing.

import { harnessOf } from '../harness/harness.ts'
import { chooseWay, median, parseSettings, readPickLog, type PickLine, type PickerMode } from './note-picker.ts'

export const WINDOW_DAYS = 7
const NAME_CUT = 80
export const NO_LOGIN = 'it does not run on Claude Code with a Claude sign-in, and the reminders have no API key or Ollama server of their own. The docs (BRAIN.md, "The note picker") say how to set one up.'

export interface PickerWeek {
  /** Messages looked at. */
  looked: number
  /** Went with notes (NOTE_PICKER=show). */
  withNotes: number
  /** The picker found nothing that fitted. */
  nothingFitted: number
  /** The picks came after the message had gone. */
  late: number
  /** Median time of a pick, in ms (a model's first load is left out). */
  medianMs: number
  /** The notes picked most, by name, at most five. */
  top: { name: string; count: number }[]
}

export interface PickerView {
  mode: PickerMode
  /** Null = this agent can use it; else why it cannot, in plain words. */
  unavailable: string | null
  /** Plain words about settings that were not understood. */
  warnings: string[]
  week: PickerWeek | null
}

const cleanName = (s: string): string => s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069<>]/g, '').trim().slice(0, NAME_CUT)

/** The last 7 days of the log; null when there is nothing in them. Damaged lines and lines of another shape are left out. */
export function weekOf(lines: unknown[], now: number): PickerWeek | null {
  const cut = now - WINDOW_DAYS * 86_400_000
  const mine: PickLine[] = []
  for (const l of lines) {
    if (!l || typeof l !== 'object') continue
    const r = l as Partial<PickLine>
    const at = typeof r.ts === 'string' ? Date.parse(r.ts) : NaN
    if (!(at >= cut && at <= now + 86_400_000)) continue
    mine.push({ ...(r as PickLine), picked: Array.isArray(r.picked) ? r.picked.filter((n): n is string => typeof n === 'string') : [], ms: typeof r.ms === 'number' && Number.isFinite(r.ms) ? r.ms : 0 })
  }
  if (!mine.length) return null
  const counts = new Map<string, number>()
  for (const l of mine) for (const n of new Set(l.picked)) { const c = cleanName(n); if (c) counts.set(c, (counts.get(c) ?? 0) + 1) }
  return {
    looked: mine.length,
    withNotes: mine.filter(l => Array.isArray(l.shown) && l.shown.length > 0).length,
    nothingFitted: mine.filter(l => !l.picked.length).length,
    late: mine.filter(l => l.late === true).length,
    medianMs: median(mine.filter(l => !l.firstLoad).map(l => l.ms)),
    top: [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1)).slice(0, 5),
  }
}

/** `env` is the agent's declaration (bots/<name>.env), `botDir` its folder. */
export function pickerView(env: Record<string, string | undefined>, botDir: string, now = Date.now()): PickerView {
  // The declaration names the tool as BOT_HARNESS; the launch passes it to the picker under its own name (lib/bot/config.ts).
  const settings = parseSettings({ ...env, NOTE_PICKER_AGENT_TOOL: harnessOf(env as Record<string, string>).harness.kind })
  let unavailable: string | null = null
  try {
    const way = chooseWay({ botDir, settings, fetch: (() => Promise.reject(new Error('not used here'))) as never, warn: () => {}, threadTail: () => '', session: new Set() } as never)
    // chooseWay's own words name settings, for the log; this is for a person.
    if ('why' in way) unavailable = NO_LOGIN
  } catch { /* cannot tell: not said to be unavailable */ }
  let week: PickerWeek | null = null
  try { week = weekOf(readPickLog(botDir), now) } catch { /* nothing shown */ }
  return { mode: settings.mode, unavailable, warnings: settings.warnings, week }
}
