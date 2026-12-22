// A queued job may wait up to 24 hours (a night's queue). The agent package waiting with it, which holds the agent's
// notes, lives no longer than that wait. Invented names, temp homes, an injected clock, no ports.
import { describe, expect, test } from 'bun:test'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { authDir } from '../src/access/auth-store.ts'
import { buildAgentPackage, unpackPackage } from '../src/link/agent-package.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { LOCAL_WORKER } from '../src/workers/local-jobs.ts'
import { queueAgain } from '../src/workers/job-restart.ts'
import { MAX_QUEUE_TTL_MS, newJob, queueWaitMs, sweep, claim } from '../src/workers/job-store.ts'
import { awayWarning } from '../src/workers/job-words.ts'

const T0 = Date.UTC(2026, 11, 12, 19, 0, 0)
const H = 3_600_000

async function rig() {
  const home = await mkdtemp(join(tmpdir(), 'syai-longqueue-'))
  const dir = join(home, 'helperbot')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'CLAUDE.md'), '# helperbot\n\nTest the demo.\n')
  const clock = { t: T0 }
  const now = () => clock.t
  /** A new service on the same home is the dashboard after a restart. */
  const service = () => createJobService({ home, authDirPath: authDir(home), now, botDir: async () => dir, localEnabled: async () => true, log: () => {} })
  const jobs = service()
  const start = async (queueTimeoutSec?: number) => {
    const wait = queueTimeoutSec === undefined ? {} : { queueTimeoutSec }
    const r = await jobs.create({
      worker: LOCAL_WORKER, prompt: 'x', askedBy: 'helperbot', ...wait,
      buildPackage: jobId => buildAgentPackage({ id: 'helperbot', name: 'helperbot', dir }, undefined, [], { jobId, now: now(), queueWaitMs: queueWaitMs(wait), sharedMemoryDir: null }),
    })
    if (!r.ok) throw new Error(r.error)
    return r.job
  }
  const pkg = (id: string) => join(home, 'jobs', `${id}.package.tar.gz`)
  const has = async (id: string) => !!(await stat(pkg(id)).catch(() => null))
  const unpack = async (id: string, sha256: string) => {
    const destDir = await mkdtemp(join(tmpdir(), 'syai-longqueue-pkg-'))
    return unpackPackage(await readFile(pkg(id)), { sha256, jobId: id, destDir, now: now() })
  }
  return { clock, jobs, service, start, has, unpack }
}

describe('a night in the queue', () => {
  test('the most is 24h, the default stays 3h', () => {
    const made = (queueTimeoutSec?: number) => newJob({ id: 'j-abc123', worker: 'demo-linux', prompt: 'x', ...(queueTimeoutSec ? { queueTimeoutSec } : {}) }, T0)
    expect(queueWaitMs(made())).toBe(3 * H)
    expect(made(24 * 3600).queueTimeoutSec).toBe(24 * 3600)
    expect(made(99 * 3600).queueTimeoutSec).toBe(MAX_QUEUE_TTL_MS / 1000)
    expect(sweep(made(24 * 3600), T0 + 24 * H, true).status).toBe('queued')
    expect(sweep(made(24 * 3600), T0 + 24 * H + 1, true).reason).toBe('no worker took it in 24h: no worker connected')
    expect(awayWarning({ ...made(24 * 3600), workerAway: { lastSeen: null } } as never, T0)).toContain('gives up after 24h')
  })

  test('the package is kept to the job\'s own limit, can still be unpacked there, and then goes', async () => {
    const t = await rig()
    const job = await t.start(20 * 3600)
    t.clock.t = T0 + 20 * H - 1000
    await t.jobs.sweepAll()
    expect((await t.jobs.get(job.id))!.status).toBe('queued')
    expect(await t.has(job.id)).toBe(true)
    expect((await t.unpack(job.id, job.package!.sha256)).files).toBeGreaterThan(0)
    t.clock.t = T0 + 20 * H + 1
    await t.jobs.sweepAll()
    expect((await t.jobs.get(job.id))!.status).toBe('failed')
    expect(await t.has(job.id)).toBe(false)
  })

  test('without a longer wait the package is good for 3h, as before', async () => {
    const t = await rig()
    const usual = await t.start(), short = await t.start(600)
    t.clock.t = T0 + 3 * H + 1
    await expect(t.unpack(usual.id, usual.package!.sha256)).rejects.toThrow('expired')
    await expect(t.unpack(short.id, short.package!.sha256)).rejects.toThrow('expired')
    await t.jobs.sweepAll()
    expect(await t.has(usual.id)).toBe(false)
    expect(await t.has(short.id)).toBe(false)
  })

  test('cancelled while queued: the package goes at once', async () => {
    const t = await rig()
    const job = await t.start(24 * 3600)
    t.clock.t = T0 + 10 * H
    await t.jobs.cancel(job.id)
    expect(await t.has(job.id)).toBe(false)
  })

  test('taken late in the night: the package unpacks, and goes when the job ends', async () => {
    const t = await rig()
    const job = await t.start(24 * 3600)
    t.clock.t = T0 + 23 * H
    const got = await t.jobs.claimNext(LOCAL_WORKER, 0, 1, { package: true, packageV2: true, tools: true })
    if (!got) throw new Error('not claimed')
    expect((await t.unpack(job.id, job.package!.sha256)).files).toBeGreaterThan(0)
    await t.jobs.cancel(job.id)
    await t.jobs.finish(job.id, LOCAL_WORKER, got.jobKey, { status: 'cancelled', exitCode: null })
    expect(await t.has(job.id)).toBe(false)
  })

  test('after a restart of the dashboard an overdue job ends and its package goes', async () => {
    const t = await rig()
    const job = await t.start(12 * 3600)
    t.clock.t = T0 + 11 * H
    await t.service().sweepAll()
    expect(await t.has(job.id)).toBe(true)
    t.clock.t = T0 + 30 * H
    await t.service().sweepAll()
    expect((await t.service().get(job.id))!.status).toBe('failed')
    expect(await t.has(job.id)).toBe(false)
  })

  test('a job interrupted by a restart does not wait past its package', () => {
    for (const [queueTimeoutSec, limit] of [[undefined, 3 * H], [24 * 3600, 24 * H]] as const) {
      const made = newJob({ id: 'j-abc123', worker: LOCAL_WORKER, prompt: 'x', ...(queueTimeoutSec ? { queueTimeoutSec } : {}), package: { sha256: 'a', files: 1, bytes: 1 } as never }, T0)
      const taken = claim(made, LOCAL_WORKER, 'h', T0 + H)
      if (!taken.ok) throw new Error(taken.error)
      const again = queueAgain(taken.job, T0 + 2 * H)
      expect(sweep(again, T0 + limit, true).status).toBe('queued')
      expect(sweep(again, T0 + limit + 1, true).status).toBe('failed')
    }
  })
})
