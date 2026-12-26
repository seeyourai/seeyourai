// Who hears of held files, with a clock the test moves (brain/held-told.ts).
import { describe, expect, test } from 'bun:test'
import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { tellHeld, type HeldTold } from '../src/brain/held-told.ts'
import type { Held } from '../src/brain/brain-guard.ts'
import { mkdtemp } from './tmp.ts'

const HOUR = 3600_000
const file = (path: string): Held => ({ path, reason: 'media' })
const old = file('clip.mp4')

async function rig(can: { agent?: boolean; steward?: boolean; owner?: boolean } = {}) {
  const stateDir = await mkdtemp(join(tmpdir(), 'syai-held-'))
  const got = { agent: [] as string[], steward: [] as string[], owner: [] as string[] }
  const ok = { agent: true, steward: true, owner: true, ...can }
  const run = (now: number, held: Held[] = [old], news: Held[] = [], shared: Held[] = []) => {
    const o: HeldTold = {
      stateDir, agent: 'helperbot', now,
      tellAgent: async (_s, m) => (ok.agent ? got.agent.push(m) > 0 : false),
      tellSteward: async t => (ok.steward ? got.steward.push(t.what) > 0 : false),
      tellOwner: async m => (ok.owner ? got.owner.push(m) > 0 : false),
    }
    return tellHeld(o, news, held, shared)
  }
  const counts = () => [got.agent.length, got.steward.length, got.owner.length]
  return { stateDir, got, ok, run, counts }
}

describe('held files', () => {
  test('the agent first, also for a file held from before; the Steward a day after that', async () => {
    const t = await rig()
    // As the version before wrote it: held, never told.
    await writeFile(join(t.stateDir, 'HELD_TOLD'), JSON.stringify({ 'clip.mp4': { at: 0 } }))
    await t.run(100 * HOUR)
    expect(t.counts()).toEqual([1, 0, 0])
    expect(t.got.agent[0]).toContain('clip.mp4')
    await t.run(123 * HOUR)
    expect(t.counts()).toEqual([1, 0, 0])
    await t.run(124 * HOUR)
    await t.run(200 * HOUR)
    expect(t.counts()).toEqual([1, 1, 0])
  })

  test('one the old version had already sent up is still told to its agent, and nobody else again', async () => {
    const t = await rig()
    await writeFile(join(t.stateDir, 'HELD_TOLD'), JSON.stringify({ 'clip.mp4': { at: 0, up: true } }))
    await t.run(100 * HOUR)
    await t.run(200 * HOUR)
    expect(t.counts()).toEqual([1, 0, 0])
  })

  test('an agent that cannot be asked goes to the Steward at once, and the owner only without one', async () => {
    const t = await rig({ agent: false })
    await t.run(0)
    await t.run(48 * HOUR)
    expect(t.counts()).toEqual([0, 1, 0])
    const alone = await rig({ agent: false, steward: false })
    await alone.run(0)
    expect(alone.counts()).toEqual([0, 0, 1])
  })

  test('nobody could be told: not counted as told, and tried again', async () => {
    const t = await rig({ agent: false, steward: false, owner: false })
    expect(await t.run(0, [old], [old])).toBe(false)
    t.ok.owner = true
    await t.run(HOUR)
    expect(t.counts()).toEqual([0, 0, 1])
  })

  test('a day-old file with the Steward gone goes to the owner', async () => {
    const t = await rig({ steward: false })
    await t.run(0)
    await t.run(25 * HOUR)
    expect(t.counts()).toEqual([1, 0, 1])
  })

  test('a shared file is followed up by the agent that told of it, and by no other', async () => {
    const t = await rig()
    const shared = file('shared/clip.mp4')
    await t.run(0, [], [shared])
    await t.run(25 * HOUR, [], [], [shared, file('shared/other.mp4')])
    expect(t.counts()).toEqual([1, 1, 0])
    expect(t.got.steward[0]).not.toContain('other.mp4')
  })

  test('the clock is set back a month: the Steward hears within two days, not a month later', async () => {
    const t = await rig()
    await t.run(1000 * HOUR)
    for (let at = 280; at < 328; at++) await t.run(at * HOUR)
    expect(t.got.steward).toHaveLength(1)
  })

  // Root may write anywhere, so there is nothing to see as root.
  test.skipIf(process.getuid?.() === 0)('a record that can be read and no longer written floods nobody', async () => {
    for (const [record, can] of [
      [{ 'clip.mp4': { at: 0, agent: 0 } }, { steward: false }], [{ 'clip.mp4': { at: 0, agent: 0 } }, {}], [{ 'clip.mp4': { at: 0 } }, {}],
    ] as const) {
      const t = await rig(can)
      await writeFile(join(t.stateDir, 'HELD_TOLD'), JSON.stringify(record))
      await chmod(t.stateDir, 0o555)
      try {
        for (let m = 0; m < 6 * 60; m++) await t.run(48 * HOUR + m * 60_000)
      } finally { await chmod(t.stateDir, 0o755) }
      const said = t.counts().reduce((a, b) => a + b, 0)
      expect(said).toBeGreaterThan(5)
      expect(said).toBeLessThan(15)
    }
  })

  test('a damaged record, or one that cannot be written, silences nobody', async () => {
    const t = await rig()
    await writeFile(join(t.stateDir, 'HELD_TOLD'), '')
    await t.run(0)
    await t.run(25 * HOUR)
    expect(t.counts()).toEqual([1, 1, 0])
    const full = await rig()
    await mkdir(join(full.stateDir, 'HELD_TOLD'))
    for (let m = 0; m < 6 * 60; m++) await full.run(m * 60_000)
    expect(full.got.steward.length).toBeGreaterThan(5)
    expect(full.got.steward.length).toBeLessThan(15)
  })
})
