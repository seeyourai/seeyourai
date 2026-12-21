// Schedules (src/schedules/index.ts): every method of the door, on a temp folder. No fake: nothing takes the door as an
// argument; callers build it from a home, an agent and a folder, so the real one is cheap to use in their tests.

import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  deliveryOf, DREAMING_NAME, HEARTBEAT_KEY, heartbeatError, insideTick, parseHeartbeat, runsFolder, runsOnItsOwn, scheduleCheck, schedulesOf,
  schedulesOnComputer,
} from '../src/schedules/index.ts'
import { recordFired } from '../src/schedules/glance.ts'
import { writeChecks } from '../src/schedules/check.ts'
import { providerStateDir } from '../src/screen/session-notes.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { importsOf, resolveFrom } from './layers.test.ts'
import { mkdtempSync } from './tmp'

const HOUR = 3_600_000

function setup() {
  const root = mkdtempSync('schedules-door-')
  const home = join(root, 'home')
  const botsDir = join(root, 'agents')
  const dir = join(botsDir, 'helperbot')
  mkdirSync(join(dir, 'schedules'), { recursive: true })
  mkdirSync(home, { recursive: true })
  const put = (name: string, text: string) => writeFileSync(join(dir, 'schedules', `${name}.md`), text)
  put('morning', '---\ncron: 30 7 * * *\n---\nCheck the inbox and summarize new mail for the owner.\n')
  put('inbox-digest', '---\ncron: 40 7 * * *\n---\nCheck the inbox and summarize new mail for the owner each morning.\n')
  put('gated', '---\ncron: 0 9 * * *\nwhen: test -f ready.txt\n---\nOnly when the file is there: tidy the folder.\n')
  put('notes', 'No front matter: this one never runs on its own.\n')
  const s = schedulesOf({ home, agent: 'helperbot', dir })
  const all = schedulesOnComputer({ botsDir, seeyouraiHome: home, hasSession: async () => false })
  return { root, home, botsDir, dir, put, s, all }
}

