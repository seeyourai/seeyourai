// The page side of the fingerprint: when it is offered, the begin / sign / finish round, and the quiet fall back to the PIN.

import { describe, expect, test } from 'bun:test'
import { appAuthBridge, COMMIT_FAILED_TEXT, enrollErrorText, enrollFingerprint, fingerprintReady, fingerprintTurnBackOn, proveWithFingerprint, type AppAuthBridge } from '../src/ui/owner-signin.ts'

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
function rig(routes: Record<string, (body: unknown) => Response>, native: Record<string, (a: unknown) => unknown>) {
  const sent: string[] = []
  const called: string[] = []
  const send = (async (url: string, init?: RequestInit) => {
    sent.push(url)
    const h = routes[url]
    return h ? h(init?.body ? JSON.parse(String(init.body)) : null) : reply(404, { error: 'no' })
  }) as unknown as typeof fetch
  const bridge: AppAuthBridge = {
    capabilities: { auth: 2 },
    call: async (name, args) => { called.push(name); const f = native[name]; if (!f) throw Object.assign(new Error('unsupported'), { code: 'unsupported' }); return f(args) },
  }
  return { sent, called, send, bridge, w: { seeyourai: bridge } }
}
const coded = (code: string) => Object.assign(new Error(code), { code })

describe('appAuthBridge', () => {
  test('needs capability auth >= 1', () => {
    expect(appAuthBridge({})).toBeNull()
    expect(appAuthBridge({ seeyourai: { call: async () => null, capabilities: { call: 4 } } })).toBeNull()
    expect(appAuthBridge({ seeyourai: { call: async () => null, capabilities: { auth: 0 } } })).toBeNull()
    expect(appAuthBridge({ seeyourai: { call: async () => null, capabilities: { auth: 1 } } })).not.toBeNull()
  })
})

describe('fingerprintReady', () => {
  const enrolled = { '/api/devices/key/status': () => reply(200, { enrolled: true, keyId: 'dk_demo' }) }
  test('offered only when the daemon has a key and the phone says available and hasKey', async () => {
    const ok = rig(enrolled, { 'auth.status': () => ({ available: true, hasKey: true }) })
    expect(await fingerprintReady(ok.w, ok.send)).toBe('dk_demo')
    for (const st of [{ available: false, hasKey: true }, { available: true, hasKey: false }]) {
      const r = rig(enrolled, { 'auth.status': () => st })
      expect(await fingerprintReady(r.w, r.send)).toBeNull()
    }
    const none = rig({ '/api/devices/key/status': () => reply(200, { enrolled: false, keyId: null }) }, { 'auth.status': () => ({ available: true, hasKey: true }) })
    expect(await fingerprintReady(none.w, none.send)).toBeNull()
    expect(none.called).toEqual([])
    expect(await fingerprintReady({}, none.send)).toBeNull()
    const broken = rig(enrolled, { 'auth.status': () => { throw coded('unsupported') } })
    expect(await fingerprintReady(broken.w, broken.send)).toBeNull()
  })
})

describe('proveWithFingerprint', () => {
  test('begin, sign, finish; the page passes only the challenge', async () => {
    let signedArgs: unknown
    const r = rig({
      '/api/devices/key/proof/begin': () => reply(200, { challenge: 'c1', keyId: 'dk_demo' }),
      '/api/devices/key/proof/finish': b => reply(200, { ok: true, got: b }),
    }, { 'auth.sign': a => { signedArgs = a; return { signature: 'sig' } } })
    expect(await proveWithFingerprint(r.bridge, r.send)).toBe(true)
    expect(signedArgs).toEqual({ challenge: 'c1' })
    expect(r.sent).toEqual(['/api/devices/key/proof/begin', '/api/devices/key/proof/finish'])
  })
  test('cancelled or refused falls back quietly and leaves the key', async () => {
    const r = rig({ '/api/devices/key/proof/begin': () => reply(200, { challenge: 'c1', keyId: 'dk_demo' }) }, { 'auth.sign': () => { throw coded('cancelled') } })
    expect(await proveWithFingerprint(r.bridge, r.send)).toBe(false)
    expect(r.sent).toEqual(['/api/devices/key/proof/begin'])
    const no = rig({ '/api/devices/key/proof/begin': () => reply(404, { reason: 'no-key' }) }, {})
    expect(await proveWithFingerprint(no.bridge, no.send)).toBe(false)
    const bad = rig({ '/api/devices/key/proof/begin': () => reply(200, { challenge: 'c' }), '/api/devices/key/proof/finish': () => reply(400, { error: 'x' }) }, { 'auth.sign': () => ({ signature: 's' }) })
    expect(await proveWithFingerprint(bad.bridge, bad.send)).toBe(false)
  })
  test('invalidated removes the key on both sides, then falls back', async () => {
    const r = rig({
      '/api/devices/key/proof/begin': () => reply(200, { challenge: 'c1', keyId: 'dk_demo' }),
      '/api/devices/key/remove': b => reply(200, { ok: true, got: b }),
    }, { 'auth.sign': () => { throw coded('invalidated') }, 'auth.forget': () => ({}) })
    expect(await proveWithFingerprint(r.bridge, r.send)).toBe(false)
    expect(r.sent).toContain('/api/devices/key/remove')
    expect(r.called).toEqual(['auth.sign', 'auth.forget'])
  })
})

