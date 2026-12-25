// Talking with a session that runs. What goes in (send.ts) is on the job's record: what `job say` wrote, and the answers to its
// questions. Each is tried once: the run file says so before the command starts, so after a crash in between it is "it may not have
// arrived", never sent again. One goes at a time, at most one in a step of the job, and none once the job is cancelled or ended: a
// command under way is ended then, and the word to stop goes next.
//
// A question goes to the agent the way any job's does, and the job waits for its answer with its place kept. Its answer goes before
// any other message, and a plain one waits while a question is open: a session that asks would take it for the word to go on.
//
// All of this runs within the job's own step (runner.ts), which alone writes its run.

import type { JobService } from '../job-files.ts'
import type { JobMail } from '../job-mail.ts'
import { isFinal, type Job, type SessionMessage } from '../job-store.ts'
import type { CloudAccount, CloudRoutine } from './accounts.ts'
import { workBranch } from './protocol.ts'
import type { Run } from './run-file.ts'
import type { CloudVoice } from './send.ts'
import { messageRefusal, messageText, stopText } from './text.ts'

/** For the word to stop, the look at the sign-in included: a cancelled job must end within the minute it is given. */
const STOP_LIMIT_MS = 20_000
const STOP_SIGN_IN_MS = 10_000
/** While a message is on its way: how often the job is looked at. */
const WATCH_MS = 1_000

/** Nobody has cancelled it, and it has not ended. */
export const goesOn = (job: Job | null): job is Job => !!job && !isFinal(job.status) && job.status !== 'queued' && !job.cancelRequested

/** What `work` gives, or null once the signal goes: `work` changes nothing, so it may end by itself. */
const orGone = <T>(work: Promise<T>, signal: AbortSignal): Promise<T | null> => new Promise((done, fail) => {
  const gone = () => done(null)
  if (signal.aborted) gone()
  signal.addEventListener('abort', gone, { once: true })
  work.then(done, fail).finally(() => signal.removeEventListener('abort', gone))
})

