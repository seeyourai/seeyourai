// A joined worker comes back by itself, and what waits for it is delivered or explained.
//   - the worker service retries with backoff when a run ends in an error (Tailscale not ready at
//     startup, the primary unreachable): a restart, update or reboot never leaves it stopped;
//   - a paused worker stays stopped; a revoked one stops for good;
//   - a passing refusal from the primary (401, revoked: false) is waited out, never taken as a revocation;
//   - a command queued while the worker is away is delivered when it connects, and fails in plain
//     words when it never does; a queued job says it is waiting for its worker.
// No sleeps: every wait is injected. No real Tailscale, daemon, home or primary.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir, saveAuth, loadAuth } from '../src/access/auth-store.ts'
import { createGate } from '../src/access/gate.ts'
import { createNodeIdentifier, type Tailnet, type TailnetNode } from '../src/access/host-credential.ts'
import { generateSelfSignedCert } from '../src/lib/core/x509-self-signed.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { commandErrorWords, commandWaitWords } from '../src/workers/worker-command-words.ts'
import { COMMAND_TIMEOUT_MS, createWorkerCommandService, type WorkerInfo } from '../src/workers/worker-commands.ts'
import { createWorkerVerifier } from '../src/workers/worker-auth.ts'
import { createInvite, consumeInvite } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys, signWorkerRequest, spkiPin } from '../src/workers/worker-trust.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { runWorker } from '../src/workers/worker-agent.ts'
import { MACHINE_HEADER, parseMachineHeader } from '../src/workers/local-jobs.ts'
import { createWorkerService, WORKER_RETRY_MAX_MS, WORKER_RETRY_MIN_MS } from '../src/workers/worker-service.ts'
import { awayLine } from '../src/ui/run-rows.ts'
import { setWorkerPaused } from '../src/workers/worker-kit.ts'
import { LEGACY_REFUSAL_MS, REFUSAL_BACKOFF_MAX_MS, REFUSAL_BACKOFF_MIN_MS, primaryPath } from '../src/workers/worker-primary.ts'
import type { PrimaryFile } from '../src/workers/worker-types.ts'

const temps: string[] = []
const temp = async (tag: string) => {
  const d = await mkdtemp(join(tmpdir(), `syai-resume-${tag}-`))
  temps.push(d)
  return d
}
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const node = (o: Partial<TailnetNode>): TailnetNode => ({ nodeId: 'n?', userId: 'u1', tagged: false, name: 'x', hostname: 'x', ips: [], ...o })
const PRIMARY = node({ nodeId: 'np', name: 'demo-host', hostname: 'demo-host', ips: ['127.0.0.1'] })
const WORKER = node({ nodeId: 'nw', name: 'worker-box', hostname: 'worker-box', ips: ['100.64.0.2'] })

/** The worker's view of the tailnet; `up()` false = Tailscale cannot say yet (just booted, or busy). */
function workerNet(up: () => boolean): Tailnet {
  return {
    whois: async ip => (up() ? [WORKER, PRIMARY].find(n => n.ips.includes(ip)) ?? null : null),
    status: async () => (up() ? { self: WORKER, peers: [PRIMARY] } : null),
  }
}

async function joinedHome(): Promise<string> {
  const home = await temp('worker')
  const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
  const file: PrimaryFile = { url: 'https://127.0.0.1:4303', pin: spkiPin(cert), cert, token: 'syaw_example', privateKey: newWorkerKeys().privateKey, primaryNodeId: PRIMARY.nodeId, name: 'worker-box', joinedAt: 0 }
  await mkdir(join(home, 'worker'), { recursive: true })
  await writeFile(primaryPath(home), JSON.stringify(file))
  return home
}

const info: WorkerInfo = {
  version: '2026.12.1', os: { platform: 'Linux', release: '6.8', arch: 'x64' }, cpuCores: 4,
  memory: { totalBytes: 8 * 1024 ** 3, freeBytes: 4 * 1024 ** 3 }, disk: null,
  harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false },
  agents: [], uptimeSec: 60, collectedAt: 0,
}

/**
 * A fake primary. Each poll takes the next scripted answer; with none left it hangs like a long
 * poll until the run is stopped. `polled()` resolves once the n-th poll has arrived.
 */
