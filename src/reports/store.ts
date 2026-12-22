// Reports on disk: `<agent folder>/reports/<YYYY-MM-DD>-<slug>.md`. Read only. The folder and each file must be the real
// thing, not a link, and no name from a caller is ever made into a path: it is looked up in the folder's own listing.

import { constants } from 'node:fs'
import { lstat, open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Report } from './view.ts'

/** A larger file is not a one-minute read: it is left out. */
export const MAX_REPORT_BYTES = 256 * 1024

const NAME_RE = /^(\d{4}-\d{2}-\d{2})-[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/

/** The date a report's name starts with, or null when it is not a report's name. */
export function dateOfName(name: string): string | null {
  const date = NAME_RE.exec(name)?.[1]
  if (!date) return null
  const t = new Date(`${date}T00:00:00Z`)
  return !Number.isNaN(t.getTime()) && t.toISOString().startsWith(date) ? date : null
}

/** The names (no `.md`) of what may be a report in this agent's folder, newest date first. */
export async function reportNames(dir: string): Promise<string[]> {
  const folder = join(dir, 'reports')
  if (!(await lstat(folder).then(s => s.isDirectory(), () => false))) return []
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
  return entries.filter(e => e.isFile() && e.name.endsWith('.md'))
    .map(e => e.name.slice(0, -3))
    .filter(n => dateOfName(n) !== null)
    .sort().reverse()
}

/** One listed file's text and last change, or null when it is not a plain file of a readable size. */
async function readFileOf(dir: string, name: string): Promise<{ text: string; mtimeMs: number } | null> {
  const fh = await open(join(dir, 'reports', `${name}.md`), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null)
  if (!fh) return null
  try {
    const info = await fh.stat()
    if (!info.isFile() || info.size > MAX_REPORT_BYTES) return null
    // Read no more than the limit, however the file grows meanwhile.
    const buf = Buffer.alloc(MAX_REPORT_BYTES + 1)
    let length = 0
    for (;;) {
      const { bytesRead } = await fh.read(buf, length, buf.length - length, length)
      if (!bytesRead) break
      length += bytesRead
    }
    if (length > MAX_REPORT_BYTES) return null
    const text = buf.toString('utf8', 0, length)
    return text.includes('\0') ? null : { text, mtimeMs: info.mtimeMs }
  } catch {
    return null
  } finally {
    await fh.close()
  }
}

/** Markdown's inline marks taken off one paragraph. */
const plain = (s: string): string => s
  .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/<[^>]*>/g, '')
  .replace(/`([^`]*)`/g, '$1')
  .replace(/(\*\*|__)(.+?)\1/g, '$2')
  .replace(/\*([^*\s][^*]*)\*/g, '$1')
  .replace(/\s+/g, ' ')
  .trim()

const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s)

/** The first sentence of the first paragraph of prose: headings, lists, quotes, tables and code are passed over. */
export function summaryOf(body: string): string {
  const para: string[] = []
  let fence = ''
  for (const raw of body.split('\n')) {
    const line = raw.trim()
    const mark = /^(```|~~~)/.exec(line)?.[1]
    if (fence) { if (mark === fence) fence = ''; continue }
    if (mark) { if (para.length) break; fence = mark; continue }
    const prose = line !== '' && !/^(?:#|>|\||<|!\[|[-*+]\s|\d+[.)]\s|(?:[-*_]\s*){3,}$|=+$)/.test(line) && !/^(?: {4}|\t)/.test(raw)
    if (prose) para.push(line)
    else if (para.length) break
  }
  const text = plain(para.join(' '))
  return clip(/^.*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text, 200)
}

/** The title line and the rest. Frontmatter is passed over; without a `# Title` line the name's own words are the title. */
export function partsOf(source: string, name: string): { title: string; text: string } {
  const rest = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '').replace(/^\s*\n/, '')
  const end = rest.indexOf('\n')
  const first = end < 0 ? rest : rest.slice(0, end)
  const title = /^#\s+(.*?)(?:\s+#+)?\s*$/.exec(first)?.[1]
  if (!title || !plain(title)) return { title: name.slice(11).replace(/[-_]+/g, ' '), text: rest.trim() }
  return { title: clip(plain(title), 200), text: end < 0 ? '' : rest.slice(end + 1).trim() }
}

/** The report of this name in an agent's folder, with its last change; null when the listing has no such report. */
export async function loadReport(agent: string, dir: string, name: string): Promise<(Report & { mtimeMs: number }) | null> {
  const date = dateOfName(name)
  if (!date) return null
  const file = await readFileOf(dir, name)
  if (!file) return null
  const { title, text } = partsOf(file.text, name)
  return { agent, name, date, title, summary: summaryOf(text), text, mtimeMs: file.mtimeMs }
}
