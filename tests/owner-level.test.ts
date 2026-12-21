// The Owner level: Full no longer means owner. Each level against each owner-only route, the
// migration of stored sessions, and who is never Owner. Temp homes, no clock waits.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { needs } from './helpers/capabilities.ts'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SESSION_COOKIE } from '../src/access/cookie.ts'
import { startDaemon } from '../src/commands/daemon.ts'
import { accessRoutes } from '../src/access/access-routes.ts'
import { deviceRoutes } from '../src/access/device-routes.ts'
import { fullSessionRefusal, isFullSession, isOwnerSession, requireFullSession, requireOwner, requireOwnerSession, requirePower, requireSignedInSession, type RouteCtx } from '../src/access/require.ts'
import { terminalPermission } from '../src/access/terminal-access.ts'
import { authDir, createSession, hashPassword, loadAuth, updateAuth } from '../src/access/auth-store.ts'
import { digest } from '../src/lib/core/secrets.ts'
import { createDeviceRequestStore, listSessions, mintDeviceSession, setScopeByHandle } from '../src/access/device-requests.ts'
import { createGate } from '../src/access/gate.ts'
import { createThrottle } from '../src/access/throttle.ts'
import { classifyRoute, GRANTABLE_SCOPES, isGrantableScope, scopeAllows, sessionScope, SESSION_SCOPES, type SessionScope } from '../src/access/scope-policy.ts'

const dirs: string[] = []
const home = async () => { const d = await mkdtemp(join(tmpdir(), 'sya-owner-')); dirs.push(d); return d }
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })

const NOW = 1_700_000_000_000
const session = (scope: SessionScope, over: Partial<RouteCtx> = {}): RouteCtx => ({ access: 'full', via: 'session', signIn: true, scope, peerIp: '100.64.0.7', ...over })
const EXPECT_OWNER: Record<SessionScope, boolean> = { owner: true, full: false, 'no-terminal': false, chat: false, member: false }

describe('levels', () => {
  test('four levels; Owner is raised by Make Owner, not by the plain scope picker', () => {
    expect([...SESSION_SCOPES].sort()).toEqual(['chat', 'full', 'no-terminal', 'owner'])
    expect(isGrantableScope('owner')).toBe(false)
    expect(isGrantableScope('full')).toBe(true)
    expect([...GRANTABLE_SCOPES]).toEqual(['full', 'no-terminal', 'chat'])
  })
  test('only Owner passes the owner guards; Full still passes the Full ones', async () => {
    for (const level of SESSION_SCOPES) {
      const ctx = session(level)
      expect([level, isOwnerSession(ctx), requireOwner(ctx) === null, requireOwnerSession(ctx) === null]).toEqual([level, EXPECT_OWNER[level], EXPECT_OWNER[level], EXPECT_OWNER[level]])
      const full = level === 'owner' || level === 'full'
      expect([level, isFullSession(ctx), requireFullSession(ctx) === null, requirePower({ ...ctx, profile: 'locked' }) === null]).toEqual([level, full, full, full])
      // push and notify: any signed-in browser
      expect([level, requireSignedInSession(ctx) === null, requireSignedInSession(ctx, true) === null]).toEqual([level, true, true])
    }
  })
  test('the refusal at Full says it needs Owner, and carries the reason the sheet opens on', async () => {
    for (const r of [requireOwner(session('full'))!, requireOwnerSession(session('full'))!]) {
      expect(r.status).toBe(403)
      const b = (await r.json()) as { error: string; reason: string }
      expect(b.reason).toBe('owner-only')
      expect(b.error).toContain('needs Owner')
    }
  })
})

