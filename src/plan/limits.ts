// How much of the operator's Claude plan is left: the 5-hour, 7-day and per-model weekly
// windows, so a bot can look before it spends.
//
// From `GET https://api.anthropic.com/api/oauth/usage` with Claude Code's own OAuth token,
// the source of its `/usage` screen. It costs nothing; reading the rate-limit headers of a
// /v1/messages call spends a request and shows no per-model window.
//
// The token is READ ONLY. We never refresh it: that rotates a pair every Claude Code process
// here shares, and a race can log the whole fleet out. Expired: reported, cache served.
//
// The result is cached on disk with a short TTL for every caller. On a failed fetch the cache
// is served STALE, with its age.

import { SIGN_IN_LINE } from '../ai-setup/view.ts'
import { readFileSync, mkdirSync } from 'node:fs'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { homedir, platform } from 'node:os'
import { join, dirname } from 'node:path'
import { expandTilde } from '../lib/core/paths.ts'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'

const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'
const FETCH_TIMEOUT_MS = 8000
const DEFAULT_TTL_MS = 60_000
const PROFILE_URL = 'https://api.anthropic.com/api/oauth/profile'
const PROFILE_TTL_MS = 10 * 60_000

export interface LimitWindow {
  /** Percent of the window consumed, 0–100. */
  pct: number
  /** ISO timestamp the window rolls over, or null if the API didn't say. */
  resetsAt: string | null
}

export interface ScopedLimit {
  /** e.g. `session`, `weekly_all`, `weekly_scoped`. */
  kind: string
  /** e.g. `session`, `weekly` — the window this limit belongs to. */
  group: string
  pct: number
  /** The API's own read: `normal` | `warning` | … — trust it over a threshold of ours. */
  severity: string
  resetsAt: string | null
  /** For `weekly_scoped`, which model the cap applies to (e.g. `Fable`); null when unscoped. */
  model: string | null
  /** Whether this limit is the one currently biting. */
  active: boolean
}

export interface PlanLimits {
  fiveHour: LimitWindow
  sevenDay: LimitWindow
  /** Every window the API reported, including the per-model weekly ones. */
  limits: ScopedLimit[]
  /** The window closest to its cap — the one worth deciding on. */
  tightest: ScopedLimit | null
  extraUsage: { enabled: boolean; pct: number; usedCredits: number; monthlyLimit: number } | null
  /** Plan name for people: the live name when the profile answered, else the sign-in's tier. */
  plan: string | null
  /** Where `plan` came from: `live` (the profile endpoint) or `sign-in` (saved at last login). */
  planSource?: 'live' | 'sign-in' | null
  /** When these numbers were fetched from the API (ISO). */
  fetchedAt: string
  /** Seconds since `fetchedAt`. 0-ish on a live read; large when serving stale cache. */
  ageSeconds: number
  source: 'live' | 'cache'
  /** True when the live fetch failed and this is last-known-good. */
  stale: boolean
  /** Why the live fetch failed, when `stale`. */
  error?: string
}

export interface PlanLimitsFailure {
  ok: false
  error: string
  /** No Claude sign-in on this machine at all; `error` then says how to sign in. */
  signedOut?: true
}

export type PlanLimitsResult = ({ ok: true } & PlanLimits) | PlanLimitsFailure

interface Credentials {
  accessToken: string
  expiresAt?: number
  subscriptionType?: string
}

/** What reading the sign-in found: a token, or why not (`signedOut` = there is none). */
export type CredentialsRead = Credentials | { error: string; signedOut?: true }

const NOT_SIGNED_IN = `Not signed in to Claude: ${SIGN_IN_LINE}.`

function cachePath(home?: string): string {
  const base = expandTilde(home || process.env.SEEYOURAI_HOME || defaultHarnessHome())
  return join(base, 'cache', 'plan-limits.json')
}

/** Claude Code's OAuth token, read only. An env token wins: a headless host may have no
 *  keychain and no credentials file. */
