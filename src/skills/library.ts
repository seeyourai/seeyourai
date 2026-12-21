// The skills library: `<brain>/skills/<name>/SKILL.md`, the standard skill format. A skill there
// does nothing until a bot switches it on. The switch is one plain line in the bot's declaration:
//   BOT_SKILLS=garden-log,release-notes
// At each launch commands/bot-folder.ts links the switched-on ones into the bot, like the harness's
// own skills. Nothing is on by default.

import { readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { brainRoot } from '../brain/brain-root.ts'
import { botEnvPath } from '../lib/core/declared.ts'
import { parseEnvFile, setLiveEnvLine } from '../lib/core/env-file.ts'
import { frontmatter } from '../lib/core/frontmatter.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'

export const SKILLS_KEY = 'BOT_SKILLS'
const SKILL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export interface LibrarySkill { name: string; description: string }

export const librarySkillsDir = (home: string, env?: Readonly<Record<string, string | undefined>>): string => join(brainRoot(home, env), 'skills')

/** Every folder in the library that holds a SKILL.md, by name. */
export async function listLibrarySkills(home: string, env?: Readonly<Record<string, string | undefined>>): Promise<LibrarySkill[]> {
  const dir = librarySkillsDir(home, env)
  const out: LibrarySkill[] = []
  for (const name of (await readdir(dir).catch(() => [] as string[])).sort()) {
    if (!SKILL_NAME_RE.test(name)) continue
    const text = await readFile(join(dir, name, 'SKILL.md'), 'utf8').catch(() => null)
    if (text === null || !(await stat(join(dir, name)).then(s => s.isDirectory(), () => false))) continue
    out.push({ name, description: frontmatter(text).description || '' })
  }
  return out
}

/** The names a bot's BOT_SKILLS lists: commas or spaces, valid names only, each once. */
export function parseSkillList(value: string | undefined): string[] {
  return [...new Set((value ?? '').split(/[\s,]+/).filter(n => SKILL_NAME_RE.test(n)))]
}

/** Switch one library skill on or off in a bot's declaration; answers the list now on. */
export async function setBotSkill(botsDir: string, bot: string, skill: string, on: boolean): Promise<string[]> {
  if (!SKILL_NAME_RE.test(skill)) throw new Error(`not a skill name: ${skill}`)
  const f = botEnvPath(botsDir, bot)
  const text = await readFile(f, 'utf8').catch(() => null)
  if (text === null) throw new Error(`no such agent: ${bot}`)
  const now = parseSkillList(parseEnvFile(text)[SKILLS_KEY])
  const next = on ? [...new Set([...now, skill])] : now.filter(n => n !== skill)
  await writeFileAtomic(f, setLiveEnvLine(text, SKILLS_KEY, next.length ? next.join(',') : null), { mode: 0o600 })
  return next
}

export interface SkillLibrary {
  /** `<brain>/skills`. */
  dir: string
  list(): Promise<LibrarySkill[]>
  /** The names an agent's declaration has switched on, whether or not the library has them. */
  on(env: Readonly<Record<string, string | undefined>>): string[]
  /** Switch one on or off in an agent's declaration. It applies when the agent next starts. Answers the list now on. */
  set(botsDir: string, bot: string, skill: string, on: boolean): Promise<string[]>
}

/** The skills library of the brain at `home`. */
export const skillLibrary = (home: string, env?: Readonly<Record<string, string | undefined>>): SkillLibrary => ({
  dir: librarySkillsDir(home, env),
  list: () => listLibrarySkills(home, env),
  on: raw => parseSkillList(raw[SKILLS_KEY]),
  set: setBotSkill,
})
