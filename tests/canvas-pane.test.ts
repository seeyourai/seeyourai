// The canvas on the page: hidden while empty (the page is exactly as before), shown when the bot
// has put something up, closed until the bot changes it, and drawn in embed mode for a view.
// Over the page's store (ui/canvas/store.ts) and server-rendered markup, so no browser is needed;
// tools/media/scenes/canvas.ts looks at the same page in a real one.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { applyClear, applyShow, emptyCanvas, type CanvasState } from '../src/lib/channels/canvas.ts'

// Browser modules are loaded by a computed path: the server-side type check (tsconfig.json has no
// DOM lib) must not follow them, and tsconfig.ui.json does not include tests.
const ui = (f: string) => import(`../src/ui/${f}`)
const { createCanvasStore, readClosed, shown, writeClosed, CLOSED_KEY, canvasStore } = (await ui('canvas/store.ts')) as typeof import('../src/ui/canvas/store.ts')
const { isEmbed, keepEmbed } = (await ui('embed.ts')) as typeof import('../src/ui/embed.ts')
const { CanvasCard } = (await ui('canvas/CanvasPane.tsx')) as { CanvasCard: (p: { bot: string | null; thread: string }) => ReactElement | null }

const T0 = new Date('2026-12-05T10:00:00.000Z')
const state = (bot: string, input: object, prev?: CanvasState, now = T0): CanvasState => {
  const r = applyShow(prev ?? emptyCanvas(bot), input, now)
  if (!r.ok) throw new Error(r.error)
  return r.state
}
const A2UI = [
  { version: '1.0', createSurface: { surfaceId: 's1' } },
  { version: '1.0', updateComponents: { surfaceId: 's1', components: [{ id: 'root', component: 'Text', text: 'hi' }] } },
]
const draw = (bot: string) => renderToStaticMarkup(createElement(CanvasCard, { bot, thread: 'voice' }))

describe('showing and closing', () => {
  test('nothing shows until the bot has put something up, and not after a clear', () => {
    const store = createCanvasStore(memoryKV())
    expect(shown(store.get('helperbot'), 0)).toBe(false)
    store.publish('helperbot', emptyCanvas('helperbot'))
    expect(shown(store.get('helperbot'), store.closedRev('helperbot'))).toBe(false)
    const s1 = state('helperbot', { view: '/schedules' })
    store.publish('helperbot', s1)
    expect(shown(store.get('helperbot'), store.closedRev('helperbot'))).toBe(true)
    store.publish('helperbot', applyClear(s1, T0))
    expect(shown(store.get('helperbot'), store.closedRev('helperbot'))).toBe(false)
  })
  test('closing hides it until the bot shows something new, and is remembered on this device, per bot', () => {
    const kv = memoryKV()
    const store = createCanvasStore(kv)
    const s1 = state('helperbot', { view: '/schedules' })
    store.publish('helperbot', s1)
    store.publish('otherbot', state('otherbot', { view: '/schedules' }))
    store.close('helperbot')
    expect(shown(store.get('helperbot'), store.closedRev('helperbot'))).toBe(false)
    expect(shown(store.get('otherbot'), store.closedRev('otherbot'))).toBe(true)
    // a page reload: a new store over the same device storage
    const again = createCanvasStore(kv)
    again.publish('helperbot', s1)
    expect(shown(again.get('helperbot'), again.closedRev('helperbot'))).toBe(false)
    // the bot changes it
    again.publish('helperbot', state('helperbot', { view: '/activity' }, s1, new Date(T0.getTime() + 1000)))
    expect(shown(again.get('helperbot'), again.closedRev('helperbot'))).toBe(true)
  })
  test('an older frame (one that crossed a newer on its way) does not replace a newer state', () => {
    const store = createCanvasStore(memoryKV())
    const s1 = state('helperbot', { view: '/schedules' })
    const s2 = state('helperbot', { view: '/activity' }, s1, new Date(T0.getTime() + 1000))
    let changes = 0
    store.subscribe(() => { changes++ })
    store.publish('helperbot', s2)
    store.publish('helperbot', s1)
    store.publish('helperbot', s2)
    expect(store.get('helperbot')).toBe(s2)
    expect(changes).toBe(1)
  })
  test('the closed list is small and tolerates junk in storage', () => {
    const kv = memoryKV({ [CLOSED_KEY]: 'not json' })
    expect(readClosed(kv, 'helperbot')).toBe(0)
    for (let i = 0; i < 40; i++) writeClosed(kv, `bot${i}`, i)
    expect(Object.keys(JSON.parse(kv.get(CLOSED_KEY)!))).toHaveLength(20)
  })
})

