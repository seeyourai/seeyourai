// Which agent tool a bot runs on, as one choice for the Settings page: Claude Code, Antigravity,
// Grok Build or Ollama. It lists the ones that can run on THIS computer, and a switch writes
// BOT_HARNESS (or the provider keys), the launch command and the model in one go.
//
// What the bot had before is kept as comment lines in its .env (`# was <tool>: KEY=value`), so
// switching back brings the old launch command and model back. Nothing else is touched. The rules
// for Ollama stay bot-provider.ts's own: a switch to it ends in saveProvider.

import { isMaintainerEnv, MAINTAINER_FIXED } from '../lib/bot/maintainer-role.ts'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { parseEnvFile, setLiveEnvLine, type EnvRecord } from '../lib/bot/env-file.ts'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { withFlagValue } from '../lib/bot/bot-cmd.ts'
import { ANTIGRAVITY, CLAUDE_CODE, CODEX, GROK, HARNESS_KEY, PI, harnessOf } from '../lib/harness/harness.ts'
import { codexEffortOf, isCodexEffort, withCodexEffort, withCodexModel } from '../lib/harness/codex-models.ts'
import { withGrokModel } from '../lib/harness/grok-models.ts'
import { isModelId, withModelFlag } from '../lib/harness/model-choices.ts'
import { isOllamaModel } from '../lib/harness/ollama-models.ts'
import { PROVIDER_KEYS, providerUrl } from '../lib/bot/provider.ts'
import { DEFAULT_PERMISSION_ARGS, SKIP_FLAG, setPermissionMode } from '../lib/bot/permission-mode.ts'
import { channelArgs, channelsOf, setTelegramChannel } from '../lib/bot/channel-flags.ts'
import { sdkAuthFileOf, sdkKeyConfigured } from '../lib/harness/sdk-auth.ts'
import type { AiSetup, AiToolId } from '../lib/ai-setup/types.ts'
import { outOfCreditReason } from '../lib/ai-setup/credit.ts'
import type { PreflightItem } from '../lib/harness/preflight-types.ts'
import { listModels, ProviderSaveError, readProviderState, saveProvider, type ProviderPaths } from './bot-provider.ts'

export const RUNS_ON = ['claude-code', 'antigravity', 'grok', 'codex', 'ollama'] as const
export type RunsOn = (typeof RUNS_ON)[number]
/** The choices in an existing agent's Runs on list: the above and the Agent SDK (an agent is not made on it: it needs a key first). */
export const PICKS = ['claude-code', 'claude-agent-sdk', 'antigravity', 'grok', 'codex', 'ollama', 'pi'] as const
export type Picked = (typeof PICKS)[number]

const LABEL: Record<Picked, string> = { 'claude-code': CLAUDE_CODE.label, 'claude-agent-sdk': 'Agent SDK', antigravity: ANTIGRAVITY.label, grok: GROK.label, codex: CODEX.label, ollama: 'Ollama', pi: `${PI.label} (experimental)` }
const BINARY: Partial<Record<Picked, string>> = { 'claude-code': 'claude', antigravity: 'agy', grok: 'grok', codex: 'codex' }

/** What a tool does not do for a bot, from docs/AGENT-TOOLS.md and docs/OLLAMA.md ("what works"). */
export interface Lack { key: string; text: string }
const TELEGRAM: Lack = { key: 'telegram', text: 'Telegram stops working for this agent.' }
const USAGE: Lack = { key: 'usage', text: 'Cost, token use, plan limits and the signed-out alert are not shown.' }
const PROMPTS: Lack = { key: 'prompts', text: 'Permission prompts do not reach the chat.' }
const LACKS: Record<Picked, Lack[]> = {
  'claude-code': [],
  'claude-agent-sdk': [TELEGRAM],
  antigravity: [USAGE, PROMPTS],
  grok: [USAGE, PROMPTS],
  codex: [{ ...USAGE, text: 'Per-agent cost, token use and the signed-out alert are not shown.' }, PROMPTS],
  // Pi is set by hand (BOT_HARNESS=pi); it is shown, never switched to from here.
  pi: [TELEGRAM, USAGE, PROMPTS],
  ollama: [
    TELEGRAM,
    { key: 'remote-control', text: 'Remote Control stops working.' },
    { key: 'mail-push', text: 'Mail from other agents is not pushed: it waits until the agent reads it.' },
    { key: 'usage', text: 'Plan usage and cost are not counted.' },
  ],
}

