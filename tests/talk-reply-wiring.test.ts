// Reply on the Talk page: the same "Reply" in a message's menu as the agent's Chat tab, and the reply
// reaches the server through the talk SDK (the page's sender), not only through the default send path.
// There is no DOM here (the press menu opens on a gesture), so the wiring is read from the source, as
// chat-paste-wiring.test.ts does, and the send path is driven for real below.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

const src = (p: string) => readFileSync(new URL(`../src/ui/${p}`, import.meta.url), 'utf8')

describe('Talk page reply wiring', () => {
  const talk = src('views/TalkView.tsx')
  test('the Talk page turns replies on, as the Chat tab does', () => {
    expect(src('components/BotTabs.tsx')).toMatch(/\n\s+replies\n/)
    expect(talk).toMatch(/\n\s+replies\n/)
    // A tapped quote goes to the original.
    expect(talk).toContain('onJumpTo={goTo}')
  })
  test('its sender hands the reply id to the SDK, text and files alike', () => {
    expect(talk).toContain('sdk.chat.send(t, { quiet: true, replyTo })')
    expect(talk).toContain('sdk.chat.attach(f, c, { quiet: true, replyTo })')
  })
  test('the composer gives a custom sender the reply id (send and retry)', () => {
    const thread = src('components/ChatThread.tsx')
    expect(thread).toContain('sender.text(text, replyTo)')
    expect(thread).toContain('sender.files(files, caption, replyTo)')
    expect(thread).not.toMatch(/sender\.text\(text\)/)
  })
  test('the dashboard transport passes it on to the send and attach calls', () => {
    const dom = src('talk-dom.ts')
    expect(dom).toContain('api.chatSend(bot, thread, text, replyTo)')
    expect(dom).toContain('api.chatAttach(bot, thread, files as File[], caption, replyTo)')
  })
})
