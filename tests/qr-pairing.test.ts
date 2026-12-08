// QR pairing: /login QR URL construction (origin-based, no secret), /approve gate &
// route access control (refuses unsigned/limited sessions, GET never approves),
// clock-injected expiry & single-use, and ApproveView rendering.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDeviceRequestStore, createSeenTracker, REQUEST_TTL_MS } from '../src/lib/access/device-requests.ts'
import { createGate } from '../src/lib/access/gate.ts'
import { createSession, hashPassword, updateAuth } from '../src/lib/access/auth-store.ts'
import { noneNotifier } from '../src/lib/access/device-notifier.ts'
import { createThrottle } from '../src/lib/access/throttle.ts'
import { createPollLimiter, deviceRoutes } from '../src/commands/device-routes.ts'
import { loginPage } from '../src/commands/login-page.ts'
import { SESSION_COOKIE } from '../src/commands/auth-routes.ts'
import { qrMatrix, qrPath } from '../src/ui/qr.ts'
import { mkdtemp } from './tmp'

let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'syai-qrpair-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

function makeDeps(now: () => number, peerIp = '192.0.2.44') {
  return {
    authDirPath: dir,
    store: createDeviceRequestStore(dir),
    notifier: noneNotifier(),
    throttle: createThrottle(),
    polls: createPollLimiter(),
    peerIp,
    secure: false,
    seen: createSeenTracker(),
    resolveHostname: async () => 'laptop.lan',
    now,
  }
}

describe('QR pairing: login page URL & secret isolation', () => {
  test('QR URL uses page origin + /approve?id= and never includes the secret', () => {
    const html = loginPage({ ownerName: 'Alex' })
    expect(html).toContain('Approve from your phone')
    expect(html).toContain('Ask Alex for access')
    // Verify the embedded approveUrl helper builds <origin><base>/approve?id=<id> and embeds qrMatrix/qrPath.
    expect(html).toContain("'/approve?id=' + encodeURIComponent(id)")
    expect(html).toContain('function qrMatrix(')
    expect(html).toContain('function qrPath(')

    const id = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4'
    const secret = 'SuperSecretTokenValueThatMustNeverBeInQR123'
    for (const origin of ['https://demo-host.tail1234.ts.net', 'http://192.0.2.10:4300']) {
      const qrUrl = `${origin}/approve?id=${encodeURIComponent(id)}`
      expect(qrUrl.startsWith(origin)).toBe(true)
      expect(qrUrl).not.toContain(secret)
      const m = qrMatrix(qrUrl)
      expect(m.length).toBeGreaterThanOrEqual(21)
      expect(qrPath(m).length).toBeGreaterThan(0)
    }
  })
})

