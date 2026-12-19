// Trusted computers (lib/jobs/trusted-computers.ts): the owner marks a computer once, and its jobs get normal network, the
// setup step with no lists, and both setup and agent through an any-host proxy. The mark lives on the primary and travels with
// each job, so a worker cannot grant it to itself. Unmarked computers keep today's rules. Invented names, temp homes, no network.

import { afterAll, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir, updateAuth } from '../src/lib/access/auth-store.ts'
import { SESSION_COOKIE } from '../src/commands/auth-routes.ts'
import { saveAllowedHosts } from '../src/lib/jobs/allow-hosts.ts'
import { MAX_LOG, startEgressProxy, type Dial } from '../src/lib/jobs/egress-proxy.ts'
import { isOwnAddress } from '../src/lib/jobs/job-caller.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { jobSettings } from '../src/lib/jobs/job-command.ts'
import { seatbeltProfile } from '../src/lib/jobs/job-sandbox.ts'
import { LOCAL_WORKER } from '../src/lib/jobs/local-jobs.ts'
import { planSetup, setupGrantFor, setupGrantOf } from '../src/lib/jobs/setup-phase.ts'
import { computerTrustedFor, forgetTrustedComputer, isTrustedComputer, loadTrustedComputers, loadTrustedMarks, normalizeComputerName, onOutsideInput, saveTrustedComputers, trustedComputerOf, validateTrustedComputers } from '../src/lib/jobs/trusted-computers.ts'
import { saveTrustedRepos } from '../src/lib/jobs/trusted-repos.ts'
import { consumeInvite, createInvite } from '../src/lib/jobs/worker-tokens.ts'
import { newWorkerKeys } from '../src/lib/jobs/worker-trust.ts'
import { jobRoutes } from '../src/commands/job-routes.ts'
import { runWorkerCli } from '../src/commands/worker-cli.ts'
import { runJob, type JobLink, type RunDeps, type WorkerJobPayload } from '../src/commands/worker-agent.ts'
import type { GitExec } from '../src/lib/jobs/repo.ts'
import { withTrust } from '../src/ui/trusted-computers.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })
const temp = async (tag: string) => { const d = await realpath(await mkdtemp(join(tmpdir(), `syai-tcomp-${tag}-`))); temps.push(d); return d }

const REPO = 'https://github.com/example-org/demo-app'
const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as const
const agent = { access: 'full', via: 'loopback' } as const

// ------------------------------------------------------------------ the list

describe('the list of trusted computers', () => {
  test('names: worker names, and this computer under its three spellings; anything else is refused', () => {
    expect(normalizeComputerName('Demo-Mac')).toBe('demo-mac')
    for (const s of ['local', 'this', LOCAL_WORKER]) expect(normalizeComputerName(s)).toBe(LOCAL_WORKER)
    for (const bad of ['', '-x', 'a b', 'demo_mac', 42, null, '--this-computer']) expect(normalizeComputerName(bad)).toBeNull()
    expect(validateTrustedComputers(['demo-mac', 'DEMO-MAC', 'local'])).toEqual({ ok: true, computers: ['demo-mac', LOCAL_WORKER] })
    expect(validateTrustedComputers('demo-mac').ok).toBe(false)
    expect(validateTrustedComputers(['demo-mac', 'not ok']).ok).toBe(false)
    expect(isTrustedComputer(['demo-mac'], 'demo-mac')).toBe(true)
    expect(isTrustedComputer(['demo-mac'], 'demo-linux')).toBe(false)
    expect(isTrustedComputer(['demo-mac'], undefined)).toBe(false)
  })

  test('empty by default; saved private; a damaged file reads as empty (strict)', async () => {
    const home = await temp('store')
    expect(await loadTrustedComputers(home)).toEqual([])
    await saveTrustedComputers(home, ['demo-mac'])
    expect(await loadTrustedComputers(home)).toEqual(['demo-mac'])
    expect((await stat(join(home, 'job-trusted-computers.json'))).mode & 0o077).toBe(0)
    await writeFile(join(home, 'job-trusted-computers.json'), '{broken')
    expect(await loadTrustedComputers(home)).toEqual([])
    await writeFile(join(home, 'job-trusted-computers.json'), JSON.stringify({ computers: ['ok-name', 'bad name'] }))
    expect(await loadTrustedComputers(home)).toEqual([])
  })

  test('the page\'s switch: the list after one card moves', () => {
    expect(withTrust(['demo-mac'], 'demo-linux', true)).toEqual(['demo-mac', 'demo-linux'])
    expect(withTrust(['demo-mac'], 'demo-mac', true)).toEqual(['demo-mac'])
    expect(withTrust(['demo-mac', LOCAL_WORKER], 'demo-mac', false)).toEqual([LOCAL_WORKER])
  })
})

// ------------------------------------------------------------------ the route and the CLI: the owner's own hand

