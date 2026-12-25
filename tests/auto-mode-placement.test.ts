import { expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readThread } from '../src/chat/store.ts'
import type { RouteCtx } from '../src/access/require.ts'
import { authDir } from '../src/access/auth-store.ts'
import { AI_TOOLS, type AiSetup } from '../src/ai-setup/types.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import type { ProviderLimitWindow } from '../src/plan/provider-limit-window.ts'
import { changeBoard, loadBoard } from '../src/board/store.ts'
import { alertClock } from '../src/lib/core/alert-clock.ts'
import { buildAgentPackage } from '../src/link/agent-package.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { computerKeyFile } from '../src/workers/job-key.ts'
import type { Job } from '../src/workers/job-store.ts'
import { LOCAL_WORKER } from '../src/workers/local-jobs.ts'
import { readAutoMode, TIER_ROUTES } from '../src/workers/model-tiers.ts'
import { pickPlacement, type AutoPlacement, type PlacementCandidate, type PlacementRequest } from '../src/workers/placement.ts'
import { apiKeyPlan, parseApiKeyBudget, plansFromAiSetup, planStanding, unmeteredPlanKey, type Plan } from '../src/workers/plan-capacity.ts'
import { planNotices } from '../src/workers/plan-notice.ts'
import { parseWorkerInfo, type WorkerCommandService } from '../src/workers/worker-commands.ts'
import { consumeInvite, createInvite } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import { placementCandidates } from '../src/workers/job-placement.ts'
import { asBefore } from '../src/workers/job-setup-move.ts'
import { startQueuedJob } from '../src/workers/job-start.ts'
import { botEnvPath, botsDirOf } from '../src/lib/core/declared.ts'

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
  expect(pickPlacement(workhorse, candidates, TIER_ROUTES, state([low, grok])))
    .toMatchObject({ harness: 'codex' })
})

test('urgency combines room and time, and the pick names the plan and reset', () => {
  expect(place([grok, codex], {}, { tier: 'small' })).toMatchObject({
    harness: 'codex', reason: expect.stringContaining('spare-codex resets at 16:40 UTC with 50% to use'),
  })
  const moreRoom = { ...grok, windows: [window(22, 3)] }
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
  const options = { settings: { order: [claude.name], caps: { [claude.name]: 95 } } }
  expect(place([capped])).toMatchObject({ harness: 'claude' })
  expect(place([capped, codex], options)).toMatchObject({
    harness: 'codex', reason: expect.stringContaining('work-claude kept at its cap of 95%'),
  })
  expect(place([capped], options)).toMatchObject({ ok: false, error: expect.stringContaining('work-claude kept at its cap of 95%') })
  expect(place([{ ...claude, windows: [window(100, 2, 'Opus')] }], {}, { tier: 'frontier' }))
    .toMatchObject({ ok: false, error: expect.stringContaining('work-claude is out of credit') })
})

test('plan notices use the last blocking reset, dedupe shared pools, and describe a waiting fallback', () => {
  const spent = { ...codex, windows: [window(100, 1), window(100, 2)] }
  const ready = { ...claude, windows: [window(30, 2)] }
  const candidates = [on(spent, 'demo-host'), on(spent, 'demo-mac'), on(ready, 'demo-linux', { available: false, queueable: true })]
  const pick = pickPlacement(workhorse, candidates, TIER_ROUTES, state([spent, ready]))
  const clock = alertClock({ ALERT_TIMEZONE: 'America/Denver' })
  const [notice, ...extra] = planNotices(pick, new Set(), NOW, clock)
  expect(extra).toEqual([])
  expect(notice).toMatchObject({
    reset: NOW + 2 * HOUR,
    text: 'Plan limit — spare-codex is out of credit. The plan is due back Tue 12/1 9:40am MT. The job is waiting for work-claude on demo-linux instead.',
  })
  expect(planNotices(pick, new Set([notice!.key]), NOW, clock)).toEqual([])
  expect(planNotices(pick, new Set(), NOW + 2 * HOUR, clock)).toEqual([])
  const unknown = { ...ready, windows: [] }
  const mixed = place([spent, unknown], { openJobs: new Map([[unknown.id, 1]]) })
  expect(mixed.ok).toBe(false)
  expect(planNotices(mixed, new Set(), NOW, clock)).toEqual([])
})

