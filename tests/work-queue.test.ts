// Step 9 of the delegation plan: work the queue (workers/work-queue.ts, commands/work-queue.ts, queue-routes.ts,
// queue-cli.ts). What the tests prove: which cards are ready and in what order; the limits (jobs, money, hours, window,
// plan); slots refill from the top and skip a card that has a job; no per-card notice and ONE summary (held for the
// morning); starting is the owner's hand, an API-key job only from an owner session; a run survives a restart.
// Temp homes, an in-memory job service, a fake clock: no sleeps, no real claude, no daemon, no Telegram.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createJob } from '../src/workers/job-start.ts'
import { changeBoard, loadBoard } from '../src/board/store.ts'
import { newJob, isFinal, type Job } from '../src/workers/job-store.ts'
import type { JobService } from '../src/workers/job-files.ts'
import { deadlineFor, notReady, parseQueueOptions, parseWindow, readyCards, statusWords, planFull, stopNow, summaryText, usdCommitted, windowAt, type QueueRun } from '../src/workers/work-queue.ts'
import { authDir, createSession, loadAuth, saveAuth } from '../src/access/auth-store.ts'
import { authPin, authSetPassword } from '../src/access/auth-cli.ts'
import { revokeAllSessions, revokeSession } from '../src/access/auth-store.ts'
import { revokeOwnerSessions } from '../src/access/device-requests.ts'
import { accessSnapshot, queueAccessRefusal } from '../src/access/queue-access.ts'
import { validQueueOptions } from '../src/workers/work-queue.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { createWorkQueue, loadRun, queuePath, type WorkQueue } from '../src/commands/work-queue.ts'
import { queueRoutes } from '../src/commands/queue-routes.ts'
import { queueBody, runQueueCli } from '../src/commands/queue-cli.ts'
import { scopeAllows } from '../src/access/scope-policy.ts'
import { DEFAULT_FORM, queueRequest, readyWords } from '../src/ui/work-queue.ts'
import type { BoardTask } from '../src/lib/core/board-model.ts'
import { startQueuedJob } from '../src/workers/job-start.ts'

const temps: string[] = []
const temp = async (tag: string) => { const d = await mkdtemp(join(tmpdir(), `syai-queue-${tag}-`)); temps.push(d); return d }
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

// 12 Dec 2026, local time (the window is local).
const at = (h: number, m = 0, day = 12) => new Date(2026, 11, day, h, m, 0, 0).getTime()

const task = (o: Partial<BoardTask> & { id: string }): BoardTask => ({ title: `Card ${o.id}`, status: 'To Do', assignee: [], labels: ['ready'], dependencies: [], created: '', updated: '', description: '', notes: '', comments: [], ...o })

describe('the choices', () => {
  test('defaults are the overnight budget: 2 at once, 22:00 to 07:00, 10 jobs, $10, stop at 90%', () => {
    const r = parseQueueOptions({}, 'helperbot')
    expect(r).toEqual({ ok: true, options: { bot: 'helperbot', slots: 2, window: { kind: 'daily', from: '22:00', until: '07:00' }, maxJobs: 10, maxHours: null, maxUsd: 10, stopAtPlan: 90 } })
  })
  test('now works for 8 hours unless told; numbers as typed are read; bad ones are refused in words', () => {
    expect(parseQueueOptions({ window: 'now' }, 'helperbot')).toMatchObject({ ok: true, options: { window: { kind: 'now' }, maxHours: 8 } })
    expect(parseQueueOptions({ slots: '3', maxJobs: '4', maxUsd: '2.5', maxHours: '1.5', stopAtPlan: '80', window: '9:30-17:00' }, 'helperbot')).toMatchObject({ ok: true, options: { slots: 3, maxJobs: 4, maxUsd: 2.5, maxHours: 1.5, stopAtPlan: 80, window: { kind: 'daily', from: '09:30', until: '17:00' } } })
    for (const bad of [{ slots: 0 }, { slots: 99 }, { slots: 1.5 }, { maxJobs: 0 }, { maxUsd: -1 }, { maxUsd: 'abc' }, { maxHours: 0 }, { maxHours: 100 }, { stopAtPlan: 0 }, { stopAtPlan: 101 }, { window: 'noon' }, { window: '10:00-10:00' }]) {
      expect(parseQueueOptions(bad, 'helperbot').ok).toBe(false)
    }
  })
  test('windows: overnight is open from 22:00 to 07:00 and says when it opens', () => {
    const w = parseWindow('overnight')
    if ('error' in w || w.kind !== 'daily') throw new Error('expected a daily window')
    expect(windowAt(w, at(23)).open).toBe(true)
    expect(windowAt(w, at(3)).open).toBe(true)
    expect(windowAt(w, at(3)).closesAt).toBe(at(7))
    expect(windowAt(w, at(23)).closesAt).toBe(at(7, 0, 13))
    const day = windowAt(w, at(14))
    expect(day).toMatchObject({ open: false, opensAt: at(22) })
  })
  test('the deadline is the window close or the hours, whichever is first', () => {
    const o = (p: Record<string, unknown>) => { const r = parseQueueOptions(p, 'helperbot'); if (!r.ok) throw new Error(r.error); return r.options }
    expect(deadlineFor(o({}), at(23))).toEqual({ at: at(7, 0, 13), reason: 'window' })
    expect(deadlineFor(o({ maxHours: 2 }), at(23))).toEqual({ at: at(1, 0, 13), reason: 'hours' })
    expect(deadlineFor(o({ window: 'now' }), at(10))).toEqual({ at: at(18), reason: 'hours' })
  })
})

describe('which card is ready', () => {
  const statuses = ['To Do', 'In Progress', 'Done']
  test('To Do + label ready + not assigned to you + not blocked; nothing else', () => {
    const done = new Set(['help-1'])
    const ok = (t: BoardTask) => notReady(t, { statuses, done })
    expect(ok(task({ id: 'HELP-5' }))).toBeNull()
    expect(ok(task({ id: 'HELP-5', labels: ['Ready'] }))).toBeNull()
    expect(ok(task({ id: 'HELP-5', labels: [] }))).toMatch(/no 'ready' label/)
    expect(ok(task({ id: 'HELP-5', status: 'In Progress' }))).toMatch(/not in To Do/)
    expect(ok(task({ id: 'HELP-5', assignee: ['@human'] }))).toMatch(/assigned to you/)
    expect(ok(task({ id: 'HELP-5', assignee: ['owner'] }))).toMatch(/assigned to you/)
    expect(ok(task({ id: 'HELP-5', labels: ['ready', 'needs-you'] }))).toMatch(/waiting on you/)
    expect(ok(task({ id: 'HELP-5', labels: ['ready', 'blocked'] }))).toMatch(/blocked/)
    expect(ok(task({ id: 'HELP-5', dependencies: ['HELP-1'] }))).toBeNull()
    expect(ok(task({ id: 'HELP-5', dependencies: ['HELP-2'] }))).toMatch(/waiting on HELP-2/)
  })
  test('the order is the queue (ordinal), and cards with a job or tried are left out', () => {
    const tasks = [task({ id: 'HELP-3', ordinal: 3000 }), task({ id: 'HELP-1', ordinal: 1000 }), task({ id: 'HELP-2', ordinal: 2000, labels: [] }), task({ id: 'HELP-4', ordinal: 4000 })]
    expect(readyCards(tasks, statuses).map(t => t.id)).toEqual(['HELP-1', 'HELP-3', 'HELP-4'])
    expect(readyCards(tasks, statuses, new Set(['help-1'])).map(t => t.id)).toEqual(['HELP-3', 'HELP-4'])
  })
})

