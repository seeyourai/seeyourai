// The turn block as drawn (components/ChatTurn.tsx) and in a chat (ChatThread `turns`): the header and
// its state, what the turn made, the screen reader's one line, and the chat drawn as before when the
// agent cannot say when it works. The bot list is primed, as a page drawn from known data is.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const ui = (f: string) => import(`../src/ui/${f}`)
const { TurnBlock } = (await ui('components/ChatTurn.tsx')) as { TurnBlock: (p: Record<string, unknown>) => ReactElement }
const { ChatThread } = (await ui('components/ChatThread.tsx')) as { ChatThread: (p: Record<string, unknown>) => ReactElement }
const { pollStore } = await ui('shared-poll.ts')
const turns = await import('../src/ui/chat-turns.ts')

const MIN = 60_000
const iso = (ms: number) => new Date(ms).toISOString()
const PIC = '[attached image: /home/demo/.seeyourai/channels/helperbot/web/attachments/a1b2c3.png | chart.png]'

const block = (lines: Parameters<typeof turns.turnsOf>[0], live: { working?: boolean; now: number; stoppedAt?: number }) => {
  const t = turns.turnsOf(lines).turns[0]!
  const made = turns.madeOf('helperbot', lines.filter(l => t.answers.includes(l.id)).map(l => l.text))
  const view = turns.turnView(t, { working: live.working ?? false, latest: true, now: live.now, ...(live.stoppedAt ? { stoppedAt: live.stoppedAt } : {}) }, made)!
  return renderToStaticMarkup(createElement(TurnBlock, { view, rows: view.made, turn: t, label: 'helperbot', action: 'helperbot is waiting for permission', onOpen: () => {} }))
}

describe('the block', () => {
  const T0 = Date.UTC(2026, 10, 2, 9, 0, 0)
  test('working: a live dot, the clock, what holds it up; the clock is not a live region', () => {
    const html = block([{ id: 'a', direction: 'in', text: 'hi', ts: iso(T0) }], { working: true, now: T0 + 3 * MIN })
    expect(html).toContain('data-state="working"')
    expect(html).toContain('Working for 3 min')
    expect(html).toContain('data-testid="chat-turn-dot"')
    expect(html).toContain('motion-safe:animate-pulse')
    expect(html).toContain('text-info')
    expect(html).toContain('helperbot is waiting for permission')
    // The status region says the state only; the ticking header is outside it.
    expect(html).toMatch(/<span class="sr-only" role="status">Working<\/span>/)
    expect(html).not.toMatch(/role="status"[^>]*>Working for/)
  })
  test('done: the count on the right, then "Made in this turn" with one row per thing, each opening as the chat does', () => {
    const html = block([
      { id: 'a', direction: 'in', text: 'make the chart', ts: iso(T0) },
      { id: 'b', direction: 'out', text: `Here\n${PIC}\nhttps://github.com/demo-org/demo-repo/pull/42`, ts: iso(T0 + 6 * MIN) },
    ], { now: T0 + 7 * MIN })
    expect(html).toContain('Done in 6 min')
    expect(html).toContain('1 picture, 1 pull request')
    expect(html).toContain('Made in this turn')
    expect(html).toMatch(/<button[^>]*data-kind="image"/)
    expect(html).toMatch(/<a[^>]*href="https:\/\/github.com\/demo-org\/demo-repo\/pull\/42"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/)
    expect(html).toContain('src="/api/chat/helperbot/attachments/a1b2c3.png"')
    expect(html).not.toContain('/home/demo')
    // Long names wrap rather than overflow.
    expect(html).toContain('wrap-anywhere')
  })
  test('stopped: the error colour and the reason in plain words', () => {
    const html = block([
      { id: 'a', direction: 'in', text: 'go', ts: iso(T0) },
      { id: 'b', direction: 'out', text: '[See Your AI] The model failed on this. Please send it again.', ts: iso(T0 + 4 * MIN) },
    ], { now: T0 + 5 * MIN })
    expect(html).toContain('data-state="stopped"')
    expect(html).toContain('Stopped after 4 min')
    expect(html).toContain('text-err-text')
    expect(html).toContain('The model failed on this message.')
    // No new buttons in the stopped state: the header (fold out) is the only one.
    expect(html.match(/<button/g)).toHaveLength(1)
  })
  test('the steps are folded away until the header is tapped', () => {
    const html = block([{ id: 'a', direction: 'in', text: 'hi', ts: iso(T0) }], { working: true, now: T0 + MIN })
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('data-testid="chat-turn-steps"')
  })
})

