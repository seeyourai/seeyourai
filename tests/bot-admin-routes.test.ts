// The routes that make, start, stop and remove bots: on a real daemon, with
// everything they would touch injected.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { connect } from 'node:net'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { botAdminRoutes, type BotAdminDeps } from '../src/commands/bot-admin-routes.ts'
import { startDaemon, type DaemonOpts } from '../src/commands/daemon.ts'
import type { VoiceService } from '../src/lib/voice/voice.ts'

const voice = {
  config: {}, availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
  transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0,
} as unknown as VoiceService

let root: string
let home: string
let bh: string
let services: string
let sessions: Set<string>
let calls: string[]
let loaded: boolean
let cloneGate: Promise<void> | null
/** The Telegram plugin, as the test says it is on this machine. */
let plugin: 'installed' | 'disabled' | 'missing'
/** What the test's `claude plugin …` was asked, and answers. */
let pluginRuns: string[][]
let pluginAnswer: () => Promise<{ code: number; stdout: string; stderr: string }>
let server: { port: number; stop: () => void } | undefined
const env = { tls: process.env.SEEYOURAI_TLS_PORT }

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-admin-')))
  home = join(root, 'home')
  bh = join(home, '.seeyourai')
  services = join(root, 'services')
  const harness = join(root, 'harness')
  for (const d of [join(bh, 'bots'), services, join(root, 'bin'), join(harness, 'src', 'commands'), join(harness, 'channels', 'web')]) mkdirSync(d, { recursive: true })
  writeFileSync(join(harness, 'src', 'commands', 'inject.ts'), '')
  writeFileSync(join(harness, 'channels', 'web', 'server.ts'), '')
  sessions = new Set()
  calls = []
  loaded = false
  cloneGate = null
  plugin = 'installed'
  pluginRuns = []
  pluginAnswer = async () => { plugin = 'installed'; return { code: 0, stdout: 'Installed telegram@claude-plugins-official', stderr: '' } }
})
afterEach(() => {
  server?.stop()
  server = undefined
  if (env.tls === undefined) delete process.env.SEEYOURAI_TLS_PORT
  else process.env.SEEYOURAI_TLS_PORT = env.tls
  rmSync(root, { recursive: true, force: true })
})

const claude = { which: () => '/usr/bin/claude', path: async () => null }
const admin = (over: BotAdminDeps = {}): BotAdminDeps => ({
  lifecycle: {
    platform: 'darwin', uid: 501, serviceDir: services, ready: claude, env: {}, watchdogCommand: ['watchdog'],
    exec: async cmd => {
      calls.push(cmd.join(' '))
      if (cmd[1] === 'print') return { code: loaded ? 0 : 113, stdout: '', stderr: '' }
      if (cmd[1] === 'bootout') loaded = false
      return { code: 0, stdout: '', stderr: '' }
    },
    killSession: async s => sessions.delete(s),
    sessionHome: async () => null,
    newSession: async s => {
      calls.push(`session ${s}`)
      if (sessions.has(s)) return false
      sessions.add(s)
      return true
    },
    currentSession: async () => null, tmuxAvailable: () => true, sleep: async () => {},
  },
  create: {
    harnessDir: join(root, 'harness'), home, shortcut: { bindir: join(root, 'bin'), runner: ['/opt/seeyourai'] }, which: () => null, channelDeps: async () => null, ready: claude,
    clone: async (_r, dir) => { await cloneGate; mkdirSync(dir, { recursive: true }); return true },
  },
  ready: { ...claude, sessionCreated: async () => new Date().toISOString(), capture: async () => '❯ ', channels: async () => [] },
  machine: { which: () => null, exec: async () => ({ code: 1, stdout: '', stderr: '' }), newestTurn: () => null, ollama: async () => ({ ok: false }), owner: async () => 'none', tmuxPath: async () => null, unitPath: () => join(root, 'none'), env: {}, home },
  // Never the real ~/.claude, ps or claude.
  telegram: {
    plugins: async () => () => plugin,
    observe: async (_bot, session) => ({ running: sessions.has(session), health: 'not-connected', detail: 'no process for it' }),
    claude: async () => '/usr/bin/claude',
    run: async argv => { pluginRuns.push(argv); return pluginAnswer() },
  },
  ...over,
})

