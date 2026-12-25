// CLONES ON JOB RAILS, slice 4 (docs/design/clones-on-job-rails.md): a clone started on this computer is a job.
// What the tests prove, with a fake tmux, an injected clock and temp homes (never the live tmux server):
//   - `instance start` without --on makes a clone job (interactive, lifetime open, trust brain, the clone part) on this
//     computer, launched by the tmux launcher, and keeps the i- id, address, thread and clone header;
//   - an old <home>/instances/<id>.json record is still read, listed beside it, and run until it ends;
//   - the job service never hands a clone to the runner, never counts it in the one-shot slots, never times it out;
//   - a cancel through the job service ends the clone; the stall watchdog says a wait out loud and fails it loudly;
//   - runningInstanceRoots finds clone jobs, so a process inside a clone still cannot start a clone;
//   - the dashboard list shows both kinds.
// `bun test` from the repo root only.

import type { InstanceTmux } from '../src/instances/instance-types.ts'
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveLocalJobs } from '../src/workers/local-jobs.ts'
import { createInstanceService } from '../src/instances/instances.ts'
import { runInstanceCli } from '../src/instances/instance-cli.ts'
import { instanceRoutes } from '../src/instances/instance-routes.ts'
import { runJobCli } from '../src/workers/job-cli.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { readThread } from '../src/chat/store.ts'
import type { JobMail } from '../src/workers/job-mail.ts'
import { changeBoard, loadBoard } from '../src/board/store.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { callerIsInstance, notePeerPort, runningInstanceRoots, type InstanceCallerDeps } from '../src/workers/job-caller.ts'
import { dialsOf, HEARTBEAT_LOST_MS, MAX_TIMEOUT_S, type Job } from '../src/workers/job-store.ts'
import { LOCAL_WORKER } from '../src/lib/core/local-worker.ts'
import { checkStall } from '../src/instances/stall-watchdog.ts'
import { cloneEndStatus, cloneJobReader, instanceOfJob } from '../src/workers/clone-jobs.ts'
import { jobNotifier } from '../src/workers/job-notice-send.ts'
import { saveTrustedComputers } from '../src/workers/trusted-computers.ts'

const dirs: string[] = []
afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }) })
const temp = async () => { const d = await mkdtemp(join(tmpdir(), 'clone-jobs-')); dirs.push(d); return d }

const BOT_CMD = 'claude --model opus --dangerously-skip-permissions --channels server:mail'
const PERM = 'Bash command\n  rm -rf build\nDo you want to proceed?\n ❯ 1. Yes\n   2. No\nEsc to cancel'
const LOGIN = 'Welcome to Claude Code\nSelect login method:\n ❯ 1. Claude account'
const IDLE = '> \n  ? for shortcuts'

interface Fake extends InstanceTmux { sessions: Map<string, { cwd: string; command: string[] }>; panes: Map<string, string>; typed: string[] }
const fakeTmux = (): Fake => {
  const sessions = new Map<string, { cwd: string; command: string[] }>()
  const panes = new Map<string, string>()
  const typed: string[] = []
  return {
    sessions, panes, typed,
    has: async s => sessions.has(s),
    start: async (s, o) => { sessions.set(s, o); return true },
    kill: async s => sessions.delete(s),
    type: async (s, text) => { typed.push(text); return sessions.has(s) },
    capture: async s => (sessions.has(s) ? panes.get(s) ?? IDLE : null),
  }
}

async function fixture(o: { withJobs?: boolean } = {}) {
  const home = await temp()
  const agentDir = join(home, 'agents', 'helperbot')
  await mkdir(join(agentDir, 'backlog'), { recursive: true })
  await writeFile(join(agentDir, 'AGENTS.md'), '# helperbot\n')
  let clock = Date.parse('2026-12-12T12:00:00Z')
  let n = 0
  const sent: { agent: string; subject: string; body: string }[] = []
  const mail: JobMail = { send: async m => { sent.push(m) }, replies: async () => [] }
  const tmux = fakeTmux()
  const now = () => clock
  const jobs = createJobService({ home, authDirPath: join(home, 'auth'), botDir: async b => (b === 'helperbot' ? agentDir : null), localEnabled: async () => true, now, log: () => {} })
  const svc = createInstanceService({
    home, tmux, mail, now, claudeBin: 'claude', selfRun: ['seeyourai'], waitS: 0, log: () => {}, exclusive: jobs.exclusive, ...(o.withJobs ? { jobs } : {}),
    newId: () => `i-${(++n).toString(16).padStart(8, '0')}`,
    botInfo: async a => (a === 'helperbot' ? { dir: agentDir, botCmd: BOT_CMD } : null),
    brainHead: async () => '3b18e42c0ffee',
    stallGraceMs: 60_000,
  })
  const jobFile = async (id: string) => JSON.parse(await readFile(join(home, 'jobs', `${id}.json`), 'utf8')) as Job
  return { home, agentDir, svc, jobs, tmux, sent, jobFile, now, advance: (ms: number) => { clock += ms } }
}

