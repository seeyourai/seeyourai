// Signing in a Claude account on a worker from the main dashboard (workers/claude-sign-in-door.ts, ai-setup/account-sign-in.ts): the
// real daemon and the real worker loop in one process, with no port. The worker's calls go straight to the worker port's handler,
// signed as ever; its Claude Code is the fake one of claude-login.test.ts, run over plain pipes, so no terminal is needed. Invented names.
import { afterAll, describe, expect, spyOn, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { authPin, authRequire } from '../src/access/auth-cli.ts'
import { authDir, createSession } from '../src/access/auth-store.ts'
import type { Tailnet, TailnetNode } from '../src/access/host-credential.ts'
import type { RouteCtx } from '../src/access/index.ts'
import { classifyRoute } from '../src/access/scope-policy.ts'
import { accountSignIns } from '../src/ai-setup/account-sign-in.ts'
import { addClaudeAccount, claudeAccounts } from '../src/ai-setup/claude-accounts.ts'
import { ClaudeLogin, type LoginDeps } from '../src/ai-setup/claude-login.ts'
import type { SignInAnswer } from '../src/ai-setup/types.ts'
import { parseSignInOrder, parseSignInReport } from '../src/ai-setup/validate.ts'
import { startDaemon, type DaemonOpts } from '../src/commands/daemon.ts'
import { createRemoteServices } from '../src/computers/app.ts'
import { holdSeconds } from '../src/lib/core/hold-timeout.ts'
import { claudeSignInDoor } from '../src/workers/claude-sign-in-door.ts'
import { commandProof, createWorkerCommandService, describeCommand, parseCommandClaim, publicWorkerCommand, WORKER_EXTRA_COMMANDS, type WorkerInfo } from '../src/workers/worker-commands.ts'
import { runManagementCommand } from '../src/workers/worker-manage.ts'
import { loadPrimary } from '../src/workers/worker-primary.ts'
import { createWorkerService } from '../src/workers/worker-service.ts'
import { consumeInvite, createInvite } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'

const FAKE = join(import.meta.dir, 'fixtures', 'fake-claude-login.ts')
const CODE = 'good-Code_1234567890#state-ABCDEF'
const LINK = 'https://claude.com/cai/oauth/authorize'
/** What only the link and the code have in them. */
const SECRETS = [CODE, 'good-Code', 'state-ABCDEF', 'oauth/authorize', 'code_challenge', 'state=xyz']

/** Every line either computer writes to its log or to the screen. */
const said: string[] = []
const quiet = [spyOn(console, 'error').mockImplementation((...a) => { said.push(a.join(' ')) }), spyOn(console, 'log').mockImplementation((...a) => { said.push(a.join(' ')) }), spyOn(process.stderr, 'write').mockImplementation(((s: unknown) => { said.push(String(s)); return true }) as never)]
const ends: (() => unknown)[] = []
afterAll(async () => { await Promise.all(ends.map(e => e())); for (const q of quiet) q.mockRestore() })

async function until<T>(get: () => T | Promise<T>, what: string): Promise<NonNullable<T>> {
  const end = performance.now() + 8_000
  for (;;) {
    const v = await get()
    if (v) return v
    if (performance.now() > end) throw new Error(`never: ${what}`)
    await Bun.sleep(5)
  }
}

const node = (o: Partial<TailnetNode>): TailnetNode => ({ nodeId: 'n?', userId: 'u1', tagged: false, name: 'x', hostname: 'x', ips: [], ...o })
const PRIMARY = node({ nodeId: 'np', name: 'demo-host', hostname: 'demo-host', ips: ['100.64.0.1'] })
const WORKER = node({ nodeId: 'nw', name: 'demo-linux', hostname: 'demo-linux', ips: ['100.64.0.2'] })
const tailnet = (self: TailnetNode, peers: TailnetNode[]): Tailnet => ({ whois: async ip => [self, ...peers].find(n => n.ips.includes(ip)) ?? null, status: async () => ({ self, peers }) })
const info = (o: Partial<WorkerInfo> = {}): WorkerInfo => ({
  version: '2026.12.1', os: { platform: 'Linux', release: '6.8', arch: 'x64' }, cpuCores: 4, memory: { totalBytes: 8e9, freeBytes: 4e9 }, disk: null,
  harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false }, agents: [], uptimeSec: 60, collectedAt: 1_800_000_000_000, ...o,
})

