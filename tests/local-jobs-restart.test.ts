// A dashboard that stops while jobs run on its computer (src/workers/job-restart.ts, local-jobs-service.ts): a clean stop, a kill,
// and what the next start makes of both. A "dashboard" here is a job service and a runner on one home; a killed one is simply
// left behind, its job never reporting again. Fake clock, fake programs, fake lock; no real dashboard, claude or sleeps.
import { afterAll, describe, expect, test } from 'bun:test'
import { chmod, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { authDir } from '../src/access/auth-store.ts'
import { apiKeysAt } from '../src/api-keys/index.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { createLocalJobRunner, defaultGroupMembers, type LocalJobRunnerOpts } from '../src/workers/local-jobs-service.ts'
import { LOCAL_WORKER, loadLocalJobs, saveLocalJobs } from '../src/workers/local-jobs.ts'
import { BEFORE_DIR_NAME, goOnRefusal, interruptedBrief, queueAgain, RESTARTED } from '../src/workers/job-restart.ts'
import { isFinal, newJob, sweep, waitingMovable, type Job } from '../src/workers/job-store.ts'
import { runDir } from '../src/workers/worker-kit.ts'
import { putBackBefore, takeBefore } from '../src/workers/workspace.ts'
import type { RunDeps, WorkerJobPayload } from '../src/workers/worker-types.ts'

const temps: string[] = []
// Its real path: the usual temp folder of a Mac is behind a link, and the runner names real folders.
const temp = async (tag: string) => { const d = await realpath(await mkdtemp(join(tmpdir(), `syai-restart-${tag}-`))); temps.push(d); return d }
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const GB = 1024 ** 3
const ROOMY = { totalMemBytes: 64 * GB, availableMemBytes: 56 * GB, cores: 16, load1: 1 }
const yieldTurn = () => new Promise<void>(r => setImmediate(r))
async function until(cond: () => Promise<boolean> | boolean, what: string) {
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) { if (await cond()) return; await yieldTurn() }
  throw new Error(`gave up waiting for ${what}`)
}
const REPO = 'https://github.com/example-org/demo-app'

/** One computer: its home, clock and mail, and the dashboards that run on it one after another. */
async function computer() {
  const home = await temp('home')
  await saveLocalJobs(home, { enabled: true })
  let now = 1_800_000_000_000
  const mails: { agent: string; subject: string; body: string }[] = []
  let holder: object | null = null
  /** Stops the dashboard that runs now in the middle of its loop, for good. */
  let freeze: () => Promise<void> = async () => {}
  const dashboard = (runJob: LocalJobRunnerOpts['runJob'], more: Partial<LocalJobRunnerOpts> = {}) => {
    const me = {}
    const logs: string[] = []
    const killed: number[] = []
    let retry: (() => void) | null = null
    let tell: (() => void) | null = null
    let dead = false
    const frozen = Promise.withResolvers<void>()
    const halt = new Promise<void>(() => {})
    const freezeMe = async () => { dead = true; await frozen.promise }
    const ref: { runner?: ReturnType<typeof createLocalJobRunner> } = {}
    const jobs = createJobService({
      home, authDirPath: authDir(home), now: () => now, log: l => { logs.push(l) }, loopMs: 15_000, botDir: async () => null,
      // As the dashboard wires them (commands/daemon.ts, web-routes.ts localJobs).
      localEnabled: async () => (await loadLocalJobs(home)).enabled && (ref.runner?.active() ?? false),
      localPending: id => ref.runner?.pending(id) ?? true,
      mail: { send: async m => { mails.push(m) }, replies: async () => [] },
    })
    const runner = ref.runner = createLocalJobRunner({
      home, jobs, waitS: 0, pause: () => { freeze = freezeMe; if (!dead) return yieldTurn(); frozen.resolve(); return halt }, botDirs: async () => [], machine: async () => ROOMY, now: () => now, log: l => { logs.push(l) },
      groupMembers: async pgid => [{ pid: pgid, cwd: join(home, 'local-jobs', 'run-0') }], killGroup: g => { killed.push(g) },
      // Whoever takes the lock is the one a kill stops, also before its loop first stands still.
      lock: () => { if (holder && holder !== me) return null; holder = me; freeze = freezeMe; return () => { if (holder === me) holder = null } },
      lockRetry: fn => { retry = fn; return () => { retry = null } },
      tellRetry: fn => { tell = fn; return () => { tell = null } },
      ...(runJob ? { runJob } : {}), ...more,
    })
    return { jobs, runner, logs, killed, freeze: freezeMe, retry: () => retry?.(), retries: () => retry !== null, /** The timer fires, once. */ tellAgain: () => { const t = tell; tell = null; t?.() }, tells: () => tell !== null }
  }
  return { home, mails, dashboard, advance: (ms: number) => { now += ms }, now: () => now, /** The dashboard's process is gone: the system drops its lock. */ kill: async () => { await freeze(); holder = null }, /** The same for one whose loop stands still already. */ gone: () => { holder = null } }
}