/** An old record, as a clone started before slice 4 left it in <home>/instances. */
async function oldRecord(home: string, id: string, tmux: Fake) {
  await mkdir(join(home, 'instances'), { recursive: true })
  const session = `helperbot--${id}`
  await writeFile(join(home, 'instances', `${id}.json`), JSON.stringify({ id, agent: 'helperbot', task: 'an older clone', base: 'abc1234', created: Date.parse('2026-12-12T11:00:00Z'), state: 'running', lifetime: 'persistent', session, address: `helperbot+${id}`, thread: id, tool: 'claude', questions: [] }))
  tmux.sessions.set(session, { cwd: '/x', command: ['claude'] })
}

describe('a local clone is a job', () => {
  test('instance start without --on makes a clone job on this computer, with the dials and the clone part', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'sort the tomato notes' })
    if (!r.ok) throw new Error(r.error)
    const j = await f.jobFile(r.instance.job!)
    expect(j).toMatchObject({ worker: LOCAL_WORKER, status: 'running', agent: 'helperbot', brainBase: '3b18e42c0ffee', clone: { id: 'i-00000001', task: 'sort the tomato notes', session: 'helperbot--i-00000001', address: 'helperbot+i-00000001', thread: 'i-00000001', tool: 'claude', questions: [] } })
    expect(dialsOf(j)).toEqual({ interactive: true, lifetime: 'open', trust: 'brain' })
    expect(j.instance).toBeUndefined()
    // Its prompt is the clone header: a clone, the original in charge.
    expect(j.prompt).toContain('You are a CLONE of helperbot')
    expect(j.prompt).toContain('helperbot, the original, is in charge')
    expect(j.prompt).toContain('The owner talks to you directly, in your own thread (i-00000001)')
    expect(j.prompt).toContain('You see helperbot\'s whole working folder')
    // Launched by the tmux launcher: an empty environment and a self-removing env file, in the agent's folder.
    const s = f.tmux.sessions.get('helperbot--i-00000001')!
    expect(s.cwd).toBe(f.agentDir)
    expect(s.command.slice(0, 2)).toEqual(['/usr/bin/env', '-i'])
    // The instance view reads back the same.
    expect(await f.svc.get('i-00000001')).toMatchObject({ id: 'i-00000001', state: 'running', job: j.id, card: r.instance.card })
  })

  test('the job service never hands a clone to the runner, keeps it out of the slots, and never times it out', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'x' })
    if (!r.ok) throw new Error(r.error)
    const made = await f.jobs.create({ worker: LOCAL_WORKER, prompt: 'a one-shot job', askedBy: 'helperbot' })
    if (!made.ok) throw new Error(made.error)
    // One slot: the running clone does not fill it.
    const got = await f.jobs.claimNext(LOCAL_WORKER, 0, 1)
    expect(got?.job.id).toBe(made.job.id)
    expect(await f.jobs.claimNext(LOCAL_WORKER, 0, 4)).toBeNull()
    f.advance(MAX_TIMEOUT_S * 1000 + HEARTBEAT_LOST_MS * 10)
    await f.jobs.sweepAll()
    expect((await f.jobFile(r.instance.job!)).status).toBe('running')
    expect((await f.jobs.get(made.job.id))?.status).toBe('failed')
  })

  test('done ends the clone job as done; end and a job cancel end it as cancelled and kill its session', async () => {
    const f = await fixture()
    const a = await f.svc.start({ agent: 'helperbot', task: 'a' })
    const b = await f.svc.start({ agent: 'helperbot', task: 'b' })
    if (!a.ok || !b.ok) throw new Error('start failed')
    await f.svc.end(a.instance.id, { by: 'the owner', reason: 'ended from the dashboard' })
    expect(await f.jobFile(a.instance.job!)).toMatchObject({ status: 'cancelled', reason: 'ended from the dashboard', outcome: 'interrupted' })
    expect(f.tmux.sessions.has(a.instance.session)).toBe(false)
    // seeyourai job cancel <j-id>: the job service marks it; the next tick ends the clone.
    await f.jobs.cancel(b.instance.job!, 'not needed')
    await f.svc.tick()
    expect(await f.jobFile(b.instance.job!)).toMatchObject({ status: 'cancelled', reason: 'cancelled (not needed)' })
    expect(f.tmux.sessions.has(b.instance.session)).toBe(false)
    expect(cloneEndStatus('done (blocked)')).toEqual({ status: 'done', blocked: true })
  })

  test('a lost session ends the clone job failed', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'x' })
    if (!r.ok) throw new Error(r.error)
    f.tmux.sessions.delete(r.instance.session)
    f.advance(31_000) // past the start grace
    await f.svc.tick()
    expect(await f.jobFile(r.instance.job!)).toMatchObject({ status: 'failed', reason: 'its session is gone' })
  })
})

