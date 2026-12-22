// The week and the day as drawn, with a dozen agents in the same hour: no slivers, names first, upkeep in one line, links that
// work. What goes where is tests/calendar-layout.test.ts. Rendered to markup, at the usual width of a laptop's page.

import { expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const ui = (f: string) => import(`../src/ui/${f}`) // a computed name: browser files, outside the test tsconfig's libs
const { TimeGrid } = (await ui('views/GridView.tsx')) as { TimeGrid: (p: Record<string, unknown>) => ReactElement }

const AGENTS = Array.from({ length: 12 }, (_, i) => `agent${i + 1}`)
const KEY = '2026-12-02'
const at = (h: number, m = 0) => new Date(2026, 11, 2, h, m).toISOString()
const day = (events: object[], key = KEY) => ({ key, label: 'Today', weekday: 'WED', day: 2, month: 'Dec', events })
const always = (bot: string, more: object = {}) => ({ bot, schedule: 'heartbeat', human: '', cron: '', perDay: 24, times: [], daysActive: [KEY], upkeep: true, ...more })
const draw = (events: object[], o: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(TimeGrid, { days: [day(events)], recurring: [], mode: 'week', onDay: () => {}, ...o }))

const busy = AGENTS.map((bot, i) => ({ bot, schedule: `errand-${i}`, iso: at(9, i) }))

test('twelve different runs in one hour: no block is narrower than half a day of the week', () => {
  const widths = [...draw(busy).matchAll(/--w:calc\(([\d.]+)%/g)].map(m => Number(m[1]))
  expect(widths.length).toBeGreaterThan(0)
  expect(Math.min(...widths)).toBeGreaterThanOrEqual(50)
})

test('what does not fit is counted, and the day shows all of it', () => {
  const week = draw(busy)
  expect(week).toContain('>+10</button>')
  expect(week).toContain('aria-label="10 more on Wed 2. Open the day"')
  const one = draw(busy, { mode: 'day' })
  for (const b of busy) expect(one).toContain(`>${b.schedule}<`)
  expect(one).not.toContain('cal-more')
})

test('a block opens its schedule and says its name, time and agent; several agents open a list', () => {
  const m = draw([{ bot: 'agent1', schedule: 'errand', iso: at(9) }])
  expect(m).toContain('href="/schedules/agent1/errand"')
  expect(m).toMatch(/aria-label="errand, [^"]*9[^"]*, agent1"/)
  const many = draw(AGENTS.slice(0, 8).map(bot => ({ bot, schedule: 'weekly-insight', iso: at(18, 5) })))
  expect(many).toContain('8 agents')
  expect(many).toContain('aria-haspopup="menu"')
  expect(many.match(/>weekly-insight</g)).toHaveLength(1)
})

test("an agent on another computer has no page here, so its block is not a link", () => {
  const m = draw([{ bot: 'agent1@demo-host', schedule: 'errand', iso: at(9) }])
  expect(m).toContain('errand')
  expect(m).not.toContain('href=')
})

test('upkeep is one line in the week and a switch in the day', () => {
  const recurring = AGENTS.map(b => always(b))
  const nightly = AGENTS.map(bot => ({ bot, schedule: 'built-in-dreaming', iso: at(3), upkeep: true }))
  const week = draw(nightly, { recurring })
  expect(week).toContain('Upkeep · 300 runs')
  expect(week).not.toContain('Nightly memory tidy-up')
  const o = { recurring, mode: 'day', onShowUpkeep: () => {} }
  const folded = draw(nightly, o)
  expect(folded).toContain('Show upkeep · 300 runs')
  expect(folded).not.toContain('Nightly memory tidy-up')
  const open = draw(nightly, { ...o, showUpkeep: true })
  expect(open).toContain('Nightly memory tidy-up')
  expect(open).toContain('Always on: heartbeat, 12 agents · 288 runs')
})

test('a failed run says so in the week, for a run in the hours and for one that runs all day', () => {
  const m = draw([{ bot: 'agent1', schedule: 'built-in-dreaming', iso: at(3), upkeep: true, problem: 'missed' }],
    { recurring: [always('agent2', { failed: [{ day: KEY, count: 3, last: at(5), outcome: 'error' }] })] })
  expect(m).toMatch(/aria-label="Nightly memory tidy-up, missed, /)
  expect(m).toContain('aria-label="heartbeat, 3 errors"')
  expect(m).toContain('Upkeep · 21 runs')
})

test('on a phone the week is its days one under the other: every run by name, none behind "+3"', () => {
  const events = [...busy, ...AGENTS.map(bot => ({ bot, schedule: 'built-in-dreaming', iso: at(3), upkeep: true }))]
  const m = draw(events, { firstWidth: 362, days: [day(events), day([], '2026-12-03')] })
  expect(m).toContain('data-layout="list"')
  for (const b of busy) expect(m).toContain(`>${b.schedule}<`)
  expect(m).not.toContain('cal-more')
  expect(m).toContain('Upkeep · 12 runs')
  expect(m).toContain('Nothing planned')
})
