// What is left of the plan of an ADDED Claude account. This is the one place that answers it: today by asking Claude Code
// itself, started on that account's folder, for the numbers its own /usage shows (the control request `get_usage`, which
// the Agent SDK marks experimental). No credential of the account is read here. Should that ever change, it changes in
// this function alone. The first account's meter is plan/limits.ts, as before.
//
// Not known is null, never zero: a reading that fails says nothing about the plan.

import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import type { PlanLimits, PlanLimitsResult } from '../plan/index.ts'
import type { ProviderLimitWindow } from '../plan/view.ts'
import { CLAUDE_ACCOUNT_ID_RE, claudeAccountsRoot } from './claude-accounts.ts'
import { planName } from './claude-login.ts'

export interface AccountMeter { plan: string | null; usage: ProviderLimitWindow[] | null }
const UNKNOWN: AccountMeter = { plan: null, usage: null }

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {})

/** The answer's windows in the shape every other tool's meter has. */
export function meterOf(answer: unknown): AccountMeter {
  const a = obj(answer)
  const limits = obj(a.rate_limits)
  const usage: ProviderLimitWindow[] = []
  const add = (w: unknown, windowLabel: string, group: string) => {
    const { utilization, resets_at } = obj(w)
    if (typeof utilization !== 'number' || !Number.isFinite(utilization)) return
    const pct = Math.max(0, Math.min(100, utilization))
    const at = typeof resets_at === 'string' ? Date.parse(resets_at) : NaN
    usage.push({ group, window: windowLabel, windowLabel, pct, remainingPct: 100 - pct, resetsAt: Number.isFinite(at) ? new Date(at).toISOString() : null })
  }
  if (a.rate_limits_available === true) {
    add(limits.five_hour, '5-hour', '')
    add(limits.seven_day, '7-day', '')
    const models = Array.isArray(limits.model_scoped) ? limits.model_scoped.slice(0, 16) : []
    for (const m of models) { const name = obj(m).display_name; if (typeof name === 'string' && name && name.length <= 64) add(m, '7-day', name) }
    if (!models.length) { add(limits.seven_day_opus, '7-day', 'Opus'); add(limits.seven_day_sonnet, '7-day', 'Sonnet') }
  }
  return { plan: planName(a.subscription_type), usage: usage.length ? usage : null }
}

