// Under a message on a computer (components/ChatThread.tsx `wide`): the time and the tick at once; the channel, the surface,
// the device and who on hover and while the row has the keyboard's focus. Another channel is always said.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const ui = (f: string) => import(`../src/ui/${f}`)
const { MessageRow, TelegramBubble } = (await ui('components/ChatThread.tsx')) as Record<'MessageRow' | 'TelegramBubble', (p: Record<string, unknown>) => ReactElement>
const { TurnBlock } = (await ui('components/ChatTurn.tsx')) as { TurnBlock: (p: Record<string, unknown>) => ReactElement }

const no = () => {}
const on = { onOpen: no, onBroken: no, onLoad: no }
const LINE = { id: 'm-1', ts: '2026-12-02T14:53:00Z', direction: 'in', text: 'Water the tomatoes', surface: 'computer', device: 'Demo laptop · Chrome on Linux', receipt: { delivered: '2026-12-02T14:53:01Z' } }
const row = (o: Record<string, unknown> = {}, line: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(MessageRow, {
  bot: 'helperbot', line: { ...LINE, ...line }, text: 'Water the tomatoes', canReact: false, picking: false, links: false, youLabel: 'you', botLabel: 'helperbot', tags: ['web'], wide: true,
  onRetry: no, onDiscard: no, onReact: no, onPicker: no, ...on, ...o,
}))
/** The line under the message without its hover part, and that part. */
const parts = (html: string) => {
  const under = html.slice(html.indexOf('data-testid="chat-under"'))
  const start = under.indexOf('<span class="chat-more"')
  let end = start, depth = 0
  for (const m of under.slice(start).matchAll(/<(\/?)span\b/g)) { depth += m[1] ? -1 : 1; end = start + m.index + 7; if (!depth) break }
  return { shown: under.slice(0, start) + under.slice(end), more: under.slice(start, end) }
}

describe('under a message on a computer', () => {
  test('the time and the tick show; the channel, the surface, the device and who are the hover part', () => {
    const { shown, more } = parts(row())
    expect(shown).toMatch(/\d:53/)
    expect(shown).toContain('chat-ticks')
    for (const word of ['Web', 'computer', 'Demo laptop', 'you']) { expect(more).toContain(word); expect(shown).not.toContain(word) }
  })
  test('a message from another channel says so at once', () => {
    const { shown, more } = parts(row({ tags: ['web', 'telegram'] }))
    expect(shown).toContain('Telegram')
    expect(more).toContain('Web')
    const telegram = parts(renderToStaticMarkup(createElement(TelegramBubble, { bot: 'helperbot', item: { id: 't', ts: LINE.ts, direction: 'in', text: 'Hi', source: 'telegram' }, youLabel: 'you', botLabel: 'helperbot', wide: true, ...on })))
    expect(telegram.shown).toContain('Telegram')
    expect(telegram.more).toContain('you')
  })
  test("another person's words are named at once", () => {
    expect(parts(row({ youLabel: 'Demo job', whoShown: true })).shown).toContain('Demo job')
  })
  test('the hover part shows on hover and on keyboard focus, and always where there is no hover', () => {
    const css = readFileSync('src/ui/styles.css', 'utf8')
    expect(css).toMatch(/\.chat-more \{[^}]*opacity: 0/)
    expect(css).toMatch(/\.chat-row:hover \.chat-more, \.chat-row:focus-within \.chat-more \{ opacity: 1; \}/)
    expect(css).toMatch(/@media \(hover: none\) \{ \.chat-more \{ opacity: 1; \} \}/)
    // Focus has somewhere to land: the tick is a button.
    expect(parts(row()).shown).toMatch(/<button[^>]*chat-ticks/)
  })
  test('a phone keeps the line inside the bubble, all of it', () => {
    const html = row({ wide: false })
    expect(html).not.toContain('chat-under')
    for (const word of ['Web', 'computer', 'Demo laptop']) expect(html.slice(html.indexOf('chat-meta'))).toContain(word)
  })
})

describe('Made in this turn', () => {
  const made = [{ kind: 'image', name: 'North bed.png', url: '/a.png' }, { kind: 'file', name: 'schedule.csv', url: '/b.csv' }]
  const view = { state: 'done', words: 'Done in 6 min', spoken: 'Done', made }
  const draw = (wide: boolean) => renderToStaticMarkup(createElement(TurnBlock, { view, rows: made, wide, turn: { id: 'a', asks: [], answers: [] }, label: 'helperbot', onOpen: no }))
  test('on a computer the pictures are thumbnails side by side and other files stay a list, with no box round the turn', () => {
    const html = draw(true)
    expect(html).toMatch(/flex-wrap[^>]*><button[^>]*title="North bed.png"[^>]*><img/)
    expect(html).toContain('schedule.csv')
    expect(html).not.toContain('rounded-card')
  })
  test('a phone keeps the box and one row each', () => {
    expect(draw(false)).toContain('rounded-card')
    expect(draw(false)).not.toContain('flex-wrap gap-2 px-1')
  })
})
