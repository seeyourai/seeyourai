// Reminders: when the owner writes to an agent, a small model picks which of the agent's saved notes fit the message, and the agent
// gets their names with it. Off unless the agent's NOTE_PICKER says log (only write down what would fit) or show. See docs/BRAIN.md.
//
//   const reminders = remindersFor(process.env, { botDir, threadTail, say })   null when it is off
//   const holder = reminders?.holder(deliverAgain)                             show: a message waits a moment for its notes
//   holder.take(key, thread, text, meta, reminders.mayWait(meta, text))        what to deliver now, or null: it waits
//   reminders?.note(meta)                                                      after a delivery: write down what would fit
//
// Nothing here throws or holds up a message for long: a pick that fails means it goes without notes. What was picked is read by
// `seeyourai internal note-picks` and the dashboard card (./app.ts); the setting and its words are in ./view.ts.

import { eligible, onceEach, parseSettings, runPick, type PickerMode } from './picker.ts'
import { isSpoken, NoteHolder, SHOW_WAIT_MS } from './show.ts'

export type { PickerMode } from './picker.ts'
export { type NoteHolder, SHOW_FIRST_LINE } from './show.ts'

export interface RemindersDeps {
  botDir: string
  /** The last part of a thread's file, where the message and the lines before it are read. */
  threadTail: (thread: string) => string
  /** One line for the log. A reason why nothing is picked is said once. */
  say: (line: string) => void
}

export interface Reminders {
  mode: Exclude<PickerMode, 'off'>
  /** show: holds one message at a time until its notes are picked, a few seconds at most, then calls `wake`. log: null. */
  holder(wake: () => void): NoteHolder | null
  /** show: may this message wait (the owner's own typed message, never one spoken on a call)? */
  mayWait(meta: Record<string, string>, text: string): boolean
  /** Write down what would fit a message that has gone out. Returns at once. */
  note(meta: Record<string, string>): void
}

export function remindersFor(env: Record<string, string | undefined>, d: RemindersDeps): Reminders | null {
  const settings = parseSettings(env)
  const warn = onceEach(d.say)
  for (const w of settings.warnings) warn(w)
  const mode = settings.mode
  if (mode === 'off') return null
  const session = new Set<string>()
  const run = { botDir: d.botDir, settings, fetch: (u: string, i: RequestInit) => fetch(u, i), threadTail: d.threadTail, session, warn }
  return {
    mode,
    holder: wake => mode !== 'show' ? null : new NoteHolder({
      // The wait can be set shorter or longer for a test only; owners have no setting for it.
      waitMs: Number(env.BOT_NOTE_SHOW_WAIT_MS) || SHOW_WAIT_MS,
      now: Date.now,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: t => clearTimeout(t as ReturnType<typeof setTimeout>),
      pick: async (meta, onPicked) => {
        const line = await runPick({ ...run, onPicked }, meta)
        if (line) d.say(`note pick for id=${meta.id || '?'} written down${line.late ? ' (late)' : ''}`)
        return line
      },
      wake,
      log: d.say,
    }),
    mayWait: (meta, text) => mode === 'show' && eligible(meta, text) && !isSpoken(text),
    note: meta => { setTimeout(() => { runPick(run, meta).catch(() => {}) }, 0) },
  }
}
