// A bot on another computer, drawn: its Board, a card's page and its Schedules show what that
// computer sent, and nothing that would change it (no add, drag, Accept, Edit, tick, menu, note,
// message box or New schedule). The same components as a local bot's, with `readOnly`.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Board, BoardAction, BoardTask } from '../src/lib/core/board-model.ts'
import { assigneeKind } from '../src/lib/core/board-model.ts'
import { listRows } from '../src/ui/schedule-list.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
type BoardProps = { bot: string; board: Board; act: (a: BoardAction) => Promise<boolean>; now?: number; readOnly?: boolean }
type ViewProps = { bot: string; board: Pick<Board, 'statuses' | 'tasks'>; task: BoardTask; act: (a: BoardAction) => Promise<boolean>; leave: (a: BoardAction) => Promise<void>; readOnly?: boolean }
const { BoardView } = (await ui('components/BoardTab.tsx')) as { BoardView: (p: BoardProps) => ReactElement }
const { TaskView } = (await ui('components/TaskPage.tsx')) as { TaskView: (p: ViewProps) => ReactElement }
// The UI's own types live with the browser code (src/ui/api.ts), which this file's typecheck does not load.
type ScheduleRuns = Parameters<typeof listRows>[0] & { generatedAt: string; days: number; lastDay: Record<string, number> }
const agenda = (await ui('views/AgendaView.tsx')) as {
  RecurringCard: (p: { r: object }) => ReactElement
  Day: (p: { day: object; alwaysOn: object[] }) => ReactElement
  NotDone: (p: { items: object[] }) => ReactElement
  RunHistory: (p: { data: ScheduleRuns; rows: ReturnType<typeof listRows> }) => ReactElement
}

const REMOTE = 'helperbot@demo-mac'
const NOW = new Date(2026, 0, 2, 10, 0).getTime()
const STATUSES = ['To Do', 'In Progress', 'Done']
const task = (id: string, status: string, over: Partial<BoardTask> = {}): BoardTask =>
  ({ id, title: `Task ${id}`, status, assignee: [], labels: [], dependencies: [], created: '2026-01-01', updated: '2026-01-02', description: '', notes: '', comments: [], ...over })
const BOARD: Board = {
  exists: true, statuses: STATUSES, defaultStatus: 'To Do', doneStatus: 'Done',
  tasks: [task('TASK-1', 'To Do', { title: 'Water the plants', assignee: ['@helperbot'] }), task('TASK-2', 'In Progress', { title: 'Sort the photos', assignee: ['@human'] }), task('TASK-3', 'Done')],
  ideas: [task('IDEA-1', 'To Do', { title: 'A greenhouse' })],
}
const never = async () => { throw new Error('a read-only page must not try to change anything') }
const ctrl = (html: string) => ({
  add: /Add a task to|Note an idea/.test(html),
  drag: html.includes('draggable="true"'),
  accept: />Accept</.test(html),
})

describe('the Board tab of a bot on another computer', () => {
  const draw = (readOnly: boolean, b = BOARD) => renderToStaticMarkup(createElement(BoardView, { bot: REMOTE, board: b, act: never, now: NOW, readOnly }))

  test('shows its lanes, cards and ideas', () => {
    const html = draw(true)
    for (const words of ['Water the plants', 'Sort the photos', 'A greenhouse', 'TASK-3']) expect(html).toContain(words)
  })
  test('and no way to add, drag or accept; a local board has all three', () => {
    expect(ctrl(draw(true))).toEqual({ add: false, drag: false, accept: false })
    expect(ctrl(draw(false))).toEqual({ add: true, drag: true, accept: true })
  })
  test('an empty board does not invite adding a task', () => {
    const empty = draw(true, { ...BOARD, tasks: [], ideas: [] })
    expect(empty).not.toContain('You can add a task too')
  })
  test('its own name, without the computer, is still "this bot" on a card', () => {
    expect(assigneeKind('@helperbot', REMOTE)).toBe('self')
    expect(assigneeKind('@buildbot', REMOTE)).toBe('other')
    expect(assigneeKind('@human', REMOTE)).toBe('human')
  })
})

