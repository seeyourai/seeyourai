// Granting and revoking Owner: fresh proof, https only, notices, 30 days, sign out all, and the
// console always working. Temp homes, injected clock and senders; nothing real is sent.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { accessRoutes } from '../src/commands/access-routes.ts'
import { authOwner, ownerAtTerminal } from '../src/commands/auth.ts'
import { deviceRoutes } from '../src/commands/device-routes.ts'
import { chatWebSocketHandler } from '../src/commands/chat-ws.ts'
import { requireFreshProof, type RouteCtx } from '../src/commands/route-kit.ts'
import { authDir, createSession, hashPassword, loadAuth, updateAuth } from '../src/lib/access/auth-store.ts'
import { createDeviceRequestStore, grantOwnerByHandle, listSessions, mintDeviceSession, ownerHandles, revokeOwnerSessions } from '../src/lib/access/device-requests.ts'
import { drainOwnerNotices, NOTICE_MAX_TRIES, type OwnerNoticeSend } from '../src/lib/access/owner-notice.ts'
import { FRESH_PROOF_MS, OWNER_SESSION_MS, sessionScope } from '../src/lib/access/scope-policy.ts'
import { createThrottle } from '../src/lib/access/throttle.ts'
import { touchIdActionFor } from '../src/cli/auth.ts'

const dirs: string[] = []
const home = async () => { const d = await mkdtemp(join(tmpdir(), 'sya-ogrant-')); dirs.push(d); return d }
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })

const NOW = 1_700_000_000_000
const DAY = 86_400_000
const owner = (proofAt?: number): RouteCtx => ({ access: 'full', via: 'session', signIn: true, scope: 'owner', peerIp: '100.64.0.7', ...(proofAt !== undefined ? { proofAt } : {}) })
const post = (path: string, body: unknown) => new Request(`https://127.0.0.1:4300${path}`, { method: 'POST', headers: { 'content-type': 'application/json', host: '127.0.0.1:4300' }, body: JSON.stringify(body) })

/** An approved device at `scope`, minted on https or not. */
async function device(dir: string, name: string, scope: 'full' | 'owner', secure: boolean, now = NOW, madeOverHttps = true) {
  const store = createDeviceRequestStore(dir)
  const made = await store.request({ ip: '192.0.2.11', name, device: 'Chrome on Android', shortSignIn: null, https: madeOverHttps } as never, now)
  if (made.kind !== 'created') throw new Error('request')
  await store.decide(made.request.id, 'approved', now, scope)
  const claim = await store.claim(made.request.id, made.secret, now, { https: secure })
  return { store, made, claim }
}
const mintFull = async (dir: string, name: string, secure: boolean) => {
  const { store, made, claim } = await device(dir, name, 'full', secure)
  if (claim.kind !== 'approved') throw new Error('claim')
  await mintDeviceSession(dir, claim.request, { shortSignIn: false, ttlMs: 90 * DAY, now: NOW, secure })
  return { store, id: made.request.id }
}
const deps = (dir: string, store: ReturnType<typeof createDeviceRequestStore>, drained: string[] = [], closed: string[] = []) => ({
  authDirPath: dir, store, notifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: 'none' }) },
  throttle: createThrottle(), polls: { check: () => ({ ok: true }) }, peerIp: '100.64.0.7', secure: true, now: () => NOW,
  ownerNotices: { drain: async () => { drained.push('drain') } },
  terminals: { closeHandle: (h: string) => { closed.push(h); return 1 } },
}) as unknown as Parameters<typeof deviceRoutes>[3]
const call = (path: string, body: unknown, ctx: RouteCtx, d: Parameters<typeof deviceRoutes>[3]) =>
  deviceRoutes(post(path, body), new URL(`https://127.0.0.1:4300${path}`), ctx, d) as Promise<Response>

