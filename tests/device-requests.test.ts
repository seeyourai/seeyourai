// A device approved FOR A PERSON (docs/design/agent-scoped-access.md, steps 2-3): the request store, the session it mints,
// what refuses to change it, and the gate that derives the member level from the person on every request. In process: no daemon.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp'
import { deviceRoutes } from '../src/commands/device-routes.ts'
import { isFullSession, isOwnerSession, type RouteCtx } from '../src/commands/route-kit.ts'
import { authDir, loadAuth, saveAuth, sessionRecord, updateAuth } from '../src/lib/access/auth-store.ts'
import { createDeviceRequestStore, grantOwnerByHandle, listSessions, mintPersonSession, personDeviceOfHandle, setScopeByHandle, type PublicDeviceRequest } from '../src/lib/access/device-requests.ts'
import { createGate, type Admitted } from '../src/lib/access/gate.ts'
import { addPerson, removePerson, updatePerson } from '../src/lib/access/people.ts'
import { createThrottle } from '../src/lib/access/throttle.ts'
import type { BotNames } from '../src/lib/bot/bot-resolve.ts'

const homes: string[] = []
afterEach(async () => { for (const h of homes.splice(0)) await import('node:fs/promises').then(f => f.rm(h, { recursive: true, force: true })) })

const NOW = Date.now()
const DAY = 86_400_000
const id32 = (c: string) => `agent_${c.repeat(32)}`
const BOTS: BotNames[] = [
  { name: 'helperbot', id: id32('a'), username: 'helperbot' },
  { name: 'gardenbot', id: id32('b'), username: 'gardenbot' },
]

async function rig(o: { signIn?: boolean } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'syai-devreq-'))
  homes.push(home)
  const dir = authDir(home)
  await mkdir(join(home, 'bots'), { recursive: true })
  for (const b of BOTS) await writeFile(join(home, 'bots', `${b.name}.env`), `BOT_ID=${b.id}\n`)
  await saveAuth(dir, { ...(await loadAuth(dir)), enforce: o.signIn !== false, pinHash: 'x' })
  const alex = await addPerson(dir, { name: 'Alex', agents: ['helperbot'] }, BOTS, NOW)
  if (!alex.ok) throw new Error('person')
  return { home, dir, alex: alex.person }
}

/** A request from demo-phone, asked for and (optionally) approved for a person. */
async function ask(dir: string, personId?: string, now = NOW) {
  const store = createDeviceRequestStore(dir)
  const made = await store.request({ ip: '192.0.2.11', name: 'demo-phone', device: 'Chrome on Android', shortSignIn: null, https: true }, now)
  if (made.kind !== 'created') throw new Error('request')
  if (personId) {
    const d = await store.decide(made.request.id, 'approved-member', now, undefined, undefined, { personId })
    if (d.kind !== 'ok') throw new Error('decide ' + d.kind)
  }
  return { store, made }
}