describe('the sheet hears why', () => {
  test('proveWithFingerprint reports the phone code', async () => {
    for (const code of ['locked', 'invalidated', 'cancelled']) {
      const r = rig({ '/api/devices/key/proof/begin': () => reply(200, { challenge: 'c1', keyId: 'dk_demo' }), '/api/devices/key/remove': () => reply(200, { ok: true }) }, { 'auth.sign': () => { throw coded(code) }, 'auth.forget': () => ({}) })
      let seen = ''
      expect(await proveWithFingerprint(r.bridge, r.send, c => { seen = c })).toBe(false)
      expect(seen).toBe(code)
    }
  })
})

describe('enrollFingerprint', () => {
  test('begin, the phone makes the key, finish', async () => {
    let finished: unknown
    const r = rig({
      '/api/devices/key/enroll/begin': () => reply(200, { challenge: 'e1' }),
      '/api/devices/key/enroll/finish': b => { finished = b; return reply(200, { ok: true, keyId: 'dk_demo' }) },
    }, { 'auth.enroll': () => ({ publicKey: 'pk', signature: 'sg', keyId: 'dk_x', attestation: ['Y2VydA=='] }), 'auth.commit': () => ({}) })
    await enrollFingerprint(r.bridge, 'Demo phone', r.send)
    expect(finished).toEqual({ challenge: 'e1', publicKey: 'pk', signature: 'sg', label: 'Demo phone', attestation: ['Y2VydA=='] })
    // Accepted by the computer: the phone keeps the new key.
    expect(r.called).toEqual(['auth.enroll', 'auth.commit'])
  })
  test('a stale sign-in carries the status and body so the sheet can open; a phone error is a sentence', async () => {
    const stale = rig({ '/api/devices/key/enroll/begin': () => reply(403, { error: 'confirm it is you', reason: 'confirm-it-is-you' }) }, {})
    const e = (await enrollFingerprint(stale.bridge, 'x', stale.send).then(() => null, x => x)) as { status: number; body: { reason: string } }
    expect([e.status, e.body.reason]).toEqual([403, 'confirm-it-is-you'])
    const none = rig({ '/api/devices/key/enroll/begin': () => reply(200, { challenge: 'e1' }) }, { 'auth.enroll': () => { throw coded('no-biometric') } })
    await expect(enrollFingerprint(none.bridge, 'x', none.send)).rejects.toThrow(/fingerprint/i)
  })
  test('a refused finish makes the phone drop the key it made', async () => {
    const r = rig({ '/api/devices/key/enroll/begin': () => reply(200, { challenge: 'e1' }), '/api/devices/key/enroll/finish': () => reply(400, { error: 'no' }) }, { 'auth.enroll': () => ({ publicKey: 'pk', signature: 'sg' }), 'auth.discard': () => ({}) })
    await expect(enrollFingerprint(r.bridge, 'x', r.send)).rejects.toThrow('no')
    // Only the new key is dropped (discard), never the live one (forget).
    expect(r.called).toEqual(['auth.enroll', 'auth.discard'])
  })
})

