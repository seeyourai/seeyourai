// Management commands from the primary instance to an enrolled worker instance.
//
// Live commands exist only in the daemon that accepted the owner's request.
// Cached inventory and the audit trail can survive daemon restarts.

import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { createHmac, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { loadWorkers, WORKER_NAME_RE } from './worker-tokens.ts'
import { type InUse, parseInUse } from './in-use.ts'
import { inspectRefusal, parseWorkerInspect } from './worker-inspect.ts'
import { failureReason } from './worker-update-failure.ts'

export type WorkerCommandKind = 'info' | 'update' | 'restart' | 'agent' | 'resume' | 'inspect' | 'claude-account' | 'claude-accounts' | 'claude-login' | 'keep-tailscale' | 'terminal'

/**
 * The commands a worker says it knows beyond the first set (info, update, restart, agent, resume), in its info
 * report. The primary sends one of these only to a worker that listed it: an older worker would not
 * read the offer at all, so it is told to update instead of left waiting. `terminal-steward` is no command of its own: it says that
 * a `terminal` order may name the Steward here. `claude-accounts` changes the list of accounts (order, on or off, names); `claude-account`,
 * from before there was an order, uses one first. `claude-login` adds and signs in an account there (claude-sign-in-door.ts).
 */
export const WORKER_EXTRA_COMMANDS = ['inspect', 'claude-account', 'claude-accounts', 'claude-login', 'keep-tailscale', 'terminal', 'terminal-steward'] as const
export type WorkerCommandStatus = 'queued' | 'running' | 'done' | 'failed'

export interface WorkerAgentInfo {
  name: string
  status: string
}

export interface WorkerInfo {
  version: string
  os: { platform: string; release: string; arch: string }
  cpuCores: number
  memory: { totalBytes: number; freeBytes: number }
  disk: { totalBytes: number; freeBytes: number } | null
  harnesses: WorkerHarnessInfo
  aiSetup?: AiSetup
  /** Its Claude accounts, by name, with no email; absent from an older worker. */
  claudeAccounts?: ClaudeAccountView[]
  /** "Use the next one when one is out" is on there; absent from an older worker, which has no order. */
  claudeNext?: boolean
  agents: WorkerAgentInfo[]
  uptimeSec: number
  collectedAt: number
  /** The worker's check of the release it runs (worker-self-check.ts); absent from an older worker. */
  selfCheck?: { status: 'running' | 'passed' | 'failed'; version: string; reason?: string }
  /** The commands it knows beyond the first set (WORKER_EXTRA_COMMANDS); absent from an older worker. */
  commands?: string[]
  /** The owner's terminal there (worker-terminal.ts): the user it runs as, and that computer's own switch. Absent from an older worker. */
  terminal?: { user: string; setting: TerminalSwitch }
  /** Its "Keep Tailscale connected" (keep-tailscale); `setting` null = not decided yet. Absent: no Tailscale there, or an older worker. */
  keepTailscale?: { setting: KeepTailscale | null }
  /** A headless browser a job could drive is installed (workers/browser-check.ts); absent from an older worker (= not known, so none). */
  browser?: boolean
  /** It has a real graphics device (workers/gpu-check.ts); absent from an older worker (= not known). */
  gpu?: boolean
  /** A jobs API key is configured on this worker. The key stays on the worker. */
  jobsApiKey?: boolean
  /** Memory the system could hand out now (the worker's own reading, as Auto uses); absent from an older worker. */
  memoryAvailableBytes?: number
  /** The 1-minute load average; absent from an older worker. */
  load1?: number
  /** The share of CPU in use over a short sample (0 to 1), as Auto now decides by; absent from an older worker or when not measured. */
  cpuBusy?: number
  /** A person is using that computer, and since when; null when nobody is or it cannot tell; absent from an older worker, which knows no such limit. */
  inUse?: InUse | null
}

export { usageOf, usageWords, type UsageFigures } from './usage-words.ts'

/** The wire report comes from another machine. Validate it before rendering or caching it. */
export function parseWorkerInfo(value: unknown): WorkerInfo | null {
  const record = (v: unknown) => v && typeof v === 'object' ? v as Record<string, unknown> : {}
  const text = (v: unknown): v is string => typeof v === 'string' && v.length <= 128
  const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
  const bytes = (v: unknown) => {
    const { totalBytes, freeBytes } = record(v)
    return number(totalBytes) && number(freeBytes) ? { totalBytes, freeBytes } : null
  }
  const { version, os, cpuCores, memory, disk, harnesses, aiSetup, claudeAccounts, claudeNext, agents, uptimeSec, collectedAt, selfCheck, commands, terminal, keepTailscale, browser, gpu, jobsApiKey, memoryAvailableBytes, load1, cpuBusy, inUse } = record(value)
  const { platform, release, arch } = record(os)
  const mem = bytes(memory)
  const storage = bytes(disk)
  const { claude, antigravity, grok, codex, ollama } = record(harnesses)
  if (!text(version) || !text(platform) || !text(release) || !text(arch) || !number(cpuCores) ||
      !mem || (disk !== null && !storage) || !number(uptimeSec) || !number(collectedAt) ||
      typeof claude !== 'boolean' || typeof antigravity !== 'boolean' || typeof grok !== 'boolean' ||
      typeof codex !== 'boolean' || typeof ollama !== 'boolean' || !Array.isArray(agents)) return null
  const setup = aiSetup === undefined ? undefined : parseAiSetup(aiSetup)
  if (setup === null) return null
  // Lenient: a list that is not one is left out, and the worker is then shown as before there were accounts.
  const accounts = claudeAccounts === undefined ? null : parseClaudeAccounts(claudeAccounts)
  const agentInfo: WorkerAgentInfo[] = []
  for (const agent of agents) {
    const { name, status } = record(agent)
    if (!text(name) || !text(status)) return null
    agentInfo.push({ name, status })
  }
  // Lenient: a malformed check is left out; it never makes the whole report unreadable.
  const sc = record(selfCheck)
  const check = ['running', 'passed', 'failed'].includes(sc.status as string) && text(sc.version)
    ? { status: sc.status as 'running' | 'passed' | 'failed', version: sc.version, ...(typeof sc.reason === 'string' ? { reason: sc.reason.slice(0, 200) } : {}) }
    : undefined
  // Lenient too: a list that is not short plain names is left out (the worker is then taken as knowing none).
  const known = Array.isArray(commands) && commands.length <= 32 && commands.every(c => typeof c === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(c))
    ? commands as string[] : undefined
  const used = parseInUse(inUse)
  const term = record(terminal)
  const shell = typeof term.user === 'string' && isLogName(term.user) && ['on', 'off', 'default'].includes(term.setting as string)
    ? { user: term.user, setting: term.setting as TerminalSwitch } : undefined
  const keep = record(keepTailscale).setting
  return { version, os: { platform, release, arch }, cpuCores, memory: mem, disk: storage,
    harnesses: { claude, antigravity, grok, codex, ollama }, ...(setup ? { aiSetup: setup } : {}), ...(accounts ? { claudeAccounts: accounts, ...(typeof claudeNext === 'boolean' ? { claudeNext } : {}) } : {}), agents: agentInfo, uptimeSec, collectedAt, ...(check ? { selfCheck: check } : {}),
    ...(known ? { commands: known } : {}), ...(shell ? { terminal: shell } : {}), ...(keep === null || isKeepTailscale(keep) ? { keepTailscale: { setting: keep } } : {}), ...(typeof browser === 'boolean' ? { browser } : {}), ...(typeof gpu === 'boolean' ? { gpu } : {}),
    ...(jobsApiKey === true ? { jobsApiKey } : {}),
    ...(number(memoryAvailableBytes) ? { memoryAvailableBytes } : {}), ...(number(load1) ? { load1 } : {}),
    ...(number(cpuBusy) && cpuBusy <= 1 ? { cpuBusy } : {}), ...(used || inUse === null ? { inUse: used } : {}) }
}

export type WorkerCommandSpec =
  | { kind: 'info' }
  /** `version`: update to exactly that release (the primary's own, sent by worker auto-update); absent = the newest official one. `source`: where the primary got it. */
  | { kind: 'update'; version?: string; source?: string }
  | { kind: 'restart' }
  /** Take the worker out of its pause and run its self-check again: what `worker start` does (worker-self-check.ts). */
  | { kind: 'resume' }
  | { kind: 'agent'; agent: string; action: 'start' | 'stop' }
  /** Read-only health (worker-inspect.ts). No arguments: the worker answers with a fixed set of facts. */
  | { kind: 'inspect' }
  /** Which of its Claude accounts new work there uses (ai-setup/claude-accounts.ts), by the id the worker reported. */
  | { kind: 'claude-account'; account: string }
  /** Its "Keep Tailscale connected" (keep-tailscale): one of the three words. */
  | { kind: 'keep-tailscale'; keep: KeepTailscale }
  /** Any change to that list. */
  | { kind: 'claude-accounts'; change: ClaudeAccountChange }
  /** Sign in or add one of its Claude accounts, one step of it. */
  | { kind: 'claude-login'; signIn: SignInOrder }
  /** The owner's terminal (terminal-relay.ts): connect back for this one session, with this one-time secret, and give it a shell, or this computer's own Steward. */
  | ({ kind: 'terminal' } & TerminalOrder)

export interface WorkerCommand {
  id: string
  worker: string
  enrollment: string
  kind: WorkerCommandKind
  agent?: string
  action?: 'start' | 'stop'
  /** The Claude account to use first. */
  account?: string
  /** What "Keep Tailscale connected" is to be. */
  keep?: KeepTailscale
  /** The change to its Claude accounts. */
  change?: ClaudeAccountChange
  /** One step of a Claude sign-in there. It can hold the code, so publicWorkerCommand leaves it out, and the code is dropped once the worker has taken it. */
  signIn?: SignInOrder
  /** A terminal's order. It holds the secret, so publicWorkerCommand leaves it out. */
  order?: TerminalOrder
  /** An update to this exact release (worker auto-update), from this release source. */
  version?: string
  source?: string
  status: WorkerCommandStatus
  createdAt: number
  startedAt?: number
  finishedAt?: number
  deliveryNonce?: string
  auditWriteFailed?: boolean
  result?: unknown
  error?: WorkerCommandError
  /** Why an update failed, as the worker said it (worker-update-failure.ts); absent from an older worker. */
  reason?: string
}

export interface WorkerCachedState {
  info: WorkerInfo | null
  lastSeen: number | null
  connected: boolean
}

export const WORKER_CMD_ID_RE = /^c-[a-f0-9]{10}$/
export const COMMAND_NONCE_RE = /^[a-f0-9]{32}$/
export { COMMAND_TIMEOUT_MS, commandErrorWords } from './worker-command-words.ts'
import { COMMAND_TIMEOUT_MS } from './worker-command-words.ts'
import { parseAccountChange, parseAiSetup, parseClaudeAccounts, parseSignInOrder, parseSignInReport } from '../ai-setup/validate.ts'
import type { AiSetup, ClaudeAccountChange, ClaudeAccountView, SignInOrder, SignInReport, WorkerHarnessInfo } from '../ai-setup/view.ts'
import { BOT_NAME_RE } from '../agents/view.ts'
import { isKeepTailscale, type KeepTailscale } from '../keep-tailscale/view.ts'
import { STEWARD_REFUSALS } from '../host/view.ts'
import { isLogName, TERMINAL_LIMITS, type TerminalOpen, TERMINAL_SECRET_RE, TERMINAL_SESSION_RE, terminalSize } from './terminal-rules.ts'
import type { TerminalOrder } from './terminal-relay.ts'
import type { TerminalSwitch } from './terminal-switch.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'

export const commandsDir = (home: string): string => join(home, 'worker-commands')
const infoDir = (home: string): string => join(commandsDir(home), 'info')
const seenPath = (home: string): string => join(commandsDir(home), 'seen.json')
/** What a worker last reported of itself, from disk; null when there is no report of this enrollment. */
export async function readCachedWorkerInfo(home: string, worker: string, enrollment: string): Promise<{ info: WorkerInfo; savedAt: number } | null> {
  if (!WORKER_NAME_RE.test(worker)) return null
  const text = await readFile(join(infoDir(home), `${worker}.json`), 'utf8').catch(() => null)
  if (!text) return null
  try {
    const parsed = JSON.parse(text) as { info?: unknown; enrollment?: string; savedAt?: number }
    if (parsed.enrollment !== enrollment) return null
    const info = parseWorkerInfo(parsed.info)
    return info ? { info, savedAt: typeof parsed.savedAt === 'number' && Number.isFinite(parsed.savedAt) ? parsed.savedAt : 0 } : null
  } catch {
    return null
  }
}
/** Writes of a worker's "last seen" to disk are at most this often per worker (memory is always fresh). */
export const SEEN_WRITE_MS = 30_000

/** When each enrollment (token hash) last polled, as the daemon last wrote it down. Empty when never written or unreadable. */
export async function readSeen(home: string): Promise<Record<string, number>> {
  try {
    const raw = JSON.parse(await readFile(seenPath(home), 'utf8')) as unknown
    const out: Record<string, number> = {}
    if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw)) if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
    return out
  } catch { return {} }
}
export const commandAuditPath = (home: string): string => join(commandsDir(home), 'audit.log')
export const newCommandId = (): string => `c-${randomBytes(5).toString('hex')}`