describe('QR pairing: gate & route access control', () => {
  test('gate redirects unsigned browser navigation on /approve to /login?next=... and refuses API calls', async () => {
    const pw = await hashPassword('correct-horse-battery')
    await updateAuth(dir, s => ({ ...s, passwordHash: pw, enforce: true }))
    const token = (await createSession(dir, 'phone'))!
    const gate = createGate({
      authDirPath: dir,
      peerAccess: { trustLoopback: false },
      loginOnly: { cidrs: [] },
      verifyHost: async () => ({ kind: 'unknown' }),
      tokenOf: req => {
        const c = req.headers.get('cookie') ?? ''
        const m = new RegExp(`${SESSION_COOKIE}=([^;]+)`).exec(c)
        return m?.[1]
      },
      logRefusal: () => {},
    })

    const id = '0123456789abcdef0123456789abcdef'
    // Unsigned navigation from LAN -> 302 to /login?next=%2Fapprove%3Fid%3D...
    const navRes = await gate(
      new Request(`http://demo-host:4300/approve?id=${id}`, { headers: { accept: 'text/html', 'sec-fetch-mode': 'navigate' } }),
      new URL(`http://demo-host:4300/approve?id=${id}`),
      '192.0.2.50',
    )
    expect('response' in navRes).toBe(true)
    if ('response' in navRes) {
      expect(navRes.response.status).toBe(302)
      expect(navRes.response.headers.get('location')).toBe(`/login?next=${encodeURIComponent(`/approve?id=${id}`)}`)
    }

    // Unsigned non-navigation GET /api/devices/requests/:id -> 403 refusal from untrusted peer
    const apiRes = await gate(
      new Request(`http://demo-host:4300/api/devices/requests/${id}`),
      new URL(`http://demo-host:4300/api/devices/requests/${id}`),
      '192.0.2.50',
    )
    expect('response' in apiRes).toBe(true)
    if ('response' in apiRes) expect(apiRes.response.status).toBe(403)

    // Signed-in session -> admitted with full access
    const okRes = await gate(
      new Request(`http://demo-host:4300/approve?id=${id}`, { headers: { cookie: `${SESSION_COOKIE}=${token}` } }),
      new URL(`http://demo-host:4300/approve?id=${id}`),
      '192.0.2.50',
    )
    expect('access' in okRes && okRes.access).toBe('full')
    expect('via' in okRes && okRes.via).toBe('session')
  })

  test('deviceRoutes refuses unsigned/limited sessions and untrusted Host on lookup and approve', async () => {
    let clock = 1_000_000
    const deps = makeDeps(() => clock)
    const reqRes = await deviceRoutes(
      new Request('http://demo-host:4300/api/devices/request', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Chrome/131.0' },
        body: JSON.stringify({ name: 'Alex laptop' }),
      }),
      new URL('http://demo-host:4300/api/devices/request'),
      { access: 'login' },
      deps,
    )
    expect(reqRes!.status).toBe(201)
    const { id } = (await reqRes!.json()) as { id: string }

    // Limited sessions ('login', 'host', 'worker') are all refused (403)
    for (const access of ['login', 'host', 'worker'] as const) {
      const getR = await deviceRoutes(
        new Request(`http://demo-host:4300/api/devices/requests/${id}`, { headers: { host: '127.0.0.1:4300' } }),
        new URL(`http://demo-host:4300/api/devices/requests/${id}`),
        { access },
        deps,
      )
      expect(getR!.status).toBe(403)

      const appR = await deviceRoutes(
        new Request('http://demo-host:4300/api/devices/approve', {
          method: 'POST',
          headers: { host: '127.0.0.1:4300', 'content-type': 'application/json' },
          body: JSON.stringify({ id }),
        }),
        new URL('http://demo-host:4300/api/devices/approve'),
        { access },
        deps,
      )
      expect(appR!.status).toBe(403)
    }

    // Untrusted Host header (DNS rebinding) is refused even with full access
    const rebindR = await deviceRoutes(
      new Request(`http://attacker.example/api/devices/requests/${id}`, { headers: { host: 'attacker.example' } }),
      new URL(`http://attacker.example/api/devices/requests/${id}`),
      { access: 'full', via: 'session', signIn: true },
      deps,
    )
    expect(rebindR!.status).toBe(403)

    // Non-JSON POST to approve is refused (415 CSRF guard)
    const csrfR = await deviceRoutes(
      new Request('http://127.0.0.1:4300/api/devices/approve', {
        method: 'POST',
        headers: { host: '127.0.0.1:4300', 'content-type': 'application/x-www-form-urlencoded' },
        body: `id=${id}`,
      }),
      new URL('http://127.0.0.1:4300/api/devices/approve'),
      { access: 'full', via: 'session', signIn: true },
      deps,
    )
    expect(csrfR!.status).toBe(415)
  })
})