/** The fake Claude Code over pipes. `exits`: each sign-in it started, and how it ended. */
function fakeClaude(state: string, mode = '', url?: string) {
  const env = { PATH: process.env.PATH, HOME: state, FAKE_CLAUDE_DIR: state, FAKE_CLAUDE_MODE: mode, ...(url ? { FAKE_CLAUDE_URL: url } : {}) }
  const runs: { pid: number; over: boolean; dir: string | undefined }[] = []
  const deps: LoginDeps = {
    which: () => FAKE, path: async () => process.env.PATH!, env, botsEnv: async () => env, home: state, platform: 'linux',
    exec: async (cmd, e) => {
      const p = Bun.spawn(cmd, { env: { ...env, CLAUDE_CONFIG_DIR: e.CLAUDE_CONFIG_DIR }, stdout: 'pipe', stderr: 'ignore' })
      const out = JSON.parse(await new Response(p.stdout).text()) as { loggedIn: boolean }
      return { code: await p.exited, stdout: JSON.stringify({ ...out, ...(out.loggedIn ? { email: 'second@example.com', subscriptionType: 'max' } : {}) }), stderr: '' }
    },
    spawn: (cmd, o) => {
      const p = Bun.spawn(cmd, { env: o.env, cwd: o.cwd, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })
      const run = { pid: p.pid, over: false, dir: o.env.CLAUDE_CONFIG_DIR }
      runs.push(run)
      const read = async (s: ReadableStream<Uint8Array>) => { for await (const b of s) o.onData(new TextDecoder().decode(b)) }
      const drained = Promise.all([read(p.stdout), read(p.stderr)])
      return {
        write: t => { p.stdin.write(t.replace('\r', '\n')); void p.stdin.flush() },
        kill: hard => { p.kill(hard ? 'SIGKILL' : 'SIGTERM') },
        exited: p.exited.then(async c => { run.over = true; await drained; return c }),
      }
    },
  }
  return { deps, runs, state }
}

type Served = { fetch: (req: Request, s: unknown) => Promise<Response | undefined> }
let starting: Promise<unknown> = Promise.resolve()
/** One at a time: a start replaces Bun.serve for as long as it takes. */
function rig(o: Parameters<typeof makeRig>[0] = {}): ReturnType<typeof makeRig> {
  const next = starting.then(() => makeRig(o))
  starting = next.catch(() => {})
  return next
}
async function makeRig(o: { info?: Partial<WorkerInfo>; worker?: boolean; mode?: string; url?: string; login?: LoginDeps & { waitMs?: number } } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'syai-cl-p-')), away = await mkdtemp(join(tmpdir(), 'syai-cl-w-')), state = await mkdtemp(join(tmpdir(), 'syai-cl-c-'))
  await mkdir(join(home, 'bots'), { recursive: true })
  await authPin('482913', { seeyouraiHome: home })
  await authRequire('on', { seeyouraiHome: home })
  const dir = authDir(home)
  const inv = await createInvite(dir, 'demo-linux')
  if (!inv.ok) throw new Error(inv.error)
  const keys = newWorkerKeys()
  const got = await consumeInvite(dir, inv.token, { nodeId: 'nw', publicKey: keys.publicKey }, Date.now())
  if (!got.ok) throw new Error(got.error)
  await mkdir(join(away, 'worker'), { recursive: true })
  await writeFile(join(away, 'worker', 'primary.json'), JSON.stringify({ url: 'https://100.64.0.1:4303', pin: 'sha256-x', cert: 'x', token: got.token, privateKey: keys.privateKey, primaryNodeId: 'np', name: 'demo-linux', joinedAt: 1 }))
  const served: Served[] = []
  const serve = spyOn(Bun, 'serve').mockImplementation(((s: Served) => { served.push(s); return { port: 41000 + served.length, stop() {} } }) as never)
  try {
    const d = await startDaemon({
      port: 4300, workerPort: 4303, hostname: '127.0.0.1', botsDir: join(home, 'bots'), seeyouraiHome: home, hasSession: async () => false, version: 'test',
      tlsAutoRenew: false, appApiPort: null, brainSocket: false, ownerName: null, remote: createRemoteServices({ seeyouraiHome: home, remotePeers: async () => [] } as never), peerAccess: { trustLoopback: true },
      tailnet: tailnet(PRIMARY, [WORKER]), loopbackRisks: async () => [], verifyHost: async () => ({ kind: 'unknown' }), log: (l: string) => { said.push(l) }, workerService: false, localRunner: false, instanceTickMs: 0, telegramSleepWatchMs: 0,
      deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    } as unknown as DaemonOpts)
    ends.push(async () => { d.stop(); for (const p of [home, away, state]) await rm(p, { recursive: true, force: true }) })
  } finally { serve.mockRestore() }
  const [main, port] = [served[0]!, served[1]!]
  const claude = fakeClaude(state, o.mode, o.url)
  /** Everything the worker sent to the primary, for what must not be in it. */
  const sent: { path: string; body: string }[] = []
  const service = createWorkerService({
    home: away, userHome: away, tailnet: tailnet(WORKER, [PRIMARY]), env: {}, waitS: 1, log: l => { said.push(l) }, botDirs: async () => [], costBuckets: async () => ({}), version: '2026.12.1',
    fetch: async (url, init) => {
      sent.push({ path: new URL(url).pathname, body: String(init?.body ?? '') })
      return (await port.fetch(new Request(url, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), ...(typeof init?.body === 'string' ? { 'content-length': String(Buffer.byteLength(init.body)) } : {}) } }), { requestIP: () => ({ address: '100.64.0.2' }), timeout() {}, upgrade: () => false }))!
    },
    manage: { collectInfo: async () => info(o.info) }, signInParts: { ...claude.deps, ...o.login },
  })
  if (o.worker !== false) { await service.start(); ends.unshift(() => service.stop()) }
  const call = async (path: string, cookie?: string, body?: unknown) => {
    const headers = { host: '127.0.0.1:4300', origin: 'http://127.0.0.1:4300', ...(cookie ? { cookie } : {}) }
    const r = (await main.fetch(new Request(`http://127.0.0.1:4300${path}`, body === undefined ? { headers } : { method: 'POST', body: JSON.stringify(body), headers: { ...headers, 'content-type': 'application/json' } }),
      { requestIP: () => ({ address: '127.0.0.1' }), timeout() {}, upgrade: () => false }))!
    return { status: r.status, cache: r.headers.get('cache-control'), body: await r.json().catch(() => null) as SignInAnswer & { error?: string; reason?: string; workers?: { info?: unknown }[] } }
  }
  const session = async (meta: object = {}) => `sya_session=${await createSession(dir, 'Demo phone', { now: Date.now(), meta: { method: 'PIN', ...meta } as never })}`
  const cookie = await session()
  const step = (body: unknown, as: string | undefined = cookie) => call('/api/workers/demo-linux/claude-login', as, body)
  if (o.worker !== false) await until(async () => (await call('/api/workers', cookie)).body.workers?.[0]?.info, 'the worker reports')
  return { home, away, state, claude, service, call, step, session, cookie, sent, enrollment: got.worker.tokenHash, dir }
}
/** Every file of a folder, as text. */
const everything = (dir: string): string => readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => `${f.name}\n${readFileSync(join(f.parentPath, f.name), 'utf8')}`).join('\n')
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