describe('each level against each owner-only route', () => {
  const dev = async () => {
    const h = await home()
    const aDir = authDir(h)
    await updateAuth(aDir, async s => ({ ...s, enforce: true, profile: 'locked', pinHash: await hashPassword('482917') }))
    const store = createDeviceRequestStore(aDir)
    const made = await store.request({ ip: '192.0.2.11', name: 'Pixel phone', device: 'Pixel phone · Chrome', shortSignIn: null }, NOW)
    if (made.kind !== 'created') throw new Error('expected created')
    const deps = {
      authDirPath: aDir, store, notifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: 'none' }) },
      throttle: createThrottle(), polls: { check: () => ({ ok: true }) }, peerIp: '100.64.0.7', secure: false, now: () => NOW,
    } as Parameters<typeof deviceRoutes>[3]
    return { h, aDir, id: made.request.id, deps }
  }
  const post = (path: string, body: unknown) => new Request(`http://127.0.0.1:4300${path}`, { method: 'POST', headers: { 'content-type': 'application/json', host: '127.0.0.1:4300' }, body: JSON.stringify(body) })

  test('device routes: approve, deny, revoke, scope, capability', async () => {
    const { id, deps } = await dev()
    const routes: [string, unknown][] = [
      ['/api/devices/approve', { id }], ['/api/devices/deny', { id }], ['/api/devices/revoke', { id }],
      ['/api/devices/scope', { id, scope: 'chat' }], ['/api/devices/capability', { id, name: 'terminal', on: false }],
    ]
    for (const level of SESSION_SCOPES) {
      for (const [path, body] of routes) {
        const r = (await deviceRoutes(post(path, body), new URL(`http://127.0.0.1:4300${path}`), session(level), deps))!
        const refused = r.status === 403 && ((await r.clone().json()) as { reason?: string }).reason === 'owner-only'
        expect([level, path, refused]).toEqual([level, path, !EXPECT_OWNER[level]])
      }
    }
  })

  test('access routes: profile, Terminal switch, remote sign-in, HTTPS-only', async () => {
    const { h } = await dev()
    const call = (path: string, ctx: RouteCtx, body: unknown) =>
      accessRoutes(post(path, body), new URL(`http://127.0.0.1:4300${path}`), ctx, { seeyouraiHome: h, tlsServing: () => true, log: () => {} })
    const routes: [string, unknown][] = [['/api/access/profile', { profile: 'home' }], ['/api/access/terminal', { on: true }], ['/api/access/remote-signin', { pin: true }], ['/api/access/https-only', { on: false }], ['/api/access/require-signin', { on: true }]]
    for (const level of SESSION_SCOPES) {
      for (const [path, body] of routes) {
        const r = (await call(path, session(level), body))!
        const refused = r.status === 403 && ((await r.clone().json()) as { reason?: string }).reason === 'owner-only'
        expect([level, path, refused]).toEqual([level, path, !EXPECT_OWNER[level]])
      }
    }
  })

  test('the scope table: owner-only rules need Owner, Terminal and the launch command stay at Full', () => {
    const ownerOnly: [string, string][] = [
      ['POST', '/api/access/profile'], ['POST', '/api/access/terminal'], ['POST', '/api/access/remote-signin'], ['POST', '/api/access/https-only'], ['POST', '/api/access/require-signin'],
      ['POST', '/api/devices/approve'], ['POST', '/api/devices/deny'], ['POST', '/api/devices/revoke'], ['POST', '/api/devices/scope'], ['POST', '/api/devices/capability'],
      ['POST', '/api/devices/rename'], ['POST', '/auth/register/begin'],
    ]
    for (const [m, p] of ownerOnly) expect([m, p, classifyRoute(m, p)]).toEqual([m, p, 'owner'])
    for (const level of SESSION_SCOPES) for (const [m, p] of ownerOnly) expect([level, p, scopeAllows(level, m, p)]).toEqual([level, p, level === 'owner'])
    // Sign-in checks mint a fresh session, so a lower device can use them to become Owner.
    for (const p of ['/auth/pin', '/auth/password', '/auth/login/begin', '/auth/login/finish']) expect([p, classifyRoute('POST', p)]).toEqual([p, 'chat'])
    // The agent browser is Full (everything an agent can do); push and notify are any signed-in browser.
    for (const p of ['/api/bot/helperbot/browser', '/ws/browser/helperbot']) expect([p, classifyRoute('GET', p)]).toEqual([p, 'full'])
    expect(classifyRoute('POST', '/api/push/subscribe')).toBe('no-terminal')
    expect(classifyRoute('GET', '/api/terminal/helperbot')).toBe('full')
    expect(scopeAllows('full', 'GET', '/api/terminal/helperbot')).toBe(true)
    expect(scopeAllows('no-terminal', 'GET', '/api/terminal/helperbot')).toBe(false)
  })
})