describe('old records', () => {
  test('an old instances/ record is still read, listed beside a clone job, and run until it ends', async () => {
    const f = await fixture()
    await oldRecord(f.home, 'i-0000000a', f.tmux)
    const r = await f.svc.start({ agent: 'helperbot', task: 'new' })
    if (!r.ok) throw new Error(r.error)
    expect((await f.svc.list()).map(i => i.id).sort()).toEqual(['i-00000001', 'i-0000000a'])
    // The dashboard list shows both, the new one with its job.
    const res = await instanceRoutes(new Request('http://x/api/instances?agent=helperbot'), new URL('http://x/api/instances?agent=helperbot'), { access: 'full', via: 'loopback' } as never, { instances: f.svc })
    const body = (await res!.json()) as { instances: { id: string; job?: string; thread: string }[] }
    expect(body.instances.find(i => i.id === 'i-00000001')).toMatchObject({ job: r.instance.job, thread: 'i-00000001' })
    expect(body.instances.find(i => i.id === 'i-0000000a')?.job).toBeUndefined()
    // It runs as before: its session goes, its own record ends (no job is made for it).
    f.tmux.sessions.delete('helperbot--i-0000000a')
    await f.svc.tick()
    expect(JSON.parse(await readFile(join(f.home, 'instances', 'i-0000000a.json'), 'utf8'))).toMatchObject({ state: 'ended', endReason: 'its session is gone' })
    expect((await f.svc.get('i-00000001'))?.state).toBe('running')
  })
})

