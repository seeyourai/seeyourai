// Calendar windows (`until:`) and repeat rules cron cannot say. Clocks are injected.
// Daylight-saving cases run in their own process, because the zone is read at start.

import { describe, expect, test } from 'bun:test'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildSchedulePrompt, runSchedule } from '../src/commands/run-schedule.ts'
import { addScheduleCommand } from '../src/commands/schedule-add.ts'
import { tickOne } from '../src/commands/tick.ts'
import { resolveBotContext } from '../src/lib/bot/config.ts'
import { markWindowStart, setPaused, updateSchedule } from '../src/lib/bot/schedule-edit.ts'
import { parseRanFrontmatter, parseRunsFrontmatter, parseWindowEndedFrontmatter, tickStamp } from '../src/lib/bot/schedule-file.ts'
import {
  clock12,
  normalizeRepeat,
  parseDurationMinutes,
  parseRepeat,
  repeatMatches,
  repeatProblem,
  repeatRunsBetween,
  repeatWords,
  singleStartClock,
  untilFromDuration,
  windowCloseDue,
  windowOverlapProblem,
  windowEnd,
  windowEndPrompt,
  windowNote,
  windowStartNote,
} from '../src/lib/bot/schedule-repeat.ts'
import { buildCalendar, eventDays, type ScheduleInfo } from '../src/lib/bot/schedule-view.ts'
import { describeTrigger } from '../src/lib/bot/schedule-when.ts'
import { blankForm, formFromSource, formTarget, repeatLabels } from '../src/ui/schedule-form.ts'
import { mkdtemp } from './tmp'

const at = (y: number, m: number, d: number, hh = 0, mm = 0) => new Date(y, m - 1, d, hh, mm, 0, 0)
const parts = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()]
const SECOND_TUE = 'FREQ=MONTHLY;BYDAY=2TU;BYHOUR=09;BYMINUTE=00'
const LAST_FRI = 'FREQ=MONTHLY;BYDAY=-1FR;BYHOUR=16;BYMINUTE=00'
const EVERY_TWO = 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;BYHOUR=09;BYMINUTE=00'

describe('until and duration', () => {
  test('a window ends at the clock, or the next day, and a zero-length one is refused', () => {
    const start = at(2026, 12, 8, 9, 0)
    const end = windowEnd(start, '17:00')!
    expect(parts(end)).toEqual([2026, 12, 8, 17, 0])
    expect(parts(windowEnd(at(2026, 12, 8, 22, 0), '06:00')!)).toEqual([2026, 12, 9, 6, 0])
    expect(windowEnd(start, '09:00')).toBeNull()
    expect(windowEnd(start, '25:00')).toBeNull()
    expect(windowNote('17:00', start)).toBe(' The window ends at 5:00 PM.')
    expect(windowNote('09:00', start)).toBeUndefined()
    expect(windowStartNote(end)).toBe(' The window ends at 5:00 PM.')
    expect(clock12(at(2026, 12, 8, 0, 5))).toBe('12:05 AM')
    expect(clock12(at(2026, 12, 8, 12, 0))).toBe('12:00 PM')
  })

  test('the start prompt gains the sentence only when a note is passed', () => {
    const note = windowNote('17:00', at(2026, 12, 8, 9, 0))
    const withNote = buildSchedulePrompt('desk-hours', 'Work the desk.', '2026-12-08 09:00', undefined, note)
    expect(withNote).toContain('Execute them now. The window ends at 5:00 PM.')
    expect(withNote).toContain('Work the desk.')
    expect(buildSchedulePrompt('desk-hours', 'Work the desk.', '2026-12-08 09:00')).not.toContain('window ends')
  })

  test('duration becomes an until clock, and only for one start hour and minute', () => {
    expect(parseDurationMinutes('2h')).toBe(120)
    expect(parseDurationMinutes('90m')).toBe(90)
    expect(parseDurationMinutes('2h30m')).toBe(150)
    expect(parseDurationMinutes('2H')).toBe(120)
    expect(parseDurationMinutes('0h')).toBeNull()
    expect(parseDurationMinutes('24h')).toBeNull()
    expect(parseDurationMinutes('1h90m')).toBeNull()
    expect(parseDurationMinutes('2h 30m')).toBeNull()
    expect(untilFromDuration(9, 0, 120)).toBe('11:00')
    expect(untilFromDuration(23, 0, 90)).toBe('00:30')
    expect(singleStartClock({ cron: '0 9 * * 1-5' })).toEqual({ hour: 9, minute: 0 })
    expect(singleStartClock({ cron: '0 9,17 * * *' })).toBeNull()
    expect(singleStartClock({ cron: '*/5 * * * *' })).toBeNull()
    expect(singleStartClock({ repeat: SECOND_TUE })).toEqual({ hour: 9, minute: 0 })
    expect(singleStartClock({ at: '2026-12-08T09:00' })).toEqual({ hour: 9, minute: 0 })
  })
})

