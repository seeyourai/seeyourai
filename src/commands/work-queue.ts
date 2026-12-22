// WORK THE QUEUE, the service (workers/work-queue.ts holds the rules): one run at a time, started by the owner, that
// takes the next ready card from the top of an agent's board whenever a slot is free, as a normal Run now job, until
// its budget, window or the weekly plan says stop; then it lets the running jobs finish and sends ONE summary.
// A run that stays on (window `always`) does not end there: it waits, its limits begin again each day, and it sends one
// summary a day. A card it started, or could not start, is left alone until the card says something else.
//
// The run is kept in <home>/queue/work.json (0600), so it carries on after the dashboard restarts. It is advanced by
// `tick()`, which the daemon calls on its job timer. Nothing here sleeps: the clock and everything it reads are passed
// in, and a card is only ever started through the same checks as Run now (job-routes.ts startQueuedJob).

import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { boardOf } from '../board/index.ts'
import type { BoardTask } from '../lib/core/board-model.ts'
import { ALREADY_STARTED, chooseRunner, dayStart, deadlineFor, inQuietHours, isOpenRun, planFull, type QueueGrant, type QueueOptions, type QueueStart, readyCards, statusWords, staysOn, stopNow, type StopReason, type SummaryJob, summaryText, usdCommitted, validDay, validQueueOptions, windowAt } from '../workers/app.ts'
import { isFinal, type Job, jobLimits, type JobService, LOCAL_WORKER, type QueueAccess, type QueueRun, type QueueStatus } from '../workers/index.ts'
export type { QueueStatus }

export interface WorkQueueDeps {
  home: string
  jobs: JobService
  /** The folder of an agent on this computer; null = none. */
  botDir: (bot: string) => Promise<string | null>
  /** The agent's own declaration (its env file), for its Runs on and job limits. */
  decl: (bot: string) => Promise<Record<string, string | undefined> | undefined>
  /** Make a card's job through Run now's checks; refused = the words why. */
  start: (bot: string, card: string, grant: QueueGrant) => Promise<QueueStart>
  /** The week used, in percent, of the Claude account that this computer's jobs use; null = not known. */
  plan: (computer: string) => Promise<number | null>
  /** Tell the owner through the agent's own channel. True = it reached them. */
  notify: (bot: string, text: string) => Promise<boolean>
  /** The owner's own ceilings for an API-key job (job-limits.ts), so a card's cap is counted as the job will really be made. */
  ownerLimits?: () => Promise<{ maxBudgetUsd?: number; maxTurns?: number }>
  /** Why this run may no longer take cards (Terminal off, sign-in off, no owner signed in); null = fine. Asked every tick. */
  access?: (run: QueueRun) => Promise<string | null>
  /** What the owner's start has right now (sign-in, Terminal, owner sign-outs), noted on the run for `access` to compare with. */
  snapshot?: () => Promise<QueueAccess>
  quiet?: (ms: number) => boolean
  now?: () => number
  log?: (line: string) => void
}

export interface WorkQueue {
  status(bot?: string): Promise<QueueStatus>
  /** Start a run. `apiKey`: the owner's session may bill an API key. Refused while a run is open. */
  begin(options: QueueOptions, o: { apiKey: boolean }): Promise<{ ok: true; run: QueueRun } | { ok: false; error: string; status: number }>
  /** Stop taking cards; running jobs finish. */
  stop(): Promise<QueueRun | null>
  /** One step of the clock: the daemon calls it on its timer. */
  tick(): Promise<void>
}

const WAIT_LIMIT_MS = 24 * 3600_000
/** A run that stays on asks again about a card whose computer has no plan left only this often. */
const PLAN_AGAIN_MS = 5 * 60_000

/** What the card says to do and how, as one short mark. Notes are left out: the job's own closing note is one, and no job is told them. */
const cardSays = (t: BoardTask): string => createHash('sha256')
  .update(JSON.stringify([t.title, t.description, t.acceptance ?? [], [...t.labels].sort(), [...t.assignee].sort(), [...t.dependencies].sort()])).digest('hex').slice(0, 16)

