// The notes of an agent as the owner's view reads them, kept in memory between calls and read again only when a file's time,
// size or identity changed. The only file here that lists or reads notes. Unlike the brain link it does read notes marked
// private: it is for the owner alone (routes.ts), and nothing an agent, a tool or an MCP client can call uses it.

import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, readdir, realpath, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { notePrivacy } from '../../brain/note-rules.ts'
import { noteBody, rankable, type RankableNote } from '../../brain/note-rank.ts'
import { frontmatter } from '../../lib/core/frontmatter.ts'
import { cleanText } from '../../link/brain-link.ts'

/** An agent whose brain the reader may open. Who that is, is decided by whoever makes the view (routes.ts). */
export interface ViewAgent {
  name: string
  label: string
  dir: string
  /** The brain is saved in git by seeyourai (GIT_SYNC is not off): an owner's change is committed too. */
  sync: boolean
}

export const VIEW_LIMITS = {
  /** Notes read of one agent (the first by name). */
  notesPerAgent: 6000,
  /** Notes kept in memory, over all agents. */
  notesKept: 30_000,
  /** Of one note, what is read, searched and shown. */
  noteBytes: 256 * 1024,
  linksPerNote: 200,
} as const

export type NoteState = 'text' | 'locked' | 'not_text'

export interface HeldNote extends RankableNote {
  file: string
  size: number
  state: NoteState
  title: string
  line: string
  type: string
  private: boolean
  replacedBy: string | null
  links: string[]
}

export interface AgentNotes {
  agent: ViewAgent
  /** Its memory/ is there, as a plain folder. */
  hasMemory: boolean
  notes: Map<string, HeldNote>
  topics: Map<string, string>
  /** Names of the index files, without `.md`. */
  indexes: string[]
  leftOut: number
  /** Changes when any file read here did. */
  signature: string
}

interface Stamp { mtimeMs: number; ctimeMs: number; size: number; ino: number }
interface Entry extends Stamp { note?: HeldNote; index?: { id: string; topic: string }[] }

const same = (a: Stamp, b: Stamp): boolean => a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs && a.size === b.size && a.ino === b.ino
export const oneLine = (s: string): string => cleanText(s).replace(/\s+/g, ' ').trim()
export const sha = (s: string | Uint8Array): string => createHash('sha256').update(s).digest('hex')

/** By its name, a list of notes and not a note. */
const INDEX_NAME = /^(?:memory\.md|index-.*\.md|.*-index\.md)$/i

/** The file name behind a note id, or null for an id no note can have. An id is a plain name, never a path. */
export function fileOfId(id: string): string | null {
  // eslint-disable-next-line no-control-regex
  return id && id.length <= 200 && !id.startsWith('.') && !/[/\\\u0000-\u001f]/.test(id) && !INDEX_NAME.test(`${id}.md`) ? `${id}.md` : null
}

/** The agent's memory folder when it is a plain folder, else null. */
export async function memoryDir(agentDir: string): Promise<string | null> {
  const root = await realpath(agentDir).catch(() => null)
  if (!root) return null
  const dir = join(root, 'memory')
  const st = await lstat(dir).catch(() => null)
  return st?.isDirectory() ? dir : null
}

export interface RawNote { text: string; state: NoteState; cut: boolean; size: number; mtimeMs: number; birthtimeMs: number; /** Of the bytes read. */ version: string }

/** One file of a memory folder, never through a link; null when it is not a plain file. */
export async function readRaw(dir: string, file: string): Promise<RawNote | null> {
  let fh: FileHandle | undefined
  try {
    // O_NONBLOCK: a pipe under a note's name must not hang the read.
    fh = await open(join(dir, file), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const st = await fh.stat()
    if (!st.isFile()) return null
    const buf = Buffer.alloc(Math.min(st.size, VIEW_LIMITS.noteBytes))
    let n = 0
    while (n < buf.length) {
      const { bytesRead } = await fh.read(buf, n, buf.length - n, n)
      if (!bytesRead) break
      n += bytesRead
    }
    const bytes = buf.subarray(0, n)
    const cut = st.size > VIEW_LIMITS.noteBytes
    const at = { cut, size: st.size, mtimeMs: st.mtimeMs, birthtimeMs: st.birthtimeMs, version: sha(bytes).slice(0, 32) }
    if (bytes.includes(0)) return { ...at, text: '', state: bytes.subarray(1, 9).toString('latin1') === 'GITCRYPT' ? 'locked' : 'not_text' }
    // `stream`: a character cut in half at the end of a long note is left out, not an error.
    try { return { ...at, text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes, { stream: cut }), state: 'text' } } catch { return { ...at, text: '', state: 'not_text' } }
  } catch { return null } finally { await fh?.close().catch(() => {}) }
}