/** Enroll a worker under `name` (a fresh enrollment each time); its token-signed context. */
async function enroll(home: string, name: string) {
  const aDir = authDir(home)
  const inv = await createInvite(aDir, name, Date.now())
  if (!inv.ok) throw new Error(inv.error)
  const en = await consumeInvite(aDir, inv.token, { nodeId: `${name}-node`, publicKey: newWorkerKeys().publicKey }, Date.now())
  if (!en.ok) throw new Error(en.error)
  return { via: 'worker', signIn: false, worker: { name, tokenHash: en.worker.tokenHash } }
}

async function routes() {
  const home = await temp('routes')
  const aDir = authDir(home)
  const asWorker = await enroll(home, 'demo-mac')
  const jobs = createJobService({ home, authDirPath: aDir, botDir: async () => null, localEnabled: async () => true })
  const opts = { seeyouraiHome: home, jobs, identify: async () => null, fromJob: async () => false, log: () => {} }
  const call = async (ctx: object, path: string, post?: unknown) => {
    const req = new Request(`http://x${path}`, post === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(post) })
    const res = (await jobRoutes(req, new URL(req.url), ctx as never, opts as never))!
    return { status: res.status, body: res.status === 204 ? {} : await res.json() as Record<string, unknown> }
  }
  return { home, jobs, call, asWorker }
}

describe('/api/jobs/trusted-computers', () => {
  test('anyone reads; only the owner\'s signed-in session writes', async () => {
    const t = await routes()
    expect((await t.call(agent, '/api/jobs/trusted-computers')).body).toEqual({ computers: [] })
    const denied = await t.call(agent, '/api/jobs/trusted-computers', { computers: ['demo-mac'] })
    expect(denied.status).toBeGreaterThanOrEqual(400)
    expect(await loadTrustedComputers(t.home)).toEqual([])
    const saved = await t.call(owner, '/api/jobs/trusted-computers', { computers: ['Demo-Mac', 'this'] })
    expect(saved).toEqual({ status: 200, body: { computers: ['demo-mac', LOCAL_WORKER] } })
    expect((await t.call(agent, '/api/jobs/trusted-computers')).body).toEqual({ computers: ['demo-mac', LOCAL_WORKER] })
    const bad = await t.call(owner, '/api/jobs/trusted-computers', { computers: ['not a name'] })
    expect(bad.status).toBe(400)
    expect(await loadTrustedComputers(t.home)).toEqual(['demo-mac', LOCAL_WORKER])
  })

  test('a worker cannot mark itself: its token reaches only the worker routes', async () => {
    const t = await routes()
    const r = await t.call(t.asWorker, '/api/jobs/trusted-computers', { computers: ['demo-mac'] })
    expect(r.status).toBe(403)
    expect(await loadTrustedComputers(t.home)).toEqual([])
  })
})

describe('seeyourai worker trust | untrust | trusted', () => {
  test('an agent is refused before anything is asked; the owner marks and unmarks; anyone lists', async () => {
    const t = await routes()
    const out: string[] = []
    const base = { home: t.home, port: 1, tailnet: {} as never, write: (s: string) => { out.push(s) } }
    // An agent's session: refused by the CLI itself, nothing changed.
    expect(await runWorkerCli(['trust', 'demo-mac'], { ...base, env: { BOT_NAME: 'helperbot' } })).toBe(1)
    expect(await loadTrustedComputers(t.home)).toEqual([])
    // The owner at a terminal: signed in with the PIN (a stand-in dashboard), the call goes as the owner's session.
    await updateAuth(authDir(t.home), now => ({ ...now, pinHash: 'stand-in' }))
    const ownerDeps = {
      ...base, env: {}, terminal: { isTTY: true, ask: async () => '123456' }, owner: async () => 'ours' as const,
      fetch: async (url: string, init?: RequestInit) => {
        const p = new URL(url).pathname
        if (p.startsWith('/auth/')) return new Response('{}', { status: 200, headers: { 'set-cookie': `${SESSION_COOKIE}=x; Path=/` } })
        const r = await t.call(owner, p, init?.body ? JSON.parse(String(init.body)) : undefined)
        return Response.json(r.body, { status: r.status })
      },
    }
    expect(await runWorkerCli(['trust', 'demo-mac'], ownerDeps as never)).toBe(0)
    expect(await runWorkerCli(['trust', '--this-computer'], ownerDeps as never)).toBe(0)
    expect(await loadTrustedComputers(t.home)).toEqual(['demo-mac', LOCAL_WORKER])
    out.length = 0
    expect(await runWorkerCli(['trusted'], { ...base, env: { BOT_NAME: 'helperbot' } })).toBe(0)
    expect(out.join('')).toContain('demo-mac')
    expect(await runWorkerCli(['untrust', 'demo-mac'], ownerDeps as never)).toBe(0)
    expect(await loadTrustedComputers(t.home)).toEqual([LOCAL_WORKER])
    expect(await runWorkerCli(['trust'], ownerDeps as never)).toBe(1)
    expect(await runWorkerCli(['trust', 'not a name'], ownerDeps as never)).toBe(1)
    // Revoking the worker at the terminal takes its mark off too.
    expect(await runWorkerCli(['trust', 'demo-mac'], ownerDeps as never)).toBe(0)
    expect(await loadTrustedComputers(t.home)).toEqual([LOCAL_WORKER, 'demo-mac'])
    out.length = 0
    expect(await runWorkerCli(['revoke', 'demo-mac'], ownerDeps as never)).toBe(0)
    expect(out.join('')).toContain('no longer marked trusted')
    expect(await loadTrustedComputers(t.home)).toEqual([LOCAL_WORKER])
    expect(await forgetTrustedComputer(t.home, LOCAL_WORKER)).toBe(false)
  })
})

