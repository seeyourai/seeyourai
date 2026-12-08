// Which bot the Talk page opens on (src/ui/talk-bot.ts): at once from the address or this
// device, before the bot list arrives; the list only confirms it or asks.

import { describe, expect, test } from 'bun:test'
import { chooseTalkBot } from '../src/ui/talk-bot.ts'

const list = (...names: string[]) => names.map(bot => ({ bot }))

describe('chooseTalkBot', () => {
  test('?bot= wins, list or no list', () => {
    expect(chooseTalkBot({ query: 'a', stored: 'b', bots: null })).toEqual({ bot: 'a', ask: false })
    expect(chooseTalkBot({ query: 'a', stored: 'b', bots: list('b', 'c') })).toEqual({ bot: 'a', ask: false })
  })

  test('before the list arrives, the remembered bot is talked to at once', () => {
    expect(chooseTalkBot({ query: null, stored: 'b', bots: null })).toEqual({ bot: 'b', ask: false })
    expect(chooseTalkBot({ query: null, stored: 'helperbot@demo-mac', bots: null })).toEqual({ bot: 'helperbot@demo-mac', ask: false })
  })

  test('first visit: nothing until the list, then the picker opens', () => {
    expect(chooseTalkBot({ query: null, stored: null, bots: null })).toEqual({ bot: null, ask: false })
    expect(chooseTalkBot({ query: null, stored: '', bots: null })).toEqual({ bot: null, ask: false })
    expect(chooseTalkBot({ query: null, stored: null, bots: list('a', 'b') })).toEqual({ bot: null, ask: true })
  })

  test('the list confirms the remembered bot, or asks when it is gone', () => {
    expect(chooseTalkBot({ query: null, stored: 'b', bots: list('a', 'b') })).toEqual({ bot: 'b', ask: false })
    expect(chooseTalkBot({ query: null, stored: 'gone', bots: list('a', 'b') })).toEqual({ bot: null, ask: true })
  })

  test('one bot needs no question; none has nothing to ask', () => {
    expect(chooseTalkBot({ query: null, stored: null, bots: list('only') })).toEqual({ bot: 'only', ask: false })
    expect(chooseTalkBot({ query: null, stored: 'gone', bots: list('only') })).toEqual({ bot: 'only', ask: false })
    expect(chooseTalkBot({ query: null, stored: null, bots: [] })).toEqual({ bot: null, ask: false })
  })
})
