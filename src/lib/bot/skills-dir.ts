// Where skills live: `.agents/skills/` (https://agents.md layout), with `.claude/skills` a
// relative symlink to it, because Claude Code reads skills only from `.claude/skills` today
// (checked on 2.1.334: `.agents/skills` alone is not found; the symlink is).
//
// A bot made before this keeps its real `.claude/skills/` folder; nothing moves it.

import { lstat, mkdir, readlink, stat, symlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

/** The skills folder, relative to a bot's (or the harness's) folder. */
const SKILLS_DIR = join('.agents', 'skills')
/** Where Claude Code looks, relative to the same folder. */
const CLAUDE_SKILLS_DIR = join('.claude', 'skills')
/** What `.claude/skills` points at: relative, so the folder can move or be copied. */
const CLAUDE_SKILLS_LINK = join('..', '.agents', 'skills')

async function isDirectory(p: string): Promise<boolean> {
  return (await stat(p).catch(() => null))?.isDirectory() ?? false
}

/** The harness's own skills folder, or null. Older checkouts have only `.claude/skills`. */
export async function harnessSkillsDir(harnessDir: string): Promise<string | null> {
  for (const rel of [SKILLS_DIR, CLAUDE_SKILLS_DIR]) {
    const p = join(harnessDir, rel)
    if (await isDirectory(p)) return p
  }
  return null
}

/**
 * Make sure the bot has a skills folder Claude Code will read, and return `<bot>/.claude/skills`,
 * the path to write skills through.
 *   - a real `.claude/skills/` folder (an older bot): used as it is;
 *   - `.claude/skills` a link: kept, and what it points at is made if missing;
 *   - neither: `.agents/skills/` is made, and `.claude/skills` linked to it.
 */
export async function ensureBotSkillsDir(botDir: string): Promise<string> {
  const link = join(botDir, CLAUDE_SKILLS_DIR)
  const st = await lstat(link).catch(() => null)
  if (st?.isSymbolicLink()) {
    await mkdir(resolve(dirname(link), await readlink(link)), { recursive: true })
  } else if (st) {
    if (!st.isDirectory()) throw new Error(`${link} is not a folder`)
  } else {
    await mkdir(join(botDir, SKILLS_DIR), { recursive: true })
    await mkdir(dirname(link), { recursive: true })
    await symlink(CLAUDE_SKILLS_LINK, link).catch((err: unknown) => {
      if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') throw err
    })
  }
  return link
}
