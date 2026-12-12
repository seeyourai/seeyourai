// A job's first `system/init` stream line says what Claude Code actually loaded. The job's folder is
// not trusted, so the runner checks that line against what we asked for and stops the job at once
// (fail closed) if anything else came in: another MCP server, a plugin that is not built in, a tool we
// did not allow, a skill or agent we do not know, no sandbox, or a key helper program.
//
// Slash commands are the one list that is not strict, because Claude Code adds built-in commands in
// almost every release and each one used to stop every job until this file was edited (#447). The
// report gives a command's name only, never where it came from. With setting sources on, user and project
// command files (`~/.claude/commands/x.md`, `.claude/commands/y.md`) appear as bare names, exactly like the
// built-in `clear`. Jobs run with `--setting-sources ''`, which keeps them out (re-probed on Claude Code
// 2.1.345), so this leniency only matters if that isolation ever breaks.
// What CAN be told apart is everything that carries a risk on its own: a plugin's command is
// `plugin:name` and its plugin is in `plugins`, an MCP prompt is `mcp__server__name` and its server is
// in `mcp_servers`, and any skill (user, project or plugin) is also in `skills`. So a new command is
// let through only when it is a bare name, it is not a skill, and nothing else unexpected loaded (no
// outside plugin, MCP server, skill or agent); each one is reported back so the runner can tell the owner.
import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { JOB_TOOLS, JOB_TOOLS_SERVER_NAME, SKILLS_PLUGIN_NAME, SKILL_TOOL } from './job-command.ts'

/** What Claude Code 2.1.x ships with. A name outside these lists means something came from outside. */
export const BUNDLED_SKILLS = new Set([
  'deep-research', 'dataviz', 'update-config', 'verify', 'debug', 'code-review', 'simplify', 'batch', 'fewer-permission-prompts',
  'doctor', 'loop', 'claude-api', 'workflow-authoring', 'run', 'run-skill-generator', 'plugin-authoring', 'schedule', 'init', 'security-review',
  'keybindings-help', 'steward', 'ship-local', 'claude-approvals', 'computer-use', 'claude-in-chrome',
])
export const BUNDLED_COMMANDS = new Set([
  ...BUNDLED_SKILLS,
  'agents', 'auto-mode-setup', 'autocompact', 'clear', 'color', 'compact', 'config', 'output-style', 'context', 'effort', 'fast', 'focus',
  'heapdump', 'mcp', 'model', '__remote-workflow', 'workflow-launch-exec', 'reload-plugins', 'reload-skills', 'rename', 'usage', 'insights',
  'recap', 'goal', 'list-agents', 'team-onboarding', 'help', 'cost', 'status', 'resume', 'review', 'login', 'logout', 'memory', 'permissions', 'plugin',
  'usage-credits', 'extra-usage',
  'add-dir', 'bug', 'export', 'hooks', 'ide', 'pr-comments', 'release-notes', 'terminal-setup', 'vim', 'tasks', 'rewind', 'btw', 'copy', 'diff',
])
export const BUNDLED_AGENTS = new Set(['claude', 'Explore', 'general-purpose', 'Plan', 'statusline-setup', 'claude-code-guide', 'web-fetch'])

/** Catches a whole command folder loading by accident; it does not stop a single planted command. */
export const MAX_NEW_COMMANDS = 6
/** What a new built-in command looks like: a bare lower-case name, no `plugin:` namespace and no `mcp__` prefix. */
const BARE_COMMAND = /^(?!mcp__)[a-z0-9_][a-z0-9_-]{0,63}$/

/** `newCommands`: slash commands not on the list that were let through; the caller records them (see `firstSeen`). */
export type InitCheck = { ok: true; newCommands?: string[] } | { ok: false; why: string }

const names = (v: unknown): string[] => (Array.isArray(v) ? v.map(x => (typeof x === 'string' ? x : String((x as { name?: unknown })?.name ?? '?'))) : [])

