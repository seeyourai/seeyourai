// The dashboard's Update button: who may, what GET says, and that POST takes the lock,
// records the run and only then starts the command as its own job. The plan and the job
// start are injected: nothing is updated or started. The job launcher itself is tested
// at the bottom with a fake launchctl / systemd-run.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { updateRoutes, type UpdateRouteDeps } from '../src/commands/update-routes.ts'
import { takeUpdateLocks, updateLockHolder } from '../src/commands/update-lock.ts'
import type { PlanResult } from '../src/commands/update-plan.ts'
import { readUpdateState, updateFiles, writeUpdateState, type UpdateState } from '../src/commands/update-state.ts'
import { cleanUpUpdateJob, jobEnv, launchedHow, startUpdateJob, systemdRunArgs, updateJobLabel, updateJobPlist, updateJobPlistPath } from '../src/commands/update-job.ts'
import { startDaemon, type DaemonOpts } from '../src/commands/daemon.ts'
import type { VoiceService } from '../src/lib/voice/voice.ts'
import { tlsTestPort } from './fixtures/tls-port.ts'
import { mkdtempSync } from './tmp'

let root: string
let home: string
let harness: string
let spawned: { cmd: string[]; env: Record<string, string | undefined>; log: string; stateAtStart: UpdateState | null; lockAtStart: ReturnType<typeof updateLockHolder> }[]
let plans: { fetch: boolean }[]
let clock: number
let server: { port: number; stop: () => void } | undefined

const PLAN: PlanResult = {
  kind: 'plan',
  plan: {
    dir: '', branch: 'main', target: 'origin/main', oldSha: 'a'.repeat(40), newSha: 'b'.repeat(40),
    commits: [{ sha: 'bbbbbbb', subject: 'a new thing' }], ahead: 1, behind: 0, upToDate: false, depsChanged: false,
    move: { kind: 'ff', branch: 'main' },
  },
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-updroute-')))
  home = join(root, 'home')
  harness = join(root, 'harness')
  mkdirSync(home, { recursive: true })
  mkdirSync(harness, { recursive: true })
  writeFileSync(join(harness, 'VERSION'), '9.9.9\n')
  spawned = []
  plans = []
  clock = 1_000_000_000_000
})
afterEach(() => {
  server?.stop()
  server = undefined
  rmSync(root, { recursive: true, force: true })
})

const NEW = 'b'.repeat(40)
const deps = (o: { fail?: boolean } = {}): UpdateRouteDeps => ({
  plan: async (_dir, x) => { plans.push(x); return PLAN },
  start: async (cmd, env, x) => {
    if (o.fail) throw new Error('launchctl said no')
    spawned.push({ cmd, env, log: x.logFile, stateAtStart: readUpdateState(home), lockAtStart: updateLockHolder(home) })
    return { how: 'launchd', name: 'ai.seeyour.update.test' }
  },
  now: () => clock,
})
const opts = (d = deps()) => ({ harnessDir: harness, seeyouraiHome: home, port: 4399, runner: ['/x/bin/seeyourai'], deps: d })
/** The Owner's own signed-in session, sign-in required: what starting an update needs. */
const OWNER = { via: 'session', signIn: true, scope: 'owner' } as const
const call = async (method: string, path = '/api/harness/update', access: 'full' | 'login' | 'host' | undefined = 'full', d?: UpdateRouteDeps, o: { body?: unknown; origin?: string } = {}) => {
  const url = new URL(`http://127.0.0.1${path}`)
  const headers: Record<string, string> = { host: '127.0.0.1', ...(o.origin ? { origin: o.origin } : {}) }
  const body = method === 'POST' ? JSON.stringify(o.body ?? { expect: NEW }) : undefined
  const r = (await updateRoutes(new Request(url.href, { method, headers, body }), url, { access, ...(access === 'full' ? OWNER : {}) }, opts(d)))!
  return { status: r.status, body: (await r.json()) as any }
}
/** A pid that is not running any more. */
async function deadPid(): Promise<number> {
  const p = Bun.spawn(['true'])
  await p.exited
  return p.pid
}