function fakePrimary(script: { next?: Response[]; commands?: Response[] } = {}) {
  const calls: string[] = []
  const waiters: { n: number; done: () => void }[] = []
  const polls = () => calls.filter(c => c.includes('/next')).length
  const hang = (signal?: AbortSignal | null) => new Promise<Response>((_, reject) => {
    if (signal?.aborted) return reject(new Error('aborted'))
    signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
  })
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const path = new URL(url).pathname
    calls.push(path)
    for (const w of waiters.filter(w => polls() >= w.n)) { waiters.splice(waiters.indexOf(w), 1); w.done() }
    if (path === '/api/worker/info') return Response.json({ ok: true })
    const queue = path === '/api/worker/next' ? script.next : path === '/api/worker/commands/next' ? script.commands : undefined
    const answer = queue?.shift()
    return answer ?? hang(init?.signal)
  }
  const polled = (n: number) => new Promise<void>(done => { if (polls() >= n) done(); else waiters.push({ n, done }) })
  return { fetch, calls, polled, polls }
}

const refused = (revoked?: boolean) => Response.json({ error: 'refused', ...(revoked === undefined ? {} : { revoked }) }, { status: 401 })

describe('the worker service comes back by itself', () => {
  test('Tailscale not ready when the daemon starts: it retries with growing waits, then takes work; a restart resumes it', async () => {
    const home = await joinedHome()
    let up = false
    const waits: number[] = []
    const primary = fakePrimary()
    const opts = {
      home, tailnet: workerNet(() => up), fetch: primary.fetch, waitS: 0, log: () => {}, botDirs: async () => [],
      manage: { collectInfo: async () => info }, costBuckets: async () => ({}), pause: async () => {},
      // Two failed tries, then Tailscale answers.
      sleep: async (ms: number) => { waits.push(ms); if (waits.length === 2) up = true },
    }
    const svc = createWorkerService(opts)
    await svc.startIfReady()
    await primary.polled(1)
    expect(waits).toEqual([WORKER_RETRY_MIN_MS, WORKER_RETRY_MIN_MS * 2])
    expect(await svc.status()).toMatchObject({ running: true, paused: false, joined: { name: 'worker-box' } })
    await svc.stop()
    expect(await svc.status()).toMatchObject({ running: false, paused: false })

    // The daemon restarts (an update, `daemon restart`, a reboot): a fresh service picks it up again.
    const before = primary.polls()
    const svc2 = createWorkerService(opts)
    await svc2.startIfReady()
    await primary.polled(before + 1)
    expect((await svc2.status()).running).toBe(true)
    await svc2.stop()
  })

  test('a connected worker says how busy it is with its own calls, at most about once a minute', async () => {
    const home = await joinedHome()
    const said: (string | null)[] = []
    let t = 1_800_000_000_000
    const machine = { totalMemBytes: 8 * 1024 ** 3, availableMemBytes: 6 * 1024 ** 3, cores: 4, load1: 1, cpuBusy: 0.25 }
    let done!: () => void
    const enough = new Promise<void>(r => { done = r })
    const stop = new AbortController()
    const run = runWorker({
      home, tailnet: workerNet(() => true), waitS: 0, log: () => {}, botDirs: [], env: {}, userHome: home, manage: { collectInfo: async () => info }, pause: async () => {},
      now: () => t, machine: async () => machine, signal: stop.signal,
      fetch: async (url: string, init?: RequestInit) => {
        const path = new URL(url).pathname
        if (path === '/api/worker/info') return Response.json({ ok: true })
        // Ten seconds between two calls; twelve calls are two minutes.
        if (path === '/api/worker/commands/next' && said.length < 12) { said.push(new Headers(init?.headers).get(MACHINE_HEADER)); t += 10_000; return new Response(null, { status: 204 }) }
        if (said.length === 12) done()
        return new Promise<Response>((_, no) => { if (init?.signal?.aborted) no(new Error('aborted')); init?.signal?.addEventListener('abort', () => no(new Error('aborted')), { once: true }) })
      },
    })
    await enough
    stop.abort()
    await run
    const sent = said.filter(x => x !== null)
    expect(sent.length).toBeGreaterThanOrEqual(2)
    expect(sent.length).toBeLessThanOrEqual(3)
    expect(parseMachineHeader(sent[0]!)).toEqual(machine)
  })

  test('the waits double up to the cap, and the status says it is reconnecting and why', async () => {
    const home = await joinedHome()
    const waits: number[] = []
    let resume!: () => void
    const parked = new Promise<void>(r => { resume = r })
    let tries = 0
    const svc = createWorkerService({
      home, tailnet: workerNet(() => false), waitS: 0, log: () => {}, botDirs: async () => [], manage: { collectInfo: async () => info }, costBuckets: async () => ({}),
      now: () => 1_800_000_000_000,
      sleep: async (ms, signal) => {
        waits.push(ms)
        if (++tries < 9) return
        // Stay in the ninth wait until stopped.
        await new Promise<void>(r => { signal.addEventListener('abort', () => r(), { once: true }); resume() })
      },
    })
    await svc.startIfReady()
    await parked
    expect(waits).toEqual([5_000, 10_000, 20_000, 40_000, 80_000, 160_000, WORKER_RETRY_MAX_MS, WORKER_RETRY_MAX_MS, WORKER_RETRY_MAX_MS])
    const st = await svc.status()
    expect(st).toMatchObject({ running: true, retryAt: 1_800_000_000_000 + WORKER_RETRY_MAX_MS, lastError: expect.stringContaining('Tailscale cannot confirm the primary') })
    await svc.stop()
    expect(await svc.status()).toMatchObject({ running: false })
  })

  test('paused: it stays stopped across a restart, and asks the primary nothing', async () => {
    const home = await joinedHome()
    await setWorkerPaused(home, true)
    const primary = fakePrimary()
    const svc = createWorkerService({ home, tailnet: workerNet(() => true), fetch: primary.fetch, waitS: 0, log: () => {}, botDirs: async () => [], manage: { collectInfo: async () => info }, costBuckets: async () => ({}) })
    await svc.startIfReady()
    expect(await svc.status()).toMatchObject({ running: false, paused: true })
    expect(primary.calls).toEqual([])
  })

  test('a passing refusal is waited out; a revocation stops it for good and says so', async () => {
    const home = await joinedHome()
    const primary = fakePrimary({ next: [refused(false), refused(false), new Response(null, { status: 204 }), refused(true)] })
    const waits: number[] = []
    let ended!: () => void
    const stopped = new Promise<void>(r => { ended = r })
    const svc = createWorkerService({
      home, tailnet: workerNet(() => true), fetch: primary.fetch, waitS: 0, log: () => {}, botDirs: async () => [],
      manage: { collectInfo: async () => info }, costBuckets: async () => ({}), pause: async ms => { waits.push(ms) },
      sleep: async () => { throw new Error('a revoked worker is not retried') },
    })
    await svc.startIfReady()
    // The status flips to stopped when the run ends: poll the status, no clock involved.
    const until = async () => { for (;;) { if (!(await svc.status()).running) return ended(); await Promise.resolve() ; await new Promise(r => setImmediate(r)) } }
    void until()
    await stopped
    expect(primary.calls.filter(c => c === '/api/worker/next')).toHaveLength(4)
    expect(waits.filter(ms => ms >= 15_000)).toEqual([15_000, 30_000])
    expect(await svc.status()).toMatchObject({ running: false, lastError: expect.stringContaining('revoked') })
  })

  test('refused calls back off from 15 s, doubling to 5 min, and start over after a good answer', async () => {
    const home = await joinedHome()
    const primary = fakePrimary({ next: [...Array.from({ length: 8 }, () => refused(false)), new Response(null, { status: 204 }), refused(false), refused(true)] })
    const waits: number[] = []
    const out = await runWorker({
      home, tailnet: workerNet(() => true), fetch: primary.fetch, waitS: 0, log: () => {}, botDirs: [], env: {}, userHome: home,
      pause: async ms => { waits.push(ms) },
    })
    expect(out).toEqual({ stopped: 'revoked' })
    const refusedWaits = waits.filter(ms => ms >= REFUSAL_BACKOFF_MIN_MS)
    expect(refusedWaits).toEqual([15_000, 30_000, 60_000, 120_000, 240_000, REFUSAL_BACKOFF_MAX_MS, REFUSAL_BACKOFF_MAX_MS, REFUSAL_BACKOFF_MAX_MS, 15_000])
  })

  test('a different machine holding the primary address ends the run as a mismatch; a failed lookup does not', async () => {
    const home = await joinedHome()
    const base = { home, fetch: fakePrimary().fetch, waitS: 0, log: () => {}, botDirs: [], env: {}, userHome: home }
    // Tailscale names a machine at that address, but it belongs to someone else.
    const stranger = node({ nodeId: 'nx', userId: 'u2', name: 'stranger', hostname: 'stranger', ips: ['127.0.0.1'] })
    const net: Tailnet = { whois: async () => stranger, status: async () => ({ self: WORKER, peers: [stranger] }) }
    expect(await runWorker({ ...base, tailnet: net })).toEqual({ error: 'the primary no longer matches the enrolled Tailscale node' })
    // So is one of the owner's other machines, and a tagged one.
    const other = node({ ...stranger, userId: WORKER.userId })
    expect(await runWorker({ ...base, tailnet: { whois: async () => other, status: async () => ({ self: WORKER, peers: [other] }) } })).toEqual({ error: 'the primary no longer matches the enrolled Tailscale node' })
    const tagged = node({ ...stranger, tagged: true })
    expect(await runWorker({ ...base, tailnet: { whois: async () => tagged, status: async () => null } })).toEqual({ error: 'the primary no longer matches the enrolled Tailscale node' })
    // The machine is named but this one's own lookup did not answer, or the first answer was slow: unknown, never another machine.
    const named = workerNet(() => true)
    expect(await runWorker({ ...base, tailnet: { whois: named.whois, status: async () => null } })).toMatchObject({ error: expect.stringContaining('cannot confirm') })
    let asked = 0
    expect(await runWorker({ ...base, tailnet: { whois: async ip => (asked++ === 0 ? null : named.whois(ip)), status: named.status } })).toMatchObject({ error: expect.stringContaining('cannot confirm') })
    // A lookup that fails is only unknown.
    expect(await runWorker({ ...base, tailnet: workerNet(() => false) })).toMatchObject({ error: expect.stringContaining('cannot confirm') })
  })

  test('an older primary (a bare 401) is taken as a revocation only after it has refused for minutes', async () => {
    const home = await joinedHome()
    let now = 1_800_000_000_000
    const answers = Array.from({ length: 20 }, () => refused())
    const primary = fakePrimary({ next: answers })
    const out = await runWorker({
      home, tailnet: workerNet(() => true), fetch: primary.fetch, waitS: 0, log: () => {}, botDirs: [], env: {}, userHome: home,
      now: () => now, pause: async ms => { now += ms },
    })
    expect(out).toEqual({ stopped: 'revoked' })
    const tries = primary.calls.filter(c => c === '/api/worker/next').length
    // Every 15 s for three minutes: 13 calls, not 1.
    expect(tries).toBe(LEGACY_REFUSAL_MS / 15_000 + 1)
  })
})

