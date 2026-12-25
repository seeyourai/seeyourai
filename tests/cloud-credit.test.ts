// What is left of a Claude cloud account's plan: its jobs wait while it is used up and go on by themselves. A fake reading, a fake
// start call and a clock the test sets (tests/cloud-kit.ts). No real `claude`, no network.

import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { addCloudRoutine, changeCloudAccount } from '../src/workers/cloud/accounts.ts'
import { loadCredit } from '../src/workers/cloud/limits.ts'
import { cloudRows, cloudWaitState, withCloudWaits } from '../src/workers/cloud/rows.ts'
import { PLAN_REFUSED_MS } from '../src/workers/cloud/runner.ts'
import { cloudCreditWords } from '../src/workers/cloud/view.ts'
import { ADDRESS, fakeCloud, MIN, REPO, setup, TOKEN } from './cloud-kit.ts'

setDefaultTimeout(90_000)

const EMAIL = 'you@example.com', OTHER = 'club@example.com'
const HOUR = 60 * MIN

/** The plan of each email as the next reading finds it: percent used and when it resets. No entry: no answer. */
function plans() {
  const is = new Map<string, { pct: number; resetsAt: number }>()
  const asked: string[] = []
  let clock = () => 0
  const readPlan = async (email: string) => {
    asked.push(email)
    const p = is.get(email)
    if (!p) return null
    const w = (label: string, pct: number) => ({ group: '', window: label, windowLabel: label, pct, remainingPct: 100 - pct, resetsAt: new Date(p.resetsAt).toISOString() })
    return { at: clock(), windows: [w('5-hour', p.pct), w('7-day', 30)] }
  }
  return { is, asked, readPlan, use: (now: () => number) => { clock = now } }
}

async function world(o: { pct?: number; resetIn?: number; label?: string } = {}) {
  const p = plans()
  const t = await setup({ label: o.label ?? EMAIL, readPlan: p.readPlan })
  p.use(t.now)
  if (o.pct !== undefined) p.is.set(EMAIL, { pct: o.pct, resetsAt: t.now() + (o.resetIn ?? HOUR) })
  // The first look starts the reading.
  const look = async () => { await t.runner.tick(); await t.runner.readings() }
  await look()
  const at = { home: t.home, authFolder: authDir(t.home) }
  const waits = async (id: string) => (await withCloudWaits(at, [await t.get(id)], async () => 0, t.now()))[0]!.waitsFor
  const row = async (name = 'cloud.main') => (await cloudRows(at, [], true, t.now())).cloud!.find(c => c.name === name)!
  return { ...t, p, at, look, waits, row }
}

describe('a plan that is used up', () => {
  test('the job waits, says why and until when, and starts once the reset has passed', async () => {
    const t = await world({ pct: 100 })
    const id = await t.create()
    await t.pass(3)
    expect(t.cloud.fired.length).toBe(0)
    expect((await t.get(id)).status).toBe('queued')
    expect(await t.waits(id)).toContain('is used up (limit reached, back ')
    expect(await cloudWaitState(t.at, 'cloud.main', REPO, 0, t.now())).toMatchObject({ is: 'busy', usage: expect.stringContaining('its plan is used up') })
    expect((await t.row()).credit).toMatchObject({ spent: expect.stringContaining('limit reached'), used: [{ window: '5-hour', pct: 100 }, { window: '7-day', pct: 30 }] })
    expect((await cloudRows(t.at, [], false, t.now())).cloud![0]!.credit).toBeUndefined()
    await t.pass(55)
    expect(t.cloud.fired.length).toBe(0)
    // The reading still says 100%: the reset time it named has passed.
    await t.pass(3)
    expect(t.cloud.fired.length).toBe(1)
    expect((await t.get(id)).status).toBe('running')
  })

  test('a reading that shows room again starts it before the reset', async () => {
    const t = await world({ pct: 100, resetIn: 5 * HOUR })
    const id = await t.create()
    await t.pass(2)
    t.p.is.set(EMAIL, { pct: 40, resetsAt: t.now() + HOUR })
    await t.pass(4)
    await t.runner.readings()
    await t.pass(1)
    expect((await t.get(id)).status).toBe('running')
  })

  test('the account is asked no more often than the meter keeps an answer', async () => {
    const t = await world({ pct: 10 })
    for (let i = 0; i < 30; i++) { t.advance(20_000); await t.look() }
    expect(t.p.asked.length).toBe(3)
  })

  test('a queued job does not run out of its wait while the plan is used up', async () => {
    const t = await world({ pct: 100, resetIn: 5 * HOUR })
    const id = await t.create()
    for (let i = 0; i < 29; i++) { t.advance(10 * MIN); await t.look(); await t.jobs.sweepAll() }
    expect((await t.get(id)).status).toBe('queued')
    t.advance(11 * MIN)
    await t.look()
    await t.jobs.sweepAll()
    expect((await t.get(id)).status).toBe('running')
  })

  test('a switched-off account says so first, and does not come on when the plan has room', async () => {
    const t = await world({ pct: 100 })
    const id = await t.create()
    await changeCloudAccount(t.at.authFolder, 'main', { takesJobs: false })
    expect(await t.waits(id)).toContain('switched off')
    expect(await cloudWaitState(t.at, 'cloud.main', REPO, 0, t.now())).toEqual({ is: 'off' })
    t.p.is.set(EMAIL, { pct: 0, resetsAt: t.now() + 5 * HOUR })
    await t.pass(70)
    await t.runner.readings()
    await t.pass(1)
    expect(t.cloud.fired.length).toBe(0)
  })

  test('of two accounts the one with room goes on, and a job for the other waits for it', async () => {
    const t = await world({ pct: 100, resetIn: 2 * HOUR })
    const github = fakeCloud()
    const added = await addCloudRoutine(t.at.authFolder, { account: 'spare', label: OTHER, repo: REPO, address: ADDRESS, token: TOKEN }, { githubToken: null, fetch: github.fetch, now: t.now() })
    expect(added.ok).toBe(true)
    t.p.is.set(OTHER, { pct: 20, resetsAt: t.now() + HOUR })
    await t.look()
    const out = await t.create()
    const made = await t.jobs.create({ worker: 'cloud.spare', prompt: 'Add a calendar', repo: REPO, asked: ['host'], timeoutSec: 7200 })
    if (!made.ok) throw new Error(made.error)
    await t.pass(2)
    expect(await t.get(made.job.id)).toMatchObject({ status: 'running', worker: 'cloud.spare' })
    expect(await t.get(out)).toMatchObject({ status: 'queued', worker: 'cloud.main' })
  })
})