/** A program that writes some work and then runs until it is stopped; a killed dashboard's never is. */
function working(o: { heedsStop?: boolean } = {}) {
  const started = Promise.withResolvers<string>()
  const runJob = async (job: WorkerJobPayload, link: Parameters<NonNullable<LocalJobRunnerOpts['runJob']>>[1], d: RunDeps): Promise<'ok'> => {
    const dir = join(d.jobsRoot!, job.id)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'work.txt'), 'not committed')
    await link.report({ seq: 1, events: [{ type: 'progress', text: 'working' }] })
    d.onState?.({ job: job.id, state: 'started', pid: 5151 })
    started.resolve(job.id)
    await new Promise<void>(r => { if (o.heedsStop) d.signal!.addEventListener('abort', () => r(), { once: true }) })
    if (!d.leave?.()) await link.finish({ status: 'failed', result: 'the worker stopped', exitCode: null })
    return 'ok'
  }
  return { runJob, started: started.promise }
}
/** A program that says what it was given, and finishes. */
function second() {
  const seen: { prompt: string; before?: string }[] = []
  const runJob = async (job: WorkerJobPayload, link: Parameters<NonNullable<LocalJobRunnerOpts['runJob']>>[1], d: RunDeps): Promise<'ok'> => {
    seen.push({ prompt: job.prompt, ...(d.before ? { before: d.before } : {}) })
    await link.report({ seq: 1, events: [] })
    await link.finish({ status: 'done', result: 'Done', exitCode: 0 })
    return 'ok'
  }
  return { runJob, seen }
}
const make = async (d: { jobs: ReturnType<typeof createJobService> }, more: object = {}) => {
  const made = await d.jobs.create({ worker: LOCAL_WORKER, prompt: 'Fix the login page', askedBy: 'helperbot', ...more })
  if (!made.ok) throw new Error(made.error)
  return made.job.id
}
const keptFile = (home: string, id: string) => readFile(join(home, 'local-jobs', 'run-0', '.kept', id, 'work.txt'), 'utf8')

/** A dashboard killed while its job worked. */
async function interrupted(pc: Awaited<ReturnType<typeof computer>>, more: object = {}) {
  const w = working()
  const one = pc.dashboard(w.runJob)
  await one.runner.startIfReady()
  const id = await make(one, more)
  await w.started
  await pc.kill()
  return { id }
}

