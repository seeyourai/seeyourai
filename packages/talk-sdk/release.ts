// WHAT A VERSION IS. The talk SDK has no version of its own: a release of seeyourai is a git tag
// (`vYYYY.M.N`, the N-th release that month; `vYYYY.M.N-beta.K` a pre-release:
// src/lib/core/release-version.ts), and the SDK built at that tag carries that version. Nothing in the
// tree holds it.
//
// To release: on main, at the commit to release, tag the next `vYYYY.M.N` (this month's last
// release tag + 1, or `.1` for the month's first: v2026.12.1, v2026.12.2, v2027.1.1) and push the
// tag. A build at that commit is the release (build.ts); at any other commit it is
// `<last tag>-dev+<sha>`, and an app's check refuses it.
//
// What a build IS is told by its version and by the sha256 of the sources it was made from
// (sourceHash, in dist/build.json). The host reports both (app talk API /health), and an app's
// `talk-sdk check` compares its tarball's with them.
//
// Node APIs only: the `talk-sdk` command bundles this.

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Everything the package is made of, from the repo root: a change here is a change to the SDK.
 * Its own code is packages/talk-sdk. The rest are small rules it shares with the harness's
 * server, which also uses them, so they stay in src/.
 */
export const SDK_SOURCES = [
  'packages/talk-sdk', 'docs/talk-sdk.md',
  'src/lib/voice/speech-text.ts', 'src/lib/channels/chat-markers.ts', 'src/lib/channels/chat-reactions.ts', 'src/lib/bot/bot-name.ts', 'src/lib/core/release-version.ts', 'src/lib/core/semver-order.ts',
]

/** The source files git tracks, relative to `root`, sorted. Not the file system: a stray file is no source. */
export function sourceFiles(root: string): string[] {
  const r = spawnSync('git', ['ls-files', '-z', '--', ...SDK_SOURCES], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  if (r.status !== 0) throw new Error(`git ls-files failed in ${root}: ${r.stderr || r.error?.message || ''}`)
  return r.stdout.split('\0').filter(Boolean).sort()
}

/** sha256 over every tracked source file's path and (working-tree) contents. */
export function sourceHash(root: string): string {
  const h = createHash('sha256')
  for (const f of sourceFiles(root)) {
    h.update(f).update('\0')
    h.update(createHash('sha256').update(readFileSync(join(root, f))).digest('hex')).update('\n')
  }
  return h.digest('hex')
}
