// Access's front door (src/access/index.ts): what it promises, run on the real thing in a temp home.

import { describe, expect, test } from 'bun:test'
import { type RouteCtx, accessAt, appsAt, hasFullAccess, requireFull, requireOwner, requireOwnerSession, SESSION_COOKIE, sessionTokenOf } from '../src/access/index.ts'
import { createSession, saveAuth } from '../src/access/auth-store.ts'
import { mkdtempSync } from './tmp'

const home = () => mkdtempSync('access-door-')

describe('access at a home', () => {
  test('a new computer asks for no sign-in, and keeps its files in one folder', async () => {
    const a = accessAt(home())
    expect(await a.signInOn()).toBe(false)
    expect(await a.locked()).toBe(false)
    expect(a.dir).toMatch(/auth$/)
    expect((await a.state()).damaged).toBeUndefined()
  })

  test('the locked profile and a PIN turn sign-in on, and the Terminal switch is read each time', async () => {
    const a = accessAt(home())
    await saveAuth(a.dir, { ...(await a.state()), profile: 'locked', pinHash: 'x', terminal: true })
    expect([await a.signInOn(), await a.locked(), await a.terminalOn()]).toEqual([true, true, true])
    await saveAuth(a.dir, { ...(await a.state()), terminal: false })
    expect(await a.terminalOn()).toBe(false)
  })

  test('a session cookie names the session; who sent it is worked out from the sign-in file, never from the request', async () => {
    const a = accessAt(home())
    await saveAuth(a.dir, { ...(await a.state()), profile: 'locked', pinHash: 'x' })
    const token = (await createSession(a.dir, 'example sign-in'))!
    const req = new Request('http://localhost:4300/x', { headers: { cookie: `${SESSION_COOKIE}=${token}`, 'user-agent': 'Mozilla/5.0 (Macintosh)' } })
    expect(sessionTokenOf(req)).toBe(token)
    expect(await a.sessionHandleOf(req)).toMatch(/^[\w-]+$/)
    expect(await a.sessionHandleOf(new Request('http://localhost:4300/x'))).toBeNull()
    expect(await a.sessionHandleOf(new Request('http://localhost:4300/x', { headers: { cookie: `${SESSION_COOKIE}=not-a-session` } }))).toBeNull()
    const who = await a.callerOf(req, { via: 'session' })
    expect(who.via).toBe('this computer')
    // A request that only says it is relayed gets nothing from what it says.
    const forged = new Request('http://localhost:4300/x', { headers: { 'x-seeyourai-sender': JSON.stringify({ device: 'Owner laptop', role: 'owner' }) } })
    expect(await a.callerOf(forged, { via: 'loopback' })).toEqual({ device: 'relayed by another computer', auth: 'this computer' })
  })
})

describe('apps', () => {
  test('a token is shown once, reaches only the agents it was made for, and goes when revoked', async () => {
    const apps = appsAt(home())
    const made = await apps.create('notes', ['helperbot'])
    if (!made.ok) throw new Error(made.error)
    expect(made.token).toMatch(/^bhapp_/)
    expect((await apps.whoIs(`Bearer ${made.token}`))?.name).toBe('notes')
    expect(await apps.whoIs('Bearer bhapp_wrong')).toBeNull()
    expect(await apps.whoIs(undefined)).toBeNull()
    expect(await apps.forBot('helperbot')).toEqual(['notes'])
    expect(await apps.forBot('otherbot')).toEqual([])
    expect(await apps.addBot('notes', 'otherbot')).toMatchObject({ ok: true, changed: true })
    expect(await apps.addBot('notes', 'otherbot')).toMatchObject({ ok: true, changed: false })
    expect(await apps.removeBot('notes', 'helperbot')).toMatchObject({ ok: true, changed: true })
    expect((await apps.list()).apps.map(x => x.bots)).toEqual([['otherbot']])
    expect(await apps.revoke('notes')).toBe(true)
    expect(await apps.whoIs(`Bearer ${made.token}`)).toBeNull()
  })
  test('a bad name is refused', async () => {
    expect(await appsAt(home()).create('no spaces', ['helperbot'])).toMatchObject({ ok: false })
  })
})

describe('the gate answers', () => {
  const ctx = (o: Partial<RouteCtx>): RouteCtx => o
  test('a request no gate looked at counts as full; a device below full does not', () => {
    expect(hasFullAccess(undefined)).toBe(true)
    expect(requireFull(undefined)).toBeNull()
    expect(requireFull('login')?.status).toBe(403)
  })
  test('owner needs a signed-in session at the owner level, never the computer itself', async () => {
    expect(requireOwner(ctx({ access: 'full', via: 'session', scope: 'owner' }))).toBeNull()
    for (const c of [ctx({ access: 'full', via: 'loopback' }), ctx({ access: 'full', via: 'perimeter' }), ctx({ access: 'full', via: 'session', scope: 'full' }), ctx({})]) {
      const r = requireOwner(c)
      expect(r?.status).toBe(403)
      expect(((await r!.json()) as { reason: string }).reason).toBe('owner-only')
    }
    expect(requireOwnerSession(ctx({ access: 'full', via: 'session', scope: 'owner', signIn: true }))).toBeNull()
    expect(requireOwnerSession(ctx({ access: 'full', via: 'session', scope: 'owner', signIn: false }))?.status).toBe(403)
  })
})