describe('the request store', () => {
  test('approving for a person stores the person and no level; the claim hands both to the minting', async () => {
    const { dir, alex } = await rig()
    const { store, made } = await ask(dir, alex.id)
    expect((await store.list(NOW)).find(r => r.id === made.request.id)).toMatchObject({ status: 'approved-member', personId: alex.id })
    expect((await store.list(NOW))[0]!.scope).toBeUndefined()
    const c = await store.claim(made.request.id, made.secret, NOW)
    expect(c.kind).toBe('approved')
    if (c.kind === 'approved') expect(c.request.personId).toBe(alex.id)
    expect((await store.claim(made.request.id, made.secret, NOW)).kind).toBe('claimed') // once
  })
  test('a person id that is not one is refused, and the request stays pending', async () => {
    const { dir } = await rig()
    const { store, made } = await ask(dir)
    expect((await store.decide(made.request.id, 'approved-member', NOW, undefined, undefined, { personId: 'main' })).kind).toBe('not-found')
    expect((await store.decide(made.request.id, 'approved-member', NOW)).kind).toBe('not-found')
    expect((await store.list(NOW))[0]!.status).toBe('pending')
  })
  test('it can be taken back until collected, and lapses like any approval', async () => {
    const { dir, alex } = await rig()
    const { store, made } = await ask(dir, alex.id)
    expect((await store.decide(made.request.id, 'denied', NOW)).kind).toBe('ok')
    expect((await store.claim(made.request.id, made.secret, NOW)).kind).toBe('denied')
    expect((await store.list(NOW))[0]!.personId).toBeUndefined()
    const again = await ask(dir, alex.id, NOW + 3600_000 * 2)
    expect((await again.store.claim(again.made.request.id, again.made.secret, NOW + 3600_000 * 2 + 16 * 60_000)).kind).toBe('expired')
  })
  test('a request keeps heldPerson only when it is a person id', async () => {
    const { dir, alex } = await rig()
    const store = createDeviceRequestStore(dir)
    const made = await store.request({ ip: '192.0.2.12', name: 'x', device: 'Chrome on Android', shortSignIn: null, heldPerson: alex.id }, NOW)
    expect(made.kind === 'created' && made.request.heldPerson).toBe(alex.id)
    const bad = await store.request({ ip: '192.0.2.13', name: 'x', device: 'Chrome on Android', shortSignIn: null, heldPerson: 'dev_x' }, NOW)
    expect(bad.kind === 'created' && bad.request.heldPerson).toBeUndefined()
  })
})

describe('mintPersonSession', () => {
  async function claimed(dir: string, personId: string): Promise<PublicDeviceRequest> {
    const { store, made } = await ask(dir, personId)
    const c = await store.claim(made.request.id, made.secret, NOW)
    if (c.kind !== 'approved') throw new Error('claim')
    return c.request
  }
  const mint = (dir: string, r: PublicDeviceRequest) => mintPersonSession(dir, r, { shortSignIn: false, ttlMs: 90 * DAY, now: NOW, secure: true })

  test('mints into personSessions, with a device record that names the person; `sessions` is untouched', async () => {
    const { dir, alex } = await rig()
    const r = await claimed(dir, alex.id)
    const m = await mint(dir, r)
    expect(m).not.toBeNull()
    const s = await loadAuth(dir)
    expect(Object.keys(s.sessions)).toEqual([])
    expect(Object.values(s.personSessions ?? {})).toHaveLength(1)
    const rec = Object.values(s.personSessions!)[0]!
    expect(rec).toMatchObject({ personId: alex.id, requestId: r.id, method: 'approved device', expiresAt: NOW + 90 * DAY })
    expect(s.devices[rec.deviceId]).toMatchObject({ personId: alex.id, name: 'demo-phone' })
    expect(await sessionRecord(s, m!.token, NOW)).toMatchObject({ person: true, personId: alex.id, scope: 'member' })
    expect(listSessions(s, undefined, NOW)[0]).toMatchObject({ scope: 'member', personId: alex.id, id: r.id })
  })
  test('refused (nothing made) when the person was removed, is no longer a member, has no agents, or sign-in was turned off', async () => {
    const cases: [string, (dir: string, id: string) => Promise<unknown>][] = [
      ['removed', (dir, id) => removePerson(dir, id)],
      ['not a member', (dir, id) => updateAuth(dir, s => ({ ...s, people: { ...s.people, [id]: { ...s.people![id]!, role: 'owner' as const } } }))],
      ['no agents', (dir, id) => updatePerson(dir, id, { agents: [] }, BOTS)],
      ['sign-in off', dir => updateAuth(dir, s => ({ ...s, enforce: false }))],
      ['everyone signed out after the approval', dir => updateAuth(dir, s => ({ ...s, logoutAllAt: NOW + 1000 }))],
    ]
    for (const [why, change] of cases) {
      const { dir, alex } = await rig()
      const r = await claimed(dir, alex.id)
      await change(dir, alex.id)
      expect([why, await mint(dir, r)]).toEqual([why, null])
      const s = await loadAuth(dir)
      expect([why, Object.keys(s.personSessions ?? {}).length, Object.keys(s.devices).length]).toEqual([why, 0, 0])
    }
  })
  test('a request with no person id mints nothing', async () => {
    const { dir } = await rig()
    const { store, made } = await ask(dir)
    await store.decide(made.request.id, 'approved', NOW)
    const c = await store.claim(made.request.id, made.secret, NOW)
    if (c.kind !== 'approved') throw new Error()
    expect(await mint(dir, c.request)).toBeNull()
  })
})

