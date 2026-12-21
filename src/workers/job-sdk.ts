// A job on the Claude Agent SDK: the pure half. The job keeps EXACTLY the limits of a `claude -p` job
// (job-command.ts): the same tools, the job's one tool server and nothing else loaded (no user, project or
// local settings, plugins, hooks, MCP servers or memory), the job's folder as the working folder, the same
// settings file (permissions, deny rules and Bash sandbox), no saved session, nobody to answer a prompt, and
// an allowlisted environment. The SDK's `query()` starts the same Claude Code program, so the worker's
// start-up check (init-guard.ts) and event stream (stream-events.ts) apply unchanged.
//
// The API key is never in an environment, an argument or the job's folder. It is read on this computer by
// the worker (workers/job-key.ts), written to a mode-600 file in the worker's run folder (which the job's
// sandbox may not read), and Claude Code's own `apiKeyHelper` reads that file. The file goes when the job does.

import { workspaceHeader } from '../harness/index.ts'
import { JOB_TOOLS, JOB_TOOLS_SERVER_NAME, jobEnv, type JobToolServer } from './job-command.ts'

/** The tools a job has, as the SDK takes them. Same list as `--tools` (JOB_TOOLS). */
export const SDK_JOB_TOOLS: readonly string[] = JOB_TOOLS.split(',')

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** The job's settings with Claude Code's key helper added: it prints the key file's one line. A key file path only, never a key. An organization-scoped key also needs the workspace header, which goes in the settings' `env` (the process environment is cleared of ANTHROPIC_*). */
export function withKeyHelper(settings: Record<string, unknown>, keyFile: string, workspaceId?: string): Record<string, unknown> {
  const header = workspaceHeader(workspaceId)
  const env = header ? { ...(settings.env as Record<string, unknown> | undefined), ANTHROPIC_CUSTOM_HEADERS: header } : undefined
  return { ...settings, ...(env ? { env } : {}), apiKeyHelper: `cat ${shq(keyFile)}` }
}

/**
 * The job's environment under the SDK: the same allowlist as a `claude -p` job, minus the plan login. The job is
 * billed to the API key, so a plan token passed on by accident must not take its place or share the bill.
 */
export function sdkJobEnv(ambient: Record<string, string | undefined>): Record<string, string> {
  const env = jobEnv(ambient)
  delete env.CLAUDE_CODE_OAUTH_TOKEN
  for (const k of Object.keys(env)) if (k.startsWith('ANTHROPIC_')) delete env[k]
  env.CLAUDE_AGENT_SDK_CLIENT_APP = 'seeyourai-job'
  return env
}

/** The child's argv: this seeyourai's `internal job-sdk`, given the Claude Code program, the settings file and the tool server. The prompt goes on stdin. */
export function sdkJobArgs(o: { selfRun: readonly string[]; claudeBin: string; settingsFile: string; /** the job's folder: the child itself starts elsewhere */ cwd: string; maxBudgetUsd?: number; maxTurns?: number; model?: string; promptFile?: string; toolServer?: JobToolServer }): string[] {
  return [
    ...o.selfRun, 'internal', 'job-sdk',
    '--claude', o.claudeBin,
    '--settings', o.settingsFile,
    '--cwd', o.cwd,
    ...(o.maxBudgetUsd ? ['--max-budget-usd', String(o.maxBudgetUsd)] : []),
    ...(o.maxTurns ? ['--max-turns', String(o.maxTurns)] : []),
    '--mcp-config', JSON.stringify({ mcpServers: o.toolServer ? { [JOB_TOOLS_SERVER_NAME]: { command: o.toolServer.command, args: o.toolServer.args } } : {} }),
    ...(o.promptFile ? ['--prompt-file', o.promptFile] : []),
    ...(o.model ? ['--model', o.model] : []),
  ]
}

export interface SdkJobFlags { claude: string; settings: string; cwd: string; maxBudgetUsd?: number; maxTurns?: number; mcp: Record<string, { command: string; args: string[] }>; model?: string; promptFile?: string }