describe("a card's page for a bot on another computer", () => {
  const card = task('TASK-1', 'To Do', {
    title: 'Water the plants', assignee: ['@helperbot'], labels: ['home'], priority: 'high', description: 'Every **morning**.',
    acceptance: [{ n: 1, text: 'Pots checked', checked: true }, { n: 2, text: 'Tray emptied', checked: false }],
    links: [{ url: 'https://example.com/plants', label: 'Plant guide' }],
  })
  const draw = (readOnly: boolean) =>
    renderToStaticMarkup(createElement(TaskView, { bot: REMOTE, board: { statuses: STATUSES, tasks: [card, task('TASK-9', 'To Do')] }, task: card, act: never, leave: never, readOnly }))

  test('shows everything on the card', () => {
    const html = draw(true)
    for (const words of ['Water the plants', 'TASK-1', '<strong>morning</strong>', 'Pots checked', 'Tray emptied', 'Plant guide', 'home', '1 of 2 done']) expect(html).toContain(words)
  })
  test('and nothing that changes it', () => {
    const ro = draw(true)
    const local = draw(false)
    const has = (h: string) => ({
      rename: h.includes('Tap to rename'),
      edit: />Edit</.test(h),
      menu: h.includes('aria-haspopup'),
      queue: />To top</.test(h),
      ticks: (h.match(/type="checkbox"/g) ?? []).length === (h.match(/type="checkbox"[^>]*disabled/g) ?? []).length,
      reach: h.includes('data-testid="task-reach"'),
      toggles: h.includes('aria-expanded'),
    })
    expect(has(ro)).toEqual({ rename: false, edit: false, menu: false, queue: false, ticks: true, reach: false, toggles: false })
    expect(has(local)).toEqual({ rename: true, edit: true, menu: true, queue: true, ticks: false, reach: true, toggles: true })
  })
})

describe('the Schedules tab of a bot on another computer', () => {
  const rec = { bot: REMOTE, schedule: 'plant-check', cron: '0 8 * * *', human: 'daily 08:00', next: null, perDay: 1, sampleDay: 'fri', sampleIsToday: true, firstAt: '08:00', lastAt: '08:00', intervalMin: null, times: ['08:00'], daysActive: ['fri'] }
  const day = { key: 'fri', label: 'Today', weekday: 'Fri', day: 2, month: 'Jan', events: [{ iso: '2026-01-02T08:00:00Z', bot: REMOTE, schedule: 'morning-brief', cron: '0 8 * * *', human: 'daily 08:00', body: '' }] }
  const counts = { ran: 6, running: 0, noReply: 1, error: 0, missed: 0 }
  const runs: ScheduleRuns = {
    generatedAt: '2026-01-02T08:30:00Z', days: 7, lastDay: counts,
    bots: [{ bot: REMOTE, running: true, schedules: [{ name: 'morning-brief', cron: '0 8 * * *', human: 'daily 08:00', last: { outcome: 'ran', at: '2026-01-02T08:00:04Z' }, counts, lastDay: counts, recent: [] }] }],
  } as unknown as ScheduleRuns
  const parts = (bot: string) => {
    const r = { ...rec, bot }
    const d = { ...day, events: day.events.map(e => ({ ...e, bot })) }
    const data = { ...runs, bots: runs.bots.map(b => ({ ...b, bot })) } as ScheduleRuns
    return [
      renderToStaticMarkup(createElement(agenda.RecurringCard, { r })),
      renderToStaticMarkup(createElement(agenda.Day, { day: d, alwaysOn: [] })),
      renderToStaticMarkup(createElement(agenda.NotDone, { items: [{ bot, schedule: 'plant-check', at: '2026-01-02T07:00:00Z', text: 'no reply' }] })),
      renderToStaticMarkup(createElement(agenda.RunHistory, { data, rows: listRows(data) })),
    ].join('')
  }
  test('shows its routines and whether they ran, as rows that do not open a page here', () => {
    const html = parts(REMOTE)
    for (const words of ['plant-check', 'morning-brief', '0 8 * * *', 'no reply', '6 of 7 ran']) expect(html).toContain(words)
    expect(html).not.toContain('href=')
    expect(html).not.toContain('class="go ')
    expect(html).not.toContain('row-link')
  })
  test('a local bot\'s rows are links, as before', () => {
    const html = parts('helperbot')
    expect((html.match(/href="\/schedules\//g) ?? []).length).toBeGreaterThanOrEqual(4)
  })
})
