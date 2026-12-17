// The "Sources:" block an agent ends a /why answer with (the built-in `why` skill asks for it). Pure and import-free:
// the dashboard reads it too. One line per source, in this format:
//
//   Sources:
//   - memory: memory/<file>.md
//   - skill: <skill-name>
//   - instruction: CLAUDE.md ('<short quote of the line>')
//   - chat: <date> '<short quote>'
//   - guess: (no source; my own reasoning)
//
// The block must be the end of the message. Lines that do not fit are skipped; with no usable line the message has no block.

export type WhySource =
  | { kind: 'memory'; path: string }
  | { kind: 'skill'; name: string }
  | { kind: 'instruction'; file: string; quote?: string }
  | { kind: 'chat'; date: string; quote: string }
  | { kind: 'guess' }

export type CheckedSource = WhySource & {
  /** true: found (a quote, when given, is in the file); false: not found; null: cannot be checked here (a chat message, a guess). */
  verified: boolean | null
}

export interface WhyBlock {
  /** The message without the block, trimmed. */
  body: string
  sources: WhySource[]
  /** How many lines of the block were not understood. */
  skipped: number
}

const HEAD = /^\s*(?:[#>*_\s]*)Sources\s*:?(?:[*_\s]*)$/i
const BULLET = /^\s*[-*•]\s+(.*\S)\s*$/

/** A quote in plain or curly quotes, or none. */
function unquote(s: string): string {
  const m = /^\s*(?:'([^']*)'|"([^"]*)"|‘([^’]*)’|“([^”]*)”)\s*$/.exec(s)
  return (m ? (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '') : s).trim()
}

const clean = (s: string): string => s.trim().replace(/^`+|`+$/g, '').trim()

/** One bullet's text (after "- ") as a source, or null when it does not fit the format. */
export function parseSourceLine(line: string): WhySource | null {
  const m = /^\**\s*(memory|skill|instruction|chat|guess)\s*\**\s*:\s*(.*)$/i.exec(line.trim())
  if (!m) return null
  const kind = m[1]!.toLowerCase()
  const rest = m[2]!.trim()
  if (kind === 'guess') return { kind: 'guess' }
  if (kind === 'memory') { const path = clean(rest); return path ? { kind: 'memory', path } : null }
  if (kind === 'skill') { const name = clean(rest).replace(/^\//, ''); return name && !/\s/.test(name) ? { kind: 'skill', name } : null }
  if (kind === 'instruction') {
    const q = /^`?(\S+?)`?\s*(?:\((.*)\))?\s*$/.exec(rest)
    if (!q) return null
    const file = clean(q[1]!)
    const quote = q[2] !== undefined ? unquote(q[2]) : ''
    return file ? { kind: 'instruction', file, ...(quote ? { quote } : {}) } : null
  }
  const c = /^(\S+)\s+(.+)$/.exec(rest)
  if (!c) return null
  const quote = unquote(c[2]!)
  return quote ? { kind: 'chat', date: c[1]!, quote } : null
}

/** The sources block at the end of a message, or null when there is none (or no line of it is usable). */
export function parseWhySources(text: string): WhyBlock | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  let at = -1
  for (let i = lines.length - 1; i >= 0; i--) {
    if (HEAD.test(lines[i]!)) { at = i; break }
    // Only bullets and blanks may sit between the heading and the end.
    if (lines[i]!.trim() && !BULLET.test(lines[i]!)) return null
  }
  if (at < 0) return null
  const sources: WhySource[] = []
  let skipped = 0
  for (const l of lines.slice(at + 1)) {
    const b = BULLET.exec(l)
    if (!b) continue
    const s = parseSourceLine(b[1]!)
    if (s) sources.push(s); else skipped++
  }
  if (sources.length === 0) return null
  return { body: lines.slice(0, at).join('\n').trim(), sources, skipped }
}
