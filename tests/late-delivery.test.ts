// A finished job's end survives a lost connection (docs/WORKERS.md#a-lost-connection): the primary does not blame a worker for
// its own stall, a job ended ONLY by the lost check takes its end late (same enrollment, same key, once, within 24 h), and the
// worker keeps an end it could not send and tries again with growing pauses. Everything else stays refused. Fake clocks only.
// Run from the repo root: bun test tests/late-delivery.test.ts

import type { RunDeps } from '../src/workers/worker-types.ts'
import { describe, expect, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { chmod, mkdir, readdir, readFile, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { digest } from '../src/lib/core/secrets.ts'
import { changeBoard, loadBoard } from '../src/board/store.ts'
import { createGate } from '../src/access/gate.ts'
import { createNodeIdentifier } from '../src/access/host-credential.ts'
import { generateSelfSignedCert } from '../src/lib/core/x509-self-signed.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { runWorker } from '../src/workers/worker-agent.ts'
import { createWorkerVerifier } from '../src/workers/worker-auth.ts'
import { createInvite } from '../src/workers/worker-tokens.ts'
import { ensureWorkerCert, formatJoinLink, newWorkerKeys, spkiPin } from '../src/workers/worker-trust.ts'
import { createJobService, type JobNotifier } from '../src/workers/job-files.ts'
import { HELD_MAX_MS, HEARTBEAT_LOST_MS, LATE_DELIVERY_MS, LATE_LINE, finishLate, sweep, type Job } from '../src/workers/job-store.ts'
import { deliverLate, keepForLater, lateAnswerOf, lateEnrollment, lateWait, OUTBOX_MAX, outboxBundle, outboxDir, type LateAnswer, type LateEntry } from '../src/workers/late-delivery.ts'
import { saveTrustedComputers } from '../src/workers/trusted-computers.ts'
import { execCapture } from '../src/lib/core/proc.ts'
import { mkdtemp } from './tmp.ts'
import { joinPrimary, leavePrimary } from '../src/workers/worker-join.ts'
import { setWorkerPaused } from '../src/workers/worker-kit.ts'
import { primaryLink, primaryPath } from '../src/workers/worker-primary.ts'
import { runJob } from '../src/workers/worker-run-job.ts'
import type { JobLink, PrimaryFile, WorkerJobPayload } from '../src/workers/worker-types.ts'

const T0 = Date.parse('2026-12-02T10:00:00Z')
const W = 'demo-linux'
const KEPT_REASON = `the worker disconnected; its work is kept on ${W} for 3 days and is delivered by itself when it reconnects`
const NOT_AGAIN = '; it was not started again by itself: it was given network hosts, and what it did there must not happen twice'
const spki = () => generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64url')

async function writeWorkers(home: string, workers: { name: string; secret: string }[]) {
  await writeFile(join(authDir(home), 'workers.json'), JSON.stringify({ workers: await Promise.all(workers.map(async w => ({ name: w.name, tokenHash: await digest(w.secret), nodeId: `n-${w.name}`, publicKey: spki(), createdAt: 1 }))), invites: [] }))
}

/** A primary with one enrolled worker (enrollment = digest('enrol-1')), a bot with a card, and a clock. */
async function primary(o: { loopMs?: number; notifier?: JobNotifier } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'syai-late-'))
  await mkdir(authDir(home), { recursive: true })
  await writeWorkers(home, [{ name: W, secret: 'enrol-1' }])
  const botDir = join(home, 'brains', 'helperbot')
  await mkdir(botDir, { recursive: true })
  await changeBoard(botDir, { action: 'add', title: 'Fix the login page', description: 'It fails on a phone.' }, new Date(T0))
  const card = (await loadBoard(botDir, 'helperbot')).tasks[0]!
  const clock = { t: T0 }
  const logs: string[] = []
  const make = () => createJobService({ home, authDirPath: authDir(home), botDir: async b => (b === 'helperbot' ? botDir : null), now: () => clock.t, log: l => logs.push(l), ...(o.loopMs ? { loopMs: o.loopMs } : {}), ...(o.notifier ? { notifier: o.notifier } : {}) })
  const enrollment = await digest('enrol-1')
  return { home, botDir, card, clock, logs, make, jobs: make(), enrollment }
}

/**
 * Make and claim a job; `late`: the worker says it delivers late. It was given a host, so it is not started again by itself when its
 * worker is lost (tests/job-lost.test.ts has those that are): it ends, and its end may come late.
 */
async function claimed(p: Awaited<ReturnType<typeof primary>>, o: { late?: boolean; repo?: string; card?: boolean; jobs?: ReturnType<typeof createJobService> } = {}) {
  const jobs = o.jobs ?? p.jobs
  const made = await jobs.create({ worker: W, prompt: 'do it', allowHosts: ['example.com'], ...(o.repo ? { repo: o.repo } : {}), ...(o.card !== false ? { card: { bot: 'helperbot', id: p.card.id } } : {}) })
  if (!made.ok) throw new Error(made.error)
  const got = await jobs.claimNext(W, 0, 1, { late: o.late !== false }, p.enrollment)
  if (!got) throw new Error('not claimed')
  return { id: got.job.id, key: got.jobKey, job: got.job }
}

const notes = async (p: { botDir: string }) => (await loadBoard(p.botDir, 'helperbot')).tasks[0]!.comments.map(c => c.body).join('\n---\n')

describe('the primary does not blame a worker for its own stall (rule 1)', () => {
  test('a sweep long after the last one gives every open job a fresh window; a real silence after it is still lost', async () => {
    const p = await primary({ loopMs: 15_000 })
    await p.jobs.sweepAll()
    const j = await claimed(p)
    await p.jobs.report(j.id, W, j.key, 1, [{ type: 'progress', text: 'working' }])
    // This computer stalled 90 s (out of memory): its first sweep back is not the worker's fault.
    p.clock.t += 90_000
    await p.jobs.sweepAll()
    expect((await p.jobs.get(j.id))!.status).toBe('running')
    expect(p.logs.some(l => l.includes('stalled for 90 s'))).toBe(true)
    // The loop runs on time from here; the worker stays silent: lost after its minute.
    for (let i = 0; i < 4; i++) { p.clock.t += 15_000; await p.jobs.sweepAll() }
    expect((await p.jobs.get(j.id))!.status).toBe('running')
    p.clock.t += 15_000
    await p.jobs.sweepAll()
    expect((await p.jobs.get(j.id))).toMatchObject({ status: 'failed', reason: KEPT_REASON + NOT_AGAIN })
  })
  test('on time, the lost check is as before', async () => {
    const p = await primary({ loopMs: 15_000 })
    await p.jobs.sweepAll()
    const j = await claimed(p)
    for (let i = 0; i < 4; i++) { p.clock.t += 15_000; await p.jobs.sweepAll() }
    expect((await p.jobs.get(j.id))!.status).toBe('claimed')
    p.clock.t += 15_000
    await p.jobs.sweepAll()
    expect((await p.jobs.get(j.id))!.status).toBe('failed')
  })
  test('a restarted primary gives open jobs a fresh window before it judges them', async () => {
    const p = await primary({ loopMs: 15_000 })
    const j = await claimed(p)
    // Down for five minutes: its heartbeats went nowhere.
    p.clock.t += 5 * 60_000
    const again = p.make()
    await again.sweepAll()
    expect((await again.get(j.id))!.status).toBe('claimed')
    await again.report(j.id, W, j.key, 1, [])
    p.clock.t += 30_000
    await again.sweepAll()
    expect((await again.get(j.id))!.status).toBe('running')
  })
  test('the pure sweep: the window counts from the later of the last beat and this computer coming back', () => {
    const job = { id: 'j-abcdef', worker: W, prompt: 'x', status: 'running', createdAt: T0, claimedAt: T0, beatAt: T0, timeoutSec: 1800, seq: 1, events: 0, eventBytes: 0, jobKeyHash: 'h', lateOk: true } as Job
    expect(sweep(job, T0 + HEARTBEAT_LOST_MS + 1, true).status).toBe('failed')
    expect(sweep(job, T0 + HEARTBEAT_LOST_MS + 1, true, null, T0 + 30_000).status).toBe('running')
    expect(sweep(job, T0 + 30_000 + HEARTBEAT_LOST_MS + 1, true, null, T0 + 30_000)).toMatchObject({ status: 'failed', reason: KEPT_REASON, lost: { keyHash: 'h' } })
  })
})

