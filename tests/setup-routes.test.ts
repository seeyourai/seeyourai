// The setup page's routes, on a real daemon, with a fake claude and a fake Ollama.

import { tryMachineLock } from '../src/lib/core/machine-lock.ts'
import { withBotLock } from '../src/agents/lock.ts'
import { providerStateDir } from '../src/screen/session-notes.ts'
import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { connect } from 'node:net'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ClaudeLogin } from '../src/ai-setup/claude-login.ts'
import { startDaemon, type DaemonOpts } from '../src/commands/daemon.ts'
import { blocking, type MachineCheck } from '../src/commands/machine-check.ts'
import { OllamaPull, type OllamaDeps } from '../src/ai-setup/ollama-setup.ts'
import { setupRoutes, type SetupDeps } from '../src/commands/setup-routes.ts'
import { execCapture } from '../src/lib/core/proc.ts'
import type { VoiceService } from '../src/voice/voice.ts'
import { FakeOllama } from './fixtures/fake-ollama.ts'
import { tlsTestPort } from './fixtures/tls-port.ts'
import { mkdtempSync } from './tmp'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, describe, afterEach, beforeEach } = needs('listen')

const voice = {
  config: {}, availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
  transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0,
} as unknown as VoiceService

const FAKE = join(import.meta.dir, 'fixtures', 'fake-claude-login.ts')
const CODE = 'good-Code_1234567890#state-ABCDEF'
const BYPASS = (at: number) => ` WARNING: Claude Code running in Bypass Permissions mode

 By proceeding, you accept all responsibility.

 ${at === 0 ? '❯' : ' '} No, exit
 ${at === 1 ? '❯' : ' '} Yes, I accept
`

let root: string
let bh: string
let o: FakeOllama
let sessions: Set<string>
let at: number
let keys: string[]
let owner: string | null
let pane: string | undefined
const paneNow = () => pane ?? BYPASS(at)
let deps: SetupDeps & { login: ClaudeLogin; pull: OllamaPull }
let server: { port: number; stop: () => void } | undefined
const env = { tls: process.env.SEEYOURAI_TLS_PORT }

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-setup-')))
  bh = join(root, '.seeyourai')
  mkdirSync(join(bh, 'bots'), { recursive: true })
  o = new FakeOllama()
  sessions = new Set()
  at = 0
  keys = []
  owner = bh
  pane = undefined
  const ollama: OllamaDeps = { url: o.url, freeDisk: async () => 100e9, freeMemory: async () => 80 }
  const all = { PATH: process.env.PATH, HOME: root, FAKE_CLAUDE_DIR: root }
  deps = {
    login: new ClaudeLogin({ which: () => FAKE, path: async () => process.env.PATH!, home: root, platform: 'linux', env: all, exec: cmd => execCapture(cmd, { env: all }) }),
    pull: new OllamaPull(ollama),
    ollama,
    owner: { home: root, serviceDir: join(root, 'services'), sessionHome: async () => owner },
    screen: {
      ready: { sessionCreated: async () => new Date(Date.now() - 60_000).toISOString(), capture: async () => paneNow(), channels: async () => [], which: () => '/c', path: async () => null },
      capture: async () => paneNow(),
      key: async (_s, k) => { keys.push(k); at = k === 'Down' ? 1 : k === 'Up' ? 0 : at; if (k === 'Enter') pane = '────\n❯ \n────\n' },
      sleep: async () => {},
    },
    machine: { which: () => null, exec: async () => ({ code: 1, stdout: '', stderr: '' }), newestTurn: () => null, ollama: async () => ({ ok: false }), owner: async () => 'none', tmuxPath: async () => null, unitPath: () => join(root, 'none'), env: {}, home: root },
  }
})
afterEach(() => {
  deps.login.cancel()
  deps.pull.cancel()
  server?.stop()
  server = undefined
  o.stop()
  if (env.tls === undefined) delete process.env.SEEYOURAI_TLS_PORT
  else process.env.SEEYOURAI_TLS_PORT = env.tls
  rmSync(root, { recursive: true, force: true })
})

