// "Last seen" of a worker follows its polling: `worker list`, the asleep warning at `job run` and the API all read
// the same time, which every authenticated poll refreshes (disk writes throttled). A queued job on a connected worker with free
// slots says why it waits (Auto: memory, load or disk), not "behind" a job. Invented names, injected clock, no sleeps.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { createWorkerCommandService, SEEN_WRITE_MS, type WorkerInfo } from '../src/workers/worker-commands.ts'
import { CONNECTED_MS, workerHoldWords, workerLines } from '../src/workers/worker-list.ts'
import { consumeInvite, createInvite, DEFAULT_CAPACITY } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import type { Job } from '../src/workers/job-store.ts'
import { aheadOf, awayWarning, statusLine } from '../src/workers/job-words.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

async function rig() {
  const home = await mkdtemp(join(tmpdir(), 'syai-seen-'))
  temps.push(home)
  const dir = authDir(home)
  const inv = await createInvite(dir, 'demo-worker')
  if (!inv.ok) throw new Error(inv.error)
  const got = await consumeInvite(dir, inv.token, { nodeId: 'nw', publicKey: newWorkerKeys().publicKey }, Date.now())
  if (!got.ok) throw new Error(got.error)
  const clock = { t: 1_800_000_000_000 }
  const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null, now: () => clock.t })
  const workerCommands = createWorkerCommandService({ home, authDirPath: dir, now: () => clock.t, log: () => {} })
  const worker = { name: 'demo-worker', tokenHash: got.worker.tokenHash }
  const call = async (path: string, ctx: Record<string, unknown>) => {
    const req = new Request(`http://127.0.0.1:4300${path}`)
    return jobRoutes(req, new URL(req.url), ctx as never, { seeyouraiHome: home, jobs, identify: async () => null, workerCommands, localVersion: () => null, now: () => clock.t, log: () => {} })
  }
  const poll = () => call('/api/worker/next?wait=0', { via: 'worker', signIn: false, worker })
  const owner = (path: string) => call(path, { access: 'full', via: 'loopback', signIn: false })
  // The writes to disk are queued behind each other: a read through the service waits for them.
  const settled = async () => { await workerCommands.cachedInfo(worker.name, worker.tokenHash); await new Promise(r => setTimeout(r, 0)) }
  return { home, clock, jobs, workerCommands, worker, poll, owner, settled }
}

describe('last seen follows polling', () => {
  test('worker list shows seconds ago after a poll, not the old report time', async () => {
    const r = await rig()
    try {
      expect((await workerLines(r.home, [r.worker], r.clock.t)).get('demo-worker')!.lastSeen).toBeNull()
      r.clock.t += 35 * 60_000
      await r.poll()
      await r.settled()
      r.clock.t += 5_000
      const line = (await workerLines(r.home, [r.worker], r.clock.t)).get('demo-worker')!
      expect(r.clock.t - line.lastSeen!).toBe(5_000)
      expect(line.connected).toBe(true)
    } finally { r.workerCommands.close() }
  })

  test('disk writes are throttled, memory stays exact', async () => {
    const r = await rig()
    try {
      r.workerCommands.touchWorker(r.worker.tokenHash)
      await r.settled()
      const first = r.clock.t
      r.clock.t += SEEN_WRITE_MS - 1
      r.workerCommands.touchWorker(r.worker.tokenHash)
      await r.settled()
      expect((await workerLines(r.home, [r.worker], r.clock.t)).get('demo-worker')!.lastSeen).toBe(first)
      expect((await r.workerCommands.cachedInfo('demo-worker', r.worker.tokenHash)).lastSeen).toBe(r.clock.t)
      r.clock.t += 1
      r.workerCommands.touchWorker(r.worker.tokenHash)
      await r.settled()
      expect((await workerLines(r.home, [r.worker], r.clock.t)).get('demo-worker')!.lastSeen).toBe(r.clock.t)
    } finally { r.workerCommands.close() }
  })

  test('a daemon restart keeps the last poll time', async () => {
    const r = await rig()
    try {
      await r.poll()
      await r.settled()
      const again = createWorkerCommandService({ home: r.home, authDirPath: authDir(r.home), now: () => r.clock.t + 10 * 60_000, log: () => {} })
      try { expect((await again.cachedInfo('demo-worker', r.worker.tokenHash)).lastSeen).toBe(r.clock.t) } finally { again.close() }
    } finally { r.workerCommands.close() }
  })
})