describe('a job ended only by the lost check takes its end late (rule 2)', () => {
  test('same worker, enrollment and key, within 24 h, once: the real end, a corrected card note, one new notice', async () => {
    const told: { agent: string; text: string }[] = []
    const p = await primary({ notifier: { tell: async () => true, mail: async (agent, _job, text) => { told.push({ agent, text }) } } })
    const j = await claimed(p)
    expect(j.job.lateOk).toBe(true)
    p.clock.t += HEARTBEAT_LOST_MS + 1
    await p.jobs.sweepAll()
    await p.jobs.flushNotices()
    const lost = (await p.jobs.get(j.id))!
    expect(lost).toMatchObject({ status: 'failed', reason: KEPT_REASON + NOT_AGAIN, lost: { at: p.clock.t, enrollment: p.enrollment } })
    expect(lost.jobKeyHash).toBeUndefined()
    expect(await notes(p)).toContain(`failed (${KEPT_REASON}${NOT_AGAIN})`)
    expect(told).toHaveLength(1)
    // The worker is back two hours later with the end it kept.
    p.clock.t += 2 * 3600_000
    const r = await p.jobs.finish(j.id, W, j.key, { status: 'done', result: 'Fixed the login page.', exitCode: 0, costUsd: 0.5 }, p.enrollment)
    expect(r).toMatchObject({ ok: true, job: { status: 'done', result: 'Fixed the login page.', exitCode: 0, costUsd: 0.5, deliveredLate: p.clock.t } })
    const done = (await p.jobs.get(j.id))!
    expect(done.lost).toBeUndefined()
    expect(done.reason).toBeUndefined()
    expect(await notes(p)).toContain(`finished; it proposes this card is done (check before moving it). (Claude Code · billing unknown) It was ${LATE_LINE}.`)
    await p.jobs.flushNotices()
    expect(told).toHaveLength(2)
    expect(told[1]!.text).toContain(`done, ready for you to check`)
    expect(told[1]!.text).toContain(LATE_LINE)
    const ev = await p.jobs.events(j.id, 0)
    expect(ev!.events.some(e => e.type === 'progress' && e.text.includes(LATE_LINE))).toBe(true)
    // Once: the same delivery again is refused, and nothing changes.
    expect(await p.jobs.finish(j.id, W, j.key, { status: 'failed', result: 'again' }, p.enrollment)).toMatchObject({ ok: false, status: 409 })
    expect((await p.jobs.get(j.id))!.result).toBe('Fixed the login page.')
    await p.jobs.flushNotices()
    expect(told).toHaveLength(2)
  })
  test('commits and files come late too, before the end, with the same checks; then nothing more', async () => {
    const p = await primary()
    const j = await claimed(p, { repo: 'https://example.com/org/app.git' })
    p.clock.t += HEARTBEAT_LOST_MS + 1
    await p.jobs.sweepAll()
    const b = await bundleFor(j.id)
    expect(await p.jobs.putBundle(j.id, W, j.key, { file: b }, 1)).toMatchObject({ ok: false, status: 403 })
    expect(await p.jobs.putBundle(j.id, W, 'forged', { file: b }, 1, p.enrollment)).toMatchObject({ ok: false, status: 403 })
    expect(await p.jobs.putBundle(j.id, W, j.key, { file: b }, 1, p.enrollment)).toMatchObject({ ok: true })
    expect(await p.jobs.putBundle(j.id, W, j.key, { file: b }, 1, p.enrollment)).toMatchObject({ ok: false, status: 409 })
    // An unfinished commit takes the place of the job's own only while the job is open.
    expect(await p.jobs.putBundle(j.id, W, j.key, { file: b }, 2, p.enrollment, true)).toMatchObject({ ok: false, status: 409 })
    expect((await p.jobs.get(j.id))!.bundle).toMatchObject({ commits: 1 })
    expect(await p.jobs.putFile(j.id, W, j.key, 'notes.txt', Buffer.from('hi'), p.enrollment)).toMatchObject({ ok: true })
    // A bad bundle is refused late as in time.
    const bad = join(await mkdtemp(join(tmpdir(), 'syai-late-bad-')), 'x.bundle')
    await writeFile(bad, 'not a bundle')
    expect((await p.jobs.putBundle(j.id, W, j.key, { file: bad }, 1, p.enrollment)).ok).toBe(false)
    const r = await p.jobs.finish(j.id, W, j.key, { status: 'done', result: 'ok', diffStat: { files: 1, insertions: 1, deletions: 0, top: [] } }, p.enrollment)
    expect(r).toMatchObject({ ok: true, job: { status: 'done', bundle: { commits: 1 }, files: [{ name: 'notes.txt' }] } })
    expect((r as { job: Job }).job.commitsLost).toBeUndefined()
    expect(await p.jobs.putFile(j.id, W, j.key, 'more.txt', Buffer.from('x'), p.enrollment)).toMatchObject({ ok: false, status: 403 })
  })
  test('a job that called done and then lost its worker: its commits and final words still arrive', async () => {
    const p = await primary()
    const j = await claimed(p, { repo: 'https://example.com/org/app.git' })
    await p.jobs.tool(j.id, W, j.key, { tool: 'done', summary: 'All fixed.' })
    p.clock.t += HEARTBEAT_LOST_MS + 1
    await p.jobs.sweepAll()
    const ended = (await p.jobs.get(j.id))!
    expect(ended).toMatchObject({ status: 'done', result: 'All fixed.', lost: { enrollment: p.enrollment } })
    expect(ended.commitsLost).toContain('delivered by itself when it reconnects')
    expect((await p.jobs.putBundle(j.id, W, j.key, { file: await bundleFor(j.id) }, 1, p.enrollment)).ok).toBe(true)
    const r = await p.jobs.finish(j.id, W, j.key, { status: 'done', result: 'Pushed the branch.' }, p.enrollment)
    expect(r).toMatchObject({ ok: true, job: { status: 'done', result: 'All fixed.\n\nPushed the branch.', bundle: { commits: 1 } } })
    expect((r as { job: Job }).job.commitsLost).toBeUndefined()
  })
  test('the job stopped by its worker on hearing it had ended is a failure, not a cancel', async () => {
    const p = await primary()
    const j = await claimed(p)
    p.clock.t += HEARTBEAT_LOST_MS + 1
    await p.jobs.sweepAll()
    expect((await p.jobs.report(j.id, W, j.key, 1, []))).toMatchObject({ ok: true, job: { cancel: true } })
    const r = await p.jobs.finish(j.id, W, j.key, { status: 'cancelled', result: 'half done' }, p.enrollment)
    expect(r).toMatchObject({ ok: true, job: { status: 'failed', result: 'half done', reason: 'the worker disconnected; it stopped the job when it reconnected' } })
  })
  test('a restarted primary still takes it (the window is on disk)', async () => {
    const p = await primary()
    const j = await claimed(p)
    p.clock.t += HEARTBEAT_LOST_MS + 1
    await p.jobs.sweepAll()
    p.clock.t += 3600_000
    const again = p.make()
    expect(await again.finish(j.id, W, j.key, { status: 'done', result: 'ok' }, p.enrollment)).toMatchObject({ ok: true, job: { status: 'done' } })
  })
  test('through the worker route: the enrollment comes from the caller\'s token, and /next says late', async () => {
    const p = await primary()
    const route = async (path: string, body: unknown, ctx: object, headers: Record<string, string> = {}) => (await jobRoutes(new Request(`http://x${path}`, { method: body === undefined ? 'GET' : 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }), headers }), new URL(`http://x${path}`), ctx as never, { seeyouraiHome: p.home, jobs: p.jobs, identify: async () => null, fromJob: async () => false, now: () => p.clock.t } as never))!
    const me = { via: 'worker', access: 'worker', worker: { name: W, tokenHash: p.enrollment } }
    const made = await p.jobs.create({ worker: W, prompt: 'go', repo: 'https://example.com/org/app.git', allowHosts: ['example.com'] })
    if (!made.ok) throw new Error(made.error)
    const next = (await (await route('/api/worker/next?wait=0', undefined, me, { 'x-worker-features': 'package,package-v2,job-tools,late-delivery' })).json()) as { job: { id: string; jobKey: string; late?: boolean; unfinished?: boolean } }
    expect(next.job.late).toBe(true)
    expect(next.job.unfinished).toBe(true)
    p.clock.t += HEARTBEAT_LOST_MS + 1
    await p.jobs.sweepAll()
    const other = { ...me, worker: { name: W, tokenHash: await digest('enrol-2') } }
    expect((await route(`/api/worker/jobs/${next.job.id}/finish`, { status: 'done', result: 'ok' }, other, { 'x-job-key': next.job.jobKey })).status).toBe(409)
    const ok = await route(`/api/worker/jobs/${next.job.id}/finish`, { status: 'done', result: 'ok' }, me, { 'x-job-key': next.job.jobKey })
    expect(ok.status).toBe(200)
    expect(await ok.json()).toMatchObject({ ok: true, status: 'done' })
  })
})

