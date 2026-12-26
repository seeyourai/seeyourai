// A job's folder on the worker: made fresh, and removed exactly. Never anything else.
//
// The removal takes a job id, never a path, and refuses unless the folder is a real directory
// (not a symlink) whose real path sits directly in the real jobs root, and is not, holds or sits
// inside a bot's folder or a folder with a bot's state in it. No globs, no `rm -rf` on a variable.

import { lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { isFinal, JOB_ID_RE, type JobStatus } from './job-store.ts'
import { jobEnvFile, jobEnvScript, jobTmpDir } from './job-command.ts'
import { BEFORE_DIR_NAME } from './job-restart.ts'
import { removeCheckFolder } from './check-cleanup.ts'

export const workerJobsRoot = (home: string): string => join(home, 'jobs')

const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep)

/** Make `<home>/jobs/<id>/`, empty and new. */
export async function makeJobDir(home: string, id: string, rootDir?: string): Promise<string> {
  if (!JOB_ID_RE.test(id)) throw new Error(`not a job id: ${JSON.stringify(id.slice(0, 40))}`)
  const root = rootDir ?? workerJobsRoot(home)
  await mkdir(root, { recursive: true, mode: 0o700 })
  const dir = join(root, id)
  await mkdir(dir, { mode: 0o700 }) // fails if it is there already: a job never reuses a folder
  // Its real path: the sandbox and the permission rules match real paths (/tmp is /private/tmp on macOS).
  return realpath(dir)
}

/**
 * Make the job's own temp folder (`<job folder>/.seeyourai-tmp`) after its checkout, and return its path. Whatever the repo put at
 * that name is removed first (rm removes a link itself, never what it points to), so a link in a hostile repo can never lead the
 * worker's writes out of the job folder. Its `.gitignore` of `*` keeps it, and itself, out of the job's commits. The env file in it
 * points a Claude Code job's commands at `commandTmp` (job-command.ts jobEnvFile), or at this folder when there is none.
 */
export async function makeJobTmpDir(jobDir: string, commandTmp?: string): Promise<string> {
  const dir = jobTmpDir(jobDir)
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { mode: 0o700 })
  await writeFile(join(dir, '.gitignore'), '*\n', { flag: 'wx', mode: 0o600 })
  await writeFile(jobEnvFile(dir), jobEnvScript(commandTmp ?? dir), { flag: 'wx', mode: 0o600 })
  return dir
}

const exists = (p: string) => stat(p).then(() => true, () => false)

/** Why this folder must not be removed, or null. */
export async function refuseRemoval(home: string, id: string, botDirs: readonly string[], rootDir?: string): Promise<string | null> {
  if (!JOB_ID_RE.test(id)) return `not a job id: ${JSON.stringify(id.slice(0, 40))}`
  const root = rootDir ?? workerJobsRoot(home)
  const dir = join(root, id)
  if ((await lstat(root).catch(() => null))?.isSymbolicLink()) return `the jobs folder ${root} is a symlink`
  const l = await lstat(dir).catch(() => null)
  if (!l) return 'not there'
  if (l.isSymbolicLink()) return `${dir} is a symlink`
  if (!l.isDirectory()) return `${dir} is not a folder`
  const realRoot = await realpath(root).catch(() => null)
  const real = await realpath(dir).catch(() => null)
  if (!realRoot || !real) return 'cannot resolve it'
  if (dirname(real) !== realRoot) return `${real} is not directly in the jobs folder ${realRoot}`
  for (const b of botDirs) {
    // Both as written and as resolved: a bot folder that is not there (yet) has no real path.
    const rb = await realpath(b).catch(() => b)
    if (inside(real, rb) || inside(rb, real) || inside(dir, b) || inside(b, dir)) return `${real} is, holds or sits in an agent's folder (${b})`
  }
  if (await exists(join(real, '.watchdog'))) return `${real} holds an agent's state (.watchdog)`
  return null
}

/** Remove `<home>/jobs/<id>/` after the checks above; says why not instead of throwing. */
export async function removeJobDir(home: string, id: string, botDirs: readonly string[], rootDir?: string): Promise<{ removed: boolean; why?: string }> {
  const why = await refuseRemoval(home, id, botDirs, rootDir)
  if (why) return { removed: false, why }
  // It does not follow symlinks inside the folder: it removes the links themselves. Folders a job's tools made read-only (some
  // package caches do) are opened first: a plain rm fails on them, and the folder would stay for ever.
  try { await removeCheckFolder(join(rootDir ?? workerJobsRoot(home), id)) } catch (e) { return { removed: false, why: `it could not be deleted (${e instanceof Error ? e.message : String(e)})` } }
  return { removed: true }
}

/** Where a job's checkout is kept when its commits could not be sent: `.kept/` in the jobs root (a name no job id can have). */
export const keptRoot = (home: string, rootDir?: string): string => join(rootDir ?? workerJobsRoot(home), '.kept')
export const KEEP_MS = 3 * 24 * 60 * 60 * 1000
export const KEEP_MAX_FOLDERS = 5

/** Has the job of this kept folder (or of its second name, `<id>old1`) not ended? Known where the job records are; a worker has none. A record that cannot be read may be of an open job. */
export async function stillOpen(home: string, name: string): Promise<boolean> {
  const text = await readFile(join(home, 'jobs', `${name.replace(/old\d$/, '')}.json`), 'utf8').catch((e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? null : ''))
  if (text === null) return false
  try { return !isFinal((JSON.parse(text) as { status: JobStatus }).status) } catch { return true }
}

/**
 * Remove kept checkouts that are older than `maxAgeMs`, then the oldest until at most `max` remain. Each goes through
 * removeJobDir (exact folder, same refusals as a job's own). One whose job has not ended stays, however old: the job goes on from it
 * (it can wait for long, for a computer that is switched off). Returns the ids removed.
 */
