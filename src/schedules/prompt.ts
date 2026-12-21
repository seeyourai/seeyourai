// What a schedule types into its agent's session: the stamped prompt, and image paths kept as text.

import { statSync } from 'node:fs'
import { mapImagePaths } from '../../channels/web/inject.ts'
import { runTag } from './runs.ts'

// Pure prompt builder (unit-tested): a stamped header naming the schedule and
// the file, followed by the inline instruction body. Falls back to the header
// alone if the body is empty (malformed/frontmatter-only file), which still
// points the agent at the file. `id` names a run that is followed (schedules/runs.ts).
export function buildSchedulePrompt(name: string, body: string, stamp: string, id?: string, windowNoteText?: string): string {
  const header =
    `[scheduled-tick ${stamp}${id ? `, ${runTag(id)}` : ''}] Time to run the "${name}" schedule — its full ` +
    `instructions follow (also saved in schedules/${name}.md). Execute them now.${windowNoteText ?? ''}`
  const trimmed = body.trim()
  return trimmed ? `${header}\n\n${trimmed}` : header
}

/**
 * Claude Code turns the path of an image it can read, at the end of a pasted line, into
 * an attachment, and the box would no longer hold what was pasted (see inject.ts). Any
 * other text stays as it is (2.1.333), so this is never a command that ends in `.png`.
 */
export const keepImagePaths = (prompt: string) =>
  mapImagePaths(prompt, p => {
    const [, path = '', end = ''] = /^([^]*?)([\s'"]*)$/.exec(p)!
    return isFile(path) || isFile(path.replace(/\\(.)/g, '$1')) ? `\`${path}\`${end}` : p
  })
const isFile = (path: string) => {
  try {
    return statSync(path).isFile()
  } catch {
    return false // also prose: a name too long, a file taken for a folder
  }
}
