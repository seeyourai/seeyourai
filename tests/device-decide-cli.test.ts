import { afterEach, beforeEach, expect, test } from 'bun:test'
import { readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDeviceDecide, authDeviceRevoke, authDevices, authLogoutAll } from '../src/access/auth-cli.ts'
import { authRoutes } from '../src/access/auth-routes.ts'
import { SESSION_COOKIE } from '../src/access/cookie.ts'
import { authDir, createSession, loadAuth, revokeSession, updateAuth } from '../src/access/auth-store.ts'
import { toB64Url } from '../src/lib/core/secrets.ts'
import { createDeviceRequestStore, deviceRequestsPath, mintDeviceSession } from '../src/access/device-requests.ts'
import { mkdtemp } from './tmp'

let home: string
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'syai-dev-')) })
afterEach(() => rm(home, { recursive: true, force: true }))

const ask = async (ip = '192.0.2.5') => {
  const store = createDeviceRequestStore(authDir(home))
  const r = await store.request({ ip, name: 'Sofa', device: 'Phone', shortSignIn: null })
  if (r.kind !== 'created') throw new Error(r.kind)
  return { store, request: r.request, secret: r.secret }
}

test('approve by code, in any case; the waiting browser gets in once', async () => {
  const { store, request, secret } = await ask()
  expect(await authDevices({ seeyouraiHome: home })).toContain(`auth devices approve ${request.code}`)
  const r = await authDeviceDecide(request.code.toLowerCase(), 'approved', { seeyouraiHome: home })
  expect(r.ok).toBe(true)
  expect(r.text).toContain(request.code)
  expect((await store.claim(request.id, secret)).kind).toBe('approved')
  expect((await store.claim(request.id, secret)).kind).toBe('claimed')
  expect((await authDeviceDecide(request.id, 'denied', { seeyouraiHome: home })).text).toContain('already claimed')
})

test('deny, unknown, expired', async () => {
  const { store, request, secret } = await ask()
  expect((await authDeviceDecide(request.id, 'denied', { seeyouraiHome: home })).ok).toBe(true)
  expect((await store.claim(request.id, secret)).kind).toBe('denied')
  expect((await authDeviceDecide('ZZZZ', 'approved', { seeyouraiHome: home })).ok).toBe(false)
  expect((await authDeviceDecide('', 'approved', { seeyouraiHome: home })).ok).toBe(false)
  const late = await ask('192.0.2.6')
  const r = await authDeviceDecide(late.request.id, 'approved', { seeyouraiHome: home, now: Date.now() + 3600_000 })
  expect(r).toEqual({ ok: false, text: 'That request has expired.\n' })
})

test('two processes deciding and asking at once lose nothing', async () => {
  const dir = authDir(home)
  const one = (n: number) => Bun.spawn(['bun', '-e', `
    const { createDeviceRequestStore } = await import('${join(import.meta.dir, '..', 'src/access/device-requests.ts')}')
    const s = createDeviceRequestStore(${JSON.stringify(dir)})
    for (let i = 0; i < 4; i++) await s.request({ ip: '192.0.2.' + (${n} * 10 + i), name: '', device: 'x', shortSignIn: null })
  `], { stdout: 'ignore', stderr: 'pipe' })
  const ps = [one(1), one(2)]
  for (const p of ps) expect(await p.exited).toBe(0)
  expect(JSON.parse(await readFile(deviceRequestsPath(dir), 'utf8')).requests).toHaveLength(8)
})

const mint = (request: Parameters<typeof mintDeviceSession>[1]) =>
  mintDeviceSession(authDir(home), request, { shortSignIn: false, ttlMs: 60_000 })
const claimed = async (store: ReturnType<typeof createDeviceRequestStore>, id: string, secret: string) => {
  const c = await store.claim(id, secret)
  if (c.kind !== 'approved') throw new Error(c.kind)
  return c.request
}

