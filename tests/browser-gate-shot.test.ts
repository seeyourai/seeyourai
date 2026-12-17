// The agent's screenshots stay at CSS size even when the browser runs at a 2x compositor, and the 2x flag
// is only passed when video can be used (ffmpeg exists). A fake Chrome answers; no real browser.

import { afterEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { headlessShellArgs, defaultSpawn } from '../src/lib/browser/agent-browser.ts'
import { cssSizedScreenshotParams, openCdpGate, ratioFromMetrics, type LayoutMetrics } from '../src/lib/browser/cdp-gate.ts'

const stops: Array<() => void> = []
afterEach(() => { while (stops.length) stops.pop()?.() })

const at2x: LayoutMetrics = {
  layoutViewport: { pageX: 0, pageY: 0, clientWidth: 1600, clientHeight: 1200 },
  cssLayoutViewport: { pageX: 0, pageY: 120, clientWidth: 800, clientHeight: 600 },
  cssVisualViewport: { pageX: 0, pageY: 120, clientWidth: 800, clientHeight: 600 },
  cssContentSize: { x: 0, y: 0, width: 800, height: 3000 },
}
const at1x: LayoutMetrics = { ...at2x, layoutViewport: { clientWidth: 800, clientHeight: 600 } }

describe('the ratio comes from Chrome, not the page', () => {
  test('device viewport over CSS viewport, clamped to 1-4', () => {
    expect(ratioFromMetrics(at2x)).toBe(2)
    expect(ratioFromMetrics(at1x)).toBe(1)
    expect(ratioFromMetrics({ layoutViewport: { clientWidth: 8000, clientHeight: 6000 }, cssLayoutViewport: { clientWidth: 800, clientHeight: 600 } })).toBe(4)
    expect(ratioFromMetrics(null)).toBe(1)
    expect(ratioFromMetrics({ layoutViewport: { clientWidth: 400, clientHeight: 300 }, cssLayoutViewport: { clientWidth: 800, clientHeight: 600 } })).toBe(1)
  })
})

describe('cssSizedScreenshotParams', () => {
  test('a plain screenshot is clipped to the visible (scrolled) page at 1 / ratio', () => {
    expect(cssSizedScreenshotParams({ format: 'png' }, at2x)).toEqual({
      format: 'png',
      clip: { x: 0, y: 120, width: 800, height: 600, scale: 0.5 },
    })
  })
  test('a full-page screenshot is clipped to the whole content, from its origin', () => {
    const m = { ...at2x, cssContentSize: { x: 5, y: 7, width: 800, height: 3000 } }
    expect(cssSizedScreenshotParams({ captureBeyondViewport: true }, m)).toMatchObject({
      clip: { x: 5, y: 7, width: 800, height: 3000, scale: 0.5 },
    })
  })
  test("the agent's own clip keeps its place; a scale it chose is left as it is", () => {
    expect(cssSizedScreenshotParams({ clip: { x: 10, y: 20, width: 100, height: 50 } }, at2x)).toEqual({
      clip: { x: 10, y: 20, width: 100, height: 50, scale: 0.5 },
    })
    expect(cssSizedScreenshotParams({ clip: { x: 10, y: 20, width: 100, height: 50, scale: 2 } }, at2x)).toBeNull()
  })
  test('at ratio 1, or with no metrics, the command is left alone', () => {
    expect(cssSizedScreenshotParams({ format: 'png' }, at1x)).toBeNull()
    expect(cssSizedScreenshotParams({ format: 'png' }, null)).toBeNull()
  })
})

interface FakeOpts {
  metrics?: LayoutMetrics | 'never'
  /** Held replies, released by the test. */
  hold?: boolean
  /** What a hostile page would answer for devicePixelRatio. Nothing may ask. */
  onEvaluate?: () => void
}

function fakeChrome(o: FakeOpts = {}) {
  const log: Array<{ method: string; params: Record<string, unknown> }> = []
  let held: Array<() => void> = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req, bun) { return bun.upgrade(req) ? undefined : new Response('no', { status: 426 }) },
    websocket: {
      message(ws, raw) {
        const m = JSON.parse(String(raw)) as { id: number; method: string; params?: Record<string, unknown> }
        log.push({ method: m.method, params: m.params ?? {} })
        const reply = () => ws.send(JSON.stringify({ id: m.id, result: m.method === 'Page.getLayoutMetrics' ? (o.metrics ?? at2x) : m.method === 'Page.captureScreenshot' ? { data: 'AAAA' } : {} }))
        if (m.method === 'Runtime.evaluate') { o.onEvaluate?.(); ws.send(JSON.stringify({ id: m.id, result: { result: { value: 9 } } })); return }
        if (m.method === 'Page.getLayoutMetrics' && o.metrics === 'never') return
        if (m.method === 'Page.getLayoutMetrics' && o.hold) { held.push(reply); return }
        reply()
      },
    },
  })
  stops.push(() => server.stop(true))
  return { log, url: `ws://127.0.0.1:${server.port}/`, release: () => { const h = held; held = []; for (const f of h) f() }, methods: () => log.map(l => l.method) }
}

