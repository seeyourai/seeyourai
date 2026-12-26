// Grok plan usage from `grok usage --json`, or the CLI's local ACP billing method when
// the usage subcommand cannot serve it. Both are account lookups. Cached on disk for 60s.

import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { COMPAT_ENV, runProviderCommand, scrubUsageEnv } from '../harness/index.ts'
import { formatProviderLimits, readProviderLimits, shortWindowLabel, type ProviderLimitWindow, type ProviderLimitsOpts, type ProviderLimitsSpec, type ProviderPlanLimits, type ProviderPlanLimitsResult } from './provider-limits.ts'

export type GrokLimitWindow = ProviderLimitWindow
export type GrokPlanLimits = ProviderPlanLimits
export type GrokPlanLimitsResult = ProviderPlanLimitsResult
export type GrokLimitsOpts = ProviderLimitsOpts

const UNAVAILABLE_RE = /can't show your plan's usage here yet|background service can't report usage yet/i
const TEAM_MANAGED_RE = /usage limits are managed by your team/i
const SIGN_IN_RE = /authentication required|not signed in|not authenticated/i
/** `grok usage --json` fails at once here; a cold billing lookup behind it can take over 10 s. */
const GROK_TIMEOUT_MS = 25_000

const BILLING_REQUEST = { jsonrpc: '2.0', id: 1, method: '_x.ai/billing', params: {} }

const USED_PCT_KEYS = [
  'pct',
  'usedPct',
  'used_pct',
  'usedPercent',
  'used_percent',
  'usedPercentage',
  'used_percentage',
  'utilization',
] as const

const REMAINING_PCT_KEYS = [
  'remainingPct',
  'remaining_pct',
  'remainingPercent',
  'remaining_percent',
  'remainingPercentage',
  'remaining_percentage',
  'remaining',
] as const

const RESET_KEYS = [
  'resetsAt',
  'resets_at',
  'resetAt',
  'reset_at',
  'resetTime',
  'reset_time',
  'end',
  'periodEnd',
  'period_end',
] as const

/** Build the child environment for `grok usage --json`, scrubbed of TMUX and Telegram/notify vars. */
export function grokUsageEnv(
  ambient: Record<string, string | undefined> = process.env,
  pathEnv?: string,
): Record<string, string> {
  return scrubUsageEnv(ambient, pathEnv, {
    GROK_DISABLE_AUTOUPDATER: '1',
    GROK_TELEMETRY_ENABLED: 'false',
    DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1',
    GROK_ERROR_REPORTING: 'false',
  })
}

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function firstNum(obj: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const k of keys) {
    const v = obj[k]
    if (typeof v === 'number' && Number.isFinite(v)) return v
    if (typeof v === 'string' && v.trim()) {
      const m = v.trim().match(/^(-?\d+(?:\.\d+)?)%?$/)
      if (m) {
        const n = Number(m[1])
        if (Number.isFinite(n)) return n
      }
    }
  }
  return null
}

function firstStr(obj: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const k of keys) {
    const v = obj[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return null
}

function parseResetAt(obj: Record<string, unknown>): string | null {
  for (const k of RESET_KEYS) {
    const v = obj[k]
    if (typeof v === 'string' && v.trim()) {
      const ms = Date.parse(v.trim())
      if (Number.isFinite(ms)) return new Date(ms).toISOString()
    }
    if (typeof v === 'number' && v > 0) {
      const ms = v < 1e12 ? v * 1000 : v
      const date = new Date(ms)
      if (Number.isFinite(date.getTime())) return date.toISOString()
    }
  }
  return null
}

function clampPct(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n * 10) / 10))
}

function extractWindow(
  obj: Record<string, unknown>,
  fallbackWindow: string,
  fallbackGroup: string,
  fallbackReset: string | null = null,
): GrokLimitWindow | null {
  let pct: number | null = firstNum(obj, USED_PCT_KEYS)
  let remainingPct: number | null = firstNum(obj, REMAINING_PCT_KEYS)

  if (pct === null && remainingPct === null) {
    const used = firstNum(obj, ['used', 'includedUsed', 'totalUsed', 'onDemandUsed', 'spent'])
    const limit = firstNum(obj, ['limit', 'monthlyLimit', 'cap', 'total', 'quota', 'onDemandCap'])
    if (used !== null && limit !== null && limit > 0) {
      pct = (used / limit) * 100
    }
  }

  if (pct === null && remainingPct === null) return null

  const usedClamped = pct !== null ? clampPct(pct) : clampPct(100 - remainingPct!)
  const remClamped = remainingPct !== null ? clampPct(remainingPct) : clampPct(100 - usedClamped)

  const window = firstStr(obj, ['window', 'windowLabel', 'period', 'label', 'name']) ?? fallbackWindow
  const group = firstStr(obj, ['group', 'tier', 'subscription_tier', 'plan', 'model', 'category']) ?? fallbackGroup
  const resetsAt = parseResetAt(obj) ?? fallbackReset

  return {
    group,
    window,
    windowLabel: shortWindowLabel(window),
    pct: usedClamped,
    remainingPct: remClamped,
    resetsAt,
  }
}

