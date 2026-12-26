// A failed push or save (brain/sync-trouble.ts): nobody for half an hour, then the Steward, then the owner.
import { describe, expect, test } from 'bun:test'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { clearTrouble, noteTrouble, PUSH_FAILED, tellTrouble } from '../src/brain/sync-trouble.ts'
import type { SyncRun } from '../src/brain/sync.ts'
import { mkdtemp } from './tmp.ts'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
/** A real date, for the tests that set the clock back. */
const T0 = 1_800_000_000_000

async function rig(can: { steward?: boolean; owner?: boolean } = {}) {
  const stateDir = await mkdtemp(join(tmpdir(), 'syai-trouble-'))
  const got = { steward: [] as string[], owner: [] as string[] }
  const ok = { steward: true, owner: true, ...can }
  const lines: string[] = []
  const log = async (m: string) => { lines.push(m) }
  const ctx: SyncRun = {
    botDir: stateDir, botName: 'helperbot', stateDir, gitSync: 'on',
    notice: {
      hostName: async () => 'demo-host', identity: (b, h) => `${b}@${h}`,
      notify: async m => (ok.owner ? got.owner.push(m) > 0 : false),
      tellSteward: async t => (ok.steward ? got.steward.push(t.title) > 0 : false),
    },
  }
  const fail = (now: number, secret?: 'new' | 'waiting') => noteTrouble(ctx, log, PUSH_FAILED, now, { reason: 'push failed', message: 'not reaching GitHub', ...(secret ? { secret } : {}) })
  const counts = () => [got.steward.length, got.owner.length]
  return { ctx, log, stateDir, got, ok, lines, fail, counts }
}

describe('a failed push', () => {
  test('nobody for half an hour, then the Steward, and the owner a day later', async () => {
    const t = await rig()
    await t.fail(0)
    await t.fail(29 * MIN)
    expect(t.counts()).toEqual([0, 0])
    await t.fail(30 * MIN)
    await t.fail(23 * HOUR)
    expect(t.counts()).toEqual([1, 0])
    await t.fail(30 * MIN + 24 * HOUR)
    await t.fail(72 * HOUR)
    expect(t.counts()).toEqual([1, 1])
    expect(t.got.owner[0]).toContain('helperbot@demo-host: not reaching GitHub')
  })

  test('a success ends the streak', async () => {
    const t = await rig()
    await t.fail(0)
    await clearTrouble(t.stateDir, PUSH_FAILED)
    await t.fail(40 * MIN)
    expect(t.counts()).toEqual([0, 0])
  })

  test('no Steward: the owner after half an hour; a message that did not go is tried again', async () => {
    const t = await rig({ steward: false, owner: false })
    await t.fail(0)
    await t.fail(31 * MIN)
    expect(t.lines.join()).toContain('could not notify')
    t.ok.owner = true
    await t.fail(41 * MIN)
    await t.fail(60 * MIN)
    expect(t.counts()).toEqual([0, 1])
  })

  test('the day runs out also when nothing is left to push with', async () => {
    const t = await rig()
    await t.fail(0)
    await t.fail(30 * MIN)
    await tellTrouble(t.ctx, t.log, PUSH_FAILED, 25 * HOUR)
    expect(t.counts()).toEqual([1, 1])
  })

  test('a secret is the owner\'s at once, also in the middle of a streak, and a new one again', async () => {
    const t = await rig()
    await t.fail(0)
    await t.fail(30 * MIN)
    await t.fail(31 * MIN, 'new')
    await t.fail(32 * MIN, 'waiting')
    expect(t.counts()).toEqual([1, 1])
    await t.fail(33 * MIN, 'new')
    expect(t.counts()).toEqual([1, 2])
  })

  test('markers an older version left: still waiting, or already told', async () => {
    const t = await rig()
    await writeFile(join(t.stateDir, PUSH_FAILED), 'then push failed\nnot told, since 0\n')
    await t.fail(31 * MIN)
    expect(t.counts()).toEqual([1, 0])
    // It says the owner was told, but not whether that message went: the Steward gets one card, and the day starts.
    await writeFile(join(t.stateDir, PUSH_FAILED), 'then push failed\n')
    await t.fail(100 * HOUR)
    await t.fail(101 * HOUR)
    expect(t.counts()).toEqual([2, 0])
    await t.fail(125 * HOUR)
    expect(t.counts()).toEqual([2, 1])
    expect(await readFile(join(t.stateDir, PUSH_FAILED), 'utf8')).toContain('"owner":true')
  })
})

