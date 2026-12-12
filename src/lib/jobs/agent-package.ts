// The AGENT PACKAGE: what a job is given of the agent that asked for it, as one .tar.gz.
//
//   manifest.json   agent, job, card, created, expires, and every file with its size and SHA-256
//   AGENTS.md       the agent's instructions, its imports written in (only files inside its own folder)
//   skills/<name>/  the agent's own skills
//   memory/         only the notes chosen below, and a MEMORY.md listing only those (never the
//                   agent's whole index: a job gets what it needs, the rest it gets by asking)
//   card.md         the card: title, description, acceptance, the last 10 notes, links
//
// The harness chooses what goes in, by rules, never a model:
//   1. a note whose front matter says `package: always`
//   2. a note the card links with [[slug]]
//   3. a note named when the job is made (`--memory slug,slug`; `shared:slug` for the shared tier)
// Never in: a restart handoff, a note marked `private: true`, anything outside the agent's folder
// (the shared tier only when named), a link. Over a cap, or a file that looks like a secret: no
// package, and the job does not start; the error names the part or file, never the secret.
//
// Unpacking (unpackPackage) is as strict as building: a hash, a name list and sizes that must all
// agree, and only the files above, written new, never over anything and never through a link.
//
// The job never gets these files in its own (writable) folder. They are unpacked into a READ-ONLY
// sibling folder outside it (files 0400, folders 0500), and Claude Code is given the instructions
// with --append-system-prompt-file, so nothing in the job's folder is read as settings, hooks,
// agents or instructions (the job's own writes cannot change how it is loaded). Skills are listed
// by name and description in that prompt, with the path of each; the job Reads the body when it
// needs one. They are written instructions, not Claude Code skills: a `!cmd` in one does not run
// by itself. A package is good for 3 hours (PACKAGE_TTL_MS) from the moment it is built.

import { createHash } from 'node:crypto'
import { chmod, lstat, mkdir, open, readdir, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { computerLabel } from './run-record.ts'
import { secretKinds } from '../core/mask-secrets.ts'
import { frontmatter } from '../bot/inspect.ts'
import type { BoardTask } from '../bot/board-model.ts'
import type { JobPackage } from './run-record.ts'
import { badPackagePath, readTarGz, writeTarGz, type TarFile } from './package-tar.ts'

export const PACKAGE_LIMITS = {
  /** All files together, bytes. */
  totalBytes: 1024 * 1024,
  /** The memory part: bytes, or notes, whichever is reached first. */
  memoryBytes: 200 * 1024,
  memoryNotes: 40,
  /** A note over memoryBytes goes in cut to about this much (at a line break), with a marker line. */
  noteHeadBytes: 24 * 1024,
  /** The newest notes of the card that go in. */
  cardNotes: 10,
  files: 400,
  /** One imported file, bytes. */
  importBytes: 256 * 1024,
} as const

/** How long a package may be unpacked after it was made. */
export const PACKAGE_TTL_MS = 3 * 60 * 60 * 1000

export class PackageError extends Error {}

export interface PackageAgent {
  id: string
  name: string
  /** The agent's own folder. */
  dir: string
}

export interface ManifestFile { path: string; bytes: number; sha256: string }

export interface PackageManifest {
  format: 1
  agent: { id: string; name: string }
  job: string
  card: string | null
  created: string
  expires: string
  files: ManifestFile[]
  /** Notes that were too big and went in cut: the file, the size they were and the size that went in. The rest stays on the primary. */
  cut?: { path: string; originalBytes: number; keptBytes: number }[]
}

/** What the job record keeps once the package is deleted. */
export type PackageRecord = JobPackage

export interface BuiltPackage {
  gz: Buffer
  record: PackageRecord
  manifest: PackageManifest
  /** Each file with its part, for showing what would be sent. */
  parts: { path: string; part: PackagePart; bytes: number }[]
  /** What was left out or cut (a file over the single-file limit), one line each; the package is still good. */
  warnings: string[]
}

export type PackagePart = 'manifest' | 'instructions' | 'skills' | 'memory' | 'card'

export const sha256 = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex')

const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const SKILL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const kb = (n: number) => (n < 1024 ? `${n} bytes` : `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`)

/** Whether a note may never go in, whatever asked for it. */
function barred(slug: string, fm: Record<string, string>): string | null {
  if (/^restart-handoff/i.test(slug)) return 'a restart handoff is never sent'
  if (/^(true|yes|1)$/i.test((fm.private ?? '').trim())) return 'it is marked private: true'
  return null
}

async function readPlain(path: string, max: number, what: string): Promise<Buffer | null> {
  const st = await lstat(path).catch(() => null)
  if (!st) return null
  if (st.isSymbolicLink()) throw new PackageError(`${what} is a link; links are never packaged`)
  if (!st.isFile()) return null
  if (st.size > max) throw new PackageError(`${what} is ${kb(st.size)}, over the ${kb(max)} a single file may be`)
  return readFile(path)
}

const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep)

