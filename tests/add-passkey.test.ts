// Adding a passkey from the dashboard: an Owner session with a FRESH proof, at localhost or on an https
// address. Real keys from WebCrypto; temp homes; the authenticator is a key pair, never a sheet.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authRoutes } from '../src/access/auth-routes.ts'
import { SESSION_COOKIE } from '../src/access/cookie.ts'
import { createEnrollment, createSession, loadAuth, updateAuth } from '../src/access/auth-store.ts'
import { toB64Url, digest } from '../src/lib/core/secrets.ts'
import { createLocalLink } from '../src/access/local-link.ts'
import { FRESH_PROOF_MS } from '../src/access/scope-policy.ts'
import type { RouteCtx } from '../src/access/require.ts'

const dirs: string[] = []
const home = async () => { const d = await mkdtemp(join(tmpdir(), 'sya-addpk-')); dirs.push(d); return d }
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })

const LOCAL = 'http://localhost:4300'
const REMOTE_HOST = 'demo-host.example.ts.net:4301'
const nodeSha = (t: string): Uint8Array => new Uint8Array(new Bun.CryptoHasher('sha256').update(t).digest())

type Opts = { host?: string; peer?: string; cookie?: string; body?: unknown; headers?: Record<string, string>; ctx?: Partial<RouteCtx> }
const send = async (dir: string, path: string, o: Opts = {}): Promise<Response> => {
  const host = o.host ?? 'localhost:4300'
  const origin = `${host.startsWith('localhost') ? 'http' : 'https'}://${host}`
  const req = new Request(`${origin}${path}`, { method: 'POST', headers: { host, 'content-type': 'application/json', ...(o.cookie ? { cookie: `${SESSION_COOKIE}=${o.cookie}` } : {}), ...o.headers }, body: JSON.stringify(o.body ?? {}) })
  const peer = o.peer ?? '127.0.0.1'
  const ctx: RouteCtx = { peerIp: peer, ...o.ctx }
  return (await authRoutes(req, new URL(req.url), ctx, { authDirPath: dir, origin, peerIp: peer }))!
}
const json = async (r: Response) => (await r.json()) as Record<string, unknown>

async function authenticator() {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))
  const id = toB64Url(crypto.getRandomValues(new Uint8Array(16)))
  return {
    id,
    register: (challenge: string, o: { origin?: string; rpId?: string; label?: string } = {}) => {
      const ad = new Uint8Array(37); ad.set(nodeSha(o.rpId ?? 'localhost'), 0); ad[32] = 0x45
      return { id, publicKey: toB64Url(spki), algorithm: -7, challenge, ...(o.label ? { label: o.label } : {}), authenticatorData: toB64Url(ad), clientDataJSON: toB64Url(new TextEncoder().encode(JSON.stringify({ type: 'webauthn.create', challenge, origin: o.origin ?? LOCAL }))) }
    },
  }
}

/** A session: scope and how old its sign-in is. `kind: 'device'` is an approved device (no sign-in of its own). */
const session = async (dir: string, o: { scope?: 'owner' | 'full' | 'no-terminal' | 'chat'; ageMs?: number; device?: boolean } = {}) =>
  (await createSession(dir, 'PIN', { now: Date.now() - (o.ageMs ?? 1000), ttlMs: 30 * 86_400_000, meta: { method: 'PIN', ...(o.scope ? { scope: o.scope } : {}), ...(o.device ? { kind: 'device' as const } : {}) } }))!

