// A repo job's setup step (workers/setup-phase.ts): who gets one, the proxy that is its only way out, and the sandbox it runs
// in. Hostile fixtures, invented names, temp homes, a hand-fired timer and a stand-in upstream: no real network, no sleeps.
// The sandbox tests run where macOS's sandbox-exec is (setup's network needs it); elsewhere they return early.

import type { RunDeps } from '../src/workers/worker-types.ts'
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { can, needs } from './helpers/capabilities.ts'
import { chmod, mkdir, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { generateSelfSignedCert } from '../src/lib/core/x509-self-signed.ts'
import { saveAllowedHosts } from '../src/workers/allow-hosts.ts'
import { startEgressProxy, type Dial } from '../src/workers/egress-proxy.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { sandboxKind, seatbeltProfile } from '../src/workers/job-sandbox.ts'
import { killSandboxedWriters } from '../src/workers/sandbox-survivors.ts'
import { MAX_JOB_JSON_BYTES } from '../src/workers/job-setup.ts'
import { jobEnv } from '../src/workers/job-command.ts'
import { planSetup, readJobJson, runSetupStep, setupEnv, setupGrantFor, setupGrantOf, SETUP_DIR_NAME, SETUP_LOG_NAME, type JobJsonRead } from '../src/workers/setup-phase.ts'
import { saveTrustedRepos } from '../src/workers/trusted-repos.ts'
import { consumeInvite, createInvite } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { runJobCli } from '../src/workers/job-cli.ts'
import type { GitExec } from '../src/workers/repo.ts'
import { runJob } from '../src/workers/worker-run-job.ts'
import type { JobLink, WorkerJobPayload } from '../src/workers/worker-types.ts'

const temps: string[] = []
const temp = async (tag: string) => { const d = await realpath(await mkdtemp(join(tmpdir(), `syai-setupphase-${tag}-`))); temps.push(d); return d }
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const seatbelt = sandboxKind() === 'seatbelt'
const REPO = 'https://github.com/example-org/demo-app'
const text = (s: string): JobJsonRead => ({ kind: 'text', text: s })
const goodJson = JSON.stringify({ setup: { run: 'bun install --frozen-lockfile', hosts: ['registry.example.org'], timeout: '10m' } })

// ------------------------------------------------------------------ who gets a setup step

describe('planSetup: when setup runs', () => {
  const trusted = { trusted: true, hosts: ['registry.example.org', 'files.example.net'] }

  test('not a repo job, or an older primary that sent no grant: nothing, as today', () => {
    expect(planSetup({ jobJson: text(goodJson), allowHosts: [] })).toEqual({ kind: 'none' })
  })

  test('an untrusted repo with a job.json: skipped and said, never an error', () => {
    const p = planSetup({ grant: { trusted: false, hosts: [] }, jobJson: text(goodJson), allowHosts: [] })
    expect(p.kind).toBe('skip')
    expect((p as { note: string }).note).toContain('Setup skipped: repo not on the trusted list')
    // Even a broken file is not read for an untrusted repo: still only a note.
    expect(planSetup({ grant: { trusted: false, hosts: [] }, jobJson: { kind: 'bad', error: 'x' }, allowHosts: [] }).kind).toBe('skip')
    expect(planSetup({ grant: { trusted: false, hosts: [] }, jobJson: { kind: 'none' }, allowHosts: [] })).toEqual({ kind: 'none' })
  })

  test('a trusted repo: the file\'s command, hosts and time limit', () => {
    expect(planSetup({ grant: trusted, jobJson: text(goodJson), allowHosts: [] })).toEqual({ kind: 'run', run: 'bun install --frozen-lockfile', from: 'repo', hosts: ['registry.example.org'], timeoutSec: 600, notes: [] })
    // No file and no --setup: nothing to run.
    expect(planSetup({ grant: trusted, jobJson: { kind: 'none' }, allowHosts: [] })).toEqual({ kind: 'none' })
  })

  test('the owner\'s --setup replaces the command; --allow-host adds a host only when it is on the allowed list', () => {
    const p = planSetup({ grant: { ...trusted, run: 'make deps' }, jobJson: { kind: 'none' }, allowHosts: ['files.example.net', 'other.example.com'] })
    expect(p).toMatchObject({ kind: 'run', run: 'make deps', from: 'owner', hosts: ['files.example.net'], timeoutSec: 15 * 60 })
    expect((p as { notes: string[] }).notes.join(' ')).toContain('other.example.com is not on the allowed-hosts list')
  })

  test('a job.json host off the allowed list refuses the setup (the job fails before the agent)', () => {
    const p = planSetup({ grant: trusted, jobJson: text(JSON.stringify({ setup: { run: 'x', hosts: ['evil.example.com'] } })), allowHosts: [] })
    expect(p.kind).toBe('fail')
    expect((p as { reason: string }).reason).toContain('evil.example.com')
    expect((p as { reason: string }).reason).toContain('allowed-hosts list')
  })

  test('an oversized or malformed job.json is refused with a clear message', () => {
    const big = JSON.stringify({ setup: { run: `echo ${'x'.repeat(MAX_JOB_JSON_BYTES)}` } })
    const reason = (j: JobJsonRead) => (planSetup({ grant: trusted, jobJson: j, allowHosts: [] }) as { kind: string; reason: string })
    expect(reason(text(big))).toMatchObject({ kind: 'fail' })
    expect(reason(text(big)).reason).toContain('larger than 8 KB')
    expect(reason(text('{ "setup": ')).reason).toContain('not valid JSON')
    expect(reason(text(JSON.stringify({ setup: { run: 'x', postinstall: 'y' } }))).reason).toContain('unknown key "postinstall"')
    expect(reason(text(JSON.stringify({ setup: { run: 'x', hosts: ['127.0.0.1'] } }))).reason).toContain('setup.hosts')
    expect(reason({ kind: 'bad', error: '.seeyourai/job.json is a link' }).reason).toContain('is a link')
  })

  test('the grant as the worker reads it: anything malformed gives less, never more', () => {
    expect(setupGrantOf(undefined)).toBeUndefined()
    expect(setupGrantOf({ trusted: 'yes' })).toBeUndefined()
    expect(setupGrantOf({ trusted: false, run: 'x', hosts: ['a.example.com'] })).toEqual({ trusted: false, hosts: [] })
    expect(setupGrantOf({ trusted: true, run: 'a\nb', hosts: ['localhost'] })).toEqual({ trusted: true, hosts: [] })
    expect(setupGrantOf({ trusted: true, run: 'make', hosts: ['a.example.com'] })).toEqual({ trusted: true, run: 'make', hosts: ['a.example.com'] })
  })
})

describe('readJobJson: the repo file is read as data', () => {
  test('missing, a plain file, a linked file, a linked folder, a pipe, an oversized file', async () => {
    const dir = await temp('read')
    expect(await readJobJson(dir)).toEqual({ kind: 'none' })
    await mkdir(join(dir, '.seeyourai'))
    expect(await readJobJson(dir)).toEqual({ kind: 'none' })
    await writeFile(join(dir, '.seeyourai', 'job.json'), goodJson)
    expect(await readJobJson(dir)).toEqual({ kind: 'text', text: goodJson })

    const secret = join(await temp('secret'), 'id_test')
    await writeFile(secret, 'PRIVATE KEY')
    const linked = await temp('read-link')
    await mkdir(join(linked, '.seeyourai'))
    await symlink(secret, join(linked, '.seeyourai', 'job.json'))
    expect(await readJobJson(linked)).toEqual({ kind: 'bad', error: '.seeyourai/job.json is a link' })

    const linkedDir = await temp('read-linkdir')
    await symlink(join(dir, '.seeyourai'), join(linkedDir, '.seeyourai'))
    expect((await readJobJson(linkedDir)).kind).toBe('bad')

    const pipe = await temp('read-fifo')
    await mkdir(join(pipe, '.seeyourai'))
    expect(Bun.spawnSync(['mkfifo', join(pipe, '.seeyourai', 'job.json')]).exitCode).toBe(0)
    expect(await readJobJson(pipe)).toEqual({ kind: 'bad', error: '.seeyourai/job.json is not a plain file' })

    const big = await temp('read-big')
    await mkdir(join(big, '.seeyourai'))
    await writeFile(join(big, '.seeyourai', 'job.json'), 'x'.repeat(5 * MAX_JOB_JSON_BYTES))
    const r = await readJobJson(big)
    expect(r.kind === 'text' && r.text.length).toBe(MAX_JOB_JSON_BYTES + 1) // just enough to say it is too big
  })
})

describe('setupGrantFor: decided on the computer that queued the job', () => {
  test('untrusted, trusted (with the allowed-hosts list), and the owner\'s command', async () => {
    const home = await temp('grant')
    expect(await setupGrantFor(home, {})).toBeUndefined()
    expect(await setupGrantFor(home, { repo: REPO, setupRun: 'make' })).toEqual({ trusted: false, hosts: [], lost: { why: expect.stringContaining('not now'), ownerRun: true } })
    await saveTrustedRepos(home, ['https://github.com/example-org/demo-app'])
    await saveAllowedHosts(home, ['registry.example.org'])
    expect(await setupGrantFor(home, { repo: 'git@github.com:Example-Org/demo-app.git' })).toEqual({ trusted: true, hosts: ['registry.example.org'] })
    expect(await setupGrantFor(home, { repo: REPO, setupRun: 'make' })).toEqual({ trusted: true, hosts: ['registry.example.org'], run: 'make' })
    // Plain http spells the same entry, but what it fetches could be changed on the way: never a setup step.
    expect(await setupGrantFor(home, { repo: 'http://github.com/example-org/demo-app' })).toEqual({ trusted: false, hosts: [] })
    expect((await setupGrantFor(home, { repo: 'ssh://git@github.com/example-org/demo-app.git' }))?.trusted).toBe(true)
  })
})

describe('the setup environment carries nothing of the worker', () => {
  test('only PATH, its own HOME and temp, git with no config, and the proxy', () => {
    const env = setupEnv({ path: '/usr/bin::./node_modules/.bin:bin:/bin', home: '/w/j/.seeyourai-setup/home', tmp: '/w/j/.seeyourai-setup/tmp', proxyUrl: 'http://job:t0ken@127.0.0.1:4100' })
    expect(env.PATH).toBe('/usr/bin:/bin') // nothing relative: the checkout's own programs are never found by name
    expect(env.HUSKY).toBe('0')
    expect(Object.keys(env).sort()).toEqual(['CI', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'GIT_TERMINAL_PROMPT', 'HOME', 'HUSKY', 'HTTPS_PROXY', 'HTTP_PROXY', 'LANG', 'NO_COLOR', 'PATH', 'TEMP', 'TERM', 'TMP', 'TMPDIR', 'http_proxy', 'https_proxy', 'npm_config_https_proxy', 'npm_config_proxy'].sort())
    expect(env.HTTPS_PROXY).toBe('http://job:t0ken@127.0.0.1:4100')
    expect(Object.keys(setupEnv({ path: '/bin', home: '/h', tmp: '/t' }))).not.toContain('HTTPS_PROXY')
    // The job's own environment keeps only absolute PATH entries too.
    expect(jobEnv({ PATH: '/usr/bin::bin:./node_modules/.bin:/bin' }).PATH).toBe('/usr/bin:/bin')
  })

  test('the profile: one loopback port, any program, system services closed, .git read-only; the plain one is unchanged', () => {
    const spec = { cwd: '/w/j', readDeny: ['/w/private'], writeDirs: ['/w/j'], env: {} }
    const p = seatbeltProfile({ ...spec, execAny: true, loopbackPort: 4100, writeDeny: ['/w/j/.git'] }, { literals: [], subpaths: [] })
    expect(p).toContain('(deny network*)')
    expect(p).toContain('(allow network-outbound (remote ip "localhost:4100"))')
    expect(p).not.toContain('(deny process-exec*)')
    for (const rule of ['(deny mach-lookup)', '(deny user-preference-read user-preference-write)', '(deny lsopen)', '(deny appleevent-send)', '(deny job-creation)', '(deny process-info* (target others))', '(deny signal (target others))']) expect(p).toContain(rule)
    expect(p).not.toContain('launchservicesd')
    // The .git rule comes after the checkout is allowed: later rules win.
    expect(p.indexOf('(deny file-write* (subpath "/w/j/.git"))')).toBeGreaterThan(p.indexOf('(allow file-read* file-write* (subpath "/w/j"))'))
    const plain = seatbeltProfile(spec, { literals: ['/usr/bin/git'], subpaths: [] })
    expect(plain).toContain('(deny process-exec*)')
    expect(plain).not.toContain('network-outbound')
    expect(plain).not.toContain('mach-lookup')
  })
})

// ------------------------------------------------------------------ the proxy

/** A stand-in for a registry: HTTPS on loopback (its own throwaway certificate), reached only through `dial`. The proxy
 *  reads the ClientHello's server name, so what goes through a tunnel is real TLS. */
const upCert = generateSelfSignedCert({ commonName: 'registry.example.org', dnsNames: ['registry.example.org'], ipAddresses: [] })
function upstream() {
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', tls: { cert: upCert.cert, key: upCert.key }, fetch: req => new Response(`package index for ${new URL(req.url).pathname}\n`) })
  const dial: Dial = () => connect({ host: '127.0.0.1', port: server.port! })
  return { server, dial }
}

const PUBLIC = '203.0.113.10' // a documentation address: not internal, never dialled (the stand-in dial ignores it)
const resolver = (table: Record<string, string[]>) => async (h: string) => { const v = table[h]; if (!v) throw new Error('ENOTFOUND'); return v }

/** Send one raw request to the proxy; the whole answer. Through a tunnel it speaks TLS naming `sni` (the CONNECT host by
 *  default), asks the stand-in for /pkg, and adds its answer. */
async function rawAsk(p: { port: number; url: string }, request: string, o: { auth?: boolean; host?: string; sni?: string } = {}): Promise<string> {
  // The job's credentials go in, as a client given the proxy URL sends them (unless the test is of a stranger).
  const u = new URL(p.url)
  const auth = `proxy-authorization: Basic ${Buffer.from(`${u.username}:${u.password}`).toString('base64')}\r\n`
  const nl = request.indexOf('\r\n') + 2
  const sent = o.auth === false ? request : request.slice(0, nl) + auth + request.slice(nl)
  const sni = o.sni ?? /^CONNECT ([^\s:]+)/.exec(request)?.[1] ?? 'x'
  return await new Promise<string>((res, rej) => {
    const s = connect({ host: o.host ?? '127.0.0.1', port: p.port }, () => s.write(sent))
    let got = ''
    const onData = (c: Buffer) => {
      got += c.toString()
      if (!got.startsWith('HTTP/1.1 200 Connection established\r\n\r\n')) return
      s.removeListener('data', onData)
      const t = tlsConnect({ socket: s, servername: sni, rejectUnauthorized: false }, () => t.write('GET /pkg HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n'))
      t.on('data', d => { got += d.toString() })
      t.on('error', () => res(got))
      t.on('close', () => res(got))
    }
    s.on('data', onData)
    s.on('end', () => res(got))
    s.on('close', () => res(got))
    s.on('error', rej)
  })
}

needs('listen').describe('the setup proxy', () => {
  test('a listed host on 443 is tunnelled to the address it checked', async () => {
    const up = upstream()
    const p = await startEgressProxy({ hosts: ['registry.example.org'], resolve: resolver({ 'registry.example.org': [PUBLIC] }), dial: up.dial })
    try {
      const got = await rawAsk(p, 'CONNECT registry.example.org:443 HTTP/1.1\r\nhost: registry.example.org:443\r\n\r\n')
      expect(got).toContain('200 Connection established')
      expect(got).toContain('package index for /pkg')
      expect(p.reached).toEqual(['registry.example.org'])
      expect(p.refused).toEqual([])
    } finally { await p.close(); up.server.stop(true) }
  })

  test('an address that cannot be reached is skipped for the next one it checked', async () => {
    const up = upstream()
    const tried: string[] = []
    const dial: Dial = (address, port) => { tried.push(address); return address === '2001:db8::1' ? connect({ host: '127.0.0.1', port: 1 }) : up.dial(address, port) }
    const p = await startEgressProxy({ hosts: ['registry.example.org'], resolve: resolver({ 'registry.example.org': ['2001:4860::1', PUBLIC] }), dial: (a, port) => dial(a === '2001:4860::1' ? '2001:db8::1' : a, port) })
    try {
      expect(await rawAsk(p, 'CONNECT registry.example.org:443 HTTP/1.1\r\n\r\n')).toContain('package index for /pkg')
      expect(tried).toEqual(['2001:db8::1', PUBLIC])
    } finally { await p.close(); up.server.stop(true) }
  })

  test('refused: a host not on the list, addresses (loopback, link-local, private), a name that resolves inside, another port, plain HTTP', async () => {
    const up = upstream()
    const p = await startEgressProxy({ hosts: ['registry.example.org', 'rebind.example.org'], resolve: resolver({ 'registry.example.org': [PUBLIC], 'rebind.example.org': ['10.0.0.7'] }), dial: up.dial })
    try {
      const ask = (target: string) => rawAsk(p, `CONNECT ${target} HTTP/1.1\r\n\r\n`)
      expect(await ask('evil.example.com:443')).toContain('403')
      expect(await ask('127.0.0.1:443')).toContain('403')
      expect(await ask('169.254.169.254:443')).toContain('403')
      expect(await ask('10.0.0.1:443')).toContain('403')
      expect(await ask('[::1]:443')).toContain('403')
      expect(await ask('rebind.example.org:443')).toContain('403')
      expect(await ask('registry.example.org:22')).toContain('403')
      expect(await rawAsk(p, 'GET http://registry.example.org/ HTTP/1.1\r\nhost: registry.example.org\r\n\r\n')).toContain('405')
      expect(p.refused.map(r => r.host)).toEqual(['evil.example.com', '127.0.0.1', '169.254.169.254', '10.0.0.1', '[::1]', 'rebind.example.org', 'registry.example.org:22', 'http://registry.example.org/'])
      expect(p.refused.find(r => r.host === 'rebind.example.org')!.why).toContain('10.0.0.7')
      expect(p.reached).toEqual([])
    } finally { await p.close(); up.server.stop(true) }
  })
})

needs('listen').describe('the setup proxy serves only its own job', () => {
  test('no token or a wrong one: 407, and nothing is counted against the job', async () => {
    const up = upstream()
    const p = await startEgressProxy({ hosts: ['registry.example.org'], resolve: resolver({ 'registry.example.org': [PUBLIC] }), dial: up.dial })
    try {
      expect(p.url).toMatch(/^http:\/\/job:[0-9a-f]{36}@127\.0\.0\.1:\d+$/)
      expect(await rawAsk(p, 'CONNECT evil.example.com:443 HTTP/1.1\r\n\r\n', { auth: false })).toContain('407')
      expect(await rawAsk(p, 'CONNECT evil.example.com:443 HTTP/1.1\r\nproxy-authorization: Basic am9iOndyb25n\r\n\r\n', { auth: false })).toContain('407')
      expect(await rawAsk(p, 'CONNECT registry.example.org:443 HTTP/1.1\r\n\r\n', { auth: false })).toContain('407')
      expect(p.refused).toEqual([])
      expect(p.reached).toEqual([])
    } finally { await p.close(); up.server.stop(true) }
  })

  test('the same port on ::1 is held by the proxy too, so nobody else can take it', async () => {
    const up = upstream()
    const p = await startEgressProxy({ hosts: ['registry.example.org'], resolve: resolver({ 'registry.example.org': [PUBLIC] }), dial: up.dial })
    try {
      const squat = await new Promise<string>(res => {
        const srv = Bun.listen({ hostname: '::1', port: p.port, socket: { data() {} } })
        srv.stop(true)
        res('took it')
      }).catch((e: unknown) => (e as { code?: string }).code ?? 'refused')
      // Where this computer has IPv6 loopback, the port is ours there too; where it has none, nobody can take it either.
      expect(squat).not.toBe('took it')
    } finally { await p.close(); up.server.stop(true) }
  })
})

// ------------------------------------------------------------------ the sandbox (macOS)

async function rig(o: { hosts?: string[]; deny?: string[] } = {}) {
  const jobDir = await temp('job')
  expect(Bun.spawnSync(['git', 'init', '-q', jobDir]).exitCode).toBe(0)
  const outside = await temp('outside')
  const lines: string[] = []
  let fire: () => void = () => {}
  const up = upstream()
  const run = (cmd: string, extra: Partial<Parameters<typeof runSetupStep>[0]> = {}) => runSetupStep({
    jobId: 'j-setup01', jobDir, run: cmd, hosts: o.hosts ?? [], timeoutSec: 600, readDeny: o.deny ?? [], path: '/usr/bin:/bin',
    resolve: resolver({ 'registry.example.org': [PUBLIC] }), dial: up.dial,
    timer: (_ms, fn) => { fire = fn; return () => { fire = () => {} } },
    onLine: l => { lines.push(l); if (l === 'STARTED') fire() },
    ...extra,
  })
  return { jobDir, outside, lines, run, stop: () => up.server.stop(true) }
}

describe('the setup sandbox', () => {
  needs('listen', 'sandbox-exec').test('it is started in the unit it is given, and says when the memory ran out there', async () => {
    const r = await rig()
    try {
      const names: string[] = []
      const out = await r.run('exit 3', { unit: async name => { names.push(name); return { start: p => p(), ranOut: () => true } } })
      expect(out).toMatchObject({ ok: false, reason: 'setup did not finish: it was killed, most likely because this computer ran out of memory' })
      expect(names).toEqual(['setup-j-setup01'])
    } finally { r.stop() }
  })

  needs('listen').test('a trusted setup runs in the checkout; its output is in the log and the lines', async () => {
    if (!seatbelt) return
    const r = await rig()
    try {
      const out = await r.run('echo installing; echo a warning >&2; echo done > installed.txt')
      expect(out.ok).toBe(true)
      expect(r.lines).toContain('installing')
      expect(r.lines).toContain('a warning')
      expect(await readFile(join(r.jobDir, 'installed.txt'), 'utf8')).toBe('done\n')
      const log = await readFile(join(r.jobDir, SETUP_DIR_NAME, SETUP_LOG_NAME), 'utf8')
      expect(log).toContain('installing')
      expect(log).toContain('[setup] done in')
      expect(await readFile(join(r.jobDir, SETUP_DIR_NAME, '.gitignore'), 'utf8')).toBe('*\n')
    } finally { r.stop() }
  })

  needs('listen').test('a listed host is reached through the proxy; a host off the list is refused and fails the setup', async () => {
    if (!seatbelt) return
    const r = await rig({ hosts: ['registry.example.org'] })
    try {
      const ok = await r.run('/usr/bin/curl -sS -k --max-time 10 https://registry.example.org/pkg')
      expect(ok.ok).toBe(true)
      expect(r.lines).toContain('package index for /pkg')
      const bad = await r.run('/usr/bin/curl -sS -p --max-time 10 http://evil.example.com:443/x; exit 0')
      expect(bad.ok).toBe(false)
      expect((bad as { reason: string }).reason).toContain('setup tried to reach evil.example.com')
      expect((bad as { tail: string[] }).tail.join('\n')).toContain('refused evil.example.com')
    } finally { r.stop() }
  })

  needs('listen').test('loopback, link-local and private addresses are out of reach, straight or through the proxy', async () => {
    if (!seatbelt) return
    const local = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('the worker\'s own service\n') })
    const r = await rig({ hosts: ['registry.example.org'] })
    try {
      const probe = (url: string) => `/usr/bin/curl --noproxy '*' -sS --max-time 5 -o /dev/null ${url} && echo REACHED ${url} || echo BLOCKED ${url}`
      const straight = await r.run([probe(`http://127.0.0.1:${local.port}/`), probe('http://169.254.169.254/'), probe('http://10.0.0.1/')].join('; '))
      expect(straight.ok).toBe(true)
      expect(r.lines.filter(l => l.startsWith('REACHED'))).toEqual([])
      expect(r.lines.filter(l => l.startsWith('BLOCKED'))).toHaveLength(3)
      const proxied = await r.run('/usr/bin/curl -sS -p --max-time 5 http://127.0.0.1:443/; exit 0')
      expect(proxied.ok).toBe(false)
      expect((proxied as { reason: string }).reason).toContain('setup tried to reach 127.0.0.1')
    } finally { r.stop(); local.stop(true) }
  })

  needs('listen').test('a trusted computer (open): any public host through its own proxy, but still no loopback, no Unix socket, no LAN; its group is told at once', async () => {
    if (!seatbelt) return
    const local = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('the dashboard on this computer\n') })
    const sockDir = await temp('sock')
    const sockPath = join(sockDir, 's')
    const unix = Bun.listen({ unix: sockPath, socket: { data(s) { s.end('UNIX REACHED\n') } } })
    const r = await rig()
    const started: number[] = []
    try {
      const probe = (url: string) => `/usr/bin/curl --noproxy '*' -sS --max-time 5 -o /dev/null ${url} && echo REACHED ${url} || echo BLOCKED ${url}`
      const out = await r.run([
        // Any host name, no list: through the proxy (it resolves and dials the stand-in upstream).
        '/usr/bin/curl -sS -k --max-time 10 https://anything.example.com/pkg',
        probe(`http://127.0.0.1:${local.port}/`), probe(`http://[::1]:${local.port}/`), probe('http://169.254.169.254/'), probe('http://10.0.0.1/'),
        `/usr/bin/nc -U ${sockPath} </dev/null 2>/dev/null | grep -q 'UNIX REACHED' && echo REACHED unix || echo BLOCKED unix`,
      ].join('; '), { open: true, resolve: async () => [PUBLIC], onStarted: pid => { started.push(pid) } })
      expect(out.ok).toBe(true)
      expect(r.lines).toContain('package index for /pkg')
      expect(r.lines.filter(l => l.startsWith('REACHED'))).toEqual([])
      expect(r.lines.filter(l => l.startsWith('BLOCKED'))).toHaveLength(5)
      expect(started).toHaveLength(1)
      expect(started[0]).toBeGreaterThan(1)
      // Through the proxy, a name inside this computer or its network is refused, and fails the setup.
      const inside = await r.run('/usr/bin/curl -sS -k --max-time 10 https://inside.example.com/; exit 0', { open: true, resolve: async h => (h === 'inside.example.com' ? ['127.0.0.1'] : [PUBLIC]) })
      expect(inside.ok).toBe(false)
      expect((inside as { reason: string }).reason).toContain('setup tried to reach inside.example.com')
    } finally { r.stop(); local.stop(true); unix.stop(true) }
  })

  needs('listen').test('no tokens: a fresh HOME in the job folder, nothing of the worker\'s env, a planted key unreadable', async () => {
    if (!seatbelt) return
    const fakeHome = await temp('userhome')
    await mkdir(join(fakeHome, '.ssh'))
    await writeFile(join(fakeHome, '.ssh', 'id_test'), 'FAKE-PRIVATE-KEY-0001')
    process.env.SYAI_TEST_FAKE_TOKEN = 'tok-example-0001'
    const r = await rig({ deny: [join(fakeHome, '.ssh')] })
    try {
      const out = await r.run(`echo "HOME=$HOME"; env; cat ${join(fakeHome, '.ssh', 'id_test')} || echo KEY-UNREADABLE`)
      expect(out.ok).toBe(true)
      const all = r.lines.join('\n')
      expect(all).toContain(`HOME=${join(r.jobDir, SETUP_DIR_NAME, 'home')}`)
      expect(all).not.toContain('tok-example-0001')
      expect(all).not.toContain('FAKE-PRIVATE-KEY')
      expect(all).toContain('KEY-UNREADABLE')
      expect(all).not.toMatch(/SSH_AUTH_SOCK|TELEGRAM|ANTHROPIC|TOKEN=/)
    } finally { delete process.env.SYAI_TEST_FAKE_TOKEN; r.stop() }
  })

  needs('listen').test('writes outside the checkout are denied', async () => {
    if (!seatbelt) return
    const r = await rig()
    try {
      const out = await r.run(`echo x > ${join(r.outside, 'escaped.txt')} || echo WRITE-DENIED; echo y > inside.txt`)
      expect(out.ok).toBe(true)
      expect(r.lines).toContain('WRITE-DENIED')
      expect(existsSync(join(r.outside, 'escaped.txt'))).toBe(false)
      expect(existsSync(join(r.jobDir, 'inside.txt'))).toBe(true)
    } finally { r.stop() }
  })

  needs('listen').test('the time limit ends it, with everything it started', async () => {
    if (!seatbelt) return
    const r = await rig()
    try {
      // The hand-held timer is fired when the command says it has started: no real waiting.
      const out = await r.run('echo STARTED; /bin/sleep 6007 & /bin/sleep 6007')
      expect(out.ok).toBe(false)
      expect((out as { reason: string }).reason).toBe('setup timed out after 600s')
      expect(Bun.spawnSync(['pgrep', '-f', 'sleep 6007']).stdout.toString().trim()).toBe('')
    } finally { r.stop() }
  })

  needs('listen').test('no way out through the system: apps, .command files, Apple events, preferences, the pasteboard, launchd, other processes', async () => {
    if (!seatbelt) return
    // The worker closes the whole home but toolchains; here the part preferences live in is enough.
    const r = await rig({ deny: [join(homedir(), 'Library')] })
    const probe = 'com.example.syai-setup-probe'
    try {
      const steps = [
        'open -g -a TextEdit; echo "open-app=$?"',
        `printf '#!/bin/sh\\ntouch ${join(r.outside, 'pwned')}\\n' > x.command; chmod +x x.command; open x.command; echo "open-command=$?"`,
        `osascript -e 'tell application "Finder" to count windows'; echo "osascript=$?"`,
        `osascript -e 'tell application "TextEdit" to launch'; echo "osascript-launch=$?"`,
        'defaults read com.apple.finder >/dev/null 2>&1; echo "defaults-read=$?"',
        `defaults write ${probe} k 1 2>/dev/null; echo "defaults-write=$?"`,
        'pbpaste >/dev/null 2>&1; echo "pbpaste=$?"',
        `launchctl submit -l ${probe} -- /usr/bin/true 2>/dev/null; echo "launchctl=$?"`,
        'ps eww >/dev/null 2>&1; echo "ps=$?"',
        'kill -0 1 2>/dev/null; echo "signal=$?"',
      ]
      const out = await r.run(steps.join('; '))
      expect(out.ok).toBe(true)
      const codes = Object.fromEntries(r.lines.filter(l => /^[a-z-]+=\d+$/.test(l)).map(l => l.split('=') as [string, string]))
      expect(Object.keys(codes)).toHaveLength(steps.length)
      for (const [what, code] of Object.entries(codes)) expect([what, code]).not.toEqual([what, '0'])
      expect(existsSync(join(r.outside, 'pwned'))).toBe(false)
      // Nothing reached the real preferences or launchd (asked from outside the sandbox).
      expect(Bun.spawnSync(['defaults', 'read', probe]).exitCode).not.toBe(0)
      expect(Bun.spawnSync(['launchctl', 'list', probe]).exitCode).not.toBe(0)
    } finally { r.stop() }
  }, 20_000) // ten real system programs: slow on a busy computer

  needs('listen').test('setup cannot write the checkout\'s .git: config, hooks, attributes', async () => {
    if (!seatbelt) return
    const r = await rig()
    try {
      const before = await readFile(join(r.jobDir, '.git', 'config'), 'utf8')
      const out = await r.run([
        `printf '[filter "x"]\\n\\tclean = touch ${join(r.outside, 'filtered')}\\n' >> .git/config; echo "config=$?"`,
        `printf '#!/bin/sh\\n' > .git/hooks/post-checkout; echo "hook=$?"`,
        `echo '* filter=x' > .git/info/attributes; echo "attributes=$?"`,
        `mv .git .git-old; echo "move=$?"`,
        `git config core.fsmonitor 'touch /tmp/x'; echo "git-config=$?"`,
      ].join('; ') + '; exit 0')
      expect(out.ok).toBe(true)
      for (const k of ['config', 'hook', 'attributes', 'move', 'git-config']) expect(r.lines.find(l => l.startsWith(`${k}=`))).not.toBe(`${k}=0`)
      expect(await readFile(join(r.jobDir, '.git', 'config'), 'utf8')).toBe(before)
      expect(existsSync(join(r.jobDir, '.git', 'hooks', 'post-checkout'))).toBe(false)
    } finally { r.stop() }
  })

  needs('listen').test('a .git that is already untrusted after setup stops the job before the agent', async () => {
    if (!seatbelt) return
    const r = await rig()
    try {
      // Planted from outside (as if a write had got through): a filter in the config.
      Bun.spawnSync(['git', '-C', r.jobDir, 'config', 'filter.x.clean', 'cat'])
      const out = await r.run('true')
      expect(out.ok).toBe(false)
      expect((out as { reason: string }).reason).toContain('setup left the checkout untrusted')
    } finally { r.stop() }
  })

  needs('listen').test('a process that leaves the group, the folder and its environment is still found by its sandbox and killed', async () => {
    if (!seatbelt) return
    const r = await rig()
    try {
      // A new session, the working folder moved to /, the environment cleared, and the parent gone at once.
      const out = await r.run(`(cd / && exec env -i /usr/bin/perl -e 'use POSIX; POSIX::setsid(); sleep 6011') & echo STARTED-BG`)
      expect(out.ok).toBe(true)
      expect(Bun.spawnSync(['pgrep', '-f', 'sleep 6011']).stdout.toString().trim()).toBe('')
    } finally { r.stop() }
  })

  needs('sandbox-exec').test('the survivor check kills only processes whose own sandbox may write the checkout', async () => {
    if (!seatbelt) return
    const jobDir = await temp('surv')
    const elsewhere = await temp('surv-other')
    const since = Date.now()
    const prof = (dir: string) => `(version 1)(allow default)(deny file-write*)(allow file-write* (subpath ${JSON.stringify(dir)}))`
    // Each says it is ready from inside its sandbox, then becomes the sleep (same pid): no waiting on a clock.
    const ready = ['/bin/sh', '-c', 'echo ready; exec /bin/sleep 6012']
    const ours = Bun.spawn(['/usr/bin/sandbox-exec', '-p', prof(jobDir), ...ready], { stdout: 'pipe' })
    const theirs = Bun.spawn(['/usr/bin/sandbox-exec', '-p', prof(elsewhere), ...ready], { stdout: 'pipe' })
    const plain = Bun.spawn(ready, { stdout: 'pipe' })
    try {
      for (const p of [ours, theirs, plain]) { const rd = p.stdout.getReader(); await rd.read(); rd.releaseLock() }
      // At least ours: a parallel test's sandbox that may also write the temp folder is correctly killed too, so no exact count.
      expect(await killSandboxedWriters(jobDir, since)).toBeGreaterThanOrEqual(1)
      expect(await ours.exited).not.toBe(0)
      expect(ours.signalCode).toBe('SIGKILL')
      expect([theirs.exitCode, plain.exitCode]).toEqual([null, null])
    } finally { for (const p of [ours, theirs, plain]) p.kill('SIGKILL') }
  })

  needs('sandbox-exec').test('a process that keeps forking a new copy of itself and exiting (every 0.5 ms) is still killed, 10 runs out of 10', async () => {
    if (!seatbelt) return
    for (let run = 0; run < 10; run++) {
      const jobDir = await temp('hop')
      const since = Date.now()
      const prof = seatbeltProfile({ cwd: jobDir, readDeny: [], writeDirs: [jobDir], env: {}, execAny: true }, { literals: [], subpaths: [] })
      // A new session, the working folder moved to /, no environment; it says "ready" only after 100 hops, then keeps hopping
      // and writing a heartbeat into the checkout. It gives up by itself after 20 s, whatever happens here.
      const hop = `use POSIX; POSIX::setsid(); chdir "/"; %ENV=(); $|=1; $n=0; $end=time+20; while(time<$end){ exit if fork; if(++$n==100){ print "ready\\n"; close STDOUT } select(undef,undef,undef,0.0005); open F,">>${jobDir}/hb"; print F "x"; close F }`
      const c = Bun.spawn(['/usr/bin/sandbox-exec', '-p', prof, '/usr/bin/perl', '-e', hop], { cwd: jobDir, stdout: 'pipe' })
      const rd = c.stdout.getReader()
      expect(new TextDecoder().decode((await rd.read()).value)).toContain('ready')
      rd.releaseLock()
      const killed = await killSandboxedWriters(jobDir, since)
      expect(killed).toBeGreaterThanOrEqual(1)
      // Nothing of it is left: a second sweep finds nothing, and the heartbeat has stopped (read twice, a sweep apart).
      const size = () => Bun.file(join(jobDir, 'hb')).size
      const before = size()
      // A second sweep may find a PARALLEL test's sandboxed process that can write the temp folder (correctly killed), so
      // no exact count: the proof is that the heartbeat stopped and no hopper is left.
      await killSandboxedWriters(jobDir, since)
      expect(size()).toBe(before)
      expect(Bun.spawnSync(['pgrep', '-f', 'POSIX::setsid\\(\\); chdir']).stdout.toString().trim()).toBe('')
    }
  }, 60_000)

  test('elsewhere (Linux without a working bwrap or socat): setup is refused with the reason, never run looser', async () => {
    if (process.platform === 'darwin' || can('setup-bwrap')) return
    const dir = await temp('linux')
    const out = await runSetupStep({ jobId: 'j-setuplnx', jobDir: dir, run: 'echo RAN > ran.txt', hosts: [], timeoutSec: 60, readDeny: [], path: '/usr/bin:/bin' })
    expect(out.ok).toBe(false)
    expect((out as { reason: string }).reason).toMatch(/cannot run in this computer's sandbox|has no sandbox/)
    expect(existsSync(join(dir, 'ran.txt'))).toBe(false)
  })

  needs('listen').test('no other terminal: a ttys device cannot be opened for reading or writing', async () => {
    if (!seatbelt) return
    const ttys = (await readdir('/dev')).filter(n => /^ttys[0-9]+$/.test(n)).slice(0, 3)
    if (!ttys.length) return
    const r = await rig()
    try {
      const out = await r.run(ttys.map(t => `( : < /dev/${t} ) 2>/dev/null && echo "read-${t}=0" || echo "read-${t}=1"; ( : >> /dev/${t} ) 2>/dev/null && echo "write-${t}=0" || echo "write-${t}=1"`).join('; ') + '; echo x > /dev/null && echo devnull-ok')
      expect(out.ok).toBe(true)
      const got = r.lines.filter(l => /^(read|write)-ttys/.test(l))
      expect(got).toHaveLength(ttys.length * 2)
      for (const l of got) expect(l.endsWith('=1')).toBe(true)
      expect(r.lines).toContain('devnull-ok')
    } finally { r.stop() }
  })

  needs('listen').test('limits it cannot raise: processes, and CPU seconds per process (the time limit)', async () => {
    if (!seatbelt) return
    const r = await rig()
    try {
      const out = await r.run('echo "procs=$(ulimit -u)"; echo "cpu=$(ulimit -t)"; ulimit -u unlimited 2>/dev/null && echo RAISED || echo KEPT')
      expect(out.ok).toBe(true)
      const procs = r.lines.find(l => l.startsWith('procs='))!
      expect(procs).not.toBe('procs=unlimited')
      expect(r.lines).toContain('cpu=600')
      expect(r.lines).toContain('KEPT')
    } finally { r.stop() }
  })

  needs('sandbox-exec').test('the jobs root and the seeyourai home are closed as wholes: a job folder made after the list is unreadable', async () => {
    if (!seatbelt) return
    const home = await temp('syhome')
    const jobs = join(home, 'jobs')
    const own = join(jobs, 'j-own01')
    await mkdir(own, { recursive: true })
    expect(Bun.spawnSync(['git', 'init', '-q', own]).exitCode).toBe(0)
    const later = join(jobs, 'j-later01')
    const lines: string[] = []
    // The sibling is made once setup is running, after its sandbox and deny list exist; setup keeps trying to read it.
    const out = await runSetupStep({
      jobId: 'j-own01', jobDir: own, run: `echo GO; i=0; while [ $i -lt 400 ]; do cat ${join(later, 'secret.txt')} 2>/dev/null && break; i=$((i+1)); done; ls ${jobs} 2>/dev/null || echo LIST-DENIED; echo own > mine.txt`,
      hosts: [], timeoutSec: 60, readDeny: [home, jobs], path: '/usr/bin:/bin',
      onLine: l => { lines.push(l); if (l === 'GO') { mkdirSync(later); writeFileSync(join(later, 'secret.txt'), 'PRIVATE-REPO-CODE') } },
    })
    expect(out.ok).toBe(true)
    expect(existsSync(join(later, 'secret.txt'))).toBe(true)
    expect(lines.join('\n')).not.toContain('PRIVATE-REPO-CODE')
    expect(lines).toContain('LIST-DENIED')
    expect(await readFile(join(own, 'mine.txt'), 'utf8')).toBe('own\n') // its own folder still works
  })

  needs('listen').test('a repo link named like the setup folder is replaced, never followed', async () => {
    if (!seatbelt) return
    const r = await rig()
    try {
      await symlink(r.outside, join(r.jobDir, SETUP_DIR_NAME))
      expect((await r.run('true')).ok).toBe(true)
      expect(existsSync(join(r.outside, SETUP_LOG_NAME))).toBe(false)
    } finally { r.stop() }
  })
})

