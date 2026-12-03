// What a bot can DO: its skills, MCP servers and memories, read from its folder, so a bot
// that is down has the same answer.
//
// Secrets: no value is read out of an env or config file. An MCP server's `env` keys are
// listed by NAME only.

import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isSecretKey } from '../../commands/bots.ts'
import { botEnvPath, botsDirOf } from './bot-roster.ts'

export interface SkillInfo {
  name: string
  description: string
  source: 'project' | 'user' | 'plugin'
  path: string
  via?: string // for source:'plugin' — which plugin supplied it ("telegram@claude-plugins-official")
}

// An invocable `/name` in a session. Skills are invocable by name, so every
// SkillInfo yields one; `builtin` entries are shipped inside Claude Code itself
// and exist on no disk we can scan (see BUILTIN_COMMANDS).
export interface CommandInfo {
  name: string // WITHOUT the leading slash
  description: string
  source: 'project' | 'user' | 'plugin' | 'builtin'
}

export interface McpServerInfo {
  name: string
  command: string // "bun server.ts" — argv joined, for display
  source: string // which file declared it
  envKeys: string[] // NAMES only; values never read
  transport: 'stdio' | 'http' | 'sse' | 'unknown'
}

export interface MemoryInfo {
  name: string
  description: string
  type: string
}

export interface ChannelInfo {
  name: string // "plugin:telegram@claude-plugins-official" | "server:web"
  kind: 'plugin' | 'server' | 'flag'
  provides: string // MCP tool surface it brings, for display
}

export interface BotInventory {
  bot: string
  dir: string
  skills: SkillInfo[]
  commands: CommandInfo[]
  mcpServers: McpServerInfo[]
  channels: ChannelInfo[]
  memories: MemoryInfo[]
  counts: { skills: number; commands: number; mcpServers: number; memories: number; schedules: number; channels: number }
  // The dashboard must not imply this list is exhaustive: account-level
  // connectors (Gmail, Calendar, Drive…) are granted to the Claude account,
  // not declared in any file here, so they cannot be enumerated locally.
  note: string
  errors: string[] // non-fatal scan problems, surfaced rather than swallowed
}

// Minimal YAML-frontmatter reader: we only need scalar `key: value` pairs from
// the top block, which is all SKILL.md and memory files use. Avoids pulling a
// YAML dependency into the daemon for three fields.
export function frontmatter(text: string): Record<string, string> {
  if (!text.startsWith('---')) return {}
  const end = text.indexOf('\n---', 3)
  if (end === -1) return {}
  const out: Record<string, string> = {}
  for (const line of text.slice(3, end).split('\n')) {
    const m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line.trim())
    if (!m) continue
    let v = m[2]!.trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    out[m[1]!] = v
  }
  return out
}

async function readDirSafe(dir: string): Promise<string[]> {
  try {
    return await readdir(dir)
  } catch {
    return []
  }
}

