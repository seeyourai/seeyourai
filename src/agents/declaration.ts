// The `add | remove | list | config` verbs (a bot's shortcut, `alias`, is agents/shortcut.ts). What decides content (the .env
// scaffold, secret masking, the config transforms) is pure and tested alone; the commands
// are thin IO around it.

import { HEARTBEAT_KEY, heartbeatError, IDLE_CHECK_KEY, idleCheckError } from '../schedules/names.ts'
import { NOTE_PICKER_KEY, notePickerError } from '../reminders/view.ts'
import { BOT_ID_KEY, newBotId } from './id.ts'
import { CONTEXT_WINDOW_KEY, parseContextWindow, CLAUDEAI_CONNECTORS_KEY, parseClaudeaiConnectors, DEFAULT_PERMISSION_ARGS } from '../agent-settings/launch.ts'
import { DEFAULT_COMPACT_TOKENS, DEFAULT_IDLE_CLEAR_MINUTES, SLEEP_KEY, sleepMinutes, sleepRefusal, SleepRefusedError } from '../session/view.ts'
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { retiredIdError } from './retired.ts'
import { BOT_NAME_RE } from './name.ts'
import { hideCredentials } from '../lib/core/hide-credentials.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { parseEnvFile, setLiveEnvLine } from '../lib/core/env-file.ts'
import { BYPASS_BY_DASHBOARD, BYPASS_BY_KEY, isMaintainerEnv, maintainerWriteRefusal, reservedUsernameError, ROLE_KEY } from '../host/index.ts'
import { sessionOf } from './roster.ts'
import { botEnvPath, readDeclared } from '../lib/core/declared.ts'
import { isDisabled } from './disabled.ts'
import { harnessOf, launchCmdOf } from '../harness/which.ts'
import { ensureChannelFlag } from '../channels/command.ts'

// ---------------------------------------------------------------------------
// pure helpers
// ---------------------------------------------------------------------------

/** True for keys whose values should be masked in `config list`. */
export function isSecretKey(key: string): boolean {
  return /TOKEN|SECRET|PASSWORD|APIKEY|_KEY$/.test(key)
}

const SECRET_MASK = '••••• (use --reveal)'

/** A `config list` view of a bot .env: secret values are masked (unless `reveal`),
 *  everything else passes verbatim. The caller adds the `# <path>` header. */
export function renderConfigList(envText: string, opts: { reveal?: boolean; keepMasked?: (key: string) => boolean } = {}): string {
  const out: string[] = []
  for (const line of envText.split('\n')) {
    if (line === '' || line.startsWith('#')) {
      out.push(line)
      continue
    }
    const eq = line.indexOf('=')
    if (eq === -1) {
      out.push(line)
      continue
    }
    const k = line.slice(0, eq)
    let v = line.slice(eq + 1)
    if ((!opts.reveal || opts.keepMasked?.(k)) && v !== '') v = isSecretKey(k) ? SECRET_MASK : hideCredentials(v)
    out.push(`${k}=${v}`)
  }
  // trim the trailing empty element split() leaves on a newline-terminated file
  while (out.length && out[out.length - 1] === '') out.pop()
  return out.join('\n')
}

export interface BotEnvScaffoldOpts {
  /** A fixed BOT_ID (tests); a new one is made when it is left out. */
  id?: string
  repo?: string
  dir?: string
  harness?: string
  /** Written as GIT_SYNC; unset = a comment, so the default. */
  gitSync?: 'auto' | 'off'
  /** false = without `--remote-control`, which needs a Claude subscription login. */
  remoteControl?: boolean
  /** Message channels its claude loads, by server name. */
  channels?: string[]
}