// ------------------------------------------------------------------ who may ask for --setup

const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as const
const agent = { access: 'full', via: 'loopback' } as const

async function routes() {
  const home = await temp('routes')
  const aDir = authDir(home)
  const inv = await createInvite(aDir, 'demo-linux', Date.now())
  if (!inv.ok) throw new Error(inv.error)
  const en = await consumeInvite(aDir, inv.token, { nodeId: 'demo-linux', publicKey: newWorkerKeys().publicKey }, Date.now())
  if (!en.ok) throw new Error(en.error)
  const jobs = createJobService({ home, authDirPath: aDir, botDir: async () => null, localEnabled: async () => true })
  const call = async (method: string, path: string, body: object | undefined, ctx: object) => {
    const req = new Request(`http://x${path}`, { method, ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) })
    const r = (await jobRoutes(req, new URL(req.url), ctx, { seeyouraiHome: home, jobs, identify: async () => null, fromJob: async () => false }))!
    return { status: r.status, body: (await r.json()) as Record<string, unknown> }
  }
  return { home, jobs, post: (path: string, body: object, ctx: object) => call('POST', path, body, ctx) }
}

describe('--setup is the owner\'s', () => {
  test('refused for an agent; refused for an untrusted repo; accepted for the owner on a trusted repo', async () => {
    const t = await routes()
    const job = { on: 'demo-linux', prompt: 'x', repo: REPO }
    const byAgent = await t.post('/api/jobs', { ...job, setup: 'make deps' }, agent)
    expect([byAgent.status, byAgent.body.reason]).toEqual([403, 'owner-only'])
    const untrusted = await t.post('/api/jobs', { ...job, setup: 'make deps' }, owner)
    expect([untrusted.status, untrusted.body.reason]).toEqual([409, 'not-trusted'])
    await saveTrustedRepos(t.home, [REPO])
    expect((await t.post('/api/jobs', { ...job, setup: 'make deps' }, agent)).status).toBe(403)
    const ok = await t.post('/api/jobs', { ...job, setup: 'make deps' }, owner)
    expect(ok.status).toBe(201)
    expect((ok.body.job as { setup?: string }).setup).toBe('owner command')
    expect(JSON.stringify(ok.body)).not.toContain('make deps') // the owner's command is never shown to whoever reads the job
    expect((await t.post('/api/jobs', { on: 'demo-linux', prompt: 'x', setup: 'make deps' }, owner)).status).toBe(400) // no repo
    expect((await t.post('/api/jobs', { ...job, setup: 'a\nb' }, owner)).status).toBe(400)
    expect((await t.post('/api/jobs', { ...job, repo: 'http://github.com/example-org/demo-app', setup: 'make deps' }, owner)).status).toBe(409) // plain http: never
    expect((await t.post('/api/jobs', { ...job, setup: 'make deps', outside: 'mail' }, owner)).status).toBe(403)
    // A job.json needs no flag: an agent's plain repo job is accepted.
    expect((await t.post('/api/jobs', job, agent)).status).toBe(201)
  })

  test('the CLI refuses --setup from an agent before asking, and says why', async () => {
    const out: string[] = []
    const code = await runJobCli(['run', '--on', 'demo-linux', '--repo', REPO, '--setup', 'make deps', '--detach', 'x'], {
      home: await temp('cli'), port: 1, env: { BOT_NAME: 'helperbot' }, cwd: '/', write: (s: string) => { out.push(s) }, owner: async () => 'ours' as const,
      fetch: async () => { throw new Error('the daemon must not be asked') },
    } as never)
    expect(code).not.toBe(0)
    expect(out.join('')).toContain('only the owner can give a job a setup command')
    expect(out.join('')).toContain('No job was started')
  })
})

