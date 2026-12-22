// The week and the day before they are drawn (src/ui/calendar-layout.ts): what is folded, what is grouped, how many blocks stand
// side by side, a failed run, midnight, and the nights the clocks change. And the server's part of it: what is upkeep, and which
// runs did not go well (src/schedules/view.ts, list.ts).

import { describe, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mkdtempSync } from './tmp'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { EMPTY_PX, hasOwnWork, layoutDays, linesOf, MIN_DAY_PX, planDay, readShowUpkeep, writeShowUpkeep, type Frequent, type Run } from '../src/ui/calendar-layout.ts'
import { heartbeatText } from '../src/schedules/heartbeat.ts'
import { schedulesOnComputer } from '../src/schedules/index.ts'
import { gatherProblems, gatherSchedules } from '../src/schedules/list.ts'
import { buildCalendar } from '../src/schedules/view.ts'
import { buildSchedulePrompt } from '../src/schedules/run.ts'
import { tickStamp } from '../src/lib/core/dates.ts'
import { escapeCwd } from '../src/lib/core/transcript.ts'
import { remoteCalendar } from '../src/computers/reads.ts'

const KEY = '2026-12-02'
const at = (h: number, m = 0, d = 2) => new Date(2026, 11, d, h, m).toISOString()
const run = (schedule: string, h: number, m = 0, more: Partial<Run> = {}): Run => ({ bot: 'helperbot', schedule, iso: at(h, m), ...more })
const often = (more: Partial<Frequent> = {}): Frequent => ({ bot: 'helperbot', schedule: 'heartbeat', human: '', perDay: 24, daysActive: [KEY], upkeep: true, ...more })
const plan = (events: Run[], recurring: Frequent[] = [], fold = true) => planDay({ key: KEY, events }, recurring, { fold })
const week = (events: Run[], width = 124) => layoutDays([plan(events).blocks], { width, week: true }).days[0]!
const names = (bs: { schedule: string }[]) => bs.map(b => b.schedule)

describe('folding', () => {
  const nightly = run('built-in-dreaming', 3, 10, { upkeep: true })
  test('upkeep is counted, not drawn: single runs and the always-on ones together', () => {
    const p = plan([nightly, run('morning-brief', 8)], [often(), often({ bot: 'gardenbot', perDay: 13 })])
    expect(names(p.blocks)).toEqual(['morning-brief'])
    expect([p.upkeep, p.always]).toEqual([38, []])
  })
  test('shown when asked, and the count stays', () => {
    const p = plan([nightly], [often()], false)
    expect(names(p.blocks)).toEqual(['built-in-dreaming'])
    expect([p.upkeep, p.always.length]).toEqual([25, 1])
  })
  test('only the mark of the server folds a run: a name never does', () => {
    const p = plan([run('heartbeat', 9), run('built-in-dreaming', 3)], [often({ upkeep: undefined })])
    expect(p.blocks).toHaveLength(2)
    expect([p.upkeep, names(p.always)]).toEqual([0, ['heartbeat']])
  })
  test('an always-on schedule that does not run that day is not counted', () => {
    expect(plan([], [often({ daysActive: ['2026-12-03'] })]).upkeep).toBe(0)
  })
  test('an agent with nothing but upkeep has nothing to fold it behind', () => {
    expect(hasOwnWork([{ events: [nightly] }], [often()])).toBe(false)
    expect(hasOwnWork([{ events: [nightly, run('x', 9)] }], [])).toBe(true)
    expect(hasOwnWork([{ events: [] }], [often({ upkeep: undefined })])).toBe(true)
  })
})

