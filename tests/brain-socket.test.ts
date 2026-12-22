// The brain functions on the daemon's private socket (src/brain-api/socket.ts, client.ts): modes, refusals, what is served,
// the client's start-or-fail-loudly, and that no TCP route has them. Names are invented.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BRAIN_WIRE_VERSION, SOCKET_FUNCTIONS, brainSocketHandler, brainSocketPath, callBrain, runBrainApiCli, startBrainSocket, type BrainSocket, type EnsureOutcome } from '../src/brain-api/index.ts'
import { NARROWING_CLAIMS } from '../src/brain-api/socket.ts'
import { startDaemon } from '../src/commands/daemon.ts'
import { needs } from './helpers/capabilities.ts'
import { mkdtempSync } from './tmp'

const HELPER_ID = `agent_${'1'.repeat(32)}`
const fm = (name: string, description: string, extra = '') => `---\nname: ${name}\ndescription: ${description}\n${extra}metadata:\n  type: project\n---\n`

// Listening on a Unix socket is refused inside a job's sandbox (EPERM): those tests are skipped there, and run anywhere else.
const UNIX = ((): boolean => {
  const dir = mkdtempSync(join(tmpdir(), 'bp-'))
  try { Bun.serve({ unix: join(dir, 's'), fetch: () => new Response('') }).stop(true); return true } catch { return false } finally { rmSync(dir, { recursive: true, force: true }) }
})()
const utest = test.skipIf(!UNIX)

let root = ''
let home = ''
let sock: BrainSocket | null = null
const quiet = (l: string): void => { if (process.env.BS_DEBUG) console.error(l) }