async function connect(upstream: string, extra: { blocked?: () => boolean; ownCallTimeoutMs?: number } = {}) {
  const gate = openCdpGate({ upstream, blocked: extra.blocked ?? (() => false), ...(extra.ownCallTimeoutMs ? { ownCallTimeoutMs: extra.ownCallTimeoutMs } : {}) })
  stops.push(() => gate.close())
  const agent = new WebSocket(gate.url)
  stops.push(() => agent.close())
  await new Promise(r => agent.addEventListener('open', r, { once: true }))
  const got: Array<Record<string, unknown>> = []
  agent.addEventListener('message', ev => got.push(JSON.parse(String(ev.data))))
  const send = (id: number, method: string, params: Record<string, unknown> = {}) => agent.send(JSON.stringify({ id, method, params, sessionId: 'page-1' }))
  const until = async (pred: () => boolean) => { for (let i = 0; i < 200 && !pred(); i++) await new Promise(r => setTimeout(r, 10)) }
  return { gate, agent, got, send, until }
}

const shotParams = (log: Array<{ method: string; params: Record<string, unknown> }>) => log.filter(l => l.method === 'Page.captureScreenshot').map(l => l.params)

needs('listen').describe('the gate keeps the agent at CSS size', () => {
  test('on a 2x page the screenshot asks for scale 0.5, the page is never asked for its ratio, and the agent id comes back', async () => {
    let asked = 0
    const chrome = fakeChrome({ onEvaluate: () => { asked++ } })
    const a = await connect(chrome.url)
    a.send(7, 'Page.captureScreenshot', { format: 'png' })
    await a.until(() => a.got.length === 1)
    expect(a.got[0]).toEqual({ id: 7, result: { data: 'AAAA' } })
    expect(shotParams(chrome.log)).toEqual([{ format: 'png', clip: { x: 0, y: 120, width: 800, height: 600, scale: 0.5 } }])
    expect(asked).toBe(0)
    expect(chrome.methods()).not.toContain('Runtime.evaluate')
  })
  test('on a 1x page the command goes through untouched', async () => {
    const chrome = fakeChrome({ metrics: at1x })
    const a = await connect(chrome.url)
    a.send(7, 'Page.captureScreenshot', { format: 'png' })
    await a.until(() => a.got.length === 1)
    expect(shotParams(chrome.log)).toEqual([{ format: 'png' }])
  })
  test('a message after a screenshot waits behind it, so a click cannot overtake it', async () => {
    const chrome = fakeChrome({ hold: true })
    const a = await connect(chrome.url)
    a.send(1, 'Page.captureScreenshot', { format: 'png' })
    a.send(2, 'Input.dispatchMouseEvent', { type: 'mousePressed' })
    a.send(3, 'Input.dispatchMouseEvent', { type: 'mouseReleased' })
    await a.until(() => chrome.methods().includes('Page.getLayoutMetrics'))
    await new Promise(r => setTimeout(r, 60))
    expect(chrome.methods()).toEqual(['Page.getLayoutMetrics'])
    chrome.release()
    await a.until(() => a.got.length === 3)
    expect(chrome.methods()).toEqual(['Page.getLayoutMetrics', 'Page.captureScreenshot', 'Input.dispatchMouseEvent', 'Input.dispatchMouseEvent'])
    expect(a.got.map(m => m.id)).toEqual([1, 2, 3])
  })
  test('once the agent sets its own device metrics, its screenshots on that session are left alone', async () => {
    const chrome = fakeChrome()
    const a = await connect(chrome.url)
    a.send(1, 'Emulation.setDeviceMetricsOverride', { width: 1000, height: 700, deviceScaleFactor: 2, mobile: false })
    a.send(2, 'Page.captureScreenshot', { format: 'png' })
    await a.until(() => a.got.length === 2)
    expect(chrome.methods()).toEqual(['Emulation.setDeviceMetricsOverride', 'Page.captureScreenshot'])
    expect(shotParams(chrome.log)).toEqual([{ format: 'png' }])
    // Clearing it gives the gate its job back.
    a.send(3, 'Emulation.clearDeviceMetricsOverride')
    a.send(4, 'Page.captureScreenshot', { format: 'png' })
    await a.until(() => a.got.length === 4)
    expect(shotParams(chrome.log).at(-1)).toMatchObject({ clip: { scale: 0.5 } })
  })
  test('if Chrome does not answer in time the command goes through as it was, and a late answer is ignored', async () => {
    const chrome = fakeChrome({ metrics: 'never' })
    const a = await connect(chrome.url, { ownCallTimeoutMs: 40 })
    a.send(5, 'Page.captureScreenshot', { format: 'png' })
    a.send(6, 'Input.dispatchMouseEvent', { type: 'mouseMoved' })
    await a.until(() => a.got.length === 2)
    expect(shotParams(chrome.log)).toEqual([{ format: 'png' }])
    expect(a.got.map(m => m.id)).toEqual([5, 6])
  })
  test('a takeover while a screenshot is pending refuses it and what waited behind it', async () => {
    const chrome = fakeChrome({ hold: true })
    let blocked = false
    const a = await connect(chrome.url, { blocked: () => blocked })
    a.send(1, 'Page.captureScreenshot', { format: 'png' })
    a.send(2, 'Input.dispatchMouseEvent', { type: 'mousePressed' })
    await a.until(() => chrome.methods().includes('Page.getLayoutMetrics'))
    blocked = true
    chrome.release()
    await a.until(() => a.got.length === 2)
    expect(a.got.every(m => 'error' in m)).toBe(true)
    expect(a.got.map(m => m.id).sort()).toEqual([1, 2])
    expect(chrome.methods()).toEqual(['Page.getLayoutMetrics'])
  })
})