describe('proof failures in plain words', () => {
  const begin = { '/api/devices/key/proof/begin': () => reply(200, { challenge: 'c1', keyId: 'dk_demo' }) }
  test('a stale challenge says so and keeps the key', async () => {
    const r = rig({ ...begin, '/api/devices/key/proof/finish': () => reply(400, { error: 'stale or unknown challenge', reason: 'stale-challenge' }) }, { 'auth.sign': () => ({ signature: 's' }), 'auth.forget': () => ({}) })
    let seen = ''
    expect(await proveWithFingerprint(r.bridge, r.send, c => { seen = c })).toBe(false)
    expect(seen).toBe('stale-challenge')
    expect(r.called).toEqual(['auth.sign'])
    expect(r.sent).not.toContain('/api/devices/key/remove')
  })
  test('an unknown key or bad signature removes the key on both sides', async () => {
    for (const [status, reason] of [[404, 'key-mismatch'], [400, 'key-mismatch']] as const) {
      const r = rig({ ...begin, '/api/devices/key/proof/finish': () => reply(status, { error: 'x', reason }), '/api/devices/key/remove': () => reply(200, { ok: true }) }, { 'auth.sign': () => ({ signature: 's' }), 'auth.forget': () => ({}) })
      let seen = ''
      expect(await proveWithFingerprint(r.bridge, r.send, c => { seen = c })).toBe(false)
      expect(seen).toBe('key-mismatch')
      expect(r.sent).toContain('/api/devices/key/remove')
      expect(r.called).toEqual(['auth.sign', 'auth.forget'])
    }
  })
})

describe('enroll trouble in plain words', () => {
  test('a stale challenge is a sentence, not the daemon text', () => {
    expect(enrollErrorText(400, { error: 'stale or unknown challenge', reason: 'stale-challenge' })).toBe('That took too long. Try again.')
    expect(enrollErrorText(403, { error: 'a fingerprint key is added only on the https address', reason: 'needs-https' })).toMatch(/https/)
  })
  test('when the phone cannot keep the key, the computer drops its copy and the person is told', async () => {
    const r = rig({
      '/api/devices/key/enroll/begin': () => reply(200, { challenge: 'e1' }),
      '/api/devices/key/enroll/finish': () => reply(200, { ok: true, keyId: 'dk_new' }),
      '/api/devices/key/remove': () => reply(200, { ok: true }),
    }, { 'auth.enroll': () => ({ publicKey: 'pk', signature: 'sg' }), 'auth.commit': () => { throw coded('unsupported') }, 'auth.discard': () => ({}) })
    await expect(enrollFingerprint(r.bridge, 'x', r.send)).rejects.toThrow(COMMIT_FAILED_TEXT)
    expect(r.sent).toContain('/api/devices/key/remove')
    expect(r.called).toEqual(['auth.enroll', 'auth.commit', 'auth.discard'])
  })
})

describe('fingerprintTurnBackOn', () => {
  const st = (b: unknown) => ({ '/api/devices/key/status': () => reply(200, b) })
  test('offered only when the phone has a key and the computer has none for this session', async () => {
    const yes = rig(st({ enrolled: false, keyId: null, canEnroll: true }), { 'auth.status': () => ({ available: true, hasKey: true }) })
    expect(await fingerprintTurnBackOn(yes.w, yes.send)).toBe(true)
    const on = rig(st({ enrolled: true, keyId: 'dk_a', canEnroll: true }), { 'auth.status': () => ({ available: true, hasKey: true }) })
    expect(await fingerprintTurnBackOn(on.w, on.send)).toBe(false)
    const nokey = rig(st({ enrolled: false, keyId: null, canEnroll: true }), { 'auth.status': () => ({ available: true, hasKey: false }) })
    expect(await fingerprintTurnBackOn(nokey.w, nokey.send)).toBe(false)
    const cannot = rig(st({ enrolled: false, keyId: null, canEnroll: false }), { 'auth.status': () => ({ available: true, hasKey: true }) })
    expect(await fingerprintTurnBackOn(cannot.w, cannot.send)).toBe(false)
    expect(await fingerprintTurnBackOn({}, yes.send)).toBe(false)
  })
})