export function describeCommand(c: Pick<WorkerCommand, 'kind' | 'agent' | 'action' | 'version' | 'account' | 'keep' | 'change' | 'signIn'>): string {
  // Which step and which account: never the link, the code or a name typed.
  if (c.kind === 'claude-login') return `claude-login ${c.signIn?.do ?? ''}${c.signIn?.do === 'start' ? ` ${'account' in c.signIn ? c.signIn.account : 'new'}` : ''}`.trim()
  if (c.kind === 'agent') return `agent ${c.action ?? ''} ${c.agent ?? ''}`.trim()
  if (c.kind === 'claude-account') return `claude-account ${c.account ?? ''}`.trim()
  if (c.kind === 'claude-accounts') return `claude-accounts ${c.change?.do ?? ''} ${c.change && 'id' in c.change ? c.change.id : ''}`.trim()
  if (c.kind === 'keep-tailscale') return `keep-tailscale ${c.keep ?? ''}`.trim()
  if (c.kind === 'update' && c.version) return `update to v${c.version}`
  return c.kind
}

/** A release an update may be pinned to: a plain release version, no pre-release or build part. */
export const RELEASE_VERSION_RE = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/
/** The release source a worker updates from: always the official releases (worker-maintenance.ts drops any mirror). */
export const OFFICIAL_RELEASE_SOURCE = 'official'