describe('the asleep warning', () => {
  const submitted = async (r: Awaited<ReturnType<typeof rig>>): Promise<Job> => {
    const made = await r.jobs.create({ worker: 'demo-worker', prompt: 'example task' })
    if (!made.ok) throw new Error(made.error)
    const res = await r.owner(`/api/jobs/${made.job.id}`)
    return ((await res!.json()) as { job: Job }).job
  }

  test('a worker that stopped polling is away; the warning says when it was last seen', async () => {
    const r = await rig()
    try {
      await r.poll()
      r.clock.t += CONNECTED_MS + 5 * 60_000
      const job = await submitted(r)
      expect((job as Job & { workerAway?: unknown }).workerAway).toMatchObject({ lastSeen: r.clock.t - CONNECTED_MS - 5 * 60_000 })
      expect(awayWarning(job, r.clock.t)).toContain('demo-worker last seen 6m ago')
    } finally { r.workerCommands.close() }
  })

  test('a worker that keeps polling gets no warning', async () => {
    const r = await rig()
    try {
      await r.poll()
      r.clock.t += 20_000
      await r.poll()
      r.clock.t += 20_000
      const job = await submitted(r)
      expect((job as Job & { workerAway?: unknown }).workerAway).toBeUndefined()
      expect(awayWarning(job, r.clock.t)).toBeNull()
    } finally { r.workerCommands.close() }
  })
})

describe('a queued job on a worker with free slots says why it waits', () => {
  const GB = 1024 ** 3
  const info = (o: { load1: number; at: number }): WorkerInfo => ({
    version: '1.0.0', os: { platform: 'Linux', release: '1', arch: 'x64' }, cpuCores: 8, memory: { totalBytes: 32 * GB, freeBytes: 20 * GB },
    memoryAvailableBytes: 20 * GB, load1: o.load1, disk: { totalBytes: 500 * GB, freeBytes: 200 * GB },
    harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false }, agents: [], uptimeSec: 1, collectedAt: o.at,
  })
  const placed = async (r: Awaited<ReturnType<typeof rig>>, prompt: string): Promise<string> => {
    const made = await r.jobs.create({ worker: 'demo-worker', prompt })
    if (!made.ok) throw new Error(made.error)
    return made.job.id
  }
  const read = async (r: Awaited<ReturnType<typeof rig>>, id: string): Promise<Job> => ((await (await r.owner(`/api/jobs/${id}`))!.json()) as { job: Job }).job

  test('Auto, load over the share: it names the load, never a job it is "behind"', async () => {
    const r = await rig()
    try {
      const first = await placed(r, 'example task one')
      await r.poll() // takes the first job: 1 of up to 10 running
      r.clock.t += 1000
      const second = await placed(r, 'example task two')
      await r.workerCommands.reportInfo('demo-worker', info({ load1: 15, at: r.clock.t - 120_000 }), r.worker.tokenHash)
      const all = ((await (await r.owner('/api/jobs?worker=demo-worker'))!.json()) as { jobs: Job[] }).jobs
      const job = all.find(j => j.id === second)!
      expect(job.status).toBe('queued')
      const waiting = (job as Job & { waiting?: string }).waiting
      expect(waiting).toBe('waiting for room on demo-worker (CPU: load 15.0 on 8 cores, and one more job would pass 80%; 1 of up to 10 running; its report 2m ago)')
      const line = statusLine(job, { ahead: aheadOf(job, all)! })
      expect(line).toContain(`queued (${waiting})`)
      expect(line).not.toContain(`behind ${first}`)
      expect((await read(r, second)) as Job & { waiting?: string }).toMatchObject({ waiting })
    } finally { r.workerCommands.close() }
  })

  test('Auto, room by the last report: it says what Auto waits for, with the numbers and their age', () => {
    const now = 1_800_000_000_000
    const w = workerHoldWords({ worker: 'demo-worker', busy: 3, capacity: DEFAULT_CAPACITY, info: info({ load1: 1, at: now - 4 * 60_000 }), now })
    expect(w).toBe('waiting for room on demo-worker (3 of up to 10 running; in Auto it takes another job only while memory stays under 80% and CPU under 80%, with disk left for the jobs that just started; its report 4m ago: memory 38% · CPU 13%)')
  })

  test('every slot taken, or nothing running: no reason added, the job waits behind the ones there', () => {
    const now = 1_800_000_000_000
    expect(workerHoldWords({ worker: 'demo-worker', busy: 10, capacity: DEFAULT_CAPACITY, info: info({ load1: 15, at: now }), now })).toBeNull()
    expect(workerHoldWords({ worker: 'demo-worker', busy: 0, capacity: DEFAULT_CAPACITY, info: info({ load1: 15, at: now }), now })).toBeNull()
    expect(workerHoldWords({ worker: 'demo-worker', busy: 2, capacity: { ...DEFAULT_CAPACITY, auto: false, cap: 2 }, info: null, now })).toBeNull()
    expect(workerHoldWords({ worker: 'demo-worker', busy: 1, capacity: { ...DEFAULT_CAPACITY, auto: false, cap: 2 }, info: null, now })).toBe('demo-worker has a free slot (1 of up to 2 running) but has not asked for this job yet')
  })

  test('low disk is named before load', () => {
    const now = 1_800_000_000_000
    const i = { ...info({ load1: 1, at: now }), disk: { totalBytes: 500 * GB, freeBytes: 4 * GB } }
    expect(workerHoldWords({ worker: 'demo-worker', busy: 1, capacity: DEFAULT_CAPACITY, info: i, now })).toBe('waiting for room on demo-worker (disk: 4.0 GB free, under the 10 GB kept free; 1 of up to 10 running; its report 0s ago)')
  })
})
