// Calendar's front door (src/calendar/index.ts): what it promises. A Trigger is the raw fields of a schedule, read once;
// these tests drive it the way callers do, including the edges: a day the clock changes, a start in the future, an end today,
// a count used up, an until past midnight, a field that is wrong, the last weekday of a month.

import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mkdtempSync } from './tmp'
import { describeTrigger, durationUntil, triggerOf, windowCloseDue } from '../src/calendar/index.ts'
import { importsOf, resolveFrom } from './layers.test.ts'

const ROOT = join(import.meta.dir, '..')
const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi, 0, 0)
const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const hm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
const NOW = at(2027, 1, 12, 10, 0) // a Tuesday, in January: no clock change near it anywhere

describe('the folder', () => {
  test('is pure: no node: imports, and only the pure core file it needs', () => {
    const files = readdirSync(join(ROOT, 'src/calendar')).filter(f => f.endsWith('.ts'))
    expect(files).toContain('index.ts')
    const bad: string[] = []
    for (const f of [...files.map(f => `src/calendar/${f}`), 'src/lib/core/dates.ts']) {
      for (const spec of importsOf(readFileSync(join(ROOT, f), 'utf8'))) {
        if (/^(node|bun):/.test(spec)) { bad.push(`${f} -> ${spec}`); continue }
        const target = resolveFrom(f, spec, p => existsSync(join(ROOT, p)))
        if (target && !target.startsWith('src/calendar/') && target !== 'src/lib/core/dates.ts') bad.push(`${f} -> ${target}`)
      }
    }
    expect(bad).toEqual([])
  })
})

