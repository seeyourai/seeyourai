// What a page shows when the computer cannot be reached (src/ui/components/Unreachable.tsx).

import { describe, expect, test } from 'bun:test'
import { Fragment, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ReachFrame } from '../src/ui/components/Unreachable.tsx'

const page = <p>the page</p>
const draw = (down: boolean, seen: boolean, lastAt: number | null = null) =>
  renderToStaticMarkup(<ReachFrame reach={{ down, seen, lastAt, trying: false }}>{page}</ReachFrame>)

describe('unreachable', () => {
  test('reachable: the page alone', () => expect(draw(false, true)).toBe('<p>the page</p>'))

  test('never read: the card instead of the page, with what to check and Try again', () => {
    const html = draw(true, false)
    expect(html).not.toContain('the page')
    for (const words of ['reach this computer', 'on and awake', 'Tailscale', 'Try again', 'goes on by itself']) expect(html).toContain(words)
    expect(html).not.toContain('last answered')
  })

  test('the card says since when, when that is known', () => expect(draw(true, false, Date.now())).toContain('It last answered'))

  test('read earlier: the page stays, under one line', () => {
    const html = draw(true, true, Date.now())
    expect(html).toContain('the page')
    expect(html).toContain('This is from earlier (last answered ')
    expect(html).not.toContain('data-testid="cant-reach"')
  })

  // React keeps what a page holds (its chat, a half-written message, the reading place) only while the page is the same child of the same parent.
  test('the page keeps its place in the tree when the connection goes and comes back', () => {
    const at = (down: boolean) => ReachFrame({ reach: { down, seen: true, lastAt: 1, trying: false }, children: page }) as ReactElement<{ children: unknown[] }>
    for (const down of [false, true]) {
      expect(at(down).type).toBe(Fragment)
      expect(at(down).props.children).toHaveLength(2)
      expect(at(down).props.children[1]).toBe(page)
    }
  })
})