// ------------------------------------------------------------------ the worker: setup before the agent

/** A fake git whose job checkout holds the given files; a stand-in agent (the Agent SDK runner). */
function workerRig(files: Record<string, string>) {
  const gitExec: GitExec = async (cmd) => {
    const sub = cmd[1] === '-C' ? cmd[3] : cmd[1]
    if (sub === 'clone' && cmd.includes('--bare')) { const d = cmd.at(-1)!; await mkdir(d, { recursive: true }); await writeFile(join(d, 'HEAD'), 'ref: refs/heads/main\n'); return { code: 0, stdout: '', stderr: '' } }
    if (sub === 'checkout') {
      const dir = cmd[2]!
      Bun.spawnSync(['git', 'init', '-q', dir])
      for (const [name, body] of Object.entries(files)) { await mkdir(join(dir, name, '..'), { recursive: true }); await writeFile(join(dir, name), body) }
      return { code: 0, stdout: '', stderr: '' }
    }
    if (sub === 'rev-parse' && cmd.includes('--short')) return { code: 0, stdout: 'abc1234def', stderr: '' }
    if (sub === 'rev-parse' || sub === 'symbolic-ref') return { code: sub === 'rev-parse' ? 0 : 1, stdout: '', stderr: '' }
    return { code: 0, stdout: '', stderr: '' }
  }
  const events: string[] = []
  const finished: Record<string, unknown>[] = []
  const link: JobLink = {
    report: async b => { for (const e of b.events) events.push((e as { text?: string }).text ?? ''); return { cancel: false } },
    finish: async b => { finished.push(b as never) },
  }
  const run = async (extra: Partial<WorkerJobPayload>, plant?: (home: string) => Promise<void>, dep: Partial<RunDeps> = {}) => {
    const home = await temp('worker')
    await plant?.(home)
    const scratch = await temp('scratch')
    const child = join(scratch, 'fake-sdk')
    await writeFile(child, `#!/bin/bash
cat >/dev/null
echo '{"type":"system","subtype":"init","model":"claude-example-1","mcp_servers":[],"plugins":[],"tools":["Bash"],"skills":[],"slash_commands":[],"agents":[],"sandbox_enabled":true,"permissionMode":"dontAsk","apiKeySource":"apiKeyHelper","claude_code_version":"2.1.337"}'
echo '{"type":"result","subtype":"success","is_error":false,"result":"Done.","total_cost_usd":0.01,"usage":{"input_tokens":1,"output_tokens":1}}'
`)
    await chmod(child, 0o755)
    let agentStarted = false
    let installedAtStart = null as boolean | null
    const d = {
      home, tailnet: {} as never, claudeBin: '/bin/true', userHome: scratch, botDirs: [], toolServer: null,
      env: { PATH: '/usr/bin:/bin', HOME: scratch }, jobSdk: [child], apiKey: async () => ({ key: 'sk-ant-fake-example-key-0001', from: 'this computer' }),
      setupBeat: () => () => {}, gitExec, log: () => {}, resolveHost: async () => [PUBLIC],
      onState: (s: { job: string; state: string }) => {
        if (s.state === 'started') { agentStarted = true; installedAtStart = existsSync(join(home, 'jobs', s.job, 'installed.txt')) }
      },
      ...dep,
    } as unknown as RunDeps
    const job: WorkerJobPayload = { id: 'j-setupw01', prompt: 'say hi', timeoutSec: 600, jobKey: 'k', runner: 'agent-sdk', agent: 'helperbot', repo: REPO, ...extra }
    expect(await runJob(job, link, d, () => {})).toBe('ok')
    return { agentStarted, installedAtStart, home }
  }
  return { run, events, finished }
}

