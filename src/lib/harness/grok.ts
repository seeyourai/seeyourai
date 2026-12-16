// A bot on xAI's Grok Build (`grok`), the pure half: what goes into its folder, what its hooks
// answer, which of its own screens wait for a person, and what must NOT reach it. Experimental
// (docs/AGENT-TOOLS.md#grok-build). It mirrors lib/harness/antigravity.ts: the same agent inbox, the same busy or
// idle state, the same wake line.
//
// How a message reaches it. grok has no channel notifications, so the mail and web servers run in
// "hook" delivery (channels/agent-inbox.ts): each message becomes one file in the bot's agent
// inbox. grok's `Stop` hook takes them from there: a waiting message keeps the turn going (decision
// block, its reason is fed back as a user message). A message that lands while it is idle waits
// until a turn starts: the watchdog types WAKE_LINE when the hooks say it is idle and messages wait
// (decideWake, lib/harness/antigravity.ts), and the Stop hook at the end of that turn hands them over.
//
// 🔴 What it must never do: poll somebody else's Telegram. By default grok imports Claude Code's
// skills, rules, CLAUDE*.md, hooks and MCP servers, and follows `enabledPlugins` into Claude's
// plugins, the Telegram plugin among them. Every launch therefore (applyGrokEnv, renderGrokFiles):
//   - turns each [compat.claude] and [compat.cursor] cell off by environment variable (env beats
//     config.toml), so nothing of Claude Code's is imported;
//   - writes the bot's own MCP servers (mail, web) and `[plugins] disabled` into the project file
//     `<bot folder>/.grok/config.toml`, the one per-process place grok allows for them;
//   - strips TELEGRAM_* from its environment and points TELEGRAM_STATE_DIR at an empty folder, so a
//     Telegram server that did start would find no token (the agent's own telegram server, when it has
//     a token, is written into the project file with its own TELEGRAM_STATE_DIR: harness/hook-telegram.ts);
//   - turns telemetry, crash reports and self-update off.
// And before the launch, `grok inspect --json` is read (it starts no server) and a launch that would
// start an MCP server or plugin that is not the bot's own is refused (unexpectedExtensions).

import type { AgyState, HookAnswer, Pending } from './antigravity.ts'
import { AGENT_INBOX, envelope } from './antigravity.ts'

export const GROK_STATE = 'grok-state.json'
/** The bot's own grok folder (project scope: config, hooks, skills). */
export const GROK_DIR = '.grok'
export const GROK_CONFIG_FILE = `${GROK_DIR}/config.toml`
export const GROK_HOOKS_FILE = `${GROK_DIR}/hooks/seeyourai.json`
export const GROK_SKILLS_DIR = `${GROK_DIR}/skills`

/** The only MCP servers a grok bot starts. */
export const GROK_CHANNELS = ['mail', 'web'] as const

/** Plugin names that are always disabled, whatever else is found. */
const ALWAYS_DISABLED = ['telegram', 'bot-mesh']

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

/** What one hook call answers, given what waits in the inbox. Pure. */
export function decideGrokHook(event: string, payload: Record<string, unknown>, pending: Pending[], now: number): HookAnswer {
  const state = (name: AgyState['state']): AgyState => {
    const s: AgyState = { state: name, at: now }
    const model = str(payload.model) ?? str(payload.modelName) ?? str(payload.modelId)
    const sessionId = str(payload.sessionId)
    if (model) s.model = model
    if (sessionId) s.conversationId = sessionId
    return s
  }
  switch (event) {
    case 'SessionStart':
    case 'StopFailure':
    case 'StopCancelled':
      // A session at rest, or a turn that ended without a Stop: idle, so a waiting message wakes it.
      return { out: {}, state: state('idle'), take: [] }
    case 'UserPromptSubmit':
      return { out: {}, state: state('busy'), take: [] }
    case 'Stop':
      if (pending.length) {
        return { out: { decision: 'block', reason: pending.map(envelope).join('\n\n') }, state: state('busy'), take: pending.map(p => p.name) }
      }
      return { out: {}, state: state('idle'), take: [] }
    default:
      return { out: {}, take: [] }
  }
}

/** The hook events seeyourai registers; only Stop hands messages over. */
export const GROK_HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'Stop', 'StopFailure', 'StopCancelled'] as const
export const GROK_HANDS_OVER = ['Stop']

// ---------------------------------------------------------------------------------------------
// Its own screens that wait for a person (grok 1.0.106). A line typed then answers the screen,
// so nothing is typed while one shows. seeyourai never answers them: the owner does.

export type GrokScreen = 'trust' | 'login'
const GROK_SCREENS: Array<[GrokScreen, RegExp]> = [
  ['trust', /Do you trust the contents of this directory\?/],
  ['login', /Approve in your browser to finish signing in|Open this URL in your browser to approve|Paste your token here/],
]

