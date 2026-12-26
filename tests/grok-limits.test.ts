import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { writeFakeCodex } from './fake-codex.ts'
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { insightRoutes } from '../src/commands/insight-routes.ts'
import { formatGrokLimits, grokLimits, grokUsageEnv, parseGrokUsage, runGrokUsage, type GrokPlanLimits } from '../src/plan/grok-limits.ts'
import { execCapture } from '../src/lib/core/proc.ts'
import { mkdtempSync } from './tmp'

// The shape Grok's `_x.ai/billing` lookup answers with. `creditUsagePercent` is what is USED
// (a spent week reads 100, while Grok's own screen says "left 0%"). Sanitized from a real response.
const SAMPLE_BILLING_JSON = JSON.stringify({
  subscription_tier: 'SuperGrok',
  config: {
    creditUsagePercent: 100,
    currentPeriod: {
      type: 'USAGE_PERIOD_TYPE_WEEKLY',
      start: '2026-12-08T16:22:25.747575+00:00',
      end: '2026-12-15T16:22:25.747575+00:00',
    },
    onDemandCap: { val: 0 },
    onDemandUsed: { val: 0 },
    prepaidBalance: { val: 0 },
    isUnifiedBillingUser: true,
    billingPeriodStart: '2026-12-08T16:22:25.747575+00:00',
    billingPeriodEnd: '2026-12-15T16:22:25.747575+00:00',
  },
})

const SAMPLE_WINDOWS_JSON = JSON.stringify({
  limits: [
    { group: 'Grok', window: '5-hour', remaining_percentage: 85, resets_at: '2026-12-10T05:00:00Z' },
    { group: 'Grok', window: '7-day', used_percentage: 42.5, resets_at: '2026-12-17T00:00:00Z' },
  ],
})

const CANT_SHOW_YET_MSG = "Error: `grok usage` can't show your plan's usage here yet. Run /usage inside grok instead."
const BILLING_REQUEST = '{"jsonrpc":"2.0","id":1,"method":"_x.ai/billing","params":{}}'
const BILLING_REPLY = JSON.stringify({ jsonrpc: '2.0', id: 1, result: JSON.parse(SAMPLE_BILLING_JSON) })
const BILLING_SIGNED_OUT = '{"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"Authentication required"}}'

function billingFallback(reply: string, marker?: string): string {
  return `
if [ "$*" = 'usage --json' ]; then
  cat <<'EOF' >&2
${CANT_SHOW_YET_MSG}
EOF
  exit 1
fi
[ "$#" -eq 5 ] && [ "$1" = agent ] && [ "$2" = --no-leader ] &&
  [ "$3" = stdio ] && [ "$4" = --leader-socket ] && [ "$5" = "$HOME/leader.sock" ] || exit 2
[ "$GROK_HOME" != "$HOME/.grok" ] || exit 3
IFS= read -r request && [ "$request" = '${BILLING_REQUEST}' ] || exit 4
${marker ? `printf '%s\\n' billing >> "${marker}"` : ''}
printf '%s\\n' '{"jsonrpc":"2.0","id":2,"result":{"pct":99}}' '${reply}'
`
}

function writeFakeGrok(dir: string, scriptBody: string): string {
  mkdirSync(dir, { recursive: true })
  const bin = join(dir, 'grok')
  writeFileSync(bin, `#!/bin/sh\n${scriptBody}\n`)
  chmodSync(bin, 0o755)
  return bin
}