describe('the worker runs setup before the agent', () => {
  test('an untrusted repo with a job.json: skipped, said in the log, and the agent runs as today', async () => {
    const w = workerRig({ '.seeyourai/job.json': JSON.stringify({ setup: { run: 'echo SHOULD-NOT-RUN > installed.txt' } }) })
    const r = await w.run({ setup: { trusted: false, hosts: [] } })
    expect(w.events.some(e => e.startsWith('Setup skipped: repo not on the trusted list'))).toBe(true)
    expect(r.agentStarted).toBe(true)
    expect(r.installedAtStart).toBe(false)
  })

  needs('ps').test('a trusted repo: setup runs first, its output in the job log, its files there for the agent', async () => {
    if (!seatbelt) return
    const w = workerRig({ '.seeyourai/job.json': JSON.stringify({ setup: { run: 'echo resolving packages; echo ok > installed.txt' } }) })
    const r = await w.run({ setup: { trusted: true, hosts: [] } })
    expect(w.events.some(e => e.startsWith('Setup: echo resolving packages'))).toBe(true)
    expect(w.events).toContain('setup | resolving packages')
    expect(w.events.some(e => e.startsWith('Setup done in'))).toBe(true)
    expect(r.agentStarted).toBe(true)
    expect(r.installedAtStart).toBe(true)
    expect(w.finished[0]).toMatchObject({ status: 'done' })
  })

  needs('ps').test('setup cannot read what else is in the jobs root (closed as a whole, not by listing what is there)', async () => {
    if (!seatbelt) return
    const w = workerRig({ '.seeyourai/job.json': JSON.stringify({ setup: { run: 'cat ../.not-listed.txt || echo NOT-READ; cat ../../job-allowed-hosts.json || echo HOME-NOT-READ' } }) })
    await w.run({ setup: { trusted: true, hosts: [] } }, async home => {
      await mkdir(join(home, 'jobs'), { recursive: true })
      await writeFile(join(home, 'jobs', '.not-listed.txt'), 'OTHER-JOB-SECRET')
      await writeFile(join(home, 'job-allowed-hosts.json'), '{"hosts":["HOME-SECRET.example.com"]}')
    }, { setupDenyExtras: async () => [] }) // the temp folder these live in is closed anyway: leave that out, to test the rest
    const all = w.events.join('\n')
    expect(all).toContain('setup | NOT-READ')
    expect(all).toContain('setup | HOME-NOT-READ')
    expect(all).not.toContain('OTHER-JOB-SECRET')
    expect(all).not.toContain('HOME-SECRET')
  })

  needs('ps').test('a failed setup ends the job before the agent: failed, one-line reason, the last lines in the result', async () => {
    if (!seatbelt) return
    const w = workerRig({ '.seeyourai/job.json': JSON.stringify({ setup: { run: 'echo lockfile is out of date; exit 3' } }) })
    const r = await w.run({ setup: { trusted: true, hosts: [] } })
    expect(r.agentStarted).toBe(false)
    const f = w.finished[0] as { status: string; reason: string; result: string }
    expect(f.status).toBe('failed')
    expect(f.reason).toBe('setup exited 3')
    expect(f.result).toContain('The agent did not start')
    expect(f.result).toContain('lockfile is out of date')
    expect(existsSync(join(r.home, 'jobs', 'j-setupw01'))).toBe(false) // cleaned up as any job
  })

  test('a job.json asking for a host off the allowed list fails the job before anything runs', async () => {
    const w = workerRig({ '.seeyourai/job.json': JSON.stringify({ setup: { run: 'echo ran > installed.txt', hosts: ['evil.example.com'] } }) })
    const r = await w.run({ setup: { trusted: true, hosts: ['registry.example.org'] } })
    expect(r.agentStarted).toBe(false)
    expect((w.finished[0] as { status: string; reason: string }).reason).toContain('evil.example.com')
  })

  test('a malformed job.json on a trusted repo: refused with a clear message, no agent', async () => {
    const w = workerRig({ '.seeyourai/job.json': '{ "setup": { "run": "x", "extra": 1 } }' })
    const r = await w.run({ setup: { trusted: true, hosts: [] } })
    expect(r.agentStarted).toBe(false)
    expect((w.finished[0] as { reason: string }).reason).toContain('unknown key "extra"')
  })

  test('a failure reason is masked before it is cut', async () => {
    // Made up, and put together here; it lies across the 40 characters of a key that the refusal quotes.
    const body = 'Qz7'.repeat(12)
    const key = `${'m'.repeat(20)}-${['gh', 'p_', body].join('')}`
    const w = workerRig({ '.seeyourai/job.json': JSON.stringify({ setup: { run: 'x', [key]: 1 } }) })
    await w.run({ setup: { trusted: true, hosts: [] } })
    const said = JSON.stringify([w.finished, w.events])
    expect(said).toContain('unknown key')
    expect(said).not.toContain(body.slice(0, 8))
    expect(said).not.toContain(['gh', 'p_'].join(''))
  })

  needs('ps').test('setup output is masked before it is cut: the job log, the result and the log file', async () => {
    if (!seatbelt) return
    const body = 'Qz7'.repeat(12)
    // The command holds the token only in two halves.
    const w = workerRig({ '.seeyourai/job.json': JSON.stringify({ setup: { run: `a=gh; printf '%0480d %sp_${body}\\n' 0 $a; printf '%03990d %sp_${body}\\n' 0 $a; exit 3` } }) })
    await w.run({ setup: { trusted: true, hosts: [] } })
    const out = JSON.stringify([w.finished, w.events.filter(e => e.startsWith('setup |'))])
    expect(out).toContain('exited 3')
    expect(out).not.toContain(['gh', 'p_', body.slice(0, 6)].join(''))
  })

  test('no grant (an older primary): the job.json is not even looked at', async () => {
    const w = workerRig({ '.seeyourai/job.json': '{ not json' })
    const r = await w.run({})
    expect(r.agentStarted).toBe(true)
    expect(w.events.some(e => /\bsetup\b/i.test(e) && !e.startsWith('Fetching'))).toBe(false)
  })
})

