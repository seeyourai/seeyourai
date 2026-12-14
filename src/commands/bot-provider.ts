// What a bot runs on, for the admin page: read it, list the models it could use,
// and save it. The rules are provider.ts's own (what launch refuses, this refuses
// to write); operator guide: docs/OLLAMA.md.

import { isMaintainerEnv, MAINTAINER_FIXED } from '../lib/bot/maintainer-role.ts'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { declaredBotDir } from '../lib/bot/config.ts'
import { parseEnvFile, setLiveEnvLine, type EnvRecord } from '../lib/bot/env-file.ts'
import { channelServerSpec, type McpServerSpec } from '../lib/channels/channel-setup.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { assertProviderLaunchable, deniesReply, PROVIDER_KEYS, providerUrl, replyFallbackOn, resolveProvider, words } from '../lib/bot/provider.ts'
import { attachmentsDir } from './chat.ts'
import { hasWebServer } from '../lib/channels/channel-status.ts'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'

/** Smallest context worth running Claude Code in (docs/OLLAMA.md). */
export const MIN_CONTEXT = 32768

/**
 * How a bot on Ollama answers web chat: with its reply tool; with that, and the
 * turn's final text when it forgot (BOT_PROVIDER_REPLY_FALLBACK); or with the final
 * text alone, its reply tool taken away in BOT_CMD.
 */
export const REPLIES = ['tool', 'fallback', 'text'] as const
export type Replies = (typeof REPLIES)[number]
/** When nothing is chosen. A .env without BOT_PROVIDER_REPLY_FALLBACK runs with it too. */
export const DEFAULT_REPLIES: Replies = 'fallback'

/** How this .env answers as it is; undefined = BOT_CMD takes the reply tool away and the fallback is off. */
export function repliesOf(raw: EnvRecord): Replies | undefined {
  const fallback = replyFallbackOn(raw)
  return deniesReply(raw.BOT_CMD || 'claude') ? (fallback ? 'text' : undefined) : fallback ? 'fallback' : 'tool'
}

export interface ProviderPaths {
  /** The bot's declaration. */
  envPath: string
  bot: string
  seeyouraiHome: string
  /** For the .mcp.json line we suggest. */
  harnessDir: string
}

export interface ProviderState {
  bot: string
  /** 'claude' = an ordinary bot. */
  provider: 'claude' | 'ollama'
  model: string
  context: string
  /** undefined = the saved BOT_CMD takes the reply tool away and nothing speaks for it. */
  replies?: Replies
  /** Where its model answers; absent when the declared URL is refused. */
  url?: string
  /** Why the saved declaration would not launch. (Not `error`: the page's fetch takes that for a failed request.) */
  refused?: string
  /** Why launch would refuse this bot on Ollama whatever the model is. */
  blocker?: string
  /** BOT_CMD as it would have to be, when it needs a change we can spell out. */
  suggestedCmd?: string
  /** The same for text replies. */
  suggestedTextCmd?: string
  /** BOT_CMD takes the reply tool away, which would leave the bot mute in web chat on Claude. `cmd` = BOT_CMD without that, when we can spell it out. */
  mute?: { cmd?: string }
  /** What else Ollama needs, or would ignore. Nothing here is changed for you. */
  notes: string[]
  /** An .mcp.json for the bot's folder, when it lacks the web channel. */
  mcpSnippet?: string
  configDir: string
  /** Changes whenever the keys this page edits do. */
  rev: string
}

const ALL_KEYS = ['BOT_PROVIDER', ...PROVIDER_KEYS]

const rev = (raw: EnvRecord): string =>
  createHash('sha256').update(JSON.stringify([...ALL_KEYS, 'BOT_CMD'].map(k => raw[k] ?? null))).digest('hex').slice(0, 16)

/** Why launch would refuse this .env, by its own checks. undefined = it would launch, or is not a provider bot. */
export function launchRefusal(raw: EnvRecord, p: ProviderPaths, botDir = declaredBotDir(p.seeyouraiHome, p.bot, raw)): string | undefined {
  const provider = resolveProvider({ raw, ambient: process.env, seeyouraiHome: p.seeyouraiHome, botName: p.bot, botCmd: raw.BOT_CMD || 'claude' })
  if (!provider) return undefined
  try {
    assertProviderLaunchable({ provider, botName: p.bot, botDir })
  } catch (e) {
    return (e instanceof Error ? e.message : String(e)).replace(`${p.bot}: not launching: `, '')
  }
  return undefined
}

