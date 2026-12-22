// The owner's own wording of a proposed note or skill: accepting writes a header of its own and takes only a few lines from the
// one that was typed (brain-changes.ts fileText). What it would not take is said, so nothing typed is lost without a word.

import { fileText, headOf, type ChangeRecord } from '../../brain/brain-changes.ts'
import { isNotePrivate } from '../../brain/note-rules.ts'

const HEADER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/
const LINE = /^\s*(["']?)([A-Za-z_][\w-]*)\1\s*:(.*)$/
const plain = (v: string): string => v.trim().replace(/^(["'])(.*)\1$/, '$2').replace(/\s+/g, ' ').trim()

/** What of `next.content` a yes would not keep, in words; null when it keeps all of it. `was`: the text it was changed from, whose own lines the owner did not type. `indexes`: the agent's topic lists. */
export function lostWords(next: ChangeRecord, was: string, indexes: readonly string[]): string | null {
  const text = next.content.trimStart()
  const header = HEADER.exec(text)
  if (!header) {
    if (/^---(?!-)/.test(text)) return 'The text starts with ---, so the lines under it need another --- after them.'
  } else {
    const note = next.kind === 'note'
    const saved = headOf(next)
    const had = new Set((HEADER.exec(was.trimStart())?.[1] ?? '').split(/\r?\n/))
    for (const line of header[1]!.split(/\r?\n/)) {
      if (!line.trim() || had.has(line)) continue
      const [, , key = '', rest = ''] = LINE.exec(line) ?? []
      const value = plain(rest)
      const top = !/^\s/.test(line)
      const kept = key === 'description' && top ? !value || value === saved.description
        : key === 'name' && top ? value === next.name
        : !note ? false
        : key === 'type' ? !value || value === saved.type
        : key === 'index' && top ? saved.topic === value.replace(/^index-/, '').replace(/\.md$/, '') && indexes.includes(`index-${saved.topic}`)
        : key.toLowerCase() === 'private' ? true // checked below, in every spelling
        : key === 'metadata' && !value
      if (kept) continue
      if (key === 'description' && top && value.length > 200) return 'The description is too long: at most 200 characters.'
      if (key === 'name' && top) return 'The name cannot be changed here. Put the old one back.'
      if (key === 'type') return 'The type must be one of: user, feedback, project, reference.'
      if (key === 'index' && top) return `There is no list called “${value.slice(0, 60)}”. Take that line out, or use a list the agent has.`
      return `This line at the top would not be saved: “${line.trim().slice(0, 80)}”. Take it out, or put it in the text below.`
    }
    // Another block of --- lines right after the first is dropped with it.
    if (!fileText(next).trimEnd().endsWith(text.slice(header[0].length).trim())) return 'The text has a second group of lines between --- at the top, and that would not be saved. Put it lower down.'
  }
  return isNotePrivate(next.content) && !isNotePrivate(fileText(next)) ? 'The private mark cannot be read where it is. Put “private: true” on a line of its own, between two lines with --- at the very top.' : null
}