describe('nothing else is revived (rule 3)', () => {
  async function lostJob(o: { late?: boolean; card?: boolean } = {}) {
    const p = await primary()
    const j = await claimed(p, o)
    p.clock.t += HEARTBEAT_LOST_MS + 1
    await p.jobs.sweepAll()
    return { p, j }
  }
  const end = { status: 'done', result: 'ok' }
  test('a forged key, another enrollment, no enrollment, another worker', async () => {
    const { p, j } = await lostJob()
    expect(await p.jobs.finish(j.id, W, 'forged-key', end, p.enrollment)).toMatchObject({ ok: false, status: 403 })
    expect(await p.jobs.finish(j.id, W, j.key, end, await digest('enrol-2'))).toMatchObject({ ok: false, status: 409 })
    expect(await p.jobs.finish(j.id, W, j.key, end)).toMatchObject({ ok: false, status: 409 })
    expect(await p.jobs.finish(j.id, 'demo-mac', j.key, end, p.enrollment)).toMatchObject({ ok: false, status: 404 })
    // None of those used up the one delivery.
    expect(await p.jobs.finish(j.id, W, j.key, end, p.enrollment)).toMatchObject({ ok: true })
  })
  test('a worker removed, or enrolled again under its name, since', async () => {
    const { p, j } = await lostJob()
    await writeWorkers(p.home, [])
    expect(await p.jobs.finish(j.id, W, j.key, end, p.enrollment)).toMatchObject({ ok: false, status: 409 })
    await writeWorkers(p.home, [{ name: W, secret: 'enrol-2' }])
    expect(await p.jobs.finish(j.id, W, j.key, end, p.enrollment)).toMatchObject({ ok: false, status: 409 })
    expect(await p.jobs.finish(j.id, W, j.key, end, await digest('enrol-2'))).toMatchObject({ ok: false, status: 409 })
  })
  test('a computer the owner stopped trusting since', async () => {
    const p = await primary()
    await saveTrustedComputers(p.home, [W], { [W]: p.enrollment })
    const j = await claimed(p)
    p.clock.t += HEARTBEAT_LOST_MS + 1
    await p.jobs.sweepAll()
    expect((await p.jobs.get(j.id))!.lost).toMatchObject({ trusted: true })
    await saveTrustedComputers(p.home, [])
    expect(await p.jobs.finish(j.id, W, j.key, end, p.enrollment)).toMatchObject({ ok: false, status: 409 })
  })
  test('after 24 hours; and the kept key hash goes at the next sweep', async () => {
    const { p, j } = await lostJob()
    p.clock.t += LATE_DELIVERY_MS + 1
    expect(await p.jobs.finish(j.id, W, j.key, end, p.enrollment)).toMatchObject({ ok: false, status: 409 })
    await p.jobs.sweepAll()
    expect((await p.jobs.get(j.id))!.lost).toBeUndefined()
  })
  test('a card run again since: the newer attempt wins', async () => {
    const { p, j } = await lostJob()
    await claimed(p)
    expect(await p.jobs.finish(j.id, W, j.key, end, p.enrollment)).toMatchObject({ ok: false, status: 409 })
    expect((await p.jobs.get(j.id))!.status).toBe('failed')
  })
  test('a job asked to stop (by anyone, or by its timeout) and then lost', async () => {
    const p = await primary()
    const j = await claimed(p)
    await p.jobs.cancel(j.id, 'cancelled by the owner')
    p.clock.t += HEARTBEAT_LOST_MS + 1
    await p.jobs.sweepAll()
    const ended = (await p.jobs.get(j.id))!
    expect(ended).toMatchObject({ status: 'failed', reason: 'the worker disconnected; it was not started again by itself: it was asked to stop' })
    expect(ended.lost).toBeUndefined()
    expect(await p.jobs.finish(j.id, W, j.key, end, p.enrollment)).toMatchObject({ ok: false, status: 409 })
    // Its timeout asks it to stop the same way (requestCancel with timedOut): the pure check.
    const timedOut = { ...ended, status: 'running', cancelRequested: true, timedOut: true, jobKeyHash: 'h', lateOk: true, lost: undefined } as Job
    expect(sweep(timedOut, T0 + 10 * HEARTBEAT_LOST_MS, true).lost).toBeUndefined()
  })
  test('a job that ended any other way: finished, failed by its worker, revoked', async () => {
    const p = await primary()
    const j = await claimed(p)
    expect((await p.jobs.finish(j.id, W, j.key, { status: 'failed', result: 'no' }, p.enrollment)).ok).toBe(true)
    expect(await p.jobs.finish(j.id, W, j.key, end, p.enrollment)).toMatchObject({ ok: false, status: 409 })
    const k = await claimed(p, { card: false })
    await writeWorkers(p.home, [])
    await p.jobs.sweepAll()
    expect((await p.jobs.get(k.id))).toMatchObject({ status: 'failed', reason: 'worker revoked' })
    expect((await p.jobs.get(k.id))!.lost).toBeUndefined()
    expect(finishLate((await p.jobs.get(k.id))!, W, end, p.clock.t)).toMatchObject({ ok: false, status: 409 })
  })
  test('an older worker (no late-delivery): the old words, and nothing late', async () => {
    const { p, j } = await lostJob({ late: false })
    expect((await p.jobs.get(j.id))).toMatchObject({ status: 'failed', reason: `the worker disconnected${NOT_AGAIN}` })
    expect((await p.jobs.get(j.id))!.lost).toBeUndefined()
    expect(await p.jobs.finish(j.id, W, j.key, end, p.enrollment)).toMatchObject({ ok: false, status: 409 })
  })
})