/** The scaffold written by `seeyourai bot add`. */
export function renderBotEnvScaffold(name: string, opts: BotEnvScaffoldOpts = {}): string {
  const lines: string[] = []
  lines.push(`# seeyourai declaration for '${name}' — NON-git config (keep secrets here, not in the brain repo)`)
  lines.push('# One KEY=value per line; no comment after a value. All keys: examples/config/bot.env.example')
  // Its permanent ID (agents/id.ts): never changes, whatever its username becomes.
  lines.push(`${BOT_ID_KEY}=${opts.id ?? newBotId()}`)
  if (opts.repo) lines.push(`BOT_REPO=${opts.repo}`)
  if (opts.dir) lines.push(`BOT_DIR=${opts.dir}`)
  else lines.push(`# BOT_DIR=   (unset: the clone, checkouts/${name} in the harness's folder)`)
  if (opts.harness) lines.push(`SEEYOURAI_DIR=${opts.harness}`)
  lines.push(`TMUX_SESSION=${name}`)
  // Auto mode, not --dangerously-skip-permissions: Claude Code checks each risky action, and a
  // prompt it raises reaches the owner (web chat, seeyourai's Telegram). Bypass is the owner's
  // choice per bot afterwards: `seeyourai bot permissions <bot> bypass` (agent-settings/permission-mode.ts).
  // --no-chrome: never ask to use the person's own Chrome at launch (a question nobody is there to answer).
  let cmd = `claude ${DEFAULT_PERMISSION_ARGS.join(' ')} --no-chrome${opts.remoteControl === false ? '' : ' --remote-control'}`
  for (const c of opts.channels ?? []) cmd = ensureChannelFlag(cmd, c).cmd
  lines.push(`BOT_CMD='${cmd}'`)
  lines.push('# --- channel / Telegram config (non-git; safe to hold IDs here) ---')
  lines.push(`# NOTIFY_CMD=~/.seeyourai/bots/${name}.notify.sh`)
  lines.push('# FRAMEWORK/status alerts (back-online ping, crash loops, push failures, stuck')
  lines.push('# prompts) go to the OPERATOR — set TELEGRAM_ADMIN_CHAT_ID (your numeric Telegram')
  lines.push('# user id) ONCE in ~/.seeyourai/config and every agent inherits it. Admin-only,')
  lines.push('# never a group. Override per-agent with TELEGRAM_ADMIN_CHAT_ID here only if needed.')
  lines.push("# TELEGRAM_CHAT_ID is the agent's CONVERSATION chat (a DM or a group -100…). NOT")
  lines.push('# where framework alerts go.')
  lines.push('# TELEGRAM_CHAT_ID=')
  lines.push('# When BOT_CMD enables the telegram channel, the harness isolates this')
  lines.push('# agent to its own state dir + token (no collision with other agents). The state dir')
  lines.push(`# defaults to ~/.seeyourai/channels/${name}/telegram.`)
  lines.push('# TELEGRAM_BOT_TOKEN=')
  lines.push('# TELEGRAM_STATE_DIR=')
  lines.push('# SEEYOURAI_VERSION=v2026.12.1')
  lines.push(opts.gitSync ? `GIT_SYNC=${opts.gitSync}` : '# GIT_SYNC=off')
  // Clear (or compact) the session after this many idle minutes: a cold prompt cache re-sends
  // the whole history at full price (session/idle-clear.ts). 0 turns it off.
  lines.push(`IDLE_CLEAR_MINUTES=${DEFAULT_IDLE_CLEAR_MINUTES}`)
  lines.push('# The agent writes notes to memory before the clear or compact (0 = clear without).')
  lines.push('IDLE_SAVE_BEFORE_CLEAR=1')
  lines.push(`# IDLE_COMPACT_TOKENS=${DEFAULT_COMPACT_TOKENS}   (compact instead of clear when the context is at least this big)`)
  return lines.join('\n') + '\n'
}

// ---------------------------------------------------------------------------
// IO commands
// ---------------------------------------------------------------------------

export interface BotListEntry {
  name: string
  status: 'RUNNING' | 'stopped' | 'disabled'
  dir: string
}

