// What the agent wrote straight into its own brain, so the owner can see it and steer: new, edited or removed files in
// memory/, SOUL.md, the instructions file (CLAUDE.md / AGENTS.md) and schedules/. A scan compares the watched files with
// the last snapshot and records one entry per file that changed since. Everything is kept in the agent's DATA folder, never
// in the brain: `<data>/own-edits/{snapshot.json, entries.json, blobs/<sha256>}`. The blobs hold file copies (at most 64 KB
// each) so an entry can be undone: the old content is put back atomically, a removed file comes back, an added one is moved
// aside. Changes the framework makes itself (files with the managed marker, the managed rules block, a change the owner
// accepted or flagged through the change queue) are not listed. The first scan only takes the baseline; the daemon tick takes it within a minute of the agent being declared
// (and rescans at most every 10 minutes), so edits made before anyone opens the page still show.
// The routes are in brain-care/changes-routes.ts; the owner's session alone may flag or undo.

import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { agentDataDir } from '../lib/core/data-dir.ts'
import { RULE_MARKER, RULES_BEGIN, RULES_END } from '../lib/core/agent-files.ts'
import { targetOf, type ChangeRecord } from './brain-changes.ts'
import { localDateKey } from '../lib/core/dates.ts'
import type { OwnEditRow } from './learning-review-types.ts'

export type { OwnEditRow } from './learning-review-types.ts'

/** Files over this are listed but not copied: they cannot be undone. */
export const OWN_EDIT_MAX_BYTES = 64 * 1024
export const OWN_EDIT_KEEP = 200
const MAX_FILES = 3000
const SUMMARY_CAP = 220

export const ownEditsDir = (home: string, agent: string): string => join(agentDataDir(home, agent), 'own-edits')
const snapPath = (home: string, agent: string): string => join(ownEditsDir(home, agent), 'snapshot.json')
const entriesPath = (home: string, agent: string): string => join(ownEditsDir(home, agent), 'entries.json')
const blobPath = (home: string, agent: string, h: string): string => join(ownEditsDir(home, agent), 'blobs', h)

const sha = (s: string | Buffer): string => createHash('sha256').update(s).digest('hex')
const clean = (s: string): string => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
const cap = (s: string, n = SUMMARY_CAP): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

export type OwnEditKind = OwnEditRow['kind']
export type OwnEdit = OwnEditRow & {
  /** Hash (normalised) of the file after the change; undo only runs while the file still has it. */
  newHash: string
  /** Blob of the content before (changed, removed), absent for an added file or one too large to keep. */
  oldRaw?: string
}
interface Snap { size: number; hash: string; raw?: string; big?: true }
interface SnapFile { at: number; files: Record<string, Snap> }

/** The agent's own skills: `<.claude|.agents>/skills/<name>/<file...>`, text files only (a skill folder may hold scripts). */
const SKILL_PATH_RE = /^\.(?:claude|agents)\/skills\/[^/]+\/(?:[^/]+\/){0,3}[^/]+\.(?:md|txt|json|ya?ml|toml|sh|py|js|ts)$/
const SKILL_ROOTS = ['.agents/skills', '.claude/skills']

/** The kind of a watched path, or null when it is not watched. */
export function watchedKind(rel: string): OwnEditKind | null {
  if (SKILL_PATH_RE.test(rel) && !rel.split('/').some(p => p === '..' || p === '.' || p === '')) return 'skill'
  if (rel === 'SOUL.md') return 'soul'
  if (rel === 'CLAUDE.md' || rel === 'AGENTS.md') return 'instructions'
  const parts = rel.split('/')
  if (parts.some(p => p === '' || p === '.' || p === '..' || p.startsWith('.'))) return null
  if (parts[0] === 'memory' && parts.length >= 2 && parts.length <= 6 && rel.endsWith('.md')) return 'note'
  if (parts[0] === 'schedules' && parts.length === 2) return 'schedule'
  return null
}

/** The text with the framework's managed rules block taken out (the launch rewrites it; it is not the agent's edit). */
export function withoutManaged(text: string): string {
  const a = text.indexOf(RULES_BEGIN)
  if (a < 0) return text
  const b = text.indexOf(RULES_END, a)
  return b < 0 ? text : text.slice(0, a) + text.slice(b + RULES_END.length).replace(/^\r?\n/, '')
}

/** A file the framework owns: it starts with the managed marker. */
export const isManagedFile = (text: string): boolean => text.startsWith(RULE_MARKER)

