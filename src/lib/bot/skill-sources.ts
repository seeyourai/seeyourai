// Which skills an agent will load, and where each one comes from. Read-only, and only the
// specific folders named here are read (never the home folder as a whole):
//   built-in   the skills seeyourai links into the agent's skills folder (links that point outside the agent)
//   brain      the agent's own `.claude/skills` and `.agents/skills`, and what the brain's library switched on for it
//   shared     `<brain>/shared/skills`, when a brain has that tier
//   user       `~/.claude/skills`, without its `synced/` folder
//   synced     `~/.claude/skills/synced` and `~/.claude/plugins/synced`: what the claude.ai account brings
//   plugin     the installed plugins' skills, from `~/.claude/plugins/installed_plugins.json`
// The order is the order a clash is settled in: the first copy of a name wins.
// An agent on another tool (Antigravity, Grok, Codex) reads `.agents/skills` only (Grok also `.grok/skills`),
// so it gets those, not the Claude Code ones.

import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { frontmatter } from './inspect.ts'
import { botEnvPath, botsDirOf, resolveBotRef } from './bot-roster.ts'
import { parseEnvFile } from './env-file.ts'
import { brainRoot } from '../core/brain-root.ts'
import { readUsage } from './skill-usage.ts'
import { harnessOf, type HarnessKind } from '../harness/harness.ts'
import { SKILL_SOURCES, type SkillSource, type SkillSourcesReport, type SourcedSkill, type SyncState } from './skill-source-types.ts'

async function names(dir: string): Promise<string[]> {
  return (await readdir(dir).catch(() => [] as string[])).sort()
}

async function isDir(p: string): Promise<boolean> {
  return (await stat(p).catch(() => null))?.isDirectory() ?? false
}

/** One skills folder: each subfolder with a SKILL.md is a skill. A folder with none is fine (nothing). */
async function scan(dir: string, source: SkillSource, o: { skip?: string; via?: string; errors: string[]; builtIn?: (real: string) => boolean }): Promise<SourcedSkill[]> {
  const out: SourcedSkill[] = []
  for (const entry of await names(dir)) {
    if (entry === o.skip) continue
    const path = join(dir, entry, 'SKILL.md')
    const text = await readFile(path, 'utf8').catch(() => null)
    if (text === null) continue
    const fm = frontmatter(text)
    const real = await realpath(join(dir, entry)).catch(() => join(dir, entry))
    out.push({
      name: fm.name || entry,
      source: o.builtIn?.(real) ? 'built-in' : source,
      path,
      description: fm.description || '',
      ...(o.via ? { via: o.via } : {}),
      ...(source === 'brain' && fm.origin === 'agent' ? { agentWritten: { written: fm.written || null, patched: fm.patched || null } } : {}),
      wins: true,
    })
  }
  return out
}

/** A flag from the settings files, later files overriding earlier ones. */
async function settingFlag(files: string[], key: string): Promise<SyncState> {
  let state: SyncState = 'not set'
  for (const f of files) {
    const text = await readFile(f, 'utf8').catch(() => null)
    if (text === null) continue
    try {
      const v = (JSON.parse(text) as Record<string, unknown>)[key]
      if (typeof v === 'boolean') state = v ? 'on' : 'off'
    } catch { /* a settings file that is not JSON says nothing */ }
  }
  return state
}

export interface SkillSourceInput {
  bot: string
  /** The agent's folder. */
  botDir: string
  /** The user's home folder for Claude Code (`~`). */
  userHome: string
  /** The seeyourai home, for the brain's location. */
  seeyouraiHome: string
  harness: HarnessKind
  env?: Readonly<Record<string, string | undefined>>
  now?: () => number
}

