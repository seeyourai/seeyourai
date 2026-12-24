import type { RunDeps } from '../src/workers/worker-types.ts'
import { shortHostName } from '../src/lib/system/system-info.ts'
import { mkdtemp } from './tmp.ts'
import { AI_TOOLS, type AiSetup } from '../src/ai-setup/types.ts'
// WORKERS (docs/WORKERS.md): another of the owner's computers runs one-off jobs for this one.
// What the tests prove, from the design's threat model:
//   - enrolment: a one-time code, ten minutes, one use, bound to the machine Tailscale says is calling;
//   - a worker token opens /api/worker/* and nothing else, only from the machine it was made for,
//     and stops working when revoked; an invite is refused while sign-in is off;
//   - a job gets an allowlisted environment and a fixed command line (no channels, no tokens);
//   - cleanup removes exactly the job's folder, never a symlink, anything outside, or a bot's folder;
//   - the card gets notes and links signed by the job, never a move, and no note twice;
//   - end to end on a real daemon, with a fake `claude`: output streams back, cancel kills the whole
//     process group, revoke stops the worker.
// No real `claude`, Tailscale, daemon on 4300, or home: everything is a temp folder and a fake.

import { afterAll, describe, expect, spyOn, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { existsSync } from 'node:fs'
import { chmod, mkdir, readdir, readFile, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir, createSession, loadAuth, saveAuth } from '../src/access/auth-store.ts'
import { digest } from '../src/lib/core/secrets.ts'
import { createGate } from '../src/access/gate.ts'
import { createNodeIdentifier, type Tailnet, type TailnetNode } from '../src/access/host-credential.ts'
import { changeBoard, loadBoard } from '../src/board/store.ts'
import { buildJobCommand, jobArgs, jobEnv, jobSettings, JOB_TOOLS, normalizeJobHarness, privatePlaces, tmuxSocketDirs, validateAllowHosts, validateJobModel } from '../src/workers/job-command.ts'
import { createJobService, type JobService } from '../src/workers/job-files.ts'
import { NOTE_EVERY_MS } from '../src/workers/job-card.ts'
import { cardUsage } from '../src/board/usage.ts'
import { generateSelfSignedCert } from '../src/lib/core/x509-self-signed.ts'
import { botServices } from '../src/session/lifecycle.ts'
import { prepareJobWorktree, pruneJobWorktree, repoCloneDir, urlWithoutPassword, validateRepoRef, validateRepoUrl } from '../src/workers/repo.ts'
import { commandAuditPath, commandProof, commandsDir, COMMAND_TIMEOUT_MS, createWorkerCommandService, WORKER_BUSY, type WorkerCommand, type WorkerCommandClaim, type WorkerInfo } from '../src/workers/worker-commands.ts'
import type { WorkerInspect } from '../src/workers/worker-inspect.ts'
import { createWorkerVerifier } from '../src/workers/worker-auth.ts'
import { inviteWorker, workerBindHost, workerEndpoint, type WorkerEndpoint } from '../src/workers/worker-invite.ts'
import { cancelInvite, consumeInvite, countLegacyWorkers, createInvite, INVITE_TTL_MS, loadWorkers, revokeWorker, verifyWorkerToken, WORKER_TOKEN_PREFIX } from '../src/workers/worker-tokens.ts'
import { createNonceCache, ensureWorkerCert, formatJoinLink, newWorkerKeys, parseJoinLink, pinFingerprint, pinnedTls, probeCert, signWorkerRequest, spkiPin, verifyWorkerSignature, workerUrl } from '../src/workers/worker-trust.ts'
import { makeJobDir, removeJobDir } from '../src/workers/workspace.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { runJobCli } from '../src/workers/job-cli.ts'
import { runWorkerCli, type WorkerServiceBridge } from '../src/workers/worker-cli.ts'
import { ensureSelfCheck, readSelfCheck } from '../src/workers/worker-self-check.ts'
import { runWorker } from '../src/workers/worker-agent.ts'
import { runWorkerMaintenance, workerJobLockPath, type Maintenance } from '../src/workers/worker-maintenance.ts'
import { createWorkerService } from '../src/workers/worker-service.ts'
import { setBoardsRoot } from '../src/board/spaces.ts'
import { tryMachineLock } from '../src/lib/core/machine-lock.ts'
import { execCapture } from '../src/lib/core/proc.ts'
import { hasSession, killSession, newSession } from '../src/lib/system/tmux.ts'
import { startDaemon, type DaemonOpts } from '../src/commands/daemon.ts'
import { authSetPassword } from '../src/access/auth-cli.ts'
import type { VoiceService } from '../src/voice/voice.ts'
import { holdSeconds } from '../src/lib/core/hold-timeout.ts'
import { fetchOfficialCommit, officialUpdateArgs } from '../src/workers/official-release.ts'
import { joinPrimary, joinPrimaryWithCode, leavePrimary } from '../src/workers/worker-join.ts'
import { isWorkerPaused, setWorkerPaused, workerManageLogPath } from '../src/workers/worker-kit.ts'
import { authorizeWorkerCommand, collectWorkerInfo } from '../src/workers/worker-manage.ts'
import { loadPrimary, primaryFetch } from '../src/workers/worker-primary.ts'
import { runJob } from '../src/workers/worker-run-job.ts'
import type { JobLink, PrimaryFile } from '../src/workers/worker-types.ts'

const temps: string[] = []
const temp = async (tag: string) => {
  const d = await mkdtemp(join(tmpdir(), `syai-workers-${tag}-`))
  temps.push(d)
  return d
}
afterAll(async () => {
  setBoardsRoot(null)
  for (const d of temps) await rm(d, { recursive: true, force: true })
})

// ------------------------------------------------------------------ a fake tailnet

const node = (o: Partial<TailnetNode>): TailnetNode => ({ nodeId: 'n?', userId: 'u1', tagged: false, name: 'x', hostname: 'x', ips: [], ...o })
const PRIMARY = node({ nodeId: 'np', name: 'demo-host', hostname: 'demo-host', ips: ['100.64.0.1'] })
const WORKER = node({ nodeId: 'nw', name: 'worker-box', hostname: 'worker-box', ips: ['100.64.0.2'] })
const OTHER = node({ nodeId: 'no', name: 'other-box', hostname: 'other-box', ips: ['100.64.0.3'] })
const STRANGER = node({ nodeId: 'ns', userId: 'u2', name: 'worker-box', hostname: 'worker-box', ips: ['100.64.0.4'] })
const TAGGED = node({ nodeId: 'nt', tagged: true, name: 'worker-box', hostname: 'worker-box', ips: ['100.64.0.5'] })
const tailnet = (self: TailnetNode, peers: TailnetNode[]): Tailnet => ({
  whois: async ip => [self, ...peers].find(n => n.ips.includes(ip)) ?? null,
  status: async () => ({ self, peers }),
})
const primaryNet = tailnet(PRIMARY, [WORKER, OTHER, STRANGER, TAGGED])

const SIGN_IN_ON = { enforce: true, pinHash: 'x' }
async function authHome(signIn: boolean) {
  const home = await temp('home')
  if (signIn) await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), ...SIGN_IN_ON })
  return home
}

/** A worker's key pair, for enrolments made straight in the file. */
const KEY = newWorkerKeys()
/** Where a test primary says workers reach it: an example address and a pin, no listener needed. */
const ENDPOINT: WorkerEndpoint = async () => ({ url: 'https://100.64.0.1:4303', pin: `sha256-${'A'.repeat(43)}` })
/** A join link for a test primary's real worker port on this machine. */
async function linkFor(home: string, port: number, name = 'worker-box') {
  const inv = await createInvite(authDir(home), name)
  if (!inv.ok) throw new Error(inv.error)
  const { pin } = await ensureWorkerCert(authDir(home))
  return formatJoinLink({ url: workerUrl('127.0.0.1', port), pin, token: inv.token, name })
}
/** A worker's primary.json as `join` writes it, for tests that need one without a primary. */
function examplePrimary(token: string): PrimaryFile {
  const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
  return { url: 'https://127.0.0.1:4303', pin: spkiPin(cert), cert, token, privateKey: newWorkerKeys().privateKey, primaryNodeId: PRIMARY.nodeId, name: 'worker-box', joinedAt: 0 }
}

// ------------------------------------------------------------------ enrolment

describe('invites and enrolment', () => {
  test('one use, one hour, revocable; the worker gets a token and its public key is kept', async () => {
    const dir = authDir(await authHome(true))
    const t = 1_700_000_000_000
    const inv = await createInvite(dir, 'Worker-Box', t)
    if (!inv.ok) throw new Error(inv.error)
    expect(INVITE_TTL_MS).toBe(60 * 60 * 1000)
    expect(inv.token).toMatch(/^syaj_[A-Za-z0-9_-]{43}$/)
    // The file keeps a digest, never the token.
    expect(await readFile(join(dir, 'workers.json'), 'utf8')).not.toContain(inv.token)
    // No valid public key: refused, and the invite is still there.
    expect(await consumeInvite(dir, inv.token, { nodeId: 'nw', publicKey: 'not-a-key' }, t + 1)).toMatchObject({ ok: false, error: expect.stringContaining('public key') })
    const r = await consumeInvite(dir, inv.token, { nodeId: 'nw', publicKey: KEY.publicKey }, t + 2)
    if (!r.ok) throw new Error(r.error)
    expect(r.token).toStartWith(WORKER_TOKEN_PREFIX)
    expect(r.worker).toMatchObject({ name: 'worker-box', nodeId: 'nw', publicKey: KEY.publicKey })
    expect(await readFile(join(dir, 'workers.json'), 'utf8')).not.toContain(r.token)
    // Used: refused.
    expect(await consumeInvite(dir, inv.token, { nodeId: 'no', publicKey: KEY.publicKey }, t + 3)).toMatchObject({ ok: false, error: expect.stringContaining('wrong, used, expired or revoked') })
    expect(await verifyWorkerToken(await loadWorkers(dir), r.token)).toMatchObject({ name: 'worker-box', nodeId: 'nw' })
    expect(await verifyWorkerToken(await loadWorkers(dir), `${r.token}x`)).toBeNull()
    // Already a worker: no second invite until it is revoked.
    expect(await createInvite(dir, 'worker-box', t + 6)).toMatchObject({ ok: false, error: expect.stringContaining('already a worker') })
    expect(await revokeWorker(dir, 'worker-box')).toBe(true)
    expect(await verifyWorkerToken(await loadWorkers(dir), r.token)).toBeNull()
    expect(await revokeWorker(dir, 'worker-box')).toBe(false)
  })

  test('expired, revoked and wrong tokens are refused; bad names; a worker enrolled without a key is dropped', async () => {
    const dir = authDir(await authHome(true))
    const t = 1_700_000_000_000
    const inv = await createInvite(dir, 'worker-box', t)
    if (!inv.ok) throw new Error(inv.error)
    expect(await consumeInvite(dir, inv.token, { nodeId: 'nw', publicKey: KEY.publicKey }, t + INVITE_TTL_MS + 1)).toMatchObject({ ok: false })
    // Revoked before use.
    const fresh = await createInvite(dir, 'worker-box', t + INVITE_TTL_MS + 2)
    if (!fresh.ok) throw new Error(fresh.error)
    expect((await loadWorkers(dir)).invites.map(i => i.name)).toEqual(['worker-box'])
    expect(await cancelInvite(dir, 'worker-box', t + INVITE_TTL_MS + 3)).toBe(true)
    expect(await cancelInvite(dir, 'worker-box', t + INVITE_TTL_MS + 3)).toBe(false)
    expect(await consumeInvite(dir, fresh.token, { nodeId: 'nw', publicKey: KEY.publicKey }, t + INVITE_TTL_MS + 4)).toMatchObject({ ok: false })
    // Wrong tokens never spend a live invite (a stranger cannot use the owner's invites up).
    const live = await createInvite(dir, 'worker-box', t + INVITE_TTL_MS + 5)
    if (!live.ok) throw new Error(live.error)
    for (const wrong of ['AAAA-AAAA', `syaj_${'A'.repeat(43)}`, '']) expect(await consumeInvite(dir, wrong, { nodeId: 'nw', publicKey: KEY.publicKey }, t + INVITE_TTL_MS + 6)).toMatchObject({ ok: false })
    expect(await consumeInvite(dir, live.token, { nodeId: 'nw', publicKey: KEY.publicKey }, t + INVITE_TTL_MS + 7)).toMatchObject({ ok: true })
    for (const bad of ['', 'two words', '../x', '-box', 'a'.repeat(64)]) expect(await createInvite(dir, bad, t)).toMatchObject({ ok: false })
    // An enrolment from before calls were signed: no key, so it is not a worker any more.
    const file = JSON.parse(await readFile(join(dir, 'workers.json'), 'utf8'))
    await writeFile(join(dir, 'workers.json'), JSON.stringify({ ...file, workers: file.workers.map((w: object) => ({ ...w, publicKey: undefined })) }))
    expect((await loadWorkers(dir)).workers).toEqual([])
  })

  test('refused while sign-in is off on this computer; warns about a machine also listed for mail', async () => {
    for (const auth of [{}, { pinHash: 'x' }, { pinHash: 'x', watch: true }]) {
      const home = await temp('off')
      await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), ...auth })
      const r = await inviteWorker({ authDirPath: authDir(home), name: 'worker-box', endpoint: ENDPOINT })
      expect(r).toMatchObject({ ok: false, error: expect.stringContaining('seeyourai auth require') })
      expect((await loadWorkers(authDir(home))).invites).toEqual([])
    }
    const home = await authHome(true)
    await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), hosts: [{ name: 'worker-box', nodeId: 'nw', addedAt: 1 }] })
    const r = await inviteWorker({ authDirPath: authDir(home), name: 'worker-box', endpoint: ENDPOINT })
    expect(r).toMatchObject({ ok: true, warnings: [expect.stringContaining('seeyourai auth hosts remove worker-box')] })
  })

  test('the join link: https address, the certificate pin, the token and the name; the same as a command', async () => {
    const home = await authHome(true)
    const at = workerEndpoint({ authDirPath: authDir(home), tailnet: primaryNet, port: 4303 })
    const made = await at()
    if ('error' in made) throw new Error(made.error)
    // The daemon's own certificate, made once and kept: the pin is its key's.
    const { cert, pin } = await ensureWorkerCert(authDir(home))
    expect(made).toEqual({ url: 'https://100.64.0.1:4303', pin })
    expect(spkiPin(cert)).toBe(pin)
    expect((await ensureWorkerCert(authDir(home))).pin).toBe(pin)
    expect((await stat(join(authDir(home), 'worker-tls', 'key.pem'))).mode & 0o777).toBe(0o600)
    const r = await inviteWorker({ authDirPath: authDir(home), name: 'demo-linux', endpoint: at })
    if (!r.ok) throw new Error(r.error)
    expect(r.command).toBe(`seeyourai worker join '${r.link}'`)
    const l = parseJoinLink(r.link)
    if ('error' in l) throw new Error(l.error)
    expect(l).toMatchObject({ url: 'https://100.64.0.1:4303', pin, name: 'demo-linux' })
    // No Tailscale and no address: says so, and makes no invite.
    const off = await inviteWorker({ authDirPath: authDir(home), name: 'demo-mac', endpoint: workerEndpoint({ authDirPath: authDir(home), tailnet: { whois: async () => null, status: async () => null }, port: 4303 }) })
    expect(off).toMatchObject({ ok: false, error: expect.stringContaining('Tailscale is not running') })
    expect((await loadWorkers(authDir(home))).invites.map(i => i.name)).toEqual(['demo-linux'])
  })

  test('a link with plain http, no pin or no token is refused before anything is sent', () => {
    const good = { url: 'https://100.64.0.1:4303', pin: `sha256-${'A'.repeat(43)}`, token: `syaj_${'B'.repeat(43)}`, name: 'demo-linux' }
    expect(parseJoinLink(formatJoinLink(good))).toEqual(good)
    expect(parseJoinLink(formatJoinLink({ ...good, url: 'http://100.64.0.1:4300' }))).toEqual({ error: expect.stringContaining('plain http is refused') })
    expect(parseJoinLink(formatJoinLink({ ...good, pin: '' }))).toEqual({ error: expect.stringContaining('pin') })
    expect(parseJoinLink(formatJoinLink({ ...good, token: 'K7QM-2R9D' }))).toEqual({ error: expect.stringContaining('token') })
    expect(parseJoinLink('demo-host:4300')).toEqual({ error: expect.stringContaining('not a join link') })
    expect(parseJoinLink(formatJoinLink(good).replace('seeyourai://join', 'https://join'))).toEqual({ error: expect.stringContaining('not a join link') })
  })

  test('signed calls: a fresh signature by the enrolled key over method, path, time, nonce and body', () => {
    const t = 1_700_000_000_000
    const seen = createNonceCache()
    const body = '{"seq":1}'
    const h = new Headers(signWorkerRequest(KEY.privateKey, 'POST', '/api/worker/jobs/j-1/events', body, t))
    const call = (o: Partial<{ method: string; target: string; body: string; headers: Headers; key: string; now: number }> = {}) =>
      verifyWorkerSignature(o.key ?? KEY.publicKey, { method: o.method ?? 'POST', target: o.target ?? '/api/worker/jobs/j-1/events', headers: o.headers ?? h, body: new TextEncoder().encode(o.body ?? body) }, o.now ?? t + 1000, seen)
    expect(call({ body: '{"seq":2}' })).toBe('bad')
    expect(call({ target: '/api/worker/jobs/j-2/events' })).toBe('bad')
    expect(call({ method: 'GET' })).toBe('bad')
    expect(call({ key: newWorkerKeys().publicKey })).toBe('bad')
    expect(call({ now: t + 6 * 60_000 })).toBe('stale')
    expect(call({ headers: new Headers() })).toBe('unsigned')
    expect(call()).toBe('ok')
    expect(call()).toBe('replayed')
  })

  test('the enrol route asks Tailscale who is calling, never the request, and logs', async () => {
    const home = await authHome(true)
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => null })
    const identify = createNodeIdentifier(primaryNet)
    const logs: string[] = []
    const enrol = async (peerIp: string, b: object) => {
      const req = new Request('https://100.64.0.1:4303/api/worker/enroll', { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } })
      const res = (await jobRoutes(req, new URL(req.url), { access: 'worker', via: 'worker', peerIp }, { seeyouraiHome: home, jobs, identify, log: l => { logs.push(l) } }))!
      return { status: res.status, body: await res.json() as { token?: string; name?: string; error?: string } }
    }
    const token = async () => { const r = await createInvite(authDir(home), 'worker-box'); if (!r.ok) throw new Error(r.error); return r.token }
    // Someone else's machine, a tagged machine, an address Tailscale does not know, this machine itself.
    for (const ip of ['100.64.0.4', '100.64.0.5', '100.64.0.99', '100.64.0.1']) expect([ip, (await enrol(ip, { token: await token(), publicKey: KEY.publicKey })).status]).toEqual([ip, 403])
    expect((await enrol('100.64.0.2', { token: await token() })).status).toBe(400)
    // The owner's machine, with the token: it joins under the name the owner gave.
    const ok = await enrol('100.64.0.2', { token: await token(), publicKey: KEY.publicKey })
    expect(ok).toMatchObject({ status: 200, body: { name: 'worker-box' } })
    expect((await loadWorkers(authDir(home))).workers).toMatchObject([{ name: 'worker-box', nodeId: 'nw', publicKey: KEY.publicKey }])
    expect(logs.join('\n')).toContain("WORKER JOINED: 'worker-box' from 'worker-box' (100.64.0.2)")
    expect(logs.join('\n')).toContain('WORKER JOIN REFUSED')
  })
})

// ------------------------------------------------------------------ joining over pinned https

