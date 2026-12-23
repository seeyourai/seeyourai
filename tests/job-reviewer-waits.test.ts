// A job's reviewer when the computers are busy (src/workers/job-helper-start.ts, job-queue-move.ts, job-files.ts claimNext): it waits for
// the first trusted computer with room, or starts beside the job that waits for it when only the CPU share says no. The failures to
// rule out: the commits of that job on a computer the owner does not trust, and a wait nobody ends. Real git and the real job service in
// temp homes, invented workers and reports, an injected clock, no ports.

import { describe, expect, test } from 'bun:test'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { copiesWorld, git, REPO } from './helpers/copies.ts'
import { mkdtemp } from './tmp.ts'
import { authDir } from '../src/access/auth-store.ts'
import type { Tailnet, TailnetNode } from '../src/access/host-credential.ts'
import { generateSelfSignedCert } from '../src/lib/core/x509-self-signed.ts'
import { packBundlePath } from '../src/workers/job-bundle.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { copyHooks } from '../src/workers/job-helper-start.ts'
import { HELPER_LIMITS, helperTime } from '../src/workers/job-helper.ts'
import { moveWaitingJobs } from '../src/workers/job-queue-move.ts'
import { moveOnSetupRefusal } from '../src/workers/job-setup-move.ts'
import type { Job } from '../src/workers/job-store.ts'
import { waitStateOf } from '../src/workers/job-route-kit.ts'
import { waitingWords } from '../src/workers/job-wait-words.ts'
import { LOCAL_WORKER } from '../src/workers/local-jobs.ts'
import { createLocalJobRunner } from '../src/workers/local-jobs-service.ts'
import { SETUP_REFUSAL } from '../src/workers/setup-platform.ts'
import { saveTrustedComputers } from '../src/workers/trusted-computers.ts'
import { runWorker } from '../src/workers/worker-agent.ts'
import { primaryPath } from '../src/workers/worker-primary.ts'
import { capacityHeader, consumeInvite, createInvite, DEFAULT_CAPACITY, loadWorkers, setWorkerAutoRoute, setWorkerCapacity } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys, spkiPin } from '../src/workers/worker-trust.ts'
import type { PrimaryFile } from '../src/workers/worker-types.ts'

const GB = 1024 ** 3
const ASK = { tool: 'helper', task: 'look at a.txt' }
const FEATS = { package: true, packageV2: true, tools: true, start: true }
type Fake = { cpu: number; freeGb: number; connected: boolean; claude: boolean; off?: 'signed out' | 'no credit'; /** The Claude account it says it is signed in to. */ account?: string }
type J = { id: string; key: string; on: string }