describe('repeat rules', () => {
  test('canonical form, words, and what is refused', () => {
    expect(normalizeRepeat('freq=monthly;byminute=0;byhour=9;byday=2tu')).toBe(SECOND_TUE)
    expect(normalizeRepeat('FREQ=WEEKLY;BYDAY=TH,MO;BYHOUR=9;BYMINUTE=0;INTERVAL=2')).toBe(EVERY_TWO)
    expect(repeatWords(parseRepeat(SECOND_TUE)!)).toBe('Monthly on the second Tuesday at 09:00')
    expect(repeatWords(parseRepeat(LAST_FRI)!)).toBe('Monthly on the last Friday at 16:00')
    expect(repeatWords(parseRepeat(EVERY_TWO)!)).toBe('Every 2 weeks on Monday and Thursday at 09:00')
    expect(repeatWords(parseRepeat('FREQ=WEEKLY;BYDAY=MO;BYHOUR=09;BYMINUTE=00')!)).toBe('Every Monday at 09:00')
    expect(parseRepeat('FREQ=MONTHLY;BYDAY=5TU;BYHOUR=09;BYMINUTE=00')).toBeNull()
    expect(parseRepeat('FREQ=MONTHLY;BYDAY=TU;BYHOUR=09;BYMINUTE=00')).toBeNull()
    expect(parseRepeat('FREQ=WEEKLY;BYDAY=2MO;BYHOUR=09;BYMINUTE=00')).toBeNull()
    expect(parseRepeat('FREQ=MONTHLY;BYDAY=2TU;BYHOUR=09;BYMINUTE=00;COUNT=3')).toBeNull()
    expect(parseRepeat('FREQ=DAILY;BYHOUR=09;BYMINUTE=00')).toBeNull()
    expect(parseRepeat('FREQ=WEEKLY;BYDAY=MO;BYHOUR=09;BYMINUTE=00"')).toBeNull()
    expect(repeatProblem('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;BYHOUR=09;BYMINUTE=00')).toMatch(/start date/)
    expect(repeatProblem(EVERY_TWO, { starts: '2026-12-07' })).toBeNull()
    expect(repeatProblem('')).toMatch(/empty/)
  })

  test('monthly on the second Tuesday, and the last Friday, including a fifth that is only last', () => {
    const tue = parseRepeat(SECOND_TUE)!
    const fri = parseRepeat(LAST_FRI)!
    expect(repeatMatches(tue, at(2026, 12, 1, 9, 0))).toBe(false)
    expect(repeatMatches(tue, at(2026, 12, 8, 9, 0))).toBe(true)
    expect(repeatMatches(tue, at(2026, 12, 8, 10, 0))).toBe(false)
    expect(repeatMatches(tue, at(2026, 12, 15, 9, 0))).toBe(false)
    expect(repeatMatches(fri, at(2026, 11, 27, 16, 0))).toBe(true)
    expect(repeatMatches(fri, at(2026, 12, 18, 16, 0))).toBe(false)
    expect(repeatMatches(fri, at(2026, 12, 25, 16, 0))).toBe(true)
    expect(repeatMatches(fri, at(2027, 1, 29, 16, 0))).toBe(true)
    expect(repeatMatches(fri, at(2027, 1, 22, 16, 0))).toBe(false)
    const runs = repeatRunsBetween(SECOND_TUE, at(2026, 12, 1), at(2027, 1, 1)).map(parts)
    expect(runs).toEqual([[2026, 12, 8, 9, 0]])
    const fridays = repeatRunsBetween(LAST_FRI, at(2026, 11, 1), at(2027, 2, 1), { ends: '2026-12-31' }).map(d => d.getMonth() + 1)
    expect(fridays).toEqual([11, 12])
  })

  test('every 2 weeks on Monday and Thursday is anchored on starts', () => {
    const runs = repeatRunsBetween(EVERY_TWO, at(2026, 12, 7), at(2026, 12, 28), { starts: '2026-12-07' }).map(d => d.getDate())
    expect(runs).toEqual([7, 10, 21, 24])
    expect(repeatMatches(parseRepeat(EVERY_TWO)!, at(2026, 12, 14, 9, 0), '2026-12-07')).toBe(false)
    expect(repeatMatches(parseRepeat(EVERY_TWO)!, at(2026, 12, 7, 9, 0))).toBe(false)
  })

  test('describeTrigger keeps the cron-and-at wording, and describes a repeat with a window', () => {
    const both = describeTrigger({ cron: '0 8 * * *', at: '2026-12-10T08:00', ran: null, missed: null, paused: false, now: at(2026, 12, 8, 10), nextCount: 3 })
    expect(both.invalid).toBe('Has both cron: and at: — a schedule can only have one.')
    expect(both.human).toBe('invalid (both cron and at)')
    const more = describeTrigger({ cron: null, at: '2026-12-10T08:00', repeat: SECOND_TUE, ran: null, missed: null, paused: false, now: at(2026, 12, 8, 10), nextCount: 1 })
    expect(more.invalid).toBe('Has more than one of cron:, at:, and repeat: — a schedule can only have one.')
    expect(more.human).toBe('invalid (more than one time)')
    const ok = describeTrigger({
      cron: null, at: null, repeat: SECOND_TUE, until: '11:00', starts: '2026-12-08',
      ran: null, missed: null, paused: false, now: at(2026, 12, 1, 10), nextCount: 1,
    })
    expect(ok.invalid).toBeNull()
    expect(ok.human).toBe('Monthly on the second Tuesday at 09:00, from Dec 8, until 11:00 AM')
    expect(ok.repeat).toBe(SECOND_TUE)
    expect(new Date(ok.next[0]!).getDate()).toBe(8)
  })
})

