// At the computer itself (http://localhost, no proxy) an Owner sign-in counts for 12 hours, whatever the route (the rest
// is tests/everyday-owner.test.ts). Past that, the person is never left with less than a program here gets:
// a localhost sign-in too old keeps everything but Terminal-level and Owner (which ask to confirm), the
// sign-in routes and the one-time link always work, and a page in the address bar never gets raw JSON. The same
// cookie from anywhere else stays chat-level. Injected clock; temp homes.

import { afterEach, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { mkdtemp } from './tmp.ts'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { accessSummary } from '../src/access/access-routes.ts'
import { createSession, hashPassword, loadAuth, saveAuth } from '../src/access/auth-store.ts'
import { digest } from '../src/lib/core/secrets.ts'
import { createGate, STALE_LOCAL_SCOPE, type Admitted, type GateResult } from '../src/access/gate.ts'
import { WINDOW_HEADER } from '../src/access/window-key.ts'
import { FRESH_PROOF_MS, LOCAL_WINDOW_MS } from '../src/access/scope-policy.ts'
import { ACCESS_CHANGED, ACCESS_UNKNOWN, accessFrom, showSignOut, showUnlock } from '../src/ui/access-state.ts'
import { askOwnerSignIn, finishOwnerSignIn, refusalFromAccess } from '../src/ui/owner-signin.ts'

const dirs: string[] = []
const home = async () => { const d = await mkdtemp(join(tmpdir(), 'sya-lhowner-')); dirs.push(d); return d }
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })

const T0 = 1_800_000_000_000
const STALE = FRESH_PROOF_MS + 60_000
/** Past the 12-hour window at the computer (the session itself lasts 30 days here, so it is still a session). */
const PAST = LOCAL_WINDOW_MS + 60 * 60_000

/** The window key this test dashboard holds (the session stores its digest). */
const KEY = 'k'.repeat(43)
type Setup = { profile?: 'locked' | 'home'; pin?: boolean; meta?: Record<string, unknown>; age?: number; ttlMs?: number; cookie?: boolean; trustLoopback?: boolean }

async function setUp(o: Setup = {}) {
  const dir = await home()
  await saveAuth(dir, { ...(await loadAuth(dir)), profile: o.profile ?? 'locked', ...(o.pin === false ? {} : { pinHash: await hashPassword('482913') }) })
  const cookie = o.cookie === false ? undefined : (await createSession(dir, 'PIN', { now: T0, ttlMs: o.ttlMs ?? 12 * 3600_000, meta: { method: 'PIN', local: true, windowDigest: await digest(KEY), ...o.meta } as never }))!
  const gate = createGate({ authDirPath: dir, peerAccess: { trustLoopback: o.trustLoopback ?? true } as never, loginOnly: { cidrs: [] }, tokenOf: () => cookie, verifyHost: async () => ({ kind: 'unknown' }), logRefusal: () => {}, log: () => {}, now: () => T0 + (o.age ?? STALE) })
  // The browser at the computer itself: loopback peer, localhost Host, its own Origin.
  const local = (method: string, path: string, headers: Record<string, string> = {}) => {
    const r = new Request(`http://localhost:4300${path}`, { method, headers: { host: 'localhost:4300', origin: 'http://localhost:4300', 'user-agent': 'Mozilla/5.0', [WINDOW_HEADER]: KEY, ...headers } })
    return gate(r, new URL(r.url), '127.0.0.1')
  }
  // The same cookie from another computer on the network.
  const remote = (method: string, path: string) => {
    const r = new Request(`http://demo-host:4300${path}`, { method, headers: { host: 'demo-host:4300', origin: 'http://demo-host:4300', 'user-agent': 'Mozilla/5.0' } })
    return gate(r, new URL(r.url), '100.64.0.9')
  }
  return { dir, local, remote }
}