describe('the whole way, on the real daemon and worker', () => {
  test('add an account, open the link, paste the code: signed in there; the link and the code are in no file, log, record or report of either computer', async () => {
    const r = await rig()
    const from = said.length
    // Matched on a copy, here and below: Bun 1.4 puts the matcher itself into the object it checks.
    const began = await r.step({ do: 'start', add: 'second' })
    expect(structuredClone(began)).toMatchObject({ status: 200, body: { login: expect.stringMatching(/^s-[0-9a-f]{32}$/), account: { name: 'second' }, view: { state: 'waiting', url: expect.stringContaining(`${LINK}?code=true`) } } })
    expect(began.cache).toContain('no-store')
    expect(began.body.view.endsAt! - Date.now()).toBeWithin(9 * 60_000, 10 * 60_000 + 1)
    const account = claudeAccounts(r.away)[1]!
    expect([account.name, began.body.account.id, r.claude.runs[0]!.dir]).toEqual(['second', account.id, account.dir!])
    // A code that is not one is said here, and the worker is not asked.
    const asked = r.sent.length
    expect(await r.step({ do: 'code', login: began.body.login, code: 'two words' })).toMatchObject({ status: 400, body: { error: expect.stringContaining('one line') } })
    expect(r.sent.slice(asked).some(s => s.path.includes('/finish'))).toBe(false)
    const over = await r.step({ do: 'code', login: began.body.login, code: ` ${CODE}\n` })
    expect(structuredClone(over)).toMatchObject({ status: 200, body: { login: began.body.login, view: { state: 'done', detail: 'Signed in. Claude Code says this account is logged in.' }, who: { account: expect.stringMatching(/^se•••nd@example\.com · [0-9a-f]{4}$/), plan: 'Max' } } })
    expect(existsSync(join(r.state, 'signed-in'))).toBe(true)
    await until(() => r.claude.runs.every(x => x.over && !alive(x.pid)), 'its process is gone')

    expect(r.claude.runs).toHaveLength(1)
    const commands = [...new Set(r.sent.map(s => /commands\/(c-[0-9a-f]+)/.exec(s.path)?.[1]).filter(Boolean))]
    expect(commands.length).toBeGreaterThanOrEqual(2)
    const records = JSON.stringify(await Promise.all(commands.map(id => r.call(`/api/workers/demo-linux/commands/${id}`, r.cookie))))
    expect(records).toContain('"kind":"claude-login"')
    // The whole email does not even leave the worker.
    expect(r.sent.map(x => x.body).filter(b => b.includes('second@example.com'))).toEqual([])
    const reports = r.sent.filter(s => s.path === '/api/worker/info').map(s => s.body).join('\n')
    const places = { primary: everything(r.home), worker: everything(r.away), lines: said.slice(from).join('\n'), records, reports, late: JSON.stringify([over.body]) }
    expect(places.primary).toContain('action=claude-login start new status=done')
    expect(places.worker).toContain('action=claude-login code status=done')
    for (const [where, text] of Object.entries(places)) for (const secret of [...SECRETS, 'second@example.com']) expect([where, secret, text.includes(secret)]).toEqual([where, secret, false])
  })

  test('a wrong code: says so, and the owner starts over on the same account', async () => {
    const r = await rig()
    const a = (await r.step({ do: 'start', add: '' })).body
    expect(a.account.name).toBe('account-2')
    const no = await r.step({ do: 'code', login: a.login, code: 'wrong-code#abc' })
    expect(no.body.view).toEqual({ state: 'failed', detail: 'Claude did not accept the code. A code works once, and only for the link it came from.' })
    const b = (await r.step({ do: 'start', account: a.account.id })).body
    expect([b.view.state, b.login === a.login, claudeAccounts(r.away).length]).toEqual(['waiting', false, 2])
    expect((await r.step({ do: 'code', login: b.login, code: CODE })).body.view.state).toBe('done')
  })

  test('an error that has the code in it: in the worker\'s log without it, also where it is cut short', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-cl-e-'))
    const login = `s-${'1'.repeat(32)}`
    await mkdir(join(home, 'worker'), { recursive: true })
    await writeFile(join(home, 'worker', 'primary.json'), JSON.stringify({ url: 'https://100.64.0.1:4303', pin: 'sha256-x', cert: 'x', token: 'syaw_example', privateKey: newWorkerKeys().privateKey, primaryNodeId: 'np', name: 'demo-linux', joinedAt: 1 }))
    // The first has the code across the place where a long line is cut.
    for (const before of ['x'.repeat(190), 'refused']) {
      const lines: string[] = []
      const stop = new AbortController()
      const fail = async () => { stop.abort(); throw new Error(`${before} ${CODE}`) }
      await runManagementCommand({ id: 'c-0000000000', kind: 'claude-login', signIn: { do: 'code', login, code: CODE } }, 'a'.repeat(32), (await loadPrimary(home))!,
        { home, signal: stop.signal, pause: async () => {}, tailnet: tailnet(WORKER, [PRIMARY]), fetch: fail } as never, l => { lines.push(l) })
      const text = [...lines, everything(home)].join('\n')
      expect(text).toContain(`authorization failed: ${before} `)
      expect([text.includes('good-Cod'), text.includes('ABCDEF')]).toEqual([false, false])
    }
  })
  test('a second start ends the first and its process; the old id then neither answers nor ends the new one', async () => {
    const r = await rig()
    const a = (await r.step({ do: 'start', add: 'second' })).body
    const b = (await r.step({ do: 'start', account: 'first' })).body
    await until(() => r.claude.runs[0]!.over, 'the first process is gone')
    for (const old of [{ do: 'code', login: a.login, code: CODE }, { do: 'cancel', login: a.login }, { do: 'look', login: a.login }]) expect([old.do, await r.step(old)]).toMatchObject([old.do, { status: 409, body: { reason: 'sign-in-ended', error: expect.stringContaining('start again') } }])
    expect(existsSync(join(r.state, 'signed-in'))).toBe(false)
    expect((await r.step({ do: 'look', login: b.login })).body).toMatchObject({ account: { id: 'first' }, view: { state: 'waiting' } })
    expect([r.claude.runs.length, r.claude.runs[1]!.over]).toEqual([2, false])
    expect((await r.step({ do: 'cancel', login: b.login })).body.view).toEqual({ state: 'cancelled', detail: 'The sign-in was cancelled.' })
    await until(() => r.claude.runs[1]!.over, 'and the second')
  })

  test('its time runs out: ended by itself, no process stays, and a code comes too late', async () => {
    const r = await rig({ mode: 'stubborn', login: { limitMs: 1500, killMs: 100 } })
    const a = (await r.step({ do: 'start', add: 'second' })).body
    expect(a.view.state).toBe('waiting')
    await until(() => r.claude.runs[0]!.over && !alive(r.claude.runs[0]!.pid), 'its process is gone')
    const late = await r.step({ do: 'code', login: a.login, code: CODE })
    expect(structuredClone(late.body.view)).toMatchObject({ state: 'timeout', detail: expect.stringContaining('not finished in time') })
    expect(late.body.view.url).toBeUndefined()
    expect(existsSync(join(r.state, 'signed-in'))).toBe(false)
  })

  test('the worker stops: the sign-in ends with it, and no process stays', async () => {
    const r = await rig()
    await r.step({ do: 'start', add: 'second' })
    await r.service.stop()
    await until(() => r.claude.runs[0]!.over && !alive(r.claude.runs[0]!.pid), 'its process is gone')
  })

  test('a slow answer is looked at again, without a second start', async () => {
    const r = await rig({ mode: 'hang', login: { waitMs: 200, checkMs: 1500 } })
    let a = (await r.step({ do: 'start', add: 'second' })).body
    while (a.view.state === 'starting') a = (await r.step({ do: 'look', login: a.login })).body
    expect((await r.step({ do: 'code', login: a.login, code: CODE })).body.view.state).toBe('checking')
    const end = await until(async () => { const v = (await r.step({ do: 'look', login: a.login })).body.view; return v.state === 'checking' ? null : v }, 'an end')
    expect(structuredClone(end)).toMatchObject({ state: 'failed', detail: expect.stringContaining('said nothing') })
    expect(r.claude.runs).toHaveLength(1)
  })

  test('an address of another host is not shown, neither by the worker nor taken from one', async () => {
    const r = await rig({ url: 'https://claude.ai.evil.example/oauth/authorize?code=true', login: { urlMs: 800 } })
    const a = await r.step({ do: 'start', add: 'second' })
    expect(structuredClone(a.body.view)).toMatchObject({ state: 'failed', detail: expect.stringContaining('not Claude\'s own sign-in page') })
    expect(JSON.stringify(a.body)).not.toContain('evil')
    const report = (url: unknown) => parseSignInReport({ login: `s-${'0'.repeat(32)}`, account: { id: 'first', name: 'main' }, state: 'waiting', url })
    for (const ok of ['https://claude.ai/oauth/authorize?x=1', 'https://claude.com/cai/oauth/authorize?x=1', 'https://platform.claude.com/oauth/authorize?x=1', 'https://console.anthropic.com/oauth/authorize?x=1']) expect(report(ok)).toMatchObject({ state: 'waiting', url: ok })
    for (const bad of ['https://evil.example/oauth/authorize', 'http://claude.ai/oauth/authorize', 'https://claude.ai@evil.example/oauth/authorize', 'https://sub.claude.ai/oauth/authorize', 'https://claude.ai:8443/oauth/authorize', 'https://claude.ai/share/x', 'javascript:alert(1)', undefined, 7]) {
      const got = report(bad)
      expect([bad, got?.state, got?.url]).toEqual([bad, 'failed', undefined])
    }
  })

  test('names, the number of accounts, one that is gone, and one that is signed in already', async () => {
    const r = await rig()
    expect(await r.step({ do: 'start', add: 'bad/name' })).toMatchObject({ status: 502, body: { error: expect.stringContaining('that name cannot be used') } })
    expect(await r.step({ do: 'start', account: 'a-00000000' })).toMatchObject({ status: 502, body: { error: expect.stringContaining('does not have that Claude account') } })
    for (const n of ['b', 'c', 'd']) addClaudeAccount(r.away, n)
    expect(await r.step({ do: 'start', add: 'e' })).toMatchObject({ status: 502, body: { error: expect.stringContaining('as many Claude accounts') } })
    expect([claudeAccounts(r.away).length, r.claude.runs.length]).toEqual([4, 0])
    writeFileSync(join(r.state, 'signed-in'), '')
    expect((await r.step({ do: 'start', account: 'first' })).body).toMatchObject({ view: { state: 'done', detail: 'This account is already signed in to Claude.' }, who: { plan: 'Max' } })
    expect(r.claude.runs).toHaveLength(0)
  })

  test('an older worker is told to update and is sent nothing; one that is away is said so', async () => {
    const old = await rig({ info: { commands: WORKER_EXTRA_COMMANDS.filter(c => c !== 'claude-login') } })
    expect(await old.step({ do: 'start', add: 'second' })).toMatchObject({ status: 409, body: { reason: 'sign-in-old', error: expect.stringContaining('Update it first') } })
    expect(old.sent.some(s => s.path.includes('/commands/c-'))).toBe(false)
    expect(claudeAccounts(old.away)).toHaveLength(1)
    const gone = await rig({ worker: false })
    const c = createWorkerCommandService({ home: gone.home, authDirPath: gone.dir, now: () => Date.now() - 3_600_000, log: () => {} })
    await c.reportInfo('demo-linux', info({ commands: [...WORKER_EXTRA_COMMANDS], os: { platform: 'macOS', release: '26', arch: 'arm64' } }), gone.enrollment)
    await c.cachedInfo('demo-linux', gone.enrollment)
    c.close()
    expect(await gone.step({ do: 'start', add: 'second' })).toMatchObject({ status: 409, body: { reason: 'sign-in-away', error: 'demo-linux is not connected now, so nothing can be signed in there. After a restart, a Mac connects only once somebody has logged in at its screen.' } })
  })
})

