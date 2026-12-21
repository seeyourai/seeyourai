// The Mac's own browser: a one-time link made at the terminal, then a passkey for localhost.
// Real keys and signatures from WebCrypto; temp homes; the Touch ID sheet is injected, never shown.

import { afterEach, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { mkdtemp } from './tmp.ts'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authRoutes, type AuthRouteDeps } from '../src/access/auth-routes.ts'
import { SESSION_COOKIE } from '../src/access/cookie.ts'
import { deviceRoutes } from '../src/access/device-routes.ts'
import { authBrowser, ownerAtTerminal } from '../src/access/auth-cli.ts'
import { touchIdActionFor } from '../src/cli/auth.ts'
import { authDir, loadAuth, saveAuth, sessionRecord, updateAuth } from '../src/access/auth-store.ts'
import { digest, toB64Url } from '../src/lib/core/secrets.ts'
import { createLocalLink, consumeLocalLink, isThisMacBrowser, LOCAL_LINK_TTL_MS, peekLocalLink } from '../src/access/local-link.ts'
import { drainOwnerNotices } from '../src/access/owner-notice.ts'
import { createDeviceRequestStore } from '../src/access/device-requests.ts'
import { sessionScope } from '../src/access/scope-policy.ts'
import { signInHave } from '../src/access/sign-in-have.ts'
import { createGate } from '../src/access/gate.ts'
import { isFullSession, isOwnerSession, type RouteCtx } from '../src/access/require.ts'
import { authRemove, authSetPassword } from '../src/access/auth-cli.ts'
import { hashPassword } from '../src/access/auth-store.ts'

const dirs: string[] = []
const home = async () => { const d = await mkdtemp(join(tmpdir(), 'sya-localpk-')); dirs.push(d); return d }
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })

const NOW = 1_700_000_000_000
const PORT = 4300
const LOCAL = `http://localhost:${PORT}`

const sha = async (b: Uint8Array | string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(typeof b === 'string' ? b : '') as Uint8Array<ArrayBuffer>))
const shaBytes = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', b as Uint8Array<ArrayBuffer>))
function rawToDer(raw: Uint8Array): Uint8Array {
  const enc = (v: Uint8Array) => { let i = 0; while (i < v.length - 1 && v[i] === 0) i++; let b = v.subarray(i); if (b[0]! & 0x80) b = new Uint8Array([0, ...b]); return new Uint8Array([0x02, b.length, ...b]) }
  const r = enc(raw.subarray(0, 32)); const s = enc(raw.subarray(32))
  return new Uint8Array([0x30, r.length + s.length, ...r, ...s])
}

type Opts = { host?: string; peer?: string; headers?: Record<string, string>; cookie?: string; body?: unknown; method?: string }
const send = async (dir: string, path: string, o: Opts = {}, extra: Partial<AuthRouteDeps> = {}): Promise<Response> => {
  const host = o.host ?? `localhost:${PORT}`
  const origin = `${host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https'}://${host}`
  const req = new Request(`${origin}${path}`, {
    method: o.method ?? (o.body === undefined ? 'GET' : 'POST'),
    headers: { host, ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(o.cookie ? { cookie: `${SESSION_COOKIE}=${o.cookie}` } : {}), ...o.headers },
    ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
  })
  const peer = o.peer ?? '127.0.0.1'
  return (await authRoutes(req, new URL(req.url), { peerIp: peer }, { authDirPath: dir, origin, peerIp: peer, ...extra }))!
}
const cookieOf = (r: Response) => /sya_session=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')?.[1] ?? null

const regData = (rp: string, flags: number): Uint8Array => { const d = new Uint8Array(37); d.set(nodeSha(rp), 0); d[32] = flags; return d }
const nodeSha = (t: string): Uint8Array => new Uint8Array(new Bun.CryptoHasher('sha256').update(t).digest())

/** A key pair standing in for Touch ID, and the registration it would send for `challenge`. */
async function authenticator() {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))
  const id = toB64Url(crypto.getRandomValues(new Uint8Array(16)))
  return {
    id,
    register: (challenge: string, origin = LOCAL, o: { rpId?: string; flags?: number; noData?: boolean } = {}) => ({ id, publicKey: toB64Url(spki), algorithm: -7, challenge, ...(o.noData ? {} : { authenticatorData: toB64Url(regData(o.rpId ?? 'localhost', o.flags ?? 0x45)) }), clientDataJSON: toB64Url(new TextEncoder().encode(JSON.stringify({ type: 'webauthn.create', challenge, origin }))) }),
    assert: async (challenge: string, o: { origin?: string; rpId?: string } = {}) => {
      const authData = new Uint8Array(37)
      authData.set(await sha(o.rpId ?? 'localhost'), 0)
      authData[32] = 0x05
      const cd = JSON.stringify({ type: 'webauthn.get', challenge, origin: o.origin ?? LOCAL })
      const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, new Uint8Array([...authData, ...(await shaBytes(new TextEncoder().encode(cd)))]) as Uint8Array<ArrayBuffer>))
      return { id, challenge, clientDataJSON: toB64Url(new TextEncoder().encode(cd)), authenticatorData: toB64Url(authData), signature: toB64Url(rawToDer(sig)) }
    },
  }
}

