// /api/install-defaults: the settings kept once per install that every agent follows unless it
// sets its own (lib/bot/install-defaults.ts), plus one agent's view of them and the way back to
// the default. The values live in ~/.seeyourai/config beside DELIVERY_DEFAULT. Read with Full
// access; changed with Full; turning permission checks OFF is the owner's own session, as it is
// for one agent (bot-admin-routes.ts).

import { existsSync } from 'node:fs'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { botEnvPath, botsDirOf } from '../lib/bot/bot-roster.ts'
import { parseEnvFile, setLiveEnvLine } from '../lib/bot/env-file.ts'
import { globalConfigPath, loadGlobalConfig } from '../lib/channels/operator.ts'
import { DEFAULT_KEYS, REMOTE_CONTROL_KEY, configValue, inheritanceOf, loosensPermissions, startsInheritingBypass, parseDefaultsPatch, readInstallDefaults, withoutOwn, type DefaultsPatch, type InheritField, type InstallDefaults, type InstallDefaultsState, type Inherited } from '../lib/bot/install-defaults.ts'
import { claudeSettingsCredit, claudeSettingsPath } from '../lib/bot/attribution.ts'
import { PERMISSIONS_KEY } from '../lib/bot/permission-default.ts'
import { computerDefault } from '../lib/channels/channels-check.ts'
import { errorText, isOwnerSession, no, nostore, requireFreshProof, requireFull, requireFullScope, requireOwnerSession, type RouteCtx } from './route-kit.ts'
import { configSet, configUnset } from './bots.ts'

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

export interface DefaultsRouteOpts { seeyouraiHome: string; botsDir?: string; clock?: () => number }

const NAME = /^[A-Za-z0-9._-]+$/
const FIELDS: readonly InheritField[] = ['model', 'effort', 'permissionMode', 'remoteControl', 'delivery']

export async function installDefaultsRoute(req: Request, url: URL, ctx: RouteCtx, o: DefaultsRouteOpts): Promise<Response | null> {
  const clock = o.clock ?? Date.now
  if (url.pathname === '/api/install-defaults') {
    const refused = requireFull(ctx.access)
    if (refused) return refused
    try {
      if (req.method === 'PUT') {
        const lowScope = requireFullScope(ctx)
        if (lowScope) return lowScope
        const parsed = parseDefaultsPatch(await req.json().catch(() => null))
        if ('error' in parsed) return no(parsed.error, 400)
        if (loosensPermissions(readDefaults(o.seeyouraiHome), parsed.patch)) {
          const notOwner = requireOwnerSession(ctx) ?? requireFreshProof(ctx, clock(), 'turn bypass permissions on for every agent', 'bypass')
          if (notOwner) return notOwner
        }
        // Whether commits credit the AI is the owner's own choice, as skipping permission checks is.
        if ('creditAi' in parsed.patch) {
          const notOwner = requireOwnerSession(ctx)
          if (notOwner) return notOwner
        }
        await writeDefaults(o.seeyouraiHome, parsed.patch)
      } else if (req.method !== 'GET') return no('GET or PUT only', 405)
      const defaults = readDefaults(o.seeyouraiHome)
      // The permission mode is Full's to see, as its own GET is.
      const state: InstallDefaultsState = { defaults: requireFullScope(ctx) ? { ...defaults, permissionMode: null } : defaults, isOwner: isOwnerSession(ctx), creditFromClaude: claudeSettingsCredit(claudeSettingsPath())?.state ?? null }
      return Response.json(state, nostore)
    } catch (e) {
      return no(errorText(e), 500)
    }
  }

  const m = /^\/api\/bot\/([A-Za-z0-9._-]+)\/(inheritance|use-default)$/.exec(url.pathname)
  if (!m || !NAME.test(m[1]!)) return null
  const bot = m[1]!
  const botsDir = o.botsDir ?? botsDirOf(o.seeyouraiHome)
  const file = botEnvPath(botsDir, bot)
  if (!existsSync(file)) return no(`no such agent: ${bot}`, 404)
  try {
    const raw = parseEnvFile(await readFile(file, 'utf8')) as Record<string, string>
    const defaults = readDefaults(o.seeyouraiHome)
    const delivery = computerDefault(loadGlobalConfig(o.seeyouraiHome))
    if (m[2] === 'inheritance') {
      if (req.method !== 'GET') return no('GET only', 405)
      // It shows the permission mode, as that mode's own GET does: Full scope.
      const lowView = requireFull(ctx.access) ?? requireFullScope(ctx)
      if (lowView) return lowView
      return Response.json({ bot, defaults, fields: inheritanceOf(raw, defaults, delivery) satisfies Inherited[] }, nostore)
    }
    if (req.method !== 'POST') return no('POST only', 405)
    const refused = requireFull(ctx.access) ?? requireFullScope(ctx)
    if (refused) return refused
    const field = ((await req.json().catch(() => null)) as { field?: unknown } | null)?.field
    if (typeof field !== 'string' || !(FIELDS as readonly string[]).includes(field)) return no(`field is one of ${FIELDS.join(', ')}`, 400)
    // Following a computer default of bypass turns checks off for this agent: the owner's own session, as setting it would.
    if (field === 'permissionMode' && defaults.permissionMode === 'bypass') {
      const notOwner = requireOwnerSession(ctx) ?? requireFreshProof(ctx, clock(), 'turn bypass permissions on', 'bypass')
      if (notOwner) return notOwner
    }
    if (field === 'delivery') await configUnset(botsDir, bot, 'BOT_DELIVERY')
    else {
      const cmd = raw.BOT_CMD || 'claude'
      const next = withoutOwn(cmd, field as 'model' | 'effort' | 'permissionMode' | 'remoteControl')
      if (next !== cmd) await configSet(botsDir, bot, 'BOT_CMD', next)
      if (field === 'permissionMode' && raw[PERMISSIONS_KEY] !== undefined) await configUnset(botsDir, bot, PERMISSIONS_KEY)
      if (field === 'remoteControl' && raw[REMOTE_CONTROL_KEY] !== undefined) await configUnset(botsDir, bot, REMOTE_CONTROL_KEY)
    }
    const after = parseEnvFile(await readFile(file, 'utf8')) as Record<string, string>
    return Response.json({ ok: true, restart: true, bot, defaults, fields: inheritanceOf(after, defaults, delivery) }, nostore)
  } catch (e) {
    return no(errorText(e), 500)
  }
}

/**
 * A change to an agent's .env that leaves it following a computer default of bypass: the owner's
 * own signed-in session, with a fresh sign-in, as turning bypass on is. null = nothing to ask.
 */
export function guardInheritedBypass(ctx: RouteCtx, now: number, seeyouraiHome: string, before: Record<string, string>, after: Record<string, string>): Response | null {
  if (!startsInheritingBypass(before, after, readDefaults(seeyouraiHome))) return null
  return requireOwnerSession(ctx) ?? requireFreshProof(ctx, now, 'let this agent follow the computer default of skipping permission checks', 'bypass')
}

/** The .env with `key` set to `value`, or taken out. */
export function withKey(env: Record<string, string>, key: string, value: string | null): Record<string, string> {
  const next = { ...env }
  if (value === null) delete next[key]
  else next[key] = value
  return next
}