export function grokScreenOf(screen: string | null | undefined): GrokScreen | null {
  if (!screen) return null
  for (const [name, re] of GROK_SCREENS) if (re.test(screen)) return name
  return null
}

export const GROK_SCREEN_SAYS: Record<GrokScreen, string> = {
  trust: "Grok Build is asking whether to trust this agent's folder.",
  login: 'Grok Build is asking to sign in.',
}

// ---------------------------------------------------------------------------------------------
// Files in the bot's folder

export interface McpServerEntry { command: string; args: string[]; env?: Record<string, string> }

export const tomlStr = (s: string): string => JSON.stringify(s)
const tomlKey = (k: string): string => (/^[A-Za-z0-9_-]+$/.test(k) ? k : tomlStr(k))

/** Render `[mcp_servers.<name>]` TOML sections for project `config.toml` files. */
export function renderMcpServersToml(servers: Record<string, McpServerEntry>): string[] {
  const lines: string[] = []
  for (const [name, s] of Object.entries(servers)) {
    lines.push(`[mcp_servers.${tomlKey(name)}]`)
    lines.push(`command = ${tomlStr(s.command)}`)
    lines.push(`args = [${s.args.map(tomlStr).join(', ')}]`)
    if (s.env && Object.keys(s.env).length) lines.push(`env = { ${Object.entries(s.env).map(([k, v]) => `${tomlKey(k)} = ${tomlStr(v)}`).join(', ')} }`)
    lines.push('')
  }
  return lines
}

/** `.grok/config.toml`: the bot's MCP servers, and the plugins that must not load. */
export function renderGrokConfig(servers: Record<string, McpServerEntry>, disabledPlugins: string[], blocked: string[] = []): string {
  const lines = ['# Written by seeyourai at every start. Edits are overwritten.', '']
  lines.push(...renderMcpServersToml(servers))
  // A project server replaces a same-named one from .mcp.json (the agent's Claude Code days) entirely, so a
  // stub with enabled = false switches that one off without editing .mcp.json, which Claude Code still needs.
  // Grok ignores a stub that has no command.
  for (const name of [...new Set(blocked)].sort()) {
    if (name in servers) continue
    lines.push(`[mcp_servers.${tomlKey(name)}]`, 'command = "true"', 'enabled = false', '')
  }
  lines.push('[plugins]', `disabled = [${[...new Set(disabledPlugins)].sort().map(tomlStr).join(', ')}]`, '')
  return lines.join('\n')
}

/** `.grok/hooks/seeyourai.json`: the hooks that report busy or idle and hand messages over. */
export function renderGrokHooks(o: { launcher: string; botDir: string }): string {
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
  const hooks: Record<string, unknown> = {}
  for (const event of GROK_HOOK_EVENTS) {
    hooks[event] = [{ hooks: [{ type: 'command', command: `${q(o.launcher)} internal grok-hook ${event} ${q(o.botDir)}`, timeout: 10 }] }]
  }
  return `${JSON.stringify({ hooks }, null, 2)}\n`
}

/** The files of the bot's seeyourai setup for grok, relative to its folder. */
export function renderGrokFiles(o: { launcher: string; botDir: string; servers: Record<string, McpServerEntry>; disabledPlugins: string[]; blocked?: string[] }): Record<string, string> {
  return {
    [GROK_CONFIG_FILE]: renderGrokConfig(o.servers, o.disabledPlugins, o.blocked),
    [GROK_HOOKS_FILE]: renderGrokHooks(o),
    [`${GROK_DIR}/.gitignore`]: '*\n',
  }
}

/** The MCP servers of the agent's .mcp.json that grok must not start: all but its own channels, and telegram always. */
export function mcpJsonToBlock(mcpJsonText: string | null): string[] {
  const names = new Set(['telegram'])
  try {
    for (const name of Object.keys(JSON.parse(mcpJsonText ?? '{}')?.mcpServers ?? {})) if (!(GROK_CHANNELS as readonly string[]).includes(name)) names.add(name)
  } catch { /* unreadable: telegram alone */ }
  return [...names].sort()
}

/**
 * The Claude Code plugins grok would follow into, by name, so each can be disabled. Reads what the
 * caller found: `enabledPlugins` keys of Claude's settings files and the ids in its
 * installed_plugins.json ("telegram@claude-plugins-official"), and grok's own `[plugins] enabled`.
 * The names in ALWAYS_DISABLED are included whatever is found.
 */
export function pluginsToDisable(found: { enabledPlugins?: string[]; installed?: string[]; grokEnabled?: string[] }): string[] {
  const names = new Set(ALWAYS_DISABLED)
  for (const id of [...(found.enabledPlugins ?? []), ...(found.installed ?? []), ...(found.grokEnabled ?? [])]) {
    const name = id.split('@')[0]!.split('/').pop()!
    if (name) names.add(name)
  }
  return [...names].sort()
}

// ---------------------------------------------------------------------------------------------
// Environment