describe('a person\'s device never changes level in place', () => {
  async function signedIn(dir: string, personId: string) {
    const { store, made } = await ask(dir, personId)
    const c = await store.claim(made.request.id, made.secret, NOW)
    if (c.kind !== 'approved') throw new Error()
    await mintPersonSession(dir, c.request, { shortSignIn: false, ttlMs: 90 * DAY, now: NOW, secure: true })
    return made.request.id
  }
  test('setScopeByHandle and grantOwnerByHandle refuse it, and nothing is written', async () => {
    const { dir, alex } = await rig()
    const handle = await signedIn(dir, alex.id)
    const before = JSON.stringify(await loadAuth(dir))
    expect(personDeviceOfHandle(await loadAuth(dir), handle, NOW)).toEqual({ personId: alex.id, name: 'Alex' })
    for (const scope of ['full', 'no-terminal', 'chat'] as const) expect(await setScopeByHandle(dir, handle, scope, NOW)).toBe(0)
    expect(await grantOwnerByHandle(dir, handle, NOW)).toEqual({ kind: 'person-device', person: 'Alex' })
    expect(JSON.stringify(await loadAuth(dir))).toBe(before)
  })
  test('the routes say why', async () => {
    const { dir, alex } = await rig()
    const handle = await signedIn(dir, alex.id)
    const d = { authDirPath: dir, store: createDeviceRequestStore(dir), notifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: 'none' }) }, throttle: createThrottle(), polls: { check: () => ({ ok: true }) }, peerIp: '100.64.0.7', secure: true, now: () => NOW, ownerNotices: { drain: async () => {} } } as unknown as Parameters<typeof deviceRoutes>[3]
    const owner: RouteCtx = { access: 'full', via: 'session', signIn: true, scope: 'owner', peerIp: '100.64.0.7', proofAt: NOW }
    const post = (path: string, body: unknown) => deviceRoutes(new Request(`https://127.0.0.1:4300${path}`, { method: 'POST', headers: { 'content-type': 'application/json', host: '127.0.0.1:4300' }, body: JSON.stringify(body) }), new URL(`https://127.0.0.1:4300${path}`), owner, d)
    const scope = await post('/api/devices/scope', { id: handle, scope: 'full' })
    expect(scope?.status).toBe(400)
    expect(((await scope!.json()) as { error: string }).error).toContain('belongs to Alex')
    const grant = await post('/api/devices/grant-owner', { id: handle })
    expect(grant?.status).toBe(400)
    expect(((await grant!.json()) as { reason: string }).reason).toBe('person-device')
  })
  test('collecting the approval over /api/devices/status sets the cookie, or says denied when the person is gone', async () => {
    const { dir, alex } = await rig()
    const mk = async () => {
      const { store, made } = await ask(dir, alex.id)
      const d = { authDirPath: dir, store, notifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: 'none' }) }, throttle: createThrottle(), polls: { check: () => ({ ok: true }) }, peerIp: '192.0.2.11', secure: true, now: () => NOW } as unknown as Parameters<typeof deviceRoutes>[3]
      return deviceRoutes(new Request('https://h/api/devices/status', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: made.request.id, secret: made.secret }) }), new URL('https://h/api/devices/status'), {}, d)
    }
    const ok = await mk()
    expect(((await ok!.json()) as { status: string }).status).toBe('approved')
    expect(ok!.headers.get('set-cookie')).toContain('sya_session=')
    expect(Object.keys((await loadAuth(dir)).personSessions ?? {})).toHaveLength(1)
    expect(Object.keys((await loadAuth(dir)).sessions)).toHaveLength(0)
    await removePerson(dir, alex.id)
    const gone = await mk()
    expect(((await gone!.json()) as { status: string }).status).toBe('denied')
    expect(gone!.headers.get('set-cookie')).toBeNull()
  })
})