describe('Full keeps Terminal, secrets and permission prompts', () => {
  test('Terminal: Owner and Full yes; No Terminal and Chat only no', async () => {
    const h = await home()
    const aDir = authDir(h)
    await updateAuth(aDir, s => ({ ...s, enforce: true, pinHash: 'x' }))
    for (const level of SESSION_SCOPES) {
      const token = (await createSession(aDir, level, { now: NOW, meta: level === 'owner' ? { scope: level } : { scope: level, kind: 'device', ...(level === 'full' ? {} : { terminal: false }) } }))!
      const req = new Request('http://localhost:4300/api/terminal/helperbot', { headers: { cookie: `${SESSION_COOKIE}=${token}` } })
      const v = await terminalPermission(req, { access: 'full', via: 'session', scope: level, signIn: true }, aDir, NOW + 1000)
      expect([level, v.ok]).toEqual([level, level === 'owner' || level === 'full'])
    }
  })
  test('permission prompts: a signed-in Full device may answer; sign-in off or no session may not', () => {
    expect(fullSessionRefusal(session('full'))).toBeNull()
    expect(fullSessionRefusal(session('owner'))).toBeNull()
    expect(fullSessionRefusal(session('no-terminal'))).toBe('needs-full')
    expect(fullSessionRefusal({ access: 'full', via: 'loopback', signIn: true })).toBe('no-session')
    expect(fullSessionRefusal(session('full', { signIn: false }))).toBe('sign-in-off')
  })
})

