// `seeyourai dashboard` runs a dashboard in this terminal. It never starts or kicks the
// dashboard service on the way (a test's dashboard on a port of its own once did, on the
// default port), and takes the app API's port only where that is the usual thing to do.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { alreadyAnswering, foregroundAppApi, foregroundRefusal, portHeld } from '../src/commands/daemon-service.ts'
import { healsDaemon } from '../src/cli.ts'
import type { DaemonUnit } from '../src/lib/system/daemon-unit.ts'
import { mkdtempSync } from './tmp'

const ROOT = join(import.meta.dir, '..')
const CLI = join(ROOT, 'src', 'cli.ts')

describe('which verbs start the service when it is down', () => {
  test('dashboard does not; the usual ones still do', () => {
    expect(healsDaemon('dashboard', [])).toBe(false)
    expect(healsDaemon('dashboard', ['--port', '4999'])).toBe(false)
    for (const v of ['daemon', 'app', 'doctor']) expect([v, healsDaemon(v, [])]).toEqual([v, false])
    expect(healsDaemon('internal', ['daemon'])).toBe(false)
    expect(healsDaemon('internal', ['inject'])).toBe(false)
    for (const v of ['run', 'tick', 'launch', 'list', 'status']) expect([v, healsDaemon(v, [])]).toEqual([v, true])
    expect(healsDaemon('internal', ['tick'])).toBe(true)
  })
})

describe('a dashboard on a service\'s port', () => {
  const ours: DaemonUnit = { whose: 'ours', file: '/a/ai.seeyour.daemon.plist', port: 4300, why: '' }
  const other: DaemonUnit = { whose: 'other', file: '/a/ai.seeyour.daemon.plist', port: 4300, why: 'It is the dashboard of /x.' }
  test('is refused, saying how to start the service, or that it is another home\'s', () => {
    expect(foregroundRefusal(ours, 4300, false)).toContain('seeyourai daemon start')
    expect(foregroundRefusal(ours, 4300, true)).toContain('--port N')
    expect(foregroundRefusal(other, 4300, false)).toContain('another harness home')
    expect(foregroundRefusal({ ...ours, port: null }, 4300, false)).toContain('seeyourai daemon start') // can't be told
  })
  test('another home\'s is refused whether it answers or not; this home\'s, when it answers, is left to say so', () => {
    expect(foregroundRefusal(other, 4300, false, true)).toContain('another harness home')
    expect(foregroundRefusal(other, 4300, true, true)).toContain('another harness home')
    expect(foregroundRefusal(ours, 4300, false, true)).toBeNull()
    expect(foregroundRefusal(ours, 4999, true, true)).toBeNull()
  })
  test('this home\'s service that nothing can run here (no systemd --user) does not hold its port: no loop back to daemon start', () => {
    expect(foregroundRefusal(ours, 4300, false, false, false)).toBeNull()
    expect(foregroundRefusal(ours, 4300, true, false, false)).toBeNull()
    expect(foregroundRefusal(other, 4300, false, false, false)).toContain('another harness home')
  })
  test('anywhere else, or with no service, runs', () => {
    expect(foregroundRefusal(ours, 4999, true)).toBeNull()
    expect(foregroundRefusal({ ...ours, port: null }, 4999, true)).toBeNull()
    expect(foregroundRefusal({ whose: 'ours', file: null, port: null, why: '' }, 4300, false)).toBeNull()
    expect(foregroundRefusal({ ...other, file: null }, 4300, false)).toBeNull()
  })
})

describe('a dashboard already answering on the port', () => {
  test("this home's (a background process or the service): said plainly, with how to stop it, not as an error", () => {
    for (const owner of ['ours', 'unknown'] as const) {
      expect(alreadyAnswering(4300, owner)).toEqual({ text: 'seeyourai: the dashboard is already running at http://localhost:4300. Stop it with: seeyourai daemon stop', error: false })
    }
  })
  test("another account's or home's: an error, saying to give this one its own port", () => {
    const r = alreadyAnswering(4300, 'other')
    expect(r.error).toBe(true)
    expect(r.text).toContain("another account's seeyourai")
    expect(r.text).not.toContain('kill it by PID')
  })
})