/** A git bundle holding job/<id>, made with plain git (the primary checks only its refs and header). */
async function bundleFor(id: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'syai-late-git-'))
  const git = async (...a: string[]) => { const r = await execCapture(['git', '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...a], { cwd: dir }); if (r.code !== 0) throw new Error(r.stderr) }
  await git('init', '-q')
  await writeFile(join(dir, 'a.txt'), 'a\n')
  await git('add', 'a.txt')
  await git('commit', '-q', '-m', 'first')
  await git('branch', `job/${id}`)
  await git('bundle', 'create', '-q', join(dir, 'out.bundle'), `refs/heads/job/${id}`)
  return join(dir, 'out.bundle')
}

describe('the worker keeps an end it could not send (rule 4)', () => {
  async function outbox() {
    const home = await mkdtemp(join(tmpdir(), 'syai-late-worker-'))
    const clock = { t: T0 }
    const calls: string[] = []
    const answers: { bundle: LateAnswer[]; finish: LateAnswer[] } = { bundle: [], finish: [] }
    const send = {
      bundle: async (e: LateEntry, data: Buffer) => { calls.push(`bundle ${e.id} ${data.toString('utf8').trim()}`); return answers.bundle.shift() ?? 'retry' },
      finish: async (e: LateEntry) => { calls.push(`finish ${e.id} ${String(e.body.status)} key=${e.jobKey}`); return answers.finish.shift() ?? 'retry' },
    }
    const delivered: string[] = []
    const logs: string[] = []
    const run = () => deliverLate({ home, enrollment: 'e1', send, now: () => clock.t, log: l => logs.push(l), delivered: async (id, c) => { delivered.push(`${id}${c ? ' with commits' : ''}`) } })
    return { home, clock, calls, answers, delivered, logs, run }
  }
  test('tried at once, then with growing pauses; the commits go first, then the end; cleaned up when confirmed', async () => {
    const w = await outbox()
    const b = join(w.home, 'run.bundle')
    await writeFile(b, 'BUNDLE\n')
    await keepForLater(w.home, { id: 'j-aaaaaa', jobKey: 'k1', enrollment: 'e1', at: w.clock.t, body: { status: 'done', result: 'ok' }, bundle: { commits: 2 } }, b)
    expect((await readdir(outboxDir(w.home))).sort()).toEqual(['j-aaaaaa.bundle', 'j-aaaaaa.json'])
    expect(await w.run()).toBe(w.clock.t + lateWait(1))
    expect(w.calls).toEqual(['bundle j-aaaaaa BUNDLE'])
    // Not due yet: not tried.
    w.clock.t += lateWait(1) - 1
    await w.run()
    expect(w.calls).toHaveLength(1)
    w.clock.t += 1
    expect(await w.run()).toBe(w.clock.t + lateWait(2))
    expect(lateWait(2)).toBe(2 * lateWait(1))
    // The primary is back: the commits are taken, the end is not yet; next time only the end goes.
    w.clock.t += lateWait(2)
    w.answers.bundle.push('ok')
    await w.run()
    expect(await readdir(outboxDir(w.home))).toEqual(['j-aaaaaa.json'])
    w.clock.t += lateWait(3)
    w.answers.finish.push('ok')
    expect(await w.run()).toBeNull()
    expect(w.calls.slice(-3)).toEqual(['bundle j-aaaaaa BUNDLE', 'finish j-aaaaaa done key=k1', 'finish j-aaaaaa done key=k1'])
    expect(w.delivered).toEqual(['j-aaaaaa with commits'])
    expect(await readdir(outboxDir(w.home))).toEqual([])
  })

  test('a kept checkout that holds more than the commits stays after they are delivered', async () => {
    const w = await outbox()
    const b = join(w.home, 'run.bundle')
    await writeFile(b, 'BUNDLE\n')
    await keepForLater(w.home, { id: 'j-aaaaaa', jobKey: 'k1', enrollment: 'e1', at: w.clock.t, body: { status: 'failed', result: '' }, bundle: { commits: 2, keep: true } }, b)
    w.answers.bundle.push('ok')
    w.answers.finish.push('ok')
    expect(await w.run()).toBeNull()
    expect(w.delivered).toEqual(['j-aaaaaa'])
  })
  test('a kept checkout stays after its commits are delivered when files of the job did not come back: they are nowhere else', async () => {
    const w = await outbox()
    for (const [id, filesLeft] of [['j-aaaaaa', [{ name: 'page.png', why: 'the primary did not take it' }]], ['j-bbbbbb', []]] as const) {
      const b = join(w.home, 'run.bundle')
      await writeFile(b, 'BUNDLE\n')
      await keepForLater(w.home, { id, jobKey: 'k1', enrollment: 'e1', at: w.clock.t++, body: { status: 'done', result: 'ok', filesLeft: [...filesLeft] }, bundle: { commits: 2 } }, b)
      w.answers.bundle.push('ok')
      w.answers.finish.push('ok')
    }
    expect(await w.run()).toBeNull()
    expect(w.delivered).toEqual(['j-aaaaaa', 'j-bbbbbb with commits'])
  })
  test('a restarted worker picks up where it was (nothing is in memory); the pauses stop growing at their cap', async () => {
    const w = await outbox()
    await keepForLater(w.home, { id: 'j-bbbbbb', jobKey: 'k2', enrollment: 'e1', at: w.clock.t, body: { status: 'failed', result: 'no' } })
    for (let i = 0; i < 12; i++) { await w.run(); w.clock.t += 3600_000 }
    const e = JSON.parse(await readFile(join(outboxDir(w.home), 'j-bbbbbb.json'), 'utf8')) as LateEntry
    expect(e.tries).toBe(12)
    expect(e.nextAt - (w.clock.t - 3600_000)).toBe(30 * 60_000)
    const again = await outbox()
    w.answers.finish.push('ok')
    // A second process on the same home (the worker restarted): it reads the entry from disk.
    const r = await deliverLate({ home: w.home, enrollment: 'e1', send: { bundle: async () => 'ok', finish: async () => 'ok' }, now: () => w.clock.t, log: () => {}, delivered: async id => { again.delivered.push(id) } })
    expect(r).toBeNull()
    expect(again.delivered).toEqual(['j-bbbbbb'])
  })
  test('a refusal that says the job is over, or a revoked worker, ends the trying; the kept checkout is not touched', async () => {
    const w = await outbox()
    await keepForLater(w.home, { id: 'j-cccccc', jobKey: 'k3', enrollment: 'e1', at: w.clock.t, body: { status: 'done' } })
    await keepForLater(w.home, { id: 'j-dddddd', jobKey: 'k4', enrollment: 'e1', at: w.clock.t, body: { status: 'done' } })
    w.answers.finish.push('over', 'revoked')
    expect(await w.run()).toBeNull()
    expect(w.delivered).toEqual([])
    expect(await readdir(outboxDir(w.home)).catch(() => [])).toEqual([])
    expect(w.logs.filter(l => l.includes('refused its late end')).length).toBe(1)
    expect(w.logs.filter(l => l.includes('revoked; every kept end is deleted')).length).toBe(1)
  })
  test('after 24 hours nothing more is sent', async () => {
    const w = await outbox()
    await keepForLater(w.home, { id: 'j-eeeeee', jobKey: 'k5', enrollment: 'e1', at: w.clock.t, body: { status: 'done' } })
    w.clock.t += LATE_DELIVERY_MS + 1
    expect(await w.run()).toBeNull()
    expect(w.calls).toEqual([])
    expect(await readdir(outboxDir(w.home))).toEqual([])
  })
  test('the owner pausing the worker drops what was kept to send', async () => {
    const w = await outbox()
    await keepForLater(w.home, { id: 'j-ffffff', jobKey: 'k6', enrollment: 'e1', at: w.clock.t, body: { status: 'done' } })
    await setWorkerPaused(w.home, true)
    expect(await readdir(outboxDir(w.home)).catch(() => [])).toEqual([])
    await setWorkerPaused(w.home, false)
  })
  test('what an answer means: a repeat of the commits goes on to the end; a 5xx is tried again; any other refusal is over', () => {
    expect(lateAnswerOf(200, 'finish')).toBe('ok')
    expect(lateAnswerOf(409, 'bundle')).toBe('ok')
    expect(lateAnswerOf(409, 'finish')).toBe('over')
    expect(lateAnswerOf(403, 'bundle')).toBe('over')
    expect(lateAnswerOf(404, 'finish')).toBe('over')
    expect(lateAnswerOf(503, 'finish')).toBe('retry')
    expect(lateAnswerOf(429, 'bundle')).toBe('retry')
    expect(outboxBundle('/h', 'j-abcdef')).toBe(join('/h', 'worker', 'outbox', 'j-abcdef.bundle'))
  })
})

describe('a job on the worker whose end does not get through (rules 4, 5, 7)', () => {
  /** Run one Agent SDK job with a stand-in child; the link's finish fails as the primary would when it is starved. */
  async function run(o: { late?: true; finish: JobLink['finish'] }) {
    const home = await mkdtemp(join(tmpdir(), 'syai-late-run-'))
    const scratch = await mkdtemp(join(tmpdir(), 'syai-late-scratch-'))
    const child = join(scratch, 'fake-sdk')
    await writeFile(child, `#!/bin/bash
cat > /dev/null
echo '{"type":"system","subtype":"init","model":"claude-example-1","mcp_servers":[],"plugins":[],"tools":["Bash"],"skills":[],"slash_commands":[],"agents":[],"sandbox_enabled":true,"permissionMode":"dontAsk","apiKeySource":"apiKeyHelper","claude_code_version":"2.1.337"}'
echo '{"type":"result","subtype":"success","is_error":false,"result":"Fixed it.","total_cost_usd":0.01,"usage":{"input_tokens":10,"output_tokens":5}}'
`)
    await chmod(child, 0o755)
    let kept = 0
    const link: JobLink = { report: async () => ({ cancel: false }), finish: o.finish }
    const d = {
      home, tailnet: {} as never, claudeBin: '/bin/true', userHome: scratch, botDirs: [], toolServer: null,
      env: { PATH: process.env.PATH, HOME: scratch }, jobSdk: [child], apiKey: async () => ({ key: 'sk-ant-fake-example-key-0003', from: 'this computer' }),
      beat: () => () => {}, log: () => {}, lateKept: () => { kept++ }, lateEnrollment: 'e1',
    } as unknown as RunDeps
    const payload: WorkerJobPayload = { id: 'j-late00001', prompt: 'fix it', timeoutSec: 60, jobKey: 'key-1', runner: 'agent-sdk', ...(o.late ? { late: true as const } : {}) }
    expect(await runJob(payload, link, d, () => {})).toBe('ok')
    return { home, kept }
  }
  test('a primary that takes ends late: the end is kept in the outbox, with its key, and the delivery loop is woken', async () => {
    const r = await run({ late: true, finish: async () => { throw new Error('the primary answered 503') } })
    expect(r.kept).toBe(1)
    const e = JSON.parse(await readFile(join(outboxDir(r.home), 'j-late00001.json'), 'utf8')) as LateEntry
    expect(e).toMatchObject({ id: 'j-late00001', jobKey: 'key-1', tries: 0, body: { status: 'done', result: 'Fixed it.' } })
  })
  test('an older primary (no late word): nothing is kept to send, as before', async () => {
    const r = await run({ finish: async () => { throw new Error('the primary answered 503') } })
    expect(r.kept).toBe(0)
    expect(await readdir(outboxDir(r.home)).catch(() => [])).toEqual([])
  })
  test('an end that gets through keeps nothing', async () => {
    const r = await run({ late: true, finish: async () => {} })
    expect(r.kept).toBe(0)
    expect(await readdir(outboxDir(r.home)).catch(() => [])).toEqual([])
  })
})

// ------------------------------------------------------------------ after the security review

describe('kept work goes only to the primary it belongs to (review 1, 7)', () => {
  const PA = { nodeId: 'npa', userId: 'u1', tagged: false, name: 'demo-host', hostname: 'demo-host', ips: ['100.64.0.1'] }
  const PB = { nodeId: 'npb', userId: 'u1', tagged: false, name: 'demo-other', hostname: 'demo-other', ips: ['100.64.0.6'] }
  const WK = { nodeId: 'nwk', userId: 'u1', tagged: false, name: W, hostname: W, ips: ['100.64.0.2'] }
  const tnet = (self: typeof PA, peers: (typeof PA)[]) => ({ whois: async (ip: string) => [self, ...peers].find(n => n.ips.includes(ip)) ?? null, status: async () => ({ self, peers }) })
  const tick = (ms: number) => new Promise<void>(r => setTimeout(r, Math.min(ms, 5)))

  /** A primary reached over a fake network (its gate and routes, called in-process): no port. */
  async function fakePrimary(self: typeof PA) {
    const home = await mkdtemp(join(tmpdir(), 'syai-late-p-'))
    const dir = authDir(home)
    await mkdir(dir, { recursive: true })
    const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null })
    const identify = createNodeIdentifier(tnet(self, [WK]))
    const gate = createGate({
      authDirPath: dir, peerAccess: { trustLoopback: true }, loginOnly: { cidrs: [] }, verifyHost: async () => ({ kind: 'unknown' }),
      verifyWorker: createWorkerVerifier(dir, identify, { log: () => {} }), tokenOf: () => undefined, logRefusal: () => {}, log: () => {},
    })
    const reached: string[] = []
    const down = { finish: false }
    const net = async (url: string, init?: RequestInit) => {
      const req = new Request(url, init)
      const u = new URL(req.url)
      reached.push(`${req.method} ${u.pathname}`)
      if (down.finish && /\/(finish|bundle)$/.test(u.pathname)) return new Response('starved', { status: 503 })
      const g = await gate(req, u, '100.64.0.2')
      if ('response' in g) return g.response
      return (await jobRoutes(req, u, { ...g, peerIp: '100.64.0.2' }, { seeyouraiHome: home, jobs, identify, log: () => {} } as never)) ?? new Response('not found', { status: 404 })
    }
    const { cert, pin } = await ensureWorkerCert(dir)
    const probe = async (_url: string, want: string) => (want === pin ? { cert } : { error: 'wrong pin' })
    const link = async () => {
      const inv = await createInvite(dir, W, Date.now())
      if (!inv.ok) throw new Error(inv.error)
      return formatJoinLink({ url: `https://${self.ips[0]}:4303`, pin, token: inv.token, name: W })
    }
    return { home, jobs, net, probe, link, reached, down }
  }

  test('leave A, join B: what was kept for A is never sent to B, by the real join, leave and worker loop', async () => {
    const a = await fakePrimary(PA)
    const b = await fakePrimary(PB)
    const home = await mkdtemp(join(tmpdir(), 'syai-late-w-'))
    const scratch = await mkdtemp(join(tmpdir(), 'syai-late-ws-'))
    const child = join(scratch, 'fake-sdk')
    await writeFile(child, `#!/bin/bash
cat > /dev/null
echo '{"type":"system","subtype":"init","model":"claude-example-1","mcp_servers":[{"name":"job","status":"connected"}],"plugins":[],"tools":["Bash"],"skills":[],"slash_commands":[],"agents":[],"sandbox_enabled":true,"permissionMode":"dontAsk","apiKeySource":"apiKeyHelper","claude_code_version":"2.1.337"}'
echo '{"type":"result","subtype":"success","is_error":false,"result":"Fixed it for A.","total_cost_usd":0.01,"usage":{"input_tokens":10,"output_tokens":5}}'
`)
    await chmod(child, 0o755)
    const wnet = tnet(WK, [PA, PB])
    const toA = async (url: string, init?: RequestInit) => (new URL(url).hostname === '100.64.0.1' ? a.net(url, init) : b.net(url, init))
    expect(await joinPrimary(await a.link(), { home, tailnet: wnet, fetch: toA as never, probe: a.probe })).toMatchObject({ ok: true })
    const made = await a.jobs.create({ worker: W, prompt: 'fix it', runner: 'agent-sdk' })
    if (!made.ok) throw new Error(made.error)
    a.down.finish = true
    const deps = { home, tailnet: wnet, botDirs: [], env: { PATH: process.env.PATH, HOME: scratch }, userHome: scratch, claudeBin: '/bin/true', jobSdk: [child], apiKey: async () => ({ key: 'sk-ant-fake-example-key-0004', from: 'this computer' }), pause: tick, log: () => {}, waitS: 0 }
    const ac = new AbortController()
    const runA = runWorker({ ...deps, fetch: toA as never, signal: ac.signal } as never)
    const entry = join(outboxDir(home), `${made.job.id}.json`)
    let kept = ''
    for (let i = 0; i < 1000 && !kept; i++) { kept = await readFile(entry, 'utf8').catch(() => ''); if (!kept) await new Promise(r => setTimeout(r, 10)) }
    ac.abort()
    await runA
    expect(kept).toContain('Fixed it for A.')
    expect(await leavePrimary(home)).toBe(true)
    expect(await readdir(outboxDir(home)).catch(() => [])).toEqual([])
    expect(await joinPrimary(await b.link(), { home, tailnet: wnet, fetch: b.net as never, probe: b.probe })).toMatchObject({ ok: true })
    // An older process (still serving A) wrote its end after the join: it carries A's enrollment, and is dropped unsent.
    await mkdir(outboxDir(home), { recursive: true })
    await writeFile(entry, JSON.stringify({ ...JSON.parse(kept), nextAt: 0 }))
    const ac2 = new AbortController()
    const runB = runWorker({ ...deps, fetch: b.net as never, signal: ac2.signal } as never)
    for (let i = 0; i < 500 && b.reached.filter(r => r.endsWith('/api/worker/next')).length < 2; i++) await new Promise(r => setTimeout(r, 10))
    ac2.abort()
    await runB
    expect(b.reached.filter(r => r.includes(made.job.id))).toEqual([])
    expect(b.reached.filter(r => r.endsWith('/api/worker/next')).length).toBeGreaterThan(0)
    expect(await readdir(outboxDir(home)).catch(() => [] as string[])).not.toContain(`${made.job.id}.json`)
  }, 30_000)

  test('resuming a paused worker clears the outbox too; starting one that was not paused keeps what it still has to send', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-late-resume-'))
    const put = async () => { await mkdir(outboxDir(home), { recursive: true }); await writeFile(join(outboxDir(home), 'j-abcdef.json'), '{}') }
    await put()
    await setWorkerPaused(home, false) // `worker start` after a lost connection
    expect(await readdir(outboxDir(home))).toEqual(['j-abcdef.json'])
    await setWorkerPaused(home, true)
    await put() // a job the pause stopped kept its end after it
    await setWorkerPaused(home, false)
    expect(await readdir(outboxDir(home)).catch(() => [])).toEqual([])
  })
})