function listWatched(agentDir: string): string[] {
  const out: string[] = []
  for (const f of ['SOUL.md', 'CLAUDE.md', 'AGENTS.md']) out.push(f)
  const walk = (rel: string, depth: number): void => {
    if (out.length >= MAX_FILES || depth > 5) return
    let names: string[]
    try { names = readdirSync(join(agentDir, rel)) } catch { return }
    for (const n of names.sort()) {
      if (n.startsWith('.')) continue
      const r = `${rel}/${n}`
      let st
      try { st = lstatSync(join(agentDir, r)) } catch { continue }
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) walk(r, depth + 1)
      else if (st.isFile() && watchedKind(r)) out.push(r)
    }
  }
  walk('memory', 1)
  walk('schedules', 1)
  // Skills: `.claude/skills` is usually a link to `.agents/skills` (one folder, read once, under its real name). A skill that
  // is itself a link (the library, the framework) is skipped by the walk; only real folders are the agent's own.
  const seen = new Set<string>()
  for (const root of SKILL_ROOTS) {
    let real: string
    try { real = realpathSync(join(agentDir, root)) } catch { continue }
    if (seen.has(real)) continue
    seen.add(real)
    const walkSkill = (rel: string, depth: number): void => {
      if (out.length >= MAX_FILES || depth > 5) return
      let names: string[]
      try { names = readdirSync(join(agentDir, rel)) } catch { return }
      for (const n of names.sort()) {
        if (n.startsWith('.')) continue
        const r = `${rel}/${n}`
        let st
        try { st = lstatSync(join(agentDir, r)) } catch { continue }
        if (st.isSymbolicLink()) continue
        if (st.isDirectory()) walkSkill(r, depth + 1)
        else if (st.isFile() && watchedKind(r)) out.push(r)
      }
    }
    // A link as the root itself (to another folder inside the agent) is read through; a link to elsewhere is not the agent's.
    try { if (lstatSync(join(agentDir, root)).isSymbolicLink() && !real.startsWith(realpathSync(agentDir) + sep)) continue } catch { continue }
    walkSkill(root, 1)
  }
  return out
}

interface Seen { snap: Snap; text?: string; mtime: number }

function readNow(agentDir: string): Map<string, Seen> {
  const m = new Map<string, Seen>()
  for (const rel of listWatched(agentDir)) {
    const abs = join(agentDir, rel)
    let st
    try { st = lstatSync(abs) } catch { continue }
    if (!st.isFile()) continue
    if (st.size > OWN_EDIT_MAX_BYTES) { m.set(rel, { snap: { size: st.size, hash: `big:${st.size}:${Math.floor(st.mtimeMs)}`, big: true }, mtime: st.mtimeMs }); continue }
    let text: string
    try { text = readFileSync(abs, 'utf8') } catch { continue }
    if (isManagedFile(text) || (SKILL_PATH_RE.test(rel) && text.slice(0, 600).includes('Managed by seeyourai'))) continue
    const norm = withoutManaged(text)
    m.set(rel, { snap: { size: st.size, hash: sha(norm), raw: sha(text) }, text, mtime: st.mtimeMs })
  }
  return m
}