async function up(over: Partial<DaemonOpts> = {}): Promise<string> {
  const probe = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('') })
  process.env.SEEYOURAI_TLS_PORT = String(probe.port)
  probe.stop(true)
  server = await startDaemon({
    port: 0, hostname: '127.0.0.1', botsDir: join(bh, 'bots'), seeyouraiHome: bh, harnessDir: join(root, 'harness'), hasSession: async s => sessions.has(s), version: 'test',
    tlsAutoRenew: false, voice, appApiPort: null, peerAccess: {}, ownerName: null, remotePeers: async () => [],
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    loginOnly: { cidrs: [], invalid: [] }, botAdmin: admin(), ...over,
  } as DaemonOpts)
  return `http://127.0.0.1:${server.port}`
}
type R = { status: number; body: any }
const call = async (url: string, body?: unknown): Promise<R> => {
  const r = await fetch(url, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: r.status, body: await r.json() }
}
const NEW = { name: 'scout', purpose: 'Keeps the notes.', where: 'new', consent: true }
// The answer clock (BotAdminDeps.timeUp): UP = the time is already up, NEVER = it never is.
const UP = (): Promise<unknown> => Promise.resolve()
const NEVER = (): Promise<unknown> => new Promise(() => {})
/** Until /state says the bot's job is done: yields to the server, never a timed wait. */
const jobDone = async (base: string, bot: string): Promise<void> => {
  for (let i = 0; i < 1000; i++) {
    if (!(await call(`${base}/api/bot/${bot}/state`)).body.job?.running) return
    await Bun.sleep(0)
  }
  throw new Error(`${bot}: its job never finished`)
}
const declare = (name: string, extra = '') => {
  const dir = join(home, name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'CLAUDE.md'), 'mine')
  writeFileSync(join(bh, 'bots', `${name}.env`), `BOT_DIR=${dir}\n${extra}`)
  return dir
}
const tree = () => [...new Bun.Glob('**/*').scanSync({ cwd: root, dot: true, onlyFiles: false })].filter(f => !/auth|daemon-key|\.watchdog/.test(f)).sort()

describe('who may', () => {
  const ROUTES: [string, string][] = [
    ['POST', '/api/new-bot'], ['POST', '/api/new-bot/plan'], ['GET', '/api/new-bot'], ['GET', '/api/new-bot/models'], ['GET', '/api/machine'],
    ['GET', '/api/bot/one/state'], ['POST', '/api/bot/one/start'], ['POST', '/api/bot/one/stop'], ['POST', '/api/bot/one/remove'],
    ['GET', '/api/bot/one/telegram'], ['POST', '/api/bot/one/telegram'],
  ]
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

  test("another web page cannot: foreign Origin on what acts, a rebound name on everything", async () => {
    declare('one')
    sessions.add('one')
    await up()
    const before = tree()
    for (const [method, path] of ROUTES) {
      const body = method === 'POST' ? JSON.stringify({ ...NEW, confirm: 'one' }) : ''
      for (const origin of ['https://evil.example', 'null', `http://127.0.0.1:${server!.port + 1}`]) {
        if (method === 'POST') for (const type of ['application/json', 'text/plain']) expect([path, origin, await raw(server!.port, method, path, { origin, 'content-type': type }, body)]).toEqual([path, origin, 403])
      }
      for (const host of ['evil.example', `evil.example:${server!.port}`]) {
        expect([path, host, await raw(server!.port, method, path, { host }, body)]).toEqual([path, host, 403])
        expect([path, host, await raw(server!.port, method, path, { host, origin: `http://${host}` }, body)]).toEqual([path, host, 403])
      }
    }
    expect(tree()).toEqual(before)
    expect(sessions.has('one')).toBe(true)
    expect(calls).toEqual([])
  })

  test('a device that may only sign in cannot, in the route itself too', async () => {
    declare('one')
    sessions.add('one')
    const o = { seeyouraiHome: bh, harnessDir: join(root, 'harness'), port: 1, hasSession: async (s: string) => sessions.has(s), deps: admin() }
    for (const [method, path] of ROUTES) {
      const url = new URL(`http://127.0.0.1${path}`)
      const req = () => new Request(url.href, { method, ...(method === 'POST' ? { body: JSON.stringify({ ...NEW, confirm: 'one' }) } : {}) })
      expect([path, (await botAdminRoutes(req(), url, { access: 'login' }, o))!.status]).toEqual([path, 403])
    }
    expect(existsSync(join(bh, 'bots', 'scout.env'))).toBe(false)
    expect(sessions.has('one')).toBe(true)
    expect(calls).toEqual([])
  })

  test('and through the daemon, from an address held to the sign-in page', async () => {
    declare('one')
    sessions.add('one')
    const base = await up({ loginOnly: { cidrs: ['127.0.0.0/8'], invalid: [] } } as Partial<DaemonOpts>)
    for (const [method, path] of ROUTES) {
      const r = await fetch(base + path, { method, redirect: 'manual', ...(method === 'POST' ? { body: JSON.stringify({ ...NEW, confirm: 'one' }), headers: { 'content-type': 'application/json' } } : {}) })
      expect([path, r.status]).toEqual([path, 403])
    }
    expect(sessions.has('one')).toBe(true)
  })

  test('only with the method it takes', async () => {
    const base = await up()
    for (const p of ['/api/bot/one/start', '/api/bot/one/stop', '/api/bot/one/remove', '/api/new-bot/plan']) expect((await call(base + p)).status, p).toBe(405)
    for (const p of ['/api/machine', '/api/new-bot/models', '/api/bot/one/state']) expect((await call(base + p, {})).status, p).toBe(405)
  })
})

