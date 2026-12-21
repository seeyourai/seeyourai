// The heartbeat agenda: the agent's calendar for its beats.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addAgendaLine, agendaFor, agendaPromptBlock, heartbeatCrons, parseAgenda, removeAgendaEntry } from '../src/schedules/heartbeat-agenda.ts'
import { agendaPrefix, provisionHeartbeat } from '../src/schedules/heartbeat-run.ts'
import { runHeartbeat } from '../src/schedules/heartbeat-cli.ts'
import { heartbeatText } from '../src/schedules/heartbeat.ts'
import { parseCronFrontmatter } from '../src/schedules/file.ts'
import { cronMatches } from '../src/calendar/cron.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtempSync } from './tmp'

const TEXT = `# my calendar
- 07:00 Morning kickoff: look at the board
- 12:00 weekdays Ship check
- 22:00-06:00 Night: deep work only, no messages
- 9:75 bad time
- 10:00
- 15:30 mon,wed Review
not an entry
`
// 2026-01-07 is a Wednesday.
const at = (h: number, m = 0, day = 7) => new Date(2026, 0, day, h, m)

describe('parse', () => {
  test('entries, days and ranges; bad lines are ignored with a warning', () => {
    const { entries, warnings } = parseAgenda(TEXT)
    expect(entries.map(e => [e.start, e.end, e.days.length, e.text])).toEqual([
      [420, null, 7, 'Morning kickoff: look at the board'],
      [720, null, 5, 'Ship check'],
      [1320, 360, 7, 'Night: deep work only, no messages'],
      [930, null, 2, 'Review'],
    ])
    expect(entries[3]!.days).toEqual([1, 3])
    expect(warnings).toHaveLength(2)
    expect(warnings[0]).toContain('line 5')
  })
})

describe('agendaFor', () => {
  const { entries } = parseAgenda(TEXT)
  const texts = (d: Date) => agendaFor(entries, d).map(e => e.text.split(':')[0])
  test('a time matches its own minute only, on its days', () => {
    expect(texts(at(7))).toEqual(['Morning kickoff'])
    expect(texts(at(7, 1))).toEqual([])
    expect(texts(at(12))).toEqual(['Ship check'])
    expect(texts(at(12, 0, 10))).toEqual([]) // Saturday
    expect(texts(at(15, 30))).toEqual(['Review'])
    expect(texts(at(15, 30, 8))).toEqual([]) // Thursday
  })
  test('a range across midnight covers the evening and the morning after', () => {
    expect(texts(at(22))).toEqual(['Night'])
    expect(texts(at(23, 40))).toEqual(['Night'])
    expect(texts(at(3))).toEqual(['Night'])
    expect(texts(at(6))).toEqual([])
    expect(texts(at(21, 59))).toEqual([])
  })
  test('a range on some days: the early morning belongs to the day before', () => {
    const e = parseAgenda('- 22:00-06:00 fri Night shift\n').entries
    expect(agendaFor(e, at(23, 0, 9)).length).toBe(1) // Friday evening
    expect(agendaFor(e, at(3, 0, 10)).length).toBe(1) // Saturday small hours
    expect(agendaFor(e, at(3, 0, 9)).length).toBe(0) // Friday small hours
  })
  test('the prompt block is a guide, not a checklist', () => {
    const b = agendaPromptBlock(agendaFor(entries, at(22)))
    expect(b).toContain('On your calendar around now, as a guide:')
    expect(b).toContain('Use your judgment')
    expect(b).not.toMatch(/must|required|at least/i)
    expect(agendaPromptBlock([])).toBe('')
  })
})

