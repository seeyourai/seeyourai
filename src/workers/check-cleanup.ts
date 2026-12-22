// What a repo's check (check-phase.ts) can leave behind on this computer, and getting rid of it: a check that outlives its worker,
// and a folder made hard to delete.
//
//   guardGroup()       : a small process beside the check that ends its group when the worker is gone, however the worker ended
//   sweepChecks()      : at the worker's next start: kill what is still in an old check's sandbox, then delete its folder
//   removeCheckFolder(): delete a folder the check could write, whatever modes, flags and access lists it set there

import { spawn } from 'node:child_process'
import { chmod, lstat, readdir, realpath, rm, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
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

/**
 * The folders of checks that were running when a worker died (`root` is CHECKS_ROOT_NAME in a jobs root; no job may be running
 * there). A process of such a check may still be alive, with no watch and no time limit: it is killed first, and a folder that
 * cannot be cleared of them stays for the next sweep. Nothing in these folders is anybody's work.
 */
export async function sweepChecks(root: string, log: (line: string) => void, kill: typeof killSandboxedWriters = killSandboxedWriters): Promise<void> {
  const names = await readdir(root).catch(() => [] as string[])
  const at = await realpath(root).catch(() => root)
  for (const name of names) {
    const dir = join(at, name)
    // Checks run on macOS only. From the beginning of time: when that check began is not known, and what its sandbox may write says enough.
    if (process.platform === 'darwin' && await kill(dir, 0) === null) { log(`left the old check folder ${dir}: could not make sure nothing of it still runs`); continue }
    await removeCheckFolder(dir).catch(() => log(`could not remove ${dir}`))
  }
  await rmdir(root).catch(() => {}) // only when empty
}