describe('failed runs', () => {
  test('one of upkeep is drawn, with its own agent, and is not in the count', () => {
    const p = plan([run('built-in-dreaming', 3, 0, { upkeep: true }), run('built-in-dreaming', 3, 5, { bot: 'gardenbot', upkeep: true, problem: 'missed' })])
    expect(p.blocks).toMatchObject([{ schedule: 'built-in-dreaming', bots: ['gardenbot'], problem: 'missed' }])
    expect(p.upkeep).toBe(1)
  })
  test('those of an always-on schedule are one line for all its agents, and not in the count', () => {
    const failed = (count: number, outcome: string) => [{ day: KEY, count, last: at(5), outcome }, { day: '2026-12-01', count: 9, last: at(5, 0, 1), outcome }]
    const p = plan([], [often({ failed: failed(2, 'missed') }), often({ bot: 'gardenbot', failed: failed(1, 'error') })])
    expect(p.failed).toMatchObject([{ schedule: 'heartbeat', count: 3, items: [{ bot: 'helperbot', count: 2 }, { bot: 'gardenbot', count: 1 }] }])
    expect(p.upkeep).toBe(45)
  })
  test('it is not hidden behind "+3" when others share its half hour', () => {
    const d = week([run('a', 9), run('b', 9), run('c', 9), run('z', 9, 20, { problem: 'error' })])
    expect(names(d.placed.map(p => p.block))).toContain('z')
    expect(d.more).toMatchObject([{ count: 2, problem: false }])
  })
})

describe('grouping', () => {
  const agents = Array.from({ length: 8 }, (_, i) => `agent${i}`)
  test('the same schedule of several agents in one half hour is one block', () => {
    const p = plan(agents.map((bot, i) => run('weekly-insight', 18, i * 3, { bot })))
    expect(p.blocks).toHaveLength(1)
    expect(p.blocks[0]).toMatchObject({ bots: agents, from: 36, to: 37 })
  })
  test('another half hour, another schedule or another end is another block', () => {
    expect(plan([run('a', 9, 29), run('a', 9, 30, { bot: 'gardenbot' })]).blocks).toHaveLength(2)
    expect(plan([run('a', 9), run('b', 9)]).blocks).toHaveLength(2)
    expect(plan([run('a', 9, 0, { endIso: at(10) }), run('a', 9, 0, { bot: 'gardenbot', endIso: at(12) })]).blocks).toHaveLength(2)
  })
})

describe('side by side', () => {
  test('two at most in a week; the rest are counted where they are', () => {
    const d = week(['a', 'b', 'c', 'd', 'e'].map(n => run(n, 9)))
    expect(d.placed.map(p => [p.lane, p.lanes])).toEqual([[0, 2], [1, 2]])
    expect(d.more).toMatchObject([{ count: 3, from: 18 }])
    expect(d.more[0]!.top).toBeGreaterThanOrEqual(d.placed[0]!.top + d.placed[0]!.height)
  })
  test('those of one half hour stand in the order of their times', () => {
    expect(names(plan([run('b', 8, 15), run('c', 8), run('a', 8, 5)]).blocks)).toEqual(['c', 'a', 'b'])
    expect(week([run('b', 8, 15), run('c', 8, 20, { problem: 'missed' }), run('a', 8)]).placed.map(p => p.block.schedule)).toEqual(['a', 'c'])
  })
  test('alone in its time, a block has the whole width; the next half hour is below, not beside', () => {
    const [a, b] = week([run('a', 9), run('b', 9, 30)]).placed
    expect([a!.lanes, b!.lanes]).toEqual([1, 1])
    expect(b!.top).toBeGreaterThanOrEqual(a!.top + a!.height)
  })
  test('beside a window there is room for one; two windows leave none', () => {
    const desk = run('desk-hours', 9, 0, { endIso: at(17) })
    const one = week([desk, run('a', 11), run('b', 11)])
    expect(one.placed.map(p => [p.block.schedule, p.lane])).toEqual([['desk-hours', 0], ['a', 1]])
    expect(one.more).toMatchObject([{ count: 1, lane: 1, span: 1 }])
    const none = week([desk, run('shop-hours', 9, 0, { endIso: at(17) }), run('a', 11), run('third-hours', 12, 0, { endIso: at(14) })])
    expect(none.placed).toHaveLength(2)
    expect(none.more.map(m => m.count)).toEqual([1, 1])
  })
  test('nothing is lost and nothing overlaps, however full the day', () => {
    const events = Array.from({ length: 60 }, (_, i) => run(`job-number-${i}`, 6 + (i % 7), (i * 13) % 60, i % 9 === 0 ? { endIso: at(8 + (i % 7), 15) } : {}))
    for (const o of [{ width: 124, week: true }, { width: 340, week: false }, { width: 870, week: false }]) {
      const d = layoutDays([plan(events).blocks], o).days[0]!
      const blocks = plan(events).blocks.length
      expect(d.placed.length + d.more.reduce((n, m) => n + m.count, 0)).toBe(blocks)
      if (!o.week) expect(d.placed).toHaveLength(blocks)
      if (o.week) expect(Math.max(...d.placed.map(p => p.lanes))).toBeLessThanOrEqual(2)
      const hit = d.placed.flatMap((a, i) => d.placed.slice(i + 1).filter(b =>
        a.lane / a.lanes < (b.lane + 1) / b.lanes - 1e-9 && b.lane / b.lanes < (a.lane + 1) / a.lanes - 1e-9 && a.top < b.top + b.height && b.top < a.top + a.height).map(b => [a.block.schedule, b.block.schedule]))
      expect(hit).toEqual([])
    }
  })
  test('eight letters fit in the narrowest block of a week, and a long name gets lines in the day', () => {
    expect(linesOf('deskwork', (MIN_DAY_PX / 2 - 9) / 6.4)).toBe(1)
    expect([linesOf('club-meeting', 8), linesOf('club-meeting', 12), linesOf('abcdefghijkl', 5)]).toEqual([2, 1, 3])
  })
})

