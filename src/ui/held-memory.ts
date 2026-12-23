// Memory held for the owner: a note or skill an agent's job proposed after working on outside input. The server keeps
// it apart from the brain (brain/quarantine.ts); the page only shows it, as plain text, and the owner keeps or drops it.
// No DOM here, so tests can run it.

import { linkedWho } from './learning-words.ts'

export interface HeldItem {
  id: string
  kind: 'note' | 'skill'
  name: string
  op: string
  /** Who proposed it: `job:<id>` or an instance. */
  source: string
  /** What the proposer was working on (a channel such as 'mail'), from the record, never the text. */
  outside: string | null
  /** The agent sorts it itself (brain/own-held.ts). */
  sorts?: true
  /** Nobody has to decide it: it goes by itself within this many days. */
  lapses?: number
  createdAt: number
  bytes: number
  lines: number
  /** How many hidden (zero-width, bidirectional, control) characters the text holds. */
  hidden: number
}

/** The list: `canRead` is false when sign-in is off here (the owner sees that something is held, and cannot read or keep it). */
export interface HeldList { agent: string; canRead: boolean; held: HeldItem[] }

/** "note", "skill": the part, in the words the page uses. */
export const partLabel = (h: Pick<HeldItem, 'kind'>): string => (h.kind === 'skill' ? 'skill' : 'note')

/** Where it came from: the proposer, and the outside input it worked on when the record says so. */
export function sourceLabel(h: Pick<HeldItem, 'source' | 'outside'>): string {
  const linked = linkedWho(h.outside)
  if (linked) return linked.charAt(0).toUpperCase() + linked.slice(1)
  const who = h.source.startsWith('job:') ? `job ${h.source.slice(4)}` : h.source
  return h.outside ? `${who}, from outside input (${h.outside})` : who
}

/** "3h ago": the age, from the time it was made. */
export function heldAge(createdAt: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - createdAt) / 1000))
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60)
  return d > 0 ? `${d}d ago` : h > 0 ? `${h}h ago` : m > 0 ? `${m}m ago` : 'just now'
}

/** "1.2 KB, 14 lines". */
export function sizeLabel(h: Pick<HeldItem, 'bytes' | 'lines'>): string {
  const b = h.bytes < 1024 ? `${h.bytes} B` : `${(h.bytes / 1024).toFixed(1)} KB`
  return `${b}, ${h.lines} ${h.lines === 1 ? 'line' : 'lines'}`
}