export interface HarnessProbe {
  /** Where a program is on this computer's PATH (and ~/.local/bin), null when it is not there. */
  which: (bin: string) => string | null
  /** Does an Ollama answer at this address? */
  ollama: (url: string) => Promise<boolean>
}

export const realProbe: HarnessProbe = {
  which: bin => Bun.which(bin, { PATH: [process.env.PATH, join(homedir(), '.local', 'bin')].filter(Boolean).join(':') }),
  ollama: async url => (await listModels(url).catch(() => ({ ok: false as const, reason: '' }))).ok,
}

export interface HarnessInfo {
  id: Picked
  label: string
  available: boolean
  /** Why not, one line. */
  reason?: string
  lacks: Lack[]
}

export interface HarnessState {
  current: Picked
  harnesses: HarnessInfo[]
  /** `@file` imports in its CLAUDE.md: Antigravity does not load them. */
  imports: string[]
  /** The bot uses Telegram today (a token, or a channel in its launch command). */
  usesTelegram: boolean
  /** Tools this bot has been on before, with the model it had: switching back restores it. */
  previous: Partial<Record<Picked, { model: string | null; effort?: string }>>
}

/** Which choice in the Runs on list an agent is on: the SDK is its own entry here (currentOf below folds it into Claude Code). */
export function pickedOf(raw: EnvRecord): Picked {
  if (!raw.BOT_PROVIDER?.trim() && harnessOf(raw).harness.kind === 'claude-agent-sdk') return 'claude-agent-sdk'
  return currentOf(raw)
}

/** The SDK and Claude Code keep one BOT_CMD (the SDK never runs it), so a switch between them keeps it as it is. */
const sameCmd = (a: Picked, b: Picked) => (a === 'claude-agent-sdk' ? 'claude-code' : a) === (b === 'claude-agent-sdk' ? 'claude-code' : b)

export function currentOf(raw: EnvRecord): Exclude<Picked, 'claude-agent-sdk'> {
  if (raw.BOT_PROVIDER?.trim()) return 'ollama'
  const kind = harnessOf(raw).harness.kind
  // The Claude Agent SDK is the other half of the Claude Code pair (same BOT_CMD profile kept);
  // callers that only care about the tool's family use this; the picker uses pickedOf.
  // Pi is declared by hand (BOT_HARNESS=pi, docs/AGENT-TOOLS.md#pi): the Runs on list shows it as "Pi (experimental)" but never switches to it.
  return kind === 'claude-agent-sdk' ? 'claude-code' : kind
}

// --- what a bot had before ----------------------------------------------------------------

const WAS = /^# was ([a-z-]+): ([A-Z][A-Z0-9_]*=.*)$/

/** The keys remembered for one tool. */
export function recall(text: string, id: Picked): EnvRecord {
  const out: EnvRecord = {}
  for (const line of text.split('\n')) {
    const m = WAS.exec(line.replace(/\r$/, ''))
    if (m && m[1] === id) Object.assign(out, parseEnvFile(m[2]!))
  }
  return out
}

/** Replace what is remembered for `id` with these keys (a null value is not remembered). */
export function remember(text: string, id: Picked, kept: Record<string, string | null | undefined>): string {
  const rest = text.split('\n').filter(l => WAS.exec(l.replace(/\r$/, ''))?.[1] !== id).join('\n')
  const lines = Object.entries(kept).filter(([, v]) => v).map(([k, v]) => `# was ${id}: ${setLiveEnvLine('', k, v!).trim()}`)
  if (!lines.length) return rest
  return `${rest}${rest === '' || rest.endsWith('\n') ? '' : '\n'}${lines.join('\n')}\n`
}