describe('the app API of a dashboard in the foreground', () => {
  const held = (v: boolean) => {
    const asked: number[] = []
    return { asked, held: async (p: number) => (asked.push(p), v) }
  }
  test('on the default port, as the service would: unless 4302 is taken', async () => {
    const free = held(false)
    expect(await foregroundAppApi({ port: 4300, env: {}, held: free.held })).toEqual({})
    expect(free.asked).toEqual([4302])
    const taken = held(true)
    const r = await foregroundAppApi({ port: 4300, env: {}, held: taken.held })
    expect(r.appApiPort).toBeNull()
    expect(r.note).toContain('4302 is taken')
  })
  test('on another port, off, without even looking', async () => {
    const h = held(false)
    const r = await foregroundAppApi({ port: 4999, env: {}, held: h.held })
    expect(r.appApiPort).toBeNull()
    expect(r.note).toContain('SEEYOURAI_APP_PORT')
    expect(h.asked).toEqual([])
  })
  test('asked for: as asked', async () => {
    const h = held(true)
    expect(await foregroundAppApi({ port: 4999, env: { SEEYOURAI_APP_PORT: '4888' }, held: h.held })).toEqual({})
    expect(await foregroundAppApi({ port: 4300, env: { SEEYOURAI_APP_PORT: 'off' }, held: h.held })).toEqual({})
    expect(h.asked).toEqual([])
  })
  needs('listen').test('a port is held while something listens on it', async () => {
    const l = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data: () => {} } })
    const port = l.port
    expect(await portHeld(port)).toBe(true)
    l.stop(true)
    expect(await portHeld(port)).toBe(false)
  })
})

