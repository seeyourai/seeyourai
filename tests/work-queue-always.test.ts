// A queue run that stays on (`--window always`, "Keep going"): it waits for cards, its limits are per day (07:00 to 07:00),
// a card it ran or could not start is left alone until the card changes, one summary a day, and a restart goes on with it.
// The rules: workers/work-queue.ts; the service: commands/work-queue.ts. A fake clock, a fake job service, nothing waited for.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { changeBoard, loadBoard } from '../src/board/store.ts'
import { queueBody, runQueueCli } from '../src/commands/queue-cli.ts'
import { createWorkQueue, loadRun, queuePath, type WorkQueue } from '../src/commands/work-queue.ts'
import { changeForm, DEFAULT_FORM, queueRequest, stateWord, WINDOW_CHOICES } from '../src/ui/work-queue.ts'
import type { JobService } from '../src/workers/job-files.ts'
import { inQuietHours } from '../src/workers/job-notice.ts'
import { newJob, type Job } from '../src/workers/job-store.ts'
import { parseQueueOptions, validQueueOptions, windowWords, type QueueRun } from '../src/workers/work-queue.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

// December 2026, local time (the day is local).
const at = (h: number, m = 0, day = 12) => new Date(2026, 11, day, h, m, 0, 0).getTime()

async function setup(titles: string[] = [], labels: string[] = ['ready']) {
  const home = await mkdtemp(join(tmpdir(), 'syai-queue-always-'))
  temps.push(home)
  const botDir = join(home, 'brains', 'helperbot')
  await mkdir(botDir, { recursive: true })
  const all: Job[] = []
  const s = { now: at(10), plan: {} as Record<string, number>, told: [] as string[], starts: [] as string[], asked: 0, reach: true, refuse: new Set<string>(), denied: null as string | null, crash: false, crashAfter: false }
  const cards = async () => (await loadBoard(botDir, 'helperbot')).tasks
  const add = async (title: string, l = labels) => { await changeBoard(botDir, { action: 'add', title, labels: l }, new Date(), '@human'); return (await cards()).find(t => t.title === title)!.id }
  const ids: string[] = []
  for (const t of titles) ids.push(await add(t))
  const make = (): WorkQueue => createWorkQueue({
    home,
    jobs: {
      list: async () => [...all], get: async (id: string) => all.find(j => j.id === id) ?? null,
      events: async (id: string) => { const job = all.find(j => j.id === id); return job ? { job, events: [], next: 0 } : null },
    } as unknown as JobService,
    botDir: async b => (b === 'helperbot' ? botDir : null),
    decl: async () => undefined,
    start: async (bot, card, grant) => {
      s.asked++
      if (s.crash) throw new Error('stopped in the middle')
      if (s.refuse.has(card)) return { ok: false, error: 'refused for the test' }
      const has = (await cards()).find(t => t.id === card)!.labels
      const worker = has.find(l => l.startsWith('on:'))?.slice(3) ?? 'demo-linux'
      const key = has.includes('runner:agent-sdk')
      const full = key ? null : await grant.planFull?.(worker)
      if (full) return { ok: false, error: full, plan: true }
      s.starts.push(card)
      const job = newJob({ id: `j-${String(all.length + 1).padStart(6, '0')}`, worker, prompt: 'x', card: { bot, id: card }, askedBy: bot, queue: grant.queue, ...(key ? { runner: 'agent-sdk' as const, maxBudgetUsd: 5 } : {}) }, s.now)
      all.push({ ...job, status: 'running' })
      await changeBoard(botDir, { action: 'move', id: card, status: 'In Progress' }, new Date(), '@human')
      if (s.crashAfter) throw new Error('stopped before the job was written down')
      return { ok: true, job }
    },
    plan: async c => s.plan[c] ?? null,
    access: async () => s.denied,
    snapshot: async () => ({ signIn: true, terminal: true, revoked: '0:0' }),
    notify: async (_, text) => { s.told.push(text); return s.reach },
    quiet: inQuietHours,
    now: () => s.now,
    log: () => {},
  })
  const t = {
    home, botDir, s, all, ids, add, make, q: make(),
    begin: async (o: object = {}, apiKey = false) => {
      const p = parseQueueOptions({ window: 'always', ...o }, 'helperbot')
      if (!p.ok) throw new Error(p.error)
      const r = await t.q.begin(p.options, { apiKey })
      if (!r.ok) throw new Error(r.error)
    },
    tick: async (now?: number) => { if (now !== undefined) s.now = now; await t.q.tick() },
    /** Every open job ends. */
    end: (o: Partial<Job> = {}) => { all.forEach((j, i) => { if (j.status === 'running') all[i] = { ...j, status: 'done', endedAt: s.now, ...o } }) },
    back: (id: string) => changeBoard(botDir, { action: 'move', id, status: 'To Do' }, new Date(), '@human'),
    run: () => loadRun(home),
    words: async () => (await t.q.status('helperbot')).words,
  }
  return t
}

