// "Right now" on a bot's Chat tab: which sections show for which board, the phone's one line, the links,
// the folded rail, and nothing at all for a bot with no work. Over right-now.ts and server-rendered
// markup, so no browser is needed; tools/media/scenes/right-now.ts looks at the same page in a real one.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Board, BoardTask } from '../src/lib/bot/board-model.ts'
import type { FeedEvent } from '../src/lib/bot/board-feed-event.ts'
import { stamp } from '../src/lib/bot/board.ts'

// Browser modules by a computed path: the server-side type check must not follow them.
const ui = (f: string) => import(`../src/ui/${f}`)
const rn = (await ui('right-now.ts')) as typeof import('../src/ui/right-now.ts')
const { RightNowPanel, RightNowLine, RightNowSplit } = (await ui('components/RightNow.tsx')) as {
  RightNowPanel: (p: { bot: string; data: import('../src/ui/right-now.ts').RightNow; now: number; collapsed: boolean; onToggle: () => void }) => ReactElement
  RightNowLine: (p: { data: import('../src/ui/right-now.ts').RightNow }) => ReactElement | null
  RightNowSplit: (p: { bot: string; children: ReactNode }) => ReactElement
}
const { pollStore } = (await ui('shared-poll.ts')) as { pollStore: { prime(key: string, data: unknown): void } }

// The viewer's clock, local time: 2 December 2026, 14:53.
const NOW = new Date(2026, 11, 2, 14, 53).getTime()
const MIN = 60_000
const at = (msAgo: number) => stamp(new Date(NOW - msAgo))

const task = (id: string, title: string, status: string, o: Partial<BoardTask> = {}): BoardTask => ({
  id, title, status, assignee: ['@helperbot'], labels: [], dependencies: [], created: at(3 * 24 * 60 * MIN), updated: '', description: '', notes: '', comments: [], ...o,
})
const board = (tasks: BoardTask[]): Board => ({ exists: true, statuses: ['To Do', 'In Progress', 'Done'], defaultStatus: 'To Do', doneStatus: 'Done', tasks })

const BUSY = board([
  task('task-2', 'Order new soil sensor batteries', 'In Progress', { updated: at(2 * 60 * MIN) }),
  task('task-7', 'Check the smoke alarms', 'To Do'),
  task('task-3', 'Pick the plumber', 'To Do'),
  task('task-4', 'Confirm the dentist', 'To Do'),
  task('task-9', 'Plan the weekend trip', 'To Do'),
  task('task-1', 'Water the tomatoes', 'Done', { updated: at(2 * MIN) }),
  task('task-5', 'Write a note about battery sizes', 'Done', { updated: at(9 * MIN) }),
  task('task-6', 'Check the weekend weather', 'Done', { updated: at(16 * MIN) }),
  task('task-8', 'Label the freezer', 'Done', { updated: at(40 * MIN) }),
  task('task-13', 'Return the drill', 'Done', { updated: at(26 * 60 * MIN) }), // yesterday
])
const FEED: FeedEvent[] = [
  { ts: new Date(NOW - 18 * MIN).toISOString(), bot: 'helperbot', id: 'task-2', title: 'Order new soil sensor batteries', kind: 'status', from: 'To Do', to: 'In Progress', by: 'bot' },
  { ts: new Date(NOW - 3 * 60 * MIN).toISOString(), bot: 'helperbot', id: 'task-2', title: 'Order new soil sensor batteries', kind: 'status', from: 'Done', to: 'In Progress', by: 'bot' },
]

const panel = (data: ReturnType<typeof rn.rightNowOf>, collapsed = false) =>
  renderToStaticMarkup(createElement(RightNowPanel, { bot: 'helperbot', data, now: NOW, collapsed, onToggle: () => {} }))
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map(m => m[1]!)