describe('who may', () => {
  test('a device held to sign-in, or another host, may neither look nor start', async () => {
    for (const access of ['login', 'host'] as const) {
      expect((await call('GET', undefined, access)).status).toBe(403)
      expect((await call('POST', undefined, access)).status).toBe(403)
    }
    expect(spawned).toEqual([])
    expect(plans).toEqual([])
  })

  test('other paths are not this route', async () => {
    const url = new URL('http://127.0.0.1/api/harness/updates')
    expect(await updateRoutes(new Request(url.href), url, { access: 'full' }, opts())).toBeNull()
  })

  test('only GET and POST', async () => {
    expect((await call('DELETE')).status).toBe(405)
  })
})

describe('GET', () => {
  test('what an update would bring; the remote is fetched at most every 10 minutes, ?refresh=1 at most once a minute', async () => {
    // The version is the checkout's release tag (src/lib/core/release-version.ts), not a file.
    const git = (...args: string[]) => { const g = Bun.spawnSync(['git', '-C', harness, '-c', 'user.name=t', '-c', 'user.email=t@invalid', '-c', 'commit.gpgsign=false', ...args]); if (g.exitCode !== 0) throw new Error(g.stderr.toString()) }
    git('init', '-q'); git('add', '-A'); git('commit', '-q', '-m', 'a release'); git('tag', 'v2031.1.1')
    const r = await call('GET')
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ version: '2031.1.1', branch: 'main', sha: 'aaaaaaa', newSha: NEW, available: true, ahead: 1, blocked: null, run: null })
    expect(r.body.commits).toEqual([{ sha: 'bbbbbbb', subject: 'a new thing' }])
    await call('GET') // within 10 min: no fetch
    clock += 30_000
    await call('GET', '/api/harness/update?refresh=1') // within the minute: no fetch
    clock += 31_000
    await call('GET', '/api/harness/update?refresh=1') // a minute on: fetch
    await call('GET', '/api/harness/update?refresh=1') // hammered: no fetch
    clock += 11 * 60_000
    await call('GET')
    expect(plans.map(p => p.fetch)).toEqual([true, false, false, true, false, true])
  })

  test('another web page may not read it either', async () => {
    expect((await call('GET', undefined, 'full', undefined, { origin: 'https://evil.example' })).status).toBe(403)
    expect(plans).toEqual([])
    expect((await call('GET', undefined, 'full', undefined, { origin: 'http://127.0.0.1' })).status).toBe(200)
  })

  test('says why it cannot be updated', async () => {
    const d = { ...deps(), plan: async () => ({ kind: 'blocked', reason: 'uncommitted changes', branch: 'main', sha: 'c'.repeat(40) }) as PlanResult }
    const r = await call('GET', undefined, 'full', d)
    expect(r.body).toMatchObject({ available: false, blocked: 'uncommitted changes', sha: 'ccccccc' })
  })

  test('the last run, with its output', async () => {
    await writeUpdateState(home, { id: 'r1', pid: await deadPid(), state: 'done', startedAt: 'x', dir: harness, outcome: 'rollback-unhealthy', reason: 'no /healthz', restored: false })
    writeFileSync(updateFiles(home).output, 'one\ntwo\nROLLED BACK\n')
    const r = await call('GET')
    expect(r.body.run).toMatchObject({ id: 'r1', outcome: 'rollback-unhealthy', restored: false, reason: 'no /healthz', interrupted: false, log: ['one', 'two', 'ROLLED BACK'] })
  })

  test('a run that says it is running, with nobody holding the lock, is said to be interrupted', async () => {
    await writeUpdateState(home, { id: 'r2', pid: process.pid, state: 'running', startedAt: 'x', dir: harness, from: 'dashboard' })
    writeFileSync(updateFiles(home).child, 'killed\n')
    const r = await call('GET')
    expect(r.body.run).toMatchObject({ id: 'r2', interrupted: true, childLog: ['killed'] })
  })

  test("an interrupted command-line run is not shown the last dashboard job's output", async () => {
    await writeUpdateState(home, { id: 'cli', pid: process.pid, state: 'running', startedAt: 'x', dir: harness, from: 'cli' })
    writeFileSync(updateFiles(home).child, 'an older dashboard job\n')
    const r = await call('GET')
    expect(r.body.run).toMatchObject({ id: 'cli', interrupted: true })
    expect(r.body.run.childLog).toBeUndefined()
  })

  test("the home's last run is shown only if it was of the checkout this dashboard runs", async () => {
    const other = join(root, 'other-checkout')
    mkdirSync(other)
    await writeUpdateState(home, { id: 'elsewhere', pid: await deadPid(), state: 'done', startedAt: 'x', dir: other, outcome: 'updated' })
    expect((await call('GET')).body.run).toBeNull()
    await writeUpdateState(home, { id: 'old-record', pid: await deadPid(), state: 'done', startedAt: 'x', outcome: 'updated' })
    expect((await call('GET')).body.run).toBeNull() // which checkout cannot be told
    await writeUpdateState(home, { id: 'here', pid: await deadPid(), state: 'done', startedAt: 'x', dir: join(root, '.', 'harness'), outcome: 'updated' })
    expect((await call('GET')).body.run).toMatchObject({ id: 'here' })
  })

  test('while a run holds the lock, git is not asked', async () => {
    await writeUpdateState(home, { id: 'r3', pid: process.pid, state: 'running', startedAt: 'x', dir: harness })
    takeUpdateLocks(home, home, { id: 'r3', pid: process.pid, at: new Date().toISOString() })
    const r = await call('GET')
    expect(r.body).toMatchObject({ updating: true, run: { id: 'r3', interrupted: false } })
    expect(plans).toEqual([])
  })
})

