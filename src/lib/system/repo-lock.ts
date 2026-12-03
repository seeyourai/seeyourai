// Cross-process repo lock. Several bots can share one repo, and their syncs are
// independent processes: two git-mutating operations at once can corrupt .git, not just
// conflict on files. Keyed by the repo toplevel, so every bot's subfolder gets the same
// lock. mkdir is atomic on POSIX, so no extra binary is needed.

import { mkdir, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { topLevel } from './git.ts'
import type { Logger } from '../core/log.ts'
import { sleep } from './proc.ts'

async function lockDir(botDir: string): Promise<string | null> {
  const root = await topLevel(botDir)
  if (!root) return null // not a repo — nothing to lock
  return join(root, '.git', 'seeyourai-sync.lock')
}


async function repoLock(botDir: string, log?: Logger): Promise<void> {
  const dir = await lockDir(botDir)
  if (!dir) return
  let waited = 0
  for (;;) {
    try {
      await mkdir(dir)
      return
    } catch {
      waited += 1
      if (waited > 60) {
        await log?.(`repo lock held >60s (stale lock from a crashed process?) — proceeding anyway: ${dir}`)
        return
      }
      await sleep(1000)
    }
  }
}

async function repoUnlock(botDir: string): Promise<void> {
  const dir = await lockDir(botDir)
  if (!dir) return
  await rmdir(dir).catch(() => {})
}

export async function withRepoLock<T>(botDir: string, fn: () => Promise<T>, log?: Logger): Promise<T> {
  await repoLock(botDir, log)
  try {
    return await fn()
  } finally {
    await repoUnlock(botDir)
  }
}