describe('the primary says whether a refused worker was revoked', () => {
  test('unknown token: revoked; a real worker Tailscale cannot vouch for just now: refused, try again', async () => {
    const home = await temp('primary')
    const dir = authDir(home)
    await saveAuth(dir, { ...(await loadAuth(dir)), enforce: true, pinHash: 'x' })
    const keys = newWorkerKeys()
    const inv = await createInvite(dir, 'worker-box')
    if (!inv.ok) throw new Error(inv.error)
    const got = await consumeInvite(dir, inv.token, { nodeId: WORKER.nodeId, publicKey: keys.publicKey }, Date.now())
    if (!got.ok) throw new Error(got.error)
    let tailscaleUp = false
    // Tailscale answers are kept a minute; each call here is a minute after the last.
    let clock = 1_800_000_000_000
    const net: Tailnet = {
      whois: async ip => (tailscaleUp ? [PRIMARY, WORKER].find(n => n.ips.includes(ip)) ?? null : null),
      status: async () => ({ self: PRIMARY, peers: [WORKER] }),
    }
    const gate = createGate({
      authDirPath: dir, peerAccess: { trustLoopback: true }, loginOnly: { cidrs: [] },
      verifyHost: async () => ({ kind: 'unknown' }),
      verifyWorker: createWorkerVerifier(dir, createNodeIdentifier(net, { now: () => (clock += 61_000) }), { log: () => {} }),
      tokenOf: () => undefined, logRefusal: () => {}, log: () => {},
    })
    const call = async (token: string) => {
      const headers = new Headers({ authorization: `Bearer ${token}`, ...signWorkerRequest(keys.privateKey, 'GET', '/api/worker/next?wait=0', '', Date.now()) })
      const req = new Request('https://100.64.0.1:4303/api/worker/next?wait=0', { headers })
      const g = await gate(req, new URL(req.url), '100.64.0.2')
      return 'response' in g ? { status: g.response.status, body: await g.response.json() as Record<string, unknown> } : { status: 200, body: {} }
    }
    expect(await call('syaw_not-a-worker')).toMatchObject({ status: 401, body: { revoked: true } })
    expect(await call(got.token)).toMatchObject({ status: 401, body: { revoked: false } })
    tailscaleUp = true
    expect((await call(got.token)).status).toBe(200)
  })

  /** A primary's gate with one enrolled worker; `peers` are what its Tailscale knows. */
  async function gateRig(opts: { extraCidrs?: string } = {}) {
    const home = await temp('primary')
    const dir = authDir(home)
    await saveAuth(dir, { ...(await loadAuth(dir)), enforce: true, pinHash: 'x' })
    const keys = newWorkerKeys()
    const inv = await createInvite(dir, 'worker-box')
    if (!inv.ok) throw new Error(inv.error)
    const got = await consumeInvite(dir, inv.token, { nodeId: WORKER.nodeId, publicKey: keys.publicKey }, Date.now())
    if (!got.ok) throw new Error(got.error)
    const OTHER = node({ nodeId: 'no', name: 'other-box', hostname: 'other-box', ips: ['100.64.0.9'] })
    const net: Tailnet = {
      whois: async ip => [PRIMARY, WORKER, OTHER].find(n => n.ips.includes(ip)) ?? null,
      status: async () => ({ self: PRIMARY, peers: [WORKER, OTHER] }),
    }
    let now = 1_800_000_000_000
    const gate = createGate({
      authDirPath: dir, peerAccess: { trustLoopback: true, extraCidrs: opts.extraCidrs }, loginOnly: { cidrs: [] },
      verifyHost: async () => ({ kind: 'unknown' }),
      verifyWorker: createWorkerVerifier(dir, createNodeIdentifier(net, { now: () => (now += 61_000) }), { now: () => now, log: () => {} }),
      tokenOf: () => undefined, logRefusal: () => {}, log: () => {},
    })
    const call = async (peer: string, token: string, at = now) => {
      const headers = new Headers({ authorization: `Bearer ${token}`, ...signWorkerRequest(keys.privateKey, 'GET', '/api/worker/next?wait=0', '', at) })
      const req = new Request('https://100.64.0.1:4303/api/worker/next?wait=0', { headers })
      const g = await gate(req, new URL(req.url), peer)
      return 'response' in g ? { status: g.response.status, body: await g.response.json() as Record<string, unknown> } : { status: 200, body: {} }
    }
    return { call, token: got.token, now: () => now }
  }

  test('a worker token from another machine, from the primary itself, or from outside the tailnet is revoked; a stale signature from its own machine is only refused', async () => {
    const r = await gateRig({ extraCidrs: '192.168.1.0/24' })
    // Another node of the same owner: not this worker's machine.
    expect(await r.call('100.64.0.9', r.token)).toMatchObject({ status: 401, body: { revoked: true } })
    // The primary calling with it.
    expect(await r.call('127.0.0.1', r.token)).toMatchObject({ status: 401, body: { revoked: true } })
    // Not a tailnet address at all (trusted by config): never a passing refusal.
    expect(await r.call('192.168.1.5', r.token)).toMatchObject({ status: 401, body: { revoked: true } })
    // Its own machine, a signature an hour old: refused, try again.
    expect(await r.call('100.64.0.2', r.token, r.now() - 3_600_000)).toMatchObject({ status: 401, body: { revoked: false } })
    // And a good call still passes.
    expect((await r.call('100.64.0.2', r.token)).status).toBe(200)
  })
})

