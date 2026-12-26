// This computer's own job runner (workers/local-jobs.ts): the daemon takes jobs "on this-computer"
// the way a worker takes jobs from a primary, with no second computer. Same sandbox, same events,
// timeout, cancel and run record: it is worker-agent.ts's runJob, linked straight to the job
// service instead of over the worker port. Off until the owner turns it on (on by default when the owner
// trusts this computer). How many at once: Auto, a share of the machine and at most the owner's count
// (workers/local-jobs.ts autoRoom), checked each time a job would start; a job waiting for room says why (status().waiting).

import type { RunDeps } from './worker-types.ts'
import { runJob, tidyBusy } from './worker-run-job.ts'
import type { JobLink } from './worker-types.ts'
import { unlockForRemoval } from '../link/agent-package.ts'
import { sweepChecks } from './check-cleanup.ts'
import { CHECKS_ROOT_NAME } from './check-phase.ts'
import { lstat, readdir, realpath } from 'node:fs/promises'
import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import { localTailnet } from '../access/index.ts'
import { JOB_TMP_NAME, normalizeJobHarness } from './job-command.ts'
import { listCommandTmps, removeCommandTmp } from './job-tmp.ts'
import type { JobService } from './job-files.ts'
import { keepJobDir, keptRoot, pruneKept, putBackBefore, removeJobDir, stillOpen } from './workspace.ts'
import { jobSpaceCache, measureJobSpace } from './job-space.ts'
import type { JobSpace } from './job-space-view.ts'
import { interruptedBrief } from './job-restart.ts'
import { startsOverBrief } from './job-limit.ts'
import { KEEP_DAYS, type KeptCheckout } from './job-bundle.ts'
import { OUTPUT_DIR_NAME } from './job-output-words.ts'
import { tryMachineLock } from '../lib/core/machine-lock.ts'
import { jobConfigDir, sweepJobSessions } from './job-session.ts'
import { isFinal, JOB_ID_RE, startOfJob, startsOver } from './job-store.ts'
import {
  autoRoom, type MachineOver, loadLocalJobs, LOCAL_HARNESSES, LOCAL_SLOTS, LOCAL_WORKER, localRunRoot, saveLocalJobs, type LocalJobsConfig, type MachineSample, readMachine,
} from './local-jobs.ts'
export { readMachine } from './local-jobs.ts'
import { createJobGroups, type GroupMembers } from './job-groups.ts'
export { defaultGroupMembers } from './job-groups.ts'
import { defaultBotDirs } from './worker-service.ts'
import { setupGrantFor } from './setup-phase.ts'
import { jobTrustedComputer } from './trusted-computers.ts'
import { redactLogLine } from './worker-inspect.ts'
import { redactSecrets } from '../lib/core/redact-secrets.ts'
import { oneLine } from '../lib/core/one-line.ts'

export interface LocalJobsStatus extends LocalJobsConfig {
  /** The jobs running here now. */
  running: string[]
  /** How many more could start now (Auto), or null when the machine could not be read. */
  room: number | null
  /** With no room in Auto: what holds it back. */
  over?: MachineOver
  /** Only its CPU share says no: the reviewer of a job that waits for it here may start all the same. */
  reviewerRoom?: true
  /** Why a waiting job is not started yet (no room), when that is so. */
  waiting?: string
}

export interface LocalJobRunner {
  /** `recent`: the runner's last look at the machine will do when it is a few seconds old (a new one takes seconds). */
  status(o?: { recent?: boolean }): Promise<LocalJobsStatus>
  /** Change the setting (saved), and start or stop the runner to match. */
  configure(patch: { enabled?: boolean; memoryPct?: number; cpuPct?: number; maxAtOnce?: number }): Promise<LocalJobsStatus>
  /** Start the runner if the saved setting is on. */
  startIfReady(): Promise<void>
  /**
   * The dashboard is stopping: the jobs' programs are ended, and their folders and records stay as they are for the next start, which
   * keeps their work and may go on with them (job-restart.ts). Waits STOP_WAIT_MS at most: a start after a kill finds the same.
   */
  stop(): Promise<void>
  /** Not started yet, or stopping: whether its jobs still run cannot be said now (JobServiceOpts.localPending). With `id`: or that job was interrupted and its record could not be written yet. */
  pending(id?: string): boolean
  /** Is the runner taking jobs now? A job is only accepted for this computer while it is. */
  active(): boolean
  /** What an earlier dashboard left: what its jobs left running is killed, the work of a job that had not ended is kept, the other folders go. Run before starting. */
  sweepLeftovers(): Promise<void>
  /** How much room the job folders here take and what is kept (job-space.ts); undefined until the first measure is done. */
  space?(): JobSpace | undefined
}

