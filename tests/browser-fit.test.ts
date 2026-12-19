// The live browser fits the viewer: size messages are clamped, the newest viewer wins, an agent can pin a
// size (and go back to following the viewer), and the picture is laid out by the page's CSS size.
// Fakes only: no Chrome, no sockets.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { needs } from './helpers/capabilities.ts'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAgentBrowserManager } from '../src/lib/browser/agent-browser.ts'
import { clampViewerSize, deviceFrameSize, fitViewer, startScreencastSession, type CdpTransport } from '../src/lib/browser/cdp-screencast.ts'
import type { ScreencastSession } from '../src/lib/browser/cdp-screencast.ts'
import { createBrowserHub, type BrowserViewer } from '../src/commands/browser-ws.ts'
import { parseViewportArgs, statusText } from '../src/commands/browser-cli.ts'
import { pageRect, requestedSize, createSizeReporter, RESIZE_DEBOUNCE_MS } from '../src/ui/canvas/browser-size.ts'
import { pinnedLabel } from '../src/ui/canvas/browser-input.ts'
import { mapPointerToViewport, mapWheelDelta, type ViewportFrame } from '../src/lib/browser/controls.ts'

const temps: string[] = []
afterEach(() => { while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true }) })

function harness() {
  const home = mkdtempSync(join(tmpdir(), 'seeyourai-fit-test-'))
  temps.push(home)
  mkdirSync(join(home, 'bots', 'helperbot'), { recursive: true })
  writeFileSync(join(home, 'bots', 'helperbot', 'CLAUDE.md'), '# helperbot\n')
  const resizes: Array<[number, number, number | undefined]> = []
  const manager = createAgentBrowserManager({
    seeyouraiHome: home,
    spawn: async ({ bot }) => ({ wsEndpoint: `ws://127.0.0.1:9/devtools/browser/${bot}`, exited: new Promise<number>(() => {}), kill: () => {} }),
    log: () => {},
  })
  const session = {
    meta: () => ({ url: 'https://example.com/', title: 'Example' }),
    resize: async (w: number, h: number, s?: number) => { resizes.push([w, h, s]) },
    close: () => {},
  } as unknown as ScreencastSession
  const hub = createBrowserHub({ manager, startScreencast: async () => session, log: () => {} })
  const viewer = () => {
    const sent: string[] = []
    const v: BrowserViewer = { data: { kind: 'browser', bot: 'helperbot', who: 'Alex', ip: '127.0.0.1', admitted: async () => true }, send: s => sent.push(s) }
    return { v, sent }
  }
  const size = (w: number, h: number, scale = 1) => JSON.stringify({ t: 'size', width: w, height: h, scale })
  return { manager, hub, resizes, viewer, size }
}

