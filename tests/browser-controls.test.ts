import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { needs } from './helpers/capabilities.ts'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAgentBrowserManager } from '../src/lib/browser/agent-browser.ts'
import {
  BROWSER_NOT_RUNNING,
  checkNavigateUrl,
  jpegSize,
  mapPointerToViewport,
  mapWheelDelta,
  viewportFromScreencast,
  OWNER_CONTROL_IDLE_MS,
  OWNER_ONLY_INPUT,
  OWNER_USING_BROWSER,
  TAKE_OVER_FIRST,
  TAKEN_BY_OTHER_WINDOW,
  POINT_OUTSIDE,
  WAITING_FOR_FRAME,
  type ViewportFrame,
} from '../src/lib/browser/controls.ts'
import { CDP_CALL_TIMEOUT_MS, NOT_A_WEB_PAGE, startScreencastSession, type CdpTransport, type ScreencastSession } from '../src/lib/browser/cdp-screencast.ts'
import { createBrowserHub, type BrowserViewer } from '../src/commands/browser-ws.ts'
import { browserRoutes } from '../src/commands/browser-routes.ts'
import { requireOwner } from '../src/commands/route-kit.ts'
import type { SessionScope } from '../src/lib/access/scope-policy.ts'
import { startDaemon } from '../src/commands/daemon.ts'
import { authDir, createSession, digest, updateAuth } from '../src/lib/access/auth-store.ts'
import { SESSION_COOKIE } from '../src/commands/auth-routes.ts'

const temps: string[] = []
const makeTemp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'seeyourai-controls-test-'))
  temps.push(dir)
  return dir
}

afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true })
})

function tinyJpeg(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x11, 0x08,
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00,
    0xff, 0xd9,
  ])
}

const phone: ViewportFrame = {
  deviceWidth: 390,
  deviceHeight: 844,
  deviceScaleFactor: 2,
  pageScaleFactor: 1,
  offsetTop: 0,
  frameWidth: 780,
  frameHeight: 1688,
}

describe('checkNavigateUrl', () => {
  test('allows http and https, and refuses other schemes by name', () => {
    expect(checkNavigateUrl('https://example.com/orders')).toEqual({ ok: true, url: 'https://example.com/orders' })
    expect(checkNavigateUrl('  http://127.0.0.1:8080/example.html ')).toEqual({ ok: true, url: 'http://127.0.0.1:8080/example.html' })
    expect(checkNavigateUrl('')).toEqual({ ok: false, error: 'Enter an http or https address.' })
    expect(checkNavigateUrl('example.com').ok).toBe(false)

    for (const raw of ['file:///tmp/secret', 'javascript:alert(1)', 'chrome://settings', 'data:text/html,hi']) {
      const result = checkNavigateUrl(raw)
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.error).toContain('Only http and https')
        expect(result.error).toContain(new URL(raw).protocol)
      }
    }
  })
})

describe('viewportFromScreencast', () => {
  const meta = { pageScaleFactor: 411 / 980, offsetTop: 0, deviceScaleFactor: 2 }
  test('reads a frame that reports device pixels back in CSS pixels, so neighbouring frames agree', () => {
    const css = viewportFromScreencast({ metadata: { ...meta, deviceWidth: 411, deviceHeight: 597 }, frameWidth: 822, frameHeight: 1194, deviceScaleFactor: 2, cssWidth: 411 })!
    const dev = viewportFromScreencast({ metadata: { ...meta, deviceWidth: 822, deviceHeight: 1194 }, frameWidth: 822, frameHeight: 1194, deviceScaleFactor: 2, cssWidth: 411 })!
    expect(dev).toEqual(css)
    expect([dev.deviceWidth, dev.deviceHeight]).toEqual([411, 597])
    // Both map a tap to the same page point.
    const tap = { x: 100, y: 50, displayWidth: 411, displayHeight: 597 }
    expect(mapPointerToViewport(tap, dev)).toEqual(mapPointerToViewport(tap, css))
  })

  test('leaves the size alone with no set width, at 1x, or when it is not a device-pixel copy of the set width', () => {
    const at = (deviceWidth: number, deviceHeight: number, cssWidth: number | undefined, dpr = 2) =>
      viewportFromScreencast({ metadata: { ...meta, deviceScaleFactor: dpr, deviceWidth, deviceHeight }, frameWidth: 822, frameHeight: 1194, deviceScaleFactor: dpr, cssWidth })!.deviceWidth
    expect(at(822, 1194, undefined)).toBe(822)
    expect(at(822, 1194, 822, 1)).toBe(822)
    expect(at(1280, 720, 411)).toBe(1280)
  })
})

describe('mapPointerToViewport', () => {
  test('maps a point on a high-DPR screencast onto CSS pixels, including a downscale', () => {
    // Phone, device pixel ratio 2, JPEG is the full device-pixel bitmap, shown at CSS size.
    // The center of the picture is the center of the 390×844 viewport, not of the 780-wide bitmap.
    expect(mapPointerToViewport({ x: 195, y: 422, displayWidth: 390, displayHeight: 844 }, phone)).toEqual({ x: 195, y: 422 })
    // Same bitmap shown smaller (a narrow pane): the center still lands on the same CSS point.
    expect(mapPointerToViewport({ x: 97.5, y: 211, displayWidth: 195, displayHeight: 422 }, phone)).toEqual({ x: 195, y: 422 })

    // Desktop, device pixel ratio 2, screencast scaled to half the device pixels (scale 0.5).
    const desktop: ViewportFrame = {
      deviceWidth: 1280,
      deviceHeight: 720,
      deviceScaleFactor: 2,
      pageScaleFactor: 1,
      offsetTop: 0,
      frameWidth: 1280,
      frameHeight: 720,
    }
    expect(mapPointerToViewport({ x: 320, y: 180, displayWidth: 640, displayHeight: 360 }, desktop)).toEqual({ x: 640, y: 360 })

    // Full-resolution bitmap: forgetting the device pixel ratio would report 1280 instead of 640.
    const full: ViewportFrame = { ...desktop, frameWidth: 2560, frameHeight: 1440 }
    expect(mapPointerToViewport({ x: 320, y: 180, displayWidth: 640, displayHeight: 360 }, full)).toEqual({ x: 640, y: 360 })

  })

  test('a page drawn zoomed out (no mobile viewport) maps to its own CSS pixels', () => {
    // 411 CSS px wide at 2x, the page laid out 980 wide and drawn at a zoom of 411/980 ≈ 0.42. Input is in the
    // page's CSS pixels, so a point on the picture is divided by that zoom: the middle of the picture is the
    // middle of the 980-wide layout, not x=205.
    const zoomed: ViewportFrame = { deviceWidth: 411, deviceHeight: 597, deviceScaleFactor: 2, pageScaleFactor: 411 / 980, offsetTop: 0, frameWidth: 822, frameHeight: 1194 }
    const p = mapPointerToViewport({ x: 205.5, y: 100, displayWidth: 411, displayHeight: 597 }, zoomed)!
    expect(p.x).toBeCloseTo(490, 6)
    expect(p.y).toBeCloseTo(100 * 980 / 411, 6)
    const d = mapWheelDelta({ deltaX: 0, deltaY: 42, displayWidth: 411, displayHeight: 597 }, zoomed)!
    expect(d.deltaY).toBeCloseTo(42 * 980 / 411, 6)
    // Zoomed in (pinch, scale 2): the same point is half as far into the page.
    expect(mapPointerToViewport({ x: 195, y: 422, displayWidth: 390, displayHeight: 844 }, { ...phone, pageScaleFactor: 2 })).toEqual({ x: 97.5, y: 211 })
  })

  test('subtracts the frame top inset and rejects points outside the picture', () => {
    const frame: ViewportFrame = { ...phone, deviceScaleFactor: 1, frameWidth: 390, frameHeight: 844, offsetTop: 40 }
    expect(mapPointerToViewport({ x: 0, y: 40, displayWidth: 390, displayHeight: 844 }, frame)).toEqual({ x: 0, y: 0 })
    expect(mapPointerToViewport({ x: -1, y: 0, displayWidth: 390, displayHeight: 844 }, frame)).toBeNull()
    expect(mapPointerToViewport({ x: 391, y: 0, displayWidth: 390, displayHeight: 844 }, frame)).toBeNull()
    expect(mapPointerToViewport({ x: 0, y: 0, displayWidth: 0, displayHeight: 10 }, frame)).toBeNull()
  })

  test('scales a wheel delta by the same amount as a point', () => {
    expect(mapWheelDelta({ deltaX: 0, deltaY: 21, displayWidth: 390, displayHeight: 422 }, phone)).toEqual({ deltaX: 0, deltaY: 42 })
  })
})

