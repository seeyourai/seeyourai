import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { needs } from './helpers/capabilities.ts'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir, createSession, hashPassword, loadAuth, updateAuth } from '../src/lib/access/auth-store.ts'
import { createDeviceRequestStore, mintDeviceSession, listSessions } from '../src/lib/access/device-requests.ts'
import { createGate } from '../src/lib/access/gate.ts'
import { classifyRoute, DEFAULT_DEVICE_SCOPE, scopeAllows } from '../src/lib/access/scope-policy.ts'
import { createPinGuard } from '../src/lib/access/pin-guard.ts'
import { createPasswordGuard } from '../src/lib/access/password-guard.ts'
import { createThrottle } from '../src/lib/access/throttle.ts'
import { authRoutes, parseCookies, SESSION_COOKIE } from '../src/commands/auth-routes.ts'
import { accessRoutes } from '../src/commands/access-routes.ts'
import { deviceRoutes } from '../src/commands/device-routes.ts'
import { authDeviceDecide, authRemoteSignIn } from '../src/commands/auth.ts'
import { startDaemon } from '../src/commands/daemon.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'

const dirs: string[] = []
async function makeHome(prefix = 'sya-remote-'): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), prefix))
  dirs.push(d)
  return d
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true })))
})

const NO_TAILNET = async () => ({ kind: 'unknown' as const })
const FIXED_NOW = 1_700_000_000_000