const CLAUDE_ACCOUNT_ID_RE = /^(?:first|a-[0-9a-f]{8})$/

/** Why the primary will not send `claude-account` or `claude-accounts` to a worker, from what it last reported; null = it may. */
function accountRefusal(worker: string, info: Pick<WorkerInfo, 'version' | 'commands'> | null, kind: 'claude-account' | 'claude-accounts'): string | null {
  if (!info) return `${worker} has not reported to this computer yet, so its Claude account cannot be changed from here`
  if (info.commands?.includes(kind)) return null
  return info.commands?.includes('claude-account') ? `${worker} is on an older release (v${info.version}): from here you can only choose the account it uses first. Update it first: seeyourai worker update ${worker}`
    : `${worker} is on an older release (v${info.version}) that holds one Claude account. Update it first: seeyourai worker update ${worker}`
}

/** The same for `claude-login`. */
function signInRefusal(worker: string, info: Pick<WorkerInfo, 'version' | 'commands'> | null): string | null {
  if (!info) return `${worker} has not reported to this computer yet, so no Claude account can be signed in there from here`
  return info.commands?.includes('claude-login') ? null
    : `${worker} is on an older release (v${info.version}) where a Claude account cannot be signed in from here. Update it first: seeyourai worker update ${worker}`
}