describe('only the owner\'s own signed-in session', () => {
  test('on the real daemon: a program here, and every lesser device, for each step', async () => {
    const r = await rig()
    const { login } = (await r.step({ do: 'start', add: 'second' })).body
    const steps = [{ do: 'start', add: 'x' }, { do: 'code', login, code: CODE }, { do: 'cancel', login }, { do: 'look', login }]
    const callers = [undefined, ...await Promise.all(['full', 'no-terminal', 'chat'].map(scope => r.session({ scope })))]
    for (const as of callers) for (const s of steps) expect([s.do, (await r.call('/api/workers/demo-linux/claude-login', as, s)).status]).toEqual([s.do, 403])
    expect((await r.step({ do: 'look', login })).body.view.state).toBe('waiting')
    await authRequire('off', { seeyouraiHome: r.home })
    for (const s of steps) expect((await r.step(s)).status).toBe(403)
    expect([claudeAccounts(r.away).length, r.claude.runs.length, r.claude.runs[0]!.over]).toEqual([2, 1, false])
  })
  test('every other way in, at the route itself, whatever the gate let through', async () => {
    const owner: RouteCtx = { access: 'full', via: 'session', scope: 'owner', signIn: true, sessionKey: 'k', proofAt: Date.now() }
    const ask = async (ctx: RouteCtx) => {
      const req = new Request('http://127.0.0.1:4300/api/workers/demo-linux/claude-login', { method: 'POST', body: '{"do":"start","add":""}' })
      return (await claudeSignInDoor(req, new URL(req.url), ctx, {} as never, '/nowhere'))!.status
    }
    const no: [string, RouteCtx][] = [
      ['an agent, a job, a clone or a program here', { access: 'full', via: 'loopback', signIn: true }],
      ['the network alone', { access: 'full', via: 'perimeter', signIn: false }],
      ['another computer', { access: 'host', via: 'host', signIn: true, host: { name: 'demo-host', aliases: [] } } as RouteCtx],
      ['a worker', { access: 'worker', via: 'worker', signIn: true, worker: { name: 'demo-linux', tokenHash: 'e1' } } as RouteCtx],
      ['a member', { ...owner, scope: 'member', person: { id: 'per_x', name: 'Demo', agents: [] } } as unknown as RouteCtx],
      ['a full device', { ...owner, scope: 'full' }], ['a chat device', { ...owner, scope: 'chat' }],
      ['sign-in not required', { ...owner, signIn: false }],
      ['no gate looked', {}],
    ]
    for (const [who, ctx] of no) expect([who, await ask(ctx)]).toEqual([who, 403])
    expect(await ask(owner)).toBe(404) // past the check: there is no worker management in this test
    expect(classifyRoute('POST', '/api/workers/demo-linux/claude-login')).toBe('owner')
    expect(holdSeconds('POST', new URL('http://x/api/workers/demo-linux/claude-login'))).toBeGreaterThan(45)
  })
})

