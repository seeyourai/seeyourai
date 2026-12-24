// How far each person has read each chat, so a message read on one device loses its notification on all of them.
//
//   const marks = readMarksOf(home)                      one per home: the feed, web push and the routes share it
//   marks.move('owner', [{ bot, thread, id, ts }])       the person has read the thread up to that message
//   marks.covers('owner', item)                          has that person read this message?
//
// A mark names a MESSAGE, and its time is the one written in the thread (the route looks it up), never a clock of the device
// that read it. A mark only moves forward. What it does not clearly cover counts as unread: a notification stays when in doubt.
//
// Kept per person ('owner' for the owner's devices, the person's id for a member's) in <home>/notify-read.json, the
// MARKS_KEPT chats read last. A mark that fell off the end costs nothing but a notification that stays.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { markCovers, type ReadMark } from './view.ts'

export { markCovers, type ReadMark }

/** The owner's devices are one reader; a member is their person id. */
export const OWNER_READER = 'owner'
export const MARKS_KEPT = 200
const READERS_KEPT = 64
/** A message heard this much later than a mark was set, and dated before it, was not what was read (a clock set back, a line dated earlier). */
export const LATE_MS = 5_000

/** What `covers` needs of a message. */
export type Readable = Pick<ReadMark, 'bot' | 'thread' | 'id' | 'ts'>

export interface Moved { reader: string; mark: ReadMark; was: ReadMark | undefined; /** The mark before it is from before this revision (0 = none). */ wasRev: number; rev: number; by?: string }

export interface ReadMarks {
  of(reader: string, bot: string, thread: string): ReadMark | undefined
  /** Move marks forward; returns those that moved. `after`: the message is known to come later in the thread than this one, whatever the times say (the clock was set back). `by`: the session that said so. */
  move(reader: string, marks: readonly (ReadMark & { after?: string })[], by?: string): ReadMark[]
  /** `heard`: when the message got here (this store's clock), if it is known. */
  covers(reader: string, msg: Readable, heard?: number): boolean
  /** The marks moved after revision `rev` (-1: all of them), oldest first. */
  since(reader: string, rev: number): ReadMark[]
  rev(): number
  now(): number
  onMove(f: (m: Moved) => void): () => void
}

interface Held { mark: ReadMark; rev: number; at: number }

const isMark = (m: unknown): m is ReadMark => {
  const r = m as Partial<Record<keyof ReadMark, unknown>> | null
  return !!r && typeof r === 'object' && [r.bot, r.thread, r.id, r.ts].every(v => typeof v === 'string' && v !== '') && Number.isFinite(Date.parse(r.ts as string))
}

/** `now`: a clock that only goes forward (ms). */
export function createReadMarks(file: string, now: () => number = () => performance.now()): ReadMarks {
  let rev = 0
  let readers: Map<string, Map<string, Held>> | null = null
  const newest = new Map<string, number>()
  const listeners = new Set<(m: Moved) => void>()
  const keyOf = (bot: string, thread: string) => `${bot}\n${thread}`

  const load = (): Map<string, Map<string, Held>> => {
    if (readers) return readers
    readers = new Map()
    try {
      const raw = (JSON.parse(readFileSync(file, 'utf8')) as { readers?: unknown }).readers
      for (const [reader, list] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
        const of = new Map<string, Held>()
        // Set before this process started: anything heard now came after it.
        for (const m of Array.isArray(list) ? list.filter(isMark) : []) of.set(keyOf(m.bot, m.thread), { mark: { bot: m.bot, thread: m.thread, id: m.id, ts: m.ts }, rev: ++rev, at: -Infinity })
        readers.set(reader, of)
        newest.set(reader, rev)
      }
    } catch { /* none yet, or unreadable: nothing is known to be read */ }
    return readers
  }
  const save = () => writeFileAtomicSync(file, JSON.stringify({ readers: Object.fromEntries([...load()].map(([r, of]) => [r, [...of.values()].map(h => h.mark)])) }) + '\n', { mode: 0o600 })

  return {
    of: (reader, bot, thread) => load().get(reader)?.get(keyOf(bot, thread))?.mark,
    move(reader, marks, by) {
      const all = load()
      const of = all.get(reader) ?? new Map<string, Held>()
      const moved: Moved[] = []
      for (const m of marks) {
        if (!isMark(m)) continue
        const key = keyOf(m.bot, m.thread)
        const was = of.get(key)
        if (was && !(Date.parse(m.ts) > Date.parse(was.mark.ts)) && m.after !== was.mark.id) continue
        const mark = { bot: m.bot, thread: m.thread, id: m.id, ts: new Date(m.ts).toISOString() }
        of.delete(key) // to the end: the last read is kept longest
        of.set(key, { mark, rev: ++rev, at: now() })
        moved.push({ reader, mark, was: was?.mark, wasRev: was?.rev ?? 0, rev, ...(by ? { by } : {}) })
      }
      if (!moved.length) return []
      while (of.size > MARKS_KEPT) of.delete(of.keys().next().value!)
      all.delete(reader)
      all.set(reader, of)
      while (all.size > READERS_KEPT) all.delete(all.keys().next().value!)
      newest.set(reader, rev)
      save()
      for (const m of moved) for (const f of [...listeners]) f(m)
      return moved.map(m => m.mark)
    },
    covers(reader, msg, heard) {
      const h = load().get(reader)?.get(keyOf(msg.bot, msg.thread))
      if (!h || !markCovers(h.mark, msg)) return false
      return h.mark.id === msg.id || heard === undefined || heard - h.at <= LATE_MS
    },
    since(reader, from) {
      const of = load().get(reader)
      if (!of || (newest.get(reader) ?? 0) <= from) return []
      return [...of.values()].filter(h => h.rev > from).map(h => h.mark)
    },
    rev: () => { load(); return rev },
    now,
    onMove(f) { listeners.add(f); return () => { listeners.delete(f) } },
  }
}

const stores = new Map<string, ReadMarks>()
/** This computer's marks: the same object for everything that asks, since the feed and web push hear of a move from it. */
export function readMarksOf(home: string): ReadMarks {
  const file = join(home, 'notify-read.json')
  let s = stores.get(file)
  if (!s) stores.set(file, s = createReadMarks(file))
  return s
}
