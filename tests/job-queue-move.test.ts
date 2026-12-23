// A job the router placed that still waits, never taken by a worker, moves to a computer with room (src/workers/job-queue-move.ts).
// The two failures to rule out: a job started twice, and a job (with its agent package) on a computer it could not have been
// started on. Invented names, temp homes, an injected clock, no ports.
import { describe, expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { mkdir, writeFile } from 'node:fs/promises'
import { PackageError } from '../src/link/agent-package.ts'
import { authDir, updateAuth } from '../src/access/auth-store.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { moveWaitingJobs } from '../src/workers/job-queue-move.ts'
import type { JobRouteOpts } from '../src/workers/job-route-kit.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { claim, MAX_QUEUE_MOVES, movable, newJob, requeueJob, waitingMovable, type Job } from '../src/workers/job-store.ts'
import { loadLocalJobs, saveLocalJobs } from '../src/workers/local-jobs.ts'
import { noteRepoAccess } from '../src/workers/repo-access.ts'
import { SETUP_REFUSAL } from '../src/workers/setup-platform.ts'
import { saveTrustedComputers } from '../src/workers/trusted-computers.ts'
import { saveTrustedRepos } from '../src/workers/trusted-repos.ts'
import { workerHasRoom } from '../src/workers/worker-list.ts'
import { consumeInvite, createInvite, DEFAULT_CAPACITY, loadWorkers, revokeWorker, setWorkerAutoRoute, setWorkerSlots } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'

const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as const
const agent = { access: 'full', via: 'loopback' } as const
const REPO = 'https://github.com/example-org/demo-app'
const feats = { package: true, packageV2: true, tools: true, sdk: true, instance: true, steer: true, web: true, browserPreflight: true }

type Fake = { connected?: boolean; claude?: boolean; grok?: boolean; platform?: string; models?: string[]; browser?: boolean }

/** Workers with one slot each, unless told; `fakes` is what each reports, and may change as the test goes. */
async function rig(names: string[], o: { localRoom?: number } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'syai-queuemove-'))
  const aDir = authDir(home)
  const enroll = async (name: string) => {
    const inv = await createInvite(aDir, name)
    if (!inv.ok) throw new Error(inv.error)
    const en = await consumeInvite(aDir, inv.token, { nodeId: name, publicKey: newWorkerKeys().publicKey })
    if (!en.ok) throw new Error(en.error)
    await setWorkerSlots(aDir, name, 1)
  }
  for (const n of names) await enroll(n)
  const clock = { t: Date.now() }
  const local = { room: o.localRoom ?? 0 }
  const fakes: Record<string, Fake> = Object.fromEntries(names.map(n => [n, {}]))
  const now = () => clock.t
  const jobs = createJobService({ home, authDirPath: aDir, botDir: async () => null, localEnabled: async () => true, now, log: () => {} })
  const cachedInfo = async (name: string) => {
    const f = fakes[name] ?? {}
    return { info: { harnesses: { claude: f.claude !== false, grok: f.grok === true }, os: { platform: f.platform ?? 'darwin' }, ...(f.browser ? { browser: true } : {}) }, lastSeen: clock.t, connected: f.connected !== false }
  }
  const localJobs = { status: async () => ({ ...(await loadLocalJobs(home)), enabled: true, running: [], room: local.room }) }
  const opts = { seeyouraiHome: home, jobs, now, identify: async () => null, fromJob: async () => false, localBrowser: async () => false, localGpu: async () => false, localPlatform: () => 'darwin', log: () => {}, localJobs, workerCommands: { touchWorker: () => {}, cachedInfo } } as unknown as JobRouteOpts
  const call = async (ctx: object, path: string, body?: object, headers: Record<string, string> = {}) => {
    const req = new Request(`http://127.0.0.1:4300${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) } : {})
    const r = (await jobRoutes(req, new URL(req.url), ctx as never, opts))!
    return { status: r.status, body: (await r.json()) as Record<string, any> }
  }
  const start = async (body: object = {}, ctx: object = owner): Promise<Job> => {
    const r = await call(ctx, '/api/jobs', { prompt: 'x', ...body })
    if (r.status !== 201) throw new Error(JSON.stringify(r.body))
    return (await jobs.get(r.body.job.id))!
  }
  const take = (worker: string) => jobs.claimNext(worker, 0, 1, feats)
  /** Every worker busy with a job that names it. */
  const fill = async (...workers: string[]) => {
    for (const w of workers) { await start({ on: w }); if (!await take(w)) throw new Error(`${w} took nothing`) }
  }
  const free = async (worker: string) => {
    const j = (await jobs.list({ worker })).find(x => x.status === 'claimed')!
    await jobs.cancel(j.id)
    clock.t += 1 // a cancelled claimed job ends when its worker says so: said here
    const key = keys.get(j.id)
    if (key) await jobs.finish(j.id, worker, key, { status: 'cancelled', exitCode: null })
  }
  const keys = new Map<string, string>()
  const claimNext = jobs.claimNext
  jobs.claimNext = async (...a) => { const g = await claimNext(...a); if (g) keys.set(g.job.id, g.jobKey); return g }
  const look = () => moveWaitingJobs(opts)
  const on = async (id: string) => { const j = await jobs.get(id); return [j?.status, j?.worker] }
  return { home, aDir, clock, local, fakes, jobs, opts, call, start, take, fill, free, look, on, enroll }
}

/** demo-a and demo-b full, one job waiting on demo-a, then demo-b frees up. */
async function stuck(body: object = {}, ctx: object = owner, before?: (t: Awaited<ReturnType<typeof rig>>) => Promise<unknown>) {
  const t = await rig(['demo-a', 'demo-b'])
  await before?.(t)
  await t.fill('demo-a', 'demo-b')
  const job = await t.start(body, ctx)
  expect(job).toMatchObject({ worker: 'demo-a', status: 'queued' })
  await t.free('demo-b')
  return { ...t, job }
}

describe('a waiting job moves to a computer with room', () => {
  test('its computer is full and another frees up: it goes there, says why, and is handed out once', async () => {
    const t = await stuck()
    expect(await t.look()).toHaveLength(1)
    expect(await t.on(t.job.id)).toEqual(['queued', 'demo-b'])
    const j = (await t.jobs.get(t.job.id))!
    expect(j.requeued).toEqual({ from: 'demo-a', at: t.clock.t, times: 1 })
    expect(j.moved).toBeUndefined()
    expect(j.createdAt).toBe(t.job.createdAt)
    expect(j.placed).toContain('Moved from demo-a, which had no room for it. Best available: demo-b')
    const log = (await t.jobs.events(j.id, 0))!.events.map(e => ('text' in e ? e.text : '')).join('\n')
    expect(log).toContain('Moved from demo-a, which had no room for it, to demo-b, which has room now. No worker had started it (move 1 of at most 3).')
    await t.free('demo-a')
    expect(await t.take('demo-a')).toBeNull()
    expect((await t.take('demo-b'))?.job.id).toBe(j.id)
  })

  test('nobody has room: it stays where it is', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    await t.fill('demo-a', 'demo-b')
    const j = await t.start()
    expect(await t.look()).toEqual([])
    expect(await t.on(j.id)).toEqual(['queued', 'demo-a'])
  })

  test('its own computer has room: left for it, until it has not taken it for a minute', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    const j = await t.start()
    expect(await t.look()).toEqual([])
    t.clock.t += 61_000
    expect((await t.look()).map(x => x.id)).toEqual([j.id])
    expect((await t.jobs.get(j.id))!.placed).toContain('Moved from demo-a, which had not taken it for a minute')
  })

  test('many jobs that fit nowhere else cost one reading of the computers, not one each', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    await t.fill('demo-a', 'demo-b')
    for (let i = 0; i < 10; i++) await t.start({ needs: ['mac'] })
    const last = await t.start()
    await t.free('demo-b')
    t.fakes['demo-b'] = { platform: 'linux' }
    const list = t.jobs.list
    let reads = 0
    t.jobs.list = (...a) => { reads++; return list(...a) }
    expect((await t.look()).map(x => x.id)).toEqual([last.id])
    // The waiting jobs, the computers, and the computers again after the one move.
    expect(reads).toBeLessThanOrEqual(3)
  })

  test('its computer went away: it moves, and says so', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    const j = await t.start()
    t.fakes['demo-a'] = { connected: false }
    expect(await t.look()).toHaveLength(1)
    expect((await t.jobs.get(j.id))!.placed).toContain('Moved from demo-a, which was not connected')
  })

  test('one to each computer a look, oldest first; no more until that one is taken', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    await setWorkerSlots(t.aDir, 'demo-b', 3)
    await t.fill('demo-a')
    await setWorkerAutoRoute(t.aDir, 'demo-b', false)
    const first = await t.start(), second = await t.start()
    t.clock.t += 1
    await setWorkerAutoRoute(t.aDir, 'demo-b', true)
    const moved = await t.look()
    expect(moved).toHaveLength(1)
    expect([first.id, second.id]).toContain(moved[0]!.id)
    expect(await t.look()).toEqual([])
    expect((await t.jobs.claimNext('demo-b', 0, 3, feats))?.job.id).toBe(moved[0]!.id)
    expect(await t.look()).toHaveLength(1)
  })

  test('at most three moves in all', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    const j = await t.start()
    for (let i = 0; i < MAX_QUEUE_MOVES; i++) { t.clock.t += 61_000; expect(await t.look()).toHaveLength(1) }
    t.clock.t += 61_000
    expect(await t.look()).toEqual([])
    expect((await t.jobs.get(j.id))!.requeued!.times).toBe(MAX_QUEUE_MOVES)
  })

  test('a computer kept for jobs that name it gets none', async () => {
    const t = await stuck()
    await setWorkerAutoRoute(t.aDir, 'demo-b', false)
    expect(await t.look()).toEqual([])
  })
})

describe('what never moves', () => {
  test('a named computer (--on), or a card\'s on: label', async () => {
    const t = await stuck()
    await t.jobs.cancel(t.job.id)
    const named = await t.start({ on: 'demo-a' })
    const label = await t.jobs.create({ worker: 'demo-a', prompt: 'x', placed: 'Best available: demo-a', asked: ['host (card label)'] })
    expect(label.ok).toBe(true)
    expect(await t.look()).toEqual([])
    expect(await t.on(named.id)).toEqual(['queued', 'demo-a'])
  })

  test('the rule, state by state', () => {
    const q = { ...newJob({ id: 'j-aaaaaa', worker: 'demo-a', prompt: 'x', placed: 'Best available: demo-a', asked: [] }, 1) }
    expect(waitingMovable(q, 'demo-a')).toBeNull()
    expect(waitingMovable(q, 'demo-b')).toContain('not on demo-b')
    const taken = claim(q, 'demo-a', 'hash', 2)
    expect(taken.ok && waitingMovable(taken.job, 'demo-a')).toBe('the job is claimed')
    const no: [string, Partial<Job>][] = [
      ['running', { status: 'running' }], ['ended', { status: 'done' }], ['once taken', { claimedAt: 2 }], ['has a key', { jobKeyHash: 'h' }],
      ['back in the queue after a refusal', { moved: { from: 'demo-c', at: 2 } }], ['events from a worker', { seq: 1 }], ['cancelled', { cancelRequested: true }],
      ['an API key', { runner: 'agent-sdk' }], ['an instance', { instance: 'i-0123abcd' }],
      ['a clone', { clone: { id: 'i-0123abcd' } as never }], ['named', { asked: ['host'] }], ['nobody placed it', { placed: undefined }],
      ['three moves', { requeued: { from: 'demo-c', at: 2, times: MAX_QUEUE_MOVES } }],
    ]
    for (const [what, patch] of no) expect([what, typeof waitingMovable({ ...q, ...patch }, 'demo-a')]).toEqual([what, 'string'])
    // A reviewer waits like any other job, unless its computer was named (one an older version started).
    const reviewer = { ...q, helper: { commit: 'c', base: 'b', commits: 1, sha256: 's' } }
    expect(waitingMovable(reviewer, 'demo-a')).toBeNull()
    expect(waitingMovable({ ...reviewer, asked: ['host'] }, 'demo-a')).toBe('a computer was named for it')
    // One a worker has had never moves: those moves do not ask about trust.
    expect(movable({ ...reviewer, status: 'running' }, 'demo-a')).toContain('a reviewer')
    expect(movable({ ...q, status: 'running' }, 'demo-a')).toBeNull()
    expect(requeueJob(q, 'demo-b', 'p', 5)).toEqual({ ...q, worker: 'demo-b', placed: 'p', requeued: { from: 'demo-a', at: 5, times: 1 } })
  })

  test('one a worker gave back (its setup refusal) is not moved again; one moved while waiting may still be given back', async () => {
    const t = await stuck({ repo: REPO })
    await t.look()
    const got = await t.take('demo-b')
    await t.free('demo-a')
    t.fakes['demo-b'] = { platform: 'linux' }
    const worker = { access: 'full', via: 'worker', worker: { name: 'demo-b', tokenHash: 'demo-enrollment' } }
    const fin = await t.call(worker, `/api/worker/jobs/${t.job.id}/finish`, { status: 'failed', reason: `setup not run: ${SETUP_REFUSAL}`, exitCode: null }, { 'x-job-key': got!.jobKey })
    expect(fin.body.status).toBe('queued')
    expect(await t.on(t.job.id)).toEqual(['queued', 'demo-a'])
    t.clock.t += 61_000
    expect(await t.look()).toEqual([])
  })
})

describe('moved or claimed, never both', () => {
  test('the old computer takes it between the choice and the move: it stays there', async () => {
    const t = await stuck()
    const move = t.jobs.moveWaiting
    t.jobs.moveWaiting = async (...a) => { await t.free('demo-a'); expect((await t.take('demo-a'))?.job.id).toBe(t.job.id); return move(...a) }
    expect(await t.look()).toEqual([])
    expect(await t.on(t.job.id)).toEqual(['claimed', 'demo-a'])
    expect(await t.take('demo-b')).toBeNull()
  })

  test('the old computer asks while the move is under way: it gets nothing', async () => {
    const t = await stuck()
    await t.free('demo-a')
    let asked: ReturnType<typeof t.take> | undefined
    const r = await t.jobs.moveWaiting(t.job.id, 'demo-a', { computer: 'demo-b', cap: 1, placed: 'p' }, 'n', async () => { asked = t.take('demo-a'); await new Promise(res => setImmediate(res)); return null })
    expect(r.ok).toBe(true)
    expect(await asked!).toBeNull()
    expect((await t.take('demo-b'))?.job.id).toBe(t.job.id)
  })

  test('both ask at once with the move, in any order: exactly one gets it', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    for (let i = 0; i < 24; i++) {
      const j = await t.start()
      const to = j.worker === 'demo-a' ? 'demo-b' : 'demo-a'
      const acts = [() => t.take(j.worker), () => t.take(to), () => t.jobs.moveWaiting(j.id, j.worker, { computer: to, cap: 1, placed: 'p' }, 'n', async () => null), () => t.take(to)]
      const turn = i % acts.length
      const r = await Promise.all([...acts.slice(turn), ...acts.slice(0, turn)].map(f => f()))
      const got = r.filter(x => x && 'jobKey' in x)
      const last = got.length ? got : [await t.take(to)]
      expect(last.filter(Boolean)).toHaveLength(1)
      await t.free((await t.jobs.get(j.id))!.worker)
    }
  })

  test('cancelled, or the new computer filled up, between the choice and the move: not moved', async () => {
    const a = await stuck()
    const moveA = a.jobs.moveWaiting
    a.jobs.moveWaiting = async (...x) => { await a.jobs.cancel(a.job.id); return moveA(...x) }
    expect(await a.look()).toEqual([])
    expect((await a.on(a.job.id))[0]).toBe('cancelled')
    const b = await stuck()
    const moveB = b.jobs.moveWaiting
    b.jobs.moveWaiting = async (...x) => { await b.fill('demo-b'); return moveB(...x) }
    expect(await b.look()).toEqual([])
    expect(await b.on(b.job.id)).toEqual(['queued', 'demo-a'])
  })
})

describe('only where it could have been started', () => {
  test('from a trusted computer only to a trusted one', async () => {
    const t = await stuck({}, agent, async r => { await saveTrustedComputers(r.home, ['demo-a']) })
    expect(await t.look()).toEqual([])
    await saveTrustedComputers(t.home, ['demo-a', 'demo-b'])
    expect(await t.look()).toHaveLength(1)
  })

  test('the trust is taken away, or the name enrolled again, between the choice and the move: not moved', async () => {
    const marks = async (r: { home: string; aDir: string }) => {
      const e = Object.fromEntries((await loadWorkers(r.aDir)).workers.map(w => [w.name, w.tokenHash]))
      await saveTrustedComputers(r.home, ['demo-a', 'demo-b'], e)
    }
    const a = await stuck({}, agent, marks)
    const moveA = a.jobs.moveWaiting
    a.jobs.moveWaiting = async (...x) => { await saveTrustedComputers(a.home, ['demo-a']); return moveA(...x) }
    expect(await a.look()).toEqual([])
    const b = await stuck()
    const moveB = b.jobs.moveWaiting
    b.jobs.moveWaiting = async (...x) => { await revokeWorker(b.aDir, 'demo-b'); await b.enroll('demo-b'); return moveB(...x) }
    expect(await b.look()).toEqual([])
    expect(await b.on(b.job.id)).toEqual(['queued', 'demo-a'])
  })

  test('not to one that cannot read the repo, or has no trust for the owner\'s setup command', async () => {
    const t = await stuck({ repo: REPO })
    await noteRepoAccess(t.home, 'demo-b', REPO, false, t.clock.t)
    expect(await t.look()).toEqual([])
    await noteRepoAccess(t.home, 'demo-b', REPO, true, t.clock.t)
    expect(await t.look()).toHaveLength(1)

    const s = await stuck({ repo: REPO, setup: 'make deps' }, owner, async r => { await saveTrustedRepos(r.home, [REPO]) })
    await saveTrustedRepos(s.home, [])
    expect(await s.look()).toEqual([])
    await saveTrustedRepos(s.home, [REPO])
    expect(await s.look()).toHaveLength(1)
  })

  test('not to one without the tool or what it needs', async () => {
    const t = await stuck()
    t.fakes['demo-b'] = { claude: false, grok: true }
    expect(await t.look()).toEqual([])
    const n = await stuck({ needs: ['mac'] })
    n.fakes['demo-b'] = { platform: 'linux' }
    expect(await n.look()).toEqual([])
    n.fakes['demo-b'] = {}
    expect(await n.look()).toHaveLength(1)
  })

  test('a tier keeps its tool and model', async () => {
    const t = await stuck({ tier: 'workhorse' })
    expect(t.job.model).toBeTruthy()
    expect(await t.look()).toHaveLength(1)
    expect(await t.jobs.get(t.job.id)).toMatchObject({ worker: 'demo-b', tier: 'workhorse', model: t.job.model! })
    expect((await t.jobs.get(t.job.id))!.harness).toBe(t.job.harness)
  })
})

describe('the package of a job the router placed', () => {
  test('names no computer to run on, as the job may move; a named one does', async () => {
    const t = await rig(['demo-a'])
    await mkdir(join(t.home, 'bots'), { recursive: true })
    await mkdir(join(t.home, 'agents', 'helperbot'), { recursive: true })
    await writeFile(join(t.home, 'agents', 'helperbot', 'AGENTS.md'), '# helperbot\n')
    await writeFile(join(t.home, 'bots', 'helperbot.env'), `BOT_DIR=${join(t.home, 'agents', 'helperbot')}\n`)
    const asked: unknown[] = []
    t.opts.botsDir = join(t.home, 'bots')
    t.opts.buildPackage = async (...a) => { asked.push(a[3].mayMove); throw new PackageError('stop here') }
    for (const body of [{}, { on: 'demo-a' }]) expect((await t.call(owner, '/api/jobs', { prompt: 'x', bot: 'helperbot', ...body })).status).toBe(422)
    expect(asked).toEqual([true, undefined])
  })
})

describe('to this computer', () => {
  test('an agent\'s job: never, unless this computer is trusted, then and now, and the Terminal is on', async () => {
    const shut = await rig(['demo-a'], { localRoom: 4 })
    await shut.fill('demo-a')
    const j = await shut.start({ bot: 'helperbot', startedBy: 'helperbot' }, agent)
    expect(j.localOk).toBeUndefined()
    // Trusted later: it still could not have been started here when it was.
    await saveTrustedComputers(shut.home, ['this-computer'])
    expect(await shut.look()).toEqual([])

    const t = await rig(['demo-a'], { localRoom: 4 })
    await saveTrustedComputers(t.home, ['this-computer'])
    await t.fill('demo-a')
    const k = await t.start({}, agent)
    expect([k.localOk, k.worker]).toEqual(['trusted', 'demo-a'])
    await saveTrustedComputers(t.home, [])
    expect(await t.look()).toEqual([])
    await saveTrustedComputers(t.home, ['this-computer'])
    await updateAuth(t.aDir, a => ({ ...a, terminal: false } as never))
    const off = await t.look()
    await updateAuth(t.aDir, a => ({ ...a, terminal: true } as never))
    expect(off).toEqual([])
    await saveLocalJobs(t.home, { autoRoute: false })
    expect(await t.look()).toEqual([])
    await saveLocalJobs(t.home, { autoRoute: true })
    expect(await t.look()).toHaveLength(1)
    expect(await t.on(k.id)).toEqual(['queued', 'this-computer'])
  })

  test('the owner\'s job may; not one with a message waiting, which jobs here cannot read', async () => {
    const t = await rig(['demo-a'], { localRoom: 4 })
    await t.fill('demo-a')
    const j = await t.start()
    expect(j.localOk).toBe('owner')
    expect(await t.jobs.message(j.id, 'use the other branch')).toBe(true)
    expect(await t.look()).toEqual([])
    const k = await t.start()
    expect((await t.look()).map(x => x.id)).toEqual([k.id])
    expect(await t.on(k.id)).toEqual(['queued', 'this-computer'])
  })

  test('a free worker comes before it', async () => {
    const t = await rig(['demo-a', 'demo-b'], { localRoom: 4 })
    await t.fill('demo-a', 'demo-b')
    const j = await t.start()
    await t.free('demo-b')
    await t.look()
    expect(await t.on(j.id)).toEqual(['queued', 'demo-b'])
  })
})

test('room on a worker: its count, and in Auto its last report', () => {
  const GB = 1024 ** 3
  const info = (o: object = {}) => ({ memory: { totalBytes: 32 * GB, freeBytes: 24 * GB }, cpuCores: 8, load1: 1, disk: { totalBytes: 500 * GB, freeBytes: 200 * GB }, ...o }) as never
  const auto = { ...DEFAULT_CAPACITY, cap: 3 }
  expect(workerHasRoom({ busy: 3, capacity: auto, info: info() })).toBe(false)
  expect(workerHasRoom({ busy: 1, capacity: auto, info: info() })).toBe(true)
  expect(workerHasRoom({ busy: 1, capacity: auto, info: info({ load1: 8 }) })).toBe(false)
  expect(workerHasRoom({ busy: 1, capacity: auto, info: null })).toBe(false)
  expect(workerHasRoom({ busy: 0, capacity: auto, info: null })).toBe(true)
  expect(workerHasRoom({ busy: 0, capacity: auto, info: info({ disk: { totalBytes: 500 * GB, freeBytes: GB } }) })).toBe(false)
  expect(workerHasRoom({ busy: 1, capacity: { ...auto, auto: false }, info: info({ load1: 80 }) })).toBe(true)
})
