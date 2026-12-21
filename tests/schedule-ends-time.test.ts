// `ends:` as an exact local moment: a day is still inclusive, a date-time means nothing starts at or
// after it. Fixed clocks only, never the real time.

import { describe, expect, test } from 'bun:test'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addScheduleCommand } from '../src/schedules/add.ts'
import { tickOne } from '../src/commands/tick.ts'
import { resolveBotContext } from '../src/agents/config.ts'
import { parseCronFrontmatter, parseEndsFrontmatter, parseRunsFrontmatter } from '../src/schedules/file.ts'
import { boundedNextRuns, boundsProblem, boundsWords, endsAllows, endsPassed, endsWords, isScheduleEnded, normalizeEnds, parseEnds } from '../src/calendar/when.ts'
import { describeTrigger } from '../src/calendar/index.ts'
import { boundedRepeatNextRuns } from '../src/calendar/repeat.ts'
import { blankForm, formBounds, formFromSource, formTarget } from '../src/ui/schedule-form.ts'
import { mkdtemp } from './tmp'

const NOW = new Date(2026, 11, 10, 22, 0, 0) // Thu Dec 10, 2026 10:00 PM local
const END = '2026-12-11T07:00'

describe('parsing and the limit', () => {
  test('a day is as before; a date-time reads like at:', () => {
    expect(parseEnds('2027-01-31')).toEqual({ kind: 'day', key: '2027-01-31' })
    expect(parseEnds('2026-12-11 07:00')).toEqual({ kind: 'moment', at: new Date(2026, 11, 11, 7, 0) })
    expect(parseEnds('2026-12-11T07:00')).toEqual({ kind: 'moment', at: new Date(2026, 11, 11, 7, 0) })
    expect(parseEnds('tomorrow')).toBeNull()
    expect(parseEnds('2026-02-30 07:00')).toBeNull()
    expect(normalizeEnds('2026-12-11 07:00')).toBe(END)
    expect(normalizeEnds('2027-01-31')).toBe('2027-01-31')
  })

  test('just before, at and after the end', () => {
    expect(endsAllows(END, new Date(2026, 11, 11, 6, 59))).toBe(true)
    expect(endsAllows(END, new Date(2026, 11, 11, 7, 0))).toBe(false)
    expect(endsAllows(END, new Date(2026, 11, 11, 7, 1))).toBe(false)
    expect(endsPassed(END, new Date(2026, 11, 11, 6, 59, 59))).toBe(false)
    expect(endsPassed(END, new Date(2026, 11, 11, 7, 0))).toBe(true)
    // A day still runs through its whole last day.
    expect(endsAllows('2026-12-11', new Date(2026, 11, 11, 23, 59))).toBe(true)
    expect(endsAllows('2026-12-11', new Date(2026, 11, 12, 0, 0))).toBe(false)
  })

  test('the clock-by-clock list stops at the end, across midnight', () => {
    const next = boundedNextRuns('*/25 * * * *', NOW, 200, { ends: END })
    expect(next.length).toBe(26)
    expect(next[0]!.getTime()).toBeGreaterThan(NOW.getTime())
    const last = next[next.length - 1]!
    expect(last.getTime()).toBeLessThan(new Date(2026, 11, 11, 7, 0).getTime())
    expect(last.getDate()).toBe(11) // it crossed midnight
    expect(next.some(d => d.getDate() === 11)).toBe(true)
    expect(boundedNextRuns('*/25 * * * *', new Date(2026, 11, 11, 7, 0), 3, { ends: END })).toEqual([])
  })

  test('a repeat rule honours a moment on its own day', () => {
    const rule = 'FREQ=MONTHLY;BYDAY=2TU;BYHOUR=09;BYMINUTE=00'
    const day = new Date(2026, 11, 8, 8, 0) // second Tuesday of Dec
    expect(boundedRepeatNextRuns(rule, day, 1, { starts: '2026-12-01', ends: '2026-12-08T09:00' })).toEqual([])
    expect(boundedRepeatNextRuns(rule, day, 1, { starts: '2026-12-01', ends: '2026-12-08T09:01' }).length).toBe(1)
  })

  test('the clocks changing: the limit is the real moment, not 24 hours', () => {
    const before = Intl.DateTimeFormat().resolvedOptions().timeZone
    process.env.TZ = 'America/New_York'
    try {
      // Spring forward: Mar 14, 2027, 2:00 AM does not exist. A 07:00 end that day is 5 real hours after midnight.
      const slot = new Date(2027, 2, 14, 6, 59)
      expect(endsAllows('2027-03-14T07:00', slot)).toBe(true)
      expect(endsAllows('2027-03-14T07:00', new Date(2027, 2, 14, 7, 0))).toBe(false)
      // Fall back: Nov 1, 2026 has 1:30 twice; an end at 01:30 stops the first one and the repeat.
      const first = new Date(Date.UTC(2026, 10, 1, 5, 29)) // 1:29 AM EDT
      const end = parseEnds('2026-11-01T01:30')!
      expect(end.kind === 'moment' && first.getTime() < end.at.getTime()).toBe(true)
      expect(endsPassed('2026-11-01T01:30', new Date(first.getTime() + 60_000))).toBe(true)
    } finally {
      process.env.TZ = before
    }
  })
})

