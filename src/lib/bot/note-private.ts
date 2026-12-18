// Whether a memory note is marked private, from its raw text. One answer for every place that sends or shows notes
// (the job package, the note picker, the brain reader, skill clusters), and it fails closed:
// - the key in any case, quoted or not, with any spacing (`Private : true`, `"private": true`), at the top of the
//   frontmatter or nested (under `metadata:`, as a block or inline `{private: true}`);
// - any value except an explicit false / no / 0 / off or an empty one means private (a trailing `# comment` is ignored);
// - a BOM or blank lines before the first `---` still make it frontmatter, and it may close with `---` or `...`;
// - a note that starts like frontmatter but does not close within the text given counts as private: the rest
//   (possibly the mark) was not read.
// Only the frontmatter counts: prose or a code block in the body that mentions `private: true` does not.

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

const KEY_LINE = /^\s*(?:-\s+)?(["']?)([A-Za-z_][\w-]*)\1\s*:(.*)$/
const FLOW_KEY = /[{,]\s*(["']?)([A-Za-z_][\w-]*)\1\s*:\s*([^,}]*)/g

/** Whether the note whose raw text (or the start of it that was read) is `text` is marked private. */
export function notePrivacy(text: string): NotePrivacy {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)
  let i = 0
  while (i < lines.length && lines[i]!.trim() === '') i++
  if (i >= lines.length || !/^---\s*$/.test(lines[i]!)) return NOT_PRIVATE
  const start = i + 1
  let end = -1
  for (let j = start; j < lines.length; j++) if (/^(---|\.\.\.)\s*$/.test(lines[j]!)) { end = j; break }
  if (end === -1) return { private: true, why: UNCLOSED_FRONTMATTER }
  for (const line of lines.slice(start, end)) {
    const m = KEY_LINE.exec(line)
    if (m && m[2]!.toLowerCase() === 'private' && saysPrivate(m[3]!)) return { private: true, why: MARKED_PRIVATE }
    // An inline map anywhere on the line: `metadata: {type: user, private: true}`.
    if (line.includes('{')) {
      for (const f of line.matchAll(FLOW_KEY)) if (f[2]!.toLowerCase() === 'private' && saysPrivate(f[3]!)) return { private: true, why: MARKED_PRIVATE }
    }
  }
  return NOT_PRIVATE
}

/** Shorthand: whether the note is private. */
export const isNotePrivate = (text: string): boolean => notePrivacy(text).private
