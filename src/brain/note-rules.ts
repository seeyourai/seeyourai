// Which memory notes never leave the agent's folder in a package, are never offered by the note picker, and are
// never shown through the brain link or the Steward's brain reader. ONE rule, here; every place that sends or shows
// notes asks it, with the note's raw text.
//
// Whether a note is marked private is decided from its raw text, and it fails closed:
// - the key in any case, quoted or not, with any spacing (`Private : true`, `"private": true`), at the top of the
//   frontmatter or nested (under `metadata:`, as a block or inline `{private: true}`);
// - any value except an explicit false / no / 0 / off or an empty one means private (a trailing `# comment` is ignored);
// - invisible characters and full-width letters are made plain first, and blanks before the first `---` do not count;
//   the opening line may hold more (`--- # comment`), and the header may close with `---` or `...`;
// - what the line rule cannot read (the value on the next line, `? private`, an escaped key) Bun's own YAML parser
//   does: a key `private` in any case at any depth with any value but an explicit no is private. The parser runs only
//   when the header holds `private` (any case), a backslash or a `?`, because the note picker asks for hundreds of notes;
//   when it fails, or there is none, a header with `private` in any key counts as private;
// - a note that starts like frontmatter but does not close within the text given counts as private: the rest
//   (possibly the mark) was not read.
// Only the frontmatter counts: prose or a code block in the body that mentions `private: true` does not.

import { frontmatter } from '../lib/core/frontmatter.ts'
import { whyHeldByName } from './brain-guard.ts'

export interface NotePrivacy {
  private: boolean
  /** Why it counts as private, for a warning; null when it does not. */
  why: string | null
}

const NOT_PRIVATE: NotePrivacy = { private: false, why: null }
export const MARKED_PRIVATE = 'it is marked private'
export const UNCLOSED_FRONTMATTER = 'its frontmatter does not close in the part that was read, so it counts as private'

/** A value that says "not private": false, no, 0, off or nothing (quotes and a trailing comment aside). */
function saysPrivate(raw: string): boolean {
  let v = raw.trim()
  // A YAML comment starts at a `#` at the start or after a space.
  const hash = /(^|\s)#/.exec(v)
  if (hash) v = v.slice(0, hash.index).trim()
  if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) v = v.slice(1, -1).trim()
  return !/^(false|no|0|off|)$/i.test(v)
}

/** A parsed YAML value that says "not private": false, no, off, 0, null or empty. */
const parsedNo = (v: unknown): boolean =>
  v === false || v === null || v === undefined || v === 0 || (typeof v === 'string' && /^\s*(false|no|off|0|null|~|)\s*$/i.test(v))

/**
 * Whether the parsed header has a key `private` (any case, any depth) whose value is not an explicit no. Each object
 * is looked at once: aliases may share one many times over.
 */
function parsedPrivate(v: unknown, seen = new Set<object>()): boolean {
  if (!v || typeof v !== 'object' || seen.has(v)) return false
  seen.add(v)
  if (Array.isArray(v)) return v.some(x => parsedPrivate(x, seen))
  for (const [k, x] of Object.entries(v)) {
    if (k.replace(/[\s\u200B-\u200D\u2060\uFEFF]/g, '').toLowerCase() === 'private' && !parsedNo(x)) return true
    if (parsedPrivate(x, seen)) return true
  }
  return false
}

type YamlParse = (text: string) => unknown
const bunYaml = (): YamlParse | null => {
  const y = (globalThis as { Bun?: { YAML?: { parse?: YamlParse } } }).Bun?.YAML
  return typeof y?.parse === 'function' ? y.parse.bind(y) : null
}

