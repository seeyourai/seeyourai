// Home's search on the page: the address a result opens, and the drawn states. Static markup, not a browser.

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseRoute } from '../src/ui/App.tsx'
import { foundHref } from '../src/ui/chat-search.ts'
import { HomeSearch, HomeSearchResults } from '../src/ui/components/HomeSearch.tsx'
import type { EverySearch } from '../src/ui/useEverySearch.ts'

describe('a result\'s address', () => {
  test('opens the agent\'s chat at the message, odd ids and all', () => {
    const href = foundHref('helperbot', { id: 'a&b=c', thread: 'trip' })
    expect(parseRoute(href)).toMatchObject({ kind: 'bot', bot: 'helperbot', botTab: 'chat', found: { id: 'a&b=c', thread: 'trip' } })
  })
  test('a plain chat address, or half of one, names no message', () => {
    for (const path of ['/bot/helperbot', '/bot/helperbot?msg=a', '/bot/helperbot?thread=trip', '/bot/helperbot/board?msg=a&thread=trip']) {
      expect(parseRoute(path).found).toBeUndefined()
    }
  })
})

const hit = { agent: 'helperbot', thread: 'voice', title: 'Main title', id: 'a1', direction: 'out' as const, ts: '2026-11-03T12:00:00Z', snippet: 'Order the Flour today' }
const draw = (over: Partial<EverySearch>, others = false) => renderToStaticMarkup(createElement(HomeSearchResults, {
  search: { typed: 'flour', query: 'flour', hits: [], status: 'done', more: false, searchedBack: null, older: 'no', ...over } as EverySearch,
  bots: [], others, now: new Date('2026-12-01T00:00:00Z'),
}))

describe('the drawn results', () => {
  test('a match: the agent, the words with the match marked, and no thread title for the main thread', () => {
    const html = draw({ hits: [hit] })
    expect(html).toContain('helperbot')
    expect(html).toContain('>Flour</mark>')
    expect(html).toContain('href="/bot/helperbot?msg=a1&amp;thread=voice"')
    expect(html).not.toContain('Main title')
  })
  test('another thread says its title', () => {
    expect(draw({ hits: [{ ...hit, thread: 'trip', title: 'Trip plans' }] })).toContain('Trip plans')
  })
  test('nothing, searching, failed, too short', () => {
    expect(draw({})).toContain('Nothing found.')
    expect(draw({ status: 'searching' })).toContain('aria-label="Searching"')
    expect(draw({ status: 'failed' })).toContain('Try again')
    expect(draw({ status: 'idle' })).toContain('Type at least 2 letters.')
  })
  test('more: how far back, and Search older', () => {
    const html = draw({ hits: [hit], more: true, searchedBack: '2026-11-03T12:00:00Z' })
    expect(html).toContain('Searched back to Nov 3.')
    expect(html).toContain('Search older')
  })
  test('the other computers line only when there are some', () => {
    expect(draw({}, true)).toContain('Agents on your other computers are not searched.')
    expect(draw({})).not.toContain('other computers')
  })
  test('with an empty field, the rest of Home is shown', () => {
    const html = renderToStaticMarkup(createElement(HomeSearch, { bots: [], children: 'the rest of Home' }))
    expect(html).toContain('Search all chats')
    expect(html).toContain('the rest of Home')
    expect(html).not.toContain('home-search-results')
  })
})