describe('POST needs the Owner session', () => {
  test('Full, a network-only caller, sign-in off, a loopback program and another computer are refused; nothing starts', async () => {
    const url = new URL('http://127.0.0.1/api/harness/update')
    const post = async (ctx: object) => (await updateRoutes(new Request(url.href, { method: 'POST', headers: { host: '127.0.0.1' }, body: JSON.stringify({ expect: NEW }) }), url, ctx, opts()))!.status
    expect(await post({ access: 'full', via: 'session', signIn: true, scope: 'full' })).toBe(403)
    expect(await post({ access: 'full', via: 'perimeter', signIn: false })).toBe(403)
    expect(await post({ access: 'full', via: 'session', signIn: false, scope: 'owner' })).toBe(403)
    expect(await post({ access: 'full', via: 'loopback' })).toBe(403)
    expect(await post({ access: 'full', via: 'host' })).toBe(403)
    expect(spawned).toEqual([])
    expect(await post({ access: 'full', ...OWNER })).toBe(202)
  })
})

describe('POST', () => {
  needs('listen').test('takes the lock and records the run BEFORE the job starts; the job is `update --yes --expect`, for this home and port, outside tmux', async () => {
    const was = { tmux: process.env.TMUX, xpc: process.env.XPC_SERVICE_NAME, secret: process.env.SOME_TOKEN }
    process.env.TMUX = '/tmp/fake,1,0'
    process.env.XPC_SERVICE_NAME = 'ai.seeyour.daemon'
    process.env.SOME_TOKEN = 'do-not-copy'
    try {
      const r = await call('POST')
      expect(r.status).toBe(202)
      expect(r.body.how).toBe('launchd')
      expect(spawned).toHaveLength(1)
      const s = spawned[0]!
      expect(s.cmd).toEqual(['/x/bin/seeyourai', 'update', '--yes', '--expect', NEW, '--run-id', r.body.id])
      expect(s.env.SEEYOURAI_HOME).toBe(home)
      expect(s.env.SEEYOURAI_PORT).toBe('4399')
      expect(s.env.TMUX).toBeUndefined()
      expect(s.log).toBe(updateFiles(home).child)
      // Already there when the job was started:
      expect(s.stateAtStart).toMatchObject({ id: r.body.id, state: 'running', from: 'dashboard', dir: harness, newSha: NEW })
      expect(s.lockAtStart).toMatchObject({ id: r.body.id, pid: process.pid, handoff: true })
      expect(typeof s.lockAtStart?.started).toBe('number')
      // Only what git and bun need of the daemon's environment.
      expect(s.env.SEEYOURAI_UPDATE_JOB).toBe('1')
      expect(Object.keys(s.env).every(k => ['HOME', 'PATH', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'SSH_AUTH_SOCK', 'LANG', 'TZ'].includes(k) || /^(LC_|SEEYOURAI_|XDG_|npm_config_|NPM_CONFIG_)|^(https?|all|no)_proxy$/i.test(k))).toBe(true)
      expect(s.env.XPC_SERVICE_NAME).toBeUndefined()
      expect(s.env.SOME_TOKEN).toBeUndefined()
    } finally {
      for (const [k, v] of [['TMUX', was.tmux], ['XPC_SERVICE_NAME', was.xpc], ['SOME_TOKEN', was.secret]] as const) {
        if (v === undefined) delete process.env[k]
        else process.env[k] = v
      }
    }
  })

  test('once the job has started, only the job writes the record (it may already have moved past running)', async () => {
    const done: UpdateState = { id: '', pid: 1, state: 'done', startedAt: 'x', dir: harness, outcome: 'blocked', reason: 'the job got there first', how: 'launchd' }
    const d: UpdateRouteDeps = {
      ...deps(),
      start: async (_c, _e, x) => {
        // A job fast enough to finish before start() returns.
        const s = readUpdateState(home)!
        done.id = s.id
        writeFileSync(updateFiles(x.home).state, JSON.stringify(done))
        return { how: 'detached', pid: 1 }
      },
    }
    const r = await call('POST', undefined, 'full', d)
    expect(r.status).toBe(202)
    expect(readUpdateState(home)).toEqual(done)
  })

  test('says which commit, or nothing starts', async () => {
    for (const body of [{}, { expect: 'main' }, { expect: '; rm' }]) {
      expect((await call('POST', undefined, 'full', undefined, { body })).status).toBe(400)
    }
    expect(spawned).toEqual([])
    expect(existsSync(updateFiles(home).lock)).toBe(false)
  })

  test('one at a time', async () => {
    expect((await call('POST')).status).toBe(202)
    expect((await call('POST')).status).toBe(409)
    expect(spawned).toHaveLength(1)
  })

  test('refused while a CLI update holds the lock', async () => {
    takeUpdateLocks(home, home, { id: 'cli-run', pid: process.pid, at: new Date().toISOString() })
    const r = await call('POST')
    expect(r.status).toBe(409)
    expect(spawned).toEqual([])
    expect(updateLockHolder(home)?.id).toBe('cli-run')
  })

  test('a job that cannot be started: the lock is let go and the run is recorded as failed', async () => {
    const r = await call('POST', undefined, 'full', deps({ fail: true }))
    expect(r.status).toBe(500)
    expect(r.body.error).toContain('launchctl said no')
    expect(existsSync(updateFiles(home).lock)).toBe(false)
    expect(readUpdateState(home)).toMatchObject({ state: 'done', outcome: 'failed' })
    expect((await call('POST')).status).toBe(202) // and the next one may
  })
})