/** The lines outside code blocks, inline code taken out. */
function* proseLines(text: string): Generator<string> {
  let fence: string | null = null
  for (const line of text.split('\n')) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
    if (mark) {
      if (!fence) fence = mark
      else if (mark.startsWith(fence)) fence = null
    } else if (!fence) yield line.replace(/`[^`]*`/g, '')
  }
}

const LINK = /\]\(\s*<?(?:\.\/)?(?:memory\/)?([^()\s<>#?/]{1,200})\.md(?:#[^)\s]{0,200})?>?[^)]{0,200}\)|\[\[(?:memory\/)?([^\]|#/[\n]{1,200})(?:[#|][^\]\n]{0,200})?\]\]/g

/** The notes a line links, by id, with where the first link starts. */
function linksOf(line: string): { ids: string[]; at: number } {
  if (!line.includes('](') && !line.includes('[[')) return { ids: [], at: 0 }
  const ids: string[] = []
  let at = 0
  for (const m of line.matchAll(LINK)) {
    let id = (m[1] ?? m[2]!).trim().replace(/\.md$/, '')
    if (m[1]?.includes('%')) try { id = decodeURIComponent(id) } catch { /* as written */ }
    if (!ids.length) at = m[1] === undefined ? m.index : line.lastIndexOf('[', m.index)
    ids.push(id)
  }
  return { ids, at }
}

/** Index lines that are a list entry for this note alone: they go when it is forgotten. */
export const isOnlyEntryOf = (line: string, id: string): boolean => {
  const { ids } = linksOf(line)
  return /^\s*[-*+]\s/.test(line) && ids.length > 0 && ids.every(x => x === id)
}

const words = (slug: string): string => { const s = slug.replace(/[-_]+/g, ' ').trim(); return s ? s[0]!.toUpperCase() + s.slice(1) : s }
const plainHeading = (s: string): string => oneLine(s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`#]+/g, '')).slice(0, 60)

/** Where each note an index lists belongs: the index's own subject (`index-travel.md`), else the label its line starts with ("Travel: [a](a.md)"), else the heading above. */
function indexEntries(file: string, text: string): { id: string; topic: string }[] {
  const own = /^memory\.md$/i.test(file) ? '' : words(file.replace(/\.md$/i, '').replace(/^index-|-index$/gi, ''))
  const out: { id: string; topic: string }[] = []
  let heading = ''
  let first = true
  for (const line of proseLines(text)) {
    const h = /^(#{1,6})\s+(.+)$/.exec(line)
    if (h) {
      // The file's title ("# Memory") is not a topic.
      heading = first && h[1] === '#' ? '' : plainHeading(h[2]!)
      first = false
      if (!line.includes('.md')) continue
    }
    const { ids, at } = linksOf(line)
    if (!ids.length) continue
    const label = /^[\s*+>-]*([^:[\]]{2,60}):[\s*]*$/.exec(line.slice(0, at))?.[1]
    const topic = own || (label ? plainHeading(label) : '') || heading
    if (topic) for (const id of ids) out.push({ id, topic })
  }
  return out
}

function noteFrom(file: string, raw: RawNote): HeldNote {
  const id = file.slice(0, -3)
  const fm = frontmatter(raw.text.replace(/^\uFEFF/, ''))
  const body = noteBody(raw.text)
  const heading = /^#\s+(.+)$/m.exec(body.slice(0, 4000))?.[1]
  const line = (oneLine(fm.description ?? '') || oneLine(body.slice(0, 2000).split('\n').find(l => l.trim() && !l.startsWith('#')) ?? '')).slice(0, 220)
  const links = new Set<string>()
  for (const l of proseLines(body)) for (const to of linksOf(l).ids) if (to !== id && links.size < VIEW_LIMITS.linksPerNote) links.add(to)
  return {
    ...rankable({ name: id, description: line, text: raw.text, changed: raw.mtimeMs }),
    file, size: raw.size, state: raw.state,
    title: (heading ? plainHeading(heading) : '') || oneLine(words(id)).slice(0, 120),
    line, type: oneLine(fm.type ?? '').toLowerCase().slice(0, 40) || 'no type',
    private: raw.state === 'locked' || notePrivacy(raw.text).private,
    replacedBy: oneLine(fm.superseded_by ?? '').replace(/^\[\[|\]\]$/g, '').replace(/\.md$/, '').slice(0, 200) || null,
    links: [...links],
  }
}

/** `fn` over every item, a few at a time. */
async function each<T>(items: readonly T[], fn: (item: T) => Promise<void>, atOnce = 64): Promise<void> {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, async () => { while (next < items.length) await fn(items[next++]!) }))
}

