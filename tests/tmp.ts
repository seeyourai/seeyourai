// Shared temp-folder helpers for tests. Use these instead of node's mkdtemp / mkdtempSync:
// every folder made here is removed when the test file finishes (preload.ts runs
// removeTempDirs in a global afterAll) and again when the process exits, so a test run no
// longer leaves thousands of folders in the OS temp dir.

import { mkdtempSync as nodeMkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { mkdtemp as nodeMkdtemp } from 'node:fs/promises'

const made = new Set<string>()

/** A prefix under /tmp is made under $TMPDIR instead when that is set (a job sandbox only lets that folder be written). */
export function underTmpdir(prefix: string): string {
  const t = process.env.TMPDIR
  if (!t || !prefix.startsWith('/tmp/') || prefix.startsWith(t)) return prefix
  return join(t, prefix.slice('/tmp/'.length))
}

/** Like fs.mkdtempSync, and the folder is removed after the test file. */
export function mkdtempSync(prefix: string): string {
  const d = nodeMkdtempSync(underTmpdir(prefix))
  made.add(d)
  return d
}

/** Like fs/promises mkdtemp, and the folder is removed after the test file. */
export async function mkdtemp(prefix: string): Promise<string> {
  const d = await nodeMkdtemp(underTmpdir(prefix))
  made.add(d)
  return d
}

/** Remove every folder made through this module so far. Safe to call twice. */
export function removeTempDirs(): void {
  for (const d of made) {
    try { rmSync(d, { recursive: true, force: true }) } catch {}
  }
  made.clear()
}