describe('jpegSize', () => {
  test('reads a SOF marker and rejects non-JPEGs', () => {
    expect(jpegSize(tinyJpeg(780, 1688))).toEqual({ width: 780, height: 1688 })
    expect(jpegSize(new Uint8Array([1, 2, 3, 4]))).toBeNull()
  })
})

function scriptedCdp(
  reply: (msg: { id: number; method: string; params?: Record<string, unknown>; sessionId?: string }) => unknown,
  opts?: { hang?: (method: string) => boolean },
) {
  const sent: Array<{ id: number; method: string; params?: Record<string, unknown>; sessionId?: string }> = []
  let onMsg: ((data: string) => void) | null = null
  let onClosed: (() => void) | null = null
  const emit = (obj: unknown) => { onMsg?.(JSON.stringify(obj)) }
  const transport: CdpTransport = {
    send(raw) {
      const msg = JSON.parse(raw) as { id: number; method: string; params?: Record<string, unknown>; sessionId?: string }
      sent.push(msg)
      if (opts?.hang?.(msg.method)) return
      emit({ id: msg.id, result: reply(msg) ?? {} })
    },
    onMessage(cb) { onMsg = cb },
    onClose(cb) { onClosed = cb },
    close() { onClosed?.() },
  }
  return { transport, sent, emit }
}

describe('screencast controls (fake CDP)', () => {
  const history = {
    currentIndex: 1,
    entries: [{ id: 10 }, { id: 11 }, { id: 12 }],
  }

  function reply(msg: { method: string; params?: Record<string, unknown> }) {
    if (msg.method === 'Target.getTargets') {
      return { targetInfos: [{ targetId: 'page-1', type: 'page', title: 'Orders', url: 'https://example.com/orders' }] }
    }
    if (msg.method === 'Target.attachToTarget') return { sessionId: 'sess-page-1' }
    if (msg.method === 'Runtime.evaluate') return { result: { type: 'number', value: 2 } }
    if (msg.method === 'Page.getNavigationHistory') return history
    return {}
  }

  async function open() {
    const cdp = scriptedCdp(reply)
    const metas: Array<{ url: string; title: string }> = []
    const frames: ViewportFrame[] = []
    const session = await startScreencastSession({
      wsEndpoint: 'ws://127.0.0.1:9/devtools/browser/helperbot',
      connect: async () => cdp.transport,
      minFrameIntervalMs: 0,
      onFrame: () => {},
      onMeta: m => metas.push({ ...m }),
      onFrameInfo: info => frames.push(info),
      log: () => {},
    })
    return { cdp, session, metas, frames }
  }

  test('navigates with Page.navigate and refuses schemes that are not http or https', async () => {
    const { cdp, session } = await open()
    expect(await session.navigate('https://example.com/next')).toEqual({ ok: true, url: 'https://example.com/next' })
    const nav = cdp.sent.filter(m => m.method === 'Page.navigate')
    expect(nav).toHaveLength(1)
    expect(nav[0]!.params).toEqual({ url: 'https://example.com/next' })
    expect(nav[0]!.sessionId).toBe('sess-page-1')

    for (const raw of ['file:///tmp/secret', 'javascript:alert(1)', 'chrome://settings', 'data:text/html,hi']) {
      const before = cdp.sent.length
      const result = await session.navigate(raw)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.error).toContain(new URL(raw).protocol)
      expect(cdp.sent.length).toBe(before)
    }
    session.close()
  })

  test('back and forward use history entries; reload uses Page.reload', async () => {
    const { cdp, session } = await open()
    expect(await session.back()).toEqual({ ok: true })
    expect(cdp.sent.some(m => m.method === 'Page.navigateToHistoryEntry' && m.params?.entryId === 10)).toBe(true)

    expect(await session.forward()).toEqual({ ok: true })
    expect(cdp.sent.some(m => m.method === 'Page.navigateToHistoryEntry' && m.params?.entryId === 12)).toBe(true)

    history.currentIndex = 0
    const before = cdp.sent.filter(m => m.method === 'Page.navigateToHistoryEntry').length
    expect(await session.back()).toEqual({ ok: false, error: 'No page to go back to.' })
    expect(cdp.sent.filter(m => m.method === 'Page.navigateToHistoryEntry').length).toBe(before)

    history.currentIndex = 2
    expect(await session.forward()).toEqual({ ok: false, error: 'No page to go forward to.' })

    expect(await session.reload()).toEqual({ ok: true })
    expect(cdp.sent.some(m => m.method === 'Page.reload')).toBe(true)
    session.close()
    history.currentIndex = 1
  })

  test('dispatches mouse, wheel, keys, and inserted text on the page session', async () => {
    const { cdp, session } = await open()
    expect(await session.mouse({ type: 'mousePressed', x: 12, y: 34 })).toEqual({ ok: true })
    expect(await session.mouse({ type: 'mouseWheel', x: 1, y: 2, deltaX: 0, deltaY: 40 })).toEqual({ ok: true })
    expect(await session.key({ type: 'keyDown', key: 'Enter', code: 'Enter', keyCode: 13, modifiers: 0 })).toEqual({ ok: true })
    expect(await session.insertText('hi')).toEqual({ ok: true })

    const mouse = cdp.sent.filter(m => m.method === 'Input.dispatchMouseEvent')
    expect(mouse[0]!.params).toMatchObject({ type: 'mousePressed', x: 12, y: 34, button: 'left', clickCount: 1 })
    expect(mouse[1]!.params).toMatchObject({ type: 'mouseWheel', x: 1, y: 2, deltaX: 0, deltaY: 40 })
    expect(cdp.sent.find(m => m.method === 'Input.dispatchKeyEvent')!.params).toMatchObject({
      type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13,
    })
    expect(cdp.sent.find(m => m.method === 'Input.insertText')!.params).toEqual({ text: 'hi' })
    session.close()
  })

  test('asks the page, read-only, whether a text field is in focus', async () => {
    const { cdp, session } = await open()
    const before = cdp.sent.filter(m => m.method === 'Runtime.evaluate').length
    expect(typeof await session.editableFocused()).toBe('boolean')
    const calls = cdp.sent.filter(m => m.method === 'Runtime.evaluate')
    expect(calls.length).toBe(before + 1)
    expect(String(calls.at(-1)!.params?.expression)).toContain('document.activeElement')
    session.close()
  })

  test('a move while the button is down tells the page the button is still held', async () => {
    const { cdp, session } = await open()
    await session.mouse({ type: 'mouseMoved', x: 1, y: 2 })
    await session.mouse({ type: 'mousePressed', x: 3, y: 4 })
    await session.mouse({ type: 'mouseMoved', x: 8, y: 9 })
    await session.mouse({ type: 'mouseReleased', x: 8, y: 9 })
    await session.mouse({ type: 'mouseMoved', x: 1, y: 1 })
    const moves = cdp.sent.filter(m => m.method === 'Input.dispatchMouseEvent').map(m => m.params)
    expect(moves).toEqual([
      { type: 'mouseMoved', x: 1, y: 2, button: 'none', buttons: 0 },
      { type: 'mousePressed', x: 3, y: 4, button: 'left', buttons: 1, clickCount: 1 },
      { type: 'mouseMoved', x: 8, y: 9, button: 'left', buttons: 1 },
      { type: 'mouseReleased', x: 8, y: 9, button: 'left', buttons: 0, clickCount: 1 },
      { type: 'mouseMoved', x: 1, y: 1, button: 'none', buttons: 0 },
    ])
    session.close()
  })

  test('a non-web page clears the address instead of keeping the previous site', async () => {
    const { cdp, session, metas } = await open()
    expect(session.meta()).toEqual({ url: 'https://example.com/orders', title: 'Orders' })

    for (const url of ['file:///tmp/secret', 'chrome://settings', 'blob:https://example.com/00000000-0000-4000-8000-000000000000']) {
      cdp.emit({
        method: 'Page.frameNavigated',
        sessionId: 'sess-page-1',
        params: { frame: { url } },
      })
      expect(session.meta()).toEqual({ url: '', title: NOT_A_WEB_PAGE })
    }
    cdp.emit({
      method: 'Target.targetInfoChanged',
      params: { targetInfo: { targetId: 'page-1', type: 'page', title: 'Settings', url: 'chrome://settings' } },
    })
    expect(session.meta()).toEqual({ url: '', title: NOT_A_WEB_PAGE })
    expect(JSON.stringify(metas)).not.toContain('file:')
    expect(JSON.stringify(metas)).not.toContain('chrome:')
    expect(JSON.stringify(metas)).not.toContain('blob:')

    cdp.emit({
      method: 'Page.frameNavigated',
      sessionId: 'sess-page-1',
      params: { frame: { url: 'https://example.com/next' } },
    })
    expect(session.meta()).toEqual({ url: 'https://example.com/next', title: '' })
    expect(metas.at(-1)).toEqual({ url: 'https://example.com/next', title: '' })

    cdp.emit({
      method: 'Page.frameNavigated',
      sessionId: 'sess-page-1',
      params: { frame: { url: 'about:blank' } },
    })
    expect(session.meta()).toEqual({ url: '', title: '' })
    session.close()
  })

  test('a page dialog is shown and dismissed so the page is not stuck', async () => {
    const cdp = scriptedCdp(reply)
    const dialogs: string[] = []
    const session = await startScreencastSession({
      wsEndpoint: 'ws://127.0.0.1:9/devtools/browser/helperbot',
      connect: async () => cdp.transport,
      onFrame: () => {},
      onMeta: () => {},
      onDialog: message => dialogs.push(message),
      log: () => {},
    })
    cdp.emit({
      method: 'Page.javascriptDialogOpening',
      sessionId: 'sess-page-1',
      params: { type: 'alert', message: 'Saved', url: 'https://example.com/orders' },
    })
    cdp.emit({
      method: 'Page.javascriptDialogOpening',
      sessionId: 'sess-page-1',
      params: { type: 'confirm', message: 'Leave this page?', url: 'https://example.com/orders' },
    })
    const handled = cdp.sent.filter(m => m.method === 'Page.handleJavaScriptDialog')
    expect(handled.map(m => m.params)).toEqual([{ accept: true }, { accept: false }])
    expect(dialogs).toEqual(['Saved', 'Leave this page?'])
    session.close()
  })

  test('page navigation events and screencast metadata update the url and the viewport', async () => {
    const { cdp, session, metas, frames } = await open()
    cdp.emit({
      method: 'Page.frameNavigated',
      sessionId: 'sess-page-1',
      params: { frame: { url: 'https://example.com/shipped' } },
    })
    expect(session.meta().url).toBe('https://example.com/shipped')
    expect(metas.at(-1)!.url).toBe('https://example.com/shipped')

    cdp.emit({
      method: 'Page.navigatedWithinDocument',
      sessionId: 'sess-page-1',
      params: { url: 'https://example.com/shipped#details' },
    })
    expect(session.meta().url).toBe('https://example.com/shipped#details')

    cdp.emit({
      method: 'Page.screencastFrame',
      sessionId: 'sess-page-1',
      params: {
        data: Buffer.from(tinyJpeg(780, 1688)).toString('base64'),
        sessionId: 7,
        metadata: { deviceWidth: 390, deviceHeight: 844, pageScaleFactor: 1, offsetTop: 12, scrollOffsetX: 0, scrollOffsetY: 0 },
      },
    })
    expect(frames.at(-1)).toEqual({ ...phone, offsetTop: 12 })
    session.close()
  })
})

