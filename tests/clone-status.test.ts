// A clone's row says what it does (working / idle for how long / needs you), Home lists a clone that waits for an
// answer under "Waiting on you", and the "is waiting" line the harness writes is never read as the clone's answer.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { cloneStatus, clonesNeedingYou } from '../src/ui/clones.ts'
import { turnView, turnsOf, type TurnLine } from '../src/ui/chat-turns.ts'

// Imported by a computed name: these are browser files, outside the test tsconfig's libs.
const ui = (f: string) => import(`../src/ui/${f}`)
const { WaitingList } = (await ui('views/HomeView.tsx')) as { WaitingList: (p: { items: unknown[]; clones?: unknown[]; open?: boolean }) => ReactElement }

const NOW = Date.UTC(2026, 11, 2, 15, 0)
const H = 3_600_000

describe('a clone row says what it is doing', () => {
  test('working is working; idle says for how long since its last activity; waiting says needs you', () => {
    expect(cloneStatus({ created: NOW - 9 * H, working: true, lastActivityAt: NOW }, NOW)).toEqual({ kind: 'working', label: 'working' })
    expect(cloneStatus({ created: NOW - 9 * H, working: false, lastActivityAt: NOW - 3 * H - 60_000 }, NOW)).toEqual({ kind: 'idle', label: 'idle 3h' })
    expect(cloneStatus({ created: NOW - 9 * H, working: false, lastActivityAt: NOW - 25 * H }, NOW).label).toBe('idle 1d')
    expect(cloneStatus({ created: NOW - 9 * H, working: false, waitingForAnswer: true }, NOW)).toEqual({ kind: 'needs-you', label: 'needs you' })
  })
  test('idle counts from the newest chat line, and from its start when nothing else is known', () => {
    expect(cloneStatus({ created: NOW - 9 * H, working: false, lastActivityAt: NOW - 5 * H, lastChat: { ts: new Date(NOW - 20 * 60_000).toISOString() } }, NOW).label).toBe('idle 20m')
    expect(cloneStatus({ created: NOW - 2 * H, working: false }, NOW).label).toBe('idle 2h')
  })
  test('an older server that sends no liveness is not shown as working', () => {
    expect(cloneStatus({ created: NOW - H }, NOW)).toEqual({ kind: 'unknown', label: '' })
  })
})

describe('Home lists a clone that waits for an answer', () => {
  const c = (id: string, extra: object = {}) => ({ id, agent: 'helperbot', task: 'Order the fittings', state: 'running', created: NOW, address: `helperbot+${id}`, thread: id, ...extra })
  test('only running clones that wait are picked', () => {
    const picked = clonesNeedingYou([c('i-aaaaaaaa', { waitingForAnswer: true }), c('i-bbbbbbbb'), c('i-cccccccc', { waitingForAnswer: true, state: 'ended' })])
    expect(picked.map(x => x.id)).toEqual(['i-aaaaaaaa'])
  })
  test('under "Waiting on you", a tap opens that clone\'s chat', () => {
    const html = renderToStaticMarkup(createElement(WaitingList, { open: true, items: [], clones: [c('i-aaaaaaaa', { waitingForAnswer: true })] }))
    expect(html).toContain('Waiting on you')
    expect(html).toContain('data-testid="waiting-clone"')
    expect(html).toContain('href="/bot/helperbot/clone/i-aaaaaaaa"')
    expect(renderToStaticMarkup(createElement(WaitingList, { items: [], clones: [] }))).toBe('')
  })
})

describe('the "is waiting" line is not an answer', () => {
  const T0 = Date.UTC(2026, 10, 2, 9, 0)
  const iso = (ms: number) => new Date(ms).toISOString()
  const lines: TurnLine[] = [
    { id: 'a', direction: 'in', text: 'order the fittings', ts: iso(T0) },
    { id: 'b', direction: 'out', text: '[See Your AI] Clone i-063dabcd is waiting on a permission prompt on its screen.', ts: iso(T0 + 25 * 60_000) },
  ]
  test('no "Done in" for that turn', () => {
    const { turns } = turnsOf(lines)
    const v = turnView(turns[0]!, { working: false, latest: true, now: T0 + 40 * 60_000 })
    expect(v?.header ?? '').not.toContain('Done')
  })
  test('after a real answer, the line does not move the end of the turn', () => {
    const withAnswer: TurnLine[] = [lines[0]!, { id: 'r', direction: 'out', text: 'Looking.', ts: iso(T0 + 2 * 60_000) }, lines[1]!]
    const { turns } = turnsOf(withAnswer)
    expect(turnView(turns[0]!, { working: false, latest: true, now: T0 + 40 * 60_000 })?.header).toBe('Done in 2 min')
  })
})