function writeJsonAtomic(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(value)}\n`, { mode: 0o600 })
  renameSync(tmp, path)
}

function readSnap(home: string, agent: string): SnapFile | null {
  try {
    const j = JSON.parse(readFileSync(snapPath(home, agent), 'utf8')) as SnapFile
    return j && typeof j.at === 'number' && j.files && typeof j.files === 'object' ? j : null
  } catch { return null }
}

export function readOwnEdits(home: string, agent: string): OwnEdit[] {
  try {
    const j = JSON.parse(readFileSync(entriesPath(home, agent), 'utf8')) as unknown
    return Array.isArray(j) ? (j as OwnEdit[]).filter(e => e && typeof e.id === 'string' && typeof e.path === 'string') : []
  } catch { return [] }
}

function putBlob(home: string, agent: string, raw: string, text: string): void {
  const p = blobPath(home, agent, raw)
  if (existsSync(p)) return
  mkdirSync(dirname(p), { recursive: true, mode: 0o700 })
  writeFileSync(p, text, { mode: 0o600 })
}
const getBlob = (home: string, agent: string, raw: string | undefined): string | null => {
  if (!raw || !/^[0-9a-f]{64}$/.test(raw)) return null
  try { return readFileSync(blobPath(home, agent, raw), 'utf8') } catch { return null }
}

/** Frontmatter `name` and `description` of a note, if it has them. */
function frontmatter(text: string): { name?: string; description?: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  if (!m) return {}
  const get = (k: string): string | undefined => { const r = new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(m[1]!); return r ? clean(r[1]!.trim().replace(/^["']|["']$/g, '')) : undefined }
  return { name: get('name'), description: get('description') }
}

/** The first few lines `b` has that `a` did not, as one short string. */
function newLines(a: string, b: string): string {
  const had = new Set(a.split('\n').map(l => l.trim()))
  const out = b.split('\n').map(l => l.trim()).filter(l => l && l !== '---' && !had.has(l))
  return out.slice(0, 3).join(' / ')
}

const nameOf = (rel: string): string => rel.replace(/^memory\//, '').replace(/\.md$/, '')

/** `.agents/skills/helper-tips/SKILL.md` -> `helper-tips`; another file in the skill -> `helper-tips/notes.md`. */
const skillName = (rel: string): string => { const p = rel.split('/').slice(2); return p.length === 2 && p[1] === 'SKILL.md' ? p[0]! : p.join('/') }

function summarize(kind: OwnEditKind, op: OwnEdit['op'], oldText: string | null, newText: string | null, big: boolean): string {
  if (big) return `A file over ${OWN_EDIT_MAX_BYTES / 1024} KB was ${op}: not kept, so it cannot be undone.`
  const body = op === 'removed' ? oldText ?? '' : newText ?? ''
  if (kind === 'note') {
    // The row already names the note, so the summary is only what it says (no name repeated).
    const d = frontmatter(body).description ?? ''
    if (op === 'changed') return cap(clean(newLines(oldText ?? '', newText ?? '') || d))
    return cap(clean(d || (op === 'added' ? newLines('', body) : '')))
  }
  if (op === 'removed') return cap(clean(newLines('', body) || 'removed'))
  const diff = op === 'changed' ? newLines(oldText ?? '', newText ?? '') : newLines('', body)
  return cap(clean(diff || 'whitespace only'))
}

/** Framework writes since the last scan: a change the owner accepted, flagged or restored through the queue, at its path. */
export interface FrameworkWrite { path: string; at: number }

/** Writes the framework made at the owner's tap (accept, flag, restore): the own-edit scan leaves those out. */
export function frameworkWrites(all: readonly ChangeRecord[]): FrameworkWrite[] {
  const out: FrameworkWrite[] = []
  for (const r of all) {
    let rel: string
    try { rel = targetOf(r).rel } catch { continue }
    // An older agent keeps its skills in the other folder (skills-dir.ts).
    const older = r.kind === 'skill' ? rel.replace(/^\.agents\//, '.claude/') : null
    for (const at of [r.decidedAt, r.flagged?.at, r.restored?.at]) if (typeof at === 'number') { out.push({ path: rel, at }); if (older) out.push({ path: older, at }); out.push({ path: `memory/.flagged/${r.name}.md`, at }) }
  }
  return out
}

export interface ScanOpts { home: string; agent: string; agentDir: string; now: number; framework?: readonly FrameworkWrite[] }

/**
 * Compare the brain with the last snapshot, record what the agent changed, and move the snapshot on. Never throws: a scan that
 * cannot run must not break the page. The first run only takes the baseline. Returns the entries added by this scan.
 */
export function scanOwnEdits(o: ScanOpts): OwnEdit[] {
  try {
    const prev = readSnap(o.home, o.agent)
    const cur = readNow(o.agentDir)
    const files: Record<string, Snap> = {}
    for (const [rel, s] of cur) { files[rel] = s.snap; if (s.text !== undefined && s.snap.raw) putBlob(o.home, o.agent, s.snap.raw, s.text) }
    const added: OwnEdit[] = []
    if (prev) {
      const since = prev.at - 2000
      const mine = (rel: string): boolean => !!o.framework?.some(w => w.path === rel && w.at >= since)
      let seq = 0
      const make = (rel: string, op: OwnEdit['op'], before: Snap | undefined, now: Seen | undefined): void => {
        if (mine(rel)) return
        const kind = watchedKind(rel)!
        const big = !!(before?.big || now?.snap.big)
        const oldText = before?.raw ? getBlob(o.home, o.agent, before.raw) : null
        const id = `e-${sha(`${rel}:${o.now}:${seq++}:${now?.snap.hash ?? ''}`).slice(0, 8)}`
        const oldRaw = op !== 'added' && before?.raw && oldText !== null ? before.raw : undefined
        added.push({
          id, path: rel, kind, op, at: Math.min(o.now, now ? Math.floor(now.mtime) : o.now), name: kind === 'note' ? nameOf(rel) : kind === 'skill' ? skillName(rel) : rel,
          summary: summarize(kind, op, oldText, now?.text ?? null, big),
          undoable: !big && (op === 'added' || oldRaw !== undefined), newHash: now?.snap.hash ?? '', ...(oldRaw ? { oldRaw } : {}),
        })
      }
      for (const [rel, s] of cur) {
        const before = prev.files[rel]
        if (!before) make(rel, 'added', undefined, s)
        else if (before.hash !== s.snap.hash) make(rel, 'changed', before, s)
      }
      for (const rel of Object.keys(prev.files)) if (!cur.has(rel) && watchedKind(rel)) make(rel, 'removed', prev.files[rel], undefined)
    }
    const all = [...readOwnEdits(o.home, o.agent), ...added].slice(-OWN_EDIT_KEEP)
    if (added.length || !prev) writeJsonAtomic(entriesPath(o.home, o.agent), all)
    writeJsonAtomic(snapPath(o.home, o.agent), { at: o.now, files } satisfies SnapFile)
    pruneBlobs(o.home, o.agent, files, all)
    return added
  } catch { return [] }
}

/** How often the daemon tick looks for the agent's own edits (the first look, the baseline, is taken at once). */
export const OWN_EDIT_TICK_GAP_MS = 10 * 60 * 1000

/** True when there is no snapshot yet, or the last one is older than `gapMs`: the tick scans only then, so it stays cheap. */
export function ownEditScanDue(home: string, agent: string, now: number, gapMs = OWN_EDIT_TICK_GAP_MS): boolean {
  const prev = readSnap(home, agent)
  return !prev || now - prev.at >= gapMs || now < prev.at
}

function pruneBlobs(home: string, agent: string, files: Record<string, Snap>, entries: readonly OwnEdit[]): void {
  try {
    const keep = new Set<string>()
    for (const s of Object.values(files)) if (s.raw) keep.add(s.raw)
    for (const e of entries) if (e.oldRaw && !e.undone) keep.add(e.oldRaw)
    const dir = join(ownEditsDir(home, agent), 'blobs')
    for (const n of readdirSync(dir)) if (!keep.has(n)) rmSync(join(dir, n), { force: true })
  } catch { /* nothing to prune */ }
}

/** The rows the page draws, newest first. */
export function ownEditRows(home: string, agent: string): OwnEditRow[] {
  return readOwnEdits(home, agent).slice().sort((a, b) => b.at - a.at).slice(0, 100).map(rowOf)
}

const OP_WORDS: Record<OwnEdit['op'], string> = { added: 'added', changed: 'changed', removed: 'removed' }

/** The day's own edits as lines for the daily digest ("I changed SOUL.md: …"); undone ones are left out. */
export function ownEditTexts(home: string, agent: string, day: string): string[] {
  return readOwnEdits(home, agent).filter(e => !e.undone && localDateKey(new Date(e.at)) === day).slice(-10).map(e => {
    const what = e.kind === 'note' ? `the note ${e.name}` : e.kind === 'soul' ? 'SOUL.md' : e.kind === 'skill' ? `the skill ${e.name}` : e.kind === 'instructions' ? e.path : `the schedule ${e.path.replace(/^schedules\//, '')}`
    return `I ${OP_WORDS[e.op]} ${what} in my own brain directly: ${e.summary}`
  })
}

