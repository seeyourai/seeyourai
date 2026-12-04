// What the buddy SDK is made of, and the hash that says which build is which. Versions work the
// way the talk SDK's do (packages/talk-sdk/release.ts): a release is a `vYYYY.M.N` tag of
// seeyourai, and the SDK built at that tag carries that version.

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Everything the package is made of, from the repo root. The talk SDK files are there because
 * the talk adapter's types come from them: a change to those types is a change to this SDK.
 */
export const BUDDY_SOURCES = [
  'packages/buddy-sdk',
  'packages/talk-sdk/src/browser/turn-news.ts', 'packages/talk-sdk/src/browser/level.ts',
  'packages/talk-sdk/src/browser/speaker.ts', 'packages/talk-sdk/src/browser/live-chat.ts', 'packages/talk-sdk/src/browser/recorder.ts',
]

/** sha256 over every tracked source file's path and (working-tree) contents. Not the file system: a stray file is no source. */
export function sourceHash(root: string): string {
  const r = spawnSync('git', ['ls-files', '-z', '--', ...BUDDY_SOURCES], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  if (r.status !== 0) throw new Error(`git ls-files failed in ${root}: ${r.stderr || r.error?.message || ''}`)
  const h = createHash('sha256')
  for (const f of r.stdout.split('\0').filter(Boolean).sort()) {
    h.update(f).update('\0')
    h.update(createHash('sha256').update(readFileSync(join(root, f))).digest('hex')).update('\n')
  }
  return h.digest('hex')
}