/** Workers in Auto (10 places, 80% shares, 32 GB, 8 cores); `fakes` is what each reports, and may change as the test goes. All but `untrusted` are trusted; this computer runs no jobs unless told. */
async function world(names: string[], o: { untrusted?: string[] } = {}) {
  const t = await copiesWorld()
  const aDir = authDir(t.home)
  for (const n of names) {
    const inv = await createInvite(aDir, n)
    if (!inv.ok) throw new Error(inv.error)
    const en = await consumeInvite(aDir, inv.token, { nodeId: n, publicKey: newWorkerKeys().publicKey })
    if (!en.ok) throw new Error(en.error)
  }
  const hashes = Object.fromEntries((await loadWorkers(aDir)).workers.map(w => [w.name, w.tokenHash]))
  const trust = (list: string[]) => saveTrustedComputers(t.home, list, Object.fromEntries(list.map(n => [n, hashes[n]!])))
  await trust(names.filter(n => !o.untrusted?.includes(n)))
  const fakes: Record<string, Fake> = Object.fromEntries(names.map(n => [n, { cpu: 0.1, freeGb: 24, connected: true, claude: true }]))
  const busy = (n: string) => { fakes[n]!.cpu = 0.95; fakes[n]!.freeGb = 2 }
  const quiet = (n: string) => { fakes[n]!.cpu = 0.1; fakes[n]!.freeGb = 24 }
  const cachedInfo = async (n: string) => {
    const f = fakes[n]!
    const info = {
      harnesses: { claude: f.claude, grok: true }, os: { platform: 'linux' }, cpuCores: 8, cpuBusy: f.cpu, load1: 1, collectedAt: t.clock.t,
      memory: { totalBytes: 32 * GB, freeBytes: f.freeGb * GB }, memoryAvailableBytes: f.freeGb * GB, disk: { totalBytes: 500 * GB, freeBytes: 200 * GB },
      ...(f.account ? { aiSetup: { readAt: new Date(t.clock.t).toISOString(), tools: [{ id: 'claude-code', installed: { version: null }, signedIn: { account: f.account }, usage: null, models: [] }] } } : {}),
      ...(f.off ? { aiSetup: { readAt: new Date(t.clock.t).toISOString(), tools: [{ id: 'claude-code', installed: { version: null }, signedIn: f.off === 'signed out' ? null : 'unknown', usage: f.off === 'no credit' ? [{ group: '', window: '7d', windowLabel: '7-day', pct: 100, remainingPct: 0, resetsAt: new Date(t.clock.t + 86_400_000).toISOString() }] : null, models: [] }] } } : {}),
    }
    return { info, lastSeen: t.clock.t, connected: f.connected }
  }
  const local = { room: 0, enabled: false, reviewerRoom: undefined as true | undefined }
  Object.assign(t.opts, { workerCommands: { touchWorker: () => {}, cachedInfo }, localJobs: { status: async () => ({ enabled: local.enabled, running: ['j-elsewhere'], maxAtOnce: 10, room: local.room, ...(local.reviewerRoom ? { reviewerRoom: true } : {}) }) } })
  t.jobs.bindWaits((c, n) => waitStateOf(t.opts, c, n))

  const live = new Map<string, J>()
  const take = async (on: string, more: object = {}, jobs = t.jobs): Promise<J | null> => {
    const g = await jobs.claimNext(on, 0, 10, { ...FEATS, ...more }, hashes[on])
    if (!g) return null
    const j = { id: g.job.id, key: g.jobKey, on }
    live.set(j.id, j)
    return j
  }
  const run = async (on: string, more: object = {}): Promise<J> => {
    const made = await t.jobs.create({ worker: on, prompt: 'do it', askedBy: 'helperbot', repo: REPO, timeoutSec: 7200, ...more })
    if (!made.ok) throw new Error(made.error)
    const j = await take(on)
    if (j?.id !== made.job.id) throw new Error('another job was taken')
    return j
  }
  const tool = (j: J, call: unknown, jobs = t.jobs) => jobs.tool(j.id, j.on, j.key, call)
  /** Its commits go up, and it asks for a reviewer. */
  const review = async (j: J, call: object = ASK): Promise<Job> => {
    const file = join(t.home, `${j.id}.up`)
    await git(t.src, 'update-ref', `refs/heads/job/${j.id}`, 'HEAD')
    await git(t.src, 'bundle', 'create', file, `refs/heads/job/${j.id}`, '--not', t.base)
    const p = await t.jobs.putPack(j.id, j.on, j.key, { file }, 1, t.base)
    if (!p.ok) throw new Error(p.error)
    const r = await tool(j, call)
    if (!r.ok) throw new Error(r.error)
    return t.job((r as unknown as { job: string }).job)
  }
  /** Time goes by, with every running job heard from. */
  const pass = async (minutes: number, jobs = t.jobs) => {
    for (let i = 0; i < minutes * 2; i++) {
      t.clock.t += 30_000
      for (const j of live.values()) await jobs.report(j.id, j.on, j.key, 0, [])
      await jobs.sweepAll()
    }
  }
  const look = () => moveWaitingJobs(t.opts)
  const on = async (id: string) => { const j = await t.job(id); return [j.status, j.worker] }
  const finish = async (j: J, result = 'VERDICT: SHIP') => { live.delete(j.id); await t.jobs.finish(j.id, j.on, j.key, { status: 'done', result, exitCode: 0 }) }
  await t.commit('second')
  return { ...t, aDir, hashes, trust, fakes, busy, quiet, local, live, take, run, tool, review, pass, look, on, finish }
}

/** demo-a (with the job that waits) and demo-b (with another) both full of work, and a reviewer waiting. */
async function stuck(names = ['demo-a', 'demo-b'], o: { untrusted?: string[]; parent?: object } = {}) {
  const t = await world(names, o)
  const parent = await t.run('demo-a', o.parent)
  for (const n of names) t.busy(n)
  for (const n of names.slice(1)) if (!o.untrusted?.includes(n)) await t.run(n)
  const reviewer = await t.review(parent)
  expect(reviewer.status).toBe('queued')
  return { ...t, parent, reviewer }
}