/** A line where a colon follows `private` at once, quotes, backslashes and blanks aside: a key, whatever stands before it. */
const namesKey = (line: string): boolean => /private:/i.test(line.replace(/['"\\\s]/g, ''))

/**
 * The parser could not say: a header with `private` as a key in any form counts as private, and so does one with a
 * `? ` key or a quoted key that holds a backslash (either may spell private).
 */
function unreadableKey(lines: readonly string[]): boolean {
  const named = lines.some(l => /private/i.test(l))
  return lines.some(line => {
    if (KEY_LINE.exec(line)?.[2]?.toLowerCase() === 'private') return !explicitNo(line)
    if (namesKey(line)) return true
    if (/^\s*(?:-\s+)?\?(\s|$)/.test(line) && (named || line.includes('\\'))) return true
    // No pattern with a loop in a loop here: a long line of backslashes would take seconds.
    // Only what stands before a colon is a key: a backslash in a value (`"C:\\tmp"`) says nothing.
    return line.split(':').slice(0, -1).some(part => { const key = part.split(/[,{]/).pop()!; return key.includes('\\') && /["']/.test(key) })
  })
}

/** `private: false` (or no, 0, off) in plain sight. An empty value is not one: it may be on the next line. */
const explicitNo = (line: string): boolean => {
  const v = KEY_LINE.exec(line)![3]!.replace(/(^|\s)#.*$/, '').trim()
  return v !== '' && !saysPrivate(v)
}

const KEY_LINE = /^\s*(?:-\s+)?(["']?)([A-Za-z_][\w-]*)\1\s*:(.*)$/
const FLOW_KEY = /[{,]\s*(["']?)([A-Za-z_][\w-]*)\1\s*:\s*([^,}]*)/g

/** Whether the note whose raw text (or the start of it that was read) is `text` is marked private. */
export function notePrivacy(text: string, yaml: YamlParse | null = bunYaml()): NotePrivacy {
  // The floor: what the plain reader sees as `private: true` is private, wherever this rule thinks the header ends
  // (a `...` line, a lone carriage return, a `---` with an invisible character in it).
  const plain = text.replace(/\p{Cf}/gu, '').trimStart()
  if ([text, plain].some(t => saysPrivate(frontmatter(t).private ?? ''))) return { private: true, why: MARKED_PRIVATE }
  // Look-alikes first: invisible characters go, and full-width letters become plain ones (letters only: `…` must not
  // become the `...` that closes a header). Then every leading blank goes.
  const lines = text.replace(/\p{Cf}/gu, '').replace(/[^\x00-\x7f]/gu, c => /\p{L}/u.test(c) ? c.normalize('NFKC') : c).trimStart().split(/\r\n|\r|\n/)
  if (!lines[0]!.startsWith('---')) return NOT_PRIVATE
  // `--- # comment`, `----` or `---private: true` opens a header too (lib/core/frontmatter.ts reads it as one).
  const rest = lines[0]!.replace(/^-+/, '')
  const bare = /^---[ \t]*(#.*)?$/.test(lines[0]!)
  lines[0] = rest
  let end = -1
  for (let j = 1; j < lines.length; j++) if (/^(---|\.\.\.)\s*$/.test(lines[j]!)) { end = j; break }
  if (end === -1) {
    // A plain rule drawn on top of a note (`-----`) is no header, unless the text names the key.
    return bare || lines.some(namesKey) ? { private: true, why: UNCLOSED_FRONTMATTER } : NOT_PRIVATE
  }
  for (const line of lines.slice(0, end)) {
    const m = KEY_LINE.exec(line)
    if (m && m[2]!.toLowerCase() === 'private' && saysPrivate(m[3]!)) return { private: true, why: MARKED_PRIVATE }
    // An inline map anywhere on the line: `metadata: {type: user, private: true}`.
    if (line.includes('{')) {
      for (const f of line.matchAll(FLOW_KEY)) if (f[2]!.toLowerCase() === 'private' && saysPrivate(f[3]!)) return { private: true, why: MARKED_PRIVATE }
    }
  }
  // What the line rule cannot read: parse, but only when the header may hold such a key (fast for the note picker).
  const header = lines.slice(0, end)
  const joined = header.join('\n')
  if (!/private|\\|\?/i.test(joined)) return NOT_PRIVATE
  let parsed: unknown
  try {
    if (!yaml) throw new Error('no YAML parser')
    parsed = yaml(joined)
  } catch {
    return unreadableKey(header) ? { private: true, why: MARKED_PRIVATE } : NOT_PRIVATE
  }
  return parsedPrivate(parsed) ? { private: true, why: MARKED_PRIVATE } : NOT_PRIVATE
}

/** Shorthand: whether the note is private. */
export const isNotePrivate = (text: string): boolean => notePrivacy(text).private

/** Whether a note may never go in a package, be offered or be shown, whatever asked for it. `raw` is its text as read (the head of a big note). */
export function noteBarred(slug: string, raw: string): string | null {
  if (/^restart-handoff/i.test(slug)) return 'a restart handoff is never sent'
  return notePrivacy(raw).why
}

/** Why a note is never offered, or null. `head` is its text as read (the start of it). Index names ignore letter case, as the usual Mac disk does. */
export function whyLeftOut(file: string, head: string): string | null {
  if (!file.endsWith('.md')) return 'not a note'
  const slug = file.slice(0, -3)
  const lower = file.toLowerCase()
  if (lower === 'memory.md' || lower.startsWith('index-') || lower === 'history-index.md') return 'an index'
  if (/handoff/i.test(slug)) return 'a handoff note'
  if (noteBarred(slug, head)) return 'private'
  if (whyHeldByName(`memory/${file}`)) return 'held back from sync'
  if ((frontmatter(head).superseded_by ?? '').trim()) return 'replaced by another note'
  return null
}