// ------------------------------------------------------------------ the grant travels with the job

describe('the grant: decided on the primary, only for marked computers', () => {
  test('setupGrantFor: an unmarked computer is exactly today\'s; a marked one is open for any repo', async () => {
    const home = await temp('grant')
    await saveAllowedHosts(home, ['registry.example.org'])
    // Unmarked: an untrusted repo gets nothing, a trusted one its lists, as before.
    expect(await setupGrantFor(home, { repo: REPO, worker: 'demo-mac' })).toEqual({ trusted: false, hosts: [] })
    await saveTrustedRepos(home, [REPO])
    expect(await setupGrantFor(home, { repo: REPO, worker: 'demo-mac' })).toEqual({ trusted: true, hosts: ['registry.example.org'] })
    // Marked: open, no lists, whatever the repo; the owner's --setup still travels.
    await saveTrustedComputers(home, ['demo-mac', LOCAL_WORKER])
    expect(await setupGrantFor(home, { repo: 'https://github.com/example-org/other-app', worker: 'demo-mac' })).toEqual({ trusted: true, open: true, hosts: [] })
    expect(await setupGrantFor(home, { repo: REPO, worker: LOCAL_WORKER, setupRun: 'make deps' })).toEqual({ trusted: true, open: true, hosts: [], run: 'make deps' })
    expect(await setupGrantFor(home, { repo: REPO, worker: 'demo-linux' })).toEqual({ trusted: true, hosts: ['registry.example.org'] })
    expect(await setupGrantFor(home, { worker: 'demo-mac' })).toBeUndefined()
  })

  test('setupGrantFor: the owner\'s agents get the trust; a job on outside input keeps the repo list on a trusted computer', async () => {
    const home = await temp('grant-outside')
    await saveAllowedHosts(home, ['registry.example.org'])
    await saveTrustedComputers(home, ['demo-mac', LOCAL_WORKER])
    const other = 'https://github.com/example-org/other-app'
    expect(await setupGrantFor(home, { repo: other, worker: 'demo-mac', outside: 'agent' })).toEqual({ trusted: true, open: true, hosts: [] })
    for (const outside of ['mail', 'chatapp']) {
      expect(await setupGrantFor(home, { repo: other, worker: 'demo-mac', outside })).toEqual({ trusted: false, hosts: [] })
      expect(await setupGrantFor(home, { repo: other, worker: LOCAL_WORKER, outside })).toEqual({ trusted: false, hosts: [] })
    }
    // On the repo list it gets today's strict setup (the allowed hosts through the strict proxy), never the open one.
    await saveTrustedRepos(home, [REPO])
    expect(await setupGrantFor(home, { repo: REPO, worker: 'demo-mac', outside: 'mail' })).toEqual({ trusted: true, hosts: ['registry.example.org'] })
    expect(onOutsideInput(undefined)).toBe(false)
    expect(onOutsideInput('agent')).toBe(false)
    expect(onOutsideInput('mail')).toBe(true)
  })

  test('the worker reads it: only a literal true opens anything; an untrusted grant cannot carry open', () => {
    expect(trustedComputerOf(true)).toBe(true)
    for (const v of [undefined, 'true', 1, {}, null, false]) expect(trustedComputerOf(v)).toBe(false)
    expect(setupGrantOf({ trusted: false, open: true })).toEqual({ trusted: false, hosts: [] })
    expect(setupGrantOf({ trusted: true, open: 'yes', hosts: [] })).toEqual({ trusted: true, hosts: [] })
    expect(setupGrantOf({ trusted: true, open: true, hosts: ['registry.example.org'], run: 'make' })).toEqual({ trusted: true, open: true, hosts: [], run: 'make' })
  })

  test('the handout: trustedComputer only when the owner marked the worker taking the job', async () => {
    const t = await routes()
    const take = async () => {
      const made = await t.jobs.create({ worker: 'demo-mac', prompt: 'example task', repo: REPO })
      if (!made.ok) throw new Error(made.error)
      const got = await t.call(t.asWorker, '/api/worker/next?wait=0')
      const job = got.body.job as Record<string, unknown>
      await t.jobs.finish(job.id as string, 'demo-mac', job.jobKey as string, { status: 'done', result: '', exitCode: 0 })
      return job
    }
    const strict = await take()
    expect(strict.trustedComputer).toBeUndefined()
    expect(strict.setup).toEqual({ trusted: false, hosts: [] })
    await saveTrustedComputers(t.home, ['demo-mac'])
    const open = await take()
    expect(open.trustedComputer).toBe(true)
    expect(open.setup).toEqual({ trusted: true, open: true, hosts: [] })
  })

  test('the handout: a job on outside input gets neither the agent\'s network nor the open setup', async () => {
    const t = await routes()
    await saveTrustedComputers(t.home, ['demo-mac'])
    const made = await t.jobs.create({ worker: 'demo-mac', prompt: 'example task', repo: REPO, outside: 'mail' })
    if (!made.ok) throw new Error(made.error)
    const job = (await t.call(t.asWorker, '/api/worker/next?wait=0')).body.job as Record<string, unknown>
    expect(job.trustedComputer).toBeUndefined()
    expect(job.setup).toEqual({ trusted: false, hosts: [] })
  })

  test('a mark is for the enrollment it was made for: revoking unmarks; enrolled again under the name, it is strict', async () => {
    const t = await routes()
    const take = async (asWorker: object, name = 'demo-mac') => {
      const made = await t.jobs.create({ worker: name, prompt: 'example task', repo: REPO })
      if (!made.ok) throw new Error(made.error)
      const job = (await t.call(asWorker, '/api/worker/next?wait=0')).body.job as Record<string, unknown>
      await t.jobs.finish(job.id as string, name, job.jobKey as string, { status: 'done', result: '', exitCode: 0 })
      return job
    }
    // The owner marks it: the mark carries its enrollment (never shown to anyone: the list shows names only).
    expect((await t.call(owner, '/api/jobs/trusted-computers', { computers: ['demo-mac'] })).status).toBe(200)
    const marks = await loadTrustedMarks(t.home)
    expect(marks.enrollments).toEqual({ 'demo-mac': t.asWorker.worker.tokenHash })
    expect((await t.call(agent, '/api/jobs/trusted-computers')).body).toEqual({ computers: ['demo-mac'] })
    expect((await take(t.asWorker)).trustedComputer).toBe(true)
    // Another enrollment presenting the same name (a stale token hash) is not trusted.
    expect((await take({ ...t.asWorker, worker: { name: 'demo-mac', tokenHash: 'x'.repeat(43) } })).trustedComputer).toBeUndefined()
    expect(await computerTrustedFor(t.home, 'demo-mac')).toBe(false) // a bound mark with nothing to compare: strict
    // Revoked: the mark goes too.
    expect((await t.call(owner, '/api/workers/demo-mac/revoke', {})).status).toBe(200)
    expect(await loadTrustedComputers(t.home)).toEqual([])
    // Enrolled again under the same name: a new enrollment, strict until the owner marks it again.
    const again = await enroll(t.home, 'demo-mac')
    expect((await take(again)).trustedComputer).toBeUndefined()
    expect((await t.call(owner, '/api/jobs/trusted-computers', { computers: ['demo-mac'] })).status).toBe(200)
    expect((await take(again)).trustedComputer).toBe(true)
  })

  test('a mark left from an earlier enrollment trusts nothing, is not shown, and goes at the next save', async () => {
    const t = await routes()
    await saveTrustedComputers(t.home, ['demo-mac', LOCAL_WORKER], { 'demo-mac': 'y'.repeat(43) })
    expect(await computerTrustedFor(t.home, 'demo-mac', t.asWorker.worker.tokenHash)).toBe(false)
    expect((await t.call(agent, '/api/jobs/trusted-computers')).body).toEqual({ computers: [LOCAL_WORKER] })
    expect((await t.call(owner, '/api/jobs/trusted-computers', { computers: [LOCAL_WORKER] })).status).toBe(200)
    expect(await loadTrustedMarks(t.home)).toEqual({ computers: [LOCAL_WORKER], enrollments: {} })
  })

  test('only an enrolled worker (or this computer) can be marked', async () => {
    const t = await routes()
    const r = await t.call(owner, '/api/jobs/trusted-computers', { computers: ['demo-linux'] })
    expect(r.status).toBe(400)
    expect(String(r.body.error)).toContain('not an enrolled worker')
    expect(await loadTrustedComputers(t.home)).toEqual([])
  })

  test('a file from before marks carried their enrollment (names only) is still read: trusted by name', async () => {
    const t = await routes()
    await writeFile(join(t.home, 'job-trusted-computers.json'), JSON.stringify({ computers: ['demo-mac', LOCAL_WORKER] }))
    expect(await loadTrustedMarks(t.home)).toEqual({ computers: ['demo-mac', LOCAL_WORKER], enrollments: {} })
    expect(await computerTrustedFor(t.home, 'demo-mac', t.asWorker.worker.tokenHash)).toBe(true)
    // A damaged enrollments part is ignored (the names still read); an enrollment for a name not on the list is dropped.
    await writeFile(join(t.home, 'job-trusted-computers.json'), JSON.stringify({ computers: ['demo-mac'], enrollments: { 'demo-mac': 42, 'demo-linux': 'z'.repeat(43) } }))
    expect(await loadTrustedMarks(t.home)).toEqual({ computers: ['demo-mac'], enrollments: {} })
  })

  test('--setup: accepted for any repo on a trusted computer, still the owner\'s only; unmarked computers still need the repo list', async () => {
    const t = await routes()
    const job = { on: 'demo-mac', prompt: 'x', repo: REPO, setup: 'make deps' }
    expect((await t.call(owner, '/api/jobs', job)).body.reason).toBe('not-trusted')
    await saveTrustedComputers(t.home, ['demo-mac'])
    expect((await t.call(owner, '/api/jobs', job)).status).toBe(201)
    expect((await t.call(agent, '/api/jobs', job)).status).toBe(403)
  })
})

