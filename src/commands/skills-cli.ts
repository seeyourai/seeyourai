// `seeyourai skills list|on|off`: the skills library in your brain and which bots have each skill
// switched on (lib/bot/library-skills.ts). The change is a line in the bot's declaration; it takes
// effect when the bot next starts, because the skills are linked into its folder at launch.

import { botsDirOf } from '../lib/bot/bot-roster.ts'
import { listLibrarySkills, parseSkillList, setBotSkill, SKILLS_KEY } from '../lib/bot/library-skills.ts'
import { librarySkillsDir } from '../lib/bot/library-skills.ts'
import { readDeclared } from '../lib/bot/bot-roster.ts'
import { homedir } from 'node:os'
import { skillSourcesForBot } from '../lib/bot/skill-sources.ts'
import { SOURCE_LABEL, type SkillSourcesReport } from '../lib/bot/skill-source-types.ts'

export interface SkillsCliDeps { home: string; env: Readonly<Record<string, string | undefined>>; /** The user's home for Claude Code's folders (tests pass a temp one). */ userHome?: string }

const USAGE = 'usage: seeyourai skills list [--bot <agent>] [--json] | on <skill> <bot> | off <skill> <bot>'

/** The sources view as text: one row per skill, then the clashes and the sync settings. */
export function renderSkillSources(r: SkillSourcesReport): string {
  const lines = [`Skills ${r.bot} will load (runs on ${r.harness}); the first copy of a name wins:`]
  if (!r.skills.length) lines.push('  none found')
  for (const s of r.skills) {
    const src = (s.via ? `${s.source} (${s.via})` : s.source).padEnd(26)
    lines.push(`  ${s.name.padEnd(22)} ${src} ${s.wins ? '' : `[shadowed by ${s.shadowedBy}] `}${s.path}${s.description ? `\n      ${s.description}` : ''}`)
  }
  for (const c of r.clashes) lines.push(`Clash: ${c.name} is in ${[c.winner, ...c.others].join(', ')}; the ${c.winner} copy wins.`)
  if (r.sync) lines.push(`claude.ai sync: skills ${r.sync.skills}, plugins ${r.sync.plugins} (syncClaudeAiSkills, syncClaudeAiPlugins).`)
  lines.push(`Read for this agent: ${r.read.map(k => SOURCE_LABEL[k]).join('; ')}.`)
  for (const e of r.errors) lines.push(`Problem: ${e}`)
  return lines.join('\n')
}

function flagsOf(args: string[]): { rest: string[]; json: boolean; bot?: string } | null {
  const rest: string[] = []
  let json = false
  let bot: string | undefined
  for (let n = 0; n < args.length; n++) {
    const a = args[n]!
    if (a === '--json') json = true
    else if (a === '--bot') { bot = args[++n]; if (!bot) return null }
    else if (a.startsWith('--bot=')) bot = a.slice(6)
    else rest.push(a)
  }
  return { rest, json, bot }
}
export const APPLIES = 'It applies when the agent next starts (seeyourai agent restart <agent>): skills are linked into its folder at launch, and /clear does not do that.'

/** Every bot's switched-on skills, by bot name. */
export async function skillsByBot(home: string): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  for (const { name, env } of (await readDeclared(botsDirOf(home), { sort: true, unreadable: 'skip' })) ?? []) out.set(name, parseSkillList(env[SKILLS_KEY]))
  return out
}

export async function runSkills(args: string[], d: SkillsCliDeps): Promise<{ text: string; code: number }> {
  const flags = flagsOf(args)
  if (!flags) return { text: USAGE, code: 1 }
  args = flags.rest
  const [verb, skill, bot] = args
  if ((!verb || verb === 'list') && flags.bot) {
    if (args.length > 1) return { text: USAGE, code: 1 }
    const r = await skillSourcesForBot(flags.bot, { seeyouraiHome: d.home, userHome: d.userHome ?? homedir(), env: d.env })
    if (!r) return { text: `seeyourai skills: no such agent: ${flags.bot}`, code: 1 }
    return { text: flags.json ? JSON.stringify(r, null, 2) : renderSkillSources(r), code: 0 }
  }
  if ((!verb || verb === 'list') && flags.json) {
    return { text: JSON.stringify(await listLibrarySkills(d.home, d.env), null, 2), code: 0 }
  }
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