/** The same for `keep-tailscale`. */
function keepRefusal(worker: string, info: Pick<WorkerInfo, 'version' | 'commands'> | null): string | null {
  if (!info) return `${worker} has not reported to this computer yet, so this cannot be changed from here`
  return info.commands?.includes('keep-tailscale') ? null
    : `${worker} is on an older release (v${info.version}) that does not keep Tailscale connected. Update it first: seeyourai worker update ${worker}`
}

/** The same for `terminal`. */
function terminalRefusal(worker: string, info: Pick<WorkerInfo, 'version' | 'commands'> | null, order: TerminalOpen): string | null {
  if (!info) return `${worker} has not reported to this computer yet, so a terminal cannot be opened there`
  // An older worker reads no `open` and would take the order for a shell's: it is never sent one (and `authorize` would refuse what it makes of it).
  if (order.open === 'steward' && !info.commands?.includes('terminal-steward')) return `Update this worker to open its Steward's terminal: ${worker} is on an older release (v${info.version}).`
  return info.commands?.includes('terminal') ? null
    : `${worker} is on an older release (v${info.version}) that has no terminal. Update this computer first: seeyourai worker update ${worker}`
}

export function isCommandFinal(s: WorkerCommandStatus): boolean {
  return s === 'done' || s === 'failed'
}

export type WorkerCommandClaim = { id: string } & WorkerCommandSpec
export const WORKER_BUSY = 'busy, a job is running'
const commandErrors = ['command_failed', 'invalid_info', 'worker_revoked', 'command_timed_out', 'worker_not_connected', 'authorization_failed', 'worker_paused', WORKER_BUSY, 'downgrade_refused', 'foreign_release_source', 'command_cancelled', 'claude_account_unknown', 'claude_account_signed_out', 'claude_account_changed', 'claude_account_name', 'claude_account_full', 'claude_login_ended', 'tailscale_missing', 'terminal_off', 'terminal_untrusted', 'terminal_busy', 'terminal_failed', ...STEWARD_REFUSALS] as const
export type WorkerCommandError = typeof commandErrors[number]

export function workerCommandError(value: unknown): WorkerCommandError {
  return commandErrors.find(code => code === value) ?? 'command_failed'
}

export function parseCommandSpec(value: unknown): WorkerCommandSpec | null {
  if (!value || typeof value !== 'object') return null
  const { kind, agent, action } = value as Record<string, unknown>
  if (kind === 'agent') {
    return typeof agent === 'string' && BOT_NAME_RE.test(agent) && (action === 'start' || action === 'stop')
      ? { kind, agent, action } : null
  }
  if (agent !== undefined || action !== undefined) return null
  if (kind === 'claude-account') {
    const { account } = value as Record<string, unknown>
    return typeof account === 'string' && CLAUDE_ACCOUNT_ID_RE.test(account) ? { kind, account } : null
  }
  if (kind === 'keep-tailscale') {
    const { keep } = value as Record<string, unknown>
    return isKeepTailscale(keep) ? { kind, keep } : null
  }
  if (kind === 'claude-accounts') {
    const change = parseAccountChange((value as { change?: unknown }).change)
    return change && { kind, change }
  }
  if (kind === 'claude-login') {
    const signIn = parseSignInOrder((value as { signIn?: unknown }).signIn)
    return signIn && { kind, signIn }
  }
  if (kind === 'terminal') {
    const { session, secret, cols, rows, trusted, by, open } = value as Record<string, unknown>
    if (typeof session !== 'string' || !TERMINAL_SESSION_RE.test(session) || typeof secret !== 'string' || !TERMINAL_SECRET_RE.test(secret) || typeof trusted !== 'boolean' || !isLogName(by)) return null
    // Any other word is refused, never taken for a shell.
    if (open !== undefined && open !== 'steward') return null
    const size = terminalSize(cols, rows)
    return size.cols === cols && size.rows === rows ? { kind, session, secret, ...size, trusted, by, ...(open ? { open } : {}) } : null
  }
  if (kind === 'update') {
    const { version, source } = value as Record<string, unknown>
    if (version === undefined) return source === undefined ? { kind } : null
    if (typeof version !== 'string' || !RELEASE_VERSION_RE.test(version)) return null
    if (source !== undefined && (typeof source !== 'string' || !source || source.length > 512)) return null
    return { kind, version, ...(typeof source === 'string' ? { source } : {}) }
  }
  if (kind === 'info' || kind === 'restart' || kind === 'resume' || kind === 'inspect') return { kind }
  return null
}

