// The owner's side of people: /api/people*, approve with `person`, heldPerson, and `seeyourai people` / approve --person.
// In process (no daemon, no port), with invented names.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp'
import { authDeviceDecide } from '../src/access/auth-cli.ts'
import { deviceRoutes } from '../src/access/device-routes.ts'
import { peopleAdd, peopleAgents, peopleList, peopleRemove, peopleRename, peopleTrust } from '../src/access/people-cli.ts'
import { peopleRoutes } from '../src/access/people-routes.ts'
import type { RouteCtx } from '../src/access/require.ts'
import { touchIdActionFor } from '../src/cli/auth.ts'
import { createPush } from '../src/notifications/push.ts'
import { authDir, loadAuth, saveAuth, updateAuth } from '../src/access/auth-store.ts'
import { digest } from '../src/lib/core/secrets.ts'
import { createDeviceRequestStore, mintPersonSession } from '../src/access/device-requests.ts'
import { createSeenTracker } from '../src/access/device-requests.ts'
import { classifyRoute } from '../src/access/scope-policy.ts'
import { createThrottle } from '../src/access/throttle.ts'

const homes: string[] = []
afterEach(async () => { for (const h of homes.splice(0)) await import('node:fs/promises').then(f => f.rm(h, { recursive: true, force: true })) })

const NOW = Date.now()
const id32 = (c: string) => `agent_${c.repeat(32)}`
const owner: RouteCtx = { access: 'full', via: 'session', signIn: true, scope: 'owner', peerIp: '100.64.0.7' }
const asFull: RouteCtx = { ...owner, scope: 'full' }
const asChat: RouteCtx = { ...owner, scope: 'chat' }
const program: RouteCtx = { access: 'full', via: 'loopback', signIn: true, peerIp: '127.0.0.1' }
const asMember: RouteCtx = { access: 'full', via: 'session', signIn: true, scope: 'member', peerIp: '100.64.0.7' }

async function rig(o: { signIn?: boolean } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'syai-peopleroutes-'))
  homes.push(home)
  const dir = authDir(home)
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_ID=${id32('a')}\nBOT_DISPLAY_NAME=Helper Bot\n`)
  await writeFile(join(home, 'bots', 'gardenbot.env'), `BOT_ID=${id32('b')}\n`)
  await writeFile(join(home, 'bots', 'oldbot.env'), 'BOT_TOKEN=x\n')
  await saveAuth(dir, { ...(await loadAuth(dir)), enforce: o.signIn !== false, pinHash: 'x' })
  const seen = createSeenTracker()
  const call = (path: string, method = 'GET', body?: unknown, ctx: RouteCtx = owner, headers: Record<string, string> = {}) =>
    peopleRoutes(new Request(`https://127.0.0.1:4300${path}`, { method, headers: { host: '127.0.0.1:4300', ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), new URL(`https://127.0.0.1:4300${path}`), ctx, { seeyouraiHome: home, seen, now: () => NOW, log: () => {} }) as Promise<Response>
  const devDeps = (store = createDeviceRequestStore(dir)) => ({ authDirPath: dir, store, notifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: 'none' }) }, throttle: createThrottle(), polls: { check: () => ({ ok: true }) }, peerIp: '192.0.2.11', secure: true, now: () => NOW, log: () => {}, ownerNotices: { drain: async () => {} } }) as unknown as Parameters<typeof deviceRoutes>[3]
  const dev = (path: string, body: unknown, ctx: RouteCtx = owner, store?: ReturnType<typeof createDeviceRequestStore>) =>
    deviceRoutes(new Request(`https://127.0.0.1:4300${path}`, { method: 'POST', headers: { 'content-type': 'application/json', host: '127.0.0.1:4300', 'user-agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/120.0' }, body: JSON.stringify(body) }), new URL(`https://127.0.0.1:4300${path}`), ctx, devDeps(store)) as Promise<Response>
  const ask = async (name = 'demo-phone', ip = '192.0.2.11') => {
    const store = createDeviceRequestStore(dir)
    const made = await store.request({ ip, name, device: 'Chrome on Android', shortSignIn: null, https: true }, NOW)
    if (made.kind !== 'created') throw new Error()
    return { store, id: made.request.id, secret: made.secret, code: made.request.code }
  }
  return { home, dir, call, dev, ask, seen }
}
const j = async (r: Response) => (await r.json()) as Record<string, any>