describe('make', () => {
  test('makes it, starts it, and leaves whether it is up to /state', async () => {
    const base = await up()
    const r = await call(`${base}/api/new-bot`, NEW)
    expect(r).toMatchObject({ status: 200, body: { made: { name: 'scout', dir: join(home, 'bots', 'scout') } } })
    expect(r.body.ready).toBeUndefined()
    expect(sessions.has('scout')).toBe(true)
    expect(statSync(join(bh, 'bots', 'scout.env')).mode & 0o777).toBe(0o600)
    expect(readFileSync(join(home, 'bots', 'scout', 'AGENTS.md'), 'utf8')).toContain('Keeps the notes.')
    expect((await call(`${base}/api/bot/scout/state`)).body).toMatchObject({ bot: 'scout', job: { what: 'create', running: false } })
  })

  test('what is wrong, by field, before and after the button', async () => {
    const base = await up()
    const before = tree()
    expect((await call(`${base}/api/new-bot/plan`, { ...NEW, name: 'a b', purpose: '' })).body.errors).toMatchObject({ name: expect.any(String), purpose: expect.any(String) })
    for (const [bad, field] of [
      [{ name: '../x' }, 'name'], [{ name: 'a\nBOT_CMD=id' }, 'name'], [{ dir: join(root, 'harness', 'x') }, 'dir'], [{ where: 'repo', repo: 'ext::sh -c id' }, 'repo'], [{ where: 'repo', repo: '--upload-pack=id' }, 'repo'],
      [{ dir: 'x' }, 'dir'], [{ where: 'nowhere' }, 'dir'], [{ consent: 'true' }, 'consent'], [{ consent: undefined }, 'consent'], [{ purpose: 7 }, 'purpose'],
    ] as const) {
      const r = await call(`${base}/api/new-bot`, { ...NEW, ...bad })
      expect([JSON.stringify(bad), r.status, r.body.field]).toEqual([JSON.stringify(bad), 400, field])
    }
    for (const b of [null, [], 'x', 7]) expect((await call(`${base}/api/new-bot`, b)).status).toBe(400)
    expect(tree()).toEqual(before)
    expect(calls).toEqual([])
  })

  test('fails with nothing left, and says why', async () => {
    const d = admin()
    const base = await up({ botAdmin: { ...d, create: { ...d.create, clone: async () => { throw new Error('no such repository') } } } })
    const before = tree()
    const r = await call(`${base}/api/new-bot`, { ...NEW, where: 'repo', repo: '/srv/none' })
    expect(r.status).toBeGreaterThanOrEqual(400)
    expect(r.body.error).toContain('no such repository')
    expect(tree()).toEqual(before)
    expect((await call(`${base}/api/bot/scout/state`)).body).toMatchObject({ state: 'none', job: { running: false, failed: { error: expect.stringContaining('no such repository') } } })
  })

  test('made but tmux will not start it: it stays, and that is said', async () => {
    const d = admin()
    const base = await up({ botAdmin: { ...d, lifecycle: { ...d.lifecycle, newSession: async () => false } } })
    const r = await call(`${base}/api/new-bot`, NEW)
    expect(r).toMatchObject({ status: 200, body: { notStarted: expect.stringContaining('tmux could not') } })
    expect(existsSync(join(bh, 'bots', 'scout.env'))).toBe(true)
    expect((await call(`${base}/api/bot/scout/state`)).body.state).toBe('stopped')
  })

  test('pressed twice, together and after: one bot', async () => {
    const base = await up()
    const both = await Promise.all([call(`${base}/api/new-bot`, NEW), call(`${base}/api/new-bot`, NEW)])
    expect(both.map(r => r.status).sort()).toEqual([200, 409])
    expect((await call(`${base}/api/new-bot`, NEW)).status).toBe(409)
    expect(readdirSync(join(bh, 'bots'))).toEqual(['scout.env'])
    expect(calls.filter(c => c.startsWith('session'))).toEqual(['session scout'])
  })

  test('a slow one answers 202, refuses a second, and its outcome is in /state', async () => {
    let go!: () => void
    cloneGate = new Promise(r => (go = r))
    const base = await up({ botAdmin: admin({ timeUp: UP }) })
    const body = { ...NEW, where: 'repo', repo: '/srv/slow' }
    expect((await call(`${base}/api/new-bot`, body)).status).toBe(202)
    expect((await call(`${base}/api/bot/scout/state`)).body).toMatchObject({ state: 'none', job: { what: 'create', running: true } })
    expect((await call(`${base}/api/new-bot`, body)).status).toBe(409)
    go()
    await jobDone(base, 'scout')
    expect((await call(`${base}/api/bot/scout/state`)).body.job).toMatchObject({ running: false, result: { made: { name: 'scout' } } })
  })

  test('the folder it would use is named by the host, and no personal path leaks', async () => {
    const base = await up()
    const r = (await call(`${base}/api/new-bot`)).body
    expect(r.botsFolder).toBe('~/bots')
    expect(r.consent.claude).toContain('permission prompts off')
  })
})