async function up(over: Partial<DaemonOpts> = {}): Promise<string> {
  process.env.SEEYOURAI_TLS_PORT = String(tlsTestPort())
  server = await startDaemon({
    port: 0, hostname: '127.0.0.1', botsDir: join(bh, 'bots'), seeyouraiHome: bh, harnessDir: root, hasSession: async s => sessions.has(s), version: 'test',
    tlsAutoRenew: false, voice, appApiPort: null, peerAccess: {}, ownerName: null, remotePeers: async () => [],
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    loginOnly: { cidrs: [], invalid: [] }, setup: deps, ...over,
  } as DaemonOpts)
  return `http://127.0.0.1:${server.port}`
}
const call = async (url: string, body?: unknown): Promise<{ status: number; body: any; text: string }> => {
  const r = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const text = await r.text()
  return { status: r.status, body: JSON.parse(text), text }
}
const declare = (name: string, extra = '') => {
  mkdirSync(join(root, name), { recursive: true })
  writeFileSync(join(bh, 'bots', `${name}.env`), `BOT_DIR=${join(root, name)}\n${extra}`)
}
const until = async (read: () => { state: string }, ...states: string[]) => {
  for (let i = 0; i < 400; i++) {
    if (states.includes(read().state)) return
    await Bun.sleep(20)
  }
  throw new Error(`still ${read().state}, wanted ${states}`)
}
/** What the fake claude was run as, if it was. */
const log = () => (existsSync(join(root, 'log')) ? readFileSync(join(root, 'log'), 'utf8') : '')

const ROUTES: [string, string][] = [
  ['GET', '/api/setup'], ['GET', '/api/setup/ollama'], ['POST', '/api/setup/login'], ['POST', '/api/setup/login/code'], ['POST', '/api/setup/login/cancel'], ['POST', '/api/setup/login/clear'],
  ['POST', '/api/setup/pull'], ['POST', '/api/setup/pull/cancel'], ['POST', '/api/setup/pull/clear'], ['POST', '/api/setup/model'], ['GET', '/api/setup/screen/one'], ['POST', '/api/setup/screen/one'],
]
const BODY = JSON.stringify({ code: CODE, model: 'qwen3.5:2b', id: 'x', choice: 'Yes, I accept' })
const raw = (port: number, method: string, path: string, headers: Record<string, string>, body = '') => new Promise<number>((resolve, reject) => {
  const h = { host: `127.0.0.1:${port}`, connection: 'close', 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)), ...headers }
  const s = connect(port, '127.0.0.1', () => s.write(`${method} ${path} HTTP/1.1\r\n${Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n${body}`))
  let buf = ''
  s.on('data', d => {
    buf += d.toString('latin1')
    const m = /^HTTP\/1\.1 (\d{3})/.exec(buf)
    if (m) { s.destroy(); resolve(Number(m[1])) }
  })
  s.on('error', reject)
})
/** Nothing was run, pulled, made or pressed. */
const untouched = () => {
  expect(log()).toBe('')
  expect(o.calls).toEqual([])
  expect(keys).toEqual([])
  expect([deps.login.state().state, deps.pull.state().state]).toEqual(['idle', 'idle'])
}

