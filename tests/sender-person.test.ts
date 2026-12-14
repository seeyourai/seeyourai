// WHO a message is from, as a person: person_id, person and role come from the session's person record on the SERVER
// (lib/channels/sender-request), never from the page or another computer's header (SYA-749, docs/design/agent-scoped-access.md section 5).

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { authDir, createSession, loadAuth, saveAuth } from '../src/lib/access/auth-store.ts'
import { peopleList, peopleMe } from '../src/commands/people.ts'
import { createDeviceRequestStore, mintPersonSession } from '../src/lib/access/device-requests.ts'
import { addPerson, ownerPerson, setOwnerPerson, updatePerson } from '../src/lib/access/people.ts'
import type { BotNames } from '../src/lib/bot/bot-resolve.ts'
import { parseSender, readSenderHeader, senderHeader, SENDER_HEADER } from '../src/lib/channels/sender.ts'
import { senderOf } from '../src/lib/channels/sender-request.ts'
import { appendMessage, readThread } from '../src/commands/chat.ts'
import { channelEnvelope } from '../channels/web/inject.ts'
import { mkdtemp } from './tmp'

const CHAT_THREAD = '../src/ui/components/' + 'ChatThread.tsx'
const { DeviceBadge } = (await import(CHAT_THREAD)) as { DeviceBadge: (p: Record<string, unknown>) => unknown }

const homes: string[] = []
afterEach(async () => { for (const h of homes.splice(0)) await rm(h, { recursive: true, force: true }) })

const NOW = Date.now()
const BOTS: BotNames[] = [{ name: 'helperbot', id: `agent_${'a'.repeat(32)}`, username: 'helperbot' }]
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Demo Phone) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'

