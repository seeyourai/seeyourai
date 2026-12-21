// A worker running a long job does not ask for work, yet it is plainly there: its heartbeat keeps arriving. The router
// must place a job on it (the job queues behind the running one), and a worker away for a moment gets the job queued,
// not refused. Only a worker gone for long is refused, with how long. Invented names, injected clock, no sleeps.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { createWorkerCommandService } from '../src/workers/worker-commands.ts'
import { BRIEFLY_AWAY_MS, CONNECTED_MS } from '../src/workers/worker-list.ts'
import { consumeInvite, createInvite } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import { pickPlacement, type PlacementCandidate } from '../src/workers/placement.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import type { Job } from '../src/workers/job-store.ts'
import { placementCandidates } from '../src/workers/job-placement.ts'
import { givenLines, statusLine } from '../src/workers/job-words.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

async function rig() {
  const home = await mkdtemp(join(tmpdir(), 'syai-busy-'))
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
  // This computer has jobs turned off, as on a primary that sends all work to its workers.
  const localJobs = { status: async () => ({ enabled: false, running: [], max: 1 }) } as never
  const opts = { seeyouraiHome: home, jobs, identify: async () => null, workerCommands, localJobs, now: () => clock.t, log: () => {} }
  const call = async (path: string, init: RequestInit = {}) => {
    const req = new Request(`http://127.0.0.1:4300${path}`, init)
    return jobRoutes(req, new URL(req.url), { via: 'worker', signIn: false, worker } as never, opts)
  }
  const asOwner = async (path: string, init: RequestInit = {}) => {
    const req = new Request(`http://127.0.0.1:4300${path}`, init)
    return jobRoutes(req, new URL(req.url), { access: 'full', via: 'session', signIn: true } as never, opts)
  }
  const candidates = () => placementCandidates(opts)
  const place = async () => pickPlacement({ model: 'opus' }, await candidates())
  return { clock, jobs, workerCommands, call, asOwner, candidates, place }
}

describe('a worker busy with a long job', () => {
  test('its heartbeat keeps it connected, and a new job is placed on it', async () => {
    const r = await rig()
    try {
      const made = await r.jobs.create({ worker: 'demo-worker', prompt: 'example long task' })
      if (!made.ok) throw new Error(made.error)
      const claimed = (await (await r.call('/api/worker/next?wait=0'))!.json()) as { job: { id: string; jobKey: string } }
      expect(claimed.job.id).toBe(made.job.id)
      // The job runs for minutes: no more polls for work, only its heartbeat every few seconds.
      for (let seq = 1; seq <= 12; seq++) {
        r.clock.t += 10_000
        const res = await r.call(`/api/worker/jobs/${made.job.id}/events`, {
          method: 'POST', headers: { 'x-job-key': claimed.job.jobKey, 'content-type': 'application/json' },
          body: JSON.stringify({ seq, events: [{ type: 'progress', text: 'still working' }] }),
        })
        expect(res!.status).toBe(200)
      }
      const w = (await r.candidates()).find(c => c.computer === 'demo-worker')!
      expect(w.available).toBe(true)
      expect(w.busy).toBe(1)
      const pk = await r.place()
      expect(pk).toMatchObject({ ok: true, computer: 'demo-worker' })
    } finally { r.workerCommands.close() }
  })
})

describe('a worker away for a moment', () => {
  test('a job queues for it instead of being refused, and says why', async () => {
    const r = await rig()
    try {
      await r.call('/api/worker/next?wait=0')
      r.clock.t += CONNECTED_MS + 20_000
      const w = (await r.candidates()).find(c => c.computer === 'demo-worker')!
      expect(w).toMatchObject({ available: false, queueable: true, unavailable: 'is not connected (last seen 80s ago)' })
      const pk = await r.place()
      expect(pk.ok).toBe(true)
      if (!pk.ok) return
      expect(pk.computer).toBe('demo-worker')
      expect(pk.reason).toContain('waits in its queue')
    } finally { r.workerCommands.close() }
  })

  test('the queued job says how long the worker has been away NOW, not the age it had when the job was placed', async () => {
    const r = await rig()
    try {
      await r.call('/api/worker/next?wait=0')
      r.clock.t += CONNECTED_MS + 20_000 // away 80s: the job queues for it
      const made = await r.asOwner('/api/jobs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'example task' }) })
      expect(made!.status).toBe(201)
      const { job } = (await made!.json()) as { job: Job & { placed: string } }
      expect(job.worker).toBe('demo-worker')
      // The record keeps why it went there, with no age that would be wrong a minute later.
      expect(job.placed).toContain('it was not connected when the job was placed')
      expect(job.placed).not.toContain('last seen')
      // 75 minutes on, still away: status and list read the worker's age live.
      r.clock.t += 75 * 60_000
      const later = (await (await r.asOwner(`/api/jobs/${job.id}`))!.json()) as { job: Job }
      const line = statusLine(later.job, { now: r.clock.t })
      expect(line).toContain('queued (waiting for demo-worker to connect, last seen 1h 16m ago)')
      const list = (await (await r.asOwner('/api/jobs'))!.json()) as { jobs: Job[] }
      expect(statusLine(list.jobs[0]!, { now: r.clock.t })).toContain('last seen 1h 16m ago')
      expect(givenLines(later.job).join('\n')).not.toContain('last seen')
    } finally { r.workerCommands.close() }
  })

  test('a worker gone for long is refused, with how long', async () => {
    const r = await rig()
    try {
      await r.call('/api/worker/next?wait=0')
      r.clock.t += BRIEFLY_AWAY_MS + 3 * 3600_000
      const pk = await r.place()
      expect(pk.ok).toBe(false)
      if (pk.ok) return
      expect(pk.error).toContain('demo-worker is not connected (last seen 3h ago)')
      expect(pk.error).toContain('this computer has jobs turned off')
    } finally { r.workerCommands.close() }
  })

  test('a worker that never connected is refused in those words', async () => {
    const r = await rig()
    try {
      const pk = await r.place()
      expect(pk.ok).toBe(false)
      if (!pk.ok) expect(pk.error).toContain('demo-worker has not connected yet')
    } finally { r.workerCommands.close() }
  })
})

describe('placement order', () => {
  const base = { harnesses: ['claude'] as const, busy: 0 }
  test('a computer that can take it now wins over a worker that is away', () => {
    const cs: PlacementCandidate[] = [
      { ...base, computer: 'local', local: true, available: true },
      { ...base, computer: 'demo-linux', available: false, queueable: true, unavailable: 'is not connected (last seen 2m ago)' },
    ]
    expect(pickPlacement({}, cs)).toMatchObject({ ok: true, computer: 'local' })
  })
  test('a connected worker wins over one that is away', () => {
    const cs: PlacementCandidate[] = [
      { ...base, computer: 'demo-linux', available: false, queueable: true, unavailable: 'is not connected (last seen 2m ago)' },
      { ...base, computer: 'demo-mac', available: true, busy: 3 },
    ]
    expect(pickPlacement({}, cs)).toMatchObject({ ok: true, computer: 'demo-mac' })
  })
})
