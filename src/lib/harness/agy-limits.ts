// How much of the operator's Antigravity (Google) plan is left, from `agy -p /usage --output-format json`.
// Running `/usage` with `-p` makes no model turn and spends no tokens. `agy` reports "% remaining";
// we convert to "% used" (0–100) so the meter matches Claude's.
//
// Never runs `agy` when it is not installed (findHarnessBin). Cached on disk for 60s; on a failed
// read, stale cache is served with its age, or "couldn't read" without failing `seeyourai limits`.

import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { bar, untilReset } from '../claude/plan-limits.ts'
import { writeFileAtomicSync } from '../core/atomic-write.ts'
import { defaultHarnessHome } from '../core/harness-home.ts'
import { expandTilde } from '../core/paths.ts'
import { findHarnessBin } from '../jobs/job-command.ts'

const DEFAULT_TTL_MS = 60_000
const AGY_USAGE_TIMEOUT_MS = 10_000

const SCRUB_ENV_KEYS = [
  'TMUX',
  'TMUX_PANE',
  'TMUX_TMPDIR',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_CHAT_ID',
  'TELEGRAM_STATE_DIR',
  'NOTIFY_CMD',
] as const

export interface AgyLimitWindow {
  /** Model group as reported by agy, e.g. `Gemini Models`, `Claude and GPT models`. */
  group: string
  /** Window name as reported by agy, e.g. `Weekly Limit Remaining`. */
  window: string
  /** Short window label for display, e.g. `5-hour`, `7-day`. */
  windowLabel: string
  /** Percent of the window used, 0–100 (converted from agy's remaining %). */
  pct: number
  /** Percent of the window remaining as reported by agy, 0–100. */
  remainingPct: number
  /** ISO timestamp when the window resets, or null if absent/unparseable. */
  resetsAt: string | null
}

export interface AgyPlanLimits {
  limits: AgyLimitWindow[]
  fetchedAt: string
  ageSeconds: number
  source: 'live' | 'cache'
  stale: boolean
  error?: string
}

export type AgyPlanLimitsResult =
  | ({ ok: true; installed: true } & AgyPlanLimits)
  | { ok: false; installed: boolean; error: string }

function cachePath(home?: string): string {
  const base = expandTilde(home || process.env.SEEYOURAI_HOME || defaultHarnessHome())
  return join(base, 'cache', 'agy-limits.json')
}

function shortWindowLabel(window: string): string {
  if (/five[\s-]*hour|5[\s-]*h/i.test(window)) return '5-hour'
  if (/weekly|7[\s-]*d/i.test(window)) return '7-day'
  return window.replace(/\s*(limit\s*)?remaining\s*$/i, '').trim() || window
}

/** Build the child environment for `agy -p /usage`, scrubbed of TMUX and Telegram/notify vars. */
export function agyUsageEnv(
  ambient: Record<string, string | undefined> = process.env,
  pathEnv?: string,
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(ambient)) {
    if (v !== undefined) env[k] = v
  }
  for (const k of SCRUB_ENV_KEYS) delete env[k]
  if (pathEnv !== undefined) env.PATH = pathEnv
  env.AGY_CLI_DISABLE_AUTO_UPDATE = '1'
  return env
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
  const timeoutMs = opts.timeoutMs ?? AGY_USAGE_TIMEOUT_MS
  const child = Bun.spawn([bin, '-p', '/usage', '--output-format', 'json'], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    env: opts.env ?? agyUsageEnv(),
  })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    try { child.kill() } catch {}
  }, timeoutMs)
  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    if (timedOut) throw new Error(`agy /usage timed out after ${timeoutMs}ms`)
    if (code !== 0) {
      const detail = stderr.trim() || stdout.trim()
      throw new Error(`agy /usage exited ${code}${detail ? `: ${detail.slice(0, 200)}` : ''}`)
    }
    return stdout
  } finally {
    clearTimeout(timer)
  }
}

function readCache(home?: string): AgyPlanLimits | null {
  try {
    const cached = JSON.parse(readFileSync(cachePath(home), 'utf8')) as AgyPlanLimits
    if (!cached?.fetchedAt || !Array.isArray(cached.limits)) return null
    return cached
  } catch {
    return null
  }
}

function writeCache(data: AgyPlanLimits, home?: string): void {
  const file = cachePath(home)
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileAtomicSync(file, JSON.stringify(data, null, 2))
  } catch {
    // Non-fatal: next call will just run agy again.
  }
}

