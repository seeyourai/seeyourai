// APP TOKENS: who may call the local app talk API (commands/app-api.ts). An "app" is an
// application server on THIS machine; its bearer token is scoped to a fixed list of bots.
//
// Stored at <harness home>/auth/apps.json (0600):
//
//   { "apps": [ { "name": "frontdesk", "tokenHash": "<sha256 b64url>",
//                 "bots": ["alphabot"], "createdAt": 1700000000000 } ] }
//
// Only a SHA-256 digest is kept: a token is 256 random bits, so a slow KDF buys nothing. The
// plaintext is printed once. The file is re-read on every request, so create and revoke need
// no daemon restart.

import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { digest, randomToken, timingSafeEqual } from '../lib/core/secrets.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { BOT_NAME_RE } from '../agents/view.ts'

export interface AppToken {
  /** Operator-facing name; unique. Also the handle `revoke` takes. */
  name: string
  /** SHA-256 (base64url) of the bearer token. Never the token itself. */
  tokenHash: string
  /** Local bot names this token may talk to. No `bot@host` addresses. */
  bots: string[]
  createdAt: number
}

export interface AppTokenFile {
  apps: AppToken[]
}

/** Prefix that makes a leaked token recognisable in a log or a paste. */
export const APP_TOKEN_PREFIX = 'bhapp_'

/** App names and bot names: letters, digits, `_` and `-` (same rule as the daemon's bot names). */
export const APP_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i

export function appTokensPath(authDirPath: string): string {
  return join(authDirPath, 'apps.json')
}

/** Drop anything malformed rather than failing: a bad entry must never authorize, and must not lock out the rest. */
export function sanitizeAppTokens(raw: unknown): AppTokenFile {
  const apps: AppToken[] = []
  const list = raw && typeof raw === 'object' && Array.isArray((raw as { apps?: unknown }).apps) ? (raw as { apps: unknown[] }).apps : []
  const seen = new Set<string>()
  for (const a of list) {
    if (!a || typeof a !== 'object') continue
    const r = a as Record<string, unknown>
    if (typeof r.name !== 'string' || !APP_NAME_RE.test(r.name) || seen.has(r.name)) continue
    if (typeof r.tokenHash !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(r.tokenHash)) continue
    const bots = Array.isArray(r.bots) ? r.bots.filter((b): b is string => typeof b === 'string' && BOT_NAME_RE.test(b)) : []
    seen.add(r.name)
    apps.push({ name: r.name, tokenHash: r.tokenHash, bots: [...new Set(bots)], createdAt: typeof r.createdAt === 'number' ? r.createdAt : 0 })
  }
  return { apps }
}

export async function loadAppTokens(authDirPath: string): Promise<AppTokenFile> {
  const text = await readFile(appTokensPath(authDirPath), 'utf8').catch(() => null)
  if (text === null) return { apps: [] }
  try {
    return sanitizeAppTokens(JSON.parse(text))
  } catch {
    return { apps: [] }
  }
}

async function saveAppTokens(authDirPath: string, file: AppTokenFile): Promise<void> {
  await mkdir(authDirPath, { recursive: true, mode: 0o700 })
  const path = appTokensPath(authDirPath)
  await writeFileAtomic(path, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 })
}

/** Validate a bot list for a token. Remote `bot@host` addresses are refused in v1. */
function validateBots(bots: string[]): { ok: true; bots: string[] } | { ok: false; error: string } {
  const out: string[] = []
  for (const raw of bots) {
    const b = raw.trim()
    if (!b) continue
    if (b.includes('@')) return { ok: false, error: `'${b}': remote agents (bot@computer) are not allowed for app tokens` }
    if (!BOT_NAME_RE.test(b)) return { ok: false, error: `'${b}': not a valid agent name (letters, digits, '-' and '_')` }
    if (!out.includes(b)) out.push(b)
  }
  if (out.length === 0) return { ok: false, error: 'at least one agent is required' }
  return { ok: true, bots: out }
}