describe('who may', () => {
  test('another web page cannot: foreign Origin on what acts, a rebound name on everything', async () => {
    declare('one')
    sessions.add('one')
    await up()
    for (const [method, path] of ROUTES) {
      const body = method === 'POST' ? BODY : ''
      if (method === 'POST') for (const origin of ['https://evil.example', 'null', `http://127.0.0.1:${server!.port + 1}`]) for (const type of ['application/json', 'text/plain']) {
        expect([path, origin, await raw(server!.port, method, path, { origin, 'content-type': type }, body)]).toEqual([path, origin, 403])
      }
      for (const host of ['evil.example', `evil.example:${server!.port}`]) {
        expect([path, host, await raw(server!.port, method, path, { host }, body)]).toEqual([path, host, 403])
        expect([path, host, await raw(server!.port, method, path, { host, origin: `http://${host}` }, body)]).toEqual([path, host, 403])
      }
    }
    untouched()
  })

  test('a device that may only sign in cannot, in the route itself too', async () => {
    declare('one')
    sessions.add('one')
    for (const [method, path] of ROUTES) for (const access of ['login', 'guest', 'other'] as never[]) {
      const url = new URL(`http://127.0.0.1${path}`)
      const req = new Request(url.href, { method, ...(method === 'POST' ? { body: BODY } : {}) })
      expect([path, (await setupRoutes(req, url, { access }, { seeyouraiHome: bh, port: 1, hasSession: async (s: string) => sessions.has(s), deps }))!.status]).toEqual([path, 403])
    }
    untouched()
  })

  test('and through the daemon, from an address held to the sign-in page', async () => {
    const base = await up({ loginOnly: { cidrs: ['127.0.0.0/8'], invalid: [] } } as Partial<DaemonOpts>)
    for (const [method, path] of ROUTES) {
      const r = await fetch(base + path, { method, redirect: 'manual', ...(method === 'POST' ? { body: BODY, headers: { 'content-type': 'application/json' } } : {}) })
      expect([path, r.status]).toEqual([path, 403])
    }
    untouched()
  })

  test('only with the method it takes, and a JSON object', async () => {
    const base = await up()
    for (const [method, path] of ROUTES) {
      if (path.includes('/screen/')) continue
      expect([path, (await fetch(base + path, method === 'GET' ? { method: 'POST', body: '{}' } : {})).status]).toEqual([path, 405])
    }
    expect((await fetch(`${base}/api/setup/screen/one`, { method: 'DELETE' })).status).toBe(405)
    for (const b of [null, [], 'x', 7]) expect((await call(`${base}/api/setup/login`, b)).status).toBe(400)
    expect((await call(`${base}/api/setup/login/code`, { code: 'x'.repeat(20_000) })).status).toBe(413)
    untouched()
  })
})

describe('what is true here', () => {
  test('an empty machine', async () => {
    const base = await up()
    const r = (await call(`${base}/api/setup`)).body
    expect(r).toMatchObject({ bots: [], claude: { installed: true, loggedIn: false }, login: { state: 'idle' }, pull: { state: 'idle' }, brain: { source: 'default', exists: false } })
    expect(r.needs.map((c: { id: string }) => c.id)).toContain('tmux')
  })

  test('what a bot needs is the programs; signing in is a step of its own', () => {
    const c = (id: string, state: string) => ({ id, state, label: id, required: true, detail: '' }) as MachineCheck
    expect(blocking([c('claude', 'fail'), c('login', 'fail'), c('tmux', 'ok'), c('bun', 'fail'), c('cron', 'fail')]).map(x => x.id)).toEqual(['claude', 'bun'])
  })

  test('bots, what they run on, and whether they are up', async () => {
    declare('one', 'TMUX_SESSION=uno\n')
    declare('two', 'BOT_PROVIDER=ollama\n')
    sessions.add('uno')
    const base = await up()
    expect((await call(`${base}/api/setup`)).body.bots).toEqual([{ name: 'one', provider: 'claude', running: true }, { name: 'two', provider: 'ollama', running: false }])
  })

  test('Ollama: there, its models, the suggestion; how many bots run beside it', async () => {
    declare('one')
    sessions.add('one')
    o.models = [{ name: 'a:latest', numCtx: 4096 }]
    const base = await up()
    const r = (await call(`${base}/api/setup/ollama`)).body
    expect(r).toMatchObject({ running: true, models: [{ name: 'a:latest' }], suggested: { name: 'qwen3.5:2b', what: '2.7 GB download' }, download: 'https://ollama.com/download' })
    expect(r.memory.join(' ')).toContain('1 ')
    o.stop()
    expect((await call(`${base}/api/setup/ollama`)).body).toMatchObject({ running: false, reason: expect.any(String) })
  })
})

