// A bot's instructions file: what it is for, loaded at every session start.
//
// New bots get AGENTS.md (https://agents.md). Bots made before keep CLAUDE.md, and nothing
// renames it. Claude Code loads AGENTS.md only when the folder has no CLAUDE.md, so a folder
// with either one already has its instructions and is never given the other.
//
// Provisioned bots are the exception: they keep CLAUDE.md (new-agent/provisioned-files.ts says why).

import { lstatSync } from 'node:fs'
import { join } from 'node:path'

/** What a new bot's instructions are written as. */
export const INSTRUCTIONS_FILE = 'AGENTS.md'

/** The names a bot's instructions may have, in the order looked for. */
export const INSTRUCTIONS_FILES = ['AGENTS.md', 'CLAUDE.md'] as const

/** The instructions file this folder already has, or null. A link counts even when it
 *  points nowhere: it is still not ours to write over. */
export function instructionsFileIn(dir: string): string | null {
  for (const name of INSTRUCTIONS_FILES) {
    if (lstatSync(join(dir, name), { throwIfNoEntry: false }) !== undefined) return name
  }
  return null
}
