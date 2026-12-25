// The Boards overview: the counts of a board (to do, in progress, needs you), one row per board and per bot
// still on its own old list, and the page drawn with the make/choose actions kept behind Manage.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { boardCounts } from '../src/lib/core/board-model.ts'
import { boardRows, countsText } from '../src/ui/board-choice.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
const { BoardsPanel } = (await ui('views/BoardsView.tsx')) as { BoardsPanel: (p: { data: unknown; manage?: boolean; onMake: () => Promise<void>; onUse: () => Promise<void>; onAgents: () => Promise<void> }) => ReactElement }

const task = (status: string, assignee: string[] = [], labels: string[] = []) => ({ status, assignee, labels })
const STATUSES = ['To Do', 'In Progress', 'Done']

describe('boardCounts', () => {
  test('to do, in progress, and the tasks waiting on the person; done tasks count nowhere', () => {
    const c = boardCounts([
      task('To Do'), task('To Do', ['@human']), task('In Progress', ['@helperbot']), task('In Progress', ['@human']),
      task('To Do', [], ['needs-you']), task('Done', ['@human']), task('Done'),
    ], STATUSES)
    expect(c).toEqual({ todo: 3, doing: 2, needsYou: 3 })
  })
  test('a column named Later, in any case, is counted by itself; other columns of its own stay to do; a card there still waits on the person', () => {
    const statuses = ['To Do', 'In Progress', 'Review', 'Later', 'Done']
    const c = boardCounts([task('To Do'), task('Review'), task('Later'), task('LATER', ['@human']), task(' later ', [], ['needs-you']), task('Done')], statuses)
    expect(c).toEqual({ todo: 2, later: 3, doing: 0, needsYou: 2 })
    expect(boardCounts([task('To Do')], statuses)).not.toHaveProperty('later')
  })
  test('an empty board is all zero', () => expect(boardCounts([], STATUSES)).toEqual({ todo: 0, doing: 0, needsYou: 0 }))
})

const data = {
  spaces: [
    { space: 'default', prefix: 'HOME', open: 4, done: 1, ideas: 0, todo: 3, doing: 1, needsYou: 2, bots: ['helperbot', 'researchbot'], exists: true },
    { space: 'code', prefix: 'CODE', open: 1, done: 0, ideas: 0, todo: 1, doing: 0, needsYou: 0, bots: ['codebot'], exists: true },
  ],
  old: [{ bot: 'tripbot', prefix: 'TASK', todo: 2, doing: 1, needsYou: 0 }],
  unmoved: ['tripbot'],
}

describe('the overview', () => {
  test('a board with no cards shows no prefix', () => {
    const none = { todo: 0, doing: 0, needsYou: 0 }
    const empty = { spaces: [{ space: 'default', prefix: 'NONE', open: 0, done: 0, ideas: 0, bots: [], exists: false, ...none }, { space: 'code', prefix: 'CODE', open: 0, done: 2, ideas: 0, bots: [], exists: true, ...none }], old: [{ bot: 'tripbot', prefix: 'OLDIE', cards: 0, ...none }], unmoved: ['tripbot'] }
    const html = renderToStaticMarkup(createElement(BoardsPanel, { data: empty, onMake: async () => {}, onUse: async () => {}, onAgents: async () => {} }))
    expect(html).toContain('CODE')
    expect(html).not.toContain('NONE')
    expect(html).not.toContain('OLDIE')
  })
  test('one row per board, then each bot still on its own list as a board of its own', () => {
    const rows = boardRows(data)
    expect(rows.map(r => [r.title, r.prefix, r.old])).toEqual([['Shared', 'HOME', false], ['code', 'CODE', false], ['tripbot', 'TASK', true]])
    expect(rows[0]!.href).toBe('/boards?board=default')
    expect(rows[2]!.href).toBe('/boards?bot=tripbot')
  })
  test('counts read plainly, leaving out zeros', () => {
    expect(countsText({ todo: 3, doing: 1, needsYou: 2 })).toBe('3 to do · 1 in progress · 2 waiting on you')
    expect(countsText({ todo: 0, doing: 0, needsYou: 1 })).toBe('1 waiting on you')
    expect(countsText({ todo: 0, doing: 0, needsYou: 0 })).toBe('Nothing to do')
  })
  test('later cards read beside the ones to do, on a board and on a bot not moved yet; an older computer sends no number', () => {
    expect(countsText({ todo: 43, later: 61, doing: 0, needsYou: 0 })).toBe('43 to do · 61 later')
    expect(countsText({ todo: 0, later: 2, doing: 1, needsYou: 0 })).toBe('2 later · 1 in progress')
    expect(countsText({ todo: 3, later: 0, doing: 0, needsYou: 0 })).toBe('3 to do')
    const rows = boardRows({ spaces: [{ ...data.spaces[0]!, later: 5 }, data.spaces[1]!], old: [{ ...data.old[0]!, later: 4 }] })
    expect(rows.map(r => countsText({ ...r, needsYou: 0 }))).toEqual(['3 to do · 5 later · 1 in progress', '1 to do', '2 to do · 4 later · 1 in progress'])
  })
  test('draws 2 boards and 1 old bot board with counts and bots; Manage holds the forms', () => {
    const html = renderToStaticMarkup(createElement(BoardsPanel, { data, onMake: async () => {}, onUse: async () => {}, onAgents: async () => {} }))
    for (const w of ['data-testid="board-default"', 'data-testid="board-code"', 'data-testid="board-bot:tripbot"', '3 to do · 1 in progress', '2 waiting on you', 'Agents: helperbot, researchbot', 'Agents: tripbot', '>Manage<']) expect(html).toContain(w)
    expect(html).not.toContain('not moved yet')
    expect(html).not.toContain('Make the board')
    expect(renderToStaticMarkup(createElement(BoardsPanel, { data, manage: true, onMake: async () => {}, onUse: async () => {}, onAgents: async () => {} }))).toContain('Make the board')
  })
})