describe('parseGrokUsage', () => {
  test('reads the billing lookup: creditUsagePercent is the share USED, the period names the window', () => {
    const r = parseGrokUsage(SAMPLE_BILLING_JSON)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.limits).toEqual([
      {
        group: 'SuperGrok',
        window: 'Weekly',
        windowLabel: '7-day',
        pct: 100,
        remainingPct: 0,
        resetsAt: '2026-12-15T16:22:25.747Z',
      },
    ])
  })

  test('creditUsagePercent is used, so 97 reads 97% used and 100 reads nothing left', () => {
    const billing = (config: object) => parseGrokUsage(JSON.stringify({ subscription_tier: 'SuperGrok', config }))
    const week = { type: 'USAGE_PERIOD_TYPE_WEEKLY', end: '2027-01-01T00:00:00Z' }
    expect(billing({ creditUsagePercent: 97, currentPeriod: week })).toMatchObject({ ok: true, limits: [{ pct: 97, remainingPct: 3, windowLabel: '7-day' }] })
    expect(billing({ creditUsagePercent: 0, currentPeriod: week })).toMatchObject({ ok: true, limits: [{ pct: 0, remainingPct: 100 }] })
    expect(billing({ creditUsagePercent: 40, currentPeriod: { type: 'USAGE_PERIOD_TYPE_MONTHLY' } }))
      .toMatchObject({ ok: true, limits: [{ pct: 40, windowLabel: 'Monthly' }] })
    // A period Grok has not used before: no number rather than a guess about which window it is.
    expect(billing({ creditUsagePercent: 40, currentPeriod: { type: 'USAGE_PERIOD_TYPE_FORTNIGHT' } }))
      .toEqual({ ok: false, error: 'grok usage returned no limit windows' })
    expect(billing({ creditUsagePercent: 40 })).toMatchObject({ ok: true, limits: [{ pct: 40, window: 'Plan period' }] })
  })

  test('parses generic window arrays with used% or remaining%', () => {
    const r = parseGrokUsage(SAMPLE_WINDOWS_JSON)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.limits).toEqual([
      {
        group: 'Grok',
        window: '5-hour',
        windowLabel: '5-hour',
        pct: 15,
        remainingPct: 85,
        resetsAt: '2026-12-10T05:00:00.000Z',
      },
      {
        group: 'Grok',
        window: '7-day',
        windowLabel: '7-day',
        pct: 42.5,
        remainingPct: 57.5,
        resetsAt: '2026-12-17T00:00:00.000Z',
      },
    ])
  })

  test('parses keyed window objects and used/limit fallback', () => {
    const r = parseGrokUsage(JSON.stringify({
      five_hour: { utilization: 33, resets_at: '2026-12-10T05:00:00Z' },
      monthly: { includedUsed: 25, monthlyLimit: 100 },
    }))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.limits).toHaveLength(2)
    expect(r.limits[0]).toMatchObject({ windowLabel: '5-hour', pct: 33, remainingPct: 67 })
    expect(r.limits[1]).toMatchObject({ windowLabel: 'Monthly', pct: 25, remainingPct: 75 })
  })

  test('handles team-managed text and rejects invalid or empty JSON', () => {
    expect(parseGrokUsage('Usage limits are managed by your team.')).toEqual({
      ok: false,
      error: 'managed by your team',
      unavailable: true,
    })
    expect(parseGrokUsage('not json')).toEqual({ ok: false, error: 'invalid JSON from grok usage' })
    expect(parseGrokUsage(JSON.stringify({ error: 'not signed in' }))).toEqual({
      ok: false,
      error: 'grok usage error: not signed in',
    })
    expect(parseGrokUsage(JSON.stringify({ limits: [] }))).toEqual({
      ok: false,
      error: 'grok usage returned no limit windows',
    })
  })
})

describe('grokUsageEnv', () => {
  test('scrubs TMUX and Telegram/notify vars and disables auto-updater/telemetry', () => {
    const env = grokUsageEnv({
      PATH: '/usr/bin',
      TMUX: '/tmp/tmux-1000/default,1,0',
      TMUX_PANE: '%1',
      TMUX_TMPDIR: '/tmp/tmux',
      TELEGRAM_BOT_TOKEN: 'secret-token',
      TELEGRAM_CHAT_ID: '12345',
      TELEGRAM_STATE_DIR: '/tmp/tg',
      NOTIFY_CMD: 'notify',
      KEEP_ME: 'yes',
    })
    expect(env.TMUX).toBeUndefined()
    expect(env.TMUX_PANE).toBeUndefined()
    expect(env.TMUX_TMPDIR).toBeUndefined()
    expect(env.TELEGRAM_BOT_TOKEN).toBeUndefined()
    expect(env.TELEGRAM_CHAT_ID).toBeUndefined()
    expect(env.TELEGRAM_STATE_DIR).toBeUndefined()
    expect(env.NOTIFY_CMD).toBeUndefined()
    expect(env.KEEP_ME).toBe('yes')
    expect(env.GROK_DISABLE_AUTOUPDATER).toBe('1')
    expect(env.GROK_TELEMETRY_ENABLED).toBe('false')
  })
})