/** The whole set-up: a link, the browser signs in, and adds a passkey. Returns the pieces. */
async function setUp(dir: string) {
  const link = await createLocalLink(dir)
  const signin = await send(dir, `/auth/local/${link.token}/signin`, { body: {} })
  const cookie = cookieOf(signin)!
  const key = await authenticator()
  const begun = (await (await send(dir, '/auth/local/passkey/begin', { cookie, body: {} })).json()) as { challenge: string }
  const done = await send(dir, '/auth/local/passkey/finish', { cookie, body: key.register(begun.challenge) })
  return { link, signin, cookie, key, done }
}

describe('the one-time link', () => {
  test('lasts 2 minutes: alive just before, gone at the end, with an injected clock', async () => {
    const dir = await home()
    const link = await createLocalLink(dir, NOW)
    expect(link.expiresAt).toBe(NOW + LOCAL_LINK_TTL_MS)
    expect(LOCAL_LINK_TTL_MS).toBe(120_000)
    const key = await digest(link.token)
    expect(peekLocalLink(await loadAuth(dir), key, NOW + 119_999)?.code).toBe(link.code)
    expect(peekLocalLink(await loadAuth(dir), key, NOW + 120_000)).toBeNull()
    expect(await consumeLocalLink(dir, key, NOW + 120_000)).toBe(false)
  })

  test('single use, stored hashed, and a new link ends the old one', async () => {
    const dir = await home()
    const a = await createLocalLink(dir, NOW)
    expect(JSON.stringify(await loadAuth(dir))).not.toContain(a.token)
    expect(await consumeLocalLink(dir, await digest(a.token), NOW + 1)).toBe(true)
    expect(await consumeLocalLink(dir, await digest(a.token), NOW + 2)).toBe(false)
    expect(Object.values((await loadAuth(dir)).localLinks!).map(v => v.usedAt)).toEqual([NOW + 1])
    const b = await createLocalLink(dir, NOW)
    const c = await createLocalLink(dir, NOW)
    expect(await consumeLocalLink(dir, await digest(b.token), NOW + 1)).toBe(false)
    expect(await consumeLocalLink(dir, await digest(c.token), NOW + 1)).toBe(true)
  })

  test('an expired link, used at the route, is refused and the page says so', async () => {
    const dir = await home()
    const link = await createLocalLink(dir)
    await updateAuth(dir, s => ({ ...s, localLinks: Object.fromEntries(Object.entries(s.localLinks!).map(([k, v]) => [k, { ...v, expiresAt: Date.now() - 1 }])) }))
    const page = await send(dir, `/auth/local/${link.token}`)
    expect(page.status).toBe(404)
    expect(await page.text()).toContain('used or has expired')
    const r = await send(dir, `/auth/local/${link.token}/signin`, { body: {} })
    expect(r.status).toBe(403)
    expect(cookieOf(r)).toBeNull()
  })

  test('the page shows the code to match and does not use the link up', async () => {
    const dir = await home()
    const link = await createLocalLink(dir)
    const page = await send(dir, `/auth/local/${link.token}`)
    expect(page.status).toBe(200)
    expect(await page.text()).toContain(link.code)
    expect(page.headers.get('referrer-policy')).toBe('no-referrer')
    expect(peekLocalLink(await loadAuth(dir), await digest(link.token))).not.toBeNull()
  })
})

