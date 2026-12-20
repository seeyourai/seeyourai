// Smart schedule ticks: delivery by default for an agent with a heartbeat, one run when a tick is due again while
// the last is pending, and the overlap check. Invented agent, temp folders, no tmux.

import { afterAll, afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { queueRun } from '../src/commands/schedule-channel.ts'
import { tickOne } from '../src/commands/tick.ts'
import { deliveryOf, readRuns, schedulerDir } from '../src/lib/bot/schedule-runs.ts'
import { jobWords, overlappingSchedules, wordOverlap } from '../src/lib/bot/schedule-overlap.ts'
import { overlapScheduleChecks } from '../src/lib/bot/skill-checks.ts'
import { HEARTBEAT_PROMPT, heartbeatText } from '../src/lib/bot/heartbeat.ts'
import { weeklyInsightText } from '../src/lib/bot/weekly-insight.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'

const temps: string[] = []
afterAll(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }) })
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'syai-smart-'))
  temps.push(d)
  return d
}

describe('default delivery', () => {
  test('an agent with a heartbeat is tracked unless its owner chose', () => {
    expect(deliveryOf({})).toBe('tracked')
    expect(deliveryOf({ HEARTBEAT: 'auto' })).toBe('tracked')
    expect(deliveryOf({ HEARTBEAT: '4h' })).toBe('tracked')
    expect(deliveryOf({ SCHEDULE_DELIVERY: 'type' })).toBe('type')
    expect(deliveryOf({ SCHEDULE_DELIVERY: 'channel' })).toBe('channel')
    expect(deliveryOf({ SCHEDULE_DELIVERY: 'tracked', HEARTBEAT: 'off' })).toBe('tracked')
  })
  test('an agent without a heartbeat keeps typed', () => {
    expect(deliveryOf({ HEARTBEAT: 'off' })).toBe('type')
    expect(deliveryOf({ HEARTBEAT: ' OFF ' })).toBe('type')
  })
})

describe('a tick that is due again while the last is pending', () => {
  afterEach(() => { setSystemTime() })
  test('stays one run, recorded as skipped', async () => {
    setSystemTime(new Date(2026, 11, 17, 12, 0, 10)) // noon: the agent's own nightly run is not due and cannot add a second one
    const home = tmp()
    const ctx = makeTestCtx('helperbot', {
      seeyouraiHome: home,
      botDir: join(home, 'helperbot'),
      schedulesDir: join(home, 'helperbot', 'schedules'),
      stateDir: join(home, 'helperbot', '.watchdog'),
      botEnvPath: join(home, 'bots', 'helperbot.env'),
      raw: { SCHEDULE_DELIVERY: 'tracked' },
    })
    mkdirSync(ctx.schedulesDir, { recursive: true })
    writeFileSync(join(ctx.schedulesDir, 'nudge.md'), '---\ncron: "* * * * *"\n---\nGo.')
    const logs: string[] = []
    const deps = { autosync: async () => {}, log: async (m: string) => void logs.push(m) }
    await tickOne(ctx, deps) // not running: queued
    const dir = schedulerDir(home, 'helperbot')
    expect(readRuns(dir)).toHaveLength(1)
    await queueRun(ctx, 'nudge', async () => {}, { now: () => Date.now() + 60_000 })
    await tickOne(ctx, deps)
    const runs = readRuns(dir)
    expect(runs).toHaveLength(1)
    expect(runs[0]!.skipped).toBeGreaterThanOrEqual(1)
    expect(logs).toContainEqual(expect.stringContaining('skipped: the last one was still pending'))
  })
})

describe('overlapping schedules', () => {
  const nudge = '---\ncron: "*/30 * * * *"\n---\nWork the queue: look at your board, finish what is finished, pick the most valuable next thing and do it.\n'
  const heartbeat = `---\ncron: "20 */4 * * *"\n---\n${HEARTBEAT_PROMPT}\n`
  const setup = (files: Record<string, string>) => {
    const botDir = join(tmp(), 'helperbot')
    mkdirSync(join(botDir, 'schedules'), { recursive: true })
    for (const [n, t] of Object.entries(files)) writeFileSync(join(botDir, 'schedules', n), t)
    return botDir
  }
  const now = new Date(2026, 11, 17, 9, 0).getTime()

  test('a work-the-queue nudge next to a heartbeat is flagged, with the fix', () => {
    const botDir = setup({ 'work-the-queue.md': nudge, 'heartbeat.md': heartbeat })
    expect(overlappingSchedules(botDir, now)).toHaveLength(1)
    const f = overlapScheduleChecks({ home: '/nowhere', botDir, builtIn: [], knows: () => true, now })
    expect(f).toHaveLength(1)
    expect(f[0]).toMatchObject({ check: 'schedule' })
    expect(f[0]!.fix).toContain('enabled: false')
  })
  test('a paused one, or another job, or another hour, is not', () => {
    expect(overlappingSchedules(setup({ 'a.md': nudge.replace('---\n', '---\nenabled: false\n'), 'heartbeat.md': heartbeat }), now)).toEqual([])
    const flights = '---\ncron: "*/30 * * * *"\n---\nCheck demo flight fares to the coast and write a short note about hotels.\n'
    expect(overlappingSchedules(setup({ 'flights.md': flights, 'heartbeat.md': heartbeat }), now)).toEqual([])
    const farOff = '---\ncron: "0 3 * * *"\n---\nWork the queue: look at your board, finish what is finished, pick the most valuable next thing and do it.\n'
    const hb = '---\ncron: "0 15 * * *"\n---\n' + HEARTBEAT_PROMPT + '\n'
    expect(overlappingSchedules(setup({ 'nudge.md': farOff, 'heartbeat.md': hb }), now)).toEqual([])
  })
  test('a pair where exactly one has a when: check is not flagged; two with checks still are', () => {
    const checked = nudge.replace('---\n', '---\nwhen: test -f /tmp/demo-flag\n')
    expect(overlappingSchedules(setup({ 'work-the-queue.md': checked, 'heartbeat.md': heartbeat }), now)).toEqual([])
    const both = heartbeat.replace('---\n', '---\nwhen: test -f /tmp/demo-other\n')
    expect(overlappingSchedules(setup({ 'work-the-queue.md': checked, 'heartbeat.md': both }), now)).toHaveLength(1)
  })
  test('the built-in heartbeat and weekly insight, due in the same minute, are not the same job', () => {
    const sunday = new Date(2026, 11, 20, 9, 0).getTime()
    const files = { 'heartbeat.md': heartbeatText('10 * * * *'), 'weekly-insight.md': weeklyInsightText('10 18 * * 0') }
    expect(overlappingSchedules(setup(files), sunday)).toEqual([])
    // A managed heartbeat is still compared by what it asks for.
    expect(overlappingSchedules(setup({ 'work-the-queue.md': nudge, 'heartbeat.md': files['heartbeat.md'] }), sunday)).toHaveLength(1)
  })
  test('one shared word is not enough', () => {
    const { shared, share } = wordOverlap(jobWords('a', 'queue'), jobWords('b', 'queue board memory notes'))
    expect(shared).toEqual(['queue'])
    expect(share).toBeGreaterThan(0.5)
    const x = '---\ncron: "0 * * * *"\n---\nqueue\n'
    const y = '---\ncron: "0 * * * *"\n---\nqueue board memory notes\n'
    expect(overlappingSchedules(setup({ 'x.md': x, 'y.md': y }), now)).toEqual([])
  })
})