function setupBotHome(home: string, bot = 'helperbot') {
  const botsDir = join(home, 'bots')
  const botDir = join(home, 'bot-repos', bot)
  mkdirSync(botsDir, { recursive: true })
  mkdirSync(botDir, { recursive: true })
  writeFileSync(join(botsDir, `${bot}.env`), `BOT_DIR=${botDir}\nBOT_CMD=echo\n`)
}

function lastMsg(sent: string[]): { t?: string; error?: string; controlling?: boolean; url?: string } {
  return JSON.parse(sent.at(-1)!) as { t?: string; error?: string; controlling?: boolean; url?: string }
}

function harness(admitted: () => boolean | Promise<boolean> = () => true, hubOpts: { admitCacheMs?: number; maxMessagesPerSec?: number } = {}) {
  const home = makeTemp()
  setupBotHome(home)
  let clock = 5_000
  const timers: { fn: () => void; ms: number }[] = []
  const calls: Array<Record<string, unknown>> = []
  const starts: Array<{ viewer?: { width: number; height: number; scale?: number } }> = []
  const resizes: Array<[number, number, number?]> = []
  let onFrameInfo: ((info: ViewportFrame) => void) | null = null
  const manager = createAgentBrowserManager({
    seeyouraiHome: home,
    now: () => clock,
    spawn: async ({ bot }) => ({
      wsEndpoint: `ws://127.0.0.1:9/devtools/browser/${bot}`,
      exited: new Promise<number>(() => {}),
      kill: () => {},
    }),
    log: () => {},
  })
  const session: ScreencastSession = {
    meta: () => ({ url: 'https://example.com/orders', title: 'Orders' }),
    resize: async (w, h, scale) => { resizes.push([w, h, scale]) },
    navigate: async url => {
      const checked = checkNavigateUrl(url)
      calls.push({ op: 'navigate', ok: checked.ok })
      return checked.ok ? { ok: true, url: checked.url } : checked
    },
    back: async () => { calls.push({ op: 'back' }); return { ok: true } },
    forward: async () => { calls.push({ op: 'forward' }); return { ok: true } },
    reload: async () => { calls.push({ op: 'reload' }); return { ok: true } },
    mouse: async ev => { calls.push({ op: 'mouse', ...ev }); return { ok: true } },
    key: async ev => { calls.push({ op: 'key', type: ev.type, key: ev.key }); return { ok: true } },
    insertText: async text => { calls.push({ op: 'text', text }); return { ok: true } },
    editableFocused: async () => false,
    close: () => { calls.push({ op: 'close' }) },
  }
  const hub = createBrowserHub({
    ...hubOpts,
    manager,
    now: () => clock,
    schedule: (fn, ms) => {
      const t = { fn, ms }
      timers.push(t)
      return t
    },
    cancelSchedule: t => {
      const i = timers.indexOf(t as { fn: () => void; ms: number })
      if (i >= 0) timers.splice(i, 1)
    },
    startScreencast: async opts => {
      starts.push({ viewer: opts.viewer })
      onFrameInfo = info => opts.onFrameInfo?.(info)
      opts.onMeta({ url: 'https://example.com/orders', title: 'Orders' })
      return session
    },
    log: () => {},
  })

  const viewer = (who = 'Alex') => {
    const sent: string[] = []
    const v: BrowserViewer = {
      data: { kind: 'browser', bot: 'helperbot', who, ip: '127.0.0.1', admitted: async () => admitted() },
      send: s => sent.push(s),
    }
    return { v, sent }
  }

  return {
    home,
    manager,
    hub,
    calls,
    starts,
    resizes,
    timers,
    viewer,
    showFrame: (info: ViewportFrame) => onFrameInfo?.(info),
    advance: (ms: number) => { clock += ms },
  }
}

const pointer = (x: number, y: number, phase = 'down') => JSON.stringify({
  t: 'pointer', phase, x, y, displayWidth: 390, displayHeight: 844,
})

