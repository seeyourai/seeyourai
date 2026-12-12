// "Last seen" of a worker follows its polling: `worker list`, the asleep warning at `job run` and the API all read
// the same time, which every authenticated poll refreshes (disk writes throttled). Invented names, injected clock, no sleeps.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/lib/access/auth-store.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { createWorkerCommandService, SEEN_WRITE_MS } from '../src/lib/jobs/worker-commands.ts'
import { CONNECTED_MS, workerLines } from '../src/lib/jobs/worker-list.ts'
import { consumeInvite, createInvite } from '../src/lib/jobs/worker-tokens.ts'
import { newWorkerKeys } from '../src/lib/jobs/worker-trust.ts'
import { jobRoutes } from '../src/commands/job-routes.ts'
import { awayWarning } from '../src/commands/job-cli.ts'
import type { Job } from '../src/lib/jobs/job-store.ts'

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
    return jobRoutes(req, new URL(req.url), ctx as never, { seeyouraiHome: home, jobs, identify: async () => null, workerCommands, now: () => clock.t, log: () => {} })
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