describe('a reviewer and busy computers', () => {
  test('a computer with free places and no CPU left is not taken for a free one', async () => {
    const t = await world(['demo-a', 'demo-b', 'demo-c'])
    const parent = await t.run('demo-a')
    await t.run('demo-b'); await t.run('demo-c')
    t.fakes['demo-a']!.cpu = 0.95; t.fakes['demo-b']!.cpu = 0.95
    const h = await t.review(parent)
    expect(h).toMatchObject({ worker: 'demo-c', placed: 'demo-c, which has room', asked: ['tool', 'brain'], localOk: 'trusted' })
  })

  test('all busy: it waits past a quarter of an hour, then goes to the first with room and gets the commits there', async () => {
    const t = await stuck()
    await t.pass(20)
    expect(await t.look()).toEqual([])
    expect((await t.on(t.reviewer.id))[0]).toBe('queued')
    const from = t.reviewer.worker, to = from === 'demo-a' ? 'demo-b' : 'demo-a'
    t.quiet(to)
    expect((await t.look()).map(j => [j.id, j.worker])).toEqual([[t.reviewer.id, to]])
    expect((await t.job(t.reviewer.id)).placed).toContain(`Moved from ${from}, which had no room for it`)
    expect(await t.take(from)).toBeNull()
    const got = (await t.take(to))!
    expect(got.id).toBe(t.reviewer.id)
    expect((await t.jobs.getStart(got.id, to, got.key))!.equals(await readFile(packBundlePath(t.home, t.parent.id)))).toBe(true)
    await t.finish(got)
    expect(await t.tool(t.parent, { tool: 'helper_wait', job: got.id })).toMatchObject({ ended: true, text: expect.stringContaining('Verdict: SHIP') })
  })

  test('it goes before older waiting jobs, in the move and in the handing out: its parent holds a place until it answers', async () => {
    const t = await world(['demo-a', 'demo-b'])
    const parent = await t.run('demo-a')
    await t.run('demo-b')
    t.busy('demo-a'); t.busy('demo-b')
    const plain = await t.jobs.create({ worker: 'demo-a', prompt: 'x', placed: 'Best available: demo-a', asked: [] })
    if (!plain.ok) throw new Error(plain.error)
    t.clock.t += 1000
    const h = await t.review(parent)
    expect(h.worker).toBe('demo-a')
    t.quiet('demo-b')
    expect((await t.look()).map(j => j.id)).toEqual([h.id])
    const later = await t.jobs.create({ worker: 'demo-b', prompt: 'x' })
    expect((await t.take('demo-b'))!.id).toBe(h.id)
    expect((await t.take('demo-b'))!.id).toBe(later.ok ? later.job.id : '')
  })

  test('two at once: each gets a computer, one to each', async () => {
    const t = await world(['demo-a', 'demo-b', 'demo-c'])
    const one = await t.run('demo-a'), two = await t.run('demo-a')
    await t.run('demo-b'); await t.run('demo-c')
    for (const n of ['demo-a', 'demo-b', 'demo-c']) t.busy(n)
    const a = await t.review(one), b = await t.review(two)
    expect([a.worker, b.worker]).toEqual(['demo-b', 'demo-b'])
    t.quiet('demo-a'); t.quiet('demo-c')
    expect((await t.look()).map(j => j.id).sort()).toEqual([a.id, b.id].sort())
    expect([(await t.job(a.id)).worker, (await t.job(b.id)).worker].sort()).toEqual(['demo-a', 'demo-c'])
    // Placed at the start they do not share one either.
    const u = await world(['demo-a', 'demo-b', 'demo-c'])
    const p = await u.run('demo-a'), q = await u.run('demo-a')
    u.busy('demo-a')
    expect([(await u.review(p)).worker, (await u.review(q)).worker].sort()).toEqual(['demo-b', 'demo-c'])
  })
})