/** The compat cells grok has an environment variable for: every Claude and Cursor one. */
export const COMPAT_ENV = ['CLAUDE', 'CURSOR'].flatMap(v => ['SKILLS', 'RULES', 'AGENTS', 'MCPS', 'HOOKS'].map(c => `GROK_${v}_${c}_ENABLED`))

/**
 * What grok is started with; the channel servers it starts inherit it. Env beats config.toml, so
 * these hold whatever the user's own ~/.grok/config.toml says. ~/.grok itself is not touched, and
 * GROK_HOME is not moved: it holds the sign-in, and a copy would fork the token the owner signed in with.
 */
export function applyGrokEnv(env: Record<string, string>, stateDir: string): void {
  env.BOT_CHANNEL_DELIVERY = 'hook'
  env.BOT_AGENT_INBOX = `${stateDir}/${AGENT_INBOX}`
  // Its channels are the project file's servers; Telegram is not one of them.
  delete env.TELEGRAM_BOT_TOKEN
  delete env.TELEGRAM_CHAT_ID
  // Were a Telegram server started anyway, it reads its token from this folder: an empty one.
  env.TELEGRAM_STATE_DIR = `${stateDir}/no-telegram`
  for (const name of COMPAT_ENV) env[name] = '0'
  // Telemetry, crash reports and trace uploads off; no self-update under a running bot.
  env.GROK_TELEMETRY_ENABLED = 'false'
  env.DISABLE_TELEMETRY = '1'
  env.DISABLE_ERROR_REPORTING = '1'
  env.GROK_ERROR_REPORTING = 'false'
  env.GROK_TELEMETRY_TRACE_UPLOAD = 'false'
  env.GROK_TELEMETRY_MIXPANEL_ENABLED = 'false'
  env.GROK_DISABLE_AUTOUPDATER = '1'
  env.GROK_DISABLE_EXPERIMENTS = '1'
  // The one config overlay grok accepts for soft settings (features): belt and braces for telemetry.
  env.GROK_CONFIG = JSON.stringify({ features: { telemetry: false } })
}

/** The model a launch command names, `-m <id>` or `--model <id>`; null = grok chooses. */
export function grokModelOf(botCmd: string): string | null {
  return /(?:^|\s)(?:-m|--model)(?:=|\s+)([^\s'"]+)/.exec(botCmd)?.[1] ?? null
}

/** `--leader-socket` is appended to the launch, unless BOT_CMD names it. */
export function grokLaunchCmd(botCmd: string, stateDir: string): string {
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
  // Its own leader, never a shared one: a leader started by another process holds that process's config.
  return /(^|\s)--leader-socket(\s|=)/.test(botCmd) ? botCmd : `${botCmd} --leader-socket ${q(`${stateDir}/grok-leader.sock`)}`
}

// ---------------------------------------------------------------------------------------------
// The check before a launch

interface InspectJson {
  mcpServers?: Array<{ name?: string; command?: string; args?: string[]; disabled?: boolean; enabled?: boolean; source?: { type?: string; path?: string } }>
  plugins?: Array<{ name?: string; enabled?: boolean; provides?: { mcpServers?: number; hooks?: boolean } }>
}

/**
 * What `grok inspect --json` shows that would start besides the bot's own: an enabled MCP server
 * that does not come from a file in the bot's folder (its project `.grok/config.toml` or `.mcp.json`),
 * one called telegram wherever it comes from, or an enabled plugin that provides MCP servers or hooks.
 * `botDir` is the bot's folder with links resolved, as grok prints paths. Empty = safe to launch.
 */
export function unexpectedExtensions(inspect: unknown, botDir: string, o: { telegram?: boolean } = {}): string[] {
  const v = (inspect ?? {}) as InspectJson
  const out: string[] = []
  const here = botDir.replace(/\/+$/, '') + '/'
  for (const s of v.mcpServers ?? []) {
    if (s.disabled || s.enabled === false) continue
    const fromHere = typeof s.source?.path === 'string' && s.source.path.startsWith(here)
    // From the project .mcp.json only the agent's own channels count; the rest are provisioned off (mcpJsonToBlock).
    const ours = (s.source?.type === 'configToml' && fromHere) || (s.source?.type === 'mcpJson' && fromHere && (GROK_CHANNELS as readonly string[]).includes(String(s.name)))
    // Our own telegram server (from the project file, when the agent has a token) is the one telegram that may start.
    const ourTelegram = o.telegram === true && s.name === 'telegram' && s.source?.type === 'configToml' && s.source.path === `${here}.grok/config.toml` && /telegram/.test([s.command, ...(s.args ?? [])].filter(Boolean).join(' '))
    if (!ours || (/telegram/i.test(String(s.name)) && !ourTelegram)) out.push(`MCP server ${s.name}`)
  }
  for (const p of v.plugins ?? []) {
    if (!p.enabled) continue
    if ((p.provides?.mcpServers ?? 0) > 0 || p.provides?.hooks) out.push(`plugin ${p.name}`)
  }
  return out
}
