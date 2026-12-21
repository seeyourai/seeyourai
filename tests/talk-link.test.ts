// Talk is the way in to a bot: tapping one opens its Talk page (`/talk?bot=X`), one view, and a
// bot on a computer that is not answering says why instead. An old address that named a view
// (`?mode=talk|chat`) still opens Talk, on that bot.
// (A bot's own page and its tabs: bot-tabs.test.ts. Home's rows: home.test.ts.)

import { describe, expect, test } from 'bun:test'
import { botChat } from '../src/ui/bot-chat.ts'
import { callHref, talkHref, wantsCall, withoutCall } from '../src/lib/core/links.ts'
import { chooseTalkBot } from '../src/ui/talk-bot.ts'

// Imported by a computed name: these are browser files, outside the test tsconfig's libs.
const ui = (f: string) => import(`../src/ui/${f}`)
const { parseRoute } = (await ui('App.tsx')) as { parseRoute(p: string): { kind: string; tab: string } }

/** What the Talk page makes of an address: its route and the bot it talks to. */
function opened(href: string, remembered: { bot?: string } = {}) {
  const query = href.split('?')[1] ?? ''
  const { bot } = chooseTalkBot({ query: new URLSearchParams(query).get('bot'), stored: remembered.bot ?? null, bots: null })
  return { route: parseRoute(href), bot }
}

describe('the Talk link', () => {
  test('opens the Talk page on that bot, whatever this device last talked to', () => {
    const o = opened(talkHref('helperbot'), { bot: 'researchbot' })
    expect(o.route).toMatchObject({ kind: 'tab', tab: 'talk' })
    expect(o.bot).toBe('helperbot')
  })
  test('names no view: there is one', () => {
    expect(talkHref('a&b')).toBe('/talk?bot=a%26b')
    expect(new URLSearchParams(talkHref('a&b').split('?')[1]).has('mode')).toBe(false)
  })
  test('a bot on another computer keeps its @host through the address', () => {
    const href = talkHref('codebot@demo-mac')
    expect(href).toBe('/talk?bot=codebot%40demo-mac')
    expect(opened(href).bot).toBe('codebot@demo-mac')
  })
  test('an old address with ?mode= still opens Talk on its bot', () => {
    for (const m of ['chat', 'talk', 'bogus']) {
      const o = opened(`/talk?bot=helperbot&mode=${m}`)
      expect(o.route).toMatchObject({ kind: 'tab', tab: 'talk' })
      expect(o.bot).toBe('helperbot')
    }
  })
})

describe("where tapping a bot goes", () => {
  test('a bot here: its Talk page', () => {
    expect(botChat({ bot: 'helperbot', host: 'demo-host', local: true })).toEqual({ href: talkHref('helperbot') })
  })
  test('a bot on a computer that answers: its Talk page, here, by its bot@host address', () => {
    expect(botChat({ bot: 'codebot', host: 'demo-mac', local: false, reachable: true })).toEqual({ href: talkHref('codebot@demo-mac') })
  })
  test('a computer that is not answering, or not known: no link, a reason', () => {
    const off = botChat({ bot: 'buildbot', host: 'demo-linux', local: false, reachable: false })
    expect(off.href).toBeUndefined()
    expect(off.why).toContain('demo-linux is not answering')
    expect(botChat({ bot: 'buildbot', local: false }).why).toContain('not known')
  })
})

describe('the call marker', () => {
  test('callHref is the Talk address plus call=1, for a bot here or on another computer', () => {
    expect(callHref('helperbot')).toBe('/talk?bot=helperbot&call=1')
    expect(callHref('codebot@demo-mac')).toBe('/talk?bot=codebot%40demo-mac&call=1')
    expect(opened(callHref('helperbot')).bot).toBe('helperbot')
  })
  test('wantsCall reads it; withoutCall takes only it off', () => {
    expect(wantsCall('bot=a&call=1')).toBe(true)
    expect(wantsCall('bot=a')).toBe(false)
    expect(wantsCall('bot=a&call=0')).toBe(false)
    expect(withoutCall(callHref('codebot@demo-mac'))).toBe(talkHref('codebot@demo-mac'))
    expect(withoutCall('/talk?bot=a&call=1&x=2')).toBe('/talk?bot=a&x=2')
    expect(withoutCall('/talk?call=1')).toBe('/talk')
    expect(withoutCall('/talk?bot=a')).toBe('/talk?bot=a')
  })
})