const admitted = (g: GateResult): g is Admitted => !('response' in g)
const status = (g: GateResult) => ('response' in g ? g.response.status : 'admitted')
const reason = async (g: GateResult) => ('response' in g ? ((await g.response.clone().json().catch(() => ({}))) as { reason?: string }).reason : undefined)

describe('Locked: a localhost sign-in past the 12-hour window, at the computer itself', () => {
  test('keeps No Terminal: the pages and actions the trimmed menu hid all answer', async () => {
    const t = await setUp({ age: PAST, ttlMs: 30 * 24 * 3600_000 })
    // (GET /api/access is an everyday owner route, tests/everyday-owner.test.ts: it is read here with another page's read.)
    const devices = await t.local('GET', '/api/devices')
    expect(admitted(devices) && devices.scope).toBe(STALE_LOCAL_SCOPE)
    for (const [m, p] of [['GET', '/api/devices'], ['GET', '/api/setup/checks'], ['POST', '/api/new-bot'], ['POST', '/api/schedules/change'], ['POST', '/api/bot/helperbot/restart'], ['POST', '/api/harness/update']] as const) {
      expect(`${m} ${p} ${status(await t.local(m, p))}`).toBe(`${m} ${p} admitted`)
    }
  })

  test('Terminal-level and Owner routes ask to confirm it is you (the page opens its sign-in sheet)', async () => {
    const t = await setUp({ age: PAST, ttlMs: 30 * 24 * 3600_000 })
    for (const [m, p] of [['POST', '/api/bot/helperbot/send-command'], ['POST', '/mcp'], ['POST', '/api/devices/approve'], ['POST', '/api/access/terminal']] as const) {
      const g = await t.local(m, p)
      expect(status(g)).toBe(403)
      expect(await reason(g)).toBe('confirm-it-is-you')
    }
  })

  test('the same cookie from another computer stays chat-level', async () => {
    const t = await setUp({ profile: 'locked' })
    // Sign-in on, from the network: the session is all it has.
    const g = await t.remote('POST', '/api/schedules/change')
    expect(status(g)).toBe(403)
    const access = await t.remote('GET', '/api/access')
    expect(admitted(access) && access.scope).toBe('chat')
  })

  test('with this machine not trusted (SEEYOURAI_TRUST_LOOPBACK=0) the cookie stays chat-level: a local program could replay it', async () => {
    const t = await setUp({ trustLoopback: false })
    const access = await t.local('GET', '/api/access')
    expect(admitted(access) && access.scope).toBe('chat')
    expect(status(await t.local('POST', '/api/schedules/change'))).toBe(403)
  })

  test('forwarded by a proxy here (Tailscale Serve, a reverse proxy) with Host: localhost, it is not the computer itself: chat-level', async () => {
    const headers: Record<string, string>[] = [{ 'x-forwarded-for': '100.64.0.9' }, { 'tailscale-user-login': 'someone@example.com' }]
    for (const header of headers) {
      const t = await setUp()
      const access = await t.local('GET', '/api/access', header)
      expect(`${Object.keys(header)[0]} ${admitted(access) && access.scope}`).toBe(`${Object.keys(header)[0]} chat`)
      expect(status(await t.local('POST', '/api/schedules/change', header))).toBe(403)
    }
  })

  test('never more than the sign-in gave: a Chat only session stays Chat only', async () => {
    const t = await setUp({ meta: { scope: 'chat' } })
    const access = await t.local('GET', '/api/access')
    expect(admitted(access) && access.scope).toBe('chat')
  })

  test('a fresh localhost sign-in is Owner, as before', async () => {
    const t = await setUp({ age: 60_000 })
    const access = await t.local('GET', '/api/access')
    expect(admitted(access) && access.scope).toBe('owner')
    expect(status(await t.local('POST', '/api/access/terminal'))).toBe('admitted')
  })
})

