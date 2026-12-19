// `agent brain-check`, three kinds of note that mislead an agent that reads them:
//  1. a [[link]] in a shared memory folder whose note lives in one agent's own memory (other agents cannot tell where
//     to look), and relative links between shared notes that no longer resolve;
//  2. a `seeyourai <command>` in the agent's own notes that the CLI does not have;
//  3. a note marked replaced that is still linked as current and still holds most of the old text.
// A false alarm is worse than a miss: an agent acts on every line, so when a case is unclear nothing is said. Read-only,
// never throws, each file read once, and no symlink is followed out of the repo. A locked-down agent's folder is never
// read here and neither its name nor its notes appear in a finding.

import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { expandTilde } from '../core/paths.ts'
import { botsDirOf, readDeclared } from './bot-roster.ts'
import { indexLinks } from './memory-index-links.ts'
import { isRestrictedBot } from './restricted.ts'
import { EXAMPLE_LINE, isHistory, type CheckOpts, type Finding } from './skill-checks.ts'
import { MARKER, TOPIC_INDEX } from './memory-checks.ts'

/** At most this many notes are read in one check. */
export const NOTE_READ_LIMIT = 2000
/** A replaced note with more than this many bytes after the marker's paragraph still holds the old text. */
export const REPLACED_MAX_BYTES = 2 * 1024
const MAX_FILE_BYTES = 512 * 1024
const MAX_FILES_SHOWN = 10
const MAX_NAMES_SHOWN = 5
const MAX_DEPTH = 4

const kb = (n: number): string => `${(n / 1024).toFixed(1)} KB`
const inside = (p: string, root: string): boolean => p === root || p.startsWith(root + sep)
const first = (names: readonly string[], n = MAX_NAMES_SHOWN): string => names.slice(0, n).join(', ') + (names.length > n ? `, and ${names.length - n} more` : '')

/** Reads each file once, and at most NOTE_READ_LIMIT of them. `full` goes false when the limit stopped a read. */
class Reader {
  private cache = new Map<string, string | null>()
  full = true
  /** `roots`: a file is read only when its real path is inside one of them, so no link leads out. */
  constructor(private roots: readonly string[]) {}
  async read(path: string): Promise<string | null> {
    const real = await realpath(path).catch(() => null)
    if (!real || !this.roots.some(r => inside(real, r))) return null
    if (this.cache.has(real)) return this.cache.get(real)!
    if (this.cache.size >= NOTE_READ_LIMIT) { this.full = false; return null }
    let text: string | null = null
    try {
      const st = await stat(real)
      if (st.isFile() && st.size <= MAX_FILE_BYTES) text = await readFile(real, 'utf8')
    } catch { text = null }
    this.cache.set(real, text)
    return text
  }
}

