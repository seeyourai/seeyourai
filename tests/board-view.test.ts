// The Board tab: where a dragged card lands, and what is drawn for an empty board and a full one.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { cardOpen, chipLabel, dropIndex, laneOf, parseLabels } from '../src/ui/board-view.ts'
import type { Board, BoardTask } from '../src/lib/bot/board-model.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
const { BoardView } = (await ui('components/BoardTab.tsx')) as { BoardView: (p: { bot: string; board: Board; act: () => Promise<boolean>; open?: string | null; onOpen?: (id: string | null, replace?: boolean) => void }) => ReactElement }

const task = (id: string, status: string, over: Partial<BoardTask> = {}): BoardTask =>
  ({ id, title: `Task ${id}`, status, assignee: [], labels: [], dependencies: [], created: '', updated: '', description: '', notes: '', comments: [], ...over })
const board = (tasks: BoardTask[], exists = true): Board => ({ exists, statuses: ['To Do', 'In Progress', 'Done'], defaultStatus: 'To Do', doneStatus: 'Done', tasks })
const draw = (b: Board) => renderToStaticMarkup(createElement(BoardView, { bot: 'helperbot', board: b, act: async () => true }))

describe('where a dragged card lands', () => {
  const lane = [{ id: 'A' }, { id: 'B' }, { id: 'C' }]
  test('before or after the card under the pointer', () => {
    expect(dropIndex(lane, 'X', 'B', false)).toBe(1)
    expect(dropIndex(lane, 'X', 'B', true)).toBe(2)
    expect(dropIndex(lane, 'X', 'C', true)).toBe(3)
  })
  test('the empty space at the end of a lane is the end', () => {
    expect(dropIndex(lane, 'X', null, false)).toBe(3)
    expect(dropIndex([], 'X', null, false)).toBe(0)
  })
  test("the card's own place is not counted", () => {
    expect(dropIndex(lane, 'A', 'B', true)).toBe(1) // among B, C: after B
    expect(dropIndex(lane, 'C', 'A', false)).toBe(0)
    expect(dropIndex(lane, 'A', 'A', true)).toBe(2) // over itself, unknown to the others: the end
  })
})

describe('small helpers', () => {
  test('labels', () => expect(parseLabels(' a, b ,, a,c ')).toEqual(['a', 'b', 'c']))
  test('chips say "you" for the person', () => {
    expect(chipLabel('@human', 'helperbot')).toBe('you')
    expect(chipLabel('@researchbot', 'helperbot')).toBe('researchbot')
  })
  test('a lane keeps the board order', () => {
    expect(laneOf(board([task('1', 'To Do'), task('2', 'Done'), task('3', 'To Do')]), 'To Do').map(t => t.id)).toEqual(['1', '3'])
  })
})

describe('the tab', () => {
  test('an empty board says so, and still shows its lanes to add to', () => {
    const html = draw(board([], false))
    expect(html).toContain('data-testid="board-empty"')
    expect(html).toContain('Nothing on helperbot&#x27;s board yet.')
    for (const lane of ['To Do', 'In Progress', 'Done']) expect(html).toContain(`data-lane="${lane}"`)
    expect(html.match(/Nothing here/g)).toHaveLength(3)
    expect(html).toContain('aria-label="Add a task to To Do"')
  })
  test('cards show the title, who it is for, labels and notes, in their lanes', () => {
    const html = draw(board([
      task('TASK-1', 'To Do', { title: 'Pick a colour', assignee: ['@human'], labels: ['home'] }),
      task('TASK-2', 'In Progress', { title: 'Read the docs', assignee: ['@helperbot'], comments: [{ author: '@human', created: '', body: 'hi' }] }),
      task('TASK-3', 'In Progress', { title: 'Ask the other bot', assignee: ['@researchbot'] }),
    ]))
    expect(html).not.toContain('board-empty')
    expect(html).toContain('<span class="bd-who human" title="Assigned to you">you</span>')
    expect(html).toContain('<span class="bd-who self" title="Assigned to helperbot">helperbot</span>')
    expect(html).toContain('<span class="bd-who other" title="Assigned to @researchbot">researchbot</span>')
    expect(html).toContain('<span class="bd-label">home</span>')
    expect(html).toContain('💬 1')
    const lane = (s: string) => html.split('<section').find(p => p.includes(`data-lane="${s}"`))!
    expect(lane('To Do')).toContain('Pick a colour')
    expect(lane('In Progress')).toContain('Read the docs')
    expect(lane('In Progress')).toContain('Ask the other bot')
    expect(lane('Done')).toContain('Nothing here')
    expect(html).toContain('draggable="true"')
  })
})