describe('a job that ran when the dashboard stopped', () => {
  for (const how of ['a kill', 'a clean stop'] as const) {
    test(`${how}: its work is kept, it is never called revoked, and it goes on once from what it had`, async () => {
      const pc = await computer()
      const w = working({ heedsStop: how === 'a clean stop' })
      const first = pc.dashboard(w.runJob)
      await first.runner.startIfReady()
      const id = await make(first, { repo: REPO })
      await w.started
      if (how === 'a kill') await pc.kill()
      else {
        await first.runner.stop()
        // The old dashboard may still sweep while it stops.
        await first.jobs.sweepAll()
      }
      expect((await first.jobs.get(id))!.status).toBe('running')

      const s = second()
      const next = pc.dashboard(s.runJob)
      pc.advance(10 * 60_000)
      // It answers pages and sweeps before its runner has started.
      await next.jobs.sweepAll()
      expect(await next.jobs.list()).toMatchObject([{ id, status: 'running' }])
      await next.runner.startIfReady()
      await until(async () => (await next.jobs.get(id))!.status === 'done', 'the job to go on')
      expect(next.killed).toEqual([5151]) // the recorded group, in case anything of it is left
      expect(s.seen).toEqual([{ prompt: expect.stringContaining('YOU WERE INTERRUPTED'), before: join(pc.home, 'local-jobs', 'run-0') }])
      expect(s.seen[0]!.prompt).toEndWith('Fix the login page')
      expect(s.seen[0]!.prompt).toContain(`${BEFORE_DIR_NAME}/checkout`)
      expect(await keptFile(pc.home, id)).toBe('not committed')
      const job = (await next.jobs.get(id))!
      expect(job).toMatchObject({ prompt: 'Fix the login page', interrupted: { at: pc.now() } })
      expect((await next.jobs.events(id, 0))!.events.map(e => 'text' in e ? e.text : '').join('\n')).toContain(`Interrupted: ${RESTARTED}. It is queued again, once`)
      await next.runner.stop()
    })
  }

  test('interrupted again: it ends with the true reason, its work kept, and its agent is told where', async () => {
    const pc = await computer()
    const [a, b] = [working(), working()]
    const one = pc.dashboard(a.runJob)
    await one.runner.startIfReady()
    const id = await make(one, { repo: REPO })
    await a.started
    await pc.kill()
    const two = pc.dashboard(b.runJob)
    await two.runner.startIfReady()
    await b.started
    await pc.kill()
    const s = second()
    const three = pc.dashboard(s.runJob)
    await three.runner.startIfReady()
    const job = (await three.jobs.get(id))!
    expect(job).toMatchObject({ status: 'failed', reason: RESTARTED })
    const at = join(pc.home, 'local-jobs', 'run-0', '.kept', id)
    expect(job.result).toContain('it was interrupted once before')
    for (const text of [job.result!, job.commitsLost!, pc.mails.at(-1)!.body]) expect(text).toContain(`${at} for 3 days`)
    expect(pc.mails.map(m => [m.agent, m.subject])).toEqual([['helperbot', `Job ${id} ended failed`]])
    expect(await keptFile(pc.home, id)).toBe('not committed')
    expect(s.seen).toEqual([])
    await three.runner.stop()
  })

  test('jobs here turned off meanwhile: it ends with the true reason, and its work is kept', async () => {
    const pc = await computer()
    const w = working()
    const one = pc.dashboard(w.runJob)
    await one.runner.startIfReady()
    const id = await make(one)
    await w.started
    await pc.kill()
    // Off without the owner's switch (a file an older release saved).
    await writeFile(join(pc.home, 'local-jobs.json'), JSON.stringify({ enabled: false }))
    const two = pc.dashboard(second().runJob)
    await two.runner.startIfReady()
    expect(await two.jobs.get(id)).toMatchObject({ status: 'failed', reason: RESTARTED, result: expect.stringContaining('jobs on this computer are off') })
    expect(await keptFile(pc.home, id)).toBe('not committed')
  })

  test('the owner switched this computer off meanwhile: it is queued again and waits, and its work is kept', async () => {
    const pc = await computer()
    const w = working()
    const one = pc.dashboard(w.runJob)
    await one.runner.startIfReady()
    const id = await make(one)
    await w.started
    await pc.kill()
    await saveLocalJobs(pc.home, { enabled: false })
    const two = pc.dashboard(second().runJob)
    await two.runner.startIfReady()
    expect(await two.jobs.get(id)).toMatchObject({ status: 'queued', heldOff: true })
    expect(await keptFile(pc.home, id)).toBe('not committed')
  })

  test('it had called done: it ends done with its summary, and says where the unsent commits are', async () => {
    const pc = await computer()
    const w = working()
    const jobKey = Promise.withResolvers<string>()
    const one = pc.dashboard(async (job, link, d) => { jobKey.resolve(job.jobKey); return w.runJob(job, link, d) })
    await one.runner.startIfReady()
    const id = await make(one, { repo: REPO })
    await w.started
    expect(await one.jobs.tool(id, LOCAL_WORKER, await jobKey.promise, { tool: 'done', summary: 'All fixed.' })).toMatchObject({ ok: true })
    await pc.kill()
    const s = second()
    const two = pc.dashboard(s.runJob)
    await two.runner.startIfReady()
    expect(await two.jobs.get(id)).toMatchObject({ status: 'done', result: expect.stringContaining('All fixed.'), commitsLost: expect.stringContaining(`.kept/${id} for 3 days`) })
    expect(s.seen).toEqual([])
    await two.runner.stop()
  })

  for (const slot of ['the same slot', 'another slot'] as const) {
    test(`interrupted again before the second run was given the earlier folder (${slot}): that folder is the one kept and named`, async () => {
      const pc = await computer()
      const { id } = await interrupted(pc, { repo: REPO })
      const inSetup = Promise.withResolvers<void>()
      const two = pc.dashboard(async (job, _link, d) => {
        await mkdir(join(d.jobsRoot!, job.id), { recursive: true })
        await writeFile(join(d.jobsRoot!, job.id, 'README.md'), 'a fresh checkout')
        inSetup.resolve()
        return new Promise(() => {})
      })
      await two.runner.startIfReady()
      await inSetup.promise
      await pc.kill()
      const run = (n: number) => join(pc.home, 'local-jobs', `run-${n}`)
      if (slot === 'another slot') { await mkdir(run(1), { recursive: true }); await rename(join(run(0), id), join(run(1), id)) }
      const three = pc.dashboard(second().runJob)
      await three.runner.startIfReady()
      expect(await keptFile(pc.home, id)).toBe('not committed')
      expect(await readdir(join(run(0), '.kept', id))).toEqual(['work.txt'])
      for (const n of [0, 1]) expect(await readdir(run(n)).catch(() => [])).not.toContain(id)
      expect(await three.jobs.get(id)).toMatchObject({ status: 'failed', reason: RESTARTED, result: expect.stringContaining(`${join(run(0), '.kept', id)} for 3 days`) })
      await three.runner.stop()
    })
  }

  for (const repo of [undefined, REPO]) {
    test(`a folder that cannot be kept ${repo ? '(a repo job) ' : ''}stays, start after start, and the job ends saying where it is and why`, async () => {
      const pc = await computer()
      const { id } = await interrupted(pc, repo ? { repo } : {})
      await writeFile(join(pc.home, 'local-jobs', 'run-0', '.kept'), 'a file where the folder goes')
      const dir = join(pc.home, 'local-jobs', 'run-0', id)
      const s = second()
      for (let start = 0; start < 3; start++) {
        const d = pc.dashboard(s.runJob)
        await d.runner.startIfReady()
        pc.advance(10 * 60_000)
        await d.jobs.sweepAll()
        const job = (await d.jobs.get(id))!
        expect(job).toMatchObject({ status: 'failed', reason: RESTARTED, leftAt: dir })
        for (const text of [job.result!, pc.mails[0]!.body, ...(repo ? [job.commitsLost!] : [])]) {
          expect(text).toContain(`at ${dir}, and stays there until you remove it`)
          expect(text).toContain('could not be moved aside')
        }
        expect(await readFile(join(dir, 'work.txt'), 'utf8')).toBe('not committed')
        await d.runner.stop()
        pc.gone()
      }
      expect(pc.mails).toHaveLength(1)
      expect(s.seen).toEqual([])
    })
  }

  test('its record cannot be written: it is not called disconnected, and the next start goes on with it', async () => {
    const pc = await computer()
    const { id } = await interrupted(pc)
    const s = second()
    const two = pc.dashboard(s.runJob)
    two.jobs.restarted = async () => { throw new Error('ENOSPC: no space left on device') }
    await two.runner.startIfReady()
    for (let i = 0; i < 60; i++) { pc.advance(15_000); await two.jobs.sweepAll() }
    expect((await two.jobs.get(id))!.status).toBe('running')
    await two.runner.stop()
    pc.gone()
    const three = pc.dashboard(s.runJob)
    await three.runner.startIfReady()
    await until(async () => (await three.jobs.get(id))!.status === 'done', 'the job to go on')
    expect(s.seen).toHaveLength(1)
    expect(await keptFile(pc.home, id)).toBe('not committed')
    await three.runner.stop()
  })

  for (const [how, more, end] of [['goes on', {}, 'done'], ['ends with its reason and folder', { allowHosts: ['api.example.com'] }, 'failed']] as const) {
    test(`its record cannot be written for a while: other jobs run meanwhile, the status says why it waits, and then it ${how}`, async () => {
      const pc = await computer()
      const { id } = await interrupted(pc, more)
      const s = second()
      const two = pc.dashboard(s.runJob)
      const real = two.jobs.restarted
      two.jobs.restarted = async () => { throw new Error('ENOSPC: no space left on device') }
      await two.runner.startIfReady()
      const other = await make(two, { prompt: 'Another job' })
      await until(async () => (await two.jobs.get(other))!.status === 'done', 'the other job to run')
      const waits = async () => (await two.runner.status()).waiting ?? ''
      expect(await waits()).toContain(`job ${id} was interrupted`)
      expect(await waits()).toContain('ENOSPC')
      two.tellAgain() // still no space
      await until(two.tells, 'it to be tried again later')
      expect((await two.jobs.get(id))!.status).toBe('running')
      two.jobs.restarted = real
      two.tellAgain()
      await until(async () => (await two.jobs.get(id))!.status === end && !(await waits()), 'the interrupted job to end')
      const job = (await two.jobs.get(id))!
      if (end === 'failed') {
        expect(job.reason).toBe(RESTARTED)
        expect(job.result).toContain(join(pc.home, 'local-jobs', 'run-0', '.kept', id))
      }
      expect(s.seen).toHaveLength(end === 'done' ? 2 : 1)
      expect(await keptFile(pc.home, id)).toBe('not committed')
      expect(two.tells()).toBe(false)
      await two.runner.stop()
    })
  }

  const denied = Object.assign(new Error('kill EPERM'), { code: 'EPERM' })
  const unknown: [string, (home: string) => Partial<LocalJobRunnerOpts>][] = [
    ['ps or lsof fails', () => ({ groupMembers: async () => { throw new Error('spawn ps ENOENT') } })],
    ['the folder of one of its processes is not known', () => ({ groupMembers: async pgid => [{ pid: pgid, cwd: null }] })],
    ['it cannot be ended', home => ({ groupMembers: async pgid => [{ pid: pgid, cwd: join(home, 'local-jobs', 'run-0') }], killGroup: () => { throw denied } })],
  ]
  for (const [what, more] of unknown) {
    test(`${what}: the job is not started beside its earlier program; its work is kept, and the next start looks again`, async () => {
      const pc = await computer()
      const { id } = await interrupted(pc)
      const s = second()
      const two = pc.dashboard(s.runJob, more(pc.home))
      await two.runner.startIfReady()
      const job = (await two.jobs.get(id))!
      expect(job).toMatchObject({ status: 'failed', reason: RESTARTED })
      for (const words of ['could not be told whether what it had started still runs', `.kept/${id} for 3 days`]) expect(job.result!).toContain(words)
      expect(await keptFile(pc.home, id)).toBe('not committed')
      await two.runner.stop()
      pc.gone()
      const three = pc.dashboard(s.runJob)
      await three.runner.startIfReady()
      expect(three.killed).toEqual([5151])
      expect(await readdir(join(pc.home, 'local-jobs', 'pids'))).toEqual([])
      expect(s.seen).toEqual([])
      await three.runner.stop()
    })
  }

  test('the lookup of a group throws when ps cannot run, and never says "nobody"', async () => {
    const path = process.env.PATH
    process.env.PATH = await temp('no-programs')
    try { await expect(defaultGroupMembers(5151)).rejects.toThrow() } finally { process.env.PATH = path }
  })
})