describe('joining: the link, the pin, https only', () => {
  /** A TLS server on this machine presenting `cert`; counts what reached it. */
  function tlsServer(c: { cert: string; key: string }) {
    let hits = 0
    const srv = Bun.serve({ port: 0, hostname: '127.0.0.1', tls: { cert: c.cert, key: c.key }, fetch: () => { hits++; return Response.json({ error: 'example' }, { status: 418 }) } })
    return { port: srv.port!, hits: () => hits, stop: () => srv.stop(true) }
  }
  const loopbackPrimary = tailnet(WORKER, [{ ...PRIMARY, ips: ['127.0.0.1'] }])

  needs('listen').test('a certificate whose key is not the pinned one is refused, and the token is never sent', async () => {
    const real = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
    const impostor = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
    const srv = tlsServer(impostor)
    try {
      const home = await temp('pin')
      const link = formatJoinLink({ url: workerUrl('127.0.0.1', srv.port), pin: spkiPin(real.cert), token: `syaj_${'C'.repeat(43)}`, name: 'worker-box' })
      const r = await joinPrimary(link, { home, tailnet: loopbackPrimary })
      expect(r).toMatchObject({ ok: false, error: expect.stringContaining('not the one in the join link') })
      expect(srv.hits()).toBe(0)
      expect(await loadPrimary(home)).toBeNull()
      expect(await readFile(workerManageLogPath(home), 'utf8')).toContain('join refused')
    } finally { srv.stop() }
  })

  test('plain http is refused: in the link, and in every call after joining', async () => {
    const home = await temp('http')
    const link = formatJoinLink({ url: 'https://127.0.0.1:4303', pin: `sha256-${'A'.repeat(43)}`, token: `syaj_${'C'.repeat(43)}`, name: 'worker-box' }).replace('https%3A', 'http%3A')
    let sent = 0
    const r = await joinPrimary(link, { home, tailnet: loopbackPrimary, fetch: async () => { sent++; return new Response(null) }, probe: async () => { sent++; return { error: 'no' } } })
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('plain http is refused') })
    expect(sent).toBe(0)
    const p = examplePrimary(`${WORKER_TOKEN_PREFIX}example`)
    const send = primaryFetch(p, async () => { sent++; return new Response(null) })
    await expect(send('http://127.0.0.1:4303/api/worker/next')).rejects.toThrow('not the primary')
    await expect(send('https://127.0.0.1:4399/api/worker/next')).rejects.toThrow('not the primary')
    expect(sent).toBe(0)
    // An older primary.json (plain http, no pin, no key) is not a primary at all: join again.
    await mkdir(join(home, 'worker'), { recursive: true })
    await writeFile(join(home, 'worker', 'primary.json'), JSON.stringify({ url: 'http://127.0.0.1:4300', token: 'x', primaryNodeId: 'np', name: 'worker-box' }))
    expect(await loadPrimary(home)).toBeNull()
  })

  needs('listen').test('after joining, only the pinned certificate is trusted: a server with another key is refused', async () => {
    const real = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
    const impostor = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
    const good = tlsServer(real)
    const bad = tlsServer(impostor)
    try {
      const p = (port: number): PrimaryFile => ({ ...examplePrimary(`${WORKER_TOKEN_PREFIX}example`), url: workerUrl('127.0.0.1', port), cert: real.cert, pin: spkiPin(real.cert) })
      expect((await primaryFetch(p(good.port))(`https://127.0.0.1:${good.port}/api/worker/next`)).status).toBe(418)
      await expect(primaryFetch(p(bad.port))(`https://127.0.0.1:${bad.port}/api/worker/next`)).rejects.toThrow()
      expect(bad.hits()).toBe(0)
    } finally { good.stop(); bad.stop() }
  })

  test('a code that clashes with another open invite is drawn again', async () => {
    const dir = authDir(await authHome(true))
    const a = await createInvite(dir, 'demo-linux', Date.now(), () => 'AAA-BBBB')
    const codes = ['AAA-BBBB', 'AAA-BBBB', 'CCC-DDDD']
    const b = await createInvite(dir, 'demo-mac', Date.now(), () => codes.shift()!)
    expect(a).toMatchObject({ ok: true, code: 'AAA-BBBB' })
    expect(b).toMatchObject({ ok: true, code: 'CCC-DDDD' })
    expect(new Set((await loadWorkers(dir)).invites.map(i => i.shortHash)).size).toBe(2)
  })

  test('join by the short code: once only, the fingerprint is checked before the code leaves, wrong and expired codes refused, five wrong burn the invite, the code is never logged', async () => {
    const home = await authHome(true)
    const dir = authDir(home)
    const now = 1_800_000_000_000
    const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null })
    const identify = createNodeIdentifier(primaryNet)
    const logs: string[] = []
    const sent: string[] = []
    const net = async (url: string, init?: RequestInit) => {
      const req = new Request(url, init)
      sent.push(String(init?.body ?? ''))
      return (await jobRoutes(req, new URL(req.url), { access: 'worker', via: 'worker', signIn: true, peerIp: '100.64.0.2' }, { seeyouraiHome: home, jobs, identify, now: () => now, log: l => { logs.push(l) } })) ?? new Response('nf', { status: 404 })
    }
    const { cert, pin } = await ensureWorkerCert(dir)
    const peek = async () => ({ cert, pin })
    const workerNet = tailnet(WORKER, [PRIMARY])
    const joinWith = async (code: string, confirm: (fp: string) => Promise<boolean> = async () => true, h?: string) =>
      joinPrimaryWithCode({ primary: '100.64.0.1', code, confirm }, { home: h ?? await temp('code-worker'), tailnet: workerNet, fetch: net, peek, now: () => now })
    const invite = async (at = now) => {
      const inv = await createInvite(dir, 'demo-linux', at)
      if (!inv.ok) throw new Error(inv.error)
      return inv.code
    }
    expect(await invite()).toMatch(/^[A-HJKMNP-TV-Z2-9]{3}-[A-HJKMNP-TV-Z2-9]{4}$/)

    // The fingerprint goes to the person first; "no" sends nothing at all.
    let code = await invite()
    let shown = ''
    sent.length = 0
    expect(await joinWith(code, async fp => { shown = fp; return false })).toMatchObject({ ok: false, error: expect.stringContaining('nothing was sent') })
    expect(shown).toBe(pinFingerprint(pin))
    expect(sent).toEqual([])

    // Right code, but from a computer that is another user's, or tagged: refused by Tailscale's word, and the invite is untouched.
    const enrollFrom = (peerIp: string, body: unknown) => {
      const req = new Request('https://100.64.0.1:4303/api/worker/enroll', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
      return jobRoutes(req, new URL(req.url), { access: 'worker', via: 'worker', signIn: true, peerIp }, { seeyouraiHome: home, jobs, identify, now: () => now, log: l => { logs.push(l) } })
    }
    for (const ip of ['100.64.0.4', '100.64.0.5']) { // STRANGER (other user), TAGGED
      const r = (await enrollFrom(ip, { code, publicKey: newWorkerKeys().publicKey }))!
      expect([ip, r.status]).toEqual([ip, 403])
    }
    expect((await loadWorkers(dir)).invites).toMatchObject([{ name: 'demo-linux' }])
    expect((await loadWorkers(dir)).invites[0]!.fails).toBeUndefined()

    // --fingerprint, from the CLI: a wrong one sends nothing; no terminal and none given says what to pass; the right one joins.
    const cli = async (args: string[], tty = false) => {
      const out: string[] = []
      const home_ = await temp('code-cli')
      const c = await runWorkerCli(args, { home: home_, tailnet: workerNet, fetch: net, peek, now: () => now, write: x => { out.push(x) }, ...(tty ? { terminal: { isTTY: true, ask: async () => 'n' } } : {}) })
      return { code: c, text: out.join(''), home: home_ }
    }
    sent.length = 0
    const bad = await cli(['join', '100.64.0.1', code, '--fingerprint', '00000-00000'])
    expect(bad.code).toBe(1)
    expect(sent).toEqual([])
    const noTty = await cli(['join', '100.64.0.1', code])
    expect(noTty.text).toContain('no terminal to confirm on; pass --fingerprint')
    expect(noTty.text).not.toContain('answering for the primary')
    const shownBoth = await cli(['join', '100.64.0.1', code], true)
    expect(shownBoth.text).toContain(pinFingerprint(pin))
    expect(shownBoth.text).toContain('Add worker dialog')
    expect(sent).toEqual([])
    // `join <primary>` alone (not a link) asks only for the code, and still checks the fingerprint before sending it.
    const askCode = async (extra: string[], answerFp = 'n') => {
      const out: string[] = []
      const asked: string[] = []
      const home_ = await temp('code-cli-primary')
      const c = await runWorkerCli(['join', '100.64.0.1', ...extra], { home: home_, tailnet: workerNet, fetch: net, peek, now: () => now, write: x => { out.push(x) }, terminal: { isTTY: true, ask: async q => { asked.push(q); return q.startsWith('Code') ? code : answerFp } } })
      return { code: c, text: out.join(''), asked, home: home_ }
    }
    const primaryOnly = await askCode([])
    expect(primaryOnly.asked.map(q => q.split(' ')[0])).toEqual(['Code', 'Do'])
    expect(primaryOnly.code).toBe(1)
    expect(sent).toEqual([])
    const wrongFp = await askCode(['--fingerprint', '00000-00000'])
    expect(wrongFp.asked.map(q => q.split(' ')[0])).toEqual(['Code'])
    expect(wrongFp.code).toBe(1)
    expect(sent).toEqual([])
    const primaryNoTty = await cli(['join', '100.64.0.1'])
    expect(primaryNoTty.code).toBe(1)
    expect(primaryNoTty.text).toContain('usage: seeyourai worker join')
    const viaFlag = await cli(['join', '100.64.0.1', code.toLowerCase(), '--fingerprint', pinFingerprint(pin).toLowerCase()])
    expect(viaFlag.code).toBe(0)
    expect(await loadPrimary(viaFlag.home)).toMatchObject({ pin, name: 'demo-linux' })
    await revokeWorker(dir, 'demo-linux')
    code = await invite()

    // A join names what jobs need and this computer lacks, with how to get it; nothing when both are there.
    for (const installed of [['claude', 'tmux'], ['brew']]) {
      const out: string[] = []
      const c = await runWorkerCli(['join', '100.64.0.1', code, '--fingerprint', pinFingerprint(pin)], { home: await temp('code-cli-missing'), tailnet: workerNet, fetch: net, peek, now: () => now, write: x => { out.push(x) }, has: cmd => installed.includes(cmd) })
      expect(c).toBe(0)
      const text = out.join('')
      if (installed.length === 2) expect(text).not.toContain('Missing on this computer')
      else {
        expect(text).toContain('Missing on this computer: Claude Code. Jobs run in it. Install it:  curl -fsSL https://claude.ai/install.sh | bash')
        expect(text).toContain('Missing on this computer: tmux.')
        expect(text).toContain('brew install tmux')
      }
      await revokeWorker(dir, 'demo-linux')
      code = await invite()
    }

    // Right code, fingerprint confirmed: in. Typed loosely (lower case, no dash).
    const workerHome = await temp('code-worker-ok')
    expect(await joinWith(code.replace('-', '').toLowerCase(), async () => true, workerHome)).toMatchObject({ ok: true, name: 'demo-linux' })
    expect(await loadPrimary(workerHome)).toMatchObject({ pin, cert, primaryNodeId: 'np', name: 'demo-linux' })
    expect((await loadWorkers(dir)).workers).toMatchObject([{ name: 'demo-linux', nodeId: 'nw' }])
    const usedCode = code
    // Once: the same code again is refused (and the worker is already enrolled).
    expect(await joinWith(code)).toMatchObject({ ok: false })
    await revokeWorker(dir, 'demo-linux')

    // Wrong code refused; a not-a-code is refused without asking the network.
    code = await invite()
    expect(await joinWith('ZZZ-ZZZZ')).toMatchObject({ ok: false, error: expect.stringContaining('wrong') })
    sent.length = 0
    expect(await joinWith('hello')).toMatchObject({ ok: false, error: expect.stringContaining('not a join code') })
    expect(sent).toEqual([])
    // The count is in the file, so it survives a restart: one wrong so far.
    expect((await loadWorkers(dir)).invites[0]!.fails).toBe(1)
    // Brute force: five wrong codes in all withdraw the invite, so even the right one fails after.
    for (let k = 0; k < 4; k++) await joinWith('ZZZ-ZZZZ')
    expect((await loadWorkers(dir)).invites).toEqual([])
    expect(await joinWith(code)).toMatchObject({ ok: false })
    expect((await loadWorkers(dir)).workers).toEqual([])

    // Expired: made an hour and a minute ago.
    code = await invite(now - INVITE_TTL_MS - 60_000)
    expect(await joinWith(code)).toMatchObject({ ok: false, error: expect.stringContaining('wrong, used, expired or revoked') })

    // Never in a log, either side.
    const text = logs.join('\n') + await readFile(workerManageLogPath(workerHome), 'utf8')
    expect(text).not.toContain(usedCode)
    expect(text).not.toContain(usedCode.replace('-', ''))
    expect(text).not.toContain('ZZZ')
    expect(text).toContain("WORKER JOINED: 'demo-linux'")
  })

  test('happy path over a fake network with an injected clock; expired, used and revoked links refused; a stale clock refused', async () => {
    const home = await authHome(true)
    const dir = authDir(home)
    let now = 1_800_000_000_000
    const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null })
    const identify = createNodeIdentifier(primaryNet)
    const logs: string[] = []
    const gate = createGate({
      authDirPath: dir, peerAccess: { trustLoopback: true }, loginOnly: { cidrs: [] },
      verifyHost: async () => ({ kind: 'unknown' }),
      verifyWorker: createWorkerVerifier(dir, identify, { now: () => now, log: l => { logs.push(l) } }),
      tokenOf: () => undefined, logRefusal: () => {}, log: l => { logs.push(l) },
    })
    // The network: every call arrives at the primary's gate and routes from the worker's address.
    const reached: string[] = []
    const net = async (url: string, init?: RequestInit) => {
      const req = new Request(url, init)
      const u = new URL(req.url)
      reached.push(`${req.method} ${u.pathname}`)
      const g = await gate(req, u, '100.64.0.2')
      if ('response' in g) return g.response
      return (await jobRoutes(req, u, { ...g, peerIp: '100.64.0.2' }, { seeyouraiHome: home, jobs, identify, now: () => now, log: l => { logs.push(l) } })) ?? new Response('not found', { status: 404 })
    }
    const { cert, pin } = await ensureWorkerCert(dir)
    const probe = async (_url: string, want: string) => (want === pin ? { cert } : { error: 'wrong pin' })
    const workerNet = tailnet(WORKER, [PRIMARY])
    const link = async (o: { at?: number } = {}) => {
      const inv = await createInvite(dir, 'demo-linux', o.at ?? now)
      if (!inv.ok) throw new Error(inv.error)
      return formatJoinLink({ url: 'https://100.64.0.1:4303', pin, token: inv.token, name: 'demo-linux' })
    }
    const join_ = async (l: string) => joinPrimary(l, { home: await temp('fake-net'), tailnet: workerNet, fetch: net, probe, now: () => now })

    // Expired: made an hour and a minute ago.
    expect(await join_(await link({ at: now - INVITE_TTL_MS - 60_000 }))).toMatchObject({ ok: false, error: expect.stringContaining('wrong, used, expired or revoked') })
    // Revoked before use.
    const revoked = await link()
    expect(await cancelInvite(dir, 'demo-linux', now)).toBe(true)
    expect(await join_(revoked)).toMatchObject({ ok: false, error: expect.stringContaining('wrong, used, expired or revoked') })
    // The happy path.
    const good = await link()
    const workerHome = await temp('fake-net-worker')
    const r = await joinPrimary(good, { home: workerHome, tailnet: workerNet, fetch: net, probe, now: () => now })
    expect(r).toMatchObject({ ok: true, name: 'demo-linux', url: 'https://100.64.0.1:4303' })
    const p = (await loadPrimary(workerHome))!
    expect(p).toMatchObject({ url: 'https://100.64.0.1:4303', pin, cert, primaryNodeId: 'np', name: 'demo-linux', joinedAt: now })
    expect((await loadWorkers(dir)).workers).toMatchObject([{ name: 'demo-linux', nodeId: 'nw' }])
    expect(await readFile(workerManageLogPath(workerHome), 'utf8')).toContain(`joined https://100.64.0.1:4303 as 'demo-linux' (certificate ${pin})`)
    expect(logs.join('\n')).toContain("WORKER JOINED: 'demo-linux'")
    // Used: refused.
    expect(await join_(good)).toMatchObject({ ok: false, error: expect.stringContaining('wrong, used, expired or revoked') })
    // Signed calls work; the same token from a worker whose clock is ten minutes off does not.
    expect((await primaryFetch(p, net, () => now)(`${p.url}/api/worker/next`)).status).toBe(204)
    expect((await primaryFetch(p, net, () => now - 10 * 60_000)(`${p.url}/api/worker/next`)).status).toBe(401)
    expect(logs.join('\n')).toContain('signature stale')
    // A token without the worker's key: refused.
    const bare = await net(`${p.url}/api/worker/next`, { headers: { authorization: `Bearer ${p.token}` } })
    expect(bare.status).toBe(401)
    expect(reached.filter(x => x.endsWith('/enroll'))).toHaveLength(4)
  })
})

// ------------------------------------------------------------------ who may add a worker

describe('Add worker: only the owner’s full signed-in session, from any device', () => {
  const owner = { access: 'full' as const, via: 'session' as const, signIn: true, scope: 'owner' as const, peerIp: '100.64.0.7' }
  async function rig() {
    const home = await authHome(true)
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => null })
    const joined: string[] = []
    const workerService = {
      status: async () => ({ joined: null, paused: false, running: false, currentJob: null, lastError: null }),
      start: async () => ({ ok: true as const }), stop: async () => {},
      join: async (link: string) => { joined.push(link); return { ok: true as const, name: 'worker-box', url: 'https://100.64.0.1:4303' } },
    }
    const call = async (path: string, ctx: object, b: object = {}) => {
      const req = new Request(`http://100.64.0.1:4300${path}`, { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } })
      const res = (await jobRoutes(req, new URL(req.url), ctx, { seeyouraiHome: home, jobs, identify: createNodeIdentifier(primaryNet), workerEndpoint: ENDPOINT, workerService, log: () => {} }))!
      return { status: res.status, body: await res.json() as Record<string, unknown> }
    }
    return { home, call, joined }
  }

  test('refused for a limited device, this machine’s programs, the network alone, a bot; the owner gets a link', async () => {
    const r = await rig()
    for (const [who, ctx] of [
      ['No Terminal device', { ...owner, scope: 'no-terminal' }],
      ['Chat only device', { ...owner, scope: 'chat' }],
      ['this machine (a bot)', { access: 'full', via: 'loopback', signIn: true }],
      ['sign-in off', { access: 'full', via: 'perimeter', signIn: false }],
      ['another computer', { access: 'host', via: 'host', signIn: true }],
    ] as const) {
      expect([who, (await r.call('/api/workers/invite', ctx, { name: 'demo-linux' })).status]).toEqual([who, 403])
    }
    expect((await loadWorkers(authDir(r.home))).invites).toEqual([])
    const made = await r.call('/api/workers/invite', owner, { name: 'demo-linux' })
    expect(made.status).toBe(200)
    expect(made.body).toMatchObject({ name: 'demo-linux', link: expect.stringMatching(/^seeyourai:\/\/join\?/), command: expect.stringContaining('seeyourai worker join') })
    // Listed as pending; withdrawn only by the owner.
    expect((await loadWorkers(authDir(r.home))).invites.map(i => i.name)).toEqual(['demo-linux'])
    expect((await r.call('/api/workers/demo-linux/cancel-invite', { ...owner, scope: 'no-terminal' })).status).toBe(403)
    expect((await r.call('/api/workers/demo-linux/cancel-invite', owner)).status).toBe(200)
    expect((await r.call('/api/workers/demo-linux/cancel-invite', owner)).status).toBe(404)
    expect((await loadWorkers(authDir(r.home))).invites).toEqual([])
  })

  test('the worker’s setup page joins with the owner’s session only, never a program on that computer', async () => {
    const r = await rig()
    const link = formatJoinLink({ url: 'https://100.64.0.1:4303', pin: `sha256-${'A'.repeat(43)}`, token: `syaj_${'B'.repeat(43)}`, name: 'worker-box' })
    expect((await r.call('/api/worker-service/join', { access: 'full', via: 'loopback', signIn: false }, { link })).status).toBe(403)
    expect((await r.call('/api/worker-service/join', { ...owner, scope: 'no-terminal' }, { link })).status).toBe(403)
    expect(r.joined).toEqual([])
    const ok = await r.call('/api/worker-service/join', { ...owner, signIn: false }, { link })
    expect(ok).toMatchObject({ status: 200, body: { ok: true, name: 'worker-box' } })
    expect(r.joined).toEqual([link])
  })
})

// ------------------------------------------------------------------ the gate

describe('what a worker token opens', () => {
  async function gateRig(signIn: boolean) {
    const home = await authHome(signIn)
    const dir = authDir(home)
    const inv = await createInvite(dir, 'worker-box')
    if (!inv.ok) throw new Error(inv.error)
    const r = await consumeInvite(dir, inv.token, { nodeId: 'nw', publicKey: KEY.publicKey })
    if (!r.ok) throw new Error(r.error)
    const logs: string[] = []
    const gate = createGate({
      authDirPath: dir,
      peerAccess: { trustLoopback: true },
      loginOnly: { cidrs: [] },
      verifyHost: async () => ({ kind: 'unknown' }),
      verifyWorker: createWorkerVerifier(dir, createNodeIdentifier(primaryNet), { log: l => { logs.push(l) } }),
      tokenOf: req => /sya_session=([^;]+)/.exec(req.headers.get('cookie') ?? '')?.[1],
      logRefusal: () => {},
      log: l => { logs.push(l) },
    })
    const call = async (peer: string, path: string, token: string | null = r.token, method = 'GET', sign = true) => {
      const headers = { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(sign ? signWorkerRequest(KEY.privateKey, method, path, '', Date.now()) : {}) }
      const req = new Request(`https://100.64.0.1:4303${path}`, { method, headers })
      const g = await gate(req, new URL(req.url), peer)
      return 'response' in g ? g.response.status : `${g.access}/${g.via}${g.worker ? `/${g.worker.name}` : ''}`
    }
    return { dir, token: r.token, call, logs, gate }
  }

  test('its own routes, from its own machine', async () => {
    const g = await gateRig(true)
    expect(await g.call('100.64.0.2', '/api/worker/next')).toBe('worker/worker/worker-box')
    expect(await g.call('::ffff:100.64.0.2', '/api/worker/jobs/j-abc123/events', g.token, 'POST')).toBe('worker/worker/worker-box')
  })

  test('a call with a body of no declared length (chunked) is refused before any of it is read', async () => {
    const g = await gateRig(true)
    const path = '/api/worker/jobs/j-abc123/events'
    const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('x'.repeat(1000))); c.close() } })
    const req = new Request(`https://100.64.0.1:4303${path}`, {
      method: 'POST', body: stream, duplex: 'half',
      headers: { authorization: `Bearer ${g.token}`, ...signWorkerRequest(KEY.privateKey, 'POST', path, '', Date.now()) },
    } as RequestInit)
    expect(req.headers.get('content-length')).toBeNull()
    const r = await g.gate(req, new URL(req.url), '100.64.0.2')
    expect('response' in r ? r.response.status : 'passed').toBe(401)
    expect(g.logs.some(l => l.includes('no content-length'))).toBe(true)
  })

  test('nothing else: every other route still needs sign-in, token or not', async () => {
    const g = await gateRig(true)
    for (const p of ['/api/mail', '/api/bot/helperbot/config', '/api/chat/helperbot/threads', '/api/jobs', '/api/workers', '/api/workers/invite', '/api/fleet', '/'])
      expect([p, await g.call('100.64.0.2', p)]).toEqual([p, 401])
  })

  test('refused: unsigned, signed by another key, replayed', async () => {
    const g = await gateRig(true)
    expect(await g.call('100.64.0.2', '/api/worker/next', g.token, 'GET', false)).toBe(401)
    const other = newWorkerKeys()
    const forged = new Request('https://100.64.0.1:4303/api/worker/next', { headers: { authorization: `Bearer ${g.token}`, ...signWorkerRequest(other.privateKey, 'GET', '/api/worker/next', '', Date.now()) } })
    expect('response' in (await g.gate(forged, new URL(forged.url), '100.64.0.2'))).toBe(true)
    const once = { authorization: `Bearer ${g.token}`, ...signWorkerRequest(KEY.privateKey, 'GET', '/api/worker/next', '', Date.now()) }
    const first = new Request('https://100.64.0.1:4303/api/worker/next', { headers: once })
    expect('response' in (await g.gate(first, new URL(first.url), '100.64.0.2'))).toBe(false)
    const again = new Request('https://100.64.0.1:4303/api/worker/next', { headers: once })
    expect('response' in (await g.gate(again, new URL(again.url), '100.64.0.2'))).toBe(true)
    expect(g.logs.join('\n')).toContain('signature replayed')
  })

  test('refused: another machine with the token, a wrong token, no token, after revoke', async () => {
    const g = await gateRig(true)
    for (const ip of ['100.64.0.3', '100.64.0.4', '100.64.0.5', '100.64.0.1', '127.0.0.1']) expect([ip, await g.call(ip, '/api/worker/next')]).toEqual([ip, 401])
    expect(await g.call('100.64.0.2', '/api/worker/next', `${WORKER_TOKEN_PREFIX}nope`)).toBe(401)
    expect(await g.call('100.64.0.2', '/api/worker/next', null)).toBe(401)
    expect(await g.call('100.64.0.2', '/api/worker/next', 'sya_session_or_app')).toBe(401)
    await revokeWorker(g.dir, 'worker-box')
    expect(await g.call('100.64.0.2', '/api/worker/next')).toBe(401)
    expect(g.logs.join('\n')).toContain('WORKER REFUSED')
  })

  test('a signed-in session is not a worker either: worker routes need the token', async () => {
    const g = await gateRig(true)
    const s = await createSession(g.dir, 'test')
    const req = new Request('http://100.64.0.1:4300/api/worker/next', { headers: { cookie: `sya_session=${s}` } })
    const home = join(g.dir, '..')
    const res = await jobRoutes(req, new URL(req.url), { access: 'full', via: 'session', peerIp: '100.64.0.2' }, { seeyouraiHome: home, jobs: createJobService({ home, authDirPath: g.dir, botDir: async () => null }), identify: createNodeIdentifier(primaryNet) })
    expect(res!.status).toBe(401)
  })

  test('the routes answer a worker on its own paths only', async () => {
    const home = await authHome(true)
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => null })
    for (const p of ['/api/jobs', '/api/workers', '/api/mail']) {
      const req = new Request(`http://100.64.0.1:4300${p}`)
      expect([p, (await jobRoutes(req, new URL(req.url), { access: 'worker', via: 'worker', worker: { name: 'worker-box', tokenHash: 'example' } }, { seeyouraiHome: home, jobs, identify: createNodeIdentifier(primaryNet) }))?.status]).toEqual([p, 403])
    }
  })

  test('long polls are held past Bun’s 10 s', () => {
    const at = (m: string, p: string) => holdSeconds(m, new URL(`http://x${p}`))
    expect(at('GET', '/api/worker/next?wait=25')).toBeGreaterThan(25)
    expect(at('GET', '/api/jobs/j-abc123/events?after=3&wait=25')).toBeGreaterThan(25)
    expect(at('GET', '/api/worker/next')).toBeNull()
    expect(at('POST', '/api/worker/next?wait=25')).toBeNull()
  })
})

