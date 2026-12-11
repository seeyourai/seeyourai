// `seeyourai skills list|on|off`: the skills library in your brain and which bots have each skill
// switched on (lib/bot/library-skills.ts). The change is a line in the bot's declaration; it takes
// effect when the bot next starts, because the skills are linked into its folder at launch.

import { botsDirOf } from '../lib/bot/bot-roster.ts'
import { listLibrarySkills, parseSkillList, setBotSkill, SKILLS_KEY } from '../lib/bot/library-skills.ts'
import { librarySkillsDir } from '../lib/bot/library-skills.ts'
import { readDeclared } from '../lib/bot/bot-roster.ts'
import { homedir } from 'node:os'
import { skillSourcesForBot } from '../lib/bot/skill-sources.ts'
import { resolveBotRef } from '../lib/bot/bot-roster.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { harnessOf } from '../lib/harness/harness.ts'
import { botEnvPath } from '../lib/bot/bot-roster.ts'
import { readFile } from 'node:fs/promises'
import { archiveSkill, restoreSkill, tidySkills, SkillMoveError } from '../lib/bot/skill-archive.ts'
import { newSkill, patchSkill, skillHistory } from '../lib/bot/skill-write.ts'
import { agentWrittenText, SOURCE_LABEL, usageText, type SkillSourcesReport } from '../lib/bot/skill-source-types.ts'

export interface SkillsCliDeps { home: string; env: Readonly<Record<string, string | undefined>>; /** The user's home for Claude Code's folders (tests pass a temp one). */ userHome?: string; /** The clock; tests pass their own. */ now?: () => number; /** The skill text for new/patch when no --file is given (the CLI reads stdin). */ readStdin?: () => Promise<string> }

const USAGE = 'usage: seeyourai skills list [--bot <agent>] [--json] | on <skill> <bot> | off <skill> <bot> | archive --bot <agent> <skill> | restore --bot <agent> <skill> | tidy --bot <agent> [--dry-run] | new --bot <agent> <skill> --description <line> [--file <path>] | patch --bot <agent> <skill> [--file <path>] | history --bot <agent> <skill>'

/** The sources view as text: one row per skill, then the clashes and the sync settings. */
export function renderSkillSources(r: SkillSourcesReport, nowMs = Date.now()): string {
  const lines = [`Skills ${r.bot} will load (runs on ${r.harness}); the first copy of a name wins:`]
  if (!r.skills.length) lines.push('  none found')
  for (const s of r.skills) {
    const src = (s.via ? `${s.source} (${s.via})` : s.source).padEnd(26)
    lines.push(`  ${s.name.padEnd(22)} ${src} ${s.wins ? '' : `[shadowed by ${s.shadowedBy}] `}${s.path}${s.description ? `\n      ${s.description}` : ''}${s.agentWritten ? `\n      ${agentWrittenText(s)}` : ''}${usageText(s, !!r.usage?.tracked, nowMs) ? `\n      ${usageText(s, true, nowMs)}` : ''}`)
  }
  for (const c of r.clashes) lines.push(`Clash: ${c.name} is in ${[c.winner, ...c.others].join(', ')}; the ${c.winner} copy wins.`)
  if (r.sync) lines.push(`claude.ai sync: skills ${r.sync.skills}, plugins ${r.sync.plugins} (syncClaudeAiSkills, syncClaudeAiPlugins).`)
  lines.push(`Read for this agent: ${r.read.map(k => SOURCE_LABEL[k]).join('; ')}.`)
  for (const e of r.errors) lines.push(`Problem: ${e}`)
  return lines.join('\n')
}

function flagsOf(args: string[]): { rest: string[]; json: boolean; dryRun: boolean; bot?: string; file?: string; description?: string } | null {
  const rest: string[] = []
  let json = false
  let dryRun = false
  let bot: string | undefined
  let file: string | undefined
  let description: string | undefined
  for (let n = 0; n < args.length; n++) {
    const a = args[n]!
    if (a === '--json') json = true
    else if (a === '--dry-run') dryRun = true
    else if (a === '--bot') { bot = args[++n]; if (!bot) return null }
    else if (a.startsWith('--bot=')) bot = a.slice(6)
    else if (a === '--file') { file = args[++n]; if (!file) return null }
    else if (a === '--description') { description = args[++n]; if (description === undefined) return null }
    else rest.push(a)
  }
  return { rest, json, dryRun, bot, file, description }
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
    return { text: flags.json ? JSON.stringify(r, null, 2) : renderSkillSources(r, (d.now ?? Date.now)()), code: 0 }
  }
  if (verb === 'new' || verb === 'patch' || verb === 'history') return write(verb, flags.bot, skill, args.length, flags, d)
  if (verb === 'archive' || verb === 'restore' || verb === 'tidy') return curate(verb, flags.bot, skill, args.length, flags.dryRun, d)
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