describe('words, ended, and old readers', () => {
  test('shown in words, and Ended once it passes', () => {
    expect(endsWords(END)).toBe('Dec 11, 7:00 AM')
    expect(endsWords('2027-01-31')).toBe('Jan 31')
    expect(boundsWords({ ends: END, count: 12 })).toBe(', until Dec 11, 7:00 AM, 12 times')
    const base = { cron: '*/25 * * * *', at: null, ran: null, missed: null, ends: END, paused: false, nextCount: 3 }
    const live = describeTrigger({ ...base, now: NOW })
    expect(live.human).toContain('until Dec 11, 7:00 AM')
    expect(live.ended).toBeUndefined()
    expect(live.next.length).toBe(3)
    const done = describeTrigger({ ...base, now: new Date(2026, 11, 11, 7, 0) })
    expect(done.ended).toBe(true)
    expect(done.next).toEqual([])
    expect(isScheduleEnded({ ends: END, count: 3, runs: 3 }, NOW)).toBe(true) // count first
  })

  test('boundsProblem: bad value, and an end at or before the start', () => {
    expect(boundsProblem({ ends: END })).toBeNull()
    expect(boundsProblem({ ends: '2026-12-11 25:00' })).toMatch(/End date must be/)
    expect(boundsProblem({ starts: '2026-12-11', ends: '2026-12-11T00:00' })).toMatch(/after the start/)
    expect(boundsProblem({ starts: '2026-12-11', ends: '2026-12-11T00:01' })).toBeNull()
    expect(boundsProblem({ starts: '2026-12-12', ends: '2026-12-11T09:00' })).toMatch(/after the start/)
  })
})