describe('in a chat', () => {
  const now = Date.now()
  const draw = (lines: object[], bots: object[], extra: object = {}) => {
    const previous = pollStore.get('bots').data
    pollStore.prime('bots', { bots })
    try {
      return renderToStaticMarkup(createElement(ChatThread, { bot: 'helperbot', thread: 'voice', lines, live: true, composer: true, turns: {}, ...extra }))
    } finally {
      pollStore.prime('bots', previous)
    }
  }
  const idle = [{ bot: 'helperbot', running: true }]
  const busy = [{ bot: 'helperbot', running: true, working: true }]
  const ask = (at: number, id = 'a') => ({ id, direction: 'in', text: 'Please draw the chart', ts: iso(at) })
  const answer = (at: number, text = 'Here it is.', id = 'b') => ({ id, direction: 'out', text, ts: iso(at) })

  test('a long turn: the answer is inside a "Done" block', () => {
    const html = draw([ask(now - 10 * MIN), answer(now - 4 * MIN)], idle)
    expect(html).toContain('data-testid="chat-turn"')
    expect(html).toContain('Done in 6 min')
    expect(html).toMatch(/data-testid="chat-turn"[\s\S]*Here it is\./)
  })
  test('a quick reply stays a plain bubble', () => {
    const html = draw([ask(now - 2 * MIN), answer(now - 2 * MIN + 15_000)], idle)
    expect(html).not.toContain('data-testid="chat-turn"')
    expect(html).toContain('Here it is.')
  })
  test('working: the block takes the working row\u2019s place, and does not say "is working" twice', () => {
    const html = draw([ask(now - 3 * MIN)], busy)
    expect(html).toContain('data-state="working"')
    expect(html).toContain('Working for 3 min')
    expect(html).not.toContain('helperbot is working…')
    expect(html).not.toContain('data-testid="chat-working"')
  })
  test('stopped: the harness line is the reason, said once', () => {
    const html = draw([ask(now - 10 * MIN), answer(now - 6 * MIN, '[See Your AI] The model failed on this. Please send it again.')], idle)
    expect(html).toContain('Stopped after 4 min')
    expect(html).toContain('The model failed on this message. Please send it again.')
    expect(html).not.toContain('[See Your AI]')
  })
  test('a working turn past the working row\u2019s 15 minutes still says it works', () => {
    expect(draw([ask(now - 40 * MIN)], busy)).toContain('Working for 40 min')
  })
  test('the agent speaking first: no block claims to answer anything', () => {
    const html = draw([answer(now - 20 * MIN, 'Good morning, here is the plan.', 'x')], idle)
    expect(html).not.toContain('data-testid="chat-turn"')
  })
  test('fallback: another tool or an older computer gets today\u2019s row, and no block', () => {
    for (const bots of [[{ bot: 'helperbot', running: true, working: true, harness: 'codex' }], [{ bot: 'helperbot', running: true, working: true, provider: { name: 'ollama' } }]]) {
      const html = draw([ask(now - 3 * MIN)], bots)
      expect(html).not.toContain('data-testid="chat-turn"')
      expect(html).toContain('data-testid="chat-working"')
    }
    const remote = draw([ask(now - 10 * MIN), answer(now - 4 * MIN)], [{ bot: 'helperbot', running: true, remote: { host: 'demo-host', bot: 'helperbot', reachable: true } }])
    expect(remote).not.toContain('data-testid="chat-turn"')
  })
  test('without the `turns` prop the chat is drawn as before', () => {
    const html = draw([ask(now - 10 * MIN), answer(now - 4 * MIN)], idle, { turns: undefined })
    expect(html).not.toContain('data-testid="chat-turn"')
  })
  test('a clone\u2019s chat reads the clone\u2019s own liveness, not its agent\u2019s', () => {
    const clone = { original: 'helperbot', originalLabel: 'helperbot' }
    const working = draw([ask(now - 3 * MIN)], idle, { clone, turns: { working: true } })
    expect(working).toContain('data-state="working"')
    const quiet = draw([ask(now - 10 * MIN), answer(now - 4 * MIN)], busy, { clone, turns: { working: false } })
    expect(quiet).toContain('Done in 6 min')
    // An older server sends no liveness: as before.
    expect(draw([ask(now - 10 * MIN), answer(now - 4 * MIN)], idle, { clone, turns: { working: undefined } })).not.toContain('data-testid="chat-turn"')
  })
})