describe('the older append to a done job (review 2)', () => {
  /** A job that called done, then ran past its timeout: the primary ended it done with the summary, before the worker's own end. */
  async function doneEarly(o: { trusted?: boolean } = {}) {
    const p = await primary()
    if (o.trusted) await saveTrustedComputers(p.home, [W], { [W]: p.enrollment })
    const made = await p.jobs.create({ worker: W, prompt: 'do it', timeoutSec: 60 })
    if (!made.ok) throw new Error(made.error)
    const got = (await p.jobs.claimNext(W, 0, 1, { late: true }, p.enrollment))!
    const j = { id: got.job.id, key: got.jobKey }
    await p.jobs.report(j.id, W, j.key, 1, [])
    await p.jobs.tool(j.id, W, j.key, { tool: 'done', summary: 'Checked the garden.' })
    for (let i = 0; i < 6; i++) { p.clock.t += 30_000; await p.jobs.report(j.id, W, j.key, 2 + i, []); await p.jobs.sweepAll() }
    expect((await p.jobs.get(j.id))).toMatchObject({ status: 'done', result: 'Checked the garden.' })
    return { p, j }
  }
  const fin = { status: 'done', result: 'All watered.' }
  test('it is kept for: the model\'s final words after done, sent by the worker with the key, once', async () => {
    const { p, j } = await doneEarly()
    expect(await p.jobs.finish(j.id, W, j.key, fin, p.enrollment)).toMatchObject({ ok: true })
    expect((await p.jobs.get(j.id))!.result).toBe('Checked the garden.\n\nAll watered.')
    expect(await p.jobs.finish(j.id, W, j.key, { status: 'done', result: 'And more.' }, p.enrollment)).toMatchObject({ ok: false })
    expect((await p.jobs.get(j.id))!.result).toBe('Checked the garden.\n\nAll watered.')
  })
  test('no key, a wrong key, another enrollment under the same name: refused', async () => {
    const { p, j } = await doneEarly()
    expect(await p.jobs.finish(j.id, W, null, fin, p.enrollment)).toMatchObject({ ok: false })
    expect(await p.jobs.finish(j.id, W, 'forged', fin, p.enrollment)).toMatchObject({ ok: false })
    await writeWorkers(p.home, [{ name: W, secret: 'enrol-2' }])
    expect(await p.jobs.finish(j.id, W, j.key, fin, await digest('enrol-2'))).toMatchObject({ ok: false })
    expect((await p.jobs.get(j.id))!.result).toBe('Checked the garden.')
  })
  test('a job claimed before claims were recorded: the key and an enrollment that is this worker\'s now', async () => {
    const { p, j } = await doneEarly()
    const f = join(p.home, 'jobs', `${j.id}.json`)
    const { claimedBy: _c, ...old } = JSON.parse(await readFile(f, 'utf8')) as Job
    await writeFile(f, JSON.stringify(old))
    const jobs = p.make()
    expect(await jobs.finish(j.id, W, null, fin, p.enrollment)).toMatchObject({ ok: false })
    expect(await jobs.finish(j.id, W, j.key, fin, await digest('enrol-9'))).toMatchObject({ ok: false })
    expect(await jobs.finish(j.id, W, j.key, fin)).toMatchObject({ ok: false })
    expect(await jobs.finish(j.id, W, j.key, fin, p.enrollment)).toMatchObject({ ok: true })
    expect((await jobs.get(j.id))!.result).toBe('Checked the garden.\n\nAll watered.')
  })
  test('never after 24 hours', async () => {
    const { p, j } = await doneEarly()
    p.clock.t += LATE_DELIVERY_MS + 1
    expect(await p.jobs.finish(j.id, W, j.key, fin, p.enrollment)).toMatchObject({ ok: false })
  })
  test('a computer the owner stopped trusting since: refused; still trusted: taken', async () => {
    const { p, j } = await doneEarly({ trusted: true })
    expect((await p.jobs.get(j.id))!.claimedBy).toMatchObject({ trusted: true })
    await saveTrustedComputers(p.home, [])
    expect(await p.jobs.finish(j.id, W, j.key, fin, p.enrollment)).toMatchObject({ ok: false })
    expect((await p.jobs.get(j.id))!.result).toBe('Checked the garden.')
    const kept = await doneEarly({ trusted: true })
    expect(await kept.p.jobs.finish(kept.j.id, W, kept.j.key, fin, kept.p.enrollment)).toMatchObject({ ok: true })
  })
  test('never on a job delivered late', async () => {
    const p = await primary()
    const j = await claimed(p)
    p.clock.t += HEARTBEAT_LOST_MS + 1
    await p.jobs.sweepAll()
    expect(await p.jobs.finish(j.id, W, j.key, { status: 'done', result: 'Fixed.' }, p.enrollment)).toMatchObject({ ok: true })
    expect(await p.jobs.finish(j.id, W, null, { status: 'done', result: 'Sneaked in.' })).toMatchObject({ ok: false })
    expect(await p.jobs.finish(j.id, W, j.key, { status: 'done', result: 'Sneaked in.' }, p.enrollment)).toMatchObject({ ok: false })
    expect((await p.jobs.get(j.id))!.result).toBe('Fixed.')
  })
})

