// A bot's permission setting: auto mode (the default) or bypass (`--dangerously-skip-permissions`),
// read from and written to BOT_CMD in its declaration. The CLI (`seeyourai bot permissions`) and
// the dashboard's Settings (commands/permission-mode-routes.ts) both call this. What the words
// are and how BOT_CMD is edited: lib/bot/permission-mode.ts.
//
// Not for every bot: one launched locked down (provisioned or `--restricted`) has its own
// permission settings that this must not touch, and one on a local model (BOT_PROVIDER) asks
// every time unless BOT_PROVIDER_ALLOW_BYPASS says otherwise (docs/OLLAMA.md).

import { isMaintainerEnv, maintainerCmdProblem } from '../lib/bot/maintainer-role.ts'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { botEnvPath, readDeclared } from '../lib/bot/bot-roster.ts'
import { declaredBotDir } from '../lib/bot/config.ts'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { harnessOf } from '../lib/harness/harness.ts'
import { isRestrictedBot } from '../lib/bot/restricted.ts'
import { permissionModeOf, setPermissionMode, type PermissionChoice, type PermissionMode } from '../lib/bot/permission-mode.ts'
import { autoModeWarning, decideDefault, otherTool, PERMISSIONS_KEY, switchCandidate, type DefaultDecision, type ModelFiles } from '../lib/bot/permission-default.ts'
import type { StartedFrom } from '../lib/bot/started-from.ts'
import type { PermissionSummary } from '../lib/bot/permission-label.ts'
export type { PermissionSummary }
import { configSet } from './bots.ts'

export class PermissionsError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message)
  }
}

export interface PermissionPaths {
  botsDir: string
  bot: string
  /** The seeyourai home, for the bot's folder; default: the folder above botsDir. */
  home?: string
  /** Where Claude Code's own settings are; default CLAUDE_CONFIG_DIR or ~/.claude. Tests set it. */
  claudeHome?: string
}

export interface PermissionState {
  bot: string
  mode: PermissionMode
  /** The `--permission-mode` value when mode is `other`. */
  value?: string
  /** Null = this switch may change it; else why not. */
  fixed: string | null
  /** It skips all checks only because auto mode would not work on what it runs: the owner decides. */
  warning?: string
}

export const LOCKED_DOWN = 'This agent is launched locked down (provisioned or --restricted) with its own permission settings; they are not changed here.'
export const OTHER_TOOL = 'This agent runs Antigravity, not Claude Code: its own launch flags set what it may do (docs/AGENT-TOOLS.md#antigravity), and auto mode does not apply. It is not changed here.'
export const OTHER_TOOL_GROK = 'This agent runs Grok Build, not Claude Code: its own launch flags set what it may do (docs/AGENT-TOOLS.md#grok-build), and auto mode does not apply. It is not changed here.'
export const OTHER_TOOL_CODEX = 'This agent runs Codex, not Claude Code: its own launch flags set what it may do (docs/AGENT-TOOLS.md#codex), and auto mode does not apply. It is not changed here.'
export const LOCAL_MODEL = 'This agent runs on a local model, which asks before acting unless BOT_PROVIDER_ALLOW_BYPASS=1 (docs/OLLAMA.md); it is not changed here.'

async function declaration(p: PermissionPaths): Promise<Record<string, string>> {
  const f = botEnvPath(p.botsDir, p.bot)
  let text: string
  try {
    text = await readFile(f, 'utf8')
  } catch {
    throw new PermissionsError(`unknown agent: ${p.bot}`, 404)
  }
  return parseEnvFile(text)
}

function fixedWhy(raw: Record<string, string>): string | null {
  if (otherTool(raw)) {
    const kind = harnessOf(raw).harness.kind
    return kind === 'grok' ? OTHER_TOOL_GROK : kind === 'codex' ? OTHER_TOOL_CODEX : OTHER_TOOL
  }
  const cmd = raw.BOT_CMD || 'claude'
  if (isRestrictedBot(raw, cmd)) return LOCKED_DOWN
  if ((raw.BOT_PROVIDER ?? '').trim()) return LOCAL_MODEL
  return null
}