describe('grokLimits', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'syai-grok-limits-'))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  test('never runs grok when not installed', async () => {
    let ran = false
    const r = await grokLimits({
      home: join(root, 'home'),
      pathEnv: join(root, 'empty-bin'),
      userHome: join(root, 'empty-user'),
      run: async () => {
        ran = true
        return SAMPLE_BILLING_JSON
      },
    })
    expect(ran).toBe(false)
    expect(r).toEqual({ ok: false, installed: false, error: 'grok is not installed' })
    expect(formatGrokLimits(r)).toBe('')
  })

  test('shows unavailable when neither source can report usage', async () => {
    // Read the billing request before replying so the child cannot close stdin before Bun flushes it.
    const bin = writeFakeGrok(join(root, 'bin'), billingFallback('{"jsonrpc":"2.0","id":1,"result":null}'))

    const r = await grokLimits({
      bin,
      home: join(root, 'home'),
      env: { HOME: root, PATH: '/bin:/usr/bin' },
    })
    expect(r).toEqual({
      ok: false,
      installed: true,
      unavailable: true,
      error: 'Grok plan usage unavailable: billing lookup did not return usage',
    })
    const text = formatGrokLimits(r)
    expect(text).toContain('Grok plan usage')
    expect(text).toContain('Grok plan usage unavailable')
    expect(text).not.toContain("couldn't read")
  })

  test('reports a signed-out billing lookup as unavailable', async () => {
    const bin = writeFakeGrok(join(root, 'bin'), billingFallback(BILLING_SIGNED_OUT))
    const result = await grokLimits({ bin, home: join(root, 'home'), env: { HOME: root, PATH: '/bin:/usr/bin' } })
    expect(result).toEqual({
      ok: false,
      installed: true,
      unavailable: true,
      error: 'Grok plan usage unavailable: sign in to Grok Build',
    })
  })

  test('maps other failures to "couldn\'t read"', async () => {
    const home = join(root, 'home')
    const binDir = join(root, 'bin')
    writeFakeGrok(binDir, `printf '%s\\n' 'Error: network unreachable' >&2\nexit 1`)

    const r = await grokLimits({
      home,
      pathEnv: `${binDir}:/usr/bin:/bin`,
      userHome: root,
    })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.installed).toBe(true)
    expect(r.unavailable).toBeUndefined()
    expect(r.error).toContain("couldn't read")
    expect(formatGrokLimits(r)).toContain("couldn't read")
  })

  test('runs fake grok on PATH with scrubbed env and parses success fixture', async () => {
    const home = join(root, 'home')
    const binDir = join(root, 'bin')
    const envDump = join(root, 'env.txt')
    writeFakeGrok(
      binDir,
      `printf 'TMUX=%s\\nTG=%s\\nARGS=%s\\n' "$TMUX" "$TELEGRAM_BOT_TOKEN" "$*" > "${envDump}"
printf '%s\\n' '${SAMPLE_BILLING_JSON}'`,
    )

    const r = await grokLimits({
      home,
      pathEnv: `${binDir}:/usr/bin:/bin`,
      userHome: root,
      env: {
        PATH: `${binDir}:/usr/bin:/bin`,
        TMUX: '/tmp/tmux-1/default,1,0',
        TELEGRAM_BOT_TOKEN: 'secret',
      },
      now: () => Date.parse('2026-12-10T00:00:00Z'),
    })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.limits[0]).toMatchObject({ group: 'SuperGrok', windowLabel: '7-day', pct: 100, remainingPct: 0 })
    const dumped = readFileSync(envDump, 'utf8')
    expect(dumped).toContain('TMUX=\n')
    expect(dumped).toContain('TG=\n')
    expect(dumped).toContain('ARGS=usage --json\n')
  })

  test('caches for 60s using injected clock and serves stale cache on failure', async () => {
    const home = join(root, 'home')
    let nowMs = Date.parse('2026-12-10T00:00:00Z')
    let calls = 0
    let failNext = false

    const run = async () => {
      calls++
      if (failNext) throw new Error('grok usage exited 1: offline')
      return SAMPLE_BILLING_JSON
    }

    const first = await grokLimits({ home, bin: '/fake/grok', now: () => nowMs, run })
    expect(first.ok).toBe(true)
    expect(calls).toBe(1)

    nowMs += 30_000
    const cached = await grokLimits({ home, bin: '/fake/grok', now: () => nowMs, run })
    expect(calls).toBe(1)
    expect(cached.ok).toBe(true)
    if (!cached.ok) return
    expect(cached.source).toBe('cache')
    expect(cached.ageSeconds).toBe(30)
    expect(cached.stale).toBe(false)

    nowMs += 35_000
    failNext = true
    const stale = await grokLimits({ home, bin: '/fake/grok', now: () => nowMs, run })
    expect(calls).toBe(2)
    expect(stale.ok).toBe(true)
    if (!stale.ok) return
    expect(stale.source).toBe('cache')
    expect(stale.stale).toBe(true)
    expect(stale.ageSeconds).toBe(65)
    expect(stale.error).toContain("couldn't read")
  })
})

