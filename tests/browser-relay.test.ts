import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync } from './tmp.ts'
import { needs } from './helpers/capabilities.ts'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAgentBrowserManager } from '../src/lib/browser/agent-browser.ts'
import { startScreencastSession, type CdpTransport } from '../src/lib/browser/cdp-screencast.ts'
import { browserRoutes } from '../src/commands/browser-routes.ts'
import { runBrowserCli } from '../src/commands/browser-cli.ts'
import { createBrowserHub } from '../src/commands/browser-ws.ts'
import { startDaemon } from '../src/commands/daemon.ts'
import { authDir, createSession, revokeSession, updateAuth } from '../src/lib/access/auth-store.ts'
import { SESSION_COOKIE } from '../src/commands/auth-routes.ts'

const temps: string[] = []
const makeTemp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'seeyourai-relay-test-'))
  temps.push(dir)
  return dir
}

afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true })
})

function createFakeCdp() {
  const sent: Array<{ id?: number; method: string; params?: Record<string, unknown>; sessionId?: string }> = []
  let onMsg: ((data: string) => void) | null = null
  let onClosed: (() => void) | null = null
  let closed = false

  const emit = (obj: unknown) => {
    onMsg?.(JSON.stringify(obj))
  }

  const transport: CdpTransport = {
    send(raw) {
      const msg = JSON.parse(raw) as { id: number; method: string; params?: Record<string, unknown>; sessionId?: string }
      sent.push(msg)
      if (msg.method === 'Target.getTargets') {
        emit({
          id: msg.id,
          result: {
            targetInfos: [
              { targetId: 'page-1', type: 'page', title: 'Example Page', url: 'http://127.0.0.1:9999/demo.html' },
            ],
          },
        })
      } else if (msg.method === 'Target.attachToTarget') {
        emit({ id: msg.id, result: { sessionId: `sess-${String(msg.params?.targetId ?? '1')}` } })
      } else {
        emit({ id: msg.id, result: {} })
      }
    },
    onMessage(cb) { onMsg = cb },
    onClose(cb) { onClosed = cb },
    close() {
      if (closed) return
      closed = true
      onClosed?.()
    },
  }

  return { transport, sent, emit }
}