describe('only where its parent\'s commits may go', () => {
  test('an untrusted computer with room is never chosen: not at the start, not on a move, not by its own asking', async () => {
    const t = await stuck(['demo-a', 'demo-b', 'demo-c'], { untrusted: ['demo-c'] })
    t.quiet('demo-c')
    expect(t.reviewer.worker).not.toBe('demo-c')
    await t.pass(2)
    expect(await t.look()).toEqual([])
    expect(await t.take('demo-c')).toBeNull()
    expect(await t.jobs.moveWaiting(t.reviewer.id, t.reviewer.worker, { computer: 'demo-c', placed: 'p' }, 'n', async () => null).then(r => r.ok)).toBe(true)
    // Even there by mistake, it is not handed out.
    expect(await t.take('demo-c')).toBeNull()
  })

  test('the trust is taken away while it waits: it is not handed out there, and leaves for a trusted one', async () => {
    const t = await stuck(['demo-a', 'demo-b', 'demo-c'])
    const from = t.reviewer.worker
    const [x, y] = ['demo-a', 'demo-b', 'demo-c'].filter(n => n !== from) as [string, string]
    await t.trust([x])
    t.quiet(from); t.quiet(y)
    expect(await t.take(from)).toBeNull()
    expect(await t.look()).toEqual([])
    t.quiet(x)
    expect((await t.look()).map(j => j.worker)).toEqual([x])
    expect((await t.job(t.reviewer.id)).placed).toContain(`Moved from ${from}, which you no longer trust`)
  })

  test('the trust is taken away between the choice and the move: not moved', async () => {
    const t = await stuck()
    const to = t.reviewer.worker === 'demo-a' ? 'demo-b' : 'demo-a'
    t.quiet(to)
    const move = t.jobs.moveWaiting
    t.jobs.moveWaiting = async (...a) => { await t.trust([t.reviewer.worker]); return move(...a) }
    expect(await t.look()).toEqual([])
    expect(await t.on(t.reviewer.id)).toEqual(['queued', t.reviewer.worker])
  })

  test('what the job rules out (--not) holds while its reviewer waits', async () => {
    const t = await stuck(['demo-a', 'demo-b', 'demo-c'], { parent: { notOn: ['demo-c'] } })
    expect(t.reviewer.notOn).toEqual(['demo-c'])
    t.quiet('demo-c')
    await t.pass(2)
    expect(await t.look()).toEqual([])
    const to = t.reviewer.worker === 'demo-a' ? 'demo-b' : 'demo-a'
    t.quiet(to)
    expect((await t.look()).map(j => j.worker)).toEqual([to])
  })

  test('nor one kept for jobs that name it, one without Claude Code, or one where it is signed out or has no credit left', async () => {
    const t = await stuck(['demo-a', 'demo-b', 'demo-c'])
    const from = t.reviewer.worker
    const to = ['demo-c', 'demo-b'].find(n => n !== from)!
    t.quiet(to)
    await setWorkerAutoRoute(t.aDir, to, false)
    expect(await t.look()).toEqual([])
    await setWorkerAutoRoute(t.aDir, to, true)
    t.fakes[to]!.claude = false
    expect(await t.look()).toEqual([])
    t.fakes[to]!.claude = true
    for (const off of ['signed out', 'no credit'] as const) { t.fakes[to]!.off = off; expect([off, (await t.look()).map(j => j.worker)]).toEqual([off, []]) }
    delete t.fakes[to]!.off
    expect((await t.look()).map(j => j.worker)).toEqual([to])
  })

  test('one a worker has had goes nowhere: a refused setup step ends it, as that move asks nothing about trust', async () => {
    const t = await world(['demo-a', 'demo-b', 'demo-c'], { untrusted: ['demo-c'] })
    const parent = await t.run('demo-a')
    t.busy('demo-a')
    const h = await t.review(parent)
    const got = (await t.take('demo-b'))!
    expect(got.id).toBe(h.id)
    expect(await moveOnSetupRefusal(t.opts, h.id, 'demo-b', got.key, { status: 'failed', reason: SETUP_REFUSAL })).toEqual({ moved: false })
  })
})