describe('the stall watchdog on each tick', () => {
  test('a permission prompt is said once (card, thread, mail), waits the longer grace (the owner can answer it), then fails the clone loudly; nothing is typed', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'x' })
    if (!r.ok) throw new Error(r.error)
    f.tmux.panes.set(r.instance.session, PERM)
    await f.svc.tick()
    await f.svc.tick()
    const waits = f.sent.filter(m => /is waiting on a/.test(m.subject))
    expect(waits.length).toBe(1)
    expect((await f.svc.get(r.instance.id))?.state).toBe('running')
    // The owner can answer a permission prompt from the terminal page, so the short grace does not end it.
    f.advance(61_000)
    await f.svc.tick()
    expect((await f.svc.get(r.instance.id))?.state).toBe('running')
    f.advance(15 * 60_000)
    await f.svc.tick()
    const j = await f.jobFile(r.instance.job!)
    expect(j.status).toBe('failed')
    expect(j.reason).toMatch(/^stalled on /)
    expect(f.tmux.sessions.has(r.instance.session)).toBe(false)
    expect(f.sent.some(m => /stalled on/.test(m.subject) && m.agent === 'helperbot')).toBe(true)
    const thread = (await readThread(f.home, 'helperbot', r.instance.thread)).map(m => m.text).join('\n')
    expect(thread).toContain('[See Your AI] Clone ' + r.instance.id + ' is waiting on a')
    expect(thread).toContain('failed: stalled on')
    expect(f.tmux.typed).toEqual([])
  })

  test('a young clone record without its session yet (started by another process) is left alone, then ended', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'x' })
    if (!r.ok) throw new Error(r.error)
    // As if the CLI wrote the record and its tmux start has not happened yet, seen by the daemon's tick.
    f.tmux.sessions.delete(r.instance.session)
    await f.svc.tick()
    expect((await f.svc.get(r.instance.id))?.state).toBe('running')
    f.advance(31_000)
    await f.svc.tick()
    expect((await f.svc.get(r.instance.id))?.state).toBe('ended')
  })

  test('a login screen fails at once; a wait that clears is forgotten', async () => {
    const f = await fixture()
    const a = await f.svc.start({ agent: 'helperbot', task: 'a' })
    const b = await f.svc.start({ agent: 'helperbot', task: 'b' })
    if (!a.ok || !b.ok) throw new Error('start failed')
    f.tmux.panes.set(a.instance.session, LOGIN)
    f.tmux.panes.set(b.instance.session, PERM)
    await f.svc.tick()
    expect(await f.jobFile(a.instance.job!)).toMatchObject({ status: 'failed', reason: 'stalled on login' })
    f.advance(30_000)
    f.tmux.panes.set(b.instance.session, IDLE)
    await f.svc.tick()
    f.advance(40_000)
    f.tmux.panes.set(b.instance.session, PERM)
    await f.svc.tick()
    expect((await f.svc.get(b.instance.id))?.state).toBe('running')
  })

  test('an old record has no watchdog (it runs as before)', async () => {
    const f = await fixture()
    await oldRecord(f.home, 'i-0000000a', f.tmux)
    f.tmux.panes.set('helperbot--i-0000000a', LOGIN)
    await f.svc.tick()
    expect((await f.svc.get('i-0000000a'))?.state).toBe('running')
  })
})

function callerInPane(session: string, pid: number | null): InstanceCallerDeps {
  const tree: Record<number, { ppid: number; pgid: number }> = {
    960: { ppid: 900, pgid: 960 }, 900: { ppid: 10, pgid: 900 },
    550: { ppid: 500, pgid: 550 }, 500: { ppid: 10, pgid: 500 },
    10: { ppid: 1, pgid: 10 },
  }
  return {
    roots: h => runningInstanceRoots(h, async s => s === session ? [900] : []),
    pidOfPort: async () => pid,
    procInfo: async p => tree[p] ?? null,
  }
}