/** The agent's instructions with `@file` lines (on a line of their own) replaced by the file, when it is inside the agent's folder. */
async function flatten(text: string, fromDir: string, root: string, depth: number, seen: Set<string>): Promise<string> {
  const lines = text.split('\n')
  const out: string[] = []
  let inFence = false
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence
    const m = inFence ? null : /^\s*@(\S+)\s*$/.exec(line)
    if (!m) { out.push(line); continue }
    const target = resolve(fromDir, m[1]!)
    const real = await realpath(target).catch(() => null)
    const left = (why: string) => out.push(`(an import was left out: ${why})`)
    if (!real || !inside(real, root)) { left('it is not a file inside the agent\'s own folder'); continue }
    // The agent's memory goes in by the memory rules below, not through an import of its whole index.
    if (inside(real, join(root, 'memory'))) { left('the agent\'s memory is sent by its own rules, note by note'); continue }
    if (depth >= 5 || seen.has(real)) { left('it repeats or goes too deep'); continue }
    const body = await readPlain(real, PACKAGE_LIMITS.importBytes, 'an imported file')
    if (body === null) { left('it is not a file'); continue }
    seen.add(real)
    out.push(await flatten(body.toString('utf8'), dirname(real), root, depth + 1, seen))
    seen.delete(real)
  }
  return out.join('\n')
}

/** CLAUDE.md may be a link to AGENTS.md (or the other way round) in the same folder; any other link is refused. */
async function readInstructionFile(root: string, name: string): Promise<Buffer | null> {
  const path = join(root, name)
  const st = await lstat(path).catch(() => null)
  if (st?.isSymbolicLink()) {
    const real = await realpath(path).catch(() => null)
    const sameFolder = real !== null && dirname(real) === root && ['AGENTS.md', 'CLAUDE.md'].includes(basename(real))
    if (!real || !sameFolder || (await lstat(real)).isSymbolicLink()) throw new PackageError(`${name} is a link to somewhere other than AGENTS.md/CLAUDE.md in the agent's own folder; links are never packaged`)
    return readPlain(real, PACKAGE_LIMITS.importBytes, name)
  }
  return readPlain(path, PACKAGE_LIMITS.importBytes, name)
}