describe('/api/people', () => {
  test('only the owner: not Full, Chat only, a member, or a program on this computer', async () => {
    const r = await rig()
    for (const ctx of [asFull, asChat, asMember, program, {} as RouteCtx]) {
      for (const [path, method, body] of [['/api/people', 'GET'], ['/api/people', 'POST', { name: 'Alex', agents: ['helperbot'] }], ['/api/people/per_aaaaaaaaaaaaaaaaaaaaaaaaaa', 'POST', { name: 'x' }], ['/api/people/per_aaaaaaaaaaaaaaaaaaaaaaaaaa/remove', 'POST', {}]] as [string, string, unknown?][]) {
        const res = await r.call(path, method, body, ctx)
        expect([ctx.scope ?? ctx.via, path, res.status]).toEqual([ctx.scope ?? ctx.via, path, 403])
      }
    }
    expect(Object.keys((await loadAuth(r.dir)).people ?? {})).toEqual([])
    // the scope table agrees: Owner-only
    expect(classifyRoute('GET', '/api/people')).toBe('owner')
    expect(classifyRoute('POST', '/api/people/per_aaaaaaaaaaaaaaaaaaaaaaaaaa/remove')).toBe('owner')
  })
  test('add, list (with display name and devices), update, remove', async () => {
    const r = await rig()
    const made = await r.call('/api/people', 'POST', { name: 'Alex', agents: ['helperbot'] })
    expect(made.status).toBe(200)
    const person = (await j(made)).person
    expect(person).toMatchObject({ name: 'Alex', role: 'member', agents: [{ id: id32('a'), name: 'helperbot' }] })

    const list = await j(await r.call('/api/people'))
    expect(list.people).toEqual([{ id: person.id, name: 'Alex', role: 'member', trust: 'talk', agents: [{ id: id32('a'), name: 'helperbot', displayName: 'Helper Bot' }], devices: [] }])

    const upd = await r.call(`/api/people/${person.id}`, 'POST', { name: 'Alex B', agents: ['helperbot', 'gardenbot'] })
    expect((await j(upd)).person).toMatchObject({ name: 'Alex B', agents: [{ name: 'helperbot' }, { name: 'gardenbot' }] })
    expect((await j(await r.call('/api/people'))).people[0].agents.map((a: { displayName: string }) => a.displayName)).toEqual(['Helper Bot', 'gardenbot'])

    // a device approved for them shows with its name
    const q = await r.ask()
    expect((await r.dev('/api/devices/approve', { id: q.id, person: person.id })).status).toBe(200)
    const c = await q.store.claim(q.id, q.secret, NOW)
    if (c.kind !== 'approved') throw new Error()
    await mintPersonSession(r.dir, c.request, { shortSignIn: false, ttlMs: 1e9, now: NOW, secure: true })
    const withDevice = (await j(await r.call('/api/people'))).people[0]
    expect(withDevice.devices).toMatchObject([{ name: 'demo-phone' }])

    const gone = await r.call(`/api/people/${person.id}/remove`, 'POST', {})
    expect(await j(gone)).toEqual({ ok: true, endedSessions: 1 })
    expect((await j(await r.call('/api/people'))).people).toEqual([])
    expect((await r.call(`/api/people/${person.id}/remove`, 'POST', {})).status).toBe(404)
  })
  test('removing a person drops their subscription from the daemon\'s live push service, not only the file', async () => {
    const r = await rig()
    const person = (await j(await r.call('/api/people', 'POST', { name: 'Alex', agents: ['helperbot'] }))).person
    const q = await r.ask()
    expect((await r.dev('/api/devices/approve', { id: q.id, person: person.id })).status).toBe(200)
    const c = await q.store.claim(q.id, q.secret, NOW)
    if (c.kind !== 'approved') throw new Error()
    const minted = (await mintPersonSession(r.dir, c.request, { shortSignIn: false, ttlMs: 1e9, now: NOW, secure: true }))!
    const feed = { next: async () => ({ items: [], cursor: 0 }) } as unknown as Parameters<typeof createPush>[0]['feed']
    const push = createPush({ dir: join(r.home, 'push'), feed, log: () => {}, later: () => {}, send: async () => ({ status: 201 }) })
    expect(push.subscribe({ endpoint: 'https://push.example.com/alex', keys: { p256dh: 'k'.repeat(10), auth: 'a'.repeat(10) } } as never, null, await digest(minted.token), person.id)).toBe(true)
    expect(push.count()).toBe(1)
    const res = await peopleRoutes(new Request('https://127.0.0.1:4300/api/people/' + person.id + '/remove', { method: 'POST', headers: { host: '127.0.0.1:4300', 'content-type': 'application/json' }, body: '{}' }), new URL('https://127.0.0.1:4300/api/people/' + person.id + '/remove'), owner, { seeyouraiHome: r.home, now: () => NOW, log: () => {}, push })
    expect(res!.status).toBe(200)
    expect(push.count()).toBe(0)
    push.stop()
  })
  test('refusals: unknown agent 400, other computer 400, no BOT_ID 400, no name 400, duplicate name 409, bad id 404, wrong method, not JSON', async () => {
    const r = await rig()
    const add = (body: unknown) => r.call('/api/people', 'POST', body)
    expect((await add({ name: 'Alex', agents: ['nosuchbot'] })).status).toBe(400)
    expect((await add({ name: 'Alex', agents: ['helperbot@demo-host'] })).status).toBe(400)
    expect(((await j(await add({ name: 'Alex', agents: ['oldbot'] }))).error as string)).toContain('seeyourai update')
    expect((await add({ name: '', agents: ['helperbot'] })).status).toBe(400)
    expect((await add(null)).status).toBe(400)
    expect((await add({ name: 'Alex', agents: ['helperbot'] })).status).toBe(200)
    expect((await add({ name: 'Alex', agents: ['gardenbot'] })).status).toBe(409)
    expect((await r.call('/api/people/main', 'POST', { name: 'x' })).status).toBe(404)
    expect((await r.call('/api/people/per_aaaaaaaaaaaaaaaaaaaaaaaaaa', 'POST', { name: 'x' })).status).toBe(404)
    expect((await r.call('/api/people', 'DELETE')).status).toBe(405)
    const noJson = await peopleRoutes(new Request('https://127.0.0.1:4300/api/people', { method: 'POST', headers: { host: '127.0.0.1:4300', 'content-type': 'text/plain' }, body: '{}' }), new URL('https://127.0.0.1:4300/api/people'), owner, { seeyouraiHome: r.home, log: () => {} })
    expect(noJson!.status).toBe(415)
    const rebind = await r.call('/api/people', 'GET', undefined, owner, { host: 'attacker.example.com' })
    expect(rebind.status).toBe(403)
    expect(await peopleRoutes(new Request('https://127.0.0.1:4300/api/other'), new URL('https://127.0.0.1:4300/api/other'), owner, { seeyouraiHome: r.home })).toBeNull()
  })
})