// ------------------------------------------------------------------ the setup step on a trusted computer

describe('planSetup with an open grant', () => {
  const open = { trusted: true, open: true as const, hosts: [] }
  test('job.json hosts and --allow-host are not checked against any list; network is open', () => {
    const p = planSetup({ grant: open, jobJson: { kind: 'text', text: JSON.stringify({ setup: { run: 'bun install', hosts: ['anything.example.com'] } }) }, allowHosts: ['other.example.net'] })
    expect(p).toMatchObject({ kind: 'run', run: 'bun install', from: 'repo', hosts: [], open: true, notes: [] })
  })
  test('no job.json and no --setup: no setup; the owner\'s --setup alone runs', () => {
    expect(planSetup({ grant: open, jobJson: { kind: 'none' }, allowHosts: [] })).toEqual({ kind: 'none' })
    expect(planSetup({ grant: { ...open, run: 'make deps' }, jobJson: { kind: 'none' }, allowHosts: [] })).toMatchObject({ kind: 'run', from: 'owner', open: true })
  })
  test('a malformed job.json is still refused', () => {
    expect(planSetup({ grant: open, jobJson: { kind: 'text', text: '{ "setup": { "run": "x", "extra": 1 } }' }, allowHosts: [] }).kind).toBe('fail')
  })
  test('the strict grant is unchanged: a host off the list fails', () => {
    const p = planSetup({ grant: { trusted: true, hosts: ['registry.example.org'] }, jobJson: { kind: 'text', text: JSON.stringify({ setup: { run: 'x', hosts: ['evil.example.com'] } }) }, allowHosts: [] })
    expect(p.kind).toBe('fail')
  })
})

