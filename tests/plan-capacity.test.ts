import { describe, expect, test } from 'bun:test'
import { CREDIT_READING_MAX_AGE_MS } from '../src/lib/ai-setup/credit.ts'
import type { AiSetup } from '../src/lib/ai-setup/types.ts'
import type { ProviderLimitWindow } from '../src/lib/harness/provider-limit-window.ts'
import {
  parseApiKeyBudget, parsePlanCaps, parsePlanHardWork, parsePlanNames, parsePlanOrder,
  plansFromAiSetup, planSize, planStanding, type Plan,
} from '../src/lib/jobs/plan-capacity.ts'

const NOW = Date.parse('2026-12-11T12:00:00Z')
const HOUR = 3_600_000
const at = (time: number) => new Date(time).toISOString()
const win = (pct: number, hoursLeft: number | null, windowLabel = '7-day', group = ''): ProviderLimitWindow => ({
  group, window: windowLabel, windowLabel, pct, remainingPct: 100 - pct,
  resetsAt: hoursLeft === null ? null : at(NOW + hoursLeft * HOUR),
})
const plan = (windows: Plan['windows'], options: Partial<Plan> = {}): Plan => ({
  id: 'codex-123456789abc', name: 'spare-codex', tool: 'codex', computers: ['demo-linux'],
  size: 'normal', windows, readAt: at(NOW), best: false, ...options,
})
const tool = (id: Plan['tool'], account: string | null, name: string | null, usage: ProviderLimitWindow[] | null): AiSetup['tools'][number] => ({
  id, installed: { version: null }, signedIn: { account, plan: name }, usage, models: [],
})
const setup = (computer: string, tools: AiSetup['tools'], time = NOW): AiSetup => ({
  computer, tools, readAt: at(time),
})

describe('plans from AI setup', () => {
  test('joins computers by tool and account, uses a single meter, and returns only an opaque id and name for the account', async () => {
    const reports = [
      setup('demo-host', [
        tool('codex', 'demo-account', 'Plus', [win(30, 24, '7-day', 'Codex')]),
        tool('claude-code', 'demo-account', 'Max', [win(20, 24)]),
        tool('codex', 'other-demo-account', 'Free', null),
      ], NOW - 60_000),
      setup('demo-linux', [tool('codex', ' Demo-Account ', null, [win(40, 24, '7-day', 'Codex')])]),
    ]
    const first = await plansFromAiSetup(reports)
    const shared = first.find(p => p.computers.length === 2)!
    expect(first).toHaveLength(3)
    expect(shared.id).toMatch(/^codex-[0-9a-f]{12}$/)
    const result = await plansFromAiSetup([...reports].reverse(), { names: { [shared.id]: 'spare-codex' } })
    const named = result.find(p => p.id === shared.id)!
    expect(named).toEqual({
      id: shared.id, name: 'spare-codex', tool: 'codex', computers: ['demo-host', 'demo-linux'],
      size: 'normal', windows: [win(40, 24, '7-day', 'Codex')], readAt: at(NOW), best: false,
    })
    expect(JSON.stringify(result)).not.toContain('demo-account')
  })

  test('uses the biggest Claude subscription by default and allows an owner to replace it', async () => {
    const plans = await plansFromAiSetup([
      setup('demo-host', [tool('claude-code', 'demo-account', 'Max 5x', [win(10, 24)])]),
      setup('demo-linux', [
        tool('claude-code', 'other-demo-account', 'Max 20x', [win(10, 24)]),
        tool('codex', 'demo-account', 'Plus', [win(10, 24)]),
      ]),
    ])
    const strongestClaude = plans.find(p => p.best)!
    const codex = plans.find(p => p.tool === 'codex')!
    expect(strongestClaude.computers).toEqual(['demo-linux'])
    expect(strongestClaude.tool).toBe('claude-code')
    const settings = { hardWork: [codex.name] }
    expect(planStanding(strongestClaude, 'opus', 0, settings, NOW).best).toBe(false)
    expect(planStanding(codex, null, 0, settings, NOW).best).toBe(true)
  })

  test('keeps unidentified subscriptions separate by computer and skips tools without a subscription', async () => {
    const reports = [
      setup('demo-host', [
        tool('antigravity', null, null, [win(10, 24, '7-day', 'Gemini Models')]),
        { ...tool('grok', null, null, null), signedIn: null },
        { ...tool('claude-code', null, null, null), installed: null },
        tool('ollama', null, null, null),
        tool('codex', null, 'API key', null),
      ]),
      setup('demo-linux', [tool('antigravity', null, null, null)]),
    ]
    const plans = await plansFromAiSetup(reports)
    expect(plans).toHaveLength(2)
    expect(plans.every(p => p.tool === 'antigravity' && p.computers.length === 1)).toBe(true)
    expect(new Set(plans.map(p => p.id)).size).toBe(2)
    expect(plans.find(p => p.computers[0] === 'demo-linux')?.readAt).toBeNull()
  })
})

