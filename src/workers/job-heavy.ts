// The heavy parts of a kept folder that can be made again (installed packages, build output, caches) go; its git work stays
// (docs/WORKERS.md). A folder goes only when git itself says it is not part of the work: ignored, with no tracked file in it
// and no repository of its own inside. The folder was written by a job, so git runs as it does for unsaved-work.ts: sandboxed,
// after the same checks, and never when that cannot be done. Every doubt keeps.

import { lstat, mkdtemp, readdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { removeCheckFolder } from './check-cleanup.ts'
import { sandboxedGit, untrustedConfig, untrustedGitDir, type BundleGit } from './job-bundle.ts'
import { sandboxKind } from './job-sandbox.ts'
import { findRepos } from './unsaved-work.ts'

/** Folder names that hold what a tool can make again. A name alone removes nothing: git must say the folder is ignored too. */
export const HEAVY_NAMES: ReadonlySet<string> = new Set(['node_modules', 'dist', 'build', 'target', '.next', '.turbo', '.gradle', '__pycache__', '.venv', 'venv'])
/** The most entries looked at in one folder that may go; past it, it stays. */
const HOLDS_GIT_ENTRIES = 1_000_000
/** The most entries looked at to find the folders that may go. */
const SEARCH_ENTRIES = 100_000

export interface HeavyOptions { /** What git may not read (the sandbox). */ readDeny?: string[]; /** A test's own git. */ git?: BundleGit }

const isFolder = (p: string) => lstat(p).then(s => s.isDirectory(), () => false)

/** A real folder that is where its path says, inside `root`: no link on the way. */
async function plainInside(root: string, path: string): Promise<boolean> {
  if (!await isFolder(path)) return false
  const [r, p] = await Promise.all([realpath(root).catch(() => null), realpath(path).catch(() => null)])
  return !!r && !!p && p === join(r, relative(root, path)) && p.startsWith(r + sep)
}

/** Is there a `.git` anywhere in it? A folder that cannot be read, or is too big to look through, counts as yes. */
async function holdsGit(dir: string): Promise<boolean> {
  const stack = [dir]
  let seen = 0
  while (stack.length) {
    const d = stack.pop()!
    let entries: import('node:fs').Dirent[]
    try { entries = await readdir(d, { withFileTypes: true }) } catch { return true }
    for (const e of entries) {
      if (++seen > HOLDS_GIT_ENTRIES || e.name === '.git') return true
      if (e.isDirectory()) stack.push(join(d, e.name))
    }
  }
  return false
}

/** Folders with a heavy name in the repository at `repo`, not inside one another and not in a repository inside it. */
async function candidates(repo: string): Promise<string[]> {
  const found: string[] = []
  const stack = [repo]
  let seen = 0
  while (stack.length && seen < SEARCH_ENTRIES) {
    const d = stack.pop()!
    const entries = await readdir(d, { withFileTypes: true }).catch(() => [])
    if (d !== repo && entries.some(e => e.name === '.git')) continue
    for (const e of entries) {
      seen++
      if (!e.isDirectory() || e.name === '.git') continue
      if (HEAVY_NAMES.has(e.name)) found.push(join(d, e.name))
      else stack.push(join(d, e.name))
    }
  }
  return found
}

async function remove(root: string, dir: string, gone: string[]): Promise<void> {
  // Looked at again right before.
  if (!await plainInside(root, dir)) return
  await removeCheckFolder(dir).then(() => gone.push(relative(root, dir)), () => {})
}

/** The heavy folders of one repository that git says are no part of its work. */
async function dropIgnored(root: string, repo: string, o: HeavyOptions, gone: string[]): Promise<void> {
  const found = await candidates(repo)
  if (!found.length || (!o.git && !sandboxKind())) return
  const gitDir = join(repo, '.git')
  if (!await isFolder(gitDir) || await untrustedGitDir(gitDir)) return
  let out = ''
  try {
    let git = o.git
    if (!git) {
      out = await mkdtemp(join(tmpdir(), 'syai-scan-'))
      git = sandboxedGit({ jobDir: repo, outDir: out, readDeny: o.readDeny ?? [] })
    }
    if (await untrustedConfig(git, repo)) return
    for (const dir of found) {
      const rel = relative(repo, dir)
      const tracked = await git(['ls-files', '-z', '--', `:(literal)${rel}`], { cwd: repo, isolate: true })
      if (tracked.code !== 0 || tracked.stdout !== '') continue
      if ((await git(['check-ignore', '-q', '--', `./${rel}`], { cwd: repo, isolate: true })).code !== 0) continue
      if (await holdsGit(dir)) continue
      await remove(root, dir, gone)
    }
  } finally { if (out) await rm(out, { recursive: true, force: true }).catch(() => {}) }
}

/**
 * Drop the heavy parts of one kept folder. The caller has made sure it is one (workspace.ts refuseRemoval) and that no job of it
 * runs or waits. Never throws; returns what went, as paths inside the folder.
 */
export async function dropHeavy(folder: string, o: HeavyOptions = {}): Promise<string[]> {
  const gone: string[] = []
  try {
    if (!await isFolder(folder)) return gone
    // The framework's own: what the setup step downloaded (its HOME and temp folder; its log stays), and the job's temp folder.
    for (const [rel, check] of [['.seeyourai-setup/home', false], ['.seeyourai-setup/tmp', false], ['.seeyourai-tmp', true]] as const) {
      const dir = join(folder, rel)
      if (await plainInside(folder, dir) && !(check && await holdsGit(dir))) await remove(folder, dir, gone)
    }
    const { repos, unreadable } = await findRepos(folder)
    if (unreadable) return gone
    for (const repo of repos) await dropIgnored(folder, repo, o, gone).catch(() => {})
  } catch { /* what is left stays */ }
  return gone
}
