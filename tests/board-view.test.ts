// The Board tab: where a dragged card lands, and what is drawn for an empty board and a full one.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { chipLabel, dropIndex, laneOf, parseLabels } from '../src/ui/board-view.ts'
import type { SortMode } from '../src/ui/board-sort.ts'
import type { Board, BoardTask } from '../src/lib/core/board-model.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
const { BoardView } = (await ui('components/BoardTab.tsx')) as { BoardView: (p: { bot: string; board: Board; act: () => Promise<boolean>; onOpen?: (id: string) => void; sort?: SortMode; now?: number }) => ReactElement }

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
    expect(chipLabel('@human', 'helperbot')).toBe('needs input')
    expect(chipLabel('@researchbot', 'helperbot')).toBe('researchbot')
  })
  test('a lane keeps the board order', () => {
    expect(laneOf(board([task('1', 'To Do'), task('2', 'Done'), task('3', 'To Do')]), 'To Do').map(t => t.id)).toEqual(['1', '3'])
  })
})

describe('ideas and the words for the lanes', () => {
  const idea = (id: string, title: string) => task(id, 'Draft', { title, description: `About ${title}` })
  const withIdeas = (ideas: BoardTask[], tasks: BoardTask[] = []): Board => ({ ...board(tasks), ideas })
  test('Ideas sit under the lanes (the cards come first), each with an Accept button for that idea', () => {
    const html = draw(withIdeas([idea('DRAFT-1', 'Try a rain sensor'), idea('DRAFT-2', 'Keep a seed catalogue')]))
    const ideas = html.split('<section').find(p => p.includes('data-testid="board-ideas"'))!
    expect(ideas).toContain('Try a rain sensor')
    expect(ideas).toContain('About Keep a seed catalogue')
    expect(ideas).toContain('aria-label="Accept Try a rain sensor"')
    expect(ideas.match(/>Accept</g)).toHaveLength(2)
    expect(html.indexOf('data-testid="board-lanes"')).toBeLessThan(html.indexOf('data-testid="board-ideas"'))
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
    // A card waiting on you shows one "Waiting on you" chip in place of the @human assignee chip.
    expect(html).toMatch(/data-testid="needs-you-chip"[^>]*>Waiting on you<\/span>/)
    expect(html).not.toContain('data-who="human"')
    expect(html).toMatch(/data-who="self" title="Assigned to helperbot">helperbot<\/span>/)
    expect(html).toMatch(/data-who="other" title="Assigned to @researchbot">researchbot<\/span>/)
    expect(html).toMatch(/data-variant="outline"[^>]*>home<\/span>/)
    expect(html).toMatch(/title="1 note"><svg[^>]*>.*?<\/svg>1<\/span>/)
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
    expect(html).toMatch(/data-variant="warn"[^>]*data-priority="high"/)
    expect(html).toMatch(/data-variant="outline"[^>]*data-priority="low"/)
    expect((html.match(/data-priority=/g) ?? []).length).toBe(2)
  })
})
