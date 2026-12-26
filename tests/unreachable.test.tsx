// What a page shows when the computer cannot be reached (src/ui/components/Unreachable.tsx).

import { describe, expect, test } from 'bun:test'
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
})
