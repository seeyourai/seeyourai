// The dashboard's Add / Remove computer (POST /api/access/hosts, DELETE /api/access/hosts/<name>):
// the owner's own hand only (an Owner session with a sign-in under 5 minutes old), never another
// computer, this machine itself, mail, a bot or a tool.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { needs } from './helpers/capabilities.ts'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { accessRoutes } from '../src/commands/access-routes.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { authDir, loadAuth, updateAuth } from '../src/lib/access/auth-store.ts'
import { withDaemon, post } from './fixtures/live-daemon.ts'
import type { Tailnet, TailnetNode } from '../src/lib/access/host-credential.ts'

const dirs: string[] = []
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })
const NOW = 1_700_000_000_000
const node = (name: string, over: Partial<TailnetNode> = {}): TailnetNode => ({ nodeId: `n-${name}`, userId: 'u1', tagged: false, name, hostname: name, ips: [], ...over })
const tailnet: Tailnet = {
  whois: async () => null,
  status: async () => ({ self: node('demo-mac'), peers: [node('demo-linux'), node('demo-host'), node('demo-server', { tagged: true }), node('demo-other', { userId: 'u2' })] }),
}
const home = async () => { const h = await mkdtemp(join(tmpdir(), 'sya-hosts-')); dirs.push(h); return h }
const owner: RouteCtx = { access: 'full', via: 'session', signIn: true, scope: 'owner', peerIp: '100.64.0.7', proofAt: NOW }
const stale: RouteCtx = { ...owner, proofAt: NOW - 10 * 60_000 }
const call = (h: string, method: string, path: string, ctx: RouteCtx, body?: unknown) => {
  const req = new Request(`http://127.0.0.1:4300${path}`, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}), headers: { 'content-type': 'application/json' } })
  return accessRoutes(req, new URL(req.url), ctx, { seeyouraiHome: h, log: () => {}, now: () => NOW, tailnet })
}
const listed = async (h: string) => (await loadAuth(authDir(h))).hosts.map(x => x.name)

describe('Add computer', () => {
  test('an owner with fresh proof adds one by name; chat is off unless asked', async () => {
    const h = await home()
    const r = (await call(h, 'POST', '/api/access/hosts', owner, { name: 'demo-linux' }))!
    expect(r.status).toBe(200)
    expect(await r.json()).toMatchObject({ ok: true, host: { name: 'demo-linux', chat: false } })
    expect((await loadAuth(authDir(h))).hosts[0]).toMatchObject({ name: 'demo-linux', nodeId: 'n-demo-linux', addedAt: NOW })
    const c = (await call(h, 'POST', '/api/access/hosts', owner, { name: 'demo-host', chat: true }))!
    expect(c.status).toBe(200)
    expect((await loadAuth(authDir(h))).hosts.find(x => x.name === 'demo-host')?.chat).toBe(true)
  })
  test('a stale sign-in is asked to confirm, and nothing is written', async () => {
    const h = await home()
    const r = (await call(h, 'POST', '/api/access/hosts', stale, { name: 'demo-linux' }))!
    expect(r.status).toBe(403)
    expect(await r.json()).toMatchObject({ reason: 'confirm-it-is-you' })
    expect(await listed(h)).toEqual([])
  })
  test('another computer, a program on this machine, the bare network, a lesser device are all refused', async () => {
    const h = await home()
    const ctxs: RouteCtx[] = [
      { access: 'host', via: 'host', host: { name: 'demo-linux', aliases: [], chat: true }, signIn: true } as RouteCtx,
      { access: 'full', via: 'loopback', signIn: true },
      { access: 'full', via: 'perimeter', signIn: false },
      { access: 'full', via: 'login', signIn: true },
      { access: 'full', via: 'session', signIn: true, scope: 'full', proofAt: NOW },
      { access: 'full', via: 'session', signIn: true, scope: 'chat', proofAt: NOW },
      { access: 'full', signIn: true } as RouteCtx,
      { ...owner, signIn: false },
      { ...owner, local: true, proofAt: NOW - 10 * 60_000 },
    ]
    for (const ctx of ctxs) {
      for (const [m, p, b] of [['POST', '/api/access/hosts', { name: 'demo-linux' }], ['DELETE', '/api/access/hosts/demo-linux', undefined], ['GET', '/api/access/hosts/candidates', undefined]] as const) {
        const r = (await call(h, m, p, ctx, b))!
        expect(r.status).toBe(403)
      }
    }
    expect(await listed(h)).toEqual([])
  })
  test('an unknown, tagged, someone else\'s or off-tailnet name gets a clear error', async () => {
    const h = await home()
    for (const [name, text] of [['nope', "no single machine named 'nope'"], ['demo-server', 'tagged in Tailscale'], ['demo-other', 'belongs to someone else'], ['', 'send the computer name']] as const) {
      const r = (await call(h, 'POST', '/api/access/hosts', owner, { name }))!
      expect(r.status).toBe(400)
      expect(((await r.json()) as { error: string }).error).toContain(text)
    }
    expect(await listed(h)).toEqual([])
  })
})