describe('what the panel reads from the board', () => {
  test('Working on, Just finished (today only, newest first, three), Up next (first three, the true count)', () => {
    const r = rn.rightNowOf('helperbot', BUSY, NOW, { feed: FEED, agents: 2 })
    expect(r.working.map(c => c.id)).toEqual(['task-2'])
    expect(r.working[0]!.at).toEqual({ kind: 'started', ms: NOW - 18 * MIN })
    expect(r.finished.map(c => c.id)).toEqual(['task-1', 'task-5', 'task-6'])
    expect(r.finishedCount).toBe(4)
    expect(r.next.map(c => c.title)).toEqual(['Check the smoke alarms', 'Pick the plumber', 'Confirm the dentist'])
    expect(r.queued).toBe(4)
    expect(r.running).toBe(2)
    expect(r.boardHref).toBe('/bot/helperbot/board')
    expect(r.working[0]!.href).toBe('/bot/helperbot/task/task-2')
  })
  test('no feed line for a card: its last update is what it says, as "updated"', () => {
    const r = rn.rightNowOf('helperbot', BUSY, NOW)
    expect(r.working[0]!.at).toEqual({ kind: 'updated', ms: NOW - 120 * MIN })
    expect(rn.whenText(r.working[0]!.at, NOW)).toBe('updated 2 h ago')
  })
  test('not read yet, or a board with nothing to do: nothing to show', () => {
    expect(rn.hasAnything(rn.rightNowOf('helperbot', null, NOW))).toBe(false)
    expect(rn.hasAnything(rn.rightNowOf('helperbot', board([task('task-13', 'Return the drill', 'Done', { updated: at(26 * 60 * MIN) })]), NOW))).toBe(false)
    expect(rn.hasAnything(rn.rightNowOf('helperbot', board([]), NOW))).toBe(false)
  })
  test('times in plain words', () => {
    expect(rn.shortAgo(NOW - 20_000, NOW)).toBe('just now')
    expect(rn.shortAgo(NOW - 18 * MIN, NOW)).toBe('18 min')
    expect(rn.shortAgo(NOW - 125 * MIN, NOW)).toBe('2 h 5 min')
    expect(rn.shortAgo(NOW - 3 * 24 * 60 * MIN, NOW)).toBe('3 days')
    expect(rn.whenText({ kind: 'started', ms: NOW - 18 * MIN }, NOW)).toBe('started 18 min ago')
    expect(rn.whenText({ kind: 'finished', ms: NOW - 2 * MIN }, NOW)).toBe('2 min ago')
  })
})

describe("the phone's one line", () => {
  const only = (tasks: BoardTask[]) => rn.lineText(rn.rightNowOf('helperbot', board(tasks), NOW))
  test('nothing at all when there is no work', () => {
    expect(only([])).toBeNull()
    expect(only([task('task-1', 'Water the tomatoes', 'Done', { updated: at(2 * MIN) })])).toBeNull()
    expect(renderToStaticMarkup(createElement(RightNowLine, { data: rn.rightNowOf('helperbot', board([]), NOW) }))).toBe('')
  })
  test('one card, one queued, many', () => {
    expect(only([task('task-2', 'Order batteries', 'In Progress')])).toBe('Working on: Order batteries')
    expect(only([task('task-3', 'Pick the plumber', 'To Do')])).toBe('1 queued')
    expect(only([task('task-2', 'Order batteries', 'In Progress'), task('task-12', 'Repot the basil', 'In Progress'), task('task-3', 'A', 'To Do'), task('task-4', 'B', 'To Do'), task('task-5', 'C', 'To Do')]))
      .toBe('Working on: Order batteries +1 more · 3 queued')
  })
  test('it is a link to the Board tab, labelled for a screen reader', () => {
    const h = renderToStaticMarkup(createElement(RightNowLine, { data: rn.rightNowOf('helperbot', BUSY, NOW) }))
    expect(hrefs(h)).toEqual(['/bot/helperbot/board'])
    expect(h).toContain('data-testid="right-now-line"')
    expect(h).toContain('aria-label="Working on: Order new soil sensor batteries · 4 queued. Open the Board"')
  })
})