describe('a job that was only queued', () => {
  for (const how of ['a kill', 'a clean stop'] as const) {
    test(`${how}: it waits on, and starts as if nothing had happened`, async () => {
      const pc = await computer()
      await saveLocalJobs(pc.home, { maxAtOnce: 1 })
      const w = working({ heedsStop: how === 'a clean stop' })
      let looked = Promise.withResolvers<void>()
      const one = pc.dashboard(w.runJob, { roomWait: s => { looked.resolve(); return new Promise(r => s.addEventListener('abort', () => r(), { once: true })) } })
      await one.runner.startIfReady()
      const ran = await make(one)
      await w.started
      const waits = await make(one, { prompt: 'Write the release notes' })
      await looked.promise
      // Its loop stands still, waiting for room: a kill has nothing to freeze.
      if (how === 'a kill') pc.gone()
      else await one.runner.stop()
      await one.jobs.sweepAll()

      looked = Promise.withResolvers<void>()
      const s = second()
      const two = pc.dashboard(s.runJob, { roomWait: () => yieldTurn() })
      pc.advance(60_000)
      await two.jobs.sweepAll()
      expect((await two.jobs.get(waits))!.status).toBe('queued')
      await two.runner.startIfReady()
      await until(async () => (await two.jobs.get(waits))!.status === 'done' && (await two.jobs.get(ran))!.status === 'done', 'both to end')
      expect((await two.jobs.get(waits))!.interrupted).toBeUndefined()
      expect(s.seen.map(x => x.prompt)).toContain('Write the release notes')
      await two.runner.stop()
    })
  }
})

