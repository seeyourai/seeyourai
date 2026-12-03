// Copy a folder as it is. A relative link stays relative: a bot's `.claude/skills ->
// ../.agents/skills` must point into the copy. Node's default (and Bun's) rewrites it to an
// absolute path into the SOURCE, which is wrong for a template and dangling after a move.

import { cpSync } from 'node:fs'
import { cp } from 'node:fs/promises'

export function copyFolderSync(src: string, dst: string): void {
  cpSync(src, dst, { recursive: true, verbatimSymlinks: true })
}

export async function copyFolder(src: string, dst: string): Promise<void> {
  await cp(src, dst, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true })
}