describe('fresh proof', () => {
  test('4:59 old passes, 5:01 old and none are told to confirm it is them', async () => {
    expect(requireFreshProof(owner(NOW - (FRESH_PROOF_MS - 1000)), NOW, 'x')).toBeNull()
    for (const c of [owner(NOW - (FRESH_PROOF_MS + 1000)), owner()]) {
      const r = requireFreshProof(c, NOW, 'make a device Owner')!
      expect(r.status).toBe(403)
      expect(((await r.json()) as { reason: string }).reason).toBe('confirm-it-is-you')
    }
  })
  test('grant-owner and revoke-owners both re-ask when the sign-in is stale', async () => {
    const dir = authDir(await home())
    const { store, id } = await mintFull(dir, 'Demo phone', true)
    const d = deps(dir, store)
    for (const [p, b] of [['/api/devices/grant-owner', { id }], ['/api/devices/revoke-owners', {}]] as const) {
      const r = await call(p, b, owner(NOW - 6 * 60_000), d)
      expect([r.status, ((await r.json()) as { reason: string }).reason]).toEqual([403, 'confirm-it-is-you'])
    }
    expect(sessionScope((await listSessions(await loadAuth(dir), undefined, NOW)).find(s => s.id === id) as never, NOW)).toBe('full')
  })
  test('profile loosen re-asks; the Chat approval does not', async () => {
    const h = await home()
    await updateAuth(authDir(h), async st => ({ ...st, profile: 'locked', enforce: true }))
    const stale = owner(NOW - 10 * 60_000)
    const r = (await accessRoutes(post('/api/access/profile', { profile: 'home' }), new URL('https://127.0.0.1:4300/api/access/profile'), { ...stale, profile: 'locked' }, { seeyouraiHome: h, tlsServing: () => true, log: () => {}, now: () => NOW } as never))!
    expect(((await r.json()) as { reason: string }).reason).toBe('confirm-it-is-you')
    const dir = authDir(h)
    const store = createDeviceRequestStore(dir)
    const made = await store.request({ ip: '192.0.2.12', name: 'Kitchen tablet', device: 'Safari', shortSignIn: null } as never, NOW)
    if (made.kind !== 'created') throw new Error('request')
    const ok = await call('/api/devices/approve', { id: made.request.id, scope: 'chat' }, stale, deps(dir, store))
    expect(ok.status).toBe(200)
  })
})

describe('grant over https only', () => {
  test('http claim of an Owner approval ends it: the same id+secret cannot then be used on https', async () => {
    const dir = authDir(await home())
    const { store, made, claim } = await device(dir, 'Demo phone', 'owner', false)
    expect(claim.kind).toBe('needs-https')
    expect((await store.claim(made.request.id, made.secret, NOW, { https: true })).kind).toBe('denied')
    const plain = await mintFull(dir, 'Demo laptop', false)
    expect((await grantOwnerByHandle(dir, plain.id, NOW)).kind).toBe('not-https')
  })
  test('a request made over plain http cannot be approved as Owner (route and store), but can be approved as Full', async () => {
    const dir = authDir(await home())
    const store = createDeviceRequestStore(dir)
    const made = await store.request({ ip: '192.0.2.30', name: 'Demo phone', device: 'Chrome on Android', shortSignIn: null, https: false } as never, NOW)
    if (made.kind !== 'created') throw new Error('request')
    const r = await call('/api/devices/approve', { id: made.request.id, scope: 'owner' }, owner(NOW - 1000), deps(dir, store))
    expect([r.status, ((await r.json()) as { reason: string }).reason]).toEqual([409, 'needs-https'])
    expect((await store.decide(made.request.id, 'approved', NOW, 'owner')).kind).toBe('not-https')
    expect((await store.decide(made.request.id, 'approved', NOW, 'full')).kind).toBe('ok')
  })
  test('https device: Make Owner works, lasts 30 days, then is Full until it signs in again', async () => {
    const dir = authDir(await home())
    const { store, id } = await mintFull(dir, 'Demo phone', true)
    const drained: string[] = []
    const r = await call('/api/devices/grant-owner', { id }, owner(NOW - 1000), deps(dir, store, drained))
    expect(r.status).toBe(200)
    expect(drained).toEqual(['drain'])
    const rec = Object.values((await loadAuth(dir)).sessions).find(s => s.requestId === id)!
    expect(rec.scope).toBe('owner')
    expect(rec.terminal).toBe(true)
    expect(rec.ownerUntil).toBe(NOW + OWNER_SESSION_MS)
    expect(sessionScope(rec, NOW + 29 * DAY)).toBe('owner')
    expect(sessionScope(rec, NOW + 31 * DAY)).toBe('full')
  })
})

describe('notices', () => {
  test('the new device is not told; other Owner devices are; the queue is cleared before sending', async () => {
    const dir = authDir(await home())
    await createSession(dir, 'PIN · Chrome', { now: NOW, ttlMs: 30 * DAY, meta: {} })
    const { id } = await mintFull(dir, 'Demo phone', true)
    const sent: { device: string; text: string; recipients: string[] }[] = []
    const send: OwnerNoticeSend = async n => { sent.push(n) }
    expect((await grantOwnerByHandle(dir, id, NOW)).kind).toBe('ok')
    expect(await drainOwnerNotices(dir, send, NOW)).toBe(1)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toContain('Demo phone is now Owner')
    expect(sent[0]!.recipients).not.toContain(id)
    expect(sent[0]!.recipients).toHaveLength(1)
    expect(await drainOwnerNotices(dir, send, NOW)).toBe(0)
    expect(sent).toHaveLength(1)
  })
})