describe('stopping, and starting twice', () => {
  test('a stop waits a fixed time at most, and what it did not see end is the same as after a kill', async () => {
    const pc = await computer()
    const w = working() // does not end when it is told to
    const time = Promise.withResolvers<void>()
    const one = pc.dashboard(w.runJob, { stopWait: () => time.promise })
    await one.runner.startIfReady()
    const id = await make(one)
    await w.started
    let over = false
    const stopped = one.runner.stop().then(() => { over = true })
    for (let i = 0; i < 20; i++) await yieldTurn()
    expect(over).toBe(false)
    time.resolve()
    await stopped
    expect((await one.jobs.get(id))!.status).toBe('running')
    pc.gone()
    const s = second()
    const two = pc.dashboard(s.runJob)
    await two.runner.startIfReady()
    await until(async () => (await two.jobs.get(id))!.status === 'done', 'the job to go on')
    await two.runner.stop()
  })

  test('a lock that cannot be opened: it says so, asks again, and the job goes on once it can', async () => {
    const pc = await computer()
    const { id } = await interrupted(pc)
    let broken = true
    const s = second()
    const two = pc.dashboard(s.runJob, { lock: () => { if (broken) throw new Error('unable to open database file'); return () => {} } })
    await two.runner.startIfReady()
    for (let i = 0; i < 2; i++) {
      expect((await two.runner.status()).waiting).toContain('unable to open database file')
      expect(two.retries()).toBe(true)
      two.retry()
      await yieldTurn()
    }
    expect(two.logs.filter(l => l.includes('unable to open database file'))).toHaveLength(1)
    expect(await two.jobs.get(id)).toMatchObject({ status: 'running' })
    broken = false
    two.retry()
    await until(async () => (await two.jobs.get(id))!.status === 'done', 'the job to go on')
    expect(two.runner.pending()).toBe(false)
    await two.runner.stop()
  })

  test('with no job running a stop is over at once', async () => {
    const pc = await computer()
    const one = pc.dashboard(second().runJob, { stopWait: () => new Promise(() => {}) })
    await one.runner.startIfReady()
    await one.runner.stop()
    expect(one.runner.active()).toBe(false)
  })

  test('a second dashboard on the same home leaves the first one\'s running job alone, and takes over when it is gone', async () => {
    const pc = await computer()
    const w = working()
    const one = pc.dashboard(w.runJob)
    await one.runner.startIfReady()
    const id = await make(one)
    await w.started
    const s = second()
    const two = pc.dashboard(s.runJob)
    await two.runner.startIfReady()
    pc.advance(10 * 60_000)
    await two.jobs.sweepAll()
    expect(two.runner.active()).toBe(false)
    expect(two.killed).toEqual([])
    expect(await two.jobs.get(id)).toMatchObject({ status: 'running' })
    expect(await readFile(join(pc.home, 'local-jobs', 'run-0', id, 'work.txt'), 'utf8')).toBe('not committed')
    expect((await two.runner.status()).waiting).toBe('waiting for another dashboard of this home to stop')
    expect(two.retries()).toBe(true)
    await one.freeze()
    pc.gone()
    two.retry()
    await until(async () => (await two.jobs.get(id))!.status === 'done', 'the second one to take over')
    await two.runner.stop()
  })
})