describe('priority on the page', () => {
  test('a card shows its priority chip, high marked; none shows nothing', () => {
    const html = draw(board([task('1', 'To Do', { priority: 'High' }), task('2', 'To Do', { priority: 'low' }), task('3', 'To Do')]))
    expect(html).toContain('class="bd-pri high"')
    expect(html).toContain('class="bd-pri low"')
    expect((html.match(/bd-pri /g) ?? []).length).toBe(2)
  })
})

describe('a card opened from the address', () => {
  const asked = 'Pick a paint colour for the hall.\nTwo samples are on the shelf.'
  const tasks = [
    task('back-100.2', 'To Do', { title: 'Choose the paint', assignee: ['@human'], description: asked }),
    task('back-100.3', 'To Do', { title: 'Order the paint', assignee: ['@helperbot'], description: 'Buy it once the colour is picked.' }),
  ]
  const drawOpen = (open: string | null) => renderToStaticMarkup(createElement(BoardView, { bot: 'helperbot', board: board(tasks), act: async () => true, open }))

  test('the address names a card: its sheet is open, over the board', () => {
    const html = drawOpen('back-100.2')
    expect(html).toContain('data-testid="board-sheet"')
    expect(html).toContain('aria-label="Choose the paint"')
    expect(html).toContain('data-testid="board"')
  })
  test('no card named: no sheet', () => expect(drawOpen(null)).not.toContain('board-sheet'))
  test('a card the board does not have: the board, no sheet, no crash', () => {
    const html = drawOpen('back-999')
    expect(html).toContain('data-testid="board-lanes"')
    expect(html).not.toContain('board-sheet')
    expect(cardOpen(board(tasks), 'back-999')).toEqual({ task: null, stale: true })
  })
  test('what a card is, and whether the address is stale', () => {
    expect(cardOpen(board(tasks), 'back-100.3')).toMatchObject({ task: { id: 'back-100.3' }, stale: false })
    expect(cardOpen(board(tasks), null)).toEqual({ task: null, stale: false })
    expect(cardOpen(board([]), 'back-100.2')).toEqual({ task: null, stale: true })
  })
  test('a task for you shows what is asked, as text, before the form fields', () => {
    const html = drawOpen('back-100.2')
    const ask = html.indexOf('data-testid="board-ask"')
    expect(ask).toBeGreaterThan(-1)
    expect(html.slice(ask, html.indexOf('</div></div>', ask))).toContain('Pick a paint colour for the hall.\nTwo samples are on the shelf.')
    expect(ask).toBeLessThan(html.indexOf('aria-label="Title"'))
    expect(ask).toBeLessThan(html.indexOf('id="bd-desc"'))
    expect(html).toContain('id="bd-desc"') // still editable
  })
  test("a task for the bot, or one with no description, has no such block", () => {
    expect(drawOpen('back-100.3')).not.toContain('board-ask')
    const bare = [task('t-1', 'To Do', { assignee: ['@human'], description: '  ' })]
    expect(renderToStaticMarkup(createElement(BoardView, { bot: 'helperbot', board: board(bare), act: async () => true, open: 't-1' }))).not.toContain('board-ask')
  })
})