export type OwnEditResult = { ok: true; entry: OwnEditRow } | { ok: false; error: string; status: number }
export const OWN_EDIT_ID_RE = /^e-[0-9a-f]{8}$/

function update(home: string, agent: string, id: string, patch: Partial<OwnEdit>): OwnEdit | null {
  const all = readOwnEdits(home, agent)
  const i = all.findIndex(e => e.id === id)
  if (i < 0) return null
  all[i] = { ...all[i]!, ...patch }
  writeJsonAtomic(entriesPath(home, agent), all)
  return all[i]!
}
const rowOf = (e: OwnEdit): OwnEditRow => ({ id: e.id, path: e.path, kind: e.kind, op: e.op, at: e.at, name: e.name, summary: e.summary, undoable: e.undoable && !e.undone, ...(e.flagged ? { flagged: true, flaggedAt: e.flaggedAt } : {}), ...(e.undone ? { undone: true, undoneAt: e.undoneAt } : {}) })

/** Mark an edit "I did not expect this". The file is not touched; Undo is the separate action. */
export function flagOwnEdit(o: { home: string; agent: string; id: string; now: number }): OwnEditResult {
  const e = readOwnEdits(o.home, o.agent).find(x => x.id === o.id)
  if (!e) return { ok: false, error: `no change ${o.id} for ${o.agent}`, status: 404 }
  if (e.flagged) return { ok: false, error: `${o.id} is already flagged`, status: 409 }
  return { ok: true, entry: rowOf(update(o.home, o.agent, o.id, { flagged: true, flaggedAt: o.now })!) }
}