describe('the choice', () => {
  test('always has no hours, and no API-key money unless the owner names an amount', () => {
    expect(parseQueueOptions({ window: 'always' }, 'helperbot')).toEqual({ ok: true, options: { bot: 'helperbot', slots: 2, window: { kind: 'always' }, maxJobs: 10, maxHours: null, maxUsd: 0, stopAtPlan: 90 } })
    expect(parseQueueOptions({ window: 'always', maxUsd: '4' }, 'helperbot')).toMatchObject({ ok: true, options: { maxUsd: 4 } })
    expect(parseQueueOptions({ window: 'always', maxHours: '3' }, 'helperbot')).toMatchObject({ ok: false, error: expect.stringContaining('stays on') })
    expect(windowWords({ kind: 'always' })).toBe('always')
  })
  test('a saved one with hours is no run this version made', () => {
    const p = parseQueueOptions({ window: 'always' }, 'helperbot')
    if (!p.ok) throw new Error(p.error)
    expect(validQueueOptions(p.options)).toBe(true)
    expect(validQueueOptions({ ...p.options, maxHours: 3 })).toBe(false)
  })
  test('the panel offers it; choosing it takes the API-key money off until the owner puts it on', () => {
    expect(WINDOW_CHOICES.map(c => c.value)).toEqual(['overnight', 'now', 'always'])
    const on = changeForm(DEFAULT_FORM, { window: 'always' })
    expect(queueRequest('helperbot', on)).toMatchObject({ window: 'always', maxUsd: '0' })
    expect(changeForm(on, { runner: 'agent-sdk' }).maxUsd).toBe('10')
    expect(changeForm(on, { window: 'now' }).maxUsd).toBe('10')
    expect(changeForm(on, { maxUsd: '3' }).maxUsd).toBe('3')
    expect(changeForm({ ...DEFAULT_FORM, maxUsd: '3' }, { window: 'now' }).maxUsd).toBe('3')
  })
  test('the command says the limits are a day\'s, when the summary comes and how to stop', async () => {
    const p = parseQueueOptions({ window: 'always' }, 'helperbot')
    if (!p.ok) throw new Error(p.error)
    expect(queueBody(['--window', 'always'])).toEqual({ window: 'always' })
    let out = ''
    await runQueueCli(['work', '--window', 'always'], { home: '/nowhere', port: 4300, env: {}, write: x => { out += x }, startAsOwner: async () => ({ ok: true, run: { options: p.options } as QueueRun }) })
    expect(out).toContain('until you stop it')
    expect(out).toContain('at most 10 jobs a day, $0 of API key a day')
    expect(out).toContain('seeyourai queue stop')
  })
})

