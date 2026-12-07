// Card ids in chat: the pure matcher (src/ui/card-ids.ts) and what a message renders with it.

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { splitCardIds, type CardIds } from '../src/ui/card-ids.ts'

// Browser files, imported by a computed name (outside the test tsconfig's libs).
const ui = (f: string) => import(`../src/ui/${f}`)
const { pollStore } = (await ui('shared-poll.ts')) as { pollStore: { prime(key: string, data: unknown): void } }
const { LinkedText } = (await ui('components/LinkedText.tsx')) as { LinkedText: unknown }

const cards: CardIds = { prefix: 'ABC', aliases: ['TASK'] }
const found = (text: string, c: CardIds | null = cards) => splitCardIds(text, c ?? undefined).filter(p => p.kind === 'card').map(p => p.text)
const joined = (text: string, c: CardIds | null = cards) => splitCardIds(text, c ?? undefined).map(p => p.text).join('')

describe('splitCardIds', () => {
  test('a prefix of the bot, in any case, and an earlier one', () => {
    expect(found('see ABC-7 and abc-8, TASK-12 too')).toEqual(['ABC-7', 'abc-8', 'TASK-12'])
  })
  test('an earlier prefix links to the card under the current one', () => {
    expect(splitCardIds('TASK-12', cards)).toEqual([{ kind: 'card', text: 'TASK-12', id: 'ABC-12' }])
  })
  test('not a prefix of the bot: ordinary words stay text', () => {
    expect(found('COVID-19, ISO-8601, UTF-8, DRAFT-3')).toEqual([])
  })
  test('punctuation around it', () => {
    expect(found('(ABC-7), ABC-8. "ABC-9"! ABC-10: done; ABC-11?')).toEqual(['ABC-7', 'ABC-8', 'ABC-9', 'ABC-10', 'ABC-11'])
    expect(found('ABC-7.')).toEqual(['ABC-7'])
  })
  test('a subtask number', () => {
    expect(found('ABC-7.2 is next')).toEqual(['ABC-7.2'])
  })
  test('inside a word, a path, an address or code it is not one', () => {
    expect(found('XABC-7 ABC-7x ABC-7_a ABC-7.md src/ABC-7 a/ABC-7 `ABC-7` #ABC-7 @ABC-7 pre-ABC-7')).toEqual([])
    expect(found('see ABC-7.md')).toEqual([])
  })
  test('an address is split off first, so an id inside it is not linked', async () => {
    const { splitLinks } = await import('../src/ui/chat-links.ts')
    const texts = splitLinks('open https://example.com/ABC-7 then ABC-8').filter(p => p.kind === 'text').flatMap(p => splitCardIds(p.text, cards))
    expect(texts.filter(p => p.kind === 'card').map(p => p.text)).toEqual(['ABC-8'])
  })
  test('only cards that exist, when the board is known', () => {
    const c: CardIds = { ...cards, ids: ['ABC-7', 'ABC-8'] }
    expect(found('ABC-7 ABC-99 TASK-8', c)).toEqual(['ABC-7', 'TASK-8'])
  })
  test('no board: nothing is linked, and the text is whole', () => {
    expect(found('ABC-7', null)).toEqual([])
    expect(joined('ABC-7 hi', null)).toBe('ABC-7 hi')
  })
  test('joined back it is the text', () => {
    const t = 'a ABC-7, (TASK-8) COVID-19 b'
    expect(joined(t)).toBe(t)
  })
})

describe('LinkedText with a bot', () => {
  const board = { exists: true, statuses: [], defaultStatus: 'To Do', doneStatus: 'Done', prefix: 'ABC', prefixAliases: [], tasks: [{ id: 'ABC-7' }] }
  const html = (text: string, bot?: string) => renderToStaticMarkup(createElement(LinkedText as never, { text, links: true, ...(bot ? { bot } : {}) }))

  test('a known card is a link to the bot\'s task page', () => {
    pollStore.prime('board:helperbot', board)
    expect(html('see ABC-7, not ABC-8 or COVID-19', 'helperbot'))
      .toBe('see <a class="chat-link" href="/bot/helperbot/task/ABC-7">ABC-7</a>, not ABC-8 or COVID-19')
  })
  test('the message\'s own bot decides', () => {
    pollStore.prime('board:otherbot', { ...board, prefix: 'ZZZ', tasks: [{ id: 'ZZZ-1' }] })
    expect(html('ABC-7 ZZZ-1', 'otherbot')).toBe('ABC-7 <a class="chat-link" href="/bot/otherbot/task/ZZZ-1">ZZZ-1</a>')
  })
  test('no bot (the Mail view) or links off: no card links', () => {
    expect(html('ABC-7')).toBe('ABC-7')
    expect(renderToStaticMarkup(createElement(LinkedText as never, { text: 'ABC-7', links: false, bot: 'helperbot' }))).toBe('ABC-7')
  })
})