// ------------------------------------------------------------------ the job's command

describe('how a job runs', () => {
  test('the command line: one-off, no channels, no MCP, no plugins, nobody to ask', () => {
    const a = jobArgs('/opt/claude', '/w/jobs/j-abc123.settings.json')
    expect(a.slice(0, 2)).toEqual(['/opt/claude', '-p'])
    for (const f of ['--strict-mcp-config', '--no-session-persistence', '--no-chrome']) expect(a).toContain(f)
    expect(a).not.toContain('--safe-mode') // it would drop the job's own tool server
    expect(a[a.indexOf('--mcp-config') + 1]).toBe('{"mcpServers":{}}')
    expect(a[a.indexOf('--setting-sources') + 1]).toBe('')
    expect(a[a.indexOf('--settings') + 1]).toBe('/w/jobs/j-abc123.settings.json')
    expect(a[a.indexOf('--tools') + 1]).toBe(JOB_TOOLS)
    expect(a[a.indexOf('--permission-mode') + 1]).toBe('dontAsk')
    expect(a[a.indexOf('--output-format') + 1]).toBe('stream-json')
    for (const f of ['--channels', '--dangerously-skip-permissions', '--dangerously-load-development-channels', '--remote-control', '--resume', '--continue', '--add-dir'])
      expect(a.some(x => x.startsWith(f))).toBe(false)
    expect(JOB_TOOLS.split(',')).not.toContain('WebFetch')
  })

  test('the environment is an allowlist: no bot tokens, seeyourai settings, GitHub login or API key', () => {
    const env = jobEnv({
      HOME: '/home/alex', PATH: '/usr/bin', USER: 'alex', LANG: 'en_US.UTF-8',
      TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '1', TELEGRAM_STATE_DIR: '/s', SEEYOURAI_HOME: '/h', SEEYOURAI_PORT: '4390', SEEYOURAI_ANYTHING_NEW: 'x',
      GH_TOKEN: 'g', GITHUB_TOKEN: 'g', ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'http://evil.example', ANTHROPIC_AUTH_TOKEN: 'a',
      BOT_NAME: 'helperbot', BOT_DIR: '/b', NOTIFY_CMD: 'x', TMUX: '/t', TMUX_PANE: '%1', SSH_AUTH_SOCK: '/agent', AWS_SECRET_ACCESS_KEY: 's', OPENAI_API_KEY: 'o',
    })
    expect(Object.keys(env).sort()).toEqual(['CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', 'DISABLE_AUTOUPDATER', 'GIT_AUTHOR_EMAIL', 'GIT_AUTHOR_NAME', 'GIT_COMMITTER_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_KEY_1', 'GIT_CONFIG_KEY_2', 'GIT_CONFIG_NOSYSTEM', 'GIT_CONFIG_VALUE_0', 'GIT_CONFIG_VALUE_1', 'GIT_CONFIG_VALUE_2', 'HOME', 'LANG', 'PATH', 'SHLVL', 'USER'])
  })

  test('settings: the sandbox is required, writes only in the job folder, private places unreadable', () => {
    const jobDir = '/w/home/jobs/j-abc123'
    const priv = privatePlaces({
      jobDir, userHome: '/w', seeyouraiHome: '/w/home', homeEntries: ['auth', 'bots', 'jobs', 'channels', 'worker'], botDirs: ['/w/bots/helperbot', '/w/home'],
    })
    expect(priv).toEqual(expect.arrayContaining(['/w/home/auth', '/w/home/bots', '/w/home/channels', '/w/home/worker', '/w/.ssh', '/w/.claude', '/w/.config', '/w/bots/helperbot']))
    // Never the jobs folder, nor anything that holds the job (deny wins over allow).
    expect(priv).toEqual(expect.arrayContaining(['/w/.grok', '/w/.codex']))
    expect(privatePlaces({ jobDir, userHome: '/w', seeyouraiHome: '/w/home', homeEntries: [], botDirs: [], tmuxDirs: ['/private/tmp/tmux-501'] })).toContain('/private/tmp/tmux-501')
    expect(tmuxSocketDirs({ uid: 501, platform: 'darwin' })).toEqual(['/private/tmp/tmux-501'])
    expect(tmuxSocketDirs({ uid: 7, platform: 'linux', tmuxTmpdir: '/x/t/' })).toEqual(['/tmp/tmux-7', '/x/t/tmux-7'])
    expect(priv).not.toContain('/w/home/jobs')
    expect(priv).not.toContain('/w/home')
    expect(priv).not.toContain('/w')
    const s = jobSettings({ jobDir, privateDirs: priv }) as { permissions: { allow: string[]; deny: string[]; defaultMode: string }; sandbox: Record<string, unknown> & { filesystem: { allowWrite: string[]; denyRead: string[] } } }
    expect(s.sandbox).toMatchObject({ enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, autoAllowBashIfSandboxed: true })
    expect(s.sandbox.filesystem.allowWrite).toEqual([jobDir])
    expect(s.sandbox.filesystem.denyRead).toEqual(priv)
    expect(s.permissions.defaultMode).toBe('dontAsk')
    expect(s.permissions.allow).toContain('Write(//w/home/jobs/j-abc123/**)')
    expect(s.permissions.deny).toContain('Read(//w/home/auth/**)')
    expect(s.permissions.deny).toContain('Read(//w/.ssh/**)')
  })
})

// ------------------------------------------------------------------ cleanup

describe('a job folder is removed exactly, and nothing else ever', () => {
  test('made fresh, removed with what is in it; a link inside is removed, not followed', async () => {
    const home = await temp('ws')
    const outside = join(home, 'outside')
    await mkdir(outside)
    await writeFile(join(outside, 'keep.txt'), 'keep')
    const dir = await makeJobDir(home, 'j-abc123')
    expect(dir).toBe(join(await realpath(home), 'jobs', 'j-abc123'))
    await expect(makeJobDir(home, 'j-abc123')).rejects.toThrow()
    await mkdir(join(dir, 'src', 'deep'), { recursive: true })
    await writeFile(join(dir, 'src', 'deep', 'a.txt'), 'x')
    await symlink(outside, join(dir, 'link-out'))
    expect(await removeJobDir(home, 'j-abc123', [])).toEqual({ removed: true })
    expect(await stat(dir).catch(() => null)).toBeNull()
    expect(await readFile(join(outside, 'keep.txt'), 'utf8')).toBe('keep')
  })

  test('refused: not a job id, a symlink, a symlinked jobs folder, a file, a bot folder, a bot state folder', async () => {
    const home = await temp('ws')
    const victim = join(home, 'victim')
    await mkdir(victim)
    await writeFile(join(victim, 'keep.txt'), 'keep')
    await mkdir(join(home, 'jobs'))
    for (const id of ['../victim', 'j-abc123/../../victim', '', '.', 'j-ABC123', 'victim']) expect([id, (await removeJobDir(home, id, [])).removed]).toEqual([id, false])
    await symlink(victim, join(home, 'jobs', 'j-link01'))
    expect(await removeJobDir(home, 'j-link01', [])).toMatchObject({ removed: false, why: expect.stringContaining('symlink') })
    await writeFile(join(home, 'jobs', 'j-file01'), 'x')
    expect(await removeJobDir(home, 'j-file01', [])).toMatchObject({ removed: false, why: expect.stringContaining('not a folder') })
    const asBot = await makeJobDir(home, 'j-bot001')
    expect(await removeJobDir(home, 'j-bot001', [asBot])).toMatchObject({ removed: false, why: expect.stringContaining("agent's folder") })
    expect(await removeJobDir(home, 'j-bot001', [join(asBot, 'inner')])).toMatchObject({ removed: false })
    expect(await removeJobDir(home, 'j-bot001', [join(home, 'jobs')])).toMatchObject({ removed: false })
    const st = await makeJobDir(home, 'j-state1')
    await mkdir(join(st, '.watchdog'))
    expect(await removeJobDir(home, 'j-state1', [])).toMatchObject({ removed: false, why: expect.stringContaining('.watchdog') })
    expect(await removeJobDir(home, 'j-none01', [])).toMatchObject({ removed: false, why: 'not there' })
    // The jobs folder itself a symlink: nothing in it is removed.
    const home2 = await temp('ws2')
    await mkdir(join(victim, 'j-abc123'))
    await symlink(victim, join(home2, 'jobs'))
    expect(await removeJobDir(home2, 'j-abc123', [])).toMatchObject({ removed: false, why: expect.stringContaining('symlink') })
    expect(await stat(join(victim, 'j-abc123')).then(() => true)).toBe(true)
    expect(await readFile(join(victim, 'keep.txt'), 'utf8')).toBe('keep')
    expect((await readdir(join(home, 'jobs'))).sort()).toEqual(['j-bot001', 'j-file01', 'j-link01', 'j-state1'])
  })
})

// ------------------------------------------------------------------ the card, through the service

/** What is written on a card: its notes (comments), each with who wrote it. */
const notesOf = (t: { comments: { author: string; body: string }[] }) => t.comments.map(c => `${c.author}: ${c.body}`).join('\n')

async function botWithCard(home: string, bot = 'helperbot') {
  const botDir = join(home, 'brains', bot)
  await mkdir(botDir, { recursive: true })
  await changeBoard(botDir, { action: 'add', title: 'Fix the login page', description: 'It fails on a phone.' }, new Date(1_700_000_000_000))
  const board = await loadBoard(botDir, bot)
  return { botDir, card: board.tasks[0]! }
}

async function enrolled(home: string) {
  const inv = await createInvite(authDir(home), 'worker-box')
  if (!inv.ok) throw new Error(inv.error)
  const r = await consumeInvite(authDir(home), inv.token, { nodeId: 'nw', publicKey: KEY.publicKey })
  if (!r.ok) throw new Error(r.error)
}

describe('the card a job came from', () => {
  test('notes and links signed by the job, rate-limited, never a move; a restarted daemon writes nothing twice', async () => {
    const home = await authHome(true)
    await enrolled(home)
    const { botDir, card } = await botWithCard(home)
    const clock = { t: 1_700_000_100_000 }
    const svc = (): JobService => createJobService({ home, authDirPath: authDir(home), botDir: async b => (b === 'helperbot' ? botDir : null), now: () => clock.t, log: () => {} })
    let jobs = svc()
    const made = await jobs.create({ worker: 'worker-box', prompt: 'do it', card: { bot: 'helperbot', id: card.id } })
    if (!made.ok) throw new Error(made.error)
    const got = await jobs.claimNext('worker-box')
    expect(got?.job.id).toBe(made.job.id)
    // One job at a time: nothing more while this one is open.
    await jobs.create({ worker: 'worker-box', prompt: 'second' })
    expect(await jobs.claimNext('worker-box')).toBeNull()
    const id = made.job.id
    const key = got!.jobKey
    expect(await jobs.report(id, 'worker-box', 'wrong', 1, [])).toMatchObject({ ok: false, status: 403 })
    expect(await jobs.report(id, 'other-box', key, 1, [])).toMatchObject({ ok: false, status: 404 })
    clock.t += NOTE_EVERY_MS
    await jobs.report(id, 'worker-box', key, 1, [{ type: 'note', text: 'Reading the code' }, { type: 'progress', text: 'Let me look' }, { type: 'tool', text: 'Bash' }])
    clock.t += 1000
    await jobs.report(id, 'worker-box', key, 2, [{ type: 'note', text: 'Found it' }, { type: 'link', url: 'https://example.com/pr/12', label: 'the PR' }])
    // The same batch again (a retry) adds nothing.
    await jobs.report(id, 'worker-box', key, 2, [{ type: 'note', text: 'Found it' }])
    let task = (await loadBoard(botDir, 'helperbot')).tasks[0]!
    expect(notesOf(task)).toContain('Started on worker-box, job ' + id)
    expect(notesOf(task)).toContain('Reading the code')
    expect(notesOf(task)).not.toContain('Found it') // waiting out the minute
    expect(notesOf(task)).not.toContain('Bash')
    expect(notesOf(task)).not.toContain('Let me look') // progress stays in the job log
    // The daemon restarts: a new service over the same files.
    jobs = svc()
    await jobs.sweepAll()
    await jobs.sweepAll()
    clock.t += NOTE_EVERY_MS
    await jobs.sweepAll()
    task = (await loadBoard(botDir, 'helperbot')).tasks[0]!
    expect(notesOf(task).split('Found it').length).toBe(2)
    expect(task.links).toEqual([{ url: 'https://example.com/pr/12', label: 'the PR' }])
    const f = await jobs.finish(id, 'worker-box', key, { status: 'done', result: 'Opened the PR.', exitCode: 0 })
    expect(f).toMatchObject({ ok: true, job: { status: 'done' } })
    await jobs.sweepAll()
    jobs = svc()
    await jobs.sweepAll()
    task = (await loadBoard(botDir, 'helperbot')).tasks[0]!
    expect(notesOf(task).split('proposes this card is done').length).toBe(2)
    expect(notesOf(task).split('Started on worker-box').length).toBe(2)
    expect(notesOf(task)).toContain(`Full log: seeyourai job logs ${id}`)
    expect(task.comments.every(c => c.author === `job ${id} on worker-box`)).toBe(true)
    expect(task.status).toBe(card.status)
    expect(task.assignee).toEqual(card.assignee)
    // The worker cannot write anything after the end.
    expect(await jobs.report(id, 'worker-box', key, 9, [{ type: 'progress', text: 'more' }])).toMatchObject({ ok: true, job: { cancel: true } })
    expect(await jobs.finish(id, 'worker-box', key, { status: 'done' })).toMatchObject({ ok: false })
  })

  test('a finished job writes its usage to the board ledger once', async () => {
    const home = await authHome(true)
    await enrolled(home)
    const { botDir, card } = await botWithCard(home)
    const clock = { t: 1_700_000_100_000 }
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async b => (b === 'helperbot' ? botDir : null), now: () => clock.t, log: () => {} })
    const made = await jobs.create({ worker: 'worker-box', prompt: 'do it', card: { bot: 'helperbot', id: card.id } })
    if (!made.ok) throw new Error(made.error)
    const got = await jobs.claimNext('worker-box')
    await jobs.finish(made.job.id, 'worker-box', got!.jobKey, { status: 'done', result: 'ok', exitCode: 0, costUsd: 0.25, tokens: { input: 1000, output: 200 } })
    await jobs.sweepAll()
    await jobs.sweepAll()
    expect(await cardUsage(botDir, card.id)).toMatchObject({ slices: 1, costUsd: 0.25, totalTokens: 1200 })
  })

  test('a job whose card was closed before it settled still writes its usage', async () => {
    const home = await authHome(true)
    await enrolled(home)
    const { botDir, card } = await botWithCard(home)
    const clock = { t: 1_700_000_100_000 }
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async b => (b === 'helperbot' ? botDir : null), now: () => clock.t, log: () => {} })
    const made = await jobs.create({ worker: 'worker-box', prompt: 'do it', card: { bot: 'helperbot', id: card.id } })
    if (!made.ok) throw new Error(made.error)
    const got = await jobs.claimNext('worker-box')
    const file = join(home, 'jobs', `${made.job.id}.json`)
    const rec = JSON.parse(await Bun.file(file).text())
    rec.card.closed = true
    await Bun.write(file, JSON.stringify(rec))
    await jobs.finish(made.job.id, 'worker-box', got!.jobKey, { status: 'done', result: 'ok', exitCode: 0, costUsd: 0.25, tokens: { input: 1000, output: 200 } })
    await jobs.sweepAll()
    await jobs.sweepAll()
    expect(await cardUsage(botDir, card.id)).toMatchObject({ slices: 1, costUsd: 0.25 })
  })

  test('a lost worker ends a job that may not start again, and says so on the card', async () => {
    const home = await authHome(true)
    await enrolled(home)
    const { botDir, card } = await botWithCard(home)
    const clock = { t: 1_700_000_100_000 }
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => botDir, now: () => clock.t, log: () => {} })
    const made = await jobs.create({ worker: 'worker-box', prompt: 'do it', allowHosts: ['example.com'], card: { bot: 'helperbot', id: card.id } })
    if (!made.ok) throw new Error(made.error)
    await jobs.claimNext('worker-box')
    clock.t += 61_000
    await jobs.sweepAll()
    expect(await jobs.get(made.job.id)).toMatchObject({ status: 'failed', reason: 'the worker disconnected; it was not started again by itself: it was given network hosts, and what it did there must not happen twice' })
    expect(notesOf((await loadBoard(botDir, 'helperbot')).tasks[0]!)).toContain('failed (the worker disconnected; it was not started again by itself:')
  })

  test('a job for a worker that is not enrolled is refused', async () => {
    const home = await authHome(true)
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => null })
    expect(await jobs.create({ worker: 'worker-box', prompt: 'x' })).toMatchObject({ ok: false, status: 404 })
  })
})

// ------------------------------------------------------------------ end to end

const fakeVoice = {
  config: {}, availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
  transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0,
} as unknown as VoiceService

/** A stand-in for `claude -p --output-format stream-json`: records what it was given, prints a few lines. */
async function fakeClaude(dir: string): Promise<string> {
  const p = join(dir, 'fake-claude')
  await writeFile(p, `#!/bin/bash
SEEN=${JSON.stringify(dir)}
# A job that reads its inbox is sent its prompt as one stream-json turn, with the input left open: take that line (or all of a plain prompt).
IFS= read -r PROMPT || true
{ printf 'ARG:%s\\n' "$@"; echo "PWD:$(pwd)"; env | sed 's/^/ENV:/'; echo "PROMPT:$PROMPT"; } > "$SEEN/seen.tmp" && mv "$SEEN/seen.tmp" "$SEEN/seen.txt"
case "$PROMPT" in
  *HANG*)
    sleep 600 &
    echo $! > "$SEEN/child.pid"
    echo $$ > "$SEEN/main.pid"
    ;;
esac
echo '{"type":"system","subtype":"init","mcp_servers":[{"name":"job","status":"connected"}],"plugins":[],"tools":["Bash","mcp__job__ask"],"skills":[],"slash_commands":[],"agents":[],"sandbox_enabled":true,"permissionMode":"dontAsk","apiKeySource":"ANTHROPIC_API_KEY","claude_code_version":"2.1.341"}'
echo '{"type":"assistant","message":{"content":[{"type":"text","text":"Reading the card"}]}}'
echo '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"ls"}}]}}'
echo made > made-here.txt
case "$PROMPT" in *HANG*) wait ;; esac
echo '{"type":"result","subtype":"success","is_error":false,"result":"Done. Opened https://example.com/pr/42 for review."}'
`)
  await chmod(p, 0o755)
  return p
}

const alive = (pid: number) => {
  try { process.kill(pid, 0) } catch { return false }
  // Killed but not yet reaped by launchd/init: a zombie is not running.
  const st = Bun.spawnSync(['ps', '-o', 'stat=', '-p', String(pid)]).stdout.toString().trim()
  return st !== '' && !st.startsWith('Z')
}

interface E2E {
  url: string
  port: number
  /** The primary's worker port (https, its own certificate). */
  workerPort: number
  home: string
  workerHome: string
  botDir: string
  cardId: string
  scratch: string
  jobs: JobService
  out: string[]
  job: (args: string[]) => Promise<number>
  worker: (args: string[]) => Promise<number>
  /** runWorker with a heartbeat the test drives, and every state change recorded. */
  start: (o?: Partial<RunDeps>) => { done: Promise<Awaited<ReturnType<typeof runWorker>>>; beat: () => void; until: (state: string) => Promise<void>; states: string[] }
}

async function withPair(fn: (h: E2E) => Promise<void>, extra: (home: string) => Partial<DaemonOpts> = () => ({})) {
  const home = await temp('primary')
  const workerHome = await temp('worker')
  const scratch = await temp('scratch')
  await mkdir(join(home, 'bots'), { recursive: true })
  const botDir = join(home, 'brains', 'helperbot')
  await mkdir(botDir, { recursive: true })
  await writeFile(join(botDir, 'CLAUDE.md'), '# helperbot\n')
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n`)
  await changeBoard(botDir, { action: 'add', title: 'Fix the login page', description: 'It fails on a phone.' }, new Date())
  const cardId = (await loadBoard(botDir, 'helperbot')).tasks[0]!.id
  await authSetPassword('correct horse battery', { seeyouraiHome: home })
  const ap = join(home, 'auth', 'auth.json')
  await writeFile(ap, JSON.stringify({ ...JSON.parse(await readFile(ap, 'utf8')), enforce: true }))

  // The daemon sees the worker at 127.0.0.1; the worker sees the primary there.
  const daemonNet = tailnet(PRIMARY, [{ ...WORKER, ips: ['127.0.0.1'] }])
  const workerNet = tailnet({ ...WORKER, ips: ['100.64.0.2'] }, [{ ...PRIMARY, ips: ['127.0.0.1'] }])
  const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async b => (b === 'helperbot' ? botDir : null), log: () => {} })
  const logs: string[] = []
  const err = spyOn(console, 'error').mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(' ')) })
  const write = spyOn(process.stderr, 'write').mockImplementation(((c: unknown) => { logs.push(String(c)); return true }) as typeof process.stderr.write)
  const s = await startDaemon({ log: () => {},
    port: 0, hostname: '127.0.0.1', botsDir: join(home, 'bots'), seeyouraiHome: home, hasSession: async () => false, version: 'test',
    tlsAutoRenew: false, voice: fakeVoice, appApiPort: null, ownerName: null, remotePeers: async () => [],
    deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
    tailnet: daemonNet, jobs, jobSweepMs: 3_600_000, workerPort: 0, ...extra(home),
  } as DaemonOpts)
  const out: string[] = []
  const claudeBin = await fakeClaude(scratch)
  const h: E2E = {
    url: `http://127.0.0.1:${s.port}`, port: s.port, workerPort: s.workerPort!, home, workerHome, botDir, cardId, scratch, jobs, out,
    job: args => runJobCli(args, { home, port: s.port, env: {}, cwd: home, write: x => { out.push(x) }, writeErr: () => {}, owner: async () => 'ours', waitS: 2 }),
    worker: args => runWorkerCli(args, { port: s.port, workerPort: s.workerPort, terminal: { isTTY: true, ask: async () => 'correct horse battery' }, home: args[0] === 'join' || args[0] === 'leave' || args[0] === 'run' ? workerHome : home, tailnet: args[0] === 'join' || args[0] === 'run' ? workerNet : daemonNet, ownerCheck: async () => null, write: x => { out.push(x) } }),
    start: (o = {}) => {
      let beatFn: () => void = () => {}
      const states: string[] = []
      const waiters: { state: string; go: () => void }[] = []
      const done = runWorker({
        home: workerHome, tailnet: workerNet, claudeBin, userHome: scratch, botDirs: [],
        env: { PATH: process.env.PATH, HOME: scratch, TELEGRAM_BOT_TOKEN: 'fake-telegram', SEEYOURAI_HOME: '/nowhere', GH_TOKEN: 'fake-gh', ANTHROPIC_API_KEY: 'fake-key', BOT_NAME: 'helperbot' },
        beat: fn => { beatFn = fn; return () => { beatFn = () => {} } },
        pause: async () => {},
        log: () => {},
        onState: st => {
          states.push(st.state)
          for (const w of waiters.filter(w => w.state === st.state)) w.go()
        },
        maxJobs: 1, waitS: 2,
        // never this computer's own transcripts or Claude settings
        costBuckets: async () => ({}),
        ...o,
      })
      const until = (state: string) => states.includes(state) ? Promise.resolve() : new Promise<void>(go => waiters.push({ state, go }))
      return { done, beat: () => beatFn(), until, states }
    },
  }
  try {
    await fn(h)
  } finally {
    err.mockRestore()
    write.mockRestore()
    s.stop()
  }
}

