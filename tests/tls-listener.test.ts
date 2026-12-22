// HTTPS turned on while the dashboard runs. The first part is the listener's own rules, with a made-up `serve`. The second
// starts a whole daemon with Bun.serve faked, so it runs where no port may be opened: what a daemon serves when the
// certificate arrives late must be what one serves that started with it. The last does it once over real sockets.

import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { needs } from './helpers/capabilities.ts'
import { mkdtemp } from './tmp.ts'
import { authDir, createSession, hashPassword, updateAuth } from '../src/access/auth-store.ts'
import { provisionSelfSigned } from '../src/access/tls-cert.ts'
import { createTlsListener } from '../src/access/tls-listener.ts'
import { createTlsSetupCheck } from '../src/access/tls-setup-check.ts'
import { startDaemon, type DaemonOpts } from '../src/commands/daemon.ts'

const dirs: string[] = []
const makeHome = async () => { const d = await mkdtemp(join(tmpdir(), 'sya-tls-')); dirs.push(d); return d }
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })

const certify = (tlsDir: string) => provisionSelfSigned({ tlsDir, lanIps: ['192.0.2.10'], hostname: 'demo-host' })
const until = async (what: () => unknown) => {
  for (let i = 0; i < 400; i++) { if (await what()) return; await Bun.sleep(10) }
  throw new Error('it never happened')
}

describe('the listener', () => {
  const setup = async () => {
    const tlsDir = join(await makeHome(), 'tls')
    const events: string[] = []
    const logs: string[] = []
    const o = { fail: false, refuse: '' }
    let n = 0
    const l = createTlsListener({
      tlsDir, log: line => logs.push(line),
      serve: pair => {
        if (o.fail) throw new Error('port in use')
        if (pair.cert === o.refuse) throw new Error('refused')
        const id = ++n
        events.push(`start ${id}`)
        return { id, cert: pair.cert, stop: () => { events.push(`stop ${id}`) } }
      },
    })
    return { tlsDir, events, logs, o, l }
  }

  test('nothing without a certificate; starts once when one arrives; restarts only when it changes', async () => {
    const { tlsDir, events, logs, l } = await setup()
    expect(await l.sync()).toBe(false)
    expect(l.server()).toBeUndefined()
    await certify(tlsDir)
    expect(await l.sync()).toBe(true)
    expect(await l.sync()).toBe(false)
    expect(events).toEqual(['start 1'])
    await certify(tlsDir)
    expect(await l.sync()).toBe(true)
    expect(events).toEqual(['start 1', 'stop 1', 'start 2'])
    expect(logs).toEqual([])
  })

  test('two looks at once start one', async () => {
    const { tlsDir, events, l } = await setup()
    await certify(tlsDir)
    await Promise.all([l.sync(), l.sync()])
    expect(events).toEqual(['start 1'])
  })

  test('a half-written or broken pair never replaces one that works, and is said once', async () => {
    const { tlsDir, events, logs, l } = await setup()
    await certify(tlsDir)
    await l.sync()
    const other = join(await makeHome(), 'tls')
    await certify(other)
    await writeFile(join(tlsDir, 'key.pem'), await Bun.file(join(other, 'key.pem')).text())
    expect(await l.sync()).toBe(false)
    expect(await l.sync()).toBe(false)
    await writeFile(join(tlsDir, 'cert.pem'), 'not a certificate')
    expect(await l.sync()).toBe(false)
    expect(events).toEqual(['start 1'])
    expect(l.server()).toBeDefined()
    expect(logs).toHaveLength(2)
    expect(logs[0]).toContain('do not belong together')
    expect(logs[1]).toContain('unreadable')
  })

  test('a good certificate followed by a cut-off one is broken: the working listener is not stopped', async () => {
    const { tlsDir, events, logs, l } = await setup()
    await certify(tlsDir)
    await l.sync()
    const file = join(tlsDir, 'cert.pem')
    const cert = await Bun.file(file).text()
    await writeFile(file, cert + cert.split('\n').slice(0, 5).join('\n'))
    expect(await l.sync()).toBe(false)
    expect(events).toEqual(['start 1'])
    expect(logs).toHaveLength(1)
    expect(logs[0]).toContain('unreadable')
  })

  test('a new pair that will not start: the old one is started again, and the new one is left alone', async () => {
    const { tlsDir, events, logs, o, l } = await setup()
    await certify(tlsDir)
    await l.sync()
    const old = l.server()!.cert
    await certify(tlsDir)
    o.refuse = await Bun.file(join(tlsDir, 'cert.pem')).text()
    expect(await l.sync()).toBe(false)
    expect(await l.sync()).toBe(false)
    expect(events).toEqual(['start 1', 'stop 1', 'start 2'])
    expect(l.server()?.cert).toBe(old)
    expect(logs).toEqual(['HTTPS listener failed to start: refused'])
    await certify(tlsDir)
    expect(await l.sync()).toBe(true)
    expect(events).toEqual(['start 1', 'stop 1', 'start 2', 'stop 2', 'start 3'])
  })

  test('neither the new pair nor the old one starts: tried again, and the old one comes back', async () => {
    const { tlsDir, o, l } = await setup()
    await certify(tlsDir)
    await l.sync()
    const old = l.server()!.cert
    await certify(tlsDir)
    o.fail = true
    expect(await l.sync()).toBe(false)
    expect(l.server()).toBeUndefined()
    o.fail = false
    o.refuse = await Bun.file(join(tlsDir, 'cert.pem')).text()
    expect(await l.sync()).toBe(false)
    expect(l.server()?.cert).toBe(old)
  })

  test('a port that is taken: not serving, said once, and tried again', async () => {
    const { tlsDir, logs, o, l } = await setup()
    await certify(tlsDir)
    o.fail = true
    await l.sync(); await l.sync()
    expect(l.server()).toBeUndefined()
    expect(logs).toEqual(['HTTPS listener failed to start: port in use'])
    o.fail = false
    expect(await l.sync()).toBe(true)
  })

  test('once stopped it stays stopped', async () => {
    const { tlsDir, events, l } = await setup()
    await certify(tlsDir)
    await l.sync()
    l.stop()
    expect(await l.sync()).toBe(false)
    expect(events).toEqual(['start 1', 'stop 1'])
  })
})