needs('listen').describe('viewer size', () => {
  const size = (width: number, height: number, scale?: number) => JSON.stringify({ t: 'size', width, height, scale })

  test('a viewer that has not taken over does not size the screencast it opens', async () => {
    const h = harness()
    const { v } = h.viewer()
    await h.hub.open(v)
    await h.hub.message(v, size(800, 1100))
    await h.manager.ensure('helperbot')
    h.hub.onBrowserStart('helperbot', 'ws://x')
    await Promise.resolve()
    await Promise.resolve()
    expect(h.starts.at(-1)).toEqual({ viewer: undefined })
    expect(h.resizes).toEqual([])
  })

  test('a size that arrives while the screencast is still starting is applied once it is up', async () => {
    const h = harness()
    await h.manager.ensure('helperbot')
    const { v } = h.viewer()
    const opening = h.hub.open(v)
    await h.hub.message(v, JSON.stringify({ t: 'takeover' }))
    await h.hub.message(v, size(390, 700))
    await opening
    expect(h.resizes.at(-1)).toEqual([390, 700, 1])
  })

  test('a phone takeover that carries its full-screen size resizes the page once, to that size', async () => {
    const h = harness()
    await h.manager.ensure('helperbot')
    const { v } = h.viewer()
    await h.hub.open(v)
    // The small pane it is leaving.
    await h.hub.message(v, size(411, 300, 2))
    expect(h.resizes).toEqual([])
    await h.hub.message(v, JSON.stringify({ t: 'takeover', width: 411, height: 700, scale: 2 }))
    expect(h.resizes).toEqual([[411, 700, 2]])
    // The full-screen pane then reports the same size: nothing changes.
    await h.hub.message(v, size(411, 700, 2))
    expect(h.resizes.at(-1)).toEqual([411, 700, 2])
    expect(h.resizes.some(([w, ht]) => w === 411 && ht !== 700)).toBe(false)
  })

  test('a later resize reaches the running screencast, and nonsense is ignored', async () => {
    const h = harness()
    await h.manager.ensure('helperbot')
    const { v } = h.viewer()
    await h.hub.open(v)
    await h.hub.message(v, JSON.stringify({ t: 'takeover' }))
    await h.hub.message(v, size(1000, 600))
    expect(h.resizes.at(-1)).toEqual([1000, 600, 1])
    await h.hub.message(v, size(-5, 600))
    await h.hub.message(v, JSON.stringify({ t: 'size', width: 'wide', height: 600 }))
    expect(h.resizes).toEqual([[1000, 600, 1]])
    await h.hub.message(v, size(1170, 1800, 3))
    expect(h.resizes.at(-1)).toEqual([1170, 1800, 3])
    await h.hub.message(v, size(800, 600, 50))
    expect(h.resizes.at(-1)).toEqual([800, 600, 3])
  })

  test('a non-owner cannot resize the screencast', async () => {
    const h = harness(() => false)
    await h.manager.ensure('helperbot')
    const { v } = h.viewer()
    await h.hub.open(v)
    await h.hub.message(v, size(1000, 600))
    expect(h.resizes).toEqual([])
  })
})

describe('owner take-over', () => {
  needs('listen').test('refuses input until take-over, then maps the point and sends it', async () => {
    const h = harness()
    await h.manager.ensure('helperbot')
    const { v, sent } = h.viewer()
    await h.hub.open(v)

    await h.hub.message(v, pointer(195, 422))
    expect(lastMsg(sent).error).toBe(TAKE_OVER_FIRST)
    expect(h.calls.some(c => c.op === 'mouse')).toBe(false)

    await h.hub.message(v, JSON.stringify({ t: 'takeover' }))
    expect(h.manager.isOwnerControlled('helperbot')).toBe(true)
    expect(lastMsg(sent).controlling).toBe(true)

    await h.hub.message(v, pointer(195, 422))
    expect(lastMsg(sent).error).toBe(WAITING_FOR_FRAME)
    expect(h.calls.some(c => c.op === 'mouse')).toBe(false)

    h.showFrame(phone)
    await h.hub.message(v, pointer(195, 422))
    expect(h.calls.at(-1)).toEqual({ op: 'mouse', type: 'mousePressed', x: 195, y: 422 })

    await h.hub.message(v, JSON.stringify({ t: 'wheel', x: 10, y: 20, displayWidth: 390, displayHeight: 422, deltaX: 0, deltaY: 21 }))
    expect(h.calls.at(-1)).toEqual({ op: 'mouse', type: 'mouseWheel', x: 10, y: 40, deltaX: 0, deltaY: 42 })

    // A wheel over the bars (outside the drawn picture) is refused like a click there.
    const before = h.calls.length
    await h.hub.message(v, JSON.stringify({ t: 'wheel', x: -5, y: 20, displayWidth: 390, displayHeight: 422, deltaX: 0, deltaY: 21 }))
    expect(lastMsg(sent).error).toBe(POINT_OUTSIDE)
    expect(h.calls.length).toBe(before)

    await h.hub.message(v, JSON.stringify({ t: 'text', text: 'Alex' }))
    expect(h.calls.at(-1)).toEqual({ op: 'text', text: 'Alex' })
    await h.hub.message(v, JSON.stringify({ t: 'key', type: 'keyDown', key: 'Enter', code: 'Enter', keyCode: 13 }))
    expect(h.calls.at(-1)).toMatchObject({ op: 'key', type: 'keyDown', key: 'Enter' })
  })

  needs('listen').test('navigate, back, forward, and reload go to the page only while controlling', async () => {
    const h = harness()
    await h.manager.ensure('helperbot')
    const { v, sent } = h.viewer()
    await h.hub.open(v)

    await h.hub.message(v, JSON.stringify({ t: 'reload' }))
    expect(lastMsg(sent).error).toBe(TAKE_OVER_FIRST)

    await h.hub.message(v, JSON.stringify({ t: 'takeover' }))
    await h.hub.message(v, JSON.stringify({ t: 'navigate', url: 'file:///tmp/secret' }))
    expect(lastMsg(sent).error).toContain('file:')
    expect(h.calls.some(c => c.op === 'navigate' && c.ok === true)).toBe(false)

    await h.hub.message(v, JSON.stringify({ t: 'navigate', url: 'https://example.com/next' }))
    expect(h.calls.at(-1)).toEqual({ op: 'navigate', ok: true })
    await h.hub.message(v, JSON.stringify({ t: 'back' }))
    await h.hub.message(v, JSON.stringify({ t: 'forward' }))
    await h.hub.message(v, JSON.stringify({ t: 'reload' }))
    expect(h.calls.map(c => c.op)).toEqual(['navigate', 'navigate', 'back', 'forward', 'reload'])
  })

  needs('listen').test('hand back, disconnect, and idle each end control', async () => {
    const h = harness()
    await h.manager.ensure('helperbot')
    const owner = h.viewer('Alex')
    const other = h.viewer('Sam')
    await h.hub.open(owner.v)
    await h.hub.open(other.v)
    h.showFrame(phone)

    await h.hub.message(owner.v, JSON.stringify({ t: 'takeover' }))
    expect(h.manager.isOwnerControlled('helperbot')).toBe(true)

    // The other viewer can watch, and cannot type until they take over.
    await h.hub.message(other.v, pointer(195, 422))
    expect(lastMsg(other.sent).error).toBe(TAKE_OVER_FIRST)
    expect(h.calls.some(c => c.op === 'mouse')).toBe(false)

    await h.hub.message(owner.v, JSON.stringify({ t: 'handback' }))
    expect(h.manager.isOwnerControlled('helperbot')).toBe(false)
    await h.hub.message(owner.v, pointer(195, 422))
    expect(lastMsg(owner.sent).error).toBe(TAKE_OVER_FIRST)

    await h.hub.message(owner.v, JSON.stringify({ t: 'takeover' }))
    h.hub.close(owner.v)
    expect(h.manager.isOwnerControlled('helperbot')).toBe(false)
    // The other viewer is still watching.
    expect(h.hub.viewerCount).toBe(1)

    await h.hub.message(other.v, JSON.stringify({ t: 'takeover' }))
    expect(h.timers.some(t => t.ms === OWNER_CONTROL_IDLE_MS)).toBe(true)
    h.advance(OWNER_CONTROL_IDLE_MS - 1)
    expect(h.hub.sweepControl()).toEqual([])
    h.advance(1)
    expect(h.hub.sweepControl()).toEqual(['helperbot'])
    expect(h.manager.isOwnerControlled('helperbot')).toBe(false)

    await h.hub.message(other.v, JSON.stringify({ t: 'takeover' }))
    const armed = h.timers.at(-1)!
    h.advance(OWNER_CONTROL_IDLE_MS)
    armed.fn()
    expect(h.manager.isOwnerControlled('helperbot')).toBe(false)
  })

  needs('listen').test('input during control resets the idle timer', async () => {
    const h = harness()
    await h.manager.ensure('helperbot')
    const { v } = h.viewer()
    await h.hub.open(v)
    h.showFrame(phone)
    await h.hub.message(v, JSON.stringify({ t: 'takeover' }))

    h.advance(OWNER_CONTROL_IDLE_MS - 1_000)
    await h.hub.message(v, pointer(195, 422))
    h.advance(OWNER_CONTROL_IDLE_MS - 1_000)
    expect(h.hub.sweepControl()).toEqual([])
    expect(h.manager.isOwnerControlled('helperbot')).toBe(true)
    h.advance(1_000)
    expect(h.hub.sweepControl()).toEqual(['helperbot'])
  })

  needs('listen').test('input is refused for a non-owner scope, including after the socket is already open', async () => {
    let scope: SessionScope = 'owner'
    const h = harness(() => requireOwner({ access: 'full', via: 'session', scope, peerIp: '100.64.0.2' }) === null)
    await h.manager.ensure('helperbot')
    const { v, sent } = h.viewer()
    await h.hub.open(v)
    h.showFrame(phone)

    scope = 'no-terminal'
    await h.hub.message(v, JSON.stringify({ t: 'takeover' }))
    expect(lastMsg(sent).error).toBe(OWNER_ONLY_INPUT)
    expect(h.manager.isOwnerControlled('helperbot')).toBe(false)

    scope = 'chat'
    await h.hub.message(v, pointer(195, 422))
    expect(lastMsg(sent).error).toBe(OWNER_ONLY_INPUT)
    expect(h.calls.some(c => c.op === 'mouse')).toBe(false)

    scope = 'owner'
    await h.hub.message(v, JSON.stringify({ t: 'takeover' }))
    expect(h.manager.isOwnerControlled('helperbot')).toBe(true)
    await h.hub.message(v, pointer(195, 422))
    expect(h.calls.some(c => c.op === 'mouse')).toBe(true)

    scope = 'chat'
    h.advance(2_000) // a positive owner check is trusted for under 2 s
    const before = h.calls.filter(c => c.op === 'mouse').length
    await h.hub.message(v, pointer(10, 10))
    expect(lastMsg(sent).error).toBe(OWNER_ONLY_INPUT)
    expect(h.calls.filter(c => c.op === 'mouse').length).toBe(before)
    expect(h.manager.isOwnerControlled('helperbot')).toBe(false)
  })

  needs('listen').test('the agent endpoint fails while the owner has the browser', async () => {
    const h = harness()
    await h.manager.ensure('helperbot')
    const { v } = h.viewer()
    await h.hub.open(v)
    await h.hub.message(v, JSON.stringify({ t: 'takeover' }))

    const url = new URL('http://127.0.0.1/api/bot/helperbot/browser/endpoint')
    const res = await browserRoutes(
      new Request(url.href, { method: 'POST' }),
      url,
      { peerIp: '127.0.0.1', access: 'full', via: 'loopback' },
      { seeyouraiHome: h.home, browserManager: h.manager, browserHub: h.hub },
    )
    expect(res?.status).toBe(409)
    expect(await res?.json()).toMatchObject({ error: OWNER_USING_BROWSER, reason: 'owner-controlled' })
    await expect(h.manager.ensure('helperbot')).rejects.toThrow(OWNER_USING_BROWSER)

    await h.hub.message(v, JSON.stringify({ t: 'handback' }))
    const again = await browserRoutes(
      new Request(url.href, { method: 'POST' }),
      url,
      { peerIp: '127.0.0.1', access: 'full', via: 'loopback' },
      { seeyouraiHome: h.home, browserManager: h.manager, browserHub: h.hub },
    )
    expect(again?.status).toBe(200)

    expect(h.hub.status('helperbot').ownerControlled).toBe(false)
  })

  needs('listen').test('the agent cannot stop the browser during a takeover', async () => {
    const h = harness()
    await h.manager.ensure('helperbot')
    const { v } = h.viewer()
    await h.hub.open(v)
    await h.hub.message(v, JSON.stringify({ t: 'takeover' }))

    const url = new URL('http://127.0.0.1/api/bot/helperbot/browser/stop')
    const stopAs = (ctx: Parameters<typeof browserRoutes>[2]) =>
      browserRoutes(new Request(url.href, { method: 'POST' }), url, ctx, { seeyouraiHome: h.home, browserManager: h.manager, browserHub: h.hub })
    const res = await stopAs({ peerIp: '127.0.0.1', access: 'full', via: 'loopback' })
    expect(res?.status).toBe(409)
    expect(await res?.json()).toMatchObject({ error: OWNER_USING_BROWSER, reason: 'owner-controlled' })
    expect(h.manager.get('helperbot')).toBeTruthy()
    expect(h.manager.isOwnerControlled('helperbot')).toBe(true)

  })

  test('take-over does nothing when the browser is not running', async () => {
    const h = harness()
    const { v, sent } = h.viewer()
    await h.hub.open(v)
    await h.hub.message(v, JSON.stringify({ t: 'takeover' }))
    expect(lastMsg(sent).error).toBe(BROWSER_NOT_RUNNING)
    expect(h.manager.isOwnerControlled('helperbot')).toBe(false)
  })

  needs('listen').test('a take-over that lands after the viewer has left does not lock the agent out', async () => {
    let releaseAdmit: (ok: boolean) => void = () => {}
    const h = harness(() => new Promise<boolean>(resolve => { releaseAdmit = resolve }))
    await h.manager.ensure('helperbot')
    const { v } = h.viewer()
    await h.hub.open(v)
    const pending = h.hub.message(v, JSON.stringify({ t: 'takeover' }))
    h.hub.close(v)
    releaseAdmit(true)
    await pending
    expect(h.manager.isOwnerControlled('helperbot')).toBe(false)
    expect(h.hub.viewerCount).toBe(0)
  })
})

