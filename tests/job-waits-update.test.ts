// Right after a release every worker is on the older version. The versions here are below the oldest that may still take
// jobs, so all are updated at once (turns: worker-update-turns.test.ts). A new job then waits for the first computer that is ready, instead
// of being refused (src/workers/worker-updating.ts, placement.ts). Invented names, temp homes, an injected clock, no ports.
import { describe, expect, test } from 'bun:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { authDir } from '../src/access/auth-store.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { moveWaitingJobs } from '../src/workers/job-queue-move.ts'
import type { JobRouteOpts } from '../src/workers/job-route-kit.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { awayWarning, statusLine } from '../src/workers/job-words.ts'
import { QUEUE_TTL_MS, type Job } from '../src/workers/job-store.ts'
import { autoUpdatePath, setWorkerAutoUpdate, type AutoUpdateRecord } from '../src/workers/worker-auto-update.ts'
import { consumeInvite, createInvite, loadWorkers, setWorkerAutoRoute, setWorkerSlots } from '../src/workers/worker-tokens.ts'
import { workerUpdate } from '../src/workers/worker-updating.ts'
import { awayLine } from '../src/ui/run-rows.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'

const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as const
const agent = { access: 'full', via: 'loopback' } as const
const OLD = '2026.12.1', NEW = '2026.12.2'