beforeEach(() => {
  // A short path: a Unix socket's path is limited to about 104 bytes.
  root = realpathSync(mkdtempSync(join(tmpdir(), 'bs-')))
  home = join(root, 'h')
  const dir = join(root, 'b', 'agents', 'helperbot')
  for (const d of [join(home, 'bots'), join(root, 'b', '.git'), join(dir, 'memory')]) mkdirSync(d, { recursive: true })
  writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=claude\nBOT_ID=${HELPER_ID}\nBOT_DESCRIPTION=Helps with demo chores\n`)
  writeFileSync(join(dir, 'memory', 'deploy-steps.md'), `${fm('deploy-steps', 'How a deploy is done on demo-host')}\nRun the release.\n`)
  writeFileSync(join(dir, 'memory', 'family-plans.md'), `${fm('family-plans', 'deploy plans', 'private: true\n')}\nnot for anyone else\n`)
  writeFileSync(join(dir, 'CLAUDE.md'), '# helperbot\n')
  writeFileSync(join(home, 'brain-links.json'), JSON.stringify({ links: [{ agent: 'helperbot', agentId: HELPER_ID, agentDir: dir, tool: 'claude', dir: join(root, 's'), file: join(root, 's', 'SKILL.md'), sha256: 'x', at: 1 }] }))
})
afterEach(() => { sock?.stop(); sock = null; rmSync(root, { recursive: true, force: true }) })

const serve = (): BrainSocket => { sock = startBrainSocket({ home, log: quiet }); if (!sock) throw new Error('no socket'); return sock }
const never: () => Promise<EnsureOutcome> = async () => { throw new Error('ensure must not be called') }
const ask = (fn: string, args: Record<string, unknown> = {}, env: Record<string, string> = {}, ensure = never) => callBrain(fn, args, { home, env, ensure })

describe('the handler', () => {
  const h = (): ((r: Request) => Promise<Response>) => brainSocketHandler(home)
  const post = (body: unknown, headers: Record<string, string> = {}, path = '/brain'): Request =>
    new Request(`http://localhost${path}`, { method: 'POST', headers: { host: 'localhost', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) })
  const env = (fn: string, args: object = {}, extra: object = {}) => ({ v: BRAIN_WIRE_VERSION, fn, args, ...extra })

  test('a request with an Origin header, or a Host that is not localhost, is refused', async () => {
    expect((await h()(post(env('list_agents'), { origin: 'http://evil.example.com' }))).status).toBe(403)
    expect((await h()(post(env('list_agents'), { host: 'demo-host.example.com' }))).status).toBe(403)
    expect((await h()(post(env('list_agents'), { host: 'localhost:4300' }))).status).toBe(200)
  })
  test('only POST /brain, JSON objects, and a matching major version', async () => {
    expect((await h()(post(env('list_agents'), {}, '/mcp'))).status).toBe(404)
    expect((await h()(new Request('http://localhost/brain', { headers: { host: 'localhost' } }))).status).toBe(405)
    expect((await h()(post('{nope'))).status).toBe(400)
    expect((await h()(post('[]'))).status).toBe(400)
    const old = await h()(post({ v: '9.0', fn: 'list_agents', args: {} }))
    expect(old.status).toBe(409)
    expect((await old.json() as any).error.code).toBe('version_mismatch')
    expect((await h()(post({ v: '1.7', fn: 'list_agents', args: {} }))).status).toBe(200)
  })
  test('the reads are served; remember and learn are not, and unknown names are told apart', async () => {
    expect([...SOCKET_FUNCTIONS]).toEqual(['find', 'read', 'list_agents', 'get_agent'])
    for (const fn of ['remember', 'learn']) expect((await (await h()(post(env(fn, { name: 'x', text: 'y', why: 'z' })))).json() as any).error.code).toBe('not_on_socket')
    expect((await (await h()(post(env('nothing')))).json() as any).error.code).toBe('no_function')
  })
  test('an agent\'s own session reads its own brain with no link, private notes hidden', async () => {
    rmSync(join(home, 'brain-links.json'), { force: true })
    const ask = async (fn: string, args: object, extra: object = {}) => await (await h()(post(env(fn, args as any, extra)))).json() as any
    expect((await ask('find', { kind: 'note', agent: 'helperbot' })).error.code).toBe('refused')
    const own = await ask('find', { kind: 'note', agent: 'helperbot' }, { as: 'helperbot' })
    expect(own.ok).toBe(true)
    expect(JSON.stringify(own)).not.toContain('family-plans')
    expect((await ask('read', { kind: 'note', id: 'family-plans', agent: 'helperbot' }, { as: 'helperbot' })).ok).toBe(false)
    expect((await ask('get_agent', { agent: 'helperbot' }, { as: 'helperbot' })).ok).toBe(true)
    // Another agent's brain still needs its link, and a job, a clone or a locked-down agent is refused whoever it says it is.
    expect((await ask('find', { kind: 'note', agent: 'helperbot' }, { as: 'someone' })).error.code).toBe('refused')
    for (const k of NARROWING_CLAIMS) expect((await ask('find', { kind: 'note', agent: 'helperbot' }, { as: 'helperbot', limits: [k] })).error.code).toBe('refused')
    const file = join(home, 'bots', 'helperbot.env')
    writeFileSync(file, `${readFileSync(file, 'utf8')}\nPROVISIONED_PROFILE=viewer\n`)
    for (const [fn, args] of [['find', { kind: 'note', agent: 'helperbot' }], ['list_agents', {}]] as const) expect((await ask(fn, args, { as: 'helperbot' })).error.code).toBe('refused')
    expect((await h()(post(env('list_agents', {}, { as: 7 })))).status).toBe(400)
  })
  test('claims can only narrow: a job or a clone is refused; unknown claims are ignored', async () => {
    const job = await (await h()(post(env('find', { kind: 'note', agent: 'helperbot' }, { limits: ['SEEYOURAI_JOB'] })))).json() as any
    expect(job.error.code).toBe('refused')
    const bogus = await (await h()(post(env('find', { kind: 'note', agent: 'helperbot' }, { limits: ['BOT_NAME'] })))).json() as any
    expect(bogus.ok).toBe(true)
    expect(JSON.stringify(bogus)).not.toContain('family-plans')
  })
})