describe('the order', () => {
  const login = `s-${'1'.repeat(32)}`
  test('a fixed list of steps, each checked and signed whole; described without the code or a name', () => {
    for (const bad of [null, {}, { do: 'start', login }, { do: 'start', login: 's-1', account: 'first' }, { do: 'start', login, account: '../x' }, { do: 'start', login, account: 'first', add: 'x' }, { do: 'code', login }, { do: 'code', login, code: 'a\nb' }, { do: 'code', login, code: 'x\u001b[A' }, { do: 'code', login: 'old', code: CODE }, { do: 'token', login }]) expect(parseSignInOrder(bad)).toBeNull()
    const proof = (signIn: object) => commandProof('e', 'n', parseCommandClaim({ id: 'c-0000000000', kind: 'claude-login', signIn })!, 'd')
    expect(new Set([proof({ do: 'look', login }), proof({ do: 'cancel', login }), proof({ do: 'code', login, code: 'a#b' }), proof({ do: 'code', login, code: 'a#c' }), proof({ do: 'code', login: `s-${'2'.repeat(32)}`, code: 'a#b' })]).size).toBe(5)
    expect(describeCommand({ kind: 'claude-login', signIn: { do: 'code', login, code: CODE } })).toBe('claude-login code')
    expect(describeCommand({ kind: 'claude-login', signIn: { do: 'start', login, add: 'private words' } })).toBe('claude-login start new')
  })
  test('the code goes to the worker once, in 30 seconds or not at all, and is not kept after; the answer is given once', async () => {
    const r = await rig({ worker: false })
    const clock = { t: 1_800_000_000_000 }
    const c = createWorkerCommandService({ home: r.home, authDirPath: r.dir, now: () => clock.t, log: () => {} })
    await c.reportInfo('demo-linux', info({ commands: ['claude-login'] }), r.enrollment)
    const offer = async () => {
      const q = await c.enqueue({ worker: 'demo-linux', kind: 'claude-login', signIn: { do: 'code', login, code: CODE } })
      if (!q.ok) throw new Error(q.error)
      expect(JSON.stringify(publicWorkerCommand(q.command))).not.toContain(CODE)
      const got = (await c.claimNext('demo-linux', r.enrollment))!
      return { claim: parseCommandClaim({ id: got.id, kind: got.kind, signIn: got.signIn })!, nonce: got.deliveryNonce! }
    }
    const a = await offer()
    expect(await c.authorize('demo-linux', r.enrollment, { ...a.claim, signIn: { do: 'code', login, code: 'other#code' } } as typeof a.claim, a.nonce)).toBe(false)
    expect(await c.authorize('demo-linux', r.enrollment, a.claim, a.nonce)).toBe(true)
    expect(JSON.stringify(await c.get(a.claim.id))).not.toContain(CODE)
    expect(await c.authorize('demo-linux', r.enrollment, a.claim, a.nonce)).toBe(false) // a second time
    const url = 'https://claude.ai/oauth/authorize?x=1'
    await c.finish(a.claim.id, 'demo-linux', r.enrollment, { nonce: a.nonce, ok: true, result: { login, account: { id: 'first', name: 'main' }, state: 'waiting', url, token: 'secret' } })
    expect(JSON.stringify(await c.get(a.claim.id))).not.toContain('oauth')
    expect(c.takeSignIn(a.claim.id)).toEqual({ login, account: { id: 'first', name: 'main' }, state: 'waiting', url })
    expect(c.takeSignIn(a.claim.id)).toBeNull()
    const b = await offer()
    clock.t += 30_000
    expect(await c.authorize('demo-linux', r.enrollment, b.claim, b.nonce)).toBe(false)
    expect(await c.claimNext('demo-linux', r.enrollment)).toBeNull()
    await c.sweep()
    expect(JSON.stringify(await c.get(b.claim.id))).not.toContain(CODE)
    // One nobody waits for any more: what the worker answers late is not kept.
    const d = await offer()
    expect(await c.authorize('demo-linux', r.enrollment, d.claim, d.nonce)).toBe(true)
    c.takeSignIn(d.claim.id)
    await c.finish(d.claim.id, 'demo-linux', r.enrollment, { nonce: d.nonce, ok: true, result: { login, account: { id: 'first', name: 'main' }, state: 'waiting', url } })
    expect(c.takeSignIn(d.claim.id)).toBeNull()
    c.close()
  })
  test('what a worker says is cut to what the page knows: no whole email, no address in its words, no longer than ten minutes', () => {
    const base = { login, account: { id: 'first', name: 'main' } }
    expect(parseSignInReport({ ...base, state: 'done', detail: `see ${LINK}`, who: { account: 'person@example.com', plan: 'max' }, email: 'person@example.com' })).toEqual({ ...base, state: 'done', who: { account: expect.stringMatching(/^pe•••on@example\.com · /), plan: 'Max' } } as never)
    expect(parseSignInReport({ ...base, state: 'starting', leftMs: 9e9 })?.leftMs).toBe(600_000)
    for (const bad of [null, {}, { ...base, state: 'other' }, { ...base, account: { id: 'x', name: 'y' }, state: 'done' }, { ...base, login: 'old', state: 'done' }]) expect(parseSignInReport(bad)).toBeNull()
  })
})

