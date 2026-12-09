// "Right now" on a bot's Chat tab: which sections show for which board, the links,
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
const { RightNowPanel, RightNowSplit } = (await ui('components/RightNow.tsx')) as {
  RightNowPanel: (p: { bot: string; data: import('../src/ui/right-now.ts').RightNow; now: number; collapsed: boolean; onToggle: () => void }) => ReactElement
  RightNowSplit: (p: { bot: string; children: ReactNode; full?: boolean; wide?: boolean }) => ReactElement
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
  test('open by default, hiding is remembered on the device: one key, junk reads as open', () => {
    const m = new Map<string, string>()
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
    expect(rn.readCollapsed(store)).toBe(false)
    rn.writeCollapsed(true, store)
    expect(m.get(rn.COLLAPSED_KEY)).toBe('closed')
    expect(rn.readCollapsed(store)).toBe(true)
    rn.writeCollapsed(false, store)
    expect(m.has(rn.COLLAPSED_KEY)).toBe(false)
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
  test('not read yet: the chat alone', () => {
    expect(split('unreadbot')).not.toContain('right-now')
  })
  test('a busy bot on a screen with no panel (a phone, a narrow window, a canvas open): the chat alone, no "Working on" line', () => {
    pollStore.prime('board:helperbot', BUSY)
    const h = split('helperbot')
    expect(h).not.toContain('right-now')
    expect(h).not.toContain('<aside')
    expect(h).not.toContain('Resize')
    expect(h).toContain('the-chat')
  })
  test('a wide screen with the side panel open: a handle between the chat and the pane, as tall as the row in the markup', () => {
    pollStore.prime('board:helperbot', BUSY)
    const h = renderToStaticMarkup(createElement(RightNowSplit, { bot: 'helperbot', wide: true, full: true, collapsed: false, children: createElement('div', { id: 'the-chat' }, 'chat') } as never))
    expect(h).toContain('id="the-chat"')
    expect(h).toContain('role="separator"')
    expect(h).toContain('aria-label="Resize Right now"')
    expect(h).toContain('data-testid="right-now"')
    // The row stretches its children, so the handle is as tall as the chat, not a zero-height sliver.
    expect(h).toContain('items-stretch')
    expect(h).not.toContain('h-auto!')
  })
  test('hidden on a wide screen: no rail and no handle', () => {
    pollStore.prime('board:helperbot', BUSY)
    const h = renderToStaticMarkup(createElement(RightNowSplit, { bot: 'helperbot', wide: true, collapsed: true, children: createElement('div', { id: 'the-chat' }, 'chat') } as never))
    expect(h).toBe('<div class="contents"><div class="contents"><div id="the-chat">chat</div></div></div>')
  })
  test('open by default on a wide screen (nothing remembered)', () => {
    pollStore.prime('board:helperbot', BUSY)
    const prev = globalThis.localStorage
    const mem = new Map<string, string>()
    globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => { mem.set(k, v) }, removeItem: k => { mem.delete(k) }, clear: () => mem.clear(), key: () => null, length: 0 }
    try {
      const h = renderToStaticMarkup(createElement(RightNowSplit, { bot: 'helperbot', wide: true, children: createElement('div', { id: 'the-chat' }, 'chat') }))
      expect(h).toContain('data-collapsed="false"')
      expect(h).toContain('aria-label="Resize Right now"')
    } finally {
      if (prev === undefined) delete (globalThis as { localStorage?: Storage }).localStorage
      else globalThis.localStorage = prev
    }
  })
})

describe('the Chat tab fills the window', () => {
  test('with the panel and `full`, the row and its column may shrink, so the list inside is what scrolls', () => {
    pollStore.prime('board:helperbot', BUSY)
    const h = renderToStaticMarkup(createElement(RightNowSplit, { bot: 'helperbot', full: true, children: createElement('div', {}, 'chat') }))
    // The server render has no wide screen, so no panel: the chat alone, wrapped in nothing that takes height.
    expect(h).toContain('contents')
    expect(h).not.toContain('<aside')
  })
  test('only a bot page on its Chat tab is the window-height shell', async () => {
    const { isChatShell } = (await ui('components/AppLayout.tsx')) as { isChatShell: (r: unknown) => boolean }
    expect(isChatShell({ kind: 'bot', bot: 'helperbot' })).toBe(true)
    expect(isChatShell({ kind: 'bot', bot: 'helperbot', botTab: 'chat' })).toBe(true)
    expect(isChatShell({ kind: 'bot', bot: 'helperbot', botTab: 'board' })).toBe(false)
    expect(isChatShell({ kind: 'home' })).toBe(false)
  })
})

describe('Needs you tag', () => {
  test('isWaitingOnYou: assigned to the person, or labelled needs-you', async () => {
    const { isWaitingOnYou } = await import('../src/lib/bot/board-model.ts')
    expect(isWaitingOnYou({ assignee: ['@human'], labels: [] })).toBe(true)
    expect(isWaitingOnYou({ assignee: ['@helperbot'], labels: ['Needs-You'] })).toBe(true)
    expect(isWaitingOnYou({ assignee: ['@helperbot'], labels: ['bug'] })).toBe(false)
    expect(isWaitingOnYou({ assignee: [] })).toBe(false)
  })

  test('the panel tags waiting cards in Working on and Up next, in the same order', () => {
    const b = board([
      task('task-2', 'Pick a plan', 'In Progress', { assignee: ['@human'] }),
      task('task-3', 'Order batteries', 'To Do', { labels: ['needs-you'] }),
      task('task-4', 'Water plants', 'To Do'),
    ])
    const data = rn.rightNowOf('helperbot', b, NOW)
    expect(data.working[0]!.waiting).toBe(true)
    expect(data.next.map(c => c.waiting)).toEqual([true, undefined])
    const h = panel(data)
    expect(h.match(/data-testid="needs-you-chip"/g)).toHaveLength(2)
    expect(h.indexOf('Order batteries')).toBeLessThan(h.indexOf('Water plants'))
  })
})