describe('the pane (a desktop\'s Card; a phone\'s sheet is the same content in a Sheet)', () => {
  test('empty: nothing is drawn at all', () => {
    expect(draw('emptybot')).toBe('')
    canvasStore.publish('emptybot', emptyCanvas('emptybot'))
    expect(draw('emptybot')).toBe('')
    expect(renderToStaticMarkup(createElement(CanvasCard, { bot: null, thread: 'voice' }))).toBe('')
  })
  test('a view: a frame of this dashboard in embed mode, with the title, who and when', () => {
    canvasStore.publish('viewbot', state('viewbot', { view: '/bot/viewbot/board', title: 'The board' }))
    const html = draw('viewbot')
    expect(html).toContain('data-slot="card"')
    expect(html).toContain('canvas-pane')
    expect(html).toContain('The board')
    expect(html).toContain('viewbot ·')
    expect(html).toContain('<iframe')
    expect(html).toContain('src="/bot/viewbot/board?embed=1"')
    expect(html).toContain('sandbox="allow-same-origin allow-scripts allow-forms"')
    expect(html).toContain('aria-label="Close the canvas"')
  })
  test('a view whose path is not allowed is not framed, whatever the file said', () => {
    const bad = { ...state('evilbot', { view: '/schedules' }), path: '//evil.example/x' }
    canvasStore.publish('evilbot', bad)
    const html = draw('evilbot')
    expect(html).not.toContain('<iframe')
    expect(html).not.toContain('evil.example')
    expect(html).toContain('Could not draw this')
  })
  test('a2ui: the body is a host for the lazily loaded renderer; the page itself holds none of the payload', () => {
    canvasStore.publish('uibot', state('uibot', { a2ui: A2UI, title: 'Tiles' }))
    const html = draw('uibot')
    expect(html).toContain('Tiles')
    expect(html).toContain('canvas-a2ui')
    expect(html).not.toContain('<iframe')
    expect(html).not.toContain('>hi<') // drawn by the renderer in the browser, never by markup built here
  })
  test('closed: gone; shown again when the bot changes it', () => {
    const s1 = state('closebot', { view: '/schedules' })
    canvasStore.publish('closebot', s1)
    expect(draw('closebot')).toContain('canvas-pane')
    canvasStore.close('closebot')
    expect(draw('closebot')).toBe('')
    canvasStore.publish('closebot', state('closebot', { view: '/activity' }, s1, new Date(T0.getTime() + 1000)))
    expect(draw('closebot')).toContain('canvas-pane')
  })
})

describe('embed mode', () => {
  test('on by `embed=1`, and kept while the page moves about inside the frame', () => {
    expect(isEmbed('?embed=1')).toBe(true)
    expect(isEmbed('day=1&embed=1')).toBe(true)
    expect(isEmbed('?embed=0')).toBe(false)
    expect(isEmbed('')).toBe(false)
    expect(keepEmbed('/activity', '?embed=1')).toBe('/activity?embed=1')
    expect(keepEmbed('/activity?day=2', '?embed=1')).toBe('/activity?day=2&embed=1')
    expect(keepEmbed('/activity#top', '?embed=1')).toBe('/activity?embed=1#top')
    expect(keepEmbed('/activity?embed=1', '?embed=1')).toBe('/activity?embed=1')
    expect(keepEmbed('/activity', '')).toBe('/activity')
    expect(keepEmbed('/activity', '?day=1')).toBe('/activity')
  })
})

describe('pictures and rows', () => {
  test('a canvas picture fills the width and can be tapped to open full size; row tiles stretch', async () => {
    const { ZoomImage, Slot } = (await ui('canvas/a2ui-catalog.tsx')) as { ZoomImage: any; Slot?: any }
    const html = renderToStaticMarkup(createElement(ZoomImage, { src: 'https://img.example/a.png', alt: 'A chart', className: 'w-full h-auto' }))
    expect(html).toContain('<img')
    expect(html).toContain('w-full')
    const slot = renderToStaticMarkup(createElement(Slot, null, 'x'))
    expect(slot).toContain('flex')
    expect(slot).toContain('*:flex-1')
    // The renderer wraps each tile in a display:contents element, so the tile (a grandchild) must grow too, or tiles shrink to their content.
    expect(slot).toContain('*:*:flex-1')
  })
})