describe('at the worker', () => {
  const at = async (mode: string, over: LoginDeps = {}) => {
    const home = await mkdtemp(join(tmpdir(), 'syai-cl-h-')), state = join(home, 'claude-state')
    mkdirSync(state)
    ends.push(() => rm(home, { recursive: true, force: true }))
    const claude = fakeClaude(state, mode)
    const s = accountSignIns({ home, env: {}, claude: () => FAKE, now: Date.now, changed: () => {}, login: { ...claude.deps, ...over } })
    ends.unshift(() => s.end())
    return { s, claude, home }
  }
  const id = (n: number) => `s-${String(n).repeat(32)}`

  test('a Mac whose keychain is shut, because nobody is logged in at its screen: said plainly', async () => {
    for (const mode of ['keychain', 'unsaved']) {
      const { s } = await at(mode, { platform: 'darwin' })
      await s.run({ do: 'start', login: id(1), account: 'first' })
      const r = await s.run({ do: 'code', login: id(1), code: CODE })
      expect(structuredClone(r)).toMatchObject({ ok: true, report: { state: 'failed', detail: expect.stringMatching(/^That Mac could not save the sign-in: its keychain is closed\. macOS opens it when somebody logs in at its screen/) } })
    }
    // It finished, and whether it is signed in could not be read: nothing is claimed about the keychain being shut.
    const { s } = await at('', { platform: 'darwin', exec: async () => ({ code: 1, stdout: '', stderr: '' }) })
    await s.run({ do: 'start', login: id(1), account: 'first' })
    const r = await s.run({ do: 'code', login: id(1), code: CODE })
    expect(r.ok && [r.report.state, r.report.detail]).toEqual(['failed', expect.stringContaining('does not say whether it is logged in. The macOS keychain may have refused') as never])
  })
  test('one at a time on the computer: it ends the owner\'s sign-in on its own page, and the setup page may not end it', async () => {
    const { s, claude } = await at('')
    const page = new ClaudeLogin({ ...claude.deps, takesOver: true })
    await page.start()
    expect(await s.run({ do: 'start', login: id(1), account: 'first' })).toMatchObject({ ok: true, report: { state: 'waiting' } })
    expect(page.state().state).toBe('cancelled')
    const setup = new ClaudeLogin(claude.deps)
    expect(await setup.start()).toEqual({ refused: expect.stringContaining('Another Claude sign-in is going on') })
    expect(await s.run({ do: 'look', login: id(1) })).toMatchObject({ report: { state: 'waiting' } })
    s.end()
    expect(await s.run({ do: 'start', login: id(2), account: 'first' })).toEqual({ ok: false, why: 'failed' })
    expect(await setup.start()).toEqual({})
    setup.cancel()
    await until(() => claude.runs.every(x => x.over), 'no process is left')
  })
  test('a test run without a stand-in starts nothing', async () => {
    const { home } = await at('')
    const s = accountSignIns({ home, env: {}, claude: () => { throw new Error('asked') }, now: Date.now, changed: () => {} })
    expect(await s.run({ do: 'start', login: id(1), account: 'first' })).toEqual({ ok: false, why: 'failed' })
  })
})

