// A worker whose Tailscale lookup hangs stops talking to its primary for good.
//
// The bug: before each poll the worker asks Tailscale who the primary is (`tailscale whois`). Its 3 s
// timeout killed only the process it started; on macOS `tailscale` is often a shell script that starts
// the app's binary without exec, so the binary kept the output open and the call waited as long as it
// did. The worker loop then sat before sending anything: no poll, no log line. The service saw it as
// stuck and told it to stop, but the lookup could not be cancelled, so the restart waited on it too and
// never came. Only a restart of the whole process brought the worker back.
//
// The fix, tested here:
//   - the Tailscale call runs as its own process group, and the timeout ends all of it;
//   - the worker loop never waits on the lookup past its own deadline or its stop signal;
//   - the service leaves behind a run that ignores its stop, and starts a new one (and `stop` returns).
// No sleeps: deadlines, clocks and the watchdog are driven by hand. No real Tailscale, daemon, home or primary.

import { IDENTITY_DEADLINE_MS, primaryPath } from '../src/workers/worker-primary.ts'
import type { PrimaryFile } from '../src/workers/worker-types.ts'
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Tailnet, TailnetNode } from '../src/access/host-credential.ts'
import { generateSelfSignedCert } from '../src/lib/core/x509-self-signed.ts'
import { execGroup } from '../src/lib/core/proc.ts'
import { newWorkerKeys, spkiPin } from '../src/workers/worker-trust.ts'
import { runWorker } from '../src/workers/worker-agent.ts'
import type { RunDeps } from '../src/workers/worker-types'
import { createWorkerService, WORKER_ABANDON_MS, WORKER_STALL_MS } from '../src/workers/worker-service.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const node = (o: Partial<TailnetNode>): TailnetNode => ({ nodeId: 'n?', userId: 'u1', tagged: false, name: 'x', hostname: 'x', ips: [], ...o })
const PRIMARY = node({ nodeId: 'np', name: 'demo-host', hostname: 'demo-host', ips: ['127.0.0.1'] })
const WORKER = node({ nodeId: 'nw', name: 'demo-mac', hostname: 'demo-mac', ips: ['100.64.0.2'] })
const never = <T>() => new Promise<T>(() => {})

async function joinedHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'syai-identity-'))
  temps.push(home)
  const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
  const file: PrimaryFile = { url: 'https://127.0.0.1:4303', pin: spkiPin(cert), cert, token: 'syaw_example', privateKey: newWorkerKeys().privateKey, primaryNodeId: PRIMARY.nodeId, name: 'demo-mac', joinedAt: 0 }
  await mkdir(join(home, 'worker'), { recursive: true })
  await writeFile(primaryPath(home), JSON.stringify(file))
  return home
}

/** Deadlines the test fires by hand, in the order they were asked for. */
function handDeadlines() {
  const asked: number[] = []
  const open: AbortController[] = []
  return {
    asked,
    deadline: (ms: number) => { asked.push(ms); const c = new AbortController(); open.push(c); return c.signal },
    fireNth: (n: number) => { open[n - 1]?.abort(new Error('deadline')) },
  }
}

describe('the Tailscale call ends at its timeout, even when it is a wrapper script', () => {
  test('a script that starts a long child without exec is ended with it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-wrapper-'))
    temps.push(dir)
    const script = join(dir, 'tailscale')
    // The shape of the macOS CLI: a shell script that runs the real binary as its child, not with exec.
    await writeFile(script, '#!/bin/sh\nsleep 30\necho never\n')
    await chmod(script, 0o755)
    const began = performance.now()
    const r = await execGroup([script, 'whois', '--json', '100.64.0.9'], { timeoutMs: 200 })
    expect(r.ended).toBe('timeout')
    expect(r.stdout).toBe('')
    // Far less than the child's 30 s: the whole group was ended, nothing held the output open.
    expect(performance.now() - began).toBeLessThan(10_000)
  })
})