describe('cancelling a job that waits for its late end declines it (review 3)', () => {
  test('the owner: the window goes, a plain line in its log, and the later delivery is refused', async () => {
    const p = await primary()
    const j = await claimed(p)
    p.clock.t += HEARTBEAT_LOST_MS + 1
    await p.jobs.sweepAll()
    const owner = { access: 'full', via: 'session', signIn: true }
    const res = await jobRoutes(new Request(`http://x/api/jobs/${j.id}/cancel`, { method: 'POST', body: '{}' }), new URL(`http://x/api/jobs/${j.id}/cancel`), owner as never, { seeyouraiHome: p.home, jobs: p.jobs, identify: async () => null, now: () => p.clock.t } as never)
    expect(res!.status).toBe(200)
    const after = (await p.jobs.get(j.id))!
    expect(after.lost).toBeUndefined()
    expect(after.reason).not.toContain('delivered by itself')
    // The card was told the work would still come; its last note now says it will not.
    expect((await notes(p)).split('\n---\n').at(-1)).toContain('its late delivery was cancelled')
    const ev = await p.jobs.events(j.id, 0)
    expect(ev!.events.some(e => e.type === 'progress' && e.text.includes('late delivery') && e.text.includes('declined'))).toBe(true)
    expect(await p.jobs.finish(j.id, W, j.key, { status: 'done', result: 'late' }, p.enrollment)).toMatchObject({ ok: false })
  })
  test('the agent that started it, the same', async () => {
    const p = await primary()
    const made = await p.jobs.create({ worker: W, prompt: 'go', allowHosts: ['example.com'], startedBy: 'helperbot', agent: 'helperbot' } as never)
    if (!made.ok) throw new Error(made.error)
    const got = (await p.jobs.claimNext(W, 0, 1, { late: true }, p.enrollment))!
    p.clock.t += HEARTBEAT_LOST_MS + 1
    await p.jobs.sweepAll()
    expect((await p.jobs.get(got.job.id))!.lost).toBeDefined()
    const bot = { via: 'loopback' }
    const res = await jobRoutes(new Request(`http://x/api/jobs/${got.job.id}/cancel`, { method: 'POST', body: JSON.stringify({ bot: 'helperbot' }) }), new URL(`http://x/api/jobs/${got.job.id}/cancel`), bot as never, { seeyouraiHome: p.home, jobs: p.jobs, identify: async () => null, now: () => p.clock.t } as never)
    expect(res!.status).toBe(200)
    expect((await p.jobs.get(got.job.id))!.lost).toBeUndefined()
    expect(await p.jobs.finish(got.job.id, W, got.jobKey, { status: 'done', result: 'late' }, p.enrollment)).toMatchObject({ ok: false })
  })
})

