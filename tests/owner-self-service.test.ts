// Owner self-service in the dashboard: Sign out everyone, new recovery code, Retry update.
// Each route is the owner's own hand: an Owner session AND a sign-in under 5 minutes old; never
// another computer, a program on this machine, an agent, or a lesser device. The code is shown once.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { accessRoutes } from '../src/commands/access-routes.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { authDir, loadAuth, updateAuth, verifyRecovery } from '../src/lib/access/auth-store.ts'
import { sessionHandle } from '../src/lib/access/device-requests.ts'
import { classifyRoute, scopeAllows } from '../src/lib/access/scope-policy.ts'

const dirs: string[] = []
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })
const NOW = 1_700_000_000_000
const home = async () => { const h = await mkdtemp(join(tmpdir(), 'sya-owner-self-')); dirs.push(h); return h }
const sess = (over: Record<string, unknown> = {}) => ({ createdAt: NOW, expiresAt: NOW + 86_400_000, label: 'demo browser', scope: 'owner', ...over })
const seed = async (h: string) => updateAuth(authDir(h), s => ({ ...s, sessions: { mine: sess(), other1: sess(), other2: sess({ scope: 'chat' }) } as never }))
const owner: RouteCtx = { access: 'full', via: 'session', signIn: true, scope: 'owner', peerIp: '100.64.0.7', proofAt: NOW, sessionKey: 'mine' }
const stale: RouteCtx = { ...owner, proofAt: NOW - 10 * 60_000 }
const logs: string[] = []
const closed: string[] = []
let drained = 0
const call = (h: string, path: string, ctx: RouteCtx, o: { method?: string; ct?: string | null; origin?: string } = {}) => {
  const headers: Record<string, string> = {}
  if (o.ct !== null) headers['content-type'] = o.ct ?? 'application/json'
  if (o.origin) headers.origin = o.origin
  const req = new Request(`http://127.0.0.1:4300${path}`, { method: o.method ?? 'POST', ...((o.method ?? 'POST') === 'POST' ? { body: '{}' } : {}), headers })
  return accessRoutes(req, new URL(req.url), ctx, { seeyouraiHome: h, log: l => logs.push(l), now: () => NOW, terminals: { closeHandle: (x: string) => { closed.push(x); return 1 } }, ownerNotices: { drain: async () => { drained++ } } })
}
const PATHS = ['/api/access/logout-all', '/api/access/recovery-code']
const refusedCtxs: RouteCtx[] = [
  { access: 'host', via: 'host', host: { name: 'demo-linux', aliases: [], chat: true }, signIn: true } as RouteCtx,
  { access: 'full', via: 'loopback', signIn: true },
  { access: 'full', via: 'perimeter', signIn: false },
  { access: 'full', via: 'session', signIn: true, scope: 'full', proofAt: NOW },
  { access: 'full', via: 'session', signIn: true, scope: 'chat', proofAt: NOW },
  { access: 'full', signIn: true } as RouteCtx,
  { ...owner, signIn: false },
]

describe('both routes refuse anyone but a fresh Owner', () => {
  for (const path of PATHS) {
    test(path, async () => {
      const h = await home()
      await seed(h)
      for (const ctx of refusedCtxs) expect((await call(h, path, ctx))!.status).toBe(403)
      const s = (await call(h, path, stale))!
      expect(s.status).toBe(403)
      expect(await s.json()).toMatchObject({ reason: 'confirm-it-is-you' })
      expect((await call(h, path, owner, { method: 'GET' }))!.status).toBe(405)
      expect((await call(h, path, owner, { ct: 'text/plain' }))!.status).toBe(415)
      expect((await call(h, path, owner, { origin: 'https://evil.example' }))!.status).toBe(403)
      const st = await loadAuth(authDir(h))
      expect(Object.keys(st.sessions).sort()).toEqual(['mine', 'other1', 'other2'])
      expect(st.recoveryHash).toBeNull()
    })
    test(`${path} is Owner-only in the scope policy`, () => {
      expect(classifyRoute('POST', path)).toBe('owner')
      for (const sc of ['full', 'no-terminal', 'chat'] as const) expect(scopeAllows(sc, 'POST', path)).toBe(false)
      expect(scopeAllows('owner', 'POST', path)).toBe(true)
    })
  }
})

describe('Sign out everyone', () => {
  test('ends every other session and keeps the caller signed in', async () => {
    const h = await home()
    await seed(h)
    const r = (await call(h, '/api/access/logout-all', owner))!
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, revoked: 2, keptThisBrowser: true })
    const st = await loadAuth(authDir(h))
    expect(Object.keys(st.sessions)).toEqual(['mine'])
    expect(st.logoutAllAt).toBe(NOW)
    // The signed-out browsers' open terminals and chats are closed at once; the caller's is not.
    expect(closed).toHaveLength(2)
    expect(closed).not.toContain(sessionHandle('mine', sess() as never))
  })
})

describe('Recovery code', () => {
  test('is made once, works, replaces the old one, and is never logged', async () => {
    const h = await home()
    logs.length = 0
    const a = (await (await call(h, '/api/access/recovery-code', owner))!.json()) as { ok: true; codes: string[] }
    expect(a.codes).toHaveLength(1)
    let st = await loadAuth(authDir(h))
    expect(await verifyRecovery(st, a.codes[0]!)).toBe(true)
    expect(JSON.stringify(st)).not.toContain(a.codes[0]!)
    const b = (await (await call(h, '/api/access/recovery-code', owner))!.json()) as { codes: string[] }
    st = await loadAuth(authDir(h))
    expect(await verifyRecovery(st, a.codes[0]!)).toBe(false)
    expect(await verifyRecovery(st, b.codes[0]!)).toBe(true)
    const normal = (c: string) => c.replace(/-/g, '')
    for (const l of logs) { expect(l).not.toContain(a.codes[0]!); expect(l).not.toContain(normal(b.codes[0]!)) }
  })
  test('tells the other Owner devices, not the maker, and drains the notice', async () => {
    const h = await home()
    await seed(h)
    drained = 0
    await call(h, '/api/access/recovery-code', owner)
    const st = await loadAuth(authDir(h))
    expect(st.ownerNotices).toHaveLength(1)
    expect(st.ownerNotices![0]).toMatchObject({ handle: sessionHandle('mine', sess() as never), at: NOW })
    expect(JSON.stringify(st.ownerNotices)).not.toMatch(/[A-Z0-9]{5}-[A-Z0-9]{5}/)
    expect(drained).toBe(1)
  })
  test('the summary never carries the code', async () => {
    const h = await home()
    const req = new Request('http://127.0.0.1:4300/api/access')
    const body = JSON.stringify(await (await accessRoutes(req, new URL(req.url), owner, { seeyouraiHome: h, log: () => {} }))!.json())
    expect(body).not.toMatch(/[A-Z0-9]{5}-[A-Z0-9]{5}-/)
  })
})