export function createTalk(o: {
  jobs: JobService
  mail?: Pick<JobMail, 'send'>
  voice: CloudVoice
  names: () => Promise<string[]>
  now: () => number
  log: (line: string) => void
  save: (run: Run) => Promise<void>
  /** A line in the job's log; saves the run too. */
  event: (run: Run, ev: Record<string, unknown>) => Promise<void>
  workerOf: (run: Run) => string
  /** This dashboard is on its way out: nothing new goes into a session. */
  stopped: () => boolean
}) {
  const { jobs, voice, save, workerOf } = o

  /** The session that works on this job, or why no message can go to it. After a second start nobody can say which of the two it is. */
  const sessionOf = (run: Run): { session: string } | { why: string } =>
    run.calls > 1 ? { why: 'it was started twice, and it is not known which of the two sessions has the job' } : run.session ? { session: run.session } : { why: 'its session is not known: the start call gave no answer' }

  /** `work` with a signal that goes once the job is cancelled or has ended. */
  const whileItGoesOn = async (id: string, work: (gone: AbortSignal) => Promise<void>): Promise<void> => {
    const gone = new AbortController()
    const timer = setInterval(() => void jobs.get(id).then(j => { if (!goesOn(j)) gone.abort() }).catch(() => {}), WATCH_MS)
    try { await work(gone.signal) } finally { clearInterval(timer) }
  }

  /** The message whose turn it is. */
  const nextOf = (run: Run, job: Job): SessionMessage | undefined => {
    const waiting = (job.toSession ?? []).filter(m => m.state === 'waiting' && !run.messages?.[m.n])
    return waiting.find(m => m.question !== undefined) ?? (job.questions?.some(q => q.answer === undefined) ? undefined : waiting[0])
  }
  /** One message, tried once. What became of it is in the run file; settle passes it on. */
  const sendOne = async (run: Run, account: CloudAccount, routine: CloudRoutine, m: SessionMessage, question: string | undefined): Promise<void> => {
    const nth = Object.keys(run.messages ?? {}).length
    const mark = (state: 'sending' | 'sent' | 'unsure' | 'refused', why?: string) => { (run.messages ??= {})[m.n] = { state, nth, ...(why ? { why } : {}) }; return save(run) }
    const to = sessionOf(run)
    if ('why' in to) return mark('refused', to.why)
    const refused = messageRefusal(m.text, { names: await o.names(), token: routine.token })
    if (refused) return mark('refused', refused)
    await whileItGoesOn(run.job, async gone => {
      const as = await orGone(voice.signIn(account), gone)
      // Looked at right before it goes: asking for the sign-in can take seconds.
      if (!as || !goesOn(await jobs.get(run.job)) || o.stopped()) return
      if (!as.ok) return mark('refused', as.error)
      await mark('sending')
      const r = await voice.send(as.as, to.session, messageText({ job: run.job, n: m.n, words: m.text, ...(question === undefined ? {} : { question }) }), { signal: gone })
      await (r.is === 'sent' ? mark('sent') : mark(r.is === 'unknown' ? 'unsure' : 'refused', gone.aborted && r.is === 'unknown' ? 'the job ended while it was being sent' : r.reason))
    })
  }
  /** The agent's answers by mail, and then the next message, if one may go. */
  const sendNext = async (run: Run, account: CloudAccount, routine: CloudRoutine): Promise<void> => {
    // A wait that does not wait: it reads the agent's mail, and an answer there goes on the record as one given any other way.
    const open = (await openQuestionsOf(run))[0]
    if (open?.q) await jobs.tool(run.job, workerOf(run), run.jobKey, { tool: 'wait', question: open.q, waitS: 0 })
    const job = await jobs.get(run.job)
    const m = goesOn(job) ? nextOf(run, job) : undefined
    if (!m) return
    await sendOne(run, account, routine, m, job!.questions?.find(q => q.id === m.question)?.text)
    await settle(run, await jobs.get(run.job))
  }

  /** An answer did not go: its question is asked once more, by the clock of the first time. What to tell the agent of it. */
  const askAgain = async (run: Run, question: string): Promise<string> => {
    const was = run.asks?.find(a => a.q === question)
    if (!was || (!was.again && !run.asking)) return ''
    if (!was.again) { was.again = true; run.asks!.push({ text: was.text, at: was.at }); await save(run) }
    const refused = await fileAsks(run)
    return refused ? `\nIts question cannot be asked again (${refused}), so the job ends with it.` : '\nIts question is open again. Answer it once more when that is mended; a reply to this mail is taken as the answer.'
  }
  /** What became of the messages that were tried goes on the job's record, also when the job has ended since, and to the agent. Each is marked as told only then, so a crash in between has it told again. */
  const settle = async (run: Run, job: Job | null): Promise<void> => {
    for (const [n, got] of Object.entries(run.messages ?? {})) {
      const m = job?.toSession?.find(x => x.n === Number(n))
      if (got.told || !job || !m) continue
      if (got.state === 'sending') Object.assign(got, { state: 'unsure', why: 'the dashboard stopped while it was being sent' })
      const on = goesOn(job) && !run.end
      await jobs.sessionHeard(run.job, workerOf(run), run.jobKey, { n: m.n, state: got.state as 'sent' | 'unsure' | 'refused', ...(got.why ? { why: got.why } : {}) })
      const what = m.question ? `The answer to ${m.question}` : `Message ${n}`
      const words = got.state === 'sent' ? `${what} was sent to the session.` : got.state === 'refused' ? `${what} was not sent to the session: ${got.why}`
        : `${what} may not have arrived: ${got.why}. ${on ? 'It is not sent again by itself: look at claude.ai, or send it again.' : 'Look at claude.ai.'}`
      let more = ''
      if (got.state === 'refused') { if (m.question && on) more = await askAgain(run, m.question) }
      else {
        // Another question may be the one it asks now: that one stays.
        if (m.question && run.asks?.find(a => a.q === m.question)?.text === run.asking?.question) delete run.asking
        run.quietMs = 0
        run.lastOkAt = o.now()
      }
      if (got.state !== 'sent' && job.agent && o.mail) await o.mail.send({ agent: job.agent, jobId: job.id, subject: `A message for job ${job.id} ${got.state === 'refused' ? 'was not sent' : 'may not have arrived'}`, body: `${words}${more}` }).catch(e => o.log(`job ${job.id}: could not mail: ${e instanceof Error ? e.message : String(e)}`))
      got.told = true
      await (isFinal(job.status) ? save(run) : o.event(run, { type: 'progress', text: words }))
    }
  }

  /** The session's questions nobody has answered yet; one not filed yet counts. */
  const openQuestionsOf = async (run: Run) => {
    if (!run.asks?.length) return []
    const questions = (await jobs.get(run.job))?.questions ?? []
    return run.asks.filter(a => !a.q || questions.some(q => q.id === a.q && q.answer === undefined))
  }
  /** Put its questions to the agent, as any job's: on the job, on its card and by mail. Why not, when one is refused (a job may ask only so often). */
  const fileAsks = async (run: Run): Promise<string | null> => {
    for (const a of run.asks ?? []) {
      if (a.q) continue
      const have = (await jobs.get(run.job))?.questions ?? []
      const filed = a.before === undefined ? undefined : have[a.before]
      if (filed) a.q = filed.id
      else {
        a.before = have.length
        await save(run)
        const r = await jobs.tool(run.job, workerOf(run), run.jobKey, { tool: 'ask', question: a.text })
        if (!r.ok) return r.error
        a.q = (r as { question?: string }).question!
      }
      await save(run)
    }
    return null
  }
  /** The session asks, and has ended its turn. One that is asked again while it is open is the same question. */
  const asked = async (run: Run, asking: NonNullable<Run['asking']>): Promise<string | null> => {
    const open = await openQuestionsOf(run)
    run.asking = asking
    if (!open.some(a => a.text === asking.question)) (run.asks ??= []).push({ text: asking.question, at: o.now() })
    await save(run)
    return fileAsks(run)
  }
  /** It works again: every question still open here was answered at claude.ai, or it goes on without. */
  const wentOn = async (run: Run): Promise<void> => {
    for (const a of await openQuestionsOf(run)) if (a.q) await jobs.sessionHeard(run.job, workerOf(run), run.jobKey, { unasked: a.q })
    delete run.asking
    await save(run)
  }
  /** The number of the last message the session says it read: with it, those that went before it. One that may not have arrived is only proven by its own number. */
  const markRead = async (run: Run, read: number): Promise<void> => {
    const nth = (n: number) => run.messages?.[n]?.nth ?? -1
    for (const m of (await jobs.get(run.job))?.toSession ?? []) {
      if ((m.state === 'sent' && nth(m.n) <= nth(read)) || (m.state === 'unsure' && m.n === read)) await jobs.sessionHeard(run.job, workerOf(run), run.jobKey, { n: m.n, state: 'read' })
    }
  }

  /** The job was cancelled, or its time is over: its sessions are asked to stop. Once, as best it can. */
  const askToStop = async (run: Run, accounts: CloudAccount[] | null): Promise<void> => {
    const account = accounts?.find(a => a.name === run.account)
    const sessions = [run.session, run.before].filter(s => s !== undefined)
    if (run.stop !== undefined || !sessions.length || run.end?.kind === 'done' || run.end?.kind === 'blocked') return
    run.stop = 'It was being asked to stop when the dashboard stopped: that may not have arrived.'
    await save(run)
    const since = Date.now()
    const as = account ? await orGone(voice.signIn(account), AbortSignal.timeout(STOP_SIGN_IN_MS)) ?? { ok: false as const, error: 'Claude Code did not say in time who is signed in' }
      : { ok: false as const, error: accounts ? 'its account is not set up here any more' : 'the list of Claude cloud accounts cannot be read' }
    if (!as.ok) run.stop = `It could not be asked to stop: ${as.error}.`
    else {
      const got = await Promise.all(sessions.map(s => voice.send(as.as, s, stopText(run.job, run.start), { limitMs: STOP_LIMIT_MS - (Date.now() - since) })))
      const bad = got.find(g => g.is !== 'sent')
      run.stop = !bad ? `It was asked to stop and to push what it has. What it pushes from now on stays on the branch ${workBranch(run.job, run.start)}.`
        : bad.is === 'refused' ? `It could not be asked to stop: ${bad.reason}.` : `It was asked to stop, but that may not have arrived: ${bad.reason}.`
    }
    await save(run)
  }

  return { sendNext, settle, fileAsks, openQuestionsOf, asked, wentOn, markRead, askToStop }
}