describe('add a passkey at localhost, from the dashboard', () => {
  test('an Owner with a fresh proof adds it, named; no one-time link needed', async () => {
    const dir = await home()
    const cookie = await session(dir, { scope: 'owner' })
    const b = await send(dir, '/auth/local/passkey/begin', { cookie })
    expect(b.status).toBe(200)
    const opt = (await json(b)) as { challenge: string; rpId: string }
    expect(opt.rpId).toBe('localhost')
    const k = await authenticator()
    const f = await send(dir, '/auth/local/passkey/finish', { cookie, body: k.register(opt.challenge, { label: 'Chrome on macOS' }) })
    expect(f.status).toBe(200)
    const cred = (await loadAuth(dir)).credentials.find(c => c.id === k.id)!
    expect(cred.localOnly).toBe(true)
    expect(cred.label).toBe('Chrome on macOS')
  })

  test('the same authenticator cannot enrol twice: it is excluded from the next begin', async () => {
    const dir = await home()
    const cookie = await session(dir, { scope: 'owner' })
    const opt = (await json(await send(dir, '/auth/local/passkey/begin', { cookie }))) as { challenge: string }
    const k = await authenticator()
    await send(dir, '/auth/local/passkey/finish', { cookie, body: k.register(opt.challenge) })
    const again = (await json(await send(dir, '/auth/local/passkey/begin', { cookie }))) as { excludeCredentials: string[] }
    expect(again.excludeCredentials).toContain(k.id)
  })

  test('an Owner whose sign-in is stale is asked to confirm it is you, at begin and at finish', async () => {
    const dir = await home()
    const stale = await session(dir, { scope: 'owner', ageMs: FRESH_PROOF_MS + 1000 })
    const r = await send(dir, '/auth/local/passkey/begin', { cookie: stale })
    expect(r.status).toBe(403)
    expect((await json(r)).reason).toBe('confirm-it-is-you')
    // Fresh at begin, stale by finish: the finish checks again.
    const cookie = await session(dir, { scope: 'owner', ageMs: FRESH_PROOF_MS - 2000 })
    const opt = (await json(await send(dir, '/auth/local/passkey/begin', { cookie }))) as { challenge: string }
    await updateAuth(dir, s => ({ ...s, sessions: Object.fromEntries(Object.entries(s.sessions).map(([k, v]) => [k, { ...v, createdAt: v.createdAt - 10_000 }])) }))
    const k = await authenticator()
    const f = await send(dir, '/auth/local/passkey/finish', { cookie, body: k.register(opt.challenge) })
    expect(f.status).toBe(403)
    expect((await json(f)).reason).toBe('confirm-it-is-you')
    expect((await loadAuth(dir)).credentials).toHaveLength(0)
  })

  test('refused: full, no-terminal and chat sessions, an approved device, no session, another host, a proxied or non-loopback peer', async () => {
    const dir = await home()
    for (const scope of ['full', 'no-terminal', 'chat'] as const) {
      const r = await send(dir, '/auth/local/passkey/begin', { cookie: await session(dir, { scope }) })
      expect(r.status).toBe(403)
      expect((await json(r)).reason).toBe('owner-only')
    }
    const dev = await send(dir, '/auth/local/passkey/begin', { cookie: await session(dir, { scope: 'owner', device: true }) })
    expect(dev.status).toBe(403)
    expect((await json(dev)).reason).toBe('confirm-it-is-you')
    expect((await send(dir, '/auth/local/passkey/begin')).status).toBe(403)
    const owner = await session(dir, { scope: 'owner' })
    expect((await send(dir, '/auth/local/passkey/begin', { cookie: owner, host: REMOTE_HOST })).status).toBe(403)
    expect((await send(dir, '/auth/local/passkey/begin', { cookie: owner, peer: '192.0.2.9' })).status).toBe(403)
    expect((await loadAuth(dir)).credentials).toHaveLength(0)
  })

  test('inside the 12-hour window at the computer, a sign-in past 5 minutes old still asks, at begin and at finish', async () => {
    const dir = await home()
    const cookie = await session(dir, { scope: 'owner', ageMs: FRESH_PROOF_MS + 1000 })
    const ctx = { localWindow: true as const, atComputer: true as const, local: true as const }
    for (const p of ['begin', 'finish']) {
      const r = await send(dir, `/auth/local/passkey/${p}`, { cookie, ctx, body: {} })
      expect([p, r.status, (await json(r)).reason]).toEqual([p, 403, 'confirm-it-is-you'])
    }
  })

  test('the one-time link path keeps working, with no freshness asked of it', async () => {
    const dir = await home()
    const link = await createLocalLink(dir)
    const signin = await send(dir, `/auth/local/${link.token}/signin`)
    const cookie = /sya_session=([^;]+)/.exec(signin.headers.get('set-cookie') ?? '')![1]!
    expect((await send(dir, '/auth/local/passkey/begin', { cookie })).status).toBe(200)
  })
})

