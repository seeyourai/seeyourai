// A job whose worker lost only its connection, and finished it all the same (src/workers/job-lost.ts FirstRun): that end is taken while
// nobody has taken the second start; after that its commits are kept as an earlier run's. Its key opens nothing else, and once.
// Invented names, temp homes, an injected clock, no ports. Run from the repo root: bun test tests/job-first-run.test.ts
import { beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { A, B, feats, LOOP, MIN, rig } from './helpers/job-rig.ts'
import { git } from './helpers/copies.ts'
import { mkdtemp } from './tmp.ts'
import { forgetBots, setBoardsRoot } from '../src/board/spaces.ts'
import { earlierBundlePath, fetchJobBundle, firstBundlePath, jobBundlePath } from '../src/workers/job-bundle.ts'
import { FIRST_END_MS, maySendFirst, WORKER_LEFT, WORKER_STOPPED } from '../src/workers/job-lost.ts'
import { firstOutputsDir, jobOutputsDir } from '../src/workers/job-outputs.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { LATE_DELIVERY_MS, type Job } from '../src/workers/job-store.ts'
import { deliverLate, keepForLater, lateAnswerOf, outboxDir } from '../src/workers/late-delivery.ts'
import { saveTrustedComputers } from '../src/workers/trusted-computers.ts'
import { consumeInvite, createInvite, loadWorkers, revokeWorker } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'

beforeEach(() => { setBoardsRoot(null); forgetBots() })

type Rig = Awaited<ReturnType<typeof rig>>
const REPO = 'https://git.example.com/demo/site.git'
const DONE = { status: 'done', result: 'The first run.', exitCode: 0 }
const HOUR = 60 * MIN

/** A checkout, and the bundle of `n` commits on the job's branch. */
async function commitsOf(id: string, n = 2): Promise<{ dir: string; data: Buffer }> {
  const dir = await mkdtemp(join(tmpdir(), 'syai-first-git-'))
  await git(dir, 'init', '-q', '-b', 'main')
  await git(dir, 'remote', 'add', 'origin', REPO)
  await writeFile(join(dir, 'a.txt'), 'a\n')
  await git(dir, 'add', '.')
  await git(dir, 'commit', '-qm', 'base')
  await git(dir, 'checkout', '-qb', `job/${id}`)
  for (let i = 1; i <= n; i++) { await writeFile(join(dir, 'a.txt'), `first run ${i}\n`); await git(dir, 'commit', '-qam', `first run ${i}`) }
  const out = join(dir, 'out.bundle')
  await git(dir, 'bundle', 'create', '-q', out, `main..job/${id}`)
  await git(dir, 'checkout', '-q', 'main')
  await git(dir, 'branch', '-qD', `job/${id}`)
  return { dir, data: await readFile(out) }
}
/** Lost by demo-linux, queued again (for demo-mac, or for demo-linux when it was named). */
async function lost(more: object = {}) {
  const r = await rig()
  const j = await r.running({ repo: REPO, bot: 'helperbot', ...more })
  await r.goes()
  expect(await r.job(j.id)).toMatchObject({ status: 'queued' })
  return { r, j }
}
const bundle = (r: Rig, j: { id: string; key: string }, data: Buffer, by: { key?: string; enrollment?: string; worker?: string; n?: number } = {}) =>
  r.at.jobs.putBundle(j.id, by.worker ?? A, by.key ?? j.key, data, by.n ?? 2, 'enrollment' in by ? by.enrollment : r.tokens[A])
const end = (r: Rig, j: { id: string; key: string }, body: object = DONE) => r.send(A, j.id, 'finish', j.key, body)
const gone = async (path: string) => (await stat(path).catch(() => null)) === null
const firstOf = (job: Job) => job.interrupted?.lost?.first

describe('nobody has taken the second start', () => {
  test('its finished end is the job\'s end, with commits and files, as one delivered late; nothing is left to start', async () => {
    const { r, j } = await lost({ card: undefined })
    const { data } = await commitsOf(j.id)
    expect((await r.job(j.id)).worker).toBe(B)
    const started = r.clock.t
    const heardLast = (await r.job(j.id)).interrupted!.lost!.at
    expect(await bundle(r, j, data)).toMatchObject({ ok: true })
    // The same again, its answer lost on the way: the worker goes on to the end.
    expect(lateAnswerOf(((await bundle(r, j, data)) as { status: number }).status, 'bundle')).toBe('ok')
    expect(await r.at.jobs.putFile(j.id, A, j.key, 'notes.txt', Buffer.from('hi'), r.tokens[A])).toMatchObject({ ok: true })
    // Until its end is here they are not the job's.
    expect(await r.job(j.id)).toMatchObject({ status: 'queued' })
    for (const k of ['bundle', 'files', 'earlier'] as const) expect((await r.job(j.id))[k]).toBeUndefined()
    expect((await end(r, j, { ...DONE, diffStat: { files: 1, insertions: 2, deletions: 1, top: [] } })).body).toMatchObject({ ok: true, status: 'done' })
    const got = await r.job(j.id)
    expect(got).toMatchObject({ status: 'done', worker: A, result: 'The first run.', bundle: { commits: 2 }, files: [{ name: 'notes.txt' }], diffStat: { files: 1 }, deliveredLate: started, claimedBy: { enrollment: r.tokens[A] } })
    expect(got.startedAt).toBeLessThanOrEqual(got.endedAt!)
    // Its length counts to when the connection was lost, not to when it was queued again.
    expect(got.endedAt).toBe(heardLast)
    for (const k of ['interrupted', 'lost', 'jobKeyHash', 'reason', 'earlier'] as const) expect(got[k]).toBeUndefined()
    expect((await readFile(jobBundlePath(r.home, j.id))).equals(data)).toBe(true)
    expect(await readFile(join(jobOutputsDir(r.home, j.id), 'notes.txt'), 'utf8')).toBe('hi')
    expect(await gone(firstBundlePath(r.home, j.id)) && await gone(firstOutputsDir(r.home, j.id))).toBe(true)
    expect(await r.log(j.id)).toContain('delivered late, after a lost connection. It ended done; its second start, which nobody had taken yet, is dropped.')
    expect(await r.take(B)).toBeUndefined()
    expect(await r.take(A)).toBeUndefined()
    // Twice the same end: refused, and nothing changes.
    expect((await end(r, j, { ...DONE, result: 'Again.' })).status).toBeGreaterThanOrEqual(400)
    expect(await r.job(j.id)).toEqual(got)
  })
  test('on a card: one real end told, a closing note that says it was late', async () => {
    const r = await rig()
    const j = await r.running({ card: r.card, bot: 'helperbot' })
    await r.goes()
    // What it was told: nothing is refused that will be taken.
    expect(r.mails[0]!.body).toContain('If demo-linux finished that run all the same and is back before the second start begins, its end is taken and nothing runs twice.')
    expect(r.mails[0]!.body).not.toContain('is refused')
    expect((await end(r, j)).body).toMatchObject({ ok: true, status: 'done' })
    await r.at.jobs.flushNotices()
    expect(r.ends).toEqual([`${j.id} done`])
    expect((await r.notes()).join('\n')).toContain(`Job ${j.id} on demo-linux finished; it proposes this card is done (check before moving it).`)
    expect((await r.notes()).join('\n')).toContain('It was delivered late, after a lost connection.')
  })
  test('blocked with its own report is an end it reached too', async () => {
    const { r, j } = await lost()
    // The worker's body has no word for it; a primary's done tool would. Both forms are "done" on the wire.
    expect(await r.at.jobs.finish(j.id, A, j.key, { status: 'done', result: 'I need the key.', blocked: true }, r.tokens[A])).toMatchObject({ ok: true, job: { status: 'done', outcome: 'blocked' } })
  })
  test('the queue time ran out: the job had ended only for that, and its first run\'s end replaces it', async () => {
    const r = await rig()
    const j = await r.running({ on: A, bot: 'helperbot', card: r.card, repo: REPO, queueTimeoutSec: 1800 })
    await r.goes()
    await r.pass(32 * MIN)
    expect((await r.job(j.id)).reason).toStartWith('it lost its worker demo-linux and was queued again; no worker took it in 30m')
    await bundle(r, j, (await commitsOf(j.id)).data)
    expect((await end(r, j)).body).toMatchObject({ ok: true, status: 'done' })
    await r.at.jobs.flushNotices()
    const got = await r.job(j.id)
    expect(got).toMatchObject({ status: 'done', bundle: { commits: 2 } })
    expect(got.reason).toBeUndefined()
    expect(r.ends).toEqual([`${j.id} failed`, `${j.id} done`])
    expect(await r.log(j.id)).toContain('the earlier "no worker took it" is replaced')
  })
  test('a worker that only stopped, left, failed or was cut off has finished nothing: the second start stays, its commits are kept', async () => {
    for (const body of [{ status: 'failed', reason: WORKER_STOPPED }, { status: 'failed', reason: WORKER_LEFT }, { status: 'failed', result: 'claude exited 1', exitCode: 1 }, { status: 'cancelled' }, { status: 'failed', planLimit: {} }, {}]) {
      const { r, j } = await lost()
      await bundle(r, j, (await commitsOf(j.id)).data)
      expect((await end(r, j, body)).status).toBe(403)
      const q = await r.job(j.id)
      expect(q).toMatchObject({ status: 'queued', worker: B, earlier: [{ run: 1, worker: A, commits: 2, lost: true }] })
      expect([firstOf(q), q.bundle, q.result]).toEqual([undefined, undefined, undefined])
      // And the key is spent: no finished end after it either.
      expect((await end(r, j)).status).toBeGreaterThanOrEqual(400)
      expect((await r.take(B))?.id).toBe(j.id)
    }
  })
  test('back on the worker that lost it: it is not given the second start before it could send what it kept', async () => {
    const { r, j } = await lost({ on: A })
    r.up[A] = true
    expect(await r.take(A)).toBeUndefined()
    expect((await end(r, j)).body).toMatchObject({ ok: true, status: 'done' })
    expect(await r.take(A)).toBeUndefined()
    // One with nothing to send asks for two minutes in vain at most; one that says so, not at all.
    const two = await lost({ on: A })
    const from = two.r.clock.t
    let got
    while (!(got = await two.r.take(A)) && two.r.clock.t - from < 10 * MIN) await two.r.pass(LOOP)
    expect(got?.id).toBe(two.j.id)
    expect(two.r.clock.t - from).toBe(FIRST_END_MS)
    // Only that enrollment has something to send: the same name enrolled anew does not wait.
    const waiting = (await lost({ on: A })).r
    const [held] = (await waiting.at.jobs.list()).filter(x => x.status === 'queued')
    const at = waiting.clock.t
    expect([maySendFirst(held!, A, waiting.tokens[A], at, at), maySendFirst(held!, A, 'another', at, at), maySendFirst(held!, B, waiting.tokens[A], at, at)]).toEqual([true, false, false])
    const three = await lost({ on: A })
    expect((await three.r.take(A, `${feats},nothing-late`))?.id).toBe(three.j.id)
  })
  test('a run still going on there is told to stop, and what it sends as it stops is refused, so that its worker keeps its folder', async () => {
    for (const how of ['events', 'inbox']) {
      const { r, j } = await lost()
      if (how === 'events') expect((await r.beat(A, j.id, j.key, 2)).status).toBe(404)
      else expect(await r.at.jobs.inbox(j.id, A, j.key, 0)).toMatchObject({ ok: false, status: 404 })
      expect(await bundle(r, j, (await commitsOf(j.id)).data)).toMatchObject({ ok: false })
      expect((await end(r, j)).status).toBe(404)
      expect(await r.job(j.id)).toMatchObject({ status: 'queued' })
    }
  })
})

describe('the second run has begun', () => {
  test('claimed, running, ended: it stays the job\'s run, and the commits of the first are kept as run 1, said once', async () => {
    for (const state of ['claimed', 'running', 'done', 'failed'] as const) {
      const r = await rig()
      const j = await r.running({ repo: REPO, bot: 'helperbot', card: r.card })
      await r.goes()
      const two = (await r.take(B))!
      if (state !== 'claimed') await r.beat(B, j.id, two.jobKey, 1)
      if (state === 'done' || state === 'failed') await r.send(B, j.id, 'finish', two.jobKey, { status: state, result: 'The second run.', exitCode: 0 })
      const was = await r.job(j.id)
      const { dir, data } = await commitsOf(j.id)
      const mails = r.mails.length
      expect(await bundle(r, j, data)).toMatchObject({ ok: true })
      expect(await r.at.jobs.putFile(j.id, A, j.key, 'notes.txt', Buffer.from('hi'), r.tokens[A])).toMatchObject({ ok: false, status: 403 })
      // The worker hears that they were taken, and removes its checkout.
      expect((await end(r, j)).status).toBe(200)
      const got = await r.job(j.id)
      expect(got).toMatchObject({ status: state, worker: B, earlier: [{ run: 1, worker: A, commits: 2, lost: true }] })
      expect([got.result, got.reason, got.endedAt, got.bundle, got.jobKeyHash, got.deliveredLate, firstOf(got)]).toEqual([was.result, was.reason, was.endedAt, undefined, was.jobKeyHash, undefined, undefined])
      const line = `The first run, on demo-linux, had finished there, after the job had started again. 2 commits of it are kept apart: seeyourai job fetch ${j.id} --run 1. The job itself is as it was.`
      expect((await r.log(j.id)).split(line)).toHaveLength(2)
      for (let i = 0; i < 8; i++) { await r.pass(LOOP); await r.beat(B, j.id, two.jobKey, 0) }
      expect((await r.notes()).join('\n').split(line)).toHaveLength(2)
      expect(r.mails.slice(mails).map(m => m.body)).toEqual([line])
      expect(await fetchJobBundle({ bundleFile: earlierBundlePath(r.home, j.id, 1), jobId: j.id, repoDir: dir, expectRepo: REPO })).toMatchObject({ ok: true })
      expect((await git(dir, 'log', '--format=%s', `main..job/${j.id}`)).trim()).toBe('first run 2\nfirst run 1')
      expect((await end(r, j)).status).toBeGreaterThanOrEqual(400)
      // The second run goes on under its own key, with commits of its own.
      if (state === 'claimed' || state === 'running') {
        expect((await r.beat(B, j.id, two.jobKey, 2)).body).toMatchObject({ cancel: false })
        expect(await bundle(r, j, (await commitsOf(j.id, 1)).data, { worker: B, key: two.jobKey, enrollment: r.tokens[B], n: 1 })).toMatchObject({ ok: true })
        expect((await r.send(B, j.id, 'finish', two.jobKey, { status: 'done', result: 'The second run.', exitCode: 0 })).body).toMatchObject({ ok: true })
        expect(await r.job(j.id)).toMatchObject({ status: 'done', result: 'The second run.', bundle: { commits: 1 }, earlier: [{ commits: 2 }] })
      }
    }
  })
  test('an end without commits is nothing to keep: refused', async () => {
    const { r, j } = await lost()
    await r.take(B)
    expect((await end(r, j)).status).toBe(403)
    expect(await r.job(j.id)).toMatchObject({ status: 'claimed' })
    expect(r.mails).toHaveLength(1)
  })
  test('taken between the commits and the end: the commits are the earlier run\'s, never the second one\'s', async () => {
    const { r, j } = await lost()
    await bundle(r, j, (await commitsOf(j.id)).data)
    await r.at.jobs.putFile(j.id, A, j.key, 'notes.txt', Buffer.from('hi'), r.tokens[A])
    const two = (await r.take(B))!
    // Its files are not kept here, so the worker is not told that all was taken: it keeps its checkout.
    expect((await end(r, j)).status).toBe(403)
    expect(await r.job(j.id)).toMatchObject({ status: 'claimed', earlier: [{ run: 1, commits: 2 }] })
    expect(await gone(firstOutputsDir(r.home, j.id))).toBe(true)
    await r.send(B, j.id, 'finish', two.jobKey, { status: 'done', result: 'x', exitCode: 0 })
    const got = await r.job(j.id)
    expect([got.bundle, got.files]).toEqual([undefined, undefined])
  })
  test('the claim and the end at the same moment give one end, whichever is first', async () => {
    const seen = new Set<string>()
    for (const claimFirst of [true, false]) {
      const { r, j } = await lost()
      await bundle(r, j, (await commitsOf(j.id)).data)
      const take = () => r.at.jobs.claimNext(B, 0, 1, { late: true, secondStart: true }, r.tokens[B])
      const send = () => r.at.jobs.finish(j.id, A, j.key, DONE, r.tokens[A])
      // Both wait for the same turn, in this order: whatever was true when they came in is asked again in it.
      let go = () => {}
      const hold = r.at.jobs.exclusive(() => new Promise<void>(f => { go = f }))
      const first = claimFirst ? take() : send()
      await Bun.sleep(30)
      const second = claimFirst ? send() : take()
      await Bun.sleep(30)
      go()
      const both = await Promise.all([hold, first, second])
      const claim = both[claimFirst ? 1 : 2] as { jobKey: string } | null
      const got = await r.job(j.id)
      seen.add(got.status)
      if (claim) {
        expect(got).toMatchObject({ status: 'claimed', worker: B, earlier: [{ commits: 2 }] })
        expect(got.result).toBeUndefined()
      } else expect(got).toMatchObject({ status: 'done', worker: A, bundle: { commits: 2 } })
    }
    expect([...seen].sort()).toEqual(['claimed', 'done'])
  })
})

describe('what the first key does not open', () => {
  test('every other route refuses it, waiting or running, and the pack of a review never counts', async () => {
    const { r, j } = await lost()
    const { data } = await commitsOf(j.id)
    const refused = async () => {
      for (const [what, body] of [['tool', { tool: 'propose', kind: 'note', name: 'x', content: 'x' }], ['tool', { tool: 'land', title: 'x', text: 'x' }], ['tool', { tool: 'ask', question: 'x' }], ['tool', { tool: 'helper', task: 'x' }], ['tool', { tool: 'note', text: 'x' }], ['terminal', { seq: 1, entries: [] }]] as const) {
        expect([JSON.stringify(body), [403, 404].includes((await r.send(A, j.id, what, j.key, body)).status)]).toEqual([JSON.stringify(body), true])
      }
      expect(await r.at.jobs.putPack(j.id, A, j.key, data, 1, 'a'.repeat(40))).toMatchObject({ ok: false })
      expect(await r.at.jobs.getPackage(j.id, A, j.key)).toBeNull()
      expect(await r.at.jobs.getStart(j.id, A, j.key)).toBeNull()
      expect(await r.at.jobs.move(j.id, A, j.key, { computer: B, placed: 'x' }, 'x')).toMatchObject({ ok: false })
      expect(await r.at.jobs.repoUnreadable(j.id, A, j.key)).toBe(false)
      expect(await r.at.jobs.hostUnreachable(j.id, A, j.key)).toBe(false)
    }
    await refused()
    // None of that spent it, or changed the job.
    expect(firstOf(await r.job(j.id))).toBeDefined()
    await r.take(B)
    await refused()
    expect(await r.log(j.id)).not.toContain('x\n')
    // Neither the key nor the enrollment is for readers.
    const seen = JSON.stringify((await r.call({ access: 'full', via: 'session', signIn: true, scope: 'owner' }, `/api/jobs/${j.id}`)).body)
    expect(seen).not.toContain('keyHash')
    expect(seen).not.toContain(r.tokens[A]!)
  })
  test('a wrong key, the second run\'s worker, another enrollment or none', async () => {
    const { r, j } = await lost()
    const { data } = await commitsOf(j.id)
    for (const by of [{ key: 'forged' }, { worker: B, enrollment: r.tokens[B] }, { enrollment: r.tokens[B] }, { enrollment: undefined }]) {
      expect(await bundle(r, j, data, by)).toMatchObject({ ok: false })
      expect(await r.at.jobs.finish(j.id, 'worker' in by ? by.worker! : A, 'key' in by ? by.key! : j.key, DONE, 'enrollment' in by ? by.enrollment : r.tokens[A])).toMatchObject({ ok: false })
    }
    expect(await r.job(j.id)).toMatchObject({ status: 'queued' })
    expect(await bundle(r, j, Buffer.from('not a bundle'))).toMatchObject({ ok: false, status: 422 })
    // The one it belongs to still may.
    expect((await end(r, j)).status).toBe(200)
  })
  test('revoked, or enrolled again under its name', async () => {
    for (const again of [false, true]) {
      const { r, j } = await lost()
      expect(await revokeWorker(r.aDir, A)).toBeTruthy()
      let enrollment = r.tokens[A]!
      if (again) {
        const inv = await createInvite(r.aDir, A)
        if (!inv.ok) throw new Error(inv.error)
        await consumeInvite(r.aDir, inv.token, { nodeId: A, publicKey: newWorkerKeys().publicKey })
        enrollment = (await loadWorkers(r.aDir)).workers.find(w => w.name === A)!.tokenHash
      }
      expect(await bundle(r, j, (await commitsOf(j.id)).data, { enrollment })).toMatchObject({ ok: false, status: 403 })
      expect(await r.at.jobs.finish(j.id, A, j.key, DONE, enrollment)).toMatchObject({ ok: false, status: 403 })
      expect(await r.job(j.id)).toMatchObject({ status: 'queued' })
    }
  })
  test('a computer the owner no longer trusts', async () => {
    const r = await rig()
    await saveTrustedComputers(r.home, [A], { [A]: r.tokens[A]! })
    const j = await r.running({ bot: 'helperbot' })
    await r.goes()
    await saveTrustedComputers(r.home, [], {})
    expect((await end(r, j)).status).toBe(403)
    expect(await r.job(j.id)).toMatchObject({ status: 'queued' })
  })
  test('cancelled: while it waits, after the queue time ran out, and while the second run is asked to stop', async () => {
    const waits = await lost()
    await bundle(waits.r, waits.j, (await commitsOf(waits.j.id)).data)
    await waits.r.at.jobs.cancel(waits.j.id, 'cancelled by the owner')
    const over = await lost({ on: A, queueTimeoutSec: 600 })
    await over.r.pass(12 * MIN)
    await over.r.at.jobs.cancel(over.j.id, 'cancelled by the owner', 'the owner')
    const runs = await lost()
    await runs.r.take(B)
    await runs.r.at.jobs.cancel(runs.j.id, 'cancelled by the owner')
    for (const [{ r, j }, status] of [[waits, 'cancelled'], [over, 'failed'], [runs, 'claimed']] as const) {
      expect((await end(r, j)).status).toBeGreaterThanOrEqual(400)
      expect(await bundle(r, j, (await commitsOf(j.id)).data)).toMatchObject({ ok: false })
      const got = await r.job(j.id)
      expect([got.status, got.earlier, firstOf(got), await gone(firstBundlePath(r.home, j.id))]).toEqual([status, undefined, undefined, true])
    }
  })
  test('its card was run again since', async () => {
    const r = await rig()
    const j = await r.running({ card: r.card, bot: 'helperbot', on: A, queueTimeoutSec: 600 })
    await r.goes()
    await r.pass(12 * MIN)
    await r.start({ card: r.card, bot: 'helperbot', on: B })
    expect((await end(r, j)).status).toBe(403)
    expect(await r.job(j.id)).toMatchObject({ status: 'failed' })
  })
  test('after 24 hours; and commits that came with no end after them are kept then', async () => {
    const r = await rig()
    const j = await r.running({ on: A, repo: REPO, bot: 'helperbot' })
    await r.goes()
    await bundle(r, j, (await commitsOf(j.id)).data)
    const at = firstOf(await r.job(j.id))!.at
    r.clock.t = at + LATE_DELIVERY_MS + 1
    expect((await end(r, j)).status).toBe(403)
    await r.at.jobs.sweepAll()
    const got = await r.job(j.id)
    expect(got).toMatchObject({ status: 'failed', earlier: [{ run: 1, commits: 2 }] })
    expect(firstOf(got)).toBeUndefined()
  })
  test('an older worker that delivers nothing late, and one that said it stopped: nothing is kept open, and the mail says so', async () => {
    const r = await rig()
    const id = await r.start({ bot: 'helperbot' })
    const one = (await r.take(A, 'package,package-v2,job-tools'))!
    await r.beat(A, id, one.jobKey, 1)
    await r.goes()
    expect(firstOf(await r.job(id))).toBeUndefined()
    expect(r.mails[0]!.body).toContain('What demo-linux still sends of that run is refused.')
    const s = await rig()
    const j = await s.running({ bot: 'helperbot' })
    await s.send(A, j.id, 'finish', j.key, { status: 'failed', reason: WORKER_STOPPED })
    expect(firstOf(await s.job(j.id))).toBeUndefined()
  })
})

describe('from the outbox, over the routes, as a worker of an older release sends it', () => {
  /** What latePrimarySender does, against the real routes. */
  const outbox = async (r: Rig, j: { id: string; key: string }, data: Buffer) => {
    const home = await mkdtemp(join(tmpdir(), 'syai-first-w-'))
    await mkdir(outboxDir(home), { recursive: true })
    const file = join(home, 'made.bundle')
    await writeFile(file, data)
    await keepForLater(home, { id: j.id, jobKey: j.key, enrollment: 'e', at: r.clock.t, body: DONE, bundle: { commits: 2 } }, file)
    const logs: string[] = [], delivered: [string, boolean][] = []
    const post = async (what: 'bundle' | 'finish', body: Buffer | string, headers: Record<string, string>) => {
      const req = new Request(`http://127.0.0.1:4300/api/worker/jobs/${j.id}/${what}`, { method: 'POST', headers: { 'x-job-key': j.key, 'content-length': String(body.length), ...headers }, body: body as never })
      return lateAnswerOf((await jobRoutes(req, new URL(req.url), r.as(A) as never, r.opts()))!.status, what)
    }
    const run = (now = r.clock.t) => deliverLate({
      home, enrollment: 'e', now: () => now, all: true, log: l => logs.push(l), delivered: async (id, all) => { delivered.push([id, all]) },
      send: { bundle: (e, d) => post('bundle', d, { 'content-type': 'application/octet-stream', 'x-commits': String(e.bundle!.commits) }), finish: e => post('finish', JSON.stringify(e.body), { 'content-type': 'application/json' }) },
    })
    return { home, logs, delivered, run }
  }
  test('while it waits, and once the second run is there: delivered, and the kept checkout may go', async () => {
    for (const taken of [false, true]) {
      const { r, j } = await lost()
      if (taken) await r.take(B)
      const w = await outbox(r, j, (await commitsOf(j.id)).data)
      expect(await w.run()).toBeNull()
      expect(w.delivered).toEqual([[j.id, true]])
      expect(await readdir(outboxDir(w.home))).toEqual([])
      expect(await r.job(j.id)).toMatchObject(taken ? { status: 'claimed', earlier: [{ commits: 2 }] } : { status: 'done', bundle: { commits: 2 } })
    }
  })
  test('refused: commits the primary did not take stay in the outbox for as long as a kept checkout, unsent', async () => {
    const { r, j } = await lost()
    await r.at.jobs.cancel(j.id, 'cancelled by the owner')
    const w = await outbox(r, j, (await commitsOf(j.id)).data)
    expect(await w.run()).toBeNull()
    expect(w.delivered).toEqual([])
    expect((await readdir(outboxDir(w.home))).sort()).toEqual([`${j.id}.bundle`, `${j.id}.json`])
    expect(w.logs.join('\n')).toContain('the primary refused its late end')
    const said = w.logs.length
    expect(await w.run(r.clock.t + 71 * HOUR)).toBeNull()
    expect(w.logs).toHaveLength(said)
    expect(await readdir(outboxDir(w.home))).toHaveLength(2)
    await w.run(r.clock.t + 73 * HOUR)
    expect(await readdir(outboxDir(w.home))).toEqual([])
  })
})
