// A page with no phone layout, watched on a phone: Chrome lays it out 980 pixels wide, and a page that was
// already open when the phone size arrived keeps zoom 1, so only its left part shows. The screencast zooms
// it out to the viewer's width. A page with a phone layout, and every desktop viewer, are left as they were.
// Fakes only: no Chrome, no sockets.

import { describe, expect, test } from 'bun:test'
import { fitPageScale, startScreencastSession, type CdpTransport } from '../src/lib/browser/cdp-screencast.ts'
import { mapPointerToViewport, mapViewportToDisplay, mapWheelDelta, viewportFromScreencast } from '../src/lib/browser/controls.ts'
import { pageRect } from '../src/ui/canvas/browser-size.ts'

type Sent = { id: number; method: string; params?: Record<string, unknown>; sessionId?: string }

/** A fake Chrome whose page is `layoutWidth` CSS pixels wide at `scale` zoom. */
function fakeChrome(page: { layoutWidth: number; scale: number }) {
  const sent: Sent[] = []
  let onMsg: ((data: string) => void) | null = null
  let onClosed: (() => void) | null = null
  const reply = (id: number, result: unknown) => onMsg?.(JSON.stringify({ id, result }))
  const transport: CdpTransport = {
    send(raw) {
      const msg = JSON.parse(raw) as Sent
      sent.push(msg)
      if (msg.method === 'Target.getTargets') {
        reply(msg.id, { targetInfos: [{ targetId: 'page-1', type: 'page', title: 'Example', url: 'http://127.0.0.1:9999/wide.html' }] })
      } else if (msg.method === 'Target.attachToTarget') {
        reply(msg.id, { sessionId: 'sess-1' })
      } else if (msg.method === 'Runtime.evaluate' && String(msg.params?.expression).includes('layoutWidth')) {
        reply(msg.id, { result: { type: 'object', value: { layoutWidth: page.layoutWidth, scale: page.scale } } })
      } else if (msg.method === 'Emulation.setPageScaleFactor') {
        page.scale = Number(msg.params?.pageScaleFactor)
        reply(msg.id, {})
      } else {
        reply(msg.id, {})
      }
    },
    onMessage(cb) { onMsg = cb },
    onClose(cb) { onClosed = cb },
    close() { onClosed?.() },
  }
  return { transport, sent, page }
}

const open = async (chrome: ReturnType<typeof fakeChrome>, viewer: { width: number; height: number; scale: number }) =>
  startScreencastSession({
    wsEndpoint: 'ws://127.0.0.1:1234/devtools/browser/test',
    connect: async () => chrome.transport,
    minFrameIntervalMs: 0,
    stillAfterMs: 0,
    viewer,
    onFrame: () => {},
    onMeta: () => {},
    log: () => {},
  })

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const zooms = (c: ReturnType<typeof fakeChrome>) => c.sent.filter(m => m.method === 'Emulation.setPageScaleFactor').map(m => m.params?.pageScaleFactor)

describe('the zoom that fits a wide page to the viewer', () => {
  test('a 980-wide page on a 390-wide phone is zoomed out to fit', () => {
    expect(fitPageScale(390, 980, 1)).toBeCloseTo(390 / 980, 6)
  })
  test('a page that fits, or is already zoomed out that far, is left alone', () => {
    expect(fitPageScale(390, 390, 1)).toBeNull()
    expect(fitPageScale(390, 980, 390 / 980)).toBeNull()
    expect(fitPageScale(390, 980, 0.3)).toBeNull()
  })
  test('never below Chrome\'s smallest zoom; nonsense gives nothing', () => {
    expect(fitPageScale(320, 4000, 1)).toBe(0.25)
    expect(fitPageScale(390, Number.NaN, 1)).toBeNull()
    expect(fitPageScale(390, 980, Number.NaN)).toBeNull()
  })
})

