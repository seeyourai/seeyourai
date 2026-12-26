// A job sent to a computer that cannot reach its repo's host (src/workers/job-reach-move.ts, repo.ts isNoConnection, repo-access.ts): it
// goes to another computer, once. To rule out: a job moved for a fault that would follow it (no permission, no such repo), a job that
// goes round and round, a reviewer on a computer the owner does not trust, and a computer left out for longer than its fault lasts.
// Invented names, temp homes, a clock the test moves, no network and no ports. bun test tests/job-reach.test.ts
import { beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { copiesWorld, git } from './helpers/copies.ts'
import { A, B, LOOP, MIN, rig } from './helpers/job-rig.ts'
import { mkdtemp } from './tmp.ts'
import { authDir } from '../src/access/auth-store.ts'
import { forgetBots, setBoardsRoot } from '../src/board/spaces.ts'
import { placeReviewer } from '../src/workers/job-helper-start.ts'
import { moveWaitingJobs } from '../src/workers/job-queue-move.ts'
import { moveOnUnreachable } from '../src/workers/job-reach-move.ts'
import { cleanEvent, moveUnreached, newJob, queuedUntil, reachMovable, waitingMovable, type Job } from '../src/workers/job-store.ts'
import { createLocalJobRunner } from '../src/workers/local-jobs-service.ts'
import { LOCAL_WORKER, saveLocalJobs } from '../src/workers/local-jobs.ts'
import { unreachableWords } from '../src/workers/lost-words.ts'
import { cannotReach, noteHostReach, noteRepoAccess, UNREACHABLE_MS, UNREADABLE_MS, unreachableFrom } from '../src/workers/repo-access.ts'
import { HostUnreachable, isNoConnection, prepareJobWorktree, type GitExec } from '../src/workers/repo.ts'
import { saveTrustedComputers } from '../src/workers/trusted-computers.ts'
import { repoHost } from '../src/workers/trusted-repos.ts'
import { runWorkerCli } from '../src/workers/worker-cli.ts'
import { runJob } from '../src/workers/worker-run-job.ts'
import { consumeInvite, createInvite, loadWorkers, setWorkerAutoRoute, setWorkerSlots } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import type { JobLink } from '../src/workers/worker-types.ts'

beforeEach(() => { setBoardsRoot(null); forgetBots() })

const HOST = 'git.example.com'
const REPO = `git@${HOST}:demo/widgets.git`
const TAIL = '\r\nfatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.\n'
const NO_NAME = `ssh: Could not resolve hostname ${HOST}: Temporary failure in name resolution`
const WORDS = `git fetch failed: ${NO_NAME} / fatal: Could not read from remote repository.`
/** The end report of a worker that got no connection; an older one sends the same without the field. */
const old = { status: 'failed', result: WORDS, reason: WORDS, exitCode: null }
const cut = { ...old, unreachable: true }
type Rig = Awaited<ReturnType<typeof rig>>
const lands = (r: Rig, w: string, j: { id: string; key: string }, body: object = cut) => r.send(w, j.id, 'finish', j.key, body)
/** Nothing runs on this computer: demo-linux and demo-mac are all there is. */
const noLocal = (r: Rig) => saveLocalJobs(r.home, { enabled: true, autoRoute: false })
const again = async (r: Rig, w: string) => { const t = (await r.take(w))!; await r.beat(w, t.id, t.jobKey, 1); return { id: t.id, key: t.jobKey, prompt: t.prompt } }

describe('what git and ssh say', () => {
  const ssh = (why: string) => `ssh: connect to host ${HOST} port 22: ${why}${TAIL}`
  const https = (why: string) => `Cloning into bare repository '/tmp/x'...\nfatal: unable to access 'https://${HOST}/demo/widgets/': ${why}\n`
  test('no connection, on macOS and Linux, over ssh and https', () => {
    for (const text of [
      `${NO_NAME}${TAIL}`,
      `ssh: Could not resolve hostname ${HOST}: Name or service not known${TAIL}`,
      `ssh: Could not resolve hostname ${HOST}: nodename nor servname provided, or not known${TAIL}`,
      ...['Connection refused', 'Connection timed out', 'Operation timed out', 'No route to host', 'Network is unreachable', 'Network is down', 'Host is down', "Can't assign requested address", 'Cannot assign requested address'].map(ssh),
      `banner exchange: Connection to 192.0.2.1 port 22: Operation timed out${TAIL}`,
      https(`Recv failure: Operation timed out`),
      `Connection timed out during banner exchange\r\nConnection to 192.0.2.1 port 22 timed out${TAIL}`,
      `kex_exchange_identification: read: Operation timed out${TAIL}`,
      https(`Could not resolve host: ${HOST}`),
      https('Could not resolve proxy: proxy.example.com'),
      https(`Failed to connect to ${HOST} port 443 after 2 ms: Couldn't connect to server`),
      https(`Failed to connect to ${HOST} port 443 after 75002 ms: Could not connect to server`),
      https(`Failed to connect to ${HOST} port 443: Connection refused`),
      https(`Failed to connect to ${HOST} port 443: No route to host`),
      https('Connection timed out after 300001 milliseconds'),
    ]) expect([text, isNoConnection(text)]).toEqual([text, true])
  })
  test('a host that answered, or a fault of this computer\'s own rules, is none', () => {
    for (const text of [
      `git@${HOST}: Permission denied (publickey).${TAIL}`,
      `ERROR: Repository not found.${TAIL}`,
      `Host key verification failed.${TAIL}`,
      `remote: Repository not found.\n${https(`repository 'https://${HOST}/demo/widgets/' not found`)}`,
      `fatal: repository 'https://${HOST}/demo/widgets/' not found\n`,
      `fatal: Authentication failed for 'https://${HOST}/demo/widgets/'\n`,
      `fatal: could not read Username for 'https://${HOST}': terminal prompts disabled\n`,
      https('The requested URL returned error: 403'), https('The requested URL returned error: 503'),
      https('SSL certificate problem: certificate has expired'),
      https(`Failed to connect to ${HOST} port 443: Permission denied`),
      ssh('Permission denied'), ssh('Operation not permitted'),
      `fatal: couldn't find remote ref refs/heads/nope\n`,
      `kex_exchange_identification: Connection closed by remote host${TAIL}`,
      // The words of a server, or in a repo's own name, are not ssh's or git's.
      `remote: ssh: Could not resolve hostname ${HOST}: x\nfatal: early EOF\n`,
      `fatal: unable to access 'https://${HOST}/demo/Could not resolve host: x/': The requested URL returned error: 404\n`,
    ]) expect([text, isNoConnection(text)]).toEqual([text, false])
  })
  test('the host, however the repo is written; a local path has none', () => {
    expect([REPO, `https://user:x@${HOST}/a/b`, `ssh://git@${HOST}:2222/a/b`, `https://Git.Example.com:8443/a/b`].map(repoHost)).toEqual([HOST, HOST, HOST, HOST])
    expect(['/srv/repo', 'file:///srv/repo', 'https://'].map(repoHost)).toEqual([null, null, null])
  })
})

describe('the worker', () => {
  const failing = (stderr: string, code = 128): GitExec => async cmd => cmd.includes('clone') ? { code, stdout: '', stderr } : { code: 0, stdout: '', stderr: '' }
  const ends = async (stderr: string, id: string, code?: number) => {
    const user = await realpath(await mkdtemp(join(tmpdir(), 'syai-reach-run-')))
    const home = join(user, '.seeyourai')
    await mkdir(home)
    const bin = join(user, 'claude')
    await writeFile(bin, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    const ended: Parameters<JobLink['finish']>[0][] = []
    const link: JobLink = { report: async () => ({ cancel: false }), finish: async b => { ended.push(b) } }
    await runJob({ id, prompt: 'x', timeoutSec: 30, jobKey: 'fake', repo: REPO }, link, { home, userHome: user, env: { PATH: '/usr/bin:/bin', HOME: user, USER: 'demo' }, botDirs: [], bins: { claude: bin }, tailnet: {} as never, toolServer: null, gitExec: failing(stderr, code), setupBeat: () => () => {} } as never, () => {})
    return ended
  }
  test('it says so in a field of its own; for any other failure, its own time limit too, it does not', async () => {
    const [none, denied, slow] = await Promise.all([ends(`${NO_NAME}${TAIL}`, 'j-reach0001'), ends(`git@${HOST}: Permission denied (publickey).${TAIL}`, 'j-reach0002'), ends('timed out after 15 min', 'j-reach0003', 124)])
    expect(none).toEqual([{ status: 'failed', result: expect.stringContaining(NO_NAME), reason: expect.stringContaining('Could not resolve hostname'), exitCode: null, unreachable: true }])
    for (const e of [denied, slow]) { expect(e).toHaveLength(1); expect(e[0]).toMatchObject({ status: 'failed' }); expect(e[0]!.unreachable).toBeUndefined() }
  })
  test('a fetch that worked is said with its step, and kept as such', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-reach-git-'))
    const src = join(home, 'src')
    await mkdir(src)
    await git(src, 'init', '-q'); await writeFile(join(src, 'a.txt'), 'a\n'); await git(src, 'add', '.'); await git(src, 'commit', '-q', '-m', 'first')
    const said: string[] = []
    const make = (n: number) => prepareJobWorktree({ home, jobDir: join(home, `job-${n}`), repo: src, allowLocal: true, onStep: (t, fetched) => { if (fetched) said.push(t) } })
    await make(1)
    await make(2)
    expect(said).toEqual([expect.stringMatching(/^Fetched in/), expect.stringMatching(/^Updated in/)])
    await expect(prepareJobWorktree({ home, jobDir: join(home, 'job-3'), repo: REPO, exec: failing(`${NO_NAME}${TAIL}`) })).rejects.toBeInstanceOf(HostUnreachable)
    expect(cleanEvent({ type: 'progress', text: 'Updated in 1 s', fetched: true })).toEqual({ type: 'progress', text: 'Updated in 1 s', fetched: true })
    expect(cleanEvent({ type: 'text', text: 'x', fetched: true })).toEqual({ type: 'text', text: 'x' })
  })
})

describe('the job goes to another computer', () => {
  test('it waits there, starts from the beginning under a new key, and ends as any job; no failure mail in between', async () => {
    const r = await rig()
    const j = await r.running({ repo: REPO, card: r.card, bot: 'helperbot' })
    expect((await lands(r, A, j)).body).toMatchObject({ ok: true, status: 'queued' })
    const q = await r.job(j.id)
    expect(q).toMatchObject({ id: j.id, status: 'queued', worker: B, seq: 0, unreached: { worker: A, host: HOST, at: r.clock.t } })
    expect(q.placed).toStartWith(`Moved from demo-linux, which could not reach ${HOST}.`)
    for (const k of ['jobKeyHash', 'claimedBy', 'claimedAt', 'startedAt', 'outcome', 'endedAt', 'reason', 'result', 'moved', 'interrupted'] as const) expect(q[k]).toBeUndefined()
    // Sent twice, or late: it is not that computer's job any more.
    expect((await lands(r, A, j)).status).toBe(404)
    expect(await r.take(A)).toBeUndefined()
    const two = await again(r, B)
    expect(two.id).toBe(j.id)
    expect(two.key).not.toBe(j.key)
    // No agent had started, so it is told of nothing.
    expect(two.prompt).toBe(j.prompt)
    await r.at.jobs.flushNotices()
    expect([r.ends, r.mails]).toEqual([[], []])
    expect((await r.send(B, j.id, 'finish', two.key, { status: 'done', result: 'Fixed.', exitCode: 0 })).body).toMatchObject({ status: 'done' })
    await r.pass(2 * MIN)
    await r.at.jobs.flushNotices()
    expect(r.ends).toEqual([`${j.id} done`])
    expect((await r.notes()).join('\n')).toContain(`Moved from demo-linux, which could not reach ${HOST}, to demo-mac. No agent had started: it starts there from the beginning.`)
  })
  test('a second computer cannot reach it either: the job ends and says that it is the host or the network', async () => {
    const r = await rig()
    const j = await r.running({ repo: REPO, card: r.card, bot: 'helperbot' })
    await lands(r, A, j)
    expect((await lands(r, B, await again(r, B))).body).toMatchObject({ ok: true, status: 'failed' })
    expect(await r.job(j.id)).toMatchObject({ status: 'failed', worker: B, reason: `neither demo-linux nor demo-mac could reach ${HOST}: that host is down, or the whole network`, result: WORDS })
    await r.at.jobs.flushNotices()
    expect(r.ends).toEqual([`${j.id} failed`])
  })
  test('a computer was named: it ends at once and says which computer and which host', async () => {
    const r = await rig()
    const j = await r.running({ repo: REPO, on: A })
    expect((await lands(r, A, j)).body).toMatchObject({ status: 'failed' })
    expect(await r.job(j.id)).toMatchObject({ status: 'failed', worker: A, reason: `demo-linux could not reach ${HOST}, and the job was not moved: a computer was named for it` })
  })
  test('no other computer may take it: ruled out by the job, kept by the owner, away for long, or not able', async () => {
    const cases: [string, object, (r: Rig) => Promise<unknown> | void][] = [
      ['--not', { not: [B] }, () => {}],
      ['kept', {}, r => setWorkerAutoRoute(r.aDir, B, false)],
      ['tool', { harness: 'claude' }, r => { r.info[B] = { harnesses: { claude: false, grok: true } } }],
      ['needs', { needs: 'mac' }, r => { r.info[B] = { os: { platform: 'linux' } } }],
      ['held too', {}, r => noteHostReach(r.home, B, REPO, false, r.clock.t)],
    ]
    for (const [name, more, change] of cases) {
      const r = await rig()
      await noLocal(r)
      const j = await r.running({ repo: REPO, ...more })
      await change(r)
      expect([name, (await lands(r, A, j)).body!.status]).toEqual([name, 'failed'])
      expect([name, (await r.job(j.id)).reason]).toEqual([name, `demo-linux could not reach ${HOST}, and the job was not moved: no other computer may take it${name === 'held too' ? ', and demo-mac could not reach it a moment ago either' : ''}`])
    }
  })
  test('only this computer is left, and it is full: the job waits here rather than fail', async () => {
    const r = await rig()
    const j = await r.running({ repo: REPO, not: [B] })
    expect((await lands(r, A, j)).body).toMatchObject({ status: 'queued' })
    expect(await r.job(j.id)).toMatchObject({ worker: LOCAL_WORKER, status: 'queued' })
  })
  test('the other computer is full: it waits, moves on to a third with room, and never back', async () => {
    const r = await rig()
    await noLocal(r)
    const other = await r.start({ on: B })
    expect((await r.take(B))!.id).toBe(other)
    const j = await r.running({ repo: REPO })
    await lands(r, A, j)
    expect((await r.job(j.id)).worker).toBe(B)
    // Past the ten minutes demo-linux has room and is there, but not for this job.
    r.clock.t += UNREACHABLE_MS + MIN
    await moveWaitingJobs(r.opts())
    expect(await r.job(j.id)).toMatchObject({ worker: B, status: 'queued' })
    expect(await r.at.jobs.moveWaiting(j.id, B, { computer: A, placed: 'p' }, 'n', async () => null)).toMatchObject({ ok: false, error: `demo-linux could not reach ${HOST} for it before` })
    await saveLocalJobs(r.home, { enabled: true, autoRoute: true })
    const o = r.opts()
    await moveWaitingJobs({ ...o, localJobs: { status: async () => ({ enabled: true, running: [], room: 1 }) } } as never)
    expect(await r.job(j.id)).toMatchObject({ worker: LOCAL_WORKER, status: 'queued', unreached: { worker: A } })
  })
  test('an older worker sends only the words: its job ends as it did, and nothing is held against the computer', async () => {
    const r = await rig()
    const j = await r.running({ repo: REPO })
    expect((await lands(r, A, j, old)).body).toMatchObject({ status: 'failed' })
    expect((await r.job(j.id)).reason).toStartWith('git fetch failed: ssh: Could not resolve hostname')
    expect((await unreachableFrom(r.home, r.clock.t)).size).toBe(0)
  })
  test('a wrong key, a cancelled job and an agent that had started move nothing', async () => {
    const r = await rig()
    const j = await r.running({ repo: REPO })
    expect((await lands(r, A, { id: j.id, key: 'wrong' })).status).toBe(403)
    expect((await unreachableFrom(r.home, r.clock.t)).size).toBe(0)
    expect((await r.job(j.id)).status).toBe('running')
    await r.at.jobs.cancel(j.id)
    expect((await lands(r, A, j)).body).toMatchObject({ status: 'cancelled' })
    const s = await rig()
    const k = await s.running({ repo: REPO })
    expect((await lands(s, A, k, { ...cut, exitCode: 1 })).body).toMatchObject({ status: 'failed' })
    const run = { ...newJob({ id: 'j-abcdef', worker: A, prompt: 'x', repo: REPO, placed: 'p', asked: [] }, 1), status: 'running' } as Job
    expect(reachMovable(run, A)).toBeNull()
    expect(reachMovable({ ...run, toolUse: { ask: 0, propose: 0, note: 1, link: 0, total: 1 } }, A)).toBe('its agent had started')
  })
  test('the dashboard restarts in between: the job, its new computer and the ten minutes are as they were', async () => {
    const r = await rig()
    await noLocal(r)
    const j = await r.running({ repo: REPO })
    await lands(r, A, j)
    r.at.jobs = r.make()
    await r.pass(LOOP)
    expect(await r.job(j.id)).toMatchObject({ worker: B, status: 'queued', unreached: { worker: A } })
    const two = await again(r, B)
    expect(two.id).toBe(j.id)
    expect([...await cannotReach(r.home, REPO, r.clock.t)]).toEqual([A])
    r.at.jobs = r.make()
    expect((await lands(r, B, two)).body).toMatchObject({ status: 'failed' })
    expect((await r.job(j.id)).reason).toStartWith('neither demo-linux nor demo-mac')
  })
  test('the record: a wait counted anew, but not for a reviewer; an earlier move for a setup step stays, and does not pin it', () => {
    const at = 1_800_000_000_000
    const run = { ...newJob({ id: 'j-abcdef', worker: A, prompt: 'x', repo: REPO, placed: 'p', asked: [] }, at), status: 'running', claimedAt: at, jobKeyHash: 'h', moved: { from: 'demo-c', at } } as Job
    const q = moveUnreached(run, B, 'why', HOST, at + 60 * MIN)
    expect(q).toMatchObject({ worker: B, status: 'queued', moved: { from: 'demo-c' } })
    expect(waitingMovable(q, B)).toBeNull()
    expect(queuedUntil(q) - queuedUntil(run)).toBe(60 * MIN)
    const helper = { ...run, helper: { commit: 'c', base: 'b', commits: 1, sha256: 's' } }
    expect(queuedUntil(moveUnreached(helper, B, 'why', HOST, at + 60 * MIN))).toBe(queuedUntil(helper))
  })
  test('a job on this computer goes to a worker, and one with nowhere to go ends with the reason', async () => {
    for (const [asked, status, worker] of [[[], 'queued', A], [['host'], 'failed', LOCAL_WORKER]] as const) {
      const r = await rig()
      const made = await r.at.jobs.create({ worker: LOCAL_WORKER, prompt: 'x', repo: REPO, placed: 'Best available: this computer', asked: [...asked] })
      if (!made.ok) throw new Error(made.error)
      await saveLocalJobs(r.home, { enabled: true })
      let over!: () => void
      const done = new Promise<void>(res => { over = res })
      const runner = createLocalJobRunner({
        home: r.home, jobs: r.at.jobs, waitS: 0, botDirs: async () => [], log: () => {}, machine: async () => null,
        runJob: async (_job, link) => { await link.finish(cut as never); over(); return 'ok' },
        moveElsewhere: async (id, key, body) => { const m = await moveOnUnreachable(r.opts(), id, LOCAL_WORKER, key, body); return m.moved || (m.reason ? { reason: m.reason } : false) },
      })
      await runner.startIfReady()
      await done
      await runner.stop()
      const job = await r.job(made.job.id)
      expect(job).toMatchObject({ status, worker })
      if (status === 'failed') expect(job.reason).toBe(`this computer could not reach ${HOST}, and the job was not moved: a computer was named for it`)
    }
  })
})

describe('the computer is left out for ten minutes', () => {
  const pick = async (r: Rig, repo?: string) => (await r.call({ access: 'full', via: 'session', signIn: true, scope: 'owner' }, '/api/jobs/placement', { prompt: 'x', ...(repo ? { repo } : {}) })).body!
  test('for repo jobs of that host only, whatever the repo or the way in; then it may be tried again', async () => {
    const r = await rig()
    await lands(r, A, await r.running({ repo: REPO, on: A }))
    expect(await pick(r, REPO)).toMatchObject({ ok: true, computer: B, reason: expect.any(String) })
    expect((await pick(r, `https://${HOST}/demo/other`)).computer).toBe(B)
    expect((await pick(r, 'https://code.example.org/demo/other')).computer).toBe(A)
    expect((await pick(r)).computer).toBe(A)
    r.clock.t += UNREACHABLE_MS - 1
    expect((await pick(r, REPO)).computer).toBe(B)
    r.clock.t += 1
    expect((await pick(r, REPO)).computer).toBe(A)
  })
  test('nobody else can take a new job: it is tried there again, and the pick says so; a short fault stops nothing', async () => {
    const r = await rig()
    await noLocal(r)
    await setWorkerAutoRoute(r.aDir, B, false)
    await lands(r, A, await r.running({ repo: REPO, on: A }))
    const p = await pick(r, REPO)
    expect(p).toMatchObject({ ok: true, computer: A })
    expect(JSON.stringify(p)).toContain('no other computer can take the job, so it is tried there again')
    expect((await r.job(await r.start({ repo: REPO }))).worker).toBe(A)
    expect((await r.job(await r.start({ repo: REPO, on: A }))).worker).toBe(A)
  })
  test('every computer lost the host for a moment: new jobs still start', async () => {
    const r = await rig()
    await noLocal(r)
    await lands(r, A, await r.running({ repo: REPO, on: A }))
    await noteHostReach(r.home, B, REPO, false, r.clock.t)
    r.clock.t += 30_000
    expect([...(await unreachableFrom(r.home, r.clock.t)).keys()].sort()).toEqual([A, B].sort())
    expect(await pick(r, REPO)).toMatchObject({ ok: true })
    expect([A, B]).toContain((await r.job(await r.start({ repo: REPO }))).worker)
  })
  test('a fetch that works there ends it at once; from an older worker, a job that ends done', async () => {
    for (const how of ['fetched', 'done']) {
      const r = await rig()
      await lands(r, A, await r.running({ repo: REPO, on: A }))
      const j = await r.running({ repo: REPO, on: A })
      expect((await unreachableFrom(r.home, r.clock.t)).get(A)).toMatchObject([{ host: HOST }])
      if (how === 'fetched') await r.send(A, j.id, 'events', j.key, { seq: 2, events: [{ type: 'progress', text: 'Updated in 1 s', fetched: true }] })
      else await r.send(A, j.id, 'finish', j.key, { status: 'done', result: 'ok', exitCode: 0 })
      expect([how, (await unreachableFrom(r.home, r.clock.t)).size]).toEqual([how, 0])
    }
  })
  test('a job that fetched before the network went ends done: that says nothing of the network now', async () => {
    const r = await rig()
    await setWorkerSlots(r.aDir, A, 2)
    const early = await r.running({ repo: REPO, on: A })
    r.clock.t += MIN
    const late = await r.start({ repo: REPO, on: A })
    const got = (await r.take(A))!
    expect(got.id).toBe(late)
    await lands(r, A, { id: late, key: got.jobKey })
    expect((await r.send(A, early.id, 'finish', early.key, { status: 'done', result: 'ok', exitCode: 0 })).body).toMatchObject({ status: 'done' })
    expect([...await cannotReach(r.home, REPO, r.clock.t)]).toEqual([A])
  })
  test('the memory: a second failure keeps the first time, a clock set back holds nothing, no repo is written', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-reach-'))
    const t = 1_800_000_000_000
    await noteHostReach(home, A, REPO, false, t)
    await noteHostReach(home, A, REPO, false, t + 9 * MIN)
    expect((await unreachableFrom(home, t + 18 * MIN)).get(A)).toEqual([{ host: HOST, since: t }])
    expect((await unreachableFrom(home, t + 19 * MIN)).size).toBe(0)
    expect((await unreachableFrom(home, t)).size).toBe(0)
    await noteHostReach(home, A, REPO, false, t + 30 * MIN)
    expect((await unreachableFrom(home, t + 30 * MIN)).get(A)).toEqual([{ host: HOST, since: t + 30 * MIN }])
    expect(await readFile(join(home, 'job-host-reach.json'), 'utf8')).not.toContain('widgets')
    await noteHostReach(home, A, '/srv/repo', false, t)
  })
  test('the computer\'s page and `worker list` say it while it holds', async () => {
    const r = await rig()
    await lands(r, A, await r.running({ repo: REPO, on: A }))
    const words = unreachableWords([{ host: HOST, since: r.clock.t }], r.clock.t)!
    expect(words).toMatch(/^cannot reach git\.example\.com since \d\d:\d\d$/)
    const page = async () => (await r.call({ access: 'full', via: 'session', signIn: true, scope: 'owner' }, '/api/workers')).body!.workers as { name: string; unreachable?: unknown }[]
    const list = async () => { let out = ''; await runWorkerCli(['list'], { home: r.home, write: (s: string) => { out += s }, now: () => r.clock.t } as never); return out.split('\n') }
    expect((await page()).map(w => [w.name, w.unreachable])).toEqual([[A, [{ host: HOST, since: r.clock.t }]], [B, undefined]])
    expect((await list()).filter(l => l.includes(words)).map(l => l.trim().split(' ')[0])).toEqual([A])
    r.clock.t += UNREACHABLE_MS
    expect((await page()).map(w => w.unreachable)).toEqual([undefined, undefined])
    expect((await list()).join('\n')).not.toContain('cannot reach')
  })
})