describe('a sandbox that blocks the socket', () => {
  const post = async (): Promise<never> => { throw Object.assign(new TypeError('EPERM: Was there a typo in the url or port?'), { code: 'EPERM' }) }
  const at = (fn: string, args: Record<string, unknown>, env: Record<string, string> = {}) => callBrain(fn, args, { home, env, ensure: never, post })

  test('says what happened and which command works instead; the daemon is not started', async () => {
    const r = await at('find', { kind: 'note', words: 'deploy', agent: 'helperbot' })
    if (r.ok) throw new Error('must fail')
    expect(r.error.code).toBe('blocked')
    expect(r.error.message).toContain('EPERM')
    expect(r.error.message).toContain('inside a sandbox')
    expect(r.error.message).not.toContain('typo')
    expect(r.error.next).toContain('find tool of the seeyourai-brain MCP server')
    expect(r.error.next).toContain('seeyourai brain search helperbot')
    const read = await at('read', { kind: 'note', id: 'x', agent: 'helperbot' })
    expect(!read.ok && read.error.next).toContain('seeyourai brain read helperbot <note>')
  })
  test('the older commands need a link, so an agent in its own session, and what they cannot do, get only the tool', async () => {
    for (const r of [await at('find', { kind: 'note' }, { BOT_NAME: 'helperbot' }), await at('list_agents', {}), await at('find', { kind: 'rule', agent: 'helperbot' })]) {
      expect(!r.ok && r.error.code).toBe('blocked')
      expect(!r.ok && r.error.next).not.toContain('or run:')
    }
  })
})

describe('the socket', () => {
  utest('the folder is 0700, the socket 0600, and no half-made file is left', () => {
    const s = serve()
    expect(s.path).toBe(brainSocketPath(home))
    expect(statSync(join(home, 'run')).mode & 0o777).toBe(0o700)
    expect(statSync(s.path).mode & 0o777).toBe(0o600)
    expect(statSync(s.path).isSocket()).toBe(true)
    expect(readdirSync(join(home, 'run'))).toEqual(['brain.sock'])
  })
  utest('a folder that was too open is made private; a stale file is replaced; stop removes only its own', async () => {
    mkdirSync(join(home, 'run'), { mode: 0o755 })
    writeFileSync(brainSocketPath(home), 'stale')
    const s = serve()
    expect(statSync(join(home, 'run')).mode & 0o777).toBe(0o700)
    expect(statSync(s.path).isSocket()).toBe(true)
    expect((await ask('list_agents')).ok).toBe(true)
    s.stop(); sock = null
    expect(existsSync(s.path)).toBe(false)
  })
  utest('a link in place of its folder is refused: the socket is off, nothing is served elsewhere', () => {
    const other = join(home, 'elsewhere'); mkdirSync(other)
    symlinkSync(other, join(home, 'run'))
    const logs: string[] = []
    const s = startBrainSocket({ home, log: l => logs.push(l) })
    expect(s).toBeNull()
    expect(logs.join('\n')).toContain('a link or not a folder')
  })
  utest('too long a path: off, with the reason, not a crash', () => {
    const lines: string[] = []
    const long = join(root, 'x'.repeat(120))
    expect(startBrainSocket({ home: long, log: l => lines.push(l) })).toBeNull()
    expect(lines.join('\n')).toContain('too long')
  })
  utest('find, read, list_agents and get_agent answer over it; private notes stay hidden', async () => {
    serve()
    const found = await ask('find', { kind: 'note', agent: 'helperbot' })
    expect(found.ok && JSON.stringify(found.result)).toContain('deploy-steps')
    expect(JSON.stringify(found)).not.toContain('family-plans')
    const read = await ask('read', { kind: 'note', id: 'deploy-steps', agent: 'helperbot' })
    expect(read.ok && JSON.stringify(read.result)).toContain('Run the release')
    expect((await ask('read', { kind: 'note', id: 'family-plans', agent: 'helperbot' })).ok).toBe(false)
    expect(JSON.stringify(await ask('list_agents'))).toContain('helperbot')
    expect((await ask('get_agent', { agent: 'helperbot' })).ok).toBe(true)
  })
  utest('an error is a value with a next step; a job is refused through its claim', async () => {
    serve()
    const bad = await ask('find', {})
    expect(bad.ok === false && bad.error.next).toBeTruthy()
    const job = await ask('find', { kind: 'note', agent: 'helperbot' }, { SEEYOURAI_JOB: 'j-1' })
    expect(job.ok === false && job.error.code).toBe('refused')
    const sent = await ask('remember', { name: 'x', text: 'y', why: 'z' })
    expect(sent.ok === false && sent.error.code).toBe('not_on_socket')
  })
  utest('a web page cannot get in: a real request with an Origin header is refused', async () => {
    const s = serve()
    const res = await fetch('http://localhost/brain', { method: 'POST', unix: s.path, headers: { origin: 'http://evil.example.com' }, body: '{}' } as RequestInit)
    expect(res.status).toBe(403)
  })
})