describe('a plan that refused the job it is for', () => {
  /** A job hit the limit on demo-b and goes on on demo-a, which is full: its reviewer needs another computer. */
  async function limited(names: string[], accounts: Record<string, string> = {}) {
    const t = await world(names)
    for (const n in accounts) t.fakes[n]!.account = accounts[n]
    for (const n of names) if (n !== 'demo-a' && n !== 'demo-b') t.busy(n)
    const first = await t.run('demo-b', { placed: 'demo-b, which had room', asked: ['tool'] })
    t.live.delete(first.id)
    const until = t.clock.t + 3600_000
    expect((await t.jobs.finish(first.id, first.on, first.key, { status: 'failed', result: 'limit', exitCode: 1, planLimit: { resetsAt: until } })).ok).toBe(true)
    expect((await t.look()).map(j => j.worker)).toEqual(['demo-a'])
    const parent = (await t.take('demo-a'))!
    expect(parent.id).toBe(first.id)
    t.fakes['demo-a']!.cpu = 0.95
    return { ...t, parent, until }
  }
  test('its reviewer is not sent there, though that computer has room and its meter says nothing', async () => {
    const t = await limited(['demo-a', 'demo-b', 'demo-c'])
    const h = await t.review(t.parent)
    expect(h.worker).not.toBe('demo-b')
    await t.pass(3)
    expect((await t.look()).filter(j => j.worker === 'demo-b')).toEqual([])
    expect((await t.job(h.id)).worker).not.toBe('demo-b')
  })
  test('nor to another computer on that same account', async () => {
    const t = await limited(['demo-a', 'demo-b', 'demo-c', 'demo-d'], { 'demo-a': 'one@example.com', 'demo-b': 'two@example.com', 'demo-c': 'two@example.com', 'demo-d': 'three@example.com' })
    t.quiet('demo-c')
    const h = await t.review(t.parent)
    expect(['demo-b', 'demo-c']).not.toContain(h.worker)
    t.quiet('demo-d')
    await t.pass(3)
    await t.look()
    expect(['demo-b', 'demo-c']).not.toContain((await t.job(h.id)).worker)
  })
  test('once that plan is back, it may go there', async () => {
    const t = await limited(['demo-a', 'demo-b'])
    t.clock.t = t.until + 2 * 60_000
    await t.jobs.report(t.parent.id, t.parent.on, t.parent.key, 0, [])
    expect((await t.review(t.parent)).worker).toBe('demo-b')
  })
  test('a job that waits for its plan on a computer takes no room from a reviewer there', async () => {
    const t = await world(['demo-a', 'demo-b'])
    const held = await t.run('demo-b')
    t.live.delete(held.id)
    await t.jobs.finish(held.id, held.on, held.key, { status: 'failed', result: 'limit', exitCode: 1, planLimit: { resetsAt: t.clock.t + 3 * 3600_000 } })
    expect(await t.on(held.id)).toEqual(['queued', 'demo-b'])
    const parent = await t.run('demo-a')
    t.fakes['demo-a']!.cpu = 0.95
    expect(await t.review(parent)).toMatchObject({ worker: 'demo-b', placed: 'demo-b, which has room' })
  })
})

describe('how long it waits', () => {
  test('as long as a review of a useful length still fits, never less than a minute', () => {
    const p = (left: number) => ({ timeoutSec: left + 30, startedAt: 0 }) as Job
    expect(helperTime(p(7000), 0)).toEqual({ ok: true, timeoutSec: 1800, waitSec: 6660 })
    expect(helperTime(p(7000), 0, 3)).toEqual({ ok: true, timeoutSec: 180, waitSec: 6780 })
    expect(helperTime(p(150), 0)).toEqual({ ok: true, timeoutSec: 150, waitSec: 60 })
    expect(helperTime(p(HELPER_LIMITS.minLeftS - 1), 0).ok).toBe(false)
  })

  test('its parent\'s time runs out: it ends while a review would no longer fit, and says what it waited for', async () => {
    const t = await stuck(undefined, { parent: { timeoutSec: 1800 } })
    await t.pass(24)
    expect((await t.on(t.reviewer.id))[0]).toBe('queued')
    await t.pass(1)
    const h = await t.job(t.reviewer.id)
    expect([h.status, h.reason]).toEqual(['failed', `no worker took it in 24m: ${h.worker} had no room for it (memory 94% · CPU 95%)`])
    expect((await t.on(t.parent.id))[0]).toBe('claimed')
    expect(await t.tool(t.parent, { tool: 'helper_wait', job: h.id })).toMatchObject({ ended: true, text: expect.stringContaining('had no room for it') })
  })

  test('one that starts late runs no longer than its parent has left', async () => {
    const t = await stuck(undefined, { parent: { timeoutSec: 1800 } })
    expect(t.reviewer.timeoutSec).toBe(1770)
    await t.pass(20)
    t.quiet(t.reviewer.worker)
    const got = (await t.take(t.reviewer.worker))!
    expect((await t.job(got.id)).timeoutSec).toBe(1800 - 20 * 60 - 30)
  })

  test.each(['done', 'cancel'] as const)('its parent ends (%s) while it waits: it ends, and is not handed out', async how => {
    const t = await stuck()
    if (how === 'done') await t.tool(t.parent, { tool: 'done', summary: 'over' })
    else await t.jobs.cancel(t.parent.id)
    t.quiet('demo-a'); t.quiet('demo-b')
    expect(await t.take(t.reviewer.worker)).toBeNull()
    expect(await t.job(t.reviewer.id)).toMatchObject({ status: 'cancelled', reason: 'the job that started it ended' })
    expect(await t.look()).toEqual([])
  })

  test('the dashboard restarts while it waits: it still waits, moves, and is told of', async () => {
    const t = await stuck()
    await t.pass(5)
    const jobs = createJobService({ home: t.home, authDirPath: t.aDir, now: () => t.clock.t, log: () => {}, localEnabled: async () => true, botDir: async b => (b === 'helperbot' ? t.botDir : null) })
    const opts = { ...t.opts, jobs }
    jobs.bindCopies(copyHooks(opts))
    jobs.bindWaits((c, n) => waitStateOf(opts, c, n))
    await t.pass(15, jobs)
    expect(await t.tool(t.parent, { tool: 'helper_wait', job: t.reviewer.id, waitS: 0 }, jobs)).toMatchObject({ ended: false, waiting: expect.stringContaining('waiting for room on') })
    const to = t.reviewer.worker === 'demo-a' ? 'demo-b' : 'demo-a'
    t.quiet(to)
    expect((await moveWaitingJobs(opts)).map(j => [j.id, j.worker])).toEqual([[t.reviewer.id, to]])
    expect((await t.take(to, {}, jobs))!.id).toBe(t.reviewer.id)
  })
})