export async function readCredentials(o: { env?: Record<string, string | undefined>; home?: string; mac?: boolean } = {}): Promise<CredentialsRead> {
  const envToken = (o.env ?? process.env).CLAUDE_CODE_OAUTH_TOKEN
  if (envToken) return { accessToken: envToken }

  // `security` exits 44 when there is no such item; anything else (a locked keychain over SSH)
  // means there may be a sign-in we cannot read.
  let keychainLocked = false
  if (o.mac ?? platform() === 'darwin') {
    try {
      const proc = Bun.spawn(
        ['security', 'find-generic-password', '-s', 'Claude Code-credentials', '-w'],
        { stdout: 'pipe', stderr: 'pipe' },
      )
      const out = await new Response(proc.stdout).text()
      const code = await proc.exited
      if (code === 0 && out.trim()) return parseCredentials(out)
      keychainLocked = code !== 0 && code !== 44
      // Fall through to the file: a Mac can still have a file-based store if
      // the user logged in with CLAUDE_CODE_OAUTH_TOKEN or moved off keychain.
    } catch {
      /* fall through */
    }
  }

  const file = join(o.home ?? homedir(), '.claude', '.credentials.json')
  try {
    return parseCredentials(readFileSync(file, 'utf8'))
  } catch (err) {
    // No keychain item and no file: this machine was never signed in (or was signed out).
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return keychainLocked
        ? { error: "Claude's sign-in in the keychain could not be read (is the keychain locked? Over SSH it usually is)" }
        : { error: NOT_SIGNED_IN, signedOut: true }
    }
    return { error: `Claude credentials at ${file} unreadable (${err instanceof Error ? err.message : String(err)})` }
  }
}

function parseCredentials(raw: string): Credentials | { error: string } {
  try {
    const o = JSON.parse(raw)?.claudeAiOauth
    if (!o?.accessToken) return { error: 'credentials store has no claudeAiOauth.accessToken' }
    return { accessToken: o.accessToken, expiresAt: o.expiresAt, subscriptionType: o.subscriptionType }
  } catch {
    return { error: 'credentials store is not valid JSON' }
  }
}

/** Unknown or absent windows become 0, never a throw: the payload has many nullable buckets. */
export function normalizeUsage(raw: any, plan: string | null): PlanLimits {
  const win = (b: any): LimitWindow => ({
    pct: typeof b?.utilization === 'number' ? b.utilization : 0,
    resetsAt: typeof b?.resets_at === 'string' ? b.resets_at : null,
  })

  const limits: ScopedLimit[] = Array.isArray(raw?.limits)
    ? raw.limits.map((l: any) => ({
        kind: String(l?.kind ?? 'unknown'),
        group: String(l?.group ?? 'unknown'),
        pct: typeof l?.percent === 'number' ? l.percent : 0,
        severity: String(l?.severity ?? 'unknown'),
        resetsAt: typeof l?.resets_at === 'string' ? l.resets_at : null,
        model: typeof l?.scope?.model?.display_name === 'string' ? l.scope.model.display_name : null,
        active: Boolean(l?.is_active),
      }))
    : []

  const eu = raw?.extra_usage
  const now = new Date().toISOString()

  return {
    fiveHour: win(raw?.five_hour),
    sevenDay: win(raw?.seven_day),
    limits,
    tightest: limits.length ? limits.reduce((a, b) => (b.pct > a.pct ? b : a)) : null,
    extraUsage: eu
      ? {
          enabled: Boolean(eu.is_enabled),
          pct: typeof eu.utilization === 'number' ? eu.utilization : 0,
          usedCredits: typeof eu.used_credits === 'number' ? eu.used_credits : 0,
          monthlyLimit: typeof eu.monthly_limit === 'number' ? eu.monthly_limit : 0,
        }
      : null,
    plan,
    fetchedAt: now,
    ageSeconds: 0,
    source: 'live',
    stale: false,
  }
}

const TIER_NAMES: Record<string, string> = {
  free: 'Free', pro: 'Pro', max: 'Max', team: 'Team', enterprise: 'Enterprise', ultra: 'Ultra',
  max_5x: 'Max 5x', max_20x: 'Max 20x',
}

/** A plan name people know from a tier or type string; unknown values come back as-is. */
export function planLabel(raw: string | null | undefined): string | null {
  if (!raw) return null
  const key = raw.toLowerCase().replace(/^default_/, '').replace(/^claude_/, '')
  return TIER_NAMES[key] ?? raw
}