// The CLI itself, outside the test sandbox, in a home of its own: launchctl is a fake that
// writes down what it was asked, and every port is a free one.
needs('listen').describe('seeyourai dashboard, run', () => {
  let home: string
  const children: { kill: () => void }[] = []
  const ports: number[] = []
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'syai-dash-fg-'))
    mkdirSync(join(home, 'bin'))
    writeFileSync(join(home, 'bin', 'launchctl'), `#!/bin/sh\necho "$@" >> "${join(home, 'launchctl.log')}"\nexit 1\n`)
    chmodSync(join(home, 'bin', 'launchctl'), 0o755)
    mkdirSync(join(home, 'agents'))
  })
  afterEach(() => {
    for (const c of children.splice(0)) c.kill()
    // What listens on a port of this test is ours only when it runs from this checkout.
    for (const port of ports.splice(0)) {
      const pids = Bun.spawnSync(['lsof', '-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']).stdout.toString().split(/\s+/).filter(Boolean)
      for (const pid of pids) {
        const cmd = Bun.spawnSync(['ps', '-o', 'command=', '-p', pid]).stdout.toString()
        const cwd = Bun.spawnSync(['lsof', '-a', '-d', 'cwd', '-p', pid, '-Fn']).stdout.toString()
        if (cmd.includes(ROOT) || cwd.includes(ROOT)) {
          try {
            process.kill(Number(pid), 'SIGKILL')
          } catch {
            // gone
          }
        }
      }
    }
    rmSync(home, { recursive: true, force: true })
  })

  const freePort = () => {
    const l = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data: () => {} } })
    const p = l.port
    l.stop(true)
    ports.push(p)
    return p
  }
  const answers = async (port: number) => {
    try {
      return (await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(700) })).ok
    } catch {
      return false
    }
  }
  function cli(args: string[], env: Record<string, string>) {
    const p = Bun.spawn(['bun', CLI, ...args], {
      cwd: ROOT,
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      env: {
        PATH: `${join(home, 'bin')}:${process.env.PATH}`,
        HOME: home,
        SEEYOURAI_HOME: join(home, 'bh'),
        SEEYOURAI_LAUNCHAGENTS: join(home, 'agents'),
        SEEYOURAI_SYSTEMD_USER: join(home, 'agents'),
        ...env,
      },
    })
    children.push({ kill: () => p.kill('SIGKILL') })
    let err = ''
    const errEnd = (async () => {
      for await (const c of p.stderr as unknown as AsyncIterable<Uint8Array>) err += new TextDecoder().decode(c)
    })()
    return { p, err: () => err, errEnd }
  }
  const launchctl = () => (existsSync(join(home, 'launchctl.log')) ? readFileSync(join(home, 'launchctl.log'), 'utf8') : '')

  test('on its own port: runs there, starts nothing on the default one, and leaves 4302 alone', async () => {
    const [mine, usual] = [freePort(), freePort()]
    const { err } = cli(['dashboard', '--port', String(mine)], { SEEYOURAI_PORT: String(usual) })
    const end = performance.now() + 20_000
    while (!(await answers(mine)) && performance.now() < end) await Bun.sleep(200)
    expect(await answers(mine)).toBe(true)
    await Bun.sleep(2000) // a daemon started on the way would be up by now
    expect(await answers(usual)).toBe(false)
    expect(err()).toContain(`the app API is off on a dashboard on port ${mine}`)
    expect(err()).not.toContain('app-api: listening')
    expect(launchctl()).toBe('')
  }, 40_000)

  if (process.platform === 'darwin') {
    test('on the port of this home\'s service, which is down: says how to start it, and does not', async () => {
      const port = freePort()
      writeFileSync(join(home, 'agents', 'ai.seeyour.daemon.plist'),
        `<plist><dict><key>Label</key><string>ai.seeyour.daemon</string><key>ProgramArguments</key><array><string>/x/bin/seeyourai</string><string>internal</string><string>daemon</string></array>` +
        `<key>EnvironmentVariables</key><dict><key>SEEYOURAI_HOME</key><string>${join(home, 'bh')}</string><key>SEEYOURAI_PORT</key><string>${port}</string></dict></dict></plist>`)
      mkdirSync(join(home, 'bh'))
      const { p, err } = cli(['dashboard'], { SEEYOURAI_PORT: String(port) })
      const code = await Promise.race([p.exited, Bun.sleep(15_000).then(() => 'still running')])
      expect(code).not.toBe(0)
      expect(code).not.toBe('still running')
      expect(err()).toContain('seeyourai daemon start')
      expect(launchctl()).toBe('')
      expect(await answers(port)).toBe(false)
    }, 30_000)

    // A service that answers on the port: a stand-in, for the healthz the CLI asks.
    const serve = (port: number) => {
      const s = Bun.serve({ hostname: '127.0.0.1', port, fetch: () => Response.json({ service: 'seeyourai' }) })
      children.push({ kill: () => s.stop(true) })
    }
    const plist = (bh: string, port: number) => writeFileSync(join(home, 'agents', 'ai.seeyour.daemon.plist'),
      `<plist><dict><key>Label</key><string>ai.seeyour.daemon</string><key>ProgramArguments</key><array><string>/x/bin/seeyourai</string><string>internal</string><string>daemon</string></array>` +
      `<key>EnvironmentVariables</key><dict><key>SEEYOURAI_HOME</key><string>${bh}</string><key>SEEYOURAI_PORT</key><string>${port}</string></dict></dict></plist>`)
    const run = async (args: string[], env: Record<string, string>) => {
      const { p, err, errEnd } = cli(args, env)
      const code = await Promise.race([p.exited, Bun.sleep(15_000).then(() => 'still running')]) // (a safety net: it exits)
      const out = await new Response(p.stdout as ReadableStream).text()
      if (code !== 'still running') await errEnd // all it said
      return { code, out, err: err() }
    }

    test('on the port of another home\'s service, which answers: refused, as when it does not', async () => {
      const port = freePort()
      plist('/x/another-home', port)
      mkdirSync(join(home, 'bh'))
      serve(port)
      const r = await run(['dashboard'], { SEEYOURAI_PORT: String(port) })
      expect(r.code).not.toBe(0)
      expect(r.code).not.toBe('still running')
      expect(r.err).toContain('another harness home')
      expect(r.out).not.toContain('already running')
      expect(launchctl()).toBe('')
    }, 30_000)

    test('on the port of this home\'s service, which answers: says so, and nothing about the app API', async () => {
      const port = freePort()
      plist(join(home, 'bh'), port)
      mkdirSync(join(home, 'bh'))
      serve(port)
      const r = await run(['dashboard'], { SEEYOURAI_PORT: String(port) })
      expect(r.code).toBe(0)
      expect(r.out).toContain(`already running at http://localhost:${port}`)
      expect(r.err).not.toContain('app API')
      expect(launchctl()).toBe('')
    }, 30_000)
  }
})