/** Nothing of the owner's own setup starts: no settings, tools, MCP servers or saved session, and no prompt is sent, so no model runs. */
const ARGS = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--setting-sources', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--tools', '', '--no-session-persistence']
const PASS = ['HOME', 'PATH', 'USER', 'LOGNAME', 'LANG', 'TMPDIR', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE']

/** Ask the Claude Code at `bin` about the account whose folder is `configDir`. Never throws. */
export async function claudeAccountMeter(o: { bin: string; configDir: string; env: Record<string, string | undefined>; timeoutMs?: number }): Promise<AccountMeter> {
  const env: Record<string, string> = { CLAUDE_CONFIG_DIR: o.configDir, DISABLE_AUTOUPDATER: '1' }
  for (const k of PASS) if (o.env[k]) env[k] = o.env[k]!
  let cwd: string | undefined
  let proc: Bun.Subprocess<'pipe', 'pipe', 'ignore'> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    cwd = mkdtempSync(join(tmpdir(), 'sya-meter-'))
    const p = proc = Bun.spawn([o.bin, ...ARGS], { cwd, env, stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' })
    timer = setTimeout(() => p.kill('SIGKILL'), o.timeoutMs ?? 20_000)
    const ask = (request_id: string, request: Obj) => p.stdin.write(`${JSON.stringify({ type: 'control_request', request_id, request })}\n`)
    ask('init', { subtype: 'initialize' })
    ask('usage', { subtype: 'get_usage', skip_behaviors: true })
    await p.stdin.flush()
    const decoder = new TextDecoder()
    let rest = ''
    for await (const chunk of p.stdout) {
      rest += decoder.decode(chunk, { stream: true })
      if (rest.length > 1024 * 1024) return UNKNOWN
      const lines = rest.split('\n')
      rest = lines.pop()!
      for (const line of lines) {
        let r: Obj
        try { r = obj(JSON.parse(line)) } catch { continue }
        const answer = obj(r.response)
        if (r.type !== 'control_response' || answer.request_id !== 'usage') continue
        return answer.subtype === 'success' ? meterOf(answer.response) : UNKNOWN
      }
    }
    return UNKNOWN
  } catch {
    return UNKNOWN
  } finally {
    clearTimeout(timer)
    try { proc?.kill('SIGKILL') } catch { /* gone */ }
    if (cwd) rmSync(cwd, { recursive: true, force: true })
  }
}

/** A meter reading in the shape of the first account's, or null when either of its two windows is missing. */
function limitsOf(m: AccountMeter, at: number, now: number): PlanLimits | null {
  const window = (label: string) => m.usage?.find(w => w.windowLabel === label && !w.group)
  const five = window('5-hour'), seven = window('7-day')
  if (!five || !seven) return null
  const limits = m.usage!.map(w => ({
    kind: w.group ? 'weekly_scoped' : w === five ? 'session' : 'weekly_all', group: w === five ? 'session' : 'weekly',
    pct: w.pct, severity: 'normal', resetsAt: w.resetsAt, model: w.group || null, active: false,
  }))
  return {
    fiveHour: { pct: five.pct, resetsAt: five.resetsAt }, sevenDay: { pct: seven.pct, resetsAt: seven.resetsAt }, limits,
    tightest: limits.reduce((a, b) => (b.pct > a.pct ? b : a)), extraUsage: null, plan: m.plan,
    fetchedAt: new Date(at).toISOString(), ageSeconds: Math.max(0, Math.round((now - at) / 1000)), source: at === now ? 'live' : 'cache', stale: false,
  }
}

const FAILED_KEPT_MS = 5 * 60_000

const keptFile = (home: string, id: string): string => join(home, 'cache', `plan-limits-${id}.json`)

function keep(home: string, id: string, what: object): void {
  try {
    const file = keptFile(home, id)
    mkdirSync(dirname(file), { recursive: true })
    writeFileAtomicSync(file, JSON.stringify(what))
  } catch { /* read again next time */ }
}

/** Saves a reading of an added account, so it can be looked at without asking again. */
export function keepAccountMeter(home: string, id: string, meter: AccountMeter, at: number): void {
  if (meter.usage) keep(home, id, { at, meter })
}

/** The last reading saved of an added account, and when it was taken; null = none. */
export function keptAccountMeter(home: string, id: string): { at: number; meter: AccountMeter } | null {
  try {
    const c = JSON.parse(readFileSync(keptFile(home, id), 'utf8')) as { at?: number; meter?: AccountMeter }
    return typeof c.at === 'number' && c.meter ? { at: c.at, meter: c.meter } : null
  } catch { return null }
}

/**
 * The plan of the added account THIS process runs on (a clone's plan hook, or `seeyourai limits` in it), told by its Claude
 * folder. null = it is on none, and the first account's meter (planLeft.claude) is the right one. `cacheOnly` never waits.
 */
export async function sessionPlanLeft(o: {
  home: string; env: Record<string, string | undefined>; claude: () => string | null
  ttlMs?: number; fresh?: boolean; cacheOnly?: boolean; now?: () => number
}): Promise<PlanLimitsResult | null> {
  const dir = o.env.CLAUDE_CONFIG_DIR
  if (!dir || dirname(dir) !== claudeAccountsRoot(o.home) || !CLAUDE_ACCOUNT_ID_RE.test(basename(dir))) return null
  const now = (o.now ?? Date.now)()
  const file = keptFile(o.home, basename(dir))
  let kept: PlanLimits | null = null
  // Asking starts Claude Code, and each process of a clone's turns is a new one: one that gave no answer is kept too, for a few minutes.
  let failedAt = 0
  let last: { at: number; meter: AccountMeter } | null = null
  try {
    const c = JSON.parse(readFileSync(file, 'utf8')) as { at?: number; meter?: AccountMeter; failedAt?: number }
    if (typeof c.at === 'number' && c.at <= now && c.meter) { last = { at: c.at, meter: c.meter }; kept = limitsOf(c.meter, c.at, now) }
    if (typeof c.failedAt === 'number' && c.failedAt <= now) failedAt = c.failedAt
  } catch { /* none yet */ }
  if (kept && !o.fresh && kept.ageSeconds * 1000 < (o.ttlMs ?? 60_000)) return { ok: true, ...kept }
  const old = (error: string): PlanLimitsResult => kept ? { ok: true, ...kept, stale: true, error } : { ok: false, error }
  if (o.cacheOnly) return old('what is left of this Claude account has not been read yet')
  const NONE = 'Claude Code did not say what is left of this Claude account'
  if (!o.fresh && now - failedAt < FAILED_KEPT_MS) return old(NONE)
  const bin = process.env.SEEYOURAI_TEST_SANDBOX === '1' ? null : o.claude()
  const meter = bin ? await claudeAccountMeter({ bin, configDir: dir, env: o.env }) : null
  const read = meter && limitsOf(meter, now, now)
  if (!read) {
    if (bin) keep(o.home, basename(dir), { ...last, failedAt: now })
    return old(NONE)
  }
  keepAccountMeter(o.home, basename(dir), meter, now)
  return { ok: true, ...read }
}
