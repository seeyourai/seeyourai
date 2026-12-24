// "Right now" on a bot's Chat tab: which sections show for which board, the links,
// the lines that open in place, and what the chat's row holds with the panel open and closed. Over right-now.ts and server-rendered
// markup, so no browser is needed; tools/media/scenes/right-now.ts looks at the same page in a real one.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Board, BoardTask } from '../src/lib/core/board-model.ts'
import type { FeedEvent } from '../src/board/feed-event.ts'
import { stamp } from '../src/board/store.ts'

// Browser modules by a computed path: the server-side type check must not follow them.
const ui = (f: string) => import(`../src/ui/${f}`)
const rn = (await ui('right-now.ts')) as typeof import('../src/ui/right-now.ts')
const { RightNowPanel, RightNowSplit } = (await ui('components/RightNow.tsx')) as {
  RightNowPanel: (p: { bot: string; data: import('../src/ui/right-now.ts').RightNow; now: number; onToggle: () => void; opened?: readonly import('../src/ui/right-now.ts').FoldSection[] }) => ReactElement
  RightNowSplit: (p: { bot: string; children: ReactNode; side: { available: boolean; open: boolean; over: boolean; toggle: () => void; row: number } }) => ReactElement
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

const panel = (data: ReturnType<typeof rn.rightNowOf>, opened: readonly import('../src/ui/right-now.ts').FoldSection[] = []) =>
  renderToStaticMarkup(createElement(RightNowPanel as never, { bot: 'helperbot', data, now: NOW, onToggle: () => {}, opened }))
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
  test('a labelled region with a real button to hide it; the cards in progress, and the rest as one closed line each', () => {
    const h = panel(rn.rightNowOf('helperbot', BUSY, NOW, { feed: FEED, items: rn.runningOf([helper('a1', 'Check the soil sensors', null, 5)], []) }))
    expect(h).toMatch(/<aside[^>]*aria-label="What helperbot is doing"/)
    expect(h).toMatch(/<button[^>]*aria-label="Hide what helperbot is doing"/)
    for (const s of ['right-now-working', 'right-now-running', 'right-now-finished', 'right-now-next']) expect(h).toContain(`data-testid="${s}"`)
    expect(h.match(/<button[^>]*aria-expanded="false"/g)).toHaveLength(3)
    expect(h).toContain('Order new soil sensor batteries')
    expect(h).not.toContain('Water the tomatoes')
    expect(h).not.toContain('Check the smoke alarms')
  })
  test('a card is one line of id and time over at most two of title, with no box and no badge', () => {
    const h = panel(rn.rightNowOf('helperbot', BUSY, NOW, { feed: FEED }))
    const row = h.match(/<a[^>]*data-testid="right-now-card"[^>]*>.*?<\/a>/)![0]
    expect(row).toContain('task-2')
    expect(row).toMatch(/title="started 18 min ago"[^>]*>18 min</)
    expect(row).toMatch(/line-clamp-2[^>]*>Order new soil sensor batteries</)
    expect(row).not.toContain('Now')
    expect(row).not.toMatch(/\bborder\b|rounded/)
  })
  test('links: each card to its page, Show all to the Board tab; the whole row is the link', () => {
    const h = panel(rn.rightNowOf('helperbot', BUSY, NOW, { feed: FEED }), ['finished', 'next'])
    expect(hrefs(h)).toEqual([
      '/bot/helperbot/task/task-2',
      '/bot/helperbot/task/task-1', '/bot/helperbot/task/task-5', '/bot/helperbot/task/task-6',
      '/bot/helperbot/task/task-7', '/bot/helperbot/task/task-3', '/bot/helperbot/task/task-4',
      '/bot/helperbot/board',
    ])
    expect(h).not.toContain('Plan the weekend trip')
    expect(h).toMatch(/Just finished<\/span><span[^>]*>4</)
    expect(h).toMatch(/Up next<\/span><span[^>]*>4</)
  })
  test('a section with nothing in it is left out', () => {
    const h = panel(rn.rightNowOf('helperbot', board([task('task-3', 'Pick the plumber', 'To Do')]), NOW))
    expect(h).toContain('data-testid="right-now-next"')
    for (const s of ['right-now-working', 'right-now-finished']) expect(h).not.toContain(`data-testid="${s}"`)
    // Running now is always there on an open panel: it says so when nothing runs, and cannot be opened.
    expect(h).toContain('Nothing running')
    expect(h).not.toContain('right-now-running-toggle')
  })
  test("the owner's choice is remembered on the device, open or closed; nothing said or junk is no choice", () => {
    const m = new Map<string, string>()
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
    expect(rn.readPanelChoice(store)).toBeNull()
    rn.writePanelChoice('closed', store)
    expect(m.get(rn.PANEL_KEY)).toBe('closed')
    expect(rn.readPanelChoice(store)).toBe('closed')
    rn.writePanelChoice('open', store)
    expect(rn.readPanelChoice(store)).toBe('open')
    expect(rn.readPanelChoice({ getItem: () => 'yes' })).toBeNull()
    expect(rn.readPanelChoice({ getItem: () => { throw new Error('no storage') } })).toBeNull()
    expect(rn.readPanelChoice(null)).toBeNull()
  })
})