describe('signing in', () => {
  test('link, wrong code, right code; the code and the terminal are in no answer', async () => {
    const base = await up()
    const seen: string[] = []
    const go = async (path: string, body?: unknown) => { const r = await call(base + path, body); seen.push(r.text); return r }
    expect((await go('/api/setup')).body.claude.loggedIn).toBe(false)
    expect((await go('/api/setup/login', {})).status).toBe(200)
    expect((await go('/api/setup/login', {})).status).toBe(409) // one at a time
    await until(() => deps.login.state(), 'waiting')
    expect((await go('/api/setup')).body.login.url).toStartWith('https://claude.com/cai/oauth/authorize?')
    expect((await go('/api/setup/login/code', { code: `${CODE} x` })).status).toBe(400)
    expect((await go('/api/setup/login/code', { code: `wrong-${CODE}` })).status).toBe(200)
    await until(() => deps.login.state(), 'failed')
    expect((await go('/api/setup')).body.login.detail).toEqual(expect.any(String))
    await go('/api/setup/login', {})
    await until(() => deps.login.state(), 'waiting')
    await go('/api/setup/login/code', { code: CODE })
    await until(() => deps.login.state(), 'done')
    expect((await go('/api/setup')).body).toMatchObject({ claude: { loggedIn: true }, login: { state: 'done' } })
    const runs = log().split('login').length
    expect((await go('/api/setup/login', {})).body.login).toMatchObject({ state: 'done', detail: 'This machine is already signed in to Claude.' })
    expect(log().split('login').length).toBe(runs)
    for (const t of seen) for (const secret of ['good-Code', 'state-ABCDEF', 'Paste code', '\\u001b']) expect(t).not.toContain(secret)
  }, 30_000)

  test('a page that sees the sign-in says so, so the Steward can be made; signed out says nothing', async () => {
    let seen = 0
    const base = await up({ onSignedIn: () => { seen++ } })
    await call(`${base}/api/setup`)
    expect(seen).toBe(0)
    await call(`${base}/api/setup/login`, {})
    await until(() => deps.login.state(), 'waiting')
    await call(`${base}/api/setup/login/code`, { code: CODE })
    await until(() => deps.login.state(), 'done')
    await call(`${base}/api/setup`)
    expect(seen).toBeGreaterThan(0)
  }, 20_000)

  test('cancel ends it', async () => {
    const base = await up()
    await call(`${base}/api/setup/login`, {})
    await until(() => deps.login.state(), 'waiting')
    expect((await call(`${base}/api/setup/login/cancel`, {})).body.login.state).toBe('cancelled')
    await call(`${base}/api/setup/login`, {})
    await until(() => deps.login.state(), 'waiting')
    writeFileSync(join(root, 'signed-in'), '') // in a terminal
    expect((await call(`${base}/api/setup`)).body).toMatchObject({ claude: { loggedIn: true }, login: { state: 'done', detail: expect.stringContaining('some other way') } })
    rmSync(join(root, 'signed-in'))
    expect((await call(`${base}/api/setup/login/code`, { code: CODE })).status).toBe(409)
  }, 20_000)
})

describe('a model', () => {
  test('pulled, then a copy with room in it', async () => {
    const base = await up()
    for (const model of ['a b', '--x', 5, undefined]) expect((await call(`${base}/api/setup/pull`, { model })).status).toBe(400)
    expect((await call(`${base}/api/setup/pull`, { model: 'qwen3.5:2b' })).status).toBe(200)
    await until(() => deps.pull.state(), 'done')
    expect((await call(`${base}/api/setup`)).body.pull.state).toBe('done')
    o.models = [{ name: 'qwen3.5:2b' }]
    const r = await call(`${base}/api/setup/model`, { model: 'qwen3.5:2b' })
    expect(r).toMatchObject({ status: 200, body: { model: 'qwen3.5-2b-32k', context: 32768 } })
    expect((await call(`${base}/api/setup/model`, { model: 'not-here' })).status).toBe(409)
    expect((await call(`${base}/api/setup/pull/clear`, {})).body.pull.state).toBe('idle')
  })

  test('a pull can be cancelled; one at a time', async () => {
    o.pull = { lines: FakeOllama.good(0.4), hold: true }
    const base = await up()
    await call(`${base}/api/setup/pull`, { model: 'qwen3.5:2b' })
    expect((await call(`${base}/api/setup/pull`, { model: 'qwen3.5:2b' })).status).toBe(409)
    await call(`${base}/api/setup/pull/cancel`, {})
    await until(() => deps.pull.state(), 'cancelled')
  })
})

