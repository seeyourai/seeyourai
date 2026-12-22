// Instructions made to fit a program's size limit (Codex reads 32 KiB and drops the rest without telling the agent).
// Nothing is dropped silently: each part that is cut says so where it is cut, how much is missing, and which file has the rest.

import { notePrivacy } from '../../brain/note-rules.ts'
import { maskSecrets, secretKinds } from '../../lib/core/mask-secrets.ts'

/** One part of an instructions file: its own lines (`file` null), or a file one of its lines imports. */
export interface Piece {
  text: string
  file: { /** Where it is, whole. */ path: string; /** As the text calls it. */ shown: string; /** The file that imports it, as the text calls it. */ by: string } | null
}

export const bytesOf = (s: string): number => Buffer.byteLength(s)

/** A piece as the text holds it: an imported file between its marker lines. */
export const pieceText = (p: Piece): string => p.file
  ? `<!-- seeyourai: begin ${p.file.shown} (imported by ${p.file.by}) -->\n${p.text.replace(/\n+$/, '')}\n<!-- seeyourai: end ${p.file.shown} -->`
  : p.text

/** Why an imported file stays out of what another company's program is given, or null. */
export const leftOutWhy = (text: string): string | null => notePrivacy(text).private ? 'it is marked private' : null

/** Text with anything shaped like a secret masked; text with none comes back as it is. */
export const withoutSecrets = (text: string): string => (secretKinds(text).length ? maskSecrets(text) : text)

/** The start of `s` in at most `max` bytes: whole characters, and whole lines unless that loses more than half. */
function startOf(s: string, max: number): string {
  if (max <= 0) return ''
  const buf = Buffer.from(s)
  let n = Math.min(max, buf.length)
  while (n > 0 && n < buf.length && (buf[n]! & 0xc0) === 0x80) n--
  const t = buf.subarray(0, n).toString()
  const nl = t.lastIndexOf('\n')
  return (nl > t.length / 2 ? t.slice(0, nl) : t).trimEnd()
}

/**
 * `text` in at most `max` bytes, with a line that says what is missing and where it is. Under the size of that line, just the
 * line. `of`: when `text` is one part of the file, the size of the whole and how much of it is already shown.
 */
export function cutTo(text: string, max: number, name: string, path: string, of?: { total: number; shown: number }): string {
  if (bytesOf(text) <= max) return text
  const total = of?.total ?? bytesOf(text)
  const note = (missing: number) => `(Cut here for length: ${missing} of the ${total} bytes of ${name} are not shown. Read them in ${path})`
  const kept = startOf(text, max - bytesOf(note(total)) - 2)
  return kept ? `${kept}\n\n${note(total - bytesOf(kept) - (of?.shown ?? 0))}` : note(total - (of?.shown ?? 0))
}

/** `room` shared between parts of these sizes: a small part is kept whole, and what it does not use goes to the larger ones. */
export function shareRoom(sizes: readonly number[], room: number): number[] {
  const out = sizes.map(() => 0)
  let left = Math.max(0, room)
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[a]! - sizes[b]!)
  order.forEach((i, at) => {
    out[i] = Math.min(sizes[i]!, Math.floor(left / (order.length - at)))
    left -= out[i]!
  })
  return out
}

/** Room each cut's own line and an imported file's marker lines may take. */
const lineRoom = (p: Piece): number => (p.file ? bytesOf(pieceText({ ...p, text: '' })) + 1 : 1)

export interface Fitted { text: string; /** The files not shown whole. */ cut: string[] }

/**
 * The pieces, in order, in at most `max` bytes. The file's own lines (the rules) come first when there is too much: only
 * when they alone do not fit are they cut. The imported files share what is left. `self`: the file the own lines are from.
 */
export function fitPieces(pieces: readonly Piece[], max: number, self: { shown: string; path: string }): Fitted {
  const whole = pieces.map(pieceText).join('\n')
  if (bytesOf(whole) <= max) return { text: whole, cut: [] }
  const files = pieces.filter(p => p.file)
  const own0 = pieces.reduce((n, p) => n + (p.file ? 0 : bytesOf(p.text) + 1), 0)
  // So many imports that not even the line for each fits beside the rules: the last ones share one line.
  const markers = (list: readonly Piece[]): number => list.reduce((n, p) => n + lineRoom(p) + Math.min(bytesOf(p.text), bytesOf(cutTo(p.text, 0, p.file!.shown, p.file!.path))), 0)
  const manyLine = (n: number): string => `(Not shown for length: ${n} more imported files. Their names are in ${self.path})`
  const roomForFiles = max - Math.min(own0, Math.floor(max * 3 / 4))
  if (files.length > 1 && markers(files) > roomForFiles) {
    let keep = files.length - 1
    while (keep > 0 && markers(files.slice(0, keep)) + bytesOf(manyLine(files.length)) + 1 > roomForFiles) keep--
    const gone = new Set(files.slice(keep))
    const line = manyLine(gone.size)
    const at = pieces.findIndex(p => gone.has(p))
    const fewer = pieces.flatMap((p, i) => (gone.has(p) ? (i === at ? [{ text: line, file: null }] : []) : [p]))
    const fitted = fitPieces(fewer, max, self)
    return { text: fitted.text, cut: [...fitted.cut, ...[...gone].map(p => p.file!.shown)] }
  }
  const cut: string[] = []
  // A cut file still shows the line that says so.
  const leastOf = (p: Piece): number => Math.min(bytesOf(p.text), bytesOf(cutTo(p.text, 0, p.file!.shown, p.file!.path)))
  let room = max - pieces.reduce((n, p) => n + lineRoom(p), 0) - files.reduce((n, p) => n + leastOf(p), 0)
  const total = pieces.reduce((n, p) => n + (p.file ? 0 : bytesOf(p.text)), 0)
  let shown = 0
  const own = pieces.map(p => {
    if (p.file) return ''
    if (cut.length) return '' // the line where it was cut counts this part too
    const size = bytesOf(p.text)
    if (size <= room) { room -= size; shown += size; return p.text }
    cut.push(self.shown)
    const t = cutTo(p.text, room, self.shown, self.path, { total, shown })
    room = 0
    return t
  })
  const shares = shareRoom(files.map(p => bytesOf(p.text) - leastOf(p)), room)
  const text = pieces.map((p, i) => {
    if (!p.file) return own[i]!
    const t = cutTo(p.text, leastOf(p) + shares[files.indexOf(p)]!, p.file.shown, p.file.path)
    if (t !== p.text) cut.push(p.file.shown)
    return pieceText({ ...p, text: t })
  }).join('\n')
  return { text, cut }
}