needs('listen').describe('through the daemon', () => {
  const voice = {
    config: {}, availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
    transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0,
  } as unknown as VoiceService

  test('another web page cannot start it', async () => {
    const env = process.env.SEEYOURAI_TLS_PORT
    process.env.SEEYOURAI_TLS_PORT = String(tlsTestPort())
    try {
      server = await startDaemon({
        port: 0, hostname: '127.0.0.1', botsDir: join(home, 'bots'), seeyouraiHome: home, harnessDir: harness, hasSession: async () => false, version: 'test',
        tlsAutoRenew: false, voice, appApiPort: null, peerAccess: {}, ownerName: null, remotePeers: async () => [],
        deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
        loginOnly: { cidrs: [], invalid: [] }, harnessUpdate: deps(),
      } as DaemonOpts)
      const base = `http://127.0.0.1:${server.port}/api/harness/update`
      for (const origin of ['https://evil.example', 'null']) {
        const r = await fetch(base, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ expect: NEW }) })
        expect([origin, r.status]).toEqual([origin, 403])
      }
      expect(spawned).toEqual([])
      // Our own page, but with no signed-in Owner session (a local program): refused too.
      const ok = await fetch(base, { method: 'POST', headers: { origin: `http://127.0.0.1:${server.port}`, 'content-type': 'application/json' }, body: JSON.stringify({ expect: NEW }) })
      expect(ok.status).toBe(403)
      expect(spawned).toEqual([])
      expect((await fetch(base, { headers: { origin: 'https://evil.example' } })).status).toBe(403)
    } finally {
      if (env === undefined) delete process.env.SEEYOURAI_TLS_PORT
      else process.env.SEEYOURAI_TLS_PORT = env
    }
  })
})

