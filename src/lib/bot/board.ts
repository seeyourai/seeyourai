// A bot's board: what it is doing and what it needs to do, kept as Backlog.md files
// (https://github.com/MrLesk/Backlog.md, MIT) in the bot's own folder:
//
//   backlog/config.yml                      statuses, default status, task prefix
//   backlog/tasks/task-12 - Some title.md   one Markdown file per task: YAML frontmatter + body
//   backlog/drafts/draft-3 - Some idea.md    a draft: a task nobody has accepted yet (the page calls it an idea)
//
// This is a small reader and writer for that format, not a copy of their package: it reads
// every task file Backlog.md writes, and changes only what the board changes. A frontmatter
// key it does not know (references, documentation, milestone ...) and every body section it
// does not touch stay exactly as they were, so a task the Backlog.md CLI wrote still opens in
// the CLI after a card is moved here. Every write is atomic (lib/core/atomic-write.ts).
//
// Reads only backlog/: no transcripts. Import-free of the DOM, so the dashboard page shares
// the pure parts (assigneeKind, isDone).

import { readFileSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises'
import { basename, join, sep } from 'node:path'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { boardDir, inDefaultSpace, prefixClash, spacesActive } from './board-spaces.ts'
import { MAX_LINKS, cleanLabel, linksFrom, normalizeLinkUrl } from './board-links.ts'
import { boardUsage } from './board-usage.ts'
import { checkCardPrs, prLinks, type PrCheckOpts, type PrVerdict } from './board-pr-checks.ts'
import { BOARD_BUSY, BoardBusyError, holdsBoardLock, withBoardLock } from './board-lock.ts'
import { readFeed, reconcileFeed, type CardSnapshot, type DraftSnapshot, type FeedBy, type FeedEvent, type FeedLimits } from './board-feed.ts'
import { COMMITMENT_LABEL, DROPPED_LABEL, DUE_HELP, HELD_ENTRY, dueIsPast, isCommitment, isDropped, isQuiet, parseDue, sourceLine, stepKey } from './commitment-model.ts'
import { QUIET_ENTRY, commitmentBody, commitmentLabels, droppedLabels, everyCard, sameCommitment, setNudges, withCommitmentKeys, withDue, withNudge } from './board-commit.ts'

export const BOARD_DIR = 'backlog'
export const DEFAULT_STATUSES = ['To Do', 'In Progress', 'Done']
/** A safety bound only, never reached by a real board. When it is hit the board says so (Board.warnings, hiddenCards). */
const MAX_TASKS = 10_000
const MAX_FILE_BYTES = 256 * 1024
const ORDINAL_STEP = 1000

export * from './board-model.ts'
import { HUMAN, PRIORITIES, byPosition, canonicalId, compareWaiting, defaultPrefix, findCard, idParts, idVariants, countBlocked, isWaitingOnYou, isDone, priorityOf, STOPPED_LABEL, taskKey, type Board, type WaitingItem, type BoardAction, type BoardComment, type BoardLink, type BoardTask, type Criterion } from './board-model.ts'

// ---------------------------------------------------------------- frontmatter

/** One top-level key of the frontmatter, as written: `lines[0]` is the `key:` line. */
interface Entry { key: string; lines: string[] }
interface Doc { entries: Entry[]; body: string; crlf: boolean }

const KEY_LINE = /^([A-Za-z_][\w-]*):(.*)$/

/** A file split into its frontmatter entries and the body after the closing ---, verbatim. */
export function parseDoc(raw: string): Doc | null {
  const crlf = raw.includes('\r\n')
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  if (!text.startsWith('---\n')) return null
  const close = text.indexOf('\n---', 3)
  if (close < 0) return null
  const head = text.slice(4, close + 1) // the frontmatter lines, each ending in \n
  const after = text.slice(close + 1) // starts at the closing ---
  const nl = after.indexOf('\n')
  const body = nl < 0 ? '' : after.slice(nl + 1)
  const entries: Entry[] = []
  for (const line of head.split('\n').slice(0, -1)) {
    const m = KEY_LINE.exec(line)
    if (m) entries.push({ key: m[1]!, lines: [line] })
    else if (entries.length) entries[entries.length - 1]!.lines.push(line)
    // a comment or blank line before the first key is dropped: nothing reads it
  }
  return { entries, body, crlf }
}

export function writeDoc(d: Doc): string {
  const text = `---\n${d.entries.map(e => e.lines.join('\n')).join('\n')}\n---\n${d.body}`
  return d.crlf ? text.replace(/\n/g, '\r\n') : text
}

function scalar(raw: string): string {
  const s = raw.trim()
  if (s.startsWith("'")) {
    const end = s.lastIndexOf("'")
    return (end > 0 ? s.slice(1, end) : s.slice(1)).replace(/''/g, "'")
  }
  if (s.startsWith('"')) {
    const end = s.lastIndexOf('"')
    const inner = end > 0 ? s.slice(1, end) : s.slice(1)
    return inner.replace(/\\(["\\nt])/g, (_m, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c))
  }
  return s.replace(/\s+#.*$/, '')
}

/** A flow list `[a, 'b, c']`, split on the commas outside quotes. */
function flowList(s: string): string[] {
  const inner = s.trim().replace(/^\[/, '').replace(/\](\s+#.*)?$/, '')
  const out: string[] = []
  let cur = ''
  let q = ''
  for (const ch of inner) {
    if (q) { cur += ch; if (ch === q) q = '' } else if (ch === "'" || ch === '"') { q = ch; cur += ch } else if (ch === ',') { out.push(cur); cur = '' } else cur += ch
  }
  out.push(cur)
  return out.map(scalar).filter(x => x !== '')
}

function readList(e: Entry | undefined): string[] {
  if (!e) return []
  const first = e.lines[0]!.slice(e.key.length + 1).trim()
  if (first.startsWith('[')) return flowList(first)
  if (first && !first.startsWith('#')) return [scalar(first)] // `assignee: @x` written as a bare scalar
  return e.lines.slice(1).map(l => /^\s*-\s+(.*)$/.exec(l)?.[1]).filter((x): x is string => x !== undefined).map(scalar)
}

const readScalar = (e: Entry | undefined): string => (e ? scalar(e.lines[0]!.slice(e.key.length + 1)) : '')

/** Backlog.md's own order of keys: a new key goes before the first existing key that comes after it. */
const KEY_ORDER = ['id', 'uid', 'title', 'status', 'assignee', 'reporter', 'created_date', 'updated_date', 'due_date', 'labels', 'milestone',
  'dependencies', 'references', 'link_labels', 'documentation', 'modified_files', 'parent_task_id', 'subtasks', 'priority', 'type', 'project', 'ordinal', 'onStatusChange']

/** A string as js-yaml (Backlog.md's writer) would: plain when that is safe, else 'single quoted'. */
export function yamlScalar(s: string): string {
  const plain = /^[A-Za-z_][A-Za-z0-9 _./()-]*$/.test(s) && !/\s$/.test(s) && !/^(true|false|null|yes|no|on|off|y|n)$/i.test(s)
  return plain ? s : `'${s.replace(/'/g, "''")}'`
}

function setEntry(d: Doc, key: string, lines: string[] | null): void {
  const at = d.entries.findIndex(e => e.key === key)
  if (lines === null) {
    if (at >= 0) d.entries.splice(at, 1)
    return
  }
  if (at >= 0) { d.entries[at]!.lines = lines; return }
  const rank = KEY_ORDER.indexOf(key)
  const before = d.entries.findIndex(e => KEY_ORDER.indexOf(e.key) > rank && KEY_ORDER.indexOf(e.key) >= 0)
  d.entries.splice(before < 0 ? d.entries.length : before, 0, { key, lines })
}

function setScalar(d: Doc, key: string, value: string | number | undefined): void {
  setEntry(d, key, value === undefined || value === '' ? null : [`${key}: ${typeof value === 'number' ? value : yamlScalar(value)}`])
}

function setList(d: Doc, key: string, items: string[]): void {
  setEntry(d, key, items.length ? [`${key}:`, ...items.map(i => `  - ${yamlScalar(i)}`)] : [`${key}: []`])
}

const get = (d: Doc, key: string) => d.entries.find(e => e.key === key)

// ---------------------------------------------------------------- body

const marks = (m: string) => [`<!-- SECTION:${m}:BEGIN -->`, `<!-- SECTION:${m}:END -->`] as const
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A section's text: between its markers when it has them, else under its `## Title` heading. */
export function getSection(body: string, title: string, marker: string): string {
  const [b, e] = marks(marker)
  const m = new RegExp(`${esc(b)}\\n?([\\s\\S]*?)\\n?${esc(e)}`).exec(body)
  if (m) return m[1]!.trim()
  return new RegExp(`^## ${esc(title)}[ \\t]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'mi').exec(body)?.[1]?.trim() ?? ''
}

export function setSection(body: string, title: string, marker: string, text: string): string {
  const [b, e] = marks(marker)
  const block = `${b}\n${text.trim()}\n${e}`
  const re = new RegExp(`${esc(b)}[\\s\\S]*?${esc(e)}`)
  if (re.test(body)) return body.replace(re, () => block)
  const heading = new RegExp(`^(## ${esc(title)}[ \\t]*\\n)([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'mi')
  if (heading.test(body)) return body.replace(heading, (_m, h: string) => `${h}\n${block}\n\n`)
  const section = `## ${title}\n\n${block}\n`
  // Description leads, as Backlog.md writes it; the others follow what is there.
  if (marker === 'DESCRIPTION') return `\n${section}${body.trim() ? `\n${body.replace(/^\n+/, '')}` : ''}`
  return `${body.replace(/\n*$/, '\n')}\n${section}`
}

// Acceptance criteria: Backlog.md keeps them between AC markers, one `- [ ] #1 text` line each.
const AC_BEGIN = '<!-- AC:BEGIN -->'
const AC_END = '<!-- AC:END -->'
const AC_LINE = /^(\s*-\s*\[)([ xX])(\]\s*#)(\d+)(\s+)(.*)$/

export function getCriteria(body: string): Criterion[] {
  const m = new RegExp(`${esc(AC_BEGIN)}\\n?([\\s\\S]*?)${esc(AC_END)}`).exec(body)
  if (!m) return []
  const out: Criterion[] = []
  for (const line of m[1]!.split('\n')) {
    const l = AC_LINE.exec(line)
    if (l && l[6]!.trim()) out.push({ n: Number(l[4]), text: l[6]!.trim(), checked: l[2] !== ' ' })
  }
  return out
}

/** The body with criterion `n` ticked or unticked; null when there is no such criterion. */
export function setCriterion(body: string, n: number, checked: boolean): string | null {
  const re = new RegExp(`(${esc(AC_BEGIN)}\\n?)([\\s\\S]*?)(${esc(AC_END)})`)
  const m = re.exec(body)
  if (!m) return null
  let hit = false
  const lines = m[2]!.split('\n').map(line => {
    const l = AC_LINE.exec(line)
    if (!l || Number(l[4]) !== n) return line
    hit = true
    return `${l[1]}${checked ? 'x' : ' '}${l[3]}${l[4]}${l[5]}${l[6]}`
  })
  return hit ? body.replace(re, () => `${m[1]}${lines.join('\n')}${m[3]}`) : null
}

const C_BEGIN = '<!-- COMMENTS:BEGIN -->'
const C_END = '<!-- COMMENTS:END -->'

export function getComments(body: string): BoardComment[] {
  const m = new RegExp(`${esc(C_BEGIN)}\\n?([\\s\\S]*?)${esc(C_END)}`).exec(body)
  if (!m) return []
  const out: BoardComment[] = []
  const parse = (meta: string[], text: string) => {
    const f = (k: string) => meta.map(l => new RegExp(`^${k}:\\s*(.*)$`, 'i').exec(l)?.[1]).find(x => x !== undefined)?.trim() ?? ''
    if (text.trim()) out.push({ author: f('author'), created: f('created'), body: text.trim() })
  }
  if (m[1]!.includes('<!-- COMMENT:BEGIN -->')) {
    for (const blk of m[1]!.matchAll(/<!-- COMMENT:BEGIN -->\n?([\s\S]*?)<!-- COMMENT:END -->/g)) {
      const parts = blk[1]!.replace(/^\n+/, '').split(/\n\s*\n/)
      parse(parts[0]!.split('\n'), parts.slice(1).join('\n\n') || parts[0]!)
    }
    return out
  }
  // metadata lines, ---, body, ---  (blank lines around the --- are optional)
  const lines = m[1]!.split('\n')
  let i = 0
  const delim = (l: string | undefined) => l?.trim() === '---'
  while (i < lines.length) {
    const meta: string[] = []
    while (i < lines.length && !delim(lines[i])) meta.push(lines[i++]!)
    if (i >= lines.length) break
    i++
    const text: string[] = []
    while (i < lines.length && !delim(lines[i])) text.push(lines[i++]!)
    if (i >= lines.length) break
    i++
    parse(meta, text.join('\n'))
  }
  return out
}

/** The body with a comment added, in the format the section already uses. */
export function addComment(body: string, c: BoardComment): string {
  const text = c.body.replace(/^\s*---\s*$/gm, '—').replace(/<!--\s*COMMENTS?:/gi, '<!-- ').trim()
  const author = c.author.replace(/\s+/g, ' ').trim()
  const legacy = body.includes('<!-- COMMENT:BEGIN -->')
  const block = legacy
    ? `<!-- COMMENT:BEGIN -->\nauthor: ${author}\ncreated: ${c.created}\n\n${text}\n<!-- COMMENT:END -->`
    : `author: ${author}\ncreated: ${c.created}\n---\n${text}\n---`
  if (body.includes(C_END)) return body.replace(C_END, () => `${block}\n${C_END}`)
  const section = `## Comments\n\n${C_BEGIN}\n${block}\n${C_END}\n`
  const fin = body.search(/^## Final Summary/m)
  return fin >= 0 ? `${body.slice(0, fin)}${section}\n${body.slice(fin)}` : `${body.replace(/\n*$/, '\n')}\n${section}`
}

// ---------------------------------------------------------------- one task file

/** The date Backlog.md writes: yyyy-mm-dd hh:mm, local time. */
export function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export function parseTask(raw: string): BoardTask | null {
  const d = parseDoc(raw)
  if (!d) return null
  const id = readScalar(get(d, 'id'))
  if (!id) return null
  const ord = readScalar(get(d, 'ordinal'))
  const ordinal = ord !== '' && Number.isFinite(Number(ord)) ? Number(ord) : undefined
  const links = linksFrom(readList(get(d, 'references')), readList(get(d, 'link_labels')))
  return {
    id,
    title: readScalar(get(d, 'title')),
    status: readScalar(get(d, 'status')),
    assignee: readList(get(d, 'assignee')),
    labels: readList(get(d, 'labels')),
    dependencies: readList(get(d, 'dependencies')),
    created: readScalar(get(d, 'created_date')),
    updated: readScalar(get(d, 'updated_date')),
    ...(ordinal !== undefined ? { ordinal } : {}),
    ...(readScalar(get(d, 'priority')) ? { priority: readScalar(get(d, 'priority')) } : {}),
    description: getSection(d.body, 'Description', 'DESCRIPTION'),
    notes: getSection(d.body, 'Implementation Notes', 'NOTES'),
    comments: getComments(d.body),
    ...(getCriteria(d.body).length ? { acceptance: getCriteria(d.body) } : {}),
    ...(links.length ? { links } : {}),
    // A commitment's own keys (lib/bot/commitment-model.ts); absent on every other card.
    ...(readScalar(get(d, 'due')) ? { due: readScalar(get(d, 'due')) } : {}),
    ...(readScalar(get(d, 'source')) ? { source: readScalar(get(d, 'source')) } : {}),
    ...(readScalar(get(d, 'step')) ? { step: readScalar(get(d, 'step')) } : {}),
    ...(get(d, 'nudges') ? { nudges: readList(get(d, 'nudges')) } : {}),
  }
}

/** The `references` and `link_labels` of a card with its links set to `links`: other references (task ids, paths) stay where they are; a link already there keeps its place. */
function setLinks(d: Doc, links: BoardLink[]): void {
  const have = readList(get(d, 'references'))
  const want = new Set(links.map(l => l.url))
  const keep = have.filter(r => { const u = normalizeLinkUrl(r); return u === null || want.has(u) })
  const present = new Set(keep.map(r => normalizeLinkUrl(r)))
  const refs = [...keep, ...links.map(l => l.url).filter(u => !present.has(u))]
  const hadRefs = get(d, 'references') !== undefined
  if (refs.length) setList(d, 'references', refs)
  else if (hadRefs) setEntry(d, 'references', null)
  const labels = links.filter(l => l.label).map(l => `${l.url} ${l.label}`)
  if (labels.length) setList(d, 'link_labels', labels)
  else setEntry(d, 'link_labels', null)
}

/** The file for a new task: the same keys, in the same order, Backlog.md writes. */
export function newTaskFile(t: { id: string; title: string; status: string; assignee: string[]; labels: string[]; ordinal?: number; description: string; priority?: string; links?: BoardLink[] }, now: Date): string {
  const d: Doc = { entries: [], body: '', crlf: false }
  setScalar(d, 'id', t.id)
  setEntry(d, 'uid', [`uid: ${newUid()}`]) // permanent: the key (PREFIX-N) can change, this never does
  setScalar(d, 'title', t.title)
  setScalar(d, 'status', t.status)
  setList(d, 'assignee', t.assignee)
  setScalar(d, 'created_date', stamp(now))
  setList(d, 'labels', t.labels)
  setList(d, 'dependencies', [])
  if (t.links?.length) setLinks(d, t.links)
  if (t.priority) setScalar(d, 'priority', t.priority)
  setScalar(d, 'ordinal', t.ordinal)
  d.body = t.description.trim() ? setSection('', 'Description', 'DESCRIPTION', t.description) : ''
  d.body = `\n${d.body.replace(/^\n+/, '')}`
  return writeDoc(d)
}

/** A card's permanent id: `task_` and 32 lower-case hex characters (a random UUID without its dashes). */
export const newUid = () => `task_${crypto.randomUUID().replace(/-/g, '')}`

/** A card file with a permanent `uid` added when it has none (every other byte as it was); null when it has one or is not a card. */
export function withUid(raw: string, uid: string = newUid()): string | null {
  const d = parseDoc(raw)
  if (!d || d.entries.some(e => e.key === 'uid')) return null
  setEntry(d, 'uid', [`uid: ${uid}`])
  return writeDoc(d)
}

export interface TaskPatch {
  id?: string
  title?: string
  status?: string
  assignee?: string[]
  labels?: string[]
  dependencies?: string[]
  description?: string
  /** none removes the key. */
  priority?: string
  ordinal?: number
  comment?: BoardComment
  /** The card's links, all of them: replaces the http(s) ones in `references`. */
  links?: BoardLink[]
  /** Tick or untick one acceptance criterion. */
  criterion?: { n: number; checked: boolean }
}

/** The file with the patch applied and updated_date set; everything else as it was. */
export function patchTaskFile(raw: string, p: TaskPatch, now: Date): string {
  const d = parseDoc(raw)
  if (!d) throw new Error('not a task file')
  if (p.id !== undefined) setScalar(d, 'id', p.id)
  if (p.title !== undefined) setScalar(d, 'title', p.title)
  if (p.status !== undefined) setScalar(d, 'status', p.status)
  if (p.assignee) setList(d, 'assignee', p.assignee)
  if (p.labels) setList(d, 'labels', p.labels)
  if (p.dependencies) setList(d, 'dependencies', p.dependencies)
  if (p.priority !== undefined) setScalar(d, 'priority', p.priority === 'none' ? '' : p.priority)
  if (p.ordinal !== undefined) setScalar(d, 'ordinal', p.ordinal)
  if (p.description !== undefined) d.body = setSection(d.body, 'Description', 'DESCRIPTION', p.description)
  if (p.links) setLinks(d, p.links)
  if (p.comment) d.body = addComment(d.body, p.comment)
  if (p.criterion) {
    const body = setCriterion(d.body, p.criterion.n, p.criterion.checked)
    if (body === null) throw new Error(`no criterion #${p.criterion.n}`)
    d.body = body
  }
  if (Object.keys(p).some(k => k !== 'ordinal')) setScalar(d, 'updated_date', stamp(now))
  return writeDoc(d)
}

/**
 * The file as Backlog.md's `draft promote` / `task demote` leave it: a new id and status, and
 * nothing else touched (not updated_date either: their CLI does not set it).
 */
export function renumberFile(raw: string, id: string, status: string): string {
  const d = parseDoc(raw)
  if (!d) throw new Error('not a task file')
  setScalar(d, 'id', id)
  setScalar(d, 'status', status)
  return writeDoc(d)
}

/** The file without `dependencies` and `references` that name the vacated task id, or null when it names it nowhere. */
export function withoutLinksTo(raw: string, vacated: string): string | null {
  const d = parseDoc(raw)
  if (!d) return null
  const key = taskKey(vacated)
  const prefix = /^([A-Za-z]\w*)-\d/.exec(vacated.trim())?.[1]?.toLowerCase()
  // A dependency may be `task-3`, `TASK-3` or `3`; a draft's id is another thing even with the same number.
  const dep = (x: string) => !/^draft-/i.test(x.trim()) && taskKey(x) === key
  // A reference names the task only when it is exactly that id (a URL or path that contains it does not).
  const ref = (x: string) => /^[A-Za-z]\w*-\d+(?:\.\d+)*$/.test(x.trim()) && x.trim().toLowerCase().startsWith(`${prefix}-`) && taskKey(x) === key
  let changed = false
  for (const [k, hit] of [['dependencies', dep], ['references', ref]] as const) {
    const have = readList(get(d, k))
    const keep = have.filter(x => !hit(x))
    if (keep.length !== have.length) { setList(d, k, keep); changed = true }
  }
  return changed ? writeDoc(d) : null
}

// ---------------------------------------------------------------- config

export interface BoardConfig { statuses: string[]; defaultStatus: string; prefix: string; /** Earlier prefixes (lower case): `prefix_aliases` in config.yml, an extra key Backlog.md leaves alone. */ aliases: string[]; /** The agents (lower case) that may use this board: `agents` in config.yml, an extra key Backlog.md leaves alone. Empty: open to every agent. */ agents: string[] }

/**
 * The config in `text` (null: there is none). `fresh` is the prefix a board with no config of its
 * own starts with; without it that is Backlog.md's default, `task`.
 */
export function readConfig(text: string | null, fresh?: string): BoardConfig {
  const d = text ? parseDoc(`---\n${text.replace(/\r\n/g, '\n').replace(/\n*$/, '\n')}---\n`) : null
  const statuses = readList(d ? get(d, 'statuses') : undefined)
  const prefix = (d ? readScalar(get(d, 'task_prefix')) : '').replace(/[^A-Za-z0-9_-]/g, '') || (text === null && fresh ? fresh.toLowerCase() : 'task')
  const aliases = [...new Set(readList(d ? get(d, 'prefix_aliases') : undefined).map(a => a.replace(/[^A-Za-z0-9_-]/g, '').toLowerCase()).filter(a => a && a !== prefix.toLowerCase()))]
  const agents = [...new Set(readList(d ? get(d, 'agents') : undefined).map(a => a.replace(/^@/, '').trim().toLowerCase()).filter(Boolean))]
  const list = statuses.length ? statuses : DEFAULT_STATUSES
  const def = d ? readScalar(get(d, 'default_status')) : ''
  return { statuses: list, defaultStatus: list.includes(def) ? def : list[0]!, prefix, aliases, agents }
}

// ---------------------------------------------------------------- the folder

export const tasksDir = (botDir: string) => join(boardDir(botDir), 'tasks')
export const draftsDir = (botDir: string) => join(boardDir(botDir), 'drafts')
const cap = (s: string, n: number) => s.slice(0, n)

interface Loaded { file: string; raw: string; task: BoardTask; mtimeMs: number }

/**
 * Each card file as last read and parsed, kept while it is the same file (inode, size, mtime and
 * ctime unchanged). Every board read used to read and parse every card of every board again (Home
 * and a bot's page ask for all of them, the board watcher compares after each change): ~2,000
 * cards held the dashboard's one thread for seconds per page (tools/perf/chat-open.ts). Now a
 * read costs a stat per card, and a parse only for a card that changed. A folder's entries for
 * files it no longer has go at its next read, and no more than CARD_CACHE_BYTES of card text is
 * kept. The parsed task is shared between reads: callers do not change it.
 */
const cardCache = new Map<string, { sig: string; raw: string; task: BoardTask }>()
const CARD_CACHE_BYTES = 16 * 1024 * 1024
let cardCacheBytes = 0

function forgetCard(path: string): void {
  const c = cardCache.get(path)
  if (!c) return
  cardCacheBytes -= c.raw.length
  cardCache.delete(path)
}

/** For tests: how many card files are kept parsed. */
export const cardCacheSize = (): number => cardCache.size

/** What a read left out, so the board can say so instead of silently showing less. */
export interface ReadReport { skipped: { file: string; why: string }[]; hidden: number }

/** Names in the order of the number in them (sya-9 before sya-10), never the plain string order. */
function byNameNumber(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true })
}

async function readTasks(botDir: string, dir = tasksDir(botDir), report?: ReadReport): Promise<Loaded[]> {
  const all = (await readdir(dir).catch(() => [] as string[])).filter(n => n.endsWith('.md') && !n.startsWith('.')).sort(byNameNumber)
  const names = all.slice(0, MAX_TASKS)
  if (report) report.hidden += all.length - names.length
  const listed = new Set(names)
  const inDir = dir.endsWith(sep) ? dir : dir + sep
  for (const path of [...cardCache.keys()]) {
    const rest = path.startsWith(inDir) ? path.slice(inDir.length) : null
    if (rest !== null && !rest.includes(sep) && !listed.has(rest)) forgetCard(path)
  }
  const out: Loaded[] = []
  for (const file of names) {
    const path = join(dir, file)
    const st = await stat(path).catch(() => null)
    if (!st?.isFile() || st.size > MAX_FILE_BYTES) {
      forgetCard(path)
      if (st?.isFile()) report?.skipped.push({ file: join(basename(dir), file), why: `larger than ${MAX_FILE_BYTES / 1024} KB` })
      continue
    }
    const sig = `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`
    const hit = cardCache.get(path)
    if (hit?.sig === sig) {
      out.push({ file, raw: hit.raw, task: hit.task, mtimeMs: st.mtimeMs })
      continue
    }
    forgetCard(path)
    const raw = await readFile(path, 'utf8').catch(() => '')
    const task = parseTask(raw)
    if (!task) { report?.skipped.push({ file: join(basename(dir), file), why: 'not a card it can read (no front matter, or no id)' }); continue }
    if (cardCacheBytes + raw.length <= CARD_CACHE_BYTES) {
      cardCache.set(path, { sig, raw, task })
      cardCacheBytes += raw.length
    }
    out.push({ file, raw, task, mtimeMs: st.mtimeMs })
  }
  return out
}

/** The prefix of the board in a folder and the ones it had before (lower case), read now; none when it has no config. */
export function prefixesIn(dir: string): string[] {
  for (const n of ['config.yml', 'config.yaml']) {
    try {
      const cfg = readConfig(readFileSync(join(dir, n), 'utf8'))
      return [cfg.prefix.toLowerCase(), ...cfg.aliases]
    } catch { /* not there */ }
  }
  return []
}

export async function readConfigFile(botDir: string): Promise<string | null> {
  for (const n of ['config.yml', 'config.yaml']) {
    const t = await readFile(join(boardDir(botDir), n), 'utf8').catch(() => null)
    if (t !== null) return t
  }
  return null
}

export function toBoard(exists: boolean, cfg: BoardConfig, tasks: BoardTask[], ideas: BoardTask[] = []): Board {
  // A status in use that the config does not list still gets its lane.
  const statuses = [...cfg.statuses]
  for (const t of tasks) if (t.status && !statuses.includes(t.status)) statuses.push(t.status)
  const doneStatus = statuses.find(s => s.toLowerCase() === 'done') ?? statuses[statuses.length - 1]!
  return { exists, statuses, defaultStatus: cfg.defaultStatus, doneStatus, tasks: [...tasks].sort(byPosition), ideas: [...ideas].sort(byPosition), prefix: cfg.prefix.toUpperCase(), prefixAliases: cfg.aliases.map(a => a.toUpperCase()), ...(cfg.agents.length ? { agents: cfg.agents } : {}) }
}

/** The board of a bot: what is in backlog/, or the empty one when there is none. `bot` (its name) says what prefix a board with no config yet will start with. */
export async function loadBoard(botDir: string, bot?: string): Promise<Board> {
  const report: ReadReport = { skipped: [], hidden: 0 }
  const loaded = await readTasks(botDir, tasksDir(botDir), report)
  const cfg = readConfig(await readConfigFile(botDir), loaded.length === 0 && bot && !inDefaultSpace(botDir) ? defaultPrefix(bot) : undefined)
  const drafts = await readTasks(botDir, draftsDir(botDir), report)
  const exists = loaded.length > 0 || !!(await stat(boardDir(botDir)).catch(() => null))
  const usage = await boardUsage(botDir).catch(() => null)
  const withUsage = (t: BoardTask): BoardTask => { const u = usage?.get(t.id.toLowerCase()); return u ? { ...t, usage: { costUsd: u.costUsd, tokens: u.totalTokens, places: u.places.map(p => ({ label: p.label, costUsd: p.costUsd })), sessions: u.sessions.map(x => ({ id: x.id, label: x.label, costUsd: x.costUsd })) } } : t }
  const board = toBoard(exists, cfg, loaded.map(l => withUsage(l.task)), drafts.map(l => l.task))
  const warnings = [...report.skipped.map(k => `${k.file} is not shown: ${k.why}`), ...(report.hidden ? [`${report.hidden} cards are not shown (more than ${MAX_TASKS} card files): archive done cards`] : [])]
  return warnings.length ? { ...board, warnings, ...(report.hidden ? { hiddenCards: report.hidden } : {}) } : board
}

/** The card files a board read leaves out (too big, unreadable) and how many it cannot hold; for brain-check. */
export async function boardReadReport(botDir: string): Promise<ReadReport> {
  const report: ReadReport = { skipped: [], hidden: 0 }
  await readTasks(botDir, tasksDir(botDir), report)
  await readTasks(botDir, draftsDir(botDir), report)
  return report
}

/**
 * Every unfinished task assigned to the person, with the bot it is on and how many other
 * unfinished tasks on that bot's board wait for it, in the order to do them (compareWaiting).
 */
export function waitingOnHuman(boards: { bot: string; board: Board }[]): WaitingItem[] {
  return boards.flatMap(({ bot, board }) =>
    board.tasks.filter(t => isWaitingOnYou(t) && !isDone(t.status, board.statuses))
      .map(task => ({ bot, task, blocks: countBlocked(task, board.tasks, board.statuses) }))).sort(compareWaiting)
}

// One write at a time per folder: two taps must not both read the same files.
const chains = new Map<string, Promise<unknown>>()
export function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (chains.get(key) ?? Promise.resolve()).then(fn, fn)
  chains.set(key, run.catch(() => {}))
  return run
}

/**
 * One change at a time to a board: in this process (serial, so it does not fight itself for the
 * lock) and between processes (board-lock.ts). A change made inside another runs at once.
 * `board`: the board folder, when it is not `boardDir(key)` (a space by name, a folder being moved).
 */
export function boardTurn<T>(key: string, fn: () => Promise<T>, o: { waitMs?: number; board?: () => string } = {}): Promise<T> {
  const board = o.board ?? (() => boardDir(key))
  if (holdsBoardLock(board())) return fn()
  return serial(key, () => withBoardLock(board, fn, o.waitMs)).catch((e: unknown) => {
    throw e instanceof BoardBusyError ? new BoardError(BOARD_BUSY, 503) : e
  })
}

export class BoardError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

export const DEFAULT_CONFIG = (cfg: BoardConfig) => [
  'project_name: "Board"',
  `default_status: "${cfg.defaultStatus}"`,
  `statuses: [${cfg.statuses.map(s => `"${s}"`).join(', ')}]`,
  'labels: []',
  'date_format: yyyy-mm-dd hh:mm',
  `task_prefix: "${cfg.prefix.toLowerCase()}"`,
  ...(cfg.aliases.length ? [`prefix_aliases: [${cfg.aliases.map(a => `"${a}"`).join(', ')}]`] : []),
  ...(cfg.agents.length ? [`agents: [${cfg.agents.map(a => `"${a}"`).join(', ')}]`] : []),
  '',
].join('\n')

const fileName = (id: string, title: string) => {
  const t = title.replace(/[<>:"/\\|?*]/g, '-').replace(/['(),!@#$%^&+=[\]{};]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
  return `${id.toLowerCase()} - ${t || 'untitled'}.md`
}

const clean = (xs: unknown, max: number, len: number): string[] =>
  (Array.isArray(xs) ? xs : []).map(x => cap(String(x ?? '').replace(/\s+/g, ' ').trim(), len)).filter(Boolean).slice(0, max)

/** `existing` plus the valid addresses in `more` (a bad one is an error, not skipped), without repeats, at most MAX_LINKS. */
function linksOf(existing: BoardLink[], more: unknown): BoardLink[] {
  const out = [...existing]
  for (const raw of Array.isArray(more) ? more : []) {
    const url = normalizeLinkUrl(raw)
    if (!url) throw new BoardError(`a link must be an http or https address: ${cap(String(raw), 60)}`)
    if (out.some(x => x.url === url)) continue
    if (out.length >= MAX_LINKS) throw new BoardError(`a card can have ${MAX_LINKS} links`)
    out.push({ url })
  }
  return out
}

export interface BoardChange {
  /** One line for the bot's mail; empty when nothing the bot should hear about changed (a reorder). */
  summary: string
  /** For a note written by the person: the whole note, worded as a message to the bot. */
  message?: string
  board: Board
  /** The card an add or a commit made, or (for a commit) the one the same message and step made before. */
  id?: string
  /** A commit that found the card it would make already there: nothing was written. */
  existing?: boolean
}

export interface ChangeOpts {
  /** The bot whose board this is, as the feed names it. Default: the folder's name. */
  bot?: string
  /** Who is changing it. Default: the person when `who` is the person, else the bot. */
  by?: FeedBy
  /** The feed file's limits; a test passes small ones. */
  feed?: FeedLimits
  /** How a card's pull request is checked before Done (gh, the clock, the 60 s cache); a test passes its own. */
  prChecks?: PrCheckOpts
  /**
   * Set when this caller may not change commitments: the refusal to give. Checked inside the board's turn, on the card
   * the change really found, so the check and the write cannot disagree: Later, Drop, stop asking and commit are
   * refused outright, and any other change except a note is refused when its card is a commitment.
   */
  commitmentGuard?: string
  /** The due check (lib/bot/commitment-due.ts): the only caller that may write a nudge. */
  nudger?: boolean
  /** The alert clock's zone (ALERT_TIMEZONE), where a commitment's date is read and written; the process's own when absent. */
  timeZone?: string
  /** How long to wait for another process's change to the board (default board-lock.ts BOARD_LOCK_WAIT_MS); a test passes a short one. */
  lockWaitMs?: number
  /** Inside changeBoard: the pull request checks made before the lock was taken, by their links. */
  prChecked?: Map<string, PrVerdict>
}

/** Thrown inside the board's lock when a card's pull requests must be checked: that goes to the network, so it is done outside, and the change made again. */
class NeedPrCheck extends Error {
  constructor(readonly key: string, readonly links: BoardLink[]) { super('the pull request check runs outside the board lock') }
}

/** The verdict for a card's links found before the lock was taken; none for these links throws NeedPrCheck. */
function prVerdictOf(links: BoardLink[] | undefined, o: ChangeOpts): PrVerdict {
  const urls = prLinks(links)
  if (!urls.length) return { state: 'none' }
  const v = o.prChecked?.get(urls.join('\n'))
  if (v) return v
  throw new NeedPrCheck(urls.join('\n'), links ?? [])
}

/**
 * The next free number for ids of a kind: above every id in the given folders (as Backlog.md counts
 * them: live, finished and archived) and above `ids` already loaded. Never a number a file has had.
 */
async function nextNumber(botDir: string, folders: string[], ids: string[]): Promise<number> {
  const seen = ids.map(i => idParts(i)[0] ?? 0)
  for (const f of folders) {
    for (const n of await readdir(join(boardDir(botDir), f)).catch(() => [] as string[])) {
      const m = /^[A-Za-z]\w*-(\d+)(?:\.\d+)* - /.exec(n)
      if (m) seen.push(Number(m[1]))
    }
  }
  return Math.max(0, ...seen.map(Math.floor)) + 1
}

const WHY_STORED = 500
/** A reason as it is written on a card and in the feed: one line, capped. */
const whyOf = (s: unknown): string => cap(String(s ?? '').replace(/\s+/g, ' ').trim(), WHY_STORED)

/**
 * Apply one change to the board, and say what it was. Afterwards the board is compared with
 * the bot's feed index, which logs the change (lib/bot/board-feed.ts) as made by `o.by`; the
 * writer does not write feed lines of its own. `who` is the author a note carries.
 */
export async function changeBoard(botDir: string, act: BoardAction, now: Date, who = HUMAN, o: ChangeOpts = {}): Promise<BoardChange> {
  const prChecked = new Map(o.prChecked ?? [])
  for (let tries = 0; ; tries++) {
    try {
      return await boardTurn(botDir, () => apply(botDir, act, now, who, { ...o, prChecked }), { waitMs: o.lockWaitMs })
    } catch (e) {
      if (!(e instanceof NeedPrCheck)) throw e
      // The card is read again on the next try: what is checked is what it links to then.
      if (tries >= 3) throw new BoardError('the card\'s links kept changing while its pull requests were checked; try again', 409)
      prChecked.set(e.key, await checkCardPrs(e.links, o.prChecks))
    }
  }
}

const snapshotOf = (l: Loaded): CardSnapshot => ({
  id: l.task.id, title: l.task.title, status: l.task.status, priority: priorityOf(l.task.priority), assignee: l.task.assignee, labels: l.task.labels,
  dependencies: l.task.dependencies, ...(l.task.ordinal !== undefined ? { ordinal: l.task.ordinal } : {}), description: l.task.description, notes: l.task.notes,
  comments: l.task.comments.map(c => `${c.author}: ${c.body}\n`).join(''), mtimeMs: l.mtimeMs,
})

/** The feed is a log: failing to write it must not undo or hide the change it describes. */
async function feedSafely<T>(what: string, fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn() } catch (e) { process.stderr.write(`board feed: ${what} failed: ${e instanceof Error ? e.message : String(e)}\n`); return undefined }
}

export interface ReconcileOpts {
  now: Date
  by?: FeedBy
  feed?: FeedLimits
  /** Start a bot with no cards yet from an empty index, so its first card is logged. */
  seed?: boolean
  /** The reason given with the change being logged: the added or status line carries it. */
  why?: string
}

/** Compare the cards with the index and log the difference (lib/bot/board-feed.ts); not serialized: callers hold the folder's turn. */
async function reconcileNow(botDir: string, bot: string, o: ReconcileOpts, loaded?: Loaded[], loadedDrafts?: Loaded[]): Promise<FeedEvent[]> {
  const tasksOk = await stat(tasksDir(botDir)).then(s => s.isDirectory(), () => false)
  const boardThere = o.seed || (await stat(boardDir(botDir)).catch(() => null))
  if (!tasksOk && !boardThere) return []
  const drafts: DraftSnapshot[] = (loadedDrafts ?? await readTasks(botDir, draftsDir(botDir))).map(l => ({ id: l.task.id, title: l.task.title, mtimeMs: l.mtimeMs }))
  // No cards folder: compare the drafts only. A folder that is only missing for now is not a board whose cards were all removed.
  return reconcileFeed(botDir, bot, tasksOk ? (loaded ?? await readTasks(botDir)).map(snapshotOf) : [], o.now, o.by ?? 'unknown', o.feed, { why: o.why, drafts, skipCards: !tasksOk })
}

/**
 * Log what changed on a bot's board since the last compare, whoever changed it: the
 * daemon's watcher calls this when files move under backlog/, and again for every bot when
 * it starts. `by` says who, when the caller knows; otherwise the lines say `unknown`.
 */
export async function reconcileBoard(botDir: string, bot: string, o: ReconcileOpts & { lockWaitMs?: number }): Promise<FeedEvent[]> {
  // No board, nothing to compare (reconcileNow says so too): an agent without one gets no lock file either.
  if (!o.seed && !(await stat(boardDir(botDir)).catch(() => null))) return []
  return boardTurn(botDir, async () => (await feedSafely('reconcile', () => reconcileNow(botDir, bot, o))) ?? [], { waitMs: o.lockWaitMs })
}

/** A bot's feed, newest first: the cards on disk are compared with the index first, so a change made by hand is in it, then the tail is read. */
export function loadFeed(botDir: string, bot: string, now: Date, o: { limit?: number; before?: string; id?: string; feed?: FeedLimits } = {}): Promise<FeedEvent[]> {
  return serial(botDir, async () => {
    // Reading the feed never waits for a change: when one is being written (it logs itself), this compare is skipped.
    if (await stat(boardDir(botDir)).catch(() => null)) {
      await withBoardLock(() => boardDir(botDir), () => feedSafely('reconcile', () => reconcileNow(botDir, bot, { now, feed: o.feed })), 0)
        .catch((e: unknown) => { if (!(e instanceof BoardBusyError)) throw e })
    }
    // Lines written before a rename carry the old prefix: one card's lines are found under every prefix it has had.
    if (o.id) {
      const cfg = readConfig(await readConfigFile(botDir))
      return readFeed(botDir, { ...o, id: idVariants(o.id, cfg.prefix, cfg.aliases) })
    }
    return readFeed(botDir, o)
  })
}

/** `inner`: this change is a step of another (accept moves the task it makes), which compares and logs for both. */
async function apply(botDir: string, act: BoardAction, now: Date, who: string, o: ChangeOpts, inner = false): Promise<BoardChange> {
  const configText = await readConfigFile(botDir)
  const loaded = await readTasks(botDir)
  // A board with no config and no cards starts with the prefix its bot's name gives (defaultPrefix); one with cards keeps Backlog.md's default.
  const cfg = readConfig(configText, loaded.length === 0 && o.bot && !inDefaultSpace(botDir) ? defaultPrefix(o.bot) : undefined)
  const drafts = await readTasks(botDir, draftsDir(botDir))
  const board = toBoard(true, cfg, loaded.map(l => l.task), drafts.map(l => l.task))
  const bot = o.bot ?? basename(botDir)
  const by = o.by ?? (who === HUMAN ? 'person' : 'bot')
  /** The person moving, writing on or editing a card the owner stopped lifts the mark; the agent's own writes never do. */
  const lifted = (t: BoardTask): { labels: string[] } | undefined => by === 'person' && t.labels.some(x => x.trim().toLowerCase() === STOPPED_LABEL)
    ? { labels: t.labels.filter(x => x.trim().toLowerCase() !== STOPPED_LABEL) } : undefined
  // Whatever changed since the last compare is logged first, as not ours, so the lines after the change are only the change.
  if (!inner) await feedSafely('reconcile', () => reconcileNow(botDir, bot, { now, feed: o.feed, seed: act.action === 'add' || act.action === 'idea' || act.action === 'commit' }, loaded, drafts))
  const dir = tasksDir(botDir)
  // A card id is a string: anything else (a list, a number) could read as one card here and another in a check made before.
  if ('id' in act && act.id !== undefined && typeof act.id !== 'string') throw new BoardError('id must be a card id (a string)', 400)
  const guard = o.commitmentGuard
  if (guard && (act.action === 'commit' || act.action === 'snooze' || act.action === 'drop' || act.action === 'quiet')) throw new BoardError(guard, 403)
  /** A caller that may not change commitments: refused on the card the change found, unless the change is a note. */
  const guarded = <L extends { task: BoardTask }>(l: L): L => {
    if (guard && act.action !== 'note' && isCommitment(l.task)) throw new BoardError(guard, 403)
    return l
  }
  // A DRAFT-n id is an idea and is only ever looked for among the ideas; any other id only among the tasks.
  // A verb that cannot act on an idea (move, done) refuses it by name rather than reading its number as a task's.
  const find = (id: unknown, o: { ideas?: boolean } = {}) => {
    if (/^draft-/i.test(String(id).trim())) {
      const i = findCard(drafts.map(x => ({ id: x.task.id, x })), String(id))?.x
      if (!i) throw new BoardError(`no idea ${String(id).slice(0, 40)}`, 404)
      if (!o.ideas) throw new BoardError(`${i.task.id} is an idea, not in the queue yet: accept it first (seeyourai board accept ${i.task.id})`, 404)
      return guarded(i)
    }
    // An id under an earlier prefix of this board (task-12 after a rename to SYA) is the same card.
    const l = findCard(loaded.map(x => ({ id: x.task.id, x })), String(id), cfg.prefix, cfg.aliases)?.x
    if (!l) throw new BoardError(`no task ${String(id).slice(0, 40)}`, 404)
    return guarded(l)
  }
  /** Where a card's file lives: an idea in drafts/, a task in tasks/. */
  const homeOf = (l: (typeof loaded)[number]) => (drafts.includes(l) ? draftsDir(botDir) : dir)
  const put = (l: (typeof loaded)[number], file: string, raw: string) => writeFileAtomic(join(homeOf(l), file), raw)
  const write = (file: string, raw: string) => writeFileAtomic(join(dir, file), raw)
  const known = (s: string) => {
    if (!board.statuses.includes(s)) throw new BoardError(`no lane called ${s.slice(0, 40)}`)
    return s
  }
  const label = (t: BoardTask) => `"${t.title}" (${t.id})`
  let summary = ''
  let message: string | undefined
  let madeId: string | undefined
  let existing = false
  /** The `commitment` label is put on a card only by a commit, after the owner check: never by an add or an edit. */
  const noCommitmentLabel = (labels: unknown, had: readonly string[] = []) => {
    if (clean(labels, 20, 40).some(l => l.toLowerCase() === COMMITMENT_LABEL) && !had.some(l => l.toLowerCase() === COMMITMENT_LABEL)) {
      throw new BoardError(`the ${COMMITMENT_LABEL} label is only for commitments the owner made: seeyourai board commit "<what>" --who you|agent --due <date> --from <message id>`, 403)
    }
  }
  /** A commitment card that is still open, for snooze, drop and quiet. */
  const openCommitment = (id: unknown) => {
    const l = find(id)
    if (!isCommitment(l.task)) throw new BoardError(`${l.task.id} is not a commitment`, 409)
    if (isDone(l.task.status, board.statuses)) throw new BoardError(`${l.task.id} is already ${l.task.status}`, 409)
    return l
  }
  /** A new card, written in one write: `finish` adds what a commitment carries to the file before it is written. */
  const addCard = async (a: { title: unknown; status?: string; assignee?: unknown; labels?: unknown; links?: unknown; priority?: unknown; description: string }, finish?: (raw: string) => string) => {
    const title = cap(String(a.title ?? '').replace(/\s+/g, ' ').trim(), 200)
    if (!title) throw new BoardError('a task needs a title')
    const status = known(a.status || board.defaultStatus)
    const next = await nextNumber(botDir, ['tasks', 'completed', 'archive/tasks'], loaded.map(l => l.task.id))
    const id = `${cfg.prefix.toUpperCase()}-${next}`
    const last = Math.max(0, ...board.tasks.filter(t => t.status === status).map(t => t.ordinal ?? 0))
    const assignee = clean(a.assignee, 5, 40)
    const priority = a.priority === undefined ? '' : String(a.priority).trim().toLowerCase()
    if (priority && !(PRIORITIES as readonly string[]).includes(priority)) throw new BoardError('priority must be none, low, medium or high')
    const links = linksOf([], a.links)
    const plain = newTaskFile({ id, title, status, assignee, labels: clean(a.labels, 20, 40), links, ordinal: last + ORDINAL_STEP, description: cap(a.description.trim(), 20_000), priority: priority === 'none' ? '' : priority }, now)
    const raw = finish ? finish(plain) : plain
    if (!(await readConfigFile(botDir)) && spacesActive()) { // an install with spaces: a new board must not reuse a prefix
      const clash = prefixClash(cfg.prefix, botDir, prefixesIn)
      if (clash) throw new BoardError(`${clash}. Rename the other board's prefix first (seeyourai board prefix NEW --bot <its bot>)`, 409)
    }
    await mkdir(dir, { recursive: true })
    if (!(await readConfigFile(botDir))) await writeFileAtomic(join(boardDir(botDir), 'config.yml'), DEFAULT_CONFIG(cfg))
    await write(fileName(id, title), raw)
    return { id, title, status, assignee }
  }
  // A reason given with an add, a move or a done: written on the card in the same write, carried by that change's feed line.
  const why = act.action === 'add' || act.action === 'move' || act.action === 'done' ? whyOf(act.why) : ''

  switch (act.action) {
    case 'add': {
      if (!inner) noCommitmentLabel(act.labels)
      const made = await addCard({ title: act.title, status: act.status, assignee: act.assignee, labels: act.labels, links: act.links, priority: act.priority, description: `${why ? `Why: ${why}\n\n` : ''}${String(act.description ?? '')}` })
      madeId = made.id
      summary = `added ${made.id} "${made.title}" to ${made.status}${made.assignee.length ? `, assigned to ${made.assignee.join(', ')}` : ''}`
      break
    }
    case 'edit': {
      const l = find(act.id, { ideas: true })
      const p: TaskPatch = {}
      const changed: string[] = []
      if (act.title !== undefined) {
        const t = cap(String(act.title).replace(/\s+/g, ' ').trim(), 200)
        if (!t) throw new BoardError('a task needs a title')
        if (t !== l.task.title) { p.title = t; changed.push('title') }
      }
      if (act.description !== undefined && act.description.trim() !== l.task.description) { p.description = cap(String(act.description), 20_000); changed.push('description') }
      if (act.assignee) {
        const a = clean(act.assignee, 5, 40)
        if (a.join('|') !== l.task.assignee.join('|')) { p.assignee = a; changed.push(`assignee (now ${a.join(', ') || 'nobody'})`) }
      }
      if (act.labels) {
        noCommitmentLabel(act.labels, l.task.labels)
        const a = clean(act.labels, 20, 40)
        // A commitment stays one, and a dropped one stays dropped: taking the label off would undo "never made again".
        for (const keep of isCommitment(l.task) ? [COMMITMENT_LABEL, DROPPED_LABEL] : []) { // on any other card, dropped is a label like any
          if (l.task.labels.some(x => x.toLowerCase() === keep) && !a.some(x => x.toLowerCase() === keep)) throw new BoardError(`${l.task.id} keeps its ${keep} label: ${keep === COMMITMENT_LABEL ? 'drop it instead (seeyourai board drop)' : 'it was dropped, and stays so'}`, 409)
        }
        if (a.join('|') !== l.task.labels.join('|')) { p.labels = a; changed.push('labels') }
      }
      if (act.dependencies) {
        const a = clean(act.dependencies, 20, 40).map(x => canonicalId(x, cfg.prefix, cfg.aliases))
        if (a.join('|') !== l.task.dependencies.join('|')) { p.dependencies = a; changed.push('dependencies') }
      }
      if (act.priority !== undefined) {
        const want = String(act.priority).trim().toLowerCase()
        if (!(PRIORITIES as readonly string[]).includes(want)) throw new BoardError('priority must be none, low, medium or high')
        if (want !== priorityOf(l.task.priority)) { p.priority = want; changed.push(`priority (now ${want})`) }
      }
      if (!changed.length) break
      if (!p.labels) { const u = lifted(l.task); if (u) { p.labels = u.labels; changed.push('labels') } }
      const raw = patchTaskFile(l.raw, p, now)
      const name = p.title ? fileName(l.task.id, p.title) : l.file
      await put(l, name, raw)
      if (name !== l.file) await rm(join(homeOf(l), l.file), { force: true })
      summary = `edited ${label({ ...l.task, title: p.title ?? l.task.title })}: ${changed.join(', ')}`
      break
    }
    case 'done':
    case 'move': {
      const l = find(act.id)
      const withLinks = act.action === 'done' && act.links?.length ? linksOf(l.task.links ?? [], act.links) : undefined
      if (withLinks) l.raw = patchTaskFile(l.raw, { links: withLinks }, now) // written with the move just below
      const to = known(act.action === 'done' ? board.doneStatus : String(act.status))
      // A card with a pull request is Done only when that pull request is merged or its checks are green.
      let gateNote = ''
      // Not for a step of another change (a dropped commitment is closed, not done): asking makes the whole change start again, after its first write.
      if (!inner && to === board.doneStatus && l.task.status !== to) {
        const v = prVerdictOf(l.task.links, o)
        if (v.state === 'refuse') {
          if (!act.force) throw new BoardError(`${v.reason}. Not moved to ${to}; --force (or force in the request) moves it anyway.`, 409)
          gateNote = `Forced to ${to}: ${v.reason}`
        } else if (v.state === 'unknown') gateNote = v.note
      }
      const noteBody = [why && `Why: ${why}`, gateNote].filter(Boolean).join('\n')
      const noteOf = { author: who, created: stamp(now), body: noteBody }
      const lane = board.tasks.filter(t => t.status === to && t.id !== l.task.id)
      const want = act.action === 'move' && act.index !== undefined ? Math.floor(Number(act.index)) : lane.length
      const index = Number.isFinite(want) ? Math.min(lane.length, Math.max(0, want)) : lane.length
      const order = [...lane.slice(0, index), l.task, ...lane.slice(index)]
      const prev = lane[index - 1]?.ordinal
      const nxt = lane[index]?.ordinal
      const fits = lane.every(t => t.ordinal !== undefined) && (prev === undefined || nxt === undefined || nxt - prev >= 2)
      const mine = prev === undefined && nxt === undefined ? ORDINAL_STEP
        : nxt === undefined ? (prev ?? 0) + ORDINAL_STEP
        : prev === undefined ? Math.floor(nxt / 2)
        : Math.floor((prev + nxt) / 2)
      const flip = to !== l.task.status
      // A dropped commitment reopened (it leaves Done) is open again, not dropped: the label goes in the same write.
      const reopened = flip && isCommitment(l.task) && isDropped(l.task) && isDone(l.task.status, board.statuses) && !isDone(to, board.statuses)
      // One labels write for both: the owner's move lifts the stop mark, and a reopened commitment is not dropped any more.
      const lift = lifted(l.task)
      const unmark = reopened ? { labels: (lift?.labels ?? l.task.labels).filter(x => x.toLowerCase() !== DROPPED_LABEL) } : lift
      if (fits && mine >= 1) {
        await write(l.file, patchTaskFile(l.raw, { ...(flip ? { status: to } : {}), ...unmark, ordinal: mine, ...(noteBody ? { comment: noteOf } : {}) }, now))
      } else {
        // No room between its neighbours, or a card with no position yet: number the lane again.
        for (const [i, t] of order.entries()) {
          const f = loaded.find(x => x.task.id === t.id)!
          const ordinal = (i + 1) * ORDINAL_STEP
          if (t.id === l.task.id) await write(f.file, patchTaskFile(f.raw, { ...(flip ? { status: to } : {}), ...unmark, ordinal, ...(noteBody ? { comment: noteOf } : {}) }, now))
          else if (t.ordinal !== ordinal) await write(f.file, patchTaskFile(f.raw, { ordinal }, now))
        }
      }
      if (flip) summary = act.action === 'done' ? `marked ${label(l.task)} done` : `moved ${label(l.task)} from ${l.task.status} to ${to}`
      break
    }
    case 'note': {
      const l = find(act.id, { ideas: true })
      const text = cap(String(act.text ?? '').trim(), 5000)
      if (!text) throw new BoardError('a note needs some text')
      await put(l, l.file, patchTaskFile(l.raw, { comment: { author: who, created: stamp(now), body: text }, ...lifted(l.task) }, now))
      summary = `added a note to ${label(l.task)}: ${cap(text.replace(/\s+/g, ' '), 200)}`
      message = `The person wrote to you on the task ${label(l.task)}:\n\n${text}\n\nThis is from them, about that task: answer it, and do what it asks. Reply with a note on the card (seeyourai board note ${l.task.id} "...") so the answer stays with the task. The board is in backlog/.`
      break
    }
    case 'link': {
      const l = find(act.id, { ideas: true })
      const url = normalizeLinkUrl(act.url)
      if (!url) throw new BoardError('a link must be an http or https address (no spaces, under 2000 characters)')
      const have = l.task.links ?? []
      const text = cleanLabel(act.label)
      let next: BoardLink[]
      if (act.remove) {
        next = have.filter(x => x.url !== url)
        if (next.length === have.length) throw new BoardError(`${l.task.id} has no such link`, 404)
        await put(l, l.file, patchTaskFile(l.raw, { links: next, comment: { author: who, created: stamp(now), body: `Unlinked: ${url}` } }, now))
        summary = `removed a link from ${label(l.task)}: ${cap(url, 200)}`
      } else {
        const same = have.find(x => x.url === url)
        if (same && (same.label ?? '') === text) break
        if (!same && have.length >= MAX_LINKS) throw new BoardError(`a card can have ${MAX_LINKS} links`)
        next = same ? have.map(x => (x.url === url ? { url, ...(text ? { label: text } : {}) } : x)) : [...have, { url, ...(text ? { label: text } : {}) }]
        await put(l, l.file, patchTaskFile(l.raw, { links: next, comment: { author: who, created: stamp(now), body: `Linked: ${text ? `${text} ` : ''}${url}` } }, now))
        summary = `linked ${label(l.task)} to ${cap(url, 200)}${text ? ` (${text})` : ''}`
      }
      break
    }
    case 'check': {
      const l = find(act.id)
      const n = Math.floor(Number(act.n))
      const c = l.task.acceptance?.find(x => x.n === n)
      if (!c) throw new BoardError(`no criterion #${n} on ${l.task.id}`, 404)
      if (c.checked === !!act.checked) break
      await write(l.file, patchTaskFile(l.raw, { criterion: { n, checked: !!act.checked } }, now))
      summary = `${act.checked ? 'ticked' : 'unticked'} criterion #${n} "${cap(c.text, 100)}" on ${label(l.task)}`
      break
    }
    case 'idea': {
      const title = cap(String(act.title ?? '').replace(/\s+/g, ' ').trim(), 200)
      if (!title) throw new BoardError('an idea needs a title')
      const id = `DRAFT-${await nextNumber(botDir, ['drafts', 'archive/drafts'], drafts.map(l => l.task.id))}`
      const raw = newTaskFile({ id, title, status: 'Draft', assignee: [], labels: [], description: cap(String(act.description ?? ''), 20_000) }, now)
      await mkdir(draftsDir(botDir), { recursive: true })
      await writeFileAtomic(join(draftsDir(botDir), fileName(id, title)), raw)
      summary = `noted an idea ${id} "${title}"`
      break
    }
    case 'accept': {
      // Backlog.md's `draft promote`: a NEW task id (the next free one), the file moves from
      // drafts/ to tasks/ under it, the draft is deleted. Its status stays unless it is Draft (then
      // the default status). Unlike the CLI, which leaves the position empty, it joins the END of the queue.
      const found = findCard(drafts.map(x => ({ id: x.task.id, x })), String(act.id))?.x
      if (!found) throw new BoardError(`no idea ${String(act.id).slice(0, 40)}`, 404)
      const l = guarded(found)
      const id = `${cfg.prefix.toUpperCase()}-${await nextNumber(botDir, ['tasks', 'completed', 'archive/tasks'], loaded.map(x => x.task.id))}`
      const status = !l.task.status || l.task.status.trim().toLowerCase() === 'draft' ? board.defaultStatus : l.task.status
      await mkdir(dir, { recursive: true })
      await write(fileName(id, l.task.title), renumberFile(l.raw, id, status))
      await rm(join(draftsDir(botDir), l.file), { force: true })
      // Where it lands is the move's own rule: the end of its lane, numbered again if the lane has no room.
      await apply(botDir, { action: 'move', id, status }, now, who, o, true)
      summary = `accepted the idea ${l.task.id} "${l.task.title}" into the queue as ${id}`
      break
    }
    case 'sendback': {
      // Backlog.md's `task demote`: a NEW draft id, the file moves from tasks/ to drafts/, status Draft,
      // the task file is deleted, and the links other tasks (and this one) had to the vacated task id go.
      const l = find(act.id)
      // A commitment is dropped or moved later, never made an idea: an idea has none of its protection.
      if (isCommitment(l.task)) throw new BoardError(`${l.task.id} is a commitment: drop it (seeyourai board drop ${l.task.id}) or move its date (snooze), rather than send it back to ideas`, 409)
      const id = `DRAFT-${await nextNumber(botDir, ['drafts', 'archive/drafts'], drafts.map(x => x.task.id))}`
      await mkdir(draftsDir(botDir), { recursive: true })
      const moved = renumberFile(l.raw, id, 'Draft')
      await writeFileAtomic(join(draftsDir(botDir), fileName(id, l.task.title)), withoutLinksTo(moved, l.task.id) ?? moved)
      await rm(join(dir, l.file), { force: true })
      for (const o of [...loaded.filter(x => x.file !== l.file).map(x => ({ x, at: dir })), ...drafts.map(x => ({ x, at: draftsDir(botDir) }))]) {
        const fixed = withoutLinksTo(o.x.raw, l.task.id)
        if (fixed !== null) await writeFileAtomic(join(o.at, o.x.file), fixed)
      }
      summary = `sent ${label(l.task)} back to ideas as ${id}`
      break
    }
    case 'commit': {
      // The owner check is done before this (commands/board-cli.ts); here: the date, and "made before".
      const due = parseDue(act.due, o.timeZone)
      if ('error' in due) throw new BoardError(due.error)
      if (dueIsPast(due, now, o.timeZone)) throw new BoardError(`${due.text} has passed: give a date from today on (${DUE_HELP})`)
      const said = { thread: String(act.msg.thread), id: String(act.msg.id), ts: new Date(act.msg.ts) }
      // Compared as the card will store it: one line, cut at 200 (a longer title must not compare as a new step).
      const title = cap(String(act.title ?? '').replace(/\s+/g, ' ').trim(), 200)
      if (!title) throw new BoardError('a task needs a title')
      const before = sameCommitment(await everyCard(botDir), said, title)
      if (before.kind === 'dropped') throw new BoardError(`${before.card.id} "${before.card.title}" was made from this message and dropped; it is not made again`, 409)
      if (before.kind === 'full') throw new BoardError('this message has made as many commitments as one message may; ask the owner which matter', 409)
      if (before.kind === 'existing') { madeId = before.card.id; existing = true; break }
      const owes = act.who === 'agent' ? 'agent' : 'you'
      // The whole card in one write: labels, date, source and step are there from the first byte.
      const made = await addCard({ title, assignee: [owes === 'you' ? HUMAN : `@${String(act.agent).replace(/^@/, '')}`], labels: commitmentLabels(), description: commitmentBody(act.msg, owes) },
        raw => withCommitmentKeys(raw, due.text, sourceLine(said), stepKey(title)))
      madeId = made.id
      summary = `added ${made.id} "${made.title}" to ${made.status}, assigned to ${made.assignee.join(', ')}, a commitment ${owes === 'you' ? 'of the owner\'s' : 'to the owner'}, ${due.text}`
      break
    }
    case 'snooze': {
      const l = openCommitment(act.id)
      const due = parseDue(act.until, o.timeZone)
      if ('error' in due) throw new BoardError(due.error)
      if (dueIsPast(due, now, o.timeZone)) throw new BoardError(`${due.text} has passed: give a date from today on (${DUE_HELP})`)
      if (due.text === l.task.due) break
      // Any day from today on: the agent picks a date when none was said, and "make it Wednesday" may be sooner.
      const was = l.task.due ? parseDue(l.task.due, o.timeZone) : null
      const word = was && !('error' in was) && due.at.getTime() < was.at.getTime() ? 'Sooner' : 'Later'
      const raw = patchTaskFile(withDue(l.raw, due.text), { comment: { author: who, created: stamp(now), body: `${word}: due ${due.text}${l.task.due ? ` (was ${l.task.due})` : ''}` } }, now)
      await write(l.file, raw)
      summary = `moved ${label(l.task)} to ${due.text}`
      break
    }
    case 'quiet': {
      const l = openCommitment(act.id)
      if (isQuiet(l.task)) break
      const raw = patchTaskFile(withNudge(l.raw, `${QUIET_ENTRY} ${stamp(now)}`, l.task.nudges ?? []), { comment: { author: who, created: stamp(now), body: 'Stop asking: no more reminders. The card stays open.' } }, now)
      await write(l.file, raw)
      summary = `stopped reminders on ${label(l.task)}; it stays open`
      break
    }
    case 'drop': {
      const l = openCommitment(act.id)
      const reason = whyOf(act.why)
      await write(l.file, patchTaskFile(l.raw, { labels: droppedLabels(l.task.labels), comment: { author: who, created: stamp(now), body: `Dropped${reason ? `: ${reason}` : ''}. Not done, and not asked about again.` } }, now))
      await apply(botDir, { action: 'move', id: l.task.id, status: board.doneStatus, force: true }, now, who, o, true)
      summary = `dropped ${label(l.task)}`
      break
    }
    case 'nudge': {
      if (!o.nudger) throw new BoardError('only the due check records a nudge', 403)
      const l = find(act.id)
      if (!isCommitment(l.task)) throw new BoardError(`${l.task.id} is not a commitment`, 409)
      const have = l.task.nudges ?? []
      let list = [...have]
      if (act.add !== undefined && !list.includes(act.add)) {
        // Asked about now: it is no longer held.
        if (/^asked /.test(act.add)) list = list.filter(n => n.trim().split(/\s+/)[0] !== HELD_ENTRY)
        list.push(act.add)
      }
      if (act.replace) {
        const at = list.lastIndexOf(act.replace.from)
        if (at >= 0) list[at] = act.replace.to
      }
      if (list.join('\n') === have.join('\n') && !act.note) break
      let raw = setNudges(l.raw, list)
      if (act.note) raw = patchTaskFile(raw, { comment: { author: who, created: stamp(now), body: act.note } }, now)
      await write(l.file, raw)
      summary = `recorded a nudge on ${label(l.task)}`
      break
    }
    default:
      throw new BoardError('unknown action')
  }
  const after = await loadBoard(botDir)
  if (!inner) await feedSafely('reconcile', () => reconcileNow(botDir, bot, { now, by, feed: o.feed, why: why || undefined }))
  return { summary, ...(message ? { message } : {}), board: after, ...(madeId ? { id: madeId } : {}), ...(existing ? { existing } : {}) }
}