/** List declared bots and whether each is running. `hasSession` is injected so
 *  the enumeration is testable without a live tmux server. */
export async function listBots(
  botsDir: string,
  seeyouraiHome: string,
  hasSession: (session: string) => Promise<boolean>,
): Promise<BotListEntry[]> {
  const entries: BotListEntry[] = []
  for (const { name, env } of (await readDeclared(botsDir, { sort: true, unreadable: 'throw' })) ?? []) {
    const dir = expandTilde(env.BOT_DIR || join(seeyouraiHome, 'checkouts', name))
    entries.push({ name, status: isDisabled(env) ? 'disabled' : (await hasSession(sessionOf(name, env))) ? 'RUNNING' : 'stopped', dir })
  }
  return entries
}

/** A bot's name becomes a file name, a tmux session and a command on PATH. */
export function assertBotName(name: string): void {
  if (!BOT_NAME_RE.test(name)) throw new Error(`'${name}' is not an agent name (letters, digits, '-' and '_', starting with a letter or digit, at most 64)`)
  if (name === 'seeyourai') throw new Error(`'${name}' is the harness's own command; give the agent another name`)
}

/** Where a new bot's declaration goes; throws on a bad name or one that is taken. */
export async function assertNewBot(botsDir: string, name: string, o: { reuseRetired?: boolean } = {}): Promise<string> {
  assertBotName(name)
  const reserved = reservedUsernameError(name, false)
  if (reserved) throw new Error(reserved)
  const home = dirname(botsDir)
  if (!o.reuseRetired) {
    const used = retiredIdError(home, name) // throws when the list is damaged
    if (used) throw new Error(used)
    const left = join(home, 'checkouts', name)
    if (existsSync(left)) throw new Error(`${left} is still on disk from an earlier agent called ${name}; a new agent of that name would inherit it. Pick another name, like ${name}2.`)
  }
  const f = botEnvPath(botsDir, name)
  if (await Bun.file(f).exists()) {
    throw new Error(`${f} already exists (edit it, or 'seeyourai agent remove ${name}' first)`)
  }
  return f
}

export interface AddBotOpts extends BotEnvScaffoldOpts {}

/** Create a bot declaration file. Throws if it exists: never silently replace a config
 *  that may hold secrets. */
export async function addBot(botsDir: string, name: string, opts: AddBotOpts = {}): Promise<string> {
  const f = await assertNewBot(botsDir, name)
  await mkdir(botsDir, { recursive: true })
  await writeFile(f, renderBotEnvScaffold(name, opts), { flag: 'wx', mode: 0o600 })
  return f
}

export async function removeBot(botsDir: string, name: string): Promise<string> {
  const f = botEnvPath(botsDir, name)
  if (!(await Bun.file(f).exists())) throw new Error(`no such agent: ${name}`)
  await rm(f)
  return f
}

// --- config <bot> get|set|unset|list ---------------------------------------

export async function configList(botsDir: string, name: string, opts: { reveal?: boolean; keepMasked?: (key: string) => boolean } = {}): Promise<string> {
  const f = botEnvPath(botsDir, name)
  if (!(await Bun.file(f).exists())) {
    throw new Error(`no such agent: ${name} (declare it: seeyourai agent add ${name})`)
  }
  const text = await readFile(f, 'utf8')
  return `# ${f}\n${renderConfigList(text, opts)}`
}

export async function configGet(botsDir: string, name: string, key: string): Promise<string> {
  const f = botEnvPath(botsDir, name)
  if (!(await Bun.file(f).exists())) throw new Error(`no such agent: ${name}`)
  const declared = parseEnvFile(await readFile(f, 'utf8'))
  return declared[key] ?? ''
}

