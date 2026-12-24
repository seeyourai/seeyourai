// While a person is using a worker's computer it takes fewer jobs (src/workers/in-use.ts, person-here.ts, docs/WORKERS.md).
// Invented names, a fake clock, a fake reading of the last key or mouse input, no ports.
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { authDir } from '../src/access/auth-store.ts'
import type { Tailnet, TailnetNode } from '../src/access/host-credential.ts'
import { generateSelfSignedCert } from '../src/lib/core/x509-self-signed.ts'
import { heldInUse, inUseWords, mostNow, parseInUse } from '../src/workers/in-use.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { placementCandidates } from '../src/workers/job-placement.ts'
import { moveWaitingJobs } from '../src/workers/job-queue-move.ts'
import { type JobRouteOpts, waitStateOf } from '../src/workers/job-route-kit.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import type { Job } from '../src/workers/job-store.ts'
import { notTakenWords, waitingWords } from '../src/workers/job-wait-words.ts'
import { idleFromBusctl, idleFromIoreg, watchPerson } from '../src/workers/person-here.ts'
import { runWorker } from '../src/workers/worker-agent.ts'
import { runWorkerCli } from '../src/workers/worker-cli.ts'
import { createWorkerCommandService, parseWorkerInfo, type WorkerInfo } from '../src/workers/worker-commands.ts'
import { workerHasRoom, workerHoldWords } from '../src/workers/worker-list.ts'
import { primaryPath } from '../src/workers/worker-primary.ts'
import { capacityHeader, capacityWords, consumeInvite, createInvite, DEFAULT_CAPACITY, loadWorkers, parseCapacityHeader, sanitizeCapacity, workerCapacity } from '../src/workers/worker-tokens.ts'
import type { PrimaryFile } from '../src/workers/worker-types.ts'
import { newWorkerKeys, spkiPin } from '../src/workers/worker-trust.ts'
import { mkdtemp } from './tmp.ts'

setDefaultTimeout(20_000)
const MIN = 60_000
const GB = 1024 ** 3
const T0 = 1_800_000_000_000
const WHY = 'someone is using demo-mac, so it starts no new job while 3 or more run'

const info = (o: Partial<WorkerInfo> = {}): WorkerInfo => ({
  version: '2026.12.1', os: { platform: 'macOS', release: '15', arch: 'arm64' }, cpuCores: 10, memory: { totalBytes: 64 * GB, freeBytes: 60 * GB }, disk: { totalBytes: 900 * GB, freeBytes: 500 * GB },
  harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false }, agents: [], uptimeSec: 1, collectedAt: T0, memoryAvailableBytes: 60 * GB, load1: 0.1, cpuBusy: 0.01, ...o,
})

describe('is a person there', () => {
  test('the readings: nanoseconds from macOS, milliseconds from GNOME, anything else is unknown', () => {
    expect(idleFromIoreg('    {\n      "HIDIdleTime" = 2099275011625\n    }')).toBe(2_099_275)
    expect(idleFromIoreg('no such thing')).toBeNull()
    expect(idleFromBusctl('t 5321\n')).toBe(5321)
    expect(idleFromBusctl('Call failed: The name is not activatable')).toBeNull()
  })

  const rig = () => {
    const s = { t: T0, ago: 0 as number | null, reads: 0 }
    const w = watchPerson({ now: () => s.t, ago: async () => { s.reads++; if (s.ago === -1) throw new Error('no ioreg'); return s.ago } })
    return { s, w }
  }

  test('in use until 10 minutes after the last input, since the first of them', async () => {
    const { s, w } = rig()
    s.ago = 2 * MIN
    expect(await w.look()).toBe(T0 - 2 * MIN)
    // Small breaks change nothing: it cannot go on and off.
    for (const ago of [4, 0, 3, 2]) { s.t += 5 * MIN; s.ago = ago * MIN; expect(await w.look()).toBe(T0 - 2 * MIN) }
    s.t += MIN; s.ago = 10 * MIN
    expect(await w.look()).toBeNull()
    s.t += 60 * MIN; s.ago = 0
    expect(await w.look()).toBe(s.t)
  })

  test('read at most every 30 seconds', async () => {
    const { s, w } = rig()
    for (let i = 0; i < 60; i++) { await w.look(); s.t += 1000 }
    expect(s.reads).toBe(2)
  })

  test('cannot tell is nobody; a reading that fails once does not end it, but it still runs out', async () => {
    const { s, w } = rig()
    s.ago = null
    expect(await w.look()).toBeNull()
    s.t += MIN; s.ago = 0
    const since = await w.look()
    expect(since).toBe(s.t)
    s.ago = -1; s.t += 5 * MIN
    expect(await w.look()).toBe(since)
    s.t += 5 * MIN
    expect(await w.look()).toBeNull()
  })
})

