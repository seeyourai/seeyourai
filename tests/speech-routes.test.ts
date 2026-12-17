// The routes that set up speech to text: on a real daemon, with everything they
// would touch injected.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { createHash } from 'node:crypto'
import { connect } from 'node:net'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startDaemon, type DaemonOpts } from '../src/commands/daemon.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { speechRoutes } from '../src/commands/speech-routes.ts'
import { createSpeechSetup, type SpeechDeps } from '../src/lib/voice/speech-setup.ts'
import { createVoiceService, voiceConfigFromEnv } from '../src/lib/voice/voice.ts'
import { tlsTestPort } from './fixtures/tls-port.ts'
import { mkdtempSync } from './tmp'

const BODY = new Uint8Array(5000).fill(7)
BODY.set(Buffer.from('lmgg'))
const MODEL = { name: 'ggml-small.en.bin', bytes: 5000, sha256: createHash('sha256').update(BODY).digest('hex'), url: 'https://models.example/m.bin' }

let root: string
let ran: string[]
let gate: Promise<void>
let open: () => void
let server: { port: number; stop: () => void } | undefined
const env = { tls: process.env.SEEYOURAI_TLS_PORT }

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'syai-speech-r-'))
  mkdirSync(join(root, 'bin'))
  writeFileSync(join(root, 'bin', 'brew'), '', { mode: 0o755 })
  ran = []
  gate = new Promise(r => { open = r })
})
afterEach(() => {
  open()
  server?.stop()
  server = undefined
  if (env.tls === undefined) delete process.env.SEEYOURAI_TLS_PORT
  else process.env.SEEYOURAI_TLS_PORT = env.tls
  rmSync(root, { recursive: true, force: true })
})

const deps = (over: SpeechDeps = {}): SpeechDeps => ({
  platform: 'darwin', arch: 'arm64', home: root, env: {}, dirs: [join(root, 'bin')], model: MODEL, freeBytes: () => 1e12,
  run: async (cmd, o) => {
    ran.push(cmd.join(' '))
    await gate
    if (!o.signal.aborted) for (const t of ['ffmpeg', 'whisper-cli']) writeFileSync(join(root, 'bin', t), '', { mode: 0o755 })
    return { code: 0, tail: [] }
  },
  fetch: async () => new Response(BODY),
  check: async () => ({ text: '', empty: true, ms: 1 }),
  ...over,
})
// What the daemon makes of its own environment, here of the temp folder.
const liveConfig = () => {
  const c = voiceConfigFromEnv({}, { home: root, dirs: [join(root, 'bin')] })
  c.kokoro = null
  return c
}

async function up(over: Partial<DaemonOpts> = {}): Promise<string> {
  process.env.SEEYOURAI_TLS_PORT = String(tlsTestPort())
  const bh = join(root, '.seeyourai')
  mkdirSync(join(bh, 'bots'), { recursive: true })
  server = await startDaemon({
    port: 0, hostname: '127.0.0.1', botsDir: join(bh, 'bots'), seeyouraiHome: bh, hasSession: async () => false, version: 'test',
    tlsAutoRenew: false, voice: createVoiceService(liveConfig()), appApiPort: null, peerAccess: {}, ownerName: null, remotePeers: async () => [],
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    loginOnly: { cidrs: [], invalid: [] }, speech: deps(), ...over,
  } as DaemonOpts)
  return `http://127.0.0.1:${server.port}`
}
const call = async (url: string, method = 'GET'): Promise<{ status: number; body: any }> => {
  const r = await fetch(url, { method })
  return { status: r.status, body: await r.json() }
}
const until = async (f: () => Promise<boolean>) => {
  for (let i = 0; i < 100; i++) { if (await f()) return; await Bun.sleep(20) }
  throw new Error('never')
}
const untouched = () => {
  expect(ran).toEqual([])
  expect(existsSync(join(root, '.local'))).toBe(false)
  expect(readdirSync(join(root, 'bin'))).toEqual(['brew'])
}

const ROUTES = [['GET', '/api/speech'], ['POST', '/api/speech/setup'], ['POST', '/api/speech/cancel']] as const