function aged(cached: AgyPlanLimits, nowMs: number, error?: string): AgyPlanLimits {
  const ageSeconds = Math.max(0, Math.round((nowMs - Date.parse(cached.fetchedAt)) / 1000))
  return { ...cached, ageSeconds, source: 'cache', stale: Boolean(error), ...(error ? { error } : {}) }
}

export interface AgyLimitsOpts {
  /** Serve cache younger than this without running agy. Default 60s. */
  ttlMs?: number
  /** Ignore cache and force a live read. */
  fresh?: boolean
  /** Answer from cache only; never spawn agy. */
  cacheOnly?: boolean
  /** Override SEEYOURAI_HOME (tests). */
  home?: string
  /** Override clock (tests). */
  now?: () => number
  /** Override PATH for install detection and child env (tests). */
  pathEnv?: string
  /** Override user home for ~/.local/bin lookup (tests). */
  userHome?: string
  /** Override ambient env for child process (tests). */
  env?: Record<string, string | undefined>
  /** Override detected agy binary path (tests). */
  bin?: string | null
  /** Override command timeout in ms (tests). */
  timeoutMs?: number
  /** Override command runner (tests). */
  run?: (bin: string) => Promise<string>
}

/** Current Antigravity plan utilization. Never throws and never runs `agy` when not installed. */
export async function agyLimits(opts: AgyLimitsOpts = {}): Promise<AgyPlanLimitsResult> {
  const now = opts.now ?? Date.now
  const ttl = opts.ttlMs ?? DEFAULT_TTL_MS
  const cached = readCache(opts.home)
  const nowMs = now()

  if (!opts.fresh && cached) {
    const ageMs = nowMs - Date.parse(cached.fetchedAt)
    if (ageMs >= 0 && ageMs < ttl) return { ok: true, installed: true, ...aged(cached, nowMs) }
  }

  const fail = (error: string, installed: boolean): AgyPlanLimitsResult =>
    cached ? { ok: true, installed: true, ...aged(cached, nowMs, error) } : { ok: false, installed, error }

  const bin = opts.bin !== undefined ? opts.bin : findHarnessBin('agy', opts.pathEnv, opts.userHome)
  const installed = Boolean(bin)

  if (opts.cacheOnly) {
    return fail(installed ? 'cache-only read and the cache is empty' : 'agy is not installed', installed)
  }
  if (!bin) {
    return fail('agy is not installed', false)
  }

  try {
    const stdout = await (
      opts.run ?? (b => runAgyUsage(b, { timeoutMs: opts.timeoutMs, env: agyUsageEnv(opts.env, opts.pathEnv) }))
    )(bin)
    const parsed = parseAgyUsage(stdout)
    if (!parsed.ok) return fail(`couldn't read (${parsed.error})`, true)
    const data: AgyPlanLimits = {
      limits: parsed.limits,
      fetchedAt: new Date(now()).toISOString(),
      ageSeconds: 0,
      source: 'live',
      stale: false,
    }
    writeCache(data, opts.home)
    return { ok: true, installed: true, ...data }
  } catch (err) {
    return fail(`couldn't read (${err instanceof Error ? err.message : String(err)})`, true)
  }
}

/** Format Antigravity plan limits for terminal output. Returns '' when not installed and uncached. */
export function formatAgyLimits(r: AgyPlanLimitsResult, now = Date.now()): string {
  if (!r.ok) {
    if (!r.installed) return ''
    return `Antigravity plan usage\n  ${r.error.startsWith("couldn't read") ? r.error : `couldn't read (${r.error})`}`
  }

  const rows = r.limits.map(l => ({
    label: `${l.group} · ${l.windowLabel}`,
    pct: l.pct,
    resetsAt: l.resetsAt,
  }))
  const width = Math.max(14, ...rows.map(x => x.label.length))
  const lines = ['Antigravity plan usage']
  for (const row of rows) {
    lines.push(`  ${row.label.padEnd(width)}  ${bar(row.pct)} ${row.pct.toFixed(0).padStart(3)}%${untilReset(row.resetsAt, now)}`)
  }
  if (r.stale) lines.push(`  ⚠ stale (${r.ageSeconds}s old): ${r.error}`)
  else if (r.source === 'cache') lines.push(`  cached ${r.ageSeconds}s ago`)
  return lines.join('\n')
}
