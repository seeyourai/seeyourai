// After a release the workers update one at a time, so the others keep taking jobs (src/workers/worker-auto-update.ts).
// The real updater and job service, a fake command service. Invented names, temp homes, an injected clock, no ports.
import { describe, expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { authDir } from '../src/access/auth-store.ts'
import { createJobService } from '../src/workers/job-files.ts'
import type { JobRouteOpts } from '../src/workers/job-route-kit.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import type { Job } from '../src/workers/job-store.ts'
import { autoUpdateWords, createWorkerAutoUpdater, FAIL_RETRY_MS, readAutoUpdateState, setWorkerAutoUpdate, TURN_IDLE_MS, TURN_OVERDUE_MS, workerAutoUpdateOn } from '../src/workers/worker-auto-update.ts'
import { WORKER_BUSY, type WorkerCommandService } from '../src/workers/worker-commands.ts'
import { OLDEST_WORKER_VERSION, workerUnfit } from '../src/workers/worker-fit.ts'
import { BRIEFLY_AWAY_MS } from '../src/workers/worker-list.ts'
import { consumeInvite, createInvite, setWorkerSlots } from '../src/workers/worker-tokens.ts'
import { workerUpdate } from '../src/workers/worker-updating.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import { loadGlobalConfig } from '../src/lib/core/global-config.ts'

const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as const
const OLD = '2026.12.200', NEW = '2026.12.201', NEWER = '2026.12.202'

type Fake = { version: string; connected: boolean; seen?: number; selfCheck?: { status: 'running' | 'passed' | 'failed'; version: string } }
type Command = { id: string; worker: string; status: string; error?: string; result?: unknown }

async function rig(names: string[]) {
  const home = await mkdtemp(join(tmpdir(), 'syai-turns-'))
  const aDir = authDir(home)
  for (const name of names) {
    const inv = await createInvite(aDir, name)
    if (!inv.ok) throw new Error(inv.error)
    const en = await consumeInvite(aDir, inv.token, { nodeId: name, publicKey: newWorkerKeys().publicKey })
    if (!en.ok) throw new Error(en.error)
    await setWorkerSlots(aDir, name, 2)
  }
  const clock = { t: Date.now() }
  const now = () => clock.t
  const primary = { version: NEW }
  const fakes: Record<string, Fake> = Object.fromEntries(names.map(n => [n, { version: OLD, connected: true }]))
  /** ms the jobs on a worker may still run; none = idle. */
  const left: Record<string, number> = {}
  let commands: Command[] = []
  const asked: string[] = []
  const withdrawn: string[] = []
  const service = {
    cachedInfo: async (name: string) => {
      const f = fakes[name]!
      return { info: { version: f.version, harnesses: { claude: true }, os: { platform: 'linux' }, ...(f.selfCheck ? { selfCheck: f.selfCheck } : {}) }, lastSeen: f.seen ?? clock.t, connected: f.connected }
    },
    touchWorker: () => {},
    enqueue: async (c: { worker: string }) => { const command = { id: `c${commands.length}-${c.worker}`, worker: c.worker, status: 'queued' }; commands.push(command); asked.push(c.worker); return { ok: true, command } },
    get: async (id: string) => commands.find(c => c.id === id) ?? null,
    cancel: async (id: string) => { const c = commands.find(x => x.id === id && x.status === 'queued'); if (c) { c.status = 'failed'; withdrawn.push(c.worker) } return !!c },
  } as unknown as WorkerCommandService
  const jobs = createJobService({ home, authDirPath: aDir, botDir: async () => null, localEnabled: async () => true, now, log: () => {} })
  const opts = { seeyouraiHome: home, jobs, now, identify: async () => null, fromJob: async () => false, localBrowser: async () => false, localGpu: async () => false, localPlatform: () => 'darwin', localVersion: () => primary.version, log: () => {}, localJobs: { status: async () => ({ enabled: false, running: [], room: 0 }) }, workerCommands: service } as unknown as JobRouteOpts
  jobs.bindUpdates(w => workerUpdate(opts, w))
  /** A new one is what a restarted primary has. */
  const updater = () => createWorkerAutoUpdater({
    home, authDirPath: aDir, service, now, log: () => {}, version: () => primary.version, source: () => 'official',
    enabled: () => workerAutoUpdateOn(loadGlobalConfig(home)), busy: async w => !!left[w], left: async w => left[w] ?? 0,
  })
  let current = updater()
  const state = () => readAutoUpdateState(home)
  const tick = () => current.tick()
  /** Who has the turn. */
  const turn = async () => Object.entries(await state()).filter(([, r]) => r.turn).map(([n]) => n)
  const words = async (w: string) => autoUpdateWords((await state())[w])
  const restart = () => { commands = []; current = updater() }
  const answer = (worker: string, a: Partial<Command>) => Object.assign(commands.findLast(c => c.worker === worker)!, a)
  /** The worker reports the release it was asked for, its self-check done. */
  const updated = (worker: string, version = primary.version) => {
    answer(worker, { status: 'done', result: { newVersion: version } })
    fakes[worker] = { version, connected: true, selfCheck: { status: 'passed', version } }
  }
  const start = async (body: object = {}): Promise<Job & { updating?: string }> => {
    const req = new Request('http://127.0.0.1:4300/api/jobs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'x', ...body }) })
    const r = (await jobRoutes(req, new URL(req.url), owner as never, opts))!
    const b = (await r.json()) as { job: Job & { updating?: string } }
    if (r.status !== 201) throw new Error(JSON.stringify(b))
    return b.job
  }
  const take = async (worker: string) => (await jobs.claimNext(worker, 0, 2, {}))?.job.id ?? null
  return { home, clock, primary, fakes, left, asked, withdrawn, tick, turn, words, state, restart, answer, updated, start, take, opts }
}

describe('one worker at a time', () => {
  test('the other keeps taking jobs, also ones that name it; the one on its turn takes none', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    await t.tick()
    expect([await t.turn(), t.asked]).toEqual([['demo-a'], ['demo-a']])
    expect(await t.words('demo-b')).toBe(`will update to v${NEW}: its turn comes after demo-a`)

    const waiting = await t.start({ on: 'demo-a' })
    expect(waiting.updating).toContain(`waiting for demo-a, which is being updated (v${OLD} to v${NEW})`)
    expect(await t.take('demo-a')).toBeNull()
    const named = await t.start({ on: 'demo-b' })
    expect(named.updating).toBeUndefined()
    expect(await t.take('demo-b')).toBe(named.id)
    expect((await t.start()).worker).toBe('demo-b')
  })

  test('the next turn starts only after the new release passed its self-check', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    await t.tick()
    t.answer('demo-a', { status: 'done', result: { newVersion: NEW } })
    // It reports the new release, first with the check of the old one, then with the check running.
    for (const selfCheck of [{ status: 'passed', version: OLD }, { status: 'running', version: NEW }] as const) {
      t.fakes['demo-a'] = { version: NEW, connected: true, selfCheck }
      await t.tick()
      expect([await t.turn(), t.asked]).toEqual([['demo-a'], ['demo-a']])
    }
    t.fakes['demo-a']!.selfCheck = { status: 'passed', version: NEW }
    await t.tick()
    expect([await t.turn(), t.asked]).toEqual([['demo-b'], ['demo-a', 'demo-b']])
    expect(await t.words('demo-a')).toBe(`updated to v${NEW} (from v${OLD})`)
  })

  test('the turn goes to an idle worker, then to the one with the least left to do', async () => {
    const t = await rig(['demo-a', 'demo-b', 'demo-c'])
    t.left['demo-a'] = 3_000_000
    t.left['demo-b'] = 600_000
    await t.tick()
    expect([await t.turn(), t.asked]).toEqual([['demo-c'], ['demo-c']])
    expect(await t.words('demo-a')).toBe(`will update to v${NEW}: its turn comes after demo-c`)
    t.updated('demo-c')
    await t.tick()
    // Still busy: it keeps the turn, takes no new job, and is not asked yet.
    expect([await t.turn(), t.asked]).toEqual([['demo-b'], ['demo-c']])
    expect(await t.words('demo-b')).toBe(`will update to v${NEW}: waiting for its job to finish`)
    delete t.left['demo-b']
    t.clock.t += 3 * 60_000
    await t.tick()
    expect(t.asked).toEqual(['demo-c', 'demo-b'])
    // It said it was busy after all: the turn stays.
    t.answer('demo-b', { status: 'failed', error: WORKER_BUSY })
    await t.tick()
    expect(await t.turn()).toEqual(['demo-b'])
  })

  test('a worker more than a day behind goes next, before an idle one', async () => {
    const t = await rig(['demo-a', 'demo-b', 'demo-c'])
    t.left['demo-c'] = 900_000
    await t.tick()
    expect(await t.turn()).toEqual(['demo-a'])
    t.clock.t += TURN_OVERDUE_MS
    // demo-b stays connected all along; demo-c, behind as long, is busy.
    t.updated('demo-a')
    await t.tick()
    expect(await t.turn()).toEqual(['demo-b'])
    t.updated('demo-b')
    t.primary.version = NEWER
    await t.tick()
    // demo-a is idle and behind again, but only now: demo-c has been behind for a day.
    expect(await t.turn()).toEqual(['demo-c'])
  })
})