describe('the setup sandbox profile', () => {
  const spec = { cwd: '/w/j', readDeny: ['/w/private'], writeDirs: ['/w/j'], env: {}, execAny: true, writeDeny: ['/w/j/.git'] }
  test('a trusted computer\'s setup: the network stays closed but for its proxy port (no loopback, Unix sockets or LAN)', () => {
    const p = seatbeltProfile({ ...spec, loopbackPort: 41235 }, { literals: [], subpaths: [] })
    expect(p).toContain('(deny network*)')
    expect(p).toContain('(allow network-outbound (remote ip "localhost:41235"))')
    expect(p.match(/\(allow network/g)).toHaveLength(1)
    expect(p).toContain('(deny file-write*)')
    expect(p).toContain('(deny file-write* (subpath "/w/j/.git"))')
    expect(p).toContain('(deny file-read* (subpath "/w/private"))')
    expect(p).toContain('(deny mach-lookup)')
  })
  test('strict: the network is closed', () => {
    expect(seatbeltProfile(spec, { literals: [], subpaths: [] })).toContain('(deny network*)')
  })
})

// ------------------------------------------------------------------ the agent on a trusted computer

describe('the agent\'s settings', () => {
  const base = { jobDir: '/w/jobs/j-x', privateDirs: ['/w/worker'] }
  test('trusted: the network goes to the worker\'s own proxy; files and denies are unchanged', () => {
    const s = jobSettings({ ...base, openProxyPort: 41234, allowHosts: ['github.com'] }) as { sandbox: { network: unknown; filesystem: unknown } }
    expect(s.sandbox.network).toEqual({ httpProxyPort: 41234 })
    expect(s.sandbox.filesystem).toEqual((jobSettings(base) as { sandbox: { filesystem: unknown } }).sandbox.filesystem)
  })
  test('strict: no network, or the named hosts only, as before', () => {
    expect(JSON.stringify(jobSettings(base))).not.toContain('network')
    expect((jobSettings({ ...base, allowHosts: ['github.com'] }) as { sandbox: { network: unknown } }).sandbox.network).toEqual({ allowedDomains: ['github.com'] })
  })
})

const PUBLIC = '203.0.113.10'
function upstream() {
  const server = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data(s, d) { if (d[0] === 22) s.end('hello') } } })
  const dial: Dial = (_address, _port) => connect({ host: '127.0.0.1', port: server.port })
  return { server, dial }
}
/** A minimal TLS ClientHello naming `host` (the proxy reads it before passing anything on). */
function clientHello(host: string): Buffer {
  const u16 = (n: number) => [(n >> 8) & 0xff, n & 0xff]
  const name = [...Buffer.from(host, 'latin1')]
  const entry = [0, ...u16(name.length), ...name]
  const sni = [0, 0, ...u16(entry.length + 2), ...u16(entry.length), ...entry]
  const body = [3, 3, ...new Array(32).fill(7), 0, ...u16(2), 0x13, 0x01, 1, 0, ...u16(sni.length), ...sni]
  const hs = [1, (body.length >> 16) & 0xff, ...u16(body.length & 0xffff), ...body]
  return Buffer.from([22, 3, 1, ...u16(hs.length), ...hs])
}
async function ask(port: number, request: string): Promise<string> {
  return await new Promise<string>((res, rej) => {
    const s = connect({ host: '127.0.0.1', port }, () => s.write(request))
    let got = ''
    const host = /^CONNECT ([^:\s]+)/.exec(request)?.[1] ?? 'x'
    let sent = false
    s.on('data', c => { got += c.toString(); if (!sent && got.startsWith('HTTP/1.1 200 Connection established\r\n\r\n')) { sent = true; s.write(clientHello(host)) } })
    s.on('end', () => res(got))
    s.on('error', rej)
  })
}

