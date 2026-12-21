// People (access/people): the store, its limits, its cascades, and what an older daemon does with the file.
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp'
import { allSessions, anySession, authDir, createSession, loadAuth, revokeAllSessions, revokeSession, saveAuth, sessionRecord, updateAuth, type AuthState, type PersonSessionRecord } from '../src/access/auth-store.ts'
import { digest } from '../src/lib/core/secrets.ts'
import { PERSON_NAME_MAX, addPerson, cleanPersonName, dropPushFor, findPerson, isPersonId, MAX_PEOPLE, MAX_PERSON_AGENTS, newPersonId, personAgentNamesNow, personAgentsNow, removePerson, updatePerson, whyNotRelaxSignIn } from '../src/access/people.ts'
import { DEVICE_NAME_MAX, removeDevice } from '../src/access/devices.ts'
import { listSessions, revokeSessionByHandle, sessionHandle } from '../src/access/device-requests.ts'
import { sessionScope } from '../src/access/scope-policy.ts'
import type { BotNames } from '../src/agents/resolve.ts'

const homes: string[] = []
afterEach(async () => { for (const h of homes.splice(0)) await rm(h, { recursive: true, force: true }) })
async function rig() {
  const home = await mkdtemp(join(tmpdir(), 'syai-people-'))
  homes.push(home)
  return { home, dir: authDir(home) }
}
const id32 = (c: string) => `agent_${c.repeat(32)}`
const BOTS: BotNames[] = [
  { name: 'helperbot', id: id32('a'), username: 'helperbot' },
  { name: 'gardenbot', id: id32('b'), username: 'gardenbot' },
  { name: 'oldbot', username: 'oldbot' }, // no BOT_ID yet
]
const NOW = 1_700_000_000_000

/** A device record and a person session for it, as step 3 mints them. */
async function withDevice(dir: string, personId: string, over: { token?: string; deviceId?: string; requestId?: string } = {}) {
  const token = over.token ?? `tok-${Math.random()}`
  const key = await digest(token)
  const deviceId = over.deviceId ?? `dev_${'a'.repeat(26)}`
  const requestId = over.requestId ?? 'ab'.repeat(16)
  const rec: PersonSessionRecord = { createdAt: NOW, expiresAt: Date.now() + 1e10, label: 'demo-phone', personId, deviceId, requestId, method: 'approved device', device: 'Chrome on Android' }
  await updateAuth(dir, s => ({
    ...s,
    devices: { ...s.devices, [deviceId]: { id: deviceId, name: 'demo-phone', device: 'Chrome on Android', createdAt: NOW, personId } },
    personSessions: { ...s.personSessions, [key]: rec },
  }))
  return { token, key, deviceId, requestId }
}

describe('ids and names', () => {
  test('newPersonId has the shape and is not repeated', () => {
    const ids = new Set(Array.from({ length: 200 }, newPersonId))
    expect(ids.size).toBe(200)
    for (const id of ids) expect(isPersonId(id)).toBe(true)
    expect(isPersonId('per_short')).toBe(false)
    expect(isPersonId('dev_' + 'a'.repeat(26))).toBe(false)
    expect(isPersonId(undefined)).toBe(false)
  })
  test('names are cleaned like device names', () => {
    expect(cleanPersonName('  Alex   B  ')).toBe('Alex B')
    expect(cleanPersonName('Alex\n<script>')).toBe('Alexscript')
    expect(cleanPersonName('x'.repeat(100))).toHaveLength(40)
    expect(cleanPersonName('')).toBe('')
    expect(cleanPersonName(42)).toBe('')
  })
})