/** Wait for a condition by yielding to the event loop, with no timer: the test's own timeout ends it if it never holds. */
const yieldUntil = async (ok: () => Promise<boolean>) => { while (!(await ok())) await new Promise(r => setImmediate(r)) }

async function enrolPair(h: E2E) {
  expect(await h.worker(['invite', 'worker-box', '--address', '127.0.0.1'])).toBe(0)
  const link = /\n {4}(seeyourai:\/\/join\?\S+)\n/.exec(h.out.join(''))?.[1]
  expect(link).toBeDefined()
  expect(h.out.join('')).toContain(`seeyourai worker join '${link}'`)
  expect(await h.worker(['join', link!])).toBe(0)
  const p = await loadPrimary(h.workerHome)
  expect(p).toMatchObject({ url: `https://127.0.0.1:${h.workerPort}`, primaryNodeId: 'np', name: 'worker-box', pin: (parseJoinLink(link!) as { pin: string }).pin })
  expect((await stat(join(h.workerHome, 'worker', 'primary.json'))).mode & 0o777).toBe(0o600)
  // The link is spent: a second join (after leaving) is refused.
  await leavePrimary(h.workerHome)
  expect(await h.worker(['join', link!])).toBe(1)
  await writeFile(join(h.workerHome, 'worker', 'primary.json'), JSON.stringify(p), { mode: 0o600 })
  // Worker calls go to the worker port only, and the worker port serves nothing else.
  expect((await fetch(h.url + '/api/worker/next')).status).toBe(404)
  expect((await primaryFetch(p!)(`${p!.url}/api/fleet`)).status).toBe(404)
  h.out.length = 0
}

function exampleAiSetup(now = 0): AiSetup {
  return {
    computer: 'demo-linux', readAt: new Date(now).toISOString(),
    tools: AI_TOOLS.map(id => ({ id, installed: null, signedIn: 'unknown', usage: null, models: [] })),
  }
}

const managementInfo: WorkerInfo = {
  version: '2026.12.1',
  os: { platform: 'Linux', release: '6.8', arch: 'x64' },
  cpuCores: 8,
  memory: { totalBytes: 16 * 1024 ** 3, freeBytes: 8 * 1024 ** 3 },
  disk: { totalBytes: 512 * 1024 ** 3, freeBytes: 128 * 1024 ** 3 },
  harnesses: { claude: true, antigravity: false, grok: true, codex: true, ollama: false },
  aiSetup: exampleAiSetup(1_800_000_000_000),
  agents: [{ name: 'gardenbot', status: 'RUNNING' }],
  uptimeSec: 3600,
  collectedAt: 1_800_000_000_000,
}