/** Read the flags `sdkJobArgs` writes. Anything else is an error: this is not a general command line. */
export function parseSdkJobFlags(args: readonly string[]): SdkJobFlags | { error: string } {
  const f: Record<string, string> = {}
  for (let i = 0; i < args.length; i += 2) {
    const k = args[i]!
    const v = args[i + 1]
    if (!['--claude', '--settings', '--cwd', '--mcp-config', '--prompt-file', '--model', '--max-budget-usd', '--max-turns'].includes(k) || v === undefined) return { error: `unexpected argument '${String(k).slice(0, 40)}'` }
    f[k] = v
  }
  if (!f['--claude'] || !f['--settings'] || !f['--cwd'] || !f['--mcp-config']) return { error: 'usage: seeyourai internal job-sdk --claude <bin> --settings <file> --cwd <job folder> --mcp-config <json> [--prompt-file <file>] [--model <name>] [--max-budget-usd <n>] [--max-turns <n>]' }
  const budget = f['--max-budget-usd'] === undefined ? undefined : Number(f['--max-budget-usd'])
  const turns = f['--max-turns'] === undefined ? undefined : Number(f['--max-turns'])
  if (budget !== undefined && !(Number.isFinite(budget) && budget > 0)) return { error: '--max-budget-usd must be a positive number' }
  if (turns !== undefined && !(Number.isInteger(turns) && turns > 0)) return { error: '--max-turns must be a positive whole number' }
  let mcp: unknown
  try { mcp = (JSON.parse(f['--mcp-config']) as { mcpServers?: unknown }).mcpServers } catch { return { error: '--mcp-config is not JSON' } }
  if (!mcp || typeof mcp !== 'object') return { error: '--mcp-config has no mcpServers' }
  const servers: SdkJobFlags['mcp'] = {}
  for (const [name, s] of Object.entries(mcp as Record<string, { command?: unknown; args?: unknown }>)) {
    if (name !== JOB_TOOLS_SERVER_NAME) return { error: `only the '${JOB_TOOLS_SERVER_NAME}' tool server is allowed, not '${name.slice(0, 40)}'` }
    if (typeof s?.command !== 'string' || !Array.isArray(s.args) || !s.args.every(a => typeof a === 'string')) return { error: 'the tool server needs a command and arguments' }
    servers[name] = { command: s.command, args: s.args as string[] }
  }
  return { claude: f['--claude'], settings: f['--settings'], cwd: f['--cwd'], mcp: servers, ...(budget !== undefined ? { maxBudgetUsd: budget } : {}), ...(turns !== undefined ? { maxTurns: turns } : {}), ...(f['--model'] ? { model: f['--model'] } : {}), ...(f['--prompt-file'] ? { promptFile: f['--prompt-file'] } : {}) }
}

/**
 * The options for `query()`. Every field maps to a flag of `jobArgs` (job-command.ts), and a test holds the two
 * side by side. `settingSources: []` is `--setting-sources ''`; the job's settings come only by file.
 */
export function sdkJobOptions(o: { env: Record<string, string>; flags: SdkJobFlags; appendPrompt?: string }) {
  return {
    cwd: o.flags.cwd,
    env: o.env,
    pathToClaudeCodeExecutable: o.flags.claude,
    tools: [...SDK_JOB_TOOLS],
    mcpServers: Object.fromEntries(Object.entries(o.flags.mcp).map(([n, s]) => [n, { type: 'stdio' as const, command: s.command, args: s.args }])),
    strictMcpConfig: true,
    settingSources: [] as never[],
    settings: o.flags.settings,
    permissionMode: 'dontAsk' as const,
    permissionPrompts: 'none' as const,
    persistSession: false,
    extraArgs: { 'no-chrome': null } as Record<string, string | null>,
    systemPrompt: { type: 'preset' as const, preset: 'claude_code' as const, ...(o.appendPrompt ? { append: o.appendPrompt } : {}) },
    ...(o.flags.model ? { model: o.flags.model } : {}),
    ...(o.flags.maxBudgetUsd ? { maxBudgetUsd: o.flags.maxBudgetUsd } : {}),
    ...(o.flags.maxTurns ? { maxTurns: o.flags.maxTurns } : {}),
  }
}