const PERIOD_WINDOWS: Record<string, string> = {
  USAGE_PERIOD_TYPE_DAILY: 'Daily',
  USAGE_PERIOD_TYPE_WEEKLY: 'Weekly',
  USAGE_PERIOD_TYPE_MONTHLY: 'Monthly',
}

/**
 * The billing lookup's `creditUsagePercent` is the share of the period's credit USED. The response has
 * no other usage field (the onDemand and prepaid values are separate money balances), so this is the
 * only number. Observed 2026-12-11: an account with a spent week read 100 here while Grok's /usage
 * screen showed "Weekly limit left: 0%". (An earlier reading took it as the share left.) The window
 * comes from `currentPeriod.type`. A period type Grok has
 * not used before gives no window, so the dashboard says "unknown" rather than guess.
 */
function billingWindow(
  config: Record<string, unknown>,
  period: Record<string, unknown> | null,
  group: string,
  resetsAt: string | null,
): GrokLimitWindow | null {
  const used = config.creditUsagePercent
  if (typeof used !== 'number' || !Number.isFinite(used)) return null
  const type = period && typeof period.type === 'string' ? period.type : null
  const window = type ? PERIOD_WINDOWS[type] : 'Plan period'
  if (!window) return null
  const pct = clampPct(used)
  return { group, window, windowLabel: shortWindowLabel(window), pct, remainingPct: clampPct(100 - pct), resetsAt }
}

/**
 * Parse stdout of `grok usage --json`.
 * Tolerates both BillingConfig-like objects (observed in the grok binary) and generic
 * window lists or keyed window objects, with either used% or remaining%.
 */
export function parseGrokUsage(
  rawText: string,
): { ok: true; limits: GrokLimitWindow[] } | { ok: false; error: string; unavailable?: boolean } {
  const trimmed = rawText.trim()
  if (TEAM_MANAGED_RE.test(trimmed)) {
    return { ok: false, error: 'managed by your team', unavailable: true }
  }

  let payload: unknown
  try {
    payload = JSON.parse(trimmed)
  } catch {
    return { ok: false, error: 'invalid JSON from grok usage' }
  }

  const limits: GrokLimitWindow[] = []

  if (Array.isArray(payload)) {
    for (const item of payload) {
      const obj = asObj(item)
      if (!obj) continue
      const w = extractWindow(obj, 'Plan', 'Grok')
      if (w) limits.push(w)
    }
  } else {
    const root = asObj(payload)
    if (!root) return { ok: false, error: 'unexpected JSON from grok usage' }

    if (typeof root.error === 'string' && root.error.trim() && !root.config && !root.limits && !root.windows) {
      if (UNAVAILABLE_RE.test(root.error)) {
        return { ok: false, error: 'not available from Grok yet', unavailable: true }
      }
      return { ok: false, error: `grok usage error: ${root.error.trim()}` }
    }

    const tier = firstStr(root, ['subscription_tier', 'plan', 'tier', 'group']) ?? 'Grok'

    // 1. Array containers: limits / windows / quotas / usage
    for (const key of ['limits', 'windows', 'quotas', 'usage']) {
      const arr = root[key]
      if (!Array.isArray(arr)) continue
      for (const item of arr) {
        const obj = asObj(item)
        if (!obj) continue
        const w = extractWindow(obj, 'Plan', tier)
        if (w) limits.push(w)
      }
    }

    // 2. BillingConfigResponse / BillingConfig shape (from grok binary structs)
    const configObj = asObj(root.config) ?? root
    const periodObj = asObj(configObj.currentPeriod) ?? asObj(root.currentPeriod)
    const periodReset = periodObj ? parseResetAt(periodObj) : null
    if (!limits.length) {
      const billing = 'creditUsagePercent' in configObj
        ? billingWindow(configObj, periodObj, tier, periodReset)
        : extractWindow(configObj, 'Monthly', tier, periodReset)
      if (billing) limits.push(billing)
    }

    // 3. Keyed window objects (e.g. fiveHour, five_hour, sevenDay, seven_day, weekly, daily, monthly, session)
    if (!limits.length) {
      const skip = new Set(['config', 'currentPeriod', 'history', 'billingCycle'])
      for (const [k, v] of Object.entries(root)) {
        if (skip.has(k)) continue
        const obj = asObj(v)
        if (!obj) continue
        const w = extractWindow(obj, k, tier, periodReset)
        if (w) limits.push(w)
      }
    }
  }

  if (!limits.length) {
    return { ok: false, error: 'grok usage returned no limit windows' }
  }
  return { ok: true, limits }
}