describe('only the browser on this Mac, by name', () => {
  const req = (host: string | null, headers: Record<string, string> = {}) => new Request('http://localhost:4300/auth/local/x', { headers: { ...(host ? { host } : {}), ...headers } })
  test('loopback and Host localhost or 127.0.0.1 only', () => {
    expect(isThisMacBrowser(req('localhost:4300'), '127.0.0.1')).toBe(true)
    expect(isThisMacBrowser(req('127.0.0.1:4300'), '::1')).toBe(true)
    expect(isThisMacBrowser(req('demo-host.example.ts.net'), '127.0.0.1')).toBe(false)
    expect(isThisMacBrowser(req('app.localhost'), '127.0.0.1')).toBe(false)
    expect(isThisMacBrowser(req('[::1]:4300'), '127.0.0.1')).toBe(false)
    expect(isThisMacBrowser(req(null), '127.0.0.1')).toBe(false)
    expect(isThisMacBrowser(req('localhost:4300'), '192.0.2.8')).toBe(false)
    expect(isThisMacBrowser(req('localhost:4300'), null)).toBe(false)
  })

  test('a request through a proxy (forwarded headers) is refused, even with Host localhost', async () => {
    const dir = await home()
    const link = await createLocalLink(dir)
    for (const h of <Record<string, string>[]>[{ 'x-forwarded-for': '203.0.113.5' }, { 'x-forwarded-proto': 'https' }, { forwarded: 'for=203.0.113.5' }, { via: '1.1 proxy' }, { 'tailscale-user-login': 'someone@example.com' }]) {
      expect((await send(dir, `/auth/local/${link.token}`, { headers: h })).status).toBe(403)
      const r = await send(dir, `/auth/local/${link.token}/signin`, { headers: h, body: {} })
      expect(r.status).toBe(403)
      expect(cookieOf(r)).toBeNull()
    }
    // The link is still good: none of that used it up.
    expect(peekLocalLink(await loadAuth(dir), await digest(link.token))).not.toBeNull()
  })

  test('another Host, or a peer that is not loopback, is refused', async () => {
    const dir = await home()
    const link = await createLocalLink(dir)
    expect((await send(dir, `/auth/local/${link.token}`, { host: 'demo-host.example.ts.net:4301' })).status).toBe(403)
    expect((await send(dir, `/auth/local/${link.token}/signin`, { host: 'demo-host.example.ts.net:4301', body: {} })).status).toBe(403)
    expect((await send(dir, `/auth/local/${link.token}`, { peer: '192.0.2.9' })).status).toBe(403)
    expect(peekLocalLink(await loadAuth(dir), await digest(link.token))).not.toBeNull()
  })

  test('a cross-site POST (another Origin) cannot spend the link', async () => {
    const dir = await home()
    const link = await createLocalLink(dir)
    const r = await send(dir, `/auth/local/${link.token}/signin`, { headers: { origin: 'http://localhost:9999' }, body: {} })
    expect(r.status).toBe(403)
    expect(peekLocalLink(await loadAuth(dir), await digest(link.token))).not.toBeNull()
  })

  test('the gate lets the link page through in Locked, from this Mac itself only', async () => {
    const dir = await home()
    await saveAuth(dir, { ...(await loadAuth(dir)), profile: 'locked', pinHash: 'x' })
    const gate = createGate({ authDirPath: dir, peerAccess: {} as never, loginOnly: { cidrs: [] }, verifyHost: async () => ({ kind: 'unknown' }), tokenOf: () => undefined, logRefusal: () => {}, log: () => {} })
    const at = (host: string, headers: Record<string, string> = {}) => { const r = new Request(`http://${host}/auth/local/${'a'.repeat(43)}`, { headers: { host, 'user-agent': 'Mozilla/5.0', accept: 'text/html', ...headers } }); return gate(r, new URL(r.url), '127.0.0.1') }
    expect(await at('localhost:4300')).toMatchObject({ via: 'login' })
    expect('response' in (await at('localhost:4300', { 'x-forwarded-for': '203.0.113.5' }))).toBe(true)
  })
})

describe('signing in with the link, then a localhost passkey', () => {
  test('the link makes an Owner session for this computer, and spends itself', async () => {
    const dir = await home()
    const link = await createLocalLink(dir)
    const r = await send(dir, `/auth/local/${link.token}/signin`, { body: {} })
    expect(r.status).toBe(200)
    const cookie = cookieOf(r)!
    expect(r.headers.get('set-cookie')).not.toContain('Secure')
    const rec = await sessionRecord(await loadAuth(dir), cookie)
    expect(rec).not.toBeNull()
    expect(sessionScope(rec)).toBe('owner')
    expect((await send(dir, `/auth/local/${link.token}/signin`, { body: {} })).status).toBe(403)
  })

  test('adding the passkey stores it for localhost only, and queues a notice for the other Owner devices', async () => {
    const dir = await home()
    const other = await send(dir, `/auth/local/${(await createLocalLink(dir)).token}/signin`, { body: {} })
    expect(other.status).toBe(200)
    const { done, key, cookie } = await setUp(dir)
    expect(done.status).toBe(200)
    const state = await loadAuth(dir)
    const cred = state.credentials.find(c => c.id === key.id)!
    expect(cred.localOnly).toBe(true)
    // One for each link spent, one for the passkey.
    expect(state.ownerNotices).toHaveLength(3)
    const sent: { text: string; recipients: string[] }[] = []
    expect(await drainOwnerNotices(dir, async n => { sent.push(n); return true }, Date.now())).toBe(3)
    const pk = sent.find(n => n.text.includes('Touch ID passkey'))!
    expect(pk.text).toContain("This Mac's browser")
    // The Owner session that just made it is not told; the other Owner device (the first sign-in) is.
    expect(pk.recipients).toHaveLength(1)
    expect(await sessionRecord(await loadAuth(dir), cookie)).not.toBeNull()
  })

  test('the passkey steps need the link session: no cookie, or an ordinary session, is refused', async () => {
    const dir = await home()
    expect((await send(dir, '/auth/local/passkey/begin', { body: {} })).status).toBe(403)
    const { createSession } = await import('../src/access/auth-store.ts')
    // A PIN sign-in is Owner, but only a FRESH one adds a passkey from the dashboard (tests/add-passkey.test.ts): this one is an hour old.
    const plain = (await createSession(dir, 'PIN', { now: Date.now() - 60 * 60_000, ttlMs: 86_400_000, meta: { method: 'PIN' } }))!
    expect((await send(dir, '/auth/local/passkey/begin', { cookie: plain, body: {} })).status).toBe(403)
  })

  test('the ordinary passkey route will not enrol one at localhost, and a local challenge cannot finish it', async () => {
    const dir = await home()
    const { cookie } = await setUp(dir)
    const r = await send(dir, '/auth/register/begin', { cookie, body: {} })
    expect(r.status).toBe(403)
    expect(((await r.json()) as { error: string }).error).toContain('Add a passkey')
    const local = (await (await send(dir, '/auth/local/passkey/begin', { cookie, body: {} })).json()) as { challenge: string }
    const k = await authenticator()
    expect((await send(dir, '/auth/register/finish', { cookie, body: { ...k.register(local.challenge), label: 'x' } })).status).toBe(400)
  })

  test('a registration claiming another origin is refused', async () => {
    const dir = await home()
    const link = await createLocalLink(dir)
    const cookie = cookieOf(await send(dir, `/auth/local/${link.token}/signin`, { body: {} }))!
    const begun = (await (await send(dir, '/auth/local/passkey/begin', { cookie, body: {} })).json()) as { challenge: string }
    const k = await authenticator()
    expect((await send(dir, '/auth/local/passkey/finish', { cookie, body: k.register(begun.challenge, 'http://localhost:9999') })).status).toBe(400)
    expect((await loadAuth(dir)).credentials).toHaveLength(0)
  })
})