describe('commands queued while the worker is away', () => {
  async function rig() {
    const home = await temp('cmd')
    const dir = authDir(home)
    const inv = await createInvite(dir, 'worker-box')
    if (!inv.ok) throw new Error(inv.error)
    const got = await consumeInvite(dir, inv.token, { nodeId: WORKER.nodeId, publicKey: newWorkerKeys().publicKey }, Date.now())
    if (!got.ok) throw new Error(got.error)
    const clock = { now: 1_800_000_000_000 }
    const svc = createWorkerCommandService({ home, authDirPath: dir, now: () => clock.now, log: () => {} })
    return { svc, clock, enrollment: got.worker.tokenHash }
  }

  test('delivered when the worker connects again, minutes later', async () => {
    const { svc, clock, enrollment } = await rig()
    try {
      const q = await svc.enqueue({ worker: 'worker-box', kind: 'update' })
      if (!q.ok) throw new Error(q.error)
      expect((await svc.cachedInfo('worker-box', enrollment)).connected).toBe(false)
      expect(commandWaitWords('update', q.command.status, false, 'worker-box')).toBe('Waiting for worker-box to connect…')
      clock.now += 7 * 60_000
      await svc.sweep()
      // Back after a restart: the first poll gets it.
      const got = await svc.claimNext('worker-box', enrollment)
      expect(got).toMatchObject({ id: q.command.id, kind: 'update', status: 'queued' })
      expect((await svc.cachedInfo('worker-box', enrollment)).connected).toBe(true)
      expect(commandWaitWords('update', 'running', true, 'worker-box')).toBe('Updating…')
    } finally { svc.close() }
  })

  test('never connected: fails after the timeout with words the owner can act on', async () => {
    const { svc, clock } = await rig()
    try {
      const q = await svc.enqueue({ worker: 'worker-box', kind: 'restart' })
      if (!q.ok) throw new Error(q.error)
      clock.now += COMMAND_TIMEOUT_MS
      await svc.sweep()
      const c = await svc.get(q.command.id)
      expect(c).toMatchObject({ status: 'failed', error: 'worker_not_connected' })
      expect(commandErrorWords(c!.error, 'worker-box')).toBe('worker-box did not connect within 10 minutes, so this was not run. Check it on that computer: seeyourai worker status')
    } finally { svc.close() }
  })
})