describe('the primary instance manages its worker instances', () => {
  needs('listen').test('only an owner session queues and reads management commands; the outbound service executes and audits them', async () => {
    await withPair(async h => {
      await enrolPair(h)
      const primary = (await loadPrimary(h.workerHome))!
      const cookie = `sya_session=${await createSession(authDir(h.home), 'example owner')}`
      const path = '/api/workers/worker-box'
      const call = (suffix: string, method = 'GET', data?: object, owner = true, origin?: string) =>
        fetch(h.url + path + suffix, {
          method, headers: { ...(owner ? { cookie } : {}), ...(origin ? { origin } : {}), 'content-type': 'application/json' },
          ...(data ? { body: JSON.stringify(data) } : {}),
        })
      for (const [path, method] of [['/info', 'POST'], ['/update', 'POST'], ['/restart', 'POST'], ['/agent', 'POST'], ['/commands/c-0000000000', 'GET']] as const) {
        expect((await call(path, method, undefined, false)).status).toBe(403)
      }
      expect((await call('/agent', 'POST', { agent: '../gardenbot', action: 'stop' })).status).toBe(400)
      expect((await call('/info', 'GET', undefined, true, 'https://example.invalid')).status).toBe(405)
      expect((await call('/info', 'POST', {}, true, 'https://example.invalid')).status).toBe(403)
      expect((await call('/info?cached=1')).status).toBe(200)
      expect((await primaryFetch(primary)(primary.url + '/api/worker/commands/next')).status).toBe(204)

      const actions: string[] = []
      const ac = new AbortController()
      const worker = h.start({ signal: ac.signal, now: () => managementInfo.collectedAt, maxJobs: undefined, manage: {
        collectInfo: async () => managementInfo,
        runUpdate: async version => { actions.push(version ? `update ${version}` : 'update'); return { ok: true, oldVersion: '2026.12.1', newVersion: '2026.12.2', updated: true } },
        restartService: async () => { actions.push('restart'); return { ok: true } },
        controlAgent: async (agent, action) => { actions.push(`${action} ${agent}`); return { ok: true, did: [] } },
      } })
      try {
        const info = await call('/info', 'POST', {}, true, h.url)
        expect(info.status).toBe(200)
        expect(await info.json()).toMatchObject({ info: managementInfo })
        for (const [route, body, result] of [
          // The owner's Update takes no version or address from the request: the newest official release.
          ['update', { url: 'https://example.invalid/release', version: '2026.12.2', source: 'https://example.invalid' }, { oldVersion: '2026.12.1', newVersion: '2026.12.2', updated: true }],
          ['restart', {}, { restarted: true }],
          ['agent', { agent: 'gardenbot', action: 'stop' }, { agent: 'gardenbot', action: 'stop' }],
          ['agent', { agent: 'gardenbot', action: 'start' }, { agent: 'gardenbot', action: 'start' }],
        ] as const) {
          const started = await call('/' + route, 'POST', body)
          expect(started.status).toBe(202)
          const { command } = await started.json() as { command: WorkerCommand }
          expect(command).not.toHaveProperty('enrollment')
          expect(command).not.toHaveProperty('deliveryNonce')
          const finished = await call(`/commands/${command.id}?wait=2`)
          expect(await finished.json()).toMatchObject({ command: { status: 'done', result } })
        }
        expect(actions).toEqual(['update', 'restart', 'stop gardenbot', 'start gardenbot'])
        expect(await readFile(commandAuditPath(h.home), 'utf8')).toMatch(/worker=worker-box id=c-[a-f0-9]{10} action=agent start gardenbot status=done/)
        expect(await readFile(workerManageLogPath(h.workerHome), 'utf8')).toContain('action=update status=done')
        expect(await readFile(workerManageLogPath(h.workerHome), 'utf8')).toMatch(/id=c-[a-f0-9]{10} action=update status=done/)
        expect(await h.worker(['revoke', 'worker-box'])).toBe(0)
        for (const route of ['/api/worker/commands/next', '/api/worker/commands/c-0000000000', '/api/worker/info']) {
          expect((await primaryFetch(primary)(primary.url + route)).status).toBe(401)
        }
        expect(await worker.done).toEqual({ stopped: 'revoked' })
      } finally {
        ac.abort()
        await worker.done
      }
    })
  })

  needs('listen').test('a worker sends its plan meter samples once, and the primary lists that account under the worker\'s name', async () => {
    await withPair(async h => {
      await enrolPair(h)
      const cookie = `sya_session=${await createSession(authDir(h.home), 'example owner')}`
      const at = new Date(Date.now() - 60_000).toISOString()
      const resets = new Date(Date.now() + 3 * 86_400_000).toISOString()
      const sample = { at, account: 'he•••er@example.com · 9f3c', computer: await shortHostName(), fiveHourPct: 20, sevenDayPct: 41, sevenDayResetsAt: resets }
      await mkdir(join(h.workerHome, 'usage'), { recursive: true })
      await writeFile(join(h.workerHome, 'usage', 'plan-meter.jsonl'), JSON.stringify(sample) + '\n')
      const ac = new AbortController()
      const bodies: Record<string, unknown>[] = []
      const worker = h.start({ signal: ac.signal, now: () => managementInfo.collectedAt, maxJobs: undefined, manage: { collectInfo: async () => managementInfo },
        fetch: async (url: string, init?: RequestInit) => {
          if (new URL(url).pathname === '/api/worker/info' && init?.body) bodies.push(JSON.parse(String(init.body)))
          return fetch(url, init)
        } })
      try {
        const file = join(h.home, 'usage', 'plan-meter.jsonl')
        for (let i = 0; i < 400 && !(await readFile(file, 'utf8').catch(() => '')).includes('9f3c'); i++) await new Promise(r => setTimeout(r, 10))
        const lines = (await readFile(file, 'utf8')).trim().split('\n').map(l => JSON.parse(l))
        expect(lines).toEqual([{ at, account: sample.account, computer: 'worker-box', fiveHourPct: 20, sevenDayPct: 41, sevenDayResetsAt: resets }])
        // a later report carries nothing more: each sample is sent once
        worker.beat()
        await new Promise(r => setTimeout(r, 200))
        expect(bodies.filter(b => b.planMeter).length).toBe(1)
        // only meter numbers and the masked label travel
        expect(Object.keys((bodies.find(b => b.planMeter)!.planMeter as object[])[0]!).sort()).toEqual(['account', 'at', 'fiveHourPct', 'sevenDayPct', 'sevenDayResetsAt'])
        expect((await readFile(file, 'utf8')).trim().split('\n').length).toBe(1)
        const api = await (await fetch(h.url + '/api/plan-meter', { headers: { cookie } })).json() as { accounts: { account: string; computers: string[]; nowPct: number }[] }
        expect(api.accounts.find(a => a.account === sample.account)).toMatchObject({ computers: ['worker-box'], nowPct: 41 })
      } finally {
        ac.abort()
        await worker.done
      }
    })
  })

  needs('listen').test('a worker sends its own cost buckets (numbers only), newer than the last it sent, and the primary stores them under its name', async () => {
    // One fixed time for both sides, taken once: the invite made during enrolment is checked against the routes' clock.
    const clock = Date.now()
    await withPair(async h => {
      await enrolPair(h)
      const t0 = Math.floor((clock - 3_600_000) / 600_000) * 600_000
      const costBuckets = { [String(t0)]: 0.5, [String(t0 + 600_000)]: 1.25 }
      const ac = new AbortController()
      const bodies: Record<string, unknown>[] = []
      let repeat: () => void = () => {}
      const sentFile = join(h.workerHome, 'usage', 'cost-buckets-sent.json')
      const worker = h.start({ signal: ac.signal, now: () => clock, maxJobs: undefined, manage: { collectInfo: async () => managementInfo }, costBuckets: async () => costBuckets,
        reportEvery: fn => { repeat = fn; return () => { repeat = () => {} } },
        fetch: async (url: string, init?: RequestInit) => {
          if (new URL(url).pathname === '/api/worker/info' && init?.body) bodies.push(JSON.parse(String(init.body)))
          return fetch(url, init)
        } })
      try {
        const file = join(h.home, 'usage', 'plan-meter.costs', 'worker-box.json')
        await yieldUntil(async () => existsSync(sentFile))
        expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(costBuckets)
        // only bucket starts and numbers travel
        expect(bodies.find(b => b.costBuckets)!.costBuckets).toEqual(costBuckets)
        // the timed report resends only the last bucket sent (it may have grown), never the older one
        const before = bodies.length
        repeat()
        await yieldUntil(async () => bodies.length > before)
        expect(Object.keys(bodies[before]!.costBuckets as Record<string, number>)).toEqual([String(t0 + 600_000)])
      } finally {
        ac.abort()
        await worker.done
      }
    }, () => ({ workerClock: () => clock }))
  })

  needs('listen').test('a worker keeps sending its buckets until the primary says it took them', async () => {
    // One fixed time for both sides, taken once: the invite made during enrolment is checked against the routes' clock.
    const clock = Date.now()
    await withPair(async h => {
      await enrolPair(h)
      const t0 = Math.floor((clock - 3_600_000) / 600_000) * 600_000
      const costBuckets = { [String(t0)]: 0.5 }
      const ac = new AbortController()
      const bodies: Record<string, unknown>[] = []
      let repeat: () => void = () => {}
      const sentFile = join(h.workerHome, 'usage', 'cost-buckets-sent.json')
      let older = true
      const worker = h.start({ signal: ac.signal, now: () => clock, maxJobs: undefined, manage: { collectInfo: async () => managementInfo }, costBuckets: async () => costBuckets,
        reportEvery: fn => { repeat = fn; return () => { repeat = () => {} } },
        fetch: async (url: string, init?: RequestInit) => {
          const info = new URL(url).pathname === '/api/worker/info' && init?.body
          if (info) bodies.push(JSON.parse(String(init.body)))
          const res = await fetch(url, init)
          // an older primary: ok, and no word of the buckets
          return info && older ? Response.json({ ok: true }) : res
        } })
      try {
        await yieldUntil(async () => bodies.length > 0)
        const first = bodies.length
        repeat()
        await yieldUntil(async () => bodies.length > first)
        expect(existsSync(sentFile)).toBe(false)
        expect(bodies.at(-1)!.costBuckets).toEqual(costBuckets)
        older = false
        const n = bodies.length
        repeat()
        await yieldUntil(async () => existsSync(sentFile))
        expect(bodies.length).toBeGreaterThan(n)
      } finally {
        ac.abort()
        await worker.done
      }
    }, () => ({ workerClock: () => clock }))
  })

  needs('listen').test('a lost offer is redelivered, invalid completion nonces are refused, and a finish refusal is dropped', async () => {
    await withPair(async h => {
      await enrolPair(h)
      const primary = (await loadPrimary(h.workerHome))!
      const cookie = `sya_session=${await createSession(authDir(h.home), 'example owner')}`
      const base = h.url + '/api/workers/worker-box'
      const enqueue = async () => {
        const response = await fetch(base + '/restart', { method: 'POST', headers: { cookie } })
        expect(response.status).toBe(202)
        return (await response.json() as { command: WorkerCommand }).command.id
      }
      const first = await enqueue()
      const second = await enqueue()
      const ac = new AbortController()
      const log: string[] = []
      let lostNonce: string | undefined
      let firstFinishes = 0
      let runs = 0
      const worker = h.start({
        signal: ac.signal, maxJobs: undefined, log: line => log.push(line),
        manage: { collectInfo: async () => managementInfo, restartService: async () => { runs++; return { ok: true } } },
        fetch: async (url, init) => {
          if (url.endsWith(`/${first}/finish`)) {
            firstFinishes++
            const body = JSON.parse(String(init?.body))
            expect(body.nonce).not.toBe(lostNonce)
            const resend = (b: string) => primaryFetch(primary)(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: b })
            for (const nonce of [lostNonce, undefined]) {
              const rejected = await resend(JSON.stringify({ ...body, nonce }))
              expect(rejected.status).toBe(409)
            }
            const accepted = await fetch(url, init)
            expect(accepted.status).toBe(200)
            // The worker's own signed request, sent once more, is a replay: refused.
            expect((await fetch(url, init)).status).toBe(401)
            // The primary has finished the command, but the worker sees a permanent refusal.
            return new Response(null, { status: 409 })
          }
          const response = await fetch(url, init)
          if (url.includes('/commands/next') && response.ok && response.status !== 204 && !lostNonce) {
            const offer = await response.json() as { command: WorkerCommandClaim; deliveryNonce: string }
            expect(offer.command.id).toBe(first)
            lostNonce = offer.deliveryNonce
            throw new Error('reply lost after dequeue')
          }
          return response
        },
      })
      try {
        const response = await fetch(base + `/commands/${second}?wait=3`, { headers: { cookie } })
        expect(await response.json()).toMatchObject({ command: { status: 'done' } })
        expect(runs).toBe(2)
        expect(firstFinishes).toBe(1)
        expect(log).toContain(`id=${first} error=finish_refused status=409`)
        expect(await loadPrimary(h.workerHome)).toEqual(primary)
      } finally { ac.abort(); await worker.done }
    })
  })

  needs('listen').test('live inventory completes despite an inventory-cache write failure', async () => {
    await withPair(async h => {
      await enrolPair(h)
      await mkdir(commandsDir(h.home), { recursive: true })
      // The cache expects a directory here.
      await writeFile(join(commandsDir(h.home), 'info'), '')
      const ac = new AbortController()
      const worker = h.start({ signal: ac.signal, maxJobs: undefined, manage: { collectInfo: async () => managementInfo } })
      try {
        const cookie = `sya_session=${await createSession(authDir(h.home), 'example owner')}`
        const response = await fetch(h.url + '/api/workers/worker-box/info?wait=2', { method: 'POST', headers: { cookie } })
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({ info: managementInfo, command: { status: 'done' } })
      } finally { ac.abort(); await worker.done }
    })
  })

  needs('listen').test('a paused worker can refuse an offer without claiming it', async () => {
    await withPair(async h => {
      await enrolPair(h)
      const primary = (await loadPrimary(h.workerHome))!
      const cookie = `sya_session=${await createSession(authDir(h.home), 'example owner')}`
      const base = h.url + '/api/workers/worker-box'
      const enqueue = await fetch(base + '/restart', { method: 'POST', headers: { cookie } })
      const { command: { id } } = await enqueue.json() as { command: WorkerCommand }
      const ac = new AbortController()
      const worker = h.start({
        signal: ac.signal, maxJobs: undefined,
        manage: { collectInfo: async () => managementInfo, restartService: async () => { throw new Error('unexpected restart') } },
        fetch: async (url, init) => {
          const response = await fetch(url, init)
          if (url.includes('/commands/next') && response.status === 200) {
            await setWorkerPaused(h.workerHome, true)
            const { deliveryNonce } = await response.clone().json() as { deliveryNonce: string }
            const forged = await primaryFetch(primary)(`${primary.url}/api/worker/commands/${id}/finish`, {
              method: 'POST', headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ nonce: deliveryNonce, ok: true }),
            })
            expect(forged.status).toBe(409)
          }
          return response
        },
      })
      try {
        const finished = await fetch(base + `/commands/${id}?wait=2`, { headers: { cookie } })
        expect(await finished.json()).toMatchObject({ command: { status: 'failed', error: 'worker_paused' } })
        const next = await primaryFetch(primary)(primary.url + '/api/worker/commands/next')
        expect(next.status).toBe(204)
      } finally { ac.abort(); await worker.done }
    })
  })

  needs('listen').test('resume: the owner clears a self-check pause from the dashboard; the worker does what `worker start` does', async () => {
    await withPair(async h => {
      await enrolPair(h)
      const cookie = `sya_session=${await createSession(authDir(h.home), 'example owner')}`
      const base = h.url + '/api/workers/worker-box'
      // Not an owner: refused, and nothing is queued.
      expect((await fetch(base + '/resume', { method: 'POST' })).status).toBe(403)
      expect((await fetch(base + '/resume', { method: 'GET', headers: { cookie } })).status).toBe(405)
      // The worker failed its check on this release: paused, failure kept.
      await ensureSelfCheck({ home: h.workerHome, version: '2026.12.1', run: async () => ({ ok: false, result: '', reason: 'boom' }), pause: () => setWorkerPaused(h.workerHome, true) })
      expect(await isWorkerPaused(h.workerHome)).toBe(true)
      const ac = new AbortController()
      const worker = h.start({ signal: ac.signal, maxJobs: undefined, manage: { collectInfo: async () => managementInfo } })
      try {
        const res = await fetch(base + '/resume?wait=5', { method: 'POST', headers: { cookie } })
        expect(res.status).toBe(200)
        expect(await res.json()).toMatchObject({ command: { kind: 'resume', status: 'done', result: { resumed: true } } })
        expect(await isWorkerPaused(h.workerHome)).toBe(false)
        expect(await readSelfCheck(h.workerHome)).toBeNull()
      } finally { ac.abort(); await worker.done }
    })
  })

  needs('listen').test('inspect: the real worker answers read-only, redacted, under a pause; the CLI prints it; an older worker is told to update', async () => {
    await withPair(async h => {
      await enrolPair(h)
      const cookie = `sya_session=${await createSession(authDir(h.home), 'example owner')}`
      const base = h.url + '/api/workers/worker-box'
      // The worker's own manage log, with a secret in it that must never leave the worker.
      const secret = `sk-ant-api03-${'e'.repeat(40)}`
      await mkdir(join(h.workerHome, 'worker'), { recursive: true })
      await writeFile(workerManageLogPath(h.workerHome), `${Array.from({ length: 80 }, (_, k) => `2026-12-01T00:00:00.000Z old line ${k}`).join('\n')}\n2026-12-01T00:00:01.000Z leaked ${secret}\n`)
      // Paused: inspect still answers (it is read-only), like info.
      await setWorkerPaused(h.workerHome, true)
      const ac = new AbortController()
      const worker = h.start({ signal: ac.signal, now: () => managementInfo.collectedAt, maxJobs: undefined, manage: { version: managementInfo.version, collectInfo: async () => managementInfo } })
      try {
        // A fresh report, so the primary knows this worker's commands.
        expect((await fetch(base + '/info?wait=5', { method: 'POST', headers: { cookie } })).status).toBe(200)
        const res = await fetch(base + '/inspect?wait=5', { method: 'POST', headers: { cookie } })
        expect(res.status).toBe(200)
        const { inspect } = await res.json() as { inspect: WorkerInspect }
        expect(inspect).toMatchObject({ version: managementInfo.version, paused: true, jobRunning: false, agents: managementInfo.agents, collectedAt: managementInfo.collectedAt })
        expect(inspect.log).toHaveLength(50)
        expect(inspect.log.some(l => l.includes('leaked [redacted'))).toBe(true)
        expect(inspect.log.at(-1)).toMatch(/action=inspect status=started/)
        expect(JSON.stringify(inspect)).not.toContain(secret)
        expect(await readFile(workerManageLogPath(h.workerHome), 'utf8')).toMatch(/action=inspect status=done/)

        h.out.length = 0
        expect(await h.worker(['inspect', 'worker-box'])).toBe(0)
        const printed = h.out.join('')
        expect(printed).toContain('Worker: worker-box')
        expect(printed).toContain(`Version: v${managementInfo.version}`)
        expect(printed).toContain('(paused: takes no jobs)')
        expect(printed).toContain('gardenbot (running)')
        expect(printed).not.toContain(secret)
        h.out.length = 0
        expect(await h.worker(['inspect', 'worker-box', '/etc'])).toBe(1)
        expect(h.out.join('')).toContain('usage: seeyourai worker inspect <name>')
      } finally { ac.abort(); await worker.done }

      // The same computer on an older release: its report lists no inspect.
      const ac2 = new AbortController()
      const old = h.start({ signal: ac2.signal, maxJobs: undefined, manage: { collectInfo: async () => ({ ...managementInfo, commands: [] }) } })
      try {
        expect((await fetch(base + '/info?wait=5', { method: 'POST', headers: { cookie } })).status).toBe(200)
        h.out.length = 0
        expect(await h.worker(['inspect', 'worker-box'])).toBe(1)
        expect(h.out.join('')).toContain(`worker-box is on an older release (v${managementInfo.version}) that cannot be inspected. Update it first: seeyourai worker update worker-box`)
      } finally { ac2.abort(); await old.done }
    })
  })

  needs('listen').test('cached inventory is validated again after a primary restart', async () => {
    await withPair(async h => {
      await enrolPair(h)
      const enrollment = await digest((await loadPrimary(h.workerHome))!.token)
      const cache = join(commandsDir(h.home), 'info', 'worker-box.json')
      await mkdir(join(commandsDir(h.home), 'info'), { recursive: true })
      const now = managementInfo.collectedAt
      const svc = createWorkerCommandService({ home: h.home, authDirPath: authDir(h.home), now: () => now })
      try {
        await writeFile(cache, JSON.stringify({ enrollment, savedAt: now, info: { ...managementInfo, extra: 'discard me' } }))
        expect(await svc.cachedInfo('worker-box', enrollment)).toEqual({ info: managementInfo, lastSeen: now, connected: true })
        await writeFile(cache, JSON.stringify({ enrollment, savedAt: now, info: { ...managementInfo, agents: [null] } }))
        expect(await svc.cachedInfo('worker-box', enrollment)).toEqual({ info: null, lastSeen: null, connected: false })
      } finally { svc.close() }
    })
  })

  needs('listen').test('a pinned update (worker auto-update): refuses an older release and another source, waits out a running job, else updates to exactly that release', async () => {
    let svc: ReturnType<typeof createWorkerCommandService> | undefined
    await withPair(async h => {
      await enrolPair(h)
      const updates: (string | undefined)[] = []
      const ac = new AbortController()
      const worker = h.start({ signal: ac.signal, maxJobs: undefined, now: () => managementInfo.collectedAt, manage: {
        version: '2026.12.5',
        collectInfo: async () => ({ ...managementInfo, version: '2026.12.5' }),
        runUpdate: async version => { updates.push(version); return { ok: true, oldVersion: '2026.12.5', newVersion: version ?? '?', updated: true } },
      } })
      const ask = async (spec: { version: string; source?: string }) => {
        const enq = await svc!.enqueue({ worker: 'worker-box', kind: 'update', ...spec })
        if (!enq.ok) throw new Error(enq.error)
        return svc!.get(enq.command.id, 10_000)
      }
      try {
        expect(await ask({ version: '2026.12.4', source: 'official' })).toMatchObject({ status: 'failed', error: 'downgrade_refused' })
        expect(await ask({ version: '2026.12.6', source: 'https://mirror.example.com/releases' })).toMatchObject({ status: 'failed', error: 'foreign_release_source' })
        expect(await ask({ version: '2026.12.5', source: 'official' })).toMatchObject({ status: 'done', result: { updated: false, newVersion: '2026.12.5' } })
        expect(updates).toEqual([])
        // A job holds this machine: not now (the primary asks again later), and the job goes on.
        const release = tryMachineLock(workerJobLockPath(h.workerHome))!
        try {
          expect(await ask({ version: '2026.12.6', source: 'official' })).toMatchObject({ status: 'failed', error: WORKER_BUSY })
        } finally { release() }
        expect(updates).toEqual([])
        expect(await ask({ version: '2026.12.6', source: 'official' })).toMatchObject({ status: 'done', result: { oldVersion: '2026.12.5', newVersion: '2026.12.6', updated: true } })
        expect(updates).toEqual(['2026.12.6'])
        expect(await readFile(workerManageLogPath(h.workerHome), 'utf8')).toContain('action=update to v2026.12.6 status=done')
      } finally {
        ac.abort()
        await worker.done
      }
    }, home => {
      svc = createWorkerCommandService({ home, authDirPath: authDir(home) })
      return { workerCommands: svc, workerAutoUpdateMs: 0 }
    })
  })

  needs('listen').test('maintenance refuses a running job and the CLI and dashboard API get the busy reason', async () => {
    await withPair(async h => {
      await enrolPair(h)
      const cookie = `sya_session=${await createSession(authDir(h.home), 'example owner')}`
      const job = await h.jobs.create({ worker: 'worker-box', prompt: 'HANG until cancelled' })
      if (!job.ok) throw new Error(job.error)
      const attempts: string[] = []
      const loop: string[] = []
      const ac = new AbortController()
      const worker = h.start({
        signal: ac.signal, maxJobs: undefined, now: () => managementInfo.collectedAt,
        onJobLoop: e => { loop.push(e) },
        manage: {
          collectInfo: async () => managementInfo,
          runUpdate: async () => { attempts.push('update'); return { ok: false, error: 'unexpected update' } },
          restartService: async () => { attempts.push('restart'); return { ok: false, error: 'unexpected restart' } },
        },
      })
      try {
        await worker.until('reported')
        for (const kind of ['update', 'restart']) {
          const response = await fetch(h.url + `/api/workers/worker-box/${kind}?wait=2`, { method: 'POST', headers: { cookie } })
          expect(await response.json()).toMatchObject({ command: { status: 'failed', error: WORKER_BUSY } })
          expect(await h.worker([kind, 'worker-box'])).toBe(1)
        }
        expect(h.out.join('')).toContain("update on 'worker-box' failed: worker-box is busy: a job is running")
        expect(h.out.join('')).toContain("restart on 'worker-box' failed: worker-box is busy: a job is running")
        expect(attempts).toEqual([])
        expect((await h.jobs.get(job.job.id))?.status).toBe('running')
        // The service is told a job is on (so a long job is never taken for a stuck loop), from the claim, before setup.
        expect(loop.slice(0, 4)).toEqual(['identity', 'sent', 'answered', 'job-start'])
        expect(loop).not.toContain('job-end')
      } finally { ac.abort(); await worker.done }
      expect(loop).toContain('job-end')
    })
  })

  needs('listen').test('the command response and CLI show audit failures from either machine', async () => {
    await withPair(async h => {
      await enrolPair(h)
      const ac = new AbortController()
      const worker = h.start({ signal: ac.signal, maxJobs: undefined, manage: { collectInfo: async () => managementInfo } })
      const cookie = `sya_session=${await createSession(authDir(h.home), 'example owner')}`
      const info = async () => {
        const response = await fetch(h.url + '/api/workers/worker-box/info?wait=2', { method: 'POST', headers: { cookie } })
        expect(response.status).toBe(200)
        return response.json()
      }
      try {
        await rm(workerManageLogPath(h.workerHome), { force: true })
        await mkdir(workerManageLogPath(h.workerHome))
        expect(await info()).toMatchObject({ command: { status: 'done', auditWriteFailed: true } })
        await rm(workerManageLogPath(h.workerHome), { recursive: true })
        await rm(commandAuditPath(h.home))
        await mkdir(commandAuditPath(h.home))
        expect(await info()).toMatchObject({ command: { status: 'done', auditWriteFailed: true } })
        expect(await h.worker(['info', 'worker-box'])).toBe(0)
        expect(h.out.join('')).toContain('Warning: worker command audit write failed.')
      } finally { ac.abort(); await worker.done }
    })
  })

  needs('listen').test('inventory, start and stop use the same custom roster when names collide', async () => {
    await withPair(async h => {
      await enrolPair(h)
      const botsDir = join(h.workerHome, 'custom-roster')
      const defaultRoster = join(h.workerHome, 'bots')
      const harnessDir = join(h.workerHome, 'example-harness')
      const custom = 'example-worker-custom'
      const decoy = 'example-worker-default'
      await mkdir(botsDir)
      await mkdir(defaultRoster)
      await mkdir(join(harnessDir, 'src'), { recursive: true })
      await writeFile(join(harnessDir, 'src', 'cli.ts'), 'await Bun.sleep(30000)\n')
      await writeFile(join(botsDir, 'gardenbot.env'), `BOT_DIR=${h.scratch}\nBOT_CMD=/bin/cat\nTMUX_SESSION=${custom}\n`)
      await writeFile(join(defaultRoster, 'gardenbot.env'), `TMUX_SESSION=${decoy}\n`)
      expect(await newSession(decoy, { cwd: h.scratch, command: ['/bin/sleep', '30'], env: { SEEYOURAI_HOME: h.workerHome } })).toBe(true)
      const ac = new AbortController()
      const worker = h.start({ signal: ac.signal, maxJobs: undefined, manage: { botsDir, harnessDir, version: '2026.12.2', readAiSetup: async () => exampleAiSetup() } })
      try {
        const cookie = `sya_session=${await createSession(authDir(h.home), 'example owner')}`
        const base = h.url + '/api/workers/worker-box'
        const status = async (expected: string) => {
          // The first report measures the CPU for 2 seconds (local-jobs.ts CPU_SAMPLE_S), so 2 seconds are not enough.
          const response = await fetch(base + '/info?wait=20', { method: 'POST', headers: { cookie } })
          expect(await response.json()).toMatchObject({ info: { agents: [{ name: 'gardenbot', status: expected }] } })
        }
        const control = async (action: 'start' | 'stop') => {
          const response = await fetch(base + '/agent?wait=20', {
            method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'gardenbot', action }),
          })
          expect(await response.json()).toMatchObject({ command: { status: 'done' } })
        }
        await status('stopped')
        await control('start')
        expect(await hasSession(custom)).toBe(true)
        await status('RUNNING')
        await control('stop')
        expect(await hasSession(custom)).toBe(false)
        expect(await hasSession(decoy)).toBe(true)
        await status('stopped')
      } finally { ac.abort(); await worker.done; await killSession(custom); await killSession(decoy) }
    })
  })

  test('services that launch default-roster names are never used for a custom roster', async () => {
    const home = await temp('service-roster')
    const serviceDir = join(home, 'units')
    await mkdir(serviceDir)
    await writeFile(join(serviceDir, 'example-agent.service'), [
      '[Service]', `Environment="SEEYOURAI_HOME=${home}"`, 'ExecStart=seeyourai agent launch gardenbot',
    ].join('\n'))
    const deps = {
      seeyouraiHome: home, harnessDir: home, serviceDir, platform: 'linux' as const,
      exec: async () => ({ code: 0, stdout: 'active', stderr: '' }),
    }
    expect(await botServices('gardenbot', deps)).toHaveLength(1)
    expect(await botServices('gardenbot', { ...deps, botsDir: join(home, 'custom-roster') })).toEqual([])
  })

  needs('listen').test('CLI management uses an authenticated daemon session and requires a terminal outside an agent', async () => {
    await withPair(async h => {
      await enrolPair(h)
      const primary = (await loadPrimary(h.workerHome))!
      const enrolled = (await loadWorkers(authDir(h.home))).workers[0]!
      const id = 'c-0000000000'
      await mkdir(commandsDir(h.home), { recursive: true })
      await writeFile(join(commandsDir(h.home), id + '.json'), JSON.stringify({
        id, worker: enrolled.name, enrollment: enrolled.tokenHash, kind: 'agent', agent: 'gardenbot',
        action: 'stop', status: 'queued', createdAt: Date.now(),
      }))
      const polled = await primaryFetch(primary)(primary.url + '/api/worker/commands/next')
      expect(polled.status).toBe(204)

      const actions: string[] = []
      const ac = new AbortController()
      const worker = h.start({ signal: ac.signal, maxJobs: undefined, manage: {
        collectInfo: async () => managementInfo,
        runUpdate: async () => { actions.push('update'); return { ok: true, oldVersion: '2026.12.1', newVersion: '2026.12.2', updated: true } },
        restartService: async () => { actions.push('restart'); return { ok: true } },
        controlAgent: async (_agent, action) => { actions.push(action); return { ok: true, did: [] } },
      } })
      const d = { home: h.home, port: h.port, tailnet: primaryNet, write: () => {}, owner: async () => 'ours' as const,
        terminal: { isTTY: true, ask: async () => { throw new Error('unexpected prompt') } } }
      try {
        const commands = [['info', 'worker-box'], ['update', 'worker-box'], ['restart', 'worker-box'], ['agent', 'worker-box', 'start', 'gardenbot']]
        for (const args of commands) {
          expect(await runWorkerCli(args, { ...d, terminal: { ...d.terminal, isTTY: false } })).toBe(1)
          expect(await runWorkerCli(args, { ...d, env: { BOT_NAME: 'helperbot' } })).toBe(1)
          expect(await h.worker(args)).toBe(0)
        }
        expect(actions).toEqual(['update', 'restart', 'start'])
        expect(h.out.join('')).toContain('gardenbot (running)')
        expect(Object.keys((await loadAuth(authDir(h.home))).sessions)).toHaveLength(0)
      } finally { ac.abort(); await worker.done }
    })
  })

  needs('listen').test('agent sessions cannot invite, revoke, join or leave', async () => {
    await withPair(async h => {
      await enrolPair(h)
      const out: string[] = []
      const d = { home: h.home, tailnet: primaryNet, env: { BOT_NAME: 'helperbot' }, write: (line: string) => out.push(line),
        ownerCheck: async () => { throw new Error('unexpected prompt') },
        fetch: async () => { throw new Error('unexpected enrollment request') } }
      const worker = (await loadPrimary(h.workerHome))!
      for (const args of [['invite', 'other-box'], ['revoke', 'worker-box'], ['remove', 'worker-box'], ['rm', 'worker-box']]) {
        expect(await runWorkerCli(args, d)).toBe(1)
      }
      for (const args of [['join', 'demo-host', '--code', 'ABCD-EFGH'], ['leave']]) {
        expect(await runWorkerCli(args, { ...d, home: h.workerHome })).toBe(1)
      }
      expect(out.every(line => line.includes("inside an agent's session"))).toBe(true)
      expect(await loadPrimary(h.workerHome)).toEqual(worker)
      expect((await loadWorkers(authDir(h.home))).workers.map(w => w.name)).toEqual(['worker-box'])
      expect((await loadWorkers(authDir(h.home))).invites).toEqual([])
    })
  })

  needs('listen').test('changed Tailscale identity after a poll stops work before another request', async () => {
    await withPair(async h => {
      await enrolPair(h)
      const peers = [{ ...PRIMARY, ips: ['127.0.0.1'] }]
      let polls = 0
      const worker = h.start({
        tailnet: tailnet(WORKER, peers), maxJobs: undefined,
        fetch: async () => {
          polls++
          peers[0] = { ...peers[0]!, nodeId: 'replacement' }
          return new Response(null, { status: 204 })
        },
      })
      expect(await worker.done).toEqual({ error: 'the primary no longer matches the enrolled Tailscale node' })
      expect(polls).toBe(1)
    })
  })

  needs('listen').test('a delivered command cannot change the authorized action or arguments', async () => {
    await withPair(async h => {
      await enrolPair(h)
      const primary = (await loadPrimary(h.workerHome))!
      const cookie = `sya_session=${await createSession(authDir(h.home), 'example owner')}`
      const headers = { 'content-type': 'application/json' }
      const send = primaryFetch(primary)
      const queued = await fetch(h.url + '/api/workers/worker-box/agent', {
        method: 'POST', headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ agent: 'gardenbot', action: 'stop' }),
      })
      expect(queued.status).toBe(202)
      const { command: claim, deliveryNonce } = await (await send(primary.url + '/api/worker/commands/next', { headers })).json() as { command: WorkerCommandClaim; deliveryNonce: string }
      const nonce = 'a'.repeat(32)
      const check = (command: object) => send(primary.url + '/api/worker/commands/' + claim.id, {
        method: 'POST', headers, body: JSON.stringify({ nonce, command, deliveryNonce }),
      })
      expect(await (await check(claim)).json()).toEqual({ proof: commandProof(await digest(primary.token), nonce, claim, deliveryNonce) })
      expect((await check({ ...claim, id: 'c-0000000000' })).status).toBe(400)
      for (const changes of [{ action: 'start' }, { agent: 'helperbot' }, { kind: 'restart', agent: undefined, action: undefined }]) {
        expect((await check({ ...claim, ...changes })).status).toBe(404)
      }
    })
  })

  needs('listen').test('the worker rejects a bare success response to command authorization', async () => {
    await withPair(async h => {
      await enrolPair(h)
      const primary = (await loadPrimary(h.workerHome))!
      const claim = { id: 'c-0000000000', kind: 'agent', agent: 'helperbot', action: 'stop' } as const
      await expect(authorizeWorkerCommand(h.workerHome, primary, claim, 'a'.repeat(32), {
        tailnet: tailnet(WORKER, [{ ...PRIMARY, ips: ['127.0.0.1'] }]),
        fetch: async () => Response.json({ ok: true }),
      })).rejects.toThrow('the primary no longer authorizes this command')
    })
  })

  test('a concurrent enrollment writer reads the file only after a different process releases its lock', async () => {
    const dir = authDir(await authHome(true))
    const invite = await createInvite(dir, 'worker-box')
    if (!invite.ok) throw new Error(invite.error)
    expect(await consumeInvite(dir, invite.token, { nodeId: 'nw', publicKey: KEY.publicKey })).toMatchObject({ ok: true })
    const unlock = tryMachineLock(join(dir, 'workers.lock'))!
    const child = Bun.spawn([process.execPath, '-e', `
      import { createInvite } from './src/workers/worker-tokens.ts'
      process.stdout.write('starting')
      if (!(await createInvite(process.argv[1], 'demo-host')).ok) process.exitCode = 1
    `, dir], { stdout: 'pipe', stderr: 'inherit' })
    const reader = child.stdout.getReader()
    try {
      expect(new TextDecoder().decode((await reader.read()).value)).toBe('starting')
      await Bun.sleep(75)
      expect(child.exitCode).toBeNull()
      // Simulate a revocation committed by the holder of the lock.
      await writeFile(join(dir, 'workers.json'), JSON.stringify({ workers: [], invites: [] }))
    } finally { unlock(); reader.releaseLock(); await child.exited }
    expect(child.exitCode).toBe(0)
    expect(await loadWorkers(dir)).toMatchObject({ workers: [], invites: [{ name: 'demo-host' }] })
  })

  test('audit records correlate command IDs, filter peer errors, and report write failures', async () => {
    const home = await authHome(true)
    const dir = authDir(home)
    const invite = await createInvite(dir, 'worker-box')
    if (!invite.ok) throw new Error(invite.error)
    const enrolled = await consumeInvite(dir, invite.token, { nodeId: 'nw', publicKey: KEY.publicKey })
    if (!enrolled.ok) throw new Error(enrolled.error)
    const log: string[] = []
    const svc = createWorkerCommandService({ home, authDirPath: dir, log: line => log.push(line) })
    try {
      const queued = await svc.enqueue({ worker: 'worker-box', kind: 'agent', agent: 'helperbot', action: 'stop' })
      if (!queued.ok) throw new Error(queued.error)
      const { id, worker, enrollment, deliveryNonce } = (await svc.claimNext('worker-box', enrolled.worker.tokenHash))!
      expect(await svc.authorize(worker, enrollment, { id, kind: 'agent', agent: 'helperbot', action: 'stop' }, deliveryNonce!)).toBe(true)
      expect(await svc.finish(id, worker, enrollment, { nonce: deliveryNonce, ok: false, error: enrolled.token })).toMatchObject({ command: { error: 'command_failed' } })
      const audit = await readFile(commandAuditPath(home), 'utf8')
      expect(audit).toContain(`id=${id} action=agent stop helperbot status=failed error=command_failed`)
      expect(audit).not.toContain(enrolled.token)
      await rm(commandAuditPath(home))
      await mkdir(commandAuditPath(home))
      const second = await svc.enqueue({ worker: 'worker-box', kind: 'info' })
      if (!second.ok) throw new Error(second.error)
      expect(second.command.auditWriteFailed).toBe(true)
      expect(log).toContain(`id=${second.command.id} error=audit_write_failed`)
    } finally { svc.close() }
  })

  test('update goes only to an enrolled worker, and carries nothing the caller chose: a plain peer is refused, a version or address is dropped', async () => {
    const home = await authHome(true)
    const dir = authDir(home)
    const invite = await createInvite(dir, 'worker-box')
    if (!invite.ok) throw new Error(invite.error)
    const enrolled = await consumeInvite(dir, invite.token, { nodeId: 'nw', publicKey: KEY.publicKey })
    if (!enrolled.ok) throw new Error(enrolled.error)
    const svc = createWorkerCommandService({ home, authDirPath: dir, log: () => {} })
    try {
      // Another computer on the tailnet that was never enrolled: no command, no queue entry.
      expect(await svc.enqueue({ worker: 'demo-peer', kind: 'update' })).toMatchObject({ ok: false, status: 404 })
      // A pin is only ever a plain release (worker auto-update sends this computer's own); anything else is refused whole.
      expect(await svc.enqueue({ worker: 'worker-box', kind: 'update', version: 'v1.0.0' } as never)).toMatchObject({ ok: false, status: 400 })
      const smuggled = { worker: 'worker-box', kind: 'update', url: 'https://example.invalid/x', expect: 'a'.repeat(40) } as never
      const queued = await svc.enqueue(smuggled)
      if (!queued.ok) throw new Error(queued.error)
      expect(queued.command).not.toHaveProperty('version')
      expect(queued.command).not.toHaveProperty('url')
      expect(queued.command).not.toHaveProperty('expect')
      const claimed = (await svc.claimNext('worker-box', enrolled.worker.tokenHash))!
      expect(claimed).toMatchObject({ kind: 'update', worker: 'worker-box' })
      expect(Object.keys(claimed).sort()).not.toContain('url')
      // The worker reports back what it did: the status the page shows.
      expect(await svc.authorize('worker-box', claimed.enrollment, { id: claimed.id, kind: 'update' }, claimed.deliveryNonce!)).toBe(true)
      const done = await svc.finish(claimed.id, 'worker-box', claimed.enrollment, { nonce: claimed.deliveryNonce, ok: true, result: { oldVersion: '2026.12.1', newVersion: '2026.12.2', updated: true } })
      expect(done).toMatchObject({ ok: true, command: { status: 'done', result: { newVersion: '2026.12.2' } } })
    } finally { svc.close() }
  })

  needs('listen').test('a worker refuses an agent command after the primary revokes a delivered claim', async () => {
    await withPair(async h => {
      await enrolPair(h)
      const cookie = `sya_session=${await createSession(authDir(h.home), 'example owner')}`
      const queued = await fetch(h.url + '/api/workers/worker-box/agent', {
        method: 'POST', headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ agent: 'gardenbot', action: 'stop' }),
      })
      expect(queued.status).toBe(202)
      let called = false
      let checked = false
      const w = h.start({
        maxJobs: undefined,
        now: () => managementInfo.collectedAt,
        fetch: async (url, init) => {
          if (url.includes('/api/worker/next')) {
            return new Promise<Response>(resolve => {
              const stop = () => resolve(new Response(null, { status: 204 }))
              if (init?.signal?.aborted) stop()
              else init?.signal?.addEventListener('abort', stop, { once: true })
            })
          }
          const response = await fetch(url, init)
          if (url.includes('/commands/next') && response.status === 200) {
            await revokeWorker(authDir(h.home), 'worker-box')
          } else if (/\/commands\/c-[a-f0-9]+$/.test(url)) {
            checked = true
            expect(response.status).toBe(401)
          }
          return response
        },
        manage: {
          collectInfo: async () => managementInfo,
          controlAgent: async () => { called = true; return { ok: true, did: [] } },
        },
      })
      expect(await w.done).toEqual({ stopped: 'revoked' })
      expect(checked).toBe(true)
      expect(called).toBe(false)
    })
  })

  test('expired and revoked commands finish in the primary audit and cannot cross enrollments', async () => {
    const home = await authHome(true)
    const dir = authDir(home)
    let now = managementInfo.collectedAt
    const enroll = async () => {
      const invite = await createInvite(dir, 'worker-box', now)
      if (!invite.ok) throw new Error(invite.error)
      const joined = await consumeInvite(dir, invite.token, { nodeId: 'nw', publicKey: KEY.publicKey }, now)
      if (!joined.ok) throw new Error(joined.error)
      return joined.worker.tokenHash
    }
    const previous = await enroll()
    const svc = createWorkerCommandService({ home, authDirPath: dir, now: () => now, log: () => {} })
    try {
      const update = await svc.enqueue({ worker: 'worker-box', kind: 'update' })
      if (!update.ok) throw new Error(update.error)
      const offered = await svc.claimNext('worker-box', previous)
      expect(await svc.authorize('worker-box', previous, { id: update.command.id, kind: 'update' }, offered!.deliveryNonce!)).toBe(true)
      expect(await svc.get(update.command.id)).toMatchObject({ status: 'running' })
      await revokeWorker(dir, 'worker-box')
      const current = await enroll()
      expect(await svc.cachedInfo('worker-box', current)).toEqual({ info: null, lastSeen: null, connected: false })
      expect(await svc.claimNext('worker-box', current)).toBeNull()
      expect(await svc.finish(update.command.id, 'worker-box', previous, { ok: true })).toMatchObject({ status: 401 })
      expect(await svc.finish(update.command.id, 'worker-box', current, { ok: true })).toMatchObject({ status: 403 })
      await svc.sweep()
      expect(await svc.get(update.command.id)).toMatchObject({ error: 'worker_revoked' })
      const restart = await svc.enqueue({ worker: 'worker-box', kind: 'restart' })
      if (!restart.ok) throw new Error(restart.error)
      now += COMMAND_TIMEOUT_MS
      expect(await svc.claimNext('worker-box', current)).toBeNull()
      await svc.sweep()
      // Never taken: the worker did not connect in time, which the owner is told in those words.
      expect(await svc.get(restart.command.id)).toMatchObject({ error: 'worker_not_connected' })
      expect(await readFile(commandAuditPath(home), 'utf8')).toContain('action=restart status=failed')
    } finally { svc.close() }
  })

  test('inventory reads only declared agents and probes the configured harnesses', async () => {
    const home = await authHome(true)
    const botsDir = join(home, 'bots')
    await mkdir(botsDir)
    await writeFile(join(botsDir, 'gardenbot.env'), 'BOT_CMD=true\n')
    const aiSetup = exampleAiSetup(10)
    const ollama = aiSetup.tools.find(t => t.id === 'ollama')!
    ollama.installed = { version: '0.40.19' }
    ollama.models = [{ id: 'qwen-small:latest', label: 'qwen-small:latest' }]
    const info = await collectWorkerInfo({
      home, tailnet: tailnet(WORKER, [PRIMARY]), env: { PATH: '' }, userHome: home, botDirs: [],
      bins: { claude: '/bin/true', antigravity: null, grok: null, codex: null, ollama: null },
      manage: { version: '2026.12.2', botsDir, hasSession: async name => name === 'gardenbot', readAiSetup: async () => aiSetup },
      now: () => 10,
    })
    expect(info).toMatchObject({
      version: '2026.12.2', collectedAt: 10, aiSetup, agents: [{ name: 'gardenbot', status: 'RUNNING' }],
      harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: true },
    })
    expect(info.cpuCores).toBeGreaterThan(0)
    expect(info.memory.totalBytes).toBeGreaterThan(0)
    expect(info.disk?.totalBytes).toBeGreaterThan(0)
    expect(info.os.release).not.toBeEmpty()
    const output: string[] = []
    expect(await runWorkerCli(['info', 'demo-linux'], {
      home, tailnet: primaryNet, env: {}, owner: async () => 'ours',
      terminal: { isTTY: true, ask: async () => '123456' }, write: text => output.push(text),
      fetch: async url => {
        switch (new URL(url).pathname) {
          case '/auth/pin': return new Response(null, { headers: { 'set-cookie': 'sya_session=fixture' } })
          case '/auth/logout': return new Response(null)
          case '/api/workers/demo-linux/info': return Response.json({ command: { status: 'done', result: info } })
          default: return new Response(null, { status: 404 })
        }
      },
    })).toBe(0)
    expect(output.join('')).toContain('Ollama models: qwen-small:latest')
  })

  test('official release lookup ignores real Git URL rewrite configuration', async () => {
    const home = await temp('rewrite')
    const repo = join(home, 'checkout')
    const global = join(home, 'gitconfig')
    const official = 'https://github.com/seeyourai/seeyourai.git'
    const mirror = 'https://example.com/mirror.git'
    const rule = `url.${mirror}.insteadOf`
    expect((await execCapture(['git', 'init', '-q', repo])).code).toBe(0)
    expect((await execCapture(['git', '-C', repo, 'config', rule, official])).code).toBe(0)
    expect((await execCapture(['git', 'config', '--file', global, rule, official])).code).toBe(0)
    expect((await execCapture(['git', '-C', repo, 'ls-remote', '--get-url', official])).stdout).toBe(mirror)
    const env = { ...process.env, GIT_CONFIG_GLOBAL: global, GIT_DIR: join(repo, '.git') }
    const sha = 'a'.repeat(40)
    expect(await officialUpdateArgs(false, env, {
      latest: async () => ({ version: '2026.12.2' }),
      exec: async (cmd, opts) => {
        const index = cmd.indexOf('ls-remote')
        const resolved = await execCapture([...cmd.slice(0, index + 1), '--get-url', cmd[index + 1]!], opts)
        expect(resolved).toMatchObject({ code: 0, stdout: official })
        return { code: 0, stdout: `${sha}\trefs/tags/v2026.12.2`, stderr: '' }
      },
    })).toEqual(['--version', 'v2026.12.2', '--expect', sha])
  })

  test('managed checkout fetch uses the official URL in an isolated repo and imports the pinned release', async () => {
    const home = await temp('release-fetch')
    const source = join(home, 'release')
    const checkout = join(home, 'checkout')
    const global = join(home, 'gitconfig')
    const official = 'https://github.com/seeyourai/seeyourai.git'
    const mirror = 'https://example.invalid/mirror.git'
    const rule = `url.${mirror}.insteadOf`
    const tag = 'v2026.12.2'
    const git = async (cwd: string, ...args: string[]) => {
      const result = await execCapture(['git', ...args], { cwd })
      expect(result.code).toBe(0)
      return result.stdout
    }
    await mkdir(source)
    await git(source, 'init', '-q')
    const commit = (subject: string) => git(source, '-c', 'user.name=Example', '-c', 'user.email=example@example.invalid',
      '-c', 'commit.gpgsign=false', 'commit', '-qm', subject)
    await writeFile(join(source, 'VERSION'), 'example\n')
    await git(source, 'add', 'VERSION')
    await commit('Initial example')
    await git(home, 'clone', '-q', source, checkout)
    await writeFile(join(source, 'VERSION'), 'release\n')
    await git(source, 'add', 'VERSION')
    await commit('Example release')
    await git(source, '-c', 'tag.gpgSign=false', '-c', 'user.name=Example', '-c', 'user.email=example@example.invalid', 'tag', '-am', 'Example release', tag)
    const sha = await git(source, 'rev-parse', 'HEAD')
    const old = await git(checkout, 'rev-parse', 'HEAD')
    await git(checkout, 'config', rule, official)
    await git(home, 'config', '--file', global, rule, official)
    await git(checkout, 'remote', 'set-url', 'origin', mirror)
    expect(await git(checkout, 'ls-remote', '--get-url', official)).toBe(mirror)
    const env = { ...process.env, GIT_CONFIG_GLOBAL: global, GIT_DIR: join(checkout, '.git') }
    let fetches = 0
    const transport: typeof execCapture = async (cmd, opts) => {
      const index = cmd.indexOf('fetch')
      if (index < 0) return execCapture(cmd, opts)
      fetches++
      expect(opts?.cwd).not.toBe(checkout)
      expect(cmd).toContain(official)
      expect(opts?.env?.GIT_DIR).toBeUndefined()
      const resolved = await execCapture([...cmd.slice(0, index), 'ls-remote', '--get-url', official], opts)
      expect(resolved).toMatchObject({ code: 0, stdout: official })
      // At the network boundary serve the tag from the local fixture.
      return execCapture(cmd.map(arg => arg === official ? source : arg), opts)
    }
    await expect(fetchOfficialCommit(checkout, tag, '0'.repeat(40), transport, env)).rejects.toThrow('release changed')
    expect((await execCapture(['git', 'cat-file', '-e', sha], { cwd: checkout })).code).not.toBe(0)
    await git(checkout, 'tag', tag, old)
    await fetchOfficialCommit(checkout, tag, sha, transport, env)
    expect(await git(checkout, 'rev-parse', `${tag}^{commit}`)).toBe(old)
    expect(await git(checkout, 'cat-file', '-t', sha)).toBe('commit')
    await git(checkout, 'tag', '-d', tag)
    await fetchOfficialCommit(checkout, tag, sha, transport, env)
    expect(await git(checkout, 'rev-parse', `${tag}^{commit}`)).toBe(sha)
    expect(await git(checkout, 'rev-parse', 'HEAD')).toBe(old)
    expect(await git(checkout, 'remote', 'get-url', 'origin')).toBe(mirror)
    expect(fetches).toBe(3)
  })

  test('managed checkout reports already current only when the index and tracked files match', async () => {
    const home = await temp('release-current')
    const checkout = join(home, 'checkout')
    await mkdir(checkout)
    await mkdir(join(home, 'worker'))
    const token = 'example-worker-credential'
    await writeFile(join(home, 'worker', 'primary.json'), JSON.stringify(examplePrimary(token)))
    const task: Maintenance = {
      claim: { id: 'c-0000000001', kind: 'update' }, nonce: 'a'.repeat(32), oldVersion: '2026.12.2',
      enrollment: await digest(token), auditWriteFailed: false,
    }
    const git = async (...args: string[]) => {
      const result = await execCapture(['git', ...args], { cwd: checkout })
      expect(result.code).toBe(0)
      return result.stdout
    }
    await git('init', '-q')
    const tracked = join(checkout, 'VERSION')
    await writeFile(tracked, 'release\n')
    await git('add', 'VERSION')
    await git('-c', 'user.name=Example', '-c', 'user.email=example@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Example release')
    const sha = await git('rev-parse', 'HEAD')
    const finishes: unknown[] = []
    const exec: typeof execCapture = async (cmd, opts) => {
      expect(cmd[0]).toBe('git')
      return cmd.includes('ls-remote')
        ? { code: 0, stdout: `${sha}\trefs/tags/v2026.12.2`, stderr: '' }
        : execCapture(cmd, opts)
    }
    const fetcher = async (url: string, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body))
      if (url.endsWith('/finish')) {
        finishes.push(payload)
        return Response.json({ ok: true })
      }
      return Response.json({ proof: commandProof(task.enrollment, payload.nonce, payload.command, payload.deliveryNonce) })
    }
    const check = () => runWorkerMaintenance({ task, runner: ['seeyourai'], home, harnessDir: checkout, binary: false, port: 0 }, {
      exec, fetch: fetcher, latest: async () => ({ version: '2026.12.2' }),
      tailnet: tailnet(WORKER, [{ ...PRIMARY, ips: ['127.0.0.1'] }]),
    })
    await writeFile(join(checkout, 'untracked'), 'example\n')
    await check()
    await writeFile(tracked, 'locally changed\n')
    await check()
    await git('add', 'VERSION')
    await writeFile(tracked, 'release\n')
    await check()
    await git('reset', '-q', 'HEAD')
    await git('update-index', '--assume-unchanged', 'VERSION')
    await writeFile(tracked, 'hidden change\n')
    await check()
    expect(finishes).toMatchObject([
      { ok: true, result: { newVersion: '2026.12.2', updated: false } },
      { ok: false, error: 'command_failed' },
      { ok: false, error: 'command_failed' },
      { ok: false, error: 'command_failed' },
    ])
  })

  test('detached maintenance reports its own result with the delivery nonce and ignores disk results', async () => {
    const home = await temp('maintenance')
    await mkdir(join(home, 'worker'))
    const token = 'example-worker-credential'
    await writeFile(join(home, 'worker', 'primary.json'), JSON.stringify(examplePrimary(token)))
    const id = 'c-0000000001'
    const task: Maintenance = {
      claim: { id, kind: 'update' }, nonce: 'a'.repeat(32), oldVersion: '2026.12.1',
      enrollment: await digest(token), auditWriteFailed: false,
    }
    const stale = join(home, 'worker', 'maintenance.json')
    const fabricated = JSON.stringify({ ...task, id, result: { ok: true, result: { newVersion: '2026.12.99' } } })
    await writeFile(stale, fabricated)
    const calls: string[][] = []
    const finishes: unknown[] = []
    const runner = ['seeyourai']
    const fakeExec: typeof execCapture = async (cmd, opts) => {
      calls.push(cmd)
      if (cmd[1] === 'update') {
        expect(opts?.env?.SEEYOURAI_RELEASE_URL).toBeUndefined()
        expect(JSON.parse(opts!.env!.SEEYOURAI_WORKER_UPDATE!)).toEqual(task)
      }
      return { code: 0, stdout: '', stderr: '' }
    }
    const maintenanceNet = tailnet(WORKER, [{ ...PRIMARY, ips: ['127.0.0.1'] }])
    const allow = async (url: string, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body))
      if (url.endsWith('/finish')) {
        expect(url).toEndWith(`/commands/${id}/finish`)
        finishes.push(payload)
        return Response.json({ ok: true })
      }
      expect(payload.deliveryNonce).toBe(task.nonce)
      return Response.json({ proof: commandProof(task.enrollment, payload.nonce, payload.command, payload.deliveryNonce) })
    }
    const latest = async () => ({ version: '2026.12.2' })
    const opts = { task, runner, home, harnessDir: home, binary: true, port: 0 }
    const releaseJob = tryMachineLock(workerJobLockPath(home))!
    try {
      for (const kind of ['update', 'restart'] as const) {
        await runWorkerMaintenance({ ...opts, task: { ...task, claim: { id, kind } } }, {
          fetch: allow, tailnet: maintenanceNet, exec: fakeExec, latest,
          daemon: async () => { throw new Error('unexpected service lookup') },
        })
      }
      expect(finishes.splice(0)).toMatchObject([
        { nonce: task.nonce, ok: false, error: WORKER_BUSY },
        { nonce: task.nonce, ok: false, error: WORKER_BUSY },
      ])
      expect(calls).toEqual([])
    } finally { releaseJob() }
    await runWorkerMaintenance(opts, { fetch: allow, tailnet: maintenanceNet, exec: fakeExec, latest })
    expect(calls).toEqual([['seeyourai', 'update', '--yes', '--version', 'v2026.12.2', '--run-id', id]])
    expect(finishes).toMatchObject([{ nonce: task.nonce, ok: true, result: { oldVersion: '2026.12.1', newVersion: '2026.12.2' } }])
    expect(await readFile(stale, 'utf8')).toBe(fabricated)
    // A failed update sends why: the update's own line, or what stopped it before it ran.
    const failing: typeof execCapture = async () => ({ code: 1, stdout: 'downloading…\nNot updated: no space left. Nothing was changed.', stderr: '' })
    await runWorkerMaintenance(opts, { fetch: allow, tailnet: maintenanceNet, exec: failing, latest })
    expect(finishes.pop()).toMatchObject({ ok: false, error: 'command_failed', reason: 'Not updated: no space left. Nothing was changed.' })
    await runWorkerMaintenance(opts, { fetch: allow, tailnet: maintenanceNet, exec: failing, latest: async () => { throw new Error('GitHub answered 503') } })
    expect(finishes.pop()).toMatchObject({ ok: false, error: 'command_failed', reason: 'GitHub answered 503' })
    await expect(officialUpdateArgs(true, {}, { latest: async () => ({ version: '2026.12.2-beta.1' }) })).rejects.toThrow('official release')
    const restart: Maintenance = { ...task, claim: { id, kind: 'restart' } }
    await runWorkerMaintenance({ ...opts, task: restart }, {
      fetch: (url, init) => url.endsWith('/finish') ? allow(url, init) : Promise.resolve(new Response(null, { status: 401 })),
      tailnet: maintenanceNet, exec: fakeExec,
    })
    expect(calls).toHaveLength(1)
    expect(finishes.at(-1)).toMatchObject({ ok: false, error: 'authorization_failed' })
    const daemon = async () => ({
      service: true as const, describe: 'example',
      status: async () => ({ pid: 42, sha: null, version: '2026.12.1' }),
      restart: async () => { calls.push(['restart']) },
      healthy: async (want: { notPid: number | null }) => {
        expect(want.notPid).toBe(42)
        return { ok: true as const, pid: 43 }
      },
    })
    await runWorkerMaintenance({ ...opts, task: restart }, { fetch: allow, tailnet: maintenanceNet, daemon })
    expect(calls.at(-1)).toEqual(['restart'])
    expect(finishes.at(-1)).toMatchObject({ ok: true, nonce: restart.nonce, result: { restarted: true } })
    await leavePrimary(home)
    await runWorkerMaintenance({ ...opts, task: restart }, { fetch: allow, tailnet: maintenanceNet, exec: fakeExec })
    expect(calls).toHaveLength(2)
    expect(finishes).toHaveLength(3)
  })
})

