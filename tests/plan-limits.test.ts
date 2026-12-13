import { describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exhaustedPlanReset, normalizeUsage, formatPlanLimits, planFromProfile, planLabel, planLimits, readCredentials, type PlanLimits } from '../src/lib/claude/plan-limits.ts'
import { SIGN_IN_COMMAND, SIGN_IN_LINE } from '../src/lib/claude/sign-in.ts'
import { mkdtempSync } from './tmp'

// A made-up payload in the shape `GET /api/oauth/usage` returns. The interesting
// part is what we must NOT trip over: nullable buckets with names we do not know,
// and per-model caps that live only in `limits[]`.
const SAMPLE_PAYLOAD = {
  five_hour: { utilization: 0.0, resets_at: '2026-01-01T07:00:00.000000+00:00', limit_dollars: null },
  seven_day: { utilization: 60.0, resets_at: '2026-01-03T01:00:00.000000+00:00', limit_dollars: null },
  seven_day_opus: null,
  future_bucket_a: null,
  future_bucket_b: { utilization: 0.0, resets_at: null },
  extra_usage: {
    is_enabled: false,
    monthly_limit: 100,
    used_credits: 0.0,
    utilization: 0.0,
    disabled_reason: 'disabled',
  },
  limits: [
    { kind: 'session', group: 'session', percent: 0, severity: 'normal', resets_at: '2026-01-01T07:00:00.000000+00:00', scope: null, is_active: false },
    { kind: 'weekly_all', group: 'weekly', percent: 60, severity: 'normal', resets_at: '2026-01-03T01:00:00.000000+00:00', scope: null, is_active: true },
    { kind: 'weekly_scoped', group: 'weekly', percent: 25, severity: 'normal', resets_at: '2026-01-03T01:00:00.000000+00:00', scope: { model: { id: null, display_name: 'Fable' }, surface: null }, is_active: false },
  ],
}

describe('normalizeUsage', () => {
  test('lifts the two headline windows and the per-model caps out of the payload', () => {
    const r = normalizeUsage(SAMPLE_PAYLOAD, 'max')
    expect(r.fiveHour).toEqual({ pct: 0, resetsAt: '2026-01-01T07:00:00.000000+00:00' })
    expect(r.sevenDay.pct).toBe(60)
    expect(r.plan).toBe('max')
    // The per-model cap is the whole reason we read `limits[]` and not just the
    // two top-level windows — a bot can be fine on 7d overall and still be out
    // of headroom on the model it was about to reach for.
    const scoped = r.limits.find(l => l.kind === 'weekly_scoped')
    expect(scoped?.model).toBe('Fable')
    expect(scoped?.pct).toBe(25)
  })

  test('tightest is the window closest to its cap, not the first or the active one', () => {
    // `weekly_all` at 60 is the one to decide on even though `is_active` is set
    // on it and `session` sits at 0 — picking by is_active would have chosen
    // differently the moment the session window started filling.
    expect(normalizeUsage(SAMPLE_PAYLOAD, null).tightest?.kind).toBe('weekly_all')
  })

  test('a payload with nothing recognizable degrades to zeros instead of throwing', () => {
    // The endpoint is undocumented and Anthropic may rename these
    // buckets. A shape change
    // must cost us the numbers, never the caller.
    for (const junk of [{}, null, { limits: 'not-an-array' }, { five_hour: 'nope' }]) {
      const r = normalizeUsage(junk, null)
      expect(r.fiveHour.pct).toBe(0)
      expect(r.limits).toEqual([])
      expect(r.tightest).toBeNull()
    }
  })
})