describe('beside the job that waits for it', () => {
  /** Only the CPU share says no, on every computer. */
  const hot = async () => {
    const t = await world(['demo-a', 'demo-b'])
    const parent = await t.run('demo-a')
    const other = await t.run('demo-a')
    await t.run('demo-b')
    t.fakes['demo-a']!.cpu = 0.95; t.fakes['demo-b']!.cpu = 0.95
    return { ...t, parent, other }
  }

  test('it is put there, and a request for reviewers only gets it and nothing else', async () => {
    const t = await hot()
    const h = await t.review(t.parent)
    expect(h).toMatchObject({ worker: 'demo-a', placed: 'demo-a, beside the job that waits for it' })
    expect((await t.jobs.create({ worker: 'demo-a', prompt: 'x' })).ok).toBe(true)
    expect((await t.take('demo-a', { reviewerOnly: true }))!.id).toBe(h.id)
    expect(await t.take('demo-a', { reviewerOnly: true })).toBeNull()
  })

  test('not the reviewer of a job on another computer, and never past the number of jobs at once', async () => {
    const t = await hot()
    const h = await t.review(t.parent)
    expect(await t.jobs.moveWaiting(h.id, 'demo-a', { computer: 'demo-b', placed: 'p' }, 'n', async () => null)).toMatchObject({ ok: true })
    expect(await t.take('demo-b', { reviewerOnly: true })).toBeNull()
    const u = await hot()
    await u.review(u.parent)
    expect(await u.jobs.claimNext('demo-a', 0, 2, { ...FEATS, reviewerOnly: true }, u.hashes['demo-a'])).toBeNull()
  })

  test('one waiting elsewhere comes back beside its parent when nobody has room, not when its memory is short', async () => {
    const t = await stuck()
    const h = t.reviewer
    if (h.worker === 'demo-a') await t.jobs.moveWaiting(h.id, 'demo-a', { computer: 'demo-b', placed: 'p' }, 'n', async () => null)
    expect(await t.look()).toEqual([])
    t.fakes['demo-a']!.freeGb = 24
    expect((await t.look()).map(j => j.worker)).toEqual(['demo-a'])
    const log = (await t.jobs.events(h.id, 0))!.events.map(e => ('text' in e ? e.text : '')).join('\n')
    expect(log).toContain('to demo-a, where it can start beside the job that waits for it')
  })

  test('the only place its parent\'s computer has is taken by its parent: it waits on another, or is refused when there is none', async () => {
    const t = await stuck(['demo-a', 'demo-b'])
    await t.jobs.cancel(t.reviewer.id)
    await setWorkerCapacity(t.aDir, 'demo-a', { cap: 1 })
    expect((await t.review(t.parent)).worker).toBe('demo-b')
    const u = await world(['demo-a'])
    await setWorkerCapacity(u.aDir, 'demo-a', { cap: 1 })
    await expect(u.review(await u.run('demo-a'))).rejects.toThrow('no computer the owner trusts can take a reviewer now')
  })

  test('this computer: its own runner starts it over the CPU share, and leaves the other job waiting', async () => {
    const t = await copiesWorld()
    await t.commit('second')
    const ran: { id: string; key: string }[] = []
    let cpuBusy = 0.1
    const over = Promise.withResolvers<void>()
    const until = async (n: number) => { for (let i = 0; i < 400 && ran.length < n; i++) await new Promise(r => setTimeout(r, 5)) }
    const runner = createLocalJobRunner({
      home: t.home, jobs: t.jobs, waitS: 0, pause: () => new Promise(r => setTimeout(r, 1)), log: () => {}, botDirs: async () => [], now: () => t.clock.t, lock: () => () => {},
      machine: async () => ({ totalMemBytes: 32 * GB, availableMemBytes: 24 * GB, cores: 8, load1: 8, cpuBusy }),
      runJob: async (job: { id: string; jobKey: string }) => { ran.push({ id: job.id, key: job.jobKey }); await over.promise },
      roomWait: () => new Promise(r => setTimeout(r, 5)),
    } as never)
    const make = async (more: object = {}) => { const m = await t.jobs.create({ worker: LOCAL_WORKER, prompt: 'x', askedBy: 'helperbot', repo: REPO, timeoutSec: 7200, ...more }); if (!m.ok) throw new Error(m.error); return m.job }
    try {
      await runner.startIfReady()
      await make()
      await make()
      await until(2)
      expect(ran).toHaveLength(2)
      cpuBusy = 0.95
      t.clock.t += 61_000 // the two that just started are in the numbers now
      for (const j of ran) await t.jobs.report(j.id, LOCAL_WORKER, j.key, 0, [])
      const other = await make()
      t.opts.localJobs = runner
      expect(await runner.status()).toMatchObject({ room: 0, reviewerRoom: true })
      const parent = ran[1]!
      await t.pack(parent)
      const r = await t.tool(parent, ASK) as unknown as { job: string }
      await until(3)
      expect(ran.map(j => j.id)).toEqual([ran[0]!.id, parent.id, r.job])
      expect((await t.job(other.id)).status).toBe('queued')
      expect((await runner.status()).waiting).toContain('CPU: 95% in use')
    } finally { over.resolve(); await runner.stop() }
  }, 15_000)
})