describe('addPerson', () => {
  test('makes a member bound to the agents\' permanent ids', async () => {
    const { dir } = await rig()
    const r = await addPerson(dir, { name: 'Alex', agents: ['helperbot'] }, BOTS, NOW)
    expect(r.ok).toBe(true)
    if (!r.ok) throw new Error()
    expect(r.person).toMatchObject({ name: 'Alex', role: 'member', agents: [{ id: id32('a'), name: 'helperbot' }], createdAt: NOW, updatedAt: NOW })
    expect(isPersonId(r.person.id)).toBe(true)
    expect((await loadAuth(dir)).people?.[r.person.id]).toEqual(r.person)
    expect((await loadAuth(dir)).damaged).toBeUndefined()
  })
  test('refuses: no name, no agents, unknown agent, an agent with no BOT_ID, an agent on another computer', async () => {
    const { dir } = await rig()
    const err = async (input: { name: unknown; agents: unknown }) => { const r = await addPerson(dir, input, BOTS); return r.ok ? 'ok' : r.error }
    expect(await err({ name: '', agents: ['helperbot'] })).toContain('needs a name')
    expect(await err({ name: 'Alex', agents: [] })).toContain('at least one agent')
    expect(await err({ name: 'Alex', agents: ['nosuchbot'] })).toContain("unknown agent 'nosuchbot'")
    expect(await err({ name: 'Alex', agents: ['oldbot'] })).toContain('seeyourai update')
    expect(await err({ name: 'Alex', agents: ['helperbot@demo-host'] })).toContain('another computer')
    expect(await err({ name: 'Alex', agents: 'helperbot' })).toContain('list')
    expect(await err({ name: 'Alex', agents: [7] })).toContain('list')
    expect((await loadAuth(dir)).people ?? {}).toEqual({})
  })
  test('the same name twice, and the limits', async () => {
    const { dir } = await rig()
    expect((await addPerson(dir, { name: 'Alex', agents: ['helperbot'] }, BOTS)).ok).toBe(true)
    const dup = await addPerson(dir, { name: 'Alex', agents: ['gardenbot'] }, BOTS)
    expect(dup.ok).toBe(false)
    if (!dup.ok) expect(dup.status).toBe(409)
    // too many agents
    const many: BotNames[] = Array.from({ length: MAX_PERSON_AGENTS + 1 }, (_, i) => ({ name: `bot${i}`, id: id32((i % 10).toString()) + String(i), username: `bot${i}` }))
    const tooMany = await addPerson(dir, { name: 'Casey', agents: many.map(b => b.name) }, many)
    expect(tooMany.ok).toBe(false)
    // too many people
    await updateAuth(dir, s => ({ ...s, people: Object.fromEntries(Array.from({ length: MAX_PEOPLE }, (_, i) => { const id = newPersonId(); return [id, { id, name: `P${i}`, role: 'member' as const, agents: [], createdAt: 1, updatedAt: 1 }] })) }))
    const full = await addPerson(dir, { name: 'One more', agents: ['helperbot'] }, BOTS)
    expect(full.ok).toBe(false)
    if (!full.ok) expect(full.status).toBe(409)
  })
})

describe('updatePerson and findPerson', () => {
  test('rename and set agents; bumps updatedAt; duplicates refused', async () => {
    const { dir } = await rig()
    const a = await addPerson(dir, { name: 'Alex', agents: ['helperbot'] }, BOTS, NOW)
    const b = await addPerson(dir, { name: 'Robin', agents: ['gardenbot'] }, BOTS, NOW)
    if (!a.ok || !b.ok) throw new Error()
    const r = await updatePerson(dir, a.person.id, { name: 'Alex B', agents: ['helperbot', 'gardenbot'] }, BOTS, NOW + 5)
    expect(r.ok && r.person).toMatchObject({ name: 'Alex B', updatedAt: NOW + 5, agents: [{ name: 'helperbot' }, { name: 'gardenbot' }] })
    const dup = await updatePerson(dir, a.person.id, { name: 'Robin' }, BOTS)
    expect(dup.ok).toBe(false)
    const none = await updatePerson(dir, newPersonId(), { name: 'X' }, BOTS)
    expect(none.ok === false && none.status).toBe(404)
    expect((await updatePerson(dir, a.person.id, { name: '' }, BOTS)).ok).toBe(false)
    expect((await updatePerson(dir, a.person.id, { agents: ['nosuchbot'] }, BOTS)).ok).toBe(false)
    const state = await loadAuth(dir)
    expect(findPerson(state, a.person.id)).toMatchObject({ name: 'Alex B' })
    expect(findPerson(state, 'Robin')).toMatchObject({ id: b.person.id })
    expect(findPerson(state, 'nobody')).toBeUndefined()
  })
  test('two people with one name (made by hand) is ambiguous, never a guess', () => {
    const p = (id: string) => ({ id, name: 'Alex', role: 'member' as const, agents: [], createdAt: 1, updatedAt: 1 })
    expect(findPerson({ people: { a: p('a'), b: p('b') } }, 'Alex')).toEqual({ ambiguous: true })
  })
})