const readOrNull = (file: string): Promise<string | null> => readFile(file, 'utf8').then(t => t, () => null)

/** The settings files that can name the bot's model (lib/bot/permission-default.ts). */
export async function readModelFiles(p: PermissionPaths, raw: Record<string, string>): Promise<ModelFiles> {
  const home = p.home ?? dirname(p.botsDir)
  const dir = declaredBotDir(home, p.bot, raw)
  const claudeHome = p.claudeHome ?? (process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'))
  const [botSettingsLocal, botSettings, userSettings] = await Promise.all([
    readOrNull(join(dir, '.claude', 'settings.local.json')),
    readOrNull(join(dir, '.claude', 'settings.json')),
    readOrNull(join(claudeHome, 'settings.json')),
  ])
  return { botSettingsLocal, botSettings, userSettings }
}

/** decideDefault over the real files; reads them only for a bot that could be switched. */
export async function decideFor(p: PermissionPaths, raw: Record<string, string>): Promise<DefaultDecision> {
  return decideDefault(raw, switchCandidate(raw) ? await readModelFiles(p, raw) : {})
}

export async function readPermissionState(p: PermissionPaths): Promise<PermissionState> {
  const raw = await declaration(p)
  const d = await decideFor(p, raw)
  return { bot: p.bot, ...permissionModeOf(raw.BOT_CMD || 'claude'), fixed: fixedWhy(raw), ...(d.action === 'warn' ? { warning: autoModeWarning(d.on) } : {}) }
}

/**
 * Switch BOT_CMD to `to`, and record it as the owner's choice (PERMISSIONS), so the switch from
 * the old default never undoes it. `changed` false = it already said so. Takes effect on the next restart.
 */
export async function setPermissions(p: PermissionPaths, to: PermissionChoice, byOwner = false): Promise<{ changed: boolean; mode: PermissionChoice }> {
  if (to !== 'auto' && to !== 'bypass') throw new PermissionsError('mode must be auto or bypass')
  const raw = await declaration(p)
  const why = fixedWhy(raw)
  if (why) throw new PermissionsError(why, 409)
  const cmd = raw.BOT_CMD || 'claude'
  const next = setPermissionMode(cmd, to)
  // `byOwner` is true only from the Settings route (an owner session with a fresh proof for bypass). From the CLI it is never: an agent's env says nothing about who is typing.
  if (isMaintainerEnv(raw) && !byOwner && to === 'bypass') throw new PermissionsError(maintainerCmdProblem('claude --dangerously-skip-permissions') ?? 'only the owner, on the dashboard', 403)
  if (next !== cmd && isMaintainerEnv(raw)) {
    const problem = maintainerCmdProblem(next, byOwner)
    if (problem) throw new PermissionsError(problem, 403)
  }
  if ((raw[PERMISSIONS_KEY] ?? '').trim() !== to) await configSet(p.botsDir, p.bot, PERMISSIONS_KEY, to, byOwner)
  if (next === cmd) return { changed: false, mode: to }
  await configSet(p.botsDir, p.bot, 'BOT_CMD', next, byOwner)
  return { changed: true, mode: to }
}

// --- the switch from the old default ------------------------------------------

export interface DefaultSwitch { bot: string; decision: DefaultDecision }

/**
 * Bypass by default becomes auto mode (lib/bot/permission-default.ts): BOT_CMD is rewritten and
 * PERMISSIONS=auto recorded, so it runs once per bot. Nothing is restarted: a running bot keeps
 * what it launched with until its next restart.
 */
export async function switchDefaultBypass(p: PermissionPaths): Promise<DefaultSwitch> {
  const raw = await declaration(p)
  const decision = await decideFor(p, raw)
  if (decision.action === 'switch') {
    await configSet(p.botsDir, p.bot, 'BOT_CMD', decision.botCmd)
    await configSet(p.botsDir, p.bot, PERMISSIONS_KEY, 'auto')
  }
  return { bot: p.bot, decision }
}

/** The same for every bot declared in botsDir. One that cannot be read or written is reported, never thrown. */
export async function switchAllDefaultBypass(botsDir: string, o: { home?: string; claudeHome?: string } = {}): Promise<{ switched: string[]; warned: { bot: string; on: string }[]; failed: { bot: string; error: string }[] }> {
  const out = { switched: [] as string[], warned: [] as { bot: string; on: string }[], failed: [] as { bot: string; error: string }[] }
  for (const { name } of (await readDeclared(botsDir, { sort: true, unreadable: 'skip' })) ?? []) {
    try {
      const { decision } = await switchDefaultBypass({ botsDir, bot: name, ...o })
      if (decision.action === 'switch') out.switched.push(name)
      if (decision.action === 'warn') out.warned.push({ bot: name, on: decision.on })
    } catch (e) {
      out.failed.push({ bot: name, error: e instanceof Error ? e.message : String(e) })
    }
  }
  return out
}

/** The same for one declaration file (a watchdog's BOT_ENV). Best effort: null when it could not be done. */
export async function switchDefaultBypassAt(envPath: string): Promise<DefaultSwitch | null> {
  try {
    return await switchDefaultBypass({ botsDir: dirname(envPath), bot: basename(envPath, '.env') })
  } catch {
    return null
  }
}

/**
 * Pending: its watchdog recorded a different mode; or (a watchdog from before this was recorded)
 * the declaration now says auto and was written after the watchdog started.
 */
export function permissionSummary(o: { raw: Record<string, string>; decision: DefaultDecision; running: boolean; started: StartedFrom | null; declarationMs: number | null }): PermissionSummary {
  const { mode } = permissionModeOf(o.raw.BOT_CMD || 'claude')
  const out: PermissionSummary = { mode }
  if (o.decision.action === 'warn') out.warning = autoModeWarning(o.decision.on)
  if (!o.running || !o.started) return out
  if (o.started.permissions) {
    out.running = o.started.permissions
    if (o.started.permissions !== mode) out.pending = true
    return out
  }
  const startedMs = Date.parse(o.started.at)
  if (mode === 'auto' && o.declarationMs !== null && Number.isFinite(startedMs) && o.declarationMs > startedMs) out.pending = true
  return out
}

/** The summary for one bot, from its declaration and its folder. Null when it has no declaration. */
export async function readPermissionSummary(p: PermissionPaths & { dir: string; running: boolean; started: StartedFrom | null }): Promise<PermissionSummary | null> {
  const f = botEnvPath(p.botsDir, p.bot)
  let raw: Record<string, string>
  let ms: number | null
  try {
    raw = parseEnvFile(await readFile(f, 'utf8'))
    ms = (await stat(f)).mtimeMs
  } catch {
    return null
  }
  // Claude Code's words ("auto mode", "skips nearly all checks") would be wrong for another tool.
  if (otherTool(raw)) return null
  return permissionSummary({ raw, decision: await decideFor(p, raw), running: p.running, started: p.started, declarationMs: ms })
}

/**
 * Why the terminal may not turn bypass on here, or null. Only the owner turns checks off: never a
 * bot (its session's commands carry BOT_NAME), and never a command with nobody at a terminal to
 * type the confirmation (a bot's tool calls have no terminal).
 */
export function cliBypassRefusal(env: Readonly<Record<string, string | undefined>>, atTerminal: boolean): string | null {
  if (env.BOT_NAME) return `This runs inside an agent's session (${env.BOT_NAME}), and an agent never turns permission checks off. Choose Bypass in Settings → Permissions on your signed-in dashboard, or run this in your own terminal.`
  if (!atTerminal) return 'Turning permission checks off needs you at a terminal to confirm it. Choose Bypass in Settings → Permissions on your signed-in dashboard, or run this in your own terminal.'
  return null
}

/** What the CLI and the page say about a mode. */
export function describeMode(s: Pick<PermissionState, 'mode' | 'value'>): string {
  switch (s.mode) {
    case 'auto': return 'auto: Claude Code approves routine work and blocks what looks risky'
    case 'bypass': return 'bypass: skips nearly all permission checks (--dangerously-skip-permissions)'
    case 'other': return `--permission-mode ${s.value}`
    case 'unset': return "no permission flag: Claude Code's own default (auto in a terminal session, unless a settings file says otherwise)"
  }
}