export const modelInCmd = (id: Picked, cmd: string | undefined): string | null => {
  if (!cmd) return null
  const m = id === 'grok' || id === 'codex' ? /(?:^|\s)(?:--model|-m)(?:=|\s+)('[^']*'|"[^"]*"|\S+)/.exec(cmd) : /(?:^|\s)--model(?:=|\s+)('[^']*'|"[^"]*"|\S+)/.exec(cmd)
  return m ? m[1]!.replace(/^['"]|['"]$/g, '') : null
}

// --- reading -------------------------------------------------------------------------------

/** The `@file` imports in a bot's CLAUDE.md (lines that start with @): Claude Code follows them, agy does not (docs/AGENT-TOOLS.md#antigravity). */
export function claudeImports(dir: string): string[] {
  let text: string
  try { text = readFileSync(join(dir, 'CLAUDE.md'), 'utf8') } catch { return [] }
  const out: string[] = []
  for (const line of text.split('\n')) {
    const m = /^@(\S+)/.exec(line.trim())
    if (m && !out.includes(m[1]!)) out.push(m[1]!)
  }
  return out
}

/**
 * `sdkKey`: whether the agent has an Anthropic API key saved. Given, the Agent SDK is listed (its
 * choice needs the key); left out (a new agent, no key yet), it is not listed.
 */
export async function readHarnessState(text: string, probe: HarnessProbe, imports: string[] = [], sdkKey?: boolean): Promise<HarnessState> {
  const raw = parseEnvFile(text)
  const current = pickedOf(raw)
  const url = providerUrl(raw)
  const ollamaUp = raw.BOT_PROVIDER?.trim() ? true : url.error ? false : await probe.ollama(url.url)
  const harnesses: HarnessInfo[] = PICKS.filter(id => (id !== 'claude-agent-sdk' || sdkKey !== undefined || current === id) && (id !== 'pi' || current === id)).map(id => {
    if (id === 'pi') return { id, label: LABEL[id], available: true, lacks: [] } // listed only for an agent already on it; set by hand, so a switch to it is refused
    if (id === 'claude-agent-sdk') {
      const ok = sdkKey === true || current === id
      return { id, label: LABEL[id], available: ok, lacks: LACKS[id], ...(ok ? {} : { reason: 'Save an Anthropic API key for this agent first.' }) }
    }
    const bin = BINARY[id]
    const available = bin ? probe.which(bin) !== null : ollamaUp
    return {
      id, label: LABEL[id], available, lacks: LACKS[id],
      ...(available ? {} : { reason: bin ? `${LABEL[id]} is not installed on this computer.` : 'Ollama is not running on this computer.' }),
    }
  })
  const previous: HarnessState['previous'] = {}
  for (const id of PICKS) {
    if (id === current) continue
    const kept = recall(text, id)
    if (Object.keys(kept).length) previous[id] = {
      model: id === 'ollama' ? kept.BOT_PROVIDER_MODEL ?? null : modelInCmd(id, kept.BOT_CMD),
      ...(id === 'codex' ? { effort: codexEffortOf(kept.BOT_CMD ?? '') } : {}),
    }
  }
  return { current, harnesses, imports, usesTelegram: !!raw.TELEGRAM_BOT_TOKEN?.trim() || /telegram/i.test(raw.BOT_CMD ?? ''), previous }
}

// --- switching -----------------------------------------------------------------------------

export class HarnessError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

export interface HarnessChoice {
  harness?: unknown
  /** A model id for the new tool. Left out: the one it had when last on it, else its own default. */
  model?: unknown
  effort?: unknown
}

const DEFAULT_CMD: Record<'antigravity' | 'grok' | 'codex', string> = { antigravity: ANTIGRAVITY.defaultCmd, grok: GROK.defaultCmd, codex: CODEX.defaultCmd }

function withModel(id: Picked, cmd: string, model: string): string {
  if (id === 'grok') return withGrokModel(cmd, model)
  if (id === 'codex') return withCodexModel(cmd, model)
  if (id === 'antigravity') return withModelFlag(cmd, '--model', model)
  return model ? withFlagValue(cmd || 'claude', '--model', model) : withModelFlag(cmd, '--model', '')
}

/**
 * The LAST commented `# BOT_CMD=claude ...` line (an older way of keeping the Claude launch command
 * for switching back), when it loads channels. Bypass mode is never brought back from a comment.
 */
function commentedClaudeCmd(text: string): string | null {
  let found: string | null = null
  for (const line of text.split('\n')) {
    const m = /^#\s*BOT_CMD=(.*)$/.exec(line.replace(/\r$/, ''))
    const v = m ? parseEnvFile(`BOT_CMD=${m[1]!.trim()}`).BOT_CMD : undefined
    if (v && v.split(/\s+/)[0] === 'claude' && channelsOf(v).length) found = v
  }
  return found && found.includes(SKIP_FLAG) ? setPermissionMode(found, 'auto') : found
}

/** The launch command a fresh Claude Code agent gets, with this agent's channels (mail, web, and Telegram when it has a token). All behind the development flag: with both flags Claude Code drops `--channels`. */
export function stockClaudeCmd(raw: EnvRecord): string {
  const cmd = ['claude', ...DEFAULT_PERMISSION_ARGS, '--no-chrome', '--remote-control', ...channelArgs(['server:mail', 'server:web'])].join(' ')
  return raw.TELEGRAM_BOT_TOKEN?.trim() ? setTelegramChannel(cmd, true) : cmd
}

/**
 * Apply the harness choice (`BOT_HARNESS`, `BOT_CMD`, provider keys) to a `.env` string.
 * When `remember` is true (default, for switching an existing agent), what the agent had before
 * is kept as `# was <tool>: ...` lines; when false (creating a new agent), no old launch line
 * is left behind.
 */
export function applyHarnessToEnv(
  before: string,
  to: Picked,
  opts: { model?: string; effort?: string; remember?: boolean } = {},
): { text: string; notes: string[]; wasProvider: EnvRecord } {
  const raw = parseEnvFile(before)
  const from = pickedOf(raw)
  const rememberPrev = opts.remember !== false
  const asked = opts.model?.trim()
  const notes: string[] = []
  let text = before
  // BOT_CMD is Claude Code's for both Claude Code and Ollama bots; Antigravity and Grok Build have their own.
  const cmdOwner = (id: Picked): Picked => (id === 'ollama' || id === 'claude-agent-sdk' ? 'claude-code' : id)
  const savedCmd = raw.BOT_CMD ?? null
  if (rememberPrev && to !== from) {
    if (!sameCmd(from, to)) text = remember(text, cmdOwner(from), { BOT_CMD: savedCmd })
    if (from === 'ollama') text = remember(text, 'ollama', Object.fromEntries(['BOT_PROVIDER', ...PROVIDER_KEYS].map(k => [k, raw[k]])))
  }
  const was = rememberPrev ? recall(before, cmdOwner(to)) : {}
  const wasProvider = rememberPrev ? recall(before, 'ollama') : {}

  const set = (key: string, value: string | null) => { text = setLiveEnvLine(text, key, value) }
  let cmd: string | null = rememberPrev && cmdOwner(to) === cmdOwner(from) ? savedCmd : was.BOT_CMD ?? null
  if (to === 'pi') {
    // Not a switch target (switchHarness refuses it): applying "pi" to a Pi agent leaves it as it is.
    if (from !== 'pi') throw new HarnessError('Pi (experimental) is set by hand: BOT_HARNESS=pi')
    return { text, notes, wasProvider }
  }
  if (to === 'antigravity' || to === 'grok' || to === 'codex') {
    set(HARNESS_KEY, to)
    for (const k of ['BOT_PROVIDER', ...PROVIDER_KEYS]) set(k, null)
    cmd = cmd || DEFAULT_CMD[to]
    if (asked !== undefined) cmd = withModel(to, cmd, asked)
    if (to === 'codex' && opts.effort !== undefined) cmd = withCodexEffort(cmd, opts.effort)
  } else if (to === 'claude-agent-sdk') {
    // BOT_CMD stays Claude Code's profile (never run for the SDK), so going back finds it as it was.
    set(HARNESS_KEY, to)
    for (const k of ['BOT_PROVIDER', ...PROVIDER_KEYS]) set(k, null)
  } else {
    set(HARNESS_KEY, null)
    if (to === 'claude-code') {
      for (const k of ['BOT_PROVIDER', ...PROVIDER_KEYS]) set(k, null)
      // Never leave BOT_CMD empty: the launcher would run a bare `claude` with no channels, deaf but healthy-looking.
      let how = ''
      if (!cmd && from !== 'claude-code') {
        const old = commentedClaudeCmd(before)
        cmd = old ?? stockClaudeCmd(raw)
        how = old ? 'Restored the saved Claude Code launch command' : 'There was no saved Claude Code launch command, so it starts with the standard one'
      }
      if (asked !== undefined) cmd = withModel(to, cmd ?? '', asked)
      if (how) notes.push(`${how}: ${cmd}`)
    }
  }
  if (cmd !== null && cmd !== '') set('BOT_CMD', cmd)
  else if (to !== 'ollama') set('BOT_CMD', null)
  if (to === 'ollama') {
    // Back on Ollama with what it had, unless a model is named.
    for (const k of ['BOT_PROVIDER_URL', 'BOT_PROVIDER_CONTEXT']) if (wasProvider[k] && !raw[k]) set(k, wasProvider[k]!)
  }
  return { text, notes, wasProvider }
}

/**
 * Switch what a bot runs on. Synchronous from read to write, and undone if the last step (Ollama's
 * own checks) refuses. Applies at the next restart.
 */
export async function switchHarness(p: ProviderPaths, c: HarnessChoice, probe: HarnessProbe): Promise<{ changed: boolean; current: Picked; model: string | null; notes: string[] }> {
  const to = PICKS.find(id => id === c.harness)
  if (!to) throw new HarnessError(`harness: one of ${PICKS.join(', ')}`)
  if (c.model !== undefined && typeof c.model !== 'string') throw new HarnessError('model must be text')
  const asked = typeof c.model === 'string' ? c.model.trim() : undefined
  if (asked && !(to === 'ollama' ? isOllamaModel(asked) : isModelId(asked))) throw new HarnessError(to === 'ollama' ? 'model: the name of a model installed in Ollama' : 'model: an id from the list, or "" for the default')

  const effort = c.effort
  if (to === 'codex' && effort !== undefined && effort !== '' && !isCodexEffort(effort)) throw new HarnessError('Choose a Codex reasoning effort or use the default')

  const file = realpathSync(p.envPath)
  const before = readFileSync(file, 'utf8')
  const raw = parseEnvFile(before)
  if (isMaintainerEnv(raw)) throw new HarnessError(MAINTAINER_FIXED, 403)
  const from = pickedOf(raw)
  const state = await readHarnessState(before, probe, [], await sdkKeyConfigured(sdkAuthFileOf(p.seeyouraiHome, p.bot, raw)))
  if (to === 'pi' && from !== 'pi') throw new HarnessError('Pi (experimental) is set by hand: add BOT_HARNESS=pi to the agent\'s .env. Install it with: npm install -g --ignore-scripts @earendil-works/pi-coding-agent', 409)
  const info = state.harnesses.find(h => h.id === to)!
  if (to === 'claude-agent-sdk' && asked) throw new HarnessError('The Agent SDK takes its model in its own setting, not here')
  if (!info.available) throw new HarnessError(info.reason ?? `${LABEL[to]} is not available on this computer`, 409)
  if (to === from && asked === undefined && effort === undefined) return { changed: false, current: to, model: null, notes: [] }

  const { text, notes, wasProvider } = applyHarnessToEnv(before, to, { model: asked, effort: typeof effort === 'string' ? effort : undefined, remember: true })

  if (text !== before) writeFileAtomicSync(file, text, { mode: 0o600 })
  try {
    if (to === 'ollama') {
      const model = asked || wasProvider.BOT_PROVIDER_MODEL || ''
      if (!model) throw new HarnessError('model: the name of a model installed in Ollama')
      const s = await readProviderState(p)
      saveProvider(p, { provider: 'ollama', model, replies: wasProvider.BOT_PROVIDER_REPLY_FALLBACK === '0' ? 'tool' : undefined, applySuggestedCmd: true, rev: s.rev })
    }
  } catch (e) {
    writeFileAtomicSync(file, before, { mode: 0o600 })
    if (e instanceof ProviderSaveError) throw new HarnessError(e.message, e.status)
    throw e
  }
  const after = parseEnvFile(readFileSync(file, 'utf8'))
  return { changed: true, current: to, model: to === 'ollama' ? after.BOT_PROVIDER_MODEL ?? null : to === 'claude-agent-sdk' ? null : modelInCmd(to, after.BOT_CMD), notes }
}

// --- pre-flight ------------------------------------------------------------------------------

export type { PreflightItem, PreflightLevel } from '../lib/harness/preflight-types.ts'

/** What the checks read from this computer. Each is replaceable, so a test needs no real home folder. */
export interface PreflightDeps {
  /** The tool to check (the one the agent would move to). */
  to: Picked
  now?: number
  /** The user's home folder: where agy and Codex keep their settings. */
  userHome: string
  /** A file's text, or null when it is not there. */
  read: (path: string) => string | null
  /** The folder as the tool sees it (links followed), or the same path when it cannot be resolved. */
  real: (path: string) => string
  /** The top folder of the git repository around `dir`, or null. */
  repoRoot: (dir: string) => string | null
}

export const realPreflightDeps = (to: Picked, userHome = homedir()): PreflightDeps => ({
  to, userHome,
  read: path => { try { return readFileSync(path, 'utf8') } catch { return null } },
  real: path => { try { return realpathSync(path) } catch { return path } },
  repoRoot: dir => { for (let d = dir; ; d = dirname(d)) { if (existsSync(join(d, '.git'))) return d; if (dirname(d) === d) return null } },
})

export const TOOL_OF: Record<Picked, AiToolId> = { 'claude-code': 'claude-code', 'claude-agent-sdk': 'claude-code', antigravity: 'antigravity', grok: 'grok', codex: 'codex', ollama: 'ollama', pi: 'ollama' }

/** What switching to `to` costs that the agent has today, as the Settings panel always said it. Telegram only counts for an agent that uses it. */
export function switchGaps(state: HarnessState, to: Picked): Lack[] {
  const lacks = state.harnesses.find(h => h.id === to)?.lacks ?? []
  const had = state.harnesses.find(h => h.id === state.current)?.lacks ?? []
  return to === state.current ? [] : lacks.filter(l => !had.some(h => h.key === l.key) && (l.key !== 'telegram' || state.usesTelegram))
}

export const importsNote = (label: string, imports: readonly string[]): string =>
  `Its CLAUDE.md pulls in ${imports.join(', ')} with @. ${label} does not follow those, so at each start seeyourai writes a copy with the files filled in. CLAUDE.md itself is not changed.`

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
function resetText(iso: string | null): string {
  const t = iso ? new Date(iso) : null
  if (!t || Number.isNaN(t.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `resets ${MONTHS[t.getMonth()]} ${t.getDate()} ${p(t.getHours())}:${p(t.getMinutes())}`
}

/** `trusted` / `no` / `unknown` for a tool's folder trust. Codex keys it by the repository when there is one. */
function trustOf(to: Picked, dir: string, d: PreflightDeps): 'yes' | 'no' | 'unknown' {
  const real = d.real(dir)
  if (to === 'antigravity') {
    const text = d.read(join(d.userHome, '.gemini', 'antigravity-cli', 'settings.json'))
    if (text === null) return 'no'
    try {
      const list = (JSON.parse(text) as { trustedWorkspaces?: unknown }).trustedWorkspaces
      return Array.isArray(list) && list.includes(real) ? 'yes' : 'no'
    } catch { return 'unknown' }
  }
  if (to === 'codex') {
    const text = d.read(join(d.userHome, '.codex', 'config.toml'))
    if (text === null) return 'no'
    // Codex trusts by the repository when the folder is inside one: a key for the folder alone does not count there.
    const repo = d.repoRoot(real)
    const keys = new Set([repo && repo !== real ? repo : real])
    let section: string | null = null
    for (const line of text.split('\n')) {
      const head = /^\s*\[projects\.(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\]\s*$/.exec(line)
      if (head) { section = (head[1] ?? head[2] ?? '').replace(/\\(.)/g, '$1'); continue }
      if (/^\s*\[/.test(line)) { section = null; continue }
      if (section !== null && keys.has(section) && /^\s*trust_level\s*=\s*["']trusted["']/.test(line)) return 'yes'
    }
    return 'no'
  }
  return 'unknown'
}

/**
 * The checklist for moving an agent to `deps.to`: installed, signed in, plan left, folder trusted, and what it
 * stops doing. Pure: everything it reads comes in. `block` means the switch must not happen, `warn` means it can
 * but the owner should know.
 */
export function preflight(state: HarnessState, setup: AiSetup, botDir: string, deps: PreflightDeps): PreflightItem[] {
  const to = deps.to
  const info = state.harnesses.find(h => h.id === to)
  const label = info?.label ?? LABEL[to]
  const items: PreflightItem[] = []
  if (!info?.available) {
    items.push({ key: 'installed', level: 'block', text: info?.reason ?? `${label} is not available on this computer.`, fix: to === 'ollama' ? 'Start Ollama on this computer.' : `Install ${label} on this computer.` })
    return items
  }
  items.push({ key: 'installed', level: 'ok', text: `${label} is installed.` })

  const tool = setup.tools.find(t => t.id === TOOL_OF[to])
  if (to !== 'ollama' && to !== 'claude-agent-sdk') {
    if (tool?.signedIn === null) items.push({ key: 'signed-in', level: 'block', text: `${label} is not signed in on this computer.`, fix: `Sign in to ${label} in a terminal, then check again.` })
    else if (!tool || tool.signedIn === 'unknown') items.push({ key: 'signed-in', level: 'warn', text: `Could not confirm ${label} is signed in.` })
    else items.push({ key: 'signed-in', level: 'ok', text: `Signed in to ${label}.` })

    const now = deps.now ?? Date.now()
    const out = outOfCreditReason(tool?.usage, now, setup.readAt)
    if (out) items.push({ key: 'plan', level: 'block', text: `No plan left on ${label}: ${out}.`, fix: 'Pick another tool, or wait for the limit to reset.' })
    else if (tool?.usage?.length) {
      const overall = tool.usage.filter(w => !w.group)
      const low = [...(overall.length ? overall : tool.usage)].sort((a, b) => a.remainingPct - b.remainingPct)[0]!
      const left = Math.max(0, Math.round(low.remainingPct))
      const reset = resetText(low.resetsAt)
      if (low.remainingPct < 10) items.push({ key: 'plan', level: 'warn', text: `Only ${left}% of the ${low.windowLabel} plan is left${reset ? `, ${reset}` : ''}.`, fix: 'It may run out soon: keep another tool ready.' })
      else items.push({ key: 'plan', level: 'ok', text: `${left}% of the ${low.windowLabel} plan is left${reset ? `, ${reset}` : ''}.` })
    }
  }

  if (to === 'antigravity' || to === 'codex' || to === 'grok') {
    const trust = to === 'grok' ? 'unknown' : trustOf(to, botDir, deps)
    if (trust === 'yes') items.push({ key: 'trust', level: 'ok', text: `${label} already trusts this agent's folder.` })
    else if (to === 'grok') items.push({ key: 'trust', level: 'warn', text: 'Grok Build will ask whether to trust this folder on its first start.', fix: "Answer it in the agent's terminal." })
    else {
      const byRepo = to === 'codex' && (() => { const r = deps.repoRoot(deps.real(botDir)); return !!r && r !== deps.real(botDir) })()
      items.push({ key: 'trust', level: 'warn', text: byRepo ? `${label} trusts by repository, and this folder is inside one: it may still ask on its first start, even after this folder is trusted.` : `${label} has not been told to trust this agent's folder: it will ask on its first start.`, fix: "Answer yes in the agent's terminal." })
    }
  }

  for (const l of switchGaps(state, to)) items.push({ key: `gap-${l.key}`, level: 'warn', text: l.text })
  if (to !== state.current && to !== 'claude-code' && to !== 'ollama' && state.imports.length) items.push({ key: 'gap-imports', level: 'warn', text: importsNote(label, state.imports) })
  return items
}
