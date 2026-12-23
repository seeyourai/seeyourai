// `job run --not`: a job that rules a computer out is never placed or moved there, at the start or later, and waits or is
// refused instead. Invented names, temp homes, an injected clock, no ports.
import { describe, expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { authDir } from '../src/access/auth-store.ts'
import { runJobCli } from '../src/workers/job-cli.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { copyHooks } from '../src/workers/job-helper-start.ts'
import { moveWaitingJobs } from '../src/workers/job-queue-move.ts'
import { moveOnSetupRefusal } from '../src/workers/job-setup-move.ts'
import type { JobRouteOpts } from '../src/workers/job-route-kit.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { queueAgain } from '../src/workers/job-restart.ts'
import { newJob, type Job } from '../src/workers/job-store.ts'
import { statusLine } from '../src/workers/job-words.ts'
import { loadLocalJobs } from '../src/workers/local-jobs.ts'
import { pickPlacement, placedNote, sentLine, type PlacementCandidate } from '../src/workers/placement.ts'
import { SETUP_REFUSAL } from '../src/workers/setup-platform.ts'
import { saveTrustedComputers } from '../src/workers/trusted-computers.ts'
import { consumeInvite, createInvite, setWorkerSlots } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'

const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as const
const feats = { package: true, packageV2: true, tools: true, sdk: true, instance: true, steer: true, web: true, browserPreflight: true }
const NOT_HERE = ['this-computer']

async function rig(names: string[]) {
  const home = await mkdtemp(join(tmpdir(), 'syai-jobnot-'))
  const aDir = authDir(home)
  for (const name of names) {
    const inv = await createInvite(aDir, name)
    if (!inv.ok) throw new Error(inv.error)
    const en = await consumeInvite(aDir, inv.token, { nodeId: name, publicKey: newWorkerKeys().publicKey })
    if (!en.ok) throw new Error(en.error)
    await setWorkerSlots(aDir, name, 1)
  }
  const down = new Set<string>()
  const clock = { t: Date.now() }
  const now = () => clock.t
  const jobs = createJobService({ home, authDirPath: aDir, botDir: async () => null, localEnabled: async () => true, now, log: () => {} })
  const cachedInfo = async (name: string) => ({ info: { harnesses: { claude: true }, os: { platform: 'darwin' } }, lastSeen: down.has(name) ? clock.t - 86_400_000 : clock.t, connected: !down.has(name) })
  const localJobs = { status: async () => ({ ...(await loadLocalJobs(home)), enabled: true, running: [], room: 4 }) }
  const opts = { seeyouraiHome: home, jobs, now, identify: async () => null, fromJob: async () => false, localBrowser: async () => false, localGpu: async () => false, localPlatform: () => 'darwin', log: () => {}, localJobs, workerCommands: { touchWorker: () => {}, cachedInfo } } as unknown as JobRouteOpts
  const call = async (path: string, body?: object, headers: Record<string, string> = {}) => {
    const req = new Request(`http://127.0.0.1:4300${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) } : {})
    const r = (await jobRoutes(req, new URL(req.url), owner as never, opts))!
    return { status: r.status, body: (await r.json()) as Record<string, any> }
  }
  const start = async (body: object = {}): Promise<Job> => {
    const r = await call('/api/jobs', { prompt: 'x', ...body })
    if (r.status !== 201) throw new Error(JSON.stringify(r.body))
    return (await jobs.get(r.body.job.id))!
  }
  const keys = new Map<string, string>()
  const take = async (worker: string) => {
    const g = await jobs.claimNext(worker, 0, 1, feats)
    if (g) keys.set(g.job.id, g.jobKey)
    return g
  }
  const fill = async (worker: string) => { const j = await start({ on: worker }); if (!await take(worker)) throw new Error(`${worker} took nothing`); return j }
  const free = async (job: Job) => {
    await jobs.cancel(job.id)
    await jobs.finish(job.id, job.worker, keys.get(job.id)!, { status: 'cancelled', exitCode: null })
  }
  return { home, aDir, down, clock, jobs, opts, call, start, take, fill, free, keys }
}

const c = (computer: string, o: Partial<PlacementCandidate> = {}): PlacementCandidate => ({ computer, available: true, harnesses: ['claude'], busy: 0, ...o })
const here = (o: Partial<PlacementCandidate> = {}) => c('this-computer', { local: true, ...o })

describe('the pick', () => {
  test('a ruled-out computer is never picked, and the line says so', () => {
    const p = pickPlacement({ not: ['demo-linux'] }, [c('demo-linux'), c('demo-mac', { busy: 1 }), here()])
    expect(p).toMatchObject({ ok: true, computer: 'demo-mac', not: ['demo-linux'] })
    expect(sentLine(p as never)).toContain('(not on demo-linux)')
    expect(placedNote(p as never)).toEndWith('; not on demo-linux')
  })

  test('a busy worker is waited for, never this computer in its place', () => {
    expect(pickPlacement({ not: NOT_HERE }, [c('demo-linux', { busy: 1 }), here()])).toMatchObject({ ok: true, computer: 'demo-linux' })
    const updating = c('demo-linux', { available: false, unfit: true, updating: { from: '1.0.0', to: '1.0.1' } })
    expect(pickPlacement({ not: NOT_HERE }, [updating, here()])).toMatchObject({ ok: true, computer: 'demo-linux' })
  })

  test('a worker one release behind takes it when nothing else is open to the job', () => {
    const behind = c('demo-linux', { available: false, unfit: true, behind: true, unavailable: 'is behind' })
    expect(pickPlacement({ not: NOT_HERE }, [behind, here()])).toMatchObject({ ok: true, computer: 'demo-linux' })
    expect(pickPlacement({}, [behind, here()])).toMatchObject({ ok: true, computer: 'this-computer' })
  })

  test('nothing else could take it: refused with the reason, never placed there', () => {
    const none = pickPlacement({ not: NOT_HERE }, [here()])
    expect((none as { error: string }).error).toBe('No computer is left to run it, so it was not started: the job says not on this computer')
    const off = pickPlacement({ not: NOT_HERE }, [c('demo-linux', { available: false, unavailable: 'is not connected' }), here()])
    expect(off.ok).toBe(false)
    expect((off as { error: string }).error).toContain('demo-linux is not connected')
    expect((off as { error: string }).error).toContain('(the job says not on this computer)')
  })

  test('it opens nothing: a caller closed out of this computer stays closed out', () => {
    expect(pickPlacement({ not: ['demo-linux'], localRefused: 'is closed' }, [c('demo-linux'), here()]).ok).toBe(false)
  })
})

describe('starting a job', () => {
  test('kept on the record and shown; several names and other spellings are read', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    const job = await t.start({ not: 'local, demo-a' })
    expect(job).toMatchObject({ worker: 'demo-b', notOn: ['this-computer', 'demo-a'] })
    expect(statusLine(job)).toContain('not on this computer or demo-a')
    expect((await t.start()).notOn).toBeUndefined()
    expect((await t.call('/api/jobs/placement', { not: ['demo-a'] })).body).toMatchObject({ ok: true, computer: 'demo-b' })
  })

  test('an unknown name is refused with the known ones', async () => {
    const t = await rig(['demo-a'])
    for (const not of ['demo-z', ['demo-a', 'demo-z'], '', 7]) expect([not, (await t.call('/api/jobs', { prompt: 'x', not })).status]).toEqual([not, 400])
    expect((await t.call('/api/jobs', { prompt: 'x', not: 'demo-z' })).body.error).toBe("--not: no computer called 'demo-z'. Known: this-computer, demo-a")
    expect((await t.call('/api/jobs/placement', { not: 'demo-z' })).body).toMatchObject({ ok: false })
    expect(await t.jobs.list()).toHaveLength(0)
  })

  test('--not together with --on for the same computer is refused in plain words', async () => {
    const t = await rig(['demo-a'])
    for (const [on, not] of [['demo-a', 'demo-a'], ['local', 'this-computer']]) {
      const r = await t.call('/api/jobs', { prompt: 'x', on, not })
      expect(r.status).toBe(400)
      expect(r.body.error).toContain('--on names it: leave one of the two out')
    }
    expect((await t.start({ on: 'demo-a', not: 'this-computer' })).worker).toBe('demo-a')
  })

  test('the job service itself never puts it there', async () => {
    const t = await rig(['demo-a'])
    const r = await t.jobs.create({ worker: 'this-computer', prompt: 'x', notOn: NOT_HERE })
    expect(r).toMatchObject({ ok: false, error: 'the job says not on this computer' })
    const job = await t.fill('demo-a')
    const held = await t.start({ not: 'this-computer' })
    expect(await t.jobs.moveWaiting(held.id, 'demo-a', { computer: 'this-computer', placed: 'x' }, 'n', async () => null)).toMatchObject({ ok: false, error: 'the job says not on this computer' })
    expect(job.worker).toBe('demo-a')
  })
})

describe('later in the job\'s life', () => {
  test('a waiting job moves to a free worker, never to the ruled-out computer', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    const a = await t.fill('demo-a')
    const b = await t.fill('demo-b')
    const held = await t.start({ not: 'this-computer' })
    const plain = await t.start()
    expect([held.worker, plain.worker]).toEqual(['demo-a', 'demo-a'])
    // Only this computer has room: the job without --not goes there, the other one waits.
    expect((await moveWaitingJobs(t.opts)).map(j => [j.id, j.worker])).toEqual([[plain.id, 'this-computer']])
    await t.free(b)
    const moved = await moveWaitingJobs(t.opts)
    expect(moved.map(j => [j.id, j.worker, j.notOn])).toEqual([[held.id, 'demo-b', NOT_HERE]])
    expect(moved[0]!.placed).toEndWith('; not on this computer')
    expect(a.worker).toBe('demo-a')
  })

  test('a refused setup step: placed again elsewhere, or ended, never on the ruled-out computer', async () => {
    for (const [not, want] of [[undefined, 'this-computer'], ['this-computer', null]] as const) {
      const t = await rig(['demo-a'])
      const job = await t.start(not ? { not } : {})
      expect(job.worker).toBe('demo-a')
      await t.take('demo-a')
      const r = await moveOnSetupRefusal(t.opts, job.id, 'demo-a', t.keys.get(job.id)!, { status: 'failed', reason: SETUP_REFUSAL })
      expect(r.moved ? r.job.worker : null).toBe(want)
      if (!r.moved) expect(r.reason).toContain('not on this computer')
    }
  })

  test('queued again after a restart, it still says so', () => {
    const job = newJob({ id: 'j-again01', worker: 'demo-a', prompt: 'x', notOn: NOT_HERE }, 1)
    expect(queueAgain({ ...job, status: 'running' }, 2).notOn).toEqual(NOT_HERE)
  })

  test('its reviewer keeps off the same computers', async () => {
    const t = await rig(['demo-a'])
    await saveTrustedComputers(t.home, ['this-computer'])
    const parent = { id: 'j-parent1', agent: 'helperbot', notOn: NOT_HERE, repo: 'https://example.com/demo.git', pack: { commit: 'c', base: 'b', commits: 1, sha256: 's' } } as unknown as Job
    const r = await copyHooks(t.opts).startHelper(parent, { task: 'look', timeoutSec: 60, waitSec: 900 })
    expect((r as { error: string }).error).toContain('no computer the owner trusts can take a reviewer')
  })
})

describe('seeyourai job run --not', () => {
  const cli = async (args: string[]) => {
    const t = await rig(['demo-a', 'demo-b'])
    const out: string[] = []
    const d = {
      home: t.home, port: 1, env: {}, cwd: t.home, write: (s: string) => { out.push(s) }, owner: async () => 'ours' as const,
      fetch: async (url: string, init?: RequestInit) => {
        const r = await t.call(new URL(url).pathname, init?.body ? JSON.parse(String(init.body)) : undefined)
        return Response.json(r.body, { status: r.status })
      },
    }
    return { t, code: await runJobCli(['run', ...args, '--detach', 'go'], d), out: () => out.join('') }
  }

  test('repeated or comma separated, sent with the job', async () => {
    const r = await cli(['--not', 'this-computer', '--not', 'demo-a'])
    expect(r.code).toBe(0)
    expect(r.out()).toContain('sent to demo-b')
    expect(r.out()).toContain('not on this computer or demo-a')
    expect((await r.t.jobs.list())[0]).toMatchObject({ worker: 'demo-b', notOn: ['this-computer', 'demo-a'] })
  })

  test('a contradiction with --on, an unknown name and a missing one are refused', async () => {
    for (const [args, words] of [[['--on', 'demo-a', '--not', 'demo-b,demo-a'], 'contradict each other'], [['--not', 'demo-z'], 'Known: this-computer, demo-a, demo-b']] as const) {
      const r = await cli([...args])
      expect([r.code, r.out()]).toEqual([1, expect.stringContaining(words)])
      expect(await r.t.jobs.list()).toHaveLength(0)
    }
  })
})