describe('a run that stays on', () => {
  test('with no ready card it waits, says so, and takes the next one that becomes ready, days later too', async () => {
    const t = await setup()
    await t.begin()
    await t.tick()
    expect(await t.run()).toMatchObject({ state: 'working', waits: 'empty' })
    expect(await t.words()).toMatch(/^On until you stop it.*Waiting for the next ready card/)
    expect(stateWord((await t.run())!)).toBe('On, waiting')
    await t.tick(at(15, 0, 15))
    const id = await t.add('Added later')
    await t.tick()
    expect(t.s.starts).toEqual([id])
    t.end()
    await t.tick()
    expect(await t.run()).toMatchObject({ state: 'working' })
  })

  test('the most jobs are a day\'s: at the limit it pauses and says so, and goes on at 07:00', async () => {
    const t = await setup(['One', 'Two', 'Three'])
    await t.begin({ maxJobs: 1 })
    await t.tick()
    t.end()
    await t.tick()
    expect(t.s.starts).toHaveLength(1)
    expect(await t.run()).toMatchObject({ state: 'working', waits: 'jobs' })
    expect(await t.words()).toMatch(/^Paused: .*most jobs for the day.*07:00/)
    expect(stateWord((await t.run())!)).toBe('On, paused')
    await t.tick(at(6, 59, 13)) // past midnight is still the same day
    expect(t.s.starts).toHaveLength(1)
    await t.tick(at(7, 0, 13))
    expect(t.s.starts).toHaveLength(2)
    expect(await t.words()).toContain('1 of 1 jobs today')
  })

  test('a clock set back does not start a new day', async () => {
    const t = await setup(['One', 'Two'])
    await t.begin({ maxJobs: 1 })
    await t.tick()
    t.end()
    await t.tick(at(10, 0, 11))
    expect(t.s.starts).toHaveLength(1)
  })

  test('the API-key money is a day\'s, and with none named no key card is started', async () => {
    const t = await setup(['One', 'Two'], ['ready', 'runner:agent-sdk'])
    await t.begin({ maxUsd: 5, slots: 1 }, true)
    await t.tick()
    t.end({ costUsd: 5 })
    await t.tick()
    expect(t.s.starts).toHaveLength(1)
    expect(await t.run()).toMatchObject({ waits: 'money' })
    expect(await t.words()).toMatch(/^Paused: .*API-key money for the day.*07:00/)
    await t.tick(at(7, 0, 13))
    expect(t.s.starts).toHaveLength(2)
    const off = await setup(['One'], ['ready', 'runner:agent-sdk'])
    await off.begin({}, true)
    await off.tick()
    await off.tick(at(8, 0, 13))
    expect(off.s.starts).toEqual([])
  })

  test('a clock that jumped ahead and was set right again still counts the money of new jobs', async () => {
    const t = await setup(['One'], ['ready', 'runner:agent-sdk'])
    await t.begin({ maxUsd: 5, slots: 1 }, true)
    await t.tick()
    t.end({ costUsd: 5 })
    await t.tick(at(10, 0, 20)) // the day turns while the clock is wrong
    await t.tick(at(11))
    await t.add('Two')
    await t.add('Three')
    await t.tick()
    expect(t.s.starts).toHaveLength(2)
    t.end({ costUsd: 5 })
    await t.tick()
    expect(t.s.starts).toHaveLength(2)
    expect(await t.run()).toMatchObject({ waits: 'money' })
    // With no list of the jobs from before the day, every job counts.
    const raw = JSON.parse(await readFile(queuePath(t.home), 'utf8'))
    const { before: _before, ...today } = raw.run.today
    await writeFile(queuePath(t.home), JSON.stringify({ run: { ...raw.run, today } }))
    expect((await t.q.status('helperbot')).committedUsd).toBe(10)
    for (const bad of [{ today: { ...today, before: 'j-000001' } }, { today: { ...today, before: [1] } }, { told: 'j-000001' }, { told: [null] }]) {
      await writeFile(queuePath(t.home), JSON.stringify({ run: { ...raw.run, ...bad } }))
      expect(await t.run()).toBeNull()
    }
  })

  test('a full plan pauses it until there is room; cards elsewhere go on, and the full one is not asked about on every tick', async () => {
    const t = await setup(['Full'])
    t.s.plan = { 'demo-linux': 95 }
    await t.begin()
    await t.tick()
    expect(await t.run()).toMatchObject({ state: 'working', waits: 'plan', skipped: [], tried: [] })
    expect(await t.words()).toMatch(/^Paused: .*weekly plan.*90%.*room/)
    await t.tick(t.s.now + 15_000)
    expect(t.s.asked).toBe(1)
    const other = await t.add('Elsewhere', ['ready', 'on:demo-mac'])
    await t.tick(t.s.now + 15_000)
    expect(t.s.starts).toEqual([other])
    t.s.plan = { 'demo-linux': 3 }
    await t.tick(t.s.now + 5 * 60_000)
    expect(t.s.starts).toEqual([other, t.ids[0]!])
  })

  test('a card that ran is not started again when it is only put back, on any day or after a restart; a changed one is', async () => {
    const t = await setup(['One'])
    await t.begin()
    await t.tick()
    t.end({ status: 'failed', reason: 'it broke' })
    await t.back(t.ids[0]!)
    await changeBoard(t.botDir, { action: 'note', id: t.ids[0]!, text: 'The job failed.' }, new Date(), '@human')
    await t.tick()
    await t.tick(at(8, 0, 13))
    await t.make().tick()
    expect(t.s.starts).toHaveLength(1)
    const st = await t.q.status('helperbot')
    expect(st.words).toContain(`Left alone: ${t.ids[0]} (it was already started`)
    expect(st.ready).toBe(0)
    expect(st.run!.tried).toBeUndefined() // the page has no use for it
    await changeBoard(t.botDir, { action: 'edit', id: t.ids[0]!, description: 'Try the other way.' }, new Date(), '@human')
    await t.tick()
    expect(t.s.starts).toHaveLength(2)
    t.end({ status: 'failed' })
    await t.back(t.ids[0]!)
    await t.tick()
    expect(t.s.starts).toHaveLength(2)
  })

  test('a card that could not be started is not asked about again until it changes or the next day', async () => {
    const t = await setup(['One'])
    t.s.refuse.add(t.ids[0]!)
    await t.begin()
    await t.tick()
    await t.tick()
    expect(t.s.asked).toBe(1)
    expect(await t.words()).toContain('refused for the test')
    await changeBoard(t.botDir, { action: 'edit', id: t.ids[0]!, description: 'More.' }, new Date(), '@human')
    await t.tick()
    expect(t.s.asked).toBe(2)
    expect((await t.run())!.skipped).toHaveLength(1)
    t.s.refuse.clear()
    await t.tick(at(7, 0, 13))
    expect(t.s.starts).toEqual(t.ids)
    expect(t.s.told).toEqual([]) // nothing ran on the first day
  })

  test('a daemon that dies while it starts a card does not start it again', async () => {
    const t = await setup(['One'])
    await t.begin()
    t.s.crash = true
    await t.tick()
    t.s.crash = false
    await t.make().tick()
    expect(t.s.asked).toBe(1)
    expect((await t.run())!.today!.jobs).toBe(1) // it may have made the job: it counts
  })

  test('a restart goes on with the run and its counts', async () => {
    const t = await setup(['One', 'Two', 'Three'])
    await t.begin({ maxJobs: 2, slots: 1 })
    await t.tick()
    t.end()
    const next = t.make()
    await next.tick()
    t.end()
    await next.tick()
    expect(t.s.starts).toHaveLength(2)
    expect((await next.status('helperbot')).words).toMatch(/^Paused/)
    const raw = JSON.parse(await readFile(queuePath(t.home), 'utf8'))
    for (const bad of [{ today: undefined }, { today: { from: 'x', jobs: 0 } }, { today: { from: 1, jobs: -1 } }, { tried: undefined }]) {
      await writeFile(queuePath(t.home), JSON.stringify({ run: { ...raw.run, ...bad } }))
      expect(await t.run()).toBeNull() // damaged limits are no run, never a run without limits
    }
  })
})

