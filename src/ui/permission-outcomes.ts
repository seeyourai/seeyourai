// The one-line outcomes of permission prompts, kept per agent for as long as the page lives. The
// prompt card (components/PermissionPrompts.tsx) adds one when its prompt ends; the chat thread
// (components/ChatThread.tsx) draws them in time order among the messages, so a card that was
// answered collapses INTO the conversation instead of hanging above the composer.

export interface PermissionOutcomeNote { pid: string; text: string; tool: string; ts: string }

/** How many outcomes one agent keeps. */
export const KEEP_OUTCOMES = 5

const notes = new Map<string, PermissionOutcomeNote[]>()
const listeners = new Set<() => void>()
let version = 0

export const outcomeStore = {
  subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } },
  version: () => version,
  get: (bot: string): readonly PermissionOutcomeNote[] => notes.get(bot) ?? EMPTY,
  /** Add one (a pid already here is left alone). */
  add(bot: string, n: PermissionOutcomeNote) {
    const have = notes.get(bot) ?? []
    if (have.some(x => x.pid === n.pid)) return
    notes.set(bot, [...have, n].slice(-KEEP_OUTCOMES))
    version++
    for (const l of [...listeners]) l()
  },
  /** Forget everything (tests). */
  clear() { notes.clear(); version++; for (const l of [...listeners]) l() },
}
const EMPTY: readonly PermissionOutcomeNote[] = []

/** A row of the thread, or an outcome line the thread draws in its place. */
export type WithNotes<R> = R | { note: PermissionOutcomeNote }
export const isNote = <R,>(r: WithNotes<R>): r is { note: PermissionOutcomeNote } => typeof r === 'object' && r !== null && 'note' in r && Object.keys(r).length === 1

/** The rows with each outcome placed before the first row written after it (at the end when none was). */
export function placeNotes<R>(rows: readonly R[], bot: string, tsOf: (r: R) => string | undefined): WithNotes<R>[] {
  const list = outcomeStore.get(bot)
  if (!list.length) return [...rows]
  const out: WithNotes<R>[] = [...rows]
  const when = (r: WithNotes<R>) => Date.parse((isNote(r) ? r.note.ts : tsOf(r as R)) ?? '')
  for (const n of [...list].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))) {
    const at = Date.parse(n.ts)
    let i = out.length
    while (i > 0 && Number.isFinite(when(out[i - 1]!)) && when(out[i - 1]!) > at) i--
    out.splice(i, 0, { note: n })
  }
  return out
}