describe('migration of stored sessions', () => {
  test('a session with no stored scope is Owner (it signed in with the PIN, password, passkey or recovery code); an approved device with none is Full; stored scopes are kept', () => {
    expect(sessionScope({})).toBe('owner')
    expect(sessionScope({ kind: 'login' })).toBe('owner')
    expect(sessionScope({ kind: 'device' })).toBe('full')
    for (const s of SESSION_SCOPES) expect(sessionScope({ scope: s, kind: 'device' })).toBe(s)
    expect(sessionScope({ scope: 'banana' })).toBe('chat') // an unknown value is the lowest level, only a MISSING one is the old sign-in shape
    expect(sessionScope({ scope: 'banana', kind: 'login' })).toBe('chat')
    expect(sessionScope(null)).toBe('owner')
  })
  test('listed from a real auth.json: old logins are Owner, an approved device at Full stays Full and cannot approve', async () => {
    const h = await home()
    const aDir = authDir(h)
    await updateAuth(aDir, s => ({ ...s, enforce: true, pinHash: 'x' }))
    // Written the way the code before this change wrote them: a login with no scope, a device with scope 'full'.
    const loginToken = (await createSession(aDir, 'PIN sign-in', { now: NOW }))!
    const store = createDeviceRequestStore(aDir)
    const made = await store.request({ ip: '192.0.2.11', name: 'Pixel phone', device: 'Pixel phone · Chrome', shortSignIn: null }, NOW)
    if (made.kind !== 'created') throw new Error('expected created')
    await store.decide(made.request.id, 'approved', NOW, 'full')
    const claim = await store.claim(made.request.id, made.secret, NOW + 1000)
    if (claim.kind !== 'approved') throw new Error('expected approved')
    await mintDeviceSession(aDir, claim.request, { shortSignIn: false, ttlMs: 86_400_000, now: NOW + 1000 })
    expect(loginToken).toBeTruthy()
    const rows = listSessions(await loadAuth(aDir), undefined, NOW + 2000)
    expect(rows.find(r => r.kind === 'login')?.scope).toBe('owner')
    expect(rows.find(r => r.kind === 'device')?.scope).toBe('full')
    // The owner can still lower a login session, and cannot raise a device to Owner through the scope route.
    expect(await setScopeByHandle(aDir, rows.find(r => r.kind === 'device')!.id, 'owner', NOW + 2000)).toBe(0)
    expect(await setScopeByHandle(aDir, rows.find(r => r.kind === 'device')!.id, 'chat', NOW + 2000)).toBe(1)
  })
  test('through the gate: a PIN/password-style session is stamped Owner, an approved device Full', async () => {
    const h = await home()
    const aDir = authDir(h)
    await updateAuth(aDir, s => ({ ...s, enforce: true, pinHash: 'x' }))
    const login = (await createSession(aDir, 'PIN sign-in'))!
    const device = (await createSession(aDir, 'Pixel phone (approved)', { meta: { kind: 'device', scope: 'full' } }))!
    const old = (await createSession(aDir, 'Old device', { meta: { kind: 'device' } }))!
    const gate = createGate({
      authDirPath: aDir, peerAccess: { trustLoopback: true }, loginOnly: { cidrs: [] }, verifyHost: async () => ({ kind: 'unknown' }),
      tokenOf: req => /sya_session=([^;]+)/.exec(req.headers.get('cookie') ?? '')?.[1], logRefusal: () => {}, log: () => {},
    })
    const as = async (token: string, path = '/api/fleet') => {
      const req = new Request(`http://localhost:4300${path}`, { headers: { cookie: `sya_session=${token}`, host: 'homebot.example.ts.net:4300' } })
      const r = await gate(req, new URL(req.url), '100.64.0.9')
      return 'response' in r ? { status: r.response.status, body: await r.response.clone().json().catch(() => null) as { reason?: string; error?: string } | null } : { scope: r.scope }
    }
    expect(await as(login)).toEqual({ scope: 'owner' })
    expect(await as(device)).toEqual({ scope: 'full' })
    expect(await as(old)).toEqual({ scope: 'full' })
    // A Full device asking an owner-only route is stopped with the Owner reason.
    const denied = await as(device, '/api/devices/approve')
    expect(denied).toMatchObject({ status: 403 })
  })
})

describe('never Owner', () => {
  const never: [string, RouteCtx][] = [
    ['this machine alone (a program, an agent, the CLI without a terminal)', { access: 'full', via: 'loopback', signIn: true, peerIp: '127.0.0.1' }],
    ['the network alone (sign-in off or watched)', { access: 'full', via: 'perimeter', signIn: false, peerIp: '100.64.0.7' }],
    ['another computer relaying', { access: 'host', via: 'host', signIn: true, peerIp: '100.64.0.8' }],
    ['a worker', { access: 'worker', via: 'worker', signIn: true, peerIp: '100.64.0.8' }],
    ['the sign-in pages', { access: 'login', via: 'login', signIn: true, peerIp: '100.64.0.9' }],
    ['a session while sign-in is off', { access: 'full', via: 'session', signIn: false, scope: 'full', peerIp: '100.64.0.7' }],
    ['a request no gate looked at', { peerIp: '100.64.0.7' }],
  ]
  for (const [name, ctx] of never) {
    test(name, () => {
      expect(requireOwner(ctx)?.status).toBe(403)
      expect(requireOwnerSession(ctx)?.status).toBe(403)
    })
  }
  test('approving as owner needs a fresh sign-in: an Owner session with no recent proof is told to confirm it is them', async () => {
    const h = await home()
    const aDir = authDir(h)
    const store = createDeviceRequestStore(aDir)
    const made = await store.request({ ip: '192.0.2.11', name: 'Pixel phone', device: 'Pixel phone · Chrome', shortSignIn: null }, NOW)
    if (made.kind !== 'created') throw new Error('expected created')
    const deps = { authDirPath: aDir, store, notifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: 'none' }) }, throttle: createThrottle(), polls: { check: () => ({ ok: true }) }, peerIp: '100.64.0.7', secure: false, now: () => NOW } as Parameters<typeof deviceRoutes>[3]
    const r = (await deviceRoutes(new Request('http://127.0.0.1:4300/api/devices/approve', { method: 'POST', headers: { 'content-type': 'application/json', host: '127.0.0.1:4300' }, body: JSON.stringify({ id: made.request.id, scope: 'owner' }) }), new URL('http://127.0.0.1:4300/api/devices/approve'), session('owner'), deps))!
    expect(r.status).toBe(403)
    expect(((await r.json()) as { reason: string }).reason).toBe('confirm-it-is-you')
  })
})

