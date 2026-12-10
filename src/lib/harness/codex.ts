// A bot on OpenAI's Codex CLI (`codex`), the pure half: what goes into its folder, what its
// notify command and hooks answer, which of its own screens wait for a person, and its launch
// environment. Experimental (docs/CODEX.md). Mirrors lib/harness/antigravity.ts and grok.ts:
// the same agent inbox, the same busy or idle state, the same wake line.
//
// How a message reaches it and how idle is detected:
//   - Mail and web MCP servers run in "hook" delivery (channels/agent-inbox.ts), writing each
//     message to `.watchdog/agent-inbox/`.
//   - `.codex/config.toml` sets `notify = [<launcher>, "internal", "codex-notify", <botDir>]`,
//     which Codex invokes on `agent-turn-complete` with JSON in argv[1], recording `idle` in
//     `.watchdog/codex-state.json`.
//   - `.codex/hooks.json` registers `SessionStart`, `UserPromptSubmit`, `Stop`, and `SessionEnd`:
//     startup and prompt submission record `busy`, `Stop` hands over waiting inbox
//     messages (or records `idle`), and `Interrupt` can return it to idle.

import type { AgyState, HookAnswer, Pending } from './antigravity.ts'
import { AGENT_INBOX, envelope } from './antigravity.ts'
import { grokModelOf, renderMcpServersToml, tomlStr, type McpServerEntry } from './grok.ts'
import type { InputBox } from '../bot/prompt-detect.ts'

export const CODEX_STATE = 'codex-state.json'
/** The bot's own codex folder (project scope: config, hooks, skills). */
export const CODEX_DIR = '.codex'
export const CODEX_CONFIG_FILE = `${CODEX_DIR}/config.toml`
export const CODEX_HOOKS_FILE = `${CODEX_DIR}/hooks.json`
export const CODEX_SKILLS_DIR = `${CODEX_DIR}/skills`

/** The only MCP servers a codex bot starts. */
export const CODEX_CHANNELS = ['mail', 'web'] as const

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

