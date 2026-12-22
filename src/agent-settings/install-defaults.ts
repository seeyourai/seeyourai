// Settings kept ONCE per install (in ~/.seeyourai/config) that every agent follows unless it
// sets its own: model, effort, how it answers permission prompts, Remote Control, and starting
// at login. Delivery (DELIVERY_DEFAULT) is the same idea and lives in channels/check.ts.
//
// An agent's value is its own override, else the install default, else the built-in one (Claude
// Code's own). The override is what the agent's .env already says: a `--model` in BOT_CMD, a
// permission flag, `--remote-control`, BOT_DELIVERY. Nothing is rewritten to make an agent
// follow the default; the default is added to the launch command only when the agent sets none.
//
// Pure: the files are read in agent-settings/install-defaults-routes.ts.

import { existsSync } from 'node:fs'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setLiveEnvLine } from '../lib/core/env-file.ts'
import { globalConfigPath, loadGlobalConfig } from '../lib/core/global-config.ts'
import { cmdArgs, effortOf, modelOf, withFlagValue } from './command.ts'
import { envPrefix } from './effort.ts'
import { harnessOf } from '../harness/which.ts'
import { isMaintainerEnv } from '../host/index.ts'
import { isRestrictedBot } from '../lib/core/restricted.ts'
import { OWN_PERMISSION_FLAGS } from './permission-default.ts'
import type { InheritField, Inherited, InstallDefaults } from './install-defaults-types.ts'
export type { InheritField, Inherited, InstallDefaults, InstallDefaultsState } from './install-defaults-types.ts'
import { permissionModeOf, setPermissionMode, SKIP_FLAG, ALLOW_SKIP_FLAG, MODE_FLAG, type PermissionChoice } from './permission-mode.ts'

export const DEFAULT_KEYS = {
  model: 'DEFAULT_MODEL',
  effort: 'DEFAULT_EFFORT',
  permissionMode: 'DEFAULT_PERMISSION_MODE',
  remoteControl: 'DEFAULT_REMOTE_CONTROL',
  startAtLogin: 'DEFAULT_START_AT_LOGIN',
  stopAccountSync: 'DEFAULT_STOP_ACCOUNT_SYNC',
  dreaming: 'DEFAULT_DREAMING',
  creditAi: 'DEFAULT_CREDIT_AI',
} as const

export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
/** An agent's own switch to stay off while the computer's default is on. */
export const REMOTE_CONTROL_KEY = 'BOT_REMOTE_CONTROL'

export const NO_DEFAULTS: InstallDefaults = { model: null, effort: null, permissionMode: null, remoteControl: null, startAtLogin: null, stopAccountSync: null, dreaming: null, creditAi: null }

const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:\-[\]]{0,63}$/
const onOff = (v: string | undefined): boolean | null => {
  const t = (v ?? '').trim().toLowerCase()
  return t === 'on' ? true : t === 'off' ? false : null
}

/** What the install config says. A value it does not understand reads as not set. */
export function readInstallDefaults(config: Readonly<Record<string, string | undefined>>): InstallDefaults {
  const model = (config[DEFAULT_KEYS.model] ?? '').trim()
  const effort = (config[DEFAULT_KEYS.effort] ?? '').trim().toLowerCase()
  const perm = (config[DEFAULT_KEYS.permissionMode] ?? '').trim().toLowerCase()
  return {
    model: MODEL_RE.test(model) ? model : null,
    effort: (EFFORT_LEVELS as readonly string[]).includes(effort) ? effort : null,
    permissionMode: perm === 'auto' || perm === 'bypass' ? perm : null,
    remoteControl: onOff(config[DEFAULT_KEYS.remoteControl]),
    startAtLogin: onOff(config[DEFAULT_KEYS.startAtLogin]),
    stopAccountSync: onOff(config[DEFAULT_KEYS.stopAccountSync]),
    dreaming: onOff(config[DEFAULT_KEYS.dreaming]),
    creditAi: onOff(config[DEFAULT_KEYS.creditAi]),
  }
}

/** A change to the defaults: a field left out stays; null puts it back to not set. */
export type DefaultsPatch = Partial<InstallDefaults>