describe('clone delegation', () => {
  test('job run from a clone uses placement and queues a one-shot job', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'sort the tomato notes' })
    if (!r.ok) throw new Error(r.error)
    await saveTrustedComputers(f.home, [LOCAL_WORKER])
    const ctx = { access: 'full', via: 'perimeter', signIn: false, atComputer: true, peerIp: '127.0.0.1' } as const
    const paths: string[] = []
    const fetch = async (url: string, init?: RequestInit) => {
      const req = new Request(url, init)
      const parsed = new URL(url)
      paths.push(parsed.pathname)
      notePeerPort(req, 41000, { ip: '127.0.0.1', local: 4300 })
      return (await jobRoutes(req, parsed, ctx, {
        jobs: f.jobs, seeyouraiHome: f.home, now: f.now, identify: async () => null,
        localBrowser: async () => false, instanceCaller: callerInPane(r.instance.session, 960),
      }))!
    }
    expect(await runJobCli(['run', '--detach', 'List the tomato varieties'], {
      home: f.home, env: { BOT_NAME: 'helperbot' }, cwd: f.agentDir, port: 4300,
      write: () => {}, owner: async () => 'ours', fetch,
    })).toBe(0)
    expect(paths).toContain('/api/jobs/placement')
    const child = await f.jobs.claimNext(LOCAL_WORKER)
    expect(child?.job).toMatchObject({
      prompt: 'List the tomato varieties', startedBy: 'helperbot', startedByClone: r.instance.id,
      parent: r.instance.job, createdAt: f.now(),
    })
    expect(dialsOf(child!.job)).toEqual({ interactive: false, lifetime: 'task', trust: 'sandboxed' })
  })

  test('the card names the traced clone, and attribution cannot be set by the request', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'sort the tomato notes' })
    if (!r.ok) throw new Error(r.error)
    await saveTrustedComputers(f.home, [LOCAL_WORKER])
    await changeBoard(f.agentDir, { action: 'add', title: 'List the tomato varieties' }, new Date(f.now()))
    const card = (await loadBoard(f.agentDir, 'helperbot')).tasks.find(c => c.title === 'List the tomato varieties')!
    const post = async (path: string, pid: number | null, body: object) => {
      const url = new URL(path, 'http://127.0.0.1:4300')
      const req = new Request(url.href, { method: 'POST', body: JSON.stringify(body) })
      notePeerPort(req, 41000, { ip: '127.0.0.1', local: 4300 })
      return (await jobRoutes(req, url, { access: 'full', via: 'loopback' }, {
        jobs: f.jobs, seeyouraiHome: f.home, botsDir: join(f.home, 'agents'), now: f.now, identify: async () => null,
        log: () => {}, instanceCaller: callerInPane(r.instance.session, pid),
      }))!
    }
    const body = { on: 'local', bot: 'helperbot', card: card.id, startedBy: 'otherbot', startedByClone: 'i-ffffffff', parent: 'j-ffffffff' }
    expect((await post('/api/jobs', null, body)).status).toBe(403)
    expect((await post('/api/jobs/trusted-computers', 960, {})).status).toBe(403)
    expect((await post('/api/jobs', 960, body)).status).toBe(201)
    const child = await f.jobs.claimNext(LOCAL_WORKER)
    expect(await f.jobFile(child!.job.id)).toMatchObject({ startedBy: 'helperbot', startedByClone: r.instance.id, parent: r.instance.job })
    const updated = (await loadBoard(f.agentDir, 'helperbot')).tasks.find(c => c.id === card.id)!
    expect(updated.comments.some(c => c.body.includes(`Requested by clone ${r.instance.id}.`))).toBe(true)
    const normal = await post('/api/jobs', 550, { on: 'local', prompt: 'Count the notes', startedByClone: r.instance.id, parent: r.instance.job })
    expect(normal.status).toBe(201)
    const { job } = await normal.json() as { job: Job }
    expect(job.startedByClone).toBeUndefined()
    expect(job.parent).toBeUndefined()
  })

  test('a job it starts works on outside input when the clone does, and none starts for an agent made again under its name', async () => {
    const f = await fixture()
    const declare = async (id: string) => { await mkdir(join(f.home, 'bots'), { recursive: true }); await writeFile(join(f.home, 'bots', 'helperbot.env'), `BOT_DIR=${f.agentDir}\nBOT_CMD=claude\nBOT_ID=agent_${id.repeat(32)}\n`) }
    await declare('1')
    const r = await f.svc.start({ agent: 'helperbot', task: 'sort the tomato notes' })
    if (!r.ok) throw new Error(r.error)
    await saveTrustedComputers(f.home, [LOCAL_WORKER])
    const file = join(f.home, 'jobs', `${r.instance.job}.json`)
    const rec = JSON.parse(await readFile(file, 'utf8'))
    expect(rec.agentId).toBe(`agent_${'1'.repeat(32)}`)
    const post = async (more: object) => {
      const url = new URL('/api/jobs', 'http://127.0.0.1:4300')
      const req = new Request(url.href, { method: 'POST', body: JSON.stringify({ on: 'local', bot: 'helperbot', prompt: 'List the tomatoes', ...more }) })
      notePeerPort(req, 41000, { ip: '127.0.0.1', local: 4300 })
      const res = (await jobRoutes(req, url, { access: 'full', via: 'loopback' }, {
        jobs: f.jobs, seeyouraiHome: f.home, botsDir: join(f.home, 'agents'), now: f.now, identify: async () => null,
        log: () => {}, instanceCaller: callerInPane(r.instance.session, 960),
      }))!
      return { status: res.status, ...(await res.json() as { job?: Job; error?: string }) }
    }
    expect((await post({})).job?.outside).toBe('agent')
    expect((await post({ outside: 'chatapp' })).job?.outside).toBe('chatapp')
    await writeFile(file, JSON.stringify({ ...rec, outside: 'mail' }))
    // Whatever it says itself, a softer label too.
    for (const more of [{}, { outside: 'agent' }, { outside: 'chatapp' }]) expect((await post(more)).job?.outside).toBe('mail')
    expect((await post({ allowHosts: ['example.com'] })).status).toBe(403)
    await writeFile(file, JSON.stringify(rec))
    await declare('2')
    expect(await post({})).toMatchObject({ status: 403, error: expect.stringContaining('another one has its name') })
  })

  test('a clone may not start a job for another agent (its brain or its card)', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'sort the tomato notes' })
    if (!r.ok) throw new Error(r.error)
    await saveTrustedComputers(f.home, [LOCAL_WORKER])
    const url = new URL('/api/jobs', 'http://127.0.0.1:4300')
    const req = new Request(url.href, { method: 'POST', body: JSON.stringify({ on: 'local', bot: 'otherbot', prompt: 'Read the other notes' }) })
    notePeerPort(req, 41000, { ip: '127.0.0.1', local: 4300 })
    const res = (await jobRoutes(req, url, { access: 'full', via: 'loopback' }, {
      jobs: f.jobs, seeyouraiHome: f.home, botsDir: join(f.home, 'agents'), now: f.now, identify: async () => null,
      log: () => {}, instanceCaller: callerInPane(r.instance.session, 960),
    }))!
    expect(res.status).toBe(403)
    expect(await f.jobs.claimNext(LOCAL_WORKER)).toBeNull()
  })

  test('a running clone on a worker does not block tracing here (its pane is not on this computer)', async () => {
    const f = await fixture()
    await mkdir(join(f.home, 'instances'), { recursive: true })
    await writeFile(join(f.home, 'instances', 'i-0000abcd.json'), JSON.stringify({ id: 'i-0000abcd', agent: 'helperbot', state: 'running', session: 'demo-remote-session', remote: { worker: 'demo-host', job: 'j-0000abcd', after: 0 } }))
    expect(await runningInstanceRoots(f.home, async () => [])).toEqual(new Map())
  })

  test('runningInstanceRoots finds a clone job\'s pane, so a process inside it is an instance caller and the start is refused', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'x' })
    if (!r.ok) throw new Error(r.error)
    // No old instances/ record at all: only the clone job.
    expect(await readFile(join(f.home, 'instances', `${r.instance.id}.json`), 'utf8').catch(() => null)).toBeNull()
    const pids = async (s: string) => (s === r.instance.session ? [900] : [])
    expect(await runningInstanceRoots(f.home, pids)).toEqual(new Map([[900, { id: r.instance.id, agent: 'helperbot', job: r.instance.job }]]))
    // pid 960 runs under the clone's pane (900); 550 under the agent's own (500).
    const fromPid = (pid: number) => (req: Request) => callerIsInstance(req, f.home, callerInPane(r.instance.session, pid))
    const start = () => { const q = new Request('http://127.0.0.1:4300/api/instances', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'helperbot', bot: 'helperbot', task: 'a clone of a clone', on: 'demo-host' }) }); notePeerPort(q, 41000, { ip: '127.0.0.1', local: 4300 }); return q }
    const inside = await instanceRoutes(start(), new URL('http://127.0.0.1:4300/api/instances'), { access: 'full', via: 'loopback' } as never, { instances: f.svc, home: f.home, log: () => {}, fromInside: fromPid(960) })
    expect(inside?.status).toBe(403)
    expect(await fromPid(550)(start())).toBe(false)
    // The same request from the agent's own pane gets past that check (it then fails for want of a worker service here).
    const own = await instanceRoutes(start(), new URL('http://127.0.0.1:4300/api/instances'), { access: 'full', via: 'loopback' } as never, { instances: f.svc, home: f.home, log: () => {}, fromInside: fromPid(550) })
    expect(own?.status).not.toBe(403)
    // Once it has ended, its pane no longer counts.
    await f.svc.end(r.instance.id)
    expect(await runningInstanceRoots(f.home, pids)).toEqual(new Map())
  })

  test('the local instance CLI refuses a caller in a clone pane without relying on the environment', async () => {
    const f = await fixture()
    const r = await f.svc.start({ agent: 'helperbot', task: 'sort the tomato notes' })
    if (!r.ok) throw new Error(r.error)
    const trace = callerInPane(r.instance.session, 960)
    const code = await runInstanceCli(['start', 'helperbot', '--task', 'start a copy'], {
      home: f.home, env: {}, cwd: f.agentDir, write: () => {}, service: f.svc, now: f.now,
      instanceCaller: { ...trace, procInfo: async () => ({ ppid: 900, pgid: 900 }) },
    })
    expect(code).toBe(1)
    expect(await f.svc.list()).toHaveLength(1)
  })

  test('instanceOfJob reads only clone jobs', () => {
    expect(instanceOfJob({ id: 'j-abcdef', worker: LOCAL_WORKER, prompt: 'p', status: 'running', createdAt: 0, timeoutSec: 60, seq: 0, events: 0, eventBytes: 0, agent: 'helperbot' })).toBeNull()
  })
})

