// Read-only view of ANOTHER agent's brain, for the Maintainer's answer to "what does helperbot know about X, and where is it
// written?" (docs/MAINTAINER.md#ask-it-about-an-agent). It lists and reads only the files that make up what an agent knows:
// its instructions file, its memory notes and its skills. Nothing else in the folder (config, mail, data, .git) is readable,
// a path that leaves the brain is refused, and a link is never followed: any link on the way, or as the file itself, refuses.

import { lstat, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { INSTRUCTIONS_FILES } from './instructions-file.ts'

/** The most of one file that is returned; a longer one is cut and says so. */
export const MAX_BRAIN_FILE_BYTES = 64 * 1024
/** The most files one listing names. */
export const MAX_BRAIN_FILES = 400

/** Folders whose markdown is part of what the agent knows. Memory notes, and the skills in either place a brain keeps them. */
const NOTE_ROOTS = ['memory'] as const
const SKILL_ROOTS = ['skills', '.agents/skills', '.claude/skills'] as const

export class BrainReadError extends Error {}

/** Is this relative path one the Maintainer may read? Pure: no disk. Returns the clean path parts, or throws why not. */
export function brainPathParts(rel: string): string[] {
  if (typeof rel !== 'string' || !rel.trim()) throw new BrainReadError('say which file')
  if (rel.includes('\0') || rel.startsWith('/') || rel.startsWith('~') || /^[A-Za-z]:/.test(rel) || rel.includes('\\')) throw new BrainReadError(`${rel}: not a path inside the agent's brain`)
  const parts = rel.split('/').filter(p => p !== '' && p !== '.')
  if (!parts.length || parts.some(p => p === '..')) throw new BrainReadError(`${rel}: not a path inside the agent's brain`)
  const last = parts[parts.length - 1]!
  if ((INSTRUCTIONS_FILES as readonly string[]).includes(last) && parts.length === 1) return parts
  const inRoot = (root: string): boolean => {
    const r = root.split('/')
    return parts.length > r.length && r.every((seg, i) => parts[i] === seg)
  }
  if (NOTE_ROOTS.some(inRoot) || SKILL_ROOTS.some(inRoot)) {
    if (!last.endsWith('.md')) throw new BrainReadError(`${rel}: only markdown files are read`)
    if (parts.some(p => p.startsWith('.') && !SKILL_ROOTS.some(r => r.split('/').includes(p)))) throw new BrainReadError(`${rel}: hidden folders are not read`)
    return parts
  }
  throw new BrainReadError(`${rel}: only the instructions file, memory/ and skills are read`)
}

/** Every folder on the way and the file itself must be a plain folder or file: a link anywhere refuses. */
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

/** One file of the brain, read-only: its text (cut at MAX_BRAIN_FILE_BYTES) and whether it was cut. Throws BrainReadError. */
export async function readBrainFile(brainDir: string, rel: string): Promise<{ path: string; text: string; cut: boolean }> {
  const parts = brainPathParts(rel)
  const abs = await plainPath(brainDir, parts)
  const buf = await readFile(abs)
  const cut = buf.length > MAX_BRAIN_FILE_BYTES
  return { path: parts.join('/'), text: buf.subarray(0, MAX_BRAIN_FILE_BYTES).toString('utf8'), cut }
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
    if (st.isDirectory()) { if (!n.startsWith('.') || SKILL_ROOTS.some(r => r.split('/').includes(n))) await walk(root, here, out, depth + 1) }
    else if (st.isFile() && n.endsWith('.md')) {
      try { brainPathParts(here.join('/')); out.push(here.join('/')) } catch { /* not part of what it knows */ }
    }
  }
}

/** The brain's readable files, as paths relative to it: the instructions file, memory notes, skills. Links are skipped. */
export async function listBrainFiles(brainDir: string): Promise<string[]> {
  const out: string[] = []
  for (const f of INSTRUCTIONS_FILES) {
    const st = await lstat(join(brainDir, f)).catch(() => null)
    if (st?.isFile()) out.push(f)
  }
  for (const r of [...NOTE_ROOTS, ...SKILL_ROOTS]) await walk(brainDir, r.split('/'), out, 0)
  return [...new Set(out)]
}