describe('the setting', () => {
  test('3 unless the owner says otherwise, 0 is off, and never more than the normal number', () => {
    const used = { inUse: { since: T0 } }
    expect(workerCapacity(undefined).inUseCap).toBe(3)
    expect([mostNow(DEFAULT_CAPACITY, used), mostNow(DEFAULT_CAPACITY, info()), mostNow(DEFAULT_CAPACITY, null)]).toEqual([3, 10, 10])
    expect(heldInUse({ cap: 2, inUseCap: 3 }, used)).toBeNull()
    expect(mostNow({ cap: 2, inUseCap: 3 }, used)).toBe(2)
    expect(heldInUse({ cap: 10, inUseCap: 0 }, used)).toBeNull()
    expect([-2, 0, 4.7, 99, 'x'].map(inUseCap => sanitizeCapacity({ inUseCap }).inUseCap)).toEqual([0, 0, 4, 10, 3])
    expect(capacityWords(DEFAULT_CAPACITY)).toEndWith(', at most 3 while someone is using it')
    expect(capacityWords({ ...DEFAULT_CAPACITY, inUseCap: 0 })).not.toContain('using')
    expect(inUseWords('demo-mac', 1)).toBe('someone is using demo-mac, so it starts no new job while one runs')
  })

  test('told to the worker; a primary that does not know it asks for no limit', () => {
    expect(parseCapacityHeader(capacityHeader(DEFAULT_CAPACITY))).toEqual(DEFAULT_CAPACITY)
    expect(parseCapacityHeader('auto=1;cap=10;mem=80;cpu=80;disk=10')).toEqual({ ...DEFAULT_CAPACITY, inUseCap: 0 })
  })

  test('of the report only "in use" and since when is read; an older or odd one says nobody', () => {
    const more = { since: T0, app: 'chatapp', user: 'someone', idleMs: 4 }
    expect(parseWorkerInfo({ ...info(), inUse: more })!.inUse).toEqual({ since: T0 })
    expect(parseWorkerInfo(info())).not.toHaveProperty('inUse')
    expect(parseWorkerInfo({ ...info(), inUse: null })!.inUse).toBeNull()
    for (const bad of [true, {}, { since: 'now' }, { since: -1 }, { since: 1e300 }, { since: NaN }]) expect(parseInUse(bad)).toBeNull()
  })
})

