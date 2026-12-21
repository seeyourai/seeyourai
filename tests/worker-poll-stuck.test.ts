// A worker whose connection to its primary dies without a word keeps taking jobs.
//
// The bug: a worker's job loop long-polls its primary (GET /api/worker/next) with no deadline of
// its own. When the connection dies silently (this computer slept, the network moved, the primary
// restarted for an update) the poll waits forever: the loop never asks again, queued jobs stay
// queued, and `seeyourai worker status` still says "Service: running", because it reports that the
// service was started, not that its loop is alive.
//
// The fix, tested here:
//   - every poll has a deadline (its long-poll wait + POLL_GRACE_MS); a poll that misses it is
//     abandoned and asked again, and the next one picks the job up;
//   - the service watches the loop: no answer from the primary for WORKER_STALL_MS, outside a job,
//     and the status says STUCK, and the watchdog restarts the loop;
//   - the status carries when the primary last answered.
// No sleeps: every wait, deadline and clock is injected. No real Tailscale, daemon, home or primary.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Tailnet, TailnetNode } from '../src/access/host-credential.ts'
import { generateSelfSignedCert } from '../src/lib/core/x509-self-signed.ts'
import type { WorkerInfo } from '../src/workers/worker-commands.ts'
import { newWorkerKeys, spkiPin } from '../src/workers/worker-trust.ts'
import { runWorker } from '../src/workers/worker-agent.ts'
import { createWorkerService, WORKER_RETRY_MIN_MS, WORKER_STALL_MS } from '../src/workers/worker-service.ts'
import { runWorkerCli } from '../src/workers/worker-cli.ts'
import { POLL_GRACE_MS, pollDeadlineMs } from '../src/workers/worker-kit.ts'
import { primaryPath } from '../src/workers/worker-primary.ts'
import type { PrimaryFile } from '../src/workers/worker-types.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const node = (o: Partial<TailnetNode>): TailnetNode => ({ nodeId: 'n?', userId: 'u1', tagged: false, name: 'x', hostname: 'x', ips: [], ...o })
const PRIMARY = node({ nodeId: 'np', name: 'demo-host', hostname: 'demo-host', ips: ['127.0.0.1'] })
const WORKER = node({ nodeId: 'nw', name: 'demo-mac', hostname: 'demo-mac', ips: ['100.64.0.2'] })
const net: Tailnet = {
  whois: async ip => [WORKER, PRIMARY].find(n => n.ips.includes(ip)) ?? null,
  status: async () => ({ self: WORKER, peers: [PRIMARY] }),
}

async function joinedHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'syai-stuck-'))
  temps.push(home)
  const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
  const file: PrimaryFile = { url: 'https://127.0.0.1:4303', pin: spkiPin(cert), cert, token: 'syaw_example', privateKey: newWorkerKeys().privateKey, primaryNodeId: PRIMARY.nodeId, name: 'demo-mac', joinedAt: 0 }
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
 * A primary whose job polls answer from a script. `'dead'` is a connection that died without a
 * word: the request never gets an answer, and only the caller's own signal ends it. With nothing
 * scripted left, a poll waits like a long poll until it is stopped.
 */
function fakePrimary(next: (Response | 'dead')[]) {
  const calls: string[] = []
  const waiters: { n: number; done: () => void }[] = []
  const polls = () => calls.filter(c => c === '/api/worker/next').length
  const hang = (signal?: AbortSignal | null) => new Promise<Response>((_, reject) => {
    if (signal?.aborted) return reject(new Error('aborted'))
    signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
  })
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const path = new URL(url).pathname
    calls.push(path)
    for (const w of waiters.filter(w => polls() >= w.n)) { waiters.splice(waiters.indexOf(w), 1); w.done() }
    if (path === '/api/worker/info') return Response.json({ ok: true })
    const answer = path === '/api/worker/next' ? next.shift() : undefined
    return answer === undefined || answer === 'dead' ? hang(init?.signal) : answer
  }
  const polled = (n: number) => new Promise<void>(done => { if (polls() >= n) done(); else waiters.push({ n, done }) })
  return { fetch, calls, polled, polls }
}

