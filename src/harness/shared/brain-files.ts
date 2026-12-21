// What a program other than Claude Code needs in an agent's folder to find the same instructions and skills.

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { harnessSkillsDir } from '../../brain/skills-dir.ts'

/**
 * The harness skills an Antigravity bot gets, copied into its plugin's `skills/` at every launch.
 * Copied, not linked: agy skips a skill whose files are outside the bot's folder (a link out of it,
 * of the folder or of SKILL.md itself), without a word (checked on 1.5.25). `claude-plan-limits`
 * reads the Claude plan, so it is not one of them.
 */
export const SHARED_SKILLS = ['seeyourai'] as const

/**
 * The links an Antigravity bot's folder needs so agy finds what a Claude Code bot has, as
 * [link, target] pairs relative to the folder. agy reads AGENTS.md and GEMINI.md, never CLAUDE.md,
 * and skills from `.agents/skills/`, never `.claude/skills/` (checked on 1.5.25). So:
 *   - instructions only in CLAUDE.md: AGENTS.md links to it. Claude Code still reads CLAUDE.md
 *     alone (it reads AGENTS.md only when there is no CLAUDE.md), so a Claude Code bot is unchanged.
 *   - skills only in a real `.claude/skills/` folder (a bot made before `.agents/skills/`):
 *     `.agents/skills` links to it.
 * `has` says which names exist in the folder (a link counts, even a broken one: not ours to write over).
 */
export function linksNeeded(has: (rel: string) => boolean, claudeSkillsIsRealDir: boolean): Array<[string, string]> {
  const out: Array<[string, string]> = []
  if (has('CLAUDE.md') && !has('AGENTS.md') && !has('GEMINI.md')) out.push(['AGENTS.md', 'CLAUDE.md'])
  if (claudeSkillsIsRealDir && !has('.agents/skills')) out.push(['.agents/skills', '../.claude/skills'])
  return out
}

/** Every file under `dir`, as paths relative to it; none when it is not there. */
export async function filesUnder(dir: string, rel = ''): Promise<string[]> {
  const entries = await readdir(join(dir, rel), { withFileTypes: true }).catch(() => [])
  const out: string[] = []
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) out.push(...(await filesUnder(dir, r)))
    else if (e.isFile()) out.push(r)
  }
  return out
}

/** The harness skills a bot on another tool gets (SHARED_SKILLS), as files under `dest` in its folder: path in the bot's folder → text. */
export async function harnessSkillFiles(harnessDir: string, dest: string): Promise<Record<string, string>> {
  const root = await harnessSkillsDir(harnessDir)
  if (!root) return {}
  const files: Record<string, string> = {}
  for (const name of SHARED_SKILLS) {
    for (const rel of await filesUnder(join(root, name))) {
      files[`${dest}/${name}/${rel}`] = await readFile(join(root, name, rel), 'utf8')
    }
  }
  return files
}