/** The plan out of a `GET /api/oauth/profile` body. Reads ONLY the organization's plan fields:
 *  never the account (email, name, ids). The display name wins; then the rate-limit tier
 *  (tells Max 5x from 20x); then the organization type. */
export function planFromProfile(raw: any): string | null {
  const org = raw?.organization
  if (!org || typeof org !== 'object') return null
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  return str(org.plan_display_name) ?? planLabel(str(org.rate_limit_tier)) ?? planLabel(str(org.organization_type))
}

function profileCachePath(home?: string): string {
  return join(dirname(cachePath(home)), 'plan-name.json')
}

/** The live plan name, cached ~10 minutes. Null on any failure: the caller falls back quietly. */
async function livePlan(token: string, home?: string): Promise<string | null> {
  const file = profileCachePath(home)
  try {
    const c = JSON.parse(readFileSync(file, 'utf8'))
    if (typeof c?.plan === 'string' && Date.now() - c.at < PROFILE_TTL_MS && Date.now() >= c.at) return c.plan
  } catch { /* no cache */ }
  try {
    const res = await fetch(PROFILE_URL, {
      headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20', 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    if (!res.ok) return null
    const plan = planFromProfile(await res.json())
    if (!plan) return null
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileAtomicSync(file, JSON.stringify({ plan, at: Date.now() }))
    } catch { /* a slower next call */ }
    return plan
  } catch {
    return null
  }
}

function readCache(home?: string): PlanLimits | null {
  try {
    const cached = JSON.parse(readFileSync(cachePath(home), 'utf8')) as PlanLimits
    if (!cached?.fetchedAt) return null
    return cached
  } catch {
    return null
  }
}

/** The plan name from the last read of the usage, off disk with no network: null = none saved.
 *  Evidence only that this machine was signed in to a subscription, never a secret. */
export function cachedPlan(home?: string): string | null {
  const plan = readCache(home)?.plan
  return typeof plan === 'string' && plan ? plan : null
}

function writeCache(data: PlanLimits, home?: string): void {
  const file = cachePath(home)
  try {
    mkdirSync(dirname(file), { recursive: true })
    // The daemon and a CLI invocation can land here at the same moment.
    writeFileAtomicSync(file, JSON.stringify(data, null, 2))
  } catch {
    // A cache we can't write is a slower next call, not a failure.
  }
}

function aged(cached: PlanLimits, error?: string): PlanLimits {
  const age = Math.max(0, Math.round((Date.now() - Date.parse(cached.fetchedAt)) / 1000))
  return { ...cached, ageSeconds: age, source: 'cache', stale: Boolean(error), ...(error ? { error } : {}) }
}

export interface PlanLimitsOpts {
  /** Serve cache younger than this without hitting the network. Default 60s. */
  ttlMs?: number
  /** Ignore the cache and force a live read. */
  fresh?: boolean
  /** Answer from cache or not at all. For the per-turn context hook, which must never wait on
   *  the network. */
  cacheOnly?: boolean
  /** Override SEEYOURAI_HOME (tests). */
  home?: string
  /** Read the sign-in (tests). Default: Claude Code's own store. */
  credentials?: () => Promise<CredentialsRead>
}

/** Current plan utilization. Never throws: every failure comes back as
 *  `{ok:false,error}` or as stale cache with `stale:true` and the reason. */
export async function planLimits(opts: PlanLimitsOpts = {}): Promise<PlanLimitsResult> {
  const ttl = opts.ttlMs ?? DEFAULT_TTL_MS
  const cached = readCache(opts.home)

  if (!opts.fresh && cached) {
    const ageMs = Date.now() - Date.parse(cached.fetchedAt)
    if (ageMs >= 0 && ageMs < ttl) return { ok: true, ...aged(cached) }
  }

  const fail = (error: string, signedOut?: true): PlanLimitsResult =>
    cached ? { ok: true, ...aged(cached, error) } : { ok: false, error, ...(signedOut ? { signedOut } : {}) }

  // Cache-only callers stop here: stale-but-instant, or an honest miss.
  if (opts.cacheOnly) return fail('cache-only read and the cache is empty')

  const creds = await (opts.credentials ?? (() => readCredentials()))()
  if ('error' in creds) return fail(creds.error, creds.signedOut)
  if (creds.expiresAt && creds.expiresAt < Date.now()) {
    // Deliberately not refreshed — see the header. A host that runs bots keeps
    // this fresh on its own; if it's expired here, something bigger is wrong.
    return fail('Claude OAuth token is expired (harness does not refresh it — run any claude session to renew)')
  }

  try {
    const res = await fetch(USAGE_URL, {
      headers: {
        Authorization: `Bearer ${creds.accessToken}`,
        'anthropic-beta': 'oauth-2025-04-20',
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
    if (!res.ok) return fail(`GET /api/oauth/usage → HTTP ${res.status}`)
    const data = normalizeUsage(await res.json(), planLabel(creds.subscriptionType))
    data.planSource = data.plan ? 'sign-in' : null
    const live = await livePlan(creds.accessToken, opts.home)
    if (live) { data.plan = live; data.planSource = 'live' }
    writeCache(data, opts.home)
    return { ok: true, ...data }
  } catch (err) {
    return fail(`GET /api/oauth/usage failed: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** The last reset among exhausted windows that could have caused the failed turn. */
export function exhaustedPlanReset(plan: PlanLimitsResult, failedAt: string): string | null {
  if (!plan.ok) return null
  const windows = [plan.fiveHour, plan.sevenDay, ...(plan.limits ?? []).filter(l => !l.model || l.active)]
  let reset = Date.parse(failedAt)
  let found: string | null = null
  for (const w of windows) {
    const ms = Date.parse(w.resetsAt ?? '')
    if (w.pct >= 100 && ms > reset) {
      reset = ms
      found = w.resetsAt
    }
  }
  return found
}

export function untilReset(iso: string | null, now = Date.now()): string {
  if (!iso) return ''
  const ms = Date.parse(iso) - now
  if (!Number.isFinite(ms)) return ''
  if (ms <= 0) return ' (resetting)'
  const h = Math.floor(ms / 3_600_000)
  const m = Math.round((ms % 3_600_000) / 60_000)
  return h > 0 ? ` (resets in ${h}h${m ? ` ${m}m` : ''})` : ` (resets in ${m}m)`
}

export function bar(pct: number): string {
  const filled = Math.max(0, Math.min(10, Math.round(pct / 10)))
  return '█'.repeat(filled) + '·'.repeat(10 - filled)
}

export function formatPlanLimits(r: PlanLimitsResult): string {
  if (!r.ok) return r.signedOut ? r.error : `plan limits unavailable: ${r.error}`

  const lines: string[] = []
  lines.push(`Claude plan usage${r.plan ? ` (${r.plan}${r.planSource === 'sign-in' ? ', as of last sign-in; sign in again to refresh' : ''})` : ''}`)
  lines.push(`  5-hour   ${bar(r.fiveHour.pct)} ${r.fiveHour.pct.toFixed(0).padStart(3)}%${untilReset(r.fiveHour.resetsAt)}`)
  lines.push(`  7-day    ${bar(r.sevenDay.pct)} ${r.sevenDay.pct.toFixed(0).padStart(3)}%${untilReset(r.sevenDay.resetsAt)}`)

  for (const l of r.limits) {
    if (!l.model) continue // the unscoped ones are already the two lines above
    const label = `7d ${l.model}`.padEnd(8)
    lines.push(`  ${label} ${bar(l.pct)} ${l.pct.toFixed(0).padStart(3)}%${l.severity !== 'normal' ? `  ${l.severity}` : ''}`)
  }

  if (r.extraUsage) {
    lines.push(
      `  extra    ${r.extraUsage.enabled ? 'on' : 'off'}` +
        (r.extraUsage.enabled ? ` — $${r.extraUsage.usedCredits.toFixed(2)} of $${r.extraUsage.monthlyLimit}` : ''),
    )
  }

  if (r.stale) lines.push(`  ⚠ stale (${r.ageSeconds}s old): ${r.error}`)
  else if (r.source === 'cache') lines.push(`  cached ${r.ageSeconds}s ago`)

  return lines.join('\n')
}