needs('listen').describe('/healthz for the update', () => {
  test('which process, on which commit and version: only beside this home\'s proof', async () => {
    const env = process.env.SEEYOURAI_TLS_PORT
    process.env.SEEYOURAI_TLS_PORT = String(tlsTestPort())
    const voice = { config: {}, availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, missing: [], voices: [] } }), transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0 } as unknown as VoiceService
    try {
      server = await startDaemon({
        port: 0, hostname: '127.0.0.1', botsDir: join(home, 'bots'), seeyouraiHome: home, harnessDir: harness, hasSession: async () => false, version: 'test',
        tlsAutoRenew: false, voice, appApiPort: null, peerAccess: {}, ownerName: null, remotePeers: async () => [],
        deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
        loginOnly: { cidrs: [], invalid: [] }, startedOn: NEW,
      } as DaemonOpts)
      const plain = (await (await fetch(`http://127.0.0.1:${server.port}/healthz`)).json()) as Record<string, unknown>
      expect(plain.pid).toBeUndefined()
      expect(plain.sha).toBeUndefined()
      const { askDaemon } = await import('../src/commands/update-apply.ts')
      expect(await askDaemon(server.port, home)).toEqual({ ours: true, pid: process.pid, sha: NEW, version: 'test' })
      // Another home's key cannot be proven, so it is told nothing.
      const other = join(root, 'other-home')
      mkdirSync(join(other, '.watchdog'), { recursive: true })
      writeFileSync(join(other, '.watchdog', 'daemon-key'), 'f'.repeat(64) + '\n')
      expect(await askDaemon(server.port, other)).toEqual({ ours: false, pid: null, sha: null, version: null })
    } finally {
      if (env === undefined) delete process.env.SEEYOURAI_TLS_PORT
      else process.env.SEEYOURAI_TLS_PORT = env
    }
  })
})

describe('the job the update runs as', () => {
  test('its environment keeps the time zone, proxies, XDG and npm settings, and drops the rest', () => {
    const kept = { HOME: '/h', PATH: '/bin', TZ: 'Europe/Paris', HTTPS_PROXY: 'http://p:3128', http_proxy: 'http://p:3128', NO_PROXY: 'localhost', XDG_CONFIG_HOME: '/h/.cfg', npm_config_registry: 'https://r.example', NPM_CONFIG_CAFILE: '/h/ca.pem', LC_ALL: 'C', SEEYOURAI_HOME: '/h/.bh' }
    expect(jobEnv({ ...kept, SOME_TOKEN: 'secret', TMUX: '/tmp/t', XPC_SERVICE_NAME: 'x', MY_PROXY_PASSWORD: 'no' })).toEqual(kept)
  })

  const cmd = ['/x/bin/seeyourai', 'update', '--yes', '--run-id', 'abc']
  const env = { SEEYOURAI_HOME: '/h', PATH: '/usr/bin', 'BAD NAME': 'x', GONE: undefined, SEEYOURAI_ODD: 'a<b>&"c"', XPC_SERVICE_NAME: 'ai.seeyour.daemon', AWS_SECRET: 's' }

  test("macOS: a one-shot LaunchAgent under this home's own label, never the dashboard's", async () => {
    const label = updateJobLabel(home)
    expect(label).toMatch(/^ai\.seeyour\.update\.[0-9a-f]{12}$/)
    expect(label).not.toBe(updateJobLabel(join(root, 'another-home')))
    const seen: string[][] = []
    const r = await startUpdateJob(cmd, env, { home, id: 'abc', logFile: updateFiles(home).child, platform: 'darwin', uid: 501, exec: async c => { seen.push(c); return { code: 0, stdout: '', stderr: '' } } })
    expect(r).toEqual({ how: 'launchd', name: label })
    const plist = join(home, '.watchdog', 'update-job.plist')
    expect(seen).toEqual([['launchctl', 'bootout', `gui/501/${label}`], ['launchctl', 'bootstrap', 'gui/501', plist]])
    const text = readFileSync(plist, 'utf8')
    expect(text).toContain(`<key>Label</key><string>${label}</string>`)
    expect(text).toContain('<string>--run-id</string>')
    expect(text).toContain('<key>KeepAlive</key><false/>')
    expect(text).toContain('<key>SEEYOURAI_ODD</key><string>a&lt;b&gt;&amp;&quot;c&quot;</string>')
    expect(text).not.toContain('BAD NAME')
    expect(text).not.toContain('XPC_SERVICE_NAME')
    expect(text).not.toContain('AWS_SECRET')
    expect(statSync(plist).mode & 0o777).toBe(0o600)
    expect(text).not.toContain('ai.seeyour.daemon')
  })

  test.skipIf(process.platform !== 'darwin')('the plist is one Apple tools read', async () => {
    const f = join(root, 'job.plist')
    writeFileSync(f, updateJobPlist('ai.seeyour.update.x', cmd, env, '/tmp/log'))
    const r = Bun.spawnSync(['plutil', '-lint', f])
    expect(r.exitCode).toBe(0)
  })

  test('Linux: systemd-run --user --collect, outside the dashboard\'s unit', () => {
    const a = systemdRunArgs('seeyourai-update-abc', cmd, env, '/h/.watchdog/update-child.log')
    expect(a.slice(0, 5)).toEqual(['systemd-run', '--user', '--collect', '--quiet', '--unit=seeyourai-update-abc'])
    expect(a).toContain('StandardOutput=append:/h/.watchdog/update-child.log')
    expect(a).toContain('--setenv=SEEYOURAI_HOME=/h')
    expect(a.slice(a.indexOf('--') + 1)).toEqual(cmd)
  })

  test('when the service manager will not: a detached process, and it says why', async () => {
    const warned: string[] = []
    let detached: string[] | null = null
    const r = await startUpdateJob(cmd, env, {
      home, id: 'abc', logFile: updateFiles(home).child, platform: 'darwin', uid: 501,
      exec: async c => ({ code: c[1] === 'bootstrap' ? 5 : 0, stdout: '', stderr: c[1] === 'bootstrap' ? 'Input/output error' : '' }),
      detached: c => { detached = c; return 4242 },
      warn: l => warned.push(l),
    })
    expect(r).toEqual({ how: 'detached', pid: 4242 })
    expect(detached!).toEqual(cmd)
    expect(warned.join()).toContain('Input/output error')
  })
})