export async function skillSourcesOf(i: SkillSourceInput): Promise<SkillSourcesReport> {
  const errors: string[] = []
  const claude = i.harness === 'claude-code' || i.harness === 'claude-agent-sdk'
  const brain = brainRoot(i.seeyouraiHome, i.env)
  const library = await realpath(join(brain, 'skills')).catch(() => join(brain, 'skills'))
  const botReal = await realpath(i.botDir).catch(() => i.botDir)
  // A link into the brain's library is the agent's own choice (brain); a link to anywhere else outside the agent is seeyourai's.
  const builtIn = (real: string): boolean => !real.startsWith(`${botReal}/`) && !real.startsWith(`${library}/`)

  const found: SourcedSkill[] = []
  const seenDirs = new Set<string>()
  const brainDirs = [join(i.botDir, '.claude', 'skills'), join(i.botDir, '.agents', 'skills'), ...(i.harness === 'grok' ? [join(i.botDir, '.grok', 'skills')] : [])]
  const reading = claude ? brainDirs.slice(0, 2) : [brainDirs[1]!, ...brainDirs.slice(2)]
  for (const d of reading) {
    const real = await realpath(d).catch(() => null) // `.claude/skills` is usually a link to `.agents/skills`: one folder, read once
    if (!real || seenDirs.has(real)) continue
    seenDirs.add(real)
    found.push(...await scan(d, 'brain', { errors, builtIn }))
  }
  const read: SkillSource[] = ['built-in', 'brain']
  let sync: SkillSourcesReport['sync'] = null
  if (claude) {
    read.push('shared', 'user', 'synced', 'plugin')
    for (const shared of new Set([join(dirname(i.botDir), 'shared', 'skills'), join(brain, 'shared', 'skills')])) {
      const real = await realpath(shared).catch(() => null)
      if (!real || seenDirs.has(real)) continue
      seenDirs.add(real)
      found.push(...await scan(shared, 'shared', { errors }))
    }
    const userSkills = join(i.userHome, '.claude', 'skills')
    found.push(...await scan(userSkills, 'user', { skip: 'synced', errors }))
    found.push(...await scan(join(userSkills, 'synced'), 'synced', { errors }))
    const pluginSynced = join(i.userHome, '.claude', 'plugins', 'synced')
    found.push(...await scan(pluginSynced, 'synced', { errors }))
    for (const p of await names(pluginSynced)) if (await isDir(join(pluginSynced, p, 'skills'))) found.push(...await scan(join(pluginSynced, p, 'skills'), 'synced', { via: p, errors }))
    found.push(...await pluginSkills(i.userHome, errors))
    const files = [join(i.userHome, '.claude', 'settings.json'), join(i.botDir, '.claude', 'settings.json'), join(i.botDir, '.claude', 'settings.local.json')]
    sync = { skills: await settingFlag(files, 'syncClaudeAiSkills'), plugins: await settingFlag(files, 'syncClaudeAiPlugins') }
  } else {
    read.splice(2)
  }

  // Settle clashes: the first copy in source order wins. A plugin's skill is called `<plugin>:<name>`, so it clashes only with the same plugin's.
  const order = (s: SourcedSkill) => SKILL_SOURCES.indexOf(s.source)
  const skills = found.map((s, n) => ({ s, n })).sort((a, b) => order(a.s) - order(b.s) || a.n - b.n).map(x => x.s)
  const winners = new Map<string, SourcedSkill>()
  const clashMap = new Map<string, SourcedSkill[]>()
  for (const s of skills) {
    const key = s.source === 'plugin' && s.via ? `${s.via.split('@')[0]}:${s.name}` : s.name
    const w = winners.get(key)
    if (!w) { winners.set(key, s); continue }
    s.wins = false
    s.shadowedBy = w.source
    clashMap.set(key, [...(clashMap.get(key) ?? [w]), s])
  }
  const clashes = [...clashMap].map(([name, list]) => ({ name, winner: list[0]!.source, others: list.slice(1).map(s => s.source) }))
  const usage = await readUsage(i.seeyouraiHome, i.bot, (i.now ?? Date.now)(), claude)
  if (usage.tracked) for (const s of skills) { if (!s.wins) continue; const u = usage.bySkill.get(s.source === 'plugin' && s.via ? `${s.via.split('@')[0]}:${s.name}` : s.name) ?? usage.bySkill.get(s.name); s.lastUsed = u?.lastUsed ?? null; s.uses30d = u?.uses30d ?? 0 }
  return { bot: i.bot, harness: i.harness, skills, read, clashes, sync, errors, usage: { tracked: usage.tracked, coveredFrom: usage.coveredFrom } }
}

/** The installed plugins' skills, from the plugin list Claude Code keeps. Absent is normal. */
async function pluginSkills(userHome: string, errors: string[]): Promise<SourcedSkill[]> {
  const manifest = join(userHome, '.claude', 'plugins', 'installed_plugins.json')
  let parsed: { plugins?: Record<string, Array<{ installPath?: string }>> }
  try {
    parsed = JSON.parse(await readFile(manifest, 'utf8'))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') errors.push(`unreadable plugin list: ${(e as Error).message}`)
    return []
  }
  const out: SourcedSkill[] = []
  for (const [plugin, installs] of Object.entries(parsed.plugins ?? {})) {
    for (const install of installs ?? []) {
      if (install?.installPath) out.push(...await scan(join(install.installPath, 'skills'), 'plugin', { via: plugin, errors }))
    }
  }
  return out
}

/** The same for an agent known by name: its folder and tool come from the roster and its declaration. */
export async function skillSourcesForBot(bot: string, o: { seeyouraiHome: string; userHome: string; botsDir?: string; env?: Readonly<Record<string, string | undefined>> }): Promise<SkillSourcesReport | null> {
  const ref = await resolveBotRef(bot, { botsDir: o.botsDir, seeyouraiHome: o.seeyouraiHome, includeDeclared: true })
  if (!ref) return null
  const raw = parseEnvFile(await readFile(botEnvPath(botsDirOf(o.seeyouraiHome), ref.name), 'utf8').catch(() => ''))
  return skillSourcesOf({ bot: ref.name, botDir: ref.dir, userHome: o.userHome, seeyouraiHome: o.seeyouraiHome, harness: harnessOf(raw).harness.kind, env: o.env })
}