/** Deadlines the test fires by hand: `fire()` ends the oldest poll still waiting. */
function handDeadlines() {
  const asked: number[] = []
  const open: AbortController[] = []
  return {
    asked,
    pollDeadline: (ms: number) => { asked.push(ms); const c = new AbortController(); open.push(c); return c.signal },
    fire: () => { open.shift()?.abort(new Error('deadline')) },
    /** Fire only the deadline of the n-th poll (1-based), leaving the others. */
    fireNth: (n: number) => { (open as (AbortController | undefined)[])[n - 1]?.abort(new Error('deadline')) },
  }
}

const revoked = () => Response.json({ error: 'refused', revoked: true }, { status: 401 })
const noWork = () => new Response(null, { status: 204 })

describe('a poll whose connection died is given up and asked again', () => {
  test('the dead poll misses its deadline, and the next poll is answered', async () => {
    const home = await joinedHome()
    // First poll: the connection is dead. Second: the primary answers (here, by revoking, which ends the run).
    const primary = fakePrimary(['dead', revoked()])
    const deadlines = handDeadlines()
    const lines: string[] = []
    const run = runWorker({
      home, tailnet: net, fetch: primary.fetch, waitS: 25, log: l => lines.push(l), botDirs: [], env: {}, userHome: home,
      pause: async () => {}, pollDeadline: deadlines.pollDeadline,
    })
    await primary.polled(1)
    // Before the deadline nothing moves: one poll, still waiting.
    await new Promise(r => setImmediate(r))
    expect(primary.polls()).toBe(1)
    expect(deadlines.asked[0]).toBe(25_000 + POLL_GRACE_MS)
    deadlines.fireNth(1)
    expect(await run).toEqual({ stopped: 'revoked' })
    expect(primary.polls()).toBe(2)
    expect(lines.some(l => l.includes('no answer from the primary in 55 s'))).toBe(true)
  })

  test('the deadline is the long-poll wait plus the grace', () => {
    expect(pollDeadlineMs(25)).toBe(55_000)
    expect(pollDeadlineMs(0)).toBe(POLL_GRACE_MS)
  })
})

describe('the worker service sees a stuck loop, says so, and restarts it', () => {
  test('no answer for minutes: status says STUCK; the watchdog restarts the loop, which takes work again', async () => {
    const home = await joinedHome()
    let now = 1_800_000_000_000
    // One answered poll, then a dead connection whose deadline never fires (as if the timer were lost too).
    const primary = fakePrimary([noWork(), 'dead'])
    const deadlines = handDeadlines()
    let check!: () => void
    const retries: number[] = []
    const svc = createWorkerService({
      home, tailnet: net, fetch: primary.fetch, waitS: 25, log: () => {}, botDirs: async () => [],
      manage: { collectInfo: async () => info }, costBuckets: async () => ({}), pause: async () => {},
      now: () => now, pollDeadline: deadlines.pollDeadline,
      watch: fn => { check = fn; return () => {} },
      sleep: async ms => { retries.push(ms) },
    })
    await svc.startIfReady()
    await primary.polled(2)
    const answeredAt = now
    expect(await svc.status()).toMatchObject({ running: true, lastPollAt: answeredAt })
    expect((await svc.status()).stuck).toBeUndefined()

    // Minutes pass with the second poll unanswered: under the limit, nothing yet.
    now += WORKER_STALL_MS - 1
    check()
    expect(primary.polls()).toBe(2)
    expect((await svc.status()).stuck).toBeUndefined()

    // Past it: the status says so loudly, and the worker CLI shows it.
    now += 1
    const st = await svc.status()
    expect(st).toMatchObject({ running: true, stuck: 'no answer from the primary for 6 min' })
    const out: string[] = []
    expect(await runWorkerCli(['status'], { home, tailnet: net, write: s => { out.push(s) }, service: svc, now: () => now })).toBe(0)
    expect(out.join('')).toContain('Service: STUCK, NOT taking jobs (no answer from the primary for 6 min')
    expect(out.join('')).toContain('Last answer from the primary: 360 s ago')

    // The watchdog ends the stuck run and starts a new one, which polls again.
    check()
    await primary.polled(3)
    expect(retries).toEqual([WORKER_RETRY_MIN_MS])
    expect(await svc.status()).toMatchObject({ running: true, lastError: expect.stringContaining('the worker loop was stuck and was restarted') })
    await svc.stop()
    expect((await svc.status()).running).toBe(false)
  })
})
