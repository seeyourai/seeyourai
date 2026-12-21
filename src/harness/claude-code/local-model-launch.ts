// Launching Claude Code on a local model (local-model.ts): what must hold first, and its own config folder made ready.

import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BotContext } from '../../agents/index.ts'
import { launcherOf } from '../../lib/core/assets.ts'
import { writeFileAtomicSync } from '../../lib/core/atomic-write.ts'
import { type BotProvider, real, REDIRECTS } from './local-model.ts'

function readObject(file: string): Record<string, unknown> | null {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    throw new Error(`${file} is not valid JSON`)
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${file} is not a JSON object`)
  return v as Record<string, unknown>
}

/** Throws the reason this provider bot must not launch. A no-op for ordinary bots. */
export function assertProviderLaunchable(ctx: Pick<BotContext, 'provider' | 'botName' | 'botDir'>): void {
  const p = ctx.provider
  if (!p) return
  const refuse = (why: string) => {
    throw new Error(`${ctx.botName}: not launching: ${why}`)
  }
  if (p.error) refuse(p.error)
  // Project settings outrank the env we hand over.
  for (const name of ['settings.json', 'settings.local.json']) {
    const file = join(ctx.botDir, '.claude', name)
    let s: Record<string, unknown> | null = null
    try {
      s = readObject(file)
    } catch (e) {
      refuse(e instanceof Error ? e.message : String(e))
    }
    if (!s) continue
    if (p.replyFallback && s.disableAllHooks) refuse(`${file} sets disableAllHooks, so BOT_PROVIDER_REPLY_FALLBACK cannot work`)
    if (s.apiKeyHelper) refuse(`${file} sets apiKeyHelper`)
    const bad = s.env && typeof s.env === 'object' ? Object.keys(s.env).filter(k => REDIRECTS.test(k)) : []
    if (bad.length) refuse(`${file} overrides ${bad.join(', ')}`)
  }
  // What seedProviderConfig would refuse after the session is already up.
  try {
    readObject(join(p.configDir, '.claude.json'))
    planReplyFallback(p, ctx.botDir)
  } catch (e) {
    refuse(e instanceof Error ? e.message : String(e))
  }
}

/**
 * First-run answers for the bot's own config dir, so an unattended launch isn't
 * parked on the theme picker or the trust dialog. Merges; keys already there win,
 * and a file we can't parse is an error rather than something to overwrite.
 */
export function seedProviderConfig(p: BotProvider, botDir: string, harnessDir: string): void {
  mkdirSync(p.configDir, { recursive: true, mode: 0o700 })
  const file = join(p.configDir, '.claude.json')
  const cfg = readObject(file) ?? {}
  const before = JSON.stringify(cfg)
  cfg.hasCompletedOnboarding = true
  cfg.theme ??= 'dark'
  const projects = (cfg.projects && typeof cfg.projects === 'object' ? cfg.projects : (cfg.projects = {})) as Record<string, Record<string, unknown>>
  for (const dir of new Set([botDir, real(botDir)])) projects[dir] = { ...projects[dir], hasTrustDialogAccepted: true }
  if (JSON.stringify(cfg) !== before) writeObject(file, cfg)
  const settings = planReplyFallback(p, harnessDir)
  if (settings) writeObject(join(p.configDir, 'settings.json'), settings)
}

const EVENTS = ['UserPromptSubmit', 'Stop', 'StopFailure']
const HOOK = /\binternal reply-fallback\s*$/

/** The bot's own settings with our hooks (src/screen/turn.ts) added, or taken out again; undefined = nothing to write. Other hooks stay. */
function planReplyFallback(p: BotProvider, harnessDir: string): Record<string, unknown> | undefined {
  const file = join(p.configDir, 'settings.json')
  // Off: only a file holding our hook is any of our business.
  if (!p.replyFallback && !(existsSync(file) && readFileSync(file, 'utf8').includes('internal reply-fallback'))) return undefined
  const s = readObject(file) ?? {}
  const before = JSON.stringify(s)
  if (p.replyFallback && s.disableAllHooks) throw new Error(`${file} sets disableAllHooks, so BOT_PROVIDER_REPLY_FALLBACK cannot work`)
  const hooks = (s.hooks ?? {}) as Record<string, unknown>
  if (typeof hooks !== 'object' || Array.isArray(hooks) || EVENTS.some(e => hooks[e] !== undefined && !Array.isArray(hooks[e]))) throw new Error(`${file}: "hooks" is not what Claude Code expects`)
  type Group = { hooks?: { command?: unknown }[] }
  for (const event of EVENTS) {
    const groups: unknown[] = ((hooks[event] as Group[]) ?? [])
      .map(g => (Array.isArray(g?.hooks) ? { ...g, hooks: g.hooks.filter(h => !HOOK.test(String(h?.command ?? ''))) } : g))
      .filter(g => !Array.isArray(g?.hooks) || g.hooks.length)
    if (p.replyFallback) {
      const cmd = launcherOf(harnessDir).replace(/'/g, `'\\''`)
      groups.push({ hooks: [{ type: 'command', command: `'${cmd}' internal reply-fallback`, timeout: 30 }] })
    }
    if (groups.length) hooks[event] = groups
    else delete hooks[event]
  }
  if (Object.keys(hooks).length) s.hooks = hooks
  else delete s.hooks
  return JSON.stringify(s) === before ? undefined : s
}

function writeObject(file: string, v: Record<string, unknown>): void {
  writeFileAtomicSync(file, `${JSON.stringify(v, null, 2)}\n`, { mode: 0o600 })
}
