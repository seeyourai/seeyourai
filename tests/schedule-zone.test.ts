// One clock for schedule times: the computer's zone, said only when the viewer's differs. Fixed clock and fixed
// zones throughout; nothing here reads the machine's own zone.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { clockIn, clockRangeIn, offsetMinutes, repeatLine, runWhenIn, wallDate, whenIn, zoneCity, zoneNote } from '../src/ui/schedule-zone.ts'
import { listRows } from '../src/ui/schedule-list.ts'
import { remoteCalendar, remoteScheduleRuns } from '../src/computers/reads.ts'

// Loaded by a computed path: the view is checked by tsconfig.ui.json, not by this DOM-free program.
const view = (f: string) => import(`../src/ui/views/${f}`)
const { TimeGrid } = (await view('GridView.tsx')) as { TimeGrid: (p: Record<string, unknown>) => ReactElement }

const NY = 'America/New_York'
const LONDON = 'Europe/London'
const DEC = Date.UTC(2026, 11, 18, 15, 0) // 10:00 in New York, 15:00 in London
const HUMAN = 'Every day at 09:00'

describe('zoneNote', () => {
  test('same zone: no note', () => expect(zoneNote(NY, NY, DEC)).toBeNull())
  test('different names, same offset right now: no note', () => expect(zoneNote('Europe/London', 'Africa/Abidjan', DEC)).toBeNull())
  test('viewer ahead of the computer', () => expect(zoneNote(NY, LONDON, DEC)).toBe("Times are in New York time, the computer's clock. You are 5 hours ahead."))
  test('viewer behind the computer', () => expect(zoneNote(LONDON, NY, DEC)).toBe("Times are in London time, the computer's clock. You are 5 hours behind."))
  test('one hour is singular', () => expect(zoneNote(LONDON, 'Europe/Paris', DEC)).toBe("Times are in London time, the computer's clock. You are 1 hour ahead."))
  test('a half-hour zone', () => expect(zoneNote('Asia/Kolkata', NY, DEC)).toBe("Times are in Kolkata time, the computer's clock. You are 10 hours 30 minutes behind."))
  test('a city with an underscore', () => expect(zoneCity('America/Los_Angeles')).toBe('Los Angeles'))
  test('the offset is the one in force on that date (daylight saving)', () => {
    const before = Date.UTC(2026, 2, 7, 12, 0) // US clocks change on 8 March 2026; London's on 29 March
    const after = Date.UTC(2026, 2, 9, 12, 0)
    expect(zoneNote(NY, LONDON, before)).toContain('5 hours ahead')
    expect(zoneNote(NY, LONDON, after)).toContain('4 hours ahead')
  })
  test('no zone from the computer (an older one), or one Intl does not know: no note, nothing guessed', () => {
    expect(zoneNote(undefined, LONDON, DEC)).toBeNull()
    expect(zoneNote(null, LONDON, DEC)).toBeNull()
    expect(zoneNote('Mars/Base', LONDON, DEC)).toBeNull()
  })
  test('offsetMinutes', () => {
    expect(offsetMinutes(NY, DEC)).toBe(-300)
    expect(offsetMinutes('Asia/Kolkata', DEC)).toBe(330)
  })
})

describe("times are the computer's", () => {
  test('a run before and after the clocks change reads the clock of that day', () => {
    // 9:00 in New York: 14:00 UTC before 8 March 2026, 13:00 UTC after.
    expect(clockIn('2026-03-06T14:00:00Z', NY)).toMatch(/^0?9:00/)
    expect(clockIn('2026-03-09T13:00:00Z', NY)).toMatch(/^0?9:00/)
    expect(whenIn('2026-03-09T13:00:00Z', NY)).toMatch(/Mon.*Mar.*9.*0?9:00/)
  })
  test('the same moment reads differently in two zones, so the zone is what decides', () => {
    expect(clockIn('2026-12-18T09:00:00Z', NY)).not.toBe(clockIn('2026-12-18T09:00:00Z', 'Asia/Kolkata'))
    expect(clockIn('2026-12-18T09:00:00Z', 'Asia/Kolkata')).toMatch(/^0?2:30/)
  })
  test('a range and a run time use the same zone', () => {
    expect(clockRangeIn('2026-12-18T14:00:00Z', '2026-12-18T15:30:00Z', NY)).toMatch(/^0?9:00.*–.*0?10:30/)
    expect(runWhenIn('2026-12-18T14:00:00Z', NY)).toMatch(/^Fri.*0?9:00/)
  })
  test("no zone: the viewer's own clock, exactly as before", () => {
    const iso = '2026-12-18T14:00:00Z'
    expect(clockIn(iso, undefined)).toBe(new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))
    expect(clockIn(iso, 'Mars/Base')).toBe(clockIn(iso, undefined))
  })
})