describe('the any-host proxy (a trusted computer\'s agent)', () => {
  needs('listen').test('any public host on 443, no credentials asked; never inside this computer or its network, never an address or another port', async () => {
    const up = upstream()
    const p = await startEgressProxy({ hosts: [], anyHost: true, resolve: async h => (h === 'inside.example.com' ? ['192.168.1.20'] : [PUBLIC]), dial: up.dial })
    try {
      expect(p.url).toBe(`http://127.0.0.1:${p.port}`)
      expect(await ask(p.port, 'CONNECT registry.example.org:443 HTTP/1.1\r\n\r\n')).toContain('hello')
      expect(await ask(p.port, 'CONNECT api.example.net:443 HTTP/1.1\r\n\r\n')).toContain('hello')
      expect(await ask(p.port, 'CONNECT inside.example.com:443 HTTP/1.1\r\n\r\n')).toContain('403')
      expect(await ask(p.port, 'CONNECT 10.0.0.1:443 HTTP/1.1\r\n\r\n')).toContain('403')
      expect(await ask(p.port, 'CONNECT registry.example.org:22 HTTP/1.1\r\n\r\n')).toContain('403')
      expect(p.reached).toEqual(['registry.example.org', 'api.example.net'])
    } finally { await p.close(); up.server.stop(true) }
  })
  needs('listen').test('never this computer\'s own addresses, a public IPv6 of its own included (in any spelling)', async () => {
    const up = upstream()
    const mine = '2a00:1:2:3:0:0:0:44'
    const p = await startEgressProxy({ hosts: [], anyHost: true, ownAddress: a => isOwnAddress(a, () => ({ en0: [{ address: '2a00:1:2:3::44', netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', mac: '00:00:00:00:00:00', internal: false, cidr: null, scopeid: 0 }] })),
      resolve: async h => (h === 'self.example.com' ? [PUBLIC, mine.toUpperCase()] : [PUBLIC]), dial: up.dial })
    try {
      expect(await ask(p.port, 'CONNECT self.example.com:443 HTTP/1.1\r\n\r\n')).toContain('403')
      expect(p.refused[0]).toMatchObject({ host: 'self.example.com', why: expect.stringContaining('on this computer') })
      expect(await ask(p.port, 'CONNECT registry.example.org:443 HTTP/1.1\r\n\r\n')).toContain('hello')
    } finally { await p.close(); up.server.stop(true) }
  })
  test('isOwnAddress: loopback, and each interface address however it is written', () => {
    const ifs = () => ({ en0: [{ address: '2a00:1:2:3::44', netmask: '', family: 'IPv6' as const, mac: '', internal: false, cidr: null, scopeid: 0 }, { address: '203.0.113.77', netmask: '', family: 'IPv4' as const, mac: '', internal: false, cidr: null }] })
    expect(isOwnAddress('127.0.0.1', ifs)).toBe(true)
    expect(isOwnAddress('::1', ifs)).toBe(true)
    expect(isOwnAddress('203.0.113.77', ifs)).toBe(true)
    expect(isOwnAddress('::ffff:203.0.113.77', ifs)).toBe(true)
    expect(isOwnAddress('2a00:0001:0002:0003:0000:0000:0000:0044', ifs)).toBe(true)
    expect(isOwnAddress('2a00:1:2:3::45', ifs)).toBe(false)
    expect(isOwnAddress(PUBLIC, ifs)).toBe(false)
  })
  needs('listen').test('the setup step\'s any-host proxy asks for its job\'s credentials', async () => {
    const up = upstream()
    const p = await startEgressProxy({ hosts: [], anyHost: true, auth: true, resolve: async () => [PUBLIC], dial: up.dial })
    try {
      expect(p.url).toMatch(/^http:\/\/job:[0-9a-f]+@127\.0\.0\.1:\d+$/)
      expect(await ask(p.port, 'CONNECT registry.example.org:443 HTTP/1.1\r\n\r\n')).toContain('407')
      const cred = Buffer.from(new URL(p.url).username + ':' + new URL(p.url).password).toString('base64')
      expect(await ask(p.port, `CONNECT registry.example.org:443 HTTP/1.1\r\nProxy-Authorization: Basic ${cred}\r\n\r\n`)).toContain('hello')
      expect(p.refused).toEqual([])
    } finally { await p.close(); up.server.stop(true) }
  })
  needs('listen').test('the record of refusals keeps the first 200; the count keeps them all', async () => {
    const p = await startEgressProxy({ hosts: [], anyHost: true, resolve: async () => [PUBLIC] })
    try {
      for (let i = 0; i < MAX_LOG + 25; i++) await ask(p.port, `CONNECT 10.0.0.${i % 250}:443 HTTP/1.1\r\n\r\n`)
      expect(MAX_LOG).toBe(200)
      expect(p.refused).toHaveLength(200)
      expect(p.refusedCount).toBe(225)
    } finally { await p.close() }
  })
  needs('listen').test('the strict proxy still asks for its token; the two modes do not mix', async () => {
    const p = await startEgressProxy({ hosts: ['registry.example.org'], resolve: async () => [PUBLIC] })
    try { expect(await ask(p.port, 'CONNECT registry.example.org:443 HTTP/1.1\r\n\r\n')).toContain('407') } finally { await p.close() }
    await expect(startEgressProxy({ hosts: ['registry.example.org'], anyHost: true })).rejects.toThrow()
  })
})

/** A repo job run by a stand-in Agent SDK child that copies the settings it was given. */
async function runWith(extra: Partial<WorkerJobPayload>, o: { files?: Record<string, string>; deps?: Partial<RunDeps> } = {}) {
  const gitExec: GitExec = async (cmd) => {
    const sub = cmd[1] === '-C' ? cmd[3] : cmd[1]
    if (sub === 'clone' && cmd.includes('--bare')) { const d = cmd.at(-1)!; await mkdir(d, { recursive: true }); await writeFile(join(d, 'HEAD'), 'ref: refs/heads/main\n'); return { code: 0, stdout: '', stderr: '' } }
    if (sub === 'checkout') {
      Bun.spawnSync(['git', 'init', '-q', cmd[2]!])
      for (const [f, text] of Object.entries(o.files ?? {})) { await mkdir(join(cmd[2]!, f, '..'), { recursive: true }); await writeFile(join(cmd[2]!, f), text) }
      return { code: 0, stdout: '', stderr: '' }
    }
    if (sub === 'rev-parse' && cmd.includes('--short')) return { code: 0, stdout: 'abc1234def', stderr: '' }
    if (sub === 'rev-parse' || sub === 'symbolic-ref') return { code: sub === 'rev-parse' ? 0 : 1, stdout: '', stderr: '' }
    return { code: 0, stdout: '', stderr: '' }
  }
  const events: string[] = []
  const link: JobLink = { report: async b => { for (const e of b.events) events.push((e as { text?: string }).text ?? ''); return { cancel: false } }, finish: async () => {} }
  const home = await temp('worker')
  const scratch = await temp('scratch')
  const copy = join(scratch, 'settings-seen.json')
  const promptCopy = join(scratch, 'prompt-seen.txt')
  const child = join(scratch, 'fake-sdk')
  await writeFile(child, `#!/bin/bash
while [ $# -gt 0 ]; do if [ "$1" = --settings ]; then cp "$2" ${JSON.stringify(copy)}; fi; shift; done
cat > ${JSON.stringify(promptCopy)}
echo '{"type":"result","subtype":"success","is_error":false,"result":"Done.","total_cost_usd":0.01,"usage":{"input_tokens":1,"output_tokens":1}}'
`)
  await chmod(child, 0o755)
  const d = {
    home, tailnet: {} as never, claudeBin: '/bin/true', userHome: scratch, botDirs: [], toolServer: null,
    env: { PATH: '/usr/bin:/bin', HOME: scratch }, jobSdk: [child], apiKey: async () => ({ key: 'sk-ant-fake-example-key-0001', from: 'this computer' }),
    setupBeat: () => () => {}, gitExec, log: () => {}, resolveHost: async () => [PUBLIC], ...o.deps,
  } as unknown as RunDeps
  const job: WorkerJobPayload = { id: 'j-tcomp01', prompt: 'say hi', timeoutSec: 600, jobKey: 'k', runner: 'agent-sdk', agent: 'helperbot', repo: REPO, ...extra }
  expect(await runJob(job, link, d, () => {})).toBe('ok')
  const settings = JSON.parse(await readFile(copy, 'utf8')) as { sandbox: { network?: { httpProxyPort?: number; allowedDomains?: string[] } } }
  return { events, settings, prompt: await readFile(promptCopy, 'utf8').catch(() => '') }
}

describe('the worker: agent network only when the primary said trusted', () => {
  needs('listen').test('trusted: the settings point at a live proxy port; said in the log', async () => {
    const r = await runWith({ trustedComputer: true })
    expect(typeof r.settings.sandbox.network?.httpProxyPort).toBe('number')
    expect(r.events.some(e => e.startsWith('Network: normal for this job (trusted computer)'))).toBe(true)
  })
  test('not said (an older primary, or an unmarked computer): no network, as today', async () => {
    const r = await runWith({})
    expect(r.settings.sandbox.network).toBeUndefined()
    expect(r.events.some(e => e.includes('trusted computer'))).toBe(false)
  })
  test('unmarked with --allow-host: those hosts only, as today', async () => {
    const r = await runWith({ allowHosts: ['registry.example.org'] })
    expect(r.settings.sandbox.network).toEqual({ allowedDomains: ['registry.example.org'] })
  })
})

describe('the worker: a preview server only for a repo job on a trusted Mac, never on outside input', () => {
  const files = { '.seeyourai/job.json': JSON.stringify({ preview: { run: 'node serve.js' } }) }
  /** A stand-in sidecar: records how it was asked, and is reached through the proxy by its route. */
  const stub = () => {
    const calls: Parameters<NonNullable<RunDeps['startPreview']>>[0][] = []
    let stopped = 0
    const startPreview: NonNullable<RunDeps['startPreview']> = async a => {
      calls.push(a)
      return { where: { socket: '/run/j-tcomp01.preview/s' }, route: { target: () => ({ socket: '/run/j-tcomp01.preview/s' }), check: async () => ({ ok: true as const, id: '1:2' }) }, stop: async () => { stopped++; return true } }
    }
    return { calls, startPreview, stopped: () => stopped }
  }

  test('on outside input (no trusted mark, a grant that is not open): no sidecar, and the job log says why', async () => {
    const s = stub()
    const r = await runWith({ setup: { trusted: false, hosts: [] } }, { files, deps: { startPreview: s.startPreview, platform: 'darwin' } })
    expect(s.calls.length).toBe(0)
    expect(r.events.some(e => e.startsWith('Preview not started:') && e.includes('never on outside input'))).toBe(true)
    expect(r.prompt).not.toContain('preview.invalid')
  })

  test('trusted, but the grant is not open (the repo list decided): still no sidecar', async () => {
    const s = stub()
    const r = await runWith({ trustedComputer: true, setup: { trusted: true, hosts: [] } }, { files, deps: { startPreview: s.startPreview, platform: 'darwin' } })
    expect(s.calls.length).toBe(0)
    expect(r.events.some(e => e.startsWith('Preview not started:'))).toBe(true)
  })

  test('trusted Mac, the owner\'s job: the sidecar starts in the checkout, the job is told preview.invalid and its proxy port, it stops with the job', async () => {
    const s = stub()
    const r = await runWith({ trustedComputer: true, setup: { trusted: true, open: true, hosts: [] } }, { files, deps: { startPreview: s.startPreview, platform: 'darwin' } })
    expect(s.calls.length).toBe(1)
    expect(s.calls[0]!.run).toBe('node serve.js')
    expect(s.calls[0]!).not.toHaveProperty('listen')
    // What it may not read is setup's list: the seeyourai home is on it whole.
    expect(s.calls[0]!.readDeny.length).toBeGreaterThan(0)
    const port = r.settings.sandbox.network?.httpProxyPort
    expect(typeof port).toBe('number')
    expect(r.prompt).toContain('http://preview.invalid/')
    expect(r.prompt).toContain(`--proxy-server=http://127.0.0.1:${port}`)
    expect(r.events.some(e => e.startsWith('Preview: node serve.js') && e.includes('no TCP port'))).toBe(true)
    expect(s.stopped()).toBe(1)
  })
})
