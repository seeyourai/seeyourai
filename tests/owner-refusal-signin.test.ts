// "Only the owner can change this" tells you what this computer can sign in with, the page opens
// a sign-in sheet there, and the action runs again once signed in. No access rule changes: this
// computer by itself is still never the owner.

import { describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { requireOwner, requireOwnerSession } from '../src/commands/route-kit.ts'
import { ownerAsk } from '../src/commands/auth.ts'
import { signInHave } from '../src/lib/access/sign-in-have.ts'
import { actionFor, askOwnerSignIn, finishOwnerSignIn, offeredMethods, ownerRefusalOf, pageIsLocal, pinOnlyAtComputer, refusalFromAccess, sheetNote, signInWith } from '../src/ui/owner-signin.ts'
import { get, post, signIn, withDaemon, PIN } from './fixtures/live-daemon.ts'

const state = (o: { pin?: boolean; password?: boolean; passkeys?: number; remote?: { pin?: boolean; password?: boolean } } = {}) => ({
  pinHash: o.pin ? 'x' : null,
  passwordHash: o.password ? 'x' : null,
  credentials: Array.from({ length: o.passkeys ?? 0 }, () => ({}) as never),
  remoteSignIn: o.remote,
})

describe('what this computer has, in words', () => {
  test('no PIN: it says so and points at the password', () => {
    const h = signInHave(state({ password: true }), true)
    expect(h.methods).toEqual(['password'])
    expect(h.text).toBe('No PIN or passkey is set on this computer; use your password.')
  })
  test('nothing set up: how to set one up at this computer', () => {
    const h = signInHave(state(), true)
    expect(h.methods).toEqual([])
    expect(h.text).toContain('seeyourai auth pin')
  })
  test('a PIN that only works at this computer is not offered to another device', () => {
    expect(signInHave(state({ pin: true, password: true }), false).methods).toEqual([])
    expect(signInHave(state({ pin: true, password: true }), true).methods).toEqual(['pin', 'password'])
    expect(signInHave(state({ pin: true, passkeys: 1, remote: { pin: true } }), false).methods).toEqual(['passkey', 'pin'])
  })
})

describe('the refusal carries it', () => {
  test('requireOwner and requireOwnerSession both say which methods exist', async () => {
    const have = signInHave(state({ password: true }), true)
    const ctx = { access: 'full' as const, via: 'loopback' as const, signIn: true, signInHave: have }
    for (const r of [requireOwner(ctx)!, requireOwnerSession(ctx)!]) {
      expect(r.status).toBe(403)
      const b = (await r.json()) as { reason: string; error: string; signIn: { methods: string[]; text: string } }
      expect(b.signIn.methods).toEqual(['password'])
      expect(b.error).toContain('No PIN or passkey is set on this computer; use your password.')
    }
  })
  test('the page reads it, and only owner refusals', () => {
    const body = { error: 'e', reason: 'owner-only', signIn: { methods: ['pin', 'passkey'], setUp: { pin: true, password: false, passkeys: 1 }, text: 't' } }
    const r = ownerRefusalOf(403, body)!
    expect(offeredMethods(r, { passkeys: false })).toEqual(['pin'])
    expect(offeredMethods(r, { passkeys: true })).toEqual(['pin', 'passkey'])
    expect(ownerRefusalOf(403, { error: 'x', reason: 'scope-denied' })).toBeNull()
    expect(ownerRefusalOf(401, body)).toBeNull()
    const none = ownerRefusalOf(403, { reason: 'owner-only', signIn: { methods: [], setUp: { pin: false, password: false, passkeys: 0 }, text: '' } })!
    expect(sheetNote(none, [])).toContain('seeyourai auth pin')
  })
})

describe('the sheet', () => {
  const body = { reason: 'owner-only', signIn: { methods: ['pin'], setUp: { pin: true, password: false, passkeys: 0 }, text: 't' } }
  test('names the action, from the route', () => {
    expect(ownerRefusalOf(403, body, actionFor('/api/devices/approve'))!.action).toBe('approve this device')
    expect(actionFor('/api/unknown')).toBe('do this')
  })
  test('only the action the person triggered is retried; another refused call is not carried along', async () => {
    const mine = ownerRefusalOf(403, body, 'approve this device')!
    const other = ownerRefusalOf(403, body, 'switch Terminal on or off')!
    const first = askOwnerSignIn(mine)
    expect(await askOwnerSignIn(other)).toBe(false)
    const same = askOwnerSignIn(mine)
    finishOwnerSignIn(true)
    expect([await first, await same]).toEqual([true, true])
  })
  test('from another device, a PIN or password that is only for this computer is not offered', () => {
    const a = { pin: true, password: true, passkeys: 0 }
    expect(refusalFromAccess(a, 'x', false).methods).toEqual([])
    expect(refusalFromAccess({ ...a, remoteSignIn: { pin: true, password: false } }, 'x', false).methods).toEqual(['pin'])
    expect(refusalFromAccess(a, 'x', true).methods).toEqual(['pin', 'password'])
    expect(pageIsLocal('localhost')).toBe(true)
    expect(pageIsLocal('demo-host.example.net')).toBe(false)
  })
  test('a wrong PIN says PIN, a wrong password says password', async () => {
    const fail = (error: string) => (async () => new Response(JSON.stringify({ error }), { status: 403 })) as unknown as typeof fetch
    await expect(signInWith('pin', '123456', fail('wrong PIN'))).rejects.toThrow('That PIN is not right.')
    await expect(signInWith('password', 'nope', fail('incorrect'))).rejects.toThrow('That password is not right.')
  })
})

describe('the terminal prompt names what is set', () => {
  test('no PIN: the question says so', () => {
    const a = ownerAsk({ pinHash: null, passwordHash: 'x', recoveryHash: 'y' })
    expect(a.said).toBe('No PIN is set on this computer. Your password or recovery code, to confirm it is you')
    expect(ownerAsk({ pinHash: 'x', passwordHash: 'x', recoveryHash: null }).said).toBe('Your PIN or password, to confirm it is you')
  })
})

needs('listen').describe('end to end, on a real daemon', () => {
  // This machine by itself is trusted for everything BUT being the owner.
  const LOCAL = { peerAccess: { allowAny: true, trustLoopback: true } }

  test('refused with the methods, signed in, then the same action works', async () => {
    await withDaemon({ mode: 'on', ...LOCAL }, async h => {
      const refused = await post(`${h.http}/api/access/terminal`, { on: true })
      expect(refused.status).toBe(403)
      const b = (await refused.json()) as { reason: string; signIn: { methods: string[]; text: string } }
      expect(b.reason).toBe('owner-only')
      expect(b.signIn.methods).toEqual(['pin'])
      expect(b.signIn.text).toContain('No password')
      // The page's own sign-in call, then the retry carrying the cookie it set.
      const res = await get(`${h.http}/auth/pin`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin: PIN }) })
      expect(res.status).toBe(200)
      const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0]!
      expect((await post(`${h.http}/api/access/terminal`, { on: true }, { cookie })).status).toBe(200)
    })
  }, 30_000)

  test('signInWith (the sheet\'s call) sets the cookie the retry needs', async () => {
    await withDaemon({ mode: 'on', ...LOCAL }, async h => {
      const seen: string[] = []
      await signInWith('pin', ` ${PIN} `, (async (url: unknown, init: RequestInit) => {
        const r = await fetch(`${h.http}${String(url)}`, init)
        seen.push(r.headers.get('set-cookie') ?? '')
        return r
      }) as typeof fetch)
      expect(seen[0]).toContain('=')
      await expect(signInWith('pin', '000000', ((u: unknown, i: RequestInit) => fetch(`${h.http}${String(u)}`, i)) as typeof fetch)).rejects.toThrow('That PIN is not right.')
    })
  }, 30_000)

  test('nothing set up: the refusal says how to set one up at this computer', async () => {
    await withDaemon({ pin: false, ...LOCAL }, async h => {
      const refused = await post(`${h.http}/api/access/terminal`, { on: true })
      expect(refused.status).toBe(403)
      const b = (await refused.json()) as { signIn: { methods: string[]; text: string } }
      expect(b.signIn.methods).toEqual([])
      expect(b.signIn.text).toContain('seeyourai auth pin')
    })
  }, 30_000)

  test('no rule changed: this computer alone and an unsigned device are still refused, a signed-in owner is not', async () => {
    await withDaemon({ mode: 'on', ...LOCAL }, async h => {
      expect((await post(`${h.http}/api/access/terminal`, { on: true })).status).toBe(403)
      expect((await post(`${h.http}/api/access/terminal`, { on: true }, { cookie: 'x=bad' })).status).toBe(403)
      const owner = await signIn(h.http)
      expect((await post(`${h.http}/api/access/terminal`, { on: true }, owner)).status).toBe(200)
    })
  }, 30_000)
})