describe('a size from a viewer', () => {
  test('is clamped to sane bounds and the pixel ratio to 1-3', () => {
    expect(clampViewerSize({ width: 100, height: 100 })).toEqual({ width: 320, height: 400, scale: 1 })
    expect(clampViewerSize({ width: 9000, height: 9000, scale: 50 })).toEqual({ width: 2000, height: 2000, scale: 3 })
    expect(clampViewerSize({ width: 1000, height: 700, scale: 0.5 })).toEqual({ width: 1000, height: 700, scale: 1 })
  })
  test('nonsense is refused', () => {
    expect(clampViewerSize({ width: 'wide', height: 600 })).toBeNull()
    expect(clampViewerSize({ width: -4, height: 600 })).toBeNull()
    expect(clampViewerSize({ width: Number.NaN, height: 600 })).toBeNull()
  })
  test('makes the device metrics: ratio at most 2, mobile below 600 wide, frames at device pixels', () => {
    expect(fitViewer({ width: 500, height: 900, scale: 3 })).toMatchObject({ deviceScaleFactor: 2, mobile: true, maxWidth: 1000, maxHeight: 1800 })
    expect(fitViewer({ width: 1100, height: 1200, scale: 2 })).toMatchObject({ deviceScaleFactor: 2, mobile: false, maxWidth: 2200, maxHeight: 2400 })
    expect(fitViewer({ width: 2000, height: 2000, scale: 2 })).toMatchObject({ maxWidth: 2880, maxHeight: 2880 })
    // A 1440 x 900 pane at ratio 2 is shown at exactly device pixels (no resampling of small text).
    expect(fitViewer({ width: 1440, height: 900, scale: 2 })).toMatchObject({ maxWidth: 2880, maxHeight: 1800 })
  })
  test('frames are device pixels, shrunk with the same aspect when over the cap', () => {
    expect(deviceFrameSize(1400, 900, 2)).toEqual({ width: 2800, height: 1800 })
    expect(deviceFrameSize(1400, 900, 1)).toEqual({ width: 1400, height: 900 })
    const big = deviceFrameSize(2000, 1000, 2)
    expect(big.width).toBe(2880)
    expect(big.width / big.height).toBeCloseTo(2, 2)
  })
  test('a click on a 2x picture lands on the same CSS point as on a 1x one, and a wheel delta scales the same', () => {
    const css = { deviceWidth: 1400, deviceHeight: 900, pageScaleFactor: 1, offsetTop: 0 }
    const at2x: ViewportFrame = { ...css, deviceScaleFactor: 2, frameWidth: 2800, frameHeight: 1800 }
    const at1x: ViewportFrame = { ...css, deviceScaleFactor: 1, frameWidth: 1400, frameHeight: 900 }
    const capped: ViewportFrame = { ...css, deviceScaleFactor: 2, frameWidth: 2560, frameHeight: 1646 }
    const pt = { x: 350, y: 225, displayWidth: 700, displayHeight: 450 }
    for (const f of [at2x, at1x, capped]) expect(mapPointerToViewport(pt, f)).toEqual({ x: 700, y: 450 })
    const wheel = { deltaX: 0, deltaY: 100, displayWidth: 700, displayHeight: 450 }
    for (const f of [at2x, at1x, capped]) expect(mapWheelDelta(wheel, f)!.deltaY).toBeCloseTo(200, 6)
  })
  test('the pane reports CSS pixels and its ratio, and a resize waits 300 ms', () => {
    expect(requestedSize(800.4, 600.6, 2)).toEqual({ width: 800, height: 601, scale: 2 })
    expect(RESIZE_DEBOUNCE_MS).toBe(300)
    const sent: unknown[] = []
    const timers: Array<{ fn: () => void; ms: number }> = []
    const r = createSizeReporter({ send: s => sent.push(s), schedule: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t }, cancel: t => { timers.splice(timers.indexOf(t as never), 1) }, debounceMs: RESIZE_DEBOUNCE_MS })
    r.report({ width: 800, height: 600, scale: 2 })
    r.report({ width: 810, height: 600, scale: 2 })
    r.report({ width: 820, height: 600, scale: 2 })
    expect(sent).toHaveLength(1)
    expect(timers).toHaveLength(1)
    expect(timers[0]!.ms).toBe(300)
    timers[0]!.fn()
    expect(sent.at(-1)).toEqual({ width: 820, height: 600, scale: 2 })
  })
})