describe('a saved run that does not stay on', () => {
  test('is no run with a day or tried cards in it: they would take its job limit away', async () => {
    const t = await setup(['One'])
    await t.begin({ window: 'now' })
    const raw = JSON.parse(await readFile(queuePath(t.home), 'utf8'))
    expect(await t.run()).not.toBeNull()
    for (const bad of [{ today: { from: at(7), jobs: 0 } }, { tried: [] }]) {
      await writeFile(queuePath(t.home), JSON.stringify({ run: { ...raw.run, ...bad } }))
      expect(await t.run()).toBeNull()
    }
  })
})

describe('one summary a day', () => {
  test('at 07:00, for a day something ran; none for a day nothing did; a job still open is told again when it ended', async () => {
    const t = await setup(['One', 'Two'])
    await t.begin()
    await t.tick()
    t.all[0] = { ...t.all[0]!, status: 'done', endedAt: t.s.now }
    await t.tick(at(23))
    expect(t.s.told).toEqual([])
    await t.tick(at(7, 0, 13))
    await t.tick()
    expect(t.s.told).toHaveLength(1)
    expect(t.s.told[0]).toContain('2 cards worked: 1 done')
    expect(t.s.told[0]).toContain('still running')
    expect(t.s.told[0]).toContain('It stays on until you stop it')
    expect(t.s.told[0]).not.toContain('Stopped because')
    t.end()
    await t.tick(at(7, 0, 14))
    expect(t.s.told).toHaveLength(2)
    expect(t.s.told[1]).toContain('1 card worked: 1 done')
    await t.tick(at(7, 0, 15))
    await t.tick(at(7, 0, 16))
    expect(t.s.told).toHaveLength(2)
  })

  test('a job made just before the daemon died is in a summary, and only once', async () => {
    const t = await setup(['One'])
    await t.begin()
    t.s.crashAfter = true
    await t.tick()
    t.s.crashAfter = false
    t.end()
    await t.make().tick()
    await t.tick(at(7, 0, 13))
    expect(t.s.told).toHaveLength(1)
    expect(t.s.told[0]).toContain(`1 card worked: 1 done`)
    expect(t.s.told[0]).toContain(t.ids[0]!)
    await t.tick(at(7, 0, 14))
    await t.make().tick()
    await t.q.stop()
    await t.tick()
    expect(t.s.told).toHaveLength(1)
  })

  test('the same for a run that does not stay on', async () => {
    const t = await setup(['One'])
    await t.begin({ window: 'now' })
    t.s.crashAfter = true
    await t.tick()
    t.s.crashAfter = false
    t.end()
    await t.make().tick()
    expect(t.s.told).toHaveLength(1)
    expect(t.s.told[0]).toContain('1 card worked: 1 done')
    expect(t.s.told[0]).toContain(t.ids[0]!)
  })

  test('says the day\'s limit was reached, and the money of an open job is not counted twice', async () => {
    const t = await setup(['One'], ['ready', 'runner:agent-sdk'])
    await t.begin({ maxUsd: 5 }, true)
    await t.tick()
    await t.tick(at(7, 0, 13))
    expect(t.s.told[0]).toContain('It reached its API-key money for the day.')
    expect(t.s.told[0]).toContain('$5.00 of $5.00 a day')
    t.end({ costUsd: 5 })
    await t.tick(at(7, 0, 14))
    expect(t.s.told[1]).toContain('$0.00 of $5.00 a day')
  })

  test('a daemon started again at night holds it for the morning, and one that did not arrive comes with the next', async () => {
    const t = await setup(['One'])
    await t.begin()
    await t.tick()
    t.end()
    await t.tick(at(22, 0, 14))
    expect(t.s.told).toEqual([])
    t.s.reach = false
    await t.tick(at(7, 0, 15))
    await t.tick()
    expect(t.s.told).toHaveLength(1)
    t.s.reach = true
    await t.tick(at(7, 0, 16))
    expect(t.s.told).toHaveLength(2)
    expect(t.s.told[1]).toContain('1 card worked')
    await t.tick(at(7, 0, 17))
    expect(t.s.told).toHaveLength(2)
  })
})

describe('turning it off', () => {
  test('Stop takes no new card, lets the open job end, and sends the last summary; with nothing to tell it is silent', async () => {
    const t = await setup(['One', 'Two'])
    await t.begin({ slots: 1 })
    await t.tick()
    await t.q.stop()
    await t.tick()
    t.end()
    await t.tick()
    expect(t.s.starts).toHaveLength(1)
    expect(await t.run()).toMatchObject({ state: 'ended', stopReason: 'stopped' })
    expect(t.s.told).toHaveLength(1)
    expect(t.s.told[0]).toContain('you stopped it')
    const idle = await setup()
    await idle.begin()
    await idle.tick()
    await idle.q.stop()
    await idle.tick()
    expect(await idle.run()).toMatchObject({ state: 'ended' })
    expect(idle.s.told).toEqual([])
  })

  test('what let the owner start it changed: it ends, as any run does', async () => {
    const t = await setup(['One'])
    await t.begin()
    t.s.denied = 'the Terminal was turned off for this computer'
    await t.tick()
    expect(t.s.starts).toEqual([])
    expect(await t.run()).toMatchObject({ state: 'ended', stopReason: 'access' })
  })
})
