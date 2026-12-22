// `agent brain-check`, the memory checks: how much an agent reads at the start of every session, and whether its
// memory index and fact files are in the shape that keeps that small. Generated indexes and fact files
// contribute to load if imported but are skipped by the checks that suggest file edits.

import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { CheckOpts, Finding } from './checks.ts'
import { brainSkills, type BrainSkill } from './skills-dir.ts'
import { indexLinks } from './memory-index-links.ts'
import { MARKER, noteChecks, TOPIC_INDEX } from './note-checks.ts'
import { GENERATED_HEADER } from '../lib/core/agent-files.ts'
import { isJournalFile } from './talk-notes.ts'
import { isToldFile } from './talk-notes.ts'
import { isTopicsFile } from './talk-notes.ts'
import { isInsideWorkTree, unpushedCommits } from '../lib/core/git.ts'

/** Start-of-session load above this many bytes is a warning. */
export const LOAD_WARN_BYTES = 50 * 1024
/** What a tidy agent aims for. */
export const LOAD_TARGET_BYTES = 20 * 1024
/** Claude Code reads only the first 200 lines / 25 KB of the auto-memory index. */
export const INDEX_MAX_LINES = 200
export const INDEX_MAX_BYTES = 25 * 1024
/** An index line is a title and a hook; over this many characters it is an essay. */
export const INDEX_LINE_MAX_CHARS = 300
/** Shared indexes should only hold rules that apply to every agent. */
export const SHARED_INDEX_MAX_BYTES = 10 * 1024
const BYTES_PER_TOKEN = 4

/** A job package holds this many notes by default (PACKAGE_LIMITS.memoryNotes). */
const PACKAGE_NOTE_SLOTS = 40
const kb = (n: number): string => `${(n / 1024).toFixed(1)} KB`

interface Part { rel: string; bytes: number }
interface Document { file: string; real: string; text: string }

const MAIN_INDEX = 'memory/MEMORY.md'
const INDEX_NAME = /^(?:memory|index|index-.+|.+-index)\.md$/i
const INDEX_HEADING = /^#{1,6}[ \t]+(?:index\b|.*\b(?:index|table of contents)\s*#*\s*$)/im

/** A file's text; null for what is not a file: opening a named pipe would wait for ever. */
const readPlain = async (file: string): Promise<string | null> =>
  (await stat(file).catch(() => null))?.isFile() ? readFile(file, 'utf8').catch(() => null) : null

async function readDocument(file: string): Promise<Document | null> {
  const real = await realpath(file).catch(() => null)
  if (!real || !(await stat(real).catch(() => null))?.isFile()) return null
  const text = await readFile(real, 'utf8').catch(() => null)
  return text === null ? null : { file, real, text }
}

function* markdownLines(text: string): Generator<{ line: string; n: number }> {
  let fence: string | undefined
  for (const [i, line] of text.split('\n').entries()) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
    if (marker) {
      if (!fence) fence = marker
      else if (marker.startsWith(fence) && line.trim() === marker) fence = undefined
      continue
    }
    if (!fence) yield { line, n: i + 1 }
  }
}