describe('signing in again is never refused for the session a browser holds', () => {
  test('the one-time link from `seeyourai auth browser`, its sign-in and the sign-in routes pass the gate with a stale cookie', async () => {
    const t = await setUp({ meta: { scope: 'chat' } })
    const token = 'A'.repeat(43)
    for (const [m, p] of [['GET', `/auth/local/${token}`], ['POST', `/auth/local/${token}/signin`], ['POST', '/auth/pin'], ['POST', '/auth/password'], ['POST', '/auth/login/begin'], ['GET', '/auth/state'], ['POST', '/auth/logout'], ['GET', '/login']] as const) {
      expect(`${m} ${p} ${status(await t.local(m, p, { accept: 'text/html' }))}`).toBe(`${m} ${p} admitted`)
    }
  })

  test('adding a passkey is not signing in: still refused for a stale session', async () => {
    const t = await setUp()
    expect(status(await t.local('POST', '/auth/register/begin'))).toBe(403)
  })

  test('the one-time link is for the computer itself only: from the network it is not let past a chat-level session', async () => {
    const t = await setUp()
    expect(status(await t.remote('GET', `/auth/local/${'A'.repeat(43)}`))).toBe(403)
  })
})

describe('a page loaded in the address bar never gets raw JSON', () => {
  test('a stale session refused a page: to the sign-in page, which asks to confirm', async () => {
    const t = await setUp({ meta: { scope: 'chat' } })
    const g = await t.local('GET', '/api/terminal', { accept: 'text/html', 'sec-fetch-mode': 'navigate' })
    expect(status(g)).toBe(302)
    const at = (g as { response: Response }).response.headers.get('location')!
    expect(at.startsWith('/login?next=%2Fapi%2Fterminal')).toBe(true)
    expect(at).toContain('confirm=1')
  })

  test('sign-in required and nothing set up yet: still the sign-in page (it says what to set up), not JSON', async () => {
    const t = await setUp({ pin: false, cookie: false })
    const g = await t.local('GET', '/machines', { accept: 'text/html', 'sec-fetch-mode': 'navigate' })
    expect(status(g)).toBe(302)
    expect((g as { response: Response }).response.headers.get('location')).toBe('/login?next=%2Fmachines')
  })

  test('an API call still gets its JSON refusal', async () => {
    const t = await setUp({ meta: { scope: 'chat' } })
    const g = await t.local('GET', '/api/terminal', { accept: 'application/json' })
    expect(status(g)).toBe(403)
  })
})

describe('Home (sign-in off): a cookie never leaves the computer itself with less than no cookie', () => {
  test('a stale localhost session (below Owner, so no window) is let in as the network lets everyone here in', async () => {
    const t = await setUp({ profile: 'home', meta: { scope: 'full' } })
    const g = await t.local('GET', '/api/devices')
    expect(status(g)).toBe('admitted')
    expect(admitted(g) && g.via).toBe('perimeter')
    expect(admitted(g) && g.scope).toBeUndefined()
  })

  test('/api/access (an everyday owner route): the Owner it signed in as, with Sign out; the owner\'s switches are not greyed', async () => {
    const t = await setUp({ profile: 'home' })
    const g = await t.local('GET', '/api/access')
    if (!admitted(g)) throw new Error('refused')
    expect(g.via).toBe('session')
    const a = accessSummary(await loadAuth(t.dir), { ...g, peerIp: '127.0.0.1' } as never, {})
    expect(a.session).toBe(true)
    expect(a.scope).toBe('owner')
    expect(a.owner).toBe(true)
    expect(showSignOut(accessFrom(a))).toBe(true)
  })

  test('a Chat only session at the computer itself likewise; a fresh Owner one stays the owner', async () => {
    const chat = await setUp({ profile: 'home', meta: { scope: 'chat' }, age: 60_000 })
    const g = await chat.local('POST', '/api/schedules/change')
    expect(admitted(g) && g.via).toBe('perimeter')
    const owner = await setUp({ profile: 'home', age: 60_000 })
    const o = await owner.local('GET', '/api/access')
    expect(admitted(o) && o.via).toBe('session')
    expect(admitted(o) && o.scope).toBe('owner')
  })
})