needs('listen').describe('fit, pin and fit again', () => {
  test('the page follows the viewer; a pinned size beats it; --fit gives it back', async () => {
    const h = harness()
    await h.manager.ensure('helperbot')
    const { v } = h.viewer()
    await h.hub.open(v)
    await h.hub.message(v, JSON.stringify({ t: 'takeover' }))
    await h.hub.message(v, h.size(1200, 800, 2))
    expect(h.resizes.at(-1)).toEqual([1200, 800, 2])

    expect(await h.hub.setViewport('helperbot', { width: 390, height: 844, scale: 2 })).toEqual({ ok: true, pinned: { width: 390, height: 844, scale: 2 } })
    expect(h.resizes.at(-1)).toEqual([390, 844, 2])
    // The viewer resizes while pinned: the pin holds.
    await h.hub.message(v, h.size(1300, 900, 2))
    expect(h.resizes.at(-1)).toEqual([390, 844, 2])

    expect(await h.hub.setViewport('helperbot', null)).toEqual({ ok: true, pinned: null })
    expect(h.resizes.at(-1)).toEqual([1300, 900, 2])
  })

  test('a pin is clamped, and refused when nothing is running', async () => {
    const h = harness()
    expect((await h.hub.setViewport('helperbot', { width: 390, height: 844 })).ok).toBe(false)
    await h.manager.ensure('helperbot')
    const { v } = h.viewer()
    await h.hub.open(v)
    expect(await h.hub.setViewport('helperbot', { width: 100, height: 100 })).toEqual({ ok: true, pinned: { width: 320, height: 400, scale: 1 } })
    expect((await h.hub.setViewport('helperbot', { width: Number.NaN, height: 5 })).ok).toBe(false)
  })

  test('the viewer is told about a pin (for its label) and about the page size', async () => {
    const h = harness()
    await h.manager.ensure('helperbot')
    const { v, sent } = h.viewer()
    await h.hub.open(v)
    await h.hub.setViewport('helperbot', { width: 390, height: 844 })
    const last = JSON.parse(sent.at(-1)!) as { pinned?: { width: number; height: number } }
    expect(last.pinned).toMatchObject({ width: 390, height: 844 })
    expect(pinnedLabel(last.pinned)).toBe('390×844 set by the agent')
    expect(pinnedLabel(null)).toBeNull()
  })

  test('one page size: only the device that took over sets it; watchers never resize; leaving keeps it', async () => {
    const h = harness()
    await h.manager.ensure('helperbot')
    const a = h.viewer()
    const b = h.viewer()
    await h.hub.open(a.v)
    await h.hub.open(b.v)
    // Nobody has control: a size from a viewer does not resize the page.
    await h.hub.message(a.v, h.size(1000, 700))
    await h.hub.message(b.v, h.size(500, 900, 2))
    expect(h.resizes).toEqual([])
    // Taking over applies that device's size, and later sizes from it follow its rotation.
    await h.hub.message(b.v, JSON.stringify({ t: 'takeover' }))
    expect(h.resizes.at(-1)).toEqual([500, 900, 2])
    await h.hub.message(b.v, h.size(900, 500, 2))
    expect(h.resizes.at(-1)).toEqual([900, 500, 2])
    // The watcher keeps sending sizes and the page ignores them, and it is told who has control.
    const n = h.resizes.length
    await h.hub.message(a.v, h.size(1000, 701))
    expect(h.resizes).toHaveLength(n)
    expect(JSON.parse(a.sent.at(-1)!)).toMatchObject({ controlling: false, controlledBy: 'Alex' })
    // The controller leaves: the page keeps its size.
    h.hub.close(b.v)
    await Promise.resolve()
    expect(h.resizes).toHaveLength(n)
  })

  test('the agent can read the last viewer size and any pin', async () => {
    const h = harness()
    await h.manager.ensure('helperbot')
    const { v } = h.viewer()
    await h.hub.open(v)
    await h.hub.message(v, JSON.stringify({ t: 'takeover' }))
    await h.hub.message(v, h.size(1200, 800, 2))
    expect(h.hub.status('helperbot')).toMatchObject({ running: true, viewers: 1, viewer: { width: 1200, height: 800, scale: 2 }, pinned: null, viewport: 'viewer' })
    await h.hub.setViewport('helperbot', { width: 390, height: 844 })
    expect(h.hub.status('helperbot')).toMatchObject({ viewport: 'pinned', pinned: { width: 390, height: 844 } })
    h.hub.close(v)
    expect(h.hub.status('helperbot').viewer).toEqual({ width: 1200, height: 800, scale: 2 })
  })
})

describe('seeyourai browser viewport / status', () => {
  test('parses WxH, --scale and --fit', () => {
    expect(parseViewportArgs('390x844', '2', false)).toEqual({ width: 390, height: 844, scale: 2 })
    expect(parseViewportArgs('1200×800', undefined, false)).toEqual({ width: 1200, height: 800 })
    expect(parseViewportArgs(undefined, undefined, true)).toEqual({ fit: true })
    expect(typeof parseViewportArgs('wide', undefined, false)).toBe('string')
    expect(typeof parseViewportArgs('390x844', '9', false)).toBe('string')
    expect(typeof parseViewportArgs('390x844', undefined, true)).toBe('string')
  })
  test('status says what the viewer has and what is pinned', () => {
    const text = statusText('helperbot', { running: true, url: 'https://example.com/', viewers: 1, viewer: { width: 1200, height: 800, scale: 2 }, pinned: null, viewport: 'viewer' })
    expect(text).toContain('viewer size: 1200×800 at 2x')
    expect(text).toContain('follows the viewer')
    expect(statusText('helperbot', { running: true, viewers: 1, viewer: null, pinned: { width: 390, height: 844, scale: 1 }, viewport: 'pinned' })).toContain('pinned to 390×844 at 1x')
    expect(statusText('helperbot', { running: false })).toBe('browser for helperbot: not running')
  })
})

