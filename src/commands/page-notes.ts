// The daemon's side of notes on the live browser view (rules: lib/browser/page-notes.ts). It keeps the
// notes (`canvas-notes.json`, written only here), reads which the agent has resolved
// (`canvas-notes-resolved.json`, written only by the agent's channel server), and tells the agent of a new
// note as an ordinary message from the person in the open thread, the way a canvas tap is told.

import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Sender } from '../lib/channels/sender.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import {
  addNote, formatNote, livePins, NOTE_FILE, NOTE_NOT_ON_PAGE, NOTE_RESOLVED_FILE, pageKey, parseNoteLog, parseResolved, removeNote,
  type NoteLog, type PageNote, type Probe, type ResolvedLog,
} from '../lib/browser/page-notes.ts'
import { appendMessage, chatDir, sanitizeId } from './chat.ts'
import { inTurn } from './canvas.ts'

async function readJson(path: string): Promise<unknown> {
  try { return JSON.parse(await readFile(path, 'utf8')) } catch { return null }
}

export async function loadNoteFiles(home: string, bot: string): Promise<{ log: NoteLog; resolved: ResolvedLog }> {
  const dir = chatDir(home, bot)
  return { log: parseNoteLog(await readJson(join(dir, NOTE_FILE))), resolved: parseResolved(await readJson(join(dir, NOTE_RESOLVED_FILE))) }
}

/** The pins to draw: notes the agent has not resolved. */
export async function loadPins(home: string, bot: string): Promise<PageNote[]> {
  const { log, resolved } = await loadNoteFiles(home, bot)
  return livePins(log, resolved)
}

export type RecordNoteResult = { ok: true; note: PageNote; thread: string } | { ok: false; error: string }

/** A note: stored as a pin, and told to the agent as a message in `thread`. Refused past the cap or off a web page. */
export function recordNote(
  home: string,
  bot: string,
  input: { thread: string; text: string; probe: Probe; keepQuery?: boolean },
  now: Date,
  sender?: Sender,
): Promise<RecordNoteResult> {
  return inTurn(bot, async () => {
    const page = pageKey(input.probe.url)
    if (!page) return { ok: false, error: NOTE_NOT_ON_PAGE } as const
    const { log, resolved } = await loadNoteFiles(home, bot)
    // The pin sits where the page is, not where the window is: the point plus how far the page was scrolled.
    const added = addNote(log, resolved, { text: input.text, page, x: input.probe.x + input.probe.scrollX, y: input.probe.y + input.probe.scrollY }, now)
    if (!added.ok) return added
    const thread = sanitizeId(input.thread)
    await mkdir(chatDir(home, bot), { recursive: true })
    await writeFileAtomic(join(chatDir(home, bot), NOTE_FILE), JSON.stringify(added.log))
    await appendMessage(home, bot, thread, 'in', formatNote(added.note, input.probe, { keepQuery: input.keepQuery }), undefined, undefined, undefined, sender, undefined, undefined, 'page note')
    return { ok: true, note: added.note, thread } as const
  })
}

/** The person takes a pin off. Always safe to repeat. */
export function dropNote(home: string, bot: string, n: number): Promise<void> {
  return inTurn(bot, async () => {
    const { log } = await loadNoteFiles(home, bot)
    const next = removeNote(log, n)
    if (next.notes.length === log.notes.length) return
    await writeFileAtomic(join(chatDir(home, bot), NOTE_FILE), JSON.stringify(next))
  })
}