needs('listen').describe('a page that does not answer', () => {
  test('the CDP call times out so Hand back still runs', async () => {
    const home = makeTemp()
    setupBotHome(home)
    let clock = 5_000
    const timers: { fn: () => void; ms: number }[] = []
    const schedule = (fn: () => void, ms: number) => {
      const t = { fn, ms }
      timers.push(t)
      return t
    }
    const cancelSchedule = (t: unknown) => {
      const i = timers.indexOf(t as { fn: () => void; ms: number })
      if (i >= 0) timers.splice(i, 1)
    }
    const cdp = scriptedCdp(
      msg => {
        if (msg.method === 'Target.getTargets') {
          return { targetInfos: [{ targetId: 'page-1', type: 'page', title: 'Orders', url: 'https://example.com/orders' }] }
        }
        if (msg.method === 'Target.attachToTarget') return { sessionId: 'sess-page-1' }
        if (msg.method === 'Runtime.evaluate') return { result: { type: 'number', value: 2 } }
        return {}
      },
      { hang: method => method === 'Input.dispatchMouseEvent' },
    )
    let resolveExit!: (code: number) => void
    const manager = createAgentBrowserManager({
      seeyouraiHome: home,
      now: () => clock,
      spawn: async ({ bot }) => ({
        wsEndpoint: `ws://127.0.0.1:9/devtools/browser/${bot}`,
        exited: new Promise<number>(r => { resolveExit = r }),
        kill: () => resolveExit(0),
      }),
      log: () => {},
    })
    const sent: string[] = []
    const viewer: BrowserViewer = {
      data: { kind: 'browser', bot: 'helperbot', who: 'Alex', ip: '127.0.0.1', admitted: async () => true },
      send: s => sent.push(s),
    }
    const hub = createBrowserHub({
      manager,
      now: () => clock,
      schedule,
      cancelSchedule,
      connectCdp: async () => cdp.transport,
      log: () => {},
    })

    try {
      await manager.ensure('helperbot')
      await hub.open(viewer)
      cdp.emit({
        method: 'Page.screencastFrame',
        sessionId: 'sess-page-1',
        params: {
          data: Buffer.from(tinyJpeg(780, 1688)).toString('base64'),
          sessionId: 3,
          metadata: { deviceWidth: 390, deviceHeight: 844, pageScaleFactor: 1, offsetTop: 0 },
        },
      })

      await hub.message(viewer, JSON.stringify({ t: 'takeover' }))
      expect(manager.isOwnerControlled('helperbot')).toBe(true)

      const click = hub.message(viewer, JSON.stringify({
        t: 'pointer', phase: 'down', x: 195, y: 422, displayWidth: 390, displayHeight: 844,
      }))
      let hung: { fn: () => void; ms: number } | undefined
      for (let i = 0; i < 20 && !hung; i++) {
        await Promise.resolve()
        hung = timers.find(t => t.ms === CDP_CALL_TIMEOUT_MS)
      }
      expect(hung?.ms).toBe(CDP_CALL_TIMEOUT_MS)
      const before = cdp.sent.filter(m => m.method === 'Page.navigate').length
      hung!.fn()
      await click
      expect(lastMsg(sent).error).toBe('The page did not answer in time.')

      await hub.message(viewer, JSON.stringify({ t: 'handback' }))
      expect(manager.isOwnerControlled('helperbot')).toBe(false)

      await hub.message(viewer, JSON.stringify({ t: 'takeover' }))
      await hub.message(viewer, JSON.stringify({ t: 'navigate', url: 'https://example.com/next' }))
      expect(cdp.sent.filter(m => m.method === 'Page.navigate').length).toBe(before + 1)
      expect(manager.isOwnerControlled('helperbot')).toBe(true)
    } finally {
      hub.close(viewer)
      await manager.stopAll()
    }
  })

  test('hand back does not wait behind a queue of wheel events', async () => {
    const home = makeTemp()
    setupBotHome(home)
    let clock = 5_000
    const timers: { fn: () => void; ms: number }[] = []
    const schedule = (fn: () => void, ms: number) => {
      const t = { fn, ms }
      timers.push(t)
      return t
    }
    const cancelSchedule = (t: unknown) => {
      const i = timers.indexOf(t as { fn: () => void; ms: number })
      if (i >= 0) timers.splice(i, 1)
    }
    const cdp = scriptedCdp(
      msg => {
        if (msg.method === 'Target.getTargets') {
          return { targetInfos: [{ targetId: 'page-1', type: 'page', title: 'Orders', url: 'https://example.com/orders' }] }
        }
        if (msg.method === 'Target.attachToTarget') return { sessionId: 'sess-page-1' }
        if (msg.method === 'Runtime.evaluate') return { result: { type: 'number', value: 2 } }
        return {}
      },
      { hang: method => method === 'Input.dispatchMouseEvent' },
    )
    let resolveExit!: (code: number) => void
    const manager = createAgentBrowserManager({
      seeyouraiHome: home,
      now: () => clock,
      spawn: async ({ bot }) => ({
        wsEndpoint: `ws://127.0.0.1:9/devtools/browser/${bot}`,
        exited: new Promise<number>(r => { resolveExit = r }),
        kill: () => resolveExit(0),
      }),
      log: () => {},
    })
    const viewer: BrowserViewer = {
      data: { kind: 'browser', bot: 'helperbot', who: 'Alex', ip: '127.0.0.1', admitted: async () => true },
      send: () => {},
    }
    const hub = createBrowserHub({
      manager,
      now: () => clock,
      schedule,
      cancelSchedule,
      connectCdp: async () => cdp.transport,
      log: () => {},
    })
    const wheel = (deltaY: number) => JSON.stringify({
      t: 'wheel', x: 10, y: 20, displayWidth: 390, displayHeight: 844, deltaX: 0, deltaY,
    })
    const mice = () => cdp.sent.filter(m => m.method === 'Input.dispatchMouseEvent')

    try {
      await manager.ensure('helperbot')
      await hub.open(viewer)
      cdp.emit({
        method: 'Page.screencastFrame',
        sessionId: 'sess-page-1',
        params: {
          data: Buffer.from(tinyJpeg(390, 844)).toString('base64'),
          sessionId: 3,
          metadata: { deviceWidth: 390, deviceHeight: 844, pageScaleFactor: 1, offsetTop: 0, deviceScaleFactor: 1 },
        },
      })
      await hub.message(viewer, JSON.stringify({ t: 'takeover' }))
      expect(manager.isOwnerControlled('helperbot')).toBe(true)

      const first = hub.message(viewer, wheel(1))
      for (let i = 0; i < 20 && mice().length < 1; i++) await Promise.resolve()
      expect(mice()).toHaveLength(1)
      for (let n = 0; n < 29; n++) void hub.message(viewer, wheel(1))
      expect(mice()).toHaveLength(1)

      let handed = false
      const back = hub.message(viewer, JSON.stringify({ t: 'handback' }))
      void back.then(() => { handed = true })
      for (let i = 0; i < 30 && !handed; i++) await Promise.resolve()
      expect(handed).toBe(true)
      expect(manager.isOwnerControlled('helperbot')).toBe(false)
      expect(mice()).toHaveLength(1)

      const hung = timers.find(t => t.ms === CDP_CALL_TIMEOUT_MS)
      expect(hung).toBeDefined()
      hung!.fn()
      await first
      for (let i = 0; i < 20; i++) await Promise.resolve()
      expect(mice()).toHaveLength(1)
    } finally {
      for (const t of timers) t.fn()
      hub.close(viewer)
      await manager.stopAll()
    }
  })

  test('wheel events that arrive while a call is pending are merged into one', async () => {
    const home = makeTemp()
    setupBotHome(home)
    const timers: { fn: () => void; ms: number }[] = []
    const schedule = (fn: () => void, ms: number) => {
      const t = { fn, ms }
      timers.push(t)
      return t
    }
    const cancelSchedule = (t: unknown) => {
      const i = timers.indexOf(t as { fn: () => void; ms: number })
      if (i >= 0) timers.splice(i, 1)
    }
    let hangMice = true
    const cdp = scriptedCdp(
      msg => {
        if (msg.method === 'Target.getTargets') {
          return { targetInfos: [{ targetId: 'page-1', type: 'page', title: 'Orders', url: 'https://example.com/orders' }] }
        }
        if (msg.method === 'Target.attachToTarget') return { sessionId: 'sess-page-1' }
        if (msg.method === 'Runtime.evaluate') return { result: { type: 'number', value: 1 } }
        return {}
      },
      { hang: method => hangMice && method === 'Input.dispatchMouseEvent' },
    )
    let resolveExit!: (code: number) => void
    const manager = createAgentBrowserManager({
      seeyouraiHome: home,
      now: () => 5_000,
      spawn: async ({ bot }) => ({
        wsEndpoint: `ws://127.0.0.1:9/devtools/browser/${bot}`,
        exited: new Promise<number>(r => { resolveExit = r }),
        kill: () => resolveExit(0),
      }),
      log: () => {},
    })
    const viewer: BrowserViewer = {
      data: { kind: 'browser', bot: 'helperbot', who: 'Alex', ip: '127.0.0.1', admitted: async () => true },
      send: () => {},
    }
    const hub = createBrowserHub({
      manager,
      schedule,
      cancelSchedule,
      connectCdp: async () => cdp.transport,
      log: () => {},
    })
    const wheel = (deltaY: number) => JSON.stringify({
      t: 'wheel', x: 10, y: 20, displayWidth: 390, displayHeight: 844, deltaX: 0, deltaY,
    })
    const mice = () => cdp.sent.filter(m => m.method === 'Input.dispatchMouseEvent')

    try {
      await manager.ensure('helperbot')
      await hub.open(viewer)
      cdp.emit({
        method: 'Page.screencastFrame',
        sessionId: 'sess-page-1',
        params: {
          data: Buffer.from(tinyJpeg(390, 844)).toString('base64'),
          sessionId: 3,
          metadata: { deviceWidth: 390, deviceHeight: 844, pageScaleFactor: 1, offsetTop: 0, deviceScaleFactor: 1 },
        },
      })
      await hub.message(viewer, JSON.stringify({ t: 'takeover' }))
      const first = hub.message(viewer, wheel(1))
      for (let i = 0; i < 20 && mice().length < 1; i++) await Promise.resolve()
      void hub.message(viewer, wheel(2))
      void hub.message(viewer, wheel(4))
      expect(mice()).toHaveLength(1)

      hangMice = false
      const hung = timers.find(t => t.ms === CDP_CALL_TIMEOUT_MS)
      expect(hung).toBeDefined()
      hung!.fn()
      await first
      for (let i = 0; i < 20 && mice().length < 2; i++) await Promise.resolve()
      expect(mice()).toHaveLength(2)
      expect(mice()[1]?.params).toMatchObject({ type: 'mouseWheel', deltaY: 6 })
    } finally {
      for (const t of timers) t.fn()
      hub.close(viewer)
      await manager.stopAll()
    }
  })
})

