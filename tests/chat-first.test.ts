// Chat is the way in to a bot: every bot card and every bot page links to that bot's chat, the
// Talk page in its chat view (`/talk?bot=X&mode=chat`), and a bot on a computer that is not
// answering says why instead.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { botChat } from '../src/ui/bot-chat.ts'
import { chatHref, talkModeOf } from '../src/ui/links.ts'
import { chooseTalkBot } from '../src/ui/talk-bot.ts'

// Imported by a computed name: these are browser files, outside the test tsconfig's libs.
const ui = (f: string) => import(`../src/ui/${f}`)
const { parseRoute } = (await ui('App.tsx')) as { parseRoute(p: string): { kind: string; tab: string } }
type CardBot = { bot: string; host: string; local: boolean; reachable?: boolean }
const { BotCardActions } = (await ui('views/FleetView.tsx')) as { BotCardActions: (p: { b: CardBot }) => ReactElement }
const { TalkToBot } = (await ui('views/BotPage.tsx')) as { TalkToBot: (p: { bot: string }) => ReactElement }

/** What the Talk page makes of an address: its route, the bot it talks to and the view it opens in. */
function opened(href: string, remembered: { bot?: string; mode?: 'talk' | 'chat' } = {}) {
  const query = href.split('?')[1] ?? ''
  const { bot } = chooseTalkBot({ query: new URLSearchParams(query).get('bot'), stored: remembered.bot ?? null, bots: null })
  return { route: parseRoute(href), bot, mode: talkModeOf(query) ?? remembered.mode ?? 'talk' }
}

const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map(m => m[1]!.replaceAll('&amp;', '&'))

describe('the chat link', () => {
  test("opens the Talk page in chat, on that bot, whatever this device last chose", () => {
    const o = opened(chatHref('helperbot'), { bot: 'researchbot', mode: 'talk' })
    expect(o.route).toMatchObject({ kind: 'tab', tab: 'talk' })
    expect(o.bot).toBe('helperbot')
    expect(o.mode).toBe('chat')
  })
  test('a bot on another computer keeps its @host through the address', () => {
    const href = chatHref('codebot@demo-m1')
    expect(href).toBe('/talk?bot=codebot%40demo-m1&mode=chat')
    expect(opened(href).bot).toBe('codebot@demo-m1')
  })
  test('without ?mode the device keeps its own choice', () => {
    expect(opened('/talk?bot=helperbot', { mode: 'talk' }).mode).toBe('talk')
    expect(opened('/talk?bot=helperbot&mode=bogus', { mode: 'talk' }).mode).toBe('talk')
    expect(opened('/talk?bot=helperbot&mode=talk', { mode: 'chat' }).mode).toBe('talk')
  })
})

describe('where a bot card\'s Chat goes', () => {
  test('a bot here: its chat', () => {
    expect(botChat({ bot: 'helperbot', host: 'demo-host', local: true })).toEqual({ href: chatHref('helperbot') })
  })
  test('a bot on a computer that answers: its chat, here, by its bot@host address', () => {
    expect(botChat({ bot: 'codebot', host: 'demo-m1', local: false, reachable: true })).toEqual({ href: chatHref('codebot@demo-m1') })
  })
  test('a computer that is not answering, or not known: no link, a reason', () => {
    const off = botChat({ bot: 'buildbot', host: 'demo-linux', local: false, reachable: false })
    expect(off.href).toBeUndefined()
    expect(off.why).toContain('demo-linux is not answering')
    expect(botChat({ bot: 'buildbot', local: false }).why).toContain('not known')
  })
})

describe('the buttons', () => {
  test('a card has one Chat button, to that bot\'s chat', () => {
    const html = renderToStaticMarkup(createElement(BotCardActions, { b: { bot: 'helperbot', host: 'demo-host', local: true } }))
    expect(html).toContain('Chat')
    expect(hrefs(html)).toEqual(['/talk?bot=helperbot&mode=chat'])
  })
  test('an offline computer\'s card says why, and has no button', () => {
    const html = renderToStaticMarkup(createElement(BotCardActions, { b: { bot: 'buildbot', host: 'demo-linux', local: false, reachable: false } }))
    expect(hrefs(html)).toEqual([])
    expect(html).toContain('demo-linux is not answering')
  })
  test('a bot page: Chat is the main button, Terminal the second', () => {
    const html = renderToStaticMarkup(createElement(TalkToBot, { bot: 'helperbot' }))
    expect(hrefs(html)).toEqual(['/talk?bot=helperbot&mode=chat', '/terminal?bot=helperbot'])
    expect(html).toMatch(/class="btn chat-cta"[^>]*>💬 Chat</)
    expect(html).toMatch(/class="btn ghost"[^>]*>Terminal</)
    expect(html).not.toContain('Open terminal')
  })
})