describe('what may start again', () => {
  const T = 1_800_000_000_000
  const ran = (more: Partial<Job> = {}): Job => ({ ...newJob({ id: 'j-aaaaaaaaaa', worker: LOCAL_WORKER, prompt: 'Fix it', repo: REPO, askedBy: 'helperbot' }, T), status: 'running', claimedAt: T, startedAt: T, beatAt: T, seq: 7, jobKeyHash: 'x', ...more })
  test('a plain job may; one that may have done what must not happen twice, or that was over, may not', () => {
    expect(goOnRefusal(ran(), T)).toBeNull()
    expect(goOnRefusal(ran({ status: 'claimed', startedAt: undefined }), T)).toBeNull()
    const land = { commit: 'c', title: 't', attempt: 1, file: 'f', pid: 1, at: T }
    const no: [string, Partial<Job>][] = [
      ['interrupted once', { interrupted: { at: T } }], ['asked to stop', { cancelRequested: true }], ['called done', { doneCall: { summary: 's', at: T } }],
      ...(['running', 'landed', 'stopped', 'unknown'] as const).map((state): [string, Partial<Job>] => ['land its change', { land: { ...land, state } }]),
      ['sending its work back', { bundle: { bytes: 1, commits: 1, sha256: 's', branches: [], at: T } }], ['network hosts', { allowHosts: ['api.example.com'] }],
      ['API key', { runner: 'agent-sdk' }], ['taken it over', { pausedMs: 5 }], ['a copy of an agent', { instance: 'i-aaaaaaaa' }], ['queued', { status: 'queued' }],
    ]
    for (const [why, more] of no) expect(goOnRefusal(ran(more), T)).toContain(why)
  })
  test('queued again: nothing of the first claim is left, it is not moved away, it waits from now on, and an open question is closed', () => {
    const later = T + 5 * 3600_000
    const j = queueAgain(ran({ takeable: true, terminal: true, questions: [{ id: 'q1', text: 'Which branch?', askedAt: T }, { id: 'q2', text: 'Which color?', askedAt: T, answer: 'Blue' }] }), later)
    expect(j).toMatchObject({ status: 'queued', seq: 0, interrupted: { at: later } })
    for (const k of ['jobKeyHash', 'claimedAt', 'startedAt', 'beatAt', 'takeable', 'terminal']) expect(k in j).toBe(false)
    expect(j.questions!.every(q => q.answer !== undefined)).toBe(true)
    expect(waitingMovable({ ...j, placed: 'here' }, LOCAL_WORKER)).toContain('earlier work')
    expect(sweep(j, later + 1000, true)).toBe(j)
    expect(interruptedBrief(j, true)).toContain('"Which color?" The answer: "Blue"')
    expect(interruptedBrief(j, false)).toContain('begin from the start')
  })
  test('"worker revoked" is only for a worker', () => {
    expect(sweep(ran(), T, false).reason).toBe('jobs on this computer are off')
    expect(sweep(ran({ worker: 'demo-linux' }), T, false).reason).toBe('worker revoked')
  })
})

describe('the earlier folder in the new one', () => {
  const git = (cwd: string, ...args: string[]) => {
    const r = Bun.spawnSync(['git', '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', ...args], { cwd, env: { PATH: process.env.PATH!, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } })
    if (r.exitCode !== 0) throw new Error(r.stderr.toString())
    return r.stdout.toString().trim()
  }
  test('git does not see it, the commands of the brief bring its commits over, and it goes back to .kept', async () => {
    const home = await temp('before')
    const root = join(home, 'local-jobs', 'run-0'), id = 'j-aaaaaaaaaa'
    const src = join(home, 'src'), kept = join(root, '.kept', id), dir = join(root, id)
    await mkdir(src, { recursive: true })
    git(src, 'init', '-q', '-b', 'main'); await writeFile(join(src, 'a.txt'), 'a'); git(src, 'add', '.'); git(src, 'commit', '-qm', 'one')
    await mkdir(join(root, '.kept'), { recursive: true })
    git(home, 'clone', '-q', src, kept); git(home, 'clone', '-q', src, dir)
    await writeFile(join(kept, 'a.txt'), 'b'); git(kept, 'commit', '-qam', 'two'); await writeFile(join(kept, 'new.txt'), 'n')
    // What the repo (or a job) put at that name is not followed.
    expect(await takeBefore(home, id, [], root, dir)).toBe(true)
    expect(git(dir, 'status', '--porcelain')).toBe('')
    git(dir, 'fetch', `./${BEFORE_DIR_NAME}/checkout`, 'HEAD')
    git(dir, 'merge', '--ff-only', 'FETCH_HEAD')
    expect(await readFile(join(dir, 'a.txt'), 'utf8')).toBe('b')
    expect(await readFile(join(dir, BEFORE_DIR_NAME, 'checkout', 'new.txt'), 'utf8')).toBe('n')
    await putBackBefore(home, id, [], root, dir)
    expect(await readdir(join(root, '.kept'))).toEqual([id])
    expect(await takeBefore(home, 'j-bbbbbbbbbb', [], root, dir)).toBe(false)
  })
  test('a link the job put in its place leads nowhere', async () => {
    const home = await temp('link')
    const root = join(home, 'local-jobs', 'run-0'), id = 'j-aaaaaaaaaa', dir = join(root, id), other = join(home, 'other')
    await mkdir(join(root, '.kept'), { recursive: true }); await mkdir(dir); await mkdir(join(other, 'checkout'), { recursive: true })
    await Bun.$`ln -s ${other} ${join(dir, BEFORE_DIR_NAME)}`.quiet()
    await putBackBefore(home, id, [], root, dir)
    expect(await readdir(join(root, '.kept'))).toEqual([])
    expect(await readdir(other)).toEqual(['checkout'])
  })
})

