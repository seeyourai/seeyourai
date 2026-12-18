import { describe, expect, test } from 'bun:test'
import { insideTick, scheduleCheck, SCHEDULES_NOT_RUNNING_FIX, type ScheduleCheckDeps } from '../src/commands/update-schedules.ts'

// A fake clock: sleeping moves it, so nothing here waits.
function world(over: Partial<ScheduleCheckDeps> & { tickAfter?: number | null; tickAfterReload?: boolean } = {}) {
  let t = 1_000_000
  const log: string[] = []
  let reloaded = false
  const { tickAfter = null, tickAfterReload = false, ...rest } = over
  const check = scheduleCheck({
    wasRunning: true,
    now: () => t,
    sleep: async ms => { t += ms },
    lastTickAt: () => (tickAfter !== null && t >= 1_000_000 + tickAfter ? 1_000_000 + tickAfter : reloaded && tickAfterReload ? t : null),
    installed: async () => 'this',
    reload: async () => { reloaded = true; log.push('reload'); return 'reloaded' },
    ...rest,
  })
  return { check, log, since: 1_000_000, waited: () => t - 1_000_000 }
}

describe('waiting for one tick after an update', () => {
  test('inside a tick: only while that tick still runs (an agent it started keeps the variable for good)', () => {
    expect(insideTick('4242', () => true)).toBe(true)
    expect(insideTick('4242', () => false)).toBe(false)
    for (const v of [undefined, '', '0', '-1', 'x']) expect(insideTick(v, () => true)).toBe(false)
  })

  test('a tick comes: schedules are running, no reload', async () => {
    const w = world({ tickAfter: 20_000 })
    expect(await w.check.confirm(w.since, true)).toEqual({ line: 'Schedules are running.', warn: false })
    expect(w.log).toEqual([])
    expect(w.waited()).toBeLessThan(30_000)
  })

  test('a stamp that is already new returns at once', async () => {
    const w = world({ lastTickAt: () => 1_000_500 })
    expect((await w.check.confirm(w.since, true))?.warn).toBe(false)
    expect(w.waited()).toBe(0)
  })

  test('an old stamp does not count', async () => {
    const w = world({ lastTickAt: () => 999_000 })
    expect((await w.check.confirm(w.since, true))?.warn).toBe(true)
  })

  test('none comes, the job is loaded again and the tick comes', async () => {
    const w = world({ tickAfterReload: true })
    const r = await w.check.confirm(w.since, true)
    expect(r).toEqual({ line: 'Schedules are running (the background job was loaded again).', warn: false })
    expect(w.log).toEqual(['reload'])
  })

  test('none comes at all: a plain warning that says how to fix it, after 150 s + 75 s', async () => {
    const said: string[] = []
    const w = world()
    const r = await w.check.confirm(w.since, true, l => said.push(l))
    expect(r?.warn).toBe(true)
    expect(r?.line).toContain('schedules are not running')
    expect(r?.line).toContain(SCHEDULES_NOT_RUNNING_FIX)
    expect(r?.line).toContain('The update itself is done')
    expect(w.log).toEqual(['reload'])
    expect(w.waited()).toBe(225_000)
    expect(said[0]).toContain('150 s')
  })

  test('schedules were not running before the update: nothing is waited for', async () => {
    const w = world({ wasRunning: false })
    expect(await w.check.confirm(w.since, true)).toBeNull()
    expect(w.waited()).toBe(0)
  })

  test('no daemon and no job here: skipped', async () => {
    const w = world({ installed: async () => 'none' })
    expect(await w.check.confirm(w.since, false)).toBeNull()
    expect(w.waited()).toBe(0)
  })

  test('started by a tick: no wait and no reload (that tick stamps only when it ends)', async () => {
    const w = world({ inTick: true })
    expect(await w.check.confirm(w.since, true)).toBeNull()
    expect(w.waited()).toBe(0)
    expect(w.log).toEqual([])
  })

  test("another home's job is left alone: warned, never reloaded", async () => {
    const w = world({ installed: async () => 'other' })
    const r = await w.check.confirm(w.since, true)
    expect(r?.warn).toBe(true)
    expect(w.log).toEqual([])
    expect(w.waited()).toBe(150_000)
  })

  test('a reload that fails is still a warning, not a crash', async () => {
    const w = world({ reload: async () => { throw new Error('launchctl said no') } })
    const r = await w.check.confirm(w.since, true)
    expect(r?.warn).toBe(true)
    expect(r?.line).not.toContain('loading the background job again')
  })
})