test('selects the latest exhausted reset that applies to the failed turn', () => {
  const sessionReset = '2026-01-01T15:00:00Z'
  const weeklyReset = '2026-01-03T15:00:00Z'
  const scopedReset = '2026-01-04T15:00:00Z'
  const scoped = { kind: 'weekly_scoped', percent: 100, resets_at: scopedReset, scope: { model: { display_name: 'Fable' } } }
  const usage = {
    five_hour: { utilization: 100, resets_at: sessionReset },
    seven_day: { utilization: 100, resets_at: weeklyReset },
  }
  const plan = (active: boolean) => ({ ok: true as const, ...normalizeUsage({ ...usage, limits: [{ ...scoped, is_active: active }] }, null) })
  expect(exhaustedPlanReset(plan(false), '2026-01-01T14:00:00Z')).toBe(weeklyReset)
  expect(exhaustedPlanReset(plan(true), '2026-01-01T14:00:00Z')).toBe(scopedReset)
  expect(exhaustedPlanReset(plan(true), scopedReset)).toBeNull()
})

describe('formatPlanLimits', () => {
  test('renders each window once — per-model rows, no duplicate of the headline rows', () => {
    const text = formatPlanLimits({ ok: true, ...normalizeUsage(SAMPLE_PAYLOAD, 'max') })
    expect(text).toContain('5-hour')
    expect(text).toContain('60%')
    expect(text).toContain('7d Fable')
    // weekly_all and session are already the 5-hour/7-day rows; printing them
    // again from limits[] would show the same number twice.
    expect(text.split('\n').filter(l => l.includes('60%'))).toHaveLength(1)
  })

  test('a failure says so rather than printing a confident zero', () => {
    expect(formatPlanLimits({ ok: false, error: 'token expired' })).toContain('token expired')
  })
})

describe('not signed in', () => {
  test('no token, no keychain item and no credentials file: signed out', async () => {
    const home = mkdtempSync(join(tmpdir(), 'plan-limits-'))
    expect(await readCredentials({ env: {}, home, mac: false })).toEqual({ error: `Not signed in to Claude: ${SIGN_IN_LINE}.`, signedOut: true })
    mkdirSync(join(home, '.claude'))
    writeFileSync(join(home, '.claude', '.credentials.json'), '{"claudeAiOauth":{"accessToken":"t"}}')
    expect(await readCredentials({ env: {}, home, mac: false })).toMatchObject({ accessToken: 't' })
    expect(await readCredentials({ env: { CLAUDE_CODE_OAUTH_TOKEN: 'e' }, home: join(home, 'none'), mac: false })).toEqual({ accessToken: 'e' })
  })
  test('says so, and how to sign in, instead of a file error', async () => {
    const home = mkdtempSync(join(tmpdir(), 'plan-limits-'))
    const r = await planLimits({ home, fresh: true, credentials: async () => ({ error: `Not signed in to Claude: ${SIGN_IN_LINE}.`, signedOut: true }) })
    expect(r).toMatchObject({ ok: false, signedOut: true })
    const text = formatPlanLimits(r)
    expect(text).toStartWith('Not signed in to Claude: ')
    expect(text).toContain(SIGN_IN_COMMAND)
    expect(text).not.toContain('ENOENT')
    expect(text).not.toContain('unavailable')
  })
  test('another failure is still a failure, not a sign-in', async () => {
    const home = mkdtempSync(join(tmpdir(), 'plan-limits-'))
    const r = await planLimits({ home, fresh: true, credentials: async () => ({ error: 'credentials store is not valid JSON' }) })
    expect(r).toEqual({ ok: false, error: 'credentials store is not valid JSON' })
    expect(formatPlanLimits(r)).toBe('plan limits unavailable: credentials store is not valid JSON')
  })
})

describe('planLimits caching', () => {
  test('a cache younger than the TTL is served without touching the network', async () => {
    const home = mkdtempSync(join(tmpdir(), 'plan-limits-'))
    mkdirSync(join(home, 'cache'), { recursive: true })
    const cached: PlanLimits = {
      ...normalizeUsage(SAMPLE_PAYLOAD, 'max'),
      fetchedAt: new Date(Date.now() - 5_000).toISOString(),
    }
    writeFileSync(join(home, 'cache', 'plan-limits.json'), JSON.stringify(cached))

    const r = await planLimits({ home, ttlMs: 60_000 })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.source).toBe('cache')
    expect(r.stale).toBe(false) // cache used because it was fresh, not because a fetch failed
    expect(r.ageSeconds).toBeGreaterThanOrEqual(4)
    expect(r.sevenDay.pct).toBe(60)
  })
})