describe('the real runner', () => {
  test('a stop leaves the folder and the record; the next start hands the folder to the job, and keeps it when the job fails', async () => {
    const pc = await computer()
    const scratch = await temp('scratch')
    const claude = join(scratch, 'fake-claude')
    const init = JSON.stringify({ type: 'system', subtype: 'init', mcp_servers: [{ name: 'job', status: 'connected' }], plugins: [], tools: ['Bash', 'mcp__job__ask'], skills: [], slash_commands: [], agents: [], sandbox_enabled: true, permissionMode: 'dontAsk', apiKeySource: 'none', claude_code_version: '2.1.341' })
    await writeFile(claude, `#!/bin/bash
cat > ${JSON.stringify(scratch)}/prompt
echo '${init}'
if [ -f ${BEFORE_DIR_NAME}/checkout/work.txt ]; then
  cp ${BEFORE_DIR_NAME}/checkout/work.txt ${JSON.stringify(scratch)}/found
  echo '{"type":"result","subtype":"success","is_error":true,"result":"I could not finish."}'
  exit 1
fi
echo mine > work.tmp && mv work.tmp work.txt
sleep 600
`)
    await chmod(claude, 0o755)
    const deps = { claudeBin: claude, userHome: scratch, tmpBase: scratch, env: { PATH: process.env.PATH, HOME: scratch }, beat: () => () => {} }
    const one = pc.dashboard(undefined, { deps })
    await one.runner.startIfReady()
    const id = await make(one)
    const work = join(pc.home, 'local-jobs', 'run-0', id, 'work.txt')
    await until(() => stat(work).then(() => true, () => false), 'the program to work')
    await one.runner.stop()
    expect(['claimed', 'running']).toContain((await one.jobs.get(id))!.status)
    expect(await readFile(work, 'utf8')).toBe('mine\n')
    const two = pc.dashboard(undefined, { deps })
    await two.runner.startIfReady()
    await until(async () => (await two.jobs.get(id))!.status === 'failed', 'the job to go on and fail')
    await two.runner.stop()
    expect(await readFile(join(scratch, 'found'), 'utf8')).toBe('mine\n')
    expect(await readFile(join(scratch, 'prompt'), 'utf8')).toContain('YOU WERE INTERRUPTED')
    expect(await keptFile(pc.home, id)).toBe('mine\n')
  }, 30_000)

  /** A real job interrupted once; its second run then does `then` (bash), in its folder, and ends with `result` and `code`. */
  async function secondRun(then: (pc: Awaited<ReturnType<typeof computer>>) => string, result: object, code: number) {
    const pc = await computer()
    const scratch = await temp('scratch')
    const claude = join(scratch, 'fake-claude')
    const init = JSON.stringify({ type: 'system', subtype: 'init', mcp_servers: [{ name: 'job', status: 'connected' }], plugins: [], tools: ['Bash', 'mcp__job__ask'], skills: [], slash_commands: [], agents: [], sandbox_enabled: true, permissionMode: 'dontAsk', apiKeySource: 'none', claude_code_version: '2.1.341' })
    await writeFile(claude, `#!/bin/bash
cat > /dev/null
echo '${init}'
id=$(basename "$PWD")
${then(pc)}
echo '${JSON.stringify({ type: 'result', subtype: 'success', ...result })}'
exit ${code}
`)
    await chmod(claude, 0o755)
    const { id } = await interrupted(pc)
    const deps = { claudeBin: claude, userHome: scratch, tmpBase: scratch, env: { PATH: process.env.PATH, HOME: scratch }, beat: () => () => {} }
    const two = pc.dashboard(undefined, { deps })
    await two.runner.startIfReady()
    await until(async () => isFinal((await two.jobs.get(id))!.status), 'the second run to end')
    await two.runner.stop()
    pc.gone()
    return { pc, id, job: (await two.jobs.get(id))!, logs: two.logs }
  }

  test('the earlier folder cannot go back to .kept: it is not removed, the job says where it is, and a later start moves it', async () => {
    // Something stands where it goes.
    const { pc, id, job, logs } = await secondRun(pc => `mkdir -p "${pc.home}/local-jobs/run-0/.kept/$id" && echo x > "${pc.home}/local-jobs/run-0/.kept/$id/in-the-way"`, { is_error: true, result: 'I could not finish.' }, 1)
    const at = join(pc.home, 'local-jobs', 'run-0', id, BEFORE_DIR_NAME, 'checkout')
    expect(job.status).toBe('failed')
    expect(job.result).toContain(at)
    expect(logs.join('\n')).toContain(`left its folder in place: the work from before the interruption is still on`)
    expect(await readFile(join(at, 'work.txt'), 'utf8')).toBe('not committed')
    const three = pc.dashboard(second().runJob)
    await three.runner.startIfReady()
    expect(await readFile(join(at, 'work.txt'), 'utf8')).toBe('not committed')
    await three.runner.stop()
    pc.gone()
    await rm(join(pc.home, 'local-jobs', 'run-0', '.kept', id), { recursive: true })
    const four = pc.dashboard(second().runJob)
    await four.runner.startIfReady()
    expect(await keptFile(pc.home, id)).toBe('not committed')
    expect(await readdir(join(pc.home, 'local-jobs', 'run-0'))).not.toContain(id)
    await four.runner.stop()
  }, 30_000)

  for (const blocked of [true, false]) {
    test(`a second run that exits 0 and says it is ${blocked ? 'blocked: its earlier folder is kept' : 'done: its earlier folder goes'}`, async () => {
      const call = JSON.stringify({ tool: 'done', summary: blocked ? 'I need a login.' : 'All fixed.', ...(blocked ? { blocked: true } : {}) })
      const { pc, id, job } = await secondRun(pc => `b="${runDir(pc.home)}/$id.bridge"
echo '${call}' > "$b/tmp" && mv "$b/tmp" "$b/req-aaaaaaaaaaaaaaaa.json"
for i in $(seq 200); do [ -f "$b/res-aaaaaaaaaaaaaaaa.json" ] && break; sleep 0.05; done`, { is_error: false, result: 'Over.' }, 0)
      expect(job).toMatchObject({ status: 'done', doneCall: expect.objectContaining({ summary: blocked ? 'I need a login.' : 'All fixed.' }) })
      expect(job.outcome === 'blocked').toBe(blocked)
      expect(await keptFile(pc.home, id).catch(() => 'gone')).toBe(blocked ? 'not committed' : 'gone')
    }, 30_000)
  }
})

