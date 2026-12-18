// WHICH TOOL AN INSTANCE RUNS ON (lib/jobs/instance.ts has the rest): Claude Code, Codex, Grok Build or Antigravity.
// Pure: the launch command of each, the words a non-Claude copy is told about reporting, and what each cannot do.
//
// A Claude Code instance reaches its agent through an MCP tool server. The other three tools have no way to be
// handed one without writing into the agent's own folder (a project config file), and an instance must not write
// the brain. So they get the same five calls (ask, propose, note, link, done) as a shell command that writes into the
// same bridge folder: `seeyourai internal job-call --dir <folder>` with the call as JSON on stdin. The service
// answers it exactly as it answers the MCP server, so reporting and proposing work the same on every tool.
//
// Never done here: writing a trust answer for a folder. A tool that asks "do you trust this folder?" shows the
// question in the pane, and the owner answers it there (lib/harness/trust-grant.ts is for agents the owner started).

import { COMPAT_ENV } from '../harness/grok.ts'
import { CODEX, GROK, ANTIGRAVITY, harnessOf } from '../harness/harness.ts'

export const INSTANCE_TOOL_NAMES = ['claude', 'codex', 'grok', 'antigravity'] as const
export type InstanceTool = (typeof INSTANCE_TOOL_NAMES)[number]

const ALIASES: Record<string, InstanceTool> = { claude: 'claude', 'claude-code': 'claude', codex: 'codex', 'openai-codex': 'codex', grok: 'grok', 'grok-build': 'grok', antigravity: 'antigravity', agy: 'antigravity' }

/** The tool a word names (--tool), or null. */
export const parseInstanceTool = (raw: string): InstanceTool | null => ALIASES[raw.trim().toLowerCase()] ?? null

/** What each tool is called to a person. */
export const INSTANCE_TOOL_LABEL: Record<InstanceTool, string> = { claude: 'Claude Code', codex: 'Codex', grok: 'Grok Build', antigravity: 'Antigravity' }

/** The tool the agent itself runs on (its BOT_HARNESS; the Agent SDK profile is Claude's), when it names one this seeyourai knows. */
export function agentTool(declared: Record<string, string> | undefined): InstanceTool {
  const kind = harnessOf(declared ?? {}).harness.kind
  return kind === 'codex' ? 'codex' : kind === 'grok' ? 'grok' : kind === 'antigravity' ? 'antigravity' : 'claude'
}

/** What a tool cannot do for an instance, as a plain sentence; null = nothing. */
export function toolRefusal(tool: InstanceTool, o: { forkSession?: string }): string | null {
  if (o.forkSession && tool !== 'claude') return `--fork-session continues a Claude Code session, and ${INSTANCE_TOOL_LABEL[tool]} cannot resume or fork one: leave it out, or use --tool claude`
  return null
}

/** The command words of a tool's default launch, minus the program: the agent's own flags (permissions, no alternate screen). */
const flagsOf = (cmd: string): string[] => cmd.trim().split(/\s+/).slice(1)

/**
 * The command line of a non-Claude instance: the tool's own launch flags (as an agent of that tool runs them), a model when one was
 * chosen, and the header with the task as the first thing it is told. No channel, no config file of the agent's.
 */
export function otherToolArgs(o: { tool: Exclude<InstanceTool, 'claude'>; bin: string; model?: string | null; prompt: string }): string[] {
  const model = o.model ? (o.tool === 'antigravity' ? ['--model', o.model] : ['-m', o.model]) : []
  const base = o.tool === 'codex' ? flagsOf(CODEX.defaultCmd) : o.tool === 'grok' ? flagsOf(GROK.defaultCmd) : flagsOf(ANTIGRAVITY.defaultCmd)
  return [o.bin, ...base, ...model, o.prompt]
}

/** Environment a non-Claude copy gets on top of the common one: Grok imports Claude's skills, hooks and plugins unless told not to, and the Telegram plugin is one. */
export function otherToolEnv(tool: InstanceTool): Record<string, string> {
  if (tool === 'grok') return { ...Object.fromEntries(COMPAT_ENV.map(n => [n, '0'])), GROK_TELEMETRY_ENABLED: 'false', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', GROK_DISABLE_AUTOUPDATER: '1' }
  if (tool === 'antigravity') return { AGY_CLI_DISABLE_AUTO_UPDATE: '1' }
  return {}
}

const shq = (v: string): string => `'${v.replace(/'/g, `'\\''`)}'`

/** What a non-Claude instance is told in place of the tool names: the same five calls, by shell. */
export function shellCallLines(o: { selfRun: readonly string[]; bridgeDir: string; card?: string }): string[] {
  const cmd = `${o.selfRun.map(shq).join(' ')} internal job-call --dir ${shq(o.bridgeDir)}`
  return [
    `- You have no tool named ask, propose, note, link or done. You report by running this shell command with ONE call as JSON on its standard input:`,
    `    ${cmd} <<'JSON'`,
    `    {"tool":"note","text":"what you just did"}`,
    '    JSON',
    '  The calls: {"tool":"ask","question":"…"} (blocks until the agent answers; never ask for a password, token or key), {"tool":"propose","kind":"note|skill","name":"a-slug","content":"…"} for a note or skill worth keeping,',
    `  {"tool":"mail","to":"<agent>","subject":"…","body":"…"} (mail to an agent, marked as from you, a clone), {"tool":"rename","title":"…"} (rename yourself when the owner asks),`,
    `  {"tool":"note","text":"…"} (add "choices":["Archive it","Not yet"] for a tap decision card) and {"tool":"link","url":"https://…"} for progress${o.card ? ` on card ${o.card}` : ''}, {"tool":"card"} to read your card as it is now, {"tool":"board"} for the open cards on the board, {"tool":"move","status":"In Progress"} to move your own card (In Progress or Review, never Done), and {"tool":"done","summary":"…","blocked":false} only after the owner has said you may finish (ask them first). The command prints the answer; a failed call prints why.`,
  ]
}