test('the lines are counted for the name that is shown, not for the id', () => {
  const [p] = week([run('built-in-dreaming', 3), run('b', 3)]).placed.filter(x => x.block.schedule === 'built-in-dreaming')
  expect(p!.nameLines).toBe(2)
  expect(layoutDays([plan([run('built-in-dreaming', 3)]).blocks], { width: 140, week: true }).days[0]!.placed[0]!.nameLines).toBe(2) // 22 letters; the id is 17
})

describe('the hours', () => {
  test('an empty hour is thin, a full one is as tall as it needs, and the days of a week share them', () => {
    const l = layoutDays([plan([run('a', 9)]).blocks, plan(['b', 'c', 'd'].map(n => run(n, 14))).blocks], { width: 124, week: true })
    const px = (h: number) => l.hours.find(x => x.hour === h + 1)!.top - l.hours.find(x => x.hour === h)!.top
    expect(l.hours.map(h => h.hour)).toEqual(Array.from({ length: 16 }, (_, i) => i + 6))
    expect(px(10)).toBe(2 * EMPTY_PX)
    expect(px(9)).toBeGreaterThan(px(10))
    expect(px(14)).toBeGreaterThan(px(9))
    expect(l.days[0]!.placed[0]!.top).toBe(l.hours.find(h => h.hour === 9)!.top)
  })
  test('a run at night makes the day start earlier', () => {
    expect(layoutDays([plan([run('a', 3, 40)]).blocks], { width: 124, week: true }).hours[0]!.hour).toBe(3)
  })
})

describe('midnight and the clocks', () => {
  const night = { schedule: 'night-watch', bot: 'helperbot', iso: at(22), endIso: at(2, 0, 3) }
  test('a window over midnight ends its day at 24:00 and starts the next at 0:00', () => {
    expect(plan([night]).blocks[0]).toMatchObject({ from: 44, to: 48 })
    expect(planDay({ key: '2026-12-03', events: [{ ...night, continued: true }] }, [], { fold: true }).blocks[0]).toMatchObject({ from: 0, to: 4 })
  })
  test('one that ends at midnight ends there; five to twelve is the last half hour', () => {
    expect(plan([run('a', 20, 0, { endIso: at(0, 0, 3) })]).blocks[0]!.to).toBe(48)
    expect(plan([run('a', 23, 55)]).blocks[0]).toMatchObject({ from: 47, to: 48 })
  })
  const NY = 'America/New_York'
  const on = (key: string, iso: string, endIso?: string) => planDay({ key, events: [{ bot: 'b', schedule: 's', iso, ...(endIso ? { endIso } : {}) }] }, [], { fold: true, zone: NY }).blocks[0]!
  test('spring forward: a window is drawn by the clock on the wall', () => {
    expect(on('2027-03-14', '2027-03-14T06:00:00Z', '2027-03-14T08:00:00Z')).toMatchObject({ from: 2, to: 8 }) // 1:00 EST to 4:00 EDT
  })
  test('fall back: both 1:30s are one half hour, and an end that reads earlier than the start still has a size', () => {
    const key = '2026-11-01'
    const p = planDay({ key, events: ['2026-11-01T05:30:00Z', '2026-11-01T06:30:00Z'].map((iso, i) => ({ bot: `b${i}`, schedule: 's', iso })) }, [], { fold: true, zone: NY })
    expect(p.blocks).toMatchObject([{ from: 3, bots: ['b0', 'b1'] }])
    expect(on(key, '2026-11-01T05:45:00Z', '2026-11-01T06:15:00Z')).toMatchObject({ from: 3, to: 4 })
  })
})