/** Reads agents' notes. One per server; `clear` is for tests. */
export class NoteReader {
  /** By folder, the one used last at the end. */
  private readonly kept = new Map<string, Map<string, Entry>>()
  private readonly busy = new Map<string, Promise<AgentNotes>>()

  constructor(private readonly limits: { notesPerAgent: number; notesKept: number } = VIEW_LIMITS) {}

  /** Calls at the same moment share one read. */
  read(agent: ViewAgent): Promise<AgentNotes> {
    const running = this.busy.get(agent.dir)
    if (running) return running.then(r => ({ ...r, agent }))
    const p = this.load(agent).finally(() => this.busy.delete(agent.dir))
    this.busy.set(agent.dir, p)
    return p
  }

  /** How many files are kept, for tests. */
  get size(): number { return [...this.kept.values()].reduce((n, m) => n + m.size, 0) }

  private async load(agent: ViewAgent): Promise<AgentNotes> {
    const none: AgentNotes = { agent, hasMemory: false, notes: new Map(), topics: new Map(), indexes: [], leftOut: 0, signature: '' }
    const dir = await memoryDir(agent.dir)
    if (!dir) { this.kept.delete(agent.dir); return none }
    const names = (await readdir(dir).catch(() => [] as string[])).filter(n => n.endsWith('.md') && !n.startsWith('.')).sort()
    // The indexes first, so a big folder never pushes them out.
    const isIndex = (n: string): boolean => INDEX_NAME.test(n)
    const files = [...names.filter(isIndex), ...names.filter(n => !isIndex(n))]
    const looked = files.slice(0, this.limits.notesPerAgent)
    let leftOut = files.length - looked.length
    const old = this.kept.get(agent.dir)
    const now = new Map<string, Entry>()
    await each(looked, async file => {
      const st = await lstat(join(dir, file)).catch(() => null)
      if (!st?.isFile()) { if (st && !isIndex(file)) leftOut++; return }
      const stamp: Stamp = { mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, size: st.size, ino: st.ino }
      const had = old?.get(file)
      if (had && same(had, stamp)) { now.set(file, had); return }
      const raw = await readRaw(dir, file)
      if (!raw) { if (!isIndex(file)) leftOut++; return }
      now.set(file, { ...stamp, ...(isIndex(file) ? { index: indexEntries(file, raw.text) } : { note: noteFrom(file, raw) }) })
    })
    const out: AgentNotes = { ...none, hasMemory: true, leftOut }
    const mark = createHash('sha256')
    const main: { id: string; topic: string }[] = []
    for (const file of looked) {
      const e = now.get(file)
      if (!e) continue
      mark.update(`${file}\0${e.mtimeMs}\0${e.size}\0${e.ino}\n`)
      if (e.note) out.notes.set(e.note.name, e.note)
      if (!e.index) continue
      out.indexes.push(file.slice(0, -3))
      // A topic index says more about a note than the main one, which is asked last.
      if (/^memory\.md$/i.test(file)) main.push(...e.index)
      else for (const x of e.index) if (!out.topics.has(x.id)) out.topics.set(x.id, x.topic)
    }
    for (const x of main) if (!out.topics.has(x.id)) out.topics.set(x.id, x.topic)
    out.signature = mark.digest('hex')
    this.kept.delete(agent.dir)
    this.kept.set(agent.dir, now)
    let total = this.size
    for (const [k, m] of this.kept) {
      if (total <= this.limits.notesKept || k === agent.dir) break
      this.kept.delete(k)
      total -= m.size
    }
    return out
  }
}

export const topicOf = (a: AgentNotes, n: HeldNote): string => a.topics.get(n.name) ?? words(n.type)
