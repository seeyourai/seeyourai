// What a repo's check (check-phase.ts) can leave behind on this computer, and getting rid of it: a check that outlives its worker,
// and a folder made hard to delete.
//
//   guardGroup()       : a small process beside the check that ends its group when the worker is gone, however the worker ended
//   sweepChecks()      : at the worker's next start: kill what is still in an old check's sandbox, then delete its folder
//   removeCheckFolder(): delete a folder the check could write, whatever modes, flags and access lists it set there
//   shaderFolder()     : the folder for compiled shaders that the checks of ONE job share; removeShaders() at the job's end

import { spawn } from 'node:child_process'
import { chmod, lstat, mkdir, readdir, readFile, realpath, rm, rmdir, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { execCapture } from '../lib/core/proc.ts'
import { killSandboxedWriters } from './sandbox-survivors.ts'

/**
 * End process group `pgid` when this process is gone (killed, crashed, stopped): a shell waits on a pipe only this process
 * holds. It stands BESIDE the check, not above it: the worker still starts, signals and reads the exit of the check itself, and
 * the guard, in a group of its own and outside the sandbox, is out of the check's reach. What left the check's group is not
 * its to find: that is sweepChecks, at the next start. Returns how to call it off; null when it could not be started.
 */
export function guardGroup(pgid: number): (() => void) | null {
  const g = spawn('/bin/sh', ['-c', 'read -r _; kill -s KILL -- "-$1"', 'sh', String(pgid)], { cwd: '/', env: { PATH: '/usr/bin:/bin' }, detached: true, stdio: ['pipe', 'ignore', 'ignore'] })
  g.on('error', () => {})
  g.stdin?.on('error', () => {})
  if (!g.pid) return null
  return () => { try { g.kill('SIGKILL') } catch { /* gone */ } }
}

/**
 * Take the user's own flags (uchg, uappnd) and access list off one entry, by its name: a link itself, never what it points to.
 * The system's calls and not chflags/chmod, which must open a folder first and so stop at the list they should remove.
 */
type Unlock = (path: string) => void
let unlocking: Promise<Unlock> | null = null
async function loadUnlock(): Promise<Unlock> {
  if (process.platform !== 'darwin') return () => {}
  try {
    const { dlopen, FFIType: T, ptr } = await import('bun:ffi')
    const c = dlopen('/usr/lib/libSystem.B.dylib', {
      lchflags: { args: [T.ptr, T.u32], returns: T.i32 },
      acl_init: { args: [T.i32], returns: T.ptr },
      acl_set_link_np: { args: [T.ptr, T.i32, T.ptr], returns: T.i32 },
    }).symbols
    const empty = c.acl_init(0)
    return path => {
      const p = Buffer.from(`${path}\0`)
      c.lchflags(ptr(p), 0)
      if (empty) c.acl_set_link_np(ptr(p), 0x100 /* ACL_TYPE_EXTENDED */, empty)
    }
  } catch { return () => {} }
}

async function unlockTree(path: string, unlock: Unlock): Promise<void> {
  unlock(path)
  if (!(await lstat(path)).isDirectory()) return
  await chmod(path, 0o700)
  for (const name of await readdir(path)) await unlockTree(join(path, name), unlock)
}

/** Delete a folder a check could write. Only once nothing of the check runs. Throws when it cannot. */
export async function removeCheckFolder(dir: string): Promise<void> {
  const remove = () => rm(dir, { recursive: true, force: true })
  // Unlocked only when it must be: a big node_modules takes a while to walk.
  try { await remove() } catch {
    await unlockTree(dir, await (unlocking ??= loadUnlock()))
    await remove()
  }
}

/** The name of a job's shader folder in the system's cache folder: this and the job's id. */
export const SHADERS_PREFIX = 'ai.seeyour.check.'
/** `<job id>.shaders` in the checks' folder holds the path of that job's shader folder, from before it is made until it is gone. */
const SHADERS_NOTE = '.shaders'
/**
 * What Metal keeps in it. A check may write inside the first only, where the shaders go. The others are made here and closed to it:
 * the system's compiler service, which is outside the check's sandbox, writes in them too, and would follow a link the check put there.
 */
const METAL_DIRS = ['com.apple.metal', 'com.apple.metalfe', 'com.apple.gpuarchiver'] as const

/** This user's cache folder, where Metal keeps compiled shaders; null when the system does not say. */
export async function systemCacheDir(): Promise<string | null> {
  const r = await execCapture(['/usr/bin/getconf', 'DARWIN_USER_CACHE_DIR'], { env: {}, timeoutMs: 10_000 })
  const dir = r.stdout.trim()
  return r.code === 0 && dir.startsWith('/') ? dir : null
}

/** A folder of this user's; not a link to one. */
async function ownFolder(path: string): Promise<{ mode: number } | null> {
  const st = await lstat(path).catch(() => null)
  return st?.isDirectory() && st.uid === process.getuid?.() ? st : null
}

/**
 * The shader folder of job `jobId` in `cache`, made at its first check: its real path (`dir`) and the one folder in it a check may write
 * (`open`), or null when it cannot be used (the check then runs without one). What stands at its name and is not noted in `root`, which no check can write, was not made here: it is left alone.
 */
export async function shaderFolder(root: string, jobId: string, cache: string): Promise<{ dir: string; open: string } | null> {
  try {
    const dir = join(await realpath(cache), `${SHADERS_PREFIX}${jobId}`)
    const note = join(root, `${jobId}${SHADERS_NOTE}`)
    if (!await lstat(dir).catch(() => null)) {
      await writeFile(note, dir, { mode: 0o600 })
      await mkdir(dir, { mode: 0o700 })
      for (const d of METAL_DIRS) await mkdir(join(dir, d), { mode: 0o700 })
    } else if (await readFile(note, 'utf8') !== dir) return null
    const st = await ownFolder(dir)
    const open = join(dir, METAL_DIRS[0])
    return st && (st.mode & 0o777) === 0o700 && await ownFolder(open) ? { dir, open } : null
  } catch { return null }
}

/** Delete a job's shader folder, if it has one. Only once nothing of its checks runs; `kill` makes sure of that first. Throws when it cannot. */
export async function removeShaders(root: string, jobId: string, kill?: typeof killSandboxedWriters): Promise<void> {
  const note = join(root, `${jobId}${SHADERS_NOTE}`)
  const dir = await readFile(note, 'utf8').catch(() => null)
  if (dir === null) return
  if (basename(dir) === `${SHADERS_PREFIX}${jobId}` && await ownFolder(dir)) {
    // By the folder its checks may write: that is how a process of theirs is known.
    if (kill && await kill(join(dir, METAL_DIRS[0]), 0) === null) throw new Error('could not make sure nothing of its check still runs')
    await removeCheckFolder(dir)
  }
  await rm(note, { force: true })
}

/**
 * The folders of checks that were running when a worker died (`root` is CHECKS_ROOT_NAME in a jobs root; no job may be running
 * there). A process of such a check may still be alive, with no watch and no time limit: it is killed first, and a folder that
 * cannot be cleared of them stays for the next sweep. Nothing in these folders is anybody's work. The shader folders go by the notes
 * in `root`, not by their names in the system's cache folder: one with no note here may be a running job's of another worker.
 */
export async function sweepChecks(root: string, log: (line: string) => void, kill: typeof killSandboxedWriters = killSandboxedWriters): Promise<void> {
  const names = await readdir(root).catch(() => [] as string[])
  const at = await realpath(root).catch(() => root)
  for (const name of names) {
    if (name.endsWith(SHADERS_NOTE)) {
      await removeShaders(at, name.slice(0, -SHADERS_NOTE.length), process.platform === 'darwin' ? kill : undefined)
        .catch(e => log(`left the shader folder of ${name}: ${e instanceof Error ? e.message : String(e)}`))
      continue
    }
    const dir = join(at, name)
    // On Linux a check died with its worker (its PID namespace). From the beginning of time: when that check began is not known, and what its sandbox may write says enough.
    if (process.platform === 'darwin' && await kill(dir, 0) === null) { log(`left the old check folder ${dir}: could not make sure nothing of it still runs`); continue }
    await removeCheckFolder(dir).catch(() => log(`could not remove ${dir}`))
  }
  await rmdir(root).catch(() => {}) // only when empty
}