/** The cards this run leaves alone, and why. One that stays on takes a card again once it says something else. */
function leftAlone(run: QueueRun, tasks: readonly BoardTask[]): { card: string; reason: string }[] {
  if (!staysOn(run)) return [...run.jobs.map(j => ({ card: j.card, reason: '' })), ...run.skipped]
  const says = new Map(tasks.map(t => [t.id, cardSays(t)]))
  return [...(run.tried ?? []).map(t => ({ ...t, reason: ALREADY_STARTED })), ...run.skipped].filter(x => says.get(x.card) === x.was)
}

export const queuePath = (home: string): string => join(home, 'queue', 'work.json')

export async function loadRun(home: string): Promise<QueueRun | null> {
  const text = await readFile(queuePath(home), 'utf8').catch(() => null)
  if (!text) return null
  try {
    const r = JSON.parse(text) as { run?: QueueRun | null }
    const run = r.run
    // Anything that does not look like a run is no run: it is never guessed into one.
    return run && typeof run.id === 'string' && validQueueOptions(run.options) && run.access !== undefined && typeof run.access.revoked === 'string' && (staysOn(run) ? validDay(run) : run.today === undefined && run.tried === undefined) && Array.isArray(run.jobs) && Array.isArray(run.skipped) && ['waiting', 'working', 'ending', 'ended'].includes(run.state) ? run : null
  } catch { return null }
}

async function saveRun(home: string, run: QueueRun | null): Promise<void> {
  await mkdir(join(home, 'queue'), { recursive: true, mode: 0o700 })
  await writeFileAtomic(queuePath(home), `${JSON.stringify({ run }, null, 2)}\n`, { mode: 0o600 })
}