/** archive | restore | tidy for one agent. Only the agent's own `.agents/skills` is ever touched; nothing is deleted. */
async function curate(verb: 'archive' | 'restore' | 'tidy', bot: string | undefined, skill: string | undefined, argc: number, dryRun: boolean, d: SkillsCliDeps): Promise<{ text: string; code: number }> {
  if (!bot || (verb === 'tidy' ? argc !== 1 : !skill || argc !== 2) || (dryRun && verb !== 'tidy')) return { text: USAGE, code: 1 }
  const ref = await resolveBotRef(bot, { seeyouraiHome: d.home, includeDeclared: true })
  if (!ref) return { text: `seeyourai skills: no such agent: ${bot}`, code: 1 }
  try {
    if (verb === 'archive') return { text: `Archived ${skill} to ${await archiveSkill(ref.dir, skill!)}. It is not loaded any more (next start); nothing was deleted. Undo: seeyourai skills restore --bot ${ref.name} ${skill}`, code: 0 }
    if (verb === 'restore') return { text: `Restored ${skill} to ${await restoreSkill(ref.dir, skill!, (d.now ?? Date.now)())}. It loads again when the agent next starts.`, code: 0 }
    const raw = parseEnvFile(await readFile(botEnvPath(botsDirOf(d.home), ref.name), 'utf8').catch(() => ''))
    const kind = harnessOf(raw).harness.kind
    const r = await tidySkills({ home: d.home, bot: ref.name, botDir: ref.dir, now: (d.now ?? Date.now)(), dryRun, claude: kind === 'claude-code' || kind === 'claude-agent-sdk' })
    const lines: string[] = []
    if (r.notEnoughData) lines.push(`${ref.name}: ${r.notEnoughData}.`)
    else {
      lines.push(`${ref.name}: ${r.stale.length} of its own skills unused for 30 days${r.stale.length ? ':' : '.'}`)
      for (const s of r.stale) lines.push(`  ${s.name.padEnd(22)} ${s.lastUsed ? `last used ${s.lastUsed}` : 'no use counted in the data'}`)
      if (r.kept.length) lines.push(`Kept (used lately, or written less than 30 days ago): ${r.kept.join(', ')}.`)
      if (dryRun) lines.push(r.stale.length ? `Dry run: nothing moved. To move them: seeyourai skills tidy --bot ${ref.name}` : 'Dry run: nothing to move.')
      else if (r.archived.length) lines.push(`Archived ${r.archived.join(', ')} to .agents/skills-archived (restore with: seeyourai skills restore --bot ${ref.name} <skill>).`)
      for (const e of r.errors) lines.push(`Problem: ${e}`)
    }
    return { text: lines.join('\n'), code: r.errors.length ? 1 : 0 }
  } catch (err) {
    return { text: `seeyourai skills: ${err instanceof SkillMoveError || err instanceof Error ? err.message : String(err)}`, code: 1 }
  }
}

/** new | patch | history: the agent writes and patches its own skills; every old version is kept. */
async function write(verb: 'new' | 'patch' | 'history', bot: string | undefined, skill: string | undefined, argc: number, f: { file?: string; description?: string; dryRun: boolean; json: boolean }, d: SkillsCliDeps): Promise<{ text: string; code: number }> {
  if (!bot || !skill || argc !== 2 || f.dryRun || (verb !== 'new' && f.description !== undefined) || (verb === 'history' && f.file)) return { text: USAGE, code: 1 }
  const ref = await resolveBotRef(bot, { seeyouraiHome: d.home, includeDeclared: true })
  if (!ref) return { text: `seeyourai skills: no such agent: ${bot}`, code: 1 }
  try {
    if (verb === 'history') {
      const h = await skillHistory(ref.dir, skill)
      if (f.json) return { text: JSON.stringify(h, null, 2), code: 0 }
      return { text: h.length ? [`Older versions of ${skill}, newest first:`, ...h.map(v => `  ${v.version}  ${v.path}`)].join('\n') : `${skill}: no older versions saved.`, code: 0 }
    }
    const text = f.file ? await readFile(f.file, 'utf8') : await (d.readStdin ?? (() => Bun.stdin.text()))()
    const now = (d.now ?? Date.now)()
    if (verb === 'new') return { text: `Wrote ${await newSkill(ref.dir, skill, f.description ?? '', text, now)}/SKILL.md (origin: agent). It loads when the agent next starts.`, code: 0 }
    const r = await patchSkill(ref.dir, skill, text, now)
    return { text: `Patched ${r.path}. The old version is kept at ${r.kept}. It applies when the agent next starts.`, code: 0 }
  } catch (err) {
    return { text: `seeyourai skills: ${err instanceof Error ? err.message : String(err)}`, code: 1 }
  }
}
