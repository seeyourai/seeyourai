// Home's Board view: the order, caps and filter (home-board.ts, pure) and the lanes as drawn
// (components/HomeBoard.tsx): Now, Queue and Done across bots, a bot's picture and name on each card.

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { botKey, botsOnBoard, cardsOf, homeLanes, homeViewFor, hostNotes, LANE_SHOWN, laneTotals, orderLane, readHomeView, storedHomeView, writeHomeView } from '../src/ui/home-board.ts'

// Imported by a computed name: browser files, outside the test tsconfig's libs.
const ui = (f: string) => import(`../src/ui/${f}`)
const { HomeBoardView } = (await ui('components/HomeBoard.tsx')) as { HomeBoardView: (p: { work: unknown; peers?: unknown[]; now?: number; only?: string | null }) => import('react').ReactElement }

type Work = Parameters<typeof cardsOf>[0][number]
const work = (bot: string, o: Partial<Work> & { host?: string } = {}): Work => ({ bot, now: [], queue: [], counts: { now: 0, queue: 0 }, ...o })
const q = (id: string, title: string, o: object = {}) => ({ id, title, ...o })

const helper = work('helperbot', {
  now: [q('T-2', 'Order batteries', { priority: 'medium' })],
  queue: [q('T-3', 'Pick the plumber', { priority: 'high', waiting: true, position: 1 }), q('T-5', 'Renew books', { position: 2 }), q('T-6', 'Water can', { priority: 'high', position: 3 })],
  done: [q('T-1', 'Water tomatoes', { updated: '2026-12-05 09:00' }), q('T-9', 'Pay the bill', { updated: '2026-12-06 09:00' })],
  counts: { now: 1, queue: 3, done: 2 },
})
const research = work('researchbot', {
  now: [q('T-1', 'Summarise tariffs')],
  queue: [q('T-2', 'Compare quotes', { position: 1 }), q('T-3', 'Approve budget', { waiting: true, priority: 'low', position: 2 })],
  counts: { now: 1, queue: 2 },
})
const code = work('codebot', { host: 'demo-mac', now: [q('T-1', 'Fix the login test')], queue: [q('T-2', 'Update the image')], counts: { now: 1, queue: 1 } })

describe('the order', () => {
  const cards = cardsOf([helper, research, code])
  test('Queue: cards for the person first (high before low), then every bot\'s next before any bot\'s second', () => {
    expect(orderLane(cards, 'queue').map(c => `${c.bot}:${c.title}`)).toEqual([
      'helperbot:Pick the plumber', 'researchbot:Approve budget', 'researchbot:Compare quotes', 'codebot:Update the image', 'helperbot:Renew books', 'helperbot:Water can',
    ])
  })
  test('Now: priority, then the order the bots came in', () => {
    expect(orderLane(cards, 'now').map(c => c.bot)).toEqual(['helperbot', 'researchbot', 'codebot'])
  })
  test('Done: newest first', () => {
    expect(orderLane(cards, 'done').map(c => c.id)).toEqual(['T-9', 'T-1'])
  })
  test('a computer on an older version: cards with no priority, no waiting and no Done', () => {
    const old = cardsOf([code])
    expect(old.every(c => c.priority === 'none' && !c.waiting)).toBe(true)
    expect(old.filter(c => c.lane === 'done')).toEqual([])
  })
  test('same ids on two bots stay two cards', () => {
    expect(new Set(cards.map(c => c.key)).size).toBe(cards.length)
  })
})