export interface LocalJobRunnerOpts {
  /** A job about to end here may go to a worker instead (a repo this computer may not read, a host it cannot reach); true = it went. Else the reason it ends with, when that is not its own. */
  moveElsewhere?: (id: string, jobKey: string, end: Parameters<JobLink['finish']>[0]) => Promise<boolean | { reason: string }>
  home: string
  jobs: JobService
  /** Execute a claimed job (defaults to the sandboxed worker runner). */
  runJob?: typeof runJob
  /** The rest of what a job needs (the harness binaries, the environment...); tests pass fakes. */
  deps?: Partial<Omit<RunDeps, 'home' | 'signal' | 'botDirs'>>
  botDirs?: () => Promise<string[]>
  /** Long-poll seconds (default 5, so the room it was given is at most that old; tests 0). */
  waitS?: number
  /** Wait this long before asking again when a short poll found nothing (default a real 20 ms; tests yield instead of sleeping). */
  pause?: (ms: number) => Promise<void>
  log?: (line: string) => void
  /** The processes still in a process group, each with its working folder (default: ps + lsof; tests pass a fake). */
  groupMembers?: GroupMembers
  /** Kill a whole process group (default process.kill(-pid); tests pass a fake). */
  killGroup?: (pgid: number) => void
  /** The machine now (default: readMachine); null when it cannot be read. Tests pass fake numbers. */
  machine?: () => Promise<MachineSample | null>
  /** How long to wait before looking for room again (default 5 s; tests resolve it by hand). */
  roomWait?: (signal: AbortSignal) => Promise<void>
  now?: () => number
  /** How long stop() waits for the jobs' programs (default STOP_WAIT_MS; tests resolve it by hand). */
  stopWait?: () => Promise<void>
  /** Take this home's one place for running jobs, or null while another dashboard has it (default: a file lock the system drops with its holder). */
  lock?: () => (() => void) | null
  /** Call `fn` once, later, to ask for that place again (default 1 s); returns how to cancel. */
  lockRetry?: (fn: () => void) => () => void
  /** Call `fn` once, later, to write again the record of an interrupted job that could not be written (default 15 s); returns how to cancel. */
  tellRetry?: (fn: () => void) => () => void
}

/** How often the job folders are tidied while the dashboard runs (and after each job). */
const TIDY_EVERY_MS = 10 * 60_000
/** The most a stopping dashboard waits for its jobs' programs to end. */
export const STOP_WAIT_MS = 3_000

/** A started job counts at its estimated cost for this long, before the machine's numbers show it. */
const STARTING_MS = 60_000
/** How old the runner's last look at the machine may be for whoever only shows it. */
const LOOK_REUSE_MS = 15_000
/** Room for more jobs, as one look at the machine had it. */
interface Look { room: number | null; start: boolean; why: string | null; over?: MachineOver; reviewer?: true }

/**
 * Why the runner failed, as one plain line that may go on the job's record: secrets masked, a path inside this app's home
 * shown from there (`<home>/local-jobs/run-0/...`), any other path by its last part only, cut to 200 characters.
 */