describe('closing a window', () => {
  const base = {
    until: '17:00',
    cron: null as string | null,
    at: null as string | null,
    repeat: null as string | null,
    starts: null as string | null,
    ends: null as string | null,
    ran: null as string | null,
    missed: null as string | null,
    windowEnded: null as string | null,
  }

  test('the wrap-up is due once, inside the grace, and not for a missed one-time', () => {
    expect(windowEndPrompt('desk-hours', '2026-12-08 17:00')).toBe(
      '[scheduled-tick 2026-12-08 17:00] The window for "desk-hours" has ended. Wrap up and note where you got to.',
    )
    const open = { ...base, at: '2026-12-08T09:00', ran: '2026-12-08T14:00:00.000Z' }
    expect(windowCloseDue({ ...open, now: at(2026, 12, 8, 16, 59) })).toBeNull()
    const due = windowCloseDue({ ...open, now: at(2026, 12, 8, 17, 0) })!
    expect(parts(due.end)).toEqual([2026, 12, 8, 17, 0])
    expect(windowCloseDue({ ...open, now: at(2026, 12, 8, 17, 0), windowEnded: due.end.toISOString() })).toBeNull()
    const late = at(2026, 12, 8, 17, 0)
    late.setTime(late.getTime() + 12 * 60 * 60_000 - 60_000)
    expect(windowCloseDue({ ...open, now: late })).not.toBeNull()
    const past = at(2026, 12, 8, 17, 0)
    past.setTime(past.getTime() + 12 * 60 * 60_000)
    expect(windowCloseDue({ ...open, now: past })).toBeNull()
    expect(windowCloseDue({ ...base, at: '2026-12-08T09:00', missed: '2026-12-08T22:00:00.000Z', now: at(2026, 12, 8, 17, 0) })).toBeNull()
    const asleep = at(2026, 12, 8, 9, 0)
    asleep.setTime(asleep.getTime() + 12 * 60 * 60_000 + 60_000)
    expect(windowCloseDue({ ...base, at: '2026-12-08T09:00', now: asleep })).toBeNull()
  })

  test('only a start that was delivered closes: no stamp, no wrap-up', () => {
    const daily = { ...base, until: '10:00', cron: '0 9 * * *' }
    // Made after the slot, resumed, machine down, check said no: all leave no window_start.
    expect(windowCloseDue({ ...daily, now: at(2026, 12, 8, 12, 1) })).toBeNull()
    expect(windowCloseDue({ ...daily, now: at(2026, 12, 8, 10, 0) })).toBeNull()
    const stamp = at(2026, 12, 8, 9, 0).toISOString()
    expect(parts(windowCloseDue({ ...daily, lastStart: stamp, now: at(2026, 12, 8, 10, 0) })!.end)).toEqual([2026, 12, 8, 10, 0])
    // A stamp from the future is not a start.
    expect(windowCloseDue({ ...daily, lastStart: at(2026, 12, 9, 9, 0).toISOString(), now: at(2026, 12, 8, 10, 0) })).toBeNull()
    // A one-time with a check: `ran` only says the check was launched.
    const once = { ...base, at: '2026-12-08T09:00', ran: at(2026, 12, 8, 9, 0).toISOString(), gated: true }
    expect(windowCloseDue({ ...once, now: at(2026, 12, 8, 17, 0) })).toBeNull()
    expect(windowCloseDue({ ...once, lastStart: stamp, now: at(2026, 12, 8, 17, 0) })).not.toBeNull()
  })

  test('an end time is refused for a schedule that starts again inside its window', () => {
    expect(windowOverlapProblem({ cron: '*/5 * * * *' }, '17:00')).toContain('starts again')
    expect(windowOverlapProblem({ cron: '0 9,10 * * *' }, '11:00')).toContain('starts again')
    expect(windowOverlapProblem({ cron: '0 9 * * 1-5' }, '17:00')).toBeNull()
    expect(windowOverlapProblem({ repeat: SECOND_TUE }, '11:00')).toBeNull()
    expect(windowOverlapProblem({ cron: '*/5 * * * *' }, null)).toBeNull()
  })

  test('a repeat window closes on the same rule', () => {
    const due = windowCloseDue({
      ...base,
      until: '11:00',
      repeat: SECOND_TUE,
      starts: '2026-12-08',
      lastStart: at(2026, 12, 8, 9, 0).toISOString(),
      now: at(2026, 12, 8, 11, 0),
    })!
    expect(parts(due.start)).toEqual([2026, 12, 8, 9, 0])
    expect(parts(due.end)).toEqual([2026, 12, 8, 11, 0])
  })
})

