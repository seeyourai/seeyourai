// How much of the operator's Grok plan is left, from `grok usage --json`.
//
// In grok 1.0.106, `grok usage --json` exits non-zero outside its background service with:
//   Error: `grok usage` can't show your plan's usage here yet. Run /usage inside grok instead.
// We surface that as "not available from Grok yet" (not an error); other failures become
// "couldn't read". When `grok usage --json` succeeds, we parse its JSON tolerantly (billing
// config fields observed in the grok binary, or generic window/limit shapes).
//
// Never runs `grok` when it is not installed (findHarnessBin). Cached on disk for 60s.

import {
  DEFAULT_LIMITS_TIMEOUT_MS,
  formatProviderLimits,
  readProviderLimits,
  runProviderCommand,
  scrubUsageEnv,
  shortWindowLabel,
  type ProviderLimitWindow,
  type ProviderLimitsOpts,
  type ProviderLimitsSpec,
  type ProviderPlanLimits,
  type ProviderPlanLimitsResult,
} from './provider-limits.ts'

export type GrokLimitWindow = ProviderLimitWindow
export type GrokPlanLimits = ProviderPlanLimits
export type GrokPlanLimitsResult = ProviderPlanLimitsResult
export type GrokLimitsOpts = ProviderLimitsOpts

const UNAVAILABLE_RE = /can't show your plan's usage here yet|background service can't report usage yet/i
const TEAM_MANAGED_RE = /usage limits are managed by your team/i

const USED_PCT_KEYS = [
  'pct',
  'usedPct',
  'used_pct',
  'usedPercent',
  'used_percent',
  'usedPercentage',
  'used_percentage',
  'utilization',
  'creditUsagePercent',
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
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
      const ms = v < 1e12 ? v * 1000 : v
      return new Date(ms).toISOString()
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
      const billing = extractWindow(configObj, 'Monthly', tier, periodReset)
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

/** Run `grok usage --json` with a 10s hard timeout and clean process teardown. */
export async function runGrokUsage(
  bin: string,
  opts: { timeoutMs?: number; env?: Record<string, string> } = {},
): Promise<string> {
  return runProviderCommand(bin, ['usage', '--json'], {
    label: 'grok usage',
    timeoutMs: opts.timeoutMs ?? DEFAULT_LIMITS_TIMEOUT_MS,
    env: opts.env ?? grokUsageEnv(),
  })
}

const GROK_SPEC: ProviderLimitsSpec = {
  binName: 'grok',
  cacheFile: 'grok-limits.json',
  env: grokUsageEnv,
  run: runGrokUsage,
  parse: parseGrokUsage,
  isUnavailable: err => {
    const msg = err instanceof Error ? err.message : String(err)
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