describe('signing in with the localhost passkey', () => {
  const login = async (dir: string, key: Awaited<ReturnType<typeof authenticator>>, o: Opts = {}, assert: { origin?: string; rpId?: string } = {}) => {
    const b = await send(dir, '/auth/login/begin', { ...o, body: {} })
    if (b.status !== 200) return { b, f: null }
    const opt = (await b.json()) as { challenge: string }
    const f = await send(dir, '/auth/login/finish', { ...o, body: await key.assert(opt.challenge, assert) })
    return { b, f }
  }

  test('works at localhost and gives an Owner session', async () => {
    const dir = await home()
    const { key } = await setUp(dir)
    const state = await send(dir, '/auth/state')
    expect(await state.json()).toMatchObject({ localPasskey: true, passkeys: 0, local: true })
    const { f } = await login(dir, key)
    expect(f!.status).toBe(200)
    const token = cookieOf(f!)!
    expect(sessionScope(await sessionRecord(await loadAuth(dir), token))).toBe('owner')
    expect((await loadAuth(dir)).credentials[0]!.lastUsedAt).not.toBeNull()
  })

  test('is not listed, offered or accepted on any other origin or through a proxy', async () => {
    const dir = await home()
    const { key } = await setUp(dir)
    const remote = { host: 'demo-host.example.ts.net:4301', peer: '192.0.2.9' }
    expect((await send(dir, '/auth/login/begin', { ...remote, body: {} })).status).toBe(400)
    expect(await (await send(dir, '/auth/state', remote)).json()).toMatchObject({ localPasskey: false, passkeys: 0 })
    // A proxy on this Mac (Tailscale Serve): loopback peer, forwarded, Host is the tailnet name.
    const served = { host: 'demo-host.example.ts.net', headers: { 'x-forwarded-for': '192.0.2.9', 'x-forwarded-proto': 'https' } }
    expect((await send(dir, '/auth/login/begin', { ...served, body: {} })).status).toBe(400)
    // A signed assertion sent anyway, from a challenge begun at localhost, to another origin: refused.
    const b = (await (await send(dir, '/auth/login/begin', { body: {} })).json()) as { challenge: string }
    const proof = await key.assert(b.challenge, { origin: 'https://demo-host.example.ts.net:4301', rpId: 'demo-host.example.ts.net' })
    expect((await send(dir, '/auth/login/finish', { ...remote, host: 'demo-host.example.ts.net:4301', body: proof })).status).toBe(403)
    // The same proof with the right rp id and origin but sent over the forwarded path: refused.
    const b2 = (await (await send(dir, '/auth/login/begin', { body: {} })).json()) as { challenge: string }
    expect((await send(dir, '/auth/login/finish', { ...served, body: await key.assert(b2.challenge) })).status).toBe(403)
    // And a localhost assertion for another origin's port does not verify at localhost.
    const b3 = (await (await send(dir, '/auth/login/begin', { body: {} })).json()) as { challenge: string }
    expect((await send(dir, '/auth/login/finish', { body: await key.assert(b3.challenge, { origin: 'http://localhost:9999' }) })).status).toBe(403)
  })

  test('a remote passkey is not offered at localhost, and a challenge from one place is not good in the other', async () => {
    const dir = await home()
    const remoteKey = await authenticator()
    await updateAuth(dir, s => ({ ...s, credentials: [{ id: remoteKey.id, publicKeySpki: remoteKey.register('c').publicKey, algorithm: -7, label: 'Phone', createdAt: NOW, lastUsedAt: null, signCount: 0 }] }))
    // Only a remote passkey exists: at localhost there is nothing to use.
    expect((await send(dir, '/auth/login/begin', { body: {} })).status).toBe(400)
    const remote = { host: 'demo-host.example.ts.net:4301', peer: '192.0.2.9' }
    expect(await (await send(dir, '/auth/login/begin', { ...remote, body: {} })).json()).toMatchObject({ allowCredentials: [remoteKey.id], rpId: 'demo-host.example.ts.net' })
    // Remote passkeys are unaffected: still counted for sign-in elsewhere.
    expect(await (await send(dir, '/auth/state', remote)).json()).toMatchObject({ passkeys: 1, localPasskey: false })
    // A challenge begun at localhost cannot be used to sign in a remote passkey.
    await setUp(dir)
    const b = (await (await send(dir, '/auth/login/begin', { body: {} })).json()) as { challenge: string }
    const forged = await remoteKey.assert(b.challenge)
    expect((await send(dir, '/auth/login/finish', { body: forged })).status).toBe(403)
  })

  test('the sign-in sheet offers it at this computer only', async () => {
    const dir = await home()
    await setUp(dir)
    const state = await loadAuth(dir)
    expect(signInHave(state, true).methods).toContain('passkey')
    expect(signInHave(state, false).methods).not.toContain('passkey')
  })
})