// A copy of what an older daemon accepts as a request status (lib/access/device-requests sanitizeFile, before people).
describe('rollback: an older daemon reads the request file', () => {
  test("a request in 'approved-member' is dropped by the older parser, so the device asks again and never collects a default session", async () => {
    const { dir, alex } = await rig()
    const { made } = await ask(dir, alex.id)
    const file = JSON.parse(await readFile(join(dir, 'device-requests.json'), 'utf8')) as { requests: { id: string; status: string }[] }
    expect(file.requests.find(r => r.id === made.request.id)?.status).toBe('approved-member')
    const OLD_STATUSES = ['pending', 'approved', 'denied', 'expired', 'claimed']
    expect(file.requests.filter(r => OLD_STATUSES.includes(r.status))).toEqual([])
  })
})

describe('the gate derives the member level from the person, on every request', () => {
  async function gateRig(o: { signIn?: boolean } = {}) {
    const r = await rig(o)
    const clock = { t: NOW }
    const gate = createGate({
      authDirPath: r.dir, botsHome: r.home,
      peerAccess: { trustLoopback: true, extraCidrs: '192.0.2.0/24' }, loginOnly: { cidrs: [] },
      verifyHost: async () => ({ kind: 'unknown' }), tokenOf: req => /sya_session=([^;]+)/.exec(req.headers.get('cookie') ?? '')?.[1],
      logRefusal: () => {}, log: () => {}, now: () => clock.t,
    })
    const { store, made } = await ask(r.dir, r.alex.id)
    const c = await store.claim(made.request.id, made.secret, NOW)
    if (c.kind !== 'approved') throw new Error()
    const m = (await mintPersonSession(r.dir, c.request, { shortSignIn: false, ttlMs: 90 * DAY, now: NOW, secure: true }))!
    const call = async (path: string, init: RequestInit = {}, peer = '192.0.2.7') => {
      const req = new Request(`http://demo-host:4300${path}`, { ...init, headers: { cookie: `sya_session=${m.token}`, host: 'demo-host:4300', ...(init.headers as object) } })
      const g = await gate(req, new URL(req.url), peer)
      return 'response' in g ? { status: g.response.status, to: g.response.headers.get('location'), body: await g.response.clone().json().catch(() => null) as { reason?: string } | null } : { admitted: g as Admitted }
    }
    return { ...r, clock, call, token: m.token }
  }
  const nav = { 'sec-fetch-mode': 'navigate', accept: 'text/html' }

  test('admitted as a member, with the person and their agents; sign-in routes and the messenger pages pass', async () => {
    const g = await gateRig()
    const r = await g.call('/api/chat/helperbot/threads')
    expect(r.admitted).toMatchObject({ scope: 'member', via: 'session', signIn: true, person: { id: g.alex.id, name: 'Alex', agents: ['helperbot'] } })
    expect(r.admitted?.proofAt).toBeUndefined() // a person's device is never a sign-in proof
    expect((await g.call(`/ws/chat/helperbot/${g.alex.id}`)).admitted?.scope).toBe('member')
    expect((await g.call('/')).admitted?.scope).toBe('member')
    expect((await g.call('/auth/state')).admitted?.scope).toBe('member')
  })
  test('everything else is a 403 member-denied: other agents, admin routes, the Terminal, the agent list; the same for a real and a made-up agent', async () => {
    const g = await gateRig()
    const denied: [string, string?][] = [
      ['/api/chat/gardenbot/threads'], ['/api/chat/nosuchbot/threads'], ['/api/bots'], ['/api/fleet'], ['/api/devices'], ['/api/terminal/helperbot'], ['/mcp'],
      ['/api/access/profile', 'POST'], ['/api/devices/approve', 'POST'], ['/api/people'], ['/api/bot/helperbot/config'], [`/ws/chat/helperbot/main`],
    ]
    for (const [path, method] of denied) {
      const r = await g.call(path, { method: method ?? 'GET' })
      expect([path, r.status, r.body?.reason]).toEqual([path, 403, 'member-denied'])
    }
    const real = await g.call('/api/chat/gardenbot/threads')
    const fake = await g.call('/api/chat/nosuchbot/threads')
    expect(real).toEqual(fake)
  })
  test('a page loaded in the address bar at a refused address goes to the messenger, never to JSON or the sign-in page', async () => {
    const g = await gateRig()
    for (const path of ['/api/bots', '/api/people']) expect(await g.call(path, { headers: nav })).toMatchObject({ status: 302, to: '/' })
    expect((await g.call('/access', { headers: nav })).admitted?.scope).toBe('member') // the shell holds no data
  })
  test('the person\'s agents are read on every request: take one away, and the next request is refused', async () => {
    const g = await gateRig()
    expect((await g.call('/api/chat/helperbot/threads')).admitted).toBeDefined()
    await updatePerson(g.dir, g.alex.id, { agents: ['gardenbot'] }, BOTS, NOW + 1)
    expect((await g.call('/api/chat/helperbot/threads')).body?.reason).toBe('member-denied')
    expect((await g.call('/api/chat/gardenbot/threads')).admitted?.person?.agents).toEqual(['gardenbot'])
  })
  test('an agent removed and made again under the same name is not reached (a new BOT_ID)', async () => {
    const g = await gateRig()
    expect((await g.call('/api/chat/helperbot/threads')).admitted).toBeDefined()
    await writeFile(join(g.home, 'bots', 'helperbot.env'), `BOT_ID=${id32('c')}\n`)
    g.clock.t += 6000 // past the short cache
    expect((await g.call('/api/chat/helperbot/threads')).body?.reason).toBe('member-denied')
  })
  test('the person removed (or no longer a member): the cookie counts as no session', async () => {
    const g = await gateRig()
    await updateAuth(g.dir, s => ({ ...s, people: { ...s.people, [g.alex.id]: { ...s.people![g.alex.id]!, role: 'owner' as const } } }))
    expect(await g.call('/api/chat/helperbot/threads')).toMatchObject({ status: 401 })
    expect(await g.call('/', { headers: nav })).toMatchObject({ status: 302, to: expect.stringContaining('/login') })
    const h = await gateRig()
    await removePerson(h.dir, h.alex.id)
    expect((await h.call('/api/chat/helperbot/threads')).status).toBe(401)
  })
  test('at this computer itself nothing is relaxed: still a member, never the network\'s access', async () => {
    const g = await gateRig()
    const r = await g.call('/api/bots', {}, '127.0.0.1')
    expect(r.status).toBe(403)
    expect((await g.call('/api/chat/helperbot/threads', {}, '127.0.0.1')).admitted?.scope).toBe('member')
  })
  test('with sign-in off the member keeps the level (its cookie is still read)', async () => {
    const g = await gateRig()
    await updateAuth(g.dir, s => ({ ...s, enforce: false }))
    expect((await g.call('/api/bots')).status).toBe(403)
    expect((await g.call('/api/bots', {}, '127.0.0.1')).status).toBe(403)
    expect((await g.call('/api/chat/helperbot/threads', {}, '127.0.0.1')).admitted?.scope).toBe('member')
  })
  test('a member is never the owner or a Full session for a route', async () => {
    const g = await gateRig()
    const a = (await g.call('/api/chat/helperbot/threads')).admitted!
    expect(isOwnerSession({ ...a, peerIp: '1.1.1.1' } as RouteCtx)).toBe(false)
    expect(isFullSession({ ...a } as RouteCtx)).toBe(false)
    // and even a context that lost its scope but kept the person
    expect(isOwnerSession({ access: 'full', via: 'session', signIn: true, person: a.person } as RouteCtx)).toBe(false)
  })
  test('a session in `sessions` that says it is a person\'s (or a member scope) is no session at all', async () => {
    const g = await gateRig()
    const s = await loadAuth(g.dir)
    const [key, rec] = Object.entries(s.personSessions!)[0]!
    await updateAuth(g.dir, st => ({ ...st, personSessions: {}, sessions: { [key]: { createdAt: rec.createdAt, expiresAt: rec.expiresAt, label: 'x', kind: 'device' as const, person: true as const, personId: rec.personId } } }))
    expect((await g.call('/api/chat/helperbot/threads')).status).toBe(401)
  })
})
