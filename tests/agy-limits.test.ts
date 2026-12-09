import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { writeFakeCodex } from './fake-codex.ts'
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { insightRoutes } from '../src/commands/insight-routes.ts'
import { agyLimits, agyUsageEnv, formatAgyLimits, parseAgyUsage, type AgyPlanLimits } from '../src/lib/harness/agy-limits.ts'
import { execCapture } from '../src/lib/system/proc.ts'
import { mkdtempSync } from './tmp'

const SAMPLE_RESPONSE = [
  'Gemini Models\tWeekly Limit Remaining\t60%\t2026-12-20T14:00:00Z',
  'Gemini Models\tFive Hour Limit Remaining\t95%\t2026-12-10T05:00:00Z',
  'Claude and GPT models\tWeekly Limit Remaining\t100%\t',
].join('\n')

const SAMPLE_JSON = JSON.stringify({
  conversation_id: '',
  status: 'SUCCESS',
  response: SAMPLE_RESPONSE,
  duration_seconds: 0,
  num_turns: 0,
})

function writeFakeAgy(dir: string, scriptBody: string): string {
  mkdirSync(dir, { recursive: true })
  const bin = join(dir, 'agy')
  writeFileSync(bin, `#!/bin/sh\n${scriptBody}\n`)
  chmodSync(bin, 0o755)
  return bin
}

describe('parseAgyUsage', () => {
  test('parses tab-separated lines, converts remaining % to used %, and handles empty reset', () => {
    const r = parseAgyUsage(SAMPLE_JSON)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.limits).toEqual([
      {
        group: 'Gemini Models',
        window: 'Weekly Limit Remaining',
        windowLabel: '7-day',
        pct: 40,
        remainingPct: 60,
        resetsAt: '2026-12-20T14:00:00Z',
      },
      {
        group: 'Gemini Models',
        window: 'Five Hour Limit Remaining',
        windowLabel: '5-hour',
        pct: 5,
        remainingPct: 95,
        resetsAt: '2026-12-10T05:00:00Z',
      },
      {
        group: 'Claude and GPT models',
        window: 'Weekly Limit Remaining',
        windowLabel: '7-day',
        pct: 0,
        remainingPct: 100,
        resetsAt: null,
      },
    ])
  })

  test('tolerates unknown groups, unknown windows, and malformed/unknown lines', () => {
    const r = parseAgyUsage(JSON.stringify({
      status: 'SUCCESS',
      response: [
        'Header line without tabs',
        'Future Models\tMonthly Limit Remaining\t80%\t',
        'Broken\tLine\tnot-a-number\t',
        'Another Group\tDaily Cap\t25.5%\tnot-a-date',
      ].join('\n'),
    }))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.limits).toEqual([
      {
        group: 'Future Models',
        window: 'Monthly Limit Remaining',
        windowLabel: 'Monthly',
        pct: 20,
        remainingPct: 80,
        resetsAt: null,
      },
      {
        group: 'Another Group',
        window: 'Daily Cap',
        windowLabel: 'Daily Cap',
        pct: 74.5,
        remainingPct: 25.5,
        resetsAt: null,
      },
    ])
  })

  test('rejects bad JSON, non-SUCCESS status, and empty responses', () => {
    expect(parseAgyUsage('not json')).toEqual({ ok: false, error: 'invalid JSON from agy /usage' })
    expect(parseAgyUsage(JSON.stringify({ status: 'ERROR', error: 'signed out' }))).toEqual({
      ok: false,
      error: 'agy /usage status ERROR: signed out',
    })
    expect(parseAgyUsage(JSON.stringify({ status: 'SUCCESS', response: '' }))).toEqual({
      ok: false,
      error: 'agy /usage returned no limit windows',
    })
  })
})

