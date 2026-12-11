// Every "confirm it is you" refusal opens the sign-in sheet and the call is retried once (ui/owner-signin retryAfterSignIn).
import { describe, expect, test } from 'bun:test'
import { confirmedNote, passkeyNeedsSecureAddress, retryAfterSignIn, secureAddresses, sheetNote, ownerRefusalOf, offeredMethods } from '../src/ui/owner-signin.ts'
import { FRESH_PROOF_MS } from '../src/lib/access/scope-policy.ts'

const confirmBody = { error: 'confirm it is you', reason: 'confirm-it-is-you', signIn: { methods: ['pin'], setUp: { pin: true, password: false, passkeys: 0 }, text: 'Use your PIN.' } }

describe('retryAfterSignIn', () => {
  test('a refusal asks, then retries once', async () => {
    const asked: string[] = []
    let calls = 0
    const r = await retryAfterSignIn({ status: 403 }, confirmBody, 'open Terminal', async () => { calls++; return { status: 200 } }, async x => { asked.push(x.action); return true })
    expect(asked).toEqual(['open Terminal'])
    expect(calls).toBe(1)
    expect(r).toEqual({ res: { status: 200 }, retried: true })
  })
  test('a second refusal is handed back, not asked about again (no loop)', async () => {
    let asks = 0, calls = 0
    const r = await retryAfterSignIn({ status: 403 }, confirmBody, 'x', async () => { calls++; return { status: 403 } }, async () => { asks++; return true })
    expect(asks).toBe(1)
    expect(calls).toBe(1)
    expect(r.res.status).toBe(403)
  })
  test('a closed sheet does not retry; a non-refusal is not asked about', async () => {
    let calls = 0
    const retry = async () => { calls++; return { status: 200 } }
    expect((await retryAfterSignIn({ status: 403 }, confirmBody, 'x', retry, async () => false)).retried).toBe(false)
    let asks = 0
    await retryAfterSignIn({ status: 500 }, { error: 'boom' }, 'x', retry, async () => { asks++; return true })
    await retryAfterSignIn({ status: 403 }, { reason: 'scope-denied' }, 'x', retry, async () => { asks++; return true })
    expect(asks + calls).toBe(0)
  })
})

describe('a passkey-only computer on plain http', () => {
  const r = ownerRefusalOf(403, { reason: 'confirm-it-is-you', signIn: { methods: ['passkey'], setUp: { pin: false, password: false, passkeys: 1 }, text: '' } })!
  test('says so plainly and is not a dead button', () => {
    const offered = offeredMethods(r, { passkeys: false })
    expect(offered).toEqual([])
    expect(passkeyNeedsSecureAddress(r, offered)).toBe(true)
    expect(sheetNote(r, offered)).toContain('plain http')
  })
  test('offers the https address and this computer', () => {
    expect(secureAddresses({ protocol: 'http:', hostname: 'demo-host', port: '4300' })).toEqual({ https: 'https://demo-host/', computer: 'http://localhost:4300/' })
    expect(secureAddresses({ protocol: 'http:', hostname: 'localhost', port: '4300' }).https).toBeNull()
  })
  test('with a PIN too it is not this case', () => {
    const both = ownerRefusalOf(403, { reason: 'owner-only', signIn: { methods: ['passkey', 'pin'], setUp: { pin: true, password: false, passkeys: 1 } } })!
    expect(passkeyNeedsSecureAddress(both, offeredMethods(both, { passkeys: false }))).toBe(false)
  })
})

test('the confirmation note uses the real window', () => {
  expect(confirmedNote()).toBe(`Confirmed: Owner actions open for ${FRESH_PROOF_MS / 60000} minutes`)
  expect(confirmedNote(60_000)).toBe('Confirmed: Owner actions open for 1 minute')
})