test('a grok that ends without reading the request is "unavailable", not a broken pipe', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'syai-grok-pipe-'))
  writeFakeGrok(dir, `exec 0<&-\ncat <<'EOF' >&2\n${CANT_SHOW_YET_MSG}\nEOF\nexit 1`)
  // Held up after each start, as on a busy computer: the fake has ended before the request is written.
  const real = Bun.spawn
  const held = spyOn(Bun, 'spawn').mockImplementation(((...a: Parameters<typeof real>) => { const child = real(...a); Bun.sleepSync(150); return child }) as typeof real)
  try {
    await expect(runGrokUsage(join(dir, 'grok'), { env: { PATH: '/usr/bin:/bin', HOME: dir } })).rejects.toThrow('Grok plan usage unavailable')
  } finally {
    held.mockRestore()
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('seeyourai limits CLI with fake grok', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'syai-cli-grok-limits-'))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  test('prints Grok limits in text and --json, and handles unavailable and other failures without failing when Claude is cached', async () => {
    const home = join(root, 'home')
    const binDir = join(root, 'bin')
    mkdirSync(join(home, 'cache'), { recursive: true })
    writeFileSync(
      join(home, 'cache', 'plan-limits.json'),
      JSON.stringify({
        fiveHour: { pct: 20, resetsAt: null },
        sevenDay: { pct: 50, resetsAt: null },
        limits: [],
        tightest: null,
        extraUsage: null,
        plan: 'max',
        fetchedAt: new Date().toISOString(),
        ageSeconds: 0,
        source: 'live',
        stale: false,
      }),
    )

    writeFakeGrok(binDir, `printf '%s\\n' '${SAMPLE_BILLING_JSON}'`)
    writeFakeCodex(binDir)
    const cliEnv = {
      ...process.env,
      HOME: join(root, 'userhome'),
      SEEYOURAI_HOME: home,
      SEEYOURAI_TEST_HOME: home,
      SEEYOURAI_TEST_SANDBOX: '1',
      PATH: `${binDir}:/usr/bin:/bin`,
    }

    const okRes = await execCapture([process.execPath, 'run', 'src/cli.ts', 'limits'], {
      cwd: join(import.meta.dir, '..'),
      env: cliEnv,
    })
    expect(okRes.code).toBe(0)
    expect(okRes.stdout).toContain('Claude plan usage (max)')
    expect(okRes.stdout).toContain('Grok plan usage')
    expect(okRes.stdout).toContain('Codex plan usage')
    expect(okRes.stdout).toContain('SuperGrok · 7-day')
    expect(okRes.stdout).toContain('100%')

    const jsonRes = await execCapture([process.execPath, 'run', 'src/cli.ts', 'limits', '--json'], {
      cwd: join(import.meta.dir, '..'),
      env: cliEnv,
    })
    expect(jsonRes.code).toBe(0)
    const parsed = JSON.parse(jsonRes.stdout)
    expect(parsed.ok).toBe(true)
    expect(parsed.grok.ok).toBe(true)
    expect(parsed.codex.limits.map((w: { windowLabel: string }) => w.windowLabel)).toEqual(['5-hour', '7-day'])
    expect(parsed.grok.limits[0].pct).toBe(100)

    // Both sources unavailable: keep the old reading and label it stale.
    writeFakeGrok(binDir, `cat <<'EOF' >&2\n${CANT_SHOW_YET_MSG}\nEOF\nexit 1`)
    const unavailRes = await execCapture([process.execPath, 'run', 'src/cli.ts', 'limits', '--fresh'], {
      cwd: join(import.meta.dir, '..'),
      env: cliEnv,
    })
    expect(unavailRes.code).toBe(0)
    expect(unavailRes.stdout).toContain('Grok plan usage unavailable')
    expect(unavailRes.stdout).toContain('stale')
    expect(unavailRes.stdout).not.toContain("couldn't read")

    // Other failure -> "couldn't read"
    writeFakeGrok(binDir, `printf '%s\\n' 'Error: timeout' >&2\nexit 1`)
    const failRes = await execCapture([process.execPath, 'run', 'src/cli.ts', 'limits', '--fresh'], {
      cwd: join(import.meta.dir, '..'),
      env: cliEnv,
    })
    expect(failRes.code).toBe(0)
    expect(failRes.stdout).toContain("couldn't read")
  })
})