const FRONTMATTER = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/
const bodyOf = (text: string): string => text.replace(FRONTMATTER, '')
const frontName = (text: string): string | null => {
  const raw = FRONTMATTER.exec(text)?.[1]
  const m = raw ? /^name:[ \t]*(.+?)[ \t]*$/m.exec(raw) : null
  return m ? m[1]!.replace(/^(["'])(.*)\1$/, '$2').trim() || null : null
}
const markedPrivate = (text: string): boolean => /^private:[ \t]*true\b/m.test(FRONTMATTER.exec(text)?.[1] ?? '')

/** Lines outside code fences, with inline code taken out. */
function* proseLines(text: string): Generator<{ line: string; n: number }> {
  let fence: string | undefined
  for (const [i, raw] of text.split('\n').entries()) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(raw)?.[1]
    if (marker) {
      if (!fence) fence = marker
      else if (marker.startsWith(fence) && raw.trim() === marker) fence = undefined
      continue
    }
    if (!fence) yield { line: raw.replace(/(`+).*?\1/g, ''), n: i + 1 }
  }
}

// --- 1. links in a shared memory folder ---------------------------------------------------------------------------------

async function repoRootOf(dir: string): Promise<string | null> {
  for (let d = dir, i = 0; i < 32; i++, d = dirname(d)) {
    if (await lstat(join(d, '.git')).then(() => true, () => false)) return d
    if (dirname(d) === d) break
  }
  return null
}

/** The .md files under `dir`, at most `limit`. A symlink is followed only when it stays inside `dir`: one out of it could lead into a locked-down agent's notes. */
async function mdFilesUnder(dir: string, limit: number): Promise<string[]> {
  const out: string[] = []
  const seen = new Set<string>()
  const walk = async (d: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || out.length >= limit || seen.has(d)) return
    seen.add(d)
    for (const e of (await readdir(d, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name.startsWith('.')) continue
      let real = join(d, e.name)
      if (e.isSymbolicLink()) {
        real = (await realpath(real).catch(() => '')) || ''
        if (!real || !inside(real, dir)) continue
      }
      const st = await stat(real).catch(() => null)
      if (st?.isDirectory()) await walk(real, depth + 1)
      else if (st?.isFile() && e.name.toLowerCase().endsWith('.md') && out.length < limit) out.push(real)
    }
  }
  await walk(dir, 0)
  return out
}

interface Candidate { dir: string; memory: string }

/** Agents on this computer whose brain is in `repo` and which can be read: declared, readable, and not locked down. */
async function readableAgents(o: CheckOpts, repo: string): Promise<{ open: Candidate[]; closedDirs: string[] }> {
  const open: Candidate[] = []
  const closedDirs: string[] = []
  const declared = await readDeclared(botsDirOf(o.home), { sort: true, unreadable: 'skip' }).catch(() => null)
  const allDirs = new Map<string, boolean>() // real dir -> readable
  for (const d of declared ?? []) {
    const raw = d.env.BOT_DIR ? resolve(expandTilde(d.env.BOT_DIR)) : join(o.home, 'checkouts', d.name)
    const real = await realpath(raw).catch(() => null)
    if (!real) continue
    let locked = true // cannot tell = locked down
    try { locked = isRestrictedBot(d.env, d.env.BOT_CMD ?? '') } catch { locked = true }
    allDirs.set(real, (allDirs.get(real) ?? true) && !locked)
  }
  for (const [dir, readable] of allDirs) {
    if (!inside(dir, repo)) continue
    if (!readable) { closedDirs.push(dir); continue }
    const memory = await realpath(join(dir, 'memory')).catch(() => null)
    if (memory && inside(memory, dir)) open.push({ dir, memory })
  }
  return { open, closedDirs }
}

async function sharedFolderFindings(o: CheckOpts, importedReal: readonly string[], reader: Reader): Promise<Finding[]> {
  const root = await realpath(o.botDir).catch(() => resolve(o.botDir))
  const repo = await repoRootOf(root)
  if (!repo) return []
  const folders = new Set<string>()
  for (const real of importedReal) {
    const dir = dirname(real)
    if (!inside(real, root) && inside(dir, repo)) folders.add(dir)
  }
  if (!folders.size) return []
  const { open, closedDirs } = await readableAgents(o, repo)
  // A locked-down agent (or one that cannot be shown to be open) is told nothing about where other agents keep notes.
  if (!open.some(a => a.dir === root)) return []
  const out: Finding[] = []
  let missing: string[] = []
  const perFile: Finding[] = []

  for (const folder of [...folders].sort()) {
    // A shared folder inside a locked-down (or unreadable) agent's folder is not read, and is not a shared one.
    if (closedDirs.some(d => inside(folder, d))) continue
    const files = await mdFilesUnder(folder, NOTE_READ_LIMIT)
    const texts = new Map<string, string>()
    for (const f of files) { const t = await reader.read(f); if (t !== null) texts.set(f, t) }
    const here = new Set<string>()
    for (const [f, t] of texts) { here.add(basename(f).replace(/\.md$/i, '')); const n = frontName(t); if (n) here.add(n) }

    // Which readable agent notes carry each name that is looked for: read lazily, only when a link has no note here.
    let agentNames: Map<string, string[]> | null = null
    const lookup = async (name: string): Promise<string[] | null> => {
      if (!agentNames) {
        agentNames = new Map()
        for (const a of open) {
          if (inside(folder, a.dir)) continue
          for (const f of await mdFilesUnder(a.memory, NOTE_READ_LIMIT)) {
            const t = await reader.read(f)
            if (t === null || markedPrivate(t)) continue
            for (const n of new Set([basename(f).replace(/\.md$/i, ''), frontName(t) ?? ''])) {
              if (!n) continue
              const list = agentNames.get(n) ?? []
              if (!list.includes(f)) list.push(f)
              agentNames.set(n, list)
            }
          }
        }
      }
      return agentNames.get(name) ?? []
    }

    for (const [file, text] of [...texts].sort(([a], [b]) => a.localeCompare(b))) {
      if (text.includes(MARKER)) continue
      const suggest: string[] = []
      const dead: string[] = []
      const seenNames = new Set<string>()
      for (const { line } of proseLines(text)) {
        for (const m of line.matchAll(/\[\[([^\]|#\n]+)(?:[#|][^\]\n]*)?\]\]/g)) {
          const name = m[1]!.trim()
          if (!name || here.has(name) || seenNames.has(name)) continue
          seenNames.add(name)
          const found = await lookup(name)
          if (found === null || !reader.full) continue
          if (found.length === 1) {
            let target = relative(dirname(file), found[0]!)
            if (!target.startsWith('.')) target = './' + target
            suggest.push(`[[${name}]] is only in one agent's own memory (use [${name}](${target}))`)
          } else missing.push(name)
        }
        for (const m of line.matchAll(/\[[^\]\n]*\]\(\s*<?([^)>\s#]+)>?(?:#[^)\s]*)?(?:[ \t]+(?:"[^"]*"|'[^']*'))?\s*\)/g)) {
          const link = m[1]!
          if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|~)/i.test(link) || !/\.md$/i.test(link)) continue
          let target: string
          try { target = resolve(dirname(file), decodeURIComponent(link)) } catch { continue }
          if (closedDirs.some(d => inside(target, d))) continue // never looked into, nor named
          if (!(await stat(target).catch(() => null))) dead.push(link)
        }
      }
      if (!suggest.length && !dead.length) continue
      const parts: string[] = []
      if (suggest.length) parts.push(`has ${suggest.length === 1 ? 'a link' : 'links'} other agents cannot follow: ${first(suggest)}`)
      if (dead.length) parts.push(`${suggest.length ? 'and ' : 'has '}${dead.length === 1 ? 'a relative link' : 'relative links'} that point${dead.length === 1 ? 's' : ''} at no file: ${first(dead)}`)
      perFile.push({
        check: 'index', where: relative(root, file),
        text: parts.join('; ') + '.',
        fix: `${suggest.length ? 'Replace each [[name]] with the relative link shown. ' : ''}${dead.length ? 'Fix or remove each link that points at no file.' : ''}`.trim(),
      })
    }
  }
  out.push(...perFile.slice(0, MAX_FILES_SHOWN))
  if (perFile.length > MAX_FILES_SHOWN) out.push({ check: 'index', where: perFile[0]!.where.replace(/[^/]*$/, '') || '.', text: `and ${perFile.length - MAX_FILES_SHOWN} more shared notes have links other agents cannot follow.`, fix: 'Fix the ones listed above first, then run brain-check again.' })
  missing = [...new Set(missing)]
  if (missing.length && reader.full) {
    out.push({
      check: 'index', where: relative(root, [...folders].sort()[0]!) || '.',
      text: `${missing.length} [[link]]${missing.length === 1 ? ' has' : 's have'} no note by that name in the shared folder or any one agent's memory (the first ${Math.min(5, missing.length)}: ${first(missing)}).`,
      fix: 'Write the note, or take the [[link]] out. If the note is not written yet on purpose, nothing to do.',
    })
  }
  return out
}

// --- 2. commands that no longer exist -----------------------------------------------------------------------------------

const COMMAND = /^seeyourai[ \t]+([a-z][a-z0-9-]*)(?:[ \t]+([a-z][a-z0-9-]*))?(?=[ \t]|$|[;|&)])/
const TELLS = /(?:\brun:? |\buse |\btry:? |\bwith |^\$ )(seeyourai[ \t]+[a-z][a-z0-9-]*(?:[ \t]+[a-z][a-z0-9-]*)?)(?=[ \t]|$|[;|&).,])/gi
const SKIPPED_NOTE = /^[\s>#*_[(-]*(?:SUPERSEDED|RESCOPED|REPLACED BY|CLOSED|HISTORY|HISTORICAL|RETIRED)\b/i

/** Is the note marked superseded, closed or history (in its front matter, its file name or its first lines)? */
function isSkippedNote(file: string, text: string): boolean {
  if (/^history\b|[-_]history\b/i.test(basename(file))) return true
  const fm = FRONTMATTER.exec(text)?.[1] ?? ''
  if (/^(?:status|type|state):[ \t]*["']?(?:superseded|closed|history|historical|retired|replaced)/im.test(fm)) return true
  if (/^\s*type:[ \t]*["']?history/im.test(fm)) return true
  return bodyOf(text).split('\n').slice(0, 10).some(l => SKIPPED_NOTE.test(l))
}

interface Span { text: string; n: number; line: string; at: number }

/**
 * The places a command is an instruction: code fences and "How to apply" paragraphs (their inline code too, when `inline`).
 * Inline code anywhere else in a note is mostly a plan, a quote or an idea: not judged.
 */
function* commandSpans(text: string, inline: boolean): Generator<Span> {
  let fence: string | undefined
  let apply = false
  for (const [i, raw] of text.split('\n').entries()) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(raw)?.[1]
    if (marker) {
      if (!fence) fence = marker
      else if (marker.startsWith(fence) && raw.trim() === marker) fence = undefined
      continue
    }
    if (fence) { yield { text: raw.trim().replace(/^[$>][ \t]+/, ''), n: i + 1, line: raw, at: 0 }; continue }
    if (!raw.trim()) { apply = false; continue }
    if (/^[\s>#*_-]*How to apply\b/i.test(raw)) apply = true
    if (inline && apply) for (const m of raw.matchAll(/(`+)(.+?)\1/g)) yield { text: m[2]!.trim().replace(/^[$>][ \t]+/, ''), n: i + 1, line: raw, at: m.index! }
    if (apply) for (const m of raw.replace(/(`+).*?\1/g, s => ' '.repeat(s.length)).matchAll(TELLS)) yield { text: m[1]!.replace(/\s+/g, ' ').toLowerCase(), n: i + 1, line: raw, at: m.index! }
  }
}

/** Spans naming a command the CLI lacks, with their line. Only agent and bot have a real verb table. */
function deadCommands(text: string, o: CheckOpts, inline: boolean): string[] {
  const dead = new Set<string>()
  for (const s of commandSpans(text, inline)) {
    if (EXAMPLE_LINE.test(s.line) || isHistory(s.line, s.at)) continue
    const m = COMMAND.exec(s.text.replace(/\s+/g, ' '))
    if (!m) continue
    let bad = false
    try {
      const [noun, verb] = [m[1]!, m[2] ?? null]
      if (!o.knows(noun, null)) bad = true
      else if (verb && (noun === 'agent' || noun === 'bot') && !o.knows(noun, verb) && !o.knows(verb, null)) bad = true
    } catch { bad = false }
    if (bad) dead.add(`'seeyourai ${m[1]}${m[2] && (m[1] === 'agent' || m[1] === 'bot') ? ' ' + m[2] : ''}' [line ${s.n}]`)
  }
  return [...dead]
}

// --- 3. replaced notes that still hold the old text ---------------------------------------------------------------------

const REPLACED_MARKER = /^[\s>#*_[(]*(?:Status:\s*)?[*_]*(?:SUPERSEDED|RESCOPED|REPLACED BY)\b/

/** Bytes after the marker's paragraph, when the first 10 lines after the front matter carry a marker; else null. */
function replacedRemainder(text: string): number | null {
  const lines = bodyOf(text).split('\n')
  const at = lines.slice(0, 10).findIndex(l => REPLACED_MARKER.test(l))
  if (at < 0) return null
  let end = at + 1
  while (end < lines.length && lines[end]!.trim()) end++
  return Buffer.byteLength(lines.slice(end).join('\n').trim())
}

async function replacedFindings(o: CheckOpts, reader: Reader): Promise<Finding[]> {
  const dir = resolve(o.botDir, 'memory')
  const names = (await readdir(dir).catch(() => [] as string[])).filter(n => n.endsWith('.md')).sort()
  const current = new Set<string>()
  const retired = new Set<string>()
  const indexes = ['MEMORY.md', ...names.filter(n => TOPIC_INDEX.test(n) && !/history/i.test(n))]
  for (const n of indexes) {
    const text = await reader.read(join(dir, n))
    if (text === null || (n !== 'MEMORY.md' && FRONTMATTER.test(text)) || text.includes(MARKER)) continue
    for (const l of indexLinks(text)) (l.retired ? retired : current).add(l.slug)
  }
  const out: Finding[] = []
  for (const n of names) {
    const slug = n.replace(/\.md$/, '')
    if (!current.has(slug) || retired.has(slug) || n === 'MEMORY.md' || TOPIC_INDEX.test(n)) continue
    const text = await reader.read(join(dir, n))
    if (text === null || text.includes(MARKER)) continue
    const rest = replacedRemainder(text)
    if (rest === null || rest <= REPLACED_MAX_BYTES) continue
    out.push({
      check: 'fact', where: `memory/${n}`,
      text: `is marked replaced but still holds ${kb(rest)} of the old text; an agent can pick up either half.`,
      fix: `Keep what is still worth knowing (in the note that replaced it, or a few lines here) and cut the rest from memory/${n}; git keeps the old text.`,
    })
  }
  return out
}

// --- the entry point ----------------------------------------------------------------------------------------------------

/** The note findings for one agent. `importedIndexes` are the real paths of the indexes its instructions @-import. */
export async function noteChecks(o: CheckOpts, importedIndexes: readonly string[]): Promise<Finding[]> {
  const root = await realpath(o.botDir).catch(() => resolve(o.botDir))
  const reader = new Reader([root, ...(await repoRootOf(root).then(r => (r ? [r] : []), () => []))])
  const out: Finding[] = []
  const guard = async (f: () => Promise<Finding[]>): Promise<void> => { try { out.push(...await f()) } catch { /* a check that cannot run says nothing */ } }
  await guard(() => sharedFolderFindings(o, importedIndexes, reader))
  await guard(async () => {
    const found: Finding[] = []
    const add = async (where: string, file: string, inline: boolean): Promise<void> => {
      const text = await reader.read(file)
      if (text === null || text.includes(MARKER) || (inline && isSkippedNote(file, text))) return
      const dead = deadCommands(text, o, inline)
      if (dead.length) found.push({ check: 'dead-ref', where, text: `names ${dead.length === 1 ? 'a command' : 'commands'} the seeyourai CLI does not have: ${first(dead)}.`, fix: `Use the command that exists (seeyourai --help all lists them), or cut the line from ${where}.` })
    }
    // Instruction files: inline code is already judged by the dead-reference check, so only fences and "How to apply" here.
    for (const f of ['CLAUDE.md', 'AGENTS.md']) await add(f, join(o.botDir, f), false)
    const dir = join(o.botDir, 'memory')
    for (const n of (await readdir(dir).catch(() => [] as string[])).filter(n => n.endsWith('.md')).sort()) await add(`memory/${n}`, join(dir, n), true)
    return found
  })
  await guard(() => replacedFindings(o, reader))
  return out
}
