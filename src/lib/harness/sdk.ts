// An agent on the Claude Agent SDK (BOT_HARNESS=claude-agent-sdk), the pure half: the names of
// its files, its settings, its launch environment, the tool policy it runs under, and how its
// status reads. Experimental (docs/design/agent-sdk-harness.md, PR1).
//
// How it runs: the watchdog starts `seeyourai internal sdk-runner` (commands/sdk-runner.ts) as an
// argv child. The runner opens one `query()` that lives as long as it does, fed by an async
// iterable of user messages, and keeps at most one turn in flight. Mail and web reach it the way
// they reach Antigravity, Grok Build and Codex: the channel servers run in "hook" delivery
// (channels/agent-inbox.ts) and write each message to `.watchdog/agent-inbox/`; the runner moves
// it into its own queue on disk (lib/harness/sdk-queue.ts) before it submits anything.
//
// Credentials: the Anthropic API key is in a private file outside the brain and the declaration
// (lib/harness/sdk-auth.ts), read only by the runner and given only to the SDK's own process.

import { existsSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { AGENT_INBOX } from './antigravity.ts'

/** In the bot's `.watchdog/`: the runner's status snapshot, written whole (temp + rename). */
export const SDK_STATUS = 'sdk-status.json'
/** In the bot's `.watchdog/`: what each launch of the runner is numbered, so old status is not believed. */
export const SDK_GENERATION = 'sdk-generation'
/** In the bot's `.watchdog/`: the transcript the dashboard shows in place of a terminal (JSON lines). */
export const SDK_TRANSCRIPT = 'sdk-transcript.jsonl'
/** In the bot's `.watchdog/`: the durable queue (queued, submitted, done, interrupted). */
export const SDK_QUEUE = 'sdk-queue'

/** The only channel servers an SDK agent starts in PR1. */
export const SDK_CHANNELS = ['mail', 'web'] as const

// Settings in the declaration (`~/.seeyourai/bots/<bot>.env`).
export const SDK_AUTH_FILE_KEY = 'BOT_SDK_AUTH_FILE'
export const SDK_WORKSPACE_KEY = 'BOT_SDK_WORKSPACE_ID'
export const SDK_MODEL_KEY = 'BOT_SDK_MODEL'
export const SDK_EFFORT_KEY = 'BOT_SDK_EFFORT'

/** The env the runner hands the generation in. */
export const SDK_GENERATION_ENV = 'SEEYOURAI_SDK_GENERATION'

const CREDENTIAL_ENV = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_CUSTOM_HEADERS', 'CLAUDE_CODE_OAUTH_TOKEN']

/**
 * What the runner (and every channel server under it) is started with. Hook delivery into the
 * agent inbox, no Telegram, and no Anthropic credential from the watchdog's own environment: the
 * runner adds the agent's key only to the SDK process's env (sdkProcessEnv).
 */
export function applySdkEnv(env: Record<string, string>, stateDir: string): void {
  env.BOT_CHANNEL_DELIVERY = 'hook'
  env.BOT_AGENT_INBOX = `${stateDir}/${AGENT_INBOX}`
  delete env.TELEGRAM_BOT_TOKEN
  delete env.TELEGRAM_CHAT_ID
  env.TELEGRAM_STATE_DIR = `${stateDir}/no-telegram`
  for (const k of CREDENTIAL_ENV) delete env[k]
}

/** The workspace header, as Claude Code reads ANTHROPIC_CUSTOM_HEADERS ("Name: value" lines). */
export function workspaceHeader(workspaceId: string | undefined): string | undefined {
  const id = (workspaceId ?? '').trim()
  return id ? `anthropic-workspace-id: ${id}` : undefined
}

/** A workspace ID as the Console shows it: letters, digits, `_` and `-`. Empty clears it. */
export function isWorkspaceId(v: string): boolean {
  return /^[A-Za-z0-9_-]{1,128}$/.test(v)
}

/** The SDK process's env: the runner's, plus the key and the header. Nothing else gets these. */
export function sdkProcessEnv(base: Record<string, string>, key: string, workspaceId?: string): Record<string, string> {
  const env: Record<string, string> = { ...base }
  for (const k of CREDENTIAL_ENV) delete env[k]
  env.ANTHROPIC_API_KEY = key
  const header = workspaceHeader(workspaceId)
  if (header) env.ANTHROPIC_CUSTOM_HEADERS = header
  env.CLAUDE_AGENT_SDK_CLIENT_APP = 'seeyourai'
  return env
}

/**
 * A channel server as the SDK starts it: through `env -u`, so the key and header the SDK process
 * holds never reach the server's own environment. argv only, no shell.
 */
export function withoutCredentials(spec: { command: string; args?: string[] }): { command: string; args: string[] } {
  const unset = CREDENTIAL_ENV.flatMap(k => ['-u', k])
  return { command: '/usr/bin/env', args: [...unset, spec.command, ...(spec.args ?? [])] }
}

// ---------------------------------------------------------------------------------------------
// Redaction

const KEY_RE = /sk-ant-[A-Za-z0-9_-]+/g

/** `text` with every Anthropic key, and each of `secrets`, replaced. For logs, status, transcript, errors. */
export function redactSecrets(text: string, secrets: readonly string[] = []): string {
  let out = text
  for (const s of secrets) if (s && s.length >= 8) out = out.split(s).join('[redacted]')
  return out.replace(KEY_RE, 'sk-ant-[redacted]')
}

// ---------------------------------------------------------------------------------------------
// Tool policy. PR1 has no approval relay: what is not allowed here is denied, never asked.

/** Built-in tools it has at all (`tools`). No shell, no subagents, no web fetch. */
export const SDK_BUILTIN_TOOLS = ['Read', 'Glob', 'Grep', 'Write', 'Edit'] as const
/** Denied by name too, in case a setting brings them back. */
export const SDK_DENIED_TOOLS = ['Bash', 'BashOutput', 'KillShell', 'Task', 'Agent', 'WebFetch', 'WebSearch', 'NotebookEdit', 'Skill']
/** Allowed without a prompt: the file tools (the hook confines them) and the channel servers' tools. */
export const SDK_ALLOWED_TOOLS = [...SDK_BUILTIN_TOOLS, ...SDK_CHANNELS.map(c => `mcp__${c}`)]

const WRITE_TOOLS = new Set(['Write', 'Edit'])
const FILE_TOOLS = new Set<string>(SDK_BUILTIN_TOOLS)
/** Inside the bot's folder but never the agent's to touch: its runtime state, git, and the settings it starts with. */
const PROTECTED = ['.watchdog', '.git', '.mcp.json', '.claude/settings.json', '.claude/settings.local.json']
/** Of those, what is not read either. */
const UNREADABLE = ['.watchdog', '.git']

export interface ToolPolicy {
  botDir: string
  /** Read-only roots besides the folder (the web channel's attachments). */
  readRoots: string[]
  /** Never readable, wherever they are (the auth file). */
  forbidden: string[]
  /** Never writable, wherever they are: the engine's own folder and the agent's launch config, when they sit inside its folder. */
  noWrite?: string[]
  /** Compare paths ignoring case (default: on macOS and Windows, whose disks are case-insensitive). */
  caseInsensitive?: boolean
}

const FOLDS = process.platform === 'darwin' || process.platform === 'win32'

export type ToolDecision = { allow: true } | { allow: false; reason: string }

/**
 * The real place a path names: symlinks followed in its nearest existing parent (the rest, not
 * yet there, appended as typed). A write through a link, or into a folder a link names, is judged
 * by where it lands.
 */
function canonical(p: string): string {
  const abs = resolve(p)
  const tail: string[] = []
  let at = abs
  while (!existsSync(at)) {
    const up = dirname(at)
    if (up === at) return abs
    tail.unshift(basename(at))
    at = up
  }
  try {
    return join(realpathSync.native(at), ...tail)
  } catch {
    return abs
  }
}

const inside = (root: string, p: string, fold: boolean): boolean => {
  let a = canonical(root)
  let b = canonical(p)
  if (fold) {
    // NFKC then lower: the disk also folds ſ (U+017F) to s and the Kelvin sign (U+212A) to k.
    a = a.normalize('NFKC').toLowerCase()
    b = b.normalize('NFKC').toLowerCase()
  }
  const r = relative(a, b)
  return r === '' || (!r.startsWith('..') && !isAbsolute(r))
}

/** The paths a file tool's input names. */
function pathsOf(input: Record<string, unknown>): string[] {
  const out: string[] = []
  for (const k of ['file_path', 'path', 'notebook_path']) if (typeof input[k] === 'string' && input[k]) out.push(input[k] as string)
  return out
}

/**
 * May this call run? The host's own check, run as a PreToolUse hook so it holds even for a call
 * that would skip `canUseTool`. File tools stay in the bot's folder (reads also in its
 * attachments), never the auth file nor the protected files; MCP tools only from its channels.
 */
export function decideSdkTool(name: string, input: Record<string, unknown>, p: ToolPolicy): ToolDecision {
  const mcp = /^mcp__([^_]+(?:_[^_]+)*)__/.exec(name)
  if (mcp) return (SDK_CHANNELS as readonly string[]).includes(mcp[1]!) ? { allow: true } : { allow: false, reason: `${name} is not one of this agent's tools` }
  if (!FILE_TOOLS.has(name)) return { allow: false, reason: `${name} is turned off for Claude Agent SDK agents in this version` }
  const pattern = typeof input.pattern === 'string' ? input.pattern : ''
  if (name === 'Glob' && (isAbsolute(pattern) || pattern.split(/[\\/]/).includes('..'))) return { allow: false, reason: 'Glob patterns stay inside the agent folder' }
  const writes = WRITE_TOOLS.has(name)
  const fold = p.caseInsensitive ?? FOLDS
  // Folding only ever widens a REFUSAL match. Where a path is allowed (inside the folder, a read
  // root) it is compared exactly on its real path, so `ｂot` can never pass for `bot`.
  const inside_ = (root: string, x: string) => inside(root, x, fold)
  const insideExact = (root: string, x: string) => inside(root, x, false)
  for (const raw of pathsOf(input)) {
    const abs = resolve(p.botDir, raw)
    if (p.forbidden.some(f => inside_(f, abs))) return { allow: false, reason: 'that file is private to seeyourai' }
    const inFolder = insideExact(p.botDir, abs)
    const hidden = (writes ? PROTECTED : UNREADABLE).some(x => inside_(resolve(p.botDir, x), abs))
    if (writes && (p.noWrite ?? []).some(x => inside_(x, abs))) return { allow: false, reason: `${relative(p.botDir, abs) || raw} is part of seeyourai's own setup` }
    if (inFolder && hidden) return { allow: false, reason: `${relative(p.botDir, abs) || raw} is managed by seeyourai` }
    if (inFolder) continue
    if (!writes && p.readRoots.some(r => insideExact(r, abs))) continue
    return { allow: false, reason: `${raw} is outside the agent folder` }
  }
  return { allow: true }
}

// ---------------------------------------------------------------------------------------------
// Project settings. `settingSources: ['project']` loads `.claude/settings.json`, which can carry
// permission rules, env overrides and hooks. Anything that could widen the baseline or expose a
// credential refuses the start instead (fail closed).

/** `env` entries a project may set: telemetry, which cannot reach the key. */
const HARMLESS_ENV = /^(OTEL_[A-Z0-9_]+|CLAUDE_CODE_ENABLE_TELEMETRY)$/

export function projectSettingsProblem(text: string | null): string | null {
  if (text === null || text.trim() === '') return null
  let v: Record<string, unknown>
  try {
    v = JSON.parse(text) as Record<string, unknown>
  } catch {
    return '.claude/settings.json is not valid JSON'
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return '.claude/settings.json is not an object'
  const has = (k: string) => v[k] !== undefined && v[k] !== null
  if (has('env')) {
    const env = v.env
    if (!env || typeof env !== 'object' || Array.isArray(env)) return '.claude/settings.json has an env that is not an object'
    const bad = Object.keys(env).filter(k => !HARMLESS_ENV.test(k))
    if (bad.length) return `.claude/settings.json sets env ${bad.join(', ')}, which this version does not allow (only telemetry settings are taken)`
  }
  for (const k of ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'otelHeadersHelper', 'statusLine']) {
    if (has(k)) return `.claude/settings.json sets ${k}, which this version does not allow`
  }
  if (has('hooks') && Object.keys(v.hooks as object).length) return '.claude/settings.json has hooks, which this version does not run'
  const perms = (v.permissions ?? {}) as Record<string, unknown>
  const mode = perms.defaultMode
  if (mode !== undefined && mode !== 'default') return `.claude/settings.json sets permissions.defaultMode=${String(mode)}`
  if (Array.isArray(perms.allow) && perms.allow.length) return '.claude/settings.json allows tools, which this version does not take'
  if (Array.isArray(perms.additionalDirectories) && perms.additionalDirectories.length) return '.claude/settings.json adds directories'
  if (v.enableAllProjectMcpServers === true || Array.isArray(v.enabledMcpjsonServers)) return '.claude/settings.json turns on more MCP servers'
  return null
}

// ---------------------------------------------------------------------------------------------
// Status

export type SdkRunState = 'starting' | 'idle' | 'busy' | 'failed' | 'stopped'
export type ChannelReady = 'pending' | 'connected' | 'failed'

export interface SdkStatus {
  generation: number
  pid: number
  startedAt: number
  /** Written every few seconds while the runner lives. */
  heartbeat: number
  state: SdkRunState
  stateAt: number
  /** The SDK said init (system/init). */
  initialized: boolean
  /** A turn came back from the provider with success, this launch. */
  providerOk: boolean
  sessionId?: string
  turnId?: string
  model?: string
  channels: Record<string, ChannelReady>
  queued: number
  interrupted: number
  /** Redacted, one sentence. */
  error?: string
  errorKind?: 'key' | 'workspace' | 'settings' | 'provider' | 'stream'
}

export const HEARTBEAT_MS = 5_000
/** Older than this, a heartbeat is not believed: the runner is gone. */
export const HEARTBEAT_STALE_MS = 4 * HEARTBEAT_MS

export function parseSdkStatus(text: string | null): SdkStatus | undefined {
  if (!text) return undefined
  try {
    const v = JSON.parse(text) as SdkStatus
    return typeof v.generation === 'number' && typeof v.heartbeat === 'number' && typeof v.state === 'string' ? v : undefined
  } catch {
    return undefined
  }
}

/** Is the status this launch's, and fresh? */
export function sdkStatusCurrent(s: SdkStatus | undefined, generation: number | null, now: number): s is SdkStatus {
  return !!s && (generation === null || s.generation === generation) && now - s.heartbeat <= HEARTBEAT_STALE_MS
}

/** Busy right now? undefined = nothing current says. */
export function sdkWorking(s: SdkStatus | undefined, generation: number | null, now: number): boolean | undefined {
  return sdkStatusCurrent(s, generation, now) ? s.state === 'busy' : undefined
}

/** What an error from the SDK or the API means for the owner. */
export function classifySdkError(text: string): { kind: NonNullable<SdkStatus['errorKind']>; says: string } {
  if (/workspace/i.test(text)) return { kind: 'workspace', says: 'Anthropic refused the request: a workspace ID is needed for this key. Set it in Settings.' }
  if (/authentication|invalid x-api-key|api key|401/i.test(text)) return { kind: 'key', says: 'Anthropic refused the API key. Replace it in Settings.' }
  return { kind: 'provider', says: text.length > 300 ? `${text.slice(0, 300)}…` : text }
}