describe('repeatLine', () => {
  test('a bare 24-hour time becomes the 12-hour style', () => {
    expect(repeatLine('Every day at 09:00', true)).toBe('Every day at 9:00 AM')
    expect(repeatLine('Every weekday at 17:30', true)).toBe('Every weekday at 5:30 PM')
    expect(repeatLine('at 00:05, daily', true)).toBe('at 12:05 AM, daily')
    expect(repeatLine('at 12:00, daily', true)).toBe('at 12:00 PM, daily')
  })
  test('24-hour style, a time already in AM/PM, and text that is not a clock are left alone', () => {
    expect(repeatLine('Every day at 09:00', false)).toBe('Every day at 09:00')
    expect(repeatLine('once, Thu Dec 10 8:00 AM', true)).toBe('once, Thu Dec 10 8:00 AM')
    expect(repeatLine('once, Thu Dec 10 10:00 AM', true)).toBe('once, Thu Dec 10 10:00 AM')
    expect(repeatLine('Every hour at :05', true)).toBe('Every hour at :05')
  })
})

describe('the list and the schedule page agree', () => {
  const tally = { ran: 0, running: 0, noReply: 0, error: 0, missed: 0 }
  const runs = { lastDay: tally, bots: [{ bot: 'helperbot', schedules: [{ name: 'review', last: null, lastDay: tally, human: HUMAN }] }] }
  test('the same repeat line in either style, and its clock is the next run\'s clock', () => {
    const row = listRows(runs)[0]!
    for (const hour12 of [true, false]) expect(repeatLine(row.human!, hour12)).toBe(repeatLine(HUMAN, hour12))
    // 9:00 every day in New York: the repeat line says 9, and so does the next run, wherever the viewer is.
    expect(repeatLine(row.human!, true)).toBe('Every day at 9:00 AM')
    expect(clockIn('2026-12-19T14:00:00Z', NY)).toMatch(/^0?9:00/)
  })
})

describe("a schedule of another computer keeps that computer's zone", () => {
  test('runs and calendar carry the zone through; an older computer sends none', () => {
    const runs = { generatedAt: '2026-12-18T15:00:00Z', zone: 'Asia/Tokyo', days: 7, bots: [{ bot: 'helperbot', running: true, schedules: [{ name: 'review', human: HUMAN, cron: '0 9 * * *' }] }] }
    expect(remoteScheduleRuns(runs, 'helperbot', 'helperbot@demo-host').zone).toBe('Asia/Tokyo')
    const { zone: _z, ...old } = runs
    expect('zone' in remoteScheduleRuns(old, 'helperbot', 'helperbot@demo-host')).toBe(false)
    expect(remoteCalendar({ days: [], recurring: [], zone: 'Asia/Tokyo' }, 'helperbot', 'helperbot@demo-host').zone).toBe('Asia/Tokyo')
    expect('zone' in remoteCalendar({ days: [], recurring: [] }, 'helperbot', 'helperbot@demo-host')).toBe(false)
  })
})

describe('the day and week grids', () => {
  // 10:00 on 18 December in the zones furthest ahead and behind: at least one is far from any machine running this.
  const TEN = { 'Pacific/Kiritimati': '2026-12-17T20:00:00Z', 'Pacific/Pago_Pago': '2026-12-18T21:00:00Z' }
  const grid = (iso: string, zone: string, endIso?: string, schedule = 'review') => renderToStaticMarkup(createElement(TimeGrid, {
    days: [{ key: '2026-12-18', label: 'Friday', weekday: 'Fri', day: 18, events: [{ bot: 'helperbot', schedule, iso, endIso }] }],
    recurring: [], mode: 'day', onDay: () => {}, zone,
  }))
  const hourTop = (m: string, hour: string) => Number(new RegExp(`--t:([\\d.]+)px">${hour}<`).exec(m)![1])
  const topOf = (m: string, name: string) => Number(new RegExp(`title="${name} [^>]*--t:([\\d.]+)px`).exec(m)![1])
  const heightOf = (m: string, name: string) => Number(new RegExp(`title="${name} [^>]*--h:([\\d.]+)px`).exec(m)![1])
  test("a 10:00 run is in the 10:00 row of its own day, wherever the viewer is", () => {
    for (const [zone, iso] of Object.entries(TEN)) {
      const m = grid(iso, zone)
      expect(m).toContain('review')
      expect(topOf(m, 'review')).toBe(hourTop(m, '10a'))
    }
  })
  test('the built-in nightly pass goes by its name in words', () => {
    const m = grid(TEN['Pacific/Kiritimati'], 'Pacific/Kiritimati', undefined, 'built-in-dreaming')
    expect(m).toContain('Nightly memory tidy-up')
    expect(m).not.toContain('>built-in-dreaming')
    expect(m).not.toMatch(/(?:label|title)="built-in-dreaming/)
  })
  test('a window keeps its length', () => {
    const m = grid(TEN['Pacific/Kiritimati'], 'Pacific/Kiritimati', '2026-12-17T22:00:00Z')
    expect(topOf(m, 'review')).toBe(hourTop(m, '10a'))
    expect(topOf(m, 'review') + heightOf(m, 'review') + 2).toBe(hourTop(m, '12p')) // 2 px of space under a block
  })
  test('no zone (an older computer): the moment itself', () => {
    expect(wallDate('2026-12-18T09:00:00Z', undefined).getTime()).toBe(Date.parse('2026-12-18T09:00:00Z'))
  })
})
