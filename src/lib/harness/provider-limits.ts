// Shared provider plan-limit types, scrubbed env, disk cache, and text formatting for
// non-Claude harnesses (Antigravity, Grok Build, Codex). Keeps the "couldn't read" / stale-cache /
// not-installed contract identical across harnesses without duplicating it.

import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { bar, untilReset } from '../claude/plan-limits.ts'
import { writeFileAtomicSync } from '../core/atomic-write.ts'
import { defaultHarnessHome } from '../core/harness-home.ts'
import { expandTilde } from '../core/paths.ts'
import { findHarnessBin } from '../jobs/job-command.ts'

export const DEFAULT_LIMITS_TTL_MS = 60_000
export const DEFAULT_LIMITS_TIMEOUT_MS = 10_000

const SCRUB_ENV_KEYS = [
  'TMUX',
  'TMUX_PANE',
  'TMUX_TMPDIR',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_CHAT_ID',
  'TELEGRAM_STATE_DIR',
  'NOTIFY_CMD',
] as const

export interface ProviderLimitWindow {
  /** Model group or tier as reported by the tool, e.g. `Gemini Models`, `SuperGrok`, `Grok`. */
  group: string
  /** Window name as reported by the tool, e.g. `Weekly Limit Remaining`, `Monthly`. */
  window: string
  /** Short window label for display, e.g. `5-hour`, `7-day`, `Monthly`. */
  windowLabel: string
  /** Percent of the window used, 0–100. */
  pct: number
  /** Percent of the window remaining, 0–100. */
  remainingPct: number
  /** ISO timestamp when the window resets, or null if absent/unparseable. */
  resetsAt: string | null
}

export interface ProviderPlanLimits {
  limits: ProviderLimitWindow[]
  fetchedAt: string
  ageSeconds: number
  source: 'live' | 'cache'
  stale: boolean
  error?: string
}

export type ProviderPlanLimitsResult =
  | ({ ok: true; installed: true } & ProviderPlanLimits)
  | { ok: false; installed: boolean; error: string; unavailable?: boolean }

export interface ProviderLimitsOpts {
  /** Serve cache younger than this without running the tool. Default 60s. */
  ttlMs?: number
  /** Ignore cache and force a live read. */
  fresh?: boolean
  /** Answer from cache only; never spawn the tool. */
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
  /** Override detected binary path (tests). */
  bin?: string | null
  /** Override command timeout in ms (tests). */
  timeoutMs?: number
  /** Override command runner (tests). */
  run?: (bin: string) => Promise<string>
}

export interface ProviderLimitsSpec {
  binName: string
  cacheFile: string
  timeoutMs?: number
  env: (ambient?: Record<string, string | undefined>, pathEnv?: string) => Record<string, string>
  run: (bin: string, opts: { timeoutMs?: number; env: Record<string, string> }) => Promise<string>
  parse: (stdout: string) => { ok: true; limits: ProviderLimitWindow[] } | { ok: false; error: string; unavailable?: boolean }
  /** Map a thrown command error to a non-error unavailable message (e.g. "not available from Grok yet"). */
  isUnavailable?: (err: unknown) => string | null
}

export function shortWindowLabel(window: string): string {
  if (/five[\s_-]*hour|5[\s_-]*h/i.test(window)) return '5-hour'
  if (/weekly|seven[\s_-]*day|7[\s_-]*d/i.test(window)) return '7-day'
  if (/monthly|30[\s_-]*d|billing[\s_-]*period/i.test(window)) return 'Monthly'
  return window.replace(/\s*(limit\s*)?remaining\s*$/i, '').trim() || window
}

/** Build a child environment scrubbed of TMUX and Telegram/notify vars. */
export function scrubUsageEnv(
  ambient: Record<string, string | undefined> = process.env,
  pathEnv?: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(ambient)) {
    if (v !== undefined) env[k] = v
  }
  for (const k of SCRUB_ENV_KEYS) delete env[k]
  if (pathEnv !== undefined) env.PATH = pathEnv
  return { ...env, ...extra }
}

/** Run a provider CLI command with a hard timeout and clean process teardown. */
export async function runProviderCommand(
  bin: string,
  args: string[],
  opts: { label: string; timeoutMs?: number; env?: Record<string, string> },
): Promise<string> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_LIMITS_TIMEOUT_MS
  const child = Bun.spawn([bin, ...args], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    env: opts.env,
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
    if (timedOut) throw new Error(`${opts.label} timed out after ${timeoutMs}ms`)
    if (code !== 0) {
      const detail = stderr.trim() || stdout.trim()
      throw new Error(`${opts.label} exited ${code}${detail ? `: ${detail.slice(0, 200)}` : ''}`)
    }
    return stdout
  } finally {
    clearTimeout(timer)
  }
}

function cachePath(cacheFile: string, home?: string): string {
  const base = expandTilde(home || process.env.SEEYOURAI_HOME || defaultHarnessHome())
  return join(base, 'cache', cacheFile)
}