describe('plan standing', () => {
  test('40 points with two hours left is more urgent than 60 points with five days left', () => {
    const soon = planStanding(plan([win(60, 2)]), null, 0, {}, NOW)
    const later = planStanding(plan([win(40, 5 * 24)]), null, 0, {}, NOW)
    expect(soon.urgency).toBe(20)
    expect(later.urgency).toBe(0.5)
  })

  test('uses the tightest window for room, the longest for urgency, and a half-hour floor', () => {
    const short = win(80, 3, '5-hour')
    const long = win(50, 0.25, '10080-minute', 'Codex')
    expect(planStanding(plan([short, long]), null, 0, {}, NOW)).toMatchObject({
      room: 20, urgency: 100, tightestWindow: short, longestWindow: long,
    })
    const monthly = win(20, 50, 'Monthly')
    expect(planStanding(plan([long, monthly]), null, 0, {}, NOW).longestWindow).toEqual(monthly)
  })

  test('uses the provider plan name for size and holds at each default cap or the owner cap', () => {
    for (const [name, size] of [['Max', 'big'], ['Pro', 'normal'], ['Free', 'small'], ['Plus', 'normal'], ['Demo tier', 'normal']] as const) {
      expect(planSize(name)).toBe(size)
      expect(planStanding(plan([win(99, 24)], { size }), null, 0, {}, NOW))
        .toMatchObject({ cap: 100, room: 1, held: false, outOfCredit: false })
      expect(planStanding(plan([win(100, 24)], { size }), null, 0, {}, NOW))
        .toMatchObject({ cap: 100, room: 0, held: true, outOfCredit: true })
    }
    expect(planStanding(plan([win(55, 24)]), null, 0, { caps: { 'spare-codex': 45 } }, NOW))
      .toMatchObject({ cap: 45, room: -10, held: true })
    expect(planStanding(plan([win(10, 24)]), null, 0, { caps: { 'spare-codex': 0 } }, NOW))
      .toMatchObject({ cap: 0, room: -10, held: true })
    expect(planStanding(plan([win(60, 24)], { size: 'small' }), null, 0, { caps: { 'spare-codex': 60 } }, NOW))
      .toMatchObject({ cap: 60, room: 0, held: true, outOfCredit: false })
  })

  test('exposes owner rank ahead of urgency, including the wildcard and the implicit end', () => {
    const slow = plan([win(40, 120)])
    const fast = plan([win(60, 2)], { name: 'work-claude' })
    const other = plan([win(60, 2)], { name: 'grok' })
    const settings = { order: ['spare-codex', '*', 'work-claude'] }
    const standings = [slow, other, fast].map(p => planStanding(p, null, 0, settings, NOW))
    expect(standings.map(s => s.rank)).toEqual([0, 1, 2])
    expect(standings.map(s => s.urgency)).toEqual([0.5, 20, 20])
    expect(planStanding(other, null, 0, { order: ['spare-codex', 'work-claude'] }, NOW).rank).toBe(2)
  })

  test('best plan becomes spare at 15 points behind pace as the injected clock advances', () => {
    const resetInHours = 168 * 0.25
    const best = plan([win(5, 1, '5-hour'), win(60, resetInHours + 0.125)], { best: true })
    const earlier = planStanding(best, null, 0, {}, NOW)
    expect(earlier.behind).toBeLessThan(15)
    expect(earlier.spareBestPlan).toBe(false)
    expect(planStanding(best, null, 0, {}, NOW + HOUR / 8)).toMatchObject({ behind: 15, spareBestPlan: true })
    expect(planStanding(best, null, 1, {}, NOW + HOUR / 8)).toMatchObject({ behind: 12, spareBestPlan: false })
    expect(planStanding({ ...best, best: false }, null, 0, {}, NOW + HOUR / 8).spareBestPlan).toBe(false)
  })

  test('reserves three points per open job across every window of the plan', () => {
    const running = plan([win(80, 2, '5-hour'), win(85, 24)])
    expect(planStanding(running, null, 0, {}, NOW)).toMatchObject({ room: 15, urgency: 15 / 24, held: false })
    expect(planStanding(running, null, 4, {}, NOW)).toMatchObject({ room: 3, held: false })
    expect(planStanding(running, null, 5, {}, NOW)).toMatchObject({ room: 0, urgency: 0, held: true, outOfCredit: false })
  })

  test('meter is unknown after 15 minutes, with one open job allowed and no spare capacity inferred', () => {
    const best = plan([win(0, 24)], { best: true })
    const boundary = NOW + CREDIT_READING_MAX_AGE_MS
    expect(planStanding(best, null, 0, {}, boundary).known).toBe(true)
    expect(planStanding(best, null, 0, {}, boundary + 1))
      .toMatchObject({ known: false, room: null, urgency: null, held: false, spareBestPlan: false })
    expect(planStanding(best, null, 1, {}, boundary + 1)).toMatchObject({ known: false, held: true, outOfCredit: false })
    expect(planStanding(plan([]), null, 0, {}, NOW)).toMatchObject({ known: false, held: false })
    expect(planStanding({ ...best, readAt: null }, null, 0, {}, NOW).known).toBe(false)
  })

  test('counts the Claude model window only for its route and the Gemini group for Antigravity', () => {
    const overall = win(40, 24)
    const claude = plan([overall, win(100, 24, '7-day', 'Claude Opus 4.5')], { tool: 'claude-code' })
    expect(planStanding(claude, 'claude-opus-4-5', 0, {}, NOW)).toMatchObject({ held: true, outOfCredit: true })
    expect(planStanding(claude, 'sonnet', 0, {}, NOW)).toMatchObject({ room: 60, held: false, outOfCredit: false })
    const agy = plan([overall, win(100, 2, '5-hour', 'Claude Models'), win(65, 24, '7-day', 'Gemini Models')], { tool: 'antigravity' })
    expect(planStanding(agy, null, 0, {}, NOW)).toMatchObject({ room: 35, held: false, outOfCredit: false })
    const grok = plan([win(100, 24, 'Monthly', 'SuperGrok')], { tool: 'grok' })
    expect(planStanding(grok, null, 0, {}, NOW)).toMatchObject({ known: true, held: true, outOfCredit: true })
  })

  test('drops a reset window and still honors a spent reading that has no reset time', () => {
    const fresh = win(20, 24)
    const reset = win(100, 0, '5-hour')
    expect(planStanding(plan([reset, fresh]), null, 0, {}, NOW)).toMatchObject({ room: 80, outOfCredit: false })
    const noReset = win(100, null)
    expect(planStanding(plan([noReset]), null, 0, {}, NOW))
      .toMatchObject({ known: true, held: true, outOfCredit: true, urgency: null, behind: null })
  })
})