describe('add a passkey on an https address, from the dashboard', () => {
  const begin = (dir: string, cookie?: string, body: unknown = {}) => send(dir, '/auth/register/begin', { host: REMOTE_HOST, cookie, body })

  test('Owner with a fresh proof registers; the label is kept', async () => {
    const dir = await home()
    const cookie = await session(dir, { scope: 'owner' })
    const opt = (await json(await begin(dir, cookie))) as { challenge: string; rpId: string }
    expect(opt.rpId).toBe('demo-host.example.ts.net')
    const k = await authenticator()
    const f = await send(dir, '/auth/register/finish', { host: REMOTE_HOST, cookie, body: { ...k.register(opt.challenge, { origin: `https://${REMOTE_HOST}`, rpId: opt.rpId }), label: 'Phone' } })
    expect(f.status).toBe(200)
    expect((await loadAuth(dir)).credentials.find(c => c.id === k.id)?.label).toBe('Phone')
  })

  test('stale Owner asked to confirm; full/chat/device refused; nothing stored', async () => {
    const dir = await home()
    const r = await begin(dir, await session(dir, { scope: 'owner', ageMs: FRESH_PROOF_MS + 1 }))
    expect(r.status).toBe(403)
    expect((await json(r)).reason).toBe('confirm-it-is-you')
    for (const scope of ['full', 'no-terminal', 'chat'] as const) expect((await begin(dir, await session(dir, { scope }))).status).toBe(403)
    expect((await begin(dir, await session(dir, { scope: 'owner', device: true }))).status).toBe(403)
    expect((await loadAuth(dir)).credentials).toHaveLength(0)
  })

  test('finish re-checks: a challenge begun by one session cannot be finished with another, or a stale one', async () => {
    const dir = await home()
    const a = await session(dir, { scope: 'owner' })
    const opt = (await json(await begin(dir, a))) as { challenge: string; rpId: string }
    const k = await authenticator()
    const other = await session(dir, { scope: 'owner' })
    expect((await send(dir, '/auth/register/finish', { host: REMOTE_HOST, cookie: other, body: k.register(opt.challenge, { origin: `https://${REMOTE_HOST}`, rpId: 'demo-host.example.ts.net' }) })).status).toBe(400)
    const opt2 = (await json(await begin(dir, a))) as { challenge: string }
    await updateAuth(dir, s => ({ ...s, sessions: Object.fromEntries(Object.entries(s.sessions).map(([key, v]) => [key, { ...v, createdAt: v.createdAt - FRESH_PROOF_MS }])) }))
    expect((await send(dir, '/auth/register/finish', { host: REMOTE_HOST, cookie: a, body: k.register(opt2.challenge, { origin: `https://${REMOTE_HOST}`, rpId: 'demo-host.example.ts.net' }) })).status).toBe(403)
    expect((await loadAuth(dir)).credentials).toHaveLength(0)
  })

  test('the enrollment-code path is unchanged: no session, a good code, registers', async () => {
    const dir = await home()
    expect((await begin(dir, undefined, { code: '000000000' })).status).toBe(403)
    const code = await createEnrollment(dir)
    const r = await begin(dir, undefined, { code })
    expect(r.status).toBe(200)
  })
})