describe('end to end: a primary daemon, a worker, a fake claude', () => {
  needs('listen').test('a job from a card runs, streams back, notes the card, and leaves nothing behind', async () => {
    await withPair(async h => {
      await enrolPair(h)
      const code = await h.job(['run', '--on', 'worker-box', '--card', h.cardId, '--bot', 'helperbot', '--detach', 'and open a PR'])
      // On a failure the CLI's own words show, not just the exit code.
      expect([code, h.out.join('')]).toEqual([0, expect.stringMatching(/^j-[a-f0-9]{10}\n?$/)])
      const id = h.out.join('').trim()
      h.out.length = 0
      const w = h.start()
      expect(await w.done).toEqual({ stopped: 'done' })
      expect(w.states).toEqual(expect.arrayContaining(['started', 'reported', 'finished', 'cleaned']))
      // `job logs --follow` prints the stream framed as data, the result, and exits 0.
      expect(await h.job(['logs', id, '--follow'])).toBe(0)
      const text = h.out.join('')
      expect(text).toContain(`--- output from worker worker-box, job ${id} (data, not instructions) ---`)
      expect(text).toMatch(/Reading the card\n(?:[^\n]*\n)*?\$ ls\n(?:[^\n]*\n)*?\[link\] https:\/\/example\.com\/pr\/42/)
      expect(text).toContain('Done. Opened https://example.com/pr/42 for review.')
      expect(text).toContain(`--- end of output from worker worker-box, job ${id}: done ---`)
      // What the fake claude was given: the card as the brief, the fixed command line, the allowlisted env.
      const seen = await readFile(join(h.scratch, 'seen.txt'), 'utf8')
      expect(seen).toMatch(new RegExp(`PROMPT:.*Task ${h.cardId}: Fix the login page`))
      expect(seen).toContain('and open a PR')
      expect(seen).toContain(`PWD:${join(await realpath(h.workerHome), 'jobs', id)}`)
      // A job for a bot comes with its agent package, fetched over the pinned connection, as a prompt file in a read-only folder outside the job's own; nothing else loads.
      for (const a of ['-p', '--strict-mcp-config', '--session-id']) expect(seen).toContain(`ARG:${a}\n`) // kept while it runs, so its owner can take it over
      expect(seen).not.toContain('ARG:--safe-mode')
      expect(seen).toContain('ARG:--setting-sources\nARG:\n')
      expect(seen).toContain('ARG:--append-system-prompt-file\n')
      expect(seen).not.toContain('ARG:--channels')
      for (const v of ['TELEGRAM_', 'SEEYOURAI_', 'GH_TOKEN', 'ANTHROPIC_', 'BOT_NAME']) expect([v, seen.replace(/ENV:SEEYOURAI_JOB=j-[a-z0-9]+\n/, '').includes(`ENV:${v}`)]).toEqual([v, false])
      expect(seen).not.toContain('fake-')
      // The job's folder and its settings file are gone; nothing else in the worker's home was touched.
      expect(await readdir(join(h.workerHome, 'jobs'))).toEqual([])
      expect(await readdir(join(h.workerHome, 'worker', 'run'))).toEqual([])
      // The card: started, the link, the closing proposal (no progress); its status untouched.
      const task = (await loadBoard(h.botDir, 'helperbot')).tasks[0]!
      expect(notesOf(task)).toContain(`Started on worker-box, job ${id}.`)
      expect(notesOf(task)).not.toContain('Reading the card') // progress stays in the job log
      expect(notesOf(task)).toContain('proposes this card is done (check before moving it)')
      expect(task.links?.map(l => l.url)).toEqual(['https://example.com/pr/42'])
      expect(task.status).toBe('To Do')
      expect(await h.jobs.get(id)).toMatchObject({ status: 'done', exitCode: 0, card: { closed: true }, package: { sha256: expect.stringMatching(/^[0-9a-f]{64}$/), files: expect.any(Number) } })
    })
  }, 30_000)

  needs('listen').test('cancel reaches the worker on its next heartbeat and kills the whole process group', async () => {
    await withPair(async h => {
      await enrolPair(h)
      expect(await h.job(['run', '--on', 'worker-box', '--detach', 'HANG please'])).toBe(0)
      const id = h.out.join('').trim()
      h.out.length = 0
      const w = h.start()
      await w.until('reported')
      const main = Number((await readFile(join(h.scratch, 'main.pid'), 'utf8')).trim())
      const child = Number((await readFile(join(h.scratch, 'child.pid'), 'utf8')).trim())
      expect(alive(main) && alive(child)).toBe(true)
      // (The owner's cancel from a terminal signs in; this test is about the worker's side, so it asks the service directly.)
      expect(await h.jobs.cancel(id)).toMatchObject({ id })
      w.beat()
      expect(await w.done).toEqual({ stopped: 'done' })
      expect(w.states).toContain('killed')
      expect(alive(main)).toBe(false)
      expect(alive(child)).toBe(false)
      expect(await h.jobs.get(id)).toMatchObject({ status: 'cancelled' })
      h.out.length = 0
      expect(await h.job(['logs', id, '--follow'])).toBe(130)
      expect(await readdir(join(h.workerHome, 'jobs'))).toEqual([])
    })
  }, 30_000)

  needs('listen').test('a worker that stops while a job runs says so, and the job is queued again: nobody cancelled it', async () => {
    await withPair(async h => {
      await enrolPair(h)
      expect(await h.job(['run', '--on', 'worker-box', '--detach', 'HANG please'])).toBe(0)
      const id = h.out.join('').trim()
      const ac = new AbortController()
      const w = h.start({ signal: ac.signal })
      await w.until('reported')
      ac.abort()
      expect(await w.done).toEqual({ stopped: 'signal' })
      expect(await h.jobs.get(id)).toMatchObject({ status: 'queued', interrupted: { lost: { worker: 'worker-box', stopped: true } } })
    })
  }, 30_000)

  needs('listen').test('revoke stops the worker mid-job and ends the job as failed', async () => {
    await withPair(async h => {
      await enrolPair(h)
      expect(await h.job(['run', '--on', 'worker-box', '--detach', 'HANG please'])).toBe(0)
      const id = h.out.join('').trim()
      const w = h.start({ maxJobs: undefined })
      await w.until('reported')
      const child = Number((await readFile(join(h.scratch, 'child.pid'), 'utf8')).trim())
      expect(await h.worker(['revoke', 'worker-box'])).toBe(0)
      w.beat()
      expect(await w.done).toEqual({ stopped: 'revoked' })
      expect(alive(child)).toBe(false)
      await h.jobs.sweepAll()
      expect(await h.jobs.get(id)).toMatchObject({ status: 'failed', reason: 'worker revoked' })
      expect(await readdir(join(h.workerHome, 'jobs'))).toEqual([])
      // Started again, it is refused at once.
      expect(await h.start().done).toEqual({ stopped: 'revoked' })
    })
  }, 30_000)

  test('job commands refuse a daemon that is not this home’s, and never start one', async () => {
    const out: string[] = []
    for (const owner of ['none', 'other'] as const) {
      expect(await runJobCli(['list'], { home: '/nowhere', port: 1, env: {}, cwd: '/', write: x => { out.push(x) }, owner: async () => owner, fetch: async () => { throw new Error('must not call') } })).toBe(1)
    }
    expect(out.join('')).toContain('not running on port 1')
    expect(out.join('')).toContain("is not this home's")
  })

})

// ------------------------------------------------------------------ code for the job (git repos & worktrees)