describe('a turn that cannot finish passes on', () => {
  test('the worker disappears', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    await t.tick()
    t.fakes['demo-a'] = { version: OLD, connected: false, seen: t.clock.t }
    t.clock.t += BRIEFLY_AWAY_MS - 1
    await t.tick()
    expect(await t.turn()).toEqual(['demo-a'])
    t.clock.t += 1
    await t.tick()
    expect([await t.turn(), t.asked, t.withdrawn]).toEqual([['demo-b'], ['demo-a', 'demo-b'], ['demo-a']])
    // Back: it takes jobs on its older version, and has its turn after demo-b.
    t.fakes['demo-a'] = { version: OLD, connected: true }
    const j = await t.start({ on: 'demo-a' })
    expect(await t.take('demo-a')).toBe(j.id)
    t.updated('demo-b')
    await t.tick()
    expect(await t.turn()).toEqual(['demo-a'])
  })

  test('a failed update: it takes jobs again, the other goes, and it is tried again later', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    await t.tick()
    t.answer('demo-a', { status: 'failed', error: 'command_failed' })
    await t.tick()
    expect([await t.turn(), t.asked]).toEqual([['demo-b'], ['demo-a', 'demo-b']])
    expect(await t.words('demo-a')).toContain(`update to v${NEW} failed`)
    const j = await t.start({ on: 'demo-a' })
    expect([j.updating, await t.take('demo-a')]).toEqual([undefined, j.id])
    t.updated('demo-b')
    await t.tick()
    expect(await t.turn()).toEqual([])
    t.clock.t += FAIL_RETRY_MS
    await t.tick()
    expect([await t.turn(), t.asked]).toEqual([['demo-a'], ['demo-a', 'demo-b', 'demo-a']])
  })

  test('a single worker whose update failed takes jobs again', async () => {
    const t = await rig(['demo-a'])
    // Before the updater has looked at all, its turn is a fact.
    const first = await t.start()
    expect([first.updating !== undefined, await t.take('demo-a')]).toEqual([true, null])
    await t.tick()
    t.answer('demo-a', { status: 'failed', error: 'command_failed' })
    await t.tick()
    expect(await t.take('demo-a')).toBe(first.id)
  })

  for (const error of ['worker_not_connected', WORKER_BUSY]) test(`an idle worker that only ever answers ${error}: 30 minutes, then the other goes; three tries, then it is given up`, async () => {
    const t = await rig(['demo-a', 'demo-b'])
    await t.tick()
    const until = async (ms: number) => { for (let left = ms; left > 0; left -= 5 * 60_000) { t.answer('demo-a', { status: 'failed', error }); t.clock.t += 5 * 60_000; await t.tick() } }
    await until(TURN_IDLE_MS - 5 * 60_000)
    expect(await t.turn()).toEqual(['demo-a'])
    await until(5 * 60_000)
    expect(await t.turn()).toEqual(['demo-b'])
    expect(await t.words('demo-a')).toContain('did not finish the update in 30 minutes')
    const j = await t.start({ on: 'demo-a' })
    expect(await t.take('demo-a')).toBe(j.id)
    t.updated('demo-b')
    await until(6 * 3_600_000)
    expect([await t.turn(), (await t.state())['demo-a']!.attempts]).toEqual([[], 3])
  })

  test('a command never taken is withdrawn when the turn passes on', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    await t.tick()
    t.clock.t += TURN_IDLE_MS
    await t.tick()
    expect([await t.turn(), t.withdrawn]).toEqual([['demo-b'], ['demo-a']])
  })

  test('an update that is running is not cut off: the turn stays until its command ends', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    await t.tick()
    t.answer('demo-a', { status: 'running' })
    t.clock.t += TURN_IDLE_MS + 60_000
    await t.tick()
    expect([await t.turn(), t.asked]).toEqual([['demo-a'], ['demo-a']])
    t.answer('demo-a', { status: 'failed', error: 'command_timed_out' })
    await t.tick()
    expect(await t.turn()).toEqual(['demo-b'])
  })

  test('the 30 minutes start when its last job ends, and a long job is not cut short', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    t.left['demo-a'] = 600_000
    t.left['demo-b'] = 9_000_000
    await t.tick()
    t.clock.t += 2 * TURN_IDLE_MS
    await t.tick()
    expect(await t.turn()).toEqual(['demo-a'])
    delete t.left['demo-a']
    await t.tick()
    t.clock.t += TURN_IDLE_MS - 1
    await t.tick()
    expect(await t.turn()).toEqual(['demo-a'])
    t.clock.t += 1
    await t.tick()
    expect(await t.turn()).toEqual(['demo-b'])
  })

  test('it said it updated but never reports the new release', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    await t.tick()
    t.answer('demo-a', { status: 'done', result: { newVersion: NEW } })
    await t.tick()
    expect(await t.turn()).toEqual(['demo-a'])
    t.clock.t += BRIEFLY_AWAY_MS
    await t.tick()
    expect(await t.turn()).toEqual(['demo-b'])
  })

  test('it reached an older release than asked: a failed try', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    await t.tick()
    t.answer('demo-a', { status: 'done', result: { newVersion: OLD } })
    await t.tick()
    expect(await t.turn()).toEqual(['demo-b'])
  })

  test('the one that could not finish goes after one that has not tried, also when it is idle', async () => {
    const t = await rig(['demo-a', 'demo-b', 'demo-c'])
    t.left['demo-b'] = 600_000
    t.left['demo-c'] = 900_000
    await t.tick()
    t.answer('demo-a', { status: 'failed', error: 'worker_paused' })
    await t.tick()
    expect(await t.turn()).toEqual(['demo-b'])
    t.clock.t += 10 * 60_000
    t.fakes['demo-b'] = { version: NEW, connected: true }
    await t.tick()
    expect(await t.turn()).toEqual(['demo-c'])
  })

  test('a paused worker', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    await t.tick()
    t.answer('demo-a', { status: 'failed', error: 'worker_paused' })
    await t.tick()
    expect(await t.turn()).toEqual(['demo-b'])
    expect(await t.words('demo-a')).toBe(`will update to v${NEW}: it is paused`)
  })

  test('a failed self-check on the new release', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    await t.tick()
    t.updated('demo-a')
    t.fakes['demo-a']!.selfCheck = { status: 'failed', version: NEW }
    await t.tick()
    expect(await t.turn()).toEqual(['demo-b'])
  })

  test('auto-update turned off: nobody has a turn, every worker takes jobs', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    await t.tick()
    await setWorkerAutoUpdate(t.home, false)
    await t.tick()
    expect(await t.turn()).toEqual([])
    const j = await t.start({ on: 'demo-a' })
    expect(await t.take('demo-a')).toBe(j.id)
  })
})