export function parseCommandClaim(value: unknown): WorkerCommandClaim | null {
  const spec = parseCommandSpec(value)
  const id = (value as { id?: unknown } | null)?.id
  return spec && typeof id === 'string' && WORKER_CMD_ID_RE.test(id) ? { id, ...spec } : null
}

/** The command as it goes to its worker: exactly the fields that the worker reads for this kind, so none can be left out of the offer. */
export const commandOffer = (c: WorkerCommand): WorkerCommandClaim | null => parseCommandClaim({ ...c, ...c.order })

/** What is signed and compared. A shell's is as it was before there was a word, so both sides may be of an older release. */
const orderParts = (o: TerminalOrder) => [o.session, o.secret, o.cols, o.rows, o.trusted, o.by, ...(o.open ? [o.open] : [])]

export function commandProof(enrollment: string, nonce: string, claim: WorkerCommandClaim, deliveryNonce: string): string {
  return createHmac('sha256', enrollment).update(JSON.stringify(['worker-command-v2', nonce, deliveryNonce, claim.id, claim.kind,
    claim.kind === 'agent' ? [claim.agent, claim.action] : claim.kind === 'claude-account' ? [claim.account] : claim.kind === 'claude-accounts' ? [claim.change] : claim.kind === 'claude-login' ? [claim.signIn] : claim.kind === 'keep-tailscale' ? [claim.keep] : claim.kind === 'terminal' ? orderParts(claim) : claim.kind === 'update' && claim.version ? [claim.version, claim.source ?? ''] : []])).digest('base64url')
}

export function publicWorkerCommand({ enrollment: _, deliveryNonce: _nonce, order: _order, signIn: _signIn, ...command }: WorkerCommand): Omit<WorkerCommand, 'enrollment' | 'deliveryNonce' | 'order' | 'signIn'> {
  return command
}

export interface WorkerCommandService {
  enqueue: (o: { worker: string } & WorkerCommandSpec) => Promise<{ ok: true; command: WorkerCommand } | { ok: false; error: string; status: number }>
  get: (id: string, waitMs?: number) => Promise<WorkerCommand | null>
  claimNext: (worker: string, enrollment: string, waitMs?: number) => Promise<WorkerCommand | null>
  authorize: (worker: string, enrollment: string, claim: WorkerCommandClaim, deliveryNonce: string) => Promise<boolean>
  finish: (id: string, worker: string, enrollment: string, body: { nonce?: unknown; ok?: unknown; result?: unknown; error?: unknown; reason?: unknown; auditWriteFailed?: unknown }) => Promise<{ ok: true; command: WorkerCommand } | { ok: false; error: string; status: number }>
  reportInfo: (worker: string, info: WorkerInfo, enrollment: string) => Promise<void>
  cachedInfo: (worker: string, enrollment: string) => Promise<WorkerCachedState>
  touchWorker: (enrollment: string) => void
  pollerEnter: (enrollment: string) => void
  pollerLeave: (enrollment: string) => void
  /** Withdraw a command its worker has not taken yet (no authorization). False once it runs or is final. */
  cancel: (id: string) => Promise<boolean>
  /** What the worker answered to a `claude-login`, once: it holds the link, so it is in no command and is gone when it was asked for. After this the answer of that command is not kept at all. */
  takeSignIn: (id: string) => SignInReport | null
  sweep: () => Promise<void>
  close: () => void
}

export interface WorkerCommandServiceOpts {
  home: string
  authDirPath: string
  now?: () => number
  log?: (line: string) => void
}

/** The lines of the owner's terminals (terminal-relay.ts), in the same log as every other command to a worker. False = not written. */
export async function terminalAudit(home: string, line: string, at = Date.now()): Promise<boolean> {
  try {
    await mkdir(commandsDir(home), { recursive: true, mode: 0o700 })
    await appendFile(commandAuditPath(home), `${new Date(at).toISOString()} ${line}\n`, { mode: 0o600 })
    return true
  } catch { return false }
}

