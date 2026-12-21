// `agent brain-check`: built-in skill links that point at one build's runtime folder instead of
// `<home>/runtime/current`, so they go stale at the next update and break when old builds go.

import { lstat, readdir, readlink, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { CURRENT, runtimeBuildOf } from '../lib/core/runtime-current.ts'

/** Names of links in the agent's skills folder that point into a build folder of `<home>/runtime/`. */
export async function staleRuntimeLinks(home: string, botDir: string): Promise<string[]> {
  const dir = await realpath(join(botDir, '.claude', 'skills')).catch(() => null)
  if (!dir) return []
  const out: string[] = []
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    const p = join(dir, name)
    if (!(await lstat(p).catch(() => null))?.isSymbolicLink()) continue
    const target = await readlink(p).catch(() => '')
    const build = runtimeBuildOf(home, target)
    if (build && build !== CURRENT) out.push(name)
  }
  return out
}

export function formatStaleLinks(names: string[]): string {
  if (!names.length) return ''
  const many = names.length > 1
  return `${names.join(', ')}: built-in skill link${many ? 's point' : ' points'} into one build's runtime folder, so ${many ? 'they go' : 'it goes'} stale after an update. ${many ? 'They are' : 'It is'} moved to the current runtime at the next launch (seeyourai agent restart).\n`
}