const daemonOpts = (home: string, over: Partial<DaemonOpts> = {}): DaemonOpts => ({
  port: 0, hostname: '127.0.0.1', botsDir: join(home, 'bots'), seeyouraiHome: home, hasSession: async () => false, version: 'test',
  tlsAutoRenew: false, tlsWatchMs: 10, appApiPort: null, ownerName: null, remotePeers: async () => [], brainSocket: false, boardWatch: false, daemonTick: false,
  peerAccess: { trustLoopback: true }, loginOnly: { cidrs: [], invalid: [] }, verifyHost: async () => ({ kind: 'unknown' }),
  deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
  ...over,
} as DaemonOpts)

const newHome = async () => {
  const home = await makeHome()
  await mkdir(join(home, 'bots'), { recursive: true })
  await updateAuth(authDir(home), async s => ({ ...s, profile: 'locked', enforce: true, httpsOnly: true, pinHash: await hashPassword('482917') }))
  return home
}

async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const prev = process.env.SEEYOURAI_TLS_PORT
  process.env.SEEYOURAI_TLS_PORT = '0'
  const quiet = [spyOn(console, 'error').mockImplementation(() => {}), spyOn(process.stderr, 'write').mockImplementation((() => true) as typeof process.stderr.write)]
  try { return await fn() } finally {
    for (const q of quiet) q.mockRestore()
    if (prev === undefined) delete process.env.SEEYOURAI_TLS_PORT
    else process.env.SEEYOURAI_TLS_PORT = prev
  }
}

type Served = { hostname?: string; port?: number; tls?: unknown; websocket?: unknown; fetch: (req: Request, s: unknown) => Promise<Response | undefined> }

/** Every kind of caller, and what each asks for. */
const PEERS = ['127.0.0.1', '10.0.0.7', '100.64.0.5', '203.0.113.9']
const ASKS: [string, string][] = [
  ['GET', '/healthz'], ['GET', '/'], ['GET', '/login'], ['GET', '/api/fleet'], ['GET', '/api/devices'], ['GET', '/api/access'],
  ['POST', '/api/access/https-only'], ['POST', '/api/mail'], ['POST', '/mcp'], ['GET', '/api/worker/poll'], ['GET', '/ws/chat/helperbot/main'],
]
const HOSTS = ['127.0.0.1:4301', 'evil.example.com']

/** What each listener answers to every caller, as `listener peer host method path -> status location`. */
async function answers(which: string, s: Served): Promise<string[]> {
  const scheme = s.tls ? 'https' : 'http'
  const out: string[] = []
  for (const peer of PEERS) for (const host of HOSTS) for (const [method, path] of ASKS) {
    const req = new Request(`${scheme}://${host}${path}`, { method, headers: { host, 'content-type': 'application/json' }, ...(method === 'POST' ? { body: '{}' } : {}) })
    const r = await s.fetch(req, { requestIP: () => ({ address: peer, port: 50000 }), upgrade: () => true, timeout: () => {}, port: 1 })
    out.push(`${which} ${peer} ${host} ${method} ${path} -> ${r ? `${r.status} ${r.headers.get('location') ?? ''}` : 'upgraded'}`)
  }
  return out
}

