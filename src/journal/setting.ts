// The talk journal's part of provisioning: checking what the operator passed, and
// what goes into the bot's .env. Pure. What the journal itself does: talk-journal.ts.

import { cleanLabel } from '../brain/talk-clean.ts'
import { parseJournalConfig } from './notes.ts'
import { MAX_GUIDANCE_CHARS } from '../brain/talk-notes.ts'

export const ENV_TALK_JOURNAL = 'TALK_JOURNAL'
export const ENV_TALK_JOURNAL_THREADS = 'TALK_JOURNAL_THREADS'
/** The thread a provisioned bot's app talks on: journaled unless the operator says otherwise. */
export const DEFAULT_JOURNAL_THREADS = 'app'
const MAX_JOURNAL_THREADS = 10
/** Plain words: nothing a shell, an env parser or a template reads specially. */
const PLAIN_LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9 ._-]{0,38}[A-Za-z0-9._-])?$/

/** `off`, or the checked TALK_JOURNAL_THREADS value. */
export type JournalSetting = { on: false } | { on: true; threads: string }

/**
 * The --talk-journal flag. Every part must be usable (the .env reader skips a bad
 * part with a warning; a flag is refused instead), and the value is rebuilt from
 * the checked parts. Who the bot talks to is untrusted text from the app, so a
 * placeholder, or the display name itself, is not a label.
 */
export function parseJournalFlag(raw: string, displayName?: string): JournalSetting {
  const bad = (why: string) => new Error(`--talk-journal: ${why}`)
  if (raw.trim().toLowerCase() === 'off') return { on: false }
  const parts = raw.split(',').map(s => s.trim())
  if (parts.some(p => !p)) throw bad('expected "off" or a comma list of web threads (name or name=Label)')
  const cfg = parseJournalConfig({ [ENV_TALK_JOURNAL_THREADS]: raw })
  if (cfg.threads.length !== parts.length) throw bad('every part must be a distinct thread name, optionally name=Label')
  if (parts.length > MAX_JOURNAL_THREADS) throw bad(`at most ${MAX_JOURNAL_THREADS} threads`)
  const out = parts.map(p => {
    const eq = p.indexOf('=')
    if (eq < 0) return p
    const label = p.slice(eq + 1).trim()
    if (!PLAIN_LABEL_RE.test(label) || cleanLabel(label) !== label) throw bad('a label is 1 to 40 plain letters, digits, spaces, or . _ -')
    if (displayName && label.toLowerCase() === displayName.trim().toLowerCase()) throw bad('a label names the place, not the person (the display name is kept out of the .env)')
    return `${p.slice(0, eq).trim()}=${label}`
  })
  return { on: true, threads: out.join(',') }
}

/** At most this many bytes are read; the characters are what the summariser is given. */
export const GUIDANCE_MAX_BYTES = MAX_GUIDANCE_CHARS * 4

/** null = usable as a guidance file. Longer than the prompt takes is refused: a rule past the cut would be lost silently. */
export function guidanceError(text: string): string | null {
  if (!text.trim()) return 'is empty'
  if (text.trim().length > MAX_GUIDANCE_CHARS) return `over ${MAX_GUIDANCE_CHARS} characters`
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) return 'contains control characters'
  if (/\{\{[^}\n]*\}\}/.test(text)) return 'contains a {{placeholder}}; guidance is copied as it is, nothing is filled in'
  return null
}