describe('Usage page /api/capacity and /api/capacity/plan with fake grok', () => {
  let root: string
  const prevPath = process.env.PATH
  const prevClaude = process.env.CLAUDE_CONFIG_DIR
  const prevToken = process.env.CLAUDE_CODE_OAUTH_TOKEN
  const prevFetch = globalThis.fetch

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'syai-grok-route-'))
    process.env.CLAUDE_CONFIG_DIR = join(root, 'claude')
  })

  afterEach(() => {
    process.env.PATH = prevPath
    if (prevClaude === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = prevClaude
    if (prevToken === undefined) delete process.env.CLAUDE_CODE_OAUTH_TOKEN
    else process.env.CLAUDE_CODE_OAUTH_TOKEN = prevToken
    globalThis.fetch = prevFetch
    rmSync(root, { recursive: true, force: true })
  })

  test('POST refresh falls back to billing and GET serves the updated meter from cache', async () => {
    const home = join(root, 'home')
    const botsDir = join(root, 'bots')
    const binDir = join(root, 'bin')
    mkdirSync(join(home, 'cache'), { recursive: true })
    const cachedGrok: GrokPlanLimits = {
      limits: [{ group: 'SuperGrok', window: 'Monthly', windowLabel: 'Monthly', pct: 12, remainingPct: 88, resetsAt: null }],
      fetchedAt: new Date(Date.now() - 120_000).toISOString(),
      ageSeconds: 0,
      source: 'live',
      stale: false,
    }
    writeFileSync(join(home, 'cache', 'grok-limits.json'), JSON.stringify(cachedGrok))

    const marker = join(root, 'grok-ran')
    writeFakeGrok(binDir, billingFallback(BILLING_REPLY, marker))
    writeFakeCodex(binDir)
    process.env.PATH = `${binDir}:/usr/bin:/bin`
    process.env.CLAUDE_CODE_OAUTH_TOKEN = 'example-token'
    globalThis.fetch = (async () => Response.json({ five_hour: { utilization: 10 }, seven_day: { utilization: 30 } })) as unknown as typeof fetch

    const call = async (path: string, init: RequestInit = {}) => {
      const url = new URL(`http://127.0.0.1${path}`)
      const r = await insightRoutes(new Request(url.href, init), url, { access: 'full' }, {
        botsDir,
        seeyouraiHome: home,
        hasSession: async () => true,
        remote: {} as never,
        providerLimits: { timeoutMs: 3000 },
      })
      return { status: r!.status, body: (await r!.json()) as Record<string, any> }
    }

    const before = await call('/api/capacity?window=today')
    expect(before.status).toBe(200)
    expect(before.body.grokPlan.ok).toBe(true)
    expect(before.body.grokPlan.limits[0].pct).toBe(12)

    const refreshed = await call('/api/capacity/plan', { method: 'POST' })
    expect(refreshed.status).toBe(200)
    expect(refreshed.body.ok).toBe(true)
    expect(refreshed.body.grokPlan.ok).toBe(true)
    expect(refreshed.body.grokPlan.limits[0]).toMatchObject({ pct: 100, resetsAt: '2026-12-15T16:22:25.747Z' })

    const after = await call('/api/capacity?window=today')
    expect(after.body.grokPlan.limits[0].pct).toBe(100)
    expect(after.body.grokPlan.source).toBe('cache')
    expect(readFileSync(marker, 'utf8')).toBe('billing\n')
    expect(refreshed.body.codexPlan.limits[0].pct).toBe(17)
    expect(after.body.codexPlan.limits[1].pct).toBe(41)
  })
})