/** @path tokens outside code, with relative targets resolved by the caller. */
export function importsOf(text: string): string[] {
  const out: string[] = []
  for (const { line } of markdownLines(text)) {
    const prose = line.replace(/(`+).*?\1/g, '')
    for (const m of prose.matchAll(/(?:^|\s)@((?:~\/|\/)?[\w.-]+(?:\/[\w.-]+)*)(?=[\s,;:!?)]|$)/g)) {
      out.push(m[1]!.replace(/\.+$/, ''))
    }
  }
  return out.filter(Boolean)
}

function skillDescription(text: string): string | null {
  const frontmatter = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)?.[1]
  if (!frontmatter) return null
  try {
    const doc = Bun.YAML.parse(frontmatter) as { description?: unknown } | null
    return typeof doc?.description === 'string' ? doc.description : null
  } catch {
    return null
  }
}

/** Count each startup file once, and keep imported indexes for the index checks. */
export async function startLoad(o: CheckOpts, skills: BrainSkill[]): Promise<{ instruction: string; parts: Part[]; imported: Map<string, Document>; loaded: Set<string>; stale: boolean }> {
  const parts: Part[] = []
  const loaded = new Set<string>()
  const visited = new Set<string>()
  const imported = new Map<string, Document>()
  const claude = !o.harness || o.harness === 'claude-code' || o.harness === 'claude-agent-sdk'
  const preferred = claude ? 'CLAUDE.md' : 'AGENTS.md'
  const root = await readDocument(join(o.botDir, preferred))
    ?? (claude ? await readDocument(join(o.botDir, 'AGENTS.md')) : null)
  const rulesDir = join(o.botDir, '.claude', 'rules')
  const rules = (await readdir(rulesDir).catch(() => [])).filter(n => n.endsWith('.md')).sort()
  const userHome = o.userHome ?? homedir()

  // A generated AGENTS.md already holds CLAUDE.md and its imports: the harness loads that one file, so
  // count it once and walk the sources only to find the indexes (and their times).
  const generated = !claude && o.harness !== 'grok' && !!root && root.text.startsWith(GENERATED_HEADER)
  let sourceNewest = 0
  const add = async (doc: Document, isImport = false, count = true): Promise<void> => {
    if (!count) sourceNewest = Math.max(sourceNewest, (await stat(doc.real).catch(() => null))?.mtimeMs ?? 0)
    if (isImport) { loaded.add(doc.file); loaded.add(doc.real) }
    if (isImport && (INDEX_NAME.test(basename(doc.file)) || INDEX_NAME.test(basename(doc.real)) || INDEX_HEADING.test(doc.text))) {
      if (!imported.has(doc.real)) imported.set(doc.real, doc)
    }
    if (visited.has(doc.real)) return
    visited.add(doc.real)
    if (count) parts.push({ rel: relative(o.botDir, doc.file), bytes: Buffer.byteLength(doc.text) })
    for (const imp of importsOf(doc.text)) {
      const path = imp.startsWith('~/') ? join(userHome, imp.slice(2)) : resolve(dirname(doc.file), imp)
      const target = await readDocument(path)
      if (target) await add(target, true, count)
    }
  }
  let stale = false
  if (root && generated) {
    parts.push({ rel: relative(o.botDir, root.file), bytes: Buffer.byteLength(root.text) })
    visited.add(root.real)
    const source = await readDocument(join(o.botDir, 'CLAUDE.md'))
    if (source) await add(source, false, false)
    const mainIndex = await readDocument(join(o.botDir, MAIN_INDEX))
    if (mainIndex) await add(mainIndex, false, false)
    const built = (await stat(root.real).catch(() => null))?.mtimeMs ?? 0
    stale = sourceNewest > built
  } else if (root) await add(root)
  for (const rule of rules) {
    const doc = await readDocument(join(rulesDir, rule))
    if (doc) await add(doc)
  }
  for (const skill of skills) {
    if (visited.has(skill.real)) continue
    visited.add(skill.real)
    const description = skillDescription(skill.text)
    if (description) parts.push({ rel: join(skill.rel, 'SKILL.md') + ' description', bytes: Buffer.byteLength(description) })
  }
  return { instruction: root ? basename(root.file) : preferred, parts, imported, loaded, stale }
}

function loadFinding(instruction: string, parts: Part[]): Finding[] {
  const total = parts.reduce((n, p) => n + p.bytes, 0)
  if (total <= LOAD_WARN_BYTES) return []
  const top = [...parts].sort((a, b) => b.bytes - a.bytes).slice(0, 3).map(p => `${p.rel} (${kb(p.bytes)})`).join(', ')
  return [{
    check: 'load', where: instruction,
    text: `reads ${kb(total)} at the start of every session (~${Math.ceil(total / BYTES_PER_TOKEN)} tokens, over ${kb(LOAD_WARN_BYTES)}; aim for about ${kb(LOAD_TARGET_BYTES)}). The biggest contributors: ${top}.`,
    fix: 'Shorten the biggest contributors and replace large @imports with links to notes the agent can read on demand.',
  }]
}

const hasFrontmatter = (text: string): boolean => /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---/.test(text)

/** A frontmatter-carrying index-named file whose body links at least this many notes in memory/ is an index, not a fact. */
const INDEX_MIN_LINKS = 3

/** Files in memory/ named like a topic index but with frontmatter. `indexLike` are the ones whose body is mostly links to other memory notes. */
async function misnamedIndexes(o: CheckOpts): Promise<{ misnamed: Set<string>; indexLike: Set<string> }> {
  const dir = resolve(o.botDir, 'memory')
  const misnamed = new Set<string>()
  const indexLike = new Set<string>()
  for (const name of (await listMd(dir)).filter(n => TOPIC_INDEX.test(n))) {
    const text = await readPlain(join(dir, name)) ?? ''
    if (!hasFrontmatter(text)) continue
    misnamed.add(name)
    const body = text.replace(/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/, '')
    const notes = new Set<string>()
    for (const m of body.matchAll(MARKDOWN_LINK)) {
      const link = m[1]!
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(link) || !link.endsWith('.md')) continue
      const target = resolve(dir, link)
      if (dirname(target) === dir && basename(target) !== name) notes.add(target)
    }
    if (notes.size >= INDEX_MIN_LINKS) indexLike.add(name)
  }
  return { misnamed, indexLike }
}

function misnamedFinding(name: string, indexLike: boolean): Finding {
  if (indexLike) return {
    check: 'index', where: `memory/${name}`,
    text: `${name} is an index but has frontmatter, so its links are not followed.`,
    fix: `Remove the --- frontmatter block from memory/${name}.`,
  }
  return {
    check: 'index', where: `memory/${name}`,
    text: `${name} looks like a fact note (it has frontmatter) but is named like a topic index; rename it.`,
    fix: `Rename memory/${name} so it does not start with index- or end with -index, and update the links to it.`,
  }
}

async function listMd(dir: string): Promise<string[]> {
  return (await readdir(dir).catch(() => [] as string[])).filter(n => n.endsWith('.md') && n !== 'MEMORY.md').sort()
}

const MARKDOWN_LINK = /\[[^\]\n]*\]\(\s*<?([^)>\s#]+)>?(?:#[^)\s]*)?(?:[ \t]+(?:"[^"]*"|'[^']*'))?\s*\)/g
const AGENT_RELATIVE = /\b(?:relative to|from)\s+(?:the\s+)?agent(?:'s)?\s+(?:folder|root|directory)\b|\bagent(?: folder| root)?[ -]relative\b/i
const POINTER = /(?:→|⇒|⟶|->|=>|\b(?:see|read|open|look in|(?:points?|links?) to|pointer|path)(?:\s+|:\s*)|^\s*(?:(?:[-*+]|\d+\.)\s+)?)[ \t]*[`'"]?((?:~?\/|\.{1,2}\/)?(?:(?:[\w.-]+\/)+[\w-]+\.[A-Za-z]{1,5}|[\w.-]+\.md))(?=[\s`'"),;:!?#]|\.?\s*$)/gi

const WIKI_LINK = /\[\[([^\]|#\n]+)(?:[#|][^\]\n]*)?\]\]/g

// A topic index named anywhere in a line: bare, relative, or in backticks.
const INDEX_PATH = /(?<![\w./~-])(?:~?\/|\.{1,2}\/)?(?:[\w.-]+\/)*(?:index-[\w.-]+|[\w.-]+-index)\.md(?![\w-])/gi

function pointersIn(line: string): string[] {
  return [...line.replace(MARKDOWN_LINK, ' ').matchAll(POINTER)].map(m => m[1]!.replace(/\.+$/, ''))
}

/** `- [Title](file.md) — hook`, where file.md is a fact and not another index. */
function isFactPointer(line: string): boolean {
  const m = /^\s*[-*+]\s+\[[^\]]*\]\(\s*<?([^)>\s#]+)/.exec(line)
  return !!m && !TOPIC_INDEX.test(basename(m[1]!))
}

function pointerFindings(o: CheckOpts, doc: Document): Finding[] {
  const where = relative(o.botDir, doc.file)
  const findings: Finding[] = []
  for (const { line, n } of markdownLines(doc.text)) {
    if (AGENT_RELATIVE.test(line)) continue
    const paths = [...new Set(pointersIn(line).filter(path => !/^(?:\.{1,2}\/|~?\/)/.test(path)))]
    if (paths.length) findings.push({
      check: 'index', where,
      text: `line ${n} has ambiguous relative ${paths.length === 1 ? 'path' : 'paths'} ${paths.join(', ')}.`,
      fix: 'Name each path relative to the agent folder and say so, or use a Markdown link relative to this index.',
    })
  }
  return findings
}

function indexSizeFindings(o: CheckOpts, root: string, doc: Document, imported: boolean): Finding[] {
  const where = relative(o.botDir, doc.file)
  const bytes = Buffer.byteLength(doc.text)
  const lines = doc.text.replace(/\n$/, '').split(/\r?\n/)
  const out: Finding[] = []
  if (lines.length > INDEX_MAX_LINES || bytes > INDEX_MAX_BYTES) {
    const detail = imported ? ' It is @-imported, so all of it loads every session.' : ''
    out.push({
      check: 'index', where,
      text: `is ${lines.length} lines and ${kb(bytes)}, over the ${INDEX_MAX_LINES}-line or ${kb(INDEX_MAX_BYTES)} limit.${detail}`,
      fix: 'Move details into fact files and link to them from the appropriate topic index.',
    })
  }
  const fromRoot = relative(root, doc.real)
  const shared = imported && [doc.file, doc.real].some(p => basename(p).toUpperCase() === 'MEMORY.MD')
    && (fromRoot === '..' || fromRoot.startsWith('..' + sep) || isAbsolute(fromRoot))
  if (shared && bytes > SHARED_INDEX_MAX_BYTES) {
    const candidates = lines.flatMap((line, i) => /\b(?:superseded|retired)\b/i.test(line) || /\bOVER\b/.test(line) ? [`line ${i + 1}: ${line.trim()}`] : [])
    out.push({
      check: 'index', where,
      text: `shared index is ${kb(bytes)}, over ${kb(SHARED_INDEX_MAX_BYTES)}.${candidates.length ? ' Candidates to move out: ' + candidates.join(' | ') : ''}`,
      fix: 'Move old entries to a history note and keep only always-true rules in the shared index.',
    })
  }
  return out
}

async function indexAndFacts(o: CheckOpts, imported: Map<string, Document>, loaded: Set<string>): Promise<Finding[]> {
  const out: Finding[] = []
  const dir = resolve(o.botDir, 'memory')
  const main = await readDocument(join(o.botDir, MAIN_INDEX))
  const root = await realpath(o.botDir).catch(() => resolve(o.botDir))
  const names = await listMd(dir)
  const { misnamed, indexLike } = await misnamedIndexes(o)
  const isTopic = (path: string): boolean => TOPIC_INDEX.test(basename(path)) && !(misnamed.has(basename(path)) && !indexLike.has(basename(path)) && dirname(resolve(path)) === dir)
  const checked = new Set<string>()
  const check = (doc: Document, size: boolean) => {
    if (checked.has(doc.real) || doc.text.includes(MARKER)) return
    checked.add(doc.real)
    if (size || imported.has(doc.real)) out.push(...indexSizeFindings(o, root, doc, imported.has(doc.real)))
    out.push(...pointerFindings(o, doc))
  }
  if (main) check(main, true)
  for (const doc of imported.values()) check(doc, true)

  // Only topics reachable from the main index can establish that a fact is indexed.
  const linked = new Set<string>()
  const reached = new Set<string>()
  const dead = new Set<string>()
  // [[slug]] links: a note linked from an indexed note is found, and so is one it links to, each note once.
  const wikiTarget = async (doc: Document, slug: string): Promise<string> => {
    const name = `${slug.trim()}.md`
    for (const base of [dirname(doc.file), dir]) if (await stat(resolve(base, name)).catch(() => null)) return resolve(base, name)
    return resolve(dir, name)
  }
  const walked = new Set<string>()
  const followNote = async (target: string): Promise<void> => {
    linked.add(target)
    const note = await readDocument(target)
    if (!note || walked.has(note.real) || note.text.includes(MARKER)) return
    walked.add(note.real)
    for (const { line } of markdownLines(note.text)) {
      for (const m of line.matchAll(WIKI_LINK)) await followNote(await wikiTarget(note, m[1]!))
    }
  }
  const follow = async (doc: Document, isMain = false): Promise<void> => {
    if (reached.has(doc.real) || doc.text.includes(MARKER)) return
    reached.add(doc.real)
    check(doc, isMain)
    const targets = new Set<string>()
    const wiki = new Set<string>()
    for (const { line } of markdownLines(doc.text)) {
      for (const m of line.matchAll(MARKDOWN_LINK)) {
        const link = m[1]!
        if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(link)) continue
        const target = resolve(dirname(doc.file), link)
        targets.add(target)
        if (isMain && !(await stat(target).catch(() => null))) dead.add(link)
      }
      for (const m of line.matchAll(WIKI_LINK)) wiki.add(await wikiTarget(doc, m[1]!))
      const named = [...line.replace(MARKDOWN_LINK, ' ').matchAll(INDEX_PATH)].map(m => m[0])
      for (const path of new Set([...pointersIn(line), ...named].filter(isTopic))) {
        const agentBased = AGENT_RELATIVE.test(line) || path.replace(/^\.\//, '').startsWith('memory/')
        const target = path.startsWith('~/') ? join(o.userHome ?? homedir(), path.slice(2))
          : resolve(agentBased ? o.botDir : dirname(doc.file), path)
        targets.add(target)
      }
    }
    // An @file.md line loads that file at every start, so it is indexed (importsOf skips code and e-mail addresses).
    for (const imp of importsOf(doc.text)) {
      if (imp.toLowerCase().endsWith('.md')) targets.add(imp.startsWith('~/') ? join(o.userHome ?? homedir(), imp.slice(2)) : resolve(dirname(doc.file), imp))
    }
    for (const target of targets) {
      linked.add(target)
      if (!isTopic(target)) { if (target.toLowerCase().endsWith('.md')) await followNote(target); continue }
      const topic = await readDocument(target)
      if (topic) await follow(topic)
    }
    for (const target of wiki) await followNote(target)
  }
  if (main) await follow(main, true)
  // Notes the instruction file loads through its @imports are loaded too, whatever the index says.
  for (const path of loaded) if (path.toLowerCase().endsWith('.md')) await followNote(path)
  // An index with frontmatter counts as an index only when the main index reaches it; otherwise it is a misnamed fact.
  const fm = [...misnamed].sort()
  const asIndex = new Set(fm.filter(n => indexLike.has(n) && linked.has(join(dir, n))))
  for (const n of fm) out.push(misnamedFinding(n, asIndex.has(n)))
  for (const folder of [dir, o.botDir]) {
    const files = folder === dir ? names : await listMd(folder)
    for (const name of files.filter(n => TOPIC_INDEX.test(n) && !(folder === dir && misnamed.has(n) && !asIndex.has(n)))) {
      const topic = await readDocument(join(folder, name))
      if (topic) check(topic, false)
    }
  }
  if (!main || main.text.includes(MARKER)) return out
  const where = MAIN_INDEX
  const index = main.text
  const lines = index.split('\n')
  const long = lines.map((l, i) => ({ n: i + 1, len: l.length, l })).filter(l => l.len > INDEX_LINE_MAX_CHARS && isFactPointer(l.l)).sort((a, b) => b.len - a.len)
  if (long.length) {
    out.push({ check: 'index', where, text: `has ${long.length} line${long.length === 1 ? '' : 's'} over ${INDEX_LINE_MAX_CHARS} characters; the longest: ${long.slice(0, 3).map(l => `line ${l.n} (${l.len})`).join(', ')}.`, fix: `Move the detail of each long line into the note it links to, then leave one line of under 200 characters in ${where}.` })
  }
  if (dead.size) {
    const missing = [...dead]
    out.push({ check: 'index', where, text: `links to ${dead.size === 1 ? 'a note' : 'notes'} that ${dead.size === 1 ? 'does' : 'do'} not exist: ${missing.slice(0, 5).join(', ')}${dead.size > 5 ? `, and ${dead.size - 5} more` : ''}.`, fix: `Delete each of those lines from ${where}, or write the note.` })
  }
  const links = indexLinks(index)
  const retiredEarly = links.slice(0, PACKAGE_NOTE_SLOTS).filter(l => l.retired)
  if (links.length > PACKAGE_NOTE_SLOTS && retiredEarly.length) {
    out.push({ check: 'index', where, text: `links ${links.length} notes, and ${retiredEarly.length} of the first ${PACKAGE_NOTE_SLOTS} ${retiredEarly.length === 1 ? 'is' : 'are'} marked retired (${retiredEarly.slice(0, 3).map(l => l.slug).join(', ')}${retiredEarly.length > 3 ? ', ...' : ''}): retired notes take package slots.`, fix: `Move retired notes below the current ones, or into the history index, so the first ${PACKAGE_NOTE_SLOTS} are current.` })
  }
  for (const f of names.filter(n => !TOPIC_INDEX.test(n) || (misnamed.has(n) && !asIndex.has(n)))) {
    const text = await readPlain(join(dir, f))
    if (text === null || text.includes(MARKER)) continue
    if (!linked.has(join(dir, f))) out.push({ check: 'fact', where: `memory/${f}`, text: 'is not in the memory index, so it is never found.', fix: `Link to the fact from the appropriate topic index and link that index from ${where}. A [[slug]] link from a note that is already indexed is enough.` })
    if (!/^---\r?\n[\s\S]*?\r?\n---/.test(text) && !harnessWritten(f, text)) out.push({ check: 'fact', where: `memory/${f}`, text: 'has no frontmatter (name, description, metadata.type).', fix: `Put a --- block at the top of memory/${f} with name, description and metadata.type (user, feedback, project or reference).` })
  }
  return out
}

/** A talk file the harness writes itself (lib/talk): judged by the marker it carries, so a hand-written file of that name is not spared. */
function harnessWritten(name: string, text: string): boolean {
  return (name === 'talk-journal.md' && isJournalFile(text)) || (name === 'talk-told.md' && isToldFile(text)) || (name === 'talk-topics.md' && isTopicsFile(text))
}

const BOARD_FOLDER = /\bbacklog\/(?:tasks|drafts)\b/

/** Instructions (and their @imports) that name the board's folder: the agent should use the `seeyourai board` command. */
async function boardFolderFindings(o: CheckOpts): Promise<Finding[]> {
  const out: Finding[] = []
  const visited = new Set<string>()
  const userHome = o.userHome ?? homedir()
  const visit = async (doc: Document): Promise<void> => {
    if (visited.has(doc.real) || doc.text.includes(MARKER)) return
    visited.add(doc.real)
    const lines = [...markdownLines(doc.text)].filter(l => BOARD_FOLDER.test(l.line)).map(l => l.n)
    if (lines.length) {
      const where = relative(o.botDir, doc.file)
      out.push({ check: 'board', where, text: `names the board folder (line${lines.length === 1 ? '' : 's'} ${lines.slice(0, 5).join(', ')}) instead of the 'seeyourai board' command, so the agent edits card files by hand.`, fix: `In ${where}, tell the agent to use 'seeyourai board' (list, add, note, done) and not to touch backlog/tasks or backlog/drafts.` })
    }
    for (const imp of importsOf(doc.text)) {
      const target = await readDocument(imp.startsWith('~/') ? join(userHome, imp.slice(2)) : resolve(dirname(doc.file), imp))
      if (target) await visit(target)
    }
  }
  for (const name of ['CLAUDE.md', 'AGENTS.md']) {
    const doc = await readDocument(join(o.botDir, name))
    if (doc) await visit(doc)
  }
  return out
}

/** The memory findings for one agent: start-of-session load, index shape, index links, fact files. */
export async function memoryChecks(o: CheckOpts, skills?: BrainSkill[]): Promise<Finding[]> {
  const { instruction, parts, imported, loaded, stale } = await startLoad(o, skills ?? await brainSkills(o.botDir, o.home))
  const staleFinding: Finding[] = stale ? [{ check: 'load', where: instruction, text: `${instruction} is stale; it is rebuilt at the next launch.`, fix: 'Nothing to do: it is generated from CLAUDE.md and its imports, and the next launch rewrites it.' }] : []
  return [...loadFinding(instruction, parts), ...staleFinding, ...(await indexAndFacts(o, imported, loaded)), ...(await boardFolderFindings(o)), ...(await noteChecks(o, [...imported.keys()])), ...(await unpushedFinding(o))]
}

/** Commits made here that the remote does not have. Quiet when sync is off, there is no remote, or the remote cannot be reached. */
async function unpushedFinding(o: CheckOpts): Promise<Finding[]> {
  if (!o.gitSync || o.gitSync === 'off' || !(await isInsideWorkTree(o.botDir))) return []
  const n = await unpushedCommits(o.botDir)
  if (!n) return []
  return [{ check: 'unpushed', where: 'git', text: `${n} commit${n === 1 ? '' : 's'} made here ${n === 1 ? 'is' : 'are'} not pushed.`, fix: 'The next sync tick pushes them. To push now, run: git push origin HEAD (in this agent\'s folder).' }]
}