describe('Remove computer', () => {
  const seed = async () => { const h = await home(); await call(h, 'POST', '/api/access/hosts', owner, { name: 'demo-linux' }); return h }
  test('an owner with fresh proof removes it; an unknown name is 404', async () => {
    const h = await seed()
    expect((await call(h, 'DELETE', '/api/access/hosts/demo-linux', owner))!.status).toBe(200)
    expect(await listed(h)).toEqual([])
    expect((await call(h, 'DELETE', '/api/access/hosts/demo-linux', owner))!.status).toBe(404)
  })
  test('a stale sign-in is refused and the host stays', async () => {
    const h = await seed()
    const r = (await call(h, 'DELETE', '/api/access/hosts/demo-linux', stale))!
    expect(r.status).toBe(403)
    expect(await r.json()).toMatchObject({ reason: 'confirm-it-is-you' })
    expect(await listed(h)).toEqual(['demo-linux'])
  })
  test('a listed host cannot remove itself or add another', async () => {
    const h = await seed()
    const host = { access: 'host', via: 'host', host: { name: 'demo-linux', aliases: [], chat: true }, signIn: true } as RouteCtx
    expect((await call(h, 'DELETE', '/api/access/hosts/demo-linux', host))!.status).toBe(403)
    expect((await call(h, 'POST', '/api/access/hosts', host, { name: 'demo-host' }))!.status).toBe(403)
    expect(await listed(h)).toEqual(['demo-linux'])
  })
})

describe('suggestions', () => {
  test('the owner\'s own untagged computers not listed yet', async () => {
    const h = await home()
    await updateAuth(authDir(h), s => ({ ...s, hosts: [{ name: 'demo-linux', nodeId: 'n-demo-linux', addedAt: NOW }] }))
    const r = (await call(h, 'GET', '/api/access/hosts/candidates', owner))!
    expect(await r.json()).toEqual({ hosts: ['demo-host'] })
  })
})

needs('listen').describe('through the real gate', () => {
  test('a program on this machine with no sign-in cookie is refused, with sign-in off or required', async () => {
    for (const mode of [undefined, 'on'] as const) {
      await withDaemon({ ...(mode ? { mode } : {}) }, async h => {
        const origin = { origin: h.http }
        expect((await post(`${h.http}/api/access/hosts`, { name: 'demo-linux' }, origin)).status).toBe(403)
        expect((await fetch(`${h.http}/api/access/hosts/demo-linux`, { method: 'DELETE', headers: origin })).status).toBe(403)
        expect((await fetch(`${h.http}/api/access/hosts/candidates`, { headers: origin })).status).toBe(403)
        expect((await loadAuth(authDir(h.home))).hosts).toEqual([])
      })
    }
  }, 30_000)
})