describe('the page', () => {
  // Imported by a computed name: a browser file, outside the test tsconfig's libs.
  const ui = (f: string) => import(`../src/ui/${f}`)
  const html = async (part: string, props: object, file = 'ClaudeAccounts.tsx') => {
    const [{ createElement }, { renderToStaticMarkup }] = await Promise.all([import('react'), import('react-dom/server')])
    return renderToStaticMarkup(createElement((await ui(`components/${file}`))[part], props))
  }
  const accounts = [{ id: 'first', name: 'main', first: true, primary: true, on: true, signedIn: true, plan: 'Max', usage: null }, { id: 'a-00000001', name: 'second', first: false, primary: false, on: true, signedIn: false, plan: null, usage: null }]
  const card = (o: Partial<WorkerInfo>, isOwner = true) => html('WorkerClaudeAccounts', { worker: { name: 'demo-linux', info: info({ claudeAccounts: accounts, claudeNext: false, ...o }) }, isOwner, onChanged: () => {} })
  test('the owner can add one and sign in the one that is signed out; anyone else sees neither; an older worker needs the update', async () => {
    const mine = await card({ commands: [...WORKER_EXTRA_COMMANDS] })
    expect(mine).toContain('Add an account')
    expect([mine.includes('aria-label="Sign in second"'), mine.includes('aria-label="Sign in main"')]).toEqual([true, false])
    for (const html of [await card({ commands: [...WORKER_EXTRA_COMMANDS] }, false), await card({ commands: ['claude-account', 'claude-accounts'] })]) for (const not of ['Add an account', 'aria-label="Sign in']) expect(html).not.toContain(not)
    for (const old of [{ commands: ['claude-accounts'] }, { commands: undefined, claudeAccounts: undefined, claudeNext: undefined }]) expect(await card(old)).toContain('Update demo-linux to add or sign in an account from here')
  })
  test('the steps: the link and a field for the code, who it is, and why it failed with a way to start over', async () => {
    const panel = (view: object, who?: object) => html('WorkerSignIn', { worker: 'demo-linux', signIn: { now: { login: 's-1', account: { id: 'a-00000001', name: 'second' }, view, who }, calls: {}, close: () => {} } }, 'WorkerSignIn.tsx')
    const waiting = await panel({ state: 'waiting', url: `${'https://claude.ai/oauth/authorize'}?x=1`, endsAt: Date.now() + 60_000 })
    for (const has of ['href="https://claude.ai/oauth/authorize?x=1"', 'Paste the code it shows you', 'Cancel']) expect(waiting).toContain(has)
    expect(await panel({ state: 'done' }, { account: 'se•••nd@example.com · 1a2b', plan: 'Max' })).toContain('second is signed in on demo-linux as se•••nd@example.com · 1a2b, Max plan.')
    const failed = await panel({ state: 'failed', detail: 'Claude did not accept the code.' })
    for (const has of ['Claude did not accept the code.', 'Try again']) expect(failed).toContain(has)
  })
})