describe('true words', () => {
  test('what it waits for: room, a place, or a computer that is away', async () => {
    expect(waitingWords('demo-linux', { is: 'busy', usage: 'memory 41% · CPU 89%' }, 0)).toBe('waiting for room on demo-linux (memory 41% · CPU 89%)')
    expect(waitingWords('demo-linux', { is: 'full', running: 3 }, 0)).toBe('waiting for a free place on demo-linux (all 3 taken)')
    expect(waitingWords('demo-linux', { is: 'away', lastSeen: 0 }, 31 * 60_000)).toBe('waiting for demo-linux, which is not connected (last seen 31m ago)')
    expect(waitingWords(LOCAL_WORKER, { is: 'free' }, 0)).toBe('waiting for this computer to take it')
  })

  test('its parent hears it while it waits, and the note of the start says it', async () => {
    const t = await stuck()
    const r = await t.tool(t.parent, { tool: 'helper_wait', job: t.reviewer.id, waitS: 0 }) as unknown as { waiting: string }
    expect(r.waiting).toStartWith(`waiting for room on ${t.reviewer.worker} (memory 94% · CPU 95%). It starts by itself on the first computer your owner trusts that has room, and gives up in 114m`)
    const log = (await t.jobs.events(t.parent.id, 0))!.events.map(e => ('text' in e ? e.text : '')).join('\n')
    expect(log).toContain(`It has not started: waiting for room on ${t.reviewer.worker} (memory 94% · CPU 95%).`)
    expect(log).not.toContain('last seen')
  })

  test('any job nobody took: "last seen" only for a computer that is away', async () => {
    const t = await world(['demo-a'])
    const one = await t.jobs.create({ worker: 'demo-a', prompt: 'x', queueTimeoutSec: 60 })
    await t.run('demo-a').catch(() => {})
    if (!one.ok) throw new Error(one.error)
    const two = await t.jobs.create({ worker: 'demo-a', prompt: 'x', queueTimeoutSec: 60 })
    if (!two.ok) throw new Error(two.error)
    t.busy('demo-a')
    await t.pass(2)
    expect((await t.job(two.job.id)).reason).toBe('no worker took it in 1m: demo-a had no room for it (memory 94% · CPU 95%)')
    const three = await t.jobs.create({ worker: 'demo-a', prompt: 'x', queueTimeoutSec: 60 })
    if (!three.ok) throw new Error(three.error)
    t.fakes['demo-a']!.connected = false
    await t.pass(2)
    expect((await t.job(three.job.id)).reason).toContain('demo-a last seen')
  })
})