describe('the worker loop never waits on Tailscale past its deadline', () => {
  test('a lookup that hangs is taken as "cannot say right now", and the next one lets the poll go out', async () => {
    const home = await joinedHome()
    let statusCalls = 0
    // The first lookup (at start) answers; the second (before the first poll) hangs for ever; then it answers again.
    const net: Tailnet = {
      whois: async ip => [WORKER, PRIMARY].find(n => n.ips.includes(ip)) ?? null,
      status: () => (++statusCalls === 2 ? never() : Promise.resolve({ self: WORKER, peers: [PRIMARY] })),
    }
    const polls: string[] = []
    let polled!: () => void
    const firstPoll = new Promise<void>(r => { polled = r })
    const fetch = async (url: string) => {
      polls.push(new URL(url).pathname)
      polled()
      return Response.json({ error: 'refused', revoked: true }, { status: 401 })
    }
    const deadlines = handDeadlines()
    const lines: string[] = []
    const steps: string[] = []
    const run = runWorker({
      home, tailnet: net, fetch, waitS: 25, log: l => lines.push(l), botDirs: [], env: {}, userHome: home,
      pause: async () => {}, identityDeadline: deadlines.deadline, onJobLoop: e => steps.push(e),
    })
    // Wait until the loop is inside the hung lookup: two deadlines asked (start, then before the poll).
    while (deadlines.asked.length < 2) await new Promise(r => setImmediate(r))
    for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r))
    expect(polls).toEqual([])
    expect(steps).toEqual(['identity'])
    expect(deadlines.asked[1]).toBe(IDENTITY_DEADLINE_MS)
    deadlines.fireNth(2)
    await firstPoll
    expect(await run).toEqual({ stopped: 'revoked' })
    expect(polls).toEqual(['/api/worker/next'])
    expect(lines.some(l => l.includes('Tailscale cannot confirm the primary right now') && l.includes(`${IDENTITY_DEADLINE_MS / 1000} s`))).toBe(true)
  })

  test('a lookup that hangs at start ends the run with a reason instead of hanging it', async () => {
    const home = await joinedHome()
    const net: Tailnet = { whois: () => never(), status: () => never() }
    const deadlines = handDeadlines()
    const run = runWorker({
      home, tailnet: net, fetch: async () => { throw new Error('no call expected') }, waitS: 25, log: () => {}, botDirs: [], env: {}, userHome: home,
      pause: async () => {}, identityDeadline: deadlines.deadline,
    })
    while (deadlines.asked.length < 1) await new Promise(r => setImmediate(r))
    deadlines.fireNth(1)
    expect(await run).toEqual({ error: 'Tailscale cannot confirm the primary yet (is Tailscale running and signed in?)' })
  })

  test('a stop while the lookup hangs ends the run at once', async () => {
    const home = await joinedHome()
    const net: Tailnet = { whois: () => never(), status: () => never() }
    const ac = new AbortController()
    const run = runWorker({
      home, tailnet: net, fetch: async () => { throw new Error('no call expected') }, waitS: 25, log: () => {}, botDirs: [], env: {}, userHome: home,
      pause: async () => {}, identityDeadline: () => new AbortController().signal, signal: ac.signal,
    })
    ac.abort()
    expect(await run).toEqual({ stopped: 'signal' })
  })
})

describe('the service does not depend on a stuck run agreeing to end', () => {
  /** A worker loop that goes quiet asking Tailscale and ignores its stop signal, as the hung lookup did. */
  function wedgedLoops() {
    const runs: RunDeps[] = []
    const runLoop = async (d: RunDeps) => {
      runs.push(d)
      d.onJobLoop?.('identity')
      return never<Awaited<ReturnType<typeof runWorker>>>()
    }
    return { runs, runLoop: runLoop as unknown as typeof runWorker }
  }

  test('stuck, told to stop, still there a minute later: it is left behind and a new run starts', async () => {
    const home = await joinedHome()
    let now = 1_800_000_000_000
    const loops = wedgedLoops()
    let check!: () => void
    const lines: string[] = []
    const svc = createWorkerService({
      home, tailnet: { whois: async () => null, status: async () => null }, log: l => lines.push(l), botDirs: async () => [],
      now: () => now, watch: fn => { check = fn; return () => {} }, sleep: async () => {}, runLoop: loops.runLoop,
    })
    await svc.startIfReady()
    while (loops.runs.length < 1) await new Promise(r => setImmediate(r))

    now += WORKER_STALL_MS
    check()
    expect(loops.runs[0]!.signal?.aborted).toBe(true)
    expect(lines.at(-1)).toContain('STUCK: no answer from the primary for 6 min (it was waiting for Tailscale to confirm the primary, before sending anything)')
    // Told to stop, it does not: nothing new yet.
    for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r))
    expect(loops.runs.length).toBe(1)

    now += WORKER_ABANDON_MS - 1
    check()
    expect(loops.runs.length).toBe(1)
    now += 1
    check()
    while (loops.runs.length < 2) await new Promise(r => setImmediate(r))
    expect(lines.some(l => l.includes('did not stop 60 s after it was told to') && l.includes('starting a new one'))).toBe(true)
    expect((await svc.status()).lastError).toContain('the worker loop was stuck and was restarted')

    // The run left behind calls back later: it changes nothing the status says.
    loops.runs[0]!.onState?.({ job: 'j-0123456789', state: 'started' })
    expect((await svc.status()).currentJob).toBeNull()

    // And stop returns even though the new run ignores it too.
    const stopped = svc.stop()
    now += WORKER_ABANDON_MS
    check()
    await stopped
    expect((await svc.status()).running).toBe(false)
  })
})