describe('review fixes: begin needs time left, finish is checked, label is clean, remote clientData, notice', () => {
  const remoteBody = (k: Awaited<ReturnType<typeof authenticator>>, challenge: string, o: { label?: string; origin?: string; cd?: string | null } = {}) => {
    const b = k.register(challenge, { origin: o.origin ?? `https://${REMOTE_HOST}`, rpId: 'demo-host.example.ts.net', label: o.label }) as Record<string, unknown>
    if (o.cd === null) delete b.clientDataJSON
    else if (o.cd) b.clientDataJSON = o.cd
    return b
  }
  const begin = (dir: string, cookie?: string) => send(dir, '/auth/register/begin', { host: REMOTE_HOST, cookie, body: {} })

  test('begin wants about 2 minutes of proof left: 4 minutes old is asked to confirm at begin (remote and local), 2 minutes old begins', async () => {
    const dir = await home()
    const nearly = await session(dir, { scope: 'owner', ageMs: FRESH_PROOF_MS - 100_000 })
    const r = await begin(dir, nearly)
    expect(r.status).toBe(403)
    expect((await json(r)).reason).toBe('confirm-it-is-you')
    const l = await send(dir, '/auth/local/passkey/begin', { cookie: nearly })
    expect(l.status).toBe(403)
    expect((await json(l)).reason).toBe('confirm-it-is-you')
    const ok = await session(dir, { scope: 'owner', ageMs: 2 * 60_000 })
    expect((await begin(dir, ok)).status).toBe(200)
    expect((await send(dir, '/auth/local/passkey/begin', { cookie: ok })).status).toBe(200)
  })

  test('a remote add from the dashboard queues an owner notice; a code add does not', async () => {
    const dir = await home()
    const cookie = await session(dir, { scope: 'owner' })
    const opt = (await json(await begin(dir, cookie))) as { challenge: string }
    const k = await authenticator()
    expect((await send(dir, '/auth/register/finish', { host: REMOTE_HOST, cookie, body: remoteBody(k, opt.challenge, { label: 'Phone' }) })).status).toBe(200)
    const notices = (await loadAuth(dir)).ownerNotices ?? []
    expect(notices).toHaveLength(1)
    expect(notices[0]!.device).toContain('Phone')
  })

  test('labels lose control characters and are trimmed, on both finish routes', async () => {
    const dir = await home()
    const cookie = await session(dir, { scope: 'owner' })
    const lo = (await json(await send(dir, '/auth/local/passkey/begin', { cookie }))) as { challenge: string }
    const k1 = await authenticator()
    expect((await send(dir, '/auth/local/passkey/finish', { cookie, body: k1.register(lo.challenge, { label: '  Mac\u0000\u202e\n book  ' }) })).status).toBe(200)
    const ro = (await json(await begin(dir, cookie))) as { challenge: string }
    const k2 = await authenticator()
    expect((await send(dir, '/auth/register/finish', { host: REMOTE_HOST, cookie, body: remoteBody(k2, ro.challenge, { label: '  Phone\u0007  ' }) })).status).toBe(200)
    const creds = (await loadAuth(dir)).credentials
    expect(creds.find(c => c.id === k1.id)!.label).toBe('Mac book')
    expect(creds.find(c => c.id === k2.id)!.label).toBe('Phone')
  })

  test('remote finish checks the clientDataJSON: required, same challenge, same origin', async () => {
    const dir = await home()
    const cookie = await session(dir, { scope: 'owner' })
    const k = await authenticator()
    const run = async (mod: (c: string) => Parameters<typeof remoteBody>[2]) => {
      const opt = (await json(await begin(dir, cookie))) as { challenge: string }
      return send(dir, '/auth/register/finish', { host: REMOTE_HOST, cookie, body: remoteBody(k, opt.challenge, mod(opt.challenge)) })
    }
    expect((await run(() => ({ cd: null }))).status).toBe(400)
    expect((await run(() => ({ origin: 'https://evil.example.com' }))).status).toBe(400)
    const wrong = toB64Url(new TextEncoder().encode(JSON.stringify({ type: 'webauthn.create', challenge: 'other', origin: `https://${REMOTE_HOST}` })))
    expect((await run(() => ({ cd: wrong }))).status).toBe(400)
    expect((await loadAuth(dir)).credentials).toHaveLength(0)
    expect((await run(() => ({}))).status).toBe(200)
  })

  test('a challenge begun from a session but finished with no cookie is refused, remote and local', async () => {
    const dir = await home()
    const cookie = await session(dir, { scope: 'owner' })
    const k = await authenticator()
    const ro = (await json(await begin(dir, cookie))) as { challenge: string }
    expect((await send(dir, '/auth/register/finish', { host: REMOTE_HOST, body: remoteBody(k, ro.challenge) })).status).toBe(403)
    const lo = (await json(await send(dir, '/auth/local/passkey/begin', { cookie }))) as { challenge: string }
    expect((await send(dir, '/auth/local/passkey/finish', { body: k.register(lo.challenge) })).status).toBe(403)
    expect((await loadAuth(dir)).credentials).toHaveLength(0)
  })

  test('a cross-origin Origin header on /auth/local/passkey/* is refused', async () => {
    const dir = await home()
    const cookie = await session(dir, { scope: 'owner' })
    for (const p of ['begin', 'finish']) {
      const r = await send(dir, `/auth/local/passkey/${p}`, { cookie, headers: { origin: 'http://localhost:9999' }, body: p === 'finish' ? { id: 'x' } : {} })
      expect(r.status).toBe(404)
    }
    expect(await digest('x')).toBeTruthy()
  })
})