describe('agents are bound by BOT_ID', () => {
  const person = { agents: [{ id: id32('a'), name: 'helperbot' }, { id: id32('b'), name: 'gardenbot' }] }
  test('an agent made again under the same name has a new id and is not reached', () => {
    expect(personAgentsNow(person, BOTS)).toEqual(['helperbot', 'gardenbot'])
    const remade: BotNames[] = [{ name: 'helperbot', id: id32('c'), username: 'helperbot' }, BOTS[1]!]
    expect(personAgentsNow(person, remade)).toEqual(['gardenbot'])
    expect(personAgentsNow(person, [])).toEqual([])
    expect(personAgentsNow(person, [{ name: 'helperbot', username: 'helperbot' }])).toEqual([])
  })
  test('read from the bots folder of a home', async () => {
    const { home } = await rig()
    await mkdir(join(home, 'bots'), { recursive: true })
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_ID=${id32('a')}\n`)
    await writeFile(join(home, 'bots', 'gardenbot.env'), `BOT_ID=${id32('c')}\n`)
    expect(personAgentNamesNow(person, home)).toEqual(['helperbot'])
  })
})

describe('removePerson cascades', () => {
  test('the person, their devices, their sessions and their push subscriptions', async () => {
    const { dir } = await rig()
    const a = await addPerson(dir, { name: 'Alex', agents: ['helperbot'] }, BOTS)
    const b = await addPerson(dir, { name: 'Robin', agents: ['gardenbot'] }, BOTS)
    if (!a.ok || !b.ok) throw new Error()
    const phone = await withDevice(dir, a.person.id, { token: 't1', deviceId: `dev_${'a'.repeat(26)}`, requestId: '01'.repeat(16) })
    const tablet = await withDevice(dir, a.person.id, { token: 't2', deviceId: `dev_${'b'.repeat(26)}`, requestId: '02'.repeat(16) })
    const robins = await withDevice(dir, b.person.id, { token: 't3', deviceId: `dev_${'c'.repeat(26)}`, requestId: '03'.repeat(16) })
    const ownerToken = await createSession(dir, 'owner browser')
    expect(ownerToken).toBeTruthy()

    const subs = [
      { endpoint: 'https://push.example.com/1', session: phone.key },
      { endpoint: 'https://push.example.com/2', session: robins.key },
      { endpoint: 'https://push.example.com/3' },
    ]
    const store = { list: () => [...subs], remove: (e: string) => { const i = subs.findIndex(s => s.endpoint === e); if (i < 0) return false; subs.splice(i, 1); return true } }

    const gone = await removePerson(dir, a.person.id)
    expect(gone?.endedSessions).toBe(2)
    expect(new Set(gone?.endedKeys)).toEqual(new Set([phone.key, tablet.key]))
    expect(new Set(gone?.removedDevices)).toEqual(new Set([phone.deviceId, tablet.deviceId]))
    expect(dropPushFor(store, gone!.endedKeys)).toBe(1)
    expect(subs.map(s => s.endpoint)).toEqual(['https://push.example.com/2', 'https://push.example.com/3'])

    const state = await loadAuth(dir)
    expect(state.people?.[a.person.id]).toBeUndefined()
    expect(state.people?.[b.person.id]).toBeDefined()
    expect(Object.keys(state.devices)).toEqual([robins.deviceId])
    expect(Object.keys(state.personSessions ?? {})).toEqual([robins.key])
    expect(await sessionRecord(state, 't1')).toBeNull()
    expect(Object.keys(state.sessions)).toHaveLength(1) // the owner's own sign-in is untouched
    expect(await removePerson(dir, a.person.id)).toBeNull()
    expect(await removePerson(dir, 'not-an-id')).toBeNull()
  })
})

describe('person sessions are read through one helper', () => {
  test('sessionRecord finds one, as a member that can never read as an owner', async () => {
    const { dir } = await rig()
    const a = await addPerson(dir, { name: 'Alex', agents: ['helperbot'] }, BOTS)
    if (!a.ok) throw new Error()
    const d = await withDevice(dir, a.person.id, { token: 'person-token' })
    const state = await loadAuth(dir)
    const rec = await sessionRecord(state, 'person-token')
    expect(rec).toMatchObject({ person: true, personId: a.person.id, kind: 'device', scope: 'member' })
    expect(sessionScope(rec)).toBe('member')
    // even with the marker lost, the stored scope reads as no more than the lowest level
    expect(sessionScope({ scope: 'member' })).toBe('chat')
    expect(sessionScope({ ...rec, scope: undefined })).toBe('member') // `person` alone decides
    expect(await sessionRecord(state, 'person-token', Date.now() + 2e10)).toBeNull() // expired
    expect(await sessionRecord(state, 'other')).toBeNull()
    expect(anySession(state, d.key)?.person).toBe(true)
    expect(allSessions(state).map(([k]) => k)).toEqual([d.key])
  })
  test('a person session written into `sessions` is not one (and a stored member scope damages the file)', async () => {
    const { dir } = await rig()
    const key = await digest('sneaky')
    const state: AuthState = { ...(await loadAuth(dir)), sessions: { [key]: { createdAt: 1, expiresAt: NOW * 2, label: 'x', person: true, personId: 'per_x' } } }
    expect(anySession(state, key)).toBeUndefined()
    expect(await sessionRecord(state, 'sneaky')).toBeNull()
    await expect(saveAuth(dir, { ...state, sessions: { [key]: { createdAt: 1, expiresAt: 2, label: 'x', scope: 'member' } } })).rejects.toThrow('not a sign-in state')
  })
  test('sign-out, sign-out-everyone, removeDevice and revoke-by-handle all reach them', async () => {
    const { dir } = await rig()
    const a = await addPerson(dir, { name: 'Alex', agents: ['helperbot'] }, BOTS)
    if (!a.ok) throw new Error()
    const one = await withDevice(dir, a.person.id, { token: 'one', deviceId: `dev_${'a'.repeat(26)}`, requestId: '01'.repeat(16) })
    const two = await withDevice(dir, a.person.id, { token: 'two', deviceId: `dev_${'b'.repeat(26)}`, requestId: '02'.repeat(16) })
    const three = await withDevice(dir, a.person.id, { token: 'three', deviceId: `dev_${'c'.repeat(26)}`, requestId: '03'.repeat(16) })

    await revokeSession(dir, 'one')
    expect(Object.keys((await loadAuth(dir)).personSessions ?? {}).sort()).toEqual([three.key, two.key].sort())

    expect(await removeDevice(dir, two.deviceId)).toBe(1)
    expect(Object.keys((await loadAuth(dir)).personSessions ?? {})).toEqual([three.key])
    expect((await loadAuth(dir)).devices[two.deviceId]).toBeUndefined()

    expect(await revokeSessionByHandle(dir, three.requestId)).toBe(1)
    const after = await loadAuth(dir)
    expect(after.personSessions).toEqual({})
    expect(after.devices[three.deviceId]).toBeUndefined()
    expect(after.people?.[a.person.id]).toBeDefined() // the person stays

    await withDevice(dir, a.person.id, { token: 'four', deviceId: `dev_${'d'.repeat(26)}`, requestId: '04'.repeat(16) })
    expect(await revokeAllSessions(dir)).toBe(1)
    const last = await loadAuth(dir)
    expect(last.personSessions).toEqual({})
    expect(last.people?.[a.person.id]).toBeDefined()
    expect(one.token).toBe('one')
  })
  test('listSessions lists a person\'s device as a member, with the person', async () => {
    const { dir } = await rig()
    const a = await addPerson(dir, { name: 'Alex', agents: ['helperbot'] }, BOTS)
    if (!a.ok) throw new Error()
    const d = await withDevice(dir, a.person.id, { token: 'x' })
    const list = listSessions(await loadAuth(dir))
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ id: d.requestId, kind: 'device', scope: 'member', personId: a.person.id, name: 'demo-phone' })
    expect(sessionHandle(d.key, anySession(await loadAuth(dir), d.key)!)).toBe(d.requestId)
  })
})

describe('looksLikeState', () => {
  const alex = (over: object = {}) => ({ id: newPersonId(), name: 'Alex', role: 'member', agents: [{ id: id32('a'), name: 'helperbot' }], createdAt: 1, updatedAt: 1, ...over })
  const save = async (extra: object) => { const { dir } = await rig(); const base = await loadAuth(dir); await saveAuth(dir, { ...base, ...extra } as AuthState); return dir }
  test('accepts people and personSessions', async () => {
    const p = alex()
    const dir = await save({ people: { [p.id]: p }, personSessions: { k: { createdAt: 1, expiresAt: 2, label: 'x', personId: p.id, deviceId: 'dev_x', requestId: 'r', method: 'approved device' } } })
    expect((await loadAuth(dir)).damaged).toBeUndefined()
  })
  test('rejects damaged entries (the file would count as damaged)', async () => {
    for (const bad of [
      { people: { x: alex({ role: 'admin' }) } },
      { people: { x: alex({ name: 7 }) } },
      { people: { x: alex({ agents: [null] }) } },
      { people: { x: alex({ agents: 'helperbot' }) } },
      { people: { x: null } },
      { personSessions: { x: { createdAt: 1, expiresAt: 2, label: 'x' } } },
      { personSessions: { x: { createdAt: 1, expiresAt: 2, label: 'x', personId: 'p', deviceId: 'd', requestId: 'r', method: 'PIN' } } },
      { personSessions: [null] },
    ]) {
      const { dir } = await rig()
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'auth.json'), JSON.stringify({ enforce: true, ...bad }))
      expect([JSON.stringify(bad), (await loadAuth(dir)).damaged]).toEqual([JSON.stringify(bad), true])
    }
  })
})

// A copy of what an older daemon checks (access/auth-store looksLikeState and sessionScope, before people):
// unknown top-level keys are kept and ignored, sessions are read from `sessions` only, a session with no scope is Full or Owner.
describe('rollback: an older daemon reads this file', () => {
  const OLD_SCOPES = ['owner', 'full', 'no-terminal', 'chat']
  const oldLooksLikeState = (v: any): boolean => {
    const isObj = (x: unknown) => !!x && typeof x === 'object' && !Array.isArray(x)
    if (!isObj(v)) return false
    const sessionsOk = v.sessions === undefined || (isObj(v.sessions) && Object.values<any>(v.sessions).every(s => isObj(s) && typeof s.createdAt === 'number' && typeof s.expiresAt === 'number' && typeof s.label === 'string' && (s.scope === undefined || OLD_SCOPES.includes(s.scope))))
    const devicesOk = v.devices === undefined || (isObj(v.devices) && Object.values<any>(v.devices).every(d => isObj(d) && typeof d.id === 'string' && typeof d.name === 'string' && typeof d.device === 'string' && typeof d.createdAt === 'number'))
    return sessionsOk && devicesOk
  }
  const oldSessionRecord = async (state: any, token: string) => {
    const key = await digest(token)
    const s = Object.hasOwn(state.sessions ?? {}, key) ? state.sessions[key] : undefined
    return s && s.expiresAt > Date.now() ? s : null
  }

  test('a file holding a member device loads without damage, and the member\'s cookie matches no session', async () => {
    const { dir } = await rig()
    const a = await addPerson(dir, { name: 'Alex', agents: ['helperbot'] }, BOTS)
    if (!a.ok) throw new Error()
    await updateAuth(dir, s => ({ ...s, enforce: true }))
    const token = 'alex-phone-cookie'
    const key = await digest(token)
    await updateAuth(dir, s => ({
      ...s,
      devices: { ...s.devices, dev_x: { id: 'dev_x', name: 'demo-phone', device: 'Chrome on Android', createdAt: 1, personId: a.person.id } },
      personSessions: { [key]: { createdAt: Date.now(), expiresAt: Date.now() + 1e9, label: 'demo-phone', personId: a.person.id, deviceId: 'dev_x', requestId: 'ab'.repeat(16), method: 'approved device' } },
    }))
    const onDisk = JSON.parse(await readFile(join(dir, 'auth.json'), 'utf8'))
    expect(oldLooksLikeState(onDisk)).toBe(true)
    expect(await oldSessionRecord(onDisk, token)).toBeNull()
    // and the same file, today: the cookie is a member's
    expect((await sessionRecord(await loadAuth(dir), token))?.person).toBe(true)
  })
})

describe('whyNotRelaxSignIn', () => {
  test('names the member and the fix while a live member session exists, and is null otherwise', async () => {
    const { dir } = await rig()
    const a = await addPerson(dir, { name: 'Alex', agents: ['helperbot'] }, BOTS, NOW)
    if (!a.ok) throw new Error('person')
    expect(whyNotRelaxSignIn(await loadAuth(dir))).toBeNull()
    await withDevice(dir, a.person.id)
    const why = whyNotRelaxSignIn(await loadAuth(dir))!
    expect(why).toContain('Alex')
    expect(why).toContain('remove')
    // An expired session does not count.
    expect(whyNotRelaxSignIn(await loadAuth(dir), Date.now() + 1e11)).toBeNull()
    await removePerson(dir, a.person.id)
    expect(whyNotRelaxSignIn(await loadAuth(dir))).toBeNull()
  })
})

test('a person name is capped like a device name (a literal in people.ts: the two files import each other)', () => {
  expect(PERSON_NAME_MAX).toBe(DEVICE_NAME_MAX)
})
