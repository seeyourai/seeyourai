// `seeyourai skills list|on|off`: the skills library in your brain and which bots have each skill
// switched on (lib/bot/library-skills.ts). The change is a line in the bot's declaration; it takes
// effect when the bot next starts, because the skills are linked into its folder at launch.

import { botsDirOf } from '../lib/bot/bot-roster.ts'
import { listLibrarySkills, parseSkillList, setBotSkill, SKILLS_KEY } from '../lib/bot/library-skills.ts'
import { librarySkillsDir } from '../lib/bot/library-skills.ts'
import { readDeclared } from '../lib/bot/bot-roster.ts'

export interface SkillsCliDeps { home: string; env: Readonly<Record<string, string | undefined>> }

const USAGE = 'usage: seeyourai skills list | on <skill> <bot> | off <skill> <bot>'
export const APPLIES = 'It applies when the agent next starts (seeyourai agent restart <agent>): skills are linked into its folder at launch, and /clear does not do that.'

/** Every bot's switched-on skills, by bot name. */
export async function skillsByBot(home: string): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  for (const { name, env } of (await readDeclared(botsDirOf(home), { sort: true, unreadable: 'skip' })) ?? []) out.set(name, parseSkillList(env[SKILLS_KEY]))
  return out
}

export async function runSkills(args: string[], d: SkillsCliDeps): Promise<{ text: string; code: number }> {
  const [verb, skill, bot] = args
  if (!verb || verb === 'list') {
    const lib = await listLibrarySkills(d.home, d.env)
    const dir = librarySkillsDir(d.home, d.env)
    if (!lib.length) return { text: `No skills in your library yet. Add one as ${dir}/<name>/SKILL.md, then:  seeyourai skills on <name> <bot>`, code: 0 }
    const bots = await skillsByBot(d.home)
    const lines = [`Skills library: ${dir}`]
    for (const s of lib) {
      const on = [...bots].filter(([, l]) => l.includes(s.name)).map(([b]) => b)
      lines.push(`  ${s.name.padEnd(22)} ${on.length ? `on for ${on.join(', ')}` : 'off for every agent'}${s.description ? `  — ${s.description}` : ''}`)
    }
    return { text: lines.join('\n'), code: 0 }
  }
  if ((verb !== 'on' && verb !== 'off') || !skill || !bot || args.length > 3) return { text: USAGE, code: 1 }
  const lib = await listLibrarySkills(d.home, d.env)
  if (verb === 'on' && !lib.some(s => s.name === skill)) {
    return { text: `seeyourai skills: no skill '${skill}' in ${librarySkillsDir(d.home, d.env)} (seeyourai skills list)`, code: 1 }
  }
  try {
    const now = await setBotSkill(botsDirOf(d.home), bot, skill, verb === 'on')
    return { text: `${skill} is ${verb} for ${bot}${now.length ? ` (its library skills: ${now.join(', ')})` : ' (it has no library skills now)'}.\n${APPLIES}`, code: 0 }
  } catch (err) {
    return { text: `seeyourai skills: ${err instanceof Error ? err.message : String(err)}`, code: 1 }
  }
}
