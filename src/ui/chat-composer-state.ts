// The chat composer's send state: idle -> sending -> idle (sent: text and files cleared) or
// idle with an error (failed: text and files kept, so nothing is lost). No DOM, no timers.

export type ComposerState =
  | { phase: 'idle'; error: string | null }
  | { phase: 'sending'; images: number; files: number }

export type ComposerEvent =
  | { type: 'send'; images: number; files: number }
  | { type: 'sent' }
  | { type: 'failed'; error: string }

export const composerIdle: ComposerState = { phase: 'idle', error: null }

export function composerReduce(s: ComposerState, e: ComposerEvent): ComposerState {
  if (e.type === 'send') return s.phase === 'sending' ? s : { phase: 'sending', images: e.images, files: e.files }
  if (s.phase !== 'sending') return s
  return e.type === 'sent' ? composerIdle : { phase: 'idle', error: e.error }
}

/** The text is read-only and Send is off while a message is going out. */
export const composerLocked = (s: ComposerState): boolean => s.phase === 'sending'

/** What the sending indicator says ('' when nothing is going out). */
export function sendingLabel(s: ComposerState): string {
  if (s.phase !== 'sending') return ''
  const n = s.images + s.files
  if (!n) return 'Sending…'
  const noun = s.files === 0 ? (n === 1 ? 'image' : 'images') : (n === 1 ? 'file' : 'files')
  return `Sending ${n} ${noun}…`
}