function readCache(cacheFile: string, home?: string): ProviderPlanLimits | null {
  try {
    const cached = JSON.parse(readFileSync(cachePath(cacheFile, home), 'utf8')) as ProviderPlanLimits
    if (!cached?.fetchedAt || !Array.isArray(cached.limits)) return null
    return cached
  } catch {
    return null
  }
}

function writeCache(cacheFile: string, data: ProviderPlanLimits, home?: string): void {
  const file = cachePath(cacheFile, home)
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileAtomicSync(file, JSON.stringify(data, null, 2))
  } catch {
    // Non-fatal: next call will just run the tool again.
  }
}

function aged(cached: ProviderPlanLimits, nowMs: number, error?: string): ProviderPlanLimits {
  const ageSeconds = Math.max(0, Math.round((nowMs - Date.parse(cached.fetchedAt)) / 1000))
  return { ...cached, ageSeconds, source: 'cache', stale: Boolean(error), ...(error ? { error } : {}) }
}

/** Read provider plan limits with 60s disk cache, stale fallback, and install detection. Never throws. */
export async function readProviderLimits(
  spec: ProviderLimitsSpec,
  opts: ProviderLimitsOpts = {},
): Promise<ProviderPlanLimitsResult> {
  const now = opts.now ?? Date.now
  const ttl = opts.ttlMs ?? DEFAULT_LIMITS_TTL_MS
  const cached = readCache(spec.cacheFile, opts.home)
  const nowMs = now()

  if (!opts.fresh && cached) {
    const ageMs = nowMs - Date.parse(cached.fetchedAt)
    if (ageMs >= 0 && ageMs < ttl) return { ok: true, installed: true, ...aged(cached, nowMs) }
  }

  const fail = (error: string, installed: boolean, unavailable?: boolean): ProviderPlanLimitsResult =>
    cached
      ? { ok: true, installed: true, ...aged(cached, nowMs, error) }
      : { ok: false, installed, error, ...(unavailable ? { unavailable: true } : {}) }

  const bin = opts.bin !== undefined ? opts.bin : findHarnessBin(spec.binName, opts.pathEnv, opts.userHome)
  const installed = Boolean(bin)

  if (opts.cacheOnly) {
    return fail(installed ? 'cache-only read and the cache is empty' : `${spec.binName} is not installed`, installed)
  }
  if (!bin) {
    return fail(`${spec.binName} is not installed`, false)
  }

  try {
    const stdout = await (
      opts.run ?? (b => spec.run(b, { timeoutMs: opts.timeoutMs ?? spec.timeoutMs, env: spec.env(opts.env, opts.pathEnv) }))
    )(bin)
    const parsed = spec.parse(stdout)
    if (!parsed.ok) {
      return parsed.unavailable ? fail(parsed.error, true, true) : fail(`couldn't read (${parsed.error})`, true)
    }
    const data: ProviderPlanLimits = {
      limits: parsed.limits,
      fetchedAt: new Date(now()).toISOString(),
      ageSeconds: 0,
      source: 'live',
      stale: false,
    }
    writeCache(spec.cacheFile, data, opts.home)
    return { ok: true, installed: true, ...data }
  } catch (err) {
    const unavail = spec.isUnavailable?.(err)
    if (unavail) return fail(unavail, true, true)
    return fail(`couldn't read (${err instanceof Error ? err.message : String(err)})`, true)
  }
}

/** Format provider plan limits for terminal output. Returns '' when not installed and uncached. */
export function formatProviderLimits(
  title: string,
  r: ProviderPlanLimitsResult,
  now = Date.now(),
  opts: { prefixGroup?: boolean } = {},
): string {
  if (!r.ok) {
    if (!r.installed) return ''
    if (r.unavailable) return `${title}\n  ${r.error}`
    return `${title}\n  ${r.error.startsWith("couldn't read") ? r.error : `couldn't read (${r.error})`}`
  }

  const rows = r.limits.map(l => ({
    label:
      opts.prefixGroup !== false && l.group && !title.toLowerCase().startsWith(l.group.toLowerCase())
        ? `${l.group} · ${l.windowLabel}`
        : l.windowLabel,
    pct: l.pct,
    resetsAt: l.resetsAt,
  }))
  const width = Math.max(14, ...rows.map(x => x.label.length))
  const lines = [title]
  for (const row of rows) {
    lines.push(`  ${row.label.padEnd(width)}  ${bar(row.pct)} ${row.pct.toFixed(0).padStart(3)}%${untilReset(row.resetsAt, now)}`)
  }
  if (r.stale) lines.push(`  ⚠ stale (${r.ageSeconds}s old): ${r.error}`)
  else if (r.source === 'cache') lines.push(`  cached ${r.ageSeconds}s ago`)
  return lines.join('\n')
}
