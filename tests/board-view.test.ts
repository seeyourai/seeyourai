// The Board tab: where a dragged card lands, and what is drawn for an empty board and a full one.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { cardOpen, chipLabel, dropIndex, laneCards, laneOf, moveFor, parseLabels } from '../src/ui/board-view.ts'
import type { SortMode } from '../src/ui/board-sort.ts'
import type { Board, BoardTask } from '../src/lib/bot/board-model.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
const { BoardView } = (await ui('components/BoardTab.tsx')) as { BoardView: (p: { bot: string; board: Board; act: () => Promise<boolean>; open?: string | null; onOpen?: (id: string | null, replace?: boolean) => void; sort?: SortMode; now?: number }) => ReactElement }

const task = (id: string, status: string, over: Partial<BoardTask> = {}): BoardTask =>
  ({ id, title: `Task ${id}`, status, assignee: [], labels: [], dependencies: [], created: '', updated: '', description: '', notes: '', comments: [], ...over })
const board = (tasks: BoardTask[], exists = true): Board => ({ exists, statuses: ['To Do', 'In Progress', 'Done'], defaultStatus: 'To Do', doneStatus: 'Done', tasks })
const NOW = new Date(2026, 11, 5, 22, 0).getTime()
const draw = (b: Board, sort?: SortMode) => renderToStaticMarkup(createElement(BoardView, { bot: 'helperbot', board: b, act: async () => true, sort, now: NOW }))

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