needs('listen').describe('the browser idles out after the viewer leaves', () => {
  test('detaches the screencast session so an idle sweep can stop it', async () => {
    const home = makeTemp()
    setupBotHome(home)
    let clock = 10_000
    let attached = false
    const cdp = scriptedCdp(msg => {
      if (msg.method === 'Target.getTargets') {
        return {
          targetInfos: [{ targetId: 'page-1', type: 'page', title: 'Orders', url: 'https://example.com/orders', attached }],
        }
      }
      if (msg.method === 'Target.attachToTarget') {
        attached = true
        return { sessionId: 'sess-page-1' }
      }
      if (msg.method === 'Target.detachFromTarget') {
        attached = false
        return {}
      }
      if (msg.method === 'Runtime.evaluate') return { result: { type: 'number', value: 1 } }
      return {}
    })
    let resolveExit!: (code: number) => void
    const manager = createAgentBrowserManager({
      seeyouraiHome: home,
      idleMs: 60_000,
      now: () => clock,
      connectCdp: async () => cdp.transport,
      spawn: async ({ bot }) => ({
        wsEndpoint: `ws://127.0.0.1:9/devtools/browser/${bot}`,
        exited: new Promise<number>(r => { resolveExit = r }),
        kill: () => resolveExit(0),
      }),
      log: () => {},
    })
    const viewer: BrowserViewer = {
      data: { kind: 'browser', bot: 'helperbot', who: 'Alex', ip: '127.0.0.1', admitted: async () => true },
      send: () => {},
    }
    const hub = createBrowserHub({
      manager,
      now: () => clock,
      connectCdp: async () => cdp.transport,
      log: () => {},
    })

    try {
      await manager.ensure('helperbot')
      await hub.open(viewer)
      expect(attached).toBe(true)
      expect(cdp.sent.some(m => m.method === 'Target.detachFromTarget')).toBe(false)

      hub.close(viewer)
      expect(attached).toBe(false)
      expect(cdp.sent.some(m => m.method === 'Target.detachFromTarget' && m.params?.sessionId === 'sess-page-1')).toBe(true)

      clock += 59_999
      expect(await manager.sweepIdle()).toEqual([])
      clock += 1
      expect(await manager.sweepIdle()).toEqual(['helperbot'])
      expect(manager.get('helperbot')).toBeNull()
    } finally {
      hub.close(viewer)
      await manager.stopAll()
    }
  })
})