const RULE = '─'.repeat(40)
const IDLE_BOX = `${RULE}\n❯ \n${RULE}\n  ? for shortcuts`
const stallOf = (pane: string) => checkStall(pane, null, 0)

describe('the stall watchdog reads only the bottom of the screen', () => {
  test('login words in the scrollback or a printed file above a normal idle screen are running', () => {
    const scroll = `Not logged in\nPlease run /login\nSelect login method:\n${Array.from({ length: 40 }, (_, k) => `line ${k}`).join('\n')}\n⏺ Done.\n${IDLE_BOX}`
    expect(stallOf(scroll)).toMatchObject({ state: 'running' })
    // Far above a busy screen with no input box too: only the last 12 lines count.
    const busy = `Invalid API key in the sample file\n${Array.from({ length: 30 }, (_, k) => `output ${k}`).join('\n')}\n✻ Working…`
    expect(stallOf(busy)).toMatchObject({ state: 'running' })
  })
  test('a real login screen at the bottom, with no idle input box, fails at once', () => {
    expect(stallOf(`old output\n${LOGIN}`)).toMatchObject({ state: 'fail', reason: 'stalled on login' })
    expect(stallOf('Paste code here if prompted > ')).toMatchObject({ state: 'fail', kind: 'login' })
  })
  test('a reply ending "Do you want to proceed?" above the idle input box is the clone talking: running', () => {
    expect(stallOf(`⏺ I can start the cleanup now.\n  Do you want to proceed?\n\n${IDLE_BOX}`)).toMatchObject({ state: 'running' })
  })
  test('the feedback survey is never a stall', () => {
    expect(stallOf('● How is Claude doing this session? (optional)\n  1: Bad    2: Fine   3: Good   0: Dismiss')).toMatchObject({ state: 'running' })
  })
  test('a real permission dialog at the bottom is waiting', () => {
    expect(stallOf(`⏺ Running the build.\n${RULE}\n Bash command\n   rm -rf build\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n Esc to cancel`)).toMatchObject({ state: 'waiting', kind: 'tool-permission' })
  })
})