describe('crons', () => {
  const fire = (cron: string, d: Date) => cronMatches(cron, d)
  test('no agenda: the plain cadence cron; the agenda at the same minute joins the hours', () => {
    expect(heartbeatCrons('4h', 7, [])).toEqual([{ name: 'heartbeat', cron: '7 */4 * * *' }])
    const e = parseAgenda('- 07:07 a\n- 13:07 b\n').entries
    const [main] = heartbeatCrons('4h', 7, e)
    expect(main!.cron).toBe('7 0,4,7,8,12,13,16,20 * * *')
    expect(heartbeatCrons('1h', 7, e)).toEqual([{ name: 'heartbeat', cron: '7 * * * *' }])
  })
  test('another minute or some days only get a beat of their own, and it fires then', () => {
    const e = parseAgenda('- 07:00 a\n- 12:00 weekdays b\n- 22:00-06:00 c\n').entries
    const crons = heartbeatCrons('6h', 7, e)
    expect(crons.map(c => c.name)).toEqual(['heartbeat', 'heartbeat-m0', 'heartbeat-m0-d1_2_3_4_5'])
    const m0 = crons[1]!, wd = crons[2]!
    expect(m0.cron).toBe('0 7,22 * * *')
    expect(fire(m0.cron, at(7)) && fire(m0.cron, at(22)) && !fire(m0.cron, at(8))).toBe(true)
    expect(fire(wd.cron, at(12)) && !fire(wd.cron, at(12, 0, 10))).toBe(true)
  })
})

describe('edits', () => {
  test('add and remove keep the other lines as they are', () => {
    let t = addAgendaLine('', '07:00', null, 'Morning kickoff')
    t = addAgendaLine(t, '12:00', [1, 2, 3, 4, 5], 'Ship check')
    t = addAgendaLine(t, '22:00-06:00', null, 'Night')
    expect(parseAgenda(t).entries.map(e => e.text)).toEqual(['Morning kickoff', 'Ship check', 'Night'])
    expect(t).toContain('- 12:00 weekdays Ship check')
    const r = removeAgendaEntry(t, 2)!
    expect(parseAgenda(r.text).entries.map(e => e.text)).toEqual(['Morning kickoff', 'Night'])
    expect(removeAgendaEntry(t, 9)).toBeNull()
    expect(() => addAgendaLine(t, '25:00', null, 'x')).toThrow('not a time')
  })
})

describe('on disk', () => {
  let dir: string
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'syai-hba-')) })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })
  const sched = () => join(dir, 'schedules')
  const ctx = (raw: Record<string, string> = { HEARTBEAT: '6h' }) => makeTestCtx('helperbot', { botDir: dir, seeyouraiHome: join(dir, 'home'), schedulesDir: sched(), stateDir: join(dir, 'state'), raw })
  const files = () => readdirSync(sched()).filter(f => f.startsWith('heartbeat') && f !== 'heartbeat-agenda.md').sort()
  const now = new Date(2026, 0, 7, 10, 0)

  test('the beats follow the agenda; a removed line takes its beat away; the agenda file is never rewritten', async () => {
    mkdirSync(sched())
    const agenda = '- 07:00 a\n- 12:00 weekdays b\n'
    writeFileSync(join(sched(), 'heartbeat-agenda.md'), agenda)
    await provisionHeartbeat(ctx(), now)
    expect(files()).toEqual(['heartbeat-m0-d1_2_3_4_5.md', 'heartbeat-m0.md', 'heartbeat.md'])
    expect(parseCronFrontmatter(readFileSync(join(sched(), 'heartbeat-m0.md'), 'utf8'))).toBe('0 7 * * *')
    writeFileSync(join(sched(), 'heartbeat-agenda.md'), '- 12:00 weekdays b\n')
    await provisionHeartbeat(ctx(), now)
    expect(files()).toEqual(['heartbeat-m0-d1_2_3_4_5.md', 'heartbeat.md'])
    expect(readFileSync(join(sched(), 'heartbeat-agenda.md'), 'utf8')).toBe('- 12:00 weekdays b\n')
    await provisionHeartbeat(ctx({ HEARTBEAT: 'off' }), now)
    expect(files()).toEqual([])
  })
  test('an own (unmarked) heartbeat file gets no extra beats and no calendar', async () => {
    mkdirSync(sched())
    writeFileSync(join(sched(), 'heartbeat.md'), '---\ncron: 0 9 * * *\n---\nmine\n')
    writeFileSync(join(sched(), 'heartbeat-agenda.md'), '- 07:00 a\n')
    await provisionHeartbeat(ctx(), now)
    expect(files()).toEqual(['heartbeat.md'])
    expect(agendaPrefix(ctx(), 'heartbeat', readFileSync(join(sched(), 'heartbeat.md'), 'utf8'), at(7))).toBe('')
  })
  test('the beat prompt carries the lines for that time, and other schedules do not', () => {
    mkdirSync(sched())
    writeFileSync(join(sched(), 'heartbeat-agenda.md'), '- 07:00 Morning kickoff\n')
    const text = heartbeatText('0 7 * * *')
    expect(agendaPrefix(ctx(), 'heartbeat', text, at(7))).toContain('- Morning kickoff')
    expect(agendaPrefix(ctx(), 'heartbeat', text, at(8))).toBe('')
    expect(agendaPrefix(ctx(), 'nightly', text.replace(/Managed by seeyourai: heartbeat/, 'x'), at(7))).toBe('')
    expect(agendaPrefix(ctx(), 'nightly', text, at(7))).toBe('')
  })
})