describe('a phone viewer on a page that was already open', () => {
  test('a page with no phone layout is zoomed out to the viewer\'s width, after the phone size and before the picture', async () => {
    const chrome = fakeChrome({ layoutWidth: 980, scale: 1 })
    const session = await open(chrome, { width: 390, height: 700, scale: 2 })
    const z = zooms(chrome)
    expect(z).toHaveLength(1)
    expect(Number(z[0])).toBeCloseTo(390 / 980, 6)
    const m = chrome.sent.map(x => x.method)
    expect(m.indexOf('Emulation.setDeviceMetricsOverride')).toBeLessThan(m.indexOf('Emulation.setPageScaleFactor'))
    expect(m.indexOf('Emulation.setPageScaleFactor')).toBeLessThan(m.indexOf('Page.startScreencast'))
    // The page keeps the phone size: the zoom does not change the size the agent is told about.
    expect(chrome.sent.find(x => x.method === 'Emulation.setDeviceMetricsOverride')!.params).toEqual({ width: 390, height: 700, deviceScaleFactor: 2, mobile: true })
    session.close()
  })

  test('a page with a phone layout (a viewport tag) is unchanged', async () => {
    const chrome = fakeChrome({ layoutWidth: 390, scale: 1 })
    const session = await open(chrome, { width: 390, height: 700, scale: 2 })
    expect(zooms(chrome)).toEqual([])
    session.close()
  })

  test('a desktop viewer never reads or sets the zoom', async () => {
    const chrome = fakeChrome({ layoutWidth: 1200, scale: 1 })
    const session = await open(chrome, { width: 1000, height: 700, scale: 2 })
    expect(zooms(chrome)).toEqual([])
    expect(chrome.sent.some(x => x.method === 'Runtime.evaluate' && String(x.params?.expression).includes('layoutWidth'))).toBe(false)
    session.close()
    await flush()
    expect(zooms(chrome)).toEqual([])
  })

  test('letting go gives the agent its page back at zoom 1, before the detach', async () => {
    const chrome = fakeChrome({ layoutWidth: 980, scale: 1 })
    const session = await open(chrome, { width: 390, height: 700, scale: 2 })
    session.close()
    await flush()
    expect(zooms(chrome).at(-1)).toBe(1)
    const m = chrome.sent.map(x => x.method)
    expect(m.lastIndexOf('Emulation.setPageScaleFactor')).toBeLessThan(m.indexOf('Target.detachFromTarget'))
    expect(chrome.page.scale).toBe(1)
  })

  test('turning the phone wide (desktop size) puts the zoom back to 1; turning back fits again', async () => {
    const chrome = fakeChrome({ layoutWidth: 980, scale: 1 })
    const session = await open(chrome, { width: 390, height: 700, scale: 2 })
    await session.resize(700, 390, 2)
    expect(zooms(chrome).at(-1)).toBe(1)
    await session.resize(390, 700, 2)
    expect(Number(zooms(chrome).at(-1))).toBeCloseTo(390 / 980, 6)
    session.close()
  })
})

describe('the picture and taps of a zoomed-out page', () => {
  // What Chrome reports for the zoomed-out page: the screen is still 390 x 700, the zoom is 390/980.
  const zoom = 390 / 980
  const frame = viewportFromScreencast({
    metadata: { deviceWidth: 390, deviceHeight: 700, pageScaleFactor: zoom, offsetTop: 0 },
    frameWidth: 780,
    frameHeight: 1400,
    deviceScaleFactor: 2,
    cssWidth: 390,
  })!

  test('the page size is still the phone\'s, so the picture fills the pane as before', () => {
    expect(frame.deviceWidth).toBe(390)
    expect(frame.deviceHeight).toBe(700)
    expect(pageRect({ width: 390, height: 700 }, { width: 390, height: 700 }, null)).toEqual({ x: 0, y: 0, width: 390, height: 700 })
  })

  test('a tap on the right edge reaches the right edge of the wide page, and a pin comes back where it was tapped', () => {
    const right = mapPointerToViewport({ x: 390, y: 350, displayWidth: 390, displayHeight: 700 }, frame)!
    expect(right.x).toBeCloseTo(980, 6)
    expect(right.y).toBeCloseTo(350 / zoom, 6)
    // At another on-screen size (a smaller pane, letterboxed) the same spot lands on the same page point.
    const half = mapPointerToViewport({ x: 195, y: 175, displayWidth: 195, displayHeight: 350 }, frame)!
    expect(half.x).toBeCloseTo(980, 6)
    const back = mapViewportToDisplay(right, { displayWidth: 390, displayHeight: 700 }, frame)!
    expect(back.x).toBeCloseTo(390, 6)
    expect(back.y).toBeCloseTo(350, 6)
    expect(mapWheelDelta({ deltaX: 0, deltaY: 100, displayWidth: 390, displayHeight: 700 }, frame)!.deltaY).toBeCloseTo(100 / zoom, 6)
  })

  test('a page with a phone layout maps as before (zoom 1)', () => {
    const plain = viewportFromScreencast({ metadata: { deviceWidth: 390, deviceHeight: 700, pageScaleFactor: 1 }, frameWidth: 780, frameHeight: 1400, deviceScaleFactor: 2, cssWidth: 390 })!
    expect(mapPointerToViewport({ x: 390, y: 350, displayWidth: 390, displayHeight: 700 }, plain)).toEqual({ x: 390, y: 350 })
  })
})