test('the switch is remembered, and off until it is turned on', () => {
  const kv = memoryKV()
  expect(readShowUpkeep(kv)).toBe(false)
  writeShowUpkeep(kv, true)
  expect(readShowUpkeep(kv)).toBe(true)
  writeShowUpkeep(kv, false)
  expect(readShowUpkeep(kv)).toBe(false)
})

describe('what the server says', () => {
  const FROM = new Date(2026, 11, 2)
  const NOW = new Date(2026, 11, 2, 12)
  function machine() {
    const root = mkdtempSync('calendar-upkeep-')
    const home = join(root, 'home')
    mkdirSync(join(home, 'bots'), { recursive: true })
    const agent = (name: string, files: Record<string, string>) => {
      const dir = join(root, name)
      mkdirSync(join(dir, 'schedules'), { recursive: true })
      mkdirSync(join(dir, 'memory'), { recursive: true })
      writeFileSync(join(home, 'bots', `${name}.env`), `BOT_DIR=${dir}\nBOT_CMD=claude\n`)
      for (const [n, text] of Object.entries(files)) writeFileSync(join(dir, 'schedules', `${n}.md`), text)
      return dir
    }
    const opts = { seeyouraiHome: home, botsDir: join(home, 'bots'), includeDeclared: true, hasSession: async () => true, claudeProjectsDir: join(root, 'projects') }
    return { root, agent, opts }
  }

  test('a heartbeat we wrote and the nightly pass are upkeep; an edited heartbeat and any other schedule are not', async () => {
    const { agent, opts } = machine()
    agent('helperbot', { heartbeat: heartbeatText('7 */4 * * *'), brief: '---\ncron: "0 8 * * *"\n---\nWrite the brief.\n' })
    agent('gardenbot', { heartbeat: '---\ncron: "0 */4 * * *"\n---\nMy own words.\n', 'nightly-brain': '---\ncron: "30 2 * * *"\n---\nRun memory consolidation in nightly mode.\n' })
    const all = await gatherSchedules({ ...opts, now: NOW })
    const upkeep = Object.fromEntries(all.map(b => [b.bot, b.schedules.filter(s => s.upkeep).map(s => s.name).sort()]))
    expect(upkeep).toEqual({ helperbot: ['built-in-dreaming', 'heartbeat'], gardenbot: ['built-in-dreaming', 'nightly-brain'] })
    const cal = buildCalendar(all, FROM, 1, NOW)
    const marked = cal.days[0]!.events.filter(e => e.bot === 'helperbot' && e.upkeep).map(e => e.schedule)
    expect(new Set(marked)).toEqual(new Set(['built-in-dreaming', 'heartbeat']))
  })

  test('a run that hit an error is marked on its own slot, only when it is asked for', async () => {
    const { root, agent, opts } = machine()
    const dir = agent('helperbot', { brief: '---\ncron: "0 8,10 * * *"\n---\nWrite the brief.\n' })
    const due = new Date(2026, 11, 2, 8)
    const projects = join(root, 'projects', escapeCwd(dir))
    mkdirSync(projects, { recursive: true })
    const t = (s: number) => new Date(due.getTime() + s * 1000).toISOString()
    writeFileSync(join(projects, 'a.jsonl'), [
      { type: 'user', origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: buildSchedulePrompt('brief', 'Write.', tickStamp(due)) }, timestamp: t(5) },
      { type: 'assistant', error: 'authentication_failed', isApiErrorMessage: true, message: { role: 'assistant', model: '<synthetic>', stop_reason: 'stop_sequence', content: [{ type: 'text', text: 'Login expired' }] }, timestamp: t(6) },
    ].map(r => JSON.stringify(r) + '\n').join(''))
    const all = schedulesOnComputer(opts)
    const read = async (problems: boolean) => (await all.calendar({ from: FROM, days: 1, now: NOW, problems })).days[0]!.events.filter(e => e.schedule === 'brief').map(e => e.problem)
    expect(await read(true)).toEqual(['error', undefined])
    expect(await read(false)).toEqual([undefined, undefined])
  })

  const bots = (schedules: object[]) => [{ bot: 'helperbot', dir: '', running: true, schedules: schedules.map(s => ({ human: '', next: [], body: '', cron: null, ...s })) }] as unknown as Parameters<typeof buildCalendar>[0]
  const bad = (schedule: string, iso: string, outcome: 'missed' | 'error' = 'missed') => ({ bot: 'helperbot', schedule, at: iso, outcome })
  test('failures of an always-on schedule are counted per day; a run in no slot gets a row of its own; other days are left out', () => {
    const cal = buildCalendar(bots([{ name: 'heartbeat', cron: '0 * * * *', upkeep: true }, { name: 'brief', cron: '0 8 * * *' }]), FROM, 2, NOW,
      [bad('heartbeat', at(5), 'error'), bad('heartbeat', at(4)), bad('brief', at(14), 'error'), bad('brief', at(8, 0, 1)), bad('gone', at(9))])
    expect(cal.recurring[0]).toMatchObject({ upkeep: true, failed: [{ day: KEY, count: 2, last: at(5), outcome: 'error' }] })
    expect(cal.days[0]!.events.map(e => [e.iso, e.problem])).toEqual([[at(8), undefined], [at(14), 'error']])
    expect(cal.days[1]!.events.map(e => e.problem)).toEqual([undefined])
  })

  test('a missed run at a time the schedule no longer has gets no row: the schedule was changed since', () => {
    const cal = buildCalendar(bots([{ name: 'brief', cron: '0 8 * * *' }]), FROM, 1, NOW, [bad('brief', at(6)), bad('brief', at(8))])
    expect(cal.days[0]!.events.map(e => [e.iso, e.problem])).toEqual([[at(8), 'missed']])
  })

  test('a stopped agent has no missed runs; a running one does', async () => {
    const { agent, opts } = machine()
    agent('helperbot', { brief: '---\ncron: "0 8 * * *"\n---\nWrite the brief.\n' })
    // Three days after the file was made: no system lets a test make a file older everywhere.
    const now = new Date(Date.now() + 3 * 86_400_000)
    const missed = async (running: boolean) => {
      const o = { ...opts, hasSession: async () => running, now }
      return (await gatherProblems(await gatherSchedules(o), o)).filter(p => p.schedule === 'brief' && p.outcome === 'missed').length
    }
    expect(await missed(true)).toBeGreaterThan(0)
    expect(await missed(false)).toBe(0)
  })

  test('another computer: the marks come through, anything else is dropped', () => {
    const ev = (more: object) => ({ iso: at(9), bot: 'helperbot', schedule: 's', ...more })
    const raw = {
      days: [{ key: KEY, events: [ev({ upkeep: true, problem: 'missed' }), ev({ upkeep: 'yes', problem: 'exploded' })] }],
      recurring: [{ bot: 'helperbot', schedule: 'heartbeat', upkeep: true, failed: [{ day: KEY, count: 2, last: at(5), outcome: 'error' }, { day: KEY, outcome: 'exploded' }, 5] }],
    }
    const cal = remoteCalendar(raw, 'helperbot', 'helperbot@demo-host')
    expect(cal.days[0]!.events.map(e => [e.upkeep, e.problem])).toEqual([[true, 'missed'], [undefined, undefined]])
    expect(cal.recurring[0]).toMatchObject({ upkeep: true, failed: [{ day: KEY, count: 2, last: at(5), outcome: 'error' }] })
  })
})
