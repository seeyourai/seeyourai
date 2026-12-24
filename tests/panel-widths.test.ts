// How wide the desktop's resizable panels are, and what a device remembers (ui/panel-widths.ts), and that the
// desktop layout draws a handle for each and a phone draws none (ListSplit.tsx, CanvasPane.tsx).

import { describe, expect, test } from 'bun:test'
import type { ComponentType, ReactNode } from 'react'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { LIST_WIDTH, RIGHT_NOW_WIDTH, clampWidth, rightNowFits, rightNowMax, rightNowOpens, foldCrossing, shouldFoldList, readWidth, resetWidth, saveWidth, toPercent, toPx } from '../src/ui/panel-widths.ts'

describe('panel widths', () => {
  test('nothing saved, or text that is not a number: the default', () => {
    expect(readWidth(memoryKV(), LIST_WIDTH)).toBe(320)
    expect(readWidth(memoryKV({ [LIST_WIDTH.key]: 'wide' }), LIST_WIDTH)).toBe(320)
    expect(readWidth(memoryKV({ [LIST_WIDTH.key]: '  ' }), LIST_WIDTH)).toBe(320)
  })
  test('a width is kept between the minimum and the maximum, so the chat stays readable', () => {
    expect(clampWidth(LIST_WIDTH, 50)).toBe(240)
    expect(clampWidth(LIST_WIDTH, 900)).toBe(480)
    expect(clampWidth(LIST_WIDTH, 301.6)).toBe(302)
    const kv = memoryKV({ [LIST_WIDTH.key]: '5000' })
    expect(readWidth(kv, LIST_WIDTH)).toBe(480)
  })
  test('a drag is saved, and read back; a double-click puts the default back', () => {
    const kv = memoryKV()
    expect(saveWidth(kv, LIST_WIDTH, 400)).toBe(400)
    expect(readWidth(kv, LIST_WIDTH)).toBe(400)
    expect(resetWidth(kv, LIST_WIDTH)).toBe(320)
    expect(readWidth(kv, LIST_WIDTH)).toBe(320)
    expect(readWidth(memoryKV(), RIGHT_NOW_WIDTH)).toBe(300)
    expect(saveWidth(kv, RIGHT_NOW_WIDTH, 360)).toBe(360)
    expect(resetWidth(kv, RIGHT_NOW_WIDTH)).toBe(300)
  })
  test('px and percent of a group agree', () => {
    expect(toPercent(320, 1280)).toBe(25)
    expect(toPx(25, 1280)).toBe(320)
    expect(toPercent(100, 0)).toBe(0)
  })
})

describe('a wide pane folds the left list', () => {
  test('past 60% of the window, and not at exactly 60%', () => {
    expect(shouldFoldList(700, 1200)).toBe(false)
    expect(shouldFoldList(720, 1200)).toBe(false)
    expect(shouldFoldList(721, 1200)).toBe(true)
    expect(shouldFoldList(500, 0)).toBe(false)
  })
  test('folds once per crossing; shrinking never unfolds; a re-cross folds again', () => {
    let over = false
    const run = (px: number) => { const r = foldCrossing(over, px, 1000); over = r.over; return r.fold }
    expect([400, 550, 650, 700, 800].map(run)).toEqual([false, false, true, false, false])
    expect(run(500)).toBe(false) // shrinks: nothing to do
    expect(run(650)).toBe(true) // crosses again
  })
})

describe('the desktop layout draws its handles', async () => {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const ui = (f: string) => import(`../src/ui/${f}`)
  const { SidebarProvider } = (await ui('components/ui/sidebar.tsx')) as { SidebarProvider: ComponentType<{ children?: ReactNode }> }
  const { ListSplit } = (await ui('components/ListSplit.tsx')) as { ListSplit: ComponentType<{ wide?: boolean; sidebar: ReactNode; children: ReactNode }> }
  const draw = () => renderToStaticMarkup(createElement(SidebarProvider, null,
    createElement(ListSplit, { wide: true, sidebar: createElement('nav', null, 'list'), children: createElement('main', null, 'page') })))

  test('wide: a handle you can focus sits between the list and the page', () => {
    const h = draw()
    expect(h).toContain('role="separator"')
    expect(h).toContain('aria-label="Resize the agent list"')
    expect(h).toContain('tabindex="0"')
    expect(h).toContain('list')
    expect(h).toContain('page')
  })
  test('a phone: no column, no handle; the page is drawn as it was', () => {
    const h = renderToStaticMarkup(createElement(SidebarProvider, null,
      createElement(ListSplit, { wide: false, sidebar: createElement('nav', null, 'list'), children: createElement('main', null, 'page') })))
    expect(h).not.toContain('separator')
    expect(h).not.toContain('Resize')
    expect(h).toContain('<nav>list</nav><main>page</main>')
  })
})

describe('Right now can be dragged wide', () => {
  test('the chat keeps 480px, or a fifth of the row when that is more', () => {
    expect(rightNowMax(1000)).toBe(520)
    expect(rightNowMax(1400)).toBe(1400 - 480)
    expect(rightNowMax(3000)).toBe(2400)
  })
  test('a tiny row never goes under the pane minimum', () => {
    expect(rightNowMax(400)).toBe(RIGHT_NOW_WIDTH.min)
  })
  test('a remembered wide width is read back, and the shrunk window clamps it', () => {
    const kv = memoryKV()
    expect(saveWidth(kv, RIGHT_NOW_WIDTH, 900)).toBe(900)
    expect(readWidth(kv, RIGHT_NOW_WIDTH)).toBe(900)
    expect(clampWidth({ ...RIGHT_NOW_WIDTH, max: rightNowMax(1000) }, readWidth(kv, RIGHT_NOW_WIDTH))).toBe(520)
    expect(resetWidth(kv, RIGHT_NOW_WIDTH)).toBe(300)
  })
})

describe('when Right now opens', () => {
  test('by itself only when the chat keeps 720px beside the default panel', () => {
    expect(rightNowOpens(1020, null)).toBe(true)
    expect(rightNowOpens(1019, null)).toBe(false)
  })
  test("the owner's choice wins wherever there is room", () => {
    expect(rightNowOpens(800, 'open')).toBe(true)
    expect(rightNowOpens(1600, 'closed')).toBe(false)
  })
  test('never beside a chat that would go under 480px, whatever was chosen', () => {
    expect(rightNowFits(720)).toBe(true)
    expect(rightNowFits(719)).toBe(false)
    expect(rightNowOpens(719, 'open')).toBe(false)
    for (const row of [720, 800, 1000, 1600]) expect(row - rightNowMax(row)).toBeGreaterThanOrEqual(480)
  })
})