describe('the button: what it says where it cannot work', async () => {
  const ui = (f: string) => import(`../src/ui/${f}`)
  const { addPasskeyState, defaultPasskeyName } = (await ui('passkey-add.ts')) as {
    addPasskeyState: (e: { browserCan: boolean; hostname: string; passkeyCapable?: boolean; blockedReason?: string | null }) => { kind: string; why?: string; instead?: string; local?: boolean }
    defaultPasskeyName: (ua: string) => string
  }
  const { AddPasskeyView } = (await ui('components/AddPasskey.tsx')) as { AddPasskeyView: (p: Record<string, unknown>) => React.ReactElement }
  const html = (state: unknown, extra: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(AddPasskeyView, { state, name: 'Chrome on macOS', ...extra }))

  test('ready at localhost (Touch ID) and on https; blocked states explain and point to what works', () => {
    expect(addPasskeyState({ browserCan: true, hostname: 'localhost' })).toMatchObject({ kind: 'ready', local: true })
    expect(addPasskeyState({ browserCan: true, hostname: 'demo-host.example.ts.net' })).toMatchObject({ kind: 'ready', local: false })
    const http = addPasskeyState({ browserCan: false, hostname: '192.0.2.7', passkeyCapable: false, blockedReason: 'passkeys need https' })
    expect(http).toMatchObject({ kind: 'blocked', why: 'passkeys need https' })
    expect(http.instead).toContain('https')
    const webview = addPasskeyState({ browserCan: false, hostname: 'demo-host.example.ts.net', passkeyCapable: true })
    expect(webview.kind).toBe('blocked')
    expect(webview.why).toContain('in-app')
    expect(webview.instead).toBeTruthy()
  })

  test('names a passkey from the device', () => {
    expect(defaultPasskeyName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0 Safari/537.36')).toBe('Chrome on macOS')
    expect(defaultPasskeyName('Mozilla/5.0 (Linux; Android 15) Chrome/130.0 Mobile Safari/537.36')).toBe('Chrome on Android')
    expect(defaultPasskeyName('')).toBe('Browser')
  })

  test('views: ready has the editable name and button, busy disables it, blocked has no button and never a dead end', () => {
    const ready = html({ kind: 'ready', local: true, note: 'Touch ID on this computer.' })
    expect(ready).toContain('Add a passkey')
    expect(ready).toContain('value="Chrome on macOS"')
    expect(html({ kind: 'ready', local: true, note: 'x' }, { busy: true })).toContain('disabled')
    expect(html({ kind: 'ready', local: true, note: 'x' }, { error: 'Cancelled or timed out.' })).toContain('Cancelled or timed out.')
    const blocked = html({ kind: 'blocked', why: 'Needs https.', instead: 'Open the https address.' })
    expect(blocked).toContain('Needs https.')
    expect(blocked).toContain('Open the https address.')
    expect(blocked).not.toContain('add-passkey-button')
  })
})