describe('start, stop, remove', () => {
  const plist = (label: string) => `<plist><dict><key>Label</key><string>${label}</string><key>ProgramArguments</key><array><string>/x/seeyourai</string><string>launch</string><string>one</string></array></dict></plist>`

  test('start and stop', async () => {
    declare('one')
    const base = await up()
    expect((await call(`${base}/api/bot/one/state`)).body).toMatchObject({ state: 'stopped', dir: join(home, 'one') })
    expect((await call(`${base}/api/bot/one/start`, {})).status).toBe(200)
    expect(sessions.has('one')).toBe(true)
    expect((await call(`${base}/api/bot/one/stop`, {})).status).toBe(200)
    expect(sessions.has('one')).toBe(false)
  })

  test('stopping a supervised one unloads its service first, and says the file stays', async () => {
    declare('one')
    sessions.add('one')
    loaded = true
    writeFileSync(join(services, 'com.example.bot.one.plist'), plist('com.example.bot.one'))
    const base = await up()
    expect((await call(`${base}/api/bot/one/state`)).body.service).toMatchObject({ id: 'com.example.bot.one', loaded: true })
    const r = await call(`${base}/api/bot/one/stop`, {})
    expect(calls).toContain('launchctl bootout gui/501/com.example.bot.one')
    expect(r.body.did.join(' ')).toContain('starts again at your next login')
  })

  test('remove needs its name typed; the folder stays', async () => {
    const dir = declare('one')
    sessions.add('one')
    const base = await up()
    for (const body of [{}, { confirm: '' }, { confirm: 'On' }, { confirm: 'ONE' }, { confirm: true }, { confirm: ['one'] }]) expect((await call(`${base}/api/bot/one/remove`, body)).status, JSON.stringify(body)).toBe(400)
    expect(sessions.has('one')).toBe(true)
    const r = await call(`${base}/api/bot/one/remove`, { confirm: 'one' })
    expect(r).toMatchObject({ status: 200, body: { dir } })
    expect(sessions.has('one')).toBe(false)
    expect(existsSync(join(bh, 'bots', 'one.env'))).toBe(false)
    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toBe('mine')
  })

  test('a provisioned bot: only start, and the command that manages it', async () => {
    declare('one', 'PROVISIONED=app\n')
    sessions.add('one')
    const base = await up()
    for (const what of ['stop', 'remove']) {
      const r = await call(`${base}/api/bot/one/${what}`, { confirm: 'one' })
      expect(r).toMatchObject({ status: 409, body: { error: expect.stringContaining('seeyourai provision remove --bot one') } })
    }
    expect(sessions.has('one')).toBe(true)
    expect(existsSync(join(bh, 'bots', 'one.env'))).toBe(true)
    expect((await call(`${base}/api/bot/one/state`)).body.managed).toContain('provision remove')
    sessions.clear()
    expect((await call(`${base}/api/bot/one/start`, {})).status).toBe(200)
  })

  test('not declared, or not a name', async () => {
    const base = await up()
    for (const n of ['nobody', '..', '.env']) {
      expect((await call(`${base}/api/bot/${n}/stop`, {}).catch(() => ({ status: 404 }))).status, n).toBeGreaterThanOrEqual(400)
    }
    expect((await fetch(`${base}/api/bot/..%2f..%2fx/state`)).status).toBeGreaterThanOrEqual(400)
  })

  test('nor one a command line is at: Restart is refused too, before anything is ended', async () => {
    const { withBotLock } = await import('../src/lib/bot/bot-lock.ts')
    declare('one')
    sessions.add('one')
    const base = await up()
    await withBotLock(bh, 'one', 'stop', async () => {
      for (const what of ['start', 'stop', 'remove', 'restart']) expect(await call(`${base}/api/bot/one/${what}`, { confirm: 'one' }), what).toMatchObject({ status: 409, body: { error: expect.stringContaining('being stopped') } })
    })
    expect(sessions.has('one')).toBe(true)
    expect((await call(`${base}/api/bot/one/stop`, {})).status).toBe(200)
  })

  test('from a dashboard that was started in that very session', async () => {
    declare('one')
    sessions.add('one')
    const d = admin()
    const { currentSession: _, ...lifecycle } = d.lifecycle!
    const base = await up({ botAdmin: { ...d, lifecycle } })
    const was = { TMUX: process.env.TMUX, PATH: process.env.PATH }
    const fake = join(root, 'fakebin')
    mkdirSync(fake)
    writeFileSync(join(fake, 'tmux'), '#!/bin/sh\necho one\n')
    chmodSync(join(fake, 'tmux'), 0o755)
    Object.assign(process.env, { TMUX: '/nowhere/default,1,0', PATH: `${fake}:${was.PATH}` })
    try {
      expect((await call(`${base}/api/bot/one/stop`, {})).status).toBe(200)
    } finally {
      process.env.PATH = was.PATH
      if (was.TMUX === undefined) delete process.env.TMUX
      else process.env.TMUX = was.TMUX
    }
  })

  test('what may not be shown of a repository address', async () => {
    declare('one', "BOT_REPO='https://t0k/en@example.com/x'\n")
    const r = await fetch(`${await up()}/api/bot/one/config`)
    expect(await r.text()).not.toContain('t0k')
  })

  test('not two at once on one bot', async () => {
    declare('one')
    sessions.add('one')
    let go!: () => void
    const gate = new Promise<void>(r => (go = r))
    // The clock is the test's: time is up at once while the stop is held, and never after.
    let clock = UP
    const d = admin({ timeUp: () => clock() })
    const base = await up({ botAdmin: { ...d, lifecycle: { ...d.lifecycle, killSession: async s => { await gate; return sessions.delete(s) } } } })
    expect((await call(`${base}/api/bot/one/stop`, {})).status).toBe(202)
    for (const what of ['start', 'stop', 'remove']) expect((await call(`${base}/api/bot/one/${what}`, { confirm: 'one' })).status, what).toBe(409)
    go()
    await jobDone(base, 'one')
    clock = NEVER
    expect((await call(`${base}/api/bot/one/start`, {})).status).toBe(200)
  })
})