test('a model-specific limit explains the fallback within the same plan', () => {
  const limited = { ...claude, windows: [window(30, 3), { ...window(100, 1, 'Sonnet'), resetsAt: null }] }
  const pick = pickPlacement(workhorse, [on(limited)], {
    ...TIER_ROUTES, workhorse: [{ harness: 'claude', model: 'sonnet' }],
  }, state([limited]))
  expect(planNotices(pick, new Set(), NOW, alertClock())).toMatchObject([{
    reset: null,
    text: 'Plan limit — work-claude is out of credit for sonnet. The meter did not report a reset time. The job was routed to work-claude (opus) on demo-linux instead.',
  }])
})

test('real auto starts notify the agent and card once per window across job service restarts', async () => {
  const home = await mkdtemp(join(tmpdir(), 'syai-plan-notice-'))
  try {
    const bot = 'helperbot'
    const botDir = join(home, 'checkouts', bot)
    await mkdir(join(home, 'bots'))
    await mkdir(botDir, { recursive: true })
    await writeFile(join(botDir, 'AGENTS.md'), '# helperbot\n')
    await writeFile(join(home, 'bots', `${bot}.env`), 'ALERT_TIMEZONE=America/Denver\n')
    await changeBoard(botDir, { action: 'add', title: 'Example work' }, new Date(NOW), undefined, { bot })
    await changeBoard(botDir, { action: 'add', title: 'Example queued work' }, new Date(NOW), undefined, { bot })
    const board = () => loadBoard(botDir, bot)
    const first = (await board()).tasks.find(t => t.title === 'Example work')!.id
    const second = (await board()).tasks.find(t => t.title === 'Example queued work')!.id
    let now = NOW
    let codexWindow = window(90, 2)
    let claudeWindow = window(30, 5)
    const report = (computer: string): AiSetup => ({
      computer, readAt: iso(now),
      tools: AI_TOOLS.map(id => ({
        id, installed: { version: null },
        signedIn: id === (computer === LOCAL_WORKER ? 'claude-code' : 'codex') ? { account: null, plan: 'Plus' } : null,
        usage: id === 'codex' ? [codexWindow] : id === 'claude-code' ? [claudeWindow] : null, models: [],
      })),
    })
    const plans = await plansFromAiSetup([report(LOCAL_WORKER), report('demo-linux')])
    const codexId = plans.find(p => p.tool === 'codex')!.id
    const claudeId = plans.find(p => p.tool === 'claude-code')!.id
    const configure = (mode: 'on' | 'off') => writeFile(join(home, 'config'), [
      `AUTO_MODE=${mode}`, 'TIER_ROUTES_WORKHORSE=claude:sonnet,codex',
      `PLAN_NAMES=${codexId}=spare-codex,${claudeId}=work-claude`, 'PLAN_CAPS=spare-codex=90',
    ].join('\n'))
    const clock = () => now
    const auth = authDir(home)
    const invite = await createInvite(auth, 'demo-linux', now)
    if (!invite.ok) throw new Error(invite.error)
    const enrolled = await consumeInvite(auth, invite.token, { nodeId: 'demo-linux', publicKey: newWorkerKeys().publicKey }, now)
    if (!enrolled.ok) throw new Error(enrolled.error)
    const workerCommands = {
      cachedInfo: async () => ({
        connected: true, lastSeen: now, info: parseWorkerInfo({
          version: 'demo', os: { platform: 'Linux', release: 'demo', arch: 'x64' }, cpuCores: 1,
          memory: { totalBytes: 100, freeBytes: 50 }, disk: null, agents: [], uptimeSec: 0, collectedAt: now,
          harnesses: { claude: false, antigravity: false, grok: false, codex: true, ollama: false }, aiSetup: report('demo-linux'),
        }),
      }),
    } as unknown as WorkerCommandService
    const service = () => createJobService({ home, authDirPath: auth, botDir: async () => botDir, now: clock, localEnabled: async () => true })
    const opts = {
      seeyouraiHome: home, jobs: service(), identify: async () => null, now: clock,
      readAiSetup: async () => report(LOCAL_WORKER), localBrowser: async () => false, workerCommands,
    }
    const start = async (path: string, card?: string) => {
      const req = new Request(`http://demo-host${path}`, {
        method: 'POST', body: JSON.stringify({ bot, card, tier: 'workhorse', prompt: 'example task' }),
      })
      return (await jobRoutes(req, new URL(req.url), { via: 'session', access: 'full', signIn: true }, opts))!
    }
    const chat = () => readThread(home, bot, 'main', 0)
    const notes = async (id: string) => (await board()).tasks.find(t => t.id === id)!.comments.filter(c => c.author === 'Auto mode')
    const statePath = join(home, 'plan-notices.json')
    await configure('off')
    expect((await start('/api/jobs')).status).toBe(201)
    expect(await Bun.file(statePath).exists()).toBe(false)

    await configure('on')
    expect(await (await start('/api/jobs/placement', first)).json()).toMatchObject({
      ok: true, harness: 'claude', reason: expect.stringContaining('spare-codex kept at its cap of 90%'),
    })
    expect(await Bun.file(statePath).exists()).toBe(false)
    expect((await start('/api/jobs/run-now', first)).status).toBe(201)
    const [notice] = await chat()
    expect(notice).toMatchObject({
      id: expect.stringMatching(/^[a-f0-9]{16}$/), direction: 'out', ts: iso(NOW),
      text: 'Plan limit — spare-codex is at its 90% cap. The plan is due back Tue 12/1 9:40am MT. The job was routed to work-claude on this computer instead.',
    })
    expect(await notes(first)).toMatchObject([{ body: notice!.text }])

    opts.jobs = service()
    expect((await start('/api/jobs')).status).toBe(201)
    expect(await chat()).toEqual([notice!])

    now += 2 * HOUR
    codexWindow = window(100, 4)
    claudeWindow = window(100, 5)
    const queue = () => startQueuedJob(opts, bot, second, { queue: 'q-example', apiKey: false })
    const refusals = await Promise.all([queue(), queue()])
    expect(refusals.every(r => !r.ok)).toBe(true)
    const messages = await chat()
    expect(messages).toHaveLength(3)
    expect(messages.slice(1).map(m => m.text)).toEqual(expect.arrayContaining([
      expect.stringContaining('work-claude is out of credit'),
      expect.stringContaining('spare-codex is out of credit'),
    ]))
    expect(messages.slice(1).every(m => m.text.includes('The job was refused because all eligible plans'))).toBe(true)
    expect((await notes(second)).map(c => c.body)).toEqual(messages.slice(1).map(m => m.text))
    expect(Object.keys(JSON.parse(await readFile(statePath, 'utf8')))).toHaveLength(2)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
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
  expect(place([hardWork])).toMatchObject({ harness: 'claude' })
})

test('Small and Workhorse use a known small plan first after holds and owner rank', () => {
  const small = { ...codex, size: 'small' as const, windows: [window(99, 120)] }
  const normal = { ...grok, windows: [window(10, 1)] }
  for (const tier of ['small', 'workhorse']) {
    expect(place([normal, claude, small], {}, { tier })).toMatchObject({
      harness: 'codex', reason: expect.stringContaining('spare-codex is a small plan used first'),
    })
    expect(place([normal, claude, small], { settings: { order: [normal.name] } }, { tier }))
      .toMatchObject({ harness: 'grok' })
    expect(place([normal, claude, small], { settings: { caps: { [small.name]: 99 } } }, { tier }))
      .toMatchObject({ harness: 'grok', reason: expect.stringContaining('spare-codex kept at its cap of 99%') })
  }
})

test('Flagship and Frontier prefer the best plans after holds and owner rank', () => {
  const another = pool('spare-claude', 'claude-code', { size: 'small', windows: [window(10, 0.5)] })
  const best = { ...claude, windows: [window(90, 24)] }
  const candidates = [on(best, 'demo-linux', { busy: 1 }), on(another, 'demo-host')]
  for (const tier of ['flagship', 'frontier']) {
    const pick = (options: Partial<AutoPlacement> = {}) =>
      pickPlacement({ tier }, candidates, TIER_ROUTES, state([best, another], options))
    expect(pick()).toMatchObject({
      tier, computer: 'demo-linux', reason: expect.stringContaining('work-claude is preferred for hard work'),
    })
    expect(pick({ settings: { order: [another.name] } })).toMatchObject({ tier, computer: 'demo-host' })
    expect(pick({ settings: { caps: { [best.name]: 90 }, order: [best.name] } })).toMatchObject({ tier, computer: 'demo-host' })
    expect(pick({ settings: { hardWork: [best.name, another.name] } })).toMatchObject({ tier, computer: 'demo-host' })
    expect(pickPlacement({ tier }, candidates)).toMatchObject({ tier, computer: 'demo-host' })
  }
  const unknown = [claude, codex].map(plan => ({ ...plan, windows: [] }))
  expect(place(unknown, { settings: { hardWork: [codex.name] } }, { tier: 'flagship' }))
    .toMatchObject({ harness: 'codex', tier: 'flagship' })
})

test('known wins at the same rank, stale and small unknown plans can still run, and a second open job is held', () => {
  const stale = { ...codex, readAt: iso(NOW - 16 * 60_000) }
  expect(place([stale, grok])).toMatchObject({ harness: 'grok' })
  expect(place([stale, grok], { settings: { order: [stale.name] } })).toMatchObject({ harness: 'codex' })
  const small = { ...stale, size: 'small' as const }
  expect(place([small, claude])).toMatchObject({ harness: 'claude' })
  expect(place([small])).toMatchObject({ harness: 'codex', reason: expect.stringContaining('spare-codex has an unknown meter') })
  expect(place([small], { openJobs: new Map([[small.id, 1]]) })).toMatchObject({
    ok: false, error: expect.stringContaining('spare-codex has an unknown meter and a job already open'),
  })
})

test('all unknown keeps owner rank and the one-job hold, with fixed route order for ties', () => {
  const unknownPlans = [codex, grok].map(plan => ({ ...plan, windows: [] }))
  const settings = { order: [grok.name, codex.name] }
  expect(place(unknownPlans, { settings })).toMatchObject({
    harness: 'grok', reason: expect.stringContaining('demo-grok comes first in the plan order'),
  })
  expect(place(unknownPlans, { settings, openJobs: new Map([[grok.id, 1]]) })).toMatchObject({ harness: 'codex' })
  expect(place(unknownPlans, { settings: { order: ['*'] } })).toMatchObject({
    harness: 'codex', reason: expect.stringContaining('using the fixed route order'),
  })
})

test('all unknown puts a small plan last within its owner rank', () => {
  const small = { ...codex, windows: [], size: 'small' as const }
  const other = { ...grok, windows: [] }
  expect(place([small, other])).toMatchObject({
    harness: 'grok', reason: expect.stringContaining('spare-codex is a small plan with an unknown meter'),
  })
  expect(place([small, other], { settings: { order: [small.name] } })).toMatchObject({ harness: 'codex' })
  expect(place([small, other], { openJobs: new Map([[other.id, 1]]) })).toMatchObject({ harness: 'codex' })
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
  expect(pickPlacement(workhorse, candidates, TIER_ROUTES, state([codex, grok], { openJobs: new Map([[codex.id, 16]]) })))
    .toMatchObject({ harness: 'codex' })
  expect(pickPlacement(workhorse, candidates, TIER_ROUTES, state([codex, grok], { openJobs: new Map([[codex.id, 17]]) })))
    .toMatchObject({ harness: 'grok', reason: expect.stringContaining('spare-codex kept at its cap of 100%') })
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

test('the API-key window sums billed jobs since the start and uses expiry for its reset and pace', () => {
  const parsed = parseApiKeyBudget('20, 2026-12-02, 2026-12-01')
  if (!('budget' in parsed) || !parsed.budget) throw new Error('expected a budget')
  const start = Date.parse('2026-12-01')
  const expiry = Date.parse('2026-12-02')
  const costs: Pick<Job, 'billing' | 'createdAt' | 'costUsd'>[] = [
    { billing: 'api-key', createdAt: start - 1, costUsd: 60 },
    { billing: 'api-key', createdAt: start, costUsd: 3 },
    { billing: 'api-key', createdAt: NOW, costUsd: 2 },
    { billing: 'api-key', createdAt: NOW },
    { billing: 'api-key', createdAt: NOW + 1, costUsd: 60 },
    { createdAt: NOW, costUsd: 60 },
  ]
  const build = (now: number) => apiKeyPlan(parsed.budget!, costs, ['demo-linux'], {}, now)
  const plan = build(NOW)!
  expect(plan).toMatchObject({ id: 'api-key', runner: 'agent-sdk', size: 'small',
    windows: [{ pct: 25, remainingPct: 75, resetsAt: iso(expiry), durationMs: 24 * HOUR }] })
  expect(planStanding(plan, 'sonnet', 0, {}, NOW).behind).toBeCloseTo((NOW - start) / (expiry - start) * 100 - 25)
  expect(planStanding(plan, 'sonnet', 0, { caps: { 'api-key': 25 } }, NOW)).toMatchObject({ held: true, outOfCredit: false })
  expect(planStanding(plan, 'sonnet', 0, {}, NOW)).toMatchObject({ held: false, room: 75 })
  expect(build(start - 1)).toBeNull()
  expect(build(expiry)).toBeNull()
  expect(build(expiry + 1)).toBeNull()
  const decimal = apiKeyPlan({ ...parsed.budget, amountUsd: 1.6 },
    [0.1, 0.7].map(costUsd => ({ billing: 'api-key', createdAt: NOW, costUsd })), [], {}, NOW)!
  expect(planStanding(decimal, 'sonnet', 0, { caps: { 'api-key': 50 } }, NOW)).toMatchObject({ held: true, room: 0 })
})

const keyBudget = (hoursLeft: number, windowHours: number) => {
  const expiresAt = NOW + hoursLeft * HOUR
  return apiKeyPlan({ amountUsd: 20, expiresAt, startsAt: expiresAt - windowHours * HOUR },
    [{ billing: 'api-key', createdAt: NOW, costUsd: 5 }], ['demo-linux'], {}, NOW)!
}

const keyWorkhorse = { ...workhorse, allowApiKey: true }

test('api-key is held while a subscription can run the tier, even with first owner rank', () => {
  const key = keyBudget(48, 72)
  const choose = (plan: Plan) => pickPlacement(keyWorkhorse, [on(plan)], TIER_ROUTES,
    state([plan, key], { settings: { order: [key.name] } }))
  const pick = choose(claude)
  expect(pick).toMatchObject({
    reason: expect.stringContaining('api-key is kept until the subscription plans for this tier are used up'),
  })
  expect(pick).not.toHaveProperty('runner')
  expect(choose({ ...claude, windows: [] })).not.toHaveProperty('runner')
})

test('api-key can run when all subscriptions for the tier are out, held, or unavailable', () => {
  const key = keyBudget(48, 72)
  const spent = { ...claude, windows: [window(100, 2)] }
  const spentCodex = { ...codex, windows: spent.windows }
  expect(pickPlacement(keyWorkhorse, [on(spent), on(spentCodex)], TIER_ROUTES, state([spent, spentCodex, key]))).toMatchObject({
    tier: 'workhorse', runner: 'agent-sdk',
    reason: expect.stringContaining('spare-codex is out of credit'),
  })
  expect(pickPlacement(keyWorkhorse, [on(spent), on(codex, 'demo-host', { available: false, queueable: true }), on(grok)],
    TIER_ROUTES, state([spent, codex, grok, key], { settings: { caps: { [grok.name]: 30 } } })))
    .toMatchObject({ tier: 'workhorse', runner: 'agent-sdk', reason: expect.stringContaining('work-claude is out of credit') })
})

test('api-key takes precedence inside the deadline for both short and long budget windows', () => {
  for (const [hoursLeft, windowHours] of [[24, 72], [48, 240]] as const) {
    const choose = (key: Plan) => pickPlacement(keyWorkhorse, [on(claude)], TIER_ROUTES,
      state([claude, key], { settings: { order: [claude.name] } }))
    const atDeadline = keyBudget(hoursLeft, windowHours)
    const outside = keyBudget(hoursLeft + 1 / HOUR, windowHours)
    expect(choose(outside)).not.toHaveProperty('runner')
    expect(choose(atDeadline)).toMatchObject({
      runner: 'agent-sdk',
      reason: expect.stringMatching(/^api-key expires at .* UTC with 75% left, so it is used now/),
    })
  }
})

test('owner tier starts can spend the API-key plan, while agent starts and fixed mode use their existing routes', async () => {
  const home = await mkdtemp(join(tmpdir(), 'syai-auto-budget-'))
  try {
    let now = NOW
    const dir = authDir(home)
    const invite = await createInvite(dir, 'demo-linux', now)
    if (!invite.ok) throw new Error(invite.error)
    const enrolled = await consumeInvite(dir, invite.token, { nodeId: 'demo-linux', publicKey: newWorkerKeys().publicKey }, now)
    if (!enrolled.ok) throw new Error(enrolled.error)
    const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null, now: () => now, localEnabled: async () => true })
    const report: AiSetup = {
      computer: 'demo-linux', readAt: iso(now), tools: [{
        id: 'claude-code', installed: { version: null }, signedIn: { account: 'demo-account', plan: 'Max' },
        usage: [window(30, 2)], models: [],
      }],
    }
    let jobsApiKey = true
    let claudeAccounts: object[] | undefined
    const workerCommands = {
      cachedInfo: async () => ({ connected: true, lastSeen: now, info: parseWorkerInfo({
        version: 'demo', os: { platform: 'Linux', release: 'demo', arch: 'x64' }, cpuCores: 1,
        memory: { totalBytes: 100, freeBytes: 50 }, disk: null, agents: [], uptimeSec: 0, collectedAt: now,
        harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false },
        aiSetup: { ...report, tools: AI_TOOLS.map(id => report.tools.find(t => t.id === id)
          ?? { id, installed: null, signedIn: null, usage: null, models: [] }) },
        jobsApiKey, ...(claudeAccounts ? { claudeAccounts, claudeNext: false } : {}),
      }) }),
    } as unknown as WorkerCommandService
    const opts = {
      seeyouraiHome: home, jobs, identify: async () => null, now: () => now,
      readAiSetup: async () => ({ ...report, computer: 'demo-host', tools: [{ ...report.tools[0]!, signedIn: null }] }),
      localBrowser: async () => false, workerCommands,
    }
    const owner: RouteCtx = { via: 'session', access: 'full', signIn: true }
    const agent: RouteCtx = { via: 'loopback', access: 'full' }
    const send = async (path: string, ctx = owner, extra = {}) => {
      const req = new Request(`http://demo-host${path}`, { method: 'POST',
        body: JSON.stringify({ tier: 'workhorse', prompt: 'example task', ...extra }) })
      return (await jobRoutes(req, new URL(req.url), ctx, opts))!
    }
    const configure = (mode: 'on' | 'off', cap = 50) => writeFile(join(home, 'config'),
      `AUTO_MODE=${mode}\nAPI_KEY_BUDGET=10, 2026-12-02, 2026-12-01\nPLAN_ORDER=api-key\nPLAN_CAPS=api-key=${cap}\nTIER_ROUTES_WORKHORSE=claude:sonnet\n`)
    const preview = async (ctx = owner, extra = {}) => (await send('/api/jobs/placement', ctx, extra)).json()
    const record = async (costUsd: number, extra = {}) => {
      const response = await send('/api/jobs', owner, extra)
      expect(response.status).toBe(201)
      const { job } = await response.json() as { job: Job }
      const claim = await jobs.claimNext('demo-linux', 0, 1, { sdk: true })
      expect(claim?.job.id).toBe(job.id)
      expect((await jobs.finish(job.id, 'demo-linux', claim!.jobKey, { status: 'done', costUsd })).ok).toBe(true)
      return claim!.job
    }

    await configure('on')
    // Every Claude account there is switched off: nothing on a plan starts there, but a job on the API key uses none of them.
    claudeAccounts = [{ id: 'first', name: 'main', first: true, primary: false, on: false, signedIn: null, plan: null, usage: null }]
    const there = { on: 'demo-linux', harness: 'claude', tier: undefined }
    const refused = await send('/api/jobs', owner, there)
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ reason: 'accounts-off' })
    const onKey = await send('/api/jobs', owner, { ...there, runner: 'agent-sdk' })
    expect(onKey.status).toBe(201)
    await jobs.cancel((await onKey.json() as { job: Job }).job.id)
    // The same when no computer is named, and when the agent's "Runs on" says the key and not the request.
    const placedKey = await send('/api/jobs', owner, { harness: 'claude', tier: undefined, not: ['this-computer'], runner: 'agent-sdk' })
    expect([placedKey.status, await placedKey.clone().json()]).toMatchObject([201, { job: { worker: 'demo-linux', runner: 'agent-sdk' } }])
    await jobs.cancel((await placedKey.json() as { job: Job }).job.id)
    expect((await send('/api/jobs', owner, { harness: 'claude', tier: undefined, not: ['this-computer'] })).status).toBe(409)
    // The page and the command ask first where it would run: the same answer.
    const asks = { harness: 'claude', tier: undefined, not: ['this-computer'] }
    expect(await preview(owner, asks)).toMatchObject({ ok: false, why: expect.stringContaining('every Claude account is switched off') })
    expect(await preview(owner, { ...asks, runner: 'agent-sdk' })).toMatchObject({ ok: true, computer: 'demo-linux' })
    const envFile = botEnvPath(botsDirOf(home), 'helperbot')
    const wasEnv = await readFile(envFile, 'utf8').catch(() => null)
    await mkdir(botsDirOf(home), { recursive: true })
    await writeFile(envFile, `${wasEnv ?? ''}\nBOT_DIR=${home}\nBOT_HARNESS=claude-agent-sdk\n`)
    expect(await preview(owner, { ...asks, bot: 'helperbot' })).toMatchObject({ ok: true, computer: 'demo-linux' })
    for (const extra of [there, { harness: 'claude', tier: undefined, not: ['this-computer'] }]) {
      const byAgent = await send('/api/jobs', owner, { ...extra, bot: 'helperbot' })
      expect([byAgent.status, await byAgent.clone().json()]).toMatchObject([201, { job: { worker: 'demo-linux', runner: 'agent-sdk' } }])
      await jobs.cancel((await byAgent.json() as { job: Job }).job.id)
    }
    await (wasEnv === null ? rm(envFile) : writeFile(envFile, wasEnv))
    claudeAccounts = undefined

    expect(await preview()).toMatchObject({ computer: 'demo-linux', model: 'sonnet', runner: 'agent-sdk',
      reason: expect.stringContaining('api-key expires at 2026-12-02 00:00 UTC with 100% left, so it is used now') })
    jobsApiKey = false
    expect(await preview()).not.toHaveProperty('runner')
    jobsApiKey = true
    expect(await preview(agent, { runner: 'agent-sdk', allowApiKey: true })).not.toHaveProperty('runner')
    const agentStart = await send('/api/jobs', agent, { startedBy: 'helperbot', allowApiKey: true })
    expect(agentStart.status).toBe(201)
    const { job: agentJob } = await agentStart.json() as { job: Job }
    expect(agentJob.runner).not.toBe('agent-sdk')
    expect(agentJob.billing).not.toBe('api-key')
    await jobs.cancel(agentJob.id)
    expect((await send('/api/jobs', agent, { runner: 'agent-sdk' })).status).toBe(403)
    expect(await preview(owner, { runner: 'claude-code' })).not.toHaveProperty('runner')

    await configure('on', 3)
    const simultaneous = await Promise.all([send('/api/jobs'), send('/api/jobs')])
    expect(simultaneous.map(r => r.status)).toEqual([201, 201])
    const saved = await Promise.all(simultaneous.map(async r => (await r.json() as { job: Job }).job))
    expect(saved.filter(j => j.billing === 'api-key')).toHaveLength(1)
    for (const job of saved) await jobs.cancel(job.id)
    await configure('on')
    expect(await record(5, { billing: 'plan' })).toMatchObject({ runner: 'agent-sdk', billing: 'api-key' })
    expect(await preview()).toMatchObject({ reason: expect.stringContaining('api-key kept at its cap of 50%') })
    expect(await preview()).not.toHaveProperty('runner')
    await configure('on', 100)
    expect(await record(5)).toMatchObject({ runner: 'agent-sdk', billing: 'api-key' })
    expect(await preview()).toMatchObject({ reason: expect.stringContaining('api-key is out of credit') })
    expect(await preview()).not.toHaveProperty('runner')

    now = Date.parse('2026-12-02') + 1
    expect(await preview()).toMatchObject({ ok: true, computer: 'demo-linux' })
    expect(JSON.stringify(await preview())).not.toContain('api-key')
    now = NOW
    await configure('off', 100)
    const fixed = await preview()
    expect(await record(0)).toMatchObject({ runner: 'claude-code' })
    const fixedConfig = join(home, 'config')
    await writeFile(fixedConfig, 'AUTO_MODE=off\nTIER_ROUTES_WORKHORSE=claude:sonnet\n')
    expect(await preview()).toEqual(fixed)
    expect(await record(0)).toMatchObject({ runner: 'claude-code' })
    await writeFile(fixedConfig, 'AUTO_MODE=on\nTIER_ROUTES_WORKHORSE=claude:sonnet\n')
    expect(await preview()).not.toHaveProperty('runner')

    await writeFile(fixedConfig, 'AUTO_MODE=on\nAPI_KEY_BUDGET=40, 2026-12-02, 2026-12-01\n')
    jobsApiKey = false
    await mkdir(join(home, 'job-credentials'))
    await writeFile(computerKeyFile(home), 'helperbot\n', { mode: 0o600 })
    expect(await preview()).toMatchObject({ computer: LOCAL_WORKER, runner: 'agent-sdk' })
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}, 20_000) // one long story: dozens of requests, each reading and writing the home on disk