/** A primary with demo-mac and demo-linux, each reporting what the test says. */
async function primary() {
  const home = await mkdtemp(join(tmpdir(), 'syai-inuse-'))
  const aDir = authDir(home)
  const clock = { t: T0 }
  const now = () => clock.t
  const jobs = createJobService({ home, authDirPath: aDir, botDir: async () => null, now, log: () => {} })
  const workerCommands = createWorkerCommandService({ home, authDirPath: aDir, now, log: () => {} })
  const hash: Record<string, string> = {}
  for (const name of ['demo-mac', 'demo-linux']) {
    const inv = await createInvite(aDir, name)
    if (!inv.ok) throw new Error(inv.error)
    const got = await consumeInvite(aDir, inv.token, { nodeId: name, publicKey: newWorkerKeys().publicKey })
    if (!got.ok) throw new Error(got.error)
    hash[name] = got.worker.tokenHash
  }
  const opts = { seeyouraiHome: home, jobs, now, workerCommands, identify: async () => null, fromJob: async () => false, localVersion: () => null, localBrowser: async () => false, localGpu: async () => false, localPlatform: () => 'darwin', log: () => {}, localJobs: { status: async () => ({ enabled: false, running: [], room: 0, maxAtOnce: 1 }) } } as unknown as JobRouteOpts
  const call = async (ctx: object, path: string, body?: object) => {
    const req = new Request(`http://127.0.0.1:4300${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})
    return (await jobRoutes(req, new URL(req.url), ctx as never, opts))!
  }
  const asOwner = (path: string, body?: object) => call({ access: 'full', via: 'session', signIn: true, scope: 'owner' }, path, body)
  const asWorker = (name: string, path: string, body?: object) => call({ via: 'worker', signIn: false, worker: { name, tokenHash: hash[name] } }, path, body)
  const report = (name: string, o: Partial<WorkerInfo> = {}) => asWorker(name, '/api/worker/info', info({ collectedAt: clock.t, ...o }))
  const start = async (on?: string) => {
    const r = await asOwner('/api/jobs', { prompt: 'x', ...(on ? { on } : {}) })
    const b = await r.json() as { job: Job }
    if (r.status !== 201) throw new Error(JSON.stringify(b))
    return b.job
  }
  const run = async (name: string, n: number) => { for (let i = 0; i < n; i++) { await start(name); expect((await asWorker(name, '/api/worker/next?wait=0')).status).toBe(200) } }
  return { home, aDir, clock, jobs, opts, asOwner, asWorker, report, start, run, close: () => workerCommands.close() }
}

describe('the primary', () => {
  test('a waiting job says why, and starts nowhere else to go: it stays queued and is handed out when asked for', async () => {
    const p = await primary()
    try {
      await p.report('demo-mac', { inUse: { since: T0 } })
      await p.run('demo-mac', 3)
      const j = await p.start('demo-mac')
      const seen = async () => ((await (await p.asOwner('/api/jobs?worker=demo-mac')).json()) as { jobs: (Job & { waiting?: string })[] }).jobs.find(x => x.id === j.id)!
      expect((await seen()).waiting).toBe(WHY)
      const s = await waitStateOf(p.opts, 'demo-mac', 3)
      expect(waitingWords('demo-mac', s, T0)).toBe(`waiting: ${WHY}`)
      expect(notTakenWords(s)).toBe('had no room for it (someone was using it, so it started no new job while 3 or more ran)')
      // The person leaves: the worker says so and asks.
      await p.report('demo-mac')
      expect((await seen()).waiting ?? '').not.toContain('using')
      expect(((await (await p.asWorker('demo-mac', '/api/worker/next?wait=0')).json()) as { job: { id: string } }).job.id).toBe(j.id)
    } finally { p.close() }
  })

  test('a job nobody placed goes to another computer, and one that waits there already moves, once', async () => {
    const p = await primary()
    try {
      await p.report('demo-mac')
      await p.run('demo-mac', 3)
      const waits = await p.start()
      expect(waits.worker).toBe('demo-mac')
      await p.report('demo-mac', { inUse: { since: T0 } })
      await p.report('demo-linux', { os: { platform: 'Linux', release: '6', arch: 'x64' } })
      expect((await placementCandidates(p.opts)).find(c => c.computer === 'demo-mac')).toMatchObject({ busy: 3, slots: 3, inUse: true, available: true })
      expect((await moveWaitingJobs(p.opts)).map(j => [j.id, j.worker])).toEqual([[waits.id, 'demo-linux']])
      expect((await p.jobs.get(waits.id))!.placed).toContain('Moved from demo-mac, which someone was using.')
      // It is not offered back and forth: nothing moves again, in use or not.
      for (let i = 0; i < 11; i++) { p.clock.t += 5000; expect(await moveWaitingJobs(p.opts)).toEqual([]); await p.report('demo-mac', i % 2 ? {} : { inUse: { since: T0 } }) }
      await p.report('demo-mac', { inUse: { since: T0 } })
      expect((await p.start()).worker).toBe('demo-linux')
    } finally { p.close() }
  })

  test('a worker that says nothing (an older one) has room as before, and one with room under the limit too', () => {
    const at = (busy: number, i: WorkerInfo) => workerHasRoom({ busy, capacity: DEFAULT_CAPACITY, info: i })
    const used = info({ inUse: { since: T0 } })
    expect([at(5, info()), at(2, used), at(3, used)]).toEqual([true, true, false])
    // The reviewer of a job that waits there may start beside it, up to the normal number.
    const beside = (busy: number) => workerHasRoom({ busy, capacity: DEFAULT_CAPACITY, info: used, beside: true })
    expect([beside(3), beside(9), beside(10)]).toEqual([true, true, false])
    expect(workerHoldWords({ worker: 'demo-mac', busy: 5, capacity: DEFAULT_CAPACITY, info: used, now: T0 })).toBe(WHY)
    expect(workerHoldWords({ worker: 'demo-mac', busy: 5, capacity: { ...DEFAULT_CAPACITY, inUseCap: 0 }, info: used, now: T0 })).not.toContain('using')
  })

  test('the owner changes it on the page and with the command, and the worker hears it without asking for a job', async () => {
    const p = await primary()
    try {
      const kept = async () => workerCapacity((await loadWorkers(p.aDir)).workers.find(w => w.name === 'demo-mac')).inUseCap
      expect((await p.asOwner('/api/workers/demo-mac/slots', { inUseCap: 5 })).status).toBe(200)
      expect(await kept()).toBe(5)
      const told = await p.asWorker('demo-mac', '/api/worker/commands/next?wait=0')
      expect(parseCapacityHeader(told.headers.get('x-worker-capacity'))).toMatchObject({ cap: 10, inUseCap: 5 })
      expect((await p.asWorker('demo-mac', '/api/workers/demo-mac/slots', { inUseCap: 1 })).status).toBeGreaterThanOrEqual(400)
      const out: string[] = []
      const cli = (...args: string[]) => runWorkerCli(args, { port: 1, home: p.home, now: () => p.clock.t, ownerCheck: async () => null, write: (x: string) => { out.push(x) } } as never)
      expect(await cli('slots', 'demo-mac', '--in-use', 'off')).toBe(0)
      expect(await kept()).toBe(0)
      expect(await cli('slots', 'demo-mac', '--in-use', '3')).toBe(0)
      expect(await kept()).toBe(3)
      for (const bad of ['0', '11', 'some']) expect(await cli('slots', 'demo-mac', '--in-use', bad)).toBe(1)
      await p.report('demo-mac', { inUse: { since: T0 } })
      await p.report('demo-linux')
      out.length = 0
      expect(await cli('list')).toBe(0)
      const line = (name: string) => out.join('').split('\n').find(l => l.trim().startsWith(name))!
      expect(line('demo-mac')).toContain('in use, so no new job while 3 or more run')
      expect(line('demo-linux')).not.toContain('in use')
    } finally { p.close() }
  })
})

describe('the worker', () => {
  /** A real worker loop with fake jobs that run until `go`, a fake primary, and a person who is there or not. */
  async function worker(o: { header?: string } = {}) {
    const home = await mkdtemp(join(tmpdir(), 'syai-inusew-'))
    await mkdir(join(home, 'worker'), { recursive: true })
    const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
    const file: PrimaryFile = { url: 'https://127.0.0.1:4303', pin: spkiPin(cert), cert, token: 'syaw_example', privateKey: newWorkerKeys().privateKey, primaryNodeId: 'nPrimary', name: 'demo-mac', joinedAt: 0 }
    await writeFile(primaryPath(home), JSON.stringify(file))
    const claude = join(home, 'claude')
    await writeFile(claude, `#!/bin/bash\nIFS= read -r task\necho '{"type":"system","subtype":"init","mcp_servers":[],"plugins":[],"tools":["Bash"],"skills":[],"slash_commands":[],"agents":[],"sandbox_enabled":true,"permissionMode":"dontAsk","apiKeySource":"none","claude_code_version":"2.1.341"}'\nwhile [ ! -e ${JSON.stringify(join(home, 'go'))} ]; do sleep 0.05; done\necho '{"type":"result","subtype":"success","is_error":false,"result":"Over."}'\n`)
    await chmod(claude, 0o755)
    const node = (nodeId: string): TailnetNode => ({ nodeId, name: nodeId, ips: ['127.0.0.1'], user: 'u', online: true }) as unknown as TailnetNode
    const net = { whois: async () => node('nPrimary'), status: async () => ({ self: node('nWorker'), peers: [node('nPrimary')] }) } as unknown as Tailnet
    const s = { t: T0, ago: 0 as number | null, reads: 0, header: o.header ?? capacityHeader({ ...DEFAULT_CAPACITY, minFreeDiskGb: 0 }), given: 0, ended: 0, reports: [] as ({ since: number } | null)[] }
    const ac = new AbortController()
    const done = runWorker({
      home, tailnet: net, claudeBin: claude, userHome: home, botDirs: [], toolServer: null, env: { PATH: process.env.PATH, HOME: home }, platform: 'darwin',
      pause: () => new Promise(r => setTimeout(r, 5)), log: () => {}, waitS: 0, signal: ac.signal, now: () => s.t, costBuckets: async () => ({}), reportEvery: () => () => {},
      machine: async () => ({ totalMemBytes: 640 * GB, availableMemBytes: 600 * GB, cores: 64, load1: 1, cpuBusy: 0.01 }),
      lastInput: async () => { s.reads++; return s.ago }, manage: { collectInfo: async () => info() },
      fetch: (async (url: string, init?: RequestInit) => {
        const { pathname } = new URL(url)
        const headers = { 'x-worker-slots': '10', 'x-worker-capacity': s.header }
        if (pathname === '/api/worker/next') return s.given < 5 ? Response.json({ job: { id: `j-inusejob${++s.given}`, prompt: 'x', jobKey: 'k', timeoutSec: 600 } }, { headers }) : new Response(null, { status: 204, headers })
        if (pathname === '/api/worker/commands/next') return new Response(null, { status: 204, headers })
        if (pathname === '/api/worker/info') { s.reports.push((JSON.parse(String(init?.body)) as { inUse?: { since: number } }).inUse ?? null); return Response.json({ ok: true }) }
        if (pathname.endsWith('/finish')) s.ended++
        if (pathname.endsWith('/events')) return Response.json({ cancel: false })
        return Response.json({ ok: true })
      }) as never,
    } as never)
    const until = async (ok: () => boolean) => { for (let i = 0; i < 800 && !ok(); i++) await new Promise(r => setTimeout(r, 10)); expect(ok()).toBe(true) }
    const settle = () => new Promise(r => setTimeout(r, 300))
    const stop = async () => { await writeFile(join(home, 'go'), ''); ac.abort(); await done }
    return { s, until, settle, stop }
  }

  test('someone is there: 3 jobs and no more, none stopped; the primary is told once; when they leave the rest start', async () => {
    const w = await worker()
    try {
      await w.until(() => w.s.given >= 3 && w.s.reports.some(r => r !== null))
      await w.settle()
      expect(w.s.given).toBe(3)
      expect(w.s.reports.filter(r => r !== null)).toEqual([{ since: T0 }])
      w.s.ago = 10 * MIN
      await w.settle()
      expect(w.s.given).toBe(3) // the last look still stands
      w.s.t += 10 * MIN
      await w.until(() => w.s.given === 5 && w.s.reports.at(-1) === null)
      expect(w.s.ended).toBe(0)
    } finally { await w.stop() }
  })

  test('the person comes back to 5 running jobs: they all go on', async () => {
    const w = await worker()
    w.s.ago = null
    try {
      await w.until(() => w.s.given === 5)
      w.s.ago = 0
      w.s.t += MIN
      await w.until(() => w.s.reports.some(r => r !== null))
      await w.settle()
      expect(w.s.ended).toBe(0)
    } finally { await w.stop() }
  })

  test('the owner turns it off while it holds: the worker hears of it, and stops looking', async () => {
    const w = await worker()
    try {
      await w.until(() => w.s.given === 3)
      await w.settle()
      w.s.header = capacityHeader({ ...DEFAULT_CAPACITY, minFreeDiskGb: 0, inUseCap: 0 })
      await w.until(() => w.s.given === 5)
      const reads = w.s.reads
      w.s.t += 5 * MIN
      await w.settle()
      expect(w.s.reads).toBe(reads)
    } finally { await w.stop() }
  })

  test('an older primary: all as before, nothing is read and nothing is told', async () => {
    const w = await worker({ header: 'auto=1;cap=10;mem=80;cpu=80;disk=0' })
    try {
      await w.until(() => w.s.given === 5)
      await w.settle()
      expect([w.s.reads, w.s.reports.filter(r => r !== null)]).toEqual([0, []])
    } finally { await w.stop() }
  })
})