describe('the client', () => {
  utest('the daemon down: it is started, waited for, and the call goes through', async () => {
    let started = 0
    const r = await callBrain('list_agents', {}, {
      home, env: {}, sleep: async () => {},
      ensure: async () => { started++; serve(); return 'started' },
    })
    expect(started).toBe(1)
    expect(r.ok).toBe(true)
  })
  test('it fails loudly, never in-process, when the daemon cannot be started', async () => {
    for (const how of ['left-to-supervisor', 'spawn-failed'] as const) {
      const r = await callBrain('list_agents', {}, { home, env: {}, ensure: async () => how })
      expect(r.ok).toBe(false)
      expect(r.ok === false && r.error.code).toBe('daemon_unavailable')
      expect(r.ok === false && r.error.next).toBeTruthy()
    }
    const thrown = await callBrain('list_agents', {}, { home, env: {}, ensure: async () => { throw new Error('no service manager') } })
    expect(thrown.ok === false && thrown.error.message).toContain('no service manager')
  })
  test('started but the socket never appears: a bounded wait, then the reason', async () => {
    let slept = 0
    const r = await callBrain('list_agents', {}, { home, env: {}, ensure: async () => 'spawned-detached', waitMs: 500, sleep: async () => { slept++ } })
    expect(slept).toBe(5)
    expect(r.ok === false && r.error.message).toContain('did not appear')
  })
  test('a running daemon with no socket is an old one: say restart', async () => {
    const r = await callBrain('list_agents', {}, { home, env: {}, ensure: async () => 'running', sleep: async () => {} })
    expect(r.ok === false && r.error.next).toContain('daemon restart')
  })
  test('a stale daemon (another major) is named, not used', async () => {
    const r = await callBrain('list_agents', {}, { home, env: {}, ensure: never, post: async () => ({ status: 200, text: JSON.stringify({ v: '0.9', ok: true, result: {} }) }) })
    expect(r.ok === false && r.error.code).toBe('version_mismatch')
  })
  test('only narrowing claims are sent, never the rest of the environment', async () => {
    let sent = ''
    await callBrain('list_agents', {}, { home, env: { SEEYOURAI_JOB: 'j', BOT_NAME: 'helperbot', TELEGRAM_BOT_TOKEN: 'secret' }, ensure: never, post: async (_p, b) => { sent = b; return { status: 200, text: JSON.stringify({ v: '1.0', ok: true, result: {} }) } } })
    expect(JSON.parse(sent)).toEqual({ v: BRAIN_WIRE_VERSION, fn: 'list_agents', args: {}, as: 'helperbot', limits: ['SEEYOURAI_JOB'] })
  })
  test('BOT_RESTRICTED narrows only when it is 1: every agent is launched with it set, to 0 or 1', async () => {
    const sent: string[] = []
    const post = async (_p: string, b: string) => { sent.push(b); return { status: 200, text: JSON.stringify({ v: '1.0', ok: true, result: {} }) } }
    await callBrain('list_agents', {}, { home, env: { BOT_RESTRICTED: '0' }, ensure: never, post })
    await callBrain('list_agents', {}, { home, env: { BOT_RESTRICTED: '1' }, ensure: never, post })
    expect(JSON.parse(sent[0]!).limits ?? []).toEqual([])
    expect(JSON.parse(sent[1]!).limits).toEqual(['BOT_RESTRICTED'])
  })
})