describe('the worker\'s own asking', () => {
  const node = (nodeId: string): TailnetNode => ({ nodeId, name: nodeId, ips: ['127.0.0.1'], user: 'u', online: true }) as unknown as TailnetNode
  const net = { whois: async () => node('nPrimary'), status: async () => ({ self: node('nWorker'), peers: [node('nPrimary')] }) } as unknown as Tailnet

  /** A worker in Auto with its CPU used up, running a job that waits for its reviewer and one that works; what it asks for next. */
  async function asks(knows: boolean): Promise<string[]> {
    const home = await mkdtemp(join(tmpdir(), 'syai-askonly-'))
    const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
    const file: PrimaryFile = { url: 'https://127.0.0.1:4303', pin: spkiPin(cert), cert, token: 'syaw_example', privateKey: newWorkerKeys().privateKey, primaryNodeId: 'nPrimary', name: 'demo-mac', joinedAt: 0 }
    await mkdir(join(home, 'worker'), { recursive: true })
    await writeFile(primaryPath(home), JSON.stringify(file))
    const claude = join(home, 'fake-claude')
    await writeFile(claude, `#!/bin/bash
IFS= read -r task
echo '{"type":"system","subtype":"init","mcp_servers":[{"name":"job","status":"connected"}],"plugins":[],"tools":["Bash"],"skills":[],"slash_commands":[],"agents":[],"sandbox_enabled":true,"permissionMode":"dontAsk","apiKeySource":"none","claude_code_version":"2.1.341"}'
case "$task" in *parentjob*)
  d=$(printf '%s\\n' "$@" | grep -o '"--dir","[^"]*"' | sed 's/.*,"//; s/"$//')
  id=00000000000000aa; printf '%s' '{"tool":"helper","task":"look"}' > "$d/t" && mv "$d/t" "$d/req-$id.json" ;;
esac
while [ ! -e ${JSON.stringify(join(home, 'go'))} ]; do sleep 0.05; done
echo '{"type":"result","subtype":"success","is_error":false,"result":"Over."}'
`)
    await chmod(claude, 0o755)
    const queue = ['parentjob', 'otherjob'].map(n => ({ id: `j-${n}`, prompt: n, jobKey: `key-${n}`, timeoutSec: 60 }))
    const polls: string[] = []
    let waits = false
    const headers = { 'x-worker-slots': '10', 'x-worker-capacity': capacityHeader({ ...DEFAULT_CAPACITY, minFreeDiskGb: 0 }), ...(knows ? { 'x-worker-only': 'reviewer' } : {}) }
    const ac = new AbortController()
    const machine = { totalMemBytes: 32 * GB, availableMemBytes: 28 * GB, cores: 8, load1: 1, cpuBusy: 0.1 }
    let held = 0
    const done = runWorker({
      home, tailnet: net, claudeBin: claude, userHome: home, botDirs: [], toolServer: ['/opt/demo/seeyourai', 'internal', 'job-tools'], env: { PATH: process.env.PATH, HOME: home },
      bridgeEvery: (fn: () => void) => { const t = setInterval(fn, 10); return () => clearInterval(t) },
      pause: () => new Promise(r => setTimeout(r, 5)), log: () => {}, waitS: 0, signal: ac.signal, platform: 'darwin', machine: async () => machine,
      onJobLoop: (e: string) => { if (e === 'held' && waits) held++ },
      fetch: (async (url: string, init?: RequestInit) => {
        const u = new URL(url)
        if (u.pathname === '/api/worker/next') {
          const job = queue.shift()
          if (job) { if (!queue.length) machine.cpuBusy = 0.95; return Response.json({ job }, { headers }) }
          if (waits) polls.push(u.search)
          return new Response(null, { status: 204, headers })
        }
        if (u.pathname.endsWith('/tool')) { if (String(init?.body).includes('helper')) waits = true; return Response.json({ ok: true, job: 'j-0123456789' }) }
        if (u.pathname.endsWith('/events')) return Response.json({ cancel: false })
        return Response.json({ ok: true })
      }) as never,
    } as never)
    for (let i = 0; i < 600 && !(waits && (polls.length > 2 || held > 20)); i++) await new Promise(r => setTimeout(r, 20))
    expect(waits).toBe(true)
    await writeFile(join(home, 'go'), '')
    ac.abort()
    await done
    return polls
  }

  test('with only the CPU share against it, it asks for a reviewer and nothing else', async () => {
    const polls = await asks(true)
    expect(polls.length).toBeGreaterThan(0)
    expect(polls.every(p => p.includes('only=reviewer'))).toBe(true)
  }, 20_000)

  test('a primary that does not know that request is not asked: it would answer with any job', async () => {
    expect(await asks(false)).toEqual([])
  }, 20_000)
})
