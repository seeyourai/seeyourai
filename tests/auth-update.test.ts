// auth.json has many writers in more than one process (lib/access/auth-store updateAuth):
// nothing one of them wrote may be undone by another.

import { afterEach, describe, expect, test } from 'bun:test'
import { readdir, readFile, rm, stat, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authRoutes } from '../src/commands/auth-routes.ts'
import { authLogoutAll, authSetPassword } from '../src/commands/auth.ts'
import { authDir, consumeEnrollment, createEnrollment, createSession, loadAuth, updateAuth, verifyPassword } from '../src/lib/access/auth-store.ts'
import { createThrottle } from '../src/lib/access/throttle.ts'
import { mkdtemp } from './tmp'

const SRC = join(import.meta.dir, '..', 'src')
const homes: string[] = []
afterEach(async () => { for (const h of homes.splice(0)) await rm(h, { recursive: true, force: true }) })
async function rig() {
  const home = await mkdtemp(join(tmpdir(), 'syai-auth-'))
  homes.push(home)
  await authSetPassword('correct horse battery', { seeyouraiHome: home })
  const deps = { authDirPath: authDir(home), origin: 'http://h', peerIp: '192.0.2.7', throttle: createThrottle({ log: () => {} }) }
  const logout = (token: string) => authRoutes(new Request('http://h/auth/logout', { method: 'POST', headers: { cookie: `sya_session=${token}` } }), new URL('http://h/auth/logout'), {}, deps)
  return { home, dir: authDir(home), logout }
}
/** The CLI's own function, in a process of its own. */
const other = (code: string) => Bun.spawn([process.execPath, '-e', `import * as cli from ${JSON.stringify(join(SRC, 'commands/auth.ts'))}; import * as store from ${JSON.stringify(join(SRC, 'lib/access/auth-store.ts'))}; ${code}`], { stdout: 'pipe', stderr: 'inherit' })

describe('two processes', () => {
  test('a storm of sign-outs does not undo logout-all or a new password', async () => {
    const r = await rig()
    for (let round = 0; round < 4; round++) {
      const tokens: string[] = []
      for (let i = 0; i < 12; i++) tokens.push((await createSession(r.dir, 'x'))!)
      const cli = other(`await cli.authLogoutAll({ seeyouraiHome: ${JSON.stringify(r.home)} }); await cli.authSetPassword('another password ${round}', { seeyouraiHome: ${JSON.stringify(r.home)} })`)
      let done = false
      void cli.exited.then(() => { done = true })
      for (let i = 0; !done; i++) {
        await Promise.all(Array.from({ length: 30 }, (_, n) => r.logout(n < 3 ? tokens[(i * 3 + n) % 12]! : `garbage${n}`)))
      }
      expect(await cli.exited).toBe(0)
      const s = await loadAuth(r.dir)
      expect([round, Object.keys(s.sessions).length]).toEqual([round, 0])
      expect([round, await verifyPassword(`another password ${round}`, s.passwordHash)]).toEqual([round, true])
    }
  }, 60_000)

  test('each adds its own, and all of them are there', async () => {
    const r = await rig()
    const cli = other(`for (let i = 0; i < 25; i++) await store.createSession(${JSON.stringify(r.dir)}, 'b')`)
    await Promise.all(Array.from({ length: 25 }, () => createSession(r.dir, 'a')))
    expect(await cli.exited).toBe(0)
    expect(Object.keys((await loadAuth(r.dir)).sessions)).toHaveLength(50)
  }, 60_000)

  test('killed while it holds the lock: nothing stays locked', async () => {
    const r = await rig()
    const cli = other(`await store.updateAuth(${JSON.stringify(r.dir)}, async () => { console.log('in'); await new Promise(r => setTimeout(r, 60_000)); return null })`)
    await cli.stdout.getReader().read()
    let wrote = false
    const mine = updateAuth(r.dir, s => ({ ...s, watch: true })).then(() => { wrote = true })
    await Bun.sleep(150)
    expect(wrote).toBe(false)
    cli.kill('SIGKILL')
    await mine
    expect((await loadAuth(r.dir)).watch).toBe(true)
  }, 60_000)
})

describe('one process', () => {
  test('signing out of a session that is not there writes nothing', async () => {
    const r = await rig()
    const token = (await createSession(r.dir, 'x'))!
    const file = join(r.dir, 'auth.json')
    await utimes(file, 1, 1)
    const before = await stat(file)
    for (const bad of ['garbage', '', '__proto__', 'constructor']) await r.logout(bad)
    const after = await stat(file)
    expect([after.ino, after.mtimeMs]).toEqual([before.ino, before.mtimeMs])
    await r.logout(token)
    expect((await loadAuth(r.dir)).sessions).toEqual({})
  })

  test('a one-time code works once, however many ask', async () => {
    const r = await rig()
    const code = await createEnrollment(r.dir)
    const got = await Promise.all(Array.from({ length: 8 }, () => consumeEnrollment(r.dir, code)))
    expect(got.filter(Boolean)).toHaveLength(1)
  })

  test('a sign-in whose credential changed meanwhile is none', async () => {
    const r = await rig()
    expect(await createSession(r.dir, 'x', { allowed: s => s.passwordHash === 'not this one' })).toBe(null)
    expect((await loadAuth(r.dir)).sessions).toEqual({})
  })

  test('a failed change lets go of the lock', async () => {
    const r = await rig()
    await expect(updateAuth(r.dir, () => { throw new Error('no') })).rejects.toThrow('no')
    expect(await authLogoutAll({ seeyouraiHome: r.home })).toContain('Revoked 0')
  })
})

test('nothing else in src/ writes auth.json', async () => {
  for (const f of await readdir(SRC, { recursive: true })) {
    if (!/\.tsx?$/.test(f) || f === join('lib', 'access', 'auth-store.ts')) continue
    expect([f, (await readFile(join(SRC, f), 'utf8')).includes('saveAuth')]).toEqual([f, false])
  }
})