const helper = (id: string, description: string | null, agentType: string | null, startedMinAgo: number, running = true) =>
  ({ id, description, agentType, startedAt: new Date(NOW - startedMinAgo * MIN).toISOString(), running })
const job = (o: Partial<import('../src/workers/run-record.ts').RunRecordJob>) =>
  ({ id: 'job-1', worker: 'demo-linux', status: 'running', createdAt: NOW - 30 * MIN, ...o }) as import('../src/workers/run-record.ts').RunRecordJob

describe('Running now: the live list', () => {
  test('helpers and jobs that run, longest-running first; finished, queued and ended ones left out', () => {
    const items = rn.runningOf(
      [helper('a1', 'Check the soil sensors', 'general-purpose', 12), helper('a2', 'Old chore', null, 90, false), helper('a3', null, 'Explore', 3)],
      [job({ id: 'j1', card: { bot: 'helperbot', id: 'task-2' }, startedAt: NOW - 25 * MIN }), job({ id: 'j2', status: 'queued' }), job({ id: 'j3', status: 'done', outcome: 'done' }), job({ id: 'j4', status: 'claimed', worker: 'this-computer', claimedAt: NOW - 1 * MIN })],
    )!
    expect(items.map(i => i.id)).toEqual(['job:j1', 'helper:a1', 'helper:a3', 'job:j4'])
    expect(items[0]).toMatchObject({ kind: 'job', label: 'Job for task-2', who: 'on demo-linux', since: NOW - 25 * MIN })
    expect(items[1]).toMatchObject({ kind: 'helper', label: 'Check the soil sensors', who: 'general-purpose' })
    expect(items[2]).toMatchObject({ label: 'Explore', who: 'Explore' })
    expect(items[3]!.who).toBe('on this computer')
  })
  test('helpers not readable: the list is unknown (null), not empty', () => {
    expect(rn.runningOf(null, [job({})])).toBeNull()
    expect(rn.runningOf([], null)).toEqual([])
  })
  test('the count is the list when there is one, else the fleet count', () => {
    const items = rn.runningOf([helper('a1', 'x', null, 5)], [job({})])!
    expect(rn.rightNowOf('helperbot', BUSY, NOW, { agents: 0, items }).running).toBe(2)
    expect(rn.rightNowOf('helperbot', BUSY, NOW, { agents: 3 }).running).toBe(3)
    expect(rn.rightNowOf('helperbot', BUSY, NOW, { agents: 3, items: [] }).running).toBe(0)
    expect(rn.hasAnything(rn.rightNowOf('helperbot', board([]), NOW, { items }))).toBe(true)
  })
  const data = () => rn.rightNowOf('helperbot', BUSY, NOW, { items: rn.runningOf([helper('a1', 'Check the soil sensors', 'general-purpose', 12)], [job({ startedAt: NOW - 5 * MIN })]) })
  test('collapsed: a button that says how many and can open; the list is not drawn', () => {
    const h = panel(data())
    const button = h.match(/<button[^>]*data-testid="right-now-running-toggle"[^>]*>.*?<\/button>/)![0]
    expect(button).toContain('aria-expanded="false"')
    expect(button).toMatch(/Running now<\/span><span[^>]*>2</)
    expect(h).not.toContain('Check the soil sensors')
    expect(h).not.toContain('right-now-running-item')
  })
  test('open: the list sits right under the line, a label, which agent, how long', () => {
    const h = panel(data(), ['running'])
    expect(h).toMatch(/aria-expanded="true"/)
    expect(h).toContain('Check the soil sensors')
    expect(h).toContain('general-purpose · running 12 min')
    expect(h).toContain('on demo-linux · running 5 min')
    expect((h.match(/data-testid="right-now-running-item"/g) ?? []).length).toBe(2)
    expect(h.indexOf('right-now-running-toggle')).toBeLessThan(h.indexOf('Check the soil sensors'))
  })
  test('a job is tappable (it opens its run), a helper is not', () => {
    const items = rn.runningOf([helper('a1', 'Check the soil sensors', 'general-purpose', 12)], [job({ id: 'job-7', card: { bot: 'helperbot', id: 'task-2' }, startedAt: NOW - 5 * MIN })])!
    expect(items.map(rn.openJobId)).toEqual([null, 'job-7'])
    expect(rn.openJobId({ id: 'job:x', kind: 'job', label: 'Job', who: 'on demo-linux', since: 0 })).toBeNull()
  })
  test('open: a job row is a labelled link to its page; a helper row is no link', () => {
    const h = panel(rn.rightNowOf('helperbot', BUSY, NOW, { items: rn.runningOf([helper('a1', 'Check the soil sensors', 'general-purpose', 12)], [job({ id: 'job-7', card: { bot: 'helperbot', id: 'task-2' }, startedAt: NOW - 5 * MIN })]) }), ['running'])
    const links = h.match(/<a[^>]*data-testid="right-now-running-item"[^>]*>/g) ?? []
    expect(links.length).toBe(1)
    expect(links[0]).toContain('href="/job/job-7"')
    expect(links[0]).toContain('data-job="job-7"')
    expect(links[0]).toContain('aria-label="Open the job: Job for task-2, on demo-linux"')
    expect(h).toMatch(/<div[^>]*data-testid="right-now-running-item"[^>]*data-kind="helper"/)
  })
  test('nothing running: "Nothing running", no button', () => {
    const h = panel(rn.rightNowOf('helperbot', BUSY, NOW, { items: [] }), ['running'])
    expect(h).toContain('Nothing running')
    expect(h).not.toContain('right-now-running-toggle')
  })
  test('list not readable: just the fleet count, not tappable', () => {
    const h = panel(rn.rightNowOf('helperbot', BUSY, NOW, { agents: 2 }), ['running'])
    expect(h).toContain('2 helpers at work')
    expect(h).not.toContain('right-now-running-item')
    expect(h).not.toContain('right-now-running-toggle')
  })
  test('each line is closed unless opened, and remembered on the device by itself; junk reads as closed', () => {
    const m = new Map<string, string>()
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
    for (const s of ['running', 'finished', 'next'] as const) {
      expect(rn.readFoldOpen(s, store)).toBe(false)
      rn.writeFoldOpen(s, true, store)
      expect([...m]).toEqual([[rn.foldKey(s), 'open']])
      expect(rn.readFoldOpen(s, store)).toBe(true)
      rn.writeFoldOpen(s, false, store)
      expect(m.size).toBe(0)
    }
    expect(rn.readFoldOpen('running', { getItem: () => 'maybe' })).toBe(false)
    expect(rn.readFoldOpen('running', { getItem: () => { throw new Error('no storage') } })).toBe(false)
  })
})

