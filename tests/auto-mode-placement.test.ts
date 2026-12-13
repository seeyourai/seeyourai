import { expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { jobRoutes, placementCandidates } from '../src/commands/job-routes.ts'
import { authDir } from '../src/lib/access/auth-store.ts'
import type { AiSetup } from '../src/lib/ai-setup/types.ts'
import type { ProviderLimitWindow } from '../src/lib/harness/provider-limit-window.ts'
import { buildAgentPackage } from '../src/lib/jobs/agent-package.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import type { Job } from '../src/lib/jobs/job-store.ts'
import { LOCAL_WORKER } from '../src/lib/jobs/local-jobs.ts'
import { readAutoMode, TIER_ROUTES } from '../src/lib/jobs/model-tiers.ts'
import { pickPlacement, type AutoPlacement, type PlacementCandidate, type PlacementRequest } from '../src/lib/jobs/placement.ts'
import { unmeteredPlanKey, type Plan } from '../src/lib/jobs/plan-capacity.ts'
import type { WorkerCommandService } from '../src/lib/jobs/worker-commands.ts'
import { consumeInvite, createInvite } from '../src/lib/jobs/worker-tokens.ts'
import { newWorkerKeys } from '../src/lib/jobs/worker-trust.ts'

const NOW = Date.parse('2026-12-01T14:40:00Z')
const HOUR = 3_600_000
const iso = (time: number) => new Date(time).toISOString()
const window = (pct: number, hoursLeft: number, group = ''): ProviderLimitWindow =>
  ({ pct, remainingPct: 100 - pct, resetsAt: iso(NOW + hoursLeft * HOUR), group, window: 'Weekly', windowLabel: '7-day' })
const pool = (name: string, tool: Plan['tool'], options: Partial<Plan> = {}): Plan =>
  ({ id: name, name, tool, computers: [], size: 'normal', best: false, readAt: iso(NOW), windows: [window(30, 120)], ...options })
const codex = pool('spare-codex', 'codex', { windows: [window(50, 2)] })
const grok = pool('demo-grok', 'grok')
const claude = pool('work-claude', 'claude-code', { size: 'big', best: true, windows: [window(90, 0.5)] })
const on = (plan: Plan, computer = 'demo-linux', options: Partial<PlacementCandidate> = {}): PlacementCandidate => {
  const h = plan.tool === 'claude-code' ? 'claude' : plan.tool
  return { computer, available: true, harnesses: [h], busy: 0, planIds: { [h]: plan.id }, ...options }
}
const state = (plans: Plan[], options: Partial<AutoPlacement> = {}): AutoPlacement => ({
  plans: new Map(plans.map(plan => [plan.id, plan])), openJobs: new Map(), settings: {}, now: NOW, ...options,
})
const workhorse = { tier: 'workhorse' }
const place = (plans: Plan[], options: Partial<AutoPlacement> = {}, request: PlacementRequest = workhorse) =>
  pickPlacement(request, plans.map(plan => on(plan)), TIER_ROUTES, state(plans, options))

test('AUTO_MODE is off by default and low credit reshuffles only in fixed mode', () => {
  expect([{}, { AUTO_MODE: 'off' }, { AUTO_MODE: 'yes' }, { AUTO_MODE: ' on ' }].map(readAutoMode)).toEqual([false, false, false, true])
  const low = { ...codex, windows: [window(93, 0.5)] }
  const candidates = [on(low, 'demo-linux', { lowCredit: { codex: '7% left' } }), on(grok)]
  expect(pickPlacement(workhorse, candidates)).toMatchObject({ harness: 'grok' })
  expect(pickPlacement(workhorse, candidates, TIER_ROUTES, state([low, grok], { settings: { caps: { [low.name]: 98 } } })))
    .toMatchObject({ harness: 'codex' })
})

test('urgency combines room and time, and the pick names the plan and reset', () => {
  expect(place([grok, codex], {}, { tier: 'small' })).toMatchObject({
    harness: 'codex', reason: expect.stringContaining('spare-codex resets at 16:40 UTC with 40% to use'),
  })
  const moreRoom = { ...grok, windows: [window(25, 3)] }
  expect(place([codex, moreRoom])).toMatchObject({ harness: 'grok' })
})

test('owner order wins over urgency and best-plan reservation, with and without a wildcard', () => {
  expect(place([codex, grok, claude], { settings: { order: [claude.name, grok.name] } })).toMatchObject({
    harness: 'claude', reason: expect.stringContaining('work-claude comes first in the plan order'),
  })
  expect(place([codex, grok, claude], { settings: { order: ['*', grok.name, claude.name] } })).toMatchObject({ harness: 'codex' })
  expect(place([codex, grok, claude], { settings: { order: [grok.name] } })).toMatchObject({ harness: 'grok' })
})

test('the cap blocks even the first-ranked plan, while a spent window remains out of credit', () => {
  const capped = { ...claude, windows: [window(95, 2)] }
  const options = { settings: { order: [claude.name] } }
  expect(place([capped, codex], options)).toMatchObject({
    harness: 'codex', reason: expect.stringContaining('work-claude kept at its cap of 95%'),
  })
  expect(place([capped], options)).toMatchObject({ ok: false, error: expect.stringContaining('work-claude kept at its cap of 95%') })
  expect(place([{ ...claude, windows: [window(100, 2, 'Opus')] }], {}, { tier: 'frontier' }))
    .toMatchObject({ ok: false, error: expect.stringContaining('work-claude is out of credit') })
})

test('Small and Workhorse reserve a best plan unless it is at least 15 points behind pace', () => {
  const hardWork = { ...claude, windows: [window(85, 0.5)] }
  const spare = { ...hardWork, windows: [window(83, 0.5)] }
  const slow = { ...codex, windows: [window(50, 120)] }
  for (const tier of ['small', 'workhorse']) {
    expect(place([hardWork, slow], {}, { tier })).toMatchObject({
      harness: 'codex', reason: expect.stringContaining('work-claude is kept for hard work'),
    })
    expect(place([spare, slow], {}, { tier })).toMatchObject({
      harness: 'claude', reason: expect.stringContaining('work-claude has spare capacity'),
    })
  }
  expect(place([hardWork, slow], {}, { tier: 'flagship' })).toMatchObject({ harness: 'claude', model: 'opus' })
  expect(place([hardWork])).toMatchObject({ harness: 'claude' })
})

test('known wins at the same rank, stale and small unknown plans can still run, and a second open job is held', () => {
  const stale = { ...codex, readAt: iso(NOW - 16 * 60_000) }
  expect(place([stale, grok])).toMatchObject({ harness: 'grok' })
  expect(place([stale, grok], { settings: { order: [stale.name] } })).toMatchObject({ harness: 'codex' })
  const small = { ...stale, size: 'small' as const }
  expect(place([small, claude])).toMatchObject({ harness: 'claude' })
  expect(place([small])).toMatchObject({ harness: 'codex', reason: expect.stringContaining('spare-codex has an unknown meter') })
  expect(place([stale], { openJobs: new Map([[stale.id, 1]]) })).toMatchObject({
    ok: false, error: expect.stringContaining('spare-codex has an unknown meter and a job already open'),
  })
})

test('all unknown falls back to fixed route order, while keeping the one-job hold', () => {
  const unknownPlans = [codex, grok].map(plan => ({ ...plan, windows: [] }))
  const settings = { order: [grok.name, codex.name] }
  expect(place(unknownPlans, { settings })).toMatchObject({
    harness: 'codex', reason: expect.stringContaining('using the fixed route order'),
  })
  expect(place(unknownPlans, { settings, openJobs: new Map([[codex.id, 1]]) })).toMatchObject({ harness: 'grok' })
})

test('routes without a plan sort after metered plans and hold one job per computer and tool', () => {
  const unmetered = on(codex, 'demo-linux', { planIds: {} })
  const choose = (candidates: PlacementCandidate[], openJobs = new Map<string, number>()) =>
    pickPlacement(workhorse, candidates, TIER_ROUTES, state([claude], { openJobs }))
  expect(choose([unmetered, on(claude)])).toMatchObject({ harness: 'claude' })
  expect(choose([unmetered, on(grok, 'demo-linux', { planIds: {} })])).toMatchObject({
    harness: 'codex', reason: expect.stringContaining('using the fixed route order'),
  })
  const occupied = new Map([[unmeteredPlanKey('demo-linux', 'codex'), 1]])
  expect(choose([unmetered], occupied)).toMatchObject({
    ok: false, error: expect.stringContaining('Codex on demo-linux has no meter and a job already open'),
  })
  expect(choose([unmetered, { ...unmetered, computer: 'demo-host' }], occupied)).toMatchObject({ computer: 'demo-host', harness: 'codex' })
  expect(choose([unmetered, on(grok, 'demo-linux', { planIds: {} })], occupied)).toMatchObject({ computer: 'demo-linux', harness: 'grok' })
  expect(pickPlacement(workhorse, [unmetered])).toMatchObject({ harness: 'codex' })
})

test('shared plan reservations change urgency and skip every computer at the cap', () => {
  const candidates = [on(codex, 'demo-host'), on(codex, 'demo-linux'), on(grok)]
  const close = { ...grok, windows: [window(51, 2)] }
  expect(pickPlacement(workhorse, candidates, TIER_ROUTES, state([codex, close]))).toMatchObject({ harness: 'codex' })
  expect(pickPlacement(workhorse, candidates, TIER_ROUTES, state([codex, close], { openJobs: new Map([[codex.id, 1]]) })))
    .toMatchObject({ harness: 'grok' })
  expect(pickPlacement(workhorse, candidates, TIER_ROUTES, state([codex, grok], { openJobs: new Map([[codex.id, 13]]) })))
    .toMatchObject({ harness: 'codex' })
  expect(pickPlacement(workhorse, candidates, TIER_ROUTES, state([codex, grok], { openJobs: new Map([[codex.id, 14]]) })))
    .toMatchObject({ harness: 'grok', reason: expect.stringContaining('spare-codex kept at its cap of 90%') })
})

test('equal plan standing uses worker, load, and name across routes', () => {
  const equal = { ...grok, windows: codex.windows }
  const candidates = [on(codex, LOCAL_WORKER, { local: true }), on(codex, 'demo-mac', { busy: 2 }),
    on(codex, 'demo-host', { busy: 3 }), on(equal, 'demo-linux', { busy: 2 })]
  const auto = state([codex, equal])
  expect(pickPlacement(workhorse, candidates, TIER_ROUTES, auto)).toMatchObject({ computer: 'demo-linux', harness: 'grok' })
  expect(pickPlacement(workhorse, candidates.slice(0, 3), TIER_ROUTES, auto)).toMatchObject({ computer: 'demo-mac' })
})

test('computers sharing one plan use the pooled meter even if an older snapshot showed it spent', () => {
  const earlier = on(codex, 'demo-host', { outOfCredit: { codex: 'out of credit' } })
  expect(pickPlacement(workhorse, [earlier, on(codex, 'demo-linux')], TIER_ROUTES, state([codex])))
    .toMatchObject({ computer: 'demo-host', harness: 'codex' })
})

test('eligibility, tier ladder, availability, and named routes still apply', () => {
  const high = on(claude, 'demo-host', { models: { claude: ['opus'] } })
  const available = on(grok)
  const away = on(codex, 'demo-mac', { available: false, queueable: true })
  const signedOut = on(codex, 'demo-host', { signedOut: { codex: true } })
  const auto = state([claude, codex, grok], { settings: { order: [claude.name, codex.name] } })
  expect(pickPlacement(workhorse, [high, away, signedOut, available], TIER_ROUTES, auto))
    .toMatchObject({ harness: 'grok', tier: 'workhorse' })
  expect(pickPlacement(workhorse, [high, away], TIER_ROUTES, auto)).toMatchObject({ harness: 'claude', tier: 'flagship' })
  expect(pickPlacement(workhorse, [away], TIER_ROUTES, auto)).toMatchObject({ reason: expect.stringContaining('waits in its queue') })
  expect(pickPlacement({ ...workhorse, harness: 'grok' }, [on(codex), available], TIER_ROUTES, auto)).toMatchObject({ harness: 'grok' })
  expect(pickPlacement({ model: 'opus' }, [high], TIER_ROUTES, state([claude], { settings: { caps: { [claude.name]: 0 } } })))
    .toMatchObject({ harness: 'claude', model: 'opus' })
})

test('install config and the real job routes share a plan id and reserve queued jobs across computers', async () => {
  const home = await mkdtemp(join(tmpdir(), 'syai-auto-place-'))
  try {
    const dir = authDir(home)
    const invite = await createInvite(dir, 'demo-linux', NOW)
    if (!invite.ok) throw new Error(invite.error)
    const enrolled = await consumeInvite(dir, invite.token, { nodeId: 'demo-linux', publicKey: newWorkerKeys().publicKey }, NOW)
    if (!enrolled.ok) throw new Error(enrolled.error)
    const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null, now: () => NOW, localEnabled: async () => true })
    const report: AiSetup = {
      computer: 'demo-host', readAt: iso(NOW), tools: [{
        id: 'claude-code', installed: { version: null }, signedIn: { account: 'demo-account', plan: 'Max' },
        usage: null, models: [],
      }],
    }
    const workerCommands = {
      cachedInfo: async () => ({
        connected: true, lastSeen: NOW, info: {
          harnesses: { claude: true }, aiSetup: { ...report, computer: 'demo-linux' },
        },
      }),
    } as unknown as WorkerCommandService
    const opts = {
      seeyouraiHome: home, jobs, identify: async () => null, now: () => NOW,
      readAiSetup: async () => report, localBrowser: async () => false, workerCommands,
    }
    const request = async (path: string) => {
      const req = new Request(`http://demo-host${path}`, { method: 'POST', body: JSON.stringify({ tier: 'workhorse', prompt: 'example task' }) })
      return (await jobRoutes(req, new URL(req.url), { via: 'session', access: 'full', signIn: true }, opts))!
    }
    const config = join(home, 'config')
    await writeFile(config, 'AUTO_MODE=on\n')
    const [local, worker] = await placementCandidates(opts)
    const id = local?.planIds?.claude
    expect(id).toMatch(/^claude-code-[0-9a-f]{12}$/)
    expect(worker?.planIds?.claude).toBe(id)
    await writeFile(config, `AUTO_MODE=on\nTIER_ROUTES_WORKHORSE=claude:sonnet\nPLAN_NAMES=${id}=work-claude\nPLAN_ORDER=work-claude, *\n`)
    const preview = await (await request('/api/jobs/placement')).json()
    expect(preview).toMatchObject({
      computer: 'demo-linux', reason: expect.stringContaining('work-claude has an unknown meter'),
    })
    expect(JSON.stringify(preview)).not.toContain('demo-account')
    const starts = await Promise.all([request('/api/jobs'), request('/api/jobs')])
    expect(starts.map(r => r.status).sort()).toEqual([201, 409])
    const refusal = starts.find(r => r.status === 409)!
    expect(await refusal.json()).toMatchObject({ error: expect.stringContaining('work-claude has an unknown meter and a job already open') })
    expect(await jobs.list()).toHaveLength(1)
    report.tools[0]!.usage = [window(80, 2)]
    await writeFile(config, `AUTO_MODE=on\nPLAN_NAMES=${id}=work-claude\nPLAN_CAPS=work-claude=82\n`)
    expect(await (await request('/api/jobs/placement')).json()).toMatchObject({
      ok: false, why: expect.stringContaining('work-claude kept at its cap of 82%'),
    })
    await writeFile(config, 'AUTO_MODE=off\n')
    expect(await (await request('/api/jobs/placement')).json()).toMatchObject({ ok: true, computer: 'demo-linux' })
    await writeFile(config, 'AUTO_MODE=on\nPLAN_ORDER=demo-typo\n')
    // A name not seen now is skipped at placement (reported when the setting is saved, slice 4), never a refusal of every job.
    expect(await (await request('/api/jobs/placement')).json()).toMatchObject({ ok: true, computer: 'demo-linux' })

    const create = jobs.create
    jobs.create = async () => { throw new Error('example save failure') }
    try {
      await expect(request('/api/jobs')).rejects.toThrow('example save failure')
    } finally {
      jobs.create = create
    }
    expect((await request('/api/jobs')).status).toBe(201)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('a slow package build leaves another auto start free to take an unmetered slot', async () => {
  const home = await mkdtemp(join(tmpdir(), 'syai-auto-package-'))
  const building = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let slow: Promise<Response> | undefined
  let fast: Promise<Response> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const botsDir = join(home, 'bots')
    const botDir = join(home, 'brains', 'helperbot')
    await mkdir(botsDir, { recursive: true })
    await mkdir(botDir, { recursive: true })
    await writeFile(join(botDir, 'AGENTS.md'), '# helperbot\n')
    await writeFile(join(botsDir, 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n`)
    await writeFile(join(home, 'config'), 'AUTO_MODE=on\nTIER_ROUTES_WORKHORSE=claude:sonnet\n')
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => botDir, now: () => NOW, localEnabled: async () => true })
    const report: AiSetup = {
      computer: 'demo-host', readAt: iso(NOW), tools: [{
        id: 'claude-code', installed: { version: null }, signedIn: { account: null, plan: 'API Key' },
        usage: null, models: [],
      }],
    }
    const opts = {
      seeyouraiHome: home, botsDir, jobs, identify: async () => null, now: () => NOW,
      readAiSetup: async () => report, localBrowser: async () => false,
      buildPackage: async (...args: Parameters<typeof buildAgentPackage>) => {
        building.resolve()
        await release.promise
        return buildAgentPackage(...args)
      },
    }
    const start = async (bot?: string, runner?: 'agent-sdk') => {
      const req = new Request('http://demo-host/api/jobs', {
        method: 'POST', body: JSON.stringify({ bot, runner, tier: 'workhorse', prompt: 'example task' }),
      })
      return (await jobRoutes(req, new URL(req.url), { via: 'session', access: 'full', signIn: true }, opts))!
    }
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('the second start did not finish while the package was paused')), 3000)
    })
    slow = start('helperbot')
    await Promise.race([building.promise, slow.then(r => { throw new Error(`the package build did not start (HTTP ${r.status})`) }), deadline])
    fast = start(undefined, 'agent-sdk')
    const second = await Promise.race([fast, deadline])
    expect(second.status).toBe(201)
    const { job } = (await second.json()) as { job: Job }
    expect(job.billing).toBe('api-key')
    release.resolve()
    const first = await slow
    expect(first.status).toBe(409)
    expect(await first.json()).toMatchObject({ error: expect.stringContaining('Claude Code on this computer has no meter and a job already open') })
    expect(await jobs.list()).toHaveLength(1)

    await jobs.cancel(job.id)
    const third = await start('helperbot')
    expect(third.status).toBe(201)
    const saved = ((await third.json()) as { job: Job }).job
    const claim = await jobs.claimNext(LOCAL_WORKER, 0, 1, { package: true, packageV2: true, tools: true })
    expect(claim?.job.id).toBe(saved.id)
    expect(await jobs.getPackage(saved.id, LOCAL_WORKER, claim!.jobKey)).toBeInstanceOf(Buffer)
  } finally {
    clearTimeout(timer)
    release.resolve()
    await Promise.allSettled([slow, fast])
    await rm(home, { recursive: true, force: true })
  }
})
