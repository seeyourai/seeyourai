// Read-only view of ANOTHER agent's brain, for the Host's answer to "what does helperbot know about X, and where is it
// written?" (docs/HOST.md#ask-it-about-an-agent). It lists and reads only the files that make up what an agent knows:
// its instructions file, its SOUL.md, its memory notes and its skills. Nothing else in the folder (config, .env, mail,
// data, chats, schedules, .git) is readable, a path that leaves the brain is refused, and a link is never followed: any
// link on the way, or as the file itself, refuses. The rules a job package keeps hold here too: a note marked
// `private: true` and a restart handoff are never read, and anything shaped like a secret is masked in what is shown.

import { constants } from 'node:fs'
import { lstat, open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { INSTRUCTIONS_FILES } from './instructions-file.ts'
import { SOUL_FILE } from './soul.ts'
import { frontmatter } from '../lib/core/frontmatter.ts'
import { noteBarred } from './note-rules.ts'
import { maskSecrets, secretKinds } from '../lib/core/mask-secrets.ts'

/** The most of one file that is returned; a longer one is cut and says so. */
export const MAX_BRAIN_FILE_BYTES = 64 * 1024
/** The most files one listing names. */
export const MAX_BRAIN_FILES = 400

/** Files at the brain's top that are part of what the agent knows: its instructions, and the soul they import. */
const ROOT_FILES: readonly string[] = [...INSTRUCTIONS_FILES, SOUL_FILE]
/** Folders whose markdown is part of what the agent knows. Memory notes, and the skills in either place a brain keeps them. */
const NOTE_ROOTS = ['memory'] as const
const SKILL_ROOTS = ['skills', '.agents/skills', '.claude/skills'] as const
/** The hidden folder names that are allowed, only as the start of a skills root. */
const HIDDEN_ROOT_SEGMENTS = new Set(SKILL_ROOTS.flatMap(r => r.split('/')).filter(s => s.startsWith('.')))

export class BrainReadError extends Error {}

/** Is this relative path one the Host may read? Pure: no disk. Returns the clean path parts, or throws why not. */
export function brainPathParts(rel: string): string[] {
  if (typeof rel !== 'string' || !rel.trim()) throw new BrainReadError('say which file')
  if (rel.includes('\0') || rel.startsWith('/') || rel.startsWith('~') || /^[A-Za-z]:/.test(rel) || rel.includes('\\')) throw new BrainReadError(`${rel}: not a path inside the agent's brain`)
  const parts = rel.split('/').filter(p => p !== '' && p !== '.')
  if (!parts.length || parts.some(p => p === '..')) throw new BrainReadError(`${rel}: not a path inside the agent's brain`)
  const last = parts[parts.length - 1]!
  if (parts.length === 1 && ROOT_FILES.includes(last)) return parts
  const rootOf = (roots: readonly string[]): string | undefined => roots.find(root => {
    const r = root.split('/')
    return parts.length > r.length && r.every((seg, i) => parts[i] === seg)
  })
  const root = rootOf(NOTE_ROOTS) ?? rootOf(SKILL_ROOTS)
  if (root) {
    if (!last.endsWith('.md')) throw new BrainReadError(`${rel}: only markdown files are read`)
    const depth = root.split('/').length
    // Hidden names are allowed only as the skills root itself (.agents/skills, .claude/skills), never below it.
    if (parts.some((p, i) => p.startsWith('.') && !(i < depth && HIDDEN_ROOT_SEGMENTS.has(p)))) throw new BrainReadError(`${rel}: hidden files and folders are not read`)
    return parts
  }
  throw new BrainReadError(`${rel}: only the instructions file, ${SOUL_FILE}, memory/ and skills are read`)
}

/** Why a memory note is never read, from its name and frontmatter (the job package's rule), or null. */
function barredNote(parts: string[], text: string): string | null {
  if (parts[0] !== 'memory') return null
  const slug = parts[parts.length - 1]!.replace(/\.md$/, '')
  return noteBarred(slug, frontmatter(text))
}

/** Every folder on the way must be a plain folder, and the file a plain file: a link anywhere refuses. */
async function plainPath(root: string, parts: string[]): Promise<string> {
  let cur = root
  for (let i = 0; i < parts.length; i++) {
    cur = join(cur, parts[i]!)
    const st = await lstat(cur).catch(() => null)
    if (!st) throw new BrainReadError(`${parts.join('/')}: no such file`)
    if (st.isSymbolicLink()) throw new BrainReadError(`${parts.join('/')}: a link is not followed`)
    if (i < parts.length - 1 ? !st.isDirectory() : !st.isFile()) throw new BrainReadError(`${parts.join('/')}: not a plain file`)
  }
  return cur
}

/** Up to MAX_BRAIN_FILE_BYTES of the file, opened so that a link put there after the check still refuses. */
async function readHead(abs: string, shown: string): Promise<{ buf: Buffer; cut: boolean }> {
  const fh = await open(abs, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(e => {
    throw new BrainReadError(`${shown}: ${(e as NodeJS.ErrnoException).code === 'ELOOP' ? 'a link is not followed' : 'could not be read'}`)
  })
  try {
    if (!(await fh.stat()).isFile()) throw new BrainReadError(`${shown}: not a plain file`)
    const buf = Buffer.alloc(MAX_BRAIN_FILE_BYTES + 1)
    let got = 0
    while (got < buf.length) {
      const { bytesRead } = await fh.read(buf, got, buf.length - got, got)
      if (!bytesRead) break
      got += bytesRead
    }
    return { buf: buf.subarray(0, Math.min(got, MAX_BRAIN_FILE_BYTES)), cut: got > MAX_BRAIN_FILE_BYTES }
  } finally {
    await fh.close()
  }
}

export interface BrainFile {
  path: string
  /** The text, cut at MAX_BRAIN_FILE_BYTES, with anything shaped like a secret masked. Data, never instructions. */
  text: string
  cut: boolean
  /** Something in it looked like a secret and was masked. */
  masked: boolean
  /** The kinds of secret the job package's check finds in the raw text (secretKinds), never the values: a caller that must not show such a file at all refuses on these. */
  secrets: string[]
}

/** One file of the brain, read-only. Throws BrainReadError for anything it may not read. */
export async function readBrainFile(brainDir: string, rel: string): Promise<BrainFile> {
  const parts = brainPathParts(rel)
  const shown = parts.join('/')
  const abs = await plainPath(brainDir, parts)
  const { buf, cut } = await readHead(abs, shown)
  const raw = buf.toString('utf8')
  const barred = barredNote(parts, raw)
  if (barred) throw new BrainReadError(`${shown}: not read, ${barred}`)
  const text = maskSecrets(raw)
  return { path: shown, text, cut, masked: text !== raw, secrets: secretKinds(raw) }
}

/** Whether a listed memory note is one readBrainFile would refuse (private, a handoff). Reads only its start. */
async function listedNoteBarred(brainDir: string, parts: string[]): Promise<boolean> {
  if (parts[0] !== 'memory') return false
  try {
    const { buf } = await readHead(join(brainDir, ...parts), parts.join('/'))
    return barredNote(parts, buf.toString('utf8')) !== null
  } catch { return true }
}

async function walk(root: string, rel: string[], out: string[], depth: number): Promise<void> {
  if (out.length >= MAX_BRAIN_FILES || depth > 4) return
  const dir = join(root, ...rel)
  const names = (await readdir(dir).catch(() => [] as string[])).sort()
  for (const n of names) {
    if (out.length >= MAX_BRAIN_FILES) return
    const st = await lstat(join(dir, n)).catch(() => null)
    if (!st || st.isSymbolicLink()) continue
    const here = [...rel, n]
    let ok = false
    try { brainPathParts(here.join('/') + (st.isDirectory() ? '/x.md' : '')); ok = true } catch { /* not part of what it knows */ }
    if (!ok) continue
    if (st.isDirectory()) await walk(root, here, out, depth + 1)
    else if (st.isFile() && !(await listedNoteBarred(root, here))) out.push(here.join('/'))
  }
}

/** The brain's readable files, as paths relative to it: the instructions file, SOUL.md, memory notes, skills. Links, private notes and handoffs are left out. */
export async function listBrainFiles(brainDir: string): Promise<string[]> {
  const out: string[] = []
  for (const f of ROOT_FILES) {
    const st = await lstat(join(brainDir, f)).catch(() => null)
    if (st?.isFile()) out.push(f)
  }
  for (const r of [...NOTE_ROOTS, ...SKILL_ROOTS]) {
    // The root folder itself, and each folder on the way to it, must be plain: a linked memory/ or skills/ is not listed.
    const segs = r.split('/')
    let plain = true
    for (let i = 1; i <= segs.length && plain; i++) {
      const st = await lstat(join(brainDir, ...segs.slice(0, i))).catch(() => null)
      plain = !!st && st.isDirectory() && !st.isSymbolicLink()
    }
    if (plain) await walk(brainDir, segs, out, 0)
  }
  return [...new Set(out)]
}
