// A computer the owner switched off for jobs: nothing new starts there, what runs goes on, what may move moves, what names it
// waits and says why, and only the owner switches it on again. Invented names, temp homes, an injected clock, no ports.
import { describe, expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { authDir } from '../src/access/auth-store.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { moveWaitingJobs } from '../src/workers/job-queue-move.ts'
import type { JobRouteOpts } from '../src/workers/job-route-kit.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import type { Job } from '../src/workers/job-store.ts'
import { loadLocalJobs, LOCAL_WORKER, saveLocalJobs } from '../src/workers/local-jobs.ts'
import { pickPlacement } from '../src/workers/placement.ts'
import { switchedOffNow } from '../src/workers/switched-off.ts'
import { runWorkerCli } from '../src/workers/worker-cli.ts'
import { consumeInvite, createInvite, loadWorkers, setWorkerSlots, setWorkerTakesJobs } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'

const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as const
const agent = { access: 'full', via: 'loopback' } as const
const feats = { package: true, packageV2: true, tools: true, sdk: true, instance: true, steer: true, web: true, browserPreflight: true }
const WAITS = 'demo-a is switched off. It starts when the owner switches it on again'

async function rig(names: string[]) {
  const home = await mkdtemp(join(tmpdir(), 'syai-switchedoff-'))
  const aDir = authDir(home)
  for (const n of names) {
    const inv = await createInvite(aDir, n)
    if (!inv.ok) throw new Error(inv.error)
    const en = await consumeInvite(aDir, inv.token, { nodeId: n, publicKey: newWorkerKeys().publicKey })
    if (!en.ok) throw new Error(en.error)
    await setWorkerSlots(aDir, n, 2)
  }
  const clock = { t: Date.now() }
  const now = () => clock.t
  const service = () => createJobService({ home, authDirPath: aDir, botDir: async () => null, localEnabled: async () => (await loadLocalJobs(home)).enabled, now, log: () => {} })
  const jobs = service()
  const cachedInfo = async () => ({ info: { harnesses: { claude: true }, os: { platform: 'darwin' } }, lastSeen: clock.t, connected: true })
  const localJobs = { status: async () => ({ ...(await loadLocalJobs(home)), running: [], room: 0 }) }
  const opts = { seeyouraiHome: home, jobs, now, identify: async () => null, fromJob: async () => false, localBrowser: async () => false, localGpu: async () => false, localPlatform: () => 'darwin', log: () => {}, localJobs, workerCommands: { touchWorker: () => {}, cachedInfo } } as unknown as JobRouteOpts
  const call = async (ctx: object, path: string, body?: object) => {
    const req = new Request(`http://127.0.0.1:4300${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})
    const r = (await jobRoutes(req, new URL(req.url), ctx as never, opts))!
    return { status: r.status, body: (await r.json()) as Record<string, any> }
  }
  const start = async (body: object = {}): Promise<Job> => {
    const r = await call(owner, '/api/jobs', { prompt: 'x', ...body })
    if (r.status !== 201) throw new Error(JSON.stringify(r.body))
    return (await jobs.get(r.body.job.id))!
  }
  const take = (worker: string) => jobs.claimNext(worker, 0, 2, feats)
  const off = (name: string) => call(owner, `/api/workers/${name}/slots`, { takesJobs: false })
  const row = async (name: string) => ((await call(owner, '/api/workers')).body.workers as Record<string, any>[]).find(w => w.name === name)!
  return { home, aDir, clock, jobs, service, opts, call, start, take, off, row }
}

describe('a worker switched off', () => {
  test('only the owner switches it; 0 is off and keeps the number; a number is on', async () => {
    const t = await rig(['demo-a'])
    for (const ctx of [agent, { ...owner, scope: 'full' }, { access: 'full', via: 'perimeter' }]) {
      for (const body of [{ slots: 0 }, { takesJobs: false }]) expect((await t.call(ctx, '/api/workers/demo-a/slots', body)).status).toBe(403)
    }
    expect((await t.row('demo-a')).off).toBeUndefined()
    const r = await t.call(owner, '/api/workers/demo-a/slots', { slots: 0 })
    expect(r.body).toMatchObject({ off: true, text: 'Off: takes no jobs', capacity: { auto: false, cap: 2 } })
    expect(await t.row('demo-a')).toMatchObject({ off: true, running: 0 })
    // Another limit changed: still off.
    await t.call(owner, '/api/workers/demo-a/slots', { inUseCap: 1 })
    expect((await loadWorkers(t.aDir)).workers[0]!.capacity).toMatchObject({ inUseCap: 1 })
    // Not a number of jobs: refused, and it does not switch it on.
    for (const slots of [-1, 0.4, '2']) expect((await t.call(owner, '/api/workers/demo-a/slots', { slots })).status).toBe(400)
    expect((await t.row('demo-a')).off).toBe(true)
    await t.call(owner, '/api/workers/demo-a/slots', { takesJobs: true })
    expect((await loadWorkers(t.aDir)).workers[0]!.capacity).toMatchObject({ auto: false, cap: 2 })
    await t.off('demo-a')
    await t.call(owner, '/api/workers/demo-a/slots', { slots: 3 })
    expect((await t.row('demo-a')).off).toBeUndefined()
  })

  test('a job that names it is taken, waits and says why; what runs finishes', async () => {
    const t = await rig(['demo-a'])
    const first = await t.start({ on: 'demo-a' })
    const got = (await t.take('demo-a'))!
    expect(got.job.id).toBe(first.id)
    await t.off('demo-a')
    const named = await t.start({ on: 'demo-a' })
    expect(named).toMatchObject({ worker: 'demo-a', status: 'queued' })
    expect(await t.take('demo-a')).toBeNull()
    expect(await t.row('demo-a')).toMatchObject({ off: true, running: 1 })
    const seen = await t.call(owner, `/api/jobs/${named.id}`)
    expect(seen.body.job).toMatchObject({ switchedOff: true, waitsFor: WAITS })
    const listed = (await t.call(owner, '/api/jobs')).body.jobs.find((j: { id: string }) => j.id === named.id)
    expect(listed.waitsFor).toBe(WAITS)
    expect((await t.jobs.finish(first.id, 'demo-a', got.jobKey, { status: 'done', exitCode: 0, result: 'ok' })).ok).toBe(true)
    expect((await t.jobs.get(first.id))!.status).toBe('done')
    expect(await t.take('demo-a')).toBeNull()
  })

  test('it stays off through a restart and any length of time; the waiting job does not run out', async () => {
    const t = await rig(['demo-a'])
    await t.off('demo-a')
    const named = await t.start({ on: 'demo-a' })
    const again = t.service()
    for (let i = 0; i < 12; i++) { t.clock.t += 30 * 60_000; await again.sweepAll() }
    expect(await again.claimNext('demo-a', 0, 2, feats)).toBeNull()
    expect((await again.get(named.id))!.status).toBe('queued')
    expect([...await switchedOffNow(t.home, t.aDir)]).toEqual(['demo-a'])
    await setWorkerTakesJobs(t.aDir, 'demo-a', true)
    expect((await again.claimNext('demo-a', 0, 2, feats))?.job.id).toBe(named.id)
  })

  test('a waiting job the router placed moves to another computer; a named one stays', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    const placed = await t.start()
    const named = await t.start({ on: 'demo-a' })
    expect(placed.worker).toBe('demo-a')
    await t.off('demo-a')
    expect((await moveWaitingJobs(t.opts)).map(j => j.id)).toEqual([placed.id])
    expect((await t.jobs.get(placed.id))!).toMatchObject({ worker: 'demo-b', status: 'queued' })
    expect((await t.jobs.get(named.id))!.worker).toBe('demo-a')
  })

  test('a new job nobody placed goes elsewhere, and the pick never takes a computer that is off', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    await t.off('demo-a')
    for (let i = 0; i < 3; i++) expect((await t.start()).worker).toBe('demo-b')
    const p = pickPlacement({}, [{ computer: 'demo-a', available: false, unfit: true, unavailable: 'is switched off', harnesses: ['claude'], busy: 0 }])
    expect(p.ok).toBe(false)
    expect((p as { error: string }).error).toContain('is switched off')
  })

  test('the terminal: 0 is off, the list says so, an agent is refused, a number is on', async () => {
    const t = await rig(['demo-a'])
    const out: string[] = []
    const cli = (args: string[], env: Record<string, string> = {}) => { out.length = 0; return runWorkerCli(args, { home: t.home, env, write: (s: string) => { out.push(s) }, ownerCheck: async () => null } as never) }
    expect(await cli(['slots', 'demo-a', '0'], { BOT_NAME: 'helperbot' })).toBe(1)
    expect((await loadWorkers(t.aDir)).workers[0]!.off).toBeUndefined()
    expect(await cli(['slots', 'demo-a', '0'])).toBe(0)
    expect(out.join('')).toContain('demo-a: Off: takes no jobs')
    expect(await cli(['list'])).toBe(0)
    expect(out.join('')).toContain('demo-a  Off: takes no jobs')
    expect(await cli(['slots', 'demo-a'])).toBe(0)
    expect(out.join('')).toContain('It keeps')
    expect(await cli(['slots', 'demo-a', '0', '--cpu', '50'])).toBe(1)
    expect(await cli(['slots', 'demo-a', '--cpu', '50'])).toBe(0)
    expect(out.join('')).toContain('still switched off')
    expect(await cli(['slots', 'demo-a', '4'])).toBe(0)
    expect((await loadWorkers(t.aDir)).workers[0]!).toMatchObject({ capacity: { auto: false, cap: 4 } })
    expect((await loadWorkers(t.aDir)).workers[0]!.off).toBeUndefined()
  })
})

describe('this computer switched off', () => {
  test('a job that names it waits; a claimed one goes on and finishes', async () => {
    const t = await rig([])
    await saveLocalJobs(t.home, { enabled: true })
    const running = await t.jobs.create({ worker: LOCAL_WORKER, prompt: 'x' })
    if (!running.ok) throw new Error(running.error)
    const got = (await t.jobs.claimNext(LOCAL_WORKER, 0, 4))!
    await saveLocalJobs(t.home, { enabled: false })
    const named = await t.jobs.create({ worker: LOCAL_WORKER, prompt: 'y' })
    if (!named.ok) throw new Error(named.error)
    await t.jobs.sweepAll()
    expect(await t.jobs.claimNext(LOCAL_WORKER, 0, 4)).toBeNull()
    expect((await t.jobs.get(running.job.id))!.status).toBe('claimed')
    expect((await t.jobs.get(named.job.id))!.status).toBe('queued')
    expect((await t.call(owner, `/api/jobs/${named.job.id}`)).body.job.waitsFor).toBe('this computer is switched off. It starts when the owner switches it on again')
    expect((await t.jobs.finish(running.job.id, LOCAL_WORKER, got.jobKey, { status: 'done', exitCode: 0, result: 'ok' })).ok).toBe(true)
    await saveLocalJobs(t.home, { enabled: true })
    expect((await t.jobs.claimNext(LOCAL_WORKER, 0, 4))?.job.id).toBe(named.job.id)
  })

  test('never set, or an off an older release saved, is not switched off', async () => {
    const t = await rig([])
    expect((await loadLocalJobs(t.home)).off).toBeUndefined()
    await Bun.write(join(t.home, 'local-jobs.json'), JSON.stringify({ enabled: false }))
    expect((await loadLocalJobs(t.home)).off).toBeUndefined()
    expect([...await switchedOffNow(t.home, t.aDir)]).toEqual([])
  })
})