describe('the default agent', () => {
  test('inside an agent session find and read name its brain, and `as` says whose session it is', async () => {
    const sent: string[] = []
    const post = async (_p: string, b: string) => { sent.push(b); return { status: 200, text: JSON.stringify({ v: '1.0', ok: true, result: {} }) } }
    await callBrain('find', { kind: 'note' }, { home, env: { BOT_NAME: 'helperbot' }, ensure: never, post })
    await callBrain('find', { kind: 'note', agent: 'otherbot' }, { home, env: { BOT_NAME: 'helperbot' }, ensure: never, post })
    await callBrain('list_agents', {}, { home, env: { BOT_NAME: 'helperbot' }, ensure: never, post })
    expect(sent.map(b => JSON.parse(b))).toEqual([
      { v: '1.0', fn: 'find', args: { kind: 'note', agent: 'helperbot' }, as: 'helperbot' },
      { v: '1.0', fn: 'find', args: { kind: 'note', agent: 'otherbot' }, as: 'helperbot' },
      { v: '1.0', fn: 'list_agents', args: {}, as: 'helperbot' },
    ])
  })
})

describe('the commands', () => {
  test('a read verb goes through the daemon; with no way to reach it, it is refused, never run here', async () => {
    let out = ''
    const caller = { home, env: {} }
    let viaRemote = ''
    const code = await runBrainApiCli(['list-agents'], { caller, write: s => { out += s }, remote: async name => { viaRemote = name; return { ok: true, result: { agents: [] } } } })
    expect(viaRemote).toBe('list_agents')
    expect(code).toBe(0)
    out = ''
    const none = await runBrainApiCli(['list-agents'], { caller, write: s => { out += s } })
    expect(none).toBe(1)
    expect(out).not.toContain('helperbot')
  })
  test('the brain commands and the daemon take no other way: the cli module never imports the functions, and no TCP route mounts them', () => {
    const src = (p: string): string => readFileSync(join(import.meta.dir, '..', p), 'utf8')
    expect(src('src/brain-api/cli.ts')).not.toMatch(/\.run\(/)
    for (const p of ['src/commands/mcp.ts', 'src/commands/app-api.ts']) expect(src(p)).not.toMatch(/brain-api/)
    expect(src('src/commands/daemon.ts').match(/from '[^']*brain-api[^']*'/g)).toEqual(["from '../brain-api/socket.ts'"])
  })
})

describe('the daemon', () => {
  const { test: listenTest } = needs('listen')
  const both = UNIX ? listenTest : test.skip
  both('serves the socket, and /mcp lists none of the brain functions', async () => {
    const d = await startDaemon({ port: 0, hostname: '127.0.0.1', botsDir: join(home, 'bots'), seeyouraiHome: home, hasSession: async () => false, version: 'test', appApiPort: null, tlsAutoRenew: false })
    try {
      expect(statSync(brainSocketPath(home)).isSocket()).toBe(true)
      expect((await ask('list_agents')).ok).toBe(true)
      const call = (body: object) => fetch(`http://127.0.0.1:${d.port}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify(body) }).then(r => r.json() as Promise<any>)
      await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } })
      const names: string[] = (await call({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })).result.tools.map((t: { name: string }) => t.name)
      for (const n of ['find', 'read', 'remember', 'learn', 'list_agents', 'get_agent']) expect(names).not.toContain(n)
      // No TCP route answers with brain data: whatever /brain gets there (the page fallback), it is not the brain's JSON reply.
      const viaTcp = await fetch(`http://127.0.0.1:${d.port}/brain`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ v: 1, fn: 'list_agents', args: {} }) })
      const body = await viaTcp.text()
      expect(viaTcp.headers.get('content-type') ?? '').not.toContain('application/json')
      expect(body).not.toContain('"agents"')
      expect(body).not.toContain('"ok"')
    } finally { d.stop() }
    expect(existsSync(brainSocketPath(home))).toBe(false)
  })
})