/** Mint a token. Returns the plaintext ONCE; only its digest is stored. */
export async function createAppToken(
  authDirPath: string,
  name: string,
  bots: string[],
  now = Date.now(),
): Promise<{ ok: true; token: string; app: AppToken } | { ok: false; error: string }> {
  if (!APP_NAME_RE.test(name)) return { ok: false, error: `'${name}': not a valid app name (letters, digits, '-' and '_')` }
  const v = validateBots(bots)
  if (!v.ok) return v
  const file = await loadAppTokens(authDirPath)
  if (file.apps.some(a => a.name === name)) return { ok: false, error: `an app named '${name}' already exists — revoke it first to rotate its token` }
  const token = `${APP_TOKEN_PREFIX}${randomToken(32)}`
  const app: AppToken = { name, tokenHash: await digest(token), bots: v.bots, createdAt: now }
  file.apps.push(app)
  await saveAppTokens(authDirPath, file)
  return { ok: true, token, app }
}

export async function revokeAppToken(authDirPath: string, name: string): Promise<boolean> {
  const file = await loadAppTokens(authDirPath)
  const kept = file.apps.filter(a => a.name !== name)
  if (kept.length === file.apps.length) return false
  await saveAppTokens(authDirPath, { apps: kept })
  return true
}

/** The token from an `Authorization: Bearer <token>` header, or null. */
export function parseBearer(header: string | null | undefined): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(String(header ?? '').trim())
  return m ? m[1]! : null
}

/** The app a presented token belongs to, or null. Every digest is compared, in constant time
 *  and with no early exit, so timing shows nothing. */
export async function verifyAppToken(file: AppTokenFile, token: string | null): Promise<AppToken | null> {
  if (!token || !token.startsWith(APP_TOKEN_PREFIX) || token.length > 200) return null
  const d = await digest(token)
  let found: AppToken | null = null
  for (const a of file.apps) {
    if (timingSafeEqual(d, a.tokenHash) && !found) found = a
  }
  return found
}

/** May this app talk to this bot? Exact name match against its list. */
export function appMayUse(app: AppToken, bot: string): boolean {
  return !bot.includes('@') && app.bots.includes(bot)
}

/** Add one bot to an app's allowlist. The token is untouched. Idempotent: `changed: false`
 *  when already listed. */
export async function addBotToApp(
  authDirPath: string,
  appName: string,
  bot: string,
): Promise<{ ok: true; changed: boolean; app: AppToken } | { ok: false; error: string }> {
  const v = validateBots([bot])
  if (!v.ok) return v
  const b = v.bots[0]!
  const file = await loadAppTokens(authDirPath)
  const app = file.apps.find(a => a.name === appName)
  if (!app) return { ok: false, error: `no app named '${appName}' (create it first: seeyourai app create ${appName} --bots ${b})` }
  if (app.bots.includes(b)) return { ok: true, changed: false, app }
  app.bots = [...app.bots, b]
  await saveAppTokens(authDirPath, file)
  return { ok: true, changed: true, app }
}

/** Take one bot off an app's allowlist, token untouched. With no bots left the token
 *  authorizes nothing (403). */
export async function removeBotFromApp(
  authDirPath: string,
  appName: string,
  bot: string,
): Promise<{ ok: true; changed: boolean; app: AppToken } | { ok: false; error: string }> {
  const file = await loadAppTokens(authDirPath)
  const app = file.apps.find(a => a.name === appName)
  if (!app) return { ok: false, error: `no app named '${appName}'` }
  if (!app.bots.includes(bot)) return { ok: true, changed: false, app }
  app.bots = app.bots.filter(x => x !== bot)
  await saveAppTokens(authDirPath, file)
  return { ok: true, changed: true, app }
}

/** Names of the apps whose allowlist includes this bot. */
export async function appsForBot(authDirPath: string, bot: string): Promise<string[]> {
  const { apps } = await loadAppTokens(authDirPath)
  return apps.filter(a => a.bots.includes(bot)).map(a => a.name)
}