describe('when to stop, and the words', () => {
  const run = (o: Partial<QueueRun> = {}): QueueRun => {
    const p = parseQueueOptions({ maxJobs: 2, maxUsd: 5 }, 'helperbot')
    if (!p.ok) throw new Error(p.error)
    return { id: 'q-1', options: p.options, apiKey: true, startedAt: 0, state: 'working', jobs: [], skipped: [], summary: 'none', ...o }
  }
  test('the clock, the number of jobs, the money; and the plan of one computer, where an unknown one stops nothing', () => {
    expect(stopNow(run(), 10, { committedUsd: 0 })).toBeNull()
    expect(stopNow(run({ deadline: { at: 5, reason: 'window' } }), 10, { committedUsd: 0 })).toBe('window')
    expect(stopNow(run({ jobs: [{ id: 'j-1', card: 'A', title: '', at: 0 }, { id: 'j-2', card: 'B', title: '', at: 0 }] }), 10, { committedUsd: 0 })).toBe('jobs')
    expect(stopNow(run(), 10, { committedUsd: 5 })).toBe('money')
    expect(planFull({ stopAtPlan: 90 }, { computer: 'demo-linux', used: 90 })).toBe('the weekly plan on demo-linux is 90% used, and the run stops at 90%')
    for (const used of [89, null]) expect(planFull({ stopAtPlan: 90 }, { computer: 'demo-linux', used })).toBeNull()
  })
  test('money counts the cap of an open API-key job and the reported cost of an ended one; a plan job costs nothing here', () => {
    const j = (o: object) => ({ ...newJob({ id: 'j-aaaaaa', worker: 'demo-linux', prompt: 'x', runner: 'agent-sdk', maxBudgetUsd: 3 }, 1), ...o }) as Job
    expect(usdCommitted([j({ status: 'running' }), j({ status: 'done', costUsd: 0.5 }), j({ status: 'done' })])).toBe(6.5)
    expect(usdCommitted([{ ...newJob({ id: 'j-bbbbbb', worker: 'demo-linux', prompt: 'x' }, 1), costUsd: 9 } as Job])).toBe(0)
  })
  test('status words say waiting, working, stopping and why it ended', () => {
    const w = (r: QueueRun | null) => statusWords(r, at(23), { open: 1, committedUsd: 2 })
    expect(w(null)).toBe('The queue is not being worked.')
    expect(w(run({ state: 'waiting' }))).toMatch(/Waiting for the window \(22:00 to 07:00\)/)
    expect(w(run({ deadline: { at: at(7, 0, 13), reason: 'window' } }))).toMatch(/Working the queue until 07:00: 1 running of 2, 0 of 2 jobs, \$2.00 of \$5.00/)
    expect(w(run({ state: 'ending', stopReason: 'plan' }))).toMatch(/Stopping \(the weekly plan reached its limit\): 1 job finishing/)
    expect(w(run({ state: 'ended', stopReason: 'empty', summary: 'held' }))).toMatch(/no ready card was left.*in the morning/)
  })
  test('the summary: what ran, PRs, blocked, failed, spent, why; a job\'s words are plain text', () => {
    const r = run({ state: 'ended', stopReason: 'window', jobs: [1, 2, 3, 4].map(n => ({ id: `j-00000${n}`, card: `HELP-${n}`, title: n === 4 ? 'Hostile [x](http://evil.example) *title*' : `Title ${n}`, at: 0 })), skipped: [{ card: 'HELP-9', reason: 'no runner' }] })
    const job = (n: number, o: object): Job => ({ ...newJob({ id: `j-00000${n}`, worker: 'demo-linux', prompt: 'x', card: { bot: 'helperbot', id: `HELP-${n}` }, queue: 'q-1' }, at(23)), status: 'done', endedAt: at(23, 20), ...o }) as Job
    const text = summaryText(r, [
      { ref: r.jobs[0]!, job: job(1, {}), events: [] },
      { ref: r.jobs[1]!, job: job(2, { outcome: 'blocked', result: 'Which database should I use?' }), events: [] },
      { ref: r.jobs[2]!, job: job(3, { status: 'failed', reason: 'the worker disconnected' }), events: [] },
      { ref: r.jobs[3]!, job: job(4, { result: 'ok' }), events: [] },
    ], { spentUsd: 1.234, plans: [{ computer: 'this-computer', used: 61.4 }, { computer: 'demo-linux', used: null }] })
    expect(text).toContain('4 cards worked: 2 done, 1 blocked, 1 failed')
    expect(text).not.toContain('pull request')
    expect(text).toContain('blocked, it needs an answer')
    expect(text).toContain('Which database should I use?')
    expect(text).toContain('Skipped 1: HELP-9')
    expect(text).toContain('Stopped because the window closed.')
    expect(text).toContain('API key spent: $1.23 of $5.00')
    expect(text).toContain('Weekly plan used: this computer 61%.')
    expect(text).not.toContain('](') // the card's markdown cannot make a link in the summary
    expect(text.length).toBeLessThan(3500)
  })
})

// ---------------------------------------------------------------- the service

/** An in-memory job service: just what the queue reads. A started job stays open until the test finishes it. */
function fakeJobs(): { jobs: JobService; all: Job[]; finish: (id: string, o?: Partial<Job>) => void } {
  const all: Job[] = []
  const jobs = {
    list: async () => [...all],
    get: async (id: string) => all.find(j => j.id === id) ?? null,
    events: async (id: string) => { const job = all.find(j => j.id === id); return job ? { job, events: [], next: 0 } : null },
  } as unknown as JobService
  return { jobs, all, finish: (id, o = {}) => { const i = all.findIndex(j => j.id === id); all[i] = { ...all[i]!, status: 'done', endedAt: 1, ...o } } }
}