describe('after the job', () => {
  test('it tells how it was started from its own environment', () => {
    expect(launchedHow({ XPC_SERVICE_NAME: 'ai.seeyour.update.abc' })).toBe('launchd')
    expect(launchedHow({ XPC_SERVICE_NAME: updateJobLabel(home, 'worker-maintenance') })).toBe('launchd')
    expect(launchedHow({ XPC_SERVICE_NAME: 'ai.seeyour.daemon' })).toBe('detached')
    expect(launchedHow({ INVOCATION_ID: 'x', SEEYOURAI_UPDATE_JOB: '1' })).toBe('systemd')
    expect(launchedHow({})).toBe('detached')
  })

  test('a finished job is booted out and its plist removed, on the next GET, never while a run holds the lock', async () => {
    mkdirSync(join(home, '.watchdog'), { recursive: true })
    writeFileSync(updateJobPlistPath(home), '<plist/>')
    const cleaned: string[] = []
    const d = { ...deps(), cleanUp: async (h: string) => { cleaned.push(h) } }
    takeUpdateLocks(home, home, { id: 'busy', pid: process.pid, at: new Date().toISOString() })
    await call('GET', undefined, 'full', d)
    expect(cleaned).toEqual([])
    rmSync(updateFiles(home).lock)
    await call('GET', undefined, 'full', d)
    expect(cleaned).toEqual([home])
  })

  test('the clean-up itself: bootout by this home\'s label, then the plist goes', async () => {
    mkdirSync(join(home, '.watchdog'), { recursive: true })
    writeFileSync(updateJobPlistPath(home), '<plist/>')
    const seen: string[][] = []
    expect(await cleanUpUpdateJob(home, { platform: 'darwin', uid: 501, exec: async c => { seen.push(c); return { code: 0, stdout: '', stderr: '' } } })).toBe(true)
    expect(seen).toEqual([['launchctl', 'bootout', `gui/501/${updateJobLabel(home)}`]])
    expect(existsSync(updateJobPlistPath(home))).toBe(false)
    expect(await cleanUpUpdateJob(home, { platform: 'darwin', uid: 501, exec: async () => { throw new Error('not called') } })).toBe(false)
  })
})

describe('Origin', () => {
  test("a name the operator declared for this dashboard (SEEYOURAI_DASHBOARD_HOSTS) counts as ours, as for the request guard", async () => {
    const url = new URL('http://127.0.0.1/api/harness/update')
    const req = new Request(url.href, { headers: { host: '127.0.0.1:4300', origin: 'https://dash.example' } })
    const no = await updateRoutes(req, url, { access: 'full' }, { ...opts(), declared: [] })
    expect(no!.status).toBe(403)
    const yes = await updateRoutes(req, url, { access: 'full' }, { ...opts(), declared: ['dash.example'] })
    expect(yes!.status).toBe(200)
  })
})