/** An `@path` anywhere in the text (not an email address or a name) made inert: nothing reading it can take it as an import. */
export function neutraliseImports(text: string): string {
  return text.replace(/(^|[\s(\[{"'`])@(?=[~/.\w-]*[/~])/gm, '$1@\u200b')
}

/** Where the job runs and for whom: the first words of its instructions, with the real names. */
export function jobHeader(agent: string, o: { worker?: string; primary?: string; now: number }): string {
  const local = !o.worker || computerLabel(o.worker) === 'this computer'
  const primary = o.primary?.trim()
  const where = local ? 'on this computer' : `on ${o.worker}`
  const home = local ? '' : primary ? ` on ${primary}` : ''
  return [
    `> You are a short-lived copy of ${agent}, running a one-off job ${where} for ${agent}${home}. Your files here are a read-only snapshot taken ${new Date(o.now).toISOString()}.`,
    `> If you need anything the snapshot does not have (a fact, a decision, more context), use the \`ask\` tool. Your question goes to ${agent} itself, which answers from its full memory.`,
    `> This package holds only the notes chosen for this job. If you need something else the agent knows, use ask: the agent decides what to share.`,
    `> Use \`propose\` to suggest memory changes; ${agent} decides what to keep. Finish with \`done\`.`,
  ].join('\n')
}

async function instructionsOf(agent: PackageAgent, root: string): Promise<string> {
  // The one Claude Code reads: CLAUDE.md, else AGENTS.md.
  for (const name of ['CLAUDE.md', 'AGENTS.md']) {
    const body = await readInstructionFile(root, name)
    if (body !== null) return neutraliseImports(await flatten(body.toString('utf8'), root, root, 0, new Set([join(root, name)])))
  }
  return `# ${agent.name}\n`
}

async function walk(dir: string, rel: string, out: TarFile[], depth: number, warnings: string[]): Promise<void> {
  if (depth > 6) throw new PackageError(`skills/${rel} goes too deep`)
  for (const name of (await readdir(dir)).sort()) {
    const p = join(dir, name)
    const r = `${rel}/${name}`
    const st = await lstat(p)
    if (st.isSymbolicLink()) throw new PackageError(`skills/${r} is a link; links are never packaged`)
    if (st.isDirectory()) { await walk(p, r, out, depth + 1, warnings); continue }
    if (!st.isFile()) throw new PackageError(`skills/${r} is not a plain file`)
    if (st.size > PACKAGE_LIMITS.importBytes) { warnings.push(`skills/${r} was left out: ${kb(st.size)}, over the ${kb(PACKAGE_LIMITS.importBytes)} a single file may be`); continue }
    out.push({ path: `skills/${r}`, data: await readFile(p) })
  }
}

/** The agent's OWN skills: real folders, not the links to the harness's or the library's. */
async function skillsOf(root: string, warnings: string[]): Promise<TarFile[]> {
  const dir = await realpath(join(root, '.claude', 'skills')).catch(() => null)
  if (!dir || !inside(dir, root)) return []
  const out: TarFile[] = []
  for (const name of (await readdir(dir)).sort()) {
    if (!SKILL_RE.test(name)) continue
    const st = await lstat(join(dir, name))
    if (st.isSymbolicLink() || !st.isDirectory()) continue
    await walk(join(dir, name), name, out, 0, warnings)
  }
  return out
}

/** `big` is set (the original size) for a note over the single-file limit: `text` is then only its head plus a marker line. */
interface Note { slug: string; text: string; fm: Record<string, string>; big?: number; kept?: number }

async function readNote(dir: string, slug: string): Promise<Note | null> {
  const path = join(dir, `${slug}.md`)
  const st = await lstat(path).catch(() => null)
  if (st?.isFile() && !st.isSymbolicLink() && st.size > PACKAGE_LIMITS.memoryBytes) {
    // Only the head is read; the rest of the note stays where it is.
    const fh = await open(path, 'r')
    try {
      const buf = Buffer.alloc(PACKAGE_LIMITS.noteHeadBytes)
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
      let head = buf.subarray(0, bytesRead)
      const nl = head.lastIndexOf(0x0a)
      if (nl > 0) head = head.subarray(0, nl + 1)
      const text = `${head.toString('utf8').trimEnd()}\n\n[cut here: this note is ${kb(st.size)}, over the ${kb(PACKAGE_LIMITS.memoryBytes)} limit, so only the first ${kb(head.length)} is included; the rest stays on the primary]\n`
      return { slug, text, fm: frontmatter(head.toString('utf8')), big: st.size, kept: head.length }
    } finally { await fh.close() }
  }
  const body = await readPlain(path, PACKAGE_LIMITS.memoryBytes, `memory note '${slug}'`)
  if (body === null) return null
  const text = body.toString('utf8')
  return { slug, text, fm: frontmatter(text) }
}

async function memoryDir(root: string): Promise<string | null> {
  const d = await realpath(join(root, 'memory')).catch(() => null)
  return d && inside(d, root) ? d : null
}

/** The slugs a card links, as `[[slug]]`. */
export function linkedSlugs(card: Pick<BoardTask, 'title' | 'description' | 'notes' | 'comments' | 'acceptance'> | undefined): string[] {
  if (!card) return []
  const text = [card.title, card.description, card.notes, ...(card.acceptance ?? []).map(a => a.text), ...card.comments.map(c => c.body)].join('\n')
  const out = new Set<string>()
  for (const m of text.matchAll(/\[\[([A-Za-z0-9][A-Za-z0-9._-]{0,127})\]\]/g)) out.add(m[1]!)
  return [...out]
}

/** `a,b` or `a b` as a list of names, each once; a name that is not a plain note name (optionally `shared:`) is refused. */
export function parseMemoryList(raw: string): string[] {
  const names = [...new Set(raw.split(/[\s,]+/).filter(Boolean))]
  for (const n of names) if (/^(shared:)?MEMORY$/i.test(n)) throw new PackageError(`'${n}' is the index of the agent's notes, not a note; name the notes you want`)
  for (const n of names) if (!SLUG_RE.test(n.replace(/^shared:/, ''))) throw new PackageError(`'${n.slice(0, 60)}' is not a memory note name (letters, digits, dots, dashes; shared:name for the shared tier)`)
  return names
}

function cardText(card: BoardTask): string {
  const parts = [`# ${card.id}: ${card.title}`]
  if (card.description.trim()) parts.push(card.description.trim())
  if (card.acceptance?.length) parts.push(`## Acceptance\n${card.acceptance.map(a => `- [${a.checked ? 'x' : ' '}] ${a.text}`).join('\n')}`)
  const notes = card.comments.slice(-PACKAGE_LIMITS.cardNotes)
  if (notes.length) parts.push(`## Latest notes\n${notes.map(c => `### ${c.author}, ${c.created}\n${c.body.trim()}`).join('\n\n')}`)
  if (card.links?.length) parts.push(`## Links\n${card.links.map(l => `- ${l.label ? `${l.label}: ` : ''}${l.url}`).join('\n')}`)
  return `${parts.join('\n\n')}\n`
}

/**
 * Build the package for `agent`, for the job `o.jobId`: its instructions and skills, the card (if
 * any) and the notes the rules above pick (plus `memorySlugs`, named by whoever made the job).
 * Throws PackageError, which says which part is too big or which file looks like a secret.
 */
export async function buildAgentPackage(
  agent: PackageAgent,
  card: BoardTask | undefined,
  memorySlugs: readonly string[],
  o: { jobId: string; now: number; sharedMemoryDir?: string | null; worker?: string; primary?: string },
): Promise<BuiltPackage> {
  const root = await realpath(agent.dir).catch(() => { throw new PackageError(`the agent folder of ${agent.name} is not there`) })
  const files: { path: string; part: PackagePart; data: Buffer }[] = []
  const add = (path: string, part: PackagePart, text: string | Buffer) => files.push({ path, part, data: Buffer.isBuffer(text) ? text : Buffer.from(text, 'utf8') })

  add('AGENTS.md', 'instructions', `${jobHeader(agent.name, o)}\n\n${(await instructionsOf(agent, root)).trimEnd()}\n`)
  const warnings: string[] = []
  for (const f of await skillsOf(root, warnings)) add(f.path, 'skills', f.data)
  if (card) add('card.md', 'card', cardText(card))

  // Memory: named notes first (they must exist and be allowed), then `package: always`, then the card's links.
  const own = await memoryDir(root)
  const picked = new Map<string, Note>()
  for (const n of memorySlugs) {
    const shared = n.startsWith('shared:')
    const slug = shared ? n.slice(7) : n
    const dir = shared ? (o.sharedMemoryDir ? await realpath(o.sharedMemoryDir).catch(() => null) : null) : own
    const note = dir ? await readNote(dir, slug) : null
    if (!note) throw new PackageError(`memory note '${n}' is not there${shared && !dir ? ' (this computer has no shared tier)' : ''}`)
    const why = barred(slug, note.fm)
    if (why) throw new PackageError(`memory note '${n}' cannot go in: ${why}`)
    picked.set(shared ? n : slug, note)
  }
  if (own) {
    const wanted = new Set(linkedSlugs(card))
    for (const f of (await readdir(own)).sort()) {
      const m = /^(.+)\.md$/.exec(f)
      const slug = m?.[1]
      if (!slug || slug === 'MEMORY' || !SLUG_RE.test(slug) || picked.has(slug)) continue
      const st = await lstat(join(own, f)).catch(() => null)
      if (!st?.isFile()) continue
      const note = await readNote(own, slug)
      if (!note || barred(slug, note.fm)) continue
      if (/^always$/i.test((note.fm.package ?? '').trim()) || wanted.has(slug)) picked.set(slug, note)
    }
  }
  const notes = [...picked.entries()].sort(([a], [b]) => a.localeCompare(b))
  const bigNote = (n: Note) => `(cut: only the first ${kb(n.kept!)} of ${kb(n.big!)} is included; the rest stays on the primary)`
  for (const [key, n] of notes) if (n.big) warnings.push(`memory note '${key}' was cut: ${kb(n.big)}, over the ${kb(PACKAGE_LIMITS.memoryBytes)} a single note may be; the first ${kb(n.kept!)} went in`)
  if (notes.length > PACKAGE_LIMITS.memoryNotes) throw new PackageError(`the memory part has ${notes.length} notes, over the ${PACKAGE_LIMITS.memoryNotes} allowed (${notes.map(([s]) => s).join(', ').slice(0, 200)})`)
  if (notes.length) {
    const index = ['# Notes for this job', '', ...notes.map(([key, n]) => `- [${n.fm.name || n.slug}](${key.replace(/^shared:/, 'shared-')}.md)${n.big ? ` — ${bigNote(n)}` : n.fm.description ? ` — ${n.fm.description}` : ''}`)].join('\n') + '\n'
    for (const [key, n] of notes) add(`memory/${key.replace(/^shared:/, 'shared-')}.md`, 'memory', n.text)
    add('memory/MEMORY.md', 'memory', index)
  }

  // Caps, naming the part.
  const sum = (part: PackagePart) => files.filter(f => f.part === part).reduce((a, f) => a + f.data.length, 0)
  if (sum('memory') > PACKAGE_LIMITS.memoryBytes) throw new PackageError(`the memory part is ${kb(sum('memory'))}, over the ${kb(PACKAGE_LIMITS.memoryBytes)} allowed (${notes.map(([s]) => s).join(', ').slice(0, 200)})`)
  const total = files.reduce((a, f) => a + f.data.length, 0)
  if (total > PACKAGE_LIMITS.totalBytes || files.length + 1 > PACKAGE_LIMITS.files) {
    const parts = (['instructions', 'skills', 'memory', 'card'] as const).map(p => ({ p, n: sum(p) })).sort((a, b) => b.n - a.n)
    throw new PackageError(`the package is ${kb(total)} in ${files.length + 1} files, over the ${kb(PACKAGE_LIMITS.totalBytes)} / ${PACKAGE_LIMITS.files} files allowed; the biggest part is ${parts[0]!.p} (${kb(parts[0]!.n)}); biggest files: ${[...files].sort((a, b) => b.data.length - a.data.length).slice(0, 3).map(f => `${f.path} ${kb(f.data.length)}`).join(', ')}`)
  }

  // A secret stops the job: no silent drop, and the value is never printed.
  for (const f of files) {
    const kinds = secretKinds(f.data.toString('utf8'))
    if (kinds.length) throw new PackageError(`${f.path} holds something that looks like a secret (${kinds.join(', ')}), so the job was not started. Take it out of that file; the value is not shown here.`)
  }

  const cutNotes = notes.filter(([, n]) => n.big).map(([key, n]) => ({ path: `memory/${key.replace(/^shared:/, 'shared-')}.md`, originalBytes: n.big!, keptBytes: n.kept! }))
  const manifest: PackageManifest = {
    format: 1,
    agent: { id: agent.id, name: agent.name },
    job: o.jobId,
    card: card?.id ?? null,
    created: new Date(o.now).toISOString(),
    expires: new Date(o.now + PACKAGE_TTL_MS).toISOString(),
    files: files.map(f => ({ path: f.path, bytes: f.data.length, sha256: sha256(f.data) })),
    ...(cutNotes.length ? { cut: cutNotes } : {}),
  }
  const manifestData = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`)
  const all: TarFile[] = [{ path: 'manifest.json', data: manifestData }, ...files.map(f => ({ path: f.path, data: f.data }))]
  const gz = writeTarGz(all)
  return {
    gz,
    manifest,
    record: { sha256: sha256(gz), files: all.length, bytes: total + manifestData.length },
    parts: [{ path: 'manifest.json', part: 'manifest', bytes: manifestData.length }, ...files.map(f => ({ path: f.path, part: f.part, bytes: f.data.length }))],
    warnings,
  }
}

/** What would be sent, one line each, for `job package`. */
export function describePackage(b: BuiltPackage): string {
  const rows = b.parts.map(p => `  ${p.path}  ${kb(p.bytes)}`)
  const warn = b.warnings.map(w => `Warning: ${w}`)
  return `${rows.join('\n')}\n${warn.length ? `${warn.join('\n')}\n` : ''}Package: ${packageWords(b.record)}\n`
}

/** "7 files, 12 KB, 3fa9c1d2e4b5" */
export function packageWords(r: PackageRecord): string {
  return `${r.files} file${r.files === 1 ? '' : 's'}, ${kb(r.bytes)}, ${r.sha256.slice(0, 12)}`
}

// ---------------------------------------------------------------- unpacking

const TOP = new Set(['manifest.json', 'AGENTS.md', 'card.md'])

function allowedPath(p: string): boolean {
  if (TOP.has(p)) return true
  const [top, name, ...rest] = p.split('/')
  if (top === 'memory') return rest.length === 0 && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.md$/.test(name ?? '')
  if (top === 'skills') return SKILL_RE.test(name ?? '') && rest.length > 0
  return false
}

/** Make `rel` under `dest` one folder at a time, never stepping through a link (mkdir -p would follow one first). */
async function ensureDir(dest: string, rel: string, forFile: string): Promise<void> {
  let at = dest
  for (const seg of rel.split('/').filter(s => s && s !== '.')) {
    at = join(at, seg)
    const st = await lstat(at).catch(() => null)
    if (st === null) await mkdir(at, { mode: 0o700 })
    else if (st.isSymbolicLink() || !st.isDirectory()) throw new PackageError(`refused: ${forFile} would land outside the job folder (${seg} is not a plain folder)`)
  }
}

/** The first lines of a skill's front matter, for the list the job is given. */
function skillLine(dest: string, name: string, skillMd: Buffer | undefined): string {
  const fm = skillMd ? frontmatter(skillMd.toString('utf8')) : {}
  const desc = (fm.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 240)
  return `- ${name}${desc ? `: ${desc}` : ''} (read ${join(dest, 'skills', name, 'SKILL.md')} before using it)`
}

/** The text handed to Claude Code as extra system prompt: the agent's instructions, then where the rest of the package is. */
export function composeSystemPrompt(entries: readonly TarFile[], dest: string): string {
  const get = (p: string) => entries.find(e => e.path === p)?.data
  const out = [(get('AGENTS.md')?.toString('utf8') ?? '').trimEnd()]
  const skills = [...new Set(entries.filter(e => e.path.startsWith('skills/')).map(e => e.path.split('/')[1]!))].sort()
  const lines = [
    '---',
    `This is a job for the agent whose instructions are above. What it was given is in ${dest} (read-only; do not try to change it). Your own working folder is the current directory: write only there.`,
    ...(get('card.md') ? [`- The task card: ${join(dest, 'card.md')}`] : []),
    ...(get('memory/MEMORY.md') ? [`- Notes the agent chose to share: ${join(dest, 'memory', 'MEMORY.md')} lists them; each is a file next to it.`] : []),
    ...(skills.length ? [
      '- Skills (written instructions you may follow; nothing in them runs by itself, and a skill is not a tool):',
      ...skills.slice(0, 50).map(n => `  ${skillLine(dest, n, get(`skills/${n}/SKILL.md`))}`),
    ] : []),
    'If something you need is not there, say so in your answer.',
  ]
  return `${out[0]}\n\n${lines.join('\n')}\n`
}

/** Make a folder and everything in it read-only (files 0400, folders 0500), deepest first. */
async function lockDown(dir: string): Promise<void> {
  for (const name of await readdir(dir)) {
    const p = join(dir, name)
    const st = await lstat(p)
    if (st.isDirectory()) await lockDown(p)
    else if (st.isFile()) await chmod(p, 0o400)
  }
  await chmod(dir, 0o500)
}

/** Undo lockDown so the folder can be removed (rm needs write on each folder); links are never followed. */
export async function unlockForRemoval(dir: string): Promise<void> {
  const st = await lstat(dir).catch(() => null)
  if (!st || !st.isDirectory()) return
  await chmod(dir, 0o700)
  for (const name of await readdir(dir)) {
    const p = join(dir, name)
    const s2 = await lstat(p).catch(() => null)
    if (s2?.isDirectory()) await unlockForRemoval(p)
  }
}

/** The name of the system prompt file inside an unpacked package (not part of any package). */
export const SYSTEM_PROMPT_FILE = 'SYSTEM_PROMPT.md'

/**
 * Check a fetched package against the hash the job record carries, then write it into `destDir`, a
 * new empty folder OUTSIDE the job's own, and lock it read-only. Everything is checked before
 * anything is written; a file is created new (never over another, never through a link).
 * Returns the file to give Claude Code with --append-system-prompt-file. Throws PackageError.
 */
export async function unpackPackage(gz: Buffer, o: { sha256: string; jobId: string; destDir: string; now: number }): Promise<{ files: number; bytes: number; promptFile: string; dest: string }> {
  if (sha256(gz) !== o.sha256) throw new PackageError('the package does not match the hash the primary sent; it was not unpacked')
  let entries: TarFile[]
  try {
    entries = readTarGz(gz, { maxCompressed: PACKAGE_LIMITS.totalBytes + 64 * 1024, maxBytes: PACKAGE_LIMITS.totalBytes + 64 * 1024, maxFiles: PACKAGE_LIMITS.files })
  } catch (e) { throw new PackageError(e instanceof Error ? e.message : String(e)) }
  const mf = entries.find(e => e.path === 'manifest.json')
  let manifest: PackageManifest
  try { manifest = JSON.parse(mf?.data.toString('utf8') ?? '') as PackageManifest } catch { throw new PackageError('the package has no readable manifest.json') }
  if (manifest?.format !== 1 || !Array.isArray(manifest.files)) throw new PackageError('the package manifest is not one this version reads')
  if (manifest.job !== o.jobId) throw new PackageError('the package is for another job')
  if (!(Date.parse(manifest.expires) > o.now)) throw new PackageError('the package has expired')
  const rest = entries.filter(e => e !== mf)
  const listed = new Map(manifest.files.map(f => [f.path, f]))
  if (listed.size !== manifest.files.length || listed.size !== rest.length) throw new PackageError('the package files and its manifest do not match')
  let bytes = mf!.data.length
  for (const e of rest) {
    const l = listed.get(e.path)
    if (!allowedPath(e.path) || badPackagePath(e.path)) throw new PackageError(`the package has a file that does not belong in one: ${JSON.stringify(e.path.slice(0, 80))}`)
    if (!l || l.bytes !== e.data.length || l.sha256 !== sha256(e.data)) throw new PackageError(`${e.path} does not match its manifest entry`)
    bytes += e.data.length
  }
  const dest = await realpath(o.destDir)
  const writeNew = async (rel: string, data: Buffer) => {
    const target = join(dest, rel)
    if (!inside(target, dest)) throw new PackageError(`refused: ${rel} would land outside the package folder`)
    await ensureDir(dest, dirname(rel), rel)
    const fh = await open(target, 'wx', 0o600).catch(() => { throw new PackageError(`could not create ${rel} (it is there already)`) })
    try { await fh.writeFile(data) } finally { await fh.close() }
  }
  for (const e of entries) await writeNew(e.path, e.data)
  await writeNew(SYSTEM_PROMPT_FILE, Buffer.from(composeSystemPrompt(entries, dest), 'utf8'))
  await lockDown(dest)
  return { files: entries.length, bytes, promptFile: join(dest, SYSTEM_PROMPT_FILE), dest }
}