/** How long a command may wait to be taken. */
const lifeOf = (c: Pick<WorkerCommand, 'kind'>): number => c.kind === 'terminal' || c.kind === 'claude-login' ? TERMINAL_LIMITS.orderMs : COMMAND_TIMEOUT_MS

export function createWorkerCommandService(o: WorkerCommandServiceOpts): WorkerCommandService {
  const dir = commandsDir(o.home)
  const iDir = infoDir(o.home)
  const now = o.now ?? Date.now
  const log = o.log ?? ((l: string) => process.stderr.write(`daemon: worker-manage: ${l}\n`))
  const infoFile = (worker: string) => join(iDir, `${worker}.json`)
  const commands = new Map<string, WorkerCommand>()
  /** The answers to `claude-login` somebody is waiting for (takeSignIn). In memory only. */
  const signIns = new Map<string, SignInReport | null>()
  /** Without the code. */
  const codeless = (c: WorkerCommand): WorkerCommand => c.signIn?.do === 'code' ? { ...c, signIn: { ...c.signIn, code: '' } } : c

  let chain: Promise<unknown> = Promise.resolve()
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn)
    chain = run.catch(() => {})
    return run
  }

  let revision = 0
  let waiters: (() => void)[] = []
  const wake = () => { revision++; const w = waiters; waiters = []; for (const f of w) f() }
  const changed = (ms: number) => new Promise<void>(done => {
    const t = setTimeout(() => { waiters = waiters.filter(f => f !== go); done() }, ms)
    const go = () => { clearTimeout(t); done() }
    waiters.push(go)
  })
  async function waitUntil<T>(waitMs: number, check: () => Promise<T | null>): Promise<T | null> {
    const until = performance.now() + Math.max(0, Math.min(waitMs, 60_000))
    for (;;) {
      const before = revision
      const hit = await check()
      const left = until - performance.now()
      if (hit !== null || left <= 0) return hit
      if (before === revision) await changed(left)
    }
  }

  let closed = false
  const lastSeenMem = new Map<string, number>()
  const wroteSeen = new Map<string, number>()
  let seenChain: Promise<unknown> = Promise.resolve()
  /** Write the in-memory times to disk (merged with what is there), so `worker list` and a restarted daemon see them. */
  const flushSeen = () => {
    seenChain = seenChain.then(async () => {
      const merged = await readSeen(o.home)
      for (const [k, v] of lastSeenMem) merged[k] = Math.max(merged[k] ?? 0, v)
      await mkdir(dir, { recursive: true, mode: 0o700 })
      await writeFileAtomic(seenPath(o.home), `${JSON.stringify(merged)}\n`, { mode: 0o600 })
    }).catch(() => {})
  }
  const lastSeen = {
    get: (e: string) => lastSeenMem.get(e),
    set: (e: string, t: number) => {
      lastSeenMem.set(e, t)
      const w = wroteSeen.get(e)
      if (w === undefined || t - w >= SEEN_WRITE_MS || t < w) { wroteSeen.set(e, t); flushSeen() }
    },
  }
  const pollers = new Map<string, number>()
  const read = (id: string) => commands.get(id) ?? null

  const saveCachedInfo = async (worker: string, info: WorkerInfo, enrollment: string) => {
    if (!WORKER_NAME_RE.test(worker)) return
    await mkdir(iDir, { recursive: true, mode: 0o700 })
    await writeFileAtomic(infoFile(worker), `${JSON.stringify({ info, enrollment, savedAt: now() }, null, 2)}\n`, { mode: 0o600 })
  }
  const enrolledNow = async () => new Set((await loadWorkers(o.authDirPath)).workers.map(w => w.tokenHash))

  const auditCommand = async (cmd: WorkerCommand) => {
    // A terminal writes its own two lines, at its start and its end (terminal-relay.ts).
    if (cmd.kind === 'terminal') return
    const fields = `worker=${cmd.worker} id=${cmd.id} action=${describeCommand(cmd)} status=${cmd.status}${cmd.error ? ` error=${cmd.error}` : ''}`
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      await appendFile(commandAuditPath(o.home), `${new Date(now()).toISOString()} ${fields}\n`, { mode: 0o600 })
    } catch {
      cmd.auditWriteFailed = true
      log(`id=${cmd.id} error=audit_write_failed`)
    }
  }

  const recordResult = async (cmd: WorkerCommand) => {
    await auditCommand(cmd)
    commands.set(cmd.id, codeless(cmd))
    wake()
  }

  const svc: WorkerCommandService = {
    enqueue: c => serial(async () => {
      const worker = c.worker.trim().toLowerCase()
      if (!WORKER_NAME_RE.test(worker)) return { ok: false, error: 'bad worker name', status: 400 }
      const parsed = parseCommandSpec(c)
      if (!parsed) return { ok: false, error: 'invalid worker command', status: 400 }
      const { kind, ...rest } = parsed
      const spec = parsed.kind === 'terminal' ? { kind, order: rest as TerminalOrder } : parsed
      const enrolled = (await loadWorkers(o.authDirPath)).workers.find(w => w.name === worker)
      if (!enrolled) return { ok: false, error: `no worker called '${worker}' (seeyourai worker list)`, status: 404 }
      if (spec.kind === 'inspect' || spec.kind === 'claude-account' || spec.kind === 'claude-accounts' || spec.kind === 'claude-login' || spec.kind === 'keep-tailscale' || spec.kind === 'terminal') {
        const info = (await readCachedWorkerInfo(o.home, worker, enrolled.tokenHash))?.info ?? null
        const refused = spec.kind === 'inspect' ? inspectRefusal(worker, info) : 'order' in spec ? terminalRefusal(worker, info, spec.order) : spec.kind === 'keep-tailscale' ? keepRefusal(worker, info) : spec.kind === 'claude-login' ? signInRefusal(worker, info) : accountRefusal(worker, info, spec.kind)
        if (refused) return { ok: false, error: refused, status: 409 }
      }
      let id = newCommandId()
      while (commands.has(id)) id = newCommandId()
      const command: WorkerCommand = { id, worker, enrollment: enrolled.tokenHash, ...spec, status: 'queued', createdAt: now() }
      await auditCommand(command)
      if (kind === 'claude-login') signIns.set(id, null)
      commands.set(id, command)
      wake()
      return { ok: true, command }
    }),
    get: async (id, waitMs = 0) => {
      if (!WORKER_CMD_ID_RE.test(id)) return null
      if (waitMs > 0 && read(id)) {
        const final = await waitUntil(waitMs, async () => {
          const c = read(id)
          return c && isCommandFinal(c.status) ? c : null
        })
        if (final) return final
      }
      return read(id)
    },
    claimNext: async (worker, enrollment, waitMs = 0) => {
      lastSeen.set(enrollment, now())
      const claim = await waitUntil(waitMs, () => serial(async () => {
        if (closed || !(await enrolledNow()).has(enrollment)) return { command: null }
        const pending = [...commands.values()].filter(c => c.worker === worker && c.enrollment === enrollment)
        const ts = now()
        if (pending.some(c => c.status === 'running')) return null
        const next = pending.find(c => c.status === 'queued' && ts - c.createdAt < lifeOf(c))
        if (!next) return null
        // The authorization request acknowledges delivery. A lost offer leaves the command queued.
        const command: WorkerCommand = { ...next, deliveryNonce: randomBytes(16).toString('hex') }
        commands.set(command.id, command)
        return { command }
      }))
      return claim?.command ?? null
    },
    authorize: (worker, enrollment, claim, deliveryNonce) => serial(async () => {
      const c = read(claim.id)
      if (!c || c.worker !== worker || c.enrollment !== enrollment || c.deliveryNonce !== deliveryNonce ||
          c.kind !== claim.kind || (claim.kind === 'agent' && (c.agent !== claim.agent || c.action !== claim.action)) ||
          (claim.kind === 'claude-account' && c.account !== claim.account) ||
          (claim.kind === 'keep-tailscale' && c.keep !== claim.keep) ||
          (claim.kind === 'claude-accounts' && JSON.stringify(c.change) !== JSON.stringify(claim.change)) ||
          // As it was sent, and once: from here on the code is not here any more. One that nobody took in time is not begun.
          (c.kind === 'claude-login' && (claim.kind !== 'claude-login' || c.status !== 'queued' || now() - c.createdAt >= lifeOf(c) || JSON.stringify(c.signIn) !== JSON.stringify(claim.signIn))) ||
          // A pinned update must come back as sent. An older worker reads no version and takes the newest official release.
          (claim.kind === 'update' && claim.version !== undefined && (c.version !== claim.version || c.source !== claim.source)) ||
          isCommandFinal(c.status) || now() - (c.startedAt ?? c.createdAt) >= COMMAND_TIMEOUT_MS ||
          // A terminal's order is good for seconds, counted from when the owner asked, and only exactly as it was sent.
          (c.kind === 'terminal' && (claim.kind !== 'terminal' || !c.order || now() - c.createdAt >= lifeOf(c) || JSON.stringify(orderParts(c.order)) !== JSON.stringify(orderParts(claim)))) ||
          !(await enrolledNow()).has(enrollment)) return false
      if (c.status === 'queued') {
        commands.set(c.id, codeless({ ...c, status: 'running', startedAt: now() }))
        wake()
      }
      return true
    }),
    finish: (id, worker, enrollment, body) => serial(async () => {
      if (!(await enrolledNow()).has(enrollment)) return { ok: false, error: 'worker revoked', status: 401 }
      lastSeen.set(enrollment, now())
      const c = read(id)
      if (!c) return { ok: false, error: 'no such command', status: 404 }
      if (c.worker !== worker || c.enrollment !== enrollment) return { ok: false, error: 'not your command', status: 403 }
      if (!c.deliveryNonce || c.deliveryNonce !== body.nonce) return { ok: false, error: 'command nonce does not match', status: 409 }
      if (isCommandFinal(c.status)) return { ok: true, command: c }
      // An enrolled worker can refuse this specific offer before acknowledging it.
      if (c.status !== 'running' && !(body.ok === false && (body.error === 'authorization_failed' || body.error === 'worker_paused'))) {
        return { ok: false, error: 'command has not been claimed', status: 409 }
      }
      const info = c.kind === 'info' && body.ok === true ? parseWorkerInfo(body.result) : null
      // Checked, redacted and capped again here: what is kept and shown is never more than the cap.
      const inspected = c.kind === 'inspect' && body.ok === true ? parseWorkerInspect(body.result) : null
      const signedIn = c.kind === 'claude-login' && body.ok === true ? parseSignInReport(body.result) : null
      const ok = body.ok === true && (c.kind !== 'info' || info !== null) && (c.kind !== 'inspect' || inspected !== null) && (c.kind !== 'claude-login' || signedIn !== null)
      // Handed to whoever waits for it, never put in the command: it can hold the link.
      if (signedIn && signIns.has(id)) signIns.set(id, signedIn)
      const err = ok ? undefined : body.ok === true ? 'invalid_info' : workerCommandError(body.error)
      const reason = c.kind === 'update' && err === 'command_failed' ? failureReason(body.reason) : undefined
      const ts = now()
      const next: WorkerCommand = {
        ...c, status: ok ? 'done' : 'failed', finishedAt: ts,
        ...(ok && body.result !== undefined && c.kind !== 'claude-login' ? { result: info ?? inspected ?? body.result } : {}),
        ...(err ? { error: err } : {}),
        ...(reason ? { reason } : {}),
        ...(body.auditWriteFailed === true ? { auditWriteFailed: true } : {}),
      }
      if (info) await saveCachedInfo(worker, info, enrollment).catch(() => log(`id=${id} error=inventory_cache_write_failed`))
      await recordResult(next)
      return { ok: true, command: next }
    }),
    reportInfo: (worker, info, enrollment) => serial(async () => {
      if (!(await enrolledNow()).has(enrollment)) return
      lastSeen.set(enrollment, now())
      await saveCachedInfo(worker, info, enrollment)
      wake()
    }),
    cachedInfo: async (worker, enrollment) => {
      await seenChain // a read sees the queued last-seen writes, not the file from before them
      const cached = await readCachedWorkerInfo(o.home, worker, enrollment)
      const onDisk = (await readSeen(o.home))[enrollment]
      const seen = lastSeen.get(enrollment) ?? (onDisk !== undefined || cached ? Math.max(onDisk ?? 0, cached?.savedAt ?? 0) : null)
      const connected = (pollers.get(enrollment) ?? 0) > 0 || (seen !== null && now() - seen < 60_000)
      return { info: cached?.info ?? null, lastSeen: seen, connected }
    },
    touchWorker: enrollment => { lastSeen.set(enrollment, now()) },
    pollerEnter: enrollment => { lastSeen.set(enrollment, now()); pollers.set(enrollment, (pollers.get(enrollment) ?? 0) + 1) },
    pollerLeave: enrollment => { const n = (pollers.get(enrollment) ?? 1) - 1; if (n <= 0) pollers.delete(enrollment); else pollers.set(enrollment, n) },
    cancel: id => serial(async () => {
      const c = read(id)
      if (!c || c.status !== 'queued') return false
      await recordResult({ ...c, status: 'failed', finishedAt: now(), error: 'command_cancelled' })
      return true
    }),
    takeSignIn: id => {
      const answer = signIns.get(id) ?? null
      signIns.delete(id)
      return answer
    },
    sweep: () => serial(async () => {
      const enrolled = await enrolledNow()
      const ts = now()
      for (const c of commands.values()) {
        if (isCommandFinal(c.status)) {
          if (ts - (c.finishedAt ?? ts) >= COMMAND_TIMEOUT_MS) { commands.delete(c.id); signIns.delete(c.id) }
          continue
        }
        // Queued and never taken: the worker did not connect in time (it is told on the card, not run later).
        const error = !enrolled.has(c.enrollment) ? 'worker_revoked'
          : ts - (c.startedAt ?? c.createdAt) >= (c.status === 'queued' ? lifeOf(c) : COMMAND_TIMEOUT_MS) ? (c.status === 'queued' ? 'worker_not_connected' : 'command_timed_out') : null
        if (error) await recordResult({ ...c, status: 'failed', finishedAt: ts, error })
      }
    }),
    close: () => {
      closed = true
      signIns.clear()
      wake()
    },
  }
  return svc
}