describe('around the chat', () => {
  const side = { available: true, open: true, over: false, toggle: () => {}, row: 1174 }
  const split = (o: Partial<typeof side>) => renderToStaticMarkup(createElement(RightNowSplit, { bot: 'helperbot', side: { ...side, ...o }, children: createElement('div', { id: 'the-chat' }, 'chat') }))
  const chatIn = (h: string) => h.slice(0, h.indexOf('id="the-chat"')).replace(/data-panel-size="[^"]*"|flex-grow:[^;]*;|flex:[^"]*"|id="[^"]*"|data-panel-group-id="[^"]*"/g, '')
  test('no panel to show (a phone, a canvas open): the chat alone, wrapped in nothing that takes height', () => {
    pollStore.prime('board:helperbot', BUSY)
    expect(split({ available: false, open: false })).toBe('<div class="contents"><div id="the-chat">chat</div></div>')
  })
  test('open beside the chat: a handle between the two, as tall as the row', () => {
    pollStore.prime('board:helperbot', BUSY)
    const h = split({})
    expect(h).toContain('role="separator"')
    expect(h).toContain('aria-label="Resize Right now"')
    expect(h).toContain('data-testid="right-now"')
    expect(h).toContain('items-stretch')
    expect(h).not.toContain('right-now-over')
  })
  test('closed: no panel and no handle, and the chat sits in the same elements, so it keeps its place and a half-written message', () => {
    pollStore.prime('board:helperbot', BUSY)
    const closed = split({ open: false })
    expect(closed).not.toContain('role="separator"')
    expect(closed).not.toContain('data-testid="right-now"')
    expect(chatIn(closed)).toBe(chatIn(split({})))
  })
  test('no room beside the chat: the panel lies over it, with no handle, and the chat keeps the whole row', () => {
    pollStore.prime('board:helperbot', BUSY)
    const h = split({ over: true, row: 660 })
    expect(h).toContain('data-testid="right-now-over"')
    expect(h).toContain('data-testid="right-now"')
    expect(h).not.toContain('role="separator"')
    expect(h.match(/data-panel-id=/g)).toHaveLength(1)
  })
})