describe('finished clones are remembered; the start leaves no unrecorded process', () => {
  test('a finished clone job is not read again, a running one is', async () => {
    const f = await fixture()
    const a = await f.svc.start({ agent: 'helperbot', task: 'a' })
    const b = await f.svc.start({ agent: 'helperbot', task: 'b' })
    if (!a.ok || !b.ok) throw new Error('start failed')
    const read = cloneJobReader(f.home)
    await f.svc.end(a.instance.id, { reason: 'done' })
    expect((await read()).map(j => j.status).sort()).toEqual(['done', 'running'])
    // The ended file is changed on disk behind the reader: a remembered finished clone does not show it; a running one does.
    const fa = join(f.home, 'jobs', `${a.instance.job}.json`)
    const fb = join(f.home, 'jobs', `${b.instance.job}.json`)
    await writeFile(fa, JSON.stringify({ ...(await f.jobFile(a.instance.job!)), task: 'changed' }))
    const jb = await f.jobFile(b.instance.job!)
    await writeFile(fb, JSON.stringify({ ...jb, clone: { ...jb.clone!, task: 'b changed' } }))
    const again = await read()
    expect(again.find(j => j.id === a.instance.job)?.clone?.task).toBe('a')
    expect(again.find(j => j.id === b.instance.job)?.clone?.task).toBe('b changed')
  })

  test('the record exists before the session starts, and a session that fails to start leaves it failed', async () => {
    const f = await fixture()
    let seen: Job | null = null
    const realStart = f.tmux.start
    f.tmux.start = async (s, o) => {
      const names = (await readdir(join(f.home, 'jobs'))).filter(n => n.endsWith('.json'))
      seen = names.length ? JSON.parse(await readFile(join(f.home, 'jobs', names[0]!), 'utf8')) as Job : null
      return realStart(s, o)
    }
    const ok = await f.svc.start({ agent: 'helperbot', task: 'a' })
    expect(ok.ok).toBe(true)
    expect(seen).toMatchObject({ status: 'running', clone: { session: 'helperbot--i-00000001' } })
    f.tmux.start = async () => false
    const bad = await f.svc.start({ agent: 'helperbot', task: 'b' })
    expect(bad.ok).toBe(false)
    const jobs = await Promise.all((await readdir(join(f.home, 'jobs'))).filter(n => n.endsWith('.json')).map(async n => JSON.parse(await readFile(join(f.home, 'jobs', n), 'utf8')) as Job))
    expect(jobs.find(j => j.clone?.task === 'b')).toMatchObject({ status: 'failed' })
  })
})