describe('a primary that sleeps past a job\'s timeout (review 4, 10)', () => {
  async function longSleep() {
    const p = await primary({ loopMs: 15_000 })
    await p.jobs.sweepAll()
    const made = await p.jobs.create({ worker: W, prompt: 'go', allowHosts: ['example.com'], timeoutSec: 600 })
    if (!made.ok) throw new Error(made.error)
    const got = (await p.jobs.claimNext(W, 0, 1, { late: true }, p.enrollment))!
    await p.jobs.report(got.job.id, W, got.jobKey, 1, [])
    for (let i = 0; i < 20; i++) { p.clock.t += 15_000; await p.jobs.report(got.job.id, W, got.jobKey, 2 + i, []); await p.jobs.sweepAll() }
    // Asleep 20 minutes: the job's 10 minutes ran out meanwhile.
    p.clock.t += 20 * 60_000
    await p.jobs.sweepAll()
    return { p, id: got.job.id, key: got.jobKey }
  }
  test('not timed out before the worker is heard from; silent, it is lost (with its late window)', async () => {
    const { p, id, key } = await longSleep()
    expect((await p.jobs.get(id))).toMatchObject({ status: 'running' })
    expect((await p.jobs.get(id))!.cancelRequested).toBeUndefined()
    for (let i = 0; i < 5; i++) { p.clock.t += 15_000; await p.jobs.sweepAll() }
    expect((await p.jobs.get(id))).toMatchObject({ status: 'failed', reason: KEPT_REASON + NOT_AGAIN, lost: { enrollment: p.enrollment } })
    expect(await p.jobs.finish(id, W, key, { status: 'done', result: 'Finished in time, there.' }, p.enrollment)).toMatchObject({ ok: true, job: { status: 'done' } })
  })
  test('heard from and still running past its timeout: timed out as before', async () => {
    const { p, id, key } = await longSleep()
    await p.jobs.report(id, W, key, 100, [])
    await p.jobs.sweepAll()
    expect((await p.jobs.get(id))).toMatchObject({ cancelRequested: true, timedOut: true })
  })
  test('the pure sweep: never longer than the timeout plus one window', () => {
    const job = { id: 'j-abcdef', worker: W, prompt: 'x', status: 'running', createdAt: T0, claimedAt: T0, beatAt: T0 + 500_000, timeoutSec: 600, seq: 1, events: 0, eventBytes: 0, jobKeyHash: 'h', lateOk: true } as Job
    const back = T0 + 1_200_000
    expect(sweep(job, back + 1000, true, null, back).cancelRequested).toBeUndefined()
    expect(sweep(job, back + HEARTBEAT_LOST_MS + 1, true, null, back).status).toBe('failed')
    expect(sweep({ ...job, beatAt: back + 1 }, back + 2000, true, null, back).cancelRequested).toBe(true)
  })
  test('a primary that restarts again and again does not hold a silent job for ever: it is lost, and can still deliver late', async () => {
    const p = await primary({ loopMs: 15_000 })
    const j = await claimed(p)
    let jobs = p.jobs
    const until = T0 + 30 * 60_000 + HELD_MAX_MS + 2 * 60_000 // the 30 minutes it may run, the hour it may be held, two minutes
    while (p.clock.t < until) { p.clock.t += 30_000; jobs = p.make(); await jobs.sweepAll() }
    expect((await jobs.get(j.id))).toMatchObject({ status: 'failed', reason: KEPT_REASON + NOT_AGAIN })
    expect(await jobs.finish(j.id, W, j.key, { status: 'done', result: 'Done there.' }, p.enrollment)).toMatchObject({ ok: true, job: { status: 'done' } })
  })
  test('a clock that goes back lowers the primary\'s own mark; the job\'s end time is when it was lost', async () => {
    const p = await primary({ loopMs: 15_000 })
    await p.jobs.sweepAll()
    const j = await claimed(p)
    // Asleep ten minutes: a fresh window from when it is back. Then its clock is set back nine minutes.
    p.clock.t += 10 * 60_000
    await p.jobs.sweepAll()
    p.clock.t -= 9 * 60_000
    for (let i = 0; i < 6; i++) { p.clock.t += 15_000; await p.jobs.sweepAll() }
    const lost = (await p.jobs.get(j.id))!
    expect(lost).toMatchObject({ status: 'failed', reason: KEPT_REASON + NOT_AGAIN })
    const lostAt = lost.lost!.at
    p.clock.t += 3600_000
    const r = await p.jobs.finish(j.id, W, j.key, { status: 'done', result: 'ok' }, p.enrollment)
    expect(r).toMatchObject({ ok: true, job: { endedAt: lostAt, deliveredLate: p.clock.t } })
  })
})

