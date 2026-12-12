// Claude Code keeps one file per user, `mcp-needs-auth-cache.json` in its config dir, shared by
// EVERY Claude session. When an MCP server fails to start it stamps an entry keyed by the server
// name, and for the next ~15 minutes every new session skips that server without trying. One
// failed Telegram start during a restart wave would so deafen every agent for 15 minutes, and a
// relaunch inside the window lands in the same skip. A launch clears the entries for its own
// channels first. Unknown shapes are left alone.

import { readFileSync, realpathSync, renameSync, statSync, writeFileSync, chmodSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { declaredChannels } from './channel-status.ts'

export const AUTH_CACHE_FILE = 'mcp-needs-auth-cache.json'
/** How long Claude Code skips a server after a failure. */
export const AUTH_CACHE_TTL_MS = 15 * 60_000

/** The cache file, in Claude's config dir (CLAUDE_CONFIG_DIR, else ~/.claude). */
export function authCachePath(env: Record<string, string | undefined> = process.env, home: string = homedir()): string {
  return join(env.CLAUDE_CONFIG_DIR?.trim() || join(home, '.claude'), AUTH_CACHE_FILE)
}

/** Does this cache key name the server behind a channel spec (`plugin:telegram@mkt`, `server:telegram`)? */
export function keyMatchesChannel(key: string, spec: string): boolean {
  const plugin = /^plugin:([^@\s]+)@\S+$/.exec(spec)
  if (plugin) return key === plugin[1] || key.startsWith(`plugin:${plugin[1]}:`)
  const server = /^server:([\w.-]+)$/.exec(spec)
  return server ? key === server[1] : false
}

/** When the entry was stamped, in ms, if its value says so (a number, or an object with a time field). */
export function entryTime(value: unknown): number | null {
  const fromNum = (n: number) => (n > 0 && n < 1e11 ? n * 1000 : n)
  const one = (v: unknown): number | null => {
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) return fromNum(v)
    if (typeof v === 'string') { const t = Date.parse(v); return Number.isNaN(t) ? null : t }
    return null
  }
  const direct = one(value)
  if (direct !== null) return direct
  if (value && typeof value === 'object') {
    for (const k of ['timestamp', 'ts', 'time', 'at', 'failedAt']) {
      const t = one((value as Record<string, unknown>)[k])
      if (t !== null) return t
    }
  }
  return null
}

type Parsed = { ok: true; data: Record<string, unknown> } | { ok: false; why: string; missing?: boolean }

function readCache(path: string): Parsed {
  let text: string
  try { text = readFileSync(path, 'utf8') } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? { ok: false, why: 'no cache file', missing: true } : { ok: false, why: 'cache file is unreadable' }
  }
  try {
    const data: unknown = JSON.parse(text)
    if (data && typeof data === 'object' && !Array.isArray(data)) return { ok: true, data: data as Record<string, unknown> }
    return { ok: false, why: 'cache file is not a JSON object' }
  } catch { return { ok: false, why: 'cache file is not valid JSON' } }
}

export interface ClearedFailure { key: string; at: number | null }

/**
 * Remove the entries for these channels from the cache, nothing else. Written to a temp file in the
 * same folder and renamed over it, with the file's mode kept. A missing, unreadable or unexpected
 * file is left alone and logged in one line.
 */
export async function clearChannelFailures(
  linkPath: string,
  specs: readonly string[],
  log: (line: string) => unknown = () => {},
): Promise<ClearedFailure[]> {
  // A symlinked cache file stays a link: write beside the real file and rename over that.
  let path = linkPath
  try { path = realpathSync(linkPath) } catch { /* missing: readCache says so */ }
  const parsed = readCache(path)
  if (!parsed.ok) {
    if (!parsed.missing) await log(`left Claude's start-failure cache alone: ${parsed.why}`)
    return []
  }
  const hits = Object.keys(parsed.data).filter(k => specs.some(s => keyMatchesChannel(k, s)))
  if (!hits.length) return []
  const cleared = hits.map(key => ({ key, at: entryTime(parsed.data[key]) }))
  const rest = Object.fromEntries(Object.entries(parsed.data).filter(([k]) => !hits.includes(k)))
  const tmp = join(dirname(path), `.${AUTH_CACHE_FILE}.${process.pid}.tmp`)
  try {
    writeFileSync(tmp, `${JSON.stringify(rest, null, 2)}\n`, { mode: 0o600 })
    try { chmodSync(tmp, statSync(path).mode & 0o777) } catch { /* keep 0600 */ }
    renameSync(tmp, path)
  } catch (e) {
    try { unlinkSync(tmp) } catch { /* nothing to remove */ }
    await log(`could not clear Claude's start-failure cache: ${e instanceof Error ? e.message : String(e)}`)
    return []
  }
  for (const c of cleared) {
    const name = c.key.split(':').pop() || c.key
    const label = /telegram/i.test(c.key) ? 'Telegram' : name
    await log(`cleared a cached ${label} start failure${c.at ? ` from ${new Date(c.at).toISOString()}` : ''} so this launch tries again`)
  }
  return cleared
}

export interface FreshFailure { key: string; at: number | null; expiresAt: number | null }

/** Entries for these channels that Claude would still skip. Without a time in the entry it counts as fresh. */
export function freshChannelFailures(path: string, specs: readonly string[], now: number): FreshFailure[] {
  const parsed = readCache(path)
  if (!parsed.ok) return []
  const out: FreshFailure[] = []
  for (const [key, value] of Object.entries(parsed.data)) {
    if (!specs.some(s => keyMatchesChannel(key, s))) continue
    const at = entryTime(value)
    const expiresAt = at === null ? null : at + AUTH_CACHE_TTL_MS
    if (expiresAt !== null && expiresAt <= now) continue
    out.push({ key, at, expiresAt })
  }
  return out
}

/** One plain line per fresh failure for `agent status`; empty when none. An entry with no readable time gets one "time unknown" line. */
export function describeFreshFailures(botCmd: string, now: number, path: string = authCachePath()): string[] {
  const specs = declaredChannels(botCmd).map(c => c.spec)
  const fails = freshChannelFailures(path, specs, now)
  const lines = fails.filter(f => f.expiresAt !== null).map(f => {
    const t = new Date(f.expiresAt!)
    const hhmm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`
    return `  ⚠ Claude cached a failed start of ${f.key} and skips it on new launches until about ${hhmm}. The next launch by seeyourai clears it.`
  })
  if (fails.some(f => f.expiresAt === null)) lines.push('  ⚠ Claude has a cached failure for a channel here, time unknown. The next launch by seeyourai clears it.')
  return lines
}