describe('caps, counts and the filter', () => {
  test('each lane shows its first few; open, all that were listed; the totals are the bots\' own', () => {
    const big = work('bigbot', { queue: Array.from({ length: 20 }, (_, i) => q(`T-${i}`, `Job ${i}`, { position: i + 1 })), counts: { now: 0, queue: 55 } })
    const [, queue] = homeLanes([big])
    expect(queue!.shown).toHaveLength(LANE_SHOWN.queue)
    expect(queue!.hidden).toBe(20 - LANE_SHOWN.queue)
    expect(queue!.total).toBe(55)
    const open = homeLanes([big], { open: new Set(['queue']) })[1]!
    expect(open.shown).toHaveLength(20)
    expect(open.hidden).toBe(0)
  })
  test('one bot only', () => {
    const lanes = homeLanes([helper, research, code], { only: botKey(code) })
    expect(lanes.flatMap(l => l.shown).map(c => c.bot)).toEqual(['codebot', 'codebot'])
    expect(laneTotals([helper, research, code], botKey(code))).toEqual({ now: 1, queue: 1, done: 0 })
  })
  test('the chips: bots with cards, in order, with how many wait on the person; a bot with none is left out', () => {
    const chips = botsOnBoard(cardsOf([helper, work('quietbot'), research, code]))
    expect(chips.map(c => [c.bot, c.host, c.count, c.waiting])).toEqual([['helperbot', undefined, 6, 1], ['researchbot', undefined, 3, 1], ['codebot', 'demo-mac', 2, 0]])
  })
  test('a computer that did not answer is named quietly', () => {
    expect(hostNotes([{ host: 'demo-linux', reachable: false, error: 'did not answer in time' }, { host: 'old-box', reachable: false, error: 'does not share its work queue (older version?)' }, { host: 'demo-mac', reachable: true }]))
      .toEqual(['demo-linux did not answer, so its cards are not shown.', 'old-box is on an older version, so its cards are not shown.'])
    expect(hostNotes(undefined)).toEqual([])
  })
  test('the view is remembered; with nothing chosen, the Feed only when it has something recent, else the Agents list', () => {
    const kv = memoryKV()
    expect(storedHomeView(kv)).toBeNull()
    expect(readHomeView(kv)).toBe('list')
    expect(homeViewFor(null, null)).toBe('list')
    expect(homeViewFor(null, false)).toBe('list')
    expect(homeViewFor(null, true)).toBe('feed')
    writeHomeView(kv, 'board')
    expect(readHomeView(kv)).toBe('board')
    writeHomeView(kv, 'feed')
    expect(homeViewFor(storedHomeView(kv), false)).toBe('feed')
    kv.set('sya:home-view', 'nonsense')
    expect(storedHomeView(kv)).toBeNull()
  })
})

describe('as drawn', () => {
  const peers = [{ name: 'demo-host', ip: '10.0.0.1', port: 4300, self: true }, { name: 'demo-mac', ip: '10.0.0.7', port: 4300 }]
  const html = (w: object, only?: string | null) => renderToStaticMarkup(createElement(HomeBoardView, { work: w, peers, now: Date.parse('2026-12-06T12:00:00Z'), only }))
  const board = { bots: [helper, research], remote: [code], hosts: [{ host: 'demo-linux', reachable: false, error: 'did not answer in time' }] }

  test('three lanes, a bot on every card, the waiting ones marked, the host only for another computer', () => {
    const h = html(board)
    expect(['now', 'queue', 'done'].every(l => h.includes(`data-lane="${l}"`))).toBe(true)
    expect(h.match(/data-testid="card-bot"/g)).toHaveLength(11)
    expect(h.match(/data-waiting="yes"/g)).toHaveLength(2)
    expect(h).toContain('on demo-mac')
    expect(h).not.toContain('on demo-host')
    expect(h).toContain('2</b> waiting on you, first in their lanes.')
    expect(h).toContain('demo-linux did not answer')
  })
  test('more wait on you than are listed: the true number, and how many are here', () => {
    const busy = { ...helper, counts: { ...helper.counts, waiting: 30 } }
    expect(html({ bots: [busy, research] })).toContain('31</b> waiting on you, 2 of them listed here, first in their lanes.')
    expect(html({ bots: [busy, research] }, botKey(research))).toContain('1</b> waiting on you, first in their lanes.')
  })
  test('narrowed to one bot, only its cards; the chips stay', () => {
    const h = html(board, botKey(research))
    expect(h.match(/data-testid="card-bot"/g)).toHaveLength(3)
    expect(h).toContain('data-testid="board-bots"')
  })
  test('nothing anywhere: a plain line, three empty lanes, no chips', () => {
    const h = html({ bots: [work('helperbot')] })
    expect(h).toContain('Nothing on any board yet')
    expect(h).not.toContain('data-testid="board-bots"')
    expect(h.match(/Nothing here/g)).toHaveLength(3)
  })
})