export async function pruneKept(home: string, botDirs: readonly string[], o: { rootDir?: string; now?: number; maxAgeMs?: number; max?: number; /** Jobs that run here: their folders stay. */ skip?: ReadonlySet<string> } = {}): Promise<string[]> {
  const kroot = keptRoot(home, o.rootDir)
  if ((await lstat(kroot).catch(() => null))?.isSymbolicLink()) return []
  const names = (await readdir(kroot).catch(() => [] as string[])).filter(n => JOB_ID_RE.test(n))
  const items: { id: string; at: number }[] = []
  for (const id of names) {
    const l = await lstat(join(kroot, id)).catch(() => null)
    if (l) items.push({ id, at: l.mtimeMs })
  }
  items.sort((a, b) => b.at - a.at) // newest first
  const now = o.now ?? Date.now()
  const max = o.max ?? KEEP_MAX_FOLDERS
  const gone: string[] = []
  for (const [i, it] of items.entries()) {
    if (now - it.at <= (o.maxAgeMs ?? KEEP_MS) && i < max) continue
    if (o.skip?.has(it.id.replace(/old\d$/, '')) || await stillOpen(home, it.id)) continue
    const r = await removeJobDir(home, it.id, botDirs, kroot)
    if (r.removed) gone.push(it.id)
  }
  return gone
}

/** Give the kept folder of a job's earlier run a second name, one pruneKept knows as well. Throws when it cannot be moved: it is never replaced. */
async function moveOlderAside(home: string, kroot: string, id: string, botDirs: readonly string[]): Promise<void> {
  const why = await refuseRemoval(home, id, botDirs, kroot)
  if (why) throw new Error(`an earlier folder of it is kept already, and stays: ${why}`)
  for (let n = 1; n <= KEEP_MAX_FOLDERS; n++) {
    const name = `${id}old${n}`
    if (!JOB_ID_RE.test(name)) break // a name pruneKept would never remove
    if (await lstat(join(kroot, name)).catch(() => null)) continue
    return rename(join(kroot, id), join(kroot, name))
  }
  throw new Error('an earlier folder of it is kept already')
}

/**
 * Keep a finished job's folder instead of deleting it: move it (same disk, one rename) to `.kept/<id>`, stamp it now, and prune
 * older ones. The same refusals as removal apply first. A folder of this job that is kept already (a job may be given to the same
 * computer once more) is never replaced: it moves to `<id>old1` first, with its own time, and is pruned like the others. Returns where
 * this one is, or why it could not be kept.
 */
export async function keepJobDir(home: string, id: string, botDirs: readonly string[], rootDir?: string, now: () => number = Date.now): Promise<{ kept: true; dir: string } | { kept: false; why: string }> {
  const why = await refuseRemoval(home, id, botDirs, rootDir)
  if (why) return { kept: false, why }
  const kroot = keptRoot(home, rootDir)
  try {
    if ((await lstat(kroot).catch(() => null))?.isSymbolicLink()) return { kept: false, why: `${kroot} is a symlink` }
    await mkdir(kroot, { recursive: true, mode: 0o700 })
    const dest = join(kroot, id)
    if (await lstat(dest).catch(() => null)) await moveOlderAside(home, kroot, id, botDirs)
    await rename(join(rootDir ?? workerJobsRoot(home), id), dest)
    const t = new Date(now())
    await utimes(dest, t, t).catch(() => {})
    await pruneKept(home, botDirs, { rootDir, now: now() }).catch(() => []) // it is kept, whatever happens to an older one
    return { kept: true, dir: await realpath(dest).catch(() => dest) }
  } catch (e) { return { kept: false, why: e instanceof Error ? e.message : String(e) } }
}

/**
 * Put the kept folder of an interrupted job inside its new one, as `.seeyourai-before/checkout`: one rename, nothing in it is read or
 * run here, since the job could write it. The `.gitignore` of `*` keeps git (and the job's commits) out of it. False = there is none.
 */
export async function takeBefore(home: string, id: string, botDirs: readonly string[], keptIn: string, jobDir: string): Promise<boolean> {
  const kroot = keptRoot(home, keptIn)
  if (await refuseRemoval(home, id, botDirs, kroot)) return false
  const at = join(jobDir, BEFORE_DIR_NAME)
  await rm(at, { recursive: true, force: true })
  await mkdir(at, { mode: 0o700 })
  await writeFile(join(at, '.gitignore'), '*\n', { flag: 'wx', mode: 0o600 })
  await rename(join(kroot, id), join(at, 'checkout'))
  return true
}

/**
 * The job did not finish after all: its earlier folder goes back to `.kept`. Its processes are gone; a link where the folder was is left
 * alone. Nothing there = nothing to do (the whole new folder may have been kept, with this one in it). Throws when it is there and could
 * not be moved: the caller must not remove the job's folder then.
 */
export async function putBackBefore(home: string, id: string, botDirs: readonly string[], keptIn: string, jobDir: string): Promise<void> {
  const from = join(jobDir, BEFORE_DIR_NAME, 'checkout')
  const l = await lstat(from).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e })
  if (!l?.isDirectory() || await realpath(from) !== join(await realpath(jobDir), BEFORE_DIR_NAME, 'checkout')) return
  const kroot = keptRoot(home, keptIn)
  if ((await lstat(kroot).catch(() => null))?.isSymbolicLink()) throw new Error(`${kroot} is a symlink`)
  await mkdir(kroot, { recursive: true, mode: 0o700 })
  const dest = join(kroot, id)
  await rename(from, dest)
  const t = new Date()
  await utimes(dest, t, t).catch(() => {})
  await pruneKept(home, botDirs, { rootDir: keptIn }).catch(() => [])
}