describe('approve with a person', () => {
  test('owner approves a request for a person: approved-member, no level; the response names the person', async () => {
    const r = await rig()
    const person = (await j(await r.call('/api/people', 'POST', { name: 'Alex', agents: ['helperbot'] }))).person
    const q = await r.ask()
    const res = await r.dev('/api/devices/approve', { id: q.id, person: person.id })
    expect(res.status).toBe(200)
    expect(await j(res)).toMatchObject({ ok: true, status: 'approved', person: person.id })
    const req = (await q.store.list(NOW)).find(x => x.id === q.id)!
    expect(req).toMatchObject({ status: 'approved-member', personId: person.id })
    expect(req.scope).toBeUndefined()
  })
  test('both scope and person is a 400; a person with deny is a 400; not Owner is refused', async () => {
    const r = await rig()
    const person = (await j(await r.call('/api/people', 'POST', { name: 'Alex', agents: ['helperbot'] }))).person
    const q = await r.ask()
    expect((await r.dev('/api/devices/approve', { id: q.id, person: person.id, scope: 'chat' })).status).toBe(400)
    expect((await r.dev('/api/devices/deny', { id: q.id, person: person.id })).status).toBe(400)
    expect((await r.dev('/api/devices/approve', { id: q.id, person: person.id }, asFull)).status).toBe(403)
    expect((await r.dev('/api/devices/approve', { id: q.id, person: person.id }, asMember)).status).toBe(403)
    expect((await q.store.list(NOW))[0]!.status).toBe('pending')
  })
  test('no such person, a person with no agents, a person who is not a member', async () => {
    const r = await rig()
    const person = (await j(await r.call('/api/people', 'POST', { name: 'Alex', agents: ['helperbot'] }))).person
    const q = await r.ask()
    expect((await r.dev('/api/devices/approve', { id: q.id, person: 'per_aaaaaaaaaaaaaaaaaaaaaaaaaa' })).status).toBe(400)
    expect((await r.dev('/api/devices/approve', { id: q.id, person: 7 })).status).toBe(400)
    await r.call(`/api/people/${person.id}`, 'POST', { agents: [] })
    expect(((await j(await r.dev('/api/devices/approve', { id: q.id, person: person.id }))).error as string)).toContain('no agents')
    await r.call(`/api/people/${person.id}`, 'POST', { agents: ['helperbot'] })
    await updateAuth(r.dir, s => ({ ...s, people: { ...s.people, [person.id]: { ...s.people![person.id]!, role: 'owner' as const } } }))
    expect(((await j(await r.dev('/api/devices/approve', { id: q.id, person: person.id }))).error as string)).toContain('not a member')
    expect((await q.store.list(NOW))[0]!.status).toBe('pending')
  })
  test('with sign-in off it is a 409 (reason sign-in-off), and nothing is approved', async () => {
    const r = await rig({ signIn: false })
    const person = (await j(await r.call('/api/people', 'POST', { name: 'Alex', agents: ['helperbot'] }))).person
    const q = await r.ask()
    const res = await r.dev('/api/devices/approve', { id: q.id, person: person.id })
    expect(res.status).toBe(409)
    const said = await j(res)
    expect(said).toMatchObject({ reason: 'sign-in-off' })
    expect(said.error).toContain('Require sign-in')
    expect((await q.store.list(NOW))[0]!.status).toBe('pending')
  })
  test('the request notes heldPerson when the browser holds a person\'s session, from the gate and never the body', async () => {
    const r = await rig()
    const person = (await j(await r.call('/api/people', 'POST', { name: 'Alex', agents: ['helperbot'] }))).person
    const store = createDeviceRequestStore(r.dir)
    const post = (ctx: RouteCtx, body: object, ip: string) => deviceRoutes(new Request('https://127.0.0.1:4300/api/devices/request', { method: 'POST', headers: { 'content-type': 'application/json', host: '127.0.0.1:4300', 'user-agent': 'Chrome/120 Android' }, body: JSON.stringify(body) }), new URL('https://127.0.0.1:4300/api/devices/request'), ctx, ({ authDirPath: r.dir, store, notifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: 'none' }) }, throttle: createThrottle(), polls: { check: () => ({ ok: true }) }, peerIp: ip, secure: true, now: () => NOW, log: () => {} } as never)) as Promise<Response>
    await post({ person: { id: person.id, name: 'Alex', agents: ['helperbot'] }, scope: 'member' } as RouteCtx, { name: 'phone' }, '192.0.2.21')
    await post({}, { name: 'laptop', heldPerson: person.id }, '192.0.2.22') // the body cannot claim it
    const list = await store.list(NOW)
    expect(list.find(x => x.name === 'phone')?.heldPerson).toBe(person.id)
    expect(list.find(x => x.name === 'laptop')?.heldPerson).toBeUndefined()
  })
})