describe('a binary install', () => {
  let bin: string
  let asked: number
  let latest: { version: string | null; why?: string }
  beforeEach(() => {
    bin = join(root, 'bin', 'seeyourai')
    mkdirSync(join(root, 'bin'), { recursive: true })
    writeFileSync(bin, '#!/bin/sh\necho seeyourai 0.0.0-dev\n', { mode: 0o755 })
    asked = 0
    latest = { version: '2026.12.2' }
  })
  const bdeps = (): UpdateRouteDeps => ({ ...deps(), latest: async () => { asked++; return latest } })
  const bcall = async (method: string, o: { body?: unknown; path?: string } = {}) => {
    const url = new URL(`http://127.0.0.1${o.path ?? '/api/harness/update'}`)
    const body = method === 'POST' ? JSON.stringify(o.body ?? { version: 'v2026.12.2' }) : undefined
    const r = (await updateRoutes(new Request(url.href, { method, headers: { host: '127.0.0.1' }, body }), url, { access: 'full', ...OWNER }, { ...opts(bdeps()), binary: bin }))!
    return { status: r.status, body: (await r.json()) as any }
  }

  test('GET: this version and the latest release, asked at most every 10 minutes', async () => {
    const r = await bcall('GET')
    expect(r.status).toBe(200)
    // No git checkout here: the version a tree with none has.
    expect(r.body).toMatchObject({ binary: true, dir: bin, version: '0.0.0-dev', latest: '2026.12.2', target: 'v2026.12.2', available: true, downgrade: false, blocked: null })
    expect(r.body.summary).toContain('update available')
    expect(plans).toEqual([]) // no git plan for a binary
    await bcall('GET')
    expect(asked).toBe(1)
    clock += 2 * 60_000
    await bcall('GET', { path: '/api/harness/update?refresh=1' })
    expect(asked).toBe(2)
  })

  test('GET: cannot tell the latest, and says why', async () => {
    latest = { version: null, why: 'seeyourai/seeyourai has no published release' }
    const r = await bcall('GET')
    expect(r.body).toMatchObject({ binary: true, available: false, blocked: 'seeyourai/seeyourai has no published release' })
  })

  test('POST {version}: takes the binary\'s lock, records the run, starts `update --yes --version <tag>`', async () => {
    const r = await bcall('POST', { body: { version: '2026.12.2' } })
    expect(r.status).toBe(202)
    const s = spawned[0]!
    expect(s.cmd).toEqual(['/x/bin/seeyourai', 'update', '--yes', '--version', 'v2026.12.2', '--run-id', r.body.id])
    expect(s.stateAtStart).toMatchObject({ id: r.body.id, state: 'running', from: 'dashboard', dir: bin, target: 'v2026.12.2', newVersion: '2026.12.2' })
    expect(s.lockAtStart).toMatchObject({ id: r.body.id, handoff: true })
    // The binary's own lock, beside it, is held for the job too.
    expect(existsSync(join(root, 'bin', '.seeyourai.update.lock'))).toBe(true)
    // While it runs, a second one is refused and GET says it is updating.
    expect((await bcall('POST')).status).toBe(409)
    expect((await bcall('GET')).body).toMatchObject({ updating: true, binary: true })
    expect(spawned).toHaveLength(1)
  })

  test('POST from another page or a device without full access starts nothing, as for a checkout', async () => {
    const url = new URL('http://127.0.0.1/api/harness/update')
    const post = (access: 'full' | 'login', origin?: string) =>
      updateRoutes(new Request(url.href, { method: 'POST', headers: { host: '127.0.0.1', ...(origin ? { origin } : {}) }, body: JSON.stringify({ version: 'v2026.12.2' }) }), url, { access, ...(access === 'full' ? OWNER : {}) }, { ...opts(bdeps()), binary: bin })
    expect((await post('full', 'https://evil.example'))!.status).toBe(403)
    expect((await post('login'))!.status).toBe(403)
    expect((await post('full', 'null'))!.status).toBe(403)
    expect(spawned).toEqual([])
    expect(asked).toBe(0)
  })

  test('POST: a release must be named, and be one', async () => {
    for (const body of [{}, { version: 'latest' }, { expect: 'b'.repeat(40) }, { version: 7 }]) {
      const r = await bcall('POST', { body })
      expect(r.status).toBe(400)
      expect(r.body.error).toContain('vYYYY.M.N')
    }
    expect(spawned).toEqual([])
  })
})
