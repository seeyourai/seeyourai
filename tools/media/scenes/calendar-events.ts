// Day, week, and month for helperbot's calendar events (stages/calendar-events.ts), and a week and a day of twelve agents
// (stages/calendar-crowded.ts).
// Phone shots are 390 wide and must not scroll sideways.

import { pair, shot, text, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…|Reading the calendar/.test(document.body.innerText)`
const fits = `document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1`
const named = (n: string) => `!!document.querySelector(${JSON.stringify(`[title*="${n}"]`)})`
const weekReady = `${drawn} && !!document.querySelector('[data-testid=cal-week]') && ${text('Nov 29')} && ${named('desk-hours')} && ${named('club-meeting')} && ${named('bin-rotation')}`
const dayReady = `${drawn} && !!document.querySelector('[data-testid=cal-day]') && ${text('December 2, 2026')} && ${named('desk-hours')} && ${named('club-meeting')}`
const crowdedWeek = `${drawn} && !!document.querySelector('[data-testid=cal-week]') && ${named('weekly-insight')} && ${named('morning-brief')} && ${text('Upkeep ·')}`
const crowdedDay = `${drawn} && !!document.querySelector('[data-testid=cal-day]') && ${named('morning-brief')} && ${text('Show upkeep ·')}`
const monthReady = `${drawn} && ${text('December 2026')} && !!document.querySelector('[data-testid=cal-dot]')`
const listReady = `${drawn} && ${text('desk-hours')} && ${text('5:00 PM')}`

export const scenes: Scene[] = [
  ...pair('calendar-week', 'The week: a 9-to-5 block, a monthly meeting, and an every-two-weeks run', 'calendar-events', {
    motion: 'reduce', path: '/schedules?view=week&date=2026-12-02', ready: weekReady, final: fits,
  }),
  shot('calendar-week-other-zone-phone', "The week seen from a phone in another time zone: every run is at the computer's hour, and one quiet line says so", 'calendar-events', {
    motion: 'reduce', path: '/schedules?view=week&date=2026-12-02', size: [390, 1100], timezone: 'Asia/Tokyo', ready: `${weekReady} && ${text('You are 9 hours ahead')}`, final: fits,
  }),
  shot('calendar-day-phone', 'Tapping Wednesday opens that day (phone)', 'calendar-events', {
    motion: 'reduce', path: '/schedules?view=week&date=2026-12-02', size: [390, 844],
    ready: weekReady,
    act: `document.querySelector('[data-day="2026-12-02"]').click()`,
    then: dayReady,
    final: fits,
  }),
  shot('calendar-day-desktop', 'One day: the 9-to-5 block and the meeting (desktop)', 'calendar-events', {
    motion: 'reduce', path: '/schedules?view=day&date=2026-12-02', size: [1280, 800], ready: dayReady,
  }),
  shot('calendar-crowded-week-desktop', 'A week of twelve agents: upkeep is one line a day, the same run of several agents is one block, and each name can be read', 'calendar-crowded', {
    motion: 'reduce', path: '/schedules?view=week&date=2026-12-02', size: [1280, 960], ready: crowdedWeek, final: fits,
  }),
  shot('calendar-crowded-week-phone', 'The same week on a phone: the days one under the other', 'calendar-crowded', {
    motion: 'reduce', path: '/schedules?view=week&date=2026-12-02', size: [390, 844], ready: crowdedWeek, final: fits, fullPage: true,
  }),
  ...pair('calendar-crowded-day', 'One day of twelve agents: every run by its full name, upkeep behind a switch', 'calendar-crowded', {
    motion: 'reduce', path: '/schedules?view=day&date=2026-12-02', ready: crowdedDay, final: fits, fullPage: true,
  }),
  ...pair('calendar-month', 'The month: a dot on each day that has a run', 'calendar-events', {
    motion: 'reduce', path: '/schedules?view=month&date=2026-12-02', ready: monthReady, final: fits,
  }),
  ...pair('calendar-list', 'The list: a window shown as a start and an end', 'calendar-events', {
    motion: 'reduce', path: '/schedules?view=list&date=2026-12-02', ready: listReady, final: fits,
  }),
]