/** What one Codex lifecycle hook call answers, given what waits in the inbox. Pure. */
export function decideCodexHook(event: string, payload: Record<string, unknown>, pending: Pending[], now: number): HookAnswer {
  const state = (name: AgyState['state']): AgyState => {
    const s: AgyState = { state: name, at: now }
    const model = str(payload.model) ?? str(payload.modelName) ?? str(payload.modelId)
    const sessionId = str(payload.sessionId) ?? str(payload.session_id) ?? str(payload['thread-id'])
    if (model) s.model = model
    if (sessionId) s.conversationId = sessionId
    return s
  }
  switch (event) {
    case 'SessionEnd':
      return { out: {}, state: state('idle'), take: [] }
    case 'Interrupt':
      return { out: {}, state: state('idle'), take: [] }
    case 'SessionStart':
      return { out: {}, state: state(payload.source === 'clear' || payload.source === 'resume' ? 'idle' : 'busy'), take: [] }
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

/** What a `notify` invocation (`agent-turn-complete` JSON in argv[1]) records. Pure. */
export function decideCodexNotify(payload: Record<string, unknown>, now: number): AgyState | undefined {
  const type = str(payload.type)
  if (type && type !== 'agent-turn-complete') return undefined
  const s: AgyState = { state: 'idle', at: now }
  const threadId = str(payload['thread-id']) ?? str(payload.threadId) ?? str(payload.sessionId)
  const model = str(payload.model) ?? str(payload.modelName)
  if (threadId) s.conversationId = threadId
  if (model) s.model = model
  return s
}

/** The hook events seeyourai registers in `.codex/hooks.json`; only Stop hands messages over. */
export const CODEX_HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'Stop', 'Interrupt', 'SessionEnd'] as const
export const CODEX_HANDS_OVER = ['Stop']

// ---------------------------------------------------------------------------------------------
// Its own screens that wait for a person. A line typed then answers the screen,
// so nothing is typed while one shows. seeyourai never answers them: the owner does.

export type CodexScreen = 'trust' | 'login' | 'command-center' | 'resume-directory'
const CODEX_SCREENS: Array<[CodexScreen, RegExp]> = [
  ['command-center', /^\s*Agent command center\b/im],
  ['resume-directory', /^\s*Working directory\s*·\s*resume\b/im],
  ['trust', /Do you trust the contents of this directory\?|Trust this directory|Trust this folder\?/i],
  ['login', /Sign in with ChatGPT|Sign in to Codex|Paste your API key|OpenAI API key/i],
]

export function codexScreenOf(screen: string | null | undefined): CodexScreen | null {
  if (!screen) return null
  for (const [name, re] of CODEX_SCREENS) if (re.test(screen)) return name
  return null
}

export const CODEX_SCREEN_SAYS: Record<CodexScreen, string> = {
  trust: "Codex is asking whether to trust this agent's folder.",
  login: 'Codex is asking to sign in.',
  'command-center': 'Codex is showing the Agent command center.',
  'resume-directory': 'Codex is asking which working directory to use for a resumed session.',
}

/** A live Codex composer has a styled chevron and a shortcuts footer. An empty
 * composer renders its placeholder dim, even when Codex rotates the prompt text. */
export function codexInputBox(screen: string): InputBox {
  const absent: InputBox = { state: 'absent', text: '', scrolled: false }
  const sgr = /\x1b\[[0-9;:]*m/g
  const lines = screen.trimEnd().split('\n')
  const chevron = /^ *\x1b\[[0-9;:]*m›/
  const row = lines.findLastIndex(line => chevron.test(line) && !/^ *\x1b\[1;2m›/.test(line))
  if (row < 0 || codexScreenOf(screen.replace(sgr, ''))) return absent
  const footer = lines.slice(row + 1).map(line => line.replace(sgr, '').trim()).filter(Boolean)
  if (footer.length > 2 || !/\bfor shortcuts\b|\bcontext left\b/i.test(footer.at(-1) ?? '') ||
      footer.some(line => /Enter to (select|confirm)|Esc to (cancel|go back)/i.test(line))) return absent
  // The busy indicator is immediately above the composer, sometimes with a detail line.
  if (lines.slice(Math.max(0, row - 6), row).some(line => /^• .*\besc to interrupt\b/i.test(line.replace(sgr, '')))) return absent
  const raw = lines[row]!.slice(lines[row]!.indexOf('›') + 1)
  const text = raw.replace(sgr, '').trim()
  if (/^ *(?:\x1b\[[0-9;:]*m *)*\x1b\[(?:0;)?2m[^\x1b]*?(?:\x1b\[0m)? *$/.test(raw) && text && !/^(Input disabled|Thread managed)/i.test(text)) {
    return { state: 'ready', text: '', scrolled: false }
  }
  return { state: 'draft', text, scrolled: false }
}

// ---------------------------------------------------------------------------------------------
// Files in the bot's folder

/** `.codex/config.toml`: the notify command for turn-end detection and the bot's MCP servers. */
export function renderCodexConfig(o: { launcher: string; botDir: string; servers: Record<string, McpServerEntry> }): string {
  const lines = ['# Written by seeyourai at every start. Edits are overwritten.', '']
  lines.push(`notify = [${[o.launcher, 'internal', 'codex-notify', o.botDir].map(tomlStr).join(', ')}]`)
  lines.push('')
  lines.push(...renderMcpServersToml(o.servers))
  return lines.join('\n')
}

/** `.codex/hooks.json`: the hooks that report busy or idle and hand messages over. */
export function renderCodexHooks(o: { launcher: string; botDir: string }): string {
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
  const hooks: Record<string, unknown> = {}
  for (const event of CODEX_HOOK_EVENTS) {
    hooks[event] = [{ hooks: [{ type: 'command', command: `${q(o.launcher)} internal codex-hook ${event} ${q(o.botDir)}`, timeout: event === 'SessionEnd' || event === 'Interrupt' ? 3 : 10 }] }]
  }
  return `${JSON.stringify({ hooks }, null, 2)}\n`
}

/** The files of the bot's seeyourai setup for codex, relative to its folder. */
export function renderCodexFiles(o: { launcher: string; botDir: string; servers: Record<string, McpServerEntry> }): Record<string, string> {
  return {
    [CODEX_CONFIG_FILE]: renderCodexConfig(o),
    [CODEX_HOOKS_FILE]: renderCodexHooks(o),
    [`${CODEX_DIR}/.gitignore`]: '*\n',
  }
}

// ---------------------------------------------------------------------------------------------
// Environment

/**
 * What codex is started with; the channel servers it starts inherit it. `~/.codex` holds the
 * owner's sign-in (`auth.json`), so `CODEX_HOME` is not moved; project `.codex/` holds the
 * bot's own config and hooks.
 */
export function applyCodexEnv(env: Record<string, string>, stateDir: string): void {
  env.BOT_CHANNEL_DELIVERY = 'hook'
  env.BOT_AGENT_INBOX = `${stateDir}/${AGENT_INBOX}`
  // Its channels are the project file's servers; Telegram is not one of them.
  delete env.TELEGRAM_BOT_TOKEN
  delete env.TELEGRAM_CHAT_ID
  env.TELEGRAM_STATE_DIR = `${stateDir}/no-telegram`
}

/** The model a launch command names, `-m <id>` or `--model <id>`; null = codex chooses. */
export const codexModelOf = grokModelOf