describe('listing and removing', () => {
  const ctx: RouteCtx = { access: 'full', via: 'session', signIn: true, scope: 'owner', peerIp: '127.0.0.1' }
  const call = async (dir: string, path: string, body?: unknown) => {
    const req = new Request(`http://localhost:${PORT}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { host: `localhost:${PORT}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    return deviceRoutes(req, new URL(req.url), ctx, { authDirPath: dir, store: createDeviceRequestStore(dir), notifier: { kind: 'none', describe: 'none', notify: async () => {} }, log: () => {} } as never)
  }

  test('the Access list shows the localhost passkey, and the owner removes it; then it no longer signs in', async () => {
    const dir = await home()
    const { key } = await setUp(dir)
    const list = (await (await call(dir, '/api/devices'))!.json()) as { signIn: { passkeys: number; localPasskeys: { id: string; label: string }[] } }
    expect(list.signIn.localPasskeys).toEqual([expect.objectContaining({ id: key.id, label: "This Mac's browser passkey" })])
    expect(list.signIn.passkeys).toBe(0)
    expect((await call(dir, '/api/devices/remove-local-passkey', { id: 'nope' }))!.status).toBe(404)
    expect((await call(dir, '/api/devices/remove-local-passkey', { id: key.id }))!.status).toBe(200)
    expect((await loadAuth(dir)).credentials).toHaveLength(0)
    expect((await send(dir, '/auth/login/begin', { body: {} })).status).toBe(400)
  })

  test('removal cannot touch a remote passkey', async () => {
    const dir = await home()
    const k = await authenticator()
    await updateAuth(dir, s => ({ ...s, credentials: [{ id: k.id, publicKeySpki: k.register('c').publicKey, algorithm: -7, label: 'Phone', createdAt: NOW, lastUsedAt: null, signCount: 0 }] }))
    expect((await call(dir, '/api/devices/remove-local-passkey', { id: k.id }))!.status).toBe(404)
    expect((await loadAuth(dir)).credentials).toHaveLength(1)
  })
})

describe('at the terminal', () => {
  const t = (o: Partial<Parameters<typeof ownerAtTerminal>[1]> = {}) => ({ isTTY: true, env: {}, returned: () => true, ask: async () => '', wait: async () => {}, ...o })

  test('names the action in the sheet', async () => {
    expect(await touchIdActionFor('browser', ['browser'], undefined, { seeyouraiHome: await home() })).toBe("set up sign-in for this Mac's browser")
  })

  test('without a terminal it is refused and no link is made', async () => {
    const h = await home()
    let sheets = 0
    const why = await ownerAtTerminal({ seeyouraiHome: h }, t({ isTTY: false, touchId: async () => { sheets++; return true } }), "set up sign-in for this Mac's browser", { sheetAlways: true })
    expect(why).toContain('Refusing')
    expect(sheets).toBe(0)
    expect((await loadAuth(authDir(h))).localLinks).toBeUndefined()
  })

  test('with nothing set up yet, Touch ID is still asked; a no is a refusal', async () => {
    const h = await home()
    const seen: string[] = []
    const yes = await ownerAtTerminal({ seeyouraiHome: h }, t({ touchId: async w => { seen.push(w); return true } }), "set up sign-in for this Mac's browser", { sheetAlways: true })
    expect(yes).toBeNull()
    expect(seen).toEqual(["set up sign-in for this Mac's browser"])
    expect(await ownerAtTerminal({ seeyouraiHome: h }, t({ touchId: async () => false }), 'x', { sheetAlways: true })).toContain('not confirmed')
  })

  test('with no Touch ID (Linux) it falls back to the PIN, password or recovery code', async () => {
    const h = await home()
    const { hashPassword } = await import('../src/access/auth-store.ts')
    await saveAuth(authDir(h), { ...(await loadAuth(authDir(h))), pinHash: await hashPassword('482913') })
    expect(await ownerAtTerminal({ seeyouraiHome: h }, t({ ask: async () => '482913' }), "set up sign-in for this Mac's browser", { sheetAlways: true })).toBeNull()
    expect(await ownerAtTerminal({ seeyouraiHome: h }, t({ ask: async () => '000000' }), 'x', { sheetAlways: true })).toContain('Not changed')
  })

  test('an agent session is refused even with a terminal', async () => {
    const h = await home()
    expect(await ownerAtTerminal({ seeyouraiHome: h }, t({ env: { CLAUDECODE: '1' }, touchId: async () => true }), 'x', { sheetAlways: true })).toContain('Refusing')
  })

  test('the command prints a link for localhost with the code, and the stored token is only a digest', async () => {
    const h = await home()
    const out = await authBrowser({ seeyouraiHome: h, port: 4321, now: NOW })
    const m = /http:\/\/localhost:4321\/auth\/local\/([A-Za-z0-9_-]{32,64})/.exec(out)!
    expect(m).not.toBeNull()
    const state = await loadAuth(authDir(h))
    expect(JSON.stringify(state)).not.toContain(m[1]!)
    const entry = Object.values(state.localLinks!)[0]!
    expect(out).toContain(entry.code)
    expect(entry.expiresAt).toBe(NOW + 120_000)
  })
})

describe('review fixes', () => {
  const t = (o: Partial<Parameters<typeof ownerAtTerminal>[1]> = {}) => ({ isTTY: true, env: {}, returned: () => true, ask: async () => '', wait: async () => {}, ...o })

  // no Touch ID, nothing set up
  test('nothing set up and no Touch ID (tmux, Linux, an agent above): refused, no link', async () => {
    const h = await home()
    const why = await ownerAtTerminal({ seeyouraiHome: h }, t(), "set up sign-in for this Mac's browser", { sheetAlways: true })
    expect(why).toContain('Refusing')
    expect(why).toContain('PIN')
    // Other changes keep working with nothing set up (that is how the first PIN is set).
    expect(await ownerAtTerminal({ seeyouraiHome: h }, t(), 'x', {})).toBeNull()
  })

  // cookie scope: the cookie reaches every localhost port, so it is short and Owner wants fresh proof
  test('a session made at localhost lives 12 hours, not 30 days, and is marked', async () => {
    const dir = await home()
    const { signin, cookie } = await setUp(dir)
    const rec = (await sessionRecord(await loadAuth(dir), cookie))!
    expect(rec.local).toBe(true)
    expect(rec.expiresAt - rec.createdAt).toBe(12 * 60 * 60 * 1000)
    expect(signin.headers.get('set-cookie')).toContain('Max-Age=43200')
    // The passkey sign-in at localhost too.
    const dir2 = await home()
    const up = await setUp(dir2)
    const b = (await (await send(dir2, '/auth/login/begin', { body: {} })).json()) as { challenge: string }
    const f = await send(dir2, '/auth/login/finish', { body: await up.key.assert(b.challenge) })
    const r2 = (await sessionRecord(await loadAuth(dir2), cookieOf(f)!))!
    expect(r2.local).toBe(true)
    expect(r2.expiresAt - r2.createdAt).toBe(12 * 60 * 60 * 1000)
  })

  test('a localhost session counts as Owner or Full only while its sign-in is fresh', () => {
    const now = 1_000_000_000
    const base: RouteCtx = { access: 'full', via: 'session', signIn: true, scope: 'owner', local: true }
    expect(isOwnerSession({ ...base, proofAt: now - 60_000 }, now)).toBe(true)
    expect(isOwnerSession({ ...base, proofAt: now - 6 * 60_000 }, now)).toBe(false)
    expect(isFullSession({ ...base, proofAt: now - 6 * 60_000 }, now)).toBe(false)
    expect(isOwnerSession({ ...base, proofAt: undefined }, now)).toBe(false)
    // Any other session is as before.
    expect(isOwnerSession({ ...base, local: undefined, proofAt: now - 6 * 60_000 }, now)).toBe(true)
  })

  const gateFor = (dir: string, cookie: string) => createGate({ authDirPath: dir, peerAccess: { trustLoopback: false } as never, loginOnly: { cidrs: [] }, tokenOf: () => cookie, verifyHost: async () => ({ kind: 'unknown' }), logRefusal: () => {}, log: () => {} } as never)
  const age = async (dir: string, cookie: string, ms: number) => {
    const state = await loadAuth(dir)
    const key = await digest(cookie)
    await saveAuth(dir, { ...state, enforce: true, sessions: { ...state.sessions, [key]: { ...state.sessions[key]!, createdAt: Date.now() - ms } } })
  }
  const at = (gate: ReturnType<typeof gateFor>, method: string, path: string, host = '127.0.0.1:4300') => { const r = new Request(`http://${host}${path}`, { method, headers: { host } }); return gate(r, new URL(r.url), '127.0.0.1') }

  test('a stale localhost cookie is chat-level in the gate: terminal, send-command, /mcp and the rest are refused; a fresh one still works', async () => {
    const dir = await home()
    const { cookie } = await setUp(dir)
    await age(dir, cookie, 20 * 60_000)
    const gate = gateFor(dir, cookie)
    for (const [m, p] of [['GET', '/ws/terminal/helperbot'], ['POST', '/api/bot/helperbot/send-command'], ['POST', '/mcp'], ['POST', '/api/schedules/change'], ['POST', '/api/devices/approve']] as const) {
      const g = await at(gate, m, p)
      expect('response' in g ? g.response.status : 'admitted').toBe(403)
    }
    const chat = await at(gate, 'GET', '/healthz')
    expect('response' in chat).toBe(false)
    const fresh = await age(dir, cookie, 60_000).then(() => at(gateFor(dir, cookie), 'POST', '/api/bot/helperbot/send-command'))
    expect('response' in fresh ? fresh.response.status : 'admitted').toBe('admitted')
    const g = fresh as { local?: boolean }
    expect(g.local).toBe(true)
  })

  test('the terminal permission refuses a stale localhost session and allows a fresh one', async () => {
    const dir = await home()
    const { cookie } = await setUp(dir)
    const { terminalPermission } = await import('../src/access/terminal-access.ts')
    const ctx: RouteCtx = { access: 'full', via: 'session', signIn: true, scope: 'owner' }
    const ask = () => terminalPermission(new Request('http://localhost:4300/x', { headers: { cookie: `${SESSION_COOKIE}=${cookie}` } }), ctx, dir)
    await updateAuth(dir, s => ({ ...s, enforce: true, pinHash: 'x' as never }))
    expect((await ask()).ok).toBe(true)
    await age(dir, cookie, 20 * 60_000)
    expect((await ask()).ok).toBe(false)
  })

  test('every sign-in at any loopback Host is marked and lasts 12 hours at most, the PIN included', async () => {
    const dir = await home()
    await saveAuth(dir, { ...(await loadAuth(dir)), pinHash: await hashPassword('482913'), passwordHash: await hashPassword('correct horse battery') })
    const pinGuard = (await import('../src/access/pin-guard.ts')).createPinGuard()
    for (const host of ['localhost:4300', '127.0.0.1:4300', '[::1]:4300']) {
      const withPin = await send(dir, '/auth/pin', { host, body: { pin: '482913' } }, { pinGuard })
      const pw = await send(dir, '/auth/password', { host, body: { password: 'correct horse battery' } })
      for (const r of [withPin, pw]) {
        expect(r.status).toBe(200)
        const rec = (await sessionRecord(await loadAuth(dir), cookieOf(r)!))!
        expect(rec.local).toBe(true)
        expect(rec.expiresAt - rec.createdAt).toBeLessThanOrEqual(12 * 60 * 60 * 1000)
        // The window key: returned once in the body, only its digest stored.
        const key = ((await r.clone().json()) as { windowKey?: string }).windowKey!
        expect(key).toMatch(/^[A-Za-z0-9_-]{40,}$/)
        expect(rec.windowDigest).toBe(await digest(key))
        expect(JSON.stringify(await loadAuth(dir))).not.toContain(key)
      }
    }
    // From elsewhere the PIN session is not marked and keeps its own life.
    const far = await send(dir, '/auth/pin', { host: 'demo-host.example.ts.net:4300', peer: '192.0.2.9', body: { pin: '482913' } }, { pinGuard })
    if (far.status === 200) {
      expect((await sessionRecord(await loadAuth(dir), cookieOf(far)!))!.local).toBeUndefined()
      expect(((await far.clone().json()) as { windowKey?: string }).windowKey).toBeUndefined()
      expect((await sessionRecord(await loadAuth(dir), cookieOf(far)!))!.windowDigest).toBeUndefined()
    }
  })

  test('the one-time link also returns a window key and stores its digest', async () => {
    const dir = await home()
    const link = await createLocalLink(dir)
    const r = await send(dir, `/auth/local/${link.token}/signin`, { body: {} })
    const key = ((await r.clone().json()) as { windowKey?: string }).windowKey!
    expect(key).toBeTruthy()
    expect((await sessionRecord(await loadAuth(dir), cookieOf(r)!))!.windowDigest).toBe(await digest(key))
  })

  // link spend notice
  test('spending the link queues an owner notice at once, and the dead link says when it was used', async () => {
    const dir = await home()
    const link = await createLocalLink(dir)
    await send(dir, `/auth/local/${link.token}/signin`, { body: {} })
    const notices = (await loadAuth(dir)).ownerNotices ?? []
    expect(notices).toHaveLength(1)
    expect(notices[0]!.device).toContain('one-time link used at')
    const page = await send(dir, `/auth/local/${link.token}`)
    expect(page.status).toBe(404)
    const html = await page.text()
    expect(html).toContain('already used at')
    expect(html).toContain('Access page')
  })

  // authenticator data
  test('the passkey must say it was made for localhost, user present and verified', async () => {
    const reg = async (o: Parameters<Awaited<ReturnType<typeof authenticator>>['register']>[2]) => {
      const dir = await home()
      const link = await createLocalLink(dir)
      const cookie = cookieOf(await send(dir, `/auth/local/${link.token}/signin`, { body: {} }))!
      const key = await authenticator()
      const begun = (await (await send(dir, '/auth/local/passkey/begin', { cookie, body: {} })).json()) as { challenge: string }
      const r = await send(dir, '/auth/local/passkey/finish', { cookie, body: key.register(begun.challenge, LOCAL, o) })
      return { r, dir }
    }
    expect((await reg({})).r.status).toBe(200)
    expect((await reg({ noData: true })).r.status).toBe(400)
    expect((await reg({ rpId: 'example.com' })).r.status).toBe(400)
    expect((await reg({ flags: 0x01 })).r.status).toBe(400) // present, not verified
    expect((await reg({ flags: 0x04 })).r.status).toBe(400) // verified, not present
  })

  test('it is labelled as a browser passkey, and expires after 90 days', async () => {
    const dir = await home()
    const { key } = await setUp(dir)
    const cred = (await loadAuth(dir)).credentials[0]!
    expect(cred.label).toBe("This Mac's browser passkey")
    expect(cred.expiresAt! - cred.createdAt).toBe(90 * 24 * 60 * 60 * 1000)
    await updateAuth(dir, s => ({ ...s, credentials: s.credentials.map(c => ({ ...c, expiresAt: Date.now() - 1 })) }))
    expect(await (await send(dir, '/auth/state')).json()).toMatchObject({ localPasskey: false })
    expect((await send(dir, '/auth/login/begin', { body: {} })).status).toBe(400)
    expect(key.id).toBe(cred.id)
  })

  // lock-out guards
  test('a localhost-only passkey is not a way in: it never lets the last remote one go', async () => {
    const h = await home()
    const { key } = await setUp(authDir(h))
    await saveAuth(authDir(h), { ...(await loadAuth(authDir(h))), passwordHash: await hashPassword('correct horse battery') })
    expect(await authSetPassword(null, { seeyouraiHome: h })).toContain('Refusing')
    expect((await loadAuth(authDir(h))).passwordHash).not.toBeNull()
    // Removing the localhost passkey itself is always fine.
    expect(await authRemove('browser passkey', { seeyouraiHome: h })).toContain('Removed')
    expect((await loadAuth(authDir(h))).credentials.some(c => c.id === key.id)).toBe(false)
  })

  test('it does not make sign-in "configured", so Locked is still refused with only a localhost passkey', async () => {
    const dir = await home()
    await setUp(dir)
    const { isConfigured } = await import('../src/access/auth-store.ts')
    expect(isConfigured(await loadAuth(dir))).toBe(false)
  })

  // Low
  test('removing the localhost passkey ends the sessions made at localhost', async () => {
    const dir = await home()
    const { key, cookie } = await setUp(dir)
    const ctx: RouteCtx = { access: 'full', via: 'session', signIn: true, scope: 'owner', peerIp: '127.0.0.1' }
    const req = new Request(`http://localhost:${PORT}/api/devices/remove-local-passkey`, { method: 'POST', headers: { host: `localhost:${PORT}`, 'content-type': 'application/json' }, body: JSON.stringify({ id: key.id }) })
    const res = await deviceRoutes(req, new URL(req.url), ctx, { authDirPath: dir, store: createDeviceRequestStore(dir), notifier: { kind: 'none', describe: 'none', notify: async () => {} }, log: () => {} } as never)
    expect(res!.status).toBe(200)
    expect(await sessionRecord(await loadAuth(dir), cookie)).toBeNull()
  })
})