describe('remote PIN/password sign-in blocked by default', () => {
  test('POST /auth/pin and /auth/password: allowed at direct loopback, refused from non-loopback or proxy, allowed with opt-in', async () => {
    const home = await makeHome()
    const aDir = authDir(home)
    const pinHash = await hashPassword('482917')
    const pwHash = await hashPassword('correct horse battery staple')
    await updateAuth(aDir, s => ({ ...s, profile: 'locked', enforce: true, pinHash, passwordHash: pwHash }))

    const throttle = createThrottle()
    const pinGuard = createPinGuard({ now: () => FIXED_NOW })
    const passwordGuard = createPasswordGuard()
    const deps = {
      authDirPath: aDir,
      origin: 'http://127.0.0.1:4300',
      loginOnlyCidrs: [] as string[],
      throttle,
      pinGuard,
      passwordGuard,
    }

    // 1. Direct loopback -> allowed
    {
      const rPin = await authRoutes(
        new Request('http://127.0.0.1:4300/auth/pin', {
          method: 'POST',
          headers: { 'content-type': 'application/json', host: '127.0.0.1:4300' },
          body: JSON.stringify({ pin: '482917' }),
        }),
        new URL('http://127.0.0.1:4300/auth/pin'),
        { peerIp: '127.0.0.1' },
        { ...deps, peerIp: '127.0.0.1' },
      )
      expect(rPin?.status).toBe(200)

      const rPw = await authRoutes(
        new Request('http://127.0.0.1:4300/auth/password', {
          method: 'POST',
          headers: { 'content-type': 'application/json', host: '127.0.0.1:4300' },
          body: JSON.stringify({ password: 'correct horse battery staple' }),
        }),
        new URL('http://127.0.0.1:4300/auth/password'),
        { peerIp: '127.0.0.1' },
        { ...deps, peerIp: '127.0.0.1' },
      )
      expect(rPw?.status).toBe(200)
    }

    // 2. Non-loopback (192.0.2.50) -> refused 403 with clear message
    for (const [path, body] of [
      ['/auth/pin', { pin: '482917' }],
      ['/auth/password', { password: 'correct horse battery staple' }],
    ] as const) {
      const r = await authRoutes(
        new Request(`http://demo-host:4300${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', host: 'demo-host:4300' },
          body: JSON.stringify(body),
        }),
        new URL(`http://demo-host:4300${path}`),
        { peerIp: '192.0.2.50' },
        { ...deps, origin: 'http://demo-host:4300', peerIp: '192.0.2.50' },
      )
      expect(r?.status).toBe(403)
      const data = (await r!.json()) as { reason?: string; error?: string }
      expect(data.reason).toBe('remote-signin-disabled')
      expect(data.error).toMatch(/pair|passkey/i)
    }

    // 3. Loopback behind proxy (X-Forwarded-For) -> refused 403
    {
      const r = await authRoutes(
        new Request('http://demo-host:4300/auth/pin', {
          method: 'POST',
          headers: { 'content-type': 'application/json', host: 'demo-host:4300', 'x-forwarded-for': '192.0.2.50' },
          body: JSON.stringify({ pin: '482917' }),
        }),
        new URL('http://demo-host:4300/auth/pin'),
        { peerIp: '127.0.0.1' },
        { ...deps, origin: 'http://demo-host:4300', peerIp: '192.0.2.50' },
      )
      expect(r?.status).toBe(403)
    }

    // 4. GET /auth/state from non-loopback -> pinAllowed/passwordAllowed false
    {
      const r = await authRoutes(
        new Request('http://demo-host:4300/auth/state', { headers: { host: 'demo-host:4300' } }),
        new URL('http://demo-host:4300/auth/state'),
        { peerIp: '192.0.2.50' },
        { ...deps, origin: 'http://demo-host:4300', peerIp: '192.0.2.50' },
      )
      const st = (await r!.json()) as { local: boolean; pinAllowed: boolean; passwordAllowed: boolean }
      expect(st.local).toBe(false)
      expect(st.pinAllowed).toBe(false)
      expect(st.passwordAllowed).toBe(false)
    }

    // 5. Explicit opt-in via CLI helper -> allowed from non-loopback
    const opt = await authRemoteSignIn('pin,password', { seeyouraiHome: home })
    expect(opt.ok).toBe(true)

    for (const [path, body] of [
      ['/auth/pin', { pin: '482917' }],
      ['/auth/password', { password: 'correct horse battery staple' }],
    ] as const) {
      const r = await authRoutes(
        new Request(`http://demo-host:4300${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', host: 'demo-host:4300' },
          body: JSON.stringify(body),
        }),
        new URL(`http://demo-host:4300${path}`),
        { peerIp: '192.0.2.50' },
        { ...deps, origin: 'http://demo-host:4300', peerIp: '192.0.2.50' },
      )
      expect(r?.status).toBe(200)
    }
  })

  test('POST /api/access/remote-signin is owner-only (refuses loopback bots and limited sessions)', async () => {
    const home = await makeHome()
    const aDir = authDir(home)
    const pinHash = await hashPassword('482917')
    await updateAuth(aDir, s => ({ ...s, pinHash }))

    const send = (ctx: RouteCtx, body: unknown) =>
      accessRoutes(
        new Request('http://127.0.0.1:4300/api/access/remote-signin', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
        new URL('http://127.0.0.1:4300/api/access/remote-signin'),
        ctx,
        { seeyouraiHome: home, peerAccess: {} },
      )

    expect((await send({ access: 'full', via: 'loopback', signIn: true }, { pin: true }))!.status).toBe(403)
    expect((await send({ access: 'full', via: 'session', signIn: true, scope: 'no-terminal' }, { pin: true }))!.status).toBe(403)
    expect((await send({ access: 'full', via: 'session', signIn: true, scope: 'chat' }, { pin: true }))!.status).toBe(403)
    const ok = await send({ access: 'full', via: 'session', signIn: true, scope: 'owner' }, { pin: true, password: false })
    expect(ok!.status).toBe(200)
    const j = (await ok!.json()) as { remoteSignIn: { pin: boolean; password: boolean } }
    expect(j.remoteSignIn).toEqual({ pin: true, password: false })
  })
})

describe('scoped device pairing and enforcement', () => {
  test('default scope is no-terminal; owner can choose scope at approval and change/revoke later', async () => {
    const home = await makeHome()
    const aDir = authDir(home)
    let now = FIXED_NOW
    const store = createDeviceRequestStore(aDir)

    // 1. Default scope when none passed -> 'no-terminal'
    const req1 = await store.request({ ip: '192.0.2.10', name: 'Alex phone', device: 'Chrome on Android', shortSignIn: null }, now)
    if (req1.kind !== 'created') throw new Error('expected created')
    const dec1 = await authDeviceDecide(req1.request.code, 'approved', { seeyouraiHome: home, now })
    expect(dec1.ok).toBe(true)
    const claim1 = await store.claim(req1.request.id, req1.secret, now + 1000)
    if (claim1.kind !== 'approved') throw new Error('expected approved')
    expect(claim1.request.scope).toBe(DEFAULT_DEVICE_SCOPE)
    const minted1 = await mintDeviceSession(aDir, claim1.request, { shortSignIn: false, ttlMs: 86_400_000, now: now + 1000 })
    expect(minted1).not.toBeNull()

    // 2. Explicit 'chat' scope via CLI helper
    const req2 = await store.request({ ip: '192.0.2.11', name: 'Wall tablet', device: 'Safari on iPad', shortSignIn: null }, now)
    if (req2.kind !== 'created') throw new Error('expected created')
    const dec2 = await authDeviceDecide(req2.request.code, 'approved', { seeyouraiHome: home, now }, 'chat')
    expect(dec2.ok).toBe(true)
    const claim2 = await store.claim(req2.request.id, req2.secret, now + 1000)
    if (claim2.kind !== 'approved') throw new Error('expected approved')
    expect(claim2.request.scope).toBe('chat')
    await mintDeviceSession(aDir, claim2.request, { shortSignIn: false, ttlMs: 86_400_000, now: now + 1000 })

    const sessions = listSessions(await loadAuth(aDir), undefined, now + 2000)
    expect(sessions.find(s => s.id === req1.request.id)?.scope).toBe('no-terminal')
    expect(sessions.find(s => s.id === req2.request.id)?.scope).toBe('chat')

    // 3. Owner changes scope via POST /api/devices/scope
    const rScope = await deviceRoutes(
      new Request('http://127.0.0.1:4300/api/devices/scope', {
        method: 'POST',
        headers: { 'content-type': 'application/json', host: '127.0.0.1:4300' },
        body: JSON.stringify({ id: req2.request.id, scope: 'full' }),
      }),
      new URL('http://127.0.0.1:4300/api/devices/scope'),
      { access: 'full', via: 'session', signIn: true, scope: 'owner', peerIp: '127.0.0.1' },
      {
        authDirPath: aDir, store, notifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: 'none' }) },
        throttle: createThrottle(), polls: { check: () => ({ ok: true }) }, peerIp: '127.0.0.1', secure: false, now: () => now,
      },
    )
    expect(rScope?.status).toBe(200)

    // 4. Neither a program on this machine (a bot), a limited device, nor a session while sign-in is off may widen a scope or turn on a capability.
    const deps = {
      authDirPath: aDir, store, notifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: 'none' }) },
      throttle: createThrottle(), polls: { check: () => ({ ok: true }) }, peerIp: '127.0.0.1', secure: false, now: () => now,
    } as Parameters<typeof deviceRoutes>[3]
    const post = (path: string, body: unknown, ctx: Parameters<typeof deviceRoutes>[2]) => deviceRoutes(
      new Request(`http://127.0.0.1:4300${path}`, { method: 'POST', headers: { 'content-type': 'application/json', host: '127.0.0.1:4300' }, body: JSON.stringify(body) }),
      new URL(`http://127.0.0.1:4300${path}`), ctx, deps,
    )
    const loopback = { access: 'full', via: 'loopback', peerIp: '127.0.0.1' } as Parameters<typeof deviceRoutes>[2]
    const limited = { access: 'full', via: 'session', signIn: true, scope: 'no-terminal', peerIp: '127.0.0.1' } as Parameters<typeof deviceRoutes>[2]
    // With sign-in off, a session is not proof enough to widen access (route-kit requireOwnerSession).
    const signInOff = { access: 'full', via: 'session', signIn: false, scope: 'owner', peerIp: '127.0.0.1' } as Parameters<typeof deviceRoutes>[2]
    for (const ctx of [loopback, limited, signInOff]) {
      expect((await post('/api/devices/scope', { id: req1.request.id, scope: 'full' }, ctx))?.status).toBe(403)
      expect((await post('/api/devices/capability', { id: req1.request.id, name: 'terminal', on: true }, ctx))?.status).toBe(403)
    }
    const still = listSessions(await loadAuth(aDir), undefined, now + 2000)
    expect(still.find(s => s.id === req1.request.id)?.scope).toBe('no-terminal')
    const updated = listSessions(await loadAuth(aDir), undefined, now + 2000)
    expect(updated.find(s => s.id === req2.request.id)?.scope).toBe('full')
  })

  needs('listen').test('gate + daemon enforce full, no-terminal, and chat scopes across representative HTTP and WS routes', async () => {
    const home = await makeHome()
    const botsDir = join(home, 'bots')
    await mkdir(join(botsDir, 'helperbot'), { recursive: true })
    await writeFile(join(botsDir, 'helperbot.env'), `BOT_DIR=${join(botsDir, 'helperbot')}\nBOT_CMD=echo ok\nTELEGRAM_BOT_TOKEN=secret\n`)
    const aDir = authDir(home)
    const pinHash = await hashPassword('482917')
    await updateAuth(aDir, s => ({ ...s, profile: 'locked', enforce: true, terminal: true, pinHash }))

    const now = Date.now()
    const fullToken = (await createSession(aDir, 'Owner browser', { now, meta: { scope: 'owner' } }))!
    const noTermToken = (await createSession(aDir, 'Laptop', { now, meta: { kind: 'device', scope: 'no-terminal', terminal: false } }))!
    const chatToken = (await createSession(aDir, 'Tablet', { now, meta: { kind: 'device', scope: 'chat', terminal: false } }))!

    const d = await startDaemon({
      port: 0,
      seeyouraiHome: home,
      botsDir,
      hasSession: async () => false,
      version: '0.0.0-test',
      tlsAutoRenew: false,
      appApiPort: null,
      verifyHost: NO_TAILNET,
      peerAccess: { trustLoopback: true },
    })

    try {
      const hit = async (token: string, method: string, path: string, body?: unknown) => {
        const headers: Record<string, string> = {
          cookie: `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
          origin: `http://127.0.0.1:${d.port}`,
        }
        if (body !== undefined) headers['content-type'] = 'application/json'
        return fetch(`http://127.0.0.1:${d.port}${path}`, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
        })
      }

      const cases: { method: string; path: string; body?: unknown; full: number[]; noTerm: number[]; chat: number[] }[] = [
        // Terminal WS / API
        { method: 'GET', path: '/api/terminal/sessions', full: [200], noTerm: [403], chat: [403] },
        { method: 'GET', path: '/api/terminal-access', full: [200], noTerm: [403], chat: [403] },
        { method: 'POST', path: '/api/bot/helperbot/send-command', body: { command: 'hi' }, full: [404, 409, 400], noTerm: [403], chat: [403] },
        // Bot config reveal & BOT_CMD write & restart
        { method: 'GET', path: '/api/bot/helperbot/config?reveal=1', full: [200], noTerm: [403], chat: [403] },
        { method: 'POST', path: '/api/bot/helperbot/config', body: { key: 'BOT_CMD', value: 'echo hi' }, full: [200], noTerm: [403], chat: [403] },
        { method: 'POST', path: '/api/bot/helperbot/restart', body: {}, full: [200, 409, 500], noTerm: [200, 409, 500], chat: [403] },
        // Owner-only auth/access/device changes
        { method: 'POST', path: '/api/access/profile', body: { profile: 'home' }, full: [200], noTerm: [403], chat: [403] },
        { method: 'POST', path: '/api/access/remote-signin', body: { pin: true }, full: [200], noTerm: [403], chat: [403] },
        { method: 'POST', path: '/api/devices/approve', body: { id: 'a'.repeat(32) }, full: [404], noTerm: [403], chat: [403] },
        // Schedules write
        { method: 'POST', path: '/api/schedules', body: {}, full: [200, 400, 404], noTerm: [200, 400, 404], chat: [403] },
        // Chat send & board read
        { method: 'POST', path: '/api/chat/helperbot/threads/main/send', body: { text: 'hi' }, full: [200, 400, 404], noTerm: [200, 400, 404], chat: [200, 400, 404] },
        { method: 'GET', path: '/api/bot/helperbot/board', full: [200, 404], noTerm: [200, 404], chat: [200, 404] },
        { method: 'POST', path: '/api/bot/helperbot/board', body: { action: 'create', title: 'x' }, full: [200, 400, 404], noTerm: [200, 400, 404], chat: [403] },
      ]

      for (const c of cases) {
        const rFull = await hit(fullToken, c.method, c.path, c.body)
        expect(c.full, `${c.method} ${c.path} full -> ${rFull.status}`).toContain(rFull.status)
        const rNoTerm = await hit(noTermToken, c.method, c.path, c.body)
        expect(c.noTerm, `${c.method} ${c.path} no-terminal -> ${rNoTerm.status}`).toContain(rNoTerm.status)
        const rChat = await hit(chatToken, c.method, c.path, c.body)
        expect(c.chat, `${c.method} ${c.path} chat -> ${rChat.status}`).toContain(rChat.status)
      }

      // WebSockets: /ws/terminal/helperbot refused for both limited scopes; /ws/chat/helperbot/main allowed
      for (const [scope, token] of [['no-terminal', noTermToken], ['chat', chatToken]] as const) {
        const termWsRes = await fetch(`http://127.0.0.1:${d.port}/ws/terminal/helperbot`, {
          headers: {
            cookie: `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
            origin: `http://127.0.0.1:${d.port}`,
            connection: 'Upgrade',
            upgrade: 'websocket',
            'sec-websocket-key': Buffer.from('test-ws-nonce-01').toString('base64'),
            'sec-websocket-version': '13',
          },
        })
        expect(termWsRes.status, `terminal ws ${scope}`).toBe(403)
      }

      // Chat WS opens for 'chat' scope
      const chatWs = await new Promise<number>((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${d.port}/ws/chat/helperbot/main`, {
          headers: {
            cookie: `${SESSION_COOKIE}=${encodeURIComponent(chatToken)}`,
            origin: `http://127.0.0.1:${d.port}`,
          },
        } as unknown as string[])
        ws.addEventListener('open', () => { ws.close(); resolve(101) })
        ws.addEventListener('error', () => resolve(403))
      })
      expect(chatWs).toBe(101)

      // Gate unit check: unknown/new route is denied by default to limited scopes
      const gate = createGate({
        authDirPath: aDir,
        peerAccess: { trustLoopback: true },
        loginOnly: { cidrs: [] },
        verifyHost: NO_TAILNET,
        tokenOf: req => parseCookies(req.headers.get('cookie'))[SESSION_COOKIE],
        logRefusal: () => {},
        now: () => FIXED_NOW,
      })
      for (const token of [noTermToken, chatToken]) {
        const gRes = await gate(
          new Request('http://127.0.0.1:4300/api/brand-new-unclassified-route', {
            headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(token)}` },
          }),
          new URL('http://127.0.0.1:4300/api/brand-new-unclassified-route'),
          '192.0.2.10',
        )
        expect('response' in gRes && gRes.response.status).toBe(403)
      }
    } finally {
      d.stop()
    }
  })

  test('every registered route in src/commands/ is explicitly classified for limited scopes', async () => {
    const src = join(import.meta.dir, '..', 'src')
    const files = [
      'commands/daemon.ts', 'commands/web-routes.ts', 'commands/insight-routes.ts',
      'commands/mail-routes.ts', 'commands/terminal-routes.ts', 'commands/voice-routes.ts',
      'commands/chat-routes.ts', 'commands/static-routes.ts', 'commands/bot-admin-routes.ts',
      'commands/board-routes.ts', 'commands/boards-routes.ts', 'commands/auth-routes.ts',
      'commands/device-routes.ts', 'commands/access-routes.ts', 'commands/chat-ws.ts',
      'commands/schedule-routes.ts', 'commands/canvas-routes.ts', 'commands/about-routes.ts',
      'commands/avatar-routes.ts', 'commands/skills-routes.ts', 'commands/fleet-routes.ts',
      'commands/permission-routes.ts', 'commands/notify-routes.ts', 'commands/push-routes.ts',
      'commands/speech-routes.ts', 'commands/update-routes.ts', 'commands/release-notes-routes.ts',
      'commands/brain-folder-routes.ts', 'commands/setup-routes.ts', 'commands/bot-lead.ts',
      'commands/job-routes.ts', 'commands/android-routes.ts',
    ]
    const literalPaths = new Set<string>()
    for (const f of files) {
      const text = await readFile(join(src, f), 'utf8')
      for (const m of text.matchAll(/(['"`])(\/(?:api|auth|ws|mcp|healthz)[^'"`\s<>{}$\\]*)\1/g)) {
        const p = m[2]!
        // Skip prefix-only checks like '/api/bot/' or '/api/'
        if (p.endsWith('/')) continue
        literalPaths.add(p)
      }
    }
    // Add concrete examples for every regex-matched route
    for (const p of [
      '/api/terminal/helperbot', '/api/terminal/helperbot/send', '/api/terminal/helperbot/kill',
      '/api/chat/helperbot', '/api/chat/helperbot/threads', '/api/chat/helperbot/threads/main/send',
      '/api/chat/helperbot/threads/main/attach', '/api/chat/helperbot/attachments/a.png',
      '/ws/chat/helperbot/main', '/ws/terminal/helperbot',
      '/api/bot/helperbot/restart', '/api/bot/helperbot/restart-when-idle', '/api/bot/helperbot/send-command',
      '/api/bot/helperbot/config', '/api/bot/helperbot/provider', '/api/bot/helperbot/provider/models',
      '/api/bot/helperbot/harness', '/api/bot/helperbot/telegram', '/api/bot/helperbot/permission-mode',
      '/api/bot/helperbot/permissions', '/api/bot/helperbot/permissions/123/answer',
      '/api/bot/helperbot/activity', '/api/bot/helperbot/model', '/api/bot/helperbot/board',
      '/api/bot/helperbot/board/feed', '/api/bot/helperbot/state', '/api/bot/helperbot/start',
      '/api/bot/helperbot/stop', '/api/bot/helperbot/remove', '/api/bot/helperbot/about',
      '/api/bot/helperbot/avatar', '/api/bot/helperbot/avatar/reset', '/api/bot/helperbot/avatar-still',
      '/api/bot/helperbot/picture', '/api/bot/helperbot/picture-image', '/api/bot/helperbot/skills', '/api/bot/helperbot/lead',
      '/api/bot/helperbot/schedules', '/api/boards/work/board',
      '/api/devices/requests/0123456789abcdef0123456789abcdef',
      '/api/fleet/requests/123',
      '/api/bot/helperbot/canvas', '/api/bot/helperbot/canvas/action',
      '/api/setup/step',
      '/api/jobs/123',
      '/api/worker/enroll',
      '/', '/login', '/access', '/terminal', '/talk', '/bot/helperbot',
    ]) literalPaths.add(p)

    const unclassified: string[] = []
    for (const p of literalPaths) {
      const g = classifyRoute('GET', p)
      const post = classifyRoute('POST', p)
      if (g === null && post === null) unclassified.push(p)
    }
    expect(unclassified).toEqual([])
    expect(scopeAllows('chat', 'GET', '/api/unknown')).toBe(false)
    expect(scopeAllows('no-terminal', 'GET', '/api/unknown')).toBe(false)
  })
})