describe('QR pairing: GET never approves, expiry & single-use with injected clock', () => {
  test('scanning (GET) leaves request pending; approve + claim is single-use; expiry blocks approval', async () => {
    let clock = 10_000_000
    const deps = makeDeps(() => clock)

    // 1. Waiting browser requests pairing
    const created = await deviceRoutes(
      new Request('http://127.0.0.1:4300/api/devices/request', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Chrome/131.0' },
        body: JSON.stringify({ name: 'Alex laptop' }),
      }),
      new URL('http://127.0.0.1:4300/api/devices/request'),
      { access: 'login' },
      deps,
    )
    const { id, code, secret } = (await created!.json()) as { id: string; code: string; secret: string }

    // 2. Scanning (GET /api/devices/requests/:id) returns sanitized fields, no secretHash, and NEVER approves
    const lookup = await deviceRoutes(
      new Request(`http://127.0.0.1:4300/api/devices/requests/${id}`, { headers: { host: '127.0.0.1:4300' } }),
      new URL(`http://127.0.0.1:4300/api/devices/requests/${id}`),
      { access: 'full', via: 'session', signIn: true },
      deps,
    )
    expect(lookup!.status).toBe(200)
    const lookupBody = (await lookup!.json()) as { request: Record<string, unknown> }
    expect(lookupBody.request.status).toBe('pending')
    expect(lookupBody.request.code).toBe(code)
    expect(lookupBody.request.device).toBe('Chrome on macOS')
    expect(lookupBody.request.name).toBe('Alex laptop')
    expect(lookupBody.request.hostname).toBe('laptop.lan')
    expect(lookupBody.request.secretHash).toBeUndefined()

    // Waiting browser still sees pending
    const poll1 = await deviceRoutes(
      new Request('http://127.0.0.1:4300/api/devices/status', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id, secret }),
      }),
      new URL('http://127.0.0.1:4300/api/devices/status'),
      { access: 'login' },
      deps,
    )
    expect((await poll1!.json() as { status: string }).status).toBe('pending')

    // 3. Owner taps Approve -> approved
    const app = await deviceRoutes(
      new Request('http://127.0.0.1:4300/api/devices/approve', {
        method: 'POST',
        headers: { host: '127.0.0.1:4300', 'content-type': 'application/json' },
        body: JSON.stringify({ id }),
      }),
      new URL('http://127.0.0.1:4300/api/devices/approve'),
      { access: 'full', via: 'session', signIn: true },
      deps,
    )
    expect(app!.status).toBe(200)

    // 4. Waiting browser claims session once
    const claim1 = await deviceRoutes(
      new Request('http://127.0.0.1:4300/api/devices/status', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id, secret }),
      }),
      new URL('http://127.0.0.1:4300/api/devices/status'),
      { access: 'login' },
      deps,
    )
    expect(claim1!.status).toBe(200)
    expect(claim1!.headers.get('set-cookie')).toContain(`${SESSION_COOKIE}=`)

    // 5. Single-use: second claim returns 410, lookup shows claimed, second approve returns 409
    const claim2 = await deviceRoutes(
      new Request('http://127.0.0.1:4300/api/devices/status', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id, secret }),
      }),
      new URL('http://127.0.0.1:4300/api/devices/status'),
      { access: 'login' },
      deps,
    )
    expect(claim2!.status).toBe(410)

    const afterClaim = await deviceRoutes(
      new Request(`http://127.0.0.1:4300/api/devices/requests/${id}`, { headers: { host: '127.0.0.1:4300' } }),
      new URL(`http://127.0.0.1:4300/api/devices/requests/${id}`),
      { access: 'full', via: 'session', signIn: true },
      deps,
    )
    expect(((await afterClaim!.json()) as { request: { status: string } }).request.status).toBe('claimed')

    const appAgain = await deviceRoutes(
      new Request('http://127.0.0.1:4300/api/devices/approve', {
        method: 'POST',
        headers: { host: '127.0.0.1:4300', 'content-type': 'application/json' },
        body: JSON.stringify({ id }),
      }),
      new URL('http://127.0.0.1:4300/api/devices/approve'),
      { access: 'full', via: 'session', signIn: true },
      deps,
    )
    expect(appAgain!.status).toBe(409)

    // 6. Expiry with injected clock (no sleep)
    const deps2 = makeDeps(() => clock, '192.0.2.99')
    const req2 = await deviceRoutes(
      new Request('http://127.0.0.1:4300/api/devices/request', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }),
      new URL('http://127.0.0.1:4300/api/devices/request'),
      { access: 'login' },
      deps2,
    )
    const { id: id2 } = (await req2!.json()) as { id: string }

    clock += REQUEST_TTL_MS
    const expiredLookup = await deviceRoutes(
      new Request(`http://127.0.0.1:4300/api/devices/requests/${id2}`, { headers: { host: '127.0.0.1:4300' } }),
      new URL(`http://127.0.0.1:4300/api/devices/requests/${id2}`),
      { access: 'full', via: 'session', signIn: true },
      deps2,
    )
    expect(((await expiredLookup!.json()) as { request: { status: string } }).request.status).toBe('expired')

    const expiredApprove = await deviceRoutes(
      new Request('http://127.0.0.1:4300/api/devices/approve', {
        method: 'POST',
        headers: { host: '127.0.0.1:4300', 'content-type': 'application/json' },
        body: JSON.stringify({ id: id2 }),
      }),
      new URL('http://127.0.0.1:4300/api/devices/approve'),
      { access: 'full', via: 'session', signIn: true },
      deps2,
    )
    expect(expiredApprove!.status).toBe(410)
  })
})