describe('a marker nobody can be sure of silences nothing', () => {
  /** A failure every ten minutes. */
  const failing = async (t: Awaited<ReturnType<typeof rig>>, from: number, ms: number) => {
    for (let at = from; at <= from + ms; at += 10 * MIN) await t.fail(at)
  }

  for (const [what, text] of [
    ['empty', ''], ['only blank lines', '\n\n'], ['cut short', 'then push failed\n{"since":1'],
    ['of the wrong kind', 'then push failed\n{"since":"x","steward":"y","owner":"no"}\n'], ['a list', 'then x\n[]\n'],
  ] as const) {
    test(`${what}: a week of failures reaches the Steward and the owner`, async () => {
      const t = await rig()
      await writeFile(join(t.stateDir, PUSH_FAILED), text)
      await failing(t, T0, 7 * DAY)
      expect(t.counts()).toEqual([1, 1])
    })
  }

  test('empty, and the remote cannot even be asked: the streak begins all the same', async () => {
    const t = await rig()
    await writeFile(join(t.stateDir, PUSH_FAILED), '')
    for (let at = T0; at <= T0 + 2 * DAY; at += 10 * MIN) await tellTrouble(t.ctx, t.log, PUSH_FAILED, at)
    expect(t.counts()).toEqual([1, 1])
  })

  test('it cannot be written: the owner is told all the same, again now and then, never every minute', async () => {
    const t = await rig()
    await mkdir(join(t.stateDir, PUSH_FAILED)) // a folder where the file goes
    for (let at = T0; at < T0 + 6 * HOUR; at += MIN) await t.fail(at)
    expect(t.got.owner.length).toBeGreaterThan(5)
    expect(t.got.owner.length).toBeLessThan(15)
    expect(t.got.owner[0]).toContain('cannot be written down')
  })

  test('it stops being writable after the Steward was told: the owner hears', async () => {
    const t = await rig()
    await failing(t, T0, HOUR)
    expect(t.counts()).toEqual([1, 0])
    const file = join(t.stateDir, PUSH_FAILED)
    await rm(file)
    await mkdir(file)
    for (let at = T0 + HOUR; at < T0 + 4 * HOUR; at += MIN) await t.fail(at)
    expect(t.got.owner.length).toBeGreaterThan(1)
  })

  test('the clock is set back a month: before anybody was told, and after the Steward was', async () => {
    const early = await rig()
    await early.fail(T0)
    await failing(early, T0 - 30 * DAY, 2 * DAY)
    expect(early.counts()).toEqual([1, 1])
    const late = await rig()
    await failing(late, T0, HOUR)
    expect(late.counts()).toEqual([1, 0])
    await failing(late, T0 - 30 * DAY, 2 * DAY)
    expect(late.got.owner).toHaveLength(1)
  })

  test('nobody can be reached: tried again, but not every minute', async () => {
    const t = await rig({ steward: false, owner: false })
    for (let at = T0; at < T0 + 6 * HOUR; at += MIN) await t.fail(at)
    const tries = t.lines.filter(l => l.includes('could not notify')).length
    expect(tries).toBeGreaterThan(20)
    expect(tries).toBeLessThan(40)
  })

  test('a secret not told yet outlives another failure and a success', async () => {
    const t = await rig({ owner: false })
    await t.fail(T0, 'new')
    await t.fail(T0 + MIN)
    await clearTrouble(t.stateDir, PUSH_FAILED)
    t.ok.owner = true
    await tellTrouble(t.ctx, t.log, PUSH_FAILED, T0 + 20 * MIN)
    expect(t.counts()).toEqual([0, 1])
    await clearTrouble(t.stateDir, PUSH_FAILED)
    expect(await Bun.file(join(t.stateDir, PUSH_FAILED)).exists()).toBe(false)
  })
})