/** Put the file back as it was before the edit. Refused when the file was edited again since (the later edit is undone first). */
export function undoOwnEdit(o: { home: string; agent: string; agentDir: string; id: string; now: number }): OwnEditResult {
  const e = readOwnEdits(o.home, o.agent).find(x => x.id === o.id)
  if (!e) return { ok: false, error: `no change ${o.id} for ${o.agent}`, status: 404 }
  if (e.undone) return { ok: false, error: `${o.id} is already undone`, status: 409 }
  if (!e.undoable || !watchedKind(e.path)) return { ok: false, error: `${o.id} cannot be undone: no copy of the old file was kept`, status: 409 }
  let root: string
  try { root = realpathSync(o.agentDir) } catch { return { ok: false, error: 'the agent has no folder here', status: 404 } }
  const abs = resolve(root, e.path)
  if (!abs.startsWith(root + sep)) return { ok: false, error: 'not a path inside the agent\'s brain', status: 400 }
  // Every folder on the way must be a real folder inside the brain (no link out).
  let walk = root
  for (const p of e.path.split('/').slice(0, -1)) {
    walk = join(walk, p)
    try { if (lstatSync(walk).isSymbolicLink()) return { ok: false, error: 'a folder on the path is a link', status: 400 } } catch { break }
  }
  let live: string | null = null
  try { const st = lstatSync(abs); if (!st.isFile()) return { ok: false, error: `${e.path} is not a plain file`, status: 409 }; live = readFileSync(abs, 'utf8') } catch { live = null }
  const stale = (): OwnEditResult => ({ ok: false, error: `${e.path} was edited again since: undo the later change first`, status: 409 })
  if (e.op === 'removed') {
    if (live !== null) return stale()
    const old = getBlob(o.home, o.agent, e.oldRaw)
    if (old === null) return { ok: false, error: 'the old copy is gone', status: 409 }
    writeAtomic(abs, old, 0o644)
  } else {
    if (live === null || sha(withoutManaged(live)) !== e.newHash) return stale()
    if (e.op === 'added') {
      const gone = join(ownEditsDir(o.home, o.agent), 'undone', e.id)
      mkdirSync(dirname(gone), { recursive: true, mode: 0o700 })
      copyFileSync(abs, gone)
      unlinkSync(abs)
    } else {
      const old = getBlob(o.home, o.agent, e.oldRaw)
      if (old === null) return { ok: false, error: 'the old copy is gone', status: 409 }
      writeAtomic(abs, old, statSync(abs).mode & 0o777)
    }
  }
  // The snapshot follows the file, so the next scan does not list this undo as a new edit.
  try {
    const snap = readSnap(o.home, o.agent)
    if (snap) {
      const now = readNow(o.agentDir).get(e.path)
      if (now) { snap.files[e.path] = now.snap; if (now.text !== undefined && now.snap.raw) putBlob(o.home, o.agent, now.snap.raw, now.text) } else delete snap.files[e.path]
      writeJsonAtomic(snapPath(o.home, o.agent), snap)
    }
  } catch { /* the next scan will list it; the file is already back */ }
  return { ok: true, entry: rowOf(update(o.home, o.agent, o.id, { undone: true, undoneAt: o.now })!) }
}

function writeAtomic(abs: string, text: string, mode: number): void {
  mkdirSync(dirname(abs), { recursive: true })
  const tmp = `${abs}.${process.pid}.undo.tmp`
  writeFileSync(tmp, text, { mode })
  try { chmodSync(tmp, mode) } catch { /* keep the default */ }
  renameSync(tmp, abs)
}
