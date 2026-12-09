// The jobs this computer has handed to workers, on disk, and the waiting around them.
//
//   <home>/jobs/<id>.json          the job (job-store.ts)
//   <home>/jobs/<id>.events.jsonl  its events, one per line, in order
//
// One service per daemon: it does one change at a time, wakes long polls when something changes,
// and turns events into notes on the job's card (job-card.ts) with the board code that already
// exists (lib/bot/board.ts changeBoard), signed as the job.

import { appendFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { digest, randomToken, timingSafeEqual } from '../access/auth-store.ts'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { changeBoard } from '../bot/board.ts'
import { loadWorkers } from './worker-tokens.ts'
import { LOCAL_WORKER } from './local-jobs.ts'
import { planCard, jobAuthor } from './job-card.ts'
import type { BuiltPackage } from './agent-package.ts'
import {
  claim, finish, isFinal, JOB_ID_RE, MAX_PROMPT_BYTES, newJob, requestCancel, sweep, takeEvents, withRunRecord,
  type Job, type JobBilling, type JobEvent, type JobHarness, type Step,
} from './job-store.ts'

export interface JobServiceOpts {
  home: string
  authDirPath: string
  /** The folder of a bot on this computer, for writing on its board; null = no such bot. */
  botDir: (bot: string) => Promise<string | null>
  /** Is this computer's own runner on (lib/jobs/local-jobs.ts)? Then it counts as an enrolled worker. */
  localEnabled?: () => Promise<boolean>
  now?: () => number
  log?: (line: string) => void
}

export interface JobService {
  create(o: {
    worker: string
    prompt: string
    repo?: string
    ref?: string
    harness?: JobHarness
    model?: string
    timeoutSec?: number
    askedBy?: string
    card?: { bot: string; id: string }
    billing?: JobBilling
    /** Makes the agent package for the job once its id is known; an error refuses the job (nothing is saved). */
    buildPackage?: (jobId: string) => Promise<BuiltPackage>
  }): Promise<Step>
  get(id: string): Promise<Job | null>
  list(o?: { card?: string; worker?: string; agent?: string }): Promise<Job[]>
  /** Events from number `after` on, waiting up to `waitMs` for one (or for the job to end). */
  events(id: string, after: number, waitMs?: number): Promise<{ job: Job; events: JobEvent[]; next: number } | null>
  cancel(id: string): Promise<Job | null>
  /** The worker asks for work, waiting up to `waitMs`. */
  claimNext(worker: string, waitMs?: number, cap?: number, features?: { package?: boolean }): Promise<{ job: Job; jobKey: string } | null>
  /** The package of a job, for the worker it is on and only with the job's key; null when there is none (any more). */
  getPackage(id: string, worker: string, jobKey: string | null): Promise<Buffer | null>
  report(id: string, worker: string, jobKey: string | null, seq: number, events: unknown[]): Promise<Step<{ cancel: boolean }>>
  finish(id: string, worker: string, jobKey: string | null, body: { status?: unknown; result?: unknown; exitCode?: unknown; costUsd?: unknown; blocked?: unknown }): Promise<Step>
  /** Time's effects on every open job (lost, timed out, revoked), and late card notes. */
  sweepAll(): Promise<void>
}

export const jobsDir = (home: string): string => join(home, 'jobs')
export const newJobId = (): string => `j-${randomBytes(5).toString('hex')}`

export function createJobService(o: JobServiceOpts): JobService {
  const dir = jobsDir(o.home)
  const now = o.now ?? Date.now
  const log = o.log ?? ((l: string) => process.stderr.write(`daemon: jobs: ${l}\n`))
  const file = (id: string) => join(dir, `${id}.json`)
  const evFile = (id: string) => join(dir, `${id}.events.jsonl`)
  const pkgFile = (id: string) => join(dir, `${id}.package.tar.gz`)

  // One change at a time.
  let chain: Promise<unknown> = Promise.resolve()
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn)
    chain = run.catch(() => {})
    return run
  }
  // Long polls wait for a change, not on a clock of their own.
  let waiters: (() => void)[] = []
  const wake = () => { const w = waiters; waiters = []; for (const f of w) f() }
  const changed = (ms: number) => new Promise<void>(done => {
    const t = setTimeout(() => { waiters = waiters.filter(f => f !== go); done() }, ms)
    const go = () => { clearTimeout(t); done() }
    waiters.push(go)
  })
  async function waitUntil<T>(waitMs: number, check: () => Promise<T | null>): Promise<T | null> {
    const until = now() + Math.max(0, Math.min(waitMs, 60_000))
    for (;;) {
      const hit = await check()
      const left = until - now()
      if (hit !== null || left <= 0) return hit
      await changed(left)
    }
  }

  const read = async (id: string): Promise<Job | null> => {
    if (!JOB_ID_RE.test(id)) return null
    const text = await readFile(file(id), 'utf8').catch(() => null)
    if (text === null) return null
    try { return JSON.parse(text) as Job } catch { return null }
  }
  const save = async (job: Job) => {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await writeFileAtomic(file(job.id), `${JSON.stringify(job, null, 2)}\n`, { mode: 0o600 })
    // The package lives as long as the job is open; the record keeps only its hash.
    if (isFinal(job.status)) await rm(pkgFile(job.id), { force: true }).catch(() => {})
  }
  const allEvents = async (id: string): Promise<JobEvent[]> => {
    const text = await readFile(evFile(id), 'utf8').catch(() => '')
    const out: JobEvent[] = []
    for (const line of text.split('\n')) {
      if (!line) continue
      try { out.push(JSON.parse(line) as JobEvent) } catch { /* a torn last line */ }
    }
    return out
  }
  const all = async (): Promise<Job[]> => {
    const names = await readdir(dir).catch(() => [] as string[])
    const jobs: Job[] = []
    for (const n of names) {
      const m = /^(j-[a-z0-9]+)\.json$/.exec(n)
      const j = m ? await read(m[1]!) : null
      if (j) jobs.push(j)
    }
    return jobs.sort((a, b) => a.createdAt - b.createdAt)
  }
  const keyOk = async (job: Job, key: string | null) => !!key && !!job.jobKeyHash && key.length < 200 && timingSafeEqual(await digest(key), job.jobKeyHash)

  /** Write what is due on the job's card, then remember it. Inside serial. */
  const toCard = async (job: Job): Promise<Job> => {
    if (!job.card || job.card.closed) return job
    const plan = planCard(job, await allEvents(job.id), now())
    if (!plan) return job
    const botDir = await o.botDir(job.card.bot)
    if (!botDir) {
      log(`job ${job.id}: bot ${job.card.bot} is gone; its card is not written`)
    } else {
      for (const act of plan.actions) {
        try {
          await changeBoard(botDir, act, new Date(now()), jobAuthor(job), { bot: job.card.bot, by: 'bot' })
        } catch (e) {
          log(`job ${job.id}: could not write on card ${job.card.id}: ${e instanceof Error ? e.message : String(e)}`)
        }
      }
    }
    const next = { ...job, card: plan.card }
    await save(next)
    return next
  }

  /** Sweep one job: revoked, lost, timed out; then its card. Inside serial. */
  const settle = async (job: Job, enrolled: Set<string>): Promise<Job> => {
    const swept = sweep(job, now(), enrolled.has(job.worker))
    if (swept !== job) { await save(swept); wake() }
    return toCard(swept)
  }
  const enrolledNow = async () => {
    const names = new Set((await loadWorkers(o.authDirPath)).workers.map(w => w.name))
    if (await o.localEnabled?.().catch(() => false)) names.add(LOCAL_WORKER)
    return names
  }

  const svc: JobService = {
    create: c => serial(async () => {
      if (!(await enrolledNow()).has(c.worker)) return { ok: false, error: `no worker called '${c.worker}' (seeyourai worker list)`, status: 404 }
      if (!c.prompt.trim()) return { ok: false, error: 'a job needs a prompt', status: 400 }
      if (Buffer.byteLength(c.prompt) > MAX_PROMPT_BYTES) return { ok: false, error: `the prompt is over ${MAX_PROMPT_BYTES / 1024} KB`, status: 400 }
      let id = newJobId()
      while (await read(id)) id = newJobId()
      let built: BuiltPackage | undefined
      if (c.buildPackage) {
        try { built = await c.buildPackage(id) } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e), status: 422 } }
      }
      const { buildPackage: _b, ...rest } = c
      const job = newJob({ id, ...rest, ...(built ? { package: built.record } : {}) }, now())
      if (built) {
        await mkdir(dir, { recursive: true, mode: 0o700 })
        await writeFile(pkgFile(id), built.gz, { mode: 0o600 })
      }
      // No package file without a saved job: if the save fails, the file goes too.
      try { await save(job) } catch (e) { await rm(pkgFile(id), { force: true }).catch(() => {}); throw e }
      wake()
      return { ok: true, job }
    }),
    get: async id => {
      const j = await read(id)
      if (!j || isFinal(j.status)) return j
      return serial(async () => { const fresh = await read(id); return fresh ? settle(fresh, await enrolledNow()) : null })
    },
    list: async (f = {}) => {
      await svc.sweepAll()
      return (await all()).filter(j => (!f.card || j.card?.id.toLowerCase() === f.card.toLowerCase()) && (!f.worker || j.worker === f.worker) && (!f.agent || withRunRecord(j).agent?.toLowerCase() === f.agent.toLowerCase()))
    },
    events: async (id, after, waitMs = 0) => {
      const from = Math.max(0, Math.floor(after) || 0)
      const hit = await waitUntil(waitMs, async () => {
        const job = await svc.get(id)
        if (!job) return { job: null }
        if (job.events > from || isFinal(job.status)) return { job }
        return null
      })
      const job = hit?.job ?? (await read(id))
      if (!job) return null
      const events = (await allEvents(id)).slice(from)
      return { job, events, next: from + events.length }
    },
    cancel: id => serial(async () => {
      const job = await read(id)
      if (!job) return null
      const next = requestCancel(job, now())
      if (next !== job) { await save(next); wake() }
      return toCard(next)
    }),
    claimNext: (worker, waitMs = 0, cap = 1, features = {}) => waitUntil(waitMs, () => serial(async () => {
      const enrolled = await enrolledNow()
      if (!enrolled.has(worker)) return null
      const open = (await all()).filter(j => j.worker === worker && !isFinal(j.status))
      // One job at a time per worker (this computer's own runner may be allowed more).
      for (const j of open) await settle(j, enrolled)
      const still = (await all()).filter(j => j.worker === worker && !isFinal(j.status))
      if (still.filter(j => j.status !== 'queued').length >= Math.max(1, cap)) return null
      const job = still.find(j => j.status === 'queued')
      if (!job) return null
      const jobKey = randomToken(24)
      const step = claim(job, worker, await digest(jobKey), now())
      if (!step.ok) return null
      // A worker that does not say it reads agent packages would drop one without a word: end the job with the reason instead.
      if (step.job.package && features.package === false) {
        const ended = finish(step.job, worker, { status: 'failed', result: 'this job carries an agent package, and this worker is too old to read one: update it (seeyourai update) and run the job again', exitCode: null }, now())
        if (ended.ok) { await save(ended.job); wake() }
        return null
      }
      await save(step.job)
      wake()
      return { job: await toCard(step.job), jobKey }
    })),
    getPackage: (id, worker, jobKey) => serial(async () => {
      const job = await read(id)
      if (!job || job.worker !== worker || isFinal(job.status) || !(await keyOk(job, jobKey))) return null
      return readFile(pkgFile(id)).catch(() => null)
    }),
    report: (id, worker, jobKey, seq, events) => serial(async () => {
      const job = await read(id)
      if (!job || job.worker !== worker) return { ok: false, error: 'no such job', status: 404 }
      if (!isFinal(job.status) && !(await keyOk(job, jobKey))) return { ok: false, error: 'wrong job key', status: 403 }
      const step = takeEvents(job, worker, seq, Array.isArray(events) ? events : [], now())
      if (!step.ok) return step
      const { take, cancel } = step.job
      if (take.length) {
        await mkdir(dir, { recursive: true, mode: 0o700 })
        await appendFile(evFile(id), take.map(e => JSON.stringify(e) + '\n').join(''), { mode: 0o600 })
      }
      let next = step.job.job
      if (next !== job) await save(next)
      next = await settle(next, await enrolledNow())
      if (take.length || next.status !== job.status) wake()
      return { ok: true, job: { cancel: cancel || isFinal(next.status) || !!next.cancelRequested } }
    }),
    finish: (id, worker, jobKey, body) => serial(async () => {
      const job = await read(id)
      if (!job || job.worker !== worker) return { ok: false, error: 'no such job', status: 404 }
      if (!(await keyOk(job, jobKey))) return { ok: false, error: 'wrong job key', status: 403 }
      const step = finish(job, worker, body, now())
      if (!step.ok) return step
      await save(step.job)
      wake()
      return { ok: true, job: await toCard(step.job) }
    }),
    sweepAll: () => serial(async () => {
      const enrolled = await enrolledNow()
      for (const j of await all()) if (!isFinal(j.status) || (j.card && !j.card.closed)) await settle(j, enrolled)
    }),
  }
  return svc
}