/** The patch a request body says, or the plain reason it is not one. */
export function parseDefaultsPatch(body: unknown): { patch: DefaultsPatch } | { error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'send an object with the defaults to change' }
  const b = body as Record<string, unknown>
  const patch: DefaultsPatch = {}
  const known = Object.keys(DEFAULT_KEYS)
  for (const k of Object.keys(b)) if (!known.includes(k)) return { error: `${k} is not a default (${known.join(', ')})` }
  if ('model' in b) {
    if (b.model !== null && (typeof b.model !== 'string' || !MODEL_RE.test(b.model.trim()))) return { error: 'model is a model name such as opus[1m], or null' }
    patch.model = b.model === null ? null : (b.model as string).trim()
  }
  if ('effort' in b) {
    if (b.effort !== null && !(EFFORT_LEVELS as readonly unknown[]).includes(b.effort)) return { error: `effort is ${EFFORT_LEVELS.join(', ')} or null` }
    patch.effort = b.effort as string | null
  }
  if ('permissionMode' in b) {
    if (b.permissionMode !== null && b.permissionMode !== 'auto' && b.permissionMode !== 'bypass') return { error: 'permissionMode is auto, bypass or null' }
    patch.permissionMode = b.permissionMode as PermissionChoice | null
  }
  for (const k of ['remoteControl', 'startAtLogin', 'stopAccountSync', 'dreaming', 'creditAi'] as const) {
    if (k in b) {
      if (b[k] !== null && typeof b[k] !== 'boolean') return { error: `${k} is true, false or null` }
      patch[k] = b[k] as boolean | null
    }
  }
  if (!Object.keys(patch).length) return { error: 'nothing to change' }
  return { patch }
}

/** Does this patch loosen permission checks (turns bypass on)? That is the owner's alone. */
export const loosensPermissions = (before: InstallDefaults, patch: DefaultsPatch): boolean =>
  patch.permissionMode === 'bypass' && before.permissionMode !== 'bypass'

/** The config line for a value (null = remove the line). */
export function configValue(v: string | boolean | null): string | null {
  if (v === null) return null
  return typeof v === 'boolean' ? (v ? 'on' : 'off') : v
}

// ---- the launch ---------------------------------------------------------------

const hasFlag = (cmd: string, flag: string): boolean => cmdArgs(cmd).some(a => a === flag || a.startsWith(`${flag}=`))

/** BOT_CMD with a bare flag (no value) added after the program. */
function withBareFlag(botCmd: string, flag: string): string {
  const m = /^(\s*(?:(?:env|[A-Za-z_][A-Za-z0-9_]*=\S*)\s+)*\S+)(.*)$/s.exec(botCmd)
  return m ? `${m[1]} ${flag}${m[2]}` : `claude ${flag}`
}

/**
 * The launch command with the install defaults added where the agent sets none of its own.
 * Claude Code agents only (the caller leaves another tool or a model provider alone). An agent
 * that carries its own launch flags for a thing keeps them; one locked down keeps its permissions.
 */
export function installDefaultsLaunchCmd(botCmd: string, raw: Readonly<Record<string, string | undefined>>, d: InstallDefaults): string {
  // A locked-down agent (provisioned or --restricted) follows none of the computer's defaults.
  if (isRestrictedBot(raw, botCmd)) return botCmd
  // The Steward is its own: its launch command already pins auto mode, with no Remote Control, whatever the computer's defaults say.
  const maintainer = isMaintainerEnv(raw)
  let cmd = botCmd
  // An agent with its own --settings file keeps the model and effort that file sets: a flag would override it.
  const ownSettings = hasFlag(cmd, '--settings')
  if (d.model && !ownSettings && modelOf(cmd) === null && !envPrefix(cmd, 'ANTHROPIC_MODEL')) cmd = withFlagValue(cmd, '--model', d.model)
  if (d.effort && !ownSettings && effortOf(cmd) === null && !envPrefix(cmd, 'CLAUDE_CODE_EFFORT_LEVEL') && !raw.CLAUDE_CODE_EFFORT_LEVEL) cmd = withFlagValue(cmd, '--effort', d.effort)
  if (!maintainer && d.permissionMode && permissionModeOf(cmd).mode === 'unset' && !OWN_PERMISSION_FLAGS.some(f => hasFlag(cmd, f))) {
    cmd = setPermissionMode(cmd, d.permissionMode)
  }
  if (!maintainer && d.remoteControl && !hasFlag(cmd, '--remote-control') && (raw[REMOTE_CONTROL_KEY] ?? '').trim().toLowerCase() !== 'off') cmd = withBareFlag(cmd, '--remote-control')
  return cmd
}

/**
 * Does this agent take its permission mode from the computer's default (Claude Code, no model
 * provider, no permission flag of its own, not locked down)? Then a default of bypass is its mode.
 */
export function inheritsPermissionMode(raw: Readonly<Record<string, string | undefined>>): boolean {
  if (isMaintainerEnv(raw)) return false
  // The same resolution the launch uses: claude, claude-code, unset and an unknown name all run Claude Code.
  if (!harnessOf(raw as Record<string, string>).harness.takesClaudeSettings || (raw.BOT_PROVIDER ?? '').trim()) return false
  const cmd = raw.BOT_CMD || 'claude'
  return permissionModeOf(cmd).mode === 'unset' && !OWN_PERMISSION_FLAGS.some(f => hasFlag(cmd, f)) && !isRestrictedBot(raw, cmd)
}