describe('ideas and the words for the lanes', () => {
  const idea = (id: string, title: string) => task(id, 'Draft', { title, description: `About ${title}` })
  const withIdeas = (ideas: BoardTask[], tasks: BoardTask[] = []): Board => ({ ...board(tasks), ideas })
  test('Ideas sit above the lanes, each with an Accept button for that idea', () => {
    const html = draw(withIdeas([idea('DRAFT-1', 'Try a rain sensor'), idea('DRAFT-2', 'Keep a seed catalogue')]))
    const ideas = html.split('<section').find(p => p.includes('data-testid="board-ideas"'))!
    expect(ideas).toContain('Try a rain sensor')
    expect(ideas).toContain('About Keep a seed catalogue')
    expect(ideas).toContain('aria-label="Accept Try a rain sensor"')
    expect(ideas.match(/>Accept</g)).toHaveLength(2)
    expect(html.indexOf('data-testid="board-ideas"')).toBeLessThan(html.indexOf('data-testid="board-lanes"'))
    expect(ideas).toContain('aria-label="Note an idea"')
  })
  test('more than three are cut, with a way to see all', () => {
    const html = draw(withIdeas(['1', '2', '3', '4', '5'].map(n => idea(`DRAFT-${n}`, `Idea ${n}`))))
    expect(html.match(/data-idea="/g)).toHaveLength(3)
    expect(html).toContain('Show all 5')
  })
  test('no ideas (or a daemon that does not send them) is one quiet line', () => {
    for (const b of [withIdeas([]), board([])]) {
      const html = draw(b)
      expect(html).toContain('Nothing noted yet')
      expect(html).not.toContain('data-idea=')
    }
  })
  test('the default lanes read Queue, Now, Done; their files and data-lane keep the status', () => {
    const html = draw(board([task('task-1', 'To Do')]))
    for (const [status, word] of [['To Do', 'Queue'], ['In Progress', 'Now'], ['Done', 'Done']]) {
      const lane = html.split('<section').find(p => p.includes(`data-lane="${status}"`))!
      expect(lane).toContain(`<b>${word}</b>`)
    }
  })
  test('a board with its own statuses shows its own names', () => {
    const b: Board = { ...board([task('task-1', 'Backlog')]), statuses: ['Backlog', 'Doing', 'Done'], defaultStatus: 'Backlog' }
    const html = draw(b)
    expect(html).toContain('<b>Backlog</b>')
    expect(html).toContain('<b>Doing</b>')
    expect(html.split('<section').filter(p => p.includes('data-lane=')).map(p => /<b>([^<]*)<\/b>/.exec(p)![1])).toEqual(['Backlog', 'Doing', 'Done'])
  })
  test('a queued task\'s sheet can send it back to ideas; a task in progress or done cannot', () => {
    const open = (status: string) => renderToStaticMarkup(createElement(BoardView, { bot: 'helperbot', board: board([task('task-1', status)]), act: async () => true, open: 'task-1', now: NOW }))
    expect(open('To Do')).toContain('Send back to ideas')
    expect(open('In Progress')).not.toContain('Send back to ideas')
    expect(open('Done')).not.toContain('Send back to ideas')
  })
  test('the sheet\'s status choices use the same words', () => {
    const html = renderToStaticMarkup(createElement(BoardView, { bot: 'helperbot', board: board([task('task-1', 'To Do')]), act: async () => true, open: 'task-1', now: NOW }))
    expect(html).toContain('<option value="To Do" selected="">Queue</option>')
    expect(html).toContain('<option value="In Progress">Now</option>')
  })
})

describe('the tab', () => {
  test('an empty board says so, and still shows its lanes to add to', () => {
    const html = draw(board([], false))
    expect(html).toContain('data-testid="board-empty"')
    expect(html).toContain('Nothing on helperbot&#x27;s board yet.')
    for (const lane of ['To Do', 'In Progress', 'Done']) expect(html).toContain(`data-lane="${lane}"`)
    expect(html.match(/Nothing here/g)).toHaveLength(3)
    expect(html).toContain('aria-label="Add a task to Queue"')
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

describe('the order of a lane on the page', () => {
  // The low card has the smallest ordinal: Manual shows it first, every other sort does not.
  const tasks = [
    task('task-1', 'To Do', { title: 'Tidy the shelf', priority: 'low', ordinal: 1000, updated: '2026-12-04 10:00' }),
    task('task-2', 'To Do', { title: 'Book the boiler check', priority: 'high', ordinal: 2000, updated: '2026-12-01 10:00' }),
    task('task-3', 'To Do', { title: 'Choose the paint', priority: 'low', assignee: ['@human'], ordinal: 3000, updated: '2026-11-20 10:00' }),
    task('task-4', 'To Do', { title: 'Another medium job', priority: 'medium', ordinal: 4000, updated: '2026-12-05 09:00' }),
  ]
  const order = (html: string) => [...html.matchAll(/data-task="(task-\d)"/g)].map(m => m[1])

  test('Priority puts the card for you and the high one above a low one with a smaller position', () => {
    expect(order(draw(board(tasks), 'priority'))).toEqual(['task-3', 'task-2', 'task-4', 'task-1'])
  })
  test('by default it is the Queue: the positions, as the work will be done', () => {
    expect(order(draw(board(tasks)))).toEqual(['task-1', 'task-2', 'task-3', 'task-4'])
    expect(order(draw(board(tasks), 'queue'))).toEqual(['task-1', 'task-2', 'task-3', 'task-4'])
  })
  test('the Queue does not lean on the order the cards were sent in; the same position goes by priority', () => {
    expect(order(draw(board([...tasks].reverse())))).toEqual(['task-1', 'task-2', 'task-3', 'task-4'])
    const tied = [task('task-1', 'To Do', { ordinal: 1000 }), task('task-2', 'To Do', { ordinal: 1000, priority: 'high' }), task('task-3', 'To Do')]
    expect(order(draw(board(tied)))).toEqual(['task-2', 'task-1', 'task-3'])
  })
  test('Newest, Oldest and Title', () => {
    expect(order(draw(board(tasks), 'newest'))).toEqual(['task-4', 'task-1', 'task-2', 'task-3'])
    expect(order(draw(board(tasks), 'title'))).toEqual(['task-4', 'task-2', 'task-3', 'task-1'])
    expect(laneCards(board(tasks), 'To Do', 'oldest').map(t => t.id)).toEqual(['task-3', 'task-2', 'task-1', 'task-4'])
  })
  test('each lane is ordered on its own', () => {
    const html = draw(board([task('task-5', 'In Progress', { priority: 'low' }), task('task-6', 'In Progress', { priority: 'high' }), ...tasks]))
    const lane = html.split('<section').find(p => p.includes('data-lane="In Progress"'))!
    expect(order(lane)).toEqual(['task-6', 'task-5'])
  })

  test('the sort control says what it is and what is chosen, and lists the five', () => {
    const html = draw(board(tasks))
    expect(html).toContain('data-testid="board-sort"')
    expect(html).toContain('<span class="bd-sort-k">Sort:</span><b>Queue</b>')
    expect(html).toContain('aria-label="Sort cards"')
    for (const label of ['Queue', 'Priority', 'Newest', 'Oldest first', 'Title (A to Z)']) expect(html).toContain(`>${label}</option>`)
    expect(html).not.toContain('Manual')
    expect(html).toContain('<option value="queue" selected="">Queue</option>')
    expect(draw(board(tasks), 'priority')).toContain('<span class="bd-sort-k">Sort:</span><b>Priority</b>')
  })
})

describe('where a drop lands, by sort', () => {
  test('Queue: anywhere, with its place in the lane', () => {
    expect(moveFor('queue', 't', 'To Do', 'To Do', 2)).toEqual({ action: 'move', id: 't', status: 'To Do', index: 2 })
    expect(moveFor('queue', 't', 'To Do', 'In Progress', 0)).toEqual({ action: 'move', id: 't', status: 'In Progress', index: 0 })
  })
  test('Queue, into the Done lane (which is by date): to its end, and nothing inside it', () => {
    expect(moveFor('queue', 't', 'To Do', 'Done', 0, true)).toEqual({ action: 'move', id: 't', status: 'Done' })
    expect(moveFor('queue', 't', 'Done', 'Done', 3, true)).toBeNull()
  })
  test('any other sort: to another lane still works, with no place in it', () => {
    for (const mode of ['priority', 'newest', 'oldest', 'title'] as SortMode[]) expect(moveFor(mode, 't', 'To Do', 'Done', 3)).toEqual({ action: 'move', id: 't', status: 'Done' })
  })
  test('any other sort: a drop inside the same lane is nothing', () => {
    for (const mode of ['priority', 'newest', 'oldest', 'title'] as SortMode[]) expect(moveFor(mode, 't', 'To Do', 'To Do', 1)).toBeNull()
  })
})

describe('dates on a card and its sheet', () => {
  const dated = [task('task-1', 'To Do', { title: 'Dated', created: '2026-12-03 09:00', updated: '2026-12-05 20:00' }), task('task-2', 'To Do', { title: 'Undated' })]
  test('a card has its one quiet line; one with no dates has none', () => {
    const html = draw(board(dated))
    expect(html).toContain('updated 2h ago')
    expect(html).toContain('created Dec 3')
    expect(html.match(/data-testid="card-dates"/g)).toHaveLength(1)
  })
  test('the date the order follows is marked', () => {
    expect(draw(board(dated), 'newest')).toContain('<span class="by">updated 2h ago</span>')
    expect(draw(board(dated), 'oldest')).toContain('<span class="by">created Dec 3</span>')
    expect(draw(board(dated), 'oldest')).not.toContain('<span class="by">updated')
  })
  test('the sheet has both in full, and none when there is none', () => {
    const open = (id: string) => renderToStaticMarkup(createElement(BoardView, { bot: 'helperbot', board: board(dated), act: async () => true, open: id, now: NOW }))
    expect(open('task-1')).toContain('<span>Created Dec 3, 2026, 09:00</span><span>Last updated Dec 5, 2026, 20:00</span>')
    expect(open('task-2')).not.toContain('board-when')
  })
})

describe('a long Done lane', () => {
  const done = Array.from({ length: 14 }, (_, i) => task(`task-${i + 1}`, 'Done', { updated: `2026-12-${String(i + 1).padStart(2, '0')} 10:00` }))
  const lane = (html: string) => html.split('<section').find(p => p.includes('data-lane="Done"'))!
  test('shows the newest 10, a "Show all 14" row, and the whole count', () => {
    const l = lane(draw(board(done)))
    expect((l.match(/data-task=/g) ?? []).length).toBe(10)
    expect(l).toContain('<span class="bd-count">14</span>')
    expect(l).toContain('Show all 14')
    expect(l).toContain('data-task="task-14"')
    expect(l).not.toContain('data-task="task-4"')
  })
  test('a short Done lane has no such row, and another lane is never cut', () => {
    expect(lane(draw(board(done.slice(0, 10))))).not.toContain('Show all')
    const many = Array.from({ length: 14 }, (_, i) => task(`todo-${i}`, 'To Do'))
    const html = draw(board(many))
    expect((html.match(/data-task=/g) ?? []).length).toBe(14)
    expect(html).not.toContain('Show all')
  })
})

describe('priority edge', () => {
  test('high, medium and low have one; none has none', () => {
    const html = draw(board([task('1', 'To Do', { priority: 'high' }), task('2', 'To Do', { priority: 'medium' }), task('3', 'To Do', { priority: 'low' }), task('4', 'To Do')]))
    expect(html).toContain('class="bd-card pri-high"')
    expect(html).toContain('class="bd-card pri-medium"')
    expect(html).toContain('class="bd-card pri-low"')
    expect(html.match(/class="bd-card"/g)).toHaveLength(1)
  })
})

describe('the queue on the page', () => {
  const queue = [
    task('task-1', 'To Do', { title: 'First job', ordinal: 1000 }),
    task('task-2', 'To Do', { title: 'Second job', ordinal: 2000 }),
    task('task-3', 'To Do', { title: 'Third job', ordinal: 3000 }),
    task('task-4', 'In Progress', { title: 'Under way', ordinal: 1000 }),
    task('task-5', 'Done', { title: 'Finished', ordinal: 1000 }),
  ]
  const lane = (html: string, s: string) => html.split('<section').find(p => p.includes(`data-lane="${s}"`))!
  test("the first lane's cards are numbered from 1, in order; no other lane's are", () => {
    const html = draw(board(queue))
    const nums = [...lane(html, 'To Do').matchAll(/data-testid="card-position">(\d+)<\/span>([^<]+)</g)].map(m => [m[1], m[2]])
    expect(nums).toEqual([['1', 'First job'], ['2', 'Second job'], ['3', 'Third job']])
    expect(lane(html, 'In Progress')).not.toContain('card-position')
    expect(lane(html, 'Done')).not.toContain('card-position')
  })
  test('in any other sort there are no numbers', () => {
    for (const m of ['priority', 'newest', 'oldest', 'title'] as SortMode[]) expect(draw(board(queue), m)).not.toContain('card-position')
  })
  const drawOpen = (id: string, sort?: SortMode) => renderToStaticMarkup(createElement(BoardView, { bot: 'helperbot', board: board(queue), act: async () => true, open: id, sort, now: NOW }))
  test("a card of the queue has its place and the three ways to move it in its sheet; the top one cannot go up", () => {
    const html = drawOpen('task-2')
    expect(html).toContain('data-testid="queue-steps"')
    expect(html).toContain('2 of 3')
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>(To top|↑ Up|↓ Down)/)
    const top = drawOpen('task-1')
    expect(top).toMatch(/<button[^>]*disabled=""[^>]*>To top<\/button>/)
    expect(top).toMatch(/<button[^>]*disabled=""[^>]*>↑ Up<\/button>/)
    expect(top).not.toMatch(/<button[^>]*disabled=""[^>]*>↓ Down<\/button>/)
    expect(drawOpen('task-3')).toMatch(/<button[^>]*disabled=""[^>]*>↓ Down<\/button>/)
  })
  test('no such actions for a card in another lane, or in another sort', () => {
    expect(drawOpen('task-4')).not.toContain('queue-steps')
    expect(drawOpen('task-5')).not.toContain('queue-steps')
    expect(drawOpen('task-2', 'priority')).not.toContain('queue-steps')
  })
})