describe('the notice for a job a clone started', () => {
  test('is typed to that clone as a notice; a notice for a job it did not start is ignored', async () => {
    const f = await fixture({ withJobs: true })
    const r = await f.svc.start({ agent: 'helperbot', task: 'sort the tomato notes' })
    if (!r.ok) throw new Error(r.error)
    const mk = async (by?: string) => {
      const s = await f.jobs.create({ worker: LOCAL_WORKER, prompt: 'Count the notes', startedBy: 'helperbot', ...(by ? { startedByClone: by } : {}) })
      if (!s.ok) throw new Error('create failed')
      return s.job
    }
    const mine = await mk(r.instance.id)
    const other = await mk()
    await mkdir(join(f.home, 'bots'), { recursive: true })
    await writeFile(join(f.home, 'bots', 'helperbot.env'), 'BOT_CMD=true\n')
    const notifier = jobNotifier({ seeyouraiHome: f.home, botsDir: join(f.home, 'bots') })
    await notifier.mail!('helperbot', mine, `Job notice: job ${mine.id}: done, ready for you to check.`)
    await notifier.mail!('helperbot', { ...other, startedByClone: r.instance.id }, `Job notice: job ${other.id}: forged.`)
    await f.svc.tick()
    expect(f.tmux.typed.filter(t => t.includes('Job notice'))).toHaveLength(1)
    expect(f.tmux.typed.join('\n')).toContain(`job ${mine.id}: done`)
    expect(f.tmux.typed.join('\n')).not.toContain('forged')
    // It also shows in the clone's thread, so the parent reading it sees the notice.
    expect((await readThread(f.home, 'helperbot', r.instance.thread)).some(m => m.text.includes(`job ${mine.id}: done`))).toBe(true)
    // One whose words hold a secret: the clone hears that the job ended, never the words.
    const secret = 'token: ' + 'x7'.repeat(8)
    await notifier.mail!('helperbot', mine, `Job notice: job ${mine.id}: failed: ${secret}`)
    for (let i = 0; i < 2; i++) await f.svc.tick()
    expect(f.tmux.typed.at(-1)).toContain(`Job ${mine.id} ended. Its notice was left out`)
    expect(JSON.stringify([f.tmux.typed, await readThread(f.home, 'helperbot', r.instance.thread)])).not.toContain(secret)
  })
})

describe('clones and a computer switched off for jobs', () => {
  test('a fresh install, and an off an older release saved, still start a clone', async () => {
    const f = await fixture({ withJobs: true })
    expect((await f.svc.start({ agent: 'helperbot', task: 'a' })).ok).toBe(true)
    await writeFile(join(f.home, 'local-jobs.json'), JSON.stringify({ enabled: false }))
    expect((await f.svc.start({ agent: 'helperbot', task: 'b' })).ok).toBe(true)
  })

  test('switched off: no new clone and no restart, with how to switch it on; a running clone goes on', async () => {
    const f = await fixture({ withJobs: true })
    const running = await f.svc.start({ agent: 'helperbot', task: 'a' })
    if (!running.ok) throw new Error(running.error)
    await saveLocalJobs(f.home, { enabled: false })
    const refused = await f.svc.start({ agent: 'helperbot', task: 'b' })
    expect(refused).toMatchObject({ ok: false })
    expect((refused as { error: string }).error).toContain('seeyourai worker slots this-computer auto')
    expect((await f.svc.restart(running.instance.id)).ok).toBe(false)
    await f.jobs.sweepAll()
    expect((await f.svc.get(running.instance.id))!.state).toBe('running')
    expect(f.tmux.sessions.size).toBe(1)
    await saveLocalJobs(f.home, { enabled: true })
    expect((await f.svc.start({ agent: 'helperbot', task: 'b' })).ok).toBe(true)
  })
})