async function setup(opts: { cards?: { title: string; labels?: string[]; assignee?: string[] }[]; plan?: number | null; quiet?: boolean } = {}) {
  const home = await temp('home')
  const botDir = join(home, 'brains', 'helperbot')
  await mkdir(botDir, { recursive: true })
  const cards = opts.cards ?? [{ title: 'One' }, { title: 'Two' }, { title: 'Three' }, { title: 'Four' }]
  for (const c of cards) await changeBoard(botDir, { action: 'add', title: c.title, labels: c.labels ?? ['ready'], ...(c.assignee ? { assignee: c.assignee } : {}) }, new Date(), '@human')
  const ids = (await loadBoard(botDir, 'helperbot')).tasks.map(t => t.id)
  const fake = fakeJobs()
  const state = { now: at(23), plan: opts.plan === undefined ? 10 : opts.plan, quiet: opts.quiet ?? false, told: [] as { bot: string; text: string }[], starts: [] as { card: string; grant: { queue: string; apiKey: boolean } }[], refuse: new Set<string>(), owner: undefined as { maxBudgetUsd?: number } | undefined, denied: null as string | null, snapFail: false, accessThrows: false, plans: {} as Record<string, number | null> }
  const make = (): WorkQueue => createWorkQueue({
    home, jobs: fake.jobs,
    botDir: async b => (b === 'helperbot' ? botDir : null),
    decl: async () => undefined,
    start: async (bot, card, grant) => {
      if (state.refuse.has(card)) return { ok: false, error: 'refused for the test' }
      const labels = (await loadBoard(botDir, bot)).tasks.find(x => x.id === card)?.labels ?? []
      const worker = labels.find(l => l.startsWith('on:'))?.slice(3) ?? 'demo-linux'
      const key = labels.includes('runner:agent-sdk')
      // What the job maker does: the plan of the computer it picked, for a job that uses it.
      const full = key ? null : await grant.planFull?.(worker)
      if (full) return { ok: false, error: full, plan: true }
      state.starts.push({ card, grant })
      const job = newJob({ id: `j-${String(fake.all.length + 1).padStart(6, '0')}`, worker, prompt: 'x', card: { bot, id: card }, askedBy: bot, queue: grant.queue, ...(key ? { runner: 'agent-sdk' as const, maxBudgetUsd: 5 } : {}) }, state.now)
      fake.all.push({ ...job, status: 'running' })
      // What Run now does: the card moves to In Progress.
      await changeBoard(botDir, { action: 'move', id: card, status: 'In Progress' }, new Date(), '@human')
      return { ok: true, job }
    },
    plan: async computer => (computer in state.plans ? state.plans[computer]! : state.plan),
    ownerLimits: async () => state.owner ?? {},
    access: async () => { if (state.accessThrows) throw new Error('unreadable'); return state.denied },
    snapshot: async () => { if (state.snapFail) throw new Error('unreadable'); return { signIn: true, terminal: true, revoked: '0:0' } },
    notify: async (bot, text) => { state.told.push({ bot, text }); return true },
    quiet: () => state.quiet,
    now: () => state.now,
    log: () => {},
  })
  return { home, botDir, ids, fake, state, make, q: make() }
}

const begin = async (t: Awaited<ReturnType<typeof setup>>, o: object = {}, apiKey = false) => {
  const p = parseQueueOptions({ bot: 'helperbot', ...o }, 'helperbot')
  if (!p.ok) throw new Error(p.error)
  const r = await t.q.begin(p.options, { apiKey })
  if (!r.ok) throw new Error(r.error)
  return r.run
}