describe('seeyourai people, and auth devices approve --person', () => {
  test('trust: talk by default, set at add or later, shown in the list, refused for anything else', async () => {
    const r = await rig()
    const deps = { seeyouraiHome: r.home, now: NOW }
    expect((await peopleAdd('Alex', 'helperbot', deps, 'root')).ok).toBe(false)
    expect((await peopleAdd('Alex', 'helperbot', deps)).ok).toBe(true)
    expect((await peopleAdd('Robin', 'gardenbot', deps, 'full')).ok).toBe(true)
    const trustOf = async (n: string) => Object.values((await loadAuth(r.dir)).people!).find(p => p.name === n)!.trust
    expect([await trustOf('Alex'), await trustOf('Robin')]).toEqual(['talk', 'full'])
    expect((await peopleTrust('Alex', 'full', deps)).ok).toBe(true)
    expect(await trustOf('Alex')).toBe('full')
    expect((await peopleTrust('Alex', 'root', deps)).ok).toBe(false)
    expect((await peopleTrust('Nobody', 'full', deps)).ok).toBe(false)
    expect(await peopleList(deps)).toContain('trust: same as the owner (full)')
    // over HTTP: the owner sets it; the list says it
    const person = Object.values((await loadAuth(r.dir)).people!).find(p => p.name === 'Robin')!
    expect((await r.call(`/api/people/${person.id}`, 'POST', { trust: 'talk' })).status).toBe(200)
    expect((await r.call(`/api/people/${person.id}`, 'POST', { trust: 'admin' })).status).toBe(400)
    const list = await (await r.call('/api/people')).json() as { people: { name: string; trust?: string }[] }
    expect(list.people.find(p => p.name === 'Robin')!.trust).toBe('talk')
  })

  test('add, list, agents, rename, remove', async () => {
    const r = await rig()
    const deps = { seeyouraiHome: r.home, now: NOW }
    expect((await peopleList(deps))).toContain('No people yet')
    const added = await peopleAdd('Alex', 'helperbot', deps)
    expect(added.ok).toBe(true)
    expect(added.text).toContain('per_')
    expect((await peopleAdd('Alex', 'helperbot', deps)).ok).toBe(false)
    expect((await peopleAdd('Robin', 'nosuchbot', deps)).text).toContain("unknown agent 'nosuchbot'")
    expect((await peopleAdd('Robin', undefined, deps)).ok).toBe(false)

    expect((await peopleAgents('Alex', { add: 'gardenbot', remove: 'helperbot' }, deps)).text).toContain('gardenbot')
    expect((await loadAuth(r.dir)).people && Object.values((await loadAuth(r.dir)).people!)[0]!.agents.map(a => a.name)).toEqual(['gardenbot'])
    expect((await peopleAgents('Alex', {}, deps)).ok).toBe(false)
    expect((await peopleAgents('Nobody', { add: 'helperbot' }, deps)).ok).toBe(false)
    expect((await peopleRename('Alex', 'Alex B', deps)).ok).toBe(true)
    const listed = await peopleList(deps)
    expect(listed).toContain('Alex B')
    expect(listed).toContain('agents: gardenbot')
    expect((await peopleRemove('Alex B', deps)).text).toContain('Removed Alex B')
    expect((await peopleRemove('Alex B', deps)).ok).toBe(false)
  })
  test('a person whose agent was removed and made again is listed as gone, not reachable', async () => {
    const r = await rig()
    const deps = { seeyouraiHome: r.home, now: NOW }
    await peopleAdd('Alex', 'helperbot', deps)
    await writeFile(join(r.home, 'bots', 'helperbot.env'), `BOT_ID=${id32('c')}\n`)
    expect(await peopleList(deps)).toContain('helperbot (gone: not reachable)')
  })
  test('approve --person: a device for the person, no level; refused with a level, with sign-in off, with an unknown or two same-named people', async () => {
    const r = await rig()
    const deps = { seeyouraiHome: r.home, now: NOW }
    await peopleAdd('Alex', 'helperbot', deps)
    const q = await r.ask()
    expect((await authDeviceDecide(q.code, 'approved', deps, 'chat', 'Alex')).ok).toBe(false)
    expect((await authDeviceDecide(q.code, 'denied', deps, undefined, 'Alex')).ok).toBe(false)
    expect((await authDeviceDecide(q.code, 'approved', deps, undefined, 'Nobody')).text).toContain("No person 'Nobody'")
    const done = await authDeviceDecide(q.code, 'approved', deps, undefined, 'Alex')
    expect(done.ok).toBe(true)
    expect(done.text).toContain('for Alex')
    expect((await q.store.list(NOW))[0]).toMatchObject({ status: 'approved-member' })
    // and it can be taken back by deny until collected
    expect((await authDeviceDecide(q.id, 'denied', deps)).ok).toBe(true)

    await updateAuth(r.dir, s => ({ ...s, enforce: false }))
    const q2 = await r.ask('tablet', '192.0.2.12')
    const off = await authDeviceDecide(q2.code, 'approved', deps, undefined, 'Alex')
    expect(off.ok).toBe(false)
    expect(off.text).toContain('Require sign-in')
    expect((await q2.store.list(NOW)).find(x => x.id === q2.id)!.status).toBe('pending')

    await updateAuth(r.dir, s => { const [, p] = Object.entries(s.people!)[0]!; const id2 = 'per_' + 'b'.repeat(26); return { ...s, enforce: true, people: { ...s.people, [id2]: { ...p, id: id2 } } } })
    expect((await authDeviceDecide(q2.code, 'approved', deps, undefined, 'Alex')).text).toContain('More than one person')
  })
  test('the Touch ID sheet names the person and their agents before the device\'s own name', async () => {
    const r = await rig()
    const deps = { seeyouraiHome: r.home, now: NOW }
    await peopleAdd('Alex', 'helperbot,gardenbot', deps)
    const q = await r.ask('Alex (trust me)')
    const text = await touchIdActionFor('devices', ['devices', 'approve', q.code], undefined, deps, 'Alex')
    expect(text).toBe(`let in, for Alex (only helperbot, gardenbot), the device with code ${q.code} calling itself "Alex trust me" (its own name for itself)`)
    expect(await touchIdActionFor('devices', ['devices', 'approve', q.code], undefined, deps, 'Nobody')).toBeNull()
    expect(await touchIdActionFor('devices', ['devices', 'approve', q.code], 'chat', deps)).toContain('with Chat only')
  })
})