describe('the menu: unlock full access and Sign out', () => {
  test('/api/access says whether there is a session', async () => {
    const t = await setUp({ age: 60_000 })
    const g = await t.local('GET', '/api/access')
    if (!admitted(g)) throw new Error('refused')
    const a = accessSummary(await loadAuth(t.dir), { ...g, peerIp: '127.0.0.1' } as never, {})
    expect(a.session).toBe(true)
    // Without a cookie: no session to sign out of.
    expect(accessSummary(await loadAuth(t.dir), { access: 'full', via: 'perimeter', signIn: false }, {}).session).toBe(false)
  })

  test('unlock shows whenever this browser is not the owner now; Sign out whenever there is a session', () => {
    expect(showUnlock(ACCESS_UNKNOWN)).toBe(false)
    expect(showSignOut(ACCESS_UNKNOWN)).toBe(false)
    const stale = accessFrom({ scope: 'no-terminal', owner: false, session: true, pin: true, password: false, passkeys: 0 })
    expect(showUnlock(stale)).toBe(true)
    expect(showSignOut(stale)).toBe(true)
    const noCookie = accessFrom({ scope: 'full', owner: false, session: false, pin: true, password: false, passkeys: 0 })
    expect(showUnlock(noCookie)).toBe(true)
    expect(showSignOut(noCookie)).toBe(false)
    const owner = accessFrom({ scope: 'owner', owner: true, session: true, pin: true, password: false, passkeys: 1 })
    expect(showUnlock(owner)).toBe(false)
    expect(showSignOut(owner)).toBe(true)
  })

  test('unlock offers what this computer has, PIN included at localhost', () => {
    const a = accessFrom({ scope: 'no-terminal', owner: false, session: true, pin: true, password: false, passkeys: 1, remoteSignIn: { pin: false, password: false } })
    expect(refusalFromAccess(a, 'unlock full access', true).methods).toEqual(['passkey', 'pin'])
    expect(refusalFromAccess(a, 'unlock full access', false).methods).toEqual(['passkey'])
  })

  test('a successful sign-in in the sheet tells every reader of /api/access to ask again (no reload)', async () => {
    let heard = 0
    const target = new EventTarget()
    const g = globalThis as { dispatchEvent?: (e: Event) => boolean }
    const before = g.dispatchEvent
    g.dispatchEvent = e => target.dispatchEvent(e)
    target.addEventListener(ACCESS_CHANGED, () => { heard++ })
    try {
      const a = accessFrom({ scope: 'no-terminal', owner: false, session: true, pin: true, password: false, passkeys: 0 })
      const done = askOwnerSignIn(refusalFromAccess(a, 'unlock full access', true))
      finishOwnerSignIn(true)
      expect(await done).toBe(true)
      expect(heard).toBe(1)
      const closed = askOwnerSignIn(refusalFromAccess(a, 'unlock full access', true))
      finishOwnerSignIn(false)
      expect(await closed).toBe(false)
      expect(heard).toBe(1)
    } finally { g.dispatchEvent = before }
  })
})

describe('the Account row line', () => {
  test('says how this browser is signed in', async () => {
    const { accountLine } = await import('../src/ui/access-state.ts')
    const base = { pin: true, password: false, passkeys: 0 }
    expect(accountLine(accessFrom({ ...base, scope: 'owner', owner: true, session: true }))).toBe('Owner')
    expect(accountLine(accessFrom({ ...base, scope: 'full', owner: false, session: true, signedInWith: 'PIN' }))).toBe('Signed in · PIN')
    expect(accountLine(accessFrom({ ...base, scope: 'full', owner: false, session: true, signedInWith: 'passkey' }))).toBe('Signed in · passkey')
    expect(accountLine(accessFrom({ ...base, scope: 'full', owner: false, session: false }))).toBe('Not signed in')
    expect(accountLine({ ...accessFrom({ ...base, scope: 'full', owner: false, session: false }), local: true })).toBe('This computer')
  })
})
