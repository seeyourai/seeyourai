// The calendar's address: Day, Week, Month, List, and the date each one looks at.
// Pure. Week is the view when the query is empty, and a week starts on Sunday.

import { describe, expect, test } from 'bun:test'
import { parseScheduleQuery, scheduleAddress, shiftDate, viewRange, viewTitle, weekStart } from '../src/ui/schedule-address.ts'

const NOW = new Date(2026, 11, 2, 14, 53) // Wed Dec 2, 2026

describe('schedule address', () => {
  test('an empty query is this week, and a bad view or date falls back', () => {
    expect(parseScheduleQuery('', NOW)).toEqual({ view: 'week', date: '2026-12-02' })
    expect(parseScheduleQuery('view=nope&date=bogus', NOW)).toEqual({ view: 'week', date: '2026-12-02' })
    expect(parseScheduleQuery('?view=day&date=2026-12-25', NOW)).toEqual({ view: 'day', date: '2026-12-25' })
    expect(parseScheduleQuery('view=month&date=2026-12-02', NOW)).toEqual({ view: 'month', date: '2026-12-02' })
    expect(parseScheduleQuery('view=list&date=2026-12-02', NOW)).toEqual({ view: 'list', date: '2026-12-02' })
  })

  test('each view has its own address, and a query already on the path is kept', () => {
    expect(scheduleAddress('/schedules', 'day', '2026-12-02')).toBe('/schedules?view=day&date=2026-12-02')
    expect(scheduleAddress('/bot/helperbot/schedules?x=1', 'week', '2026-12-02')).toBe('/bot/helperbot/schedules?x=1&view=week&date=2026-12-02')
  })

  test('the week starts on Sunday, and each view asks for its own range', () => {
    expect(weekStart('2026-12-02')).toBe('2026-11-29')
    expect(viewRange('week', '2026-12-02')).toEqual({ from: '2026-11-29', days: 7 })
    expect(viewRange('day', '2026-12-02')).toEqual({ from: '2026-12-02', days: 1 })
    expect(viewRange('month', '2026-12-02')).toEqual({ from: '2026-12-01', days: 31 })
    expect(viewRange('month', '2026-02-10')).toEqual({ from: '2026-02-01', days: 28 })
  })

  test('titles match the view, including a week that crosses a month or a year', () => {
    expect(viewTitle('month', '2026-12-02')).toBe('December 2026')
    expect(viewTitle('day', '2026-12-02')).toBe('December 2, 2026')
    expect(viewTitle('week', '2026-12-02')).toBe('Nov 29 – Dec 5, 2026')
    expect(viewTitle('week', '2026-12-08')).toBe('Dec 6 – 12, 2026')
    expect(viewTitle('week', '2027-01-01')).toBe('Dec 27, 2026 – Jan 2, 2027')
    expect(viewTitle('list', '2026-12-02')).toBe('Dec 2 – 8, 2026')
  })

  test('previous and next move a day, a week, or a month, and a short month clamps the day', () => {
    expect(shiftDate('day', '2026-12-02', 1)).toBe('2026-12-03')
    expect(shiftDate('day', '2026-12-02', -1)).toBe('2026-12-01')
    expect(shiftDate('week', '2026-12-02', 1)).toBe('2026-12-09')
    expect(shiftDate('list', '2026-12-02', -1)).toBe('2026-11-25')
    expect(shiftDate('month', '2026-01-31', 1)).toBe('2026-02-28')
    expect(shiftDate('month', '2026-03-31', -1)).toBe('2026-02-28')
  })
})