describe('one agent', () => {
  test('waiting counts the runs waiting to be handed over', () => {
    const { home, s } = setup()
    expect(s.waiting()).toBe(0)
    const waiting = join(providerStateDir(home, 'helperbot'), 'waiting')
    mkdirSync(waiting, { recursive: true })
    writeFileSync(join(waiting, 'morning'), String(Date.now()))
    expect(s.waiting()).toBe(1)
  })

  test('glance lists each schedule with a cron, and says which missed a run', () => {
    const { home, s } = setup()
    const now = Date.UTC(2026, 0, 14, 12, 0)
    recordFired(home, 'helperbot', 'morning', now - 3 * 24 * HOUR)
    const g = s.glance(now)
    expect(g.map(e => e.name)).toEqual(['gated', 'inbox-digest', 'morning'])
    expect(g.find(e => e.name === 'morning')!.missedSlot).not.toBeNull()
    expect(g.find(e => e.name === 'inbox-digest')!.lastFired).toBeNull()
    const text = s.glanceText(now)
    expect(text).toContain('Your schedules (schedules/*.md):')
    expect(text).toContain('MISSED')
  })

  test('glanceText is empty for an agent with no schedules, and never throws', () => {
    const root = mkdtempSync('schedules-door-none-')
    expect(schedulesOf({ home: root, agent: 'helperbot', dir: join(root, 'nothing') }).glanceText()).toBe('')
  })

  test('overlaps finds two schedules that ask for the same job in the same hour', () => {
    const { s, put } = setup()
    const found = s.overlaps(Date.UTC(2026, 0, 14, 0, 0))
    expect(found.map(f => [f.a, f.b])).toEqual([['inbox-digest', 'morning']])
    expect(found[0]!.shared).toContain('inbox')
    put('inbox-digest', '---\ncron: 40 7 * * *\nenabled: false\n---\nCheck the inbox and summarize new mail for the owner each morning.\n')
    expect(s.overlaps(Date.UTC(2026, 0, 14, 0, 0))).toEqual([])
  })

  test('waitingForOk names a when: check that has waited for the owner, and for how long', () => {
    const { dir, s } = setup()
    const file = join(dir, 'schedules', 'gated.md')
    const at = statSync(file).mtimeMs - 5 * HOUR
    utimesSync(file, at / 1000, at / 1000)
    const since = statSync(file).mtimeMs
    expect(s.waitingForOk(since + HOUR)).toEqual([])
    const [w, ...rest] = s.waitingForOk(since + 5 * HOUR)
    expect(rest).toEqual([])
    expect(w).toMatchObject({ agent: 'helperbot', schedule: 'gated', command: 'test -f ready.txt', since, waited: '5 hours' })
  })

  test('checks reads the log of when: checks, and firedPayload names only the output of one that fired', () => {
    const { home, s } = setup()
    expect(s.checks()).toEqual([])
    writeChecks(home, 'helperbot', [
      { id: 'abc1-0123abcd', schedule: 'gated', due: 1, startedAt: 2, state: 'fired' },
      { id: 'abc2-0123abce', schedule: 'gated', due: 3, startedAt: 4, state: 'nothing' },
    ])
    expect(s.checks().map(c => c.state)).toEqual(['fired', 'nothing'])
    expect(s.firedPayload('abc1-0123abcd')).toBe(join(home, 'data', 'helperbot', 'runs', 'abc1-0123abcd.txt'))
    expect(s.firedPayload('abc2-0123abce')).toBeNull()
    expect(s.firedPayload('../../etc/passwd')).toBeNull()
    expect(s.firedPayload('abc3-0123abcf')).toBeNull()
  })

  test('provisionHeartbeat and provisionWeeklyInsight keep the managed files', async () => {
    const root = mkdtempSync('schedules-door-prov-')
    const ctx = makeTestCtx('helperbot', { botDir: join(root, 'agent'), seeyouraiHome: join(root, 'home'), schedulesDir: join(root, 'agent', 'schedules'), stateDir: join(root, 'agent', 'state'), raw: { HEARTBEAT: '2h' } })
    const s = schedulesOf({ home: ctx.seeyouraiHome, agent: ctx.botName, dir: ctx.botDir })
    const now = new Date(2026, 0, 7, 10, 0)
    expect(await s.provisionHeartbeat(ctx, now)).toBe('write')
    expect(existsSync(join(ctx.schedulesDir, 'heartbeat.md'))).toBe(true)
    expect(await s.provisionHeartbeat(ctx, now)).toBe('keep')
    expect(await s.provisionWeeklyInsight(ctx)).toBe('write')
    expect(existsSync(join(ctx.schedulesDir, 'weekly-insight.md'))).toBe(true)
    expect(await schedulesOf({ home: ctx.seeyouraiHome, agent: ctx.botName, dir: ctx.botDir }).provisionHeartbeat({ ...ctx, raw: { HEARTBEAT: 'off' } }, now)).toBe('remove')
    expect(existsSync(join(ctx.schedulesDir, 'heartbeat.md'))).toBe(false)
  })
})