describe('a certificate that arrives while the dashboard runs', () => {
  test('opens the same listener, with the same answers for every caller, as a start with one', async () => {
    const run = async (late: boolean) => {
      const home = await newHome()
      const served: Served[] = []
      const serve = spyOn(Bun, 'serve').mockImplementation(((o: Served) => {
        served.push(o)
        return { port: 40000 + served.length, stop() {}, requestIP: () => null, upgrade: () => true, timeout() {} }
      }) as unknown as typeof Bun.serve)
      try {
        return await quietly(async () => {
          if (!late) await certify(join(home, 'tls'))
          const d = await startDaemon(daemonOpts(home))
          try {
            const before = { count: served.length, tlsPort: d.tlsPort, plain: late ? await answers('http', served[0]!) : [] }
            if (late) await certify(join(home, 'tls'))
            await until(() => d.tlsPort)
            const https = served.filter(s => s.tls)
            expect(https).toHaveLength(1)
            return {
              before,
              listeners: served.map(s => ({ hostname: s.hostname, port: s.port, tls: Boolean(s.tls) })),
              answers: [...await answers('http', served[0]!), ...await answers('https', https[0]!)],
            }
          } finally { d.stop() }
        })
      } finally { serve.mockRestore() }
    }
    const [atStart, late] = [await run(false), await run(true)]
    expect(late.before.count).toBe(1)
    expect(late.before.tlsPort).toBeUndefined()
    expect(late.listeners).toEqual(atStart.listeners)
    expect(late.answers).toEqual(atStart.answers)
    // The comparison means something: the gate refused strangers, and nobody off this computer reached an API without signing in.
    const remoteApi = late.answers.filter(a => !a.includes(' 127.0.0.1 ') && a.includes('/api/fleet'))
    expect(remoteApi.length).toBeGreaterThan(0)
    for (const a of remoteApi) expect(a).toMatch(/-> (401|403) /)
    // Before it, no caller got more over plain HTTP either.
    for (const a of late.before.plain.filter(x => !x.includes(' 127.0.0.1 ') && x.includes('/api/fleet'))) expect(a).toMatch(/-> (401|403) /)
  }, 30_000)

  test('the page is told whether it can be turned on only while there is no certificate', async () => {
    const home = await newHome()
    const token = await createSession(authDir(home), 'owner')
    const served: Served[] = []
    const serve = spyOn(Bun, 'serve').mockImplementation(((o: Served) => { served.push(o); return { port: 40001, stop() {} } }) as unknown as typeof Bun.serve)
    try {
      await quietly(async () => {
        const d = await startDaemon(daemonOpts(home, { tlsSetup: async () => 'not-running' }))
        try {
          const tls = async () => {
            const r = await served[0]!.fetch(new Request('http://127.0.0.1:4300/api/devices', { headers: { host: '127.0.0.1:4300', cookie: `sya_session=${token}` } }), { requestIP: () => ({ address: '127.0.0.1' }), upgrade: () => false, timeout() {} })
            return ((await r!.json()) as { tls?: { kind: string; setup?: string } }).tls
          }
          expect(await tls()).toEqual({ kind: 'none', setup: 'not-running' })
          await certify(join(home, 'tls'))
          const after = await tls()
          expect(after?.kind).toBe('self-signed')
          expect(after?.setup).toBeUndefined()
        } finally { d.stop() }
      })
    } finally { serve.mockRestore() }
  }, 30_000)

  needs('listen').test('over real sockets: HTTPS answers, and still asks for sign-in', async () => {
    const home = await newHome()
    await quietly(async () => {
      const d = await startDaemon(daemonOpts(home, { peerAccess: { trustLoopback: false } }))
      try {
        expect(d.tlsPort).toBeUndefined()
        await certify(join(home, 'tls'))
        await until(() => d.tlsPort)
        const get = (path: string) => fetch(`https://127.0.0.1:${d.tlsPort}${path}`, { redirect: 'manual', tls: { rejectUnauthorized: false } } as RequestInit)
        expect(((await (await get('/healthz')).json()) as { tls?: boolean }).tls).toBe(true)
        expect([401, 403]).toContain((await get('/api/fleet')).status)
        expect((await fetch(`http://127.0.0.1:${d.port}/healthz`)).status).toBe(200)
      } finally { d.stop() }
    })
  }, 30_000)
})

describe('can this computer turn HTTPS on?', () => {
  test('says the reason and nothing else, and asks Tailscale once in a while, not at every look', async () => {
    let asked = 0
    let t = 0
    const says = [{ ok: false, reason: 'no-tailscale', message: 'x' }, { ok: true, domain: 'demo-host.example.com' }] as const
    const check = createTlsSetupCheck({ diagnose: async () => says[asked++]!, now: () => t })
    expect(await Promise.all([check(), check()])).toEqual(['no-tailscale', 'no-tailscale'])
    t = 29_000
    expect(await check()).toBe('no-tailscale')
    expect(asked).toBe(1)
    t = 30_000
    expect(await check()).toBe('can')
  })
  test('not known when asking fails', async () => {
    expect(await createTlsSetupCheck({ diagnose: async () => { throw new Error('x') } })()).toBeNull()
  })
})