describe('the panel', () => {
  test('a labelled region, a real button to fold it, every section with something in it', () => {
    const h = panel(rn.rightNowOf('helperbot', BUSY, NOW, { feed: FEED, agents: 2 }))
    expect(h).toMatch(/<aside[^>]*aria-label="What helperbot is doing"/)
    expect(h).toMatch(/<button[^>]*aria-expanded="true"[^>]*aria-label="Hide what helperbot is doing"/)
    for (const s of ['right-now-working', 'right-now-running', 'right-now-finished', 'right-now-next']) expect(h).toContain(`data-testid="${s}"`)
    expect(h).toContain('started 18 min ago')
    expect(h).toContain('2 helpers at work')
    expect(h).toContain('4 today')
    expect(h).toContain('4 queued')
    expect(h).not.toContain('Plan the weekend trip')
  })
  test('links: each card to its page, Show all to the Board tab', () => {
    const h = panel(rn.rightNowOf('helperbot', BUSY, NOW, { feed: FEED }))
    expect(hrefs(h)).toEqual([
      '/bot/helperbot/task/task-2',
      '/bot/helperbot/task/task-1', '/bot/helperbot/task/task-5', '/bot/helperbot/task/task-6',
      '/bot/helperbot/task/task-7', '/bot/helperbot/task/task-3', '/bot/helperbot/task/task-4',
      '/bot/helperbot/board',
    ])
  })
  test('a section with nothing in it is left out', () => {
    const h = panel(rn.rightNowOf('helperbot', board([task('task-3', 'Pick the plumber', 'To Do')]), NOW))
    expect(h).toContain('data-testid="right-now-next"')
    for (const s of ['right-now-working', 'right-now-running', 'right-now-finished']) expect(h).not.toContain(`data-testid="${s}"`)
  })
  test('folded: only the button that opens it again, nothing of the lists', () => {
    const h = panel(rn.rightNowOf('helperbot', BUSY, NOW), true)
    expect(h).toContain('data-collapsed="true"')
    expect(h).toMatch(/<button[^>]*aria-expanded="false"[^>]*aria-label="Show what helperbot is doing"/)
    expect(h).not.toContain('Order new soil sensor batteries')
    expect(h).not.toContain('<a ')
  })
  test('folded is remembered on the device: one key, junk reads as open', () => {
    const m = new Map<string, string>()
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
    expect(rn.readCollapsed(store)).toBe(false)
    rn.writeCollapsed(true, store)
    expect(m.get(rn.COLLAPSED_KEY)).toBe('closed')
    expect(rn.readCollapsed(store)).toBe(true)
    rn.writeCollapsed(false, store)
    expect(rn.readCollapsed(store)).toBe(false)
    expect(rn.readCollapsed({ getItem: () => 'yes' })).toBe(false)
    expect(rn.readCollapsed({ getItem: () => { throw new Error('no storage') } })).toBe(false)
    expect(rn.readCollapsed(null)).toBe(false)
  })
})

describe('around the chat', () => {
  const split = (bot: string) => renderToStaticMarkup(createElement(RightNowSplit, { bot, children: createElement('div', { id: 'the-chat' }, 'chat') }))
  test('an idle bot: the chat and nothing else', () => {
    pollStore.prime('board:idlebot', board([]))
    const h = split('idlebot')
    expect(h).toBe('<div class="contents"><div class="contents"><div id="the-chat">chat</div></div></div>')
  })
  test('not read yet: the chat, no line', () => {
    expect(split('unreadbot')).not.toContain('right-now')
  })
  test('a bot with work, on a narrow screen (no window here): the one line above the chat, no panel', () => {
    pollStore.prime('board:helperbot', BUSY)
    const h = split('helperbot')
    expect(h.indexOf('right-now-line')).toBeLessThan(h.indexOf('the-chat'))
    expect(h).not.toContain('<aside')
  })
})