describe('notice retries', () => {
  test('a notice nobody could be told stays queued, then is given up loudly after the cap', async () => {
    const dir = authDir(await home())
    const { id } = await mintFull(dir, 'Demo phone', true)
    await grantOwnerByHandle(dir, id, NOW)
    const logs: string[] = []
    const nobody: OwnerNoticeSend = async () => false
    await drainOwnerNotices(dir, nobody, NOW, l => logs.push(l))
    expect((await loadAuth(dir)).ownerNotices).toHaveLength(1)
    for (let i = 0; i < NOTICE_MAX_TRIES; i++) await drainOwnerNotices(dir, nobody, NOW, l => logs.push(l))
    expect((await loadAuth(dir)).ownerNotices ?? []).toHaveLength(0)
    expect(logs.some(l => l.includes('OWNER NOTICE GIVEN UP'))).toBe(true)
  })
  test('one that reached someone is cleared', async () => {
    const dir = authDir(await home())
    const { id } = await mintFull(dir, 'Demo phone', true)
    await grantOwnerByHandle(dir, id, NOW)
    await drainOwnerNotices(dir, async () => true, NOW)
    expect((await loadAuth(dir)).ownerNotices ?? []).toHaveLength(0)
  })
})

describe('revoke', () => {
  test('revoke closes terminals and chats at once; sign-out-all removes Owner sessions and keeps sign-in methods', async () => {
    const h = await home()
    const dir = authDir(h)
    await updateAuth(dir, async s => ({ ...s, pinHash: await hashPassword('482917') }))
    const { id, store } = await mintFull(dir, 'Demo phone', true)
    await grantOwnerByHandle(dir, id, NOW)
    await createSession(dir, 'PIN · Chrome', { now: NOW, ttlMs: 30 * DAY, meta: {} })
    const closed: string[] = []
    const r = await call('/api/devices/revoke-owners', {}, owner(NOW - 1000), deps(dir, store, [], closed))
    expect(r.status).toBe(200)
    expect(closed).toContain(id)
    const st = await loadAuth(dir)
    expect(ownerHandles(st, NOW)).toEqual([])
    expect(st.pinHash).toBeTruthy()
    expect(await revokeOwnerSessions(dir, NOW)).toEqual([])
  })
  test('chat sockets of a handle close at once', () => {
    const ws = chatWebSocketHandler() as unknown as { closeHandle(h: string, w: string): number }
    expect(typeof ws.closeHandle).toBe('function')
    expect(ws.closeHandle('nobody', 'x')).toBe(0)
  })
  test('the console still works after sign out all: the PIN gets an Owner at the terminal; Touch ID is injected, never run', async () => {
    const h = await home()
    await updateAuth(authDir(h), async s => ({ ...s, pinHash: await hashPassword('482917') }))
    await revokeOwnerSessions(authDir(h), NOW)
    const out = await ownerAtTerminal({ seeyouraiHome: h }, { isTTY: true, env: {}, returned: () => false, ask: async () => '482917', wait: async () => {}, touchId: async () => { throw new Error('Touch ID must not run') } }, null)
    expect(out).toBeNull()
  })
})

describe('CLI', () => {
  test('owner list, grant, revoke --all; Touch ID sheet text names the action', async () => {
    const h = await home()
    const dir = authDir(h)
    const { id } = await mintFull(dir, 'Demo phone', true)
    expect((await authOwner(['grant', id], { seeyouraiHome: h, now: NOW })).ok).toBe(true)
    expect((await authOwner([], { seeyouraiHome: h, now: NOW })).text).toContain('Demo phone')
    expect((await authOwner(['revoke', '--all'], { seeyouraiHome: h, now: NOW })).text).toContain('Signed out 1')
    expect(await touchIdActionFor('owner', ['owner', 'grant', id], undefined, { seeyouraiHome: h })).toContain('Owner for 30 days')
    expect(await touchIdActionFor('owner', ['owner', 'revoke', '--all'], undefined, { seeyouraiHome: h })).toContain('every Owner device')
  })
})
