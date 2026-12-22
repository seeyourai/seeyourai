// The test port guard (src/lib/core/test-port-guard.ts): no test, and no seeyourai a test starts,
// may bind the dashboard's default port. A test's daemon once took 4300 from the real dashboard
// while that was restarting, and the dashboard's update failed.
import { describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import http from 'node:http'
import net from 'node:net'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { armTestPortGuard, GUARDED_PORT, listenPort } from '../src/lib/core/test-port-guard.ts'
import { DEFAULT_PORT } from '../src/service/index.ts'
import { daemonLogFile } from '../src/service/daemon-background.ts'
import { mkdtempSync } from './tmp.ts'

const REFUSED = /test port guard: refusing to bind port 4300, the dashboard's default port/

describe('the guarded port', () => {
  test('is the dashboard default port', () => {
    expect(GUARDED_PORT).toBe(DEFAULT_PORT)
  })

  test('is armed only under the test sandbox flag', () => {
    expect(armTestPortGuard({})).toBe(false)
    expect(armTestPortGuard({ SEEYOURAI_TEST_SANDBOX: '0' })).toBe(false)
    expect(armTestPortGuard({ SEEYOURAI_TEST_SANDBOX: '1' })).toBe(true) // already armed by the preload: a no-op
  })

  test('the port of a listen call, in each form node takes', () => {
    expect(listenPort([4300, '127.0.0.1'])).toBe(4300)
    expect(listenPort(['4300'])).toBe('4300')
    expect(listenPort([{ port: 4300, host: '127.0.0.1' }])).toBe(4300)
    expect(listenPort([])).toBeUndefined()
  })
})

describe('in the test process (armed by tests/preload.ts)', () => {
  const fetch = () => new Response('')

  test('Bun.serve and Bun.listen refuse 4300, as a number or a string, with a clear message', () => {
    expect(() => Bun.serve({ port: 4300, fetch })).toThrow(REFUSED)
    expect(() => Bun.serve({ port: '4300' as unknown as number, hostname: '127.0.0.1', fetch })).toThrow(REFUSED)
    expect(() => Bun.listen({ hostname: '127.0.0.1', port: 4300, socket: { data() {} } })).toThrow(REFUSED)
  })

  test('node net, http and https servers refuse 4300', () => {
    expect(() => net.createServer().listen(4300)).toThrow(REFUSED)
    expect(() => net.createServer().listen({ port: 4300, host: '127.0.0.1' })).toThrow(REFUSED)
    expect(() => http.createServer().listen('4300')).toThrow(REFUSED)
  })

  needs('listen').test('port 0 and other ports still bind', async () => {
    const s = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch })
    expect(s.port).toBeGreaterThan(0)
    s.stop(true)
    const n = net.createServer()
    await new Promise<void>(ok => n.listen(0, '127.0.0.1', ok))
    expect((n.address() as net.AddressInfo).port).toBeGreaterThan(0)
    await new Promise(ok => n.close(ok))
  })
})

describe('in a seeyourai a test starts', () => {
  // main() is what `bun src/cli.ts …` and the compiled binary run; it arms the guard from the
  // inherited flag. The child binds 4300 after main() returns: refused, never bound.
  const child = (env: Record<string, string | undefined>) => {
    const dir = mkdtempSync('syai-port-guard-')
    const script = join(dir, 'child.ts')
    writeFileSync(script, [
      `const { main } = await import(${JSON.stringify(join(import.meta.dir, '..', 'src', 'cli.ts'))})`,
      `await main(['version'])`,
      `try { Bun.serve({ hostname: '127.0.0.1', port: 4300, fetch: () => new Response('') }).stop(true); console.log('BOUND') }`,
      `catch (e) { console.log('ERR ' + (e as Error).message) }`,
    ].join('\n'))
    const p = Bun.spawnSync([process.execPath, script], { cwd: dir, env: { ...env, SEEYOURAI_HOME: join(dir, 'home') }, stdout: 'pipe', stderr: 'pipe' })
    return p.stdout.toString()
  }

  test('inherits the flag from the preload and refuses 4300 with the same message', () => {
    expect(process.env.SEEYOURAI_TEST_SANDBOX).toBe('1')
    const out = child({ ...process.env })
    expect(out).toMatch(REFUSED)
    expect(out).not.toContain('BOUND')
  })
})

describe('a seeyourai a test starts with an env of its own', () => {
  // tests/agent-session.test.ts and tests/skill-checks.test.ts start `internal notify-restart`,
  // `internal schedules-context` and `agent brain-check` with a hand-made env. Those commands start the
  // dashboard when none answers, on the default port: what took 4300 from the real one. With the
  // sandbox flag in that env they start none. (The port is a free one here, so this test never could.)
  needs('listen').test('with the sandbox flag, a command that would start the dashboard starts none', async () => {
    const dir = mkdtempSync('syai-port-guard-heal-')
    const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
    const port = probe.port!
    probe.stop(true)
    const home = join(dir, 'home')
    const p = Bun.spawn([process.execPath, join(import.meta.dir, '..', 'src', 'cli.ts'), 'internal', 'notify-restart'], {
      cwd: dir,
      env: { PATH: process.env.PATH!, HOME: dir, SEEYOURAI_HOME: home, BOT_NAME: 'helperbot', SEEYOURAI_PORT: String(port), SEEYOURAI_TEST_SANDBOX: '1' },
      stdout: 'pipe', stderr: 'pipe',
    })
    expect(await p.exited).toBe(0)
    expect(existsSync(daemonLogFile(home))).toBe(false)
    expect(await fetch(`http://127.0.0.1:${port}/healthz`).then(() => true, () => false)).toBe(false)
  }, 20_000)
})
