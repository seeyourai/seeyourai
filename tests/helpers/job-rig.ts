// The rig of the tests about a job that is queued again (job-lost.test.ts, job-limit.test.ts): a primary, an agent with a card, two
// workers and a router, on a clock the test moves. Invented names, temp homes, no ports.
import { expect } from 'bun:test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from '../tmp.ts'
import { authDir } from '../../src/access/auth-store.ts'
import { changeBoard, loadBoard } from '../../src/board/store.ts'
import { createJobService } from '../../src/workers/job-files.ts'
import { BRIEFLY_AWAY_MS } from '../../src/workers/job-lost.ts'
import { moveWaitingJobs } from '../../src/workers/job-queue-move.ts'
import type { JobRouteOpts } from '../../src/workers/job-route-kit.ts'
import { jobRoutes } from '../../src/workers/job-routes.ts'
import { HEARTBEAT_LOST_MS, type Job } from '../../src/workers/job-store.ts'
import { loadLocalJobs } from '../../src/workers/local-jobs.ts'
import { consumeInvite, createInvite, loadWorkers, setWorkerSlots } from '../../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../../src/workers/worker-trust.ts'

export const A = 'demo-linux', B = 'demo-mac'
export const MIN = 60_000
export const LOOP = 15_000
export const feats = 'package,package-v2,job-tools,sdk-runner,instance,steer,web-tools,browser-preflight,late-delivery,helper-start,terminal,take-over,second-start'

/** A primary whose daemon loop runs every 15 s, an agent with a card, and two workers with one slot each. */
export async function rig() {
  const home = await mkdtemp(join(tmpdir(), 'syai-lost-'))
  const aDir = authDir(home)
  for (const name of [A, B]) {
    const inv = await createInvite(aDir, name)
    if (!inv.ok) throw new Error(inv.error)
    const en = await consumeInvite(aDir, inv.token, { nodeId: name, publicKey: newWorkerKeys().publicKey })
    if (!en.ok) throw new Error(en.error)
    await setWorkerSlots(aDir, name, 1)
  }
  const tokens = Object.fromEntries((await loadWorkers(aDir)).workers.map(w => [w.name, w.tokenHash]))
  const botDir = join(home, 'brains', 'helperbot')
  await mkdir(botDir, { recursive: true })
  await writeFile(join(botDir, 'CLAUDE.md'), '# helperbot\n')
  await mkdir(join(home, 'bots'))
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n`)
  const clock = { t: Date.now() }
  await changeBoard(botDir, { action: 'add', title: 'Fix the login page' }, new Date(clock.t))
  const card = (await loadBoard(botDir, 'helperbot')).tasks[0]!.id
  const up: Record<string, boolean> = { [A]: true, [B]: true }
  /** What each computer reports of itself besides that it is there. */
  const info: Record<string, object> = {}
  const mails: { agent: string; subject: string; body: string }[] = []
  const ends: string[] = []
  const logs: string[] = []
  const now = () => clock.t
  const make = () => createJobService({
    home, authDirPath: aDir, botDir: async b => (b === 'helperbot' ? botDir : null), localEnabled: async () => true, now, log: l => logs.push(l), loopMs: LOOP,
    mail: { send: async m => { mails.push(m) }, replies: async () => [] },
    notifier: { tell: async () => true, mail: async (_a, j) => { ends.push(`${j.id} ${j.status}`) } },
  })
  const at = { jobs: make() }
  const cachedInfo = async (name: string) => ({ info: { harnesses: { claude: true }, os: { platform: 'darwin' }, ...info[name] }, lastSeen: clock.t, connected: up[name] })
  const opts = () => ({
    seeyouraiHome: home, jobs: at.jobs, now, identify: async () => null, fromJob: async () => false, localBrowser: async () => false, localGpu: async () => false, localPlatform: () => 'darwin', log: () => {},
    localJobs: { status: async () => ({ ...(await loadLocalJobs(home)), enabled: true, running: [], room: 0 }) }, workerCommands: { touchWorker: () => {}, cachedInfo, pollerEnter: () => {}, pollerLeave: () => {}, claimNext: async () => null },
  }) as unknown as JobRouteOpts
  const call = async (ctx: object, path: string, body?: object, headers: Record<string, string> = {}) => {
    const req = new Request(`http://127.0.0.1:4300${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) } : { headers })
    const r = (await jobRoutes(req, new URL(req.url), ctx as never, opts()))!
    return { status: r.status, body: r.status === 204 ? null : (await r.json()) as Record<string, any> }
  }
  const as = (worker: string) => ({ via: 'worker', access: 'worker', worker: { name: worker, tokenHash: tokens[worker] } })
  /** The router places it (demo-linux first, as its first choice) unless `more` names a computer. */
  const start = async (more: object = {}): Promise<string> => {
    const r = await call({ access: 'full', via: 'session', signIn: true, scope: 'owner' }, '/api/jobs', { prompt: 'Fix the login page', ...more })
    if (r.status !== 201) throw new Error(JSON.stringify(r.body))
    return r.body!.job.id
  }
  const take = async (worker: string, features = feats) => (await call(as(worker), '/api/worker/next?wait=0', undefined, { 'x-worker-features': features })).body?.job as { id: string; jobKey: string; prompt: string } | undefined
  const send = (worker: string, id: string, what: string, key: string, body: object) => call(as(worker), `/api/worker/jobs/${id}/${what}`, body, { 'x-job-key': key })
  const beat = (worker: string, id: string, key: string, seq: number) => send(worker, id, 'events', key, { seq, events: [] })
  /** The daemon's loop for this long, with its look at the waiting jobs. */
  const pass = async (ms: number) => { for (let left = ms; left > 0; left -= LOOP) { clock.t += Math.min(LOOP, left); await at.jobs.sweepAll(); await moveWaitingJobs(opts()) } }
  const job = async (id: string): Promise<Job> => JSON.parse(await readFile(join(home, 'jobs', `${id}.json`), 'utf8')) as Job
  const notes = async () => (await loadBoard(botDir, 'helperbot')).tasks[0]!.comments.map(c => c.body)
  const log = async (id: string) => (await at.jobs.events(id, 0))!.events.map(e => ('text' in e ? e.text : '')).join('\n')
  /** Started, taken by demo-linux, running. */
  const running = async (more: object = {}) => {
    await pass(LOOP)
    const id = await start(more)
    expect((await job(id)).worker).toBe(A)
    const got = (await take(A))!
    expect(got.id).toBe(id)
    expect((await beat(A, id, got.jobKey, 1)).status).toBe(200)
    return { id, key: got.jobKey, prompt: got.prompt }
  }
  /** demo-linux goes quiet, until its job is given away. */
  const goes = async () => { up[A] = false; await pass(HEARTBEAT_LOST_MS + BRIEFLY_AWAY_MS + 2 * LOOP) }
  return { home, aDir, tokens, botDir, card, clock, up, info, mails, ends, logs, at, make, opts, call, as, start, take, send, beat, pass, job, notes, log, running, goes }
}
