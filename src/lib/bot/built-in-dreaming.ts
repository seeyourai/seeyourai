// The built-in nightly "dreaming" run: every agent that keeps a memory/ folder consolidates it once a
// night, without anyone writing a schedule file. It is a schedule that has no file: this module says
// whether it runs for an agent, when, and what it types. The tick fires it (commands/tick.ts) and the
// Schedules page lists it (commands/schedules.ts). Pure: callers read the files.

import { isRestrictedBot } from './restricted.ts'
import { isPaused, scheduleBody } from './schedule-file.ts'

/** The name the built-in run goes by in the run list. A schedule file of this name is the owner's own. */
export const DREAMING_NAME = 'built-in-dreaming'
/** An agent's own switch, in its .env: on or off. Not set = follow the computer's default (DEFAULT_DREAMING). */
export const DREAMING_KEY = 'BOT_DREAMING'

/** The nightly window: 03:00 to 04:59 local, one slot per minute. */
const SLOTS = 120

const fnv1a = (s: string): number => {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0
  return h
}

/**
 * Each agent's minute in the window. It starts at a hash of the name, so it is the same every night; agents are taken
 * in name order and one whose minute is taken moves on to the next free one, so no two share a minute.
 */
export function dreamingSlots(names: readonly string[]): Map<string, { hour: number; minute: number; cron: string }> {
  const taken = new Set<number>()
  const out = new Map<string, { hour: number; minute: number; cron: string }>()
  for (const name of [...new Set(names)].sort()) {
    let slot = fnv1a(name) % SLOTS
    for (let i = 0; i < SLOTS && taken.has(slot); i++) slot = (slot + 1) % SLOTS
    taken.add(slot)
    const hour = 3 + Math.floor(slot / 60)
    const minute = slot % 60
    out.set(name, { hour, minute, cron: `${minute} ${hour} * * *` })
  }
  return out
}

/** What is typed into the agent's session. */
export const DREAMING_PROMPT =
  'Nightly memory pass. Run the memory-consolidation skill on your own memory/ folder in nightly mode (conservative: dedupe, merge, reindex). ' +
  'Keep its two rails: never drop more than 25% of the index links in one pass (abort, restore the index, report), and keep every index line under 200 characters, moving details into the note first. ' +
  'Never delete a note whose content lives nowhere else. One commit for the pass, none if nothing changed. Stay quiet unless something needs the owner.'

export type DreamingWhy = 'default' | 'computer' | 'agent' | 'locked-down' | 'no-memory' | 'own-schedule'

export interface DreamingState {
  enabled: boolean
  why: DreamingWhy
  /** The agent's own schedule that already does this, when that is why it is skipped. */
  ownSchedule?: string
  /** The line the Schedules page shows. */
  note: string
}

const onOff = (v: string | undefined): boolean | null => {
  const t = (v ?? '').trim().toLowerCase()
  return t === 'on' ? true : t === 'off' ? false : null
}

/** A schedule that already consolidates memory: its name or its text says memory consolidation or dreaming. Paused ones do not count. */
export function ownDreamingSchedule(files: readonly { name: string; text: string }[]): string | null {
  for (const f of files) {
    if (f.name === DREAMING_NAME || isPaused(f.text)) continue
    if (/memory[\s-]+consolidation|dreaming/i.test(`${f.name}\n${scheduleBody(f.text)}`)) return f.name
  }
  return null
}

/**
 * Does the built-in run happen for this agent? The agent's own BOT_DREAMING wins, then the computer's
 * DEFAULT_DREAMING, then the built-in default: on for an agent with a memory/ folder, off for a locked-down one.
 * Nothing runs without a memory folder, and nothing runs twice: an agent's own dreaming schedule replaces it.
 */
export function dreamingState(i: {
  raw: Readonly<Record<string, string | undefined>>
  botCmd: string
  computerDefault: boolean | null
  hasMemory: boolean
  ownSchedule: string | null
}): DreamingState {
  if (!i.hasMemory) return { enabled: false, why: 'no-memory', note: 'Off: this agent has no memory/ folder.' }
  const own = onOff(i.raw[DREAMING_KEY])
  const restricted = isRestrictedBot(i.raw, i.botCmd)
  let enabled: boolean
  let why: DreamingWhy
  if (own !== null) [enabled, why] = [own, 'agent']
  else if (i.computerDefault !== null) [enabled, why] = [i.computerDefault, 'computer']
  else if (restricted) [enabled, why] = [false, 'locked-down']
  else [enabled, why] = [true, 'default']
  if (enabled && i.ownSchedule) {
    return { enabled: false, why: 'own-schedule', ownSchedule: i.ownSchedule, note: `Skipped: this agent's own schedule "${i.ownSchedule}" already consolidates its memory, so nothing runs twice.` }
  }
  const note = enabled
    ? { agent: 'On: turned on for this agent.', computer: "On: the computer's default.", default: 'On by default for agents with a memory folder.' }[why as 'agent' | 'computer' | 'default']
    : { agent: 'Off: turned off for this agent.', computer: "Off: the computer's default.", 'locked-down': 'Off: this agent is locked down. The owner can turn it on.' }[why as 'agent' | 'computer' | 'locked-down']
  return { enabled, why, note: note! }
}