describe('a queued job says why it has not started', () => {
  test('its worker is away: the run row says so; once the worker polls, it does not', async () => {
    const home = await temp('jobs')
    const dir = authDir(home)
    const inv = await createInvite(dir, 'worker-box')
    if (!inv.ok) throw new Error(inv.error)
    const got = await consumeInvite(dir, inv.token, { nodeId: WORKER.nodeId, publicKey: newWorkerKeys().publicKey }, Date.now())
    if (!got.ok) throw new Error(got.error)
    const now = 1_800_000_000_000
    const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null, now: () => now })
    const workerCommands = createWorkerCommandService({ home, authDirPath: dir, now: () => now, log: () => {} })
    try {
      const made = await jobs.create({ worker: 'worker-box', prompt: 'example task' })
      if (!made.ok) throw new Error(made.error)
      const list = async () => {
        const req = new Request('http://127.0.0.1:4300/api/jobs')
        const res = await jobRoutes(req, new URL(req.url), { access: 'full', via: 'loopback', signIn: false }, { seeyouraiHome: home, jobs, identify: async () => null, workerCommands, log: () => {} })
        return ((await res!.json()) as { jobs: Parameters<typeof awayLine>[0][] }).jobs
      }
      const [away] = await list()
      expect(away).toMatchObject({ status: 'queued', workerAway: { lastSeen: null } })
      expect(awayLine(away!, now)).toBe('Waiting for worker-box to connect (not seen since this computer started); it runs when it does')

      workerCommands.touchWorker(got.worker.tokenHash)
      const [back] = await list()
      expect(back!.workerAway).toBeUndefined()
      expect(awayLine(back!, now)).toBeNull()
      // And it is the worker's to take.
      expect(await jobs.claimNext('worker-box', 0, 1, { package: true, tools: true, sdk: true })).toMatchObject({ job: { id: made.job.id } })
    } finally { workerCommands.close() }
  })
})

describe('worker_paused words', () => {
  test('the refusal says the worker is paused and what it still takes', () => {
    expect(commandErrorWords('worker_paused', 'worker-box')).toBe('worker-box is paused (its self-check failed); it takes only resume, info and inspect')
  })
})
