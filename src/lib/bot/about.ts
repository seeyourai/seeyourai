// An agent's "About" data: its one-line description (BOT_DESCRIPTION in its declaration .env),
// the ## Purpose and ## Personality sections near the top of its instruction file (AGENTS.md or
// CLAUDE.md), and the whole instruction file with conflict detection (SHA-256 hash), size cap
// (256 KB), and atomic writes.

import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { INSTRUCTIONS_FILE, instructionsFileIn } from '../../brain/instructions-file.ts'
export {
  checkDescription,
  DESCRIPTION_KEY,
  DESCRIPTION_MAX,
  descriptionOf,
  type DescriptionCheck,
} from '../../agents/view.ts'

export const INSTRUCTIONS_MAX_BYTES = 256 * 1024

export const ABOUT_SECTIONS = ['purpose', 'personality'] as const
export type AboutSectionKey = (typeof ABOUT_SECTIONS)[number]

const SECTION_HEADINGS: Record<AboutSectionKey, string> = {
  purpose: 'Purpose',
  personality: 'Personality',
}

export function hashContent(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

interface SectionSpan {
  headingLine: number
  bodyStart: number
  bodyEnd: number
}

function isFence(line: string): string | null {
  const m = /^[ \t]*(`{3,}|~{3,})/.exec(line)
  return m ? m[1]![0]! : null
}

function trimBlankLines(lines: string[]): string {
  let start = 0
  while (start < lines.length && lines[start]!.trim() === '') start++
  let end = lines.length
  while (end > start && lines[end - 1]!.trim() === '') end--
  return lines.slice(start, end).join('\n')
}

/** Locate `## <heading>` outside fenced code blocks; body runs until the next `# ` or `## ` heading or EOF. */
function findSection(lines: string[], heading: string): SectionSpan | null {
  let fence: string | null = null
  let foundLine = -1
  const target = new RegExp(`^##[ \\t]+${heading}[ \\t]*$`)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const f = isFence(line)
    if (f) {
      fence = fence === f ? null : fence ?? f
      continue
    }
    if (fence) continue
    if (foundLine === -1) {
      if (target.test(line)) foundLine = i
    } else if (/^#{1,2}(?:[ \t]|$)/.test(line)) {
      return { headingLine: foundLine, bodyStart: foundLine + 1, bodyEnd: i }
    }
  }
  return foundLine === -1 ? null : { headingLine: foundLine, bodyStart: foundLine + 1, bodyEnd: lines.length }
}

/** Read the trimmed body of `## Purpose` or `## Personality`, or '' when missing. */
export function readSection(markdown: string, key: AboutSectionKey): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const span = findSection(lines, SECTION_HEADINGS[key])
  if (!span) return ''
  return trimBlankLines(lines.slice(span.bodyStart, span.bodyEnd))
}

/** Find the index of the first Markdown heading (`# ...` .. `###### ...`) outside code fences, or -1. */
function firstHeadingLine(lines: string[]): number {
  let fence: string | null = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const f = isFence(line)
    if (f) {
      fence = fence === f ? null : fence ?? f
      continue
    }
    if (!fence && /^#{1,6}[ \t]+/.test(line)) return i
  }
  return -1
}

/**
 * Rewrite only `## Purpose` or `## Personality` in `markdown`, leaving every other line untouched.
 * If the section is missing and `value` is non-empty, inserts it right after the first heading
 * (or at the top when the file has no headings).
 */
export function writeSection(markdown: string, key: AboutSectionKey, value: string): string {
  const eol = markdown.includes('\r\n') ? '\r\n' : '\n'
  const normalized = markdown.replace(/\r\n/g, '\n')
  const hadTrailingNewline = normalized.endsWith('\n')
  const lines = normalized === '' ? [] : (hadTrailingNewline ? normalized.slice(0, -1).split('\n') : normalized.split('\n'))
  const body = trimBlankLines(value.replace(/\r\n/g, '\n').split('\n'))
  const heading = SECTION_HEADINGS[key]
  const span = findSection(lines, heading)

  let next: string[]
  if (span) {
    const replacement = body ? ['', body, ''] : ['']
    // At EOF, avoid leaving an extra blank line at the end of the file.
    if (span.bodyEnd === lines.length && replacement[replacement.length - 1] === '') replacement.pop()
    next = [...lines.slice(0, span.bodyStart), ...replacement, ...lines.slice(span.bodyEnd)]
  } else {
    if (!body) return markdown
    const insertBlock = [`## ${heading}`, '', body]
    const h = firstHeadingLine(lines)
    if (h >= 0) {
      // Insert right after the first heading, keeping one blank line before and after.
      const after = lines.slice(h + 1)
      while (after.length > 0 && after[0]!.trim() === '') after.shift()
      const tail = after.length > 0 ? ['', ...after] : []
      next = [...lines.slice(0, h + 1), '', ...insertBlock, ...tail]
    } else if (lines.length === 0) {
      next = insertBlock
    } else {
      const rest = [...lines]
      while (rest.length > 0 && rest[0]!.trim() === '') rest.shift()
      next = [...insertBlock, ...(rest.length > 0 ? ['', ...rest] : [])]
    }
  }

  const joined = next.join('\n') + (next.length > 0 && (hadTrailingNewline || markdown === '') ? '\n' : '')
  return eol === '\r\n' ? joined.replace(/\n/g, '\r\n') : joined
}

export interface InstructionsSnapshot {
  file: string
  path: string
  exists: boolean
  sizeBytes: number
  tooLarge: boolean
  hash: string | null
  purpose: string
  personality: string
  content: string | null
}

/** Resolve and read an agent's instruction file (AGENTS.md if present, else CLAUDE.md). */
export async function readInstructions(botDir: string): Promise<InstructionsSnapshot> {
  const file = instructionsFileIn(botDir) ?? INSTRUCTIONS_FILE
  const path = join(botDir, file)
  const st = await stat(path).catch(() => null)
  if (!st) {
    return {
      file,
      path,
      exists: false,
      sizeBytes: 0,
      tooLarge: false,
      hash: hashContent(''),
      purpose: '',
      personality: '',
      content: '',
    }
  }
  if (st.size > INSTRUCTIONS_MAX_BYTES) {
    return {
      file,
      path,
      exists: true,
      sizeBytes: st.size,
      tooLarge: true,
      hash: null,
      purpose: '',
      personality: '',
      content: null,
    }
  }
  const content = await readFile(path, 'utf8')
  const sizeBytes = Buffer.byteLength(content, 'utf8')
  if (sizeBytes > INSTRUCTIONS_MAX_BYTES) {
    return {
      file,
      path,
      exists: true,
      sizeBytes,
      tooLarge: true,
      hash: null,
      purpose: '',
      personality: '',
      content: null,
    }
  }
  return {
    file,
    path,
    exists: true,
    sizeBytes,
    tooLarge: false,
    hash: hashContent(content),
    purpose: readSection(content, 'purpose'),
    personality: readSection(content, 'personality'),
    content,
  }
}

export class AboutEditError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

/**
 * Atomically update an agent's instruction file (either one section or the whole file),
 * refusing if the file is over 256 KB or changed on disk since `expectedHash`.
 */
export async function writeInstructions(
  botDir: string,
  expectedHash: string,
  edit: { kind: 'section'; section: AboutSectionKey; value: string } | { kind: 'full'; content: string },
): Promise<InstructionsSnapshot> {
  if (!expectedHash) throw new AboutEditError('missing file hash; reload and try again', 400)
  const cur = await readInstructions(botDir)
  if (cur.tooLarge) throw new AboutEditError(`${cur.file} is over 256 KB and is read-only here`, 413)
  if (cur.hash !== expectedHash) {
    throw new AboutEditError(`${cur.file} changed since you opened it, reload and try again`, 409)
  }
  const next = edit.kind === 'section'
    ? writeSection(cur.content ?? '', edit.section, edit.value)
    : edit.content
  if (Buffer.byteLength(next, 'utf8') > INSTRUCTIONS_MAX_BYTES) {
    throw new AboutEditError(`${cur.file} would exceed the 256 KB limit`, 413)
  }
  await writeFileAtomic(cur.path, next)
  return readInstructions(botDir)
}