needs('listen').describe('daemon owner check on every browser message', () => {
  test('a session that loses full access can no longer send input', async () => {
    const home = makeTemp()
    setupBotHome(home)
    const cdp = scriptedCdp(() => ({}))
    const aDir = authDir(home)
    const token = await createSession(aDir, 'Alex', {
      meta: { scope: 'owner' },
      also: s => ({ ...s, enforce: true }),
    })
    if (!token) throw new Error('could not create owner session')

    const daemon = await startDaemon({
      port: 0,
      seeyouraiHome: home,
      hasSession: async () => false,
      version: 'test',
      appApiPort: null,
      boardWatch: false,
      workerService: false,
      socketSweepClock: { setInterval: () => 1, clearInterval: () => {} },
      spawnBrowser: async ({ bot }) => ({
        wsEndpoint: `ws://127.0.0.1:9/devtools/browser/${bot}`,
        exited: new Promise<number>(() => {}),
        kill: () => {},
      }),
      connectCdp: async () => cdp.transport,
      browserAdmitCacheMs: 0,
    })

    try {
      const origin = `http://localhost:${daemon.port}`
      const started = await fetch(`${origin}/api/bot/helperbot/browser/endpoint`, { method: 'POST' })
      expect(started.status).toBe(200)

      const ws = new WebSocket(`ws://localhost:${daemon.port}/ws/browser/helperbot`, {
        headers: { origin, cookie: `${SESSION_COOKIE}=${token}` },
      } as unknown as string[])
      const queued: string[] = []
      const waiters: Array<(s: string) => void> = []
      ws.addEventListener('message', ev => {
        if (typeof ev.data !== 'string') return
        const waiter = waiters.shift()
        if (waiter) waiter(ev.data)
        else queued.push(ev.data)
      })
      const next = () => {
        const ready = queued.shift()
        if (ready) return Promise.resolve(ready)
        return new Promise<string>(resolve => waiters.push(resolve))
      }
      const until = async (pred: (m: { t?: string; error?: string; controlling?: boolean; running?: boolean }) => boolean) => {
        for (;;) {
          const msg = JSON.parse(await next()) as { t?: string; error?: string; controlling?: boolean; running?: boolean }
          if (pred(msg)) return msg
        }
      }

      const opened = await until(m => m.t === 'state' && m.running === true)
      expect(opened.t).toBe('state')

      ws.send(JSON.stringify({ t: 'pointer', phase: 'down', x: 1, y: 1, displayWidth: 10, displayHeight: 10 }))
      expect(await until(m => m.t === 'error')).toEqual({ t: 'error', error: TAKE_OVER_FIRST })

      ws.send(JSON.stringify({ t: 'takeover' }))
      const controlling = await until(m => m.t === 'state' && m.controlling === true)
      expect(controlling.controlling).toBe(true)
      const blockedEndpoint = await fetch(`${origin}/api/bot/helperbot/browser/endpoint`, { method: 'POST' })
      expect(blockedEndpoint.status).toBe(409)
      expect(await blockedEndpoint.json()).toMatchObject({ error: OWNER_USING_BROWSER })

      const key = await digest(token)
      await updateAuth(aDir, s => {
        const rec = s.sessions[key]
        if (!rec) return s
        return { ...s, sessions: { ...s.sessions, [key]: { ...rec, scope: 'chat' } } }
      })

      const before = cdp.sent.filter(m => m.method === 'Input.dispatchMouseEvent').length
      ws.send(JSON.stringify({ t: 'pointer', phase: 'down', x: 1, y: 1, displayWidth: 10, displayHeight: 10 }))
      expect(await until(m => m.t === 'error')).toEqual({ t: 'error', error: OWNER_ONLY_INPUT })
      expect(cdp.sent.filter(m => m.method === 'Input.dispatchMouseEvent').length).toBe(before)

      const endpoint = await fetch(`${origin}/api/bot/helperbot/browser/endpoint`, { method: 'POST' })
      expect(endpoint.status).toBe(200)
      ws.close()
    } finally {
      daemon.stop()
    }
  })
})