describe('working the queue', () => {
  test('takes cards from the top, 2 at once, and refills a slot when a job ends', async () => {
    const t = await setup()
    await begin(t)
    await t.q.tick()
    expect(t.state.starts.map(s => s.card)).toEqual([t.ids[0]!, t.ids[1]!])
    await t.q.tick() // nothing more while both slots are busy
    expect(t.state.starts).toHaveLength(2)
    t.fake.finish(t.fake.all[0]!.id)
    await t.q.tick()
    expect(t.state.starts.map(s => s.card)).toEqual([t.ids[0]!, t.ids[1]!, t.ids[2]!])
    const s = await t.q.status('helperbot')
    expect(s.words).toMatch(/Working the queue until 07:00: 2 running of 2, 3 of 10 jobs/)
    expect(s.ready).toBe(1)
  })

  test('waits for the window, then starts; a card with an open job or not ready is skipped', async () => {
    const t = await setup({ cards: [{ title: 'One' }, { title: 'No label', labels: [] }, { title: 'For you', assignee: ['@human'] }, { title: 'Four' }] })
    t.state.now = at(14)
    await begin(t)
    await t.q.tick()
    expect(t.state.starts).toHaveLength(0)
    expect((await t.q.status()).words).toMatch(/Waiting for the window \(22:00 to 07:00\); it starts at 22:00/)
    // Card 4 already has a job from somewhere else: left alone.
    t.fake.all.push({ ...newJob({ id: 'j-000099', worker: 'demo-linux', prompt: 'x', card: { bot: 'helperbot', id: t.ids[3]! } }, 1), status: 'running' })
    t.state.now = at(22, 5)
    await t.q.tick()
    expect(t.state.starts.map(s => s.card)).toEqual([t.ids[0]!])
    expect((await loadRun(t.home))?.state).toBe('working') // nothing else ready, but one job runs: it may unblock a card
    t.fake.finish(t.fake.all.find(j => j.card?.id === t.ids[0])!.id)
    await t.q.tick()
    expect((await loadRun(t.home))).toMatchObject({ state: 'ended', stopReason: 'empty' })
  })

  test('stops at the most jobs; running ones finish; ONE summary, no per-card notice', async () => {
    const t = await setup()
    await begin(t, { maxJobs: 2 })
    await t.q.tick()
    expect(t.state.starts).toHaveLength(2)
    // every job is made for the queue: the job service tells the owner of none of them alone (see 'the job record')
    expect(t.fake.all.every(j => j.queue === t.state.starts[0]!.grant.queue)).toBe(true)
    await t.q.tick()
    expect((await loadRun(t.home))?.state).toBe('ending')
    expect(t.state.told).toHaveLength(0)
    t.fake.finish(t.fake.all[0]!.id)
    await t.q.tick()
    expect(t.state.told).toHaveLength(0) // one is still running
    t.fake.finish(t.fake.all[1]!.id, { outcome: 'blocked', result: 'Which key?' })
    await t.q.tick()
    expect(t.state.told).toHaveLength(1)
    expect(t.state.told[0]!.bot).toBe('helperbot')
    expect(t.state.told[0]!.text).toContain('2 cards worked')
    expect(t.state.told[0]!.text).toContain('Stopped because it reached the most jobs')
    expect((await loadRun(t.home))).toMatchObject({ state: 'ended', summary: 'sent', stopReason: 'jobs' })
    await t.q.tick()
    expect(t.state.told).toHaveLength(1) // never twice
  })

  test('in quiet hours the summary is held and goes once, when they end', async () => {
    const t = await setup()
    t.state.quiet = true
    await begin(t, { maxJobs: 1 })
    await t.q.tick()
    t.fake.finish(t.fake.all[0]!.id)
    await t.q.tick()
    expect((await loadRun(t.home))).toMatchObject({ state: 'ended', summary: 'held' })
    expect(t.state.told).toHaveLength(0)
    t.state.now = at(7, 1, 13)
    t.state.quiet = false
    await t.q.tick()
    expect(t.state.told).toHaveLength(1)
    await t.q.tick()
    expect(t.state.told).toHaveLength(1)
    expect((await loadRun(t.home))?.summary).toBe('sent')
  })

  test('the window closing stops new cards and lets running jobs finish', async () => {
    const t = await setup()
    await begin(t)
    await t.q.tick()
    t.state.now = at(7, 0, 13)
    t.fake.finish(t.fake.all[0]!.id)
    await t.q.tick()
    expect(t.state.starts).toHaveLength(2) // no third
    expect((await loadRun(t.home))).toMatchObject({ state: 'ending', stopReason: 'window' })
  })

  test('the weekly plan at the limit stops the queue; an unreadable plan does not', async () => {
    const t = await setup({ plan: 91 })
    await begin(t)
    await t.q.tick()
    expect(t.state.starts).toHaveLength(0)
    expect((await loadRun(t.home))).toMatchObject({ state: 'ended', stopReason: 'plan' })
    const u = await setup({ plan: null })
    await begin(u)
    await u.q.tick()
    expect(u.state.starts).toHaveLength(2)
    expect((await u.q.status()).plan).toBeNull()
  })

  test('the plan that counts is the one of the computer the card runs on, not this computer\'s', async () => {
    const t = await setup({ plan: null, cards: [{ title: 'Full', labels: ['ready', 'on:demo-linux'] }, { title: 'Roomy', labels: ['ready', 'on:demo-mac'] }, { title: 'Key', labels: ['ready', 'on:demo-linux', 'runner:agent-sdk'] }] })
    t.state.plans = { 'this-computer': 99, 'demo-linux': 95, 'demo-mac': 20 }
    await begin(t, { slots: 3 }, true)
    await t.q.tick()
    // The full one is left where it is (not called broken), the others go. Only the full one is left, but a job is open: the run goes on.
    expect(t.state.starts.map(s => s.card)).toEqual([t.ids[1]!, t.ids[2]!])
    expect(await loadRun(t.home)).toMatchObject({ state: 'working', skipped: [] })
    for (const j of [...t.fake.all]) t.fake.finish(j.id)
    await t.q.tick()
    expect(await loadRun(t.home)).toMatchObject({ state: 'ended', stopReason: 'plan', skipped: [] })
    t.state.plans['demo-linux'] = null
    expect(await t.q.status()).toMatchObject({ plan: 20, plans: [{ computer: 'demo-mac', used: 20 }, { computer: 'demo-linux', used: null }] })
    expect(t.state.told[0]!.text).toContain('Weekly plan used: demo-mac 20%, demo-linux 95%.')
  })

  test('a card the run cannot start is skipped and named, and the next one is taken', async () => {
    const t = await setup()
    t.state.refuse.add(t.ids[0]!)
    await begin(t, { slots: 1 })
    await t.q.tick()
    expect(t.state.starts.map(s => s.card)).toEqual([t.ids[1]!])
    expect((await loadRun(t.home))?.skipped).toEqual([{ card: t.ids[0]!, reason: 'refused for the test' }])
  })

  test('an API-key card needs an owner-started run and fits the budget; a plan card does not care', async () => {
    const sdk = (title: string) => ({ title, labels: ['ready', 'runner:agent-sdk'] })
    const none = await setup({ cards: [sdk('Key one'), { title: 'Plan one' }] })
    await begin(none, { slots: 2 }, false)
    await none.q.tick()
    expect(none.state.starts.map(s => s.card)).toEqual([none.ids[1]!])
    expect((await loadRun(none.home))?.skipped[0]?.reason).toMatch(/not started from an owner session/)

    const owner = await setup({ cards: [sdk('Key one'), sdk('Key two'), sdk('Key three')] })
    await begin(owner, { slots: 3, maxUsd: 8 }, true) // each key job may spend $5 (the default cap)
    await owner.q.tick()
    expect(owner.state.starts).toHaveLength(1)
    expect(owner.state.starts[0]!.grant.apiKey).toBe(true)
    expect((await loadRun(owner.home))?.skipped.map(s => s.reason).join(' ')).toMatch(/does not fit in what is left of the budget/)

    const zero = await setup({ cards: [sdk('Key one')] })
    await begin(zero, { maxUsd: 0 }, true)
    await zero.q.tick()
    expect(zero.state.starts).toHaveLength(0) // $0 = no API key at all
  })

  test('stop: no new card, running jobs finish, then the summary; stopping before anything ran says nothing', async () => {
    const t = await setup()
    await begin(t)
    await t.q.tick()
    await t.q.stop()
    expect((await loadRun(t.home))).toMatchObject({ state: 'ending', stopReason: 'stopped' })
    await t.q.tick()
    expect(t.state.starts).toHaveLength(2)
    t.fake.finish(t.fake.all[0]!.id)
    t.fake.finish(t.fake.all[1]!.id)
    await t.q.tick()
    expect(t.state.told[0]!.text).toContain('Stopped because you stopped it')
    const e = await setup()
    await begin(e)
    await e.q.stop() // still waiting? no: the window is open but nothing was taken yet
    await e.q.tick()
    expect(e.state.told).toHaveLength(0)
    expect(e.state.starts).toHaveLength(0)
  })

  test('one run at a time; unknown agent refused', async () => {
    const t = await setup()
    await begin(t)
    const again = parseQueueOptions({}, 'helperbot')
    if (!again.ok) throw new Error('x')
    expect(await t.q.begin(again.options, { apiKey: false })).toMatchObject({ ok: false, status: 409 })
    const stranger = parseQueueOptions({}, 'ghostbot')
    if (!stranger.ok) throw new Error('x')
    const s = await setup()
    expect(await s.q.begin(stranger.options, { apiKey: false })).toMatchObject({ ok: false, status: 404 })
  })

  test('a run survives a daemon restart: a new service on the same home carries on, and the file is private', async () => {
    const t = await setup()
    await begin(t)
    await t.q.tick()
    const restarted = t.make()
    t.fake.finish(t.fake.all[0]!.id)
    await restarted.tick()
    expect(t.state.starts).toHaveLength(3)
    expect((await stat(queuePath(t.home))).mode & 0o777).toBe(0o600)
    expect((await stat(join(t.home, 'queue'))).mode & 0o777).toBe(0o700)
    expect(JSON.parse(await readFile(queuePath(t.home), 'utf8')).run.jobs).toHaveLength(3)
    // A damaged file is no run, never a guess.
    await writeFile(queuePath(t.home), '{"run": {"id": 5}}')
    expect(await loadRun(t.home)).toBeNull()
  })
})

