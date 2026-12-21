// How much of the operator's Antigravity (Google) plan is left, from `agy -p /usage --output-format json`.
// Running `/usage` with `-p` makes no model turn and spends no tokens. `agy` reports "% remaining";
// we convert to "% used" (0–100) so the meter matches Claude's.
//
// Never runs `agy` when it is not installed (findHarnessBin). Cached on disk for 60s; on a failed
// read, stale cache is served with its age, or "couldn't read" without failing `seeyourai limits`.

import { formatProviderLimits, readProviderLimits, shortWindowLabel, type ProviderLimitWindow, type ProviderLimitsOpts, type ProviderLimitsSpec, type ProviderPlanLimits, type ProviderPlanLimitsResult } from './provider-limits.ts'
import { DEFAULT_LIMITS_TIMEOUT_MS, runProviderCommand, scrubUsageEnv } from '../harness/index.ts'

export type AgyLimitWindow = ProviderLimitWindow
export type AgyPlanLimits = ProviderPlanLimits
export type AgyPlanLimitsResult = ProviderPlanLimitsResult
export type AgyLimitsOpts = ProviderLimitsOpts

/** Build the child environment for `agy -p /usage`, scrubbed of TMUX and Telegram/notify vars. */
export function agyUsageEnv(
  ambient: Record<string, string | undefined> = process.env,
  pathEnv?: string,
): Record<string, string> {
  return scrubUsageEnv(ambient, pathEnv, { AGY_CLI_DISABLE_AUTO_UPDATE: '1' })
}

/** Parse stdout of `agy -p /usage --output-format json`. Tolerates unknown groups/windows and malformed lines. */
export function parseAgyUsage(rawText: string): { ok: true; limits: AgyLimitWindow[] } | { ok: false; error: string } {
  let payload: unknown
  try {
    payload = JSON.parse(rawText)
  } catch {
    return { ok: false, error: 'invalid JSON from agy /usage' }
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, error: 'unexpected JSON from agy /usage' }
  }
  const obj = payload as Record<string, unknown>
  if (obj.status !== 'SUCCESS') {
    const status = typeof obj.status === 'string' && obj.status ? obj.status : 'unknown'
    const msg = typeof obj.error === 'string' && obj.error ? `: ${obj.error}` : ''
    return { ok: false, error: `agy /usage status ${status}${msg}` }
  }
  if (typeof obj.response !== 'string') {
    return { ok: false, error: 'agy /usage response was not text' }
  }

  const limits: AgyLimitWindow[] = []
  for (const line of obj.response.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const parts = trimmed.split('\t')
    if (parts.length < 3) continue
    const group = parts[0]!.trim()
    const window = parts[1]!.trim()
    const pctMatch = parts[2]!.trim().match(/^(-?\d+(?:\.\d+)?)%?$/)
    if (!group || !window || !pctMatch) continue
    const remainingRaw = Number(pctMatch[1])
    if (!Number.isFinite(remainingRaw)) continue
    const remainingPct = Math.max(0, Math.min(100, remainingRaw))
    const pct = Math.round((100 - remainingPct) * 10) / 10
    const resetRaw = (parts[3] ?? '').trim()
    const resetsAt = resetRaw && Number.isFinite(Date.parse(resetRaw)) ? resetRaw : null
    limits.push({
      group,
      window,
      windowLabel: shortWindowLabel(window),
      pct,
      remainingPct,
      resetsAt,
    })
  }
  if (!limits.length) {
    return { ok: false, error: 'agy /usage returned no limit windows' }
  }
  return { ok: true, limits }
}

/** Run `agy -p /usage --output-format json` with a hard timeout and clean process teardown. */
export async function runAgyUsage(
  bin: string,
  opts: { timeoutMs?: number; env?: Record<string, string> } = {},
): Promise<string> {
  return runProviderCommand(bin, ['-p', '/usage', '--output-format', 'json'], {
    label: 'agy /usage',
    timeoutMs: opts.timeoutMs ?? DEFAULT_LIMITS_TIMEOUT_MS,
    env: opts.env ?? agyUsageEnv(),
  })
}

const AGY_SPEC: ProviderLimitsSpec = {
  binName: 'agy',
  cacheFile: 'agy-limits.json',
  env: agyUsageEnv,
  run: runAgyUsage,
  parse: parseAgyUsage,
}

/** Current Antigravity plan utilization. Never throws and never runs `agy` when not installed. */
export function agyLimits(opts: AgyLimitsOpts = {}): Promise<AgyPlanLimitsResult> {
  return readProviderLimits(AGY_SPEC, opts)
}

/** Format Antigravity plan limits for terminal output. Returns '' when not installed and uncached. */
export function formatAgyLimits(r: AgyPlanLimitsResult, now = Date.now()): string {
  return formatProviderLimits('Antigravity plan usage', r, now)
}