test('a yes not collected yet can be taken back: by code, and by revoke', async () => {
  const a = await ask()
  await authDeviceDecide(a.request.code, 'approved', { seeyouraiHome: home })
  expect((await authDeviceDecide(a.request.code, 'denied', { seeyouraiHome: home })).ok).toBe(true)
  expect((await a.store.claim(a.request.id, a.secret)).kind).toBe('denied')
  expect((await authDeviceDecide(a.request.id, 'approved', { seeyouraiHome: home })).ok).toBe(false)
  const b = await ask('192.0.2.6')
  await authDeviceDecide(b.request.code, 'approved', { seeyouraiHome: home })
  expect(await authDeviceRevoke(b.request.id, { seeyouraiHome: home })).toContain('Revoked')
  expect((await b.store.claim(b.request.id, b.secret)).kind).toBe('denied')
})

test('logout-all ends an approval on its way to a session; a later one works', async () => {
  const a = await ask()
  await authDeviceDecide(a.request.code, 'approved', { seeyouraiHome: home })
  const request = await claimed(a.store, a.request.id, a.secret)
  await authLogoutAll({ seeyouraiHome: home })
  expect(await mint(request)).toBeNull()
  expect((await loadAuth(authDir(home))).sessions).toEqual({})
  await Bun.sleep(5)
  const b = await ask('192.0.2.6')
  await authDeviceDecide(b.request.code, 'approved', { seeyouraiHome: home })
  expect(await mint(await claimed(b.store, b.request.id, b.secret))).not.toBeNull()
})

// --- adding a passkey --------------------------------------------------------

const spki = async () => {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair
  return toB64Url(await crypto.subtle.exportKey('spki', k.publicKey))
}
const call = (path: string, body: unknown, token?: string) => authRoutes(
  new Request(`https://box.example.ts.net:4301${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...(token ? { cookie: `${SESSION_COOKIE}=${token}` } : {}) } }),
  new URL(`https://box.example.ts.net:4301${path}`),
  {},
  { authDirPath: authDir(home), origin: 'https://box.example.ts.net:4301', peerIp: '192.0.2.9' },
) as Promise<Response>
const begin = async (token: string) => ((await (await call('/auth/register/begin', {}, token)).json()) as { challenge: string }).challenge
const cdj = (challenge: string) => toB64Url(new TextEncoder().encode(JSON.stringify({ type: 'webauthn.create', challenge, origin: 'https://box.example.ts.net:4301' })))
const finish = async (challenge: string, over: object = {}, token?: string) => call('/auth/register/finish', { id: 'cred', publicKey: await spki(), algorithm: -7, challenge, label: 'Phone', clientDataJSON: cdj(challenge), ...over }, token)

test('a passkey begun before logout-all, or by a session since ended, is not stored', async () => {
  const dir = authDir(home)
  await updateAuth(dir, s => ({ ...s, passwordHash: 'x' }))
  const t1 = (await createSession(dir, 'one'))!
  const c1 = await begin(t1)
  await Bun.sleep(5)
  await authLogoutAll({ seeyouraiHome: home })
  expect((await finish(c1)).status).toBe(403)
  const t2 = (await createSession(dir, 'two'))!
  const c2 = await begin(t2)
  await revokeSession(dir, t2)
  expect((await finish(c2)).status).toBe(403)
  expect((await loadAuth(dir)).credentials).toEqual([])
  await Bun.sleep(5)
  const t3 = (await createSession(dir, 'three'))!
  // The finish carries the same session cookie, as the browser sends it: the Owner is checked again there.
  expect((await finish(await begin(t3), {}, t3)).status).toBe(200)
  expect((await loadAuth(dir)).credentials).toHaveLength(1)
})

test('a registration cannot damage the sign-in file', async () => {
  const dir = authDir(home)
  await updateAuth(dir, s => ({ ...s, passwordHash: 'x' }))
  const t = (await createSession(dir, 'one'))!
  for (const bad of [{ label: ['x'] }, { label: 5 }, { id: { a: 1 } }, { id: ['x'] }]) {
    expect((await finish(await begin(t), bad)).status).toBe(400)
  }
  await expect(updateAuth(dir, s => ({ ...s, credentials: [null as never] }))).rejects.toThrow('not a sign-in state')
  const s = await loadAuth(dir)
  expect(s.damaged).toBeUndefined()
  expect(s.credentials).toEqual([])
})