/**
 * Ask the shell backend for the billing data used by the TUI. One ACP request, with
 * no session or prompt. Keep the existing Grok login and use an isolated working
 * directory and home for everything else.
 */
async function runGrokBilling(bin: string, env: Record<string, string>, timeoutMs: number): Promise<string> {
  const scratch = await mkdtemp(join(tmpdir(), 'grok-usage-'))
  try {
    const child = Bun.spawn([bin, 'agent', '--no-leader', 'stdio', '--leader-socket', join(scratch, 'leader.sock')], {
      cwd: scratch,
      env: {
        ...env,
        ...Object.fromEntries(COMPAT_ENV.map(key => [key, '0'])),
        GROK_HOME: env.GROK_HOME || join(env.HOME || homedir(), '.grok'),
        HOME: scratch,
        XDG_CONFIG_HOME: scratch,
        GROK_LOGIN_ENV: '0',
      },
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'ignore',
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
    })
    const lines = createInterface({ input: Readable.fromWeb(child.stdout) })
    try {
      // Closing stdin cancels Grok's in-flight lookups.
      try {
        child.stdin.write(JSON.stringify(BILLING_REQUEST) + '\n')
        await child.stdin.flush()
      } catch { /* it ended without reading (a broken pipe): what it printed, if anything, is read below */ }
      for await (const line of lines) {
        let reply
        try { reply = asObj(JSON.parse(line)) } catch { continue }
        if (reply?.jsonrpc !== '2.0' || reply.id !== BILLING_REQUEST.id) continue
        if (reply.result != null) return JSON.stringify(reply.result)
        const message = asObj(reply.error)?.message
        if (typeof message === 'string' && SIGN_IN_RE.test(message)) {
          throw new Error('Grok plan usage unavailable: sign in to Grok Build')
        }
        break
      }
    } finally {
      lines.close()
      child.kill('SIGKILL')
      await child.exited
    }
    throw new Error('Grok plan usage unavailable: billing lookup did not return usage')
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => {})
  }
}

/** Use the documented command first and share its timeout with the ACP fallback. */
export async function runGrokUsage(
  bin: string,
  opts: { timeoutMs?: number; env?: Record<string, string> } = {},
): Promise<string> {
  const env = opts.env ?? grokUsageEnv()
  const timeoutMs = opts.timeoutMs ?? GROK_TIMEOUT_MS
  const started = performance.now()
  try {
    return await runProviderCommand(bin, ['usage', '--json'], { label: 'grok usage', timeoutMs, env })
  } catch (err) {
    if (!(err instanceof Error) || !UNAVAILABLE_RE.test(err.message)) throw err
    const remainingMs = Math.floor(timeoutMs - (performance.now() - started))
    if (remainingMs <= 0) throw err
    return runGrokBilling(bin, env, remainingMs)
  }
}

const GROK_SPEC: ProviderLimitsSpec = {
  binName: 'grok',
  cacheFile: 'grok-limits.json',
  timeoutMs: GROK_TIMEOUT_MS,
  env: grokUsageEnv,
  run: runGrokUsage,
  parse: parseGrokUsage,
  isUnavailable: err => {
    const msg = err instanceof Error ? err.message : String(err)
    if (msg.startsWith('Grok plan usage unavailable:')) return msg
    if (SIGN_IN_RE.test(msg)) return 'Grok plan usage unavailable: sign in to Grok Build'
    return UNAVAILABLE_RE.test(msg) ? 'not available from Grok yet' : null
  },
}

/** Current Grok plan utilization. Never throws and never runs `grok` when not installed. */
export function grokLimits(opts: GrokLimitsOpts = {}): Promise<GrokPlanLimitsResult> {
  return readProviderLimits(GROK_SPEC, opts)
}

/** Format Grok plan limits for terminal output. Returns '' when not installed and uncached. */
export function formatGrokLimits(r: GrokPlanLimitsResult, now = Date.now()): string {
  return formatProviderLimits('Grok plan usage', r, now, { prefixGroup: true })
}