describe('the primary restarts in the middle of a turn', () => {
  test('the same worker keeps it and is asked again; never two', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    t.left['demo-b'] = 0
    await t.tick()
    t.restart()
    t.left['demo-a'] = 600_000
    await t.tick()
    expect([await t.turn(), t.asked]).toEqual([['demo-a'], ['demo-a']])
    delete t.left['demo-a']
    t.clock.t += 3 * 60_000
    await t.tick()
    expect([await t.turn(), t.asked]).toEqual([['demo-a'], ['demo-a', 'demo-a']])
  })

  test('back onto an older release: a worker already on it gives the turn up', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    t.fakes['demo-b']!.version = '2026.12.199'
    t.left['demo-a'] = 600_000
    t.left['demo-b'] = 900_000
    await t.tick()
    expect(await t.turn()).toEqual(['demo-a'])
    t.primary.version = OLD
    t.restart()
    delete t.left['demo-b']
    await t.tick()
    expect([await t.turn(), t.asked]).toEqual([['demo-b'], ['demo-b']])
  })

  test('onto a newer release: the turn stays, and ends when the newer one is reached', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    t.left['demo-a'] = 600_000
    t.left['demo-b'] = 900_000
    await t.tick()
    t.primary.version = NEWER
    t.restart()
    delete t.left['demo-b']
    await t.tick()
    expect([await t.turn(), t.asked]).toEqual([['demo-a'], []])
    expect((await t.state())['demo-a']).toMatchObject({ target: NEWER, turn: true })
  })
})

describe('the oldest version that may still take jobs', () => {
  const [a, b, c] = OLDEST_WORKER_VERSION.split('.').map(Number)
  const below = `${a}.${b}.${c! - 1}`

  test('unfit below it only when also behind', () => {
    expect(workerUnfit({ version: below }, NEW)).toContain('is behind this computer')
    expect(workerUnfit({ version: OLDEST_WORKER_VERSION }, NEW)).toBeNull()
    expect(workerUnfit({ version: below }, below)).toBeNull()
  })

  test('workers below it are all updated at once, and need no turn', async () => {
    const t = await rig(['demo-a', 'demo-b', 'demo-c'])
    t.fakes['demo-a']!.version = below
    t.fakes['demo-b']!.version = below
    await t.tick()
    expect([t.asked.sort(), await t.turn()]).toEqual([['demo-a', 'demo-b', 'demo-c'], ['demo-c']])
    const j = await t.start({ on: 'demo-a' })
    expect([j.updating !== undefined, await t.take('demo-a')]).toEqual([true, null])
  })
})