test("the computer's page: the setting beside the number of jobs, and one line while it holds", async () => {
  const file = 'views/MachinesView.tsx'
  const { WorkerCard } = await import(`../src/ui/${file}`) as { WorkerCard: (p: { worker: object; isOwner: boolean; onChanged: () => void }) => ReactElement }
  const page = (o: object, i: WorkerInfo = info({ inUse: { since: T0 } })) => renderToStaticMarkup(createElement(WorkerCard, { worker: { name: 'demo-mac', connected: true, lastSeen: T0, job: null, createdAt: 0, slots: 10, busy: 3, capacity: DEFAULT_CAPACITY, info: i, ...o }, isOwner: true, onChanged: () => {} }))
  expect(page({})).toContain('data-testid="worker-slots-in-use"')
  expect(page({})).toMatch(/Someone is using demo-mac \(since [^)]+\), so it starts no new job while 3 or more run\./)
  for (const h of [page({}, info()), page({ connected: false }), page({ capacity: { ...DEFAULT_CAPACITY, inUseCap: 0 } }), page({ capacity: { ...DEFAULT_CAPACITY, cap: 2 } })]) expect(h).not.toContain('data-testid="worker-in-use"')
  // An older worker sends nothing about it, so the page says it does not follow this yet.
  expect(page({}, info())).toContain('only after an update')
  expect(page({}, info({ inUse: null }))).not.toContain('only after an update')
  const { inUseCap: _, ...older } = DEFAULT_CAPACITY
  expect(page({ capacity: older })).not.toContain('data-testid="worker-slots-in-use"')
})