describe('tickOne with a moment end', () => {
  async function setup(text: string) {
    const home = await mkdtemp(join(tmpdir(), 'syai-ends-time-'))
    const botDir = join(home, 'bots', 'helperbot')
    await mkdir(join(botDir, 'schedules'), { recursive: true })
    const envPath = join(home, 'bots', 'helperbot.env')
    await writeFile(envPath, `BOT_DIR=${botDir}\nBOT_CMD=claude\n`)
    await writeFile(join(botDir, 'schedules', 'work.md'), text)
    const ctx = await resolveBotContext({ selfHarnessDir: home, botEnvPath: envPath, botNameOverride: 'helperbot' })
    const fired: string[] = []
    const runAt = (at: Date, minutes?: Date[]) =>
      tickOne(ctx, { autosync: async () => {}, log: async () => {}, run: async (_c, n) => { fired.push(n); return true }, alert: async () => true, ...(minutes ? { minutes } : {}) }, at)
    return { home, botDir, fired, runAt, read: () => readFile(join(botDir, 'schedules', 'work.md'), 'utf8') }
  }

  test('fires up to the minute before the end, then never', async () => {
    const s = await setup(`---\ncron: "*/25 * * * *"\nends: "${END}"\n---\nWork the list.\n`)
    try {
      await s.runAt(new Date(2026, 11, 11, 6, 50)) // 50 is a multiple of 25
      expect(s.fired).toEqual(['work'])
      await s.runAt(new Date(2026, 11, 11, 7, 0)) // 7:00 is also a multiple of 25: at the end it does not run
      await s.runAt(new Date(2026, 11, 11, 7, 25))
      await s.runAt(new Date(2026, 11, 12, 6, 50))
      expect(s.fired).toEqual(['work'])
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })

  test('a run due before the end but late does not start after it; a late one before the end does', async () => {
    const s = await setup(`---\ncron: "*/25 * * * *"\nends: "${END}"\n---\nWork the list.\n`)
    try {
      // The tick is at 6:58 and catches up the minutes since 6:49: still before the end.
      await s.runAt(new Date(2026, 11, 11, 6, 58), [new Date(2026, 11, 11, 6, 50)])
      expect(s.fired).toEqual(['work'])
      // The tick is at 7:03: the 6:50 run is too late now.
      await s.runAt(new Date(2026, 11, 11, 7, 3), [new Date(2026, 11, 11, 6, 50), new Date(2026, 11, 11, 7, 0)])
      expect(s.fired).toEqual(['work'])
      // Only slots at or after the end: nothing.
      await s.runAt(new Date(2026, 11, 11, 7, 30), [new Date(2026, 11, 11, 7, 0), new Date(2026, 11, 11, 7, 25)])
      expect(s.fired).toEqual(['work'])
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })

  test('count and a moment together: whichever comes first', async () => {
    const s = await setup(`---\ncron: "*/25 * * * *"\nends: "${END}"\ncount: 2\n---\nWork.\n`)
    try {
      await s.runAt(new Date(2026, 11, 11, 5, 0))
      await s.runAt(new Date(2026, 11, 11, 5, 25))
      await s.runAt(new Date(2026, 11, 11, 5, 50)) // count reached before the end
      expect(s.fired).toEqual(['work', 'work'])
      expect(parseRunsFrontmatter(await s.read())).toBe('2')
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })

  test('the end wins over a count not yet reached', async () => {
    const s = await setup(`---\ncron: "*/25 * * * *"\nends: "${END}"\ncount: 50\n---\nWork.\n`)
    try {
      await s.runAt(new Date(2026, 11, 11, 6, 50))
      await s.runAt(new Date(2026, 11, 11, 7, 25))
      expect(s.fired).toEqual(['work'])
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })

  test('an older reader refuses a moment: today parseLocalDate says invalid, so it is skipped, not run forever', () => {
    // The old tick tested `ends && !parseLocalDate(ends)` and skipped the schedule with "invalid ends".
    expect(parseEnds('2026-12-11')?.kind).toBe('day')
    expect(/^(\d{4})-(\d{2})-(\d{2})$/.test(END)).toBe(false)
  })
})

describe('CLI add', () => {
  test('--ends "date time" is saved as a moment and shown in words', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-ends-cli-'))
    const botDir = join(home, 'helperbot')
    await mkdir(botDir, { recursive: true })
    try {
      const line = await addScheduleCommand(botDir, { title: 'Overnight', cron: '*/25 * * * *', ends: '2026-12-11 07:00', prompt: 'Work the list.' }, NOW)
      expect(line).toContain('until Dec 11, 7:00 AM')
      const text = await readFile(join(botDir, 'schedules', 'overnight.md'), 'utf8')
      expect(parseCronFrontmatter(text)).toBe('*/25 * * * *')
      expect(parseEndsFrontmatter(text)).toBe(END)
      await addScheduleCommand(botDir, { title: 'Overnight repeat', repeat: 'FREQ=WEEKLY;BYDAY=FR;BYHOUR=09;BYMINUTE=00', ends: '2026-12-18 12:00', prompt: 'x' }, NOW)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  test('refuses an end in the past, at or before the start, or unreadable', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-ends-cli-'))
    const botDir = join(home, 'helperbot')
    await mkdir(botDir, { recursive: true })
    try {
      const add = (o: object) => addScheduleCommand(botDir, { title: 'T', cron: '*/25 * * * *', prompt: 'x', ...o }, NOW)
      await expect(add({ ends: '2026-12-10 21:00' })).rejects.toThrow(/in the past/)
      await expect(add({ ends: '2026-12-10 22:00' })).rejects.toThrow(/in the past/)
      await expect(add({ ends: '2026-12-09' })).rejects.toThrow(/in the past/)
      await expect(add({ starts: '2026-12-12', ends: '2026-12-12 00:00' })).rejects.toThrow(/after the start/)
      await expect(add({ starts: '2026-12-12', ends: '2026-12-11 09:00' })).rejects.toThrow(/after the start/)
      await expect(add({ ends: 'next week' })).rejects.toThrow(/End date must be/)
      await expect(addScheduleCommand(botDir, { title: 'T', at: '2026-12-11 08:00', ends: END, prompt: 'x' }, NOW)).rejects.toThrow(/repeating/)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})

describe('the form keeps the time', () => {
  test('a saved moment loads as a date and a time, and saves back the same', () => {
    const loaded = formFromSource(blankForm('helperbot', NOW), { cron: '*/25 * * * *', ends: END })
    expect(loaded.endsMode).toBe('on')
    expect(loaded.ends).toBe('2026-12-11')
    expect(loaded.endsTime).toBe('07:00')
    expect(formBounds(loaded)).toEqual({ ends: END })
    expect(formTarget(loaded, NOW)).toMatchObject({ cron: '*/25 * * * *', ends: END })
  })

  test('with count, and with the time cleared it is a plain day', () => {
    const both = formFromSource(blankForm('helperbot', NOW), { cron: '0 8 * * *', ends: END, count: 4 })
    expect(both.endsMode).toBe('both')
    expect(formBounds(both)).toEqual({ ends: END, count: 4 })
    expect(formBounds({ ...both, endsTime: '' })).toEqual({ ends: '2026-12-11', count: 4 })
    const day = formFromSource(blankForm('helperbot', NOW), { cron: '0 8 * * *', ends: '2026-12-11' })
    expect(day.endsTime).toBe('')
    expect(formBounds(day)).toEqual({ ends: '2026-12-11' })
  })

  test('a repeat rule keeps it too', () => {
    const f = formFromSource(blankForm('helperbot', NOW), { cron: null, repeat: 'FREQ=WEEKLY;BYDAY=FR;BYHOUR=09;BYMINUTE=00', ends: '2026-12-18T12:00' })
    expect(f.endsTime).toBe('12:00')
    expect(formTarget(f, NOW)).toMatchObject({ ends: '2026-12-18T12:00' })
  })
})