needs('listen').describe('through the real gate: a Full device becomes Owner by signing in', () => {
  test('Full cookie: approve = 403 owner-only with the sign-in methods; POST /auth/pin gives an Owner cookie; approve then works; the device approval stays', async () => {
    const h = await home()
    const botsDir = join(h, 'bots')
    await mkdir(botsDir, { recursive: true })
    const aDir = authDir(h)
    await updateAuth(aDir, async s => ({ ...s, profile: 'locked', enforce: true, pinHash: await hashPassword('482917') }))
    const store = createDeviceRequestStore(aDir)
    const made = await store.request({ ip: '192.0.2.11', name: 'Pixel phone', device: 'Pixel phone · Chrome', shortSignIn: null }, Date.now())
    if (made.kind !== 'created') throw new Error('expected created')
    await store.decide(made.request.id, 'approved', Date.now(), 'full')
    const claim = await store.claim(made.request.id, made.secret, Date.now())
    if (claim.kind !== 'approved') throw new Error('expected approved')
    const minted = (await mintDeviceSession(aDir, claim.request, { shortSignIn: false, ttlMs: 86_400_000 }))!
    const other = await store.request({ ip: '192.0.2.12', name: 'Demo tablet', device: 'Tablet · Safari', shortSignIn: null }, Date.now())
    if (other.kind !== 'created') throw new Error('expected created')

    const d = await startDaemon({ port: 0, seeyouraiHome: h, botsDir, hasSession: async () => false, version: '0.0.0-test', tlsAutoRenew: false, appApiPort: null, verifyHost: async () => ({ kind: 'unknown' as const }), peerAccess: { trustLoopback: true } })
    try {
      const url = `http://127.0.0.1:${d.port}`
      const hit = (path: string, token: string, body: unknown) => fetch(`${url}${path}`, { method: 'POST', headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(token)}`, origin: url, 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const approve = { id: other.request.id }

      const refused = await hit('/api/devices/approve', minted.token, approve)
      expect(refused.status).toBe(403)
      const rb = (await refused.json()) as { reason: string; error: string; signIn?: { methods: string[] } }
      expect(rb.reason).toBe('owner-only')
      expect(rb.error).toContain('needs Owner')
      expect(rb.signIn?.methods).toContain('pin')

      const signedIn = await hit('/auth/pin', minted.token, { pin: '482917' })
      expect(signedIn.status).toBe(200)
      const owner = /sya_session=([^;]+)/.exec(signedIn.headers.get('set-cookie') ?? '')?.[1]
      expect(owner).toBeTruthy()
      expect(sessionScope((await loadAuth(aDir)).sessions[await digest(decodeURIComponent(owner!))])).toBe('owner')

      expect((await hit('/api/devices/approve', decodeURIComponent(owner!), approve)).status).toBe(200)
      // The device's own approval record is still there, still Full.
      const rows = listSessions(await loadAuth(aDir), undefined, Date.now())
      expect(rows.find(r => r.kind === 'device' && r.id === made.request.id)?.scope).toBe('full')
    } finally { d.stop() }
  })
})