describe('every agent on the computer', () => {
  const now = new Date(2026, 0, 14, 12, 0)

  test('list gives each schedule with what it says and its next runs', async () => {
    const { all } = setup()
    const bots = await all.list({ now, nextCount: 2 })
    expect(bots.map(b => [b.bot, b.running])).toEqual([['helperbot', false]])
    const names = bots[0]!.schedules.map(s => s.name)
    expect(names).toEqual(['gated', 'inbox-digest', 'morning', 'notes'])
    const morning = bots[0]!.schedules.find(s => s.name === 'morning')!
    expect(morning.cron).toBe('30 7 * * *')
    expect(morning.next).toHaveLength(2)
    expect(bots[0]!.schedules.find(s => s.name === 'gated')!.checkStatus).toBe('pending')
  })

  test('detail is one schedule in full; a bad or unknown name is refused with a status', async () => {
    const { all } = setup()
    const found = await all.detail({ bot: 'helperbot', name: 'morning', now })
    expect(found.ok).toBe(true)
    if (found.ok) expect(found.detail).toMatchObject({ bot: 'helperbot', name: 'morning' })
    expect(await all.detail({ bot: 'helperbot', name: 'nope', now })).toMatchObject({ ok: false, status: 404 })
    expect(await all.detail({ bot: 'nobody', name: 'morning', now })).toMatchObject({ ok: false, status: 404 })
    expect(await all.detail({ bot: 'helperbot', name: '../x', now })).toMatchObject({ ok: false, status: 400 })
  })

  test('runs reports each schedule over the last days, for all agents or one', async () => {
    const { all } = setup()
    const report = await all.runs({ now, days: 1 })
    expect(report.days).toBe(1)
    expect(report.bots.map(b => b.bot)).toEqual(['helperbot'])
    expect(report.bots[0]!.schedules.map(s => s.name)).toContain('morning')
    expect((await all.runs({ now, bot: 'nobody' })).bots).toEqual([])
    expect((await all.runs({ now, days: 99 })).days).toBe(7)
  })

  test('calendar lays the schedules out on days, for all agents or one', async () => {
    const { all } = setup()
    const from = new Date(2026, 0, 14, 0, 0)
    const cal = await all.calendar({ from, days: 2, now: from })
    expect(cal.days).toHaveLength(2)
    expect(cal.days[0]!.events.map(e => e.schedule)).toContain('morning')
    expect(cal.days[1]!.events.map(e => e.schedule)).toContain('gated')
    expect((await all.calendar({ from, days: 2, bot: 'nobody' })).days.every(d => d.events.length === 0)).toBe(true)
  })
})

describe('the plain names', () => {
  test('names.ts is pure, with everything it reaches: no node: imports, for the dashboard\'s browser code', () => {
    const ROOT = join(import.meta.dir, '..')
    const seen = new Set<string>()
    const bad: string[] = []
    const visit = (f: string) => {
      if (seen.has(f)) return
      seen.add(f)
      for (const spec of importsOf(readFileSync(join(ROOT, f), 'utf8'))) {
        if (/^(node|bun):/.test(spec)) { bad.push(`${f} -> ${spec}`); continue }
        const target = resolveFrom(f, spec, p => existsSync(join(ROOT, p)))
        if (target) visit(target)
      }
    }
    visit('src/schedules/names.ts')
    expect(seen.size).toBeGreaterThan(3)
    expect(bad).toEqual([])
  })

  test('where the runs are kept, and whether a schedule file runs on its own', () => {
    expect(runsFolder('/h', 'helperbot')).toBe(join('/h', 'scheduler', 'helperbot'))
    expect(runsOnItsOwn('---\ncron: 0 9 * * *\n---\nx')).toBe(true)
    expect(runsOnItsOwn('---\nat: 2026-01-01 09:00\n---\nx')).toBe(true)
    expect(runsOnItsOwn('---\nname: x\n---\nx')).toBe(false)
  })

  test('delivery, the heartbeat setting and the built-in names', () => {
    expect(deliveryOf({})).toBe('tracked')
    expect(deliveryOf({ HEARTBEAT: 'off' })).toBe('type')
    expect(deliveryOf({ HEARTBEAT: 'off', SCHEDULE_DELIVERY: 'channel' })).toBe('channel')
    expect(HEARTBEAT_KEY).toBe('HEARTBEAT')
    expect(parseHeartbeat('')).toBe('auto')
    expect(heartbeatError('3h')).toContain('HEARTBEAT must be one of')
    expect(DREAMING_NAME).toBe('built-in-dreaming')
  })

  test('the update check: inside a tick, and a check that confirms after one', async () => {
    expect(insideTick(String(process.pid))).toBe(true)
    expect(insideTick(undefined)).toBe(false)
    expect(insideTick('0')).toBe(false)
    const check = scheduleCheck({
      lastTickAt: () => 5_000, installed: async () => ({ installed: true, serves: true }) as never, reload: async () => 'reloaded',
      now: () => 10_000, sleep: async () => {}, wasRunning: true, waitMs: 1,
    })
    expect(await check.confirm(1_000, true)).toMatchObject({ warn: false })
  })
})