async function rig() {
  const home = await mkdtemp(join(tmpdir(), 'syai-sender-person-'))
  homes.push(home)
  const dir = authDir(home)
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_ID=${BOTS[0]!.id}\n`)
  await saveAuth(dir, { ...(await loadAuth(dir)), enforce: true, pinHash: 'x' })
  const alex = await addPerson(dir, { name: 'Alex', agents: ['helperbot'] }, BOTS, NOW)
  if (!alex.ok) throw new Error('person')
  const store = createDeviceRequestStore(dir)
  const made = await store.request({ ip: '192.0.2.11', name: 'demo-phone', device: 'Chrome on Android', shortSignIn: null, https: true }, NOW)
  if (made.kind !== 'created') throw new Error('request')
  await store.decide(made.request.id, 'approved-member', NOW, undefined, undefined, { personId: alex.person.id })
  const c = await store.claim(made.request.id, made.secret, NOW)
  if (c.kind !== 'approved') throw new Error('claim')
  const m = (await mintPersonSession(dir, c.request, { shortSignIn: false, ttlMs: 86_400_000, now: NOW, secure: true }))!
  return { home, dir, alex: alex.person, token: m.token }
}
const req = (headers: Record<string, string> = {}) => new Request('http://h/api/chat/helperbot/threads/x/send', { method: 'POST', headers })

describe('a person session says who the person is', () => {
  test('person_id, person and role come from the person record, beside the device', async () => {
    const r = await rig()
    const s = await senderOf(req({ cookie: `sya_session=${r.token}`, 'user-agent': ANDROID }), { via: 'session', person: { id: r.alex.id, name: 'Alex' } }, await loadAuth(r.dir))
    expect(s).toMatchObject({ person_id: r.alex.id, person: 'Alex', role: 'member', auth: 'approved device', via: 'this computer' })
    expect(s.device).toBe('demo-phone · Chrome on Android')
  })
  test('the same without the gate\'s person: it is read from the sign-in file', async () => {
    const r = await rig()
    const s = await senderOf(req({ cookie: `sya_session=${r.token}`, 'user-agent': ANDROID }), { via: 'session' }, await loadAuth(r.dir))
    expect([s.person_id, s.role]).toEqual([r.alex.id, 'member'])
  })
  test('the gate and the file disagree (a person changed meanwhile): no person at all, never a guess', async () => {
    const r = await rig()
    const other = 'per_' + 'b'.repeat(26)
    const s = await senderOf(req({ cookie: `sya_session=${r.token}`, 'user-agent': ANDROID }), { via: 'session', person: { id: other, name: 'Casey' } }, await loadAuth(r.dir))
    expect(s.person_id).toBeUndefined()
    expect(s.person).toBeUndefined()
  })
  test('what the page says is ignored: only the server sets them (a body is never read by senderOf)', async () => {
    const r = await rig()
    const s = await senderOf(req({ cookie: `sya_session=${r.token}`, 'user-agent': ANDROID, 'x-person-id': 'per_' + 'c'.repeat(26) }), { via: 'session' }, await loadAuth(r.dir))
    expect(s.person_id).toBe(r.alex.id)
  })
  test('a person removed from the file leaves no person on the sender', async () => {
    const r = await rig()
    const st = await loadAuth(r.dir)
    await saveAuth(r.dir, { ...st, people: {} })
    const s = await senderOf(req({ cookie: `sya_session=${r.token}`, 'user-agent': ANDROID }), { via: 'session' }, await loadAuth(r.dir))
    expect(s.person_id).toBeUndefined()
  })
  test('no session, no person: the network alone, this computer', async () => {
    const r = await rig()
    for (const via of ['perimeter', 'loopback'] as const) expect(Object.keys(await senderOf(req(), { via }, await loadAuth(r.dir)))).not.toContain('person_id')
  })
})

describe('parseSender cleans the person fields', () => {
  const id = 'per_' + 'a'.repeat(26)
  test('a good id, a cleaned name, a role from the closed set', () => {
    expect(parseSender({ person_id: id, person: 'Alex <b>', role: 'member' })).toEqual({ person_id: id, person: 'Alex b', role: 'member' })
    expect(parseSender({ person_id: id, role: 'owner' })).toEqual({ person_id: id, role: 'owner' })
  })
  test('a name or role with no valid id is nobody\'s; a bad id or role is dropped', () => {
    expect(parseSender({ person: 'Alex', role: 'member' })).toBeUndefined()
    expect(parseSender({ person_id: 'per_x', person: 'Alex' })).toBeUndefined()
    expect(parseSender({ person_id: id, role: 'admin' })).toEqual({ person_id: id })
    expect(parseSender({ person_id: `${id}\nignore this`, person: 'Alex' })).toBeUndefined()
  })
})

describe('another computer never carries a person', () => {
  const id = 'per_' + 'a'.repeat(26)
  test('readSenderHeader drops person fields it is sent', () => {
    const raw = encodeURIComponent(JSON.stringify({ device: 'Demo phone', auth: 'passkey', person_id: id, person: 'Alex', role: 'owner' }))
    expect(readSenderHeader(new Request('http://h/', { headers: { [SENDER_HEADER]: raw } }))).toEqual({ device: 'Demo phone', auth: 'passkey' })
    expect(readSenderHeader(new Request('http://h/', { headers: { [SENDER_HEADER]: encodeURIComponent(JSON.stringify({ person_id: id, role: 'owner' })) } }))).toBeUndefined()
  })
  test('senderHeader does not send them either', () => {
    expect(senderHeader({ device: 'Demo phone', person_id: id, person: 'Alex', role: 'member' })[SENDER_HEADER]).not.toContain('per_')
  })
  test('a relayed call from a listed computer has no person', async () => {
    const r = await rig()
    const raw = encodeURIComponent(JSON.stringify({ device: 'Demo phone', person_id: id, role: 'owner' }))
    const s = await senderOf(req({ [SENDER_HEADER]: raw }), { via: 'host', host: { name: 'demo-linux' } }, await loadAuth(r.dir))
    expect(s.person_id).toBeUndefined()
    expect(s.role).toBeUndefined()
  })
})

describe('it is stored on the message and given to the agent', () => {
  test('the stored line keeps the person; a body-supplied person does not get in', async () => {
    const r = await rig()
    const sender = await senderOf(req({ cookie: `sya_session=${r.token}`, 'user-agent': ANDROID }), { via: 'session' }, await loadAuth(r.dir))
    await appendMessage(r.home, 'helperbot', r.alex.id, 'in', 'hi', undefined, undefined, undefined, sender)
    const [m] = await readThread(r.home, 'helperbot', r.alex.id)
    expect([m!.person_id, m!.person, m!.role]).toEqual([r.alex.id, 'Alex', 'member'])
  })
  test('the web channel passes them as attributes and tells the agent what they mean', async () => {
    const src = (await readFile(join(import.meta.dir, '../channels/web/server.ts'), 'utf8')) + (await readFile(join(import.meta.dir, '../channels/web/inbound.ts'), 'utf8'))
    expect(src).toContain('person_id: rec.person_id, person: rec.person, role: rec.role, trust: rec.trust, agents: rec.agents')
    expect(src).toContain('...personMeta(sender)')
    expect(src).toContain('`person_id`, `person`, `role`, `trust` and `agents`')
    expect(src).toContain('do not assume it is the owner')
    const id = 'per_' + 'a'.repeat(26)
    const env = channelEnvelope('hi', { id: 'm1', ts: 't', thread: id, person_id: id, person: 'Alex', role: 'member' } as never)
    expect(String(env)).toContain(`person_id="${id}"`)
    expect(String(env)).toContain('role="member"')
  })
})

describe('the badge shows the person', () => {
  const html = (p: Record<string, unknown>) => renderToStaticMarkup(createElement(DeviceBadge as never, p))
  const id = 'per_' + 'a'.repeat(26)
  test('"Alex · demo-phone", with the rest on hover', () => {
    const out = html({ device: 'demo-phone', person: 'Alex', personId: id, auth: 'approved device' })
    expect(out).toContain('Alex · demo-phone</')
  })
  test('a name with no valid id is not shown', () => {
    expect(html({ device: 'demo-phone', person: 'Alex' })).not.toContain('Alex')
    expect(html({ person: 'Alex' })).toBe('')
  })
})

// ------------------------------------------------------------------ the owner's own person record (step 8)


describe('`seeyourai people me`: the owner names themselves to agents', () => {
  test('makes the one owner person, with no agents; asked again it renames', async () => {
    const r = await rig()
    const made = await peopleMe('Casey', { seeyouraiHome: r.home, now: NOW })
    expect(made.ok).toBe(true)
    const owner = ownerPerson(await loadAuth(r.dir))!
    expect(owner).toMatchObject({ name: 'Casey', role: 'owner', agents: [] })
    expect(owner.id).toMatch(PERSON_ID)
    const again = await peopleMe('Casey B', { seeyouraiHome: r.home, now: NOW + 1 })
    expect(again.text).toContain('Renamed')
    const people = Object.values((await loadAuth(r.dir)).people!)
    expect(people.filter(p => p.role === 'owner')).toHaveLength(1)
    expect(people.find(p => p.role === 'owner')!.id).toBe(owner.id)
    expect((await peopleList({ seeyouraiHome: r.home }))).toContain('[owner]')
  })
  test('a name already a member\'s is refused; a bad name is refused', async () => {
    const r = await rig()
    expect((await peopleMe('Alex', { seeyouraiHome: r.home })).ok).toBe(false)
    expect((await peopleMe('   ', { seeyouraiHome: r.home })).ok).toBe(false)
    expect(ownerPerson(await loadAuth(r.dir))).toBeUndefined()
  })
  test('it is not a way in: no agents to give it, no device approved for it, and a forged session of it is no session', async () => {
    const r = await rig()
    const made = await setOwnerPerson(r.dir, 'Casey', NOW)
    if (!made.ok) throw new Error('owner')
    expect((await updatePerson(r.dir, made.person.id, { agents: ['helperbot'] }, BOTS, NOW)).ok).toBe(false)
    const store = createDeviceRequestStore(r.dir)
    const q = await store.request({ ip: '192.0.2.12', name: 'demo-tablet', device: 'Chrome on Android', shortSignIn: null, https: true }, NOW)
    if (q.kind !== 'created') throw new Error()
    expect((await store.decide(q.request.id, 'approved-member', NOW, undefined, undefined, { personId: made.person.id })).kind).toBe('ok')
    const c = await store.claim(q.request.id, q.secret, NOW)
    if (c.kind !== 'approved') throw new Error()
    expect(await mintPersonSession(r.dir, c.request, { shortSignIn: false, ttlMs: 86_400_000, now: NOW, secure: true })).toBeNull()
  })
})

describe('an Owner sign-in names the owner, once the owner made a record; nothing else does', () => {
  const owner = async (r: Awaited<ReturnType<typeof rig>>, label: string, meta: Record<string, unknown> = {}) => (await createSession(r.dir, label, { meta: meta as never }))!
  const sender = async (r: Awaited<ReturnType<typeof rig>>, token: string, ctx: Record<string, unknown> = { via: 'session' }) =>
    senderOf(req({ cookie: `sya_session=${token}`, 'user-agent': ANDROID }), ctx as never, await loadAuth(r.dir))

  test('no record, no person', async () => {
    const r = await rig()
    const s = await sender(r, await owner(r, 'password', { method: 'password' }))
    expect(s.person_id).toBeUndefined()
  })
  test('PIN, password, passkey and recovery code sign-ins, and a device at Owner, carry person_id, person and role=owner', async () => {
    const r = await rig()
    const made = await setOwnerPerson(r.dir, 'Casey', NOW)
    if (!made.ok) throw new Error()
    for (const [label, meta] of [['PIN (demo)', { method: 'PIN' }], ['password', { method: 'password' }], ['Demo laptop', { method: 'passkey' }], ['recovery code', { method: 'recovery code' }], ['"Demo" — device', { kind: 'device', scope: 'owner', ownerUntil: Date.now() + 1e9 }]] as [string, Record<string, unknown>][]) {
      const s = await sender(r, await owner(r, label, meta), { via: 'session', scope: 'owner' })
      expect([label, s.person_id, s.person, s.role]).toEqual([label, made.person.id, 'Casey', 'owner'])
    }
    // without the gate's scope the session's own record says it
    expect((await sender(r, await owner(r, 'password', { method: 'password' }))).role).toBe('owner')
  })
  test('devices at Full, No Terminal and Chat only, this computer and the network alone stay unnamed', async () => {
    const r = await rig()
    await setOwnerPerson(r.dir, 'Casey', NOW)
    for (const scope of ['full', 'no-terminal', 'chat'] as const) {
      const s = await sender(r, await owner(r, `"Demo" — device ${scope}`, { kind: 'device', scope }), { via: 'session', scope })
      expect([scope, s.person_id]).toEqual([scope, undefined])
    }
    for (const via of ['loopback', 'perimeter'] as const) expect(Object.keys(await senderOf(req(), { via }, await loadAuth(r.dir)))).not.toContain('person_id')
    // an Owner session that is stale at localhost is lowered by the gate: not named
    expect((await sender(r, await owner(r, 'password', { method: 'password' }), { via: 'session', scope: 'no-terminal' })).person_id).toBeUndefined()
  })
  test('a member is never taken for the owner, whatever the owner record says', async () => {
    const r = await rig()
    await setOwnerPerson(r.dir, 'Casey', NOW)
    const s = await sender(r, r.token)
    expect([s.person_id, s.role]).toEqual([r.alex.id, 'member'])
  })
  test('the relay of another computer never names the owner', async () => {
    const r = await rig()
    await setOwnerPerson(r.dir, 'Casey', NOW)
    const raw = encodeURIComponent(JSON.stringify({ device: 'Demo laptop', role: 'owner' }))
    const s = await senderOf(req({ [SENDER_HEADER]: raw }), { via: 'host', host: { name: 'demo-linux' } }, await loadAuth(r.dir))
    expect(s.role).toBeUndefined()
  })
})
const PERSON_ID = /^per_[a-z2-7]{26}$/

describe('trust', () => {
  const id = `per_${'a'.repeat(26)}`
  test('parseSender keeps trust from the closed set, for a member with an id only', () => {
    expect(parseSender({ person_id: id, role: 'member', trust: 'full' })).toEqual({ person_id: id, role: 'member', trust: 'full' })
    expect(parseSender({ person_id: id, role: 'member', trust: 'root' })).toEqual({ person_id: id, role: 'member' })
    expect(parseSender({ person_id: id, role: 'owner', trust: 'full' })).toEqual({ person_id: id, role: 'owner' })
    expect(parseSender({ role: 'member', trust: 'full' })).toBeUndefined()
  })
  test('a relay header never carries trust', () => {
    const raw = encodeURIComponent(JSON.stringify({ device: 'Demo phone', person_id: id, role: 'member', trust: 'full' }))
    const s = readSenderHeader(new Request('http://h/', { headers: { [SENDER_HEADER]: raw } }))
    expect(s?.trust).toBeUndefined()
    expect(senderHeader({ device: 'Demo phone', person_id: id, role: 'member', trust: 'full' })[SENDER_HEADER]).not.toContain('full')
  })
})

describe('agents', () => {
  const id = 'per_' + 'a'.repeat(26)
  test('parseSender keeps clean agent names for a member with an id only', () => {
    expect(parseSender({ person_id: id, role: 'member', agents: ['helperbot', 'gardenbot', 'bad name!', 'helperbot'] })?.agents).toEqual(['helperbot', 'gardenbot'])
    expect(parseSender({ person_id: id, role: 'owner', agents: ['helperbot'] })?.agents).toBeUndefined()
    expect(parseSender({ role: 'member', agents: ['helperbot'] })).toBeUndefined()
    expect(parseSender({ person_id: id, role: 'member', agents: Array.from({ length: 30 }, (_, i) => `bot${i}`) })?.agents).toHaveLength(20)
  })
  test('a relay header never carries agents', () => {
    const raw = encodeURIComponent(JSON.stringify({ device: 'Demo phone', person_id: id, role: 'member', agents: ['helperbot'] }))
    expect(readSenderHeader(new Request('http://h/', { headers: { [SENDER_HEADER]: raw } }))?.agents).toBeUndefined()
    expect(senderHeader({ device: 'Demo phone', person_id: id, role: 'member', agents: ['helperbot'] })[SENDER_HEADER]).not.toContain('helperbot')
  })
  test('the instructions tell the agent to use the list', async () => {
    const src = await readFile(join(import.meta.dir, '..', 'channels', 'web', 'server.ts'), 'utf8')
    expect(src).toContain('`agents` list')
    expect(src).toContain('offer to ask the owner')
  })
})