describe('who the job was given to is recorded when it is claimed (review 5)', () => {
  test('a worker enrolled again under its name between claim and loss cannot deliver', async () => {
    const p = await primary()
    const j = await claimed(p)
    await writeWorkers(p.home, [{ name: W, secret: 'enrol-2' }])
    p.clock.t += HEARTBEAT_LOST_MS + 1
    await p.jobs.sweepAll()
    expect(await p.jobs.finish(j.id, W, j.key, { status: 'done', result: 'x' }, await digest('enrol-2'))).toMatchObject({ ok: false })
  })
  test('trusted when claimed, untrusted before it was lost: refused', async () => {
    const p = await primary()
    await saveTrustedComputers(p.home, [W], { [W]: p.enrollment })
    const j = await claimed(p)
    await saveTrustedComputers(p.home, [])
    p.clock.t += HEARTBEAT_LOST_MS + 1
    await p.jobs.sweepAll()
    expect(await p.jobs.finish(j.id, W, j.key, { status: 'done', result: 'x' }, p.enrollment)).toMatchObject({ ok: false })
  })
})

describe('the outbox keeps itself small (review 6)', () => {
  test('torn or unmatched files older than a day go; younger ones and other names stay; never through a symlink', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-late-tidy-'))
    const dir = outboxDir(home)
    await mkdir(dir, { recursive: true })
    const outside = await mkdtemp(join(tmpdir(), 'syai-late-outside-'))
    await writeFile(join(outside, 'precious.json'), JSON.stringify({ id: 'j-sym001', jobKey: 'k', at: Date.now(), body: { status: 'done' }, tries: 0, nextAt: 0 }))
    const old = new Date(Date.now() - LATE_DELIVERY_MS - 60_000)
    for (const n of ['j-torn01.json', 'j-orph01.bundle', 'notes.txt']) { await writeFile(join(dir, n), 'x'); await utimes(join(dir, n), old, old) }
    await writeFile(join(dir, 'j-torn02.json'), 'x')
    await symlink(join(outside, 'precious.json'), join(dir, 'j-sym001.json'))
    const sent: string[] = []
    await deliverLate({ home, enrollment: 'e1', send: { bundle: async (e: LateEntry) => { sent.push(e.id); return 'ok' as const }, finish: async (e: LateEntry) => { sent.push(e.id); return 'ok' as const } }, now: () => Date.now(), log: () => {}, delivered: async () => {} } as never)
    const left = await readdir(dir)
    expect(left).not.toContain('j-torn01.json')
    expect(left).not.toContain('j-orph01.bundle')
    expect(left).toContain('j-torn02.json')
    expect(left).toContain('notes.txt')
    expect(sent).toEqual([])
    expect(await readFile(join(outside, 'precious.json'), 'utf8')).toContain('j-sym001')
  })
  test('at most OUTBOX_MAX entries: the oldest go first', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-late-cap-'))
    const now = Date.now()
    for (let i = 0; i < OUTBOX_MAX + 3; i++) await keepForLater(home, { id: `j-cap${String(i).padStart(3, '0')}`, jobKey: 'k', enrollment: 'e1', at: now - (OUTBOX_MAX + 3 - i) * 1000, body: { status: 'done' } } as never)
    await deliverLate({ home, enrollment: 'e1', send: { bundle: async () => 'retry', finish: async () => 'retry' }, now: () => now, log: () => {}, delivered: async () => {} } as never)
    const left = (await readdir(outboxDir(home))).filter(n => n.endsWith('.json')).sort()
    expect(left).toHaveLength(OUTBOX_MAX)
    expect(left[0]).toBe('j-cap003.json')
  })
})

describe('the worker\'s calls (review 8, 9)', () => {
  test('a revoked worker\'s commits are refused, not tried again', async () => {
    const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
    const primaryFile: PrimaryFile = { url: 'https://100.64.0.1:4303', pin: spkiPin(cert), cert, token: 'syaw_example', privateKey: newWorkerKeys().privateKey, primaryNodeId: 'np', name: W, joinedAt: 0 }
    const dir = await mkdtemp(join(tmpdir(), 'syai-late-rev-'))
    await writeFile(join(dir, 'b.bundle'), 'B')
    const link = primaryLink(primaryFile, { id: 'j-rev001', prompt: 'x', timeoutSec: 60, jobKey: 'k' }, { fetch: (async () => Response.json({ error: 'revoked', revoked: true }, { status: 401 })) as never })
    const r = await link.sendBundle!({ file: join(dir, 'b.bundle'), commits: 1 })
    expect(r).toMatchObject({ ok: false })
    expect((r as { retry?: true }).retry).toBeUndefined()
  })
  test('stopping the worker aborts a late upload in progress', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-late-stop-'))
    const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
    const file: PrimaryFile = { url: 'https://100.64.0.1:4303', pin: spkiPin(cert), cert, token: 'syaw_example', privateKey: newWorkerKeys().privateKey, primaryNodeId: 'np', name: W, joinedAt: 0 }
    await mkdir(join(home, 'worker'), { recursive: true })
    await writeFile(primaryPath(home), JSON.stringify(file))
    await keepForLater(home, { id: 'j-stop01', jobKey: 'k', enrollment: lateEnrollment(file), at: Date.now(), body: { status: 'done' } } as never)
    let started = false
    let aborted = false
    const f = async (url: string, init?: RequestInit) => {
      await new Promise(r => setTimeout(r, 1))
      if (new URL(url).pathname.endsWith('/finish')) {
        started = true
        return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')) }))
      }
      return new Response(null, { status: 204 })
    }
    const node = (nodeId: string, ip: string) => ({ nodeId, userId: 'u1', tagged: false, name: 'x', hostname: 'x', ips: [ip] })
    const nodes = [node('nw', '100.64.0.2'), node('np', '100.64.0.1')]
    const net = { whois: async (ip: string) => nodes.find(n => n.ips.includes(ip)) ?? null, status: async () => ({ self: nodes[0], peers: [nodes[1]] }) }
    const ac = new AbortController()
    const done = runWorker({ home, tailnet: net as never, fetch: f as never, botDirs: [], env: {}, userHome: home, pause: (ms: number) => new Promise<void>(r => setTimeout(r, Math.min(ms, 5))), log: () => {}, waitS: 0, signal: ac.signal })
    let out: unknown = null
    void done.then(o => { out = o })
    for (let i = 0; i < 300 && !started && !out; i++) await new Promise(r => setTimeout(r, 10))
    expect(out).toBeNull()
    expect(started).toBe(true)
    ac.abort()
    const t = Date.now()
    await done
    expect(aborted).toBe(true)
    expect(Date.now() - t).toBeLessThan(5000)
  })
})