describe('credit that is not known', () => {
  test('a label that is no email: nothing is read and jobs start', async () => {
    const t = await world({ label: 'my plan' })
    const id = await t.create()
    await t.pass(1)
    expect(t.p.asked).toEqual([])
    expect((await t.get(id)).status).toBe('running')
    expect(cloudCreditWords((await t.row()).credit!, t.now())).toBe('Credit not known')
  })

  test('no such sign-in: jobs start', async () => {
    const t = await world()
    const id = await t.create()
    await t.pass(1)
    expect(t.p.asked).toEqual([EMAIL])
    expect((await t.get(id)).status).toBe('running')
  })

  test('a reading gone stale no longer holds anything', async () => {
    const t = await world({ pct: 100, resetIn: 5 * HOUR })
    const id = await t.create()
    t.p.is.clear()
    await t.pass(14)
    expect((await t.get(id)).status).toBe('queued')
    await t.pass(2)
    expect((await t.get(id)).status).toBe('running')
    expect(cloudCreditWords((await t.row()).credit!, t.now())).toBe('Credit not known · last read 16 min ago')
  })

  test('the reading of another email is not used', async () => {
    const t = await world({ pct: 100 })
    const id = await t.create()
    await changeCloudAccount(t.at.authFolder, 'main', { label: OTHER })
    await t.pass(1)
    expect((await t.get(id)).status).toBe('running')
  })

  test('a reading that never answers holds up nothing, and is given up', async () => {
    const t = await setup({ label: EMAIL, readPlan: () => new Promise(() => {}), readLimitMs: 2000 })
    const id = await t.create()
    await t.runner.tick()
    expect((await t.get(id)).status).toBe('running')
    await t.runner.readings()
    expect((await loadCredit(t.home)).main).toMatchObject({ email: EMAIL })
  })
})

describe('a start Claude refuses for the plan', () => {
  for (const answer of ['plan-429', 'plan-400'] as const) {
    test(`${answer}: the job is kept and started again after a short time`, async () => {
      const t = await world({ label: 'my plan' })
      t.cloud.answers.push(answer)
      const id = await t.create()
      await t.runner.tick()
      expect(t.cloud.fired.length).toBe(1)
      await t.pass(PLAN_REFUSED_MS / MIN - 1)
      expect(t.cloud.fired.length).toBe(1)
      expect((await t.get(id)).status).toBe('running')
      expect((await t.row()).credit!.spent).toContain('limit reached')
      await t.pass(1)
      expect(t.cloud.fired.length).toBe(2)
      expect(JSON.stringify((await t.jobs.events(id, 0))!.events)).toContain('the plan is used up')
      expect(await readFile(join(t.home, 'cloud', 'credit.json'), 'utf8')).not.toContain(TOKEN)
    })
  }

  test('other jobs of that account are not taken meanwhile', async () => {
    const t = await world({ label: 'my plan' })
    t.cloud.answers.push('plan-429')
    await t.create()
    await t.runner.tick()
    const next = await t.create()
    await t.pass(2)
    expect((await t.get(next)).status).toBe('queued')
  })

  test('a refusal that does not name the plan is read as before', async () => {
    const t = await world({ label: 'my plan' })
    t.cloud.answers.push('400')
    const id = await t.create()
    await t.runner.tick()
    expect(await t.get(id)).toMatchObject({ status: 'failed' })
    expect((await t.row()).credit!.spent).toBeUndefined()
  })
})

test('the words for a reading', () => {
  const now = Date.parse('2026-01-01T12:00:00Z')
  const used = [{ window: '5-hour', pct: 40.4, resetsAt: null }, { window: '7-day', pct: 72, resetsAt: new Date(now - 1).toISOString() }]
  expect(cloudCreditWords({ at: now - 3 * MIN, used }, now)).toBe('Plan used: 5-hour 40%, 7-day reset since · read 3 min ago')
})
