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
import { asksForSecret, openQuestions, parseToolCall, proposalMail, questionMail, TOOL_LIMITS, type ToolResult } from './job-tools.ts'
import { secretKinds } from '../core/mask-secrets.ts'
import type { BuiltPackage } from './agent-package.ts'
import {
  claim, finish, isFinal, JOB_ID_RE, MAX_JOB_EVENT_BYTES, MAX_PROMPT_BYTES, newJob, requestCancel, sweep, takeEvents, withRunRecord,
  type Job, type JobBilling, type JobEvent, type JobHarness, type Step,
} from './job-store.ts'

export interface JobServiceOpts {
  home: string
  authDirPath: string
  /** The folder of a bot on this computer, for writing on its board; null = no such bot. */
  botDir: (bot: string) => Promise<string | null>
  /** Is this computer's own runner on (lib/jobs/local-jobs.ts)? Then it counts as an enrolled worker. */
  localEnabled?: () => Promise<boolean>
  /** Mail with the agent a job belongs to (commands/job-mail.ts); absent = questions and proposals stay on the card only. */
  mail?: {
    send(o: { agent: string; jobId: string; subject: string; body: string }): Promise<void>
    replies(agent: string, jobId: string): Promise<{ from: string; body: string }[]>
  }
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
  claimNext(worker: string, waitMs?: number, cap?: number, features?: { package?: boolean; tools?: boolean }): Promise<{ job: Job; jobKey: string } | null>
  /** The package of a job, for the worker it is on and only with the job's key; null when there is none (any more). */
  getPackage(id: string, worker: string, jobKey: string | null): Promise<Buffer | null>
  report(id: string, worker: string, jobKey: string | null, seq: number, events: unknown[]): Promise<Step<{ cancel: boolean }>>
  finish(id: string, worker: string, jobKey: string | null, body: { status?: unknown; result?: unknown; exitCode?: unknown; costUsd?: unknown; blocked?: unknown }): Promise<Step>
  /** A job's tool call (lib/jobs/job-tools.ts): only with the job's own key, only about that job. */
  tool(id: string, worker: string, jobKey: string | null, call: unknown): Promise<ToolResult>
  /** The agent or owner answers a question (the oldest open one when none is named). */
  answer(id: string, o: { question?: string; text: string; by: string; force?: boolean }): Promise<{ ok: true; job: Job; question: string } | { ok: false; error: string; status: number }>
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
  const waiting = new Set<string>()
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

  /** Add an event written by the primary itself (a tool's note, an answer); inside serial. */
  const addEvent = async (job: Job, ev: JobEvent): Promise<Job> => {
    const line = JSON.stringify(ev) + '\n'
    const n = Buffer.byteLength(line)
    if (job.eventBytes + n > MAX_JOB_EVENT_BYTES) return { ...job, truncated: true }
    await mkdir(dir, { recursive: true, mode: 0o700 })
    await appendFile(evFile(job.id), line, { mode: 0o600 })
    return { ...job, events: job.events + 1, eventBytes: job.eventBytes + n }
  }