describe('agyUsageEnv', () => {
  test('scrubs TMUX and Telegram/notify vars and disables auto-update', () => {
    const env = agyUsageEnv({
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
    expect(env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe('1')
  })
})

describe('agyLimits', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'syai-agy-limits-'))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  test('never runs agy when not installed', async () => {
    let ran = false
    const r = await agyLimits({
      home: join(root, 'home'),
      pathEnv: join(root, 'empty-bin'),
      userHome: join(root, 'empty-user'),
      run: async () => {
        ran = true
        return SAMPLE_JSON
      },
    })
    expect(ran).toBe(false)
    expect(r).toEqual({ ok: false, installed: false, error: 'agy is not installed' })
    expect(formatAgyLimits(r)).toBe('')
  })

  test('caches for 60s using injected clock and serves stale cache on failure', async () => {
    const home = join(root, 'home')
    let nowMs = Date.parse('2026-12-10T00:00:00Z')
    let calls = 0
    let failNext = false

    const run = async () => {
      calls++
      if (failNext) return JSON.stringify({ status: 'FAILED', error: 'offline' })
      return SAMPLE_JSON
    }

    const first = await agyLimits({ home, bin: '/fake/agy', now: () => nowMs, run })
    expect(first.ok).toBe(true)
    expect(calls).toBe(1)
    if (!first.ok) return
    expect(first.source).toBe('live')

    // Within 60s TTL: served from cache without calling run()
    nowMs += 30_000
    const cached = await agyLimits({ home, bin: '/fake/agy', now: () => nowMs, run })
    expect(calls).toBe(1)
    expect(cached.ok).toBe(true)
    if (!cached.ok) return
    expect(cached.source).toBe('cache')
    expect(cached.ageSeconds).toBe(30)
    expect(cached.stale).toBe(false)

    // Past 60s TTL and failing: serves stale cache with error
    nowMs += 35_000
    failNext = true
    const stale = await agyLimits({ home, bin: '/fake/agy', now: () => nowMs, run })
    expect(calls).toBe(2)
    expect(stale.ok).toBe(true)
    if (!stale.ok) return
    expect(stale.source).toBe('cache')
    expect(stale.stale).toBe(true)
    expect(stale.ageSeconds).toBe(65)
    expect(stale.error).toContain("couldn't read")
  })

  test('runs fake agy on PATH with scrubbed env and handles non-SUCCESS without throwing', async () => {
    const home = join(root, 'home')
    const binDir = join(root, 'bin')
    const envDump = join(root, 'env.txt')
    writeFakeAgy(
      binDir,
      `printf 'TMUX=%s\\nTG=%s\\nARGS=%s\\n' "$TMUX" "$TELEGRAM_BOT_TOKEN" "$*" > "${envDump}"
printf '%s\\n' '${SAMPLE_JSON}'`,
    )

    const r = await agyLimits({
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
    const dumped = readFileSync(envDump, 'utf8')
    expect(dumped).toContain('TMUX=\n')
    expect(dumped).toContain('TG=\n')
    expect(dumped).toContain('ARGS=-p /usage --output-format json\n')

    // Non-SUCCESS from fake agy on PATH
    writeFakeAgy(binDir, `printf '%s\\n' '{"status":"ERROR","error":"not signed in"}'`)
    const bad = await agyLimits({
      home: join(root, 'home2'),
      pathEnv: `${binDir}:/usr/bin:/bin`,
      userHome: root,
    })
    expect(bad.ok).toBe(false)
    expect(bad.installed).toBe(true)
    expect(formatAgyLimits(bad)).toContain("couldn't read")
  })
})

describe('seeyourai limits CLI with fake agy', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'syai-cli-limits-'))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  test('prints Antigravity limits in text and --json, and shows couldnt read on non-SUCCESS without failing when Claude is cached', async () => {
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

    writeFakeAgy(binDir, `printf '%s\\n' '${SAMPLE_JSON}'`)
    writeFakeCodex(binDir)
    const cliEnv = {
      ...process.env,
      HOME: join(root, 'userhome'),
      SEEYOURAI_HOME: home,
      SEEYOURAI_TEST_HOME: home,
      SEEYOURAI_TEST_SANDBOX: '1',
      PATH: `${binDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
    }

    const okRes = await execCapture([process.execPath, 'run', 'src/cli.ts', 'limits'], {
      cwd: join(import.meta.dir, '..'),
      env: cliEnv,
    })
    expect(okRes.code).toBe(0)
    expect(okRes.stdout).toContain('Claude plan usage (max)')
    expect(okRes.stdout).toContain('Antigravity plan usage')
    expect(okRes.stdout).toContain('Gemini Models · 7-day')
    expect(okRes.stdout).toContain('40%')

    const jsonRes = await execCapture([process.execPath, 'run', 'src/cli.ts', 'limits', '--json'], {
      cwd: join(import.meta.dir, '..'),
      env: cliEnv,
    })
    expect(jsonRes.code).toBe(0)
    const parsed = JSON.parse(jsonRes.stdout)
    expect(parsed.ok).toBe(true)
    expect(parsed.antigravity.ok).toBe(true)
    expect(parsed.antigravity.limits).toHaveLength(3)

    // Non-SUCCESS from agy shows "couldn't read" without failing the whole command
    writeFakeAgy(binDir, `printf '%s\\n' '{"status":"ERROR","error":"auth required"}'`)
    const failRes = await execCapture([process.execPath, 'run', 'src/cli.ts', 'limits', '--fresh'], {
      cwd: join(import.meta.dir, '..'),
      env: cliEnv,
    })
    expect(failRes.code).toBe(0)
    expect(failRes.stdout).toContain('Claude plan usage (max)')
    expect(failRes.stdout).toContain("couldn't read")
  })
})

describe('Usage page /api/capacity and /api/capacity/plan with fake agy', () => {
  let root: string
  const prevPath = process.env.PATH
  const prevClaude = process.env.CLAUDE_CONFIG_DIR
  const prevToken = process.env.CLAUDE_CODE_OAUTH_TOKEN
  const prevFetch = globalThis.fetch

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'syai-agy-route-'))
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

  test('GET /api/capacity reads cached agyPlan; POST /api/capacity/plan runs fake agy and updates cache', async () => {
    const home = join(root, 'home')
    const botsDir = join(root, 'bots')
    const binDir = join(root, 'bin')
    mkdirSync(join(home, 'cache'), { recursive: true })
    const cachedAgy: AgyPlanLimits = {
      limits: [{ group: 'Gemini Models', window: 'Weekly Limit Remaining', windowLabel: '7-day', pct: 25, remainingPct: 75, resetsAt: null }],
      fetchedAt: new Date(Date.now() - 120_000).toISOString(),
      ageSeconds: 0,
      source: 'live',
      stale: false,
    }
    writeFileSync(join(home, 'cache', 'agy-limits.json'), JSON.stringify(cachedAgy))

    let agyRuns = 0
    const marker = join(root, 'agy-ran')
    writeFakeAgy(binDir, `echo ran >> "${marker}"\nprintf '%s\\n' '${SAMPLE_JSON}'`)
    writeFakeCodex(binDir)
    process.env.PATH = `${binDir}:${prevPath ?? '/usr/bin:/bin'}`
    process.env.CLAUDE_CODE_OAUTH_TOKEN = 'example-token'
    globalThis.fetch = (async () => Response.json({ five_hour: { utilization: 10 }, seven_day: { utilization: 30 } })) as unknown as typeof fetch

    const call = async (path: string, init: RequestInit = {}) => {
      const url = new URL(`http://127.0.0.1${path}`)
      const r = await insightRoutes(new Request(url.href, init), url, { access: 'full' }, {
        botsDir,
        seeyouraiHome: home,
        hasSession: async () => true,
        remote: {} as never,
      })
      return { status: r!.status, body: (await r!.json()) as Record<string, any> }
    }

    const before = await call('/api/capacity?window=today')
    expect(before.status).toBe(200)
    expect(before.body.agyPlan.ok).toBe(true)
    expect(before.body.agyPlan.limits[0].pct).toBe(25)

    const refreshed = await call('/api/capacity/plan', { method: 'POST' })
    expect(refreshed.status).toBe(200)
    expect(refreshed.body.ok).toBe(true)
    expect(refreshed.body.agyPlan.ok).toBe(true)
    expect(refreshed.body.agyPlan.limits[0].pct).toBe(40)
    agyRuns = readFileSync(marker, 'utf8').trim().split('\n').length
    expect(agyRuns).toBe(1)

    const after = await call('/api/capacity?window=today')
    expect(after.body.agyPlan.limits[0].pct).toBe(40)
  })
})