describe('telegram', () => {
  const TOKEN = '123456789:AAHsecretSECRETsecret_-x'
  const TG = 'plugin:telegram@claude-plugins-official'
  const env = (name: string) => readFileSync(join(bh, 'bots', `${name}.env`), 'utf8')
  const accessFile = (name: string) => join(bh, 'channels', name, 'telegram', 'access.json')
  /** Telegram, as the test says it answers; every address asked is kept. */
  const telegram = (answer: () => Response) => {
    const asked: string[] = []
    return { asked, fetch: async (url: string) => { asked.push(url); return answer() } }
  }
  const tg = (base: string, body?: unknown) => call(`${base}/api/bot/one/telegram`, body)

  test('a bot with no Telegram keys still has a section: off, no token, pairing', async () => {
    declare('one', 'BOT_CMD=claude\n')
    const r = await tg(await up())
    expect(r.status).toBe(200)
    expect(r.body).toEqual({
      bot: 'one', enabled: false, hasToken: false, sharedWith: [], localModel: false,
      plugin: { name: 'telegram@claude-plugins-official', state: 'installed', fix: 'claude plugin install telegram@claude-plugins-official --scope user', installing: false },
      observed: null, chatId: '', alerts: { problem: expect.stringContaining('no operator') },
      access: { file: accessFile('one'), dmPolicy: 'pairing', allowFrom: [], pending: [] },
    })
  })

  test('on is refused for a bot on a local model, and nothing is written', async () => {
    declare('one', `BOT_PROVIDER=ollama\nTELEGRAM_BOT_TOKEN=123:abc\nBOT_CMD=claude\n`)
    const before = env('one')
    const r = await tg(await up(), { action: 'enable' })
    expect(r.status).toBe(409)
    expect(r.body.error).toContain('local model')
    expect(env('one')).toBe(before)
  })

  test('on is refused without a token, and nothing is written', async () => {
    declare('one', 'BOT_CMD=claude\n')
    const before = env('one')
    const r = await tg(await up(), { action: 'enable' })
    expect(r.status).toBe(400)
    expect(r.body.error).toContain('token')
    expect(env('one')).toBe(before)
  })

  test('on and off edit only the channel in BOT_CMD, and the token never comes back', async () => {
    declare('one', `BOT_CMD='claude --dangerously-skip-permissions --dangerously-load-development-channels server:mail server:web'\nTELEGRAM_BOT_TOKEN=${TOKEN}\n`)
    const base = await up()
    const on = await tg(base, { action: 'enable' })
    expect([on.status, on.body.changed, on.body.enabled]).toEqual([200, true, true])
    expect(env('one')).toContain(`BOT_CMD='claude --dangerously-skip-permissions --dangerously-load-development-channels ${TG} server:mail server:web'`)
    expect((await tg(base, { action: 'enable' })).body.changed).toBe(false)
    const got = await fetch(`${base}/api/bot/one/telegram`)
    const text = await got.text()
    expect(JSON.parse(text)).toMatchObject({ enabled: true, hasToken: true })
    expect(text).not.toContain(TOKEN)
    const off = await tg(base, { action: 'disable' })
    expect([off.status, off.body.changed, off.body.enabled]).toEqual([200, true, false])
    expect(env('one')).toContain("BOT_CMD='claude --dangerously-skip-permissions --dangerously-load-development-channels server:mail server:web'")
    expect(env('one')).toContain(`TELEGRAM_BOT_TOKEN=${TOKEN}`)
  })

  test('a token another bot has: that bot is named, the token is not', async () => {
    declare('one', `TELEGRAM_BOT_TOKEN=${TOKEN}\n`)
    declare('two', `TELEGRAM_BOT_TOKEN=${TOKEN}\n`)
    declare('three', 'TELEGRAM_BOT_TOKEN=987:zzz\n')
    const t = telegram(() => Response.json({ ok: true, result: { username: 'pip_bot' } }))
    const base = await up({ botAdmin: admin({ telegramFetch: t.fetch }) })
    const r = await fetch(`${base}/api/bot/one/telegram`)
    const text = await r.text()
    expect(JSON.parse(text).sharedWith).toEqual(['two'])
    expect(text).not.toContain(TOKEN)
    // A typed token is checked against the others too.
    expect((await tg(base, { action: 'test', token: '987:zzz' })).body).toEqual({ ok: true, username: 'pip_bot', sharedWith: ['three'] })
  })

  test('the test asks getMe with the saved token, or the typed one; never getUpdates', async () => {
    declare('one', `TELEGRAM_BOT_TOKEN=${TOKEN}\n`)
    const t = telegram(() => Response.json({ ok: true, result: { username: 'pip_bot' } }))
    const base = await up({ botAdmin: admin({ telegramFetch: t.fetch }) })
    expect((await tg(base, { action: 'test' })).body).toEqual({ ok: true, username: 'pip_bot', sharedWith: [] })
    expect((await tg(base, { action: 'test', token: '42:typed' })).body.ok).toBe(true)
    expect(t.asked).toEqual([`https://api.telegram.org/bot${TOKEN}/getMe`, 'https://api.telegram.org/bot42:typed/getMe'])
    expect(t.asked.some(u => u.includes('getUpdates'))).toBe(false)
  })

  test('a token Telegram refuses, or no token: why, and never the token', async () => {
    declare('one', `TELEGRAM_BOT_TOKEN=${TOKEN}\n`)
    declare('two', '')
    const t = telegram(() => Response.json({ ok: false, error_code: 401, description: 'Unauthorized' }, { status: 401 }))
    const base = await up({ botAdmin: admin({ telegramFetch: t.fetch }) })
    const r = await fetch(`${base}/api/bot/one/telegram`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'test' }) })
    const text = await r.text()
    expect(r.status).toBe(200)
    expect(JSON.parse(text)).toMatchObject({ ok: false, reason: expect.stringContaining('does not know this token') })
    expect(text).not.toContain(TOKEN)
    expect((await call(`${base}/api/bot/two/telegram`, { action: 'test' })).body).toMatchObject({ ok: false, reason: expect.stringContaining('no token') })
    expect(t.asked.length).toBe(1)
  })

  test('who may message it: policy, allow, disallow, in its own access.json, keeping what the plugin set', async () => {
    declare('one')
    mkdirSync(join(bh, 'channels', 'one', 'telegram'), { recursive: true })
    writeFileSync(accessFile('one'), JSON.stringify({ dmPolicy: 'pairing', allowFrom: ['111'], groups: {}, pending: { abc: { senderId: '9' } }, ackReaction: '👀' }))
    const base = await up()
    expect((await tg(base)).body.access).toMatchObject({ dmPolicy: 'pairing', allowFrom: ['111'], pending: [{ code: 'abc', senderId: '9', expired: false }] })
    expect((await tg(base, { action: 'policy', policy: 'allowlist' })).body.access.dmPolicy).toBe('allowlist')
    expect((await tg(base, { action: 'allow', id: '222' })).body.access.allowFrom).toEqual(['111', '222'])
    expect((await tg(base, { action: 'disallow', id: '111' })).body.access.allowFrom).toEqual(['222'])
    const saved = JSON.parse(readFileSync(accessFile('one'), 'utf8'))
    expect(saved).toMatchObject({ dmPolicy: 'allowlist', allowFrom: ['222'], ackReaction: '👀', pending: { abc: { senderId: '9' } } })
  })

  test('on is refused while the plugin is missing, and says how to install it; nothing is written', async () => {
    declare('one', `TELEGRAM_BOT_TOKEN=${TOKEN}\nBOT_CMD=claude\n`)
    plugin = 'missing'
    const before = env('one')
    const base = await up()
    const r = await tg(base, { action: 'enable' })
    expect(r.status).toBe(409)
    expect(r.body.error).toContain('claude plugin install telegram@claude-plugins-official --scope user')
    expect(env('one')).toBe(before)
    expect((await tg(base)).body.plugin).toMatchObject({ state: 'missing', installing: false })
    plugin = 'disabled'
    expect((await tg(base, { action: 'enable' })).body.error).toContain('claude plugin enable telegram@claude-plugins-official --scope user')
  })

  test('install-plugin runs claude plugin install for the user, then the state says installed', async () => {
    declare('one', `TELEGRAM_BOT_TOKEN=${TOKEN}\nBOT_CMD='claude ${'--channels'} ${TG}'\n`)
    plugin = 'missing'
    const r = await tg(await up(), { action: 'install-plugin' })
    expect(r.status).toBe(200)
    expect(pluginRuns).toEqual([['/usr/bin/claude', 'plugin', 'install', 'telegram@claude-plugins-official', '--scope', 'user']])
    expect(r.body).toMatchObject({ ok: true, enabled: true, plugin: { state: 'installed', installing: false }, observed: { health: 'not-connected' } })
  })

  test('a plugin that is only turned off is turned on, not installed again', async () => {
    declare('one')
    plugin = 'disabled'
    pluginAnswer = async () => { plugin = 'installed'; return { code: 0, stdout: '', stderr: '' } }
    expect((await tg(await up(), { action: 'install-plugin' })).status).toBe(200)
    expect(pluginRuns).toEqual([['/usr/bin/claude', 'plugin', 'enable', 'telegram@claude-plugins-official', '--scope', 'user']])
  })

  test('a failed install says why, and GET keeps saying it until one works', async () => {
    declare('one')
    plugin = 'missing'
    pluginAnswer = async () => ({ code: 1, stdout: '', stderr: 'Plugin "telegram" not found in any marketplace' })
    const base = await up()
    const r = await tg(base, { action: 'install-plugin' })
    expect(r.status).toBe(502)
    expect(r.body.error).toContain('not found in any marketplace')
    expect((await tg(base)).body.plugin).toMatchObject({ state: 'missing', lastError: expect.stringContaining('not found in any marketplace') })
    pluginAnswer = async () => { plugin = 'installed'; return { code: 0, stdout: '', stderr: '' } }
    expect((await tg(base, { action: 'install-plugin' })).status).toBe(200)
    expect((await tg(base)).body.plugin.lastError).toBeUndefined()
  })

  test('an install that takes longer than the answer time: 202, and GET says installing until it is done', async () => {
    declare('one')
    plugin = 'missing'
    let finish = () => {}
    pluginAnswer = () => new Promise(r => { finish = () => { plugin = 'installed'; r({ code: 0, stdout: '', stderr: '' }) } })
    const base = await up({ botAdmin: admin({ timeUp: UP }) })
    const r = await tg(base, { action: 'install-plugin' })
    expect([r.status, r.body]).toEqual([202, { pending: true }])
    expect((await tg(base)).body.plugin).toMatchObject({ state: 'missing', installing: true })
    // A second press while it runs starts no second install.
    expect((await tg(base, { action: 'install-plugin' })).status).toBe(202)
    finish()
    for (let i = 0; i < 100 && (await tg(base)).body.plugin.installing; i++) await Bun.sleep(0)
    expect((await tg(base)).body.plugin).toMatchObject({ state: 'installed', installing: false })
    expect(pluginRuns.length).toBe(1)
  })

  test('approve a pairing: allowed, the plugin is told, and an empty TELEGRAM_CHAT_ID becomes theirs', async () => {
    declare('one', `TELEGRAM_BOT_TOKEN=${TOKEN}\n`)
    mkdirSync(join(bh, 'channels', 'one', 'telegram'), { recursive: true })
    const later = Date.now() + 3600_000
    writeFileSync(accessFile('one'), JSON.stringify({ dmPolicy: 'pairing', allowFrom: [], groups: {}, pending: {
      a1b2c3: { senderId: '111111111', chatId: '111111111', createdAt: Date.now(), expiresAt: later, replies: 1 },
      d4e5f6: { senderId: '222222222', chatId: '222222222', createdAt: Date.now(), expiresAt: later, replies: 1 },
    } }))
    const base = await up()
    const r = await tg(base, { action: 'approve', code: 'a1b2c3' })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ ok: true, senderId: '111111111', chatIdSet: '111111111', alerts: { to: '111111111', via: 'legacy' } })
    expect(r.body.said).toContain('TELEGRAM_CHAT_ID was empty, so it is now 111111111')
    expect(r.body.access).toMatchObject({ allowFrom: ['111111111'], pending: [{ code: 'd4e5f6' }] })
    expect(env('one')).toContain('TELEGRAM_CHAT_ID=111111111')
    expect(readFileSync(join(bh, 'channels', 'one', 'telegram', 'approved', '111111111'), 'utf8')).toBe('111111111')
    // A second approval leaves TELEGRAM_CHAT_ID as it is.
    const second = await tg(base, { action: 'approve', code: 'd4e5f6' })
    expect(second.body).toMatchObject({ chatIdSet: null, access: { allowFrom: ['111111111', '222222222'], pending: [] } })
    expect(env('one')).toContain('TELEGRAM_CHAT_ID=111111111')
    expect((await tg(base)).body.chatId).toBe('111111111')
  })

  test('deny clears a code; an unknown or expired code is refused and changes nothing', async () => {
    declare('one')
    mkdirSync(join(bh, 'channels', 'one', 'telegram'), { recursive: true })
    writeFileSync(accessFile('one'), JSON.stringify({ dmPolicy: 'pairing', allowFrom: [], groups: {}, pending: {
      old111: { senderId: '333333333', chatId: '333333333', createdAt: 1, expiresAt: 2 },
      new222: { senderId: '444444444', chatId: '444444444', createdAt: Date.now(), expiresAt: Date.now() + 3600_000 },
    } }))
    const base = await up()
    expect((await tg(base)).body.access.pending).toMatchObject([{ code: 'old111', expired: true }, { code: 'new222', expired: false }])
    const expired = await tg(base, { action: 'approve', code: 'old111' })
    expect(expired.status).toBe(404)
    expect(expired.body.error).toContain('expired')
    expect((await tg(base, { action: 'approve', code: 'nope' })).status).toBe(404)
    expect((await tg(base, { action: 'deny', code: 'nope' })).status).toBe(404)
    expect((await tg(base, { action: 'deny', code: 'new222' })).body.access.pending).toMatchObject([{ code: 'old111' }])
    const saved = JSON.parse(readFileSync(accessFile('one'), 'utf8'))
    expect(saved.allowFrom).toEqual([])
    expect(existsSync(join(bh, 'channels', 'one', 'telegram', 'approved'))).toBe(false)
    expect(env('one')).not.toContain('TELEGRAM_CHAT_ID')
  })

  test('what is refused: a bad policy, a @username, an unknown action, an unknown bot', async () => {
    declare('one')
    const base = await up()
    expect((await tg(base, { action: 'policy', policy: 'everyone' })).status).toBe(400)
    expect((await tg(base, { action: 'allow', id: '@sam' })).status).toBe(400)
    expect((await tg(base, { action: 'nope' })).status).toBe(400)
    expect(existsSync(accessFile('one'))).toBe(false)
    expect((await call(`${base}/api/bot/ghost/telegram`)).status).toBe(404)
  })
})

test('this machine', async () => {
  const base = await up()
  const r = (await call(`${base}/api/machine`)).body
  expect(r.ok).toBe(false)
  expect(r.checks.map((c: { id: string }) => c.id)).toEqual(expect.arrayContaining(['claude', 'login', 'tmux', 'bun', 'cron', 'daemon', 'ollama']))
})

describe('cliCommand: how the daemon runs its own CLI', () => {
  test('a binary install runs the binary itself: there is no src/cli.ts beside it', async () => {
    const { cliCommand } = await import('../src/commands/bot-admin-routes.ts')
    expect(cliCommand(true, '/runtime/2026.12.5-abc', ['bot', 'restart', 'one'])).toEqual([process.execPath, 'bot', 'restart', 'one'])
  })
  test('a checkout runs bun on its cli.ts', async () => {
    const { cliCommand } = await import('../src/commands/bot-admin-routes.ts')
    expect(cliCommand(false, '/src/seeyourai', ['bot', 'restart', 'one'])).toEqual([process.execPath, '/src/seeyourai/src/cli.ts', 'bot', 'restart', 'one'])
  })
})