describe('who may start it', () => {
  const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as const
  const post = (path: string, body: object = {}) => new Request(`http://127.0.0.1:4300${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

  test('only the owner starts it; any full device may look and stop; a worker may do none', async () => {
    const t = await setup()
    const o = { botsDir: join(t.home, 'bots'), seeyouraiHome: t.home, queue: t.q }
    const call = (req: Request, ctx: object) => queueRoutes(req, new URL(req.url), ctx as never, o)
    // no sign-in file: sign-in is off here, so the Terminal check passes as "sign-in off"
    for (const ctx of [{ access: 'full', via: 'loopback' }, { access: 'full', via: 'session', signIn: true, scope: 'full' }, { access: 'limited', via: 'session' }, { access: 'full', via: 'perimeter' }]) {
      expect((await call(post('/api/queue/work', { bot: 'helperbot' }), ctx))!.status).toBe(403)
    }
    expect((await call(post('/api/queue/work', { bot: 'helperbot' }), { access: 'worker', via: 'worker' }))!.status).toBe(403)
    expect((await call(post('/api/queue/stop'), { access: 'limited', via: 'session' }))!.status).toBe(403)
    expect((await call(new Request('http://127.0.0.1:4300/api/queue'), { access: 'full', via: 'loopback' }))!.status).toBe(200)
    expect(await loadRun(t.home)).toBeNull()

    const bad = await call(post('/api/queue/work', { bot: 'helperbot', slots: 40 }), owner)
    expect(bad!.status).toBe(400)
    const ok = await call(post('/api/queue/work', { bot: 'helperbot', slots: '2', window: 'overnight' }), owner)
    expect(ok!.status).toBe(201)
    // an owner session with sign-in required may bill an API key; the run says so
    expect((await loadRun(t.home))?.apiKey).toBe(true)
    expect((await call(post('/api/queue/work', { bot: 'helperbot' }), owner))!.status).toBe(409)
    const stopped = await call(post('/api/queue/stop'), { access: 'full', via: 'loopback' })
    expect(stopped!.status).toBe(200)
  })

  test('an owner session where sign-in is not required starts a run that may NOT bill a key', async () => {
    const t = await setup()
    const o = { botsDir: join(t.home, 'bots'), seeyouraiHome: t.home, queue: t.q }
    const req = post('/api/queue/work', { bot: 'helperbot' })
    const res = await queueRoutes(req, new URL(req.url), { access: 'full', via: 'session', signIn: false, scope: 'owner' } as never, o)
    expect(res!.status).toBe(201)
    expect((await loadRun(t.home))?.apiKey).toBe(false)
  })

  test('the routes are in the scope table: a limited-scope device cannot reach them', () => {
    expect(scopeAllows('no-terminal', 'POST', '/api/queue/work')).toBe(false)
    expect(scopeAllows('owner', 'POST', '/api/queue/work')).toBe(true)
    expect(scopeAllows('no-terminal', 'POST', '/api/queue/stop')).toBe(true)
    expect(scopeAllows('no-terminal', 'GET', '/api/queue')).toBe(true)
    expect(scopeAllows('chat', 'POST', '/api/queue/work')).toBe(false)
  })
})

describe('the command line and the panel', () => {
  test('flags become the body the dashboard checks; an unknown one is refused', () => {
    expect(queueBody(['--slots', '3', '--window', '22:00-06:00', '--max-jobs', '5', '--max-hours', '4', '--max-usd', '2', '--stop-at-plan', '80', '--bot', 'helperbot']))
      .toEqual({ slots: '3', window: '22:00-06:00', maxJobs: '5', maxHours: '4', maxUsd: '2', stopAtPlan: '80', bot: 'helperbot' })
    expect(() => queueBody(['--turbo', '1'])).toThrow(/unknown option/)
    expect(() => queueBody(['--slots'])).toThrow(/needs a value/)
  })

  test('work starts as the owner; status and stop talk to this home\'s dashboard; it never starts a daemon', async () => {
    let out = ''
    const write = (s: string) => { out += s }
    const calls: string[] = []
    const run = parseQueueOptions({}, 'helperbot')
    if (!run.ok) throw new Error('x')
    const fakeRun = { id: 'q-1', options: run.options, apiKey: true, startedAt: 0, state: 'waiting', jobs: [], skipped: [], summary: 'none' } as QueueRun
    const deps = {
      home: '/nowhere', port: 4300, env: {}, write, owner: async () => 'ours' as const,
      startAsOwner: async (b: object) => { calls.push(`work ${JSON.stringify(b)}`); return { ok: true as const, run: fakeRun } },
      fetch: async (url: string, init?: RequestInit) => {
        calls.push(`${init?.method} ${url.replace('http://127.0.0.1:4300', '')}`)
        return Response.json(url.endsWith('/stop') ? { ok: true } : { run: fakeRun, words: 'Waiting for the window (22:00 to 07:00); it starts at 22:00.', open: 0, committedUsd: 0, plan: 41.2, ready: 3 })
      },
    }
    expect(await runQueueCli(['work', '--slots', '3'], deps)).toBe(0)
    expect(out).toContain('Working the queue for helperbot: 2 at once, window 22:00 to 07:00, at most 10 jobs, $10 of API key')
    out = ''
    expect(await runQueueCli(['status'], deps)).toBe(0)
    expect(out).toContain('Waiting for the window')
    expect(out).toContain('3 ready cards on the board.')
    expect(out).toContain('Weekly plan used: 41%.')
    out = ''
    expect(await runQueueCli(['stop'], deps)).toBe(0)
    expect(await runQueueCli(['work'], { ...deps, startAsOwner: undefined })).toBe(1)
    expect(out).toContain('for the owner')
    expect(await runQueueCli(['status'], { ...deps, owner: async () => 'none' as const })).toBe(1)
    expect(calls).toEqual(['work {"slots":"3"}', 'GET /api/queue', 'POST /api/queue/stop'])
  })

  test('the panel sends the choices as typed and says what is ready', () => {
    expect(queueRequest('helperbot', DEFAULT_FORM)).toEqual({ bot: 'helperbot', window: 'overnight', slots: '2', maxJobs: '10', maxUsd: '10', stopAtPlan: '90' })
    expect(queueRequest('helperbot', { ...DEFAULT_FORM, runner: 'agent-sdk' })).toEqual({ bot: 'helperbot', window: 'overnight', slots: '2', maxJobs: '10', maxUsd: '10', stopAtPlan: '90', runner: 'agent-sdk' })
    expect(parseQueueOptions(queueRequest('helperbot', { ...DEFAULT_FORM, runner: 'agent-sdk' }), 'helperbot')).toMatchObject({ ok: true, options: { runner: 'agent-sdk' } })
    expect(parseQueueOptions(queueRequest('helperbot', { ...DEFAULT_FORM, window: 'now', maxUsd: ' 3 ' }), 'helperbot')).toMatchObject({ ok: true, options: { window: { kind: 'now' }, maxUsd: 3 } })
    expect(readyWords(0)).toMatch(/No card is ready/)
    expect(readyWords(1)).toMatch(/^1 card is ready/)
    expect(readyWords(4)).toMatch(/^4 cards are ready/)
    expect(readyWords(undefined)).toMatch(/labelled ready/)
  })
})

describe('the job record', () => {
  test('when a queue job ends, its agent gets the mail any job sends, at once and once; the owner hears of it only in the summary', async () => {
    for (const night of [false, true]) {
      const home = await temp('mail')
      const botDir = join(home, 'brains', 'helperbot')
      await mkdir(botDir, { recursive: true })
      const told: string[] = [], mailed: string[] = []
      const jobs = createJobService({
        home, authDirPath: join(home, 'auth'), botDir: async () => botDir, localEnabled: async () => true, log: () => {}, ownerNotices: true, quiet: () => night,
        notifier: { tell: async (_, text) => { told.push(text); return true }, mail: async (agent, job) => { mailed.push(`${agent} ${job.id}`) } },
      })
      const end = async (queue?: string) => {
        const r = await jobs.create({ worker: 'this-computer', prompt: 'x', card: { bot: 'helperbot', id: `HELP-${queue ? 1 : 2}` }, askedBy: 'helperbot', ...(queue ? { queue } : {}) } as never)
        if (!r.ok) throw new Error(r.error)
        const c = (await jobs.claimNext('this-computer'))!
        await jobs.finish(r.job.id, 'this-computer', c.jobKey, { status: 'done', result: 'All done.', exitCode: 0 })
        await jobs.list() // it sweeps: nothing is sent twice
        await jobs.flushNotices()
        return r.job.id
      }
      const queued = await end('q-1')
      expect([told, mailed]).toEqual([[], [`helperbot ${queued}`]])
      expect((await jobs.get(queued))?.notice?.state).toBe('sent') // not held: nothing about it waits for the morning
      const plain = await end()
      expect(mailed).toEqual([`helperbot ${queued}`, `helperbot ${plain}`])
      expect(told).toHaveLength(night ? 0 : 1)
    }
  })
  test('a job made for the queue says so', () => {
    const j = newJob({ id: 'j-aaaaaa', worker: 'demo-linux', prompt: 'x', card: { bot: 'helperbot', id: 'HELP-1' }, queue: 'q-1' }, 1)
    expect(j.queue).toBe('q-1')
    expect(j.notice).toEqual({ state: 'due' })
    expect(newJob({ id: 'j-bbbbbb', worker: 'demo-linux', prompt: 'x', card: { bot: 'helperbot', id: 'HELP-1' } }, 1).notice).toEqual({ state: 'due' })
    expect(isFinal('done')).toBe(true)
  })
})

describe('a queue card is a normal Run now job', () => {
  async function real() {
    const home = await temp('real')
    const botDir = join(home, 'brains', 'helperbot')
    await mkdir(botDir, { recursive: true })
    await mkdir(join(home, 'bots'), { recursive: true })
    await writeFile(join(botDir, 'CLAUDE.md'), '# helperbot\n')
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n`)
    await changeBoard(botDir, { action: 'add', title: 'Plan card', labels: ['ready'] }, new Date(), '@human')
    await changeBoard(botDir, { action: 'add', title: 'Key card', labels: ['ready', 'runner:agent-sdk'] }, new Date(), '@human')
    const ids = (await loadBoard(botDir, 'helperbot')).tasks.map(t => t.id)
    const jobs = createJobService({ home, authDirPath: join(home, 'auth'), botDir: async b => (b === 'helperbot' ? botDir : null), localEnabled: async () => true, log: () => {} })
    const o = { botsDir: join(home, 'bots'), seeyouraiHome: home, jobs, identify: async () => null } as never
    return { home, botDir, ids, jobs, o }
  }

  test('through the same checks: the card moves to In Progress, the job is the queue\'s, and it needs no owner session at 3 a.m.', async () => {
    const t = await real()
    const r = await startQueuedJob(t.o, 'helperbot', t.ids[0]!, { queue: 'q-1', apiKey: false })
    expect(r).toMatchObject({ ok: true, job: { queue: 'q-1', card: { id: t.ids[0] }, worker: 'this-computer' } })
    expect((await loadBoard(t.botDir, 'helperbot')).tasks.find(x => x.id === t.ids[0])?.status).toBe('In Progress')
    // the same card again: it has an open job
    expect(await startQueuedJob(t.o, 'helperbot', t.ids[0]!, { queue: 'q-1', apiKey: false })).toMatchObject({ ok: false })
  })

  test('a card that holds a secret is not started: nobody typed it to the job, whatever the run may bill', async () => {
    const t = await real()
    await changeBoard(t.botDir, { action: 'add', title: 'Upload', description: 'token: ' + 'x7'.repeat(8), labels: ['ready'] }, new Date(), '@human')
    const id = (await loadBoard(t.botDir, 'helperbot')).tasks.find(x => x.title === 'Upload')!.id
    for (const apiKey of [false, true]) expect(await startQueuedJob(t.o, 'helperbot', id, { queue: 'q-1', apiKey })).toMatchObject({ ok: false, error: expect.stringContaining('so it was not sent') })
  })

  test('a signed-in person\'s own extra words may hold one; the card\'s text may not, as an agent can have written it', async () => {
    const t = await real()
    const secret = 'token: ' + 'x7'.repeat(8)
    await changeBoard(t.botDir, { action: 'add', title: 'Upload', description: secret, labels: ['ready'] }, new Date(), '@human')
    const id = (await loadBoard(t.botDir, 'helperbot')).tasks.find(x => x.title === 'Upload')!.id
    const run = (body: object) => createJob(new Request('http://x/api/jobs', { method: 'POST', body: JSON.stringify({ bot: 'helperbot', on: 'this-computer', ...body }) }), { access: 'full', via: 'session', scope: 'owner', signIn: true } as never, t.o)
    const refused = await run({ card: id })
    expect([refused.status, ((await refused.json()) as { error: string }).error]).toEqual([422, expect.stringContaining('so it was not sent')])
    expect((await run({ card: t.ids[0], prompt: secret })).status).toBe(201)
  })

  test('the job maker asks for the plan of the computer it picked, and only for a job that uses the Claude plan', async () => {
    const t = await real()
    const asked: string[] = []
    const grant = { queue: 'q-1', apiKey: true, planFull: async (c: string) => { asked.push(c); return 'no plan left there' } }
    expect(await startQueuedJob(t.o, 'helperbot', t.ids[0]!, grant)).toEqual({ ok: false, error: 'no plan left there', plan: true })
    expect((await loadBoard(t.botDir, 'helperbot')).tasks.find(x => x.id === t.ids[0])?.status).toBe('To Do')
    expect(await startQueuedJob(t.o, 'helperbot', t.ids[1]!, grant)).toMatchObject({ ok: true, job: { runner: 'agent-sdk' } })
    expect(asked).toEqual(['this-computer'])
  })

  test('a queued card reads its tier: label, else it is a Workhorse job', async () => {
    const t = await real()
    await changeBoard(t.botDir, { action: 'add', title: 'Cheap card', labels: ['ready', 'tier:small'] }, new Date(), '@human')
    const cheap = (await loadBoard(t.botDir, 'helperbot')).tasks.find(x => x.title === 'Cheap card')!.id
    const plain = await startQueuedJob(t.o, 'helperbot', t.ids[0]!, { queue: 'q-1', apiKey: false })
    expect(plain).toMatchObject({ ok: true, job: { tier: 'workhorse', model: 'sonnet' } })
    const labelled = await startQueuedJob(t.o, 'helperbot', cheap, { queue: 'q-1', apiKey: false })
    expect(labelled).toMatchObject({ ok: true, job: { tier: 'small', model: 'haiku' } })
  })

  test('an API-key card is refused unless the run was started from an owner session', async () => {
    const t = await real()
    const no = await startQueuedJob(t.o, 'helperbot', t.ids[1]!, { queue: 'q-1', apiKey: false })
    expect(no).toMatchObject({ ok: false, error: expect.stringMatching(/API key can only be started from the owner/) })
    const yes = await startQueuedJob(t.o, 'helperbot', t.ids[1]!, { queue: 'q-1', apiKey: true })
    expect(yes).toMatchObject({ ok: true, job: { runner: 'agent-sdk', billing: 'api-key', queue: 'q-1' } })
  })

  test('a card assigned to you is refused even if it was somehow asked for', async () => {
    const t = await real()
    await changeBoard(t.botDir, { action: 'edit', id: t.ids[0]!, assignee: ['@human'] }, new Date(), '@human')
    expect(await startQueuedJob(t.o, 'helperbot', t.ids[0]!, { queue: 'q-1', apiKey: true })).toMatchObject({ ok: false, error: expect.stringMatching(/assigned to you/) })
  })
})