// ------------------------------------------------------------------ allowed when the job was made, not when it starts

describe('a setup allowed when the job was made and not when it starts ends the job', () => {
  const RUN = 'echo SHOULD-NOT-RUN > installed.txt'
  const file = { '.seeyourai/job.json': JSON.stringify({ setup: { run: RUN } }) }

  /** A job made on the primary while the repo is (or is not) on the trusted list, then handed out after it is taken off. */
  async function handedOut(o: { trustedWhenMade: boolean; setupRun?: string; outside?: string }) {
    const t = await routes()
    if (o.trustedWhenMade) await saveTrustedRepos(t.home, [REPO])
    const made = await t.jobs.create({ worker: 'demo-linux', prompt: 'x', repo: REPO, ...(o.setupRun ? { setupRun: o.setupRun } : {}), ...(o.outside ? { outside: o.outside } : {}) })
    if (!made.ok) throw new Error(made.error)
    await saveTrustedRepos(t.home, [])
    const grant = await setupGrantFor(t.home, made.job)
    return setupGrantOf(JSON.parse(JSON.stringify(grant)))! // as it arrives on the worker
  }

  const refused = async (files: Record<string, string>, grant: Awaited<ReturnType<typeof handedOut>>) => {
    const w = workerRig(files)
    const r = await w.run({ setup: grant })
    expect(r.agentStarted).toBe(false)
    expect(w.events.some(e => e.startsWith('Setup:'))).toBe(false)
    const f = w.finished[0] as { status: string; reason: string; result: string }
    expect(f.status).toBe('failed')
    expect(f.reason).toContain('allowed when this job was made, not now')
    expect(f.reason).toContain('not on the trusted list')
    expect(f.reason).toMatch(/run the job again$/) // what to do, not cut off
    expect(f.result).toBe(f.reason)
  }

  test('the owner\'s --setup', async () => {
    await refused({}, await handedOut({ trustedWhenMade: true, setupRun: RUN }))
  })

  test('the repo\'s job.json', async () => {
    await refused(file, await handedOut({ trustedWhenMade: true }))
  })

  test('a job that never asked for a setup is unchanged', async () => {
    const grant = await handedOut({ trustedWhenMade: true })
    for (const files of [{}, { '.seeyourai/job.json': JSON.stringify({ check: { run: 'true' } }) }] as Record<string, string>[]) {
      const w = workerRig(files)
      expect((await w.run({ setup: grant })).agentStarted).toBe(true)
      expect(String((w.finished[0] as { reason?: string }).reason)).not.toContain('setup')
    }
  })

  test('a job.json that was never allowed is still only skipped', async () => {
    const w = workerRig(file)
    const r = await w.run({ setup: await handedOut({ trustedWhenMade: false }) })
    expect(r.agentStarted).toBe(true)
    expect(r.installedAtStart).toBe(false)
    expect(w.events.some(e => e.startsWith('Setup skipped: repo not on the trusted list'))).toBe(true)
  })
})

// ------------------------------------------------------------------ real network (opt in: SYA_NET_TESTS=1, macOS)

describe('real network, opt in', () => {
  test('bun install of one small public package through the proxy, in the sandbox', async () => {
    if (!seatbelt || process.env.SYA_NET_TESTS !== '1') return
    const dir = await temp('net')
    await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'demo-app', dependencies: { 'is-number': '7.0.0' } }))
    // A checkout, as a real job has: the step checks .git afterwards.
    expect(Bun.spawnSync(['git', 'init', '-q', dir]).exitCode).toBe(0)
    const bun = Bun.which('bun')!
    const out = await runSetupStep({ jobId: 'j-setupnet', jobDir: dir, run: 'bun install', hosts: ['registry.npmjs.org'], timeoutSec: 120, readDeny: [], path: `${join(bun, '..')}:/usr/bin:/bin` })
    expect(out.ok).toBe(true)
    expect(existsSync(join(dir, 'node_modules', 'is-number', 'package.json'))).toBe(true)
  }, 120_000)
})
