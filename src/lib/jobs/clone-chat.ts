import { cloneStartedLine, isCloneStartedText } from './instance-title.ts'

/** Dashboard route for a clone's chat, shared by the board and the UI. */
export const cloneHref = (agent: string, id: string): string => `/bot/${encodeURIComponent(agent)}/clone/${encodeURIComponent(id)}`

/** The longest clone message kept whole in its thread (newlines and Markdown included). */
export const THREAD_TEXT_MAX = 20_000
const THREAD_CUT = '… (cut, full text in the clone log)'

/** A clone's message for its thread: trimmed, newlines kept, cut only past THREAD_TEXT_MAX and then with a note saying so. */
export function capThreadText(text: string, max = THREAD_TEXT_MAX): string {
  const t = text.trim()
  return t.length > max ? `${t.slice(0, max - THREAD_CUT.length).trimEnd()}${THREAD_CUT}` : t
}

/** Worker diagnostics that older versions saved as outgoing messages. */
export function isCloneDiagnostic(text: string): boolean {
  return /^Claude Code \d+\.\d+\.\d+(?:[-+][\w.-]+)?$|^· [\w.-]+$/.test(text.trim())
}

/**
 * Which way a side message goes in a clone's thread: the clone to its original, the original to the clone, or a progress/card note.
 * In the clone's own chat a note is the clone speaking, so it is an ordinary bubble. The dashed note row is only for the parent agent's chat.
 */
export type CloneSide = 'to-original' | 'from-original' | 'note'

/** A thread line, as far as the side rows need it. */
export interface SideLine { side?: CloneSide; ask?: true }

/** The side row's label, naming both: "Asked helperbot ↗" (a question), "Wrote to helperbot ↗" (a mail or proposal), "helperbot answered ↘". Never says "the job". */
export function sideLabel(side: CloneSide, original: string, ask = false): string {
  if (side === 'from-original') return `${original} answered ↘`
  if (side === 'note') return 'Note'
  return `${ask ? 'Asked' : 'Wrote to'} ${original} ↗`
}

/** The text the side row's first line shows: one line, cut. The full text opens on tap. */
export function sidePreview(text: string, max = 90): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

/** The quiet status under the last message: set while the latest side message is a question the original has not answered. */
export function waitingOnOriginal(lines: readonly SideLine[], original: string): string | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const s = lines[i]!.side
    if (!s || s === 'note') continue // the clone's own progress notes say nothing about the question
    return s === 'to-original' && lines[i]!.ask ? `Waiting on ${original}'s answer` : null
  }
  return null
}

/**
 * Is this job note one the job service wrote itself (an answer arrived, a question that asked for a secret, a proposal
 * recorded), not the clone's own note call? Both are stored as note rows. The clone's own chat shows every note as its bubble;
 * the parent agent's chat keeps the compact row.
 */
export function isServiceJobNote(note: string): boolean {
  return /^(?:Answer to q\d+ \(from |ALARM: job |Proposed (?:(?:replace|archive) of )?(?:skill|note) ')/.test(note)
}

/** A remote clone's job note that is really the clone talking to its original (lib/jobs/job-files.ts writes these): a question, or a mail to the original. Null = a normal note. */
export function sideFromJobNote(note: string, original: string): { side: CloneSide; text: string; ask: boolean } | null {
  const q = /^Question q\d+, the job is blocked until it is answered: ([\s\S]*)$/.exec(note)
  if (q) return { side: 'to-original', text: q[1]!, ask: true }
  const m = /^Clone \S+ mailed (\S+?)(?: \(marked as outside input: [^)]*\))?: ([\s\S]*)$/.exec(note)
  if (m && m[1] === original) return { side: 'to-original', text: m[2]!, ask: false }
  return null
}

/** Whose chat a line is being placed in. The parent agent's chat keeps a clone update as a side row; the clone's own chat does not. */
export type CloneChatView = 'clone' | 'parent'

/** A thread line, as far as placing it on a side needs. */
export interface CloneChatLine { direction: 'in' | 'out'; text: string; side?: CloneSide }

/** Where one line belongs once a view has decided. `at` is the source line. */
export type ClonePlacement =
  | { kind: 'bubble'; author: 'owner' | 'clone'; place: 'right' | 'left'; text: string; at: number }
  | { kind: 'side'; side: CloneSide; text: string; at: number }
  | { kind: 'system'; text: string; at: number }

/**
 * Place each line of a clone's thread.
 * The started announcement is a quiet system line with its prefix once: it is neither the clone speaking nor the owner. The
 * task itself stays in the clone page's Brief, not in the chat. Only what the owner typed is on the right.
 * In the clone's own chat everything the clone says, an update included, is the clone's bubble. In the parent agent's chat
 * an update stays a side row.
 */
export function presentCloneThread(lines: readonly CloneChatLine[], view: CloneChatView): ClonePlacement[] {
  return lines.map((l, at): ClonePlacement => {
    if (!l.side && l.direction === 'out' && isCloneStartedText(l.text)) return { kind: 'system', text: cloneStartedLine(l.text), at }
    if (l.side === 'note') return view === 'parent' ? { kind: 'side', side: 'note', text: l.text, at } : { kind: 'bubble', author: 'clone', place: 'left', text: l.text, at }
    if (l.side) return { kind: 'side', side: l.side, text: l.text, at }
    return l.direction === 'in'
      ? { kind: 'bubble', author: 'owner', place: 'right', text: l.text, at }
      : { kind: 'bubble', author: 'clone', place: 'left', text: l.text, at }
  })
}

/** One placed line, still pointing at the stored message it came from. */
export interface PlacedCloneLine<L extends CloneChatLine & { id: string }> {
  source: L
  id: string
  direction: 'in' | 'out'
  text: string
  side?: CloneSide
  system?: true
}

/** The clone's own chat as display lines: the owner on the right, the clone's speech on the left, the announcement as a system line. */
export function placeCloneLines<L extends CloneChatLine & { id: string }>(lines: readonly L[]): PlacedCloneLine<L>[] {
  return presentCloneThread(lines, 'clone').map(p => {
    const source = lines[p.at]!
    if (p.kind === 'system') return { source, id: source.id, direction: 'out', text: p.text, system: true }
    if (p.kind === 'side') return { source, id: source.id, direction: 'out', text: p.text, side: p.side }
    return { source, id: source.id, direction: p.place === 'right' ? 'in' : 'out', text: p.text }
  })
}