describe('the picture is laid out by the page\'s CSS size', () => {
  const pane = { width: 1000, height: 700 }
  test('a 2x frame is not drawn small: only the page\'s aspect matters, not the frame\'s pixels', () => {
    // Page 1100x1200 CSS, frame 2200x2400 px: fills the pane's height, centred.
    const r = pageRect(pane, { width: 1100, height: 1200 }, { width: 2200, height: 2400 })!
    expect(r.height).toBeCloseTo(700)
    expect(r.width).toBeCloseTo(700 * 1100 / 1200)
    expect(r.x).toBeCloseTo((1000 - r.width) / 2)
    expect(r.y).toBe(0)
    // The same page at 1x gives the same rectangle.
    expect(pageRect(pane, { width: 1100, height: 1200 }, { width: 1100, height: 1200 })).toEqual(r)
  })
  test('a narrow pinned page letterboxes without distortion', () => {
    const r = pageRect(pane, { width: 390, height: 844 }, null)!
    expect(r.width / r.height).toBeCloseTo(390 / 844)
    expect(r.height).toBeCloseTo(700)
  })
  test('without a page size it falls back to the picture itself', () => {
    expect(pageRect(pane, null, { width: 500, height: 350 })).toMatchObject({ width: 1000, height: 700 })
    expect(pageRect(pane, null, null)).toBeNull()
  })
  test('a click maps to CSS pixels of the page, whatever the frame\'s pixel size', () => {
    const drawn = pageRect(pane, { width: 1100, height: 1200 }, null)!
    const frame = (frameWidth: number, frameHeight: number, dsf: number): ViewportFrame => ({ deviceWidth: 1100, deviceHeight: 1200, deviceScaleFactor: dsf, pageScaleFactor: 1, offsetTop: 0, frameWidth, frameHeight })
    // The centre of the drawn page is the centre of the CSS page, at 1x and at 2x.
    for (const f of [frame(1100, 1200, 1), frame(2200, 2400, 2)]) {
      const p = mapPointerToViewport({ x: drawn.width / 2, y: drawn.height / 2, displayWidth: drawn.width, displayHeight: drawn.height }, f)!
      expect(p.x).toBeCloseTo(550)
      expect(p.y).toBeCloseTo(600)
    }
    // The bottom-right corner is the page's CSS size, not twice it.
    const corner = mapPointerToViewport({ x: drawn.width, y: drawn.height, displayWidth: drawn.width, displayHeight: drawn.height }, frame(2200, 2400, 2))!
    expect(corner.x).toBeCloseTo(1100)
    expect(corner.y).toBeCloseTo(1200)
  })
})