describe('a question of Claude Code', () => {
  test('its own words, and the answer that was tapped', async () => {
    declare('one')
    sessions.add('one')
    const base = await up()
    const { screen } = (await call(`${base}/api/setup/screen/one`)).body
    expect(screen).toMatchObject({ stuck: 'bypass', rows: ['No, exit', 'Yes, I accept'] })
    expect(screen.text).toContain('you accept all responsibility')
    expect((await call(`${base}/api/setup/screen/one`, { id: 'other', choice: 'Yes, I accept' })).status).toBe(409)
    expect((await call(`${base}/api/setup/screen/one`, { id: screen.id, choice: 'Yes' })).status).toBe(409)
    expect(keys).toEqual([])
    // Being stopped or restarted; or another home's bot of that name.
    for (const what of ['stop', 'restart'] as const) {
      const r = await withBotLock(bh, 'one', what, () => call(`${base}/api/setup/screen/one`, { id: screen.id, choice: 'Yes, I accept' }))
      expect([r.status, r.body.error]).toEqual([409, expect.stringMatching(/^one is being (stopped|restarted) right now$/)])
    }
    owner = '/somewhere/else'
    const theirs = await call(`${base}/api/setup/screen/one`, { id: screen.id, choice: 'Yes, I accept' })
    expect([theirs.status, theirs.body.error]).toEqual([409, expect.stringContaining('is of the agent in /somewhere/else')])
    expect(keys).toEqual([])
    owner = bh
    expect((await call(`${base}/api/setup/screen/one`, { id: screen.id, choice: 'Yes, I accept' })).status).toBe(200)
    expect(keys).toEqual(['Down', 'Enter'])
    pane = undefined
    at = 0
    // Something else is typing into that bot: a schedule, a message, its watchdog.
    const release = tryMachineLock(join(providerStateDir(bh, 'one'), 'inject.lock'))!
    const busy = await call(`${base}/api/setup/screen/one`, { id: screen.id, choice: 'Yes, I accept' })
    release()
    expect([busy.status, busy.body.error]).toEqual([409, 'Its screen is being answered or typed into right now. Look again.'])
    // A bot at work asks about an action of its own.
    for (const p of [' Bash command\n\n   rm -rf ~/x\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n Esc to cancel', ' Claude wants to control your computer\n ❯ 1. Allow\n   2. Deny\n\n Enter to confirm']) {
      pane = p
      expect((await call(`${base}/api/setup/screen/one`)).body).toEqual({ screen: null })
      for (const choice of ['1. Yes', '1. Allow', 'enter']) expect((await call(`${base}/api/setup/screen/one`, { id: screen.id, choice })).status).toBe(409)
    }
    expect(keys).toEqual(['Down', 'Enter'])
    pane = undefined
  })

  test('only of a bot this harness has, and that runs', async () => {
    const base = await up()
    expect((await call(`${base}/api/setup/screen/nope`)).status).toBe(404)
    for (const name of ['..%2Fone', '%2e%2e%2fone', 'a%0ab', '..']) expect([name, (await fetch(`${base}/api/setup/screen/${name}`)).status]).toEqual([name, 404])
    declare('one')
    expect((await call(`${base}/api/setup/screen/one`)).body).toEqual({ screen: null })
  })
})