describe('the button in the bar above the chat', () => {
  test('says how many cards are in progress and whether the panel is open', async () => {
    const { RightNowButton } = (await ui('components/ChatBar.tsx')) as { RightNowButton: (p: { bot: string; side: { open: boolean; toggle: () => void } }) => ReactElement }
    pollStore.prime('board:helperbot', BUSY)
    const draw = (open: boolean) => renderToStaticMarkup(createElement(RightNowButton, { bot: 'helperbot', side: { open, toggle: () => {} } }))
    expect(draw(true)).toMatch(/<button[^>]*aria-expanded="true"/)
    expect(draw(false)).toMatch(/<button[^>]*aria-expanded="false"/)
    expect(draw(false)).toMatch(/Right now <span[^>]*>1</)
  })
})

describe('the Chat tab fills the window', () => {
  test('only a bot page on its Chat tab is the window-height shell', async () => {
    const { isChatShell } = (await ui('components/AppLayout.tsx')) as { isChatShell: (r: unknown) => boolean }
    expect(isChatShell({ kind: 'bot', bot: 'helperbot' })).toBe(true)
    expect(isChatShell({ kind: 'bot', bot: 'helperbot', botTab: 'chat' })).toBe(true)
    expect(isChatShell({ kind: 'bot', bot: 'helperbot', botTab: 'board' })).toBe(false)
    expect(isChatShell({ kind: 'clone', bot: 'helperbot', clone: 'i-0a1b2c3d' })).toBe(true)
    expect(isChatShell({ kind: 'home' })).toBe(false)
  })
})

describe('Needs you tag', () => {
  test('isWaitingOnYou: assigned to the person, or labelled needs-you', async () => {
    const { isWaitingOnYou } = await import('../src/lib/core/board-model.ts')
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
    const h = panel(data, ['next'])
    expect(h.match(/data-testid="needs-you-chip"/g)).toHaveLength(2)
    expect(h.indexOf('Order batteries')).toBeLessThan(h.indexOf('Water plants'))
  })
})