describe('what is wrong with it', () => {
  test('nothing at all is a manual schedule, and not a problem', () => {
    const t = triggerOf({})
    expect([t.kind, t.problem(NOW), t.words(), t.next(NOW, 3), t.recurs()]).toEqual(['none', null, '(no cron — manual only)', [], false])
  })

  test('an invalid field says so in a sentence', () => {
    expect(triggerOf({ cron: 'x' }).problem(NOW)).toBe('A cron line has five parts: minute, hour, day of month, month, day of week.')
    expect(triggerOf({ cron: '0 25 * * *' }).problem(NOW)).toBe('25 is outside 0 to 23 for the hour part.')
    expect(triggerOf({ cron: '0 0 31 2 *' }).problem(NOW)).toBe('That line never comes due in the next year.')
    expect(triggerOf({ at: 'tomorrow' }).problem(NOW)).toBe('That is not a valid date and time (use YYYY-MM-DD HH:MM or 2026-12-10T08:00).')
    expect(triggerOf({ at: '2027-01-11 09:00' }).problem(NOW)).toBe('That time is in the past.')
    expect(triggerOf({ at: '2027-01-12 10:00' }).problem(NOW)).toBeNull() // this very minute is not the past
    expect(triggerOf({ repeat: 'FREQ=DAILY' }).problem(NOW)).toContain('not one this calendar understands')
    expect(triggerOf({ cron: '0 9 * * *', starts: 'soon' }).problem(NOW)).toBe('Start date must be a valid date (YYYY-MM-DD).')
    expect(triggerOf({ cron: '0 9 * * *', ends: '2027-02-30' }).problem(NOW)).toContain('End date must be a valid date')
    expect(triggerOf({ cron: '0 9 * * *', starts: '2027-02-01', ends: '2027-01-20' }).problem(NOW)).toBe('End date cannot be before start date.')
    expect(triggerOf({ cron: '0 9 * * *', count: 0 }).problem(NOW)).toBe('Run count must be at least 1.')
    expect(triggerOf({ cron: '0 9 * * *', count: 'many' }).problem(NOW)).toBe('Run count must be at least 1.')
    expect(triggerOf({ cron: '0 9 * * *', until: '25:00' }).problem(NOW)).toBe('End time must be a time of day, like 17:00.')
  })

  test('more than one of cron, at and repeat is a conflict, and is said in the old words', () => {
    expect(triggerOf({ cron: '0 9 * * *', at: '2027-02-01 09:00' })).toMatchObject({ kind: 'conflict' })
    expect(triggerOf({ cron: '0 9 * * *', at: '2027-02-01 09:00' }).problem(NOW, 'fault')).toBe('Has both cron: and at: — a schedule can only have one.')
    expect(triggerOf({ cron: '0 9 * * *', repeat: 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=09;BYMINUTE=00' }).problem(NOW, 'fault')).toBe('Has more than one of cron:, at:, and repeat: — a schedule can only have one.')
  })

  test('an end that is today is fine, and one that is behind us is a problem', () => {
    expect(triggerOf({ cron: '0 9 * * *', ends: '2027-01-12' }).problem(NOW)).toBeNull()
    expect(triggerOf({ cron: '0 9 * * *', ends: '2027-01-11' }).problem(NOW)).toBe('The end is in the past.')
    expect(triggerOf({ cron: '0 9 * * *', ends: '2027-01-12 09:59' }).problem(NOW)).toBe('The end is in the past.')
    expect(triggerOf({ cron: '0 9 * * *', ends: '2027-01-12 10:01' }).problem(NOW)).toBeNull()
  })

  test('a window must end before the next start, and not on its own start', () => {
    expect(triggerOf({ cron: '*/5 * * * *', until: '17:00' }).problem(NOW)).toBe('That schedule starts again before its window ends. An end time needs a schedule that runs at most once per window.')
    expect(triggerOf({ cron: '0 9 * * *', until: '09:00' }).problem(NOW)).toBe('That end time is the same as the start. A window is under 24 hours.')
    expect(triggerOf({ cron: '0 9 * * *', until: '17:00' }).problem(NOW)).toBeNull()
    // Several start clocks leave the same-clock check alone.
    expect(triggerOf({ cron: '0 9,12 * * *', until: '09:00' }).problem(NOW)).toBeNull()
  })

  test('a part is checked alone, so a caller keeps its own order', () => {
    const t = triggerOf({ cron: 'x', starts: 'soon', ends: '2020-01-01' })
    expect(t.problem(NOW, 'bounds')).toBe('Start date must be a valid date (YYYY-MM-DD).')
    expect(t.problem(NOW, 'rule')).toContain('five parts')
    expect(t.problem(NOW)).toContain('five parts') // whole: rule first
    expect(triggerOf({ ends: '2020-01-01' }).problem(NOW, 'ended')).toBe('The end is in the past.')
  })

  test('a file that comes due is judged more loosely than one being saved', () => {
    // A cron the matcher reads, though the strict check would refuse it, still runs.
    expect(triggerOf({ cron: '0 0 31 2 *' }).problem(NOW, 'fault')).toBeNull()
    expect(triggerOf({ cron: '0 9 * * *', until: '25:00' }).problem(NOW, 'fault')).toBeNull()
    expect(triggerOf({ cron: '0 9 * * *', starts: 'soon' }).problem(NOW, 'fault')).toBe('Start date must be a valid date (YYYY-MM-DD).')
    expect(triggerOf({ repeat: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;BYHOUR=09;BYMINUTE=00' }).problem(NOW, 'fault')).toBe('Every N weeks or months needs a start date.')
  })
})

describe('in words', () => {
  test('a cron is said two ways, and bounds and an until are added', () => {
    const t = triggerOf({ cron: '30 7 * * 1-5', starts: '2027-02-01', ends: '2027-03-31', count: 10, until: '9:00' })
    expect(t.words('say')).toBe('Every weekday at 07:30, from Feb 1 until Mar 31, 10 times, until 9:00 AM')
    expect(t.words()).toBe('at 07:30 on weekdays, from Feb 1 until Mar 31, 10 times, until 9:00 AM')
  })

  test('a repeat, a one-time moment, and a moment as an end', () => {
    expect(triggerOf({ repeat: 'FREQ=MONTHLY;BYDAY=-1FR;BYHOUR=17;BYMINUTE=00' }).words()).toBe('Monthly on the last Friday at 17:00')
    expect(triggerOf({ at: '2027-02-04 08:00' }).words()).toBe('once, Thu Feb 4 8:00 AM')
    expect(triggerOf({ cron: '0 9 * * *', ends: '2027-02-04 08:30' }).words('say')).toBe('Every day at 09:00, until Feb 4, 8:30 AM')
  })
})

describe('the next runs', () => {
  test('a start in the future moves the first run to that day', () => {
    const t = triggerOf({ cron: '0 9 * * *', starts: '2027-02-01' })
    expect(t.next(NOW, 2).map(d => day(d) + ' ' + hm(d))).toEqual(['2027-02-01 09:00', '2027-02-02 09:00'])
  })

  test('an end day is inclusive and an end moment is not', () => {
    const today = triggerOf({ cron: '0 9,15 * * *', ends: '2027-01-13' })
    expect(today.next(NOW, 10).map(d => day(d) + ' ' + hm(d))).toEqual(['2027-01-12 15:00', '2027-01-13 09:00', '2027-01-13 15:00'])
    const moment = triggerOf({ cron: '0 9,15 * * *', ends: '2027-01-13 15:00' })
    expect(moment.next(NOW, 10).map(d => day(d) + ' ' + hm(d))).toEqual(['2027-01-12 15:00', '2027-01-13 09:00'])
  })

  test('a count that is used up leaves nothing, and one that is not caps the list', () => {
    expect(triggerOf({ cron: '0 9 * * *', count: 3, runs: 3 }).next(NOW, 5)).toEqual([])
    expect(triggerOf({ cron: '0 9 * * *', count: 3, runs: 1 }).next(NOW, 5)).toHaveLength(2)
    expect(triggerOf({ cron: '0 9 * * *', count: '3', runs: '2' }).next(NOW, 5)).toHaveLength(1)
    expect(triggerOf({ cron: '0 9 * * *' }).next(NOW, 0)).toEqual([])
  })

  test('a one-time moment is its own next, and a conflict has none', () => {
    expect(triggerOf({ at: '2027-02-04 08:00' }).next(NOW, 3)).toEqual([at(2027, 2, 4, 8, 0)])
    expect(triggerOf({ cron: '0 9 * * *', at: '2027-02-04 08:00' }).next(NOW, 3)).toEqual([])
  })

  test('the look-ahead can be shortened', () => {
    expect(triggerOf({ cron: '0 9 1 3 *' }).next(NOW, 1, 8)).toEqual([])
    expect(triggerOf({ cron: '0 9 1 3 *' }).next(NOW, 1)).toEqual([at(2027, 3, 1, 9, 0)])
  })
})

describe('runs between two moments', () => {
  test('starts and ends cut the span, and the cap counts what is left', () => {
    const t = triggerOf({ cron: '0 9 * * *', starts: '2027-01-20', ends: '2027-01-22' })
    const all = t.between(at(2027, 1, 1), at(2027, 2, 1))
    expect(all.map(day)).toEqual(['2027-01-20', '2027-01-21', '2027-01-22'])
    expect(t.between(at(2027, 1, 1), at(2027, 2, 1), 2).map(day)).toEqual(['2027-01-20', '2027-01-21'])
  })

  test('a repeat rule between two moments, and none for a manual schedule', () => {
    const t = triggerOf({ repeat: 'FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=09;BYMINUTE=00' })
    expect(t.between(at(2027, 1, 11), at(2027, 1, 18)).map(d => day(d))).toEqual(['2027-01-11', '2027-01-13'])
    expect(triggerOf({}).between(at(2027, 1, 11), at(2027, 1, 18))).toEqual([])
  })
})

describe('is this minute due', () => {
  test('only the pattern: the bounds are active()', () => {
    const t = triggerOf({ cron: '0 9 * * *', starts: '2027-02-01', ends: '2027-02-03' })
    expect(t.dueAt(at(2027, 1, 12, 9, 0))).toBe(true)
    expect(t.dueAt(at(2027, 1, 12, 9, 1))).toBe(false)
    expect(t.active(at(2027, 1, 31, 12))).toBe(false) // not started: the clock now decides
    expect(t.active(at(2027, 2, 1, 0, 0))).toBe(true)
    expect(t.active(at(2027, 2, 3, 23, 59))).toBe(true) // an end day runs through that day
    expect(t.active(at(2027, 2, 4, 0, 0))).toBe(false)
  })

  test('active is false for a count used up, an invalid field, and a manual schedule', () => {
    expect(triggerOf({ cron: '0 9 * * *', count: 2, runs: 2 }).active(NOW)).toBe(false)
    expect(triggerOf({ cron: '0 9 * * *', count: 2, runs: 1 }).active(NOW)).toBe(true)
    expect(triggerOf({ cron: '0 9 * * *', starts: 'soon' }).active(NOW)).toBe(false)
    expect(triggerOf({}).active(NOW)).toBe(false)
  })

  test('the last weekday of a month, and the second Tuesday', () => {
    const last = triggerOf({ repeat: 'FREQ=MONTHLY;BYDAY=-1FR;BYHOUR=17;BYMINUTE=00' })
    // Fridays of January 2027 are the 1st, 8th, 15th, 22nd and 29th; of February the 5th to the 26th.
    expect([22, 29].map(d => last.dueAt(at(2027, 1, d, 17, 0)))).toEqual([false, true])
    expect([19, 26].map(d => last.dueAt(at(2027, 2, d, 17, 0)))).toEqual([false, true])
    expect(last.dueAt(at(2027, 1, 29, 17, 1))).toBe(false)
    const second = triggerOf({ repeat: 'FREQ=MONTHLY;BYDAY=2TU;BYHOUR=09;BYMINUTE=00' })
    expect([5, 12, 19].map(d => second.dueAt(at(2027, 1, d, 9, 0)))).toEqual([false, true, false])
  })

  test('every other week is anchored on the start day', () => {
    const t = triggerOf({ repeat: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;BYHOUR=09;BYMINUTE=00', starts: '2027-01-05' })
    expect([5, 12, 19, 26].map(d => t.dueAt(at(2027, 1, d, 9, 0)))).toEqual([true, false, true, false])
    expect(t.dueAt(at(2026, 12, 29, 9, 0))).toBe(false) // before the start
  })
})

describe('has it ended', () => {
  test('by its end day, its end moment, or its count', () => {
    expect(triggerOf({ cron: '0 9 * * *', ends: '2027-01-12' }).ended(NOW)).toBe(false)
    expect(triggerOf({ cron: '0 9 * * *', ends: '2027-01-11' }).ended(NOW)).toBe(true)
    expect(triggerOf({ cron: '0 9 * * *', ends: '2027-01-12 10:00' }).ended(NOW)).toBe(true) // a moment is exclusive
    expect(triggerOf({ cron: '0 9 * * *', count: 3, runs: 3 }).ended(NOW)).toBe(true)
    expect(triggerOf({ cron: '0 9 * * *', count: 3, runs: 2 }).ended(NOW)).toBe(false)
    expect(triggerOf({ at: '2027-01-01 09:00', ends: '2020-01-01' }).ended(NOW)).toBe(false)
  })
})

describe('the window an until opens', () => {
  const start = at(2027, 1, 12, 9, 0)

  test('closes at the clock, the next day when the clock is earlier, and never at the start', () => {
    expect(hm(triggerOf({ until: '17:00' }).window(start)!)).toBe('17:00')
    const past = triggerOf({ until: '02:00' }).window(start)!
    expect([day(past), hm(past)]).toEqual(['2027-01-13', '02:00']) // an until past midnight
    expect(triggerOf({ until: '09:00' }).window(start)).toBeNull()
    expect(triggerOf({ until: 'late' }).window(start)).toBeNull()
    expect(triggerOf({}).window(start)).toBeNull()
  })

  test('a start prompt gets one sentence, from the one-time moment when there is one', () => {
    expect(triggerOf({ until: '17:00' }).windowNote(start)).toBe(' The window ends at 5:00 PM.')
    expect(triggerOf({ at: '2027-02-04 08:00', until: '10:30' }).windowNote(start)).toBe(' The window ends at 10:30 AM.')
    expect(triggerOf({ cron: '0 9 * * *' }).windowNote(start)).toBeUndefined()
  })

  test('a duration lands on a clock, and says why when it cannot', () => {
    expect(durationUntil({ cron: '30 22 * * *' }, '2h')).toEqual({ until: '00:30' })
    expect(durationUntil({ cron: '30 22 * * *' }, '25h')).toEqual({ problem: 'Duration looks like 2h, 90m, or 2h30m, and must be under 24 hours.' })
    expect(durationUntil({ cron: '*/5 * * * *' }, '2h')).toEqual({ problem: 'Duration needs one start time (a single hour and minute).' })
  })

  test('only a start that was delivered can be closed', () => {
    const o = { until: '17:00', cron: '0 9 * * *', now: at(2027, 1, 12, 17, 5) }
    expect(windowCloseDue({ ...o, lastStart: at(2027, 1, 12, 9, 0).toISOString() })?.end).toEqual(at(2027, 1, 12, 17, 0))
    expect(windowCloseDue(o)).toBeNull()
  })
})

describe('what is saved, and what recurs', () => {
  test('the fields come back as a file keeps them', () => {
    expect(triggerOf({ repeat: ' freq=monthly;byday=2tu;byhour=9;byminute=0 ', until: '7:05', starts: ' 2027-02-01 ', ends: '2027-03-01 07:00', count: '4' }).saved()).toEqual({
      repeat: 'FREQ=MONTHLY;BYDAY=2TU;BYHOUR=09;BYMINUTE=00', until: '07:05', starts: '2027-02-01', ends: '2027-03-01T07:00', count: 4,
    })
    expect(triggerOf({ at: '2027-02-04 08:00' }).saved()).toEqual({ at: '2027-02-04T08:00' })
  })

  test('a once-a-year date does not recur; a weekly or monthly one does', () => {
    expect(triggerOf({ cron: '0 9 25 12 *' }).recurs()).toBe(false)
    expect(triggerOf({ cron: '0 9 * * 1' }).recurs()).toBe(true)
    expect(triggerOf({ repeat: 'FREQ=MONTHLY;BYDAY=2TU;BYHOUR=09;BYMINUTE=00' }).recurs()).toBe(true)
    expect(triggerOf({ repeat: 'nonsense' }).recurs()).toBe(false)
    expect(triggerOf({ at: '2027-02-04 08:00' }).recurs()).toBe(false)
  })

  test('the summary a list shows keeps its wording', () => {
    const s = describeTrigger({ cron: '0 9 * * 1-5', at: null, ran: null, missed: null, starts: '2027-02-01', count: 'x', paused: false, now: NOW, nextCount: 2 })
    expect(s).toMatchObject({ invalid: 'Run count must be at least 1.', human: 'at 09:00 on weekdays', next: [] })
  })
})

describe('a day the clock changes, in America/New_York', () => {
  test('a time that does not exist is skipped, and a window keeps its real length', async () => {
    const home = mkdtempSync('calendar-door-')
    const script = join(home, 'dst.ts')
    await Bun.write(script, `
      import { triggerOf } from ${JSON.stringify(join(ROOT, 'src/calendar/index.ts'))}
      const stamp = (d) => d.getMonth() + 1 + '-' + d.getDate() + ' ' + d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0')
      const cron = triggerOf({ cron: '30 2 * * *' })
      const spring = cron.between(new Date(2026, 2, 7), new Date(2026, 2, 11)).map(stamp)
      const fall = cron.between(new Date(2026, 10, 1, 0, 0), new Date(2026, 10, 2, 12, 0)).map(stamp)
      const early = triggerOf({ cron: '30 1 * * *' }).between(new Date(2026, 10, 1, 0, 0), new Date(2026, 10, 1, 12, 0)).map(stamp)
      const w = triggerOf({ until: '04:00' })
      const wend = w.window(new Date(2026, 2, 8, 1, 0))
      const gap = triggerOf({ until: '02:30' }).window(new Date(2026, 2, 8, 1, 30))
      const rule = triggerOf({ repeat: 'FREQ=WEEKLY;BYDAY=SU;BYHOUR=02;BYMINUTE=30', starts: '2026-03-01' }).between(new Date(2026, 2, 1), new Date(2026, 2, 22)).map(stamp)
      const due = triggerOf({ cron: '30 2 * * *' }).dueAt(new Date(2026, 2, 8, 3, 30))
      console.log(JSON.stringify({ spring, fall, early, wend: stamp(wend), wendMs: wend.getTime() - new Date(2026, 2, 8, 1, 0).getTime(), gap, rule, due }))
    `)
    const proc = Bun.spawn([process.execPath, script], { env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, TZ: 'America/New_York' }, stdout: 'pipe', stderr: 'pipe' })
    const out = await new Response(proc.stdout).text()
    const err = await new Response(proc.stderr).text()
    expect(await proc.exited, err).toBe(0)
    const got = JSON.parse(out) as Record<string, unknown>
    // 2:30 on March 8 does not exist: that day has no run. 1:30 on November 1 happens twice by the wall clock, and is listed once.
    expect(got.spring).toEqual(['3-7 2:30', '3-9 2:30', '3-10 2:30'])
    expect(got.rule).toEqual(['3-1 2:30', '3-15 2:30'])
    expect(got.gap).toBeNull()
    expect(got.due).toBe(false)
    expect(got.wend).toBe('3-8 4:00')
    expect(got.wendMs).toBe(2 * 60 * 60_000) // 1:00 to 4:00 across spring-forward is two real hours
    expect(got.fall).toEqual(['11-1 2:30', '11-2 2:30'])
    expect(got.early).toEqual(['11-1 1:30'])
  })
})