describe('lossless when still', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64')
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64')

  async function rig(stillAfterMs?: number, echo = false) {
    const sent: Array<{ id: number; method: string; params?: Record<string, unknown>; sessionId?: string }> = []
    let emit: (o: unknown) => void = () => {}
    const transport: CdpTransport = {
      send(raw) {
        const m = JSON.parse(raw) as (typeof sent)[number]
        sent.push(m)
        if (m.method === 'Target.getTargets') emit({ id: m.id, result: { targetInfos: [{ targetId: 'p1', type: 'page', title: 'T', url: 'http://127.0.0.1/' }] } })
        else if (m.method === 'Target.attachToTarget') emit({ id: m.id, result: { sessionId: 's1' } })
        else if (m.method === 'Page.captureScreenshot') {
          emit({ id: m.id, result: { data: PNG } })
          // Chrome sends a new screencast frame because of the screenshot.
          if (echo) emit({ method: 'Page.screencastFrame', sessionId: 's1', params: { data: JPEG, sessionId: 8, metadata: { deviceWidth: 800, deviceHeight: 600 } } })
        }
        else emit({ id: m.id, result: {} })
      },
      onMessage(cb) { emit = o => cb(JSON.stringify(o)) },
      onClose() {},
      close() {},
    }
    // A clock we move by hand: timers only fire when the test says so.
    const timers: Array<{ fn: () => void; ms: number }> = []
    const frames: Array<{ bytes: Uint8Array; lossless: boolean | undefined }> = []
    const session = await startScreencastSession({
      wsEndpoint: 'ws://127.0.0.1:1/devtools/browser/x',
      connect: async () => transport,
      minFrameIntervalMs: 0,
      ...(stillAfterMs !== undefined ? { stillAfterMs } : {}),
      schedule: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t },
      cancelSchedule: t => { const i = timers.indexOf(t as never); if (i >= 0) timers.splice(i, 1) },
      onFrame: (bytes, info) => frames.push({ bytes, lossless: info?.lossless }),
      onMeta: () => {},
      log: () => {},
    })
    const frame = (data = JPEG) => emit({ method: 'Page.screencastFrame', sessionId: 's1', params: { data, sessionId: 7, metadata: { deviceWidth: 800, deviceHeight: 600 } } })
    const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
    const stillTimer = () => timers.find(t => t.ms === 400)
    const fire = () => { const t = stillTimer()!; timers.splice(timers.indexOf(t), 1); t.fn() }
    const shots = () => sent.filter(m => m.method === 'Page.captureScreenshot')
    return { session, frames, frame, flush, stillTimer, fire, shots, timers, sent, JPEG2: Buffer.from([0xff, 0xd8, 0x00, 0xff, 0xd9]).toString('base64') }
  }

  test('a still page gets one lossless PNG after 400 ms, taken as a PNG at the current metrics', async () => {
    const r = await rig()
    r.frame()
    expect(r.frames.map(f => f.lossless)).toEqual([false])
    expect(r.stillTimer()).toBeDefined()
    expect(r.shots()).toHaveLength(0)
    r.stillTimer()!.fn()
    await r.flush()
    expect(r.shots()).toHaveLength(1)
    expect(r.shots()[0]!.params).toEqual({ format: 'png' })
    expect(r.frames.map(f => f.lossless)).toEqual([false, true])
    expect(Buffer.from(r.frames[1]!.bytes).subarray(1, 4).toString()).toBe('PNG')
    r.session.close()
  })

  test('a new frame cancels the wait, so a moving page never gets a PNG', async () => {
    const r = await rig()
    r.frame()
    const first = r.stillTimer()!
    r.frame(r.JPEG2)
    expect(r.timers.includes(first)).toBe(false)
    expect(r.timers.filter(t => t.ms === 400)).toHaveLength(1)
    r.session.close()
  })

  test('a frame that lands while the PNG is on its way discards the PNG', async () => {
    const r = await rig()
    r.frame()
    const t = r.stillTimer()!
    t.fn()
    r.frame(r.JPEG2)
    await r.flush()
    expect(r.frames.map(f => f.lossless)).toEqual([false, false])
    r.session.close()
  })

  test('a repeat of the same picture is not a change: one PNG, then quiet, and it is still acknowledged', async () => {
    const r = await rig(undefined, true)
    r.frame()
    r.fire()
    await r.flush()
    expect(r.shots()).toHaveLength(1)
    expect(r.frames.map(f => f.lossless)).toEqual([false, true])
    expect(r.stillTimer()).toBeUndefined()
    const acks = r.sent.filter(m => m.method === 'Page.screencastFrameAck').map(m => m.params?.sessionId)
    expect(acks).toEqual([7, 8])
    r.frame()
    expect(r.stillTimer()).toBeUndefined()
    r.session.close()
  })

  test('a different picture while the PNG is on its way drops it and waits again', async () => {
    const r = await rig()
    r.frame()
    r.fire()
    r.frame(r.JPEG2)
    await r.flush()
    expect(r.frames.map(f => f.lossless)).toEqual([false, false])
    // It may be the PNG's own echo, so the next wait is longer: a page can never be captured every 400 ms for ever.
    expect(r.timers.filter(t => t.ms === 800)).toHaveLength(1)
    r.session.close()
  })

  test('a changed echo backs off instead of capturing every 400 ms forever', async () => {
    const r = await rig()
    r.frame()
    r.fire()
    await r.flush()
    r.frame(r.JPEG2) // lands right after the PNG
    expect(r.timers.filter(t => t.ms === 800)).toHaveLength(1)
    r.session.close()
  })

  test('resizing asks Chrome for a fresh picture, so the same one is shown again', async () => {
    const r = await rig()
    r.frame()
    expect(r.frames).toHaveLength(1)
    r.frame()
    expect(r.frames).toHaveLength(1)
    await r.session.resize(500, 400, 1)
    r.frame()
    expect(r.frames).toHaveLength(2)
    r.session.close()
  })

  test('it can be turned off, and closing cancels a pending PNG', async () => {
    const off = await rig(0)
    off.frame()
    expect(off.stillTimer()).toBeUndefined()
    off.session.close()
    const on = await rig()
    on.frame()
    on.session.close()
    expect(on.stillTimer()).toBeUndefined()
  })
})
