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
const { createCanvasStore, readClosed, writeClosed, CLOSED_KEY, canvasStore } = (await ui('canvas/store.ts')) as typeof import('../src/ui/canvas/store.ts')
const nav = (await ui('canvas/navigation.ts')) as {
  mayNavigate(o: { bot: string | null; sender: string; path: string; here: string; embed: boolean }): boolean
  acceptNavigation(bot: string, now: number): boolean
  canGoBackToChat(): boolean
  NAVIGATION_GAP_MS: number
}
const { isEmbed, keepEmbed } = (await ui('embed.ts')) as typeof import('../src/ui/embed.ts')
const { CanvasCard } = (await ui('canvas/CanvasPane.tsx')) as { CanvasCard: (p: { bot: string | null; thread: string }) => ReactElement | null }

// The page's own store reads the real clock, so these canvases are made now (a days-old one would not open by itself: presence.ts).
const T0 = new Date()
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
    expect(store.visible('helperbot')).toBe(false)
    store.publish('helperbot', emptyCanvas('helperbot'))
    expect(store.visible('helperbot')).toBe(false)
    const s1 = state('helperbot', { view: '/schedules' })
    store.publish('helperbot', s1)
    expect(store.visible('helperbot')).toBe(true)
    store.publish('helperbot', applyClear(s1, T0))
    expect(store.visible('helperbot')).toBe(false)
  })
  test('closing hides it until the bot shows something new, and is remembered on this device, per bot', () => {
    const kv = memoryKV()
    const store = createCanvasStore(kv)
    const s1 = state('helperbot', { a2ui: A2UI })
    const patch = state('helperbot', { a2ui: [
      { version: '1.0', updateDataModel: { surfaceId: 's1', value: { count: 2 } } },
    ] }, s1, new Date(T0.getTime() + 1000))
    store.publish('helperbot', s1)
    expect(store.sheet('helperbot')?.snap).toBe('half')
    store.publish('otherbot', state('otherbot', { view: '/schedules' }))
    store.close('helperbot')
    store.publish('helperbot', s1)
    store.publish('helperbot', patch)
    expect(store.visible('helperbot')).toBe(false)
    expect(store.visible('otherbot')).toBe(true)
    // a page reload: a new store over the same device storage
    const again = createCanvasStore(kv)
    again.publish('helperbot', patch)
    expect(again.visible('helperbot')).toBe(false)
    // the bot changes it
    const next = state('helperbot', { view: '/activity' }, patch, new Date(T0.getTime() + 2000))
    again.publish('helperbot', next)
    expect(again.visible('helperbot')).toBe(true)
    expect(again.sheet('helperbot')?.snap).toBe('half')
    again.setSheet('helperbot', 'peek')
    again.publish('helperbot', next)
    expect(again.sheet('helperbot')?.snap).toBe('peek')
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
  test('the live browser renders with enabled shadcn buttons docked above it', () => {
    const bot = 'helperbot'
    const browser = state(bot, {
      view: 'browser',
      controls: [{ id: 'prev', label: 'Prev' }, { id: 'next', label: 'Next', variant: 'primary' }],
    })
    canvasStore.publish(bot, browser)
    const html = draw(bot)
    expect(html).toMatch(/<button(?![^>]*\sdisabled=)[^>]*data-slot="button"[^>]*data-variant="outline"[^>]*>Prev<\/button>/)
    expect(html).toMatch(/<button(?![^>]*\sdisabled=)[^>]*data-slot="button"[^>]*data-variant="default"[^>]*>Next<\/button>/)
    expect(html).toContain('canvas-browser')
    expect(html.indexOf('aria-label="Agent controls"')).toBeLessThan(html.indexOf('canvas-browser'))
    canvasStore.publish(bot, state(bot, { view: 'browser', controls: [] }, browser))
    expect(draw(bot)).toContain('canvas-browser')
    expect(draw(bot)).not.toContain('aria-label="Agent controls"')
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

describe('closing survives a host that started over', () => {
  const closedAt = (bot: string, kv = memoryKV()) => {
    const store = createCanvasStore(kv)
    store.publish(bot, state(bot, { view: '/schedules' }))
    store.close(bot)
    return { store, kv }
  }
  test('a new item at the same epoch, after canvas.json was lost, shows', () => {
    const { store } = closedAt('helperbot')
    expect(store.visible('helperbot')).toBe(false)
    // The host starts over: rev and epoch count from 1 again, later in time.
    store.publish('helperbot', state('helperbot', { view: '/activity' }, undefined, new Date(T0.getTime() + 60_000)))
    expect(store.get('helperbot')!.epoch).toBe(1)
    expect(store.visible('helperbot')).toBe(true)
  })
  test('an in-place update of the closed item stays closed', () => {
    const { store } = closedAt('helperbot')
    const s = store.get('helperbot')!
    const update = { ...s, rev: s.rev + 1, ts: new Date(T0.getTime() + 1000).toISOString() }
    store.publish('helperbot', update)
    expect(store.visible('helperbot')).toBe(false)
  })
  test('a dismissal saved as a bare number, or an object without rev, is still honored', () => {
    const s = state('helperbot', { view: '/schedules' })
    expect(createCanvasStore(memoryKV({ [CLOSED_KEY]: JSON.stringify({ helperbot: 1 }) })).visible('helperbot')).toBe(false)
    const old = memoryKV({ [CLOSED_KEY]: JSON.stringify({ helperbot: { epoch: s.epoch, ts: s.ts } }) })
    expect(readClosed(old, 'helperbot')).toEqual({ epoch: s.epoch, ts: s.ts })
    const store = createCanvasStore(old)
    store.publish('helperbot', s)
    expect(store.visible('helperbot')).toBe(false)
    const bare = createCanvasStore(memoryKV({ [CLOSED_KEY]: JSON.stringify({ helperbot: 1 }) }))
    bare.publish('helperbot', s)
    expect(bare.visible('helperbot')).toBe(false)
    bare.publish('helperbot', { ...s, rev: 2, ts: new Date(T0.getTime() + 1000).toISOString() })
    expect(bare.visible('helperbot')).toBe(true)
  })
})

describe('agent navigation guards', () => {
  test('only the chat of the bot, at the address it was asked at, and not an embed', () => {
    const base = { bot: 'helperbot', sender: 'helperbot', path: '/bot/helperbot/chat', here: '/bot/helperbot/chat', embed: false }
    expect(nav.mayNavigate(base)).toBe(true)
    expect(nav.mayNavigate({ ...base, sender: 'otherbot' })).toBe(false)
    expect(nav.mayNavigate({ ...base, here: '/bot/helperbot/board' })).toBe(false)
    expect(nav.mayNavigate({ ...base, embed: true })).toBe(false)
    expect(nav.mayNavigate({ ...base, bot: null })).toBe(false)
  })
  test('one request per bot in a few seconds: a repeat or a second socket is dropped', () => {
    const t = 1_000_000
    expect(nav.acceptNavigation('gapbot', t)).toBe(true)
    expect(nav.acceptNavigation('gapbot', t + 10)).toBe(false)
    expect(nav.acceptNavigation('otherbot', t + 10)).toBe(true)
    expect(nav.acceptNavigation('gapbot', t + nav.NAVIGATION_GAP_MS)).toBe(true)
  })
  test('the Back chip goes to the chat unless the agent moved this page', async () => {
    const { BotBackToChat } = (await ui('components/BotTabs.tsx')) as { BotBackToChat: (p: { bot: string; tab: string; openedView?: string }) => ReactElement }
    const html = renderToStaticMarkup(createElement(BotBackToChat, { bot: 'helperbot', tab: 'board', openedView: 'board' }))
    expect(html).toContain('helperbot opened Board')
    expect(nav.canGoBackToChat()).toBe(false) // a reload or a fresh tab: Back would leave the app, so the chip opens the chat
  })
})
