// Set a PIN, change it, and require sign-in, in place in the dashboard (no terminal step):
// the first PIN only at the computer itself (or by an owner), never by a visitor on the network.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { needs } from './helpers/capabilities.ts'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { accessRoutes } from '../src/commands/access-routes.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { authDir, hashPassword, loadAuth, signInMode, updateAuth, verifyPassword } from '../src/lib/access/auth-store.ts'
import { createPinGuard } from '../src/lib/access/pin-guard.ts'
import { get, post, DEVICE, withDaemon } from './fixtures/live-daemon.ts'
import { accessFrom, pinOffer, requireSwitch } from '../src/ui/access-state.ts'
import { newPinProblem, ownerRefusalOf, refusalFromAccess, sheetNote } from '../src/ui/owner-signin.ts'

const dirs: string[] = []
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })
const NOW = 1_700_000_000_000
const NEW_PIN = '739204'

async function home(pin: string | null) {
  const h = await mkdtemp(join(tmpdir(), 'sya-setpin-'))
  dirs.push(h)
  if (pin) await updateAuth(authDir(h), async s => ({ ...s, pinHash: await hashPassword(pin) }))
  return h
}
const BROWSER = { origin: 'http://127.0.0.1:4300', host: '127.0.0.1:4300' }
const call = (h: string, path: string, ctx: RouteCtx, body: unknown, headers: Record<string, string> = BROWSER, extra: Partial<Parameters<typeof accessRoutes>[3]> = {}) => {
  const req = new Request(`http://127.0.0.1:4300${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } })
  return accessRoutes(req, new URL(req.url), ctx, { seeyouraiHome: h, log: () => {}, now: () => NOW, ...extra })
}
const owner: RouteCtx = { access: 'full', via: 'session', signIn: false, scope: 'owner', peerIp: '100.64.0.7', proofAt: NOW }
const stale: RouteCtx = { ...owner, proofAt: NOW - 10 * 60_000 }
const nothingSet = { methods: [], setUp: { pin: false, password: false, passkeys: 0 }, text: 'Nothing to sign in with is set up on this computer yet.' }
const atComputer: RouteCtx = { access: 'full', via: 'perimeter', signIn: false, atComputer: true, signInHave: nothingSet }
const network: RouteCtx = { access: 'full', via: 'perimeter', signIn: false, signInHave: nothingSet }

describe('the first PIN', () => {
  test('a visitor on the network with no session cannot set it (403), and nothing is written', async () => {
    const h = await home(null)
    const r = (await call(h, '/api/access/pin', network, { pin: NEW_PIN }))!
    expect(r.status).toBe(403)
    expect((await loadAuth(authDir(h))).pinHash).toBeNull()
  })
  needs('listen').test('over a live daemon: refused from another device, set at the computer itself, and then it signs in', async () => {
    await withDaemon({ pin: false, ...DEVICE }, async h => {
      expect((await post(`${h.http}/api/access/pin`, { pin: NEW_PIN })).status).toBe(403)
      expect((await post(`${h.http}/auth/pin`, { pin: NEW_PIN })).status).not.toBe(200)
    })
    await withDaemon({ pin: false }, async h => {
      const info = (await (await get(`${h.http}/api/access`)).json()) as { atComputer: boolean; pin: boolean }
      expect(info).toMatchObject({ atComputer: true, pin: false })
      const origin = { origin: h.http }
      // A plain program (no Origin), another site's page, and a forwarded caller are all refused.
      expect((await post(`${h.http}/api/access/pin`, { pin: NEW_PIN })).status).toBe(403)
      expect((await post(`${h.http}/api/access/pin`, { pin: NEW_PIN }, { origin: 'https://evil.example.com' })).status).toBe(403)
      expect((await post(`${h.http}/api/access/pin`, { pin: NEW_PIN }, { ...origin, 'x-forwarded-for': '100.64.0.9' })).status).toBe(403)
      expect((await post(`${h.http}/api/access/pin`, { pin: NEW_PIN }, { ...origin, 'tailscale-user-login': 'someone@example.com' })).status).toBe(403)
      expect((await post(`${h.http}/api/access/pin`, { pin: '123456' }, origin)).status).toBe(400)
      const set = await post(`${h.http}/api/access/pin`, { pin: NEW_PIN }, origin)
      expect(set.status).toBe(200)
      expect(await set.json()).toMatchObject({ ok: true, pin: true })
      expect((await post(`${h.http}/auth/pin`, { pin: NEW_PIN })).status).toBe(200)
      expect((await post(`${h.http}/auth/pin`, { pin: '482914' })).status).toBe(403)
      // A PIN exists now: the computer by itself can no longer replace it.
      expect((await post(`${h.http}/api/access/pin`, { pin: '908172' }, origin)).status).toBe(403)
    })
  }, 30_000)
  test('with another way in already set up, even the computer itself must sign in first', async () => {
    const h = await home(null)
    await updateAuth(authDir(h), async s => ({ ...s, passwordHash: await hashPassword('correct horse battery') }))
    expect((await call(h, '/api/access/pin', atComputer, { pin: NEW_PIN }))!.status).toBe(403)
  })
  test('a computer that has only the Touch ID (local) passkey is not "nothing set up"', async () => {
    const h = await home(null)
    await updateAuth(authDir(h), s => ({ ...s, credentials: [{ id: 'k', publicKeySpki: 'p', algorithm: -7, label: 'Touch ID', createdAt: 1, lastUsedAt: null, signCount: 0, localOnly: true as const }] }))
    expect((await call(h, '/api/access/pin', atComputer, { pin: NEW_PIN }))!.status).toBe(403)
    expect((await loadAuth(authDir(h))).pinHash).toBeNull()
  })
  test('two at once: one wins, the other is told a way in was just set up', async () => {
    const h = await home(null)
    const rs = await Promise.all([call(h, '/api/access/pin', atComputer, { pin: NEW_PIN }), call(h, '/api/access/pin', atComputer, { pin: '261840' })])
    expect(rs.map(r => r!.status).sort()).toEqual([200, 409])
  })
  test('an owner (fresh sign-in) may set it; an old sign-in must confirm first', async () => {
    const h = await home(null)
    expect((await call(h, '/api/access/pin', stale, { pin: NEW_PIN }))!.status).toBe(403)
    expect((await call(h, '/api/access/pin', owner, { pin: NEW_PIN }))!.status).toBe(200)
    expect(await verifyPassword(NEW_PIN, (await loadAuth(authDir(h))).pinHash)).toBe(true)
  })
})

describe('change the PIN', () => {
  test('needs the current PIN or a fresh sign-in; never a visitor', async () => {
    const h = await home('482917')
    expect((await call(h, '/api/access/pin', network, { pin: NEW_PIN, current: '482917' }))!.status).toBe(403)
    expect((await call(h, '/api/access/pin', atComputer, { pin: NEW_PIN }))!.status).toBe(403)
    const r = (await call(h, '/api/access/pin', stale, { pin: NEW_PIN }))!
    expect(r.status).toBe(403)
    expect(((await r.json()) as { reason: string }).reason).toBe('confirm-it-is-you')
    expect((await call(h, '/api/access/pin', stale, { pin: NEW_PIN, current: '000000' }))!.status).toBe(403)
    expect(await verifyPassword('482917', (await loadAuth(authDir(h))).pinHash)).toBe(true)
    expect((await call(h, '/api/access/pin', stale, { pin: NEW_PIN, current: '482917' }))!.status).toBe(200)
    expect(await verifyPassword(NEW_PIN, (await loadAuth(authDir(h))).pinHash)).toBe(true)
    expect((await call(h, '/api/access/pin', owner, { pin: '261840' }))!.status).toBe(200)
  })
  test('wrong current PINs are counted like /auth/pin: the guard locks, and a right one is then refused too', async () => {
    const h = await home('482917')
    const pinGuard = createPinGuard({ log: () => {} })
    const guarded = (current: string) => call(h, '/api/access/pin', stale, { pin: NEW_PIN, current }, BROWSER, { pinGuard, placeIp: '203.0.113.9' })
    const seen: number[] = []
    for (let i = 0; i < 5; i++) seen.push((await guarded('000000'))!.status)
    expect(seen).toEqual([403, 403, 403, 403, 429])
    expect((await guarded('482917'))!.status).toBe(429)
    expect(await verifyPassword('482917', (await loadAuth(authDir(h))).pinHash)).toBe(true)
  })
  test('changing the PIN ends the other PIN sign-ins and keeps this one', async () => {
    const h = await home('482917')
    const rec = (method: string) => ({ createdAt: NOW, expiresAt: NOW + 1e9, label: method, method })
    await updateAuth(authDir(h), s => ({ ...s, sessions: { mine: rec('PIN'), other: rec('PIN'), pw: rec('password') } }))
    expect((await call(h, '/api/access/pin', { ...owner, sessionKey: 'mine' }, { pin: NEW_PIN, current: '482917' }))!.status).toBe(200)
    expect(Object.keys((await loadAuth(authDir(h))).sessions).sort()).toEqual(['mine', 'pw'])
  })
  test('a weak PIN is refused', async () => {
    const h = await home('482917')
    for (const pin of ['111111', '12345', 'abcdef', 482917]) expect([pin, (await call(h, '/api/access/pin', owner, { pin }))!.status]).toEqual([pin, 400])
  })
})

describe('the Require sign-in switch', () => {
  test('refuses with nothing set up, works with a PIN', async () => {
    const none = await home(null)
    const r = (await call(none, '/api/access/require-signin', owner, { on: true }))!
    expect(r.status).toBe(409)
    expect(((await r.json()) as { reason: string }).reason).toBe('no-credential')
    expect(signInMode(await loadAuth(authDir(none)))).toBe('off')
    const withPin = await home('482917')
    expect((await call(withPin, '/api/access/require-signin', owner, { on: true }))!.status).toBe(200)
    expect(signInMode(await loadAuth(authDir(withPin)))).toBe('on')
  })
  test('set a PIN, then switch on, all in place', async () => {
    const h = await home(null)
    expect((await call(h, '/api/access/pin', atComputer, { pin: NEW_PIN }))!.status).toBe(200)
    expect((await call(h, '/api/access/require-signin', owner, { on: true }))!.status).toBe(200)
  })
})

describe('the page', () => {
  const none = { pin: false, password: false, passkeys: 0 }
  test('the sign-in sheet offers Set a PIN, not a terminal command, at the computer itself with nothing set up', async () => {
    const r = (await call(await home(null), '/api/access/profile', atComputer, { profile: 'home' }))!
    const refusal = ownerRefusalOf(r.status, await r.json())!
    expect(refusal.canSetPin).toBe(true)
    expect(sheetNote(refusal, [])).not.toContain('seeyourai auth pin')
    expect(sheetNote(refusal, [])).toContain('Choose a PIN here')
    expect(refusalFromAccess({ ...none, atComputer: true }, 'x', true).canSetPin).toBe(true)
    // Another device, or something already set up: no.
    expect(refusalFromAccess({ ...none, atComputer: false }, 'x', false).canSetPin).toBe(false)
    expect(refusalFromAccess({ ...none, pin: true, atComputer: true }, 'x', true).canSetPin).toBe(false)
    const net = (await call(await home(null), '/api/access/profile', network, { profile: 'home' }))!
    expect(ownerRefusalOf(net.status, await net.json())!.canSetPin).toBe(false)
  })
  test('the Access page offers set, change, or waits', () => {
    expect(pinOffer({ ...none, owner: false, atComputer: true })).toBe('set')
    expect(pinOffer({ ...none, owner: true })).toBe('set')
    expect(pinOffer({ ...none, owner: false, atComputer: false })).toBe('wait')
    expect(pinOffer({ ...none, pin: true, owner: true })).toBe('change')
    expect(pinOffer({ ...none, pin: true, owner: false, atComputer: true })).toBe('wait')
    expect(accessFrom({ owner: false, atComputer: true }).atComputer).toBe(true)
  })
  test('the switch says on, ready, or set a PIN first', () => {
    expect(requireSwitch({ ...none, signIn: 'off' })).toBe('needs-pin')
    expect(requireSwitch({ ...none, pin: true, signIn: 'watch' })).toBe('ready')
    expect(requireSwitch({ ...none, pin: true, signIn: 'on' })).toBe('on')
  })
  test('the new PIN boxes', () => {
    expect(newPinProblem('739204', '739204')).toBeNull()
    expect(newPinProblem('739204', '739205')).toContain('not the same')
    expect(newPinProblem('73', '73')).toContain('6 to 12')
  })
})