describe('the CLI', () => {
  let home: string
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'syai-hbc-'))
    mkdirSync(join(home, 'bots'))
    mkdirSync(join(home, 'agents', 'helperbot'), { recursive: true })
    mkdirSync(join(home, 'agents', 'otherbot'), { recursive: true })
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${join(home, 'agents', 'helperbot')}\nHEARTBEAT=6h\n`)
    writeFileSync(join(home, 'bots', 'otherbot.env'), `BOT_DIR=${join(home, 'agents', 'otherbot')}\nHEARTBEAT=6h\n`)
  })
  afterEach(() => { rmSync(home, { recursive: true, force: true }) })
  const run = (args: string[], who = 'helperbot') => runHeartbeat(args, { home, env: { BOT_NAME: who, BOT_DIR: join(home, 'agents', who) }, cwd: home, now: () => new Date(2026, 0, 7, 10, 0) })

  test('add, show, remove and every act on the agent itself', async () => {
    expect((await run(['agenda', 'add', '07:00', 'Morning', 'kickoff'])).code).toBe(0)
    expect((await run(['agenda', 'add', '12:00', '--days', 'weekdays', 'Ship check'])).code).toBe(0)
    const shown = await run(['show'])
    expect(shown.text).toContain('1. 07:00 Morning kickoff')
    expect(shown.text).toContain('2. 12:00 weekdays Ship check')
    expect(shown.text).toContain('Next beats: 2026-01-07')
    expect((await run(['agenda', 'remove', '1'])).code).toBe(0)
    expect((await run(['show'])).text).not.toContain('Morning kickoff')
    expect(existsSync(join(home, 'agents', 'otherbot', 'schedules'))).toBe(false)
    expect((await run(['every', '2h'])).code).toBe(0)
    expect(readFileSync(join(home, 'bots', 'helperbot.env'), 'utf8')).toContain('HEARTBEAT=2h')
    expect(readFileSync(join(home, 'bots', 'otherbot.env'), 'utf8')).toContain('HEARTBEAT=6h')
  })
  test('bad input is refused and changes nothing; --bot is for show only', async () => {
    expect((await run(['every', '3h'])).text).toContain('HEARTBEAT must be one of')
    expect((await run(['agenda', 'add', '25:00', 'x'])).code).toBe(1)
    expect((await run(['agenda', 'add', '07:00', '--days', 'someday', 'x'])).code).toBe(1)
    expect((await run(['agenda', 'remove', '4'])).code).toBe(1)
    const r = await run(['every', '1h', '--bot', 'otherbot'])
    expect(r.code).toBe(1)
    expect(readFileSync(join(home, 'bots', 'otherbot.env'), 'utf8')).toContain('HEARTBEAT=6h')
    expect((await run(['show', '--bot', 'otherbot'])).code).toBe(0)
  })
})