async function rig(names: string[]) {
  const home = await mkdtemp(join(tmpdir(), 'syai-waitsupdate-'))
  const aDir = authDir(home)
  for (const name of names) {
    const inv = await createInvite(aDir, name)
    if (!inv.ok) throw new Error(inv.error)
    const en = await consumeInvite(aDir, inv.token, { nodeId: name, publicKey: newWorkerKeys().publicKey })
    if (!en.ok) throw new Error(en.error)
    await setWorkerSlots(aDir, name, 1)
  }
  const clock = { t: Date.now() }
  const now = () => clock.t
  const local = { room: 0 }
  type Fake = { version: string; connected?: boolean; seen?: number; claude?: boolean; broken?: boolean }
  const fakes: Record<string, Fake> = Object.fromEntries(names.map(n => [n, { version: OLD }]))
  const jobs = createJobService({ home, authDirPath: aDir, botDir: async () => null, localEnabled: async () => true, now, log: () => {} })
  const cachedInfo = async (name: string) => {
    const f = fakes[name]!
    return { info: { version: f.version, harnesses: { claude: f.claude !== false, grok: true }, os: { platform: 'darwin' }, ...(f.broken ? { selfCheck: { status: 'failed', version: f.version } } : {}) }, lastSeen: f.seen ?? clock.t, connected: f.connected !== false }
  }
  const localJobs = { status: async () => ({ enabled: true, running: [], room: local.room }) }
  const opts = { seeyouraiHome: home, jobs, now, identify: async () => null, fromJob: async () => false, localBrowser: async () => false, localGpu: async () => false, localPlatform: () => 'darwin', localVersion: () => NEW, log: () => {}, localJobs, workerCommands: { touchWorker: () => {}, cachedInfo } } as unknown as JobRouteOpts
  // As the dashboard does (commands/web-routes.ts).
  jobs.bindUpdates(w => workerUpdate(opts, w))
  const call = async (path: string, body?: object, ctx: object = owner) => {
    const req = new Request(`http://127.0.0.1:4300${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})
    const r = (await jobRoutes(req, new URL(req.url), ctx as never, opts))!
    return { status: r.status, body: (await r.json()) as Record<string, any> }
  }
  const post = (body: object = {}, ctx?: object) => call('/api/jobs', { prompt: 'x', ...body }, ctx)
  /** Started and accepted. */
  const start = async (body: object = {}, ctx?: object): Promise<Job & { updating?: string }> => {
    const r = await post(body, ctx)
    if (r.status !== 201) throw new Error(JSON.stringify(r.body))
    return r.body.job
  }
  const take = async (worker: string) => (await jobs.claimNext(worker, 0, 1, {}))?.job.id ?? null
  const on = async (id: string) => { const j = await jobs.get(id); return [j?.status, j?.worker] }
  /** What the auto-update has written about a worker. */
  const record = async (worker: string, r: Partial<AutoUpdateRecord>) => {
    const w = (await loadWorkers(aDir)).workers.find(x => x.name === worker)!
    await mkdir(dirname(autoUpdatePath(home)), { recursive: true })
    await writeFile(autoUpdatePath(home), JSON.stringify({ [worker]: { enrollment: w.tokenHash, target: NEW, status: 'waiting', at: clock.t, attempts: 0, ...r } }))
  }
  return { opts, home, aDir, clock, local, fakes, jobs, call, post, start, take, on, record, look: () => moveWaitingJobs(opts) }
}

describe('a request for work from a process that is gone', () => {
  // The old process's request is still open here when the new one says its version; the job must wait for the new one's own.
  async function asked(t: Awaited<ReturnType<typeof rig>>, stop?: AbortSignal) {
    const w = (await loadWorkers(t.aDir)).workers.find(x => x.name === 'demo-a')!
    const req = new Request('http://127.0.0.1:4300/api/worker/next?wait=20', stop ? { signal: stop } : {})
    const answer = jobRoutes(req, new URL(req.url), { via: 'worker', signIn: false, worker: { name: 'demo-a', tokenHash: w.tokenHash } } as never, t.opts)
    await Bun.sleep(50)
    return async () => {
      // Its wait is over at the next look, which anything new in the queue brings about.
      t.clock.t += 21_000
      await t.post({ on: 'demo-b' })
      return (await answer)!.status
    }
  }
  test('the worker updated meanwhile: its next request gets the job, not the old one', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    const j = await t.start({ on: 'demo-a' })
    const end = await asked(t)
    t.fakes['demo-a']!.version = NEW
    expect(await end()).toBe(204)
    expect(await t.on(j.id)).toEqual(['queued', 'demo-a'])
    expect(await t.take('demo-a')).toBe(j.id)
  })
  test('a worker that just started, whose version arrives after its first request, asks again at once', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    const w = (await loadWorkers(t.aDir)).workers.find(x => x.name === 'demo-a')!
    const req = new Request('http://127.0.0.1:4300/api/worker/next?wait=20')
    const answer = jobRoutes(req, new URL(req.url), { via: 'worker', signIn: false, worker: { name: 'demo-a', tokenHash: w.tokenHash } } as never, t.opts)
    await Bun.sleep(50)
    t.fakes['demo-a']!.version = NEW
    // The clock stands still: only the end of the request itself can answer before its 20 seconds are over.
    const j = await t.start({ on: 'demo-a' })
    expect((await Promise.race([answer, Bun.sleep(2000).then(() => null)]))?.status).toBe(204)
    expect(await t.take('demo-a')).toBe(j.id)
  })
  test('the connection was closed: nothing is given to it', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    t.fakes['demo-a']!.version = NEW
    const stop = new AbortController()
    const end = await asked(t, stop.signal)
    stop.abort()
    const j = await t.start({ on: 'demo-a' })
    expect(await end()).toBe(204)
    expect(await t.on(j.id)).toEqual(['queued', 'demo-a'])
  })
  test('one that is still there gets the job', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    t.fakes['demo-a']!.version = NEW
    const end = await asked(t)
    const j = await t.start({ on: 'demo-a' })
    expect(await end()).toBe(200)
    expect((await t.on(j.id))[0]).toBe('claimed')
  })
})

describe('all workers are being updated', () => {
  test('a new job is accepted, and no worker on the older version is given it', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    const j = await t.start()
    expect(j).toMatchObject({ status: 'queued', worker: 'demo-a' })
    expect(j.placed).toContain('was being updated when the job was placed (v2026.12.1 to v2026.12.2), so the job waits for the first computer that is ready')
    expect([await t.take('demo-a'), await t.take('demo-b'), await t.look()]).toEqual([null, null, []])
  })

  test('its worker is updated: it starts there', async () => {
    const t = await rig(['demo-a'])
    const j = await t.start()
    t.fakes['demo-a']!.version = NEW
    expect(await t.take('demo-a')).toBe(j.id)
  })

  test('another one is updated first: it goes there', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    const j = await t.start()
    t.fakes['demo-b']!.version = NEW
    expect(await t.look()).toHaveLength(1)
    expect(await t.on(j.id)).toEqual(['queued', 'demo-b'])
    expect((await t.jobs.get(j.id))!.placed).toContain('Moved from demo-a, which was being updated (v2026.12.1 to v2026.12.2)')
    expect([await t.take('demo-a'), await t.take('demo-b')]).toEqual([null, j.id])
  })

  test('this computer has room first: it starts here, for who may run jobs here', async () => {
    const t = await rig(['demo-a'])
    const mine = await t.start()
    const agents = await t.start({ bot: 'helperbot', startedBy: 'helperbot' }, agent)
    t.local.room = 2
    expect((await t.look()).map(j => j.id)).toEqual([mine.id])
    expect(await t.on(mine.id)).toEqual(['queued', 'this-computer'])
    expect(await t.on(agents.id)).toEqual(['queued', 'demo-a'])
  })

  test('this computer or an updated worker has room now: no waiting', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    t.local.room = 1
    expect((await t.start()).worker).toBe('this-computer')
    t.fakes['demo-b']!.version = NEW
    expect((await t.start()).worker).toBe('demo-b')
  })

  test('never updated: it ends after the queue time, and says so', async () => {
    const t = await rig(['demo-a'])
    const j = await t.start(), short = await t.start({ queueTimeoutSec: 600 })
    await t.record('demo-a', { status: 'waiting', reason: 'worker_busy' })
    t.clock.t += 601_000
    expect(await t.jobs.get(short.id)).toMatchObject({ status: 'failed', reason: 'no worker took it in 10m: demo-a is still being updated (v2026.12.1 to v2026.12.2)' })
    t.clock.t += QUEUE_TTL_MS - 602_000
    expect((await t.on(j.id))[0]).toBe('queued')
    t.clock.t += 2_000
    expect(await t.jobs.get(j.id)).toMatchObject({ status: 'failed', reason: 'no worker took it in 3h: demo-a is still being updated (v2026.12.1 to v2026.12.2)' })
  })
})

describe('--on a worker that is being updated', () => {
  test('waits for that worker only', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    const j = await t.start({ on: 'demo-a' })
    t.fakes['demo-b']!.version = NEW
    t.local.room = 1
    expect([await t.take('demo-a'), await t.look()]).toEqual([null, []])
    t.fakes['demo-a']!.version = NEW
    expect(await t.take('demo-a')).toBe(j.id)
  })
})

describe('refused as before', () => {
  const refusal = async (t: Awaited<ReturnType<typeof rig>>, body: object = {}) => { const r = await t.post(body); return [r.status, r.body.error] as [number, string] }
  test('a second reason next to the update', async () => {
    const t = await rig(['demo-a'])
    const is = async (words: string, body?: object) => { const [status, error] = await refusal(t, body); expect(status).toBe(409); expect(error).toContain(words) }
    t.fakes['demo-a'] = { version: OLD, broken: true }
    await is('demo-a is paused (self-check failed)')
    t.fakes['demo-a'] = { version: OLD, claude: false }
    await is('No computer is available to run Claude Code')
    t.fakes['demo-a'] = { version: OLD }
    await is('No computer has', { needs: ['browser'] })
    await setWorkerAutoRoute(t.aDir, 'demo-a', false)
    await is('the owner keeps it for jobs that name it')
    await setWorkerAutoRoute(t.aDir, 'demo-a', true)
    t.fakes['demo-a'] = { version: OLD, connected: false, seen: t.clock.t - 3_600_000 }
    await is('demo-a is')
    // Away for a moment, as it restarts for the update: waited for.
    t.fakes['demo-a'] = { version: OLD, connected: false, seen: t.clock.t - 90_000 }
    expect((await t.start()).updating).toContain('waiting for demo-a, which is being updated')
  })

  test('an update that will not come: not waited for, and a job that names the worker runs on its older version', async () => {
    const t = await rig(['demo-a'])
    for (const r of [{ status: 'held' }, { status: 'failed', attempts: 3 }, { status: 'done', at: t.clock.t - 3_600_000 }] as const) {
      await t.record('demo-a', r)
      expect((await refusal(t))[0]).toBe(409)
    }
    await t.record('demo-a', { status: 'failed', attempts: 1, nextAt: t.clock.t + 3_600_000 })
    const waits = await t.start()
    // What was held for an older release says nothing about this one.
    await t.record('demo-a', { status: 'held', target: OLD })
    expect(await t.take('demo-a')).toBeNull()
    await t.jobs.cancel(waits.id)
    await setWorkerAutoUpdate(t.home, false)
    expect((await refusal(t))[0]).toBe(409)
    const named = await t.start({ on: 'demo-a' })
    expect(named.updating).toBeUndefined()
    expect(await t.take('demo-a')).toBe(named.id)
  })

  test('a copy of an agent does not wait for an update', async () => {
    const t = await rig(['demo-a'])
    expect((await t.call('/api/jobs/placement', {})).body).toMatchObject({ ok: true, computer: 'demo-a' })
    expect((await t.call('/api/jobs/placement', { startNow: true })).body.ok).toBe(false)
  })
})

describe('the words', () => {
  test('job run, job list and the dashboard say the same line', async () => {
    const t = await rig(['demo-a'])
    const j = await t.start(), named = await t.start({ on: 'demo-a', queueTimeoutSec: 600 })
    const line = 'waiting for demo-a, which is being updated (v2026.12.1 to v2026.12.2): the job starts on the first computer that is ready, and gives up after 3h'
    expect(awayWarning(j, t.clock.t)).toBe(`${j.id} is ${line}`)
    const listed = (await t.call('/api/jobs')).body.jobs.find((x: Job) => x.id === j.id)
    expect(statusLine(listed)).toContain(`queued (${line})  on demo-a`)
    expect(awayLine(listed)).toBe(`W${line.slice(1)}`)
    expect(awayWarning(named, t.clock.t)).toBe(`${named.id} is waiting for demo-a, which is being updated (v2026.12.1 to v2026.12.2): the job starts there after the update, and gives up after 10m`)
    t.fakes['demo-a']!.version = NEW
    expect((await t.call('/api/jobs')).body.jobs.map((x: { updating?: string }) => x.updating)).toEqual([undefined, undefined])
  })
})