test('a job on an API key goes where every Claude plan is out: it uses none of them', () => {
  const out: PlacementCandidate = { computer: 'demo-linux', available: true, harnesses: ['claude', 'codex'], busy: 0, outOfCredit: { claude: 'limit reached', codex: 'out of credit' }, claudeOut: 'every account is out' }
  expect(pickPlacement({ harness: 'claude' }, [out], TIER_ROUTES)).toMatchObject({ ok: false })
  expect(pickPlacement({ harness: 'claude', onKey: true }, [out], TIER_ROUTES)).toMatchObject({ ok: true, computer: 'demo-linux' })
  // Another tool's plan still counts.
  expect(pickPlacement({ harness: 'codex', onKey: true }, [out], TIER_ROUTES)).toMatchObject({ ok: false })
})

test('a job on an API key: auto mode, which weighs the plans, does not stop it', () => {
  const spent = { ...claude, windows: [window(100, 2)] }
  const only: PlacementRequest = { tier: 'workhorse', harness: 'claude' }
  expect(place([spent], {}, only)).toMatchObject({ ok: false })
  expect(place([spent], {}, { ...only, onKey: true })).toMatchObject({ ok: true, computer: 'demo-linux', harness: 'claude' })
  expect(asBefore({ harness: 'claude', runner: 'agent-sdk' } as Job)).toMatchObject({ onKey: true })
  expect(asBefore({ harness: 'claude', runner: 'claude-code' } as Job)).not.toHaveProperty('onKey')
})