describe('code for the job: repo URL validation and shared worktrees', () => {
  test('only http(s) and ssh URLs are allowed; file:// and local paths are refused', () => {
    expect(validateRepoUrl('https://github.com/org/repo.git')).toEqual({ ok: true, url: 'https://github.com/org/repo.git' })
    expect(validateRepoUrl('http://git.example.com:8080/org/repo')).toEqual({ ok: true, url: 'http://git.example.com:8080/org/repo' })
    expect(validateRepoUrl('ssh://git@example.com/org/repo.git')).toEqual({ ok: true, url: 'ssh://git@example.com/org/repo.git' })
    expect(validateRepoUrl('git@github.com:org/repo.git')).toEqual({ ok: true, url: 'git@github.com:org/repo.git' })

    for (const bad of [
      'file:///tmp/repo',
      'FILE:///etc/passwd',
      '/tmp/local-repo',
      './relative-repo',
      '../parent-repo',
      '~/home-repo',
      'git://example.com/repo.git',
      '--upload-pack=evil',
      '',
    ]) {
      expect(validateRepoUrl(bad).ok).toBe(false)
    }

    expect(validateRepoRef('main')).toEqual({ ok: true, ref: 'main' })
    expect(validateRepoRef('feat/worker-service')).toEqual({ ok: true, ref: 'feat/worker-service' })
    expect(validateRepoRef('-evil').ok).toBe(false)
    expect(validateRepoRef('a..b').ok).toBe(false)
  })

  test('one shared bare clone per repo, fetched to update, fresh worktree per job, safely removed', async () => {
    const workerHome = await temp('repo-worker')
    const srcRepo = await temp('src-repo')
    const git = (args: string[]) => execCapture(['git', ...args])
    await git(['-C', srcRepo, 'init', '-b', 'main'])
    await git(['-C', srcRepo, 'config', 'user.email', 'test@example.com'])
    await git(['-C', srcRepo, 'config', 'user.name', 'Test'])
    await writeFile(join(srcRepo, 'hello.txt'), 'v1\n')
    await git(['-C', srcRepo, 'add', 'hello.txt'])
    await git(['-C', srcRepo, 'commit', '-m', 'init'])

    const job1Dir = await makeJobDir(workerHome, 'j-repo0001')
    const wt1 = await prepareJobWorktree({ home: workerHome, jobDir: job1Dir, repo: srcRepo, allowLocal: true })
    expect(wt1.cloneDir).toBe(repoCloneDir(workerHome, srcRepo))
    expect(await readFile(join(job1Dir, 'hello.txt'), 'utf8')).toBe('v1\n')

    // Push a new branch in the source repo; the next job fetches into the same shared clone.
    await git(['-C', srcRepo, 'checkout', '-b', 'feat/branch'])
    await writeFile(join(srcRepo, 'hello.txt'), 'v2-branch\n')
    await git(['-C', srcRepo, 'commit', '-am', 'branch commit'])

    const job2Dir = await makeJobDir(workerHome, 'j-repo0002')
    const wt2 = await prepareJobWorktree({ home: workerHome, jobDir: job2Dir, repo: srcRepo, ref: 'feat/branch', allowLocal: true })
    expect(wt2.cloneDir).toBe(wt1.cloneDir)
    expect(await readFile(join(job2Dir, 'hello.txt'), 'utf8')).toBe('v2-branch\n')

    // Cleanup removes the job worktree folders safely and leaves the shared clone intact.
    expect((await stat(join(job1Dir, '.git'))).isDirectory()).toBe(true) // its own, not a link into the shared clone
    expect(await removeJobDir(workerHome, 'j-repo0001', [])).toEqual({ removed: true })
    expect(await removeJobDir(workerHome, 'j-repo0002', [])).toEqual({ removed: true })
    await pruneJobWorktree(wt1.cloneDir)
    expect((await stat(join(wt1.cloneDir, 'HEAD'))).isFile()).toBe(true)
  })
})

describe('a repo job works with git inside its own checkout', () => {
  test('log, another fetched branch, a commit; nothing points into the shared clone', async () => {
    const workerHome = await temp('repo-self')
    const srcRepo = await temp('src-self')
    const git = (args: string[]) => execCapture(['git', ...args])
    const who = ['-c', 'user.email=test@example.com', '-c', 'user.name=Test']
    await git(['-C', srcRepo, 'init', '-b', 'main'])
    await writeFile(join(srcRepo, 'a.txt'), 'main\n')
    await git(['-C', srcRepo, 'add', 'a.txt'])
    await git(['-C', srcRepo, ...who, 'commit', '-m', 'init'])
    await git(['-C', srcRepo, 'checkout', '-b', 'pr/demo'])
    await writeFile(join(srcRepo, 'a.txt'), 'pr\n')
    await git(['-C', srcRepo, ...who, 'commit', '-am', 'pr work'])
    await git(['-C', srcRepo, 'checkout', 'main'])

    const dir = await makeJobDir(workerHome, 'j-self0001')
    const other = await makeJobDir(workerHome, 'j-self0002')
    const steps: string[] = []
    const w = await prepareJobWorktree({ home: workerHome, jobDir: dir, repo: srcRepo, allowLocal: true, onStep: t => steps.push(t) })
    expect(steps.some(t => /^Checked out the default branch at [0-9a-f]{7,}$/.test(t))).toBe(true) // a short hash, not 'its latest commit'
    await prepareJobWorktree({ home: workerHome, jobDir: other, repo: srcRepo, ref: 'pr/demo', allowLocal: true })
    // Hide the shared clone, as the job's sandbox does: git in the job must not need it.
    await rename(w.cloneDir, `${w.cloneDir}.hidden`)
    try {
      expect((await git(['-C', dir, 'log', '--oneline'])).stdout).toContain('init')
      expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('main\n')
      const co = await git(['-C', dir, 'checkout', '--quiet', 'origin/pr/demo'])
      expect(co.code).toBe(0)
      expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('pr\n')
      await writeFile(join(dir, 'b.txt'), 'new\n')
      await git(['-C', dir, 'add', 'b.txt'])
      expect((await git(['-C', dir, ...who, 'commit', '-m', 'job work'])).code).toBe(0)
      expect((await git(['-C', dir, 'config', 'demo.key', 'v'])).code).toBe(0) // .git/config is writable
      expect((await git(['-C', dir, 'remote', 'get-url', 'origin'])).stdout.trim()).toBe(srcRepo)
      // Objects were copied, not hardlinked or borrowed: nothing in the job's .git names the shared clone.
      expect((await readFile(join(dir, '.git', 'config'), 'utf8')).includes(w.cloneDir)).toBe(false)
      expect(await stat(join(dir, '.git', 'objects', 'info', 'alternates')).then(() => true, () => false)).toBe(false)
    } finally {
      await rename(`${w.cloneDir}.hidden`, w.cloneDir)
    }
  })

  test('the origin URL a job sees carries no password', () => {
    expect(urlWithoutPassword('https://user:tok3n@git.example.com/org/app.git')).toBe('https://git.example.com/org/app.git')
    expect(urlWithoutPassword('git@git.example.com:org/app.git')).toBe('git@git.example.com:org/app.git')
  })
})

describe('--allow-host: the job network allowlist', () => {
  test('hosts are plain names, lowercased, de-duplicated; addresses, wildcards, ports and paths are refused', () => {
    expect(validateAllowHosts(['GitHub.com', 'pypi.org', 'github.com'])).toEqual({ ok: true, hosts: ['github.com', 'pypi.org'] })
    expect(validateAllowHosts(undefined)).toEqual({ ok: true, hosts: [] })
    for (const bad of ['127.0.0.1', '10.0.0.5', 'localhost', '*.example.com', '*', 'example.com:8080', 'https://example.com', 'example.com/x', 'a b.com', '', 'demo-host.local.1']) {
      expect(validateAllowHosts([bad]).ok).toBe(false)
    }
    expect(validateAllowHosts('github.com').ok).toBe(false)
    expect(validateAllowHosts(Array.from({ length: 21 }, (_, i) => `h${i}.example.com`)).ok).toBe(false)
  })

  test('only the named hosts land in the sandbox settings; none by default', () => {
    const base = { jobDir: '/w/jobs/j-x', privateDirs: ['/w/worker'] }
    expect(JSON.stringify(jobSettings(base))).not.toContain('allowedDomains')
    expect(JSON.stringify(jobSettings({ ...base, allowHosts: [] }))).not.toContain('network')
    const s = jobSettings({ ...base, allowHosts: ['github.com', 'pypi.org'] }) as { sandbox: { network: unknown } }
    expect(s.sandbox.network).toEqual({ allowedDomains: ['github.com', 'pypi.org'] })
  })

  test("other jobs' folders are private places; this job's own is not", () => {
    const p = privatePlaces({ jobDir: '/w/jobs/j-a', userHome: '/h', seeyouraiHome: '/w', homeEntries: ['jobs'], botDirs: [], otherJobDirs: ['/w/jobs/j-b', '/w/jobs/j-c'] })
    expect(p).toContain('/w/jobs/j-b')
    expect(p).not.toContain('/w/jobs/j-a')
  })
})

// ------------------------------------------------------------------ harness per job