describe("a job here on one of the owner's API keys", () => {
  test('it gets the key with the job, for that run alone; after a kill the key file is gone, the job starts again on no key, and all it had set aside counts', async () => {
    const pc = await computer()
    const desk = apiKeysAt(pc.home)
    const here = [{ id: LOCAL_WORKER, name: LOCAL_WORKER, here: true as const }]
    const secret = 'sk-ant-fake-example-key-0001'
    await desk.change({ do: 'add', name: 'one', key: secret, amountUsd: 20, computers: [LOCAL_WORKER] }, here)
    const w = working()
    const file = (id: string) => join(runDir(pc.home), `${id}.key`)
    let sent: WorkerJobPayload | undefined
    const first = pc.dashboard(async (job, link, d) => {
      sent = structuredClone(job)
      await mkdir(runDir(pc.home), { recursive: true })
      await writeFile(file(job.id), secret)
      return w.runJob(job, link, d)
    })
    first.jobs.bindKeys({ accounts: async () => ({ list: [{ id: 'first', name: 'main', signedIn: false, usage: null, readAt: null }], next: false }), tell: async () => {} })
    await first.runner.startIfReady()
    const id = await make(first, { mayKey: { by: 'owner', maxBudgetUsd: 2, maxTurns: 40 } })
    await w.started
    expect(sent).toMatchObject({ id, runner: 'agent-sdk', maxBudgetUsd: 2, maxTurns: 40, apiKey: { key: secret } })
    expect(await readFile(join(pc.home, 'jobs', `${id}.json`), 'utf8')).not.toContain(secret)
    await pc.kill()
    // Of a worker's own job on this computer: not ours to take.
    await writeFile(file('j-0123456789'), 'another')

    let again: WorkerJobPayload | undefined
    const next = pc.dashboard((job, link, d) => { again = structuredClone(job); return second().runJob(job, link, d) })
    next.jobs.bindKeys({ accounts: async () => ({ list: [{ id: 'first', name: 'main', signedIn: true, usage: null, readAt: null }], next: false }), tell: async () => {} })
    await next.runner.startIfReady()
    await until(async () => isFinal((await next.jobs.get(id))!.status), 'the job to end')
    // As one on the plan does: once more, from the work it had, and on the account.
    expect((await next.jobs.get(id))!.status).toBe('done')
    expect([again?.id, again?.runner, again?.apiKey, again?.maxBudgetUsd]).toEqual([id, undefined, undefined, undefined])
    expect(await readdir(runDir(pc.home))).toEqual(['j-0123456789.key'])
    expect((await desk.view(here)).keys[0]).toMatchObject({ usedUsd: 2, running: 0 })
  })
})