needs('listen').describe('owner input ordering, windows and flood control', () => {
  test('down, up, key and text sent while a call is pending all reach CDP in order', async () => {
    const home = makeTemp()
    setupBotHome(home)
    const timers: { fn: () => void; ms: number }[] = []
    const schedule = (fn: () => void, ms: number) => {
      const t = { fn, ms }
      timers.push(t)
      return t
    }
    const cancelSchedule = (t: unknown) => {
      const i = timers.indexOf(t as { fn: () => void; ms: number })
      if (i >= 0) timers.splice(i, 1)
    }
    let hangNext = true
    const cdp = scriptedCdp(
      msg => {
        if (msg.method === 'Target.getTargets') {
          return { targetInfos: [{ targetId: 'page-1', type: 'page', title: 'Orders', url: 'https://example.com/orders' }] }
        }
        if (msg.method === 'Target.attachToTarget') return { sessionId: 'sess-page-1' }
        if (msg.method === 'Runtime.evaluate') return { result: { type: 'number', value: 1 } }
        return {}
      },
      {
        hang: method => {
          if (method !== 'Input.dispatchMouseEvent' || !hangNext) return false
          hangNext = false
          return true
        },
      },
    )
    let resolveExit!: (code: number) => void
    const manager = createAgentBrowserManager({
      seeyouraiHome: home,
      now: () => 5_000,
      spawn: async ({ bot }) => ({
        wsEndpoint: `ws://127.0.0.1:9/devtools/browser/${bot}`,
        exited: new Promise<number>(r => { resolveExit = r }),
        kill: () => resolveExit(0),
      }),
      log: () => {},
    })
    const viewer: BrowserViewer = {
      data: { kind: 'browser', bot: 'helperbot', who: 'Alex', ip: '127.0.0.1', admitted: async () => true },
      send: () => {},
    }
    const hub = createBrowserHub({ manager, now: () => 5_000, schedule, cancelSchedule, connectCdp: async () => cdp.transport, log: () => {} })
    const input = () => cdp.sent
      .filter(m => m.method.startsWith('Input.'))
      .map(m => `${m.method}:${String(m.params?.type ?? m.params?.text ?? '')}`)

    try {
      await manager.ensure('helperbot')
      await hub.open(viewer)
      cdp.emit({
        method: 'Page.screencastFrame',
        sessionId: 'sess-page-1',
        params: {
          data: Buffer.from(tinyJpeg(390, 844)).toString('base64'),
          sessionId: 3,
          metadata: { deviceWidth: 390, deviceHeight: 844, pageScaleFactor: 1, offsetTop: 0, deviceScaleFactor: 1 },
        },
      })
      await hub.message(viewer, JSON.stringify({ t: 'takeover' }))

      const first = hub.message(viewer, pointer(10, 10, 'down'))
      for (let i = 0; i < 20 && input().length < 1; i++) await Promise.resolve()
      expect(input()).toEqual(['Input.dispatchMouseEvent:mousePressed'])

      void hub.message(viewer, pointer(10, 10, 'up'))
      void hub.message(viewer, JSON.stringify({ t: 'key', type: 'keyDown', key: 'a', code: 'KeyA' }))
      void hub.message(viewer, JSON.stringify({ t: 'key', type: 'keyUp', key: 'a', code: 'KeyA' }))
      void hub.message(viewer, JSON.stringify({ t: 'text', text: 'h' }))
      void hub.message(viewer, JSON.stringify({ t: 'text', text: 'i' }))
      expect(input()).toHaveLength(1)

      timers.find(t => t.ms === CDP_CALL_TIMEOUT_MS)!.fn()
      await first
      for (let i = 0; i < 100 && input().length < 6; i++) await Promise.resolve()
      expect(input()).toEqual([
        'Input.dispatchMouseEvent:mousePressed',
        'Input.dispatchMouseEvent:mouseReleased',
        'Input.dispatchKeyEvent:keyDown',
        'Input.dispatchKeyEvent:keyUp',
        'Input.insertText:h',
        'Input.insertText:i',
      ])
    } finally {
      for (const t of timers) t.fn()
      hub.close(viewer)
      await manager.stopAll()
    }
  })

  test('a second window cannot take the browser from the one that holds it', async () => {
    const h = harness()
    await h.manager.ensure('helperbot')
    const a = h.viewer('Alex')
    const b = h.viewer('Alex')
    await h.hub.open(a.v)
    await h.hub.open(b.v)
    await h.hub.message(a.v, JSON.stringify({ t: 'takeover' }))
    expect(lastMsg(a.sent).controlling).toBe(true)

    await h.hub.message(b.v, JSON.stringify({ t: 'takeover' }))
    expect(lastMsg(b.sent).error).toBe(TAKEN_BY_OTHER_WINDOW)
    expect(lastMsg(a.sent).controlling).toBe(true)
    h.showFrame(phone)
    await h.hub.message(a.v, pointer(195, 422))
    expect(h.calls.some(c => c.op === 'mouse')).toBe(true)

    await h.hub.message(a.v, JSON.stringify({ t: 'handback' }))
    await h.hub.message(b.v, JSON.stringify({ t: 'takeover' }))
    expect(lastMsg(b.sent).controlling).toBe(true)
  })

  test('a second window cannot hand back the control the first window holds', async () => {
    const h = harness()
    await h.manager.ensure('helperbot')
    const a = h.viewer('Alex')
    const b = h.viewer('Alex')
    await h.hub.open(a.v)
    await h.hub.open(b.v)
    h.showFrame(phone)
    await h.hub.message(a.v, JSON.stringify({ t: 'takeover' }))

    await h.hub.message(b.v, JSON.stringify({ t: 'handback' }))
    expect(h.manager.isOwnerControlled('helperbot')).toBe(true)
    await h.hub.message(b.v, JSON.stringify({ t: 'takeover' }))
    expect(lastMsg(b.sent).error).toBe(TAKEN_BY_OTHER_WINDOW)
    await h.hub.message(a.v, pointer(195, 422))
    expect(h.calls.some(c => c.op === 'mouse')).toBe(true)
  })

  test('a full held-input list drops an old press, never the release of a click or key', async () => {
    const home = makeTemp()
    setupBotHome(home)
    const timers: { fn: () => void; ms: number }[] = []
    const schedule = (fn: () => void, ms: number) => {
      const t = { fn, ms }
      timers.push(t)
      return t
    }
    const cancelSchedule = (t: unknown) => {
      const i = timers.indexOf(t as { fn: () => void; ms: number })
      if (i >= 0) timers.splice(i, 1)
    }
    let hangNext = true
    const cdp = scriptedCdp(
      msg => {
        if (msg.method === 'Target.getTargets') {
          return { targetInfos: [{ targetId: 'page-1', type: 'page', title: 'Orders', url: 'https://example.com/orders' }] }
        }
        if (msg.method === 'Target.attachToTarget') return { sessionId: 'sess-page-1' }
        if (msg.method === 'Runtime.evaluate') return { result: { type: 'number', value: 1 } }
        return {}
      },
      {
        hang: method => {
          if (method !== 'Input.dispatchMouseEvent' || !hangNext) return false
          hangNext = false
          return true
        },
      },
    )
    let resolveExit!: (code: number) => void
    const manager = createAgentBrowserManager({
      seeyouraiHome: home,
      now: () => 5_000,
      spawn: async ({ bot }) => ({
        wsEndpoint: `ws://127.0.0.1:9/devtools/browser/${bot}`,
        exited: new Promise<number>(r => { resolveExit = r }),
        kill: () => resolveExit(0),
      }),
      log: () => {},
    })
    const viewer: BrowserViewer = {
      data: { kind: 'browser', bot: 'helperbot', who: 'Alex', ip: '127.0.0.1', admitted: async () => true },
      send: () => {},
    }
    const hub = createBrowserHub({
      manager, now: () => 5_000, schedule, cancelSchedule, connectCdp: async () => cdp.transport,
      maxMessagesPerSec: 10_000, log: () => {},
    })
    const input = () => cdp.sent.filter(m => m.method.startsWith('Input.'))

    try {
      await manager.ensure('helperbot')
      await hub.open(viewer)
      cdp.emit({
        method: 'Page.screencastFrame',
        sessionId: 'sess-page-1',
        params: {
          data: Buffer.from(tinyJpeg(390, 844)).toString('base64'),
          sessionId: 3,
          metadata: { deviceWidth: 390, deviceHeight: 844, pageScaleFactor: 1, offsetTop: 0, deviceScaleFactor: 1 },
        },
      })
      await hub.message(viewer, JSON.stringify({ t: 'takeover' }))
      const first = hub.message(viewer, pointer(10, 10, 'down'))
      for (let i = 0; i < 20 && input().length < 1; i++) await Promise.resolve()

      for (let i = 0; i < 300; i++) void hub.message(viewer, JSON.stringify({ t: 'text', text: 'x' }))
      void hub.message(viewer, pointer(10, 10, 'up'))
      void hub.message(viewer, JSON.stringify({ t: 'key', type: 'keyUp', key: 'a', code: 'KeyA' }))

      timers.find(t => t.ms === CDP_CALL_TIMEOUT_MS)!.fn()
      await first
      for (let i = 0; i < 2000 && !input().some(m => m.method === 'Input.dispatchKeyEvent'); i++) await Promise.resolve()
      expect(input().some(m => m.params?.type === 'mouseReleased')).toBe(true)
      expect(input().some(m => m.params?.type === 'keyUp')).toBe(true)
    } finally {
      for (const t of timers) t.fn()
      hub.close(viewer)
      await manager.stopAll()
    }
  })

  test('a burst of moves reuses the owner check, and a takeover always checks again', async () => {
    let checks = 0
    let ok = true
    const h = harness(() => { checks++; return ok })
    await h.manager.ensure('helperbot')
    const { v, sent } = h.viewer()
    await h.hub.open(v)
    h.showFrame(phone)
    await h.hub.message(v, JSON.stringify({ t: 'takeover' }))
    const afterTakeover = checks
    for (let i = 0; i < 20; i++) await h.hub.message(v, pointer(195, 422, 'move'))
    expect(checks).toBe(afterTakeover)
    expect(h.calls.filter(c => c.op === 'mouse')).toHaveLength(20)

    h.advance(2_000)
    ok = false
    await h.hub.message(v, pointer(195, 422, 'move'))
    expect(lastMsg(sent).error).toBe(OWNER_ONLY_INPUT)
    const before = checks
    await h.hub.message(v, JSON.stringify({ t: 'takeover' }))
    expect(checks).toBe(before + 1)
  })

  test('a socket over its message budget has the extra messages dropped, and can still hand back', async () => {
    const h = harness(() => true, { maxMessagesPerSec: 5 })
    await h.manager.ensure('helperbot')
    const { v } = h.viewer()
    await h.hub.open(v)
    h.showFrame(phone)
    await h.hub.message(v, JSON.stringify({ t: 'takeover' }))
    for (let i = 0; i < 20; i++) await h.hub.message(v, pointer(195, 422, 'move'))
    expect(h.calls.filter(c => c.op === 'mouse').length).toBeLessThan(6)

    await h.hub.message(v, JSON.stringify({ t: 'handback' }))
    expect(h.manager.isOwnerControlled('helperbot')).toBe(false)

    h.advance(1_000)
    await h.hub.message(v, JSON.stringify({ t: 'takeover' }))
    expect(h.manager.isOwnerControlled('helperbot')).toBe(true)
  })
})