// A skill is a folder containing SKILL.md; its name/description come from the
// frontmatter, falling back to the folder name so a malformed skill still shows
// up (an invisible skill is worse than an unlabeled one).
async function scanSkills(dir: string, source: SkillInfo['source'], errors: string[]): Promise<SkillInfo[]> {
  const out: SkillInfo[] = []
  for (const entry of await readDirSafe(dir)) {
    const path = join(dir, entry, 'SKILL.md')
    try {
      const fm = frontmatter(await readFile(path, 'utf8'))
      out.push({
        name: fm.name || entry,
        description: fm.description || '',
        source,
        path,
      })
    } catch {
      // Not a skill folder (no SKILL.md) — silently skip; only report if the
      // entry looked like a skill but could not be read.
      try {
        if ((await stat(join(dir, entry))).isDirectory() && (await readDirSafe(join(dir, entry))).includes('SKILL.md')) {
          errors.push(`unreadable skill: ${path}`)
        }
      } catch { /* entry vanished mid-scan */ }
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

// A plugin's skills are at <installPath>/skills/<name>/, not in any .claude/skills dir.
// A bot's own `.claude/skills` may be a link to its `.agents/skills/`; readdir follows it.
// `installed_plugins.json` says what is installed (the `marketplaces/` tree is the whole
// catalog). Entries are scope:"user", so BOT_CMD is no filter.
async function scanPluginSkills(homeDir: string, errors: string[]): Promise<SkillInfo[]> {
  const manifest = join(homeDir, '.claude', 'plugins', 'installed_plugins.json')
  let parsed: { plugins?: Record<string, Array<{ installPath?: string }>> }
  try {
    parsed = JSON.parse(await readFile(manifest, 'utf8'))
  } catch (e) {
    // Absent is normal (no plugins installed); malformed is worth surfacing.
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
      errors.push(`unreadable plugin manifest ${manifest}: ${(e as Error).message}`)
    }
    return []
  }
  const out: SkillInfo[] = []
  for (const [plugin, installs] of Object.entries(parsed.plugins ?? {})) {
    for (const install of installs ?? []) {
      if (!install?.installPath) continue
      for (const s of await scanSkills(join(install.installPath, 'skills'), 'plugin', errors)) {
        out.push({ ...s, via: plugin })
      }
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

// Commands that ship INSIDE Claude Code and are on no disk. Only ones checked to exist; the
// inventory's `note` says the list is not complete.
export const BUILTIN_COMMANDS: CommandInfo[] = [
  { name: 'clear', description: 'Clear conversation history and free context', source: 'builtin' },
  { name: 'compact', description: 'Summarize and compact the conversation (takes optional focus instructions)', source: 'builtin' },
  { name: 'config', description: 'Open the config panel', source: 'builtin' },
  { name: 'context', description: 'Show what is currently occupying the context window', source: 'builtin' },
  { name: 'cost', description: 'Show token usage and cost for this session', source: 'builtin' },
  { name: 'doctor', description: 'Check the health of the Claude Code installation', source: 'builtin' },
  { name: 'help', description: 'List available commands', source: 'builtin' },
  { name: 'model', description: 'Show or change the model for this session', source: 'builtin' },
  { name: 'status', description: 'Show session status (model, account, connections)', source: 'builtin' },
]

// Every skill is `/<name>`, a plugin's `/<plugin>:<name>`, which is how a session resolves
// it. A local skill wins over a built-in of the same name, as it does in the session.
export function commandsFromSkills(skills: SkillInfo[]): CommandInfo[] {
  const out: CommandInfo[] = skills.map(s => ({
    name: s.source === 'plugin' && s.via ? `${s.via.split('@')[0]}:${s.name}` : s.name,
    description: s.description,
    source: s.source,
  }))
  const taken = new Set(out.map(c => c.name))
  for (const b of BUILTIN_COMMANDS) if (!taken.has(b.name)) out.push(b)
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

function transportOf(cfg: Record<string, unknown>): McpServerInfo['transport'] {
  const t = typeof cfg.type === 'string' ? cfg.type.toLowerCase() : ''
  if (t === 'http' || t === 'sse' || t === 'stdio') return t
  if (typeof cfg.url === 'string') return 'http'
  if (typeof cfg.command === 'string') return 'stdio'
  return 'unknown'
}

async function scanMcpFile(path: string, errors: string[]): Promise<McpServerInfo[]> {
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch {
    return [] // absent is normal, not an error
  }
  let parsed: { mcpServers?: Record<string, Record<string, unknown>> }
  try {
    parsed = JSON.parse(raw)
  } catch (e) {
    errors.push(`invalid JSON in ${path}: ${(e as Error).message}`)
    return []
  }
  const servers = parsed.mcpServers ?? {}
  return Object.entries(servers).map(([name, cfg]) => {
    const args = Array.isArray(cfg.args) ? (cfg.args as unknown[]).map(String) : []
    const command = typeof cfg.url === 'string'
      ? String(cfg.url)
      : [typeof cfg.command === 'string' ? cfg.command : '', ...args].filter(Boolean).join(' ')
    // Env VALUES are never read — only the key names, and secret-looking keys
    // are marked so the UI can show that a token is required without showing it.
    const envKeys = cfg.env && typeof cfg.env === 'object'
      ? Object.keys(cfg.env as Record<string, unknown>).map(k => (isSecretKey(k) ? `${k} (secret)` : k))
      : []
    return { name, command, source: path, envKeys, transport: transportOf(cfg) }
  }).sort((a, b) => a.name.localeCompare(b.name))
}

async function scanMemories(dir: string): Promise<MemoryInfo[]> {
  const out: MemoryInfo[] = []
  for (const f of await readDirSafe(dir)) {
    if (!f.endsWith('.md') || f === 'MEMORY.md') continue
    try {
      const fm = frontmatter(await readFile(join(dir, f), 'utf8'))
      out.push({
        name: fm.name || f.replace(/\.md$/, ''),
        description: fm.description || '',
        // `type` lives under a metadata: block, which the flat frontmatter
        // reader sees as a plain key when written inline; fall back to the
        // filename convention (feedback_*, user_*, project_*, reference_*).
        type: fm.type || f.split('_')[0]!.replace(/\.md$/, ''),
      })
    } catch { /* unreadable memory — skip */ }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

// Channels/MCP surface declared on the launch command line in the bot's .env
// (BOT_CMD). ONLY that one key is read out of the env file — it holds no
// secrets, whereas its neighbours (TELEGRAM_BOT_TOKEN…) do.
function channelsFromBotCmd(cmd: string): ChannelInfo[] {
  const out: ChannelInfo[] = []
  for (const m of cmd.matchAll(/(?:^|\s)(plugin:[\w.-]+@[\w.-]+|server:[\w.-]+)/g)) {
    const name = m[1]!
    const short = name.replace(/^plugin:/, '').replace(/^server:/, '').split('@')[0]!
    out.push({
      name,
      kind: name.startsWith('plugin:') ? 'plugin' : 'server',
      provides: `mcp__${name.startsWith('plugin:') ? `plugin_${short}_${short}` : short}__*`,
    })
  }
  if (/(^|\s)--chrome(\s|$)/.test(cmd)) {
    out.push({ name: '--chrome', kind: 'flag', provides: 'mcp__claude-in-chrome__*' })
  }
  return out
}

async function readBotCmd(seeyouraiHome: string, bot: string): Promise<string> {
  try {
    const text = await readFile(botEnvPath(botsDirOf(seeyouraiHome), bot), 'utf8')
    // Match BOT_CMD only — never iterate the file's other keys.
    const m = /^BOT_CMD=(.*)$/m.exec(text)
    if (!m) return ''
    return m[1]!.trim().replace(/^['"]|['"]$/g, '')
  } catch {
    return ''
  }
}

export async function inventoryBot(
  bot: string,
  dir: string,
  homeDir: string,
  seeyouraiHome: string,
): Promise<BotInventory> {
  const errors: string[] = []
  const [projectSkills, userSkills, pluginSkills, projectMcp, memories, schedules, botCmd] = await Promise.all([
    scanSkills(join(dir, '.claude', 'skills'), 'project', errors),
    scanSkills(join(homeDir, '.claude', 'skills'), 'user', errors),
    scanPluginSkills(homeDir, errors),
    scanMcpFile(join(dir, '.mcp.json'), errors),
    scanMemories(join(dir, 'memory')),
    readDirSafe(join(dir, 'schedules')).then(f => f.filter(x => x.endsWith('.md'))),
    readBotCmd(seeyouraiHome, bot),
  ])

  const skills = [...projectSkills, ...userSkills, ...pluginSkills]
  const commands = commandsFromSkills(skills)
  const channels = channelsFromBotCmd(botCmd)
  return {
    bot,
    dir,
    skills,
    commands,
    mcpServers: projectMcp,
    channels,
    memories,
    counts: {
      skills: skills.length,
      commands: commands.length,
      mcpServers: projectMcp.length,
      memories: memories.length,
      schedules: schedules.length,
      channels: channels.length,
    },
    note: 'Locally-declared surface only, and NOT exhaustive. Account-level connectors (Gmail, '
      + 'Calendar, Drive) are granted to the Claude account rather than declared in a file here. '
      + 'Many skills and slash commands ship inside Claude Code itself and exist on no disk that '
      + 'can be scanned — the built-in commands listed are a curated subset, not a full list. '
      + 'The complete set is only visible from inside a running session.',
    errors,
  }
}