describe('a reviewer', () => {
  /** A job on this computer that asked for a reviewer, and three workers. */
  const world = async (trusted: string[]) => {
    const t = await copiesWorld()
    const aDir = authDir(t.home)
    for (const n of ['demo-a', 'demo-b', 'demo-c']) {
      const inv = await createInvite(aDir, n)
      if (!inv.ok) throw new Error(inv.error)
      await consumeInvite(aDir, inv.token, { nodeId: n, publicKey: newWorkerKeys().publicKey })
    }
    const hash = Object.fromEntries((await loadWorkers(aDir)).workers.map(w => [w.name, w.tokenHash]))
    const trust = (names: string[]) => saveTrustedComputers(t.home, [LOCAL_WORKER, ...names], Object.fromEntries(names.map(n => [n, hash[n]!])))
    await trust(trusted)
    const cachedInfo = async () => ({ info: { harnesses: { claude: true }, os: { platform: 'linux' } }, lastSeen: t.clock.t, connected: true })
    Object.assign(t.opts, { workerCommands: { touchWorker: () => {}, cachedInfo }, localJobs: { status: async () => ({ enabled: true, running: ['j-elsewhere'], maxAtOnce: 1, room: 0 }) } })
    const parent = await t.start()
    await t.commit('second')
    expect((await t.pack(parent)).ok).toBe(true)
    const asked = await t.tool(parent, { tool: 'helper', task: 'look at a.txt' })
    if (!asked.ok) throw new Error(asked.error)
    const h = await t.job((asked as unknown as { job: string }).job)
    const take = async (on: string) => (await t.jobs.claimNext(on, 0, 1, { package: true, packageV2: true, tools: true, start: true }, hash[on]))!
    return { ...t, trust, parent, h, take }
  }
  test('it goes to another computer the owner trusts, never to one with room that is not, and gets its commits there', async () => {
    const t = await world(['demo-a', 'demo-c'])
    expect(t.h.worker).toBe('demo-a')
    const got = await t.take('demo-a')
    expect(await moveOnUnreachable(t.opts, t.h.id, 'demo-a', got.jobKey, cut)).toMatchObject({ moved: true, job: { worker: 'demo-c', status: 'queued' } })
    const two = await t.take('demo-c')
    expect(two.job.id).toBe(t.h.id)
    expect((await t.jobs.getStart(two.job.id, 'demo-c', two.jobKey))!.length).toBeGreaterThan(0)
    await t.jobs.finish(two.job.id, 'demo-c', two.jobKey, { status: 'done', result: 'VERDICT: SHIP', exitCode: 0 })
    expect(await t.tool(t.parent, { tool: 'helper_wait', job: t.h.id })).toMatchObject({ ended: true, text: expect.stringContaining('Verdict: SHIP') })
    // The next one is not placed there either.
    await t.commit('third')
    await t.pack(t.parent)
    const next = await t.tool(t.parent, { tool: 'helper', task: 'look again' })
    expect((await t.job((next as unknown as { job: string }).job)).worker).toBe('demo-c')
  })
  test('no other trusted computer: it ends, and the job that waits for it hears why', async () => {
    const t = await world(['demo-a'])
    const got = await t.take('demo-a')
    const r = await moveOnUnreachable(t.opts, t.h.id, 'demo-a', got.jobKey, cut)
    expect(r).toEqual({ moved: false, reason: 'demo-a could not reach example.com, and the job was not moved: no other computer may take it' })
    // A short fault does not leave the change without a review: the next one is tried there again.
    await t.jobs.finish(t.h.id, 'demo-a', got.jobKey, { status: 'failed', result: 'no network', reason: (r as { reason: string }).reason, exitCode: null })
    t.clock.t += 60_000
    const next = await t.tool(t.parent, { tool: 'helper', task: 'look again' })
    expect(next).toMatchObject({ ok: true })
    expect((await t.job((next as unknown as { job: string }).job)).worker).toBe('demo-a')
  })
  test('a computer that was refused the repo gets no reviewer for it while another is trusted, for as long as that is remembered', async () => {
    const t = await world(['demo-a', 'demo-c'])
    const p = await t.job(t.parent.id)
    const at = async () => (await placeReviewer(t.opts, p))?.computer
    // The first one is out of the way: nothing waits on any computer.
    await t.jobs.finish(t.h.id, 'demo-a', (await t.take('demo-a')).jobKey, { status: 'done', result: 'VERDICT: SHIP', exitCode: 0 })
    expect(await at()).toBe('demo-a')
    await noteRepoAccess(t.home, 'demo-a', p.repo!, false, t.clock.t)
    expect(await at()).toBe('demo-c')
    // A computer whose network was gone a moment ago is still the better one: that passes sooner.
    await noteHostReach(t.home, 'demo-c', p.repo!, false, t.clock.t)
    expect(await at()).toBe('demo-c')
    // The only one the owner trusts: tried there again, as access may have been given since.
    await t.trust(['demo-a'])
    expect(await at()).toBe('demo-a')
    await t.trust(['demo-a', 'demo-c'])
    t.clock.t += UNREADABLE_MS
    expect(await at()).toBe('demo-a')
  })
  test('the trust is taken away between the choice and the move: not moved', async () => {
    const t = await world(['demo-a', 'demo-c'])
    const got = await t.take('demo-a')
    const move = t.jobs.moveUnreached
    t.jobs.moveUnreached = async (...a) => { await t.trust(['demo-a']); return move(...a) }
    expect(await moveOnUnreachable(t.opts, t.h.id, 'demo-a', got.jobKey, cut)).toMatchObject({ moved: false, reason: expect.stringContaining('it may not run on demo-c any more') })
    expect(await t.job(t.h.id)).toMatchObject({ worker: 'demo-a', status: 'claimed' })
  })
})