describe('the review fixes', () => {
  test('the budget counts the owner ceiling: a card that would run at $50 does not fit in $8', async () => {
    const t = await setup({ cards: [{ title: 'Key one', labels: ['ready', 'runner:agent-sdk'] }] })
    t.state.owner = { maxBudgetUsd: 50 }
    await begin(t, { maxUsd: 8 }, true)
    await t.q.tick()
    expect(t.state.starts).toHaveLength(0)
    expect((await loadRun(t.home))?.skipped[0]?.reason).toMatch(/\$50\.00\) does not fit/)
  })

  test('the job maker holds the run to its budget with the owner ceiling too: one source of truth', async () => {
    const home = await temp('own')
    const botDir = join(home, 'brains', 'helperbot')
    await mkdir(botDir, { recursive: true })
    await mkdir(join(home, 'bots'), { recursive: true })
    await writeFile(join(botDir, 'CLAUDE.md'), '# helperbot\n')
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n`)
    await writeFile(join(home, 'job-limits.json'), JSON.stringify({ maxBudgetUsd: 50 }))
    await changeBoard(botDir, { action: 'add', title: 'Key card', labels: ['ready', 'runner:agent-sdk'] }, new Date(), '@human')
    const id = (await loadBoard(botDir, 'helperbot')).tasks[0]!.id
    const jobs = createJobService({ home, authDirPath: join(home, 'auth'), botDir: async b => (b === 'helperbot' ? botDir : null), localEnabled: async () => true, log: () => {} })
    const o = { botsDir: join(home, 'bots'), seeyouraiHome: home, jobs, identify: async () => null } as never
    expect(await startQueuedJob(o, 'helperbot', id, { queue: 'q-1', apiKey: true, remainingUsd: 8 })).toMatchObject({ ok: false, error: expect.stringMatching(/\$50\.00\) does not fit/) })
    expect(await startQueuedJob(o, 'helperbot', id, { queue: 'q-1', apiKey: true, remainingUsd: 50 })).toMatchObject({ ok: true, job: { maxBudgetUsd: 50 } })
  })

  test('the Terminal switched off stops a grant at the job maker and stops the run at the next tick', async () => {
    const home = await temp('term')
    const botDir = join(home, 'brains', 'helperbot')
    await mkdir(botDir, { recursive: true })
    await mkdir(join(home, 'bots'), { recursive: true })
    await writeFile(join(botDir, 'CLAUDE.md'), '# helperbot\n')
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n`)
    await changeBoard(botDir, { action: 'add', title: 'Plan card', labels: ['ready'] }, new Date(), '@human')
    const id = (await loadBoard(botDir, 'helperbot')).tasks[0]!.id
    const jobs = createJobService({ home, authDirPath: join(home, 'auth'), botDir: async b => (b === 'helperbot' ? botDir : null), localEnabled: async () => true, log: () => {} })
    const o = { botsDir: join(home, 'bots'), seeyouraiHome: home, jobs, identify: async () => null } as never
    await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), terminal: false })
    expect(await startQueuedJob(o, 'helperbot', id, { queue: 'q-1', apiKey: false })).toMatchObject({ ok: false, error: expect.stringMatching(/Terminal is turned off/) })

    const t = await setup()
    await begin(t)
    t.state.denied = 'the Terminal was turned off for this computer'
    await t.q.tick()
    expect(t.state.starts).toHaveLength(0)
    expect((await loadRun(t.home))).toMatchObject({ state: 'ended', stopReason: 'access' })
    // and one already working stops taking cards, running jobs finish
    const w = await setup()
    await begin(w)
    await w.q.tick()
    w.state.denied = 'no owner is signed in any more'
    await w.q.tick()
    expect(w.state.starts).toHaveLength(2)
    expect((await loadRun(w.home))).toMatchObject({ state: 'ending', stopReason: 'access' })
  })

  test('the run notes what its start had and ends only on a CHANGE: a plain logout of the starting session keeps it going', async () => {
    const home = await temp('acc')
    const dir = authDir(home)
    await saveAuth(dir, { ...(await loadAuth(dir)), profile: 'locked', pinHash: 'x', terminal: true })
    const cookie = (await createSession(dir, 'example terminal start'))!
    const start = await accessSnapshot(home)
    expect(start).toMatchObject({ signIn: true, terminal: true })
    expect(await queueAccessRefusal(home, start)).toBeNull()
    await revokeSession(dir, cookie) // the CLI signs out right after starting
    expect(await queueAccessRefusal(home, start)).toBeNull()
    await createSession(dir, 'example owner')
    await revokeOwnerSessions(dir) // sign out all owners
    expect(await queueAccessRefusal(home, start)).toMatch(/every Owner device was signed out/)
    const later = await accessSnapshot(home)
    expect(await queueAccessRefusal(home, later)).toBeNull() // a run started after it is not stopped by it
    await saveAuth(dir, { ...(await loadAuth(dir)), terminal: false })
    expect(await queueAccessRefusal(home, later)).toMatch(/Terminal was turned off/)
    const on = await accessSnapshot(home)
    expect(on.terminal).toBe(false)
    expect(await queueAccessRefusal(home, on)).toBeNull() // off from the start: no change
  })

  test('sign-in off at the start stays fine; sign-in turned off after a start with it on ends the run', async () => {
    const home = await temp('acc2')
    const dir = authDir(home)
    const off = await accessSnapshot(home)
    expect(off.signIn).toBe(false)
    expect(await queueAccessRefusal(home, off)).toBeNull()
    await saveAuth(dir, { ...(await loadAuth(dir)), profile: 'locked', pinHash: 'x' })
    const on = await accessSnapshot(home)
    expect(await queueAccessRefusal(home, on)).toBeNull()
    await saveAuth(dir, { ...(await loadAuth(dir)), profile: 'home' })
    expect(await queueAccessRefusal(home, on)).toMatch(/sign-in was turned off/)
  })

  test('the service notes the start\'s access on the run, and a change stops it next tick', async () => {
    const t = await setup()
    const run = await begin(t)
    expect(run.access).toEqual({ signIn: true, terminal: true, revoked: '0:0' })
    await t.q.tick()
    expect(t.state.starts).toHaveLength(2)
    t.state.denied = 'every Owner device was signed out'
    await t.q.tick()
    expect((await loadRun(t.home))).toMatchObject({ state: 'ending', stopReason: 'access' })
  })

  test('a start that cannot read the sign-in settings is refused; an access check that errors stops the run; a run with no record is no run', async () => {
    const t = await setup()
    t.state.snapFail = true
    const p = parseQueueOptions({ bot: 'helperbot' }, 'helperbot')
    if (!p.ok) throw new Error(p.error)
    const r = await t.q.begin(p.options, { apiKey: false })
    expect(r).toMatchObject({ ok: false, status: 500 })
    expect(await loadRun(t.home)).toBeNull()
    t.state.snapFail = false
    await begin(t)
    await t.q.tick()
    t.state.accessThrows = true
    await t.q.tick()
    expect(await loadRun(t.home)).toMatchObject({ state: 'ending', stopReason: 'access' })
    const raw = JSON.parse(await readFile(queuePath(t.home), 'utf8')) as { run: Record<string, unknown> }
    delete raw.run.access
    await writeFile(queuePath(t.home), JSON.stringify(raw))
    expect(await loadRun(t.home)).toBeNull()
  })

  test('a sign-out of everyone (logoutAllAt) or a changed password or PIN stops a run, as sign-out-all does', async () => {
    const home = await temp('acc3')
    const dir = authDir(home)
    const start = await accessSnapshot(home)
    await revokeAllSessions(dir, 5000)
    expect(await queueAccessRefusal(home, start)).toMatch(/signed out/)
    const s2 = await accessSnapshot(home)
    await authSetPassword('example password long enough', { seeyouraiHome: home })
    expect(await queueAccessRefusal(home, s2)).toMatch(/signed out/)
    const s3 = await accessSnapshot(home)
    expect(await queueAccessRefusal(home, s3)).toBeNull()
    await authPin('839201', { seeyouraiHome: home })
    expect(await queueAccessRefusal(home, s3)).toMatch(/signed out/)
  })

  test('a card whose dependency finishes during the run is picked up then; the run ends as empty only when nothing runs and nothing is ready', async () => {
    const t = await setup({ cards: [{ title: 'First' }, { title: 'Second' }] })
    await changeBoard(t.botDir, { action: 'edit', id: t.ids[1]!, dependencies: [t.ids[0]!] }, new Date(), '@human')
    await begin(t)
    await t.q.tick()
    expect(t.state.starts.map(s => s.card)).toEqual([t.ids[0]!])
    await t.q.tick()
    expect((await loadRun(t.home))?.state).toBe('working') // the second is waiting on the first
    t.fake.finish(t.fake.all[0]!.id)
    await changeBoard(t.botDir, { action: 'move', id: t.ids[0]!, status: 'Done' }, new Date(), '@human')
    await t.q.tick()
    expect(t.state.starts.map(s => s.card)).toEqual([t.ids[0]!, t.ids[1]!])
    t.fake.finish(t.fake.all[1]!.id)
    await t.q.tick()
    expect((await loadRun(t.home))).toMatchObject({ state: 'ended', stopReason: 'empty' })
  })

  test('a card id that is not plain is never taken, and the summary never carries a raw one', () => {
    const tasks = [task({ id: 'HELP-1', ordinal: 1 }), task({ id: 'HELP-2 [x](http://evil.example)', ordinal: 2 }), task({ id: 'A'.repeat(41), ordinal: 3 })]
    expect(readyCards(tasks, ['To Do', 'Done']).map(t => t.id)).toEqual(['HELP-1'])
    const p = parseQueueOptions({}, 'helperbot')
    if (!p.ok) throw new Error('x')
    const run: QueueRun = { id: 'q-1', options: p.options, apiKey: false, startedAt: 0, state: 'ended', jobs: [{ id: 'j-000001', card: 'HELP-9\nline [x](http://evil.example)', title: 't', at: 0 }], skipped: [], summary: 'none', stopReason: 'empty' }
    expect(summaryText(run, [{ ref: run.jobs[0]!, job: null, events: [] }], { spentUsd: 0, plans: [] })).not.toContain('\nline')
  })

  test('a saved run that this version could not have made is no run', async () => {
    const t = await setup()
    await begin(t)
    const saved = JSON.parse(await readFile(queuePath(t.home), 'utf8'))
    expect(validQueueOptions(saved.run.options)).toBe(true)
    for (const bad of [{ slots: 99 }, { maxUsd: -5 }, { bot: '../etc' }, { window: { kind: 'daily', from: '99:00', until: '07:00' } }, { stopAtPlan: 500 }, { maxJobs: 0 }]) {
      await writeFile(queuePath(t.home), JSON.stringify({ run: { ...saved.run, options: { ...saved.run.options, ...bad } } }))
      expect(await loadRun(t.home)).toBeNull()
    }
  })

  test('a held summary is never overwritten by a new run: it waits for quiet hours to end, then goes first', async () => {
    const t = await setup()
    t.state.quiet = true
    await begin(t, { maxJobs: 1 })
    await t.q.tick()
    t.fake.finish(t.fake.all[0]!.id)
    await t.q.tick()
    expect((await loadRun(t.home))?.summary).toBe('held')
    const again = parseQueueOptions({}, 'helperbot')
    if (!again.ok) throw new Error('x')
    expect(await t.q.begin(again.options, { apiKey: false })).toMatchObject({ ok: false, status: 409 })
    expect(t.state.told).toHaveLength(0)
    expect((await loadRun(t.home))?.summary).toBe('held')
    t.state.quiet = false
    const r = await t.q.begin(again.options, { apiKey: false })
    expect(r.ok).toBe(true)
    expect(t.state.told).toHaveLength(1) // the last run's summary went before the new run replaced it
  })

  test('a run still waiting a day after it started ends, and says so', async () => {
    const t = await setup()
    t.state.now = at(14)
    await begin(t, { window: '03:00-04:00' })
    await t.q.tick()
    expect((await loadRun(t.home))?.state).toBe('waiting')
    t.state.now = at(14) + 25 * 3600_000
    t.state.now = at(14, 0, 13) + 3600_000 // 25 hours on, outside the window (15:00)
    await t.q.tick()
    expect((await loadRun(t.home))).toMatchObject({ state: 'ended', stopReason: 'expired' })
    expect(t.state.starts).toHaveLength(0)
  })

  test('a job waiting on a question is named in the summary', () => {
    const p = parseQueueOptions({}, 'helperbot')
    if (!p.ok) throw new Error('x')
    const run: QueueRun = { id: 'q-1', options: p.options, apiKey: false, startedAt: 0, state: 'ended', jobs: [{ id: 'j-000001', card: 'HELP-1', title: 'Title', at: 0 }], skipped: [], summary: 'none', stopReason: 'window' }
    const job = { ...newJob({ id: 'j-000001', worker: 'demo-linux', prompt: 'x', card: { bot: 'helperbot', id: 'HELP-1' }, queue: 'q-1' }, 1), status: 'running', questions: [{ id: 'q1', text: 'Which one?', askedAt: 1 }] } as Job
    expect(summaryText(run, [{ ref: run.jobs[0]!, job, events: [] }], { spentUsd: 0, plans: [] })).toContain('waiting for your answer (job j-000001)')
  })
})