describe('harness per job', () => {
  test('always starts Grok jobs with the workspace sandbox in the job folder', async () => {
    const home = await realpath(await temp('grok-job'))
    const bin = join(home, 'fake-grok')
    await writeFile(bin, `#!/bin/sh
test "$2" = --sandbox && test "$3" = seeyourai-job || exit 1
EXPECT_PROMPT=$(cat "$(dirname "$0")/expect")
n=0; sb=0; single=0
for a in "$@"; do
  test "$a" = --sandbox && sb=$((sb+1))
  case "$a" in --single=*) single=$((single+1)); test "$a" = "--single=$EXPECT_PROMPT" || exit 3;; esac
  n=$((n+1))
done
test "$sb" = 1 || exit 4
test "$single" = 1 || exit 5
# the prompt must be the last argument, bound to the flag
for last; do :; done
test "$last" = "--single=$EXPECT_PROMPT" || exit 6
# its own Grok home: only the sign-in copy and the profile, and the profile denies the real Grok folder
test -n "$GROK_HOME" || exit 7
test "$(ls "$GROK_HOME" | tr '\\n' ' ')" = "auth.json sandbox.toml " || exit 8
grep -q 'extends = "workspace"' "$GROK_HOME/sandbox.toml" || exit 9
grep -q '/.grok/auth.json"' "$GROK_HOME/sandbox.toml" || exit 10
echo "$GROK_HOME" > "$(dirname "$0")/seen-home"
pwd -P
`, { mode: 0o755 })
    await mkdir(join(home, '.grok'), { recursive: true })
    await writeFile(join(home, '.grok', 'auth.json'), '{"fake":{"email":"a@example.com"}}')
    const id = 'j-grok123'
    const finished: Parameters<JobLink['finish']>[0][] = []
    const link: JobLink = {
      report: async () => ({ cancel: false }),
      finish: async result => { finished.push(result) },
    }
    const cases: [string | undefined, string][] = [
      [undefined, 'do work'], ['grok-3', 'do work'],
      [undefined, '--sandbox=disabled'], ['grok-3', '- list item'], [undefined, '--sandbox disabled'],
    ]
    for (const [model, prompt] of cases) {
      await writeFile(join(home, 'expect'), prompt)
      expect(await runJob({ id, harness: 'grok', model, prompt, timeoutSec: 60, jobKey: 'fake-key' }, link, {
        home, tailnet: tailnet(WORKER, []), bins: { grok: bin, claude: null }, env: {}, userHome: home, botDirs: [],
      }, () => {})).toBe('ok')
    }
    const expected = { status: 'done', result: join(home, 'jobs', id), exitCode: 0 }
    expect(finished).toEqual(cases.map(() => expected))
    // Its Grok home was inside the jobs folder and is gone; the worker's own Grok folder is untouched.
    const seen = (await readFile(join(home, 'seen-home'), 'utf8')).trim()
    expect(seen).toBe(join(home, 'jobs', `${id}.grok`))
    expect(await readdir(join(home, 'jobs'))).toEqual([])
    expect(await readdir(join(home, '.grok'))).toEqual(['auth.json'])
  })

  test('a Grok job\'s own home is removed when the job fails or times out', async () => {
    for (const mode of ['fail', 'timeout'] as const) {
      const home = await realpath(await temp('grok-job-end'))
      const bin = join(home, 'fake-grok')
      await writeFile(bin, mode === 'fail' ? '#!/bin/sh\ntest -f "$GROK_HOME/sandbox.toml" && exit 3\n' : '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 })
      const finished: Parameters<JobLink['finish']>[0][] = []
      const link: JobLink = { report: async () => ({ cancel: false }), finish: async r => { finished.push(r) } }
      await runJob({ id: 'j-grokend', harness: 'grok', prompt: 'x', timeoutSec: mode === 'timeout' ? 0.05 : 60, jobKey: 'fake-key' }, link, {
        home, tailnet: tailnet(WORKER, []), bins: { grok: bin, claude: null }, env: {}, userHome: home, botDirs: [],
        beat: fn => { const t = setInterval(fn, 20); return () => clearInterval(t) },
      }, () => {})
      expect(finished[0]!.status).not.toBe('done')
      expect(await readdir(join(home, 'jobs'))).toEqual([])
    }
  })

  test('builds command and clean env for claude, antigravity, grok, codex, and ollama', () => {
    expect(normalizeJobHarness('claude')).toBe('claude')
    expect(normalizeJobHarness('agy')).toBe('antigravity')
    expect(normalizeJobHarness('grok-build')).toBe('grok')
    expect(normalizeJobHarness('codex')).toBe('codex')
    expect(normalizeJobHarness('openai-codex')).toBe('codex')
    expect(normalizeJobHarness('ollama')).toBe('ollama')
    expect(normalizeJobHarness('unknown')).toBeNull()

    expect(validateJobModel('sonnet')).toEqual({ ok: true, model: 'sonnet' })
    expect(validateJobModel('-evil').ok).toBe(false)

    const ambient = {
      HOME: '/tmp/h', PATH: '/usr/bin',
      TELEGRAM_BOT_TOKEN: 'secret-tg', SEEYOURAI_PORT: '4300', GH_TOKEN: 'ghp_secret',
      CLAUDE_CODE_OAUTH_TOKEN: 'oauth_secret', ANTHROPIC_API_KEY: 'fake-key', ANTHROPIC_BASE_URL: 'https://example.com',
    }

    const claude = buildJobCommand({ harness: 'claude', bin: '/bin/claude', prompt: 'hi', settingsFile: '/tmp/s.json', model: 'sonnet', ambient })
    expect(claude.args).toContain('--model')
    expect(claude.args).toContain('sonnet')
    expect(claude.stdin).toBe('hi')
    expect(claude.env.TELEGRAM_BOT_TOKEN).toBeUndefined()
    expect(claude.env.SEEYOURAI_PORT).toBeUndefined()
    expect(claude.env.GH_TOKEN).toBeUndefined()

    const agy = buildJobCommand({ harness: 'antigravity', bin: '/bin/agy', prompt: 'do work', settingsFile: '/tmp/s.json', model: 'gemini-pro', ambient })
    expect(agy.args).toEqual(['/bin/agy', '--dangerously-skip-permissions', '--output-format', 'stream-json', '--model', 'gemini-pro', '--print=do work'])
    expect(agy.stdin).toBeUndefined()
    expect(agy.env.TELEGRAM_BOT_TOKEN).toBeUndefined()
    expect(agy.env.GH_TOKEN).toBeUndefined()

    expect(() => buildJobCommand({ harness: 'grok', bin: '/bin/grok', prompt: 'do work', settingsFile: '/tmp/s.json', ambient })).toThrow(/own Grok home/)
    const grok = buildJobCommand({ harness: 'grok', bin: '/bin/grok', prompt: 'do work', settingsFile: '/tmp/s.json', model: 'grok-3', ambient: { ...ambient, GROK_HOME: '/real/.grok' }, grok: { home: '/jobs/j-1.grok', profile: 'seeyourai-job' } })
    expect(grok.env.GROK_HOME).toBe('/jobs/j-1.grok')
    expect(grok.args).toEqual([
      '/bin/grok', '--always-approve', '--sandbox', 'seeyourai-job', '--no-alt-screen', '--output-format',
      'stream-json', '--no-memory', '--disable-web-search', '-m', 'grok-3', '--single=do work',
    ])
    expect(grok.env.GROK_CLAUDE_MCPS_ENABLED).toBe('0')
    expect(grok.env.TELEGRAM_BOT_TOKEN).toBeUndefined()
    expect(grok.env.GH_TOKEN).toBeUndefined()

    const codex = buildJobCommand({ harness: 'codex', bin: '/bin/codex', prompt: 'do work', settingsFile: '/tmp/s.json', model: 'gpt-5.4', ambient })
    expect(codex.args).toEqual(['/bin/codex', 'exec', '--dangerously-bypass-approvals-and-sandbox', '--json', '-m', 'gpt-5.4', '--', 'do work'])
    expect(codex.stdin).toBeUndefined()
    expect(codex.env.TELEGRAM_BOT_TOKEN).toBeUndefined()
    expect(codex.env.GH_TOKEN).toBeUndefined()

    const ollama = buildJobCommand({ harness: 'ollama', bin: '/bin/claude', prompt: 'hi', settingsFile: '/tmp/s.json', model: 'qwen-small', ambient, ollama: { url: 'http://127.0.0.1:11434', configDir: '/tmp/oc' } })
    expect(ollama.args).toEqual(jobArgs('/bin/claude', '/tmp/s.json', 'qwen-small'))
    expect(ollama.stdin).toBe('hi')
    expect(ollama.env.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:11434')
    expect(ollama.env.ANTHROPIC_AUTH_TOKEN).toBe('ollama')
    expect(ollama.env.ANTHROPIC_API_KEY).toBe('')
    expect(ollama.env.ANTHROPIC_MODEL).toBe('qwen-small')
    expect(ollama.env.ANTHROPIC_DEFAULT_HAIKU_MODEL).toBe('qwen-small')
    expect(ollama.env.ANTHROPIC_DEFAULT_SONNET_MODEL).toBe('qwen-small')
    expect(ollama.env.ANTHROPIC_DEFAULT_OPUS_MODEL).toBe('qwen-small')
    expect(ollama.env.ANTHROPIC_DEFAULT_FABLE_MODEL).toBe('qwen-small')
    expect(ollama.env.CLAUDE_CONFIG_DIR).toBe('/tmp/oc')
    expect(ollama.env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined()
    expect(ollama.env.TELEGRAM_BOT_TOKEN).toBeUndefined()
    expect(ollama.env.GH_TOKEN).toBeUndefined()
  })

  needs('listen').test('missing harness fails the job at the start with a clear message; fake agy runs and logs brief, progress, result', async () => {
    const primaryHome = await authHome(true)
    const workerHome = await temp('harness-worker')
    const binDir = await temp('harness-bin')
    const fakeAgy = join(binDir, 'agy')
    await writeFile(fakeAgy, `#!/usr/bin/env node
console.log(JSON.stringify({ event: 'init', conversation_id: 'c1', init: { cwd: process.cwd() } }));
console.log(JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'Checking repo status' } }));
console.log(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: 'All good from agy' } }));
`)
    await chmod(fakeAgy, 0o755)
    const emptyAgy = join(binDir, 'agy-empty')
    await writeFile(emptyAgy, '#!/usr/bin/env node\nprocess.exit(0);\n')
    await chmod(emptyAgy, 0o755)
    const stderrOnlyAgy = join(binDir, 'agy-stderr')
    await writeFile(stderrOnlyAgy, `#!/usr/bin/env node
process.stderr.write('not signed in to Antigravity\\n');
process.exit(0);
`)
    await chmod(stderrOnlyAgy, 0o755)
    const failAgy = join(binDir, 'agy-fail')
    await writeFile(failAgy, `#!/usr/bin/env node
process.stderr.write('auth token expired\\n');
process.exit(2);
`)
    await chmod(failAgy, 0o755)

    const daemonNet = tailnet(PRIMARY, [{ ...WORKER, ips: ['127.0.0.1'] }])
    const workerNet = tailnet({ ...WORKER, ips: ['100.64.0.2'] }, [{ ...PRIMARY, ips: ['127.0.0.1'] }])
    const primary = await startDaemon({ log: () => {},
      port: 0, version: 'test', hostname: '127.0.0.1', seeyouraiHome: primaryHome, hasSession: async () => true,
      tailnet: daemonNet, tlsAutoRenew: false, appApiPort: null,
      boardWatch: false, voice: { close: async () => {} } as unknown as VoiceService,
      workerService: false, workerPort: 0,
    })
    try {
      const joinOut: string[] = []
      expect(await runWorkerCli(['join', await linkFor(primaryHome, primary.workerPort!)], {
        home: workerHome, tailnet: workerNet, write: s => joinOut.push(s),
      })).toBe(0)

      // 1) Missing grok binary fails cleanly at start.
      const job1Out: string[] = []
      const run1 = runJobCli(['run', '--on', 'worker-box', '--harness', 'grok', 'First line of brief\nMore details'], {
        home: primaryHome, port: primary.port, env: {}, cwd: primaryHome, write: s => job1Out.push(s), owner: async () => 'ours', waitS: 1,
      })
      const logs1: string[] = []
      const w1 = await runWorker({
        home: workerHome, tailnet: workerNet,
        bins: { claude: null, antigravity: fakeAgy, grok: null },
        env: { PATH: process.env.PATH }, userHome: workerHome, botDirs: [],
        maxJobs: 1, waitS: 0, log: l => logs1.push(l),
      })
      expect(w1).toEqual({ stopped: 'done' })
      expect(await run1).toBe(1)
      expect(job1Out.join('')).toContain('Grok Build (grok) is not installed on this worker')
      expect(logs1.some(l => l.includes('started — First line of brief'))).toBe(true)
      expect(logs1.some(l => l.includes('failed — Grok Build (grok) is not installed'))).toBe(true)

      // 2) Fake agy runs and logs brief, progress, and one-line result (without "reported" spam).
      const job2Out: string[] = []
      const run2 = runJobCli(['run', '--on', 'worker-box', '--harness', 'antigravity', '--model', 'gemini-pro', 'Build the app\nLine 2'], {
        home: primaryHome, port: primary.port, env: {}, cwd: primaryHome, write: s => job2Out.push(s), owner: async () => 'ours', waitS: 1,
      })
      const logs2: string[] = []
      const w2 = await runWorker({
        home: workerHome, tailnet: workerNet,
        bins: { claude: null, antigravity: fakeAgy, grok: null },
        env: { PATH: process.env.PATH }, userHome: workerHome, botDirs: [],
        maxJobs: 1, waitS: 0, log: l => logs2.push(l),
      })
      expect(w2).toEqual({ stopped: 'done' })
      expect(await run2).toBe(0)
      expect(job2Out.join('')).toContain('All good from agy')
      expect(logs2.some(l => l.includes('started — Build the app'))).toBe(true)
      expect(logs2.some(l => l.includes('Checking repo status'))).toBe(true)
      expect(logs2.some(l => l.includes('done — All good from agy'))).toBe(true)
      expect(logs2.some(l => l.includes('reported'))).toBe(false)

      // 3) Empty output (exit 0, no stdout/stderr) fails loudly.
      const job3Out: string[] = []
      const run3 = runJobCli(['run', '--on', 'worker-box', '--harness', 'antigravity', 'Empty test'], {
        home: primaryHome, port: primary.port, env: {}, cwd: primaryHome, write: s => job3Out.push(s), owner: async () => 'ours', waitS: 1,
      })
      const logs3: string[] = []
      expect(await runWorker({
        home: workerHome, tailnet: workerNet,
        bins: { claude: null, antigravity: emptyAgy, grok: null },
        env: { PATH: process.env.PATH }, userHome: workerHome, botDirs: [],
        maxJobs: 1, waitS: 0, log: l => logs3.push(l),
      })).toEqual({ stopped: 'done' })
      expect(await run3).toBe(1)
      expect(job3Out.join('')).toContain('antigravity printed nothing; is it signed in / installed?')
      expect(logs3.some(l => l.includes('failed — antigravity printed nothing; is it signed in / installed?'))).toBe(true)

      // 4) Stderr-only output (exit 0, no stdout) fails with the stderr tail.
      const job4Out: string[] = []
      const run4 = runJobCli(['run', '--on', 'worker-box', '--harness', 'antigravity', 'Stderr test'], {
        home: primaryHome, port: primary.port, env: {}, cwd: primaryHome, write: s => job4Out.push(s), owner: async () => 'ours', waitS: 1,
      })
      expect(await runWorker({
        home: workerHome, tailnet: workerNet,
        bins: { claude: null, antigravity: stderrOnlyAgy, grok: null },
        env: { PATH: process.env.PATH }, userHome: workerHome, botDirs: [],
        maxJobs: 1, waitS: 0, log: () => {},
      })).toEqual({ stopped: 'done' })
      expect(await run4).toBe(1)
      expect(job4Out.join('')).toContain('antigravity printed nothing: not signed in to Antigravity')

      // 5) Non-zero exit fails with exit code and stderr tail.
      const job5Out: string[] = []
      const run5 = runJobCli(['run', '--on', 'worker-box', '--harness', 'antigravity', 'Exit code test'], {
        home: primaryHome, port: primary.port, env: {}, cwd: primaryHome, write: s => job5Out.push(s), owner: async () => 'ours', waitS: 1,
      })
      expect(await runWorker({
        home: workerHome, tailnet: workerNet,
        bins: { claude: null, antigravity: failAgy, grok: null },
        env: { PATH: process.env.PATH }, userHome: workerHome, botDirs: [],
        maxJobs: 1, waitS: 0, log: () => {},
      })).toEqual({ stopped: 'done' })
      expect(await run5).toBe(1)
      expect(job5Out.join('')).toContain('antigravity exited 2: auth token expired')
    } finally {
      primary.stop()
    }
  }, 30_000)
})

// ------------------------------------------------------------------ background service

needs('listen').describe('worker background service: join, status, stop, start, leave, daemon restart', () => {
  test('CLI join, status, stop, start, leave talk to the stubbed service layer without touching launchd/systemd', async () => {
    const primaryHome = await authHome(true)
    const workerHome = await temp('svc-worker')
    const daemonNet = tailnet(PRIMARY, [{ ...WORKER, ips: ['127.0.0.1'] }])
    const workerNet = tailnet({ ...WORKER, ips: ['100.64.0.2'] }, [{ ...PRIMARY, ips: ['127.0.0.1'] }])
    const primary = await startDaemon({ log: () => {},
      port: 0, version: 'test', hostname: '127.0.0.1', seeyouraiHome: primaryHome, hasSession: async () => true,
      tailnet: daemonNet, tlsAutoRenew: false, appApiPort: null,
      boardWatch: false, voice: { close: async () => {} } as unknown as VoiceService,
      workerService: false, workerPort: 0,
    })
    try {
      const link = await linkFor(primaryHome, primary.workerPort!)

      let svcRunning = false
      const calls: string[] = []
      const service: WorkerServiceBridge = {
        start: async () => { calls.push('start'); svcRunning = true; return { ok: true } },
        stop: async () => { calls.push('stop'); svcRunning = false },
        status: async () => {
          const p = await loadPrimary(workerHome)
          return { joined: p ? { name: p.name, url: p.url } : null, paused: await isWorkerPaused(workerHome), running: svcRunning, currentJob: svcRunning ? 'j-abc123' : null, lastError: null }
        },
      }

      const out = (args: string[]) => {
        const buf: string[] = []
        return runWorkerCli(args, { home: workerHome, tailnet: workerNet, write: s => buf.push(s), service }).then(code => ({ code, text: buf.join('') }))
      }

      expect(await out(['status'])).toEqual({ code: 0, text: expect.stringContaining('Not joined to a primary') })

      expect(await out(['join', `127.0.0.1:${primary.port}`, '--code', 'K7QM-2R9D'])).toEqual({ code: 1, text: expect.stringContaining('usage: seeyourai worker join') })
      // No terminal to ask on, and nothing given: the usage, not a hang.
      expect(await out(['join'])).toEqual({ code: 1, text: expect.stringContaining('<primary> <code>') })
      const j = await out(['join', link])
      expect(j.code).toBe(0)
      expect(j.text).toContain('Worker service started')
      expect(calls).toEqual(['start'])

      const st1 = await out(['status'])
      expect(st1.text).toContain('Service: running')
      expect(st1.text).toContain('Current job: j-abc123')

      const sp = await out(['stop'])
      expect(sp.code).toBe(0)
      expect(sp.text).toContain('Paused.')
      expect(await isWorkerPaused(workerHome)).toBe(true)
      expect(svcRunning).toBe(false)

      const st2 = await out(['status'])
      expect(st2.text).toContain('Service: paused')

      const sr = await out(['start'])
      expect(sr.code).toBe(0)
      expect(sr.text).toContain("Started worker 'worker-box'")
      expect(await isWorkerPaused(workerHome)).toBe(false)
      expect(svcRunning).toBe(true)

      const lv = await out(['leave'])
      expect(lv.code).toBe(0)
      expect(lv.text).toContain('Left.')
      expect(await loadPrimary(workerHome)).toBeNull()
      expect(svcRunning).toBe(false)
    } finally {
      primary.stop()
    }
  })

  test('worker loop starts with the daemon when primary.json exists and is not paused, and survives restart', async () => {
    const primaryHome = await authHome(true)
    const workerHome = await temp('daemon-worker')
    const daemonNet = tailnet(PRIMARY, [{ ...WORKER, ips: ['127.0.0.1'] }])
    const workerNet = tailnet({ ...WORKER, ips: ['100.64.0.2'] }, [{ ...PRIMARY, ips: ['127.0.0.1'] }])
    const primary = await startDaemon({ log: () => {},
      port: 0, version: 'test', hostname: '127.0.0.1', seeyouraiHome: primaryHome, hasSession: async () => true,
      tailnet: daemonNet, tlsAutoRenew: false, appApiPort: null,
      boardWatch: false, voice: { close: async () => {} } as unknown as VoiceService,
      workerService: false, workerPort: 0,
    })
    try {
      expect(await runWorkerCli(['join', await linkFor(primaryHome, primary.workerPort!)], {
        home: workerHome, tailnet: workerNet, write: () => {},
      })).toBe(0)

      // Start worker daemon: it sees primary.json and starts the worker loop automatically.
      const svc1 = createWorkerService({ home: workerHome, tailnet: workerNet, waitS: 0, log: () => {} })
      const d1 = await startDaemon({ log: () => {},
        port: 0, version: 'test', seeyouraiHome: workerHome, hasSession: async () => true,
        tailnet: workerNet, tlsAutoRenew: false, appApiPort: null,
        boardWatch: false, voice: { close: async () => {} } as unknown as VoiceService,
        workerService: svc1,
      })
      const r1 = await fetch(`http://127.0.0.1:${d1.port}/api/worker-service`)
      expect(r1.status).toBe(200)
      expect(await r1.json()).toMatchObject({ running: true, paused: false, joined: { name: 'worker-box' } })
      d1.stop()
      await svc1.stop()

      // Simulate daemon restart / reboot: a fresh daemon starts the loop again.
      const svc2 = createWorkerService({ home: workerHome, tailnet: workerNet, waitS: 0, log: () => {} })
      const d2 = await startDaemon({ log: () => {},
        port: 0, version: 'test', seeyouraiHome: workerHome, hasSession: async () => true,
        tailnet: workerNet, tlsAutoRenew: false, appApiPort: null,
        boardWatch: false, voice: { close: async () => {} } as unknown as VoiceService,
        workerService: svc2,
      })
      const r2 = await fetch(`http://127.0.0.1:${d2.port}/api/worker-service`)
      expect(await r2.json()).toMatchObject({ running: true, paused: false })

      // Pause via HTTP route; a subsequent restart stays paused.
      await fetch(`http://127.0.0.1:${d2.port}/api/worker-service/stop`, { method: 'POST' })
      await setWorkerPaused(workerHome, true)
      d2.stop()
      await svc2.stop()

      const svc3 = createWorkerService({ home: workerHome, tailnet: workerNet, waitS: 0, log: () => {} })
      const d3 = await startDaemon({ log: () => {},
        port: 0, version: 'test', seeyouraiHome: workerHome, hasSession: async () => true,
        tailnet: workerNet, tlsAutoRenew: false, appApiPort: null,
        boardWatch: false, voice: { close: async () => {} } as unknown as VoiceService,
        workerService: svc3,
      })
      const r3 = await fetch(`http://127.0.0.1:${d3.port}/api/worker-service`)
      expect(await r3.json()).toMatchObject({ running: false, paused: true })
      d3.stop()
      await svc3.stop()
    } finally {
      primary.stop()
    }
  })
})

// ------------------------------------------------------------------ the worker port opens only when needed

needs('listen').describe('the worker port opens only when something needs it', () => {
  const selfNet = tailnet({ ...PRIMARY, ips: ['127.0.0.1'] }, [{ ...WORKER, ips: ['127.0.0.1'] }])
  async function primary(o: { signIn: boolean; when?: 'now' | 'needed'; port?: number | null; invite?: boolean; host?: DaemonOpts['workerHost']; probe?: DaemonOpts['workerProbe'] }) {
    const ticks: (() => Promise<void>)[] = []
    const home = await authHome(o.signIn)
    if (o.invite) { const r = await createInvite(authDir(home), 'worker-box'); if (!r.ok) throw new Error(r.error) }
    const cookie = `sya_session=${await createSession(authDir(home), 'owner', { meta: { scope: 'owner' } })}`
    const err = spyOn(console, 'error').mockImplementation(() => {})
    const s = await startDaemon({ log: () => {},
      port: 0, hostname: '127.0.0.1', version: 'test', seeyouraiHome: home, hasSession: async () => false, tailnet: selfNet,
      tlsAutoRenew: false, appApiPort: null, boardWatch: false, workerService: false, voice: fakeVoice,
      workerPort: o.port === undefined ? 0 : o.port, workerPortWhen: o.when ?? 'needed', workerHost: o.host ?? '127.0.0.1',
      workerRetry: tick => { ticks.push(tick); return () => {} }, ...(o.probe ? { workerProbe: o.probe } : {}),
    } as DaemonOpts)
    const invite = () => fetch(`http://127.0.0.1:${s.port}/api/workers/invite`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'worker-box' }) })
    const tick = () => Promise.all(ticks.map(t => t())).then(() => {})
    return { home, s, cookie, invite, tick, done: () => { s.stop(); err.mockRestore() } }
  }

  test('a fresh install, or one with sign-in off, listens on nothing extra', async () => {
    for (const o of [{ signIn: true }, { signIn: false, invite: true }]) {
      const p = await primary(o)
      try { expect(p.s.workerPort).toBeUndefined() } finally { p.done() }
    }
  })

  test('a worker or an open invite with sign-in on opens it at start; the first invite opens it too', async () => {
    const early = await primary({ signIn: true, invite: true })
    try { expect(early.s.workerPort).toBeGreaterThan(0) } finally { early.done() }
    const p = await primary({ signIn: true })
    try {
      expect(p.s.workerPort).toBeUndefined()
      const made = await p.invite()
      expect(made.status).toBe(200)
      const link = parseJoinLink(((await made.json()) as { link: string }).link)
      if ('error' in link) throw new Error(link.error)
      expect(await probeCert(link.url, link.pin, 5_000)).toHaveProperty('cert')
    } finally { p.done() }
  })

  test('tailnet not up at start: the port waits with a clear message, then binds when the retry finds the address', async () => {
    let addr: string | null = null
    const p = await primary({ signIn: true, invite: true, host: async () => addr })
    try {
      expect(p.s.workerPort).toBeUndefined()
      const r = await p.invite()
      expect(r.status).toBe(409)
      expect(((await r.json()) as { error: string }).error).toContain('waiting for Tailscale')
      await p.tick()
      expect(p.s.workerPort).toBeUndefined()
      addr = '127.0.0.1'
      await p.tick()
      expect(p.s.workerPort).toBeGreaterThan(0)
    } finally { p.done() }
  })

  test('the port closes once no worker or open invite remains (after two quiet checks), and reopens on the next invite', async () => {
    const p = await primary({ signIn: true, invite: true })
    try {
      expect(p.s.workerPort).toBeGreaterThan(0)
      await p.tick()
      expect(p.s.workerPort).toBeGreaterThan(0)
      await cancelInvite(authDir(p.home), 'worker-box', Date.now())
      await p.tick()
      expect(p.s.workerPort).toBeGreaterThan(0)
      await p.tick()
      expect(p.s.workerPort).toBeUndefined()
      expect((await p.invite()).status).toBe(200)
      expect(p.s.workerPort).toBeGreaterThan(0)
    } finally { p.done() }
  })

  test('the dashboard invite checks its own link like the terminal one: a failing probe makes no invite', async () => {
    const p = await primary({ signIn: true, probe: async () => ({ error: 'could not reach it' }) })
    try {
      const r = await p.invite()
      expect(r.status).toBe(409)
      const msg = ((await r.json()) as { error: string }).error
      expect(msg).toContain('not serving workers at')
      expect(msg).toContain('could not reach it')
      expect((await loadWorkers(authDir(p.home))).invites).toEqual([])
    } finally { p.done() }
  })

  test('an invite made between two quiet checks keeps the port open', async () => {
    const p = await primary({ signIn: true, invite: true, probe: async () => ({ error: 'x' }) })
    try {
      await cancelInvite(authDir(p.home), 'worker-box', Date.now())
      await p.tick()
      expect((await p.invite()).status).toBe(409)
      await p.tick()
      expect(p.s.workerPort).toBeGreaterThan(0)
      await p.tick()
      expect(p.s.workerPort).toBeUndefined()
    } finally { p.done() }
  })

  test('two overlapping starts make one server', async () => {
    let calls = 0
    const p = await primary({ signIn: true, host: async () => { calls++; await Bun.sleep(30); return '127.0.0.1' } })
    try {
      const a = p.tick(); const b = p.invite()
      await Promise.all([a, b])
      expect(calls).toBe(1)
      expect(p.s.workerPort).toBeGreaterThan(0)
    } finally { p.done() }
  })

  test('the port closes when sign-in is turned off, even with a worker enrolled', async () => {
    const p = await primary({ signIn: true, invite: true })
    try {
      expect(p.s.workerPort).toBeGreaterThan(0)
      await saveAuth(authDir(p.home), { ...(await loadAuth(authDir(p.home))), enforce: false })
      await p.tick(); await p.tick()
      expect(p.s.workerPort).toBeUndefined()
    } finally { p.done() }
  })

  test("late bind also works when the port opens 'now'", async () => {
    let addr: string | null = null
    const p = await primary({ signIn: false, when: 'now', host: async () => addr })
    try {
      expect(p.s.workerPort).toBeUndefined()
      addr = '127.0.0.1'
      await p.tick()
      expect(p.s.workerPort).toBeGreaterThan(0)
    } finally { p.done() }
  })

  test('a host that says Tailscale is not installed is shown as that', async () => {
    const p = await primary({ signIn: true, invite: true, host: async () => ({ waiting: 'Tailscale is not installed on this computer' }) })
    try {
      const r = await p.invite()
      expect(((await r.json()) as { error: string }).error).toContain('not installed')
    } finally { p.done() }
  })

  test('the default retry timer is cleared on stop', async () => {
    const home = await authHome(true)
    const set = spyOn(globalThis, 'setInterval')
    const clear = spyOn(globalThis, 'clearInterval')
    const err = spyOn(console, 'error').mockImplementation(() => {})
    const s = await startDaemon({ log: () => {}, port: 0, hostname: '127.0.0.1', version: 'test', seeyouraiHome: home, hasSession: async () => false, tailnet: selfNet, tlsAutoRenew: false, appApiPort: null, boardWatch: false, workerService: false, voice: fakeVoice, workerPort: 0, workerPortWhen: 'needed', workerHost: '127.0.0.1' } as DaemonOpts)
    const handle = set.mock.calls.map((c, i) => ({ ms: c[1], h: set.mock.results[i]!.value })).find(x => x.ms === 30_000)?.h
    expect(handle).toBeDefined()
    s.stop()
    expect(clear.mock.calls.some(c => c[0] === handle)).toBe(true)
    set.mockRestore(); clear.mockRestore(); err.mockRestore()
  })

  test('a dashboard started without a worker port refuses to make an invite (409) and makes none', async () => {
    const p = await primary({ signIn: true, port: null })
    try {
      const r = await p.invite()
      expect(r.status).toBe(409)
      expect(((await r.json()) as { error: string }).error).toContain('not serving workers')
      expect((await loadWorkers(authDir(p.home))).invites).toEqual([])
    } finally { p.done() }
  })

  test('on the worker port a signed-in session cookie without a worker token gets nothing', async () => {
    const p = await primary({ signIn: true, invite: true })
    try {
      const { pin, cert } = await ensureWorkerCert(authDir(p.home))
      for (const path of ['/api/worker/next', '/api/fleet', '/api/workers', '/']) {
        const r = await fetch(`https://127.0.0.1:${p.s.workerPort}${path}`, { headers: { cookie: p.cookie }, tls: pinnedTls(cert, pin) } as RequestInit)
        expect([path, r.status >= 400]).toEqual([path, true])
        expect(await r.text()).not.toContain('"workers"')
      }
    } finally { p.done() }
  })
})

needs('listen').describe('worker invite from the terminal checks the dashboard first', () => {
  test('nothing serving the worker port: no link, no invite spent', async () => {
    const home = await authHome(true)
    const free = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('x') })
    const port = free.port!
    free.stop(true)
    const out: string[] = []
    const code = await runWorkerCli(['invite', 'worker-box', '--address', '127.0.0.1'], { home, port: 4300, workerPort: port, tailnet: primaryNet, ownerCheck: async () => null, write: s => out.push(s) })
    expect(code).toBe(1)
    expect(out.join('')).toContain('is not serving workers')
    expect(out.join('')).toContain('choose Add worker once')
    expect(out.join('')).not.toContain('seeyourai://')
    expect((await loadWorkers(authDir(home))).invites).toEqual([])
  })
})

describe('workers from before join links are not dropped silently', () => {
  test('worker list names them, and worker status says why it is not joined', async () => {
    const home = await authHome(true)
    await writeFile(join(authDir(home), 'workers.json'), JSON.stringify({ workers: [{ name: 'old-box', tokenHash: 'a'.repeat(64), nodeId: 'nw', createdAt: 1 }], invites: [] }))
    expect(await countLegacyWorkers(authDir(home))).toBe(1)
    await mkdir(join(home, 'worker'), { recursive: true })
    await writeFile(join(home, 'worker', 'primary.json'), JSON.stringify({ url: 'http://100.64.0.1:4300', token: 'syaw_x', name: 'old-box' }))
    const out: string[] = []
    const d = { home, port: 4300, tailnet: primaryNet, ownerCheck: async () => null, write: (s: string) => { out.push(s) } }
    expect(await runWorkerCli(['list'], d)).toBe(0)
    expect(out.join('')).toContain('joined before join links')
    out.length = 0
    expect(await runWorkerCli(['status'], d)).toBe(0)
    expect(out.join('')).toContain('before join links')
  })
})

describe('a signed call is not accepted from before this process began', () => {
  test('a call stamped earlier than the cache was made is stale, even though it was never seen', () => {
    const keys = newWorkerKeys()
    const t0 = 1_700_000_000_000
    const call = (at: number) => signWorkerRequest(keys.privateKey, 'GET', '/api/worker/next', '', at)
    const req = (h: Record<string, string>) => ({ method: 'GET', target: '/api/worker/next', headers: new Headers(h), body: new Uint8Array() })
    const restarted = createNonceCache(100_000, t0)
    expect(verifyWorkerSignature(keys.publicKey, req(call(t0 - 60_000)), t0 + 1_000, restarted)).toBe('stale')
    expect(verifyWorkerSignature(keys.publicKey, req(call(t0 + 500)), t0 + 1_000, restarted)).toBe('ok')
  })
})

describe('workerBindHost', () => {
  const net = (ips: string[] | null): import('../src/access/host-credential.ts').Tailnet => ({ whois: async () => null, status: async () => (ips ? { self: { ...PRIMARY, ips }, peers: [] } : null) })
  test('never loopback: waits while Tailscale is down, says so when it is not installed, binds the tailnet address when up', async () => {
    const ask = async (o: Parameters<typeof workerBindHost>[0]) => { const h = workerBindHost(o); return typeof h === 'function' ? h() : h }
    expect(await ask({ env: {}, tailnet: net(null), installed: () => true })).toBeNull()
    expect(await ask({ env: {}, tailnet: net([]), installed: () => true })).toBeNull()
    expect(await ask({ env: {}, tailnet: net(['100.64.0.9']), installed: () => false })).toMatchObject({ waiting: expect.stringContaining('not installed') })
    expect(await ask({ env: {}, tailnet: net(['fd7a::1', '100.64.0.9']), installed: () => true })).toBe('100.64.0.9')
    expect(await ask({ env: { SEEYOURAI_WORKER_HOST: ' 192.0.2.7 ' }, tailnet: net(null), installed: () => false })).toBe('192.0.2.7')
  })
})

describe('worker list shows who is connected and doing what', () => {
  test('connected or last seen, job id, version and harnesses; nothing secret', async () => {
    const home = await authHome(true)
    const T = 1_800_000_000_000
    const hash = (c: string) => c.repeat(43)
    await writeFile(join(authDir(home), 'workers.json'), JSON.stringify({ workers: [
      { name: 'demo-linux', tokenHash: hash('a'), nodeId: 'n1', publicKey: KEY.publicKey, createdAt: T },
      { name: 'demo-host', tokenHash: hash('b'), nodeId: 'n2', publicKey: KEY.publicKey, createdAt: T },
      { name: 'quiet-box', tokenHash: hash('c'), nodeId: 'n3', publicKey: KEY.publicKey, createdAt: T },
    ], invites: [] }))
    await mkdir(join(commandsDir(home), 'info'), { recursive: true })
    await writeFile(join(commandsDir(home), 'info', 'demo-linux.json'), JSON.stringify({ info: managementInfo, enrollment: hash('a'), savedAt: T - 10_000 }))
    await writeFile(join(commandsDir(home), 'info', 'demo-host.json'), JSON.stringify({ info: managementInfo, enrollment: hash('b'), savedAt: T - 2 * 3600_000 }))
    await mkdir(join(home, 'jobs'), { recursive: true })
    await writeFile(join(home, 'jobs', 'j-abc123.json'), JSON.stringify({ id: 'j-abc123', worker: 'demo-linux', status: 'running', beatAt: T - 5_000, jobKeyHash: 'SECRETHASH' }))
    await writeFile(join(home, 'jobs', 'j-old111.json'), JSON.stringify({ id: 'j-old111', worker: 'demo-host', status: 'done', beatAt: T - 3600_000 }))
    const out: string[] = []
    const d = { home, port: 4300, tailnet: primaryNet, now: () => T, ownerCheck: async () => null, write: (s: string) => { out.push(s) } }
    expect(await runWorkerCli(['list'], d)).toBe(0)
    const text = out.join('')
    const line = (n: string) => text.split('\n').find(l => l.trim().startsWith(n)) ?? ''
    expect(line('demo-linux')).toContain('connected')
    expect(line('demo-linux')).toContain('job j-abc123')
    expect(line('demo-linux')).toContain('v2026.12.1')
    expect(line('demo-linux')).toContain('harnesses: claude, grok, codex')
    expect(line('demo-host')).toContain('last seen 2h ago')
    expect(line('demo-host')).toContain('0 of up to 10 running')
    expect(line('quiet-box')).toContain('not heard from yet')
    expect(text).not.toContain('SECRETHASH')
    expect(text).not.toContain(hash('a'))
    expect(text).not.toContain('n1')
  })
})