needs('listen').describe('Terminal turn-on from the Terminal page', () => {
  test('the route still refuses without an owner sign-in, with the sign-in methods for the sheet', async () => {
    await withDaemon({ mode: 'on', peerAccess: { allowAny: true, trustLoopback: true } }, async h => {
      const r = await post(`${h.http}/api/access/terminal`, { on: true })
      expect(r.status).toBe(403)
      expect(((await r.json()) as { reason: string }).reason).toBe('owner-only')
      expect(actionFor('/api/access/terminal')).toBe('switch Terminal on or off')
    })
  }, 30_000)
})

describe('a PIN that works only at the computer', () => {
  const refusal = (methods: string[], setUp: { pin: boolean; password: boolean; passkeys: number }, text = 't', canSetPin = false) =>
    ownerRefusalOf(403, { reason: 'confirm-it-is-you', signIn: { methods, setUp, text, canSetPin } })!
  test('says so, and names the page and the button that changes it', () => {
    const r = refusal([], { pin: true, password: false, passkeys: 0 }, 'No password or passkey is set on this computer; sign in at this computer itself.')
    expect(pinOnlyAtComputer(r, offeredMethods(r, { passkeys: true }))).toBe(true)
    const note = sheetNote(r, [])
    expect(note).toContain('Your PIN works only at the computer')
    expect(sheetNote({ ...r, setUp: { pin: true, password: true, passkeys: 0 } }, [])).toContain('PIN and password work only')
    expect(note).toContain('Sign-in & devices')
    expect(note).toContain('Allow remote PIN/password')
    expect(note).not.toContain('No password or passkey is set')
  })
  test('nothing set at all is unchanged', () => {
    const r = refusal([], { pin: false, password: false, passkeys: 0 }, 'Nothing to sign in with is set up on this computer yet. At this computer, run: seeyourai auth pin')
    expect(pinOnlyAtComputer(r, [])).toBe(false)
    expect(sheetNote(r, [])).toContain('seeyourai auth pin')
  })
  test('a state with a method is unchanged', () => {
    const r = refusal(['pin'], { pin: true, password: false, passkeys: 0 }, 'Use your PIN.')
    expect(pinOnlyAtComputer(r, ['pin'])).toBe(false)
    expect(sheetNote(r, ['pin'])).toBe('Use your PIN.')
    const p = refusal(['passkey'], { pin: false, password: false, passkeys: 1 })
    expect(pinOnlyAtComputer(p, [])).toBe(false)
  })
})
