// "Waiting on you (N)" at the top of an agent's page: the agent's own cards, a link to each, nothing when none.
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// Browser modules by a computed path: the server-side type check must not follow them.
const ui = (f: string) => import(`../src/ui/${f}`)

const { WaitingMenu, WaitingStrip } = (await ui('components/BotWaiting.tsx')) as Record<'WaitingMenu' | 'WaitingStrip', (p: { bot: string; items: unknown[]; open?: boolean }) => unknown>

const card = (id: string, title: string) => ({ bot: 'helperbot', id, title, status: 'To Do', priority: 'none', blocks: 0, updated: '' })
const draw = (items: unknown[], open?: boolean) => renderToStaticMarkup(createElement(WaitingStrip as never, { bot: 'helperbot', items, open }))

describe('the agent page strip', () => {
  test('lists the waiting cards with a link to each, under a count', () => {
    const html = draw([card('TASK-4', 'Pick a watering time'), card('TASK-7', 'Approve the kit list')], true)
    expect(html).toContain('data-testid="bot-waiting-on-you"')
    expect(html).toContain('Waiting on you')
    expect(html).toMatch(/data-testid="disclosure-count"[^>]*>2</)
    expect(html).toContain('href="/bot/helperbot/task/TASK-4"')
    expect(html).toContain('Approve the kit list')
  })
  test('folded it shows the count only; with nothing waiting nothing is drawn', () => {
    const html = draw([card('TASK-4', 'Pick a watering time')])
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('Pick a watering time')
    expect(draw([])).toBe('')
  })
})

describe('the button above the chat on a computer', () => {
  const button = (items: unknown[]) => renderToStaticMarkup(createElement(WaitingMenu as never, { bot: 'helperbot', items }))
  test('says how many wait and opens a menu; with nothing waiting nothing is drawn', () => {
    const html = button([card('TASK-4', 'Pick a watering time'), card('TASK-7', 'Approve the kit list')])
    expect(html).toMatch(/<button[^>]*aria-haspopup="menu"/)
    expect(html).toMatch(/Waiting on you <span[^>]*data-testid="waiting-count"[^>]*>2</)
    expect(button([])).toBe('')
  })
})
