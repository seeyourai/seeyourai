// WORK THE QUEUE, the service (workers/work-queue.ts holds the rules): one run at a time, started by the owner, that
// takes the next ready card from the top of an agent's board whenever a slot is free, as a normal Run now job, until
// its budget, window or the weekly plan says stop; then it lets the running jobs finish and sends ONE summary.
//
// The run is kept in <home>/queue/work.json (0600), so it carries on after the dashboard restarts. It is advanced by
// `tick()`, which the daemon calls on its job timer. Nothing here sleeps: the clock and everything it reads are passed
// in, and a card is only ever started through the same checks as Run now (job-routes.ts startQueuedJob).

import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { boardOf } from '../board/index.ts'
import type { BoardTask } from '../lib/core/board-model.ts'
import { chooseRunner, deadlineFor, inQuietHours, isOpenRun, planFull, type QueueGrant, type QueueOptions, type QueueStart, readyCards, statusWords, stopNow, type StopReason, type SummaryJob, summaryText, usdCommitted, validQueueOptions, windowAt } from '../workers/app.ts'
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

export const queuePath = (home: string): string => join(home, 'queue', 'work.json')

export async function loadRun(home: string): Promise<QueueRun | null> {
  const text = await readFile(queuePath(home), 'utf8').catch(() => null)
  if (!text) return null
  try {
    const r = JSON.parse(text) as { run?: QueueRun | null }
    const run = r.run
    // Anything that does not look like a run is no run: it is never guessed into one.
    return run && typeof run.id === 'string' && validQueueOptions(run.options) && run.access !== undefined && typeof run.access.revoked === 'string' && Array.isArray(run.jobs) && Array.isArray(run.skipped) && ['waiting', 'working', 'ending', 'ended'].includes(run.state) ? run : null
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
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = chain.then(fn)
    chain = run.catch(() => {})
    return run
  }
  const planUse = async (computer: string) => ({ computer, used: await d.plan(computer).catch(() => null) })
  /** The plans the run draws on: of each computer its jobs are on, or of this one before there are any. */
  const plansOf = (jobs: readonly Job[]) => Promise.all([...new Set(jobs.length ? jobs.map(j => j.worker) : [LOCAL_WORKER])].map(planUse))
  const mineOf = async (run: QueueRun): Promise<Job[]> => (await d.jobs.list()).filter(j => j.queue === run.id)

  async function sendSummary(run: QueueRun): Promise<void> {
    const parts: SummaryJob[] = []
    for (const ref of run.jobs) {
      const got = await d.jobs.events(ref.id, 0, 0).catch(() => null)
      parts.push({ ref, job: got?.job ?? null, events: got?.events ?? [] })
    }
    const spent = usdCommitted(parts.flatMap(p => (p.job ? [p.job] : [])))
    const plans = await plansOf(parts.flatMap(p => (p.job ? [p.job] : [])))
    const text = summaryText(run, parts, { spentUsd: spent, plans })
    let reached = false
    try { reached = await d.notify(run.options.bot, text) } catch (e) { log(`summary for ${run.options.bot}: ${e instanceof Error ? e.message : String(e)}`) }
    run.summary = reached ? 'sent' : 'unreached'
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
    // Cards whose computer has no plan left for this run: not skipped for good, the next one may run elsewhere.
    const held = new Set<string>()
    for (;;) {
      const open = mine.filter(j => !isFinal(j.status)).length
      if (open >= o.slots) return null
      const stop = stopNow(run, now(), { committedUsd: usdCommitted(mine) })
      if (stop) return stop
      const board = await boardOf({ dir, name: o.bot }).read()
      const skip = new Set<string>([...held, ...run.jobs.map(j => j.card), ...run.skipped.map(s => s.card)].map(s => s.toLowerCase()))
      for (const j of await d.jobs.list()) if (j.card && !isFinal(j.status)) skip.add(j.card.id.toLowerCase())
      const next = readyCards(board.tasks, board.statuses, skip)[0]
      // Nothing ready now, but a running job may finish and unblock a card: keep working until nothing runs and nothing is ready.
      if (!next) return open > 0 ? null : held.size ? 'plan' : 'empty'
      const why = await cannotStart(run, next, mine, decl, owner)
      if (why) { run.skipped.push({ card: next.id, reason: why }); await saveRun(d.home, run); continue }
      const r = await d.start(o.bot, next.id, { queue: run.id, apiKey: run.apiKey, remainingUsd: Math.max(0, o.maxUsd - usdCommitted(mine)), ...(o.runner ? { runner: o.runner } : {}), planFull: async computer => planFull(o, await planUse(computer)) })
      if (!r.ok && r.plan) { held.add(next.id.toLowerCase()); continue }
      if (!r.ok) { run.skipped.push({ card: next.id, reason: r.error }); await saveRun(d.home, run); continue }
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
    const left = run.options.maxUsd - usdCommitted(mine)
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
    if (run.state === 'waiting' && t - run.startedAt > WAIT_LIMIT_MS) { run.stopReason = 'expired'; await finish(run); return }
    if (run.state === 'waiting') {
      const w = run.options.window
      if (w.kind === 'daily' && !windowAt(w, t).open) return
      run.state = 'working'
      run.workStartedAt = t
      const dl = deadlineFor(run.options, t)
      if (dl) run.deadline = dl
      await saveRun(d.home, run)
    }
    const mine = await mineOf(run)
    if (run.state === 'working') {
      const stop = stopNow(run, t, { committedUsd: usdCommitted(mine) }) ?? await fill(run, mine)
      if (stop) { run.state = 'ending'; run.stopReason = stop; await saveRun(d.home, run) }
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
        const committedUsd = usdCommitted(mine)
        let ready: number | undefined
        const name = bot ?? run?.options.bot
        const dir = name ? await d.botDir(name) : null
        if (dir && name) { const b = await boardOf({ dir, name }).read().catch(() => null); if (b) ready = readyCards(b.tasks, b.statuses).length }
        return { run, words: statusWords(run, now(), { open, committedUsd }), open, committedUsd, plan, plans, ...(ready !== undefined ? { ready } : {}) }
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
        const run: QueueRun = { id: `q-${now().toString(36)}`, options, apiKey: o.apiKey, startedAt: now(), state: 'waiting', access, jobs: [], skipped: [], summary: 'none' }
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