// --- BOT_CMD -------------------------------------------------------------------

/** Flags that go: what they are for does not work, or may not be used, on Ollama. */
const DROP_BARE = /^--(allow-)?dangerously-skip-permissions$/
const DROP_ONE = /^--(model|remote-control-session-name-prefix)$/
const DROP_OPTIONAL = /^--(remote-control|rc)$/
const DROP_MANY = /^--(channels|dangerously-load-development-channels)$/
const DROP_JOINED = /^--(model|channels|remote-control|rc|remote-control-session-name-prefix)=/

/** In front of BOT_CMD, for a model too small to think first. The backslashes keep the quotes through the shell. */
export const THINKING_OFF = 'CLAUDE_CODE_EXTRA_BODY={\\"thinking\\":{\\"type\\":\\"disabled\\"}}'

const REPLY_TOOLS = 'mcp__web__reply,mcp__web__react'
const ONLY_REPLY_TOOLS = /^['"]?mcp__web__re(ply|act)(,mcp__web__re(ply|act))*['"]?$/
const ALLOWED = /^--(allowedTools|allowed-tools)(=|$)/
const DENIED = /^--(disallowedTools|disallowed-tools)(=|$)/

/** Lets the bot read pictures and files sent in chat, which lie outside its folder; undefined for a path that can't be written plainly. */
export function attachmentsRule(seeyouraiHome: string, bot: string): string | undefined {
  const dir = attachmentsDir(seeyouraiHome, bot)
  return /^\/[\w./@+-]+$/.test(dir) ? `"Read(/${dir}/**)"` : undefined
}
const readsAttachments = (cmd: string) => /Read\(\/\/[^)]*web\/attachments\/\*\*\)|--allowed-?tools[=\s](?:(?!\s--).)*(?<![\w(])Read(?![\w(])/i.test(cmd)

/** Without the reply tools in the lists of `flag`. */
function withoutReplyTools(w: string[], flag: RegExp): string[] {
  const out: string[] = []
  for (let i = 0; i < w.length; i++) {
    const t = w[i]!
    if (!flag.test(t)) { out.push(t); continue }
    const eq = t.indexOf('=')
    const list: string[] = eq >= 0 ? [t.slice(eq + 1)] : []
    while (i + 1 < w.length && !w[i + 1]!.startsWith('-')) list.push(w[++i]!)
    const keep = list.filter(x => !ONLY_REPLY_TOOLS.test(x))
    if (keep.length) out.push(...(eq >= 0 && keep[0] === list[0] ? [t, ...keep.slice(1)] : [eq >= 0 ? t.slice(0, eq) : t, ...keep]))
  }
  return out
}

/** `cmd` as a provider bot would want it; the same string when it is fine, null when it is not ours to rewrite. */
export function suggestProviderCmd(cmd: string, allowBypass: boolean, replies: Replies = 'tool', attachments?: string): string | null {
  const w = words(cmd)
  if (!w) return null
  const start = w.findIndex(x => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(x))
  if (start < 0 || !/(^|\/)claude$/.test(w[start]!)) return null
  let out = w.slice(0, start + 1)
  const flag = (i: number) => i < w.length && w[i]!.startsWith('-')
  for (let i = start + 1; i < w.length; i++) {
    const t = w[i]!
    const [name, joined] = [t.split('=')[0]!, t.includes('=') ? t.slice(t.indexOf('=') + 1) : undefined]
    if (DROP_BARE.test(t) && !allowBypass) continue
    if (DROP_JOINED.test(t)) continue
    if (DROP_ONE.test(t)) { i++; continue }
    if (DROP_OPTIONAL.test(t)) { if (i + 1 < w.length && !flag(i + 1)) i++; continue }
    if (DROP_MANY.test(t)) { while (i + 1 < w.length && !flag(i + 1)) i++; continue }
    if (name === '--permission-mode' && !allowBypass) {
      const mode = (joined ?? w[i + 1] ?? '').replace(/['"]/g, '')
      if (mode === 'auto' || /^bypassPermissions$/i.test(mode)) { if (joined === undefined) i++; continue }
    }
    out.push(t)
  }
  const has = (re: RegExp) => out.some(t => re.test(t))
  if (!has(/^--strict-mcp-config$/)) out.push('--strict-mcp-config')
  if (!has(/^--mcp-config(=|$)/)) out.push('--mcp-config', '.mcp.json')
  if (replies === 'text') {
    if (!deniesReply(out.join(' '))) out = [...withoutReplyTools(out, ALLOWED), '--disallowedTools', REPLY_TOOLS]
  } else {
    if (deniesReply(out.join(' '))) out = withoutReplyTools(out, DENIED)
    if (deniesReply(out.join(' '))) return null
    const lists = out.flatMap((t, i) => (ALLOWED.test(t) ? [i] : []))
    const i = lists[0]
    if (i === undefined) out.push('--allowedTools', REPLY_TOOLS)
    // What is left of text replies.
    else if (attachments && lists.length === 1 && out[i + 1] === attachments && (i + 2 === out.length || out[i + 2]!.startsWith('-'))) out.splice(i + 1, 0, REPLY_TOOLS)
  }
  if (attachments && !allowBypass && !readsAttachments(out.join(' '))) {
    if (out.at(-1) !== REPLY_TOOLS || out.at(-2) !== '--allowedTools') out.push('--allowedTools')
    out.push(attachments)
  }
  const next = out.join(' ')
  return next === w.join(' ') ? cmd : next
}

/** `cmd` with the reply tools off its deny list and nothing else changed; null = not ours to rewrite. */
function withReplyTools(cmd: string): string | null {
  const w = words(cmd)
  if (!w || !/(^|\/)claude$/.test(w.find(x => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(x)) ?? '')) return null
  const next = withoutReplyTools(w, DENIED).join(' ')
  return deniesReply(next) ? null : next
}

/** BOT_CMD without the thinking-off of ours, which is for the small model it would be leaving. */
const backOnClaude = (raw: EnvRecord): string | undefined =>
  raw.BOT_PROVIDER && raw.BOT_CMD?.startsWith(`${THINKING_OFF} `) ? raw.BOT_CMD.slice(THINKING_OFF.length + 1) : raw.BOT_CMD

function cmdNotes(cmd: string, fallback: boolean, allowBypass: boolean): string[] {
  const has = (re: RegExp) => re.test(cmd)
  const notes: string[] = []
  if (has(/--channels\b|--dangerously-load-development-channels\b/)) notes.push('The channel flags in BOT_CMD do nothing on Ollama: Claude Code turns channel notifications off there.')
  if (has(/--remote-control\b/)) notes.push('--remote-control in BOT_CMD does not work on Ollama.')
  if (has(/--model\b/)) notes.push('--model in BOT_CMD overrides the model chosen here.')
  if (!has(/--strict-mcp-config\b/) || !has(/--mcp-config\b/)) notes.push('BOT_CMD has no --strict-mcp-config --mcp-config .mcp.json: the first launch will stop at the "New MCP server found" question.')
  if (!allowBypass && !readsAttachments(cmd)) notes.push('BOT_CMD does not let it read pictures and files sent in chat (--allowedTools): it will ask for permission, or fail.')
  if (deniesReply(cmd)) {
    if (!fallback) notes.push('BOT_CMD takes the reply tool away (--disallowedTools) and the reply fallback is off: nothing it says reaches the chat.')
    return notes
  }
  const allowed = /--allowed-?tools\b/i.test(cmd)
  if (!allowed || !/mcp__web(__reply\b|['",\s]|$)/.test(cmd)) notes.push('BOT_CMD does not allow mcp__web__reply (--allowedTools): every reply will wait for a permission prompt.')
  return notes
}

/** The web channel, for a bot's .mcp.json. */
export const webServerSpec = (harnessDir: string): McpServerSpec => channelServerSpec('web', harnessDir)

// --- read ----------------------------------------------------------------------

export async function readProviderState(p: ProviderPaths): Promise<ProviderState> {
  const raw = parseEnvFile(readFileSync(p.envPath, 'utf8'))
  const cmd = raw.BOT_CMD || 'claude'
  const allowBypass = raw.BOT_PROVIDER_ALLOW_BYPASS === '1'
  const endpoint = providerUrl(raw)
  // What stands in the way apart from what this page sets.
  const trial: EnvRecord = { ...raw, BOT_PROVIDER: 'ollama', BOT_PROVIDER_MODEL: 'model', BOT_PROVIDER_CONTEXT: '', BOT_PROVIDER_REPLY_FALLBACK: '0' }
  const blocker = launchRefusal(trial, p)
  const suggest = (r: Replies) => {
    const s = suggestProviderCmd(cmd, allowBypass, r, attachmentsRule(p.seeyouraiHome, p.bot))
    return s && s !== cmd && !cmdRefusal({ ...trial, BOT_CMD: s }, p) ? s : undefined
  }
  const [suggestedCmd, suggestedTextCmd] = [suggest('tool'), suggest('text')]
  const fallback = replyFallbackOn(raw)
  const replies = repliesOf(raw)

  const unmuted = withReplyTools(backOnClaude(raw) || 'claude')

  const notes = cmdNotes(cmd, fallback, allowBypass)
  const dir = declaredBotDir(p.seeyouraiHome, p.bot, raw)
  const otherMcp = /--mcp-config[= ]+(?!['"]?(?:\.\/)?\.mcp\.json\b)/.test(cmd)
  let mcpSnippet: string | undefined
  if (!otherMcp && !hasWebServer(dir)) {
    const there = existsSync(join(dir, '.mcp.json'))
    notes.push(`${join(dir, '.mcp.json')} ${there ? 'has no "web" server' : 'does not exist'}: without one, web chat cannot reach this agent.`)
    mcpSnippet = JSON.stringify({ mcpServers: { web: webServerSpec(p.harnessDir) } }, null, 2)
  }
  if (raw.SEEYOURAI_DIR && !existsSync(join(expandTilde(raw.SEEYOURAI_DIR), 'src', 'commands', 'inject.ts'))) {
    notes.push(`SEEYOURAI_DIR points at ${raw.SEEYOURAI_DIR}, which cannot type messages into the session (too old): web chat will not arrive.`)
  }
  const refused = launchRefusal(raw, p)
  const resolved = resolveProvider({ raw, ambient: process.env, seeyouraiHome: p.seeyouraiHome, botName: p.bot, botCmd: cmd })
  return {
    bot: p.bot,
    provider: resolved ? 'ollama' : 'claude',
    model: raw.BOT_PROVIDER_MODEL ?? '',
    context: raw.BOT_PROVIDER_CONTEXT ?? '',
    ...(replies ? { replies } : {}),
    ...(endpoint.error ? {} : { url: endpoint.url }),
    ...(refused ? { refused } : {}),
    ...(blocker ? { blocker } : {}),
    ...(suggestedCmd ? { suggestedCmd } : {}),
    ...(suggestedTextCmd ? { suggestedTextCmd } : {}),
    ...(deniesReply(cmd) ? { mute: unmuted ? { cmd: unmuted } : {} } : {}),
    notes,
    ...(mcpSnippet ? { mcpSnippet } : {}),
    configDir: resolved?.configDir ?? join(p.seeyouraiHome, 'providers', p.bot, 'claude'),
    rev: rev(raw),
  }
}

const cmdRefusal = (raw: EnvRecord, p: ProviderPaths): string | undefined =>
  resolveProvider({ raw, ambient: process.env, seeyouraiHome: p.seeyouraiHome, botName: p.bot, botCmd: raw.BOT_CMD || 'claude' })?.error

// --- save ----------------------------------------------------------------------

/** A save that was refused; nothing was written. */
export class ProviderSaveError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

export interface ProviderChoice {
  provider?: unknown
  model?: unknown
  context?: unknown
  replies?: unknown
  /** Also set BOT_CMD to the command GET suggested (for Claude: `mute.cmd`). */
  applySuggestedCmd?: unknown
  rev?: unknown
}

const text = (v: unknown, what: string): string => {
  const s = v === undefined || v === null ? '' : typeof v === 'number' ? String(v) : v
  if (typeof s !== 'string') throw new ProviderSaveError(`${what} must be text`)
  const t = s.trim()
  if (/[\x00-\x1f\x7f]/.test(t)) throw new ProviderSaveError(`${what} must be a single line`)
  return t
}

/**
 * Write what a bot runs on: every key in one go, or none. Synchronous from read to
 * rename, so nothing else in this process can write the file in between.
 */
export function saveProvider(p: ProviderPaths, c: ProviderChoice): { changed: boolean; keys: string[] } {
  if (c.provider !== 'claude' && c.provider !== 'ollama') throw new ProviderSaveError(`unknown provider (claude or ollama)`)
  if (c.applySuggestedCmd !== undefined && typeof c.applySuggestedCmd !== 'boolean') throw new ProviderSaveError('applySuggestedCmd must be true or false')
  const file = realpathSync(p.envPath)
  const before = readFileSync(file, 'utf8')
  const raw = parseEnvFile(before)
  if (isMaintainerEnv(raw)) throw new ProviderSaveError(MAINTAINER_FIXED, 403)
  if (c.rev !== rev(raw)) throw new ProviderSaveError('the config changed since this page read it; reload and try again', 409)

  const want: Record<string, string | null> = {}
  if (c.provider === 'claude') {
    for (const k of ALL_KEYS) want[k] = null
    let cmd = backOnClaude(raw)
    if (c.applySuggestedCmd && deniesReply(cmd || 'claude')) {
      const s = withReplyTools(cmd!)
      if (s === null) throw new ProviderSaveError('BOT_CMD is not a plain claude command; change it by hand')
      cmd = s
    }
    if (cmd !== raw.BOT_CMD) want.BOT_CMD = cmd!
  } else {
    want.BOT_PROVIDER = 'ollama'
    want.BOT_PROVIDER_MODEL = text(c.model, 'model')
    // Left out keeps what is there; only an empty value takes it away. A new model is not a new context.
    want.BOT_PROVIDER_CONTEXT = c.context === undefined ? (raw.BOT_PROVIDER_CONTEXT ?? null) : text(c.context, 'context') || null
    const replies = c.replies === undefined ? repliesOf(raw) : REPLIES.find(r => r === c.replies)
    if (!replies) throw new ProviderSaveError('choose how it answers: tool, fallback or text')
    // Written either way: without the line a bot gets the fallback.
    want.BOT_PROVIDER_REPLY_FALLBACK = replies === 'tool' ? '0' : '1'
    if (c.applySuggestedCmd) {
      const s = suggestProviderCmd(raw.BOT_CMD || 'claude', raw.BOT_PROVIDER_ALLOW_BYPASS === '1', replies, attachmentsRule(p.seeyouraiHome, p.bot))
      if (s === null) throw new ProviderSaveError('BOT_CMD is not a plain claude command; change it by hand')
      want.BOT_CMD = s
    }
    const denies = deniesReply(want.BOT_CMD ?? (raw.BOT_CMD || 'claude'))
    if (replies === 'text' && !denies) throw new ProviderSaveError(`text replies need BOT_CMD to take the reply tool away (--disallowedTools ${REPLY_TOOLS}); tick the BOT_CMD change, or make it by hand`)
    if (replies !== 'text' && denies) throw new ProviderSaveError('BOT_CMD takes the reply tool away (--disallowedTools), so only text replies work; tick the BOT_CMD change, or make it by hand')
  }

  let after = before
  try {
    for (const [k, v] of Object.entries(want)) if ((raw[k] ?? null) !== v) after = setLiveEnvLine(after, k, v)
  } catch (e) {
    throw new ProviderSaveError(e instanceof Error ? e.message : String(e))
  }
  // Read back as launch will read it: these keys as asked, every other as it was.
  const next = parseEnvFile(after)
  const expected: EnvRecord = { ...raw }
  for (const [k, v] of Object.entries(want)) {
    if (v === null) delete expected[k]
    else expected[k] = v
  }
  const keys = [...new Set([...Object.keys(next), ...Object.keys(expected)])]
  if (keys.some(k => next[k] !== expected[k])) throw new ProviderSaveError('that cannot be written to this .env without changing something else; edit it by hand')
  if (c.provider === 'ollama') {
    const why = launchRefusal(next, p)
    if (why) throw new ProviderSaveError(why)
  }
  if (after === before) return { changed: false, keys: [] }

  writeFileAtomicSync(file, after, { mode: 0o600 })
  return { changed: true, keys: Object.keys(want).filter(k => (raw[k] ?? null) !== want[k]) }
}

// --- models --------------------------------------------------------------------

export interface OllamaModel {
  name: string
  size?: number
  /** The num_ctx it was made with; null = none set (Ollama's default applies); absent = unknown. */
  numCtx?: number | null
  /** The most its architecture takes. */
  maxContext?: number
  /** false = it cannot call tools, so it can neither work nor reply. */
  tools?: boolean
  /** Runs on Ollama's servers, not on this machine. */
  cloud?: boolean
}
export type ModelList = { ok: true; url: string; models: OllamaModel[] } | { ok: false; url?: string; reason: string }

const MAX_MODELS = 100
const MAX_DETAILS = 40

/** JSON from one fixed path below `base`: no redirects, a deadline, a size cap. Never returns or quotes a raw body. */
async function ollamaJson(base: string, path: string, signal: AbortSignal, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(base + path, {
    signal,
    redirect: 'manual',
    ...(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!res.ok) {
    await res.body?.cancel().catch(() => {})
    throw new Error(`it answered HTTP ${res.status}`)
  }
  const chunks: Uint8Array[] = []
  let n = 0
  for await (const c of res.body ?? []) {
    n += c.length
    if (n > 2_000_000) throw new Error('its answer is too long')
    chunks.push(c)
  }
  let v: unknown
  try {
    v = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new Error('its answer is not JSON')
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('its answer is not what Ollama sends')
  return v as Record<string, unknown>
}

const caps = (v: unknown): boolean | undefined => (Array.isArray(v) ? v.includes('tools') : undefined)

/** What the Ollama at a checked URL (providerUrl) has installed. */
export async function listModels(url: string, timeoutMs = 3000): Promise<ModelList> {
  let tags: Record<string, unknown>
  try {
    tags = await ollamaJson(url, '/api/tags', AbortSignal.timeout(timeoutMs))
    if (!Array.isArray(tags.models)) throw new Error('its answer is not what Ollama sends')
  } catch (e) {
    const err = e as Error
    const why = /^it(s)? answer/.test(err.message) ? `: ${err.message}` : err.name === 'TimeoutError' ? ` (no answer in ${timeoutMs / 1000}s)` : ''
    return { ok: false, url, reason: `Ollama is not running at ${url}${why}` }
  }
  const models: OllamaModel[] = []
  for (const m of (tags.models as Record<string, unknown>[]).slice(0, MAX_MODELS)) {
    const name = m?.name
    if (typeof name !== 'string' || name.length > 200 || /[\s\x00-\x1f\x7f]/.test(name) || name.startsWith('-')) continue
    const tools = caps(m.capabilities)
    models.push({
      name,
      ...(typeof m.size === 'number' ? { size: m.size } : {}),
      ...(tools === undefined ? {} : { tools }),
      ...(m.remote_host || m.remote_model ? { cloud: true } : {}),
    })
  }
  // Details are extra: whatever has not arrived in time is left unknown.
  const deadline = AbortSignal.timeout(timeoutMs)
  const queue = models.slice(0, MAX_DETAILS)
  const worker = async () => {
    for (let m = queue.shift(); m; m = queue.shift()) {
      try {
        const d = await ollamaJson(url, '/api/show', deadline, { model: m.name })
        const ctx = typeof d.parameters === 'string' ? /^num_ctx\s+"?(\d{1,9})"?\s*$/m.exec(d.parameters) : null
        m.numCtx = ctx ? Number(ctx[1]) : null
        const info = (d.model_info && typeof d.model_info === 'object' ? d.model_info : {}) as Record<string, unknown>
        const max = Object.entries(info).find(([k, v]) => k.endsWith('.context_length') && typeof v === 'number')
        if (max) m.maxContext = max[1] as number
        m.tools ??= caps(d.capabilities)
      } catch {
        /* unknown */
      }
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
  return { ok: true, url, models }
}

const inFlight = new Map<string, Promise<ModelList>>()

/** The models of the Ollama this bot's .env names (or the default one). The caller cannot choose the address. */
export async function listProviderModels(envPath: string, timeoutMs = 3000): Promise<ModelList> {
  const endpoint = providerUrl(parseEnvFile(readFileSync(envPath, 'utf8')))
  if (endpoint.error) return { ok: false, reason: endpoint.error }
  let p = inFlight.get(endpoint.url)
  if (!p) {
    p = listModels(endpoint.url, timeoutMs).finally(() => inFlight.delete(endpoint.url))
    inFlight.set(endpoint.url, p)
  }
  return p
}