export function failureLine(e: unknown, o: { home: string; homeReal?: string; secrets?: string[] }): string {
  const raw = e instanceof Error ? (e.message || e.name) : String(e)
  const roots = [...new Set([o.homeReal, o.home].filter((r): r is string => !!r && r !== '/'))].sort((a, b) => b.length - a.length)
  const paths = raw.replace(/(^|[\s'"`(=,:])(\/[^\s'"`(),]*)/g, (_m, pre: string, p: string) => {
    const root = roots.find(r => p === r || p.startsWith(r + '/'))
    if (root) return `${pre}<home>${p.slice(root.length)}`
    const last = p.split('/').filter(Boolean).at(-1)
    return `${pre}${last ? `…/${last}` : '/'}`
  })
  return oneLine(redactLogLine(redactSecrets(paths, o.secrets ?? [])), 200) || 'an error with no message'
}

export function createLocalJobRunner(o: LocalJobRunnerOpts): LocalJobRunner {
  const log = o.log ?? ((l: string) => process.stderr.write(`local jobs: ${l}\n`))
  let ac: AbortController | null = null
  let loops: Promise<void>[] = []
  const running = new Set<string>()
  /** The folder slots in use (one per running job). */
  const active = new Set<number>()
  /** When each recent job started: counted at its estimated cost until the machine's numbers show it. */
  let starts: number[] = []
  let waiting: string | undefined
  const nowMs = o.now ?? Date.now

  /** Room for more jobs now (Auto): how many (null when the machine cannot be read: then one at a time), and why not when none. */
  const roomNow = async (c: LocalJobsConfig): Promise<Look> => {
    const t = nowMs()
    starts = starts.filter(x => t - x < STARTING_MS)
    const m = await (o.machine ?? readMachine)().catch(() => null)
    const seen = (look: Look): Look => { last = { at: nowMs(), look }; return look }
    // The machine cannot be read: one job at a time, never a guess.
    if (!m) return seen(running.size === 0 ? { room: null, start: true, why: null } : { room: null, start: false, why: 'waiting for the job running here to end (this computer\'s memory and load could not be read, so one job at a time)' })
    const r = autoRoom(m, c, { starting: starts.length, running: running.size })
    const reviewer = r.room === 0 && autoRoom(m, c, { starting: starts.length, running: running.size, beside: true }).room > 0
    return seen({ room: r.room, start: r.room > 0, why: r.why, ...(r.over ? { over: r.over } : {}), ...(reviewer ? { reviewer } : {}) })
  }
  let last: { at: number; look: Look } | null = null
  /** The last look while it is fresh, for a page that asks every few seconds. */
  const lately = async (c: LocalJobsConfig): Promise<Look> =>
    last && nowMs() - last.at < LOOK_REUSE_MS ? last.look : roomNow(c)

  const runRoots = () => Array.from({ length: LOCAL_SLOTS }, (_, i) => localRunRoot(o.home, i))
  const space = jobSpaceCache(() => measureJobSpace({ roots: runRoots(), running, records: join(o.home, 'jobs'), now: nowMs }), { now: nowMs })

  /** The job's side of the wire: this computer's own job service, as the worker's calls would reach it. */
  const linkFor = (id: string, jobKey: string): JobLink => ({
    report: async batch => {
      const r = await o.jobs.report(id, LOCAL_WORKER, jobKey, batch.seq, batch.events, batch.takeOver)
      if (r.ok) return r.job
      // As over the wire: only "no such job" and "wrong key" end it; any other trouble is one missed report.
      return r.status === 404 || r.status === 403 ? 'gone' : { cancel: false }
    },
    terminal: async batch => ((await o.jobs.putTerminal(id, LOCAL_WORKER, jobKey, { ...batch })).ok ? 'ok' : 'off'),
    finish: async body => {
      // Moved to a worker (a repo this computer may not read, a host it cannot reach): nothing ends here.
      const went = await o.moveElsewhere?.(id, jobKey, body).catch(e => { log(`job ${id}: not moved: ${e instanceof Error ? e.message : String(e)}`); return false })
      if (went === true) return
      await o.jobs.finish(id, LOCAL_WORKER, jobKey, went ? { ...body, ...went } : body)
    },
    fetchPackage: () => o.jobs.getPackage(id, LOCAL_WORKER, jobKey),
    sendBundle: async b => { const r = await o.jobs.putBundle(id, LOCAL_WORKER, jobKey, { file: b.file }, b.commits, undefined, b.unfinished); return r.ok ? { ok: true as const } : { ok: false as const, error: r.error } },
    sendPack: async b => { const r = await o.jobs.putPack(id, LOCAL_WORKER, jobKey, { file: b.file }, b.commits, b.base, b.from); return r.ok ? { ok: true as const } : { ok: false as const, error: r.error, status: r.status } },
    fetchStart: () => o.jobs.getStart(id, LOCAL_WORKER, jobKey),
    sendFile: async f => { const r = await o.jobs.putFile(id, LOCAL_WORKER, jobKey, f.name, f.data); return r.ok ? { ok: true as const } : { ok: false as const, error: r.error } },
    tool: call => o.jobs.tool(id, LOCAL_WORKER, jobKey, call),
  })

  /** The process group of each job that runs here (workers/job-groups.ts); the daemon refuses a caller in one of them (workers/job-caller.ts). */
  const groups = createJobGroups({ dir: join(o.home, 'local-jobs', 'pids'), log, ...(o.groupMembers ? { members: o.groupMembers } : {}), ...(o.killGroup ? { kill: o.killGroup } : {}) })

  /** Set by stop(): what ends now is left for the next start, not reported. */
  let leaving = false
  let ready = false
  /** Interrupted jobs whose record could not be written: still open there though nothing of them runs, and tried again (tellAgain). */
  const untold = new Map<string, { claimedAt?: number; why: string; tell: () => Promise<void> }>()
  let noTell = () => {}
  let unlock: (() => void) | null = null
  let noRetry = () => {}
  /** One dashboard runs this home's jobs: a second one would take the first one's running jobs for leftovers. */
  let notOwn = ''
  const own = (): boolean => {
    try {
      unlock ??= (o.lock ?? (() => tryMachineLock(join(o.home, 'local-jobs', 'runner.lock'))))()
      notOwn = 'waiting for another dashboard of this home to stop'
    } catch (e) { notOwn = `waiting for this home's lock for running jobs, which could not be opened: ${failureLine(e, { home: o.home })}` }
    return unlock !== null
  }
  const lockRetry = o.lockRetry ?? ((fn: () => void) => { const t = setTimeout(fn, 1_000); t.unref?.(); return () => clearTimeout(t) })

  /** The leftover sweep under way, if any: a job claimed meanwhile waits for it before it starts. */
  let sweeping: Promise<void> | null = null
  /**
   * Leftovers exist only while no job runs here: a running job's folder, package and pid file are its own, never a leftover.
   * So the sweep runs only then (a second startIfReady while jobs run sweeps nothing), and no job starts until it is over.
   */
  const sweepLeftovers = async (): Promise<void> => {
    if (sweeping) return sweeping
    if (running.size > 0 || active.size > 0) { log('leftover sweep skipped: a job is running here'); return }
    sweeping = sweepNow().finally(() => { sweeping = null })
    return sweeping
  }

  const sweepNow = async () => {
    const allRoots = Array.from({ length: LOCAL_SLOTS }, (_, i) => localRunRoot(o.home, i))
    // A root that is a link is not ours to sweep, nor is where it points: skip it.
    const roots: string[] = []
    for (const r of allRoots) {
      if ((await lstat(r).catch(() => null))?.isSymbolicLink()) log(`${r} is a symlink: not swept`)
      else roots.push(r)
    }
    const realRoots = await Promise.all(roots.map(r => realpath(r).catch(() => r)))
    // What a crashed daemon's jobs left running, before any folder is touched. Those of `mayRun` may still run: it could not be looked for, or could not be ended.
    const mayRun = await groups.endLeft(realRoots)
    // What a job that had not ended was working on is kept, before anything is removed.
    const botDirs = await (o.botDirs ?? (() => defaultBotDirs(o.home)))().catch(() => [] as string[])
    const unsure = await recover(roots, botDirs, mayRun)
    // Their folders go through the same checked removal as a finished job's: never a symlinked root or folder.
    for (const root of roots) {
      // A kept checkout (its commits could not be sent) past its time goes: one log line each.
      for (const id of await pruneKept(o.home, botDirs, { rootDir: root }).catch(() => [] as string[])) log(`removed a kept checkout that was past its time: ${id}`)
      for (const id of await readdir(root).catch(() => [] as string[])) {
        if (!JOB_ID_RE.test(id) || unsure.has(id)) continue
        // Its record says the folder could not be moved aside, at this start or an earlier one.
        if ((await o.jobs.get(id))?.leftAt) { log(`left ${id} in place: it holds the work of an interrupted job`); continue }
        // An earlier folder that could not go back to `.kept` when the job ended (worker-run-job.ts giveBack): once more, or it stays.
        const stuck = await putBackBefore(o.home, id, botDirs, root, join(root, id)).then(() => null, e => (e instanceof Error ? e.message : String(e)))
        if (stuck) { log(`left ${id} in place: it holds earlier work that could not be moved aside: ${stuck}`); continue }
        const r = await removeJobDir(o.home, id, botDirs, root)
        if (!r.removed && r.why !== 'not there') log(`left ${id} in place: ${r.why}`)
      }
      for (const id of await sweepJobSessions(jobConfigDir(o.deps?.env ?? process.env, o.deps?.userHome), root).catch(() => [] as string[])) log(`removed the session of job ${id}, left by an earlier run`)
      // The temp folders of their commands.
      const base = o.deps?.tmpBase
      for (const t of await listCommandTmps(root, base)) await removeCommandTmp({ home: o.home, id: t.id, botDirs, jobsRoot: root, base, log })
      // The copies of checks that were running (check-phase.ts), with what of them still runs.
      await sweepChecks(join(root, CHECKS_ROOT_NAME), log)
      // And the read-only agent packages beside them.
      const pk = join(root, '.package')
      for (const id of await readdir(pk).catch(() => [] as string[])) {
        if (!JOB_ID_RE.test(id)) continue
        await unlockForRemoval(join(pk, id)).catch(() => {})
        const r = await removeJobDir(o.home, id, botDirs, pk)
        if (!r.removed && r.why !== 'not there') log(`left the package of ${id} in place: ${r.why}`)
      }
    }
  }

  /** Does the folder hold more than what the runner itself put there? */
  const holdsWork = async (dir: string): Promise<boolean> => {
    // One that cannot be read may hold work.
    const names = (await readdir(dir).catch((e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? [] : ['?']))).filter(n => n !== JOB_TMP_NAME)
    return names.some(n => n !== OUTPUT_DIR_NAME) || (names.length > 0 && (await readdir(join(dir, OUTPUT_DIR_NAME)).catch(() => [])).length > 0)
  }
  /** The slot root whose `.kept` holds this job's folder. */
  const keptIn = async (roots: string[], id: string): Promise<string | null> => {
    for (const r of roots) if ((await lstat(join(keptRoot(o.home, r), id)).catch(() => null))?.isDirectory()) return r
    return null
  }
  /**
   * The jobs the last dashboard had here when it stopped, however it stopped: their records are still open. Each one's folder is kept
   * and its record told (JobService.restarted). A job that was only queued is not one of them: it waits on. Returns the jobs whose
   * record could not be told: this sweep leaves their folders alone, and tellAgain tries again. `mayRun`: jobs that must not start again.
   */
  const recover = async (roots: string[], botDirs: string[], mayRun: Set<string>): Promise<Set<string>> => {
    const unsure = new Set<string>()
    untold.clear()
    for (const j of await o.jobs.list({ worker: LOCAL_WORKER })) {
      if (isFinal(j.status) || j.status === 'queued' || j.clone) continue
      const tell = async () => {
        // Its work from the first time is still in `.kept`: the second run ended before it was handed over (takeBefore), so the
        // folder of that run is a fresh checkout at most, and goes with the leftovers.
        const early = j.interrupted && !startsOver(j) && await keptIn(roots, j.id)
        let stays: { computer: string; dir: string; why: string } | undefined
        for (const root of early ? [] : roots) {
          if (!await holdsWork(join(root, j.id))) continue
          const k = await keepJobDir(o.home, j.id, botDirs, root)
          if (!k.kept) stays = { computer: hostname(), dir: join(root, j.id), why: failureLine(k.why, { home: o.home }) }
        }
        // What is left holds no work of its own: gone now, so that a job that goes on can make its folder.
        if (!stays) for (const root of roots) await removeJobDir(o.home, j.id, botDirs, root).catch(() => {})
        const at = await keptIn(roots, j.id)
        const { enabled, off } = await loadLocalJobs(o.home)
        const kept: KeptCheckout | null = at ? { computer: hostname(), dir: join(keptRoot(o.home, at), j.id), days: KEEP_DAYS } : null
        const not = !enabled && !off ? 'jobs on this computer are off' : mayRun.has(j.id) ? 'it could not be told whether what it had started still runs' : null
        const r = await o.jobs.restarted(j.id, { kept, ...(stays ? { stays } : {}), not })
        if (!r.ok) log(`job ${j.id}: it was interrupted, but its record needs no word of it: ${r.error}`)
      }
      try { await tell() } catch (e) {
        const why = failureLine(e, { home: o.home })
        unsure.add(j.id)
        untold.set(j.id, { ...(j.claimedAt !== undefined ? { claimedAt: j.claimedAt } : {}), why, tell })
        log(`job ${j.id}: it was interrupted, and its record could not be written; trying again: ${why}`)
      }
    }
    return unsure
  }
  const tellRetry = o.tellRetry ?? ((fn: () => void) => { const t = setTimeout(fn, 15_000); t.unref?.(); return () => clearTimeout(t) })
  /** Ask again, for as long as there are any, to write the records of the jobs in `untold`. */
  const tellLater = () => {
    noTell()
    noTell = untold.size && !leaving ? tellRetry(() => { loops.push(tellAgain()) }) : () => {}
  }
  const tellAgain = async () => {
    for (const [id, u] of untold) {
      if (leaving) return
      try {
        const j = await o.jobs.get(id)
        // Only while the record is as the last dashboard left it.
        if (j && !isFinal(j.status) && j.status !== 'queued' && j.claimedAt === u.claimedAt) await u.tell()
        untold.delete(id)
      } catch (e) { u.why = failureLine(e, { home: o.home }) }
    }
    tellLater()
  }

  /**
   * While the dashboard runs: kept folders past their time go, the others lose their heavy parts, and what an ended job left in a
   * slot no job holds goes (git work is kept, as ever). The start's sweep needs an idle computer; this one does not.
   */
  const tidy = async (): Promise<void> => {
    const botDirs = await (o.botDirs ?? (() => defaultBotDirs(o.home)))()
    for (const [i, root] of runRoots().entries()) {
      const st = await lstat(root).catch(() => null)
      if (!st?.isDirectory()) continue
      // Open, unreadable or marked to stay: not ours to touch. (A kept folder of an open job is safe by stillOpen.)
      const held = new Set<string>()
      for (const id of await readdir(root).catch(() => [] as string[])) {
        if (JOB_ID_RE.test(id) && (await stillOpen(o.home, id) || untold.has(id) || (await o.jobs.get(id))?.leftAt)) held.add(id)
      }
      await tidyBusy({ home: o.home, botDirs, jobsRoot: root, ...(o.deps?.tmpBase ? { tmpBase: o.deps.tmpBase } : {}), ...(o.deps?.scanGit ? { scanGit: o.deps.scanGit } : {}) } as RunDeps, log, groups, () => new Set([...held, ...running]), !active.has(i))
    }
    space.stale()
  }
  /** When the last one was (a start has just swept), and whether a job ended since. */
  let tidiedAt = nowMs()
  let ended = false

  const extraPrivateFor = async (index: number): Promise<string[]> => {
    const h = await realpath(o.home).catch(() => o.home)
    return [join(h, 'jobs'), ...Array.from({ length: LOCAL_SLOTS }, (_, i) => i).filter(i => i !== index).map(i => join(h, 'local-jobs', `run-${i}`))]
  }

  /** One claimed job, run in its own folder slot. */
  const runOne = async (signal: AbortSignal, index: number, got: NonNullable<Awaited<ReturnType<JobService['claimNext']>>>) => {
    const { job, jobKey } = got
    const link = linkFor(job.id, jobKey)
    running.add(job.id)
    try {
      const before = job.interrupted && !startsOver(job) ? await keptIn(Array.from({ length: LOCAL_SLOTS }, (_, i) => localRunRoot(o.home, i)), job.id) : null
      const harness = typeof job.harness === 'string' ? normalizeJobHarness(job.harness) ?? undefined : undefined
      await (o.runJob ?? runJob)({
        id: job.id, prompt: job.interrupted ? `${startsOverBrief(job) ?? interruptedBrief(job, before !== null)}\n\n${job.prompt}` : job.prompt, timeoutSec: job.timeoutSec, jobKey,
        ...(job.repo ? { repo: job.repo } : {}),
        ...(job.ref ? { ref: job.ref } : {}),
        ...(job.withMain ? { withMain: true as const } : {}),
        ...(job.allowHosts?.length ? { allowHosts: job.allowHosts } : {}),
        ...(job.web ? { web: true } : {}),
        ...(job.needs?.length ? { needs: job.needs } : {}),
        // This computer's trust, for a job the owner or the owner's agents started (never one on outside input).
        ...(job.repo ? { setup: await setupGrantFor(o.home, job) } : {}),
        ...(await jobTrustedComputer(o.home, { worker: LOCAL_WORKER, ...(job.outside ? { outside: job.outside } : {}) }) ? { trustedComputer: true as const } : {}),
        ...(harness ? { harness } : {}),
        ...(job.model ? { model: job.model } : {}),
        ...(job.runner === 'agent-sdk' ? { runner: 'agent-sdk' as const, ...(job.maxBudgetUsd ? { maxBudgetUsd: job.maxBudgetUsd } : {}), ...(job.maxTurns ? { maxTurns: job.maxTurns } : {}) } : {}),
        ...(job.agent ? { agent: job.agent } : {}),
        ...(job.package ? { package: { sha256: job.package.sha256, files: job.package.files, bytes: job.package.bytes } } : {}),
        ...startOfJob(job),
        // This computer keeps the files a job brings back (workers/job-outputs.ts).
        files: true,
        unfinished: true,
        ...(job.terminal ? { terminal: true as const } : {}),
        ...(job.takeable ? { takeOver: true as const } : {}),
      }, link, {
        tailnet: localTailnet, env: process.env, userHome: homedir(), localJobs: true,
        ...o.deps, home: o.home, signal, botDirs: await (o.botDirs ?? (() => defaultBotDirs(o.home)))(),
        // Its own folder root per slot; the job store and the other slots' folders are off limits to it.
        jobsRoot: localRunRoot(o.home, index),
        leave: () => leaving, ...(before ? { before } : {}),
        // Real paths (the sandbox matches those): the home resolved once, so slot roots not made yet resolve too.
        extraPrivate: await extraPrivateFor(index),
        onlyHarnesses: LOCAL_HARNESSES,
        onState: st => {
          // The setup step's group, then the agent's (setup is over and its group gone by then): each recorded as it starts.
          if ((st.state === 'setup-started' || st.state === 'started') && st.pid) groups.record(job.id, st.pid)
          else if (st.state === 'cleaned') groups.forget(job.id)
          o.deps?.onState?.(st)
        },
      }, log)
    } catch (e) {
      if (leaving) { log(`job ${job.id}: left for the next start: ${e instanceof Error ? e.name : 'error'}`); return }
      // The reason itself, in one plain line, in the log and on the job's record: no secret, no path outside this app's home.
      const why = failureLine(e, { home: o.home, homeReal: await realpath(o.home).catch(() => o.home), secrets: [jobKey] })
      log(`job ${job.id}: the runner failed before the job could run: ${why}`)
      await link.finish({ status: 'failed', result: `the runner on this computer failed before the job could run: ${why}`, reason: why, exitCode: null }).catch(() => {})
    } finally {
      running.delete(job.id)
      active.delete(index)
      ended = true
      wakeUp()
    }
  }

  /** Wake the dispatcher early (a job ended: there may be room now). */
  let wake: (() => void) | null = null
  const wakeUp = () => { const w = wake; wake = null; w?.() }
  const defaultRoomWait = (signal: AbortSignal) => new Promise<void>(r => {
    const t = setTimeout(r, 5_000)
    wake = () => { clearTimeout(t); r() }
    signal.addEventListener('abort', () => { clearTimeout(t); r() }, { once: true })
  })

  /** Takes a job when there is a free folder and room on the machine (Auto), checked at the moment it would start. */
  const dispatch = async (signal: AbortSignal) => {
    while (!signal.aborted) {
      // Here and not beside: no job is claimed while it works.
      if (ended || nowMs() - tidiedAt >= TIDY_EVERY_MS) {
        ended = false
        tidiedAt = nowMs()
        await tidy().catch(e => log(`housekeeping failed: ${e instanceof Error ? e.message : String(e)}`))
      }
      const c = await loadLocalJobs(o.home)
      // Switched off with jobs still running: they go on, and nothing is asked for.
      if (!c.enabled) {
        waiting = undefined
        await (o.roomWait ?? defaultRoomWait)(signal)
        continue
      }
      const free = Array.from({ length: LOCAL_SLOTS }, (_, i) => i).find(i => !active.has(i))
      const r = await roomNow(c)
      if (free === undefined || !r.start) waiting = free === undefined ? `waiting for one of the ${LOCAL_SLOTS} jobs running here to end` : r.why ?? undefined
      else waiting = undefined
      if (free === undefined || !(r.start || r.reviewer)) {
        await (o.roomWait ?? defaultRoomWait)(signal)
        continue
      }
      let got: Awaited<ReturnType<JobService['claimNext']>>
      try {
        // The most at once, as the records count them: an interrupted job still open there runs nowhere and takes no one's place.
        // Stopping must not wait out a long poll: a claim that lands after it is ended, not run.
        const claim = o.jobs.claimNext(LOCAL_WORKER, r.start ? (o.waitS ?? 5) * 1000 : 0, running.size + untold.size + 1, { terminal: true, takeOver: true, ...(r.start ? {} : { reviewerOnly: true }) })
        const stopped = new Promise<null>(res => signal.addEventListener('abort', () => res(null), { once: true }))
        got = await Promise.race([claim, stopped])
        // A sweep started while the claim was out removes every job folder it finds: start this job only after it.
        while (got && sweeping && !signal.aborted) await Promise.race([sweeping.catch(() => {}), stopped])
        if (signal.aborted) {
          // A stopping dashboard leaves it claimed: the next start queues it again.
          if (!leaving) void claim.then(g => g && o.jobs.finish(g.job.id, LOCAL_WORKER, g.jobKey, { status: 'failed', result: 'this computer stopped running jobs before it started', exitCode: null })).catch(() => {})
          return
        }
      } catch (e) {
        log(`could not ask for work: ${e instanceof Error ? e.message : String(e)}`)
        await new Promise(res => setTimeout(res, 5_000))
        continue
      }
      if (!got && !r.start) { await (o.roomWait ?? defaultRoomWait)(signal); continue }
      if (!got) { if (o.waitS === 0) await (o.pause ?? (ms => new Promise<void>(res => setTimeout(res, ms))))(20); continue }
      active.add(free)
      starts.push(nowMs())
      loops.push(runOne(signal, free, got))
    }
  }

  const halt = async () => {
    const was = ac
    ac = null
    was?.abort()
    wakeUp()
    await Promise.all(loops)
    loops = []
    active.clear()
    waiting = undefined
  }

  const reconcile = async (): Promise<LocalJobsConfig> => {
    const c = await loadLocalJobs(o.home)
    // Switched off by the owner: what runs goes on to its end (the loop takes nothing new). Off any other way ends it, as before.
    if (c.off) { waiting = undefined; wakeUp(); return c }
    if (!c.enabled) { await halt(); return c }
    if (!own()) return c // startIfReady asks again until it has it
    if (!ac) {
      ac = new AbortController()
      loops.push(dispatch(ac.signal).catch(e => log(`runner stopped: ${e instanceof Error ? e.message : String(e)}`)))
    } else wakeUp() // a new share or count takes effect at the next look
    return c
  }

  const status = async (ask: { recent?: boolean } = {}): Promise<LocalJobsStatus> => {
    const c = await loadLocalJobs(o.home)
    const r: Partial<Look> = c.enabled ? await (ask.recent ? lately(c) : roomNow(c)) : {}
    const why = [...(c.enabled && waiting ? [waiting] : []), ...[...untold].map(([id, u]) => `job ${id} was interrupted and waits for its record to be written, which is tried again: ${u.why}`)].join('; ')
    return { ...c, running: [...running], room: r.room ?? null, ...(r.over ? { over: r.over } : {}), ...(r.reviewer ? { reviewerRoom: true as const } : {}), ...(why ? { waiting: why } : {}) }
  }

  const startIfReady = async (): Promise<void> => {
    leaving = false
    noRetry()
    if (!own()) {
      if (waiting !== notOwn) log(notOwn)
      waiting = notOwn
      noRetry = lockRetry(() => void startIfReady().catch(e => log(`did not start: ${e instanceof Error ? e.message : String(e)}`)))
      return
    }
    waiting = undefined
    await sweepLeftovers().catch(e => log(`leftover sweep failed: ${e instanceof Error ? e.message : String(e)}`))
    if (leaving) return
    await reconcile()
    ready = true
    tellLater()
  }

  const stop = async (): Promise<void> => {
    leaving = true
    ready = false
    noRetry()
    noTell()
    let t: ReturnType<typeof setTimeout> | undefined
    const over = halt().then(() => { unlock?.(); unlock = null })
    await Promise.race([over, o.stopWait?.() ?? new Promise<void>(r => { t = setTimeout(r, STOP_WAIT_MS) })])
    clearTimeout(t)
  }

  return {
    status,
    configure: async patch => {
      await saveLocalJobs(o.home, patch)
      await reconcile()
      return status()
    },
    startIfReady,
    stop,
    pending: id => !ready || (id !== undefined && untold.has(id)),
    active: () => ac !== null,
    sweepLeftovers,
    space: () => space.get(),
  }
}