describe('live plan name', () => {
  const creds = async () => ({ accessToken: 'fake-token', subscriptionType: 'max' })
  const withFetch = async <T>(fake: (url: string) => Response | Promise<Response>, run: () => Promise<T>): Promise<T> => {
    const real = globalThis.fetch
    globalThis.fetch = (async (u: any) => fake(String(u))) as any
    try { return await run() } finally { globalThis.fetch = real }
  }
  const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 })

  test('planFromProfile: display name first, then tier, then type, ignoring the account', () => {
    const account = { email: 'someone@example.com', full_name: 'Demo Person' }
    expect(planFromProfile({ account, organization: { plan_display_name: 'Demo Plus', rate_limit_tier: 'default_claude_max_20x' } })).toBe('Demo Plus')
    expect(planFromProfile({ organization: { rate_limit_tier: 'default_claude_max_20x', organization_type: 'claude_max' } })).toBe('Max 20x')
    expect(planFromProfile({ organization: { rate_limit_tier: 'default_claude_max_5x' } })).toBe('Max 5x')
    expect(planFromProfile({ organization: { organization_type: 'claude_team' } })).toBe('Team')
    expect(planFromProfile({ organization: { organization_type: 'claude_enterprise' } })).toBe('Enterprise')
    expect(planFromProfile({ organization: { organization_type: 'claude_pro' } })).toBe('Pro')
    expect(planFromProfile({ organization: { rate_limit_tier: 'some_new_tier' } })).toBe('some_new_tier')
    expect(planFromProfile({ account })).toBeNull()
    expect(planFromProfile(null)).toBeNull()
    expect(planLabel('max')).toBe('Max')
  })

  test('uses the live name, caches it ~10 minutes, and never stores the account', async () => {
    const home = mkdtempSync(join(tmpdir(), 'plan-limits-'))
    let profileCalls = 0
    const fake = (url: string) => {
      if (url.endsWith('/api/oauth/profile')) {
        profileCalls++
        return json({ account: { email: 'someone@example.com', uuid: 'acct-1' }, organization: { plan_display_name: 'Demo Plus' } })
      }
      return json(SAMPLE_PAYLOAD)
    }
    const a = await withFetch(fake, () => planLimits({ home, fresh: true, credentials: creds }))
    const b = await withFetch(fake, () => planLimits({ home, fresh: true, credentials: creds }))
    expect(a.ok && a.plan).toBe('Demo Plus')
    expect(a.ok && a.planSource).toBe('live')
    expect(b.ok && b.plan).toBe('Demo Plus')
    expect(profileCalls).toBe(1)
    const stored = readFileSync(join(home, 'cache', 'plan-name.json'), 'utf8') + readFileSync(join(home, 'cache', 'plan-limits.json'), 'utf8')
    expect(stored).not.toContain('someone@example.com')
    expect(stored).not.toContain('acct-1')
  })

  test('a failing profile falls back quietly to the sign-in value, labelled as such', async () => {
    const home = mkdtempSync(join(tmpdir(), 'plan-limits-'))
    const fake = (url: string) => (url.endsWith('/api/oauth/profile') ? new Response('no', { status: 500 }) : json(SAMPLE_PAYLOAD))
    const r = await withFetch(fake, () => planLimits({ home, fresh: true, credentials: creds }))
    expect(r.ok && r.plan).toBe('Max')
    expect(r.ok && r.planSource).toBe('sign-in')
    expect(r.ok && r.stale).toBe(false)
    expect(formatPlanLimits(r)).toContain('as of last sign-in')
  })
})