describe('who may', () => {
  const raw = (port: number, method: string, path: string, headers: Record<string, string>) => new Promise<number>((resolve, reject) => {
    const h = { host: `127.0.0.1:${port}`, connection: 'close', 'content-length': '0', ...headers }
    const s = connect(port, '127.0.0.1', () => s.write(`${method} ${path} HTTP/1.1\r\n${Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`))
    let buf = ''
    s.on('data', d => {
      buf += d.toString('latin1')
      const m = /^HTTP\/1\.1 (\d{3})/.exec(buf)
      if (m) { s.destroy(); resolve(Number(m[1])) }
    })
    s.on('error', reject)
  })

  needs('listen').test('another web page cannot: foreign Origin on what acts, a rebound name on everything', async () => {
    await up()
    for (const [method, path] of ROUTES) {
      for (const origin of ['https://evil.example', 'null', `http://127.0.0.1:${server!.port + 1}`]) {
        if (method === 'POST') expect([path, origin, await raw(server!.port, method, path, { origin, 'content-type': 'text/plain' })]).toEqual([path, origin, 403])
      }
      for (const host of ['evil.example', `evil.example:${server!.port}`]) {
        expect([path, host, await raw(server!.port, method, path, { host })]).toEqual([path, host, 403])
        expect([path, host, await raw(server!.port, method, path, { host, origin: `http://${host}` })]).toEqual([path, host, 403])
      }
    }
    untouched()
    // The same, from its own page.
    expect(await raw(server!.port, 'POST', '/api/speech/setup', { origin: `http://127.0.0.1:${server!.port}` })).toBe(202)
  })

  test('a device that may only sign in cannot, in the route itself', async () => {
    const setup = createSpeechSetup(deps())
    for (const [method, path] of ROUTES) {
      const url = new URL(`http://127.0.0.1${path}`)
      expect([path, (await speechRoutes(new Request(url.href, { method }), url, { access: 'login' }, setup))!.status]).toEqual([path, 403])
      expect([path, (await speechRoutes(new Request(url.href, { method }), url, { access: 'full' }, setup))!.status]).not.toEqual([path, 403])
    }
    setup.cancel()
  })

  test('and the dashboard tells the route who is asking', async () => {
    const web = webRoute({ voice: createVoiceService(liveConfig()), speech: deps() } as Parameters<typeof webRoute>[0])
    for (const [method, path] of ROUTES) expect([path, (await web(new Request(`http://127.0.0.1${path}`, { method }), { access: 'login' }))?.status]).toEqual([path, 403])
    untouched()
  })

  needs('listen').test('and through the daemon, from an address held to the sign-in page', async () => {
    const base = await up({ loginOnly: { cidrs: ['127.0.0.0/8'], invalid: [] } } as Partial<DaemonOpts>)
    for (const [method, path] of ROUTES) expect([path, (await fetch(base + path, { method, redirect: 'manual' })).status]).toEqual([path, 403])
    untouched()
  })

  needs('listen').test('only with the method it takes', async () => {
    const base = await up()
    expect((await call(`${base}/api/speech`, 'POST')).status).toBe(405)
    for (const p of ['setup', 'cancel']) expect((await call(`${base}/api/speech/${p}`)).status).toBe(405)
    untouched()
  })
})

needs('listen').describe('setting up', () => {
  test('start, watch, done; and the microphone works with no restart', async () => {
    const base = await up()
    expect((await call(`${base}/api/voice`)).body.transcribe.ok).toBe(false)
    expect((await call(`${base}/api/speech`)).body).toMatchObject({ running: false, plan: { can: true, ready: false }, host: expect.any(String) })
    expect(await call(`${base}/api/speech/setup`, 'POST')).toMatchObject({ status: 202, body: { running: true } })
    expect((await call(`${base}/api/speech/setup`, 'POST')).status).toBe(409)
    expect((await call(`${base}/api/speech`)).body).toMatchObject({ running: true, progress: { step: 'tools' } })
    open()
    await until(async () => !(await call(`${base}/api/speech`)).body.running)
    expect((await call(`${base}/api/speech`)).body).toMatchObject({ plan: { ready: true }, result: { ok: true } })
    expect((await call(`${base}/api/voice`)).body.transcribe).toMatchObject({ ok: true, missing: [] })
    expect(ran).toHaveLength(1)
  })

  test('it is tried through the voice service the microphone uses', async () => {
    open()
    let listened = 0
    const voice = createVoiceService(liveConfig())
    voice.transcribe = async () => { listened++; throw new Error('whisper exited 3') }
    const { check: _, ...rest } = deps()
    const base = await up({ voice, speech: rest })
    await call(`${base}/api/speech/setup`, 'POST')
    await until(async () => !(await call(`${base}/api/speech`)).body.running)
    expect(listened).toBe(1)
    expect((await call(`${base}/api/speech`)).body.result).toMatchObject({ ok: false, error: expect.stringContaining('whisper exited 3') })
  })

  test('stop', async () => {
    const base = await up()
    expect((await call(`${base}/api/speech/cancel`, 'POST')).status).toBe(409)
    await call(`${base}/api/speech/setup`, 'POST')
    expect(await call(`${base}/api/speech/cancel`, 'POST')).toMatchObject({ status: 200, body: { running: true, stopping: true } })
    await Bun.sleep(100)
    expect((await call(`${base}/api/speech`)).body).toMatchObject({ running: true, stopping: true })
    expect((await call(`${base}/api/speech/setup`, 'POST')).status).toBe(409)
    open()
    await until(async () => !(await call(`${base}/api/speech`)).body.running)
    expect((await call(`${base}/api/speech`)).body.result).toMatchObject({ ok: false, why: 'cancelled' })
  })

  test('the daemon stops: so does the setup', async () => {
    const base = await up()
    await call(`${base}/api/speech/setup`, 'POST')
    const s = createSpeechSetup(deps())
    expect(s.status()).toMatchObject({ running: true, elsewhere: true })
    server!.stop()
    server = undefined
    open()
    await until(async () => !s.status().running)
    expect(s.status().result).toMatchObject({ ok: false, why: 'cancelled' })
    expect(readdirSync(join(root, 'bin'))).toEqual(['brew'])
  })

  test('what cannot be done is refused with the command', async () => {
    const base = await up({ speech: deps({ platform: 'linux', osRelease: () => 'ID=arch' }) } as Partial<DaemonOpts>)
    expect(await call(`${base}/api/speech/setup`, 'POST')).toMatchObject({ status: 409, body: { fix: { command: 'sudo pacman -S ffmpeg whisper-cpp' } } })
    expect(ran).toEqual([])
  })
})