describe('plan settings text', () => {
  test('parses order with a wildcard and reports every unknown name', () => {
    const known = ['spare-codex', 'grok', 'work-claude']
    expect(parsePlanOrder(' spare-codex, grok, *\nwork-claude, grok ', known))
      .toEqual({ order: ['spare-codex', 'grok', '*', 'work-claude'] })
    expect(parsePlanOrder('spare-codex, demo-typo, *, helperbot', known))
      .toEqual({ error: 'unknown plan names in PLAN_ORDER: "demo-typo", "helperbot"' })
    expect(parsePlanOrder('', known)).toEqual({ order: [] })
  })

  test('parses caps and rejects invalid assignments or percentages', () => {
    expect(parsePlanCaps('grok=50,\nwork-claude = 94.5, spare-codex=0'))
      .toEqual({ caps: { grok: 50, 'work-claude': 94.5, 'spare-codex': 0 } })
    for (const value of ['grok=', 'grok=-1', 'grok=101', 'grok=50=75', 'grok=word']) {
      expect(parsePlanCaps(value)).toHaveProperty('error')
    }
    expect(parsePlanCaps('')).toEqual({ caps: {} })
  })

  test('parses the hard-work list and plan names', () => {
    expect(parsePlanHardWork(' work-claude,\nspare-codex, work-claude ')).toEqual({ hardWork: ['work-claude', 'spare-codex'] })
    expect(parsePlanHardWork('')).toEqual({ hardWork: [] })
    expect(parsePlanHardWork('*')).toHaveProperty('error')
    expect(parsePlanNames('claude-code-123456789abc=work-claude,\ncodex-123456789abc = spare-codex'))
      .toEqual({ names: { 'claude-code-123456789abc': 'work-claude', 'codex-123456789abc': 'spare-codex' } })
    expect(parsePlanNames('')).toEqual({ names: {} })
    expect(parsePlanNames('codex-123456789abc=')).toHaveProperty('error')
    expect(parsePlanNames('grok-123456789abc=spare-codex,codex-123456789abc=spare-codex')).toHaveProperty('error')
  })

  test('parses API budget amount and expiry and rejects invalid dates and amounts', () => {
    expect(parseApiKeyBudget(' 25.50, ' + at(NOW + 36 * HOUR).slice(0, 10)))
      .toEqual({ budget: { amountUsd: 25.5, expiresAt: NOW + 36 * HOUR } })
    expect(parseApiKeyBudget('')).toEqual({ budget: null })
    for (const value of ['0, 2026-12-13', '-25, 2026-12-13', '25, 2026-02-30', '25, 2026-2-01', '25, word', '25']) {
      expect(parseApiKeyBudget(value)).toHaveProperty('error')
    }
  })
})
