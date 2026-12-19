// Home's "You said you'd…" line (src/ui/views/HomeView.tsx SaidList), drawn as static markup: the rest of the list
// opens in place from a button and folds again, and a card the due check holds says it is not being asked about.
// Every name is invented.

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SaidList } from '../src/ui/views/HomeView.tsx'

const now = new Date('2026-12-11T09:00:00Z')
const items = [1, 2, 3, 4, 5].map(i => ({ bot: 'helperbot', id: `HELP-${i}`, title: `Thing ${i}`, due: `2026-12-1${i}` }))
const draw = (o: Parameters<typeof SaidList>[0]) => renderToStaticMarkup(createElement(SaidList, o))

describe("Home: You said you'd…", () => {
  test('"Show 2 more" is a button, not dead text; open, it lists all and offers to fold them', () => {
    const shut = draw({ items, now })
    expect(shut.match(/data-testid="said-item"/g)!.length).toBe(3)
    expect(shut).toMatch(/<button[^>]*>Show 2 more<\/button>/)
    const open = draw({ items, now, open: true })
    expect(open.match(/data-testid="said-item"/g)!.length).toBe(5)
    expect(open).toMatch(/<button[^>]*>Show fewer<\/button>/)
    expect(draw({ items: items.slice(0, 3), now })).not.toContain('<button')
  })

  test('a held card says, in plain words, that it is not being asked about', () => {
    const html = draw({ items: [{ ...items[0]!, held: true, asked: '2026-12-10T09:00:00Z' }], now })
    expect(html).toContain('not being asked about')
    expect(html).not.toContain('asked yesterday')
  })
})