describe('startScreencastSession (fake CDP)', () => {
  test('attaches to page, relays JPEG frames and URL/title updates, acks frames', async () => {
    const cdp = createFakeCdp()
    const frames: Uint8Array[] = []
    const metas: Array<{ url: string; title: string }> = []

    const session = await startScreencastSession({
      wsEndpoint: 'ws://127.0.0.1:1234/devtools/browser/test',
      connect: async () => cdp.transport,
      minFrameIntervalMs: 0,
      onFrame: f => frames.push(f),
      onMeta: m => metas.push(m),
      log: () => {},
    })

    expect(metas).toEqual([{ url: 'http://127.0.0.1:9999/demo.html', title: 'Example Page' }])
    expect(cdp.sent.some(m => m.method === 'Page.startScreencast')).toBe(true)

    const payload = Buffer.from('fake-jpeg-bytes')
    cdp.emit({
      method: 'Page.screencastFrame',
      sessionId: 'sess-page-1',
      params: { data: payload.toString('base64'), sessionId: 42 },
    })
    expect(frames).toHaveLength(1)
    expect(Buffer.from(frames[0]!)).toEqual(payload)
    expect(cdp.sent.some(m => m.method === 'Page.screencastFrameAck' && m.params?.sessionId === 42)).toBe(true)

    cdp.emit({
      method: 'Target.targetInfoChanged',
      params: { targetInfo: { targetId: 'page-1', type: 'page', title: 'Updated Title', url: 'http://127.0.0.1:9999/next.html' } },
    })
    expect(metas[metas.length - 1]).toEqual({ url: 'http://127.0.0.1:9999/next.html', title: 'Updated Title' })

    await session.resize(640, 480)
    const restarts = cdp.sent.filter(m => m.method === 'Page.startScreencast')
    expect(restarts.length).toBeGreaterThanOrEqual(2)
    expect(restarts[restarts.length - 1]!.params?.maxWidth).toBe(640)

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

needs('listen').describe('browserRoutes access control', () => {
  test('status is owner-only (loopback and limited scopes refused), endpoint is loopback-only', async () => {
    const home = makeTemp()
    setupBotHome(home)
    const manager = createAgentBrowserManager({
      seeyouraiHome: home,
      spawn: async ({ bot }) => ({
        wsEndpoint: `ws://127.0.0.1:45678/devtools/browser/${bot}`,
        exited: new Promise(() => {}),
        kill: () => {},
      }),
      log: () => {},
    })
    const hub = createBrowserHub({ manager, log: () => {} })
    const o = { seeyouraiHome: home, browserManager: manager, browserHub: hub }

    // Loopback is NOT owner for GET /api/bot/helperbot/browser
    const statusLoopback = await browserRoutes(
      new Request('http://localhost/api/bot/helperbot/browser'),
      new URL('http://localhost/api/bot/helperbot/browser'),
      { peerIp: '127.0.0.1', access: 'full', via: 'loopback' },
      o,
    )
    expect(statusLoopback?.status).toBe(403)

    // Remote sign-in with limited scope is NOT owner
    const statusLimited = await browserRoutes(
      new Request('http://localhost/api/bot/helperbot/browser'),
      new URL('http://localhost/api/bot/helperbot/browser'),
      { peerIp: '100.64.0.2', access: 'full', via: 'session', scope: 'no-terminal' },
      o,
    )
    expect(statusLimited?.status).toBe(403)

    // Full owner session IS allowed
    const statusOwner = await browserRoutes(
      new Request('http://localhost/api/bot/helperbot/browser'),
      new URL('http://localhost/api/bot/helperbot/browser'),
      { peerIp: '100.64.0.2', access: 'full', via: 'session', scope: 'owner' },
      o,
    )
    expect(statusOwner?.status).toBe(200)
    expect(await statusOwner?.json()).toMatchObject({ bot: 'helperbot', running: false, url: '', title: '', ownerControlled: false, pinned: null })

    // Remote caller cannot fetch CDP endpoint
    const epRemote = await browserRoutes(
      new Request('http://localhost/api/bot/helperbot/browser/endpoint', { method: 'POST' }),
      new URL('http://localhost/api/bot/helperbot/browser/endpoint'),
      { peerIp: '100.64.0.2', access: 'full', via: 'session', scope: 'owner' },
      o,
    )
    expect(epRemote?.status).toBe(403)

    // Loopback CAN fetch CDP endpoint
    const epLocal = await browserRoutes(
      new Request('http://localhost/api/bot/helperbot/browser/endpoint', { method: 'POST' }),
      new URL('http://localhost/api/bot/helperbot/browser/endpoint'),
      { peerIp: '127.0.0.1', access: 'full', via: 'loopback' },
      o,
    )
    expect(epLocal?.status).toBe(200)
    const epBody = await epLocal?.json() as { bot: string; wsEndpoint: string; running: boolean }
    expect(epBody.bot).toBe('helperbot')
    expect(epBody.running).toBe(true)
    expect(epBody.wsEndpoint).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[0-9a-f-]{36}$/)
    expect(epBody.wsEndpoint).not.toBe('ws://127.0.0.1:45678/devtools/browser/helperbot')

    // Proxied request arriving from 127.0.0.1 (e.g. Tailscale Serve) is REFUSED
    const epForwarded = await browserRoutes(
      new Request('http://127.0.0.1:4300/api/bot/helperbot/browser/endpoint', {
        method: 'POST',
        headers: { host: '127.0.0.1:4300', 'x-forwarded-for': '100.64.0.2' },
      }),
      new URL('http://127.0.0.1:4300/api/bot/helperbot/browser/endpoint'),
      { peerIp: '127.0.0.1', access: 'full', via: 'perimeter' },
      o,
    )
    expect(epForwarded?.status).toBe(403)

    const epRemoteHost = await browserRoutes(
      new Request('http://demo-host.example.ts.net/api/bot/helperbot/browser/endpoint', {
        method: 'POST',
        headers: { host: 'demo-host.example.ts.net' },
      }),
      new URL('http://demo-host.example.ts.net/api/bot/helperbot/browser/endpoint'),
      { peerIp: '127.0.0.1', access: 'full', via: 'perimeter' },
      o,
    )
    expect(epRemoteHost?.status).toBe(403)
  })
})

needs('listen').describe('daemon /ws/browser/<bot> live view', () => {
  test('enforces owner-only WS and streams state + binary JPEG frames from fake CDP', async () => {
    const home = makeTemp()
    setupBotHome(home)
    const cdp = createFakeCdp()
    const exit = Promise.withResolvers<number>()

    // Configure sign-in with an owner full session and a limited no-terminal session
    const aDir = authDir(home)
    const ownerTok = await createSession(aDir, 'Owner Mac', {
      meta: { scope: 'owner' },
      also: s => ({ ...s, enforce: true }),
    })
    expect(ownerTok).toBeTruthy()
    const limitedTok = await createSession(aDir, 'Phone', {
      meta: { scope: 'no-terminal' },
    })

    const daemon = await startDaemon({
      port: 0,
      seeyouraiHome: home,
      hasSession: async () => false,
      version: 'test',
      appApiPort: null,
      boardWatch: false,
      workerService: false,
      spawnBrowser: async ({ bot }) => ({
        wsEndpoint: `ws://127.0.0.1:46000/devtools/browser/${bot}`,
        exited: exit.promise,
        kill: () => exit.resolve(0),
      }),
      connectCdp: async () => cdp.transport,
    })

    try {
      const origin = `http://localhost:${daemon.port}`

      // 1. Loopback without owner cookie is refused (403)
      const noCookie = await fetch(`${origin}/api/bot/helperbot/browser`, { headers: { origin } })
      expect(noCookie.status).toBe(403)

      // 2. Limited scope session is refused (403)
      const limitedRes = await fetch(`${origin}/api/bot/helperbot/browser`, {
        headers: { origin, cookie: `${SESSION_COOKIE}=${limitedTok}` },
      })
      expect(limitedRes.status).toBe(403)

      // 3. Start browser via loopback endpoint
      const epRes = await fetch(`${origin}/api/bot/helperbot/browser/endpoint`, { method: 'POST' })
      expect(epRes.status).toBe(200)

      // 4. Connect owner WebSocket and receive state + binary JPEG frame
      const received: Array<string | Uint8Array> = []
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`ws://localhost:${daemon.port}/ws/browser/helperbot`, {
          headers: { origin, cookie: `${SESSION_COOKIE}=${ownerTok}` },
        } as unknown as string[])
        ws.binaryType = 'arraybuffer'
        let frameSent = false
        ws.addEventListener('message', ev => {
          if (typeof ev.data === 'string') {
            received.push(ev.data)
            const parsed = JSON.parse(ev.data) as { t?: string; url?: string }
            if (parsed.t === 'state' && parsed.url && !frameSent) {
              frameSent = true
              cdp.emit({
                method: 'Page.screencastFrame',
                sessionId: 'sess-page-1',
                params: { data: Buffer.from('jpeg-1').toString('base64'), sessionId: 1 },
              })
            }
          } else {
            received.push(new Uint8Array(ev.data as ArrayBuffer))
            ws.close()
            resolve()
          }
        })
        ws.addEventListener('error', () => reject(new Error('ws error')))
      })

      const states = received.filter((x): x is string => typeof x === 'string').map(s => JSON.parse(s) as { t: string; running: boolean; url: string; title: string })
      expect(states.some(s => s.t === 'state' && s.running === true && s.title === 'Example Page')).toBe(true)
      const bins = received.filter((x): x is Uint8Array => typeof x !== 'string')
      expect(bins).toHaveLength(1)
      // One kind byte (1 = JPEG) in front of the picture.
      expect(bins[0]![0]).toBe(1)
      expect(Buffer.from(bins[0]!.subarray(1)).toString()).toBe('jpeg-1')
      const stop = await fetch(`${origin}/api/bot/helperbot/browser/stop`, { method: 'POST' })
      expect(stop.status).toBe(200)
    } finally {
      daemon.stop()
    }
  })

  test('the next socket sweep closes a revoked owner session even when the perimeter still admits it', async () => {
    const home = makeTemp()
    setupBotHome(home)
    const aDir = authDir(home)
    const token = await createSession(aDir, 'Demo owner', { meta: { scope: 'owner' } })
    if (!token) throw new Error('could not create owner session')
    let sweep!: () => void
    const daemon = await startDaemon({
      port: 0,
      seeyouraiHome: home,
      hasSession: async () => false,
      version: 'test',
      appApiPort: null,
      boardWatch: false,
      workerService: false,
      socketSweepClock: {
        setInterval(fn) {
          sweep = fn
          return 1
        },
        clearInterval() {},
      },
    })

    try {
      const origin = `http://localhost:${daemon.port}`
      const ws = new WebSocket(`ws://localhost:${daemon.port}/ws/browser/helperbot`, {
        headers: { origin, cookie: `${SESSION_COOKIE}=${token}` },
      } as unknown as string[])
      const firstState = new Promise<void>((resolve, reject) => {
        ws.addEventListener('message', () => resolve(), { once: true })
        ws.addEventListener('error', () => reject(new Error('ws error')), { once: true })
      })
      const closed = new Promise<number>(resolve => ws.addEventListener('close', ev => resolve(ev.code), { once: true }))
      await firstState
      await revokeSession(aDir, token)
      sweep()
      expect(await closed).toBe(4401)
    } finally {
      daemon.stop()
    }
  })

  test.each(['on', 'off', 'watch'] as const)('serves the local endpoint with sign-in %s', async mode => {
    const home = makeTemp()
    setupBotHome(home)
    await updateAuth(authDir(home), s => ({ ...s, enforce: mode === 'on', watch: mode === 'watch' }))
    const exit = Promise.withResolvers<number>()
    const wsEndpoint = 'ws://127.0.0.1:46001/devtools/browser/helperbot'
    const daemon = await startDaemon({
      port: 0,
      seeyouraiHome: home,
      hasSession: async () => false,
      version: 'test',
      appApiPort: null,
      boardWatch: false,
      workerService: false,
      spawnBrowser: async () => ({
        wsEndpoint,
        exited: exit.promise,
        kill: () => exit.resolve(0),
      }),
    })

    try {
      const cli = { home, env: { BOT_NAME: 'helperbot' }, cwd: home, port: daemon.port }
      const started = await runBrowserCli(['endpoint'], cli)
      expect(started.code).toBe(0)
      expect(started.text).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[0-9a-f-]{36}$/)
      expect(started.text).not.toBe(wsEndpoint)
      expect(await runBrowserCli(['stop'], cli)).toEqual({ text: 'stopped browser for helperbot', code: 0 })
    } finally {
      daemon.stop()
    }
  })
})

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }

describe('viewer-sized page', () => {
  const open = async (viewer?: { width: number; height: number; scale?: number }) => {
    const cdp = createFakeCdp()
    const session = await startScreencastSession({
      wsEndpoint: 'ws://127.0.0.1:1234/devtools/browser/test',
      connect: async () => cdp.transport,
      minFrameIntervalMs: 0,
      ...(viewer ? { viewer } : {}),
      onFrame: () => {},
      onMeta: () => {},
      log: () => {},
    })
    return { cdp, session }
  }
  const methods = (cdp: ReturnType<typeof createFakeCdp>) => cdp.sent.map(m => m.method)

  test('the page viewport takes the pane size, so the picture has the pane\'s shape', async () => {
    const { cdp, session } = await open({ width: 390, height: 500, scale: 2 })
    const set = cdp.sent.find(m => m.method === 'Emulation.setDeviceMetricsOverride')!
    expect(set.params).toEqual({ width: 390, height: 500, deviceScaleFactor: 2, mobile: true })
    expect(set.sessionId).toBe('sess-page-1')
    const cast = cdp.sent.find(m => m.method === 'Page.startScreencast')!
    expect(cast.params?.maxWidth).toBe(780)
    expect(cast.params?.maxHeight).toBe(1000)
    expect(cast.params?.quality).toBe(90)
    expect(methods(cdp).indexOf('Emulation.setDeviceMetricsOverride')).toBeLessThan(methods(cdp).indexOf('Page.startScreencast'))
    session.close()
  })

  test('the screencast is sharp: high JPEG quality, a retina pane at its real device size', async () => {
    const { cdp, session } = await open({ width: 800, height: 600, scale: 2 })
    const cast = cdp.sent.find(m => m.method === 'Page.startScreencast')!
    expect(cast.params).toMatchObject({ format: 'jpeg', quality: 90, maxWidth: 1600, maxHeight: 1200 })
    expect(cdp.sent.find(m => m.method === 'Emulation.setDeviceMetricsOverride')!.params).toMatchObject({ width: 800, height: 600, deviceScaleFactor: 2, mobile: false })
    session.close()
  })

  test('a huge pane is held to the bounds, and a tiny one is raised to a minimum', async () => {
    const big = await open({ width: 4000, height: 2000, scale: 1 })
    const set = big.cdp.sent.find(m => m.method === 'Emulation.setDeviceMetricsOverride')!
    expect(set.params).toMatchObject({ width: 2000, height: 2000 })
    big.session.close()
    const tiny = await open({ width: 10, height: 10 })
    expect(tiny.cdp.sent.find(m => m.method === 'Emulation.setDeviceMetricsOverride')!.params).toMatchObject({ width: 320, height: 400 })
    tiny.session.close()
  })

  test('a later resize moves the viewport and restarts the screencast; the same size does nothing', async () => {
    const { cdp, session } = await open({ width: 800, height: 600 })
    const count = () => cdp.sent.filter(m => m.method === 'Emulation.setDeviceMetricsOverride').length
    expect(count()).toBe(1)
    await session.resize(800, 600, 1)
    expect(count()).toBe(1)
    await session.resize(1000, 500, 1)
    expect(count()).toBe(2)
    expect(cdp.sent.filter(m => m.method === 'Emulation.setDeviceMetricsOverride').at(-1)!.params).toMatchObject({ width: 1000, height: 500 })
    expect(cdp.sent.filter(m => m.method === 'Page.startScreencast').at(-1)!.params?.maxWidth).toBe(1000)
    session.close()
  })

  test('closing gives the page its own size back before detaching', async () => {
    const { cdp, session } = await open({ width: 800, height: 600 })
    session.close()
    await flush()
    const m = methods(cdp)
    // The browser runs at a 2x compositor, so the page is put back to its own size at ratio 1 (not just cleared).
    const sets = cdp.sent.filter(x => x.method === 'Emulation.setDeviceMetricsOverride')
    const last = sets.at(-1)!
    expect(last.params).toMatchObject({ width: 0, height: 0, deviceScaleFactor: 1, mobile: false })
    expect(last.sessionId).toBe('sess-page-1')
    expect(m.lastIndexOf('Emulation.setDeviceMetricsOverride')).toBeLessThan(m.indexOf('Target.detachFromTarget'))
  })

  test('without a viewer size the page is never resized', async () => {
    const { cdp, session } = await open()
    session.close()
    await flush()
    expect(methods(cdp).some(m => m.startsWith('Emulation.'))).toBe(false)
  })
})
