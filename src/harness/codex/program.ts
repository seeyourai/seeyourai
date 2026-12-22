// A bot on OpenAI's Codex CLI (`codex`), the pure half: what goes into its folder, what its
// notify command and hooks answer, which of its own screens wait for a person, and its launch
// environment. Experimental (docs/AGENT-TOOLS.md#codex). Mirrors harness/antigravity/program.ts and grok.ts:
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

import { type TurnState } from '../shared/turn-state.ts'
import { type HookAnswer } from '../shared/hook.ts'
import { AGENT_INBOX, envelope, type Pending } from '../shared/agent-inbox.ts'
import { type McpServerEntry, renderMcpServersToml, tomlStr } from '../../lib/core/mcp-toml.ts'
import { lstat, mkdir, readFile, realpath } from 'node:fs/promises'
import { dirname, join, sep as pathSep } from 'node:path'
import { writeFileAtomic } from '../../lib/core/atomic-write.ts'
import { withMachineLock } from '../../lib/core/machine-lock.ts'
import type { InputBox } from '../../screen/look.ts'
import { CODEX_DIR } from './about.ts'

export const CODEX_STATE = 'codex-state.json'
/** The bot's own codex folder (project scope: config, hooks, skills). */
export { CODEX_DIR }
export const CODEX_CONFIG_FILE = `${CODEX_DIR}/config.toml`
export const CODEX_HOOKS_FILE = `${CODEX_DIR}/hooks.json`
export const CODEX_SKILLS_DIR = `${CODEX_DIR}/skills`

/** The channel servers a codex bot starts (the brain's server is added in run.ts). */
export const CODEX_CHANNELS = ['mail', 'web'] as const

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

/** What one Codex lifecycle hook call answers, given what waits in the inbox. Pure. */
export function decideCodexHook(event: string, payload: Record<string, unknown>, pending: Pending[], now: number): HookAnswer {
  const state = (name: TurnState['state']): TurnState => {
    const s: TurnState = { state: name, at: now }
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
export function decideCodexNotify(payload: Record<string, unknown>, now: number): TurnState | undefined {
  const type = str(payload.type)
  if (type && type !== 'agent-turn-complete') return undefined
  const s: TurnState = { state: 'idle', at: now }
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

// ---------------------------------------------------------------------------------------------
// Trusting a folder: `[projects."<dir>"] trust_level = "trusted"` in the user's own `~/.codex/config.toml`

const tomlKey = (dir: string) => {
  // Control characters in a folder name could end the key early or start a new line of the file.
  if (/[\x00-\x1f\x7f]/.test(dir)) throw new Error('That folder name has a control character in it.')
  return `"${dir.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/** `config.toml` with `dir` trusted, the rest of it untouched; the same text back when it already is. Pure. */
export function withCodexTrust(text: string, dir: string): string {
  const lines = text.split('\n')
  const head = (l: string): string | null => {
    const m = /^\s*\[projects\.(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\]\s*$/.exec(l)
    return m ? (m[1] ?? m[2] ?? '').replace(/\\(.)/g, '$1') : null
  }
  const start = lines.findIndex(l => head(l) === dir)
  if (start < 0) {
    const sep = text === '' || text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n'
    return `${text}${sep}[projects.${tomlKey(dir)}]\ntrust_level = "trusted"\n`
  }
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) if (/^\s*\[/.test(lines[i]!)) { end = i; break }
  for (let i = start + 1; i < end; i++) {
    if (!/^\s*trust_level\s*=/.test(lines[i]!)) continue
    if (/^\s*trust_level\s*=\s*["']trusted["']\s*(#.*)?$/.test(lines[i]!)) return text
    lines[i] = 'trust_level = "trusted"'
    return lines.join('\n')
  }
  lines.splice(start + 1, 0, 'trust_level = "trusted"')
  return lines.join('\n')
}

/** Tell Codex to trust `dir` before it starts there. `home` is the user's home folder. */
export async function trustCodexWorkspace(home: string, dir: string): Promise<void> {
  const workspace = await realpath(dir)
  const userHome = await realpath(home)
  if (workspace === pathSep || workspace === userHome || userHome.startsWith(workspace + pathSep)) {
    throw new Error('Choose an agent folder that does not contain your home folder.')
  }
  const path = join(home, '.codex', 'config.toml')
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await withMachineLock(join(dirname(path), '.seeyourai-trust.lock'), async () => {
    const info = await lstat(path).catch((err: NodeJS.ErrnoException) => { if (err.code !== 'ENOENT') throw err; return null })
    if (info && !info.isFile()) throw new Error('Codex config.toml is not a regular file.')
    const before = info ? await readFile(path, 'utf8') : ''
    const after = withCodexTrust(before, workspace)
    if (after !== before) await writeFileAtomic(path, after, { mode: 0o600 })
  })
}