  const oneLine = (s: string, max = 600) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max)}…` : t }

  /** An answer by mail to the job's plus-address becomes the answer to its oldest open question. Inside serial. */
  const pullMail = async (job: Job): Promise<Job> => {
    if (!o.mail || !job.agent || isFinal(job.status)) return job
    let replies: { from: string; body: string }[] = []
    try { replies = await o.mail.replies(job.agent, job.id) } catch (e) { log(`job ${job.id}: could not read its mail: ${e instanceof Error ? e.message : String(e)}`) }
    let next = job
    for (const r of replies) {
      // Only the agent itself (or the dashboard): any other sender's mail is not an answer.
      if (r.from !== job.agent && r.from !== 'dashboard') { log(`job ${job.id}: mail from '${r.from}' is not an answer`); continue }
      const target = openQuestions(next).find(q => !q.alarm)
      if (!target) continue
      const text = r.body.trim().slice(0, TOOL_LIMITS.questionBytes * 2)
      if (!text || secretKinds(text).length) continue
      next = await applyAnswer(next, target.id, text, `mail from ${r.from}`)
    }
    return next
  }

  /** A question or answer goes on the card at once, not at the card's one-note-a-minute pace. */
  const urgent = (job: Job): Job => (job.card ? { ...job, card: { ...job.card, noteAt: 0 } } : job)

  const applyAnswer = async (job: Job, qid: string, text: string, by: string): Promise<Job> => {
    const questions = (job.questions ?? []).map(q => (q.id === qid ? { ...q, answer: text, answeredAt: now(), answeredBy: by } : q))
    const next = await addEvent({ ...job, questions }, { type: 'note', text: `Answer to ${qid} (from ${by}): ${oneLine(text)}` })
    await save(next)
    wake()
    return toCard(urgent(next))
  }

  const refuse = (error: string, status: number): ToolResult => ({ ok: false, error, status })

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
      // Likewise a job for an agent expects the job tools (ask, propose, done): an older worker has none to give it.
      if (step.job.agent && features.tools === false && ['claude', 'ollama'].includes(step.job.harness ?? 'claude')) {
        const ended = finish(step.job, worker, { status: 'failed', result: 'this job is for an agent and expects the job tools (ask, propose, done), and this worker is too old to give them: update it (seeyourai update) and run the job again', exitCode: null }, now())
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
    tool: async (id, worker, jobKey, raw) => {
      const parsed = parseToolCall(raw)
      const pre = async (): Promise<{ job: Job; fail?: undefined } | { fail: ToolResult }> => {
        const job = await read(id)
        if (!job || job.worker !== worker) return { fail: refuse('no such job', 404) }
        // An ended job has dropped its key: say it has ended (to its own worker) rather than 'wrong key'.
        if (isFinal(job.status)) return { fail: refuse(`the job has ended (${job.status}); its tools are closed`, 409) }
        if (!(await keyOk(job, jobKey))) return { fail: refuse('wrong job key', 403) }
        return { job }
      }
      if (!parsed.ok) {
        // A call that makes no sense still costs one of the job's calls, so a loop of them runs out.
        return serial(async (): Promise<ToolResult> => {
          const g = await pre()
          if (g.fail) return g.fail
          const use = { ask: 0, propose: 0, note: 0, link: 0, total: 0, ...g.job.toolUse }
          if (use.total >= TOOL_LIMITS.total) return refuse(`this job has used its ${TOOL_LIMITS.total} tool calls`, 429)
          use.total++
          await save({ ...g.job, toolUse: use })
          return refuse(parsed.error, 400)
        })
      }
      const call = parsed.call
      if (call.tool === 'wait') {
        // Waiting changes nothing and does not count against the limits; the primary holds it up to 25 s.
        const until = now() + (call.waitS ?? TOOL_LIMITS.waitS) * 1000
        const wkey = `${id}:${call.question}`
        if (waiting.has(wkey)) return refuse('this question is already being waited on', 429)
        waiting.add(wkey)
        try {
        for (;;) {
          const r = await serial(async (): Promise<ToolResult | null> => {
            const g = await pre()
            if (g.fail) return !g.fail.ok && g.fail.status === 409 ? { ok: true, answered: false, ended: true } : g.fail
            const job = await pullMail(g.job)
            const q = job.questions?.find(x => x.id === call.question)
            if (!q) return refuse('no such question', 404)
            if (q.answer !== undefined) return { ok: true, answered: true, answer: q.answer }
            return null
          })
          if (r) return r
          const left = until - now()
          if (left <= 0) return { ok: true, answered: false }
          await changed(Math.min(left, 3000))
        }
        } finally { waiting.delete(wkey) }
      }
      return serial(async (): Promise<ToolResult> => {
        const g = await pre()
        if (g.fail) return g.fail
        let job = g.job
        const use = { ask: 0, propose: 0, note: 0, link: 0, total: 0, ...job.toolUse }
        if (use.total >= TOOL_LIMITS.total) return refuse(`this job has used its ${TOOL_LIMITS.total} tool calls`, 429)
        const kind = call.tool === 'done' ? null : call.tool
        if (kind && use[kind] >= TOOL_LIMITS[kind]) return refuse(`this job has used its ${TOOL_LIMITS[kind]} ${kind} calls`, 429)
        use.total++
        if (kind) use[kind]++
        job = { ...job, toolUse: use }

        if (call.tool === 'ask') {
          const alarm = asksForSecret(call.question)
          const qid = `q${(job.questions?.length ?? 0) + 1}`
          const q = { id: qid, text: call.question, askedAt: now(), ...(alarm ? { alarm: true as const } : {}) }
          job = { ...job, questions: [...(job.questions ?? []), q] }
          const text = alarm
            ? `ALARM: job ${job.id} asked for something that looks like a secret (a password, token, key or login). It was NOT sent to the agent and is not answered by itself; only the owner can answer it. Question ${qid}: ${oneLine(call.question, 300)}`
            : `Question ${qid}, the job is blocked until it is answered: ${oneLine(call.question)}`
          job = await addEvent(job, { type: 'note', text })
          if (!alarm && o.mail && job.agent) {
            try { await o.mail.send({ agent: job.agent, jobId: job.id, ...questionMail(job, q) }) }
            catch (e) { log(`job ${job.id}: could not mail its question to ${job.agent}: ${e instanceof Error ? e.message : String(e)}`) }
          }
          await save(job)
          wake()
          job = await toCard(urgent(job))
          return { ok: true, question: qid, ...(alarm ? { alarm: true } : {}) }
        }
        if (call.tool === 'propose') {
          if (secretKinds(call.content).length) return refuse('the content looks like it holds a secret (a token, key or password); it was not sent. Take it out and propose again.', 422)
          if (!o.mail || !job.agent) return refuse('this job has no agent to send a proposal to', 409)
          try { await o.mail.send({ agent: job.agent, jobId: job.id, ...proposalMail(job, call) }) }
          catch (e) { return refuse(`the proposal could not be mailed: ${e instanceof Error ? e.message : String(e)}`, 502) }
          job = { ...job, proposals: [...(job.proposals ?? []), { kind: call.kind, name: call.name, bytes: Buffer.byteLength(call.content), at: now() }] }
          job = await addEvent(job, { type: 'note', text: `Proposed ${call.kind} '${call.name}' to the agent by mail. It is not saved anywhere unless the agent decides to.` })
          await save(job)
          await toCard(job)
          return { ok: true }
        }
        if (call.tool === 'note' || call.tool === 'link') {
          if (call.tool === 'note' && secretKinds(call.text).length) return refuse('the note looks like it holds a secret; it was not written to the card', 422)
          job = await addEvent(job, call.tool === 'note' ? { type: 'note', text: call.text } : { type: 'link', url: call.url, ...(call.label ? { label: call.label } : {}) })
          await save(job)
          wake()
          await toCard(job)
          return { ok: true }
        }
        // done
        const step = finish(job, worker, { status: 'done', result: call.summary, exitCode: 0, ...(call.blocked ? { blocked: true } : {}) }, now())
        if (!step.ok) return refuse(step.error, step.status)
        await save(step.job)
        wake()
        await toCard(step.job)
        return { ok: true, ended: true, outcome: call.blocked ? 'blocked' : 'done' }
      })
    },
    answer: (id, a) => serial(async () => {
      const job0 = await read(id)
      if (!job0) return { ok: false as const, error: 'no such job', status: 404 }
      if (isFinal(job0.status)) return { ok: false as const, error: `the job has ended (${job0.status}); put the answer on its card`, status: 409 }
      const text = a.text.trim()
      if (!text) return { ok: false as const, error: 'an answer needs text', status: 400 }
      if (Buffer.byteLength(text) > TOOL_LIMITS.questionBytes * 2) return { ok: false as const, error: 'the answer is too long', status: 400 }
      if (secretKinds(text).length) return { ok: false as const, error: 'the answer looks like it holds a secret; a job is never sent one', status: 422 }
      const open = openQuestions(job0)
      const q = a.question ? job0.questions?.find(x => x.id === a.question) : open[0]
      if (!q) return { ok: false as const, error: a.question ? `no question '${a.question}' on this job` : 'this job has no open question', status: 404 }
      if (q.answer !== undefined) return { ok: false as const, error: `${q.id} is already answered`, status: 409 }
      if (q.alarm && !a.force) return { ok: false as const, error: `${q.id} asked for a secret: only the owner answers it`, status: 403 }
      const job = await applyAnswer(job0, q.id, text, a.by)
      return { ok: true as const, job, question: q.id }
    }),
    sweepAll: () => serial(async () => {
      const enrolled = await enrolledNow()
      for (const j of await all()) if (!isFinal(j.status) || (j.card && !j.card.closed)) await settle(j, enrolled)
    }),
  }
  return svc
}