/** The keys a session below Full may write, and the Steward may propose: display and tuning only, none of which runs anything or points at a file. */
export const AGENT_TUNING_KEYS: ReadonlySet<string> = new Set(['BOT_DISPLAY_NAME', 'BOT_DESCRIPTION', 'BOT_EMOJI', 'IDLE_CLEAR_MINUTES', 'IDLE_COMPACT_TOKENS', 'IDLE_SAVE_BEFORE_CLEAR', 'GIT_SYNC_EVERY', 'BOT_TURN_LOOKS_RUNNING_MS', 'BOT_WEB_REPLIES', 'CONTEXT_WINDOW_TOKENS'])

/** Raised when a write would set or drop BOT_ROLE, or loosen the Steward's permissions. Only ensureMaintainer makes the role. */
export class RoleProtectedError extends Error {}

/** What may not be written to this agent's declaration; null when it may. The role is never written here, and the Steward's launch command stays pinned to auto. */
export function protectedWrite(before: Record<string, string>, key: string, value: string | null, byOwner = false): string | null {
  if (key === ROLE_KEY) return 'an agent\'s role is set when it is made, and cannot be changed here'
  if (isMaintainerEnv(before)) return maintainerWriteRefusal(key, value, byOwner)
  return null
}

export async function configSet(botsDir: string, name: string, key: string, value: string, byOwner = false): Promise<string> {
  if (key === CONTEXT_WINDOW_KEY) parseContextWindow(value) // throws on a value out of range: nothing is written
  if (key === CLAUDEAI_CONNECTORS_KEY) parseClaudeaiConnectors(value) // throws unless on or off
  if (key === NOTE_PICKER_KEY) { const bad = notePickerError(value); if (bad) throw new Error(bad) } // nothing is written
  if (key === HEARTBEAT_KEY) { const bad = heartbeatError(value); if (bad) throw new Error(bad) } // nothing is written
  if (key === IDLE_CHECK_KEY) { const bad = idleCheckError(value); if (bad) throw new Error(bad) } // nothing is written
  const f = botEnvPath(botsDir, name)
  let text = ''
  if (await Bun.file(f).exists()) {
    text = await readFile(f, 'utf8')
  } else {
    await mkdir(botsDir, { recursive: true })
    text = `# seeyourai declaration for '${name}'\n`
  }
  // Sleep is refused where it cannot work (the stock Telegram plugin needs its session running): here, so the CLI
  // and the dashboard both say so.
  if (key === SLEEP_KEY && sleepMinutes(value) > 0) {
    const raw = parseEnvFile(text) as Record<string, string>
    const refusal = sleepRefusal(launchCmdOf(raw, harnessOf(raw).harness).cmd, harnessOf(raw).harness.kind)
    if (refusal) throw new SleepRefusedError(refusal)
  }
  const why = protectedWrite(parseEnvFile(text) as Record<string, string>, key, value, byOwner)
  if (why) throw new RoleProtectedError(why)
  let out = setLiveEnvLine(text, key, value)
  // Who chose bypass for the Steward is recorded only when the dashboard's owner session set it.
  if (key === 'PERMISSIONS' && isMaintainerEnv(parseEnvFile(text))) out = setLiveEnvLine(out, BYPASS_BY_KEY, byOwner && value.trim().toLowerCase() === 'bypass' ? BYPASS_BY_DASHBOARD : null)
  await writeFile(f, out)
  await chmod(f, 0o600).catch(() => {})
  return f
}

export async function configUnset(botsDir: string, name: string, key: string, byOwner = false): Promise<string> {
  const f = botEnvPath(botsDir, name)
  if (!(await Bun.file(f).exists())) throw new Error(`no such agent: ${name}`)
  const text = await readFile(f, 'utf8')
  const why = protectedWrite(parseEnvFile(text) as Record<string, string>, key, null, byOwner)
  if (why) throw new RoleProtectedError(why)
  let out = setLiveEnvLine(text, key, null)
  if (key === 'PERMISSIONS' && isMaintainerEnv(parseEnvFile(text))) out = setLiveEnvLine(out, BYPASS_BY_KEY, null)
  await writeFile(f, out)
  return f
}