export function createWorkQueue(d: WorkQueueDeps): WorkQueue {
  const now = d.now ?? Date.now
  const quiet = d.quiet ?? inQuietHours
  const log = d.log ?? ((l: string) => process.stderr.write(`daemon: queue: ${l}\n`))
  let chain: Promise<unknown> = Promise.resolve()
  /** Cards whose computer had no plan left, and when to ask again (a run that stays on). */
  const planAgain = new Map<string, number>()
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn)
    chain = run.catch(() => {})
    return run
  }
  const planUse = async (computer: string) => ({ computer, used: await d.plan(computer).catch(() => null) })
  /** The plans the run draws on: of each computer its jobs are on, or of this one before there are any. */
  const plansOf = (jobs: readonly Job[]) => Promise.all([...new Set(jobs.length ? jobs.map(j => j.worker) : [LOCAL_WORKER])].map(planUse))
  const mineOf = async (run: QueueRun): Promise<Job[]> => (await d.jobs.list()).filter(j => j.queue === run.id)

  /** What its API-key jobs have spent or may spend; of a run that stays on, those of its day. */
  const spentOf = (run: QueueRun, mine: readonly Job[]) => {
    // By id, never by time: a clock that was wrong when the day turned must not make later jobs free. No list = all count.
    const before = new Set(run.today?.before)
    return usdCommitted(mine.filter(j => !before.has(j.id)))
  }

  /** A job made just before the daemon died is in no list: it joins the run's, so a summary names it. */
  async function adopt(run: QueueRun): Promise<void> {
    const known = new Set([...run.jobs.map(j => j.id), ...(run.told ?? [])])
    const lost = (await mineOf(run)).filter(j => !known.has(j.id))
    if (!lost.length) return
    run.jobs.push(...lost.map(j => ({ id: j.id, card: j.card?.id ?? j.id, title: '', at: j.createdAt })))
    await saveRun(d.home, run)
  }

  async function sendSummary(run: QueueRun): Promise<Set<string>> {
    const parts: SummaryJob[] = []
    for (const ref of run.jobs) {
      const got = await d.jobs.events(ref.id, 0, 0).catch(() => null)
      parts.push({ ref, job: got?.job ?? null, events: got?.events ?? [] })
    }
    // A job named while it was still running was counted then, with all it may spend.
    const spent = usdCommitted(parts.flatMap(p => (p.job && !p.ref.told ? [p.job] : [])))
    const plans = await plansOf(parts.flatMap(p => (p.job ? [p.job] : [])))
    const text = summaryText(run, parts, { spentUsd: spent, plans })
    let reached = false
    try { reached = await d.notify(run.options.bot, text) } catch (e) { log(`summary for ${run.options.bot}: ${e instanceof Error ? e.message : String(e)}`) }
    run.summary = reached ? 'sent' : 'unreached'
    return new Set(parts.flatMap(p => (p.job && !isFinal(p.job.status) ? [p.ref.id] : [])))
  }

  /**
   * A new day of a run that stays on: its limits begin again, and the summary of what ran is owed (held in quiet hours).
   * Saved before it is sent, so a daemon that dies in between tells it the next day instead of twice.
   */
  async function turnDay(run: QueueRun): Promise<void> {
    const from = dayStart(now())
    // Only ever forward: a clock set back does not give the limits again.
    if (from > run.today!.from) {
      run.today = { from, jobs: 0, before: (await mineOf(run)).map(j => j.id) }
      if (run.jobs.length) run.summary = 'held'
      else run.skipped = []
      await saveRun(d.home, run)
    }
    if (run.summary !== 'held' || quiet(now())) return
    run.summary = 'none'
    await saveRun(d.home, run)
    const open = await sendSummary(run)
    log(`run ${run.id}: summary of the day ${run.summary}`)
    // One that reached nobody keeps its jobs for the next. A job still running is told again when it has ended.
    if ((run.summary as QueueRun['summary']) === 'sent') {
      const kept = new Set((await mineOf(run)).map(j => j.id))
      run.told = [...(run.told ?? []), ...run.jobs.filter(j => !open.has(j.id)).map(j => j.id)].filter(id => kept.has(id))
      run.jobs = run.jobs.filter(j => open.has(j.id)).map(j => ({ ...j, told: true as const }))
    }
    run.skipped = []
    await saveRun(d.home, run)
  }

  async function finish(run: QueueRun): Promise<void> {
    run.state = 'ended'
    run.endedAt = now()
    // Nobody is told about a run they stopped before it did anything.
    if (run.jobs.length === 0 && run.stopReason === 'stopped') run.summary = 'none'
    else if (quiet(now())) run.summary = 'held'
    else await sendSummary(run)
    await saveRun(d.home, run)
    log(`run ${run.id} ended (${run.stopReason}), ${run.jobs.length} jobs, summary ${run.summary}`)
  }

  /** Take cards while a slot is free. Returns the reason to stop when there is nothing more to take. */
  async function fill(run: QueueRun, mine: Job[]): Promise<StopReason | null> {
    const o = run.options
    const dir = await d.botDir(o.bot)
    if (!dir) return 'stopped'
    const decl = await d.decl(o.bot).catch(() => undefined)
    const owner = d.ownerLimits ? await d.ownerLimits().catch(() => undefined) : undefined
    const stays = staysOn(run)
    // Cards whose computer has no plan left for this run: not skipped for good, the next one may run elsewhere.
    const held = new Set<string>()
    if (stays) for (const [id, until] of planAgain) if (until > now()) held.add(id)
    for (;;) {
      const open = mine.filter(j => !isFinal(j.status)).length
      if (open >= o.slots) return null
      const stop = stopNow(run, now(), { committedUsd: spentOf(run, mine) })
      if (stop) return stop
      const board = await boardOf({ dir, name: o.bot }).read()
      const skip = new Set<string>([...held, ...leftAlone(run, board.tasks).map(s => s.card)].map(s => s.toLowerCase()))
      for (const j of await d.jobs.list()) if (j.card && !isFinal(j.status)) skip.add(j.card.id.toLowerCase())
      const next = readyCards(board.tasks, board.statuses, skip)[0]
      // Nothing ready now, but a running job may finish and unblock a card: keep working until nothing runs and nothing is ready.
      if (!next) return open > 0 && !stays ? null : held.size ? 'plan' : 'empty'
      const was = stays ? cardSays(next) : undefined
      const skipIt = async (reason: string) => {
        if (stays) run.skipped = run.skipped.filter(s => s.card !== next.id)
        run.skipped.push({ card: next.id, reason, ...(was ? { was } : {}) })
        await saveRun(d.home, run)
      }
      const why = await cannotStart(run, next, mine, decl, owner)
      if (why) { await skipIt(why); continue }
      const before = run.tried
      if (was) {
        // Written down before the start: whatever happens in it, this card counts today and is not started again as it is.
        run.today!.jobs++
        run.tried = [...(before ?? []).filter(x => x.card !== next.id), { card: next.id, was }]
        await saveRun(d.home, run)
      }
      const r = await d.start(o.bot, next.id, { queue: run.id, apiKey: run.apiKey, remainingUsd: Math.max(0, o.maxUsd - spentOf(run, mine)), ...(o.runner ? { runner: o.runner } : {}), planFull: async computer => planFull(o, await planUse(computer)) })
      if (!r.ok && was) {
        run.tried = before ?? []
        run.today!.jobs--
      }
      if (!r.ok && r.plan) {
        held.add(next.id.toLowerCase())
        if (stays) { planAgain.set(next.id.toLowerCase(), now() + PLAN_AGAIN_MS); await saveRun(d.home, run) }
        continue
      }
      if (!r.ok) { await skipIt(r.error); continue }
      run.jobs.push({ id: r.job.id, card: next.id, title: next.title, at: now() })
      mine.push(r.job)
      await saveRun(d.home, run)
    }
  }

  /** A reason this card cannot be taken by this run, in words; null = it can. */
  async function cannotStart(run: QueueRun, t: BoardTask, mine: Job[], decl: Record<string, string | undefined> | undefined, owner: { maxBudgetUsd?: number; maxTurns?: number } | undefined): Promise<string | null> {
    const pick = chooseRunner({ ...(run.options.runner ? { asked: run.options.runner } : {}), card: t, ...(decl?.BOT_HARNESS ? { agentHarness: decl.BOT_HARNESS } : {}) })
    if (!pick.ok) return pick.error
    if (pick.runner !== 'agent-sdk') return null
    if (!run.apiKey) return 'it runs on an API key, and this run was not started from an owner session'
    const left = run.options.maxUsd - spentOf(run, mine)
    const cap = jobLimits({ card: t, ...(decl ? { decl } : {}), ...(owner ? { owner } : {}) }).maxBudgetUsd
    return run.options.maxUsd > 0 && cap <= left ? null : `its API-key cap ($${cap.toFixed(2)}) does not fit in what is left of the budget ($${Math.max(0, left).toFixed(2)})`
  }

  async function step(): Promise<void> {
    const run = await loadRun(d.home)
    if (!run) return
    if (run.state === 'ended') {
      if (run.summary === 'held' && !quiet(now())) { await sendSummary(run); await saveRun(d.home, run) }
      return
    }
    const t = now()
    if (run.state === 'waiting' || run.state === 'working') {
      const why = d.access ? await d.access(run).catch(() => 'the access check failed') : null
      if (why) {
        log(`run ${run.id} stopped: ${why}`)
        run.stopReason = 'access'
        if (run.state === 'waiting') { await finish(run); return }
        run.state = 'ending'
        await saveRun(d.home, run)
      }
    }
    // A run that never saw its window open (a window it cannot meet, a day passed) does not wait for ever.
    if (run.state === 'waiting' && !staysOn(run) && t - run.startedAt > WAIT_LIMIT_MS) { run.stopReason = 'expired'; await finish(run); return }
    if (run.state === 'waiting') {
      const w = run.options.window
      if (w.kind === 'daily' && !windowAt(w, t).open) return
      run.state = 'working'
      run.workStartedAt = t
      const dl = deadlineFor(run.options, t)
      if (dl) run.deadline = dl
      await saveRun(d.home, run)
    }
    if (run.state === 'working' || run.state === 'ending') await adopt(run)
    if (run.state === 'working' && staysOn(run)) await turnDay(run)
    const mine = await mineOf(run)
    if (run.state === 'working') {
      const stop = stopNow(run, t, { committedUsd: spentOf(run, mine) }) ?? await fill(run, mine)
      if (staysOn(run) && (stop === null || stop === 'jobs' || stop === 'money' || stop === 'plan' || stop === 'empty')) {
        if (run.waits !== (stop ?? undefined)) {
          if (stop) run.waits = stop
          else delete run.waits
          await saveRun(d.home, run)
        }
      } else if (stop) { run.state = 'ending'; run.stopReason = stop; await saveRun(d.home, run) }
    }
    if (run.state === 'ending' && mine.every(j => isFinal(j.status))) {
      // A job may have ended since the list was read; one more look so the summary never calls it still running.
      const again = await mineOf(run)
      if (again.every(j => isFinal(j.status))) await finish(run)
    }
  }

  return {
    async status(bot) {
      return serial(async () => {
        const run = await loadRun(d.home)
        const mine = run ? await mineOf(run) : []
        const plans = await plansOf(mine)
        const known = plans.flatMap(p => p.used ?? [])
        const plan = known.length ? Math.max(...known) : null
        const open = mine.filter(j => !isFinal(j.status)).length
        const committedUsd = run ? spentOf(run, mine) : 0
        let ready: number | undefined
        let left: { card: string; reason: string }[] | undefined
        const name = bot ?? run?.options.bot
        const dir = name ? await d.botDir(name) : null
        if (dir && name) {
          const b = await boardOf({ dir, name }).read().catch(() => null)
          const cards = new Set(b ? readyCards(b.tasks, b.statuses).map(t => t.id) : [])
          if (b) ready = cards.size
          if (b && isOpenRun(run) && staysOn(run) && name === run.options.bot) {
            left = leftAlone(run, b.tasks).filter(l => cards.has(l.card))
            ready = cards.size - new Set(left.map(l => l.card)).size
          }
        }
        // What each card said is for this file only.
        const { tried: _tried, ...shown } = run ?? {} as QueueRun
        return { run: run && shown, words: statusWords(run, now(), { open, committedUsd, ...(left ? { left } : {}) }), open, committedUsd, plan, plans, ...(ready !== undefined ? { ready } : {}) }
      })
    },
    begin(options, o) {
      return serial(async () => {
        const cur = await loadRun(d.home)
        if (cur && cur.state === 'ended' && cur.summary === 'held') {
          // The last run's one message is still owed: send it now, or wait until quiet hours end; never overwrite it.
          if (quiet(now())) return { ok: false as const, error: 'the last run\'s summary is held until quiet hours end: start the next run after that', status: 409 }
          await sendSummary(cur)
          await saveRun(d.home, cur)
        }
        if (isOpenRun(cur)) return { ok: false as const, error: `the queue is already being worked (for ${cur.options.bot}): stop it first (seeyourai queue stop)`, status: 409 }
        if (!(await d.botDir(options.bot))) return { ok: false as const, error: `no agent called '${options.bot}' on this computer; add one with: seeyourai agent add`, status: 404 }
        const access = d.snapshot ? await d.snapshot().catch(() => undefined) : undefined
        if (!access) return { ok: false as const, error: 'could not read the sign-in settings, so the run was not started', status: 500 }
        const run: QueueRun = { id: `q-${now().toString(36)}`, options, apiKey: o.apiKey, startedAt: now(), state: 'waiting', access, jobs: [], skipped: [], summary: 'none', ...(options.window.kind === 'always' ? { today: { from: dayStart(now()), jobs: 0 }, tried: [] } : {}) }
        planAgain.clear()
        await saveRun(d.home, run)
        log(`run ${run.id} started for ${options.bot}`)
        return { ok: true as const, run }
      })
    },
    stop() {
      return serial(async () => {
        const run = await loadRun(d.home)
        if (!isOpenRun(run)) return run
        run.stopReason = 'stopped'
        if (run.state === 'working' || run.state === 'ending') {
          run.state = 'ending'
          await saveRun(d.home, run)
        } else await finish(run)
        return run
      })
    },
    tick() {
      return serial(() => step().catch(e => log(`tick: ${e instanceof Error ? e.message : String(e)}`)))
    },
  }
}
