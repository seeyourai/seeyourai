// One password check at a time, a short line, and who is let in front of whom.

import { describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authRoutes } from '../src/commands/auth-routes.ts'
import { authSetPassword } from '../src/commands/auth.ts'
import { authDir, updateAuth } from '../src/lib/access/auth-store.ts'
import { createPasswordGuard } from '../src/lib/access/password-guard.ts'
import { createThrottle } from '../src/lib/access/throttle.ts'
import { mkdtemp } from './tmp'

const kinds = (rs: { ok: boolean; kind?: string }[]) => Object.fromEntries(Object.entries(Object.groupBy(rs, r => r.kind ?? 'ok')).map(([k, v]) => [k, v!.length]))

function rig() {
  const s = { now: 0, most: 0, checks: 0 }
  const guard = createPasswordGuard()
  const throttle = createThrottle({ log: () => {} })
  const ask = (ip: string, good = false, place?: string) => guard.attempt(throttle, ip, async () => {
    s.checks++
    s.most = Math.max(s.most, ++s.now)
    await Bun.sleep(2)
    s.now--
    return good
  }, place)
  return { s, throttle, ask }
}

describe('password guard', () => {
  test('60 at once from one address: one check at a time, and no more than it may make', async () => {
    const r = rig()
    const got = await Promise.all(Array.from({ length: 60 }, () => r.ask('192.0.2.7')))
    expect(r.s.most).toBe(1)
    expect(kinds(got)).toEqual({ wrong: 3, busy: 57 })
    for (let i = 0; i < 6; i++) await Promise.all(Array.from({ length: 60 }, () => r.ask('192.0.2.7')))
    expect(r.s.checks).toBe(5)
    expect(await r.ask('192.0.2.7', true)).toMatchObject({ kind: 'locked' })
  })

  test('60 at once from 60 addresses: one at a time, the rest are told to come back', async () => {
    const r = rig()
    const got = await Promise.all(Array.from({ length: 60 }, (_, i) => r.ask(`192.0.2.${i}`)))
    expect(r.s.most).toBe(1)
    expect(kinds(got)).toEqual({ wrong: 21, busy: 39 }) // one being checked, twenty waiting
  })

  test('an IPv6 household is one place in the line', async () => {
    const r = rig()
    const got = await Promise.all(Array.from({ length: 10 }, (_, i) => r.ask(`2001:db8:1:2::${i + 1}`)))
    expect(kinds(got)).toEqual({ wrong: 3, busy: 7 })
    expect((await Promise.all([r.ask('2001:db8:1:3::1', true), r.ask('2001:db8:1:2:9::1', true)])).map(x => x.ok)).toEqual([true, true])
  })

  test('the owner gets in while others flood the line', async () => {
    const r = rig()
    const guesser = (n: number) => `198.51.100.${n}`
    for (let i = 0; i < 40; i++) await r.ask(guesser(i)) // each has guessed wrong once
    let on = true
    const flood = Promise.all(Array.from({ length: 40 }, async (_, i) => { while (on) { await r.ask(guesser(i)); await Bun.sleep(1) } }))
    await Bun.sleep(5)
    const before = r.s.checks
    expect(await r.ask('192.0.2.7', true)).toEqual({ ok: true })
    expect(r.s.checks - before).toBeLessThanOrEqual(2) // the one being checked, then the owner
    on = false
    await flood
  })

  test('behind a local proxy the caller, not the proxy, has the place', async () => {
    const r = rig()
    const got = await Promise.all(Array.from({ length: 4 }, (_, i) => r.ask('127.0.0.1', true, `192.0.2.${i}`)))
    expect(kinds(got)).toEqual({ ok: 4 })
  })

  test('the route uses it', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-pw-'))
    try {
      await authSetPassword('correct horse battery', { seeyouraiHome: home })
      await updateAuth(authDir(home), s => ({ ...s, remoteSignIn: { password: true } }))
      const deps = { authDirPath: authDir(home), origin: 'http://h', peerIp: '192.0.2.7', throttle: createThrottle({ log: () => {} }), passwordGuard: createPasswordGuard() }
      const guess = (password: string) => authRoutes(new Request('http://h/auth/password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) }), new URL('http://h/auth/password'), {}, deps)
      const got = await Promise.all(Array.from({ length: 60 }, () => guess('wrong')))
      expect(got.filter(r => r!.status === 403).length).toBeLessThanOrEqual(3)
      expect(got.filter(r => r!.status === 429).length).toBeGreaterThanOrEqual(57)
      expect((await guess('correct horse battery'))!.status).toBe(200)
    } finally { await rm(home, { recursive: true, force: true }) }
  }, 30_000)
})