describe('the 2x flag is only for hosts that can play video', () => {
  test('without highDpi (no ffmpeg) the browser starts exactly as before', () => {
    expect(headlessShellArgs({ profileDir: '/p' }).some(a => a.startsWith('--force-device-scale-factor'))).toBe(false)
    expect(headlessShellArgs({ profileDir: '/p', highDpi: false }).some(a => a.startsWith('--force-device-scale-factor'))).toBe(false)
  })
  test('with highDpi it runs at 2x, and keeps the pipe and the profile', () => {
    const args = headlessShellArgs({ profileDir: '/p', highDpi: true })
    expect(args).toContain('--force-device-scale-factor=2')
    expect(args).toContain('--remote-debugging-pipe')
    expect(args).toContain('--user-data-dir=/p')
  })
  test("the manager's default spawn passes highDpi from the ffmpeg check", async () => {
    for (const has of [true, false]) {
      const seen: unknown[] = []
      const spawn = defaultSpawn({ hasFfmpeg: () => has, launch: (async (o: unknown) => { seen.push(o); throw new Error('stop here') }) as never })
      await spawn({ bot: 'helperbot', profileDir: '/p' }).catch(() => {})
      expect(seen).toEqual([{ profileDir: '/p', highDpi: has }])
    }
  })
})
