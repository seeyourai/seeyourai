// Shared temp-folder helpers for tests. Use these instead of node's mkdtemp / mkdtempSync:
// every folder made here is removed soon after its test file finishes (see preload.ts), so a
// test run no longer leaves thousands of folders in the OS temp dir.

import { mkdtempSync as nodeMkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { mkdtemp as nodeMkdtemp } from 'node:fs/promises'
import { registerOwnDir, stopOwnServerSync } from './own-tmux.ts'

/** Each folder made here, and the test file that made it (Bun.main is the running test file). */
const made = new Map<string, string>()
/** The test file removeEarlierFilesTempDirs last saw. */
let lastFile = ''

/** A prefix under /tmp is made under $TMPDIR instead when that is set (a job sandbox only lets that folder be written). */
export function underTmpdir(prefix: string): string {
  // A bare prefix would make the folder in the current directory (the repo): put it in the system temp dir.
  if (!isAbsolute(prefix)) return join(tmpdir(), prefix)
  const t = process.env.TMPDIR
  if (!t || !prefix.startsWith('/tmp/') || prefix.startsWith(t)) return prefix
  return join(t, prefix.slice('/tmp/'.length))
}

/** Like fs.mkdtempSync, and the folder is removed after the test file. */
export function mkdtempSync(prefix: string): string {
  const d = nodeMkdtempSync(underTmpdir(prefix))
  made.set(d, Bun.main)
  registerOwnDir(d)
  return d
}

/** Like fs/promises mkdtemp, and the folder is removed after the test file. */
export async function mkdtemp(prefix: string): Promise<string> {
  const d = await nodeMkdtemp(underTmpdir(prefix))
  made.set(d, Bun.main)
  registerOwnDir(d)
  return d
}

/** Remove every folder made through this module so far. Safe to call twice. */
export function removeTempDirs(): void {
  removeWhere(() => true)
}

/** Remove the folders made by test files before the running one. Cheap when there are none. */
export function removeEarlierFilesTempDirs(running: string = Bun.main): void {
  if (running === lastFile) return
  lastFile = running
  removeWhere(file => file !== running)
}

/** Files written beside a folder rather than in it (src/lib/access/auth-store.ts). */
const SIDE_FILES = ['.enforced', '.profile']

function removeWhere(remove: (file: string) => boolean): void {
  for (const [d, file] of made) {
    if (!remove(file)) continue
    try { stopOwnServerSync(d) } catch {} // a tmux server a test left on this folder's socket
    try { rmSync(d, { recursive: true, force: true }) } catch {}
    // Code that keeps a marker beside a folder (the auth store's <dir>.enforced and <dir>.profile)
    // leaves it next to the test's folder, not in it: remove those too.
    for (const side of SIDE_FILES) try { rmSync(d + side, { force: true }) } catch {}
    made.delete(d)
  }
}