/** Check a parsed init event. `withTools`: the job's own tool server is expected, and is the only server allowed. */
export function checkInit(init: Record<string, unknown>, o: { withTools: boolean; /** An Agent SDK job: its key comes from the key helper the worker wrote, and from nowhere else. */ keyHelper?: boolean; /** The agent package's skills plugin (--plugin-dir) is expected: this one plugin, these skills, and the Skill tool. */ skillsPlugin?: { dir: string; skills: string[] } }): InitCheck {
  const ver = typeof init.claude_code_version === 'string' ? init.claude_code_version.slice(0, 40) : 'this version'
  const added = (what: string, list: string[]): InitCheck => ({ ok: false, why: `Claude Code ${ver} added ${what} ${list.slice(0, 5).map(x => `'${x}'`).join(', ')}; update the allowlist in init-guard.ts` })
  const bad = (why: string): InitCheck => ({ ok: false, why })
  const servers = Array.isArray(init.mcp_servers) ? init.mcp_servers as Array<{ name?: unknown; status?: unknown }> : null
  if (!servers) return bad('the start-up report has no MCP server list')
  if (o.withTools) {
    if (servers.length !== 1 || servers[0]?.name !== JOB_TOOLS_SERVER_NAME || servers[0]?.status !== 'connected') {
      return bad(`MCP servers were ${servers.map(s => `${String(s?.name)}:${String(s?.status)}`).join(', ') || 'none'}, not only the job server connected`)
    }
  } else if (servers.length) return bad(`an MCP server was loaded: ${names(servers).join(', ')}`)
  const plugins = Array.isArray(init.plugins) ? init.plugins as Array<{ path?: unknown; name?: unknown }> : null
  if (!plugins) return bad('the start-up report has no plugin list')
  const sk = o.skillsPlugin
  const mine = new Set((sk?.skills ?? []).map(n => `${SKILLS_PLUGIN_NAME}:${n}`))
  const sameDir = (p: unknown) => typeof p === 'string' && sk !== undefined && (p === sk.dir || p.replace(/^\/private/, '') === sk.dir.replace(/^\/private/, ''))
  const outside = plugins.filter(p => p?.path !== 'builtin' && !(sk && p?.name === SKILLS_PLUGIN_NAME && sameDir(p.path)))
  if (outside.length) return bad(`a plugin that is not built in was loaded: ${names(outside).join(', ')}`)
  const tools = names(init.tools)
  const allowed = new Set([...JOB_TOOLS.split(','), ...(sk ? [SKILL_TOOL] : [])])
  const extra = tools.filter(t => !allowed.has(t) && !(o.withTools && t.startsWith(`mcp__${JOB_TOOLS_SERVER_NAME}__`)))
  if (extra.length) return bad(`unexpected tools: ${extra.slice(0, 5).join(', ')}`)
  const skills = names(init.skills).filter(s => !BUNDLED_SKILLS.has(s) && !mine.has(s))
  if (skills.length) return added('the skill', skills)
  const agents = names(init.agents).filter(s => !BUNDLED_AGENTS.has(s))
  if (agents.length) return added('the agent', agents)
  // Every check above has passed: no outside plugin, no MCP server but ours, no unknown skill or agent. Only now
  // may a new slash command be taken as one of Claude Code's own (see the top of this file).
  const cmds = names(init.slash_commands).filter(s => !BUNDLED_COMMANDS.has(s) && !mine.has(s))
  const shady = cmds.filter(s => !BARE_COMMAND.test(s))
  if (shady.length) return bad(`a slash command from a plugin or an MCP server was loaded: ${shady.slice(0, 5).map(x => `'${x.slice(0, 80)}'`).join(', ')}`)
  if (cmds.length > MAX_NEW_COMMANDS) return added(`${cmds.length} slash commands at once, more than a release adds, such as`, cmds)
  if (init.sandbox_enabled !== true) return bad('the sandbox was not on')
  if (init.permissionMode !== 'dontAsk') return bad(`the permission mode was ${String(init.permissionMode)}, not dontAsk`)
  if (o.keyHelper) {
    // The job is billed to an API key; any other source (a plan login, an environment key) means the bill would go somewhere else.
    if (init.apiKeySource !== 'apiKeyHelper') return bad(`the API key did not come from the job's key file (source: ${String(init.apiKeySource).slice(0, 40)})`)
  } else if (init.apiKeySource === 'apiKeyHelper') return bad('the key came from a helper program')
  return cmds.length ? { ok: true, newCommands: cmds } : { ok: true }
}

/** The most names kept in the seen-names file. */
export const MAX_SEEN_NAMES = 200

/**
 * The names never reported before, so the owner hears about each new command once. The names already told are kept
 * in a small file (`file`, bounded to the newest MAX_SEEN_NAMES) so a restart does not repeat them.
 */
export async function noticeNewCommands(list: readonly string[], file: string): Promise<string[]> {
  let known: string[] = []
  try {
    const v = JSON.parse(await readFile(file, 'utf8'))
    if (Array.isArray(v)) known = v.filter((x): x is string => typeof x === 'string')
  } catch { /* none yet, or unreadable: start again */ }
  const have = new Set(known)
  const fresh = [...new Set(list)].filter(n => !have.has(n))
  if (!fresh.length) return []
  await mkdir(dirname(file), { recursive: true, mode: 0o700 }).catch(() => {})
  await writeFileAtomic(file, `${JSON.stringify([...known, ...fresh].slice(-MAX_SEEN_NAMES))}\n`, { mode: 0o600 }).catch(() => {})
  return fresh
}