describe('tick sends the wrap-up once', () => {
  async function setup(text: string, name = 'desk-hours') {
    const home = await mkdtemp(join(tmpdir(), 'syai-window-'))
    const botDir = join(home, 'bots', 'helperbot')
    await mkdir(join(botDir, 'schedules'), { recursive: true })
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=claude\n`)
    await writeFile(join(botDir, 'schedules', `${name}.md`), text)
    const ctx = await resolveBotContext({ selfHarnessDir: home, botEnvPath: join(home, 'bots', 'helperbot.env'), botNameOverride: 'helperbot' })
    const calls: { name: string; prompt?: string }[] = []
    const logs: string[] = []
    let failEnd = false
    const runAt = (when: Date) => tickOne(ctx, {
      autosync: async () => {},
      log: async m => { logs.push(m) },
      run: async (_c, n, _l, prepared) => {
        calls.push({ name: n, ...(prepared?.prompt ? { prompt: prepared.prompt } : {}) })
        if (failEnd && prepared?.prompt) throw new Error('delivery failed')
        return true
      },
      alert: async () => true,
    }, when)
    return {
      home,
      calls,
      logs,
      runAt,
      file: () => readFile(join(botDir, 'schedules', `${name}.md`), 'utf8'),
      setFailEnd: (v: boolean) => { failEnd = v },
    }
  }

  test('a one-time window tells the agent at the end, once, even if that send fails', async () => {
    const s = await setup('---\nat: "2026-12-10T09:00"\nuntil: "09:01"\n---\nA short meeting.\n', 'standup')
    try {
      await s.runAt(at(2026, 12, 10, 9, 1))
      expect(s.calls.map(c => c.name)).toEqual(['standup', 'standup'])
      expect(s.calls[0]!.prompt).toBeUndefined()
      const end = at(2026, 12, 10, 9, 1)
      expect(s.calls[1]!.prompt).toBe(windowEndPrompt('standup', tickStamp(end)))
      expect(s.logs.some(l => l.includes('firing window end: standup'))).toBe(true)
      expect(parseRanFrontmatter(await s.file())).toBeTruthy()
      expect(parseWindowEndedFrontmatter(await s.file())).toBe(end.toISOString())
      await s.runAt(at(2026, 12, 10, 9, 2))
      expect(s.calls).toHaveLength(2)
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })

  test('a failed wrap-up is not said again', async () => {
    const s = await setup('---\ncron: "0 9 * * 1-5"\nuntil: "11:00"\n---\nWork the desk.\n')
    s.setFailEnd(true)
    try {
      await s.runAt(at(2026, 12, 8, 9, 0))
      expect(s.calls).toEqual([{ name: 'desk-hours' }])
      await s.runAt(at(2026, 12, 8, 11, 0))
      expect(s.calls).toHaveLength(2)
      expect(s.calls[1]!.prompt).toContain('has ended')
      await s.runAt(at(2026, 12, 8, 11, 1))
      expect(s.calls).toHaveLength(2)
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })

  test('a counted run closes on the next tick, and a later match does not', async () => {
    const counted = await setup('---\ncron: "0 9 * * *"\nuntil: "09:01"\nstarts: "2026-12-08"\ncount: 1\n---\nOnce.\n', 'once-a-day')
    try {
      await counted.runAt(at(2026, 12, 8, 9, 0))
      expect(counted.calls).toEqual([{ name: 'once-a-day' }])
      expect(parseRunsFrontmatter(await counted.file())).toBe('1')
      await counted.runAt(at(2026, 12, 8, 9, 1))
      expect(counted.calls).toHaveLength(2)
      expect(counted.calls[1]!.prompt).toContain('has ended')
      await counted.runAt(at(2026, 12, 9, 9, 1))
      expect(counted.calls).toHaveLength(2)
    } finally {
      await rm(counted.home, { recursive: true, force: true })
    }
  })

  test('a window that never started is not wrapped up: made after the slot, or a start missed', async () => {
    const s = await setup('---\ncron: "0 9 * * *"\nuntil: "10:00"\n---\nBrief.\n', 'late-made')
    try {
      await s.runAt(at(2026, 12, 8, 10, 0))
      await s.runAt(at(2026, 12, 8, 12, 1))
      expect(s.calls).toEqual([])
      expect(parseWindowEndedFrontmatter(await s.file())).toBeNull()
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })

  test('a paused schedule resumed after its slot is not wrapped up, and one resumed before is', async () => {
    const s = await setup('---\ncron: "0 9 * * *"\nuntil: "10:00"\nenabled: false\n---\nBrief.\n', 'paused-one')
    try {
      await s.runAt(at(2026, 12, 8, 9, 0))
      await setPaused(join(s.home, 'bots', 'helperbot'), 'paused-one', false)
      await s.runAt(at(2026, 12, 8, 10, 0))
      expect(s.calls).toEqual([])
      await s.runAt(at(2026, 12, 9, 9, 0))
      await s.runAt(at(2026, 12, 9, 10, 0))
      expect(s.calls.map(c => c.prompt?.includes('has ended') ?? false)).toEqual([false, true])
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })

  test('a when: check that fails starts nothing and ends nothing; one that passes is wrapped up', async () => {
    const s = await setup('---\ncron: "0 9 * * *"\nuntil: "10:00"\nwhen: "false"\n---\nDesk.\n', 'gated')
    try {
      await s.runAt(at(2026, 12, 8, 9, 0))
      await s.runAt(at(2026, 12, 8, 10, 0))
      expect(s.calls).toEqual([])
      expect(await s.file()).not.toContain('window_start')
      expect(await s.file()).not.toContain('window_ended')
      // The check's worker stamps the start when it finds work.
      await markWindowStart(join(s.home, 'bots', 'helperbot'), 'gated', at(2026, 12, 9, 9, 0).toISOString())
      await s.runAt(at(2026, 12, 9, 10, 0))
      expect(s.calls.map(c => c.prompt?.includes('has ended') ?? false)).toEqual([true])
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })

  test('editing the end or the dates after the wrap-up does not say it again; a new trigger starts over', async () => {
    const s = await setup('---\ncron: "0 9 * * *"\nuntil: "10:00"\n---\nBrief.\n', 'edited')
    const dir = join(s.home, 'bots', 'helperbot')
    try {
      await s.runAt(at(2026, 12, 8, 9, 0))
      await s.runAt(at(2026, 12, 8, 10, 0))
      expect(s.calls).toHaveLength(2)
      await updateSchedule(dir, 'edited', { starts: '2026-12-01', ends: '2027-01-01' })
      await updateSchedule(dir, 'edited', { until: '10:00', prompt: 'Brief, again.' })
      await updateSchedule(dir, 'edited', { cron: '0 9 * * *' })
      await s.runAt(at(2026, 12, 8, 10, 1))
      expect(s.calls).toHaveLength(2)
      // A different time clears the old start: the window that never began is not closed.
      await updateSchedule(dir, 'edited', { cron: '0 11 * * *', until: '12:00' })
      expect(await s.file()).not.toContain('window_start')
      await s.runAt(at(2026, 12, 8, 12, 0))
      expect(s.calls).toHaveLength(2)
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })

  test('a wrap-up is filed apart by its kind, not by what the text says', async () => {
    const s = await setup('---\ncron: "0 9 * * *"\n---\nBrief.\n', 'plain')
    const ctx = await resolveBotContext({ selfHarnessDir: s.home, botEnvPath: join(s.home, 'bots', 'helperbot.env'), botNameOverride: 'helperbot' })
    try {
      // No tmux session in the test: a name ending in the wait suffix is refused outright.
      expect(await runSchedule(ctx, 'x--window-end', async () => {}, undefined, { prompt: 'a check said the job has ended' })).toBe(true)
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })

  test('a missed one-time does not wrap up', async () => {
    const missed = await setup('---\nat: "2026-12-08T09:00"\nuntil: "17:00"\n---\nGone.\n', 'gone')
    try {
      const late = at(2026, 12, 8, 9, 0)
      late.setTime(late.getTime() + 12 * 60 * 60_000 + 60_000)
      await missed.runAt(late)
      expect(missed.calls).toEqual([])
      expect(missed.logs.some(l => l.includes('window end'))).toBe(false)
    } finally {
      await rm(missed.home, { recursive: true, force: true })
    }
  })
})

describe('CLI and the form', () => {
  test('add accepts repeat, until, and duration, and refuses the combinations that do not fit', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-repeat-cli-'))
    const bot = join(home, 'helperbot')
    await mkdir(join(bot, 'schedules'), { recursive: true })
    const now = at(2026, 12, 1, 8, 0)
    try {
      const line = await addScheduleCommand(bot, {
        title: 'Club meeting',
        repeat: 'FREQ=MONTHLY;BYDAY=2TU;BYHOUR=9;BYMINUTE=0',
        starts: '2026-12-08',
        until: '11:00',
        prompt: 'Hold the club meeting.',
      }, now)
      expect(line).toContain('Monthly on the second Tuesday at 09:00')
      expect(line).toContain('until 11:00 AM')
      const text = await readFile(join(bot, 'schedules', 'club-meeting.md'), 'utf8')
      expect(text).toContain(`repeat: "${SECOND_TUE}"`)
      expect(text).toContain('until: "11:00"')

      const dur = await addScheduleCommand(bot, {
        name: 'desk-hours',
        cron: '0 9 * * 1-5',
        duration: '2h',
        prompt: 'Work the desk.',
      }, now)
      expect(dur).toContain('until 11:00 AM')
      expect(await readFile(join(bot, 'schedules', 'desk-hours.md'), 'utf8')).toContain('until: "11:00"')

      await expect(addScheduleCommand(bot, { name: 'both', cron: '0 9 * * *', at: '2026-12-10 09:00', prompt: 'x' }, now)).rejects.toThrow(/not both/)
      await expect(addScheduleCommand(bot, { name: 'mix', cron: '0 9 * * *', repeat: SECOND_TUE, prompt: 'x' }, now)).rejects.toThrow(/not more than one/)
      await expect(addScheduleCommand(bot, { name: 'two', cron: '0 9 * * *', until: '11:00', duration: '2h', prompt: 'x' }, now)).rejects.toThrow(/not both/)
      await expect(addScheduleCommand(bot, { name: 'bad', cron: '0 9 * * *', duration: '1h90m', prompt: 'x' }, now)).rejects.toThrow(/2h, 90m, or 2h30m/)
      await expect(addScheduleCommand(bot, { name: 'many', cron: '0 9,17 * * *', duration: '2h', prompt: 'x' }, now)).rejects.toThrow(/one start time/)
      await expect(addScheduleCommand(bot, { name: 'zero', cron: '0 9 * * *', until: '09:00', prompt: 'x' }, now)).rejects.toThrow(/same as the start/)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  test('the Repeat menu offers the weekday rules for the start date, and End time is beside the time', () => {
    const labels = repeatLabels('2026-12-08', at(2026, 12, 8, 9))
    expect(labels.monthWeekday).toBe('Monthly on the second Tuesday')
    expect(labels.monthLast).toBe('')
    const both = repeatLabels('2026-12-25')
    expect(both.monthWeekday).toBe('Monthly on the fourth Friday')
    expect(both.monthLast).toBe('Monthly on the last Friday')
    expect(repeatLabels('2027-01-29').monthWeekday).toBe('')
    expect(repeatLabels('2027-01-29').monthLast).toBe('Monthly on the last Friday')

    const now = at(2026, 12, 8, 9)
    const base = blankForm('helperbot', now)
    const second = formTarget({ ...base, repeat: 'monthWeekday', starts: '2026-12-08', time: '09:00', until: '11:00' }, now)
    expect(second).toMatchObject({ repeat: SECOND_TUE, starts: '2026-12-08', until: '11:00' })
    if ('words' in second) expect(second.words).toBe('Monthly on the second Tuesday at 09:00, from Dec 8, until 11:00 AM')
    const last = formTarget({ ...base, repeat: 'monthLast', starts: '2026-12-25', time: '16:00' }, now)
    expect(last).toMatchObject({ repeat: LAST_FRI, starts: '2026-12-25' })
    expect(formTarget({ ...base, repeat: 'monthLast', starts: '2026-12-08', time: '09:00' }, now)).toMatchObject({ problem: 'That date is not the last of that weekday this month.' })
    expect(formTarget({ ...base, repeat: 'monthWeekday', starts: '2027-01-29', time: '09:00' }, at(2027, 1, 29, 9))).toMatchObject({ problem: 'That date is the fifth time that weekday falls. Use “Monthly on the last …”.' })
    const weeks = formTarget({ ...base, repeat: 'custom', customKind: 'everyWeeks', everyWeeks: 2, days: [1, 4], starts: '2026-12-07', time: '09:00' }, now)
    expect(weeks).toMatchObject({ repeat: EVERY_TWO, starts: '2026-12-07' })
    const weekly = formTarget({ ...base, repeat: 'custom', customKind: 'everyWeeks', everyWeeks: 1, days: [1], starts: '2026-12-07', time: '09:00' }, now)
    expect(weekly).toMatchObject({ repeat: 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=09;BYMINUTE=00' })
    expect(formTarget({ ...base, time: '09:00', until: '09:00' }, now)).toMatchObject({ problem: 'That end time is the same as the start. A window is under 24 hours.' })

    const loaded = formFromSource(base, { cron: null, repeat: EVERY_TWO, starts: '2026-12-07', until: '11:00' })
    expect(loaded).toMatchObject({ repeat: 'custom', customKind: 'everyWeeks', everyWeeks: 2, days: [1, 4], until: '11:00' })
    const loadedMonth = formFromSource(base, { cron: null, repeat: SECOND_TUE, starts: '2026-12-08', until: '11:00' })
    expect(loadedMonth.repeat).toBe('monthWeekday')
    expect(formTarget(loadedMonth, now)).toMatchObject({ repeat: SECOND_TUE, until: '11:00' })
  })

  test('the form draws End time next to Time, and the monthly wording', async () => {
    const ui = (f: string) => import(`../src/ui/${f}`)
    const { ScheduleFields } = (await ui('components/ScheduleForm.tsx')) as { ScheduleFields: (p: Record<string, unknown>) => ReactElement }
    const value = { ...blankForm('helperbot', at(2026, 12, 8, 9)), starts: '2026-12-08', time: '09:00', until: '11:00' }
    const markup = renderToStaticMarkup(h(ScheduleFields, {
      value,
      onChange() {},
      mode: 'create',
      bots: ['helperbot'],
      preview: { words: 'Every day at 09:00', next: [], zone: 'Europe/Example' },
    }))
    expect(markup).toContain('id="sf-time"')
    expect(markup).toContain('id="sf-until"')
    expect(markup).toContain('End time')
    expect(markup).toContain('grid-cols-2')
    expect(markup.indexOf('id="sf-time"')).toBeLessThan(markup.indexOf('id="sf-until"'))
  })
})

describe('the calendar shows windows and the new rules', () => {
  function info(partial: Partial<ScheduleInfo> & Pick<ScheduleInfo, 'name'>): ScheduleInfo {
    return { cron: null, human: 'scheduled', next: [], body: 'Do the work.', ...partial }
  }
  const bots = (schedules: ScheduleInfo[]) => [{ bot: 'helperbot', dir: 'bots/helperbot', running: true, schedules }]

  test('a 9-to-5 block spans the window, including one that already started, and a missed one is absent', () => {
    const from = at(2026, 12, 8, 0, 0)
    const cal = buildCalendar(bots([
      info({ name: 'desk-hours', cron: '0 9 * * 1-5', until: '17:00', human: 'weekdays at 09:00' }),
      info({ name: 'dentist', at: '2026-12-08T09:00', until: '10:00', ran: '2026-12-08T14:00:00.000Z' }),
      info({ name: 'missed-call', at: '2026-12-08T15:00', missed: '2026-12-08T22:00:00.000Z' }),
      info({ name: 'finished', cron: '0 8 * * *', until: '09:00', count: 1, runs: 1, ended: true }),
    ]), from, 1, at(2026, 12, 8, 14, 0))
    const events = cal.days[0]!.events
    expect(events.map(e => e.schedule).sort()).toEqual(['dentist', 'desk-hours'])
    const desk = events.find(e => e.schedule === 'desk-hours')!
    expect(parts(new Date(desk.iso))).toEqual([2026, 12, 8, 9, 0])
    expect(parts(new Date(desk.endIso!))).toEqual([2026, 12, 8, 17, 0])
    expect(desk.continued).toBeUndefined()
    expect(events.find(e => e.schedule === 'dentist')!.endIso).toBeTruthy()
    expect(cal.days[0]!.label).toBe('Today')
  })

  test('repeat runs land on their days, and an overnight window continues onto the next day', () => {
    const from = at(2026, 12, 7, 0, 0)
    const cal = buildCalendar(bots([
      info({ name: 'club-meeting', repeat: SECOND_TUE, until: '11:00', starts: '2026-12-08' }),
      info({ name: 'bin-rotation', repeat: EVERY_TWO, starts: '2026-12-07' }),
    ]), from, 21, from)
    const on = (name: string) => cal.days.filter(d => d.events.some(e => e.schedule === name && !e.continued)).map(d => d.day)
    expect(on('club-meeting')).toEqual([8])
    expect(on('bin-rotation')).toEqual([7, 10, 21, 24])
    const club = cal.days.find(d => d.day === 8)!.events.find(e => e.schedule === 'club-meeting')!
    expect(parts(new Date(club.endIso!))).toEqual([2026, 12, 8, 11, 0])

    const night = at(2026, 12, 8, 22, 0)
    const days = eventDays(night.toISOString(), windowEnd(night, '06:00')!.toISOString(), at(2026, 12, 8), 2)
    expect(days.map(d => d.continued)).toEqual([false, true])
    const next = buildCalendar(bots([
      info({ name: 'night-watch', cron: '0 22 * * *', until: '06:00' }),
    ]), at(2026, 12, 9), 1, at(2026, 12, 9, 1, 0))
    const carried = next.days[0]!.events.filter(e => e.continued)
    expect(carried).toHaveLength(1)
    expect(carried[0]!.schedule).toBe('night-watch')
  })

  test('a point at midnight still belongs to that day', () => {
    const start = at(2026, 12, 8, 0, 0)
    expect(eventDays(start.toISOString(), undefined, start, 1)).toEqual([{ key: '2026-12-08', continued: false }])
  })
})

describe('daylight saving, in America/New_York', () => {
  test('a spring-forward gap is skipped, and 9-to-5 still ends at 17:00', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-dst-'))
    const src = join(import.meta.dir, '..', 'src', 'lib', 'bot', 'schedule-repeat.ts')
    const script = join(home, 'dst.ts')
    await writeFile(script, `
      import { windowEnd, repeatRunsBetween } from ${JSON.stringify(src)}
      const clock = (d) => d ? [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()] : null
      const spring9 = new Date(2026, 2, 8, 9, 0)
      const springEnd = windowEnd(spring9, '17:00')
      const fall9 = new Date(2026, 10, 1, 9, 0)
      const fallEnd = windowEnd(fall9, '17:00')
      const gap = repeatRunsBetween(
        'FREQ=WEEKLY;BYDAY=SU;BYHOUR=02;BYMINUTE=30',
        new Date(2026, 2, 1),
        new Date(2026, 2, 22),
        { starts: '2026-03-01' },
      ).map(d => d.getDate())
      const weeks = repeatRunsBetween(
        'FREQ=WEEKLY;INTERVAL=2;BYDAY=SU;BYHOUR=09;BYMINUTE=00',
        new Date(2026, 2, 1),
        new Date(2026, 2, 22),
        { starts: '2026-03-01' },
      ).map(d => d.getDate())
      console.log(JSON.stringify({
        spring95: clock(springEnd),
        springMs: springEnd.getTime() - spring9.getTime(),
        spring14: clock(windowEnd(new Date(2026, 2, 8, 1, 0), '04:00')),
        spring14Ms: windowEnd(new Date(2026, 2, 8, 1, 0), '04:00').getTime() - new Date(2026, 2, 8, 1, 0).getTime(),
        springGap: windowEnd(new Date(2026, 2, 8, 1, 30), '02:30'),
        fall95: clock(fallEnd),
        fall14: clock(windowEnd(new Date(2026, 10, 1, 1, 0), '04:00')),
        fall14Ms: windowEnd(new Date(2026, 10, 1, 1, 0), '04:00').getTime() - new Date(2026, 10, 1, 1, 0).getTime(),
        gap,
        weeks,
      }))
    `)
    try {
      const proc = Bun.spawn([process.execPath, script], {
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, TZ: 'America/New_York' },
        stdout: 'pipe',
        stderr: 'pipe',
      })
      const out = await new Response(proc.stdout).text()
      const err = await new Response(proc.stderr).text()
      expect(await proc.exited, err).toBe(0)
      const got = JSON.parse(out) as {
        spring95: number[]
        springMs: number
        spring14: number[]
        spring14Ms: number
        springGap: unknown
        fall95: number[]
        fall14: number[]
        fall14Ms: number
        gap: number[]
        weeks: number[]
      }
      // 9:00 to 17:00 is after the 2:00 change, so the clock and the length agree.
      // 1:00 to 4:00 crosses it: the spring gap is two real hours, the fall-back hour is four.
      expect(got.spring95).toEqual([2026, 3, 8, 17, 0])
      expect(got.springMs).toBe(8 * 60 * 60_000)
      expect(got.spring14).toEqual([2026, 3, 8, 4, 0])
      expect(got.spring14Ms).toBe(2 * 60 * 60_000)
      expect(got.springGap).toBeNull()
      expect(got.fall95).toEqual([2026, 11, 1, 17, 0])
      expect(got.fall14).toEqual([2026, 11, 1, 4, 0])
      expect(got.fall14Ms).toBe(4 * 60 * 60_000)
      expect(got.gap).toEqual([1, 15])
      expect(got.weeks).toEqual([1, 15])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})