/**
 * Would changing this agent's .env from `before` to `after` leave it following a computer default
 * of bypass when it did not? That turns permission checks off: the owner's call, as setting it is.
 */
export function startsInheritingBypass(before: Readonly<Record<string, string | undefined>>, after: Readonly<Record<string, string | undefined>>, d: InstallDefaults): boolean {
  return d.permissionMode === 'bypass' && inheritsPermissionMode(after) && !inheritsPermissionMode(before)
}

// ---- one agent's view ------------------------------------------------------------


const BUILT_IN: Record<InheritField, string> = { model: "Claude's own default", effort: "Claude's own default", permissionMode: "Claude's own default", remoteControl: 'off', delivery: 'Auto' }
const permText = (m: PermissionChoice | 'other' | 'unset', v?: string): string => (m === 'bypass' ? 'skip all permission checks' : m === 'auto' ? 'auto' : m === 'other' ? `permission mode ${v}` : "Claude's own default")

/** For each setting: the agent's own, the computer's, and what wins. `computerDelivery` is the computer's DELIVERY_DEFAULT. */
export function inheritanceOf(raw: Readonly<Record<string, string | undefined>>, d: InstallDefaults, computerDelivery: string): Inherited[] {
  const cmd = raw.BOT_CMD || 'claude'
  const pm = permissionModeOf(cmd)
  const rcOwn = hasFlag(cmd, '--remote-control') ? 'on' : (raw[REMOTE_CONTROL_KEY] ?? '').trim().toLowerCase() === 'off' ? 'off' : null
  const delivery = (raw.BOT_DELIVERY ?? '').trim()
  const row = (field: InheritField, own: string | null, computer: string | null): Inherited => ({
    field, own, computer: computer ?? BUILT_IN[field], effective: own ?? computer ?? BUILT_IN[field],
  })
  return [
    row('model', modelOf(cmd), d.model),
    row('effort', effortOf(cmd), d.effort),
    row('permissionMode', pm.mode === 'unset' ? null : permText(pm.mode, pm.value), d.permissionMode ? permText(d.permissionMode) : null),
    row('remoteControl', rcOwn, d.remoteControl === null ? null : d.remoteControl ? 'on' : 'off'),
    row('delivery', delivery || null, computerDelivery === 'auto' ? null : computerDelivery),
  ]
}

function dropWords(cmd: string, test: (w: string, next?: string) => number): string {
  const t = cmd.trim().split(/\s+/)
  const out: string[] = []
  for (let i = 0; i < t.length; i++) {
    const skip = test(t[i]!, t[i + 1])
    if (skip) i += skip - 1
    else out.push(t[i]!)
  }
  return out.join(' ')
}

/** BOT_CMD without its own value for `field`, so the agent follows the computer again. */
export function withoutOwn(botCmd: string, field: 'model' | 'effort' | 'permissionMode' | 'remoteControl'): string {
  const unq = (w: string) => w.replace(/^['"]|['"]$/g, '')
  const flag = field === 'model' ? '--model' : field === 'effort' ? '--effort' : null
  const takes = (n: string | undefined) => (n !== undefined && !n.startsWith('-') ? 2 : 1)
  if (flag) return dropWords(botCmd, (w, n) => (unq(w) === flag ? takes(n) : unq(w).startsWith(`${flag}=`) ? 1 : 0))
  if (field === 'remoteControl') return dropWords(botCmd, w => (unq(w) === '--remote-control' ? 1 : 0))
  return dropWords(botCmd, (w, n) => {
    const t = unq(w)
    if (t === SKIP_FLAG || t === ALLOW_SKIP_FLAG || t.startsWith(`${MODE_FLAG}=`)) return 1
    return t === MODE_FLAG ? takes(n) : 0
  })
}

/** The install-wide defaults, from ~/.seeyourai/config. */
export const readDefaults = (seeyouraiHome: string): InstallDefaults => readInstallDefaults(loadGlobalConfig(seeyouraiHome))

/** Writes the fields of `patch` into the install config (null removes the line). */
export async function writeDefaults(seeyouraiHome: string, patch: DefaultsPatch): Promise<void> {
  const p = globalConfigPath(seeyouraiHome)
  let text = existsSync(p) ? await readFile(p, 'utf8') : ''
  for (const [field, v] of Object.entries(patch) as [keyof InstallDefaults, string | boolean | null][]) {
    text = setLiveEnvLine(text, DEFAULT_KEYS[field], configValue(v))
  }
  await mkdir(join(p, '..'), { recursive: true })
  await writeFile(p, text, { mode: 0o600 })
  await chmod(p, 0o600).catch(() => {})
}
