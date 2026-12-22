// This computer's own job runner (workers/local-jobs.ts): the daemon takes jobs "on this-computer"
// the way a worker takes jobs from a primary, with no second computer. Same sandbox, same events,
// timeout, cancel and run record: it is worker-agent.ts's runJob, linked straight to the job
// service instead of over the worker port. Off until the owner turns it on (on by default when the owner
// trusts this computer). How many at once: Auto, a share of the machine and at most the owner's count
// (workers/local-jobs.ts autoRoom), checked each time a job would start; a job waiting for room says why (status().waiting).

import type { RunDeps } from './worker-types.ts'
import { runJob } from './worker-run-job.ts'
import type { JobLink } from './worker-types.ts'
import { unlockForRemoval } from '../link/agent-package.ts'
import { sweepChecks } from './check-cleanup.ts'
import { CHECKS_ROOT_NAME } from './check-phase.ts'
import { execFile } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { lstat, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import { localTailnet } from '../access/index.ts'
import { JOB_TMP_NAME, normalizeJobHarness } from './job-command.ts'
import { listCommandTmps, removeCommandTmp } from './job-tmp.ts'
import type { JobService } from './job-files.ts'
import { keepJobDir, keptRoot, pruneKept, removeJobDir } from './workspace.ts'
import { interruptedBrief } from './job-restart.ts'
import { KEEP_DAYS, type KeptCheckout } from './job-bundle.ts'
import { OUTPUT_DIR_NAME } from './job-output-words.ts'
import { tryMachineLock } from '../lib/core/machine-lock.ts'
import { jobConfigDir, sweepJobSessions } from './job-session.ts'
import { isFinal, JOB_ID_RE } from './job-store.ts'
import {
  autoRoom, loadLocalJobs, LOCAL_HARNESSES, LOCAL_SLOTS, LOCAL_WORKER, localRunRoot, saveLocalJobs, type LocalJobsConfig, type MachineSample, readMachine,
} from './local-jobs.ts'
export { readMachine } from './local-jobs.ts'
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
  /** Why a waiting job is not started yet (no room), when that is so. */
  waiting?: string
}

export interface LocalJobRunner {
  status(): Promise<LocalJobsStatus>
  /** Change the setting (saved), and start or stop the runner to match. */
  configure(patch: { enabled?: boolean; memoryPct?: number; cpuPct?: number; maxAtOnce?: number }): Promise<LocalJobsStatus>
  /** Start the runner if the saved setting is on. */
  startIfReady(): Promise<void>
  /**
   * The dashboard is stopping: the jobs' programs are ended, and their folders and records stay as they are for the next start, which
   * keeps their work and may go on with them (job-restart.ts). Waits STOP_WAIT_MS at most: a start after a kill finds the same.
   */
  stop(): Promise<void>
  /** Not started yet, or stopping: whether its jobs still run cannot be said now (JobServiceOpts.localPending). */
  pending(): boolean
  /** Is the runner taking jobs now? A job is only accepted for this computer while it is. */
  active(): boolean
  /** What an earlier dashboard left: what its jobs left running is killed, the work of a job that had not ended is kept, the other folders go. Run before starting. */
  sweepLeftovers(): Promise<void>
}

export interface LocalJobRunnerOpts {
  /** A job about to end here may go to a worker instead (a repo this computer may not read); true = it went. */
  moveElsewhere?: (id: string, jobKey: string, end: Parameters<JobLink['finish']>[0]) => Promise<boolean>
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
  groupMembers?: (pgid: number) => Promise<{ pid: number; cwd: string | null }[]>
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
}

/** The most a stopping dashboard waits for its jobs' programs to end. */
export const STOP_WAIT_MS = 3_000

/** A started job counts at its estimated cost for this long, before the machine's numbers show it. */
const STARTING_MS = 60_000

const run = (cmd: string, args: string[]): Promise<string> => new Promise(res => {
  execFile(cmd, args, { timeout: 15_000, maxBuffer: 16 * 1024 * 1024 }, (_err, out) => res(out ?? ''))
})

/** The members of one process group and where each stands: `ps` for who, `lsof` for the folder. */
export async function defaultGroupMembers(pgid: number): Promise<{ pid: number; cwd: string | null }[]> {
  const pids = (await run('ps', ['-A', '-o', 'pid=,pgid=']))
    .split('\n').map(l => l.trim().split(/\s+/).map(Number)).filter(([, g]) => g === pgid).map(([p]) => p!).filter(p => p > 1)
  if (!pids.length) return []
  const cwds = new Map<number, string>()
  let pid = 0
  for (const l of (await run('lsof', ['-a', '-d', 'cwd', '-p', pids.join(','), '-Fpn'])).split('\n')) {
    if (l.startsWith('p')) pid = Number(l.slice(1))
    else if (l.startsWith('n')) cwds.set(pid, l.slice(1))
  }
  return pids.map(p => ({ pid: p, cwd: cwds.get(p) ?? null }))
}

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
  const roomNow = async (c: LocalJobsConfig): Promise<{ room: number | null; start: boolean; why: string | null }> => {
    const t = nowMs()
    starts = starts.filter(x => t - x < STARTING_MS)
    const m = await (o.machine ?? readMachine)().catch(() => null)
    // The machine cannot be read: one job at a time, never a guess.
    if (!m) return running.size === 0 ? { room: null, start: true, why: null } : { room: null, start: false, why: 'waiting for the job running here to end (this computer\'s memory and load could not be read, so one job at a time)' }
    const r = autoRoom(m, c, { starting: starts.length, running: running.size })
    return { room: r.room, start: r.room > 0, why: r.why }
  }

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
      // Moved to a worker (a repo this computer may not read): nothing ends here.
      if (await o.moveElsewhere?.(id, jobKey, body).catch(e => { log(`job ${id}: not moved: ${e instanceof Error ? e.message : String(e)}`); return false })) return
      await o.jobs.finish(id, LOCAL_WORKER, jobKey, body)
    },
    fetchPackage: () => o.jobs.getPackage(id, LOCAL_WORKER, jobKey),
    sendBundle: async b => { const r = await o.jobs.putBundle(id, LOCAL_WORKER, jobKey, { file: b.file }, b.commits); return r.ok ? { ok: true as const } : { ok: false as const, error: r.error } },
    sendPack: async b => { const r = await o.jobs.putPack(id, LOCAL_WORKER, jobKey, { file: b.file }, b.commits, b.base); return r.ok ? { ok: true as const } : { ok: false as const, error: r.error, status: r.status } },
    fetchStart: () => o.jobs.getStart(id, LOCAL_WORKER, jobKey),
    sendFile: async f => { const r = await o.jobs.putFile(id, LOCAL_WORKER, jobKey, f.name, f.data); return r.ok ? { ok: true as const } : { ok: false as const, error: r.error } },
    tool: call => o.jobs.tool(id, LOCAL_WORKER, jobKey, call),
  })

  const pidDir = join(o.home, 'local-jobs', 'pids')
  const pidFile = (id: string) => join(pidDir, `${id}.pid`)
  // Synchronous, called in the same tick as the spawn: the job cannot make a request before its group is recorded
  // (the daemon refuses a caller in a recorded group, workers/job-caller.ts).
  const writePid = (id: string, pid: number) => {
    mkdirSync(pidDir, { recursive: true, mode: 0o700 })
    writeFileSync(pidFile(id), `${pid}\n`, { mode: 0o600 })
  }

  /** Set by stop(): what ends now is left for the next start, not reported. */
  let leaving = false
  let ready = false
  let unlock: (() => void) | null = null
  let noRetry = () => {}
  /** One dashboard runs this home's jobs: a second one would take the first one's running jobs for leftovers. */
  const own = (): boolean => (unlock ??= (o.lock ?? (() => tryMachineLock(join(o.home, 'local-jobs', 'runner.lock'))))()) !== null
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
    // A process group a crashed daemon left behind, from the pid files (each holds a job's group leader = its group id).
    // Killed only as a whole group, and only while some member of it still stands in one of our slot roots: never one
    // process picked by where it stands (a shell, an editor or a terminal of the owner's may be in a job folder).
    // A group that was never recorded is left alone.
    const inRoots = (cwd: string | null) => cwd !== null && realRoots.some(r => cwd === r || cwd.startsWith(r + '/'))
    for (const f of await readdir(pidDir).catch(() => [] as string[])) {
      const pgid = Number((await readFile(join(pidDir, f), 'utf8').catch(() => '')).trim())
      if (Number.isInteger(pgid) && pgid > 1 && pgid !== process.pid) {
        const members = (await (o.groupMembers ?? defaultGroupMembers)(pgid).catch(() => [])).filter(m => m.pid !== process.pid)
        if (members.some(m => inRoots(m.cwd))) {
          try { (o.killGroup ?? (g => process.kill(-g, 'SIGKILL')))(pgid); log(`killed what job ${f.replace(/\.pid$/, '')} left running`) } catch { /* gone */ }
        }
      }
      await rm(join(pidDir, f), { force: true }).catch(() => {})
    }
    // What a job that had not ended was working on is kept, before anything is removed.
    const botDirs = await (o.botDirs ?? (() => defaultBotDirs(o.home)))().catch(() => [] as string[])
    const unsure = await recover(roots, botDirs)
    // Their folders go through the same checked removal as a finished job's: never a symlinked root or folder.
    for (const root of roots) {
      // A kept checkout (its commits could not be sent) past its time goes: one log line each.
      for (const id of await pruneKept(o.home, botDirs, { rootDir: root }).catch(() => [] as string[])) log(`removed a kept checkout that was past its time: ${id}`)
      for (const id of await readdir(root).catch(() => [] as string[])) {
        if (!JOB_ID_RE.test(id) || unsure.has(id)) continue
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
    const names = (await readdir(dir).catch(() => [] as string[])).filter(n => n !== JOB_TMP_NAME)
    return names.some(n => n !== OUTPUT_DIR_NAME) || (names.length > 0 && (await readdir(join(dir, OUTPUT_DIR_NAME)).catch(() => [])).length > 0)
  }
  /** The slot root whose `.kept` holds this job's folder. */
  const keptIn = async (roots: string[], id: string): Promise<string | null> => {
    for (const r of roots) if ((await lstat(join(keptRoot(o.home, r), id)).catch(() => null))?.isDirectory()) return r
    return null
  }
  /**
   * The jobs the last dashboard had here when it stopped, however it stopped: their records are still open. Each one's folder is kept
   * and its record told (JobService.restarted). A job that was only queued is not one of them: it waits on. Returns the jobs this did
   * not work for, whose folders stay where they are until the next start.
   */
  const recover = async (roots: string[], botDirs: string[]): Promise<Set<string>> => {
    const unsure = new Set<string>()
    const { enabled } = await loadLocalJobs(o.home)
    for (const j of await o.jobs.list({ worker: LOCAL_WORKER })) {
      if (isFinal(j.status) || j.status === 'queued' || j.clone) continue
      try {
        for (const root of roots) {
          if (!await holdsWork(join(root, j.id))) continue
          const k = await keepJobDir(o.home, j.id, botDirs, root)
          if (!k.kept) throw new Error(`its folder could not be kept: ${k.why}`)
        }
        const at = await keptIn(roots, j.id)
        const kept: KeptCheckout | null = at ? { computer: hostname(), dir: join(keptRoot(o.home, at), j.id), days: KEEP_DAYS } : null
        const r = await o.jobs.restarted(j.id, { kept, goOn: enabled })
        if (!r.ok) throw new Error(r.error)
      } catch (e) {
        unsure.add(j.id)
        log(`job ${j.id}: it was interrupted, and its folder stays where it is: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    return unsure
  }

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
      const before = job.interrupted ? await keptIn(Array.from({ length: LOCAL_SLOTS }, (_, i) => localRunRoot(o.home, i)), job.id) : null
      const harness = typeof job.harness === 'string' ? normalizeJobHarness(job.harness) ?? undefined : undefined
      await (o.runJob ?? runJob)({
        id: job.id, prompt: job.interrupted ? `${interruptedBrief(job, before !== null)}\n\n${job.prompt}` : job.prompt, timeoutSec: job.timeoutSec, jobKey,
        ...(job.repo ? { repo: job.repo } : {}),
        ...(job.ref ? { ref: job.ref } : {}),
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
        ...(job.helper && job.parent ? { start: { parent: job.parent, commit: job.helper.commit } } : {}),
        // This computer keeps the files a job brings back (workers/job-outputs.ts).
        files: true,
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
          if ((st.state === 'setup-started' || st.state === 'started') && st.pid) writePid(job.id, st.pid)
          else if (st.state === 'cleaned') void rm(pidFile(job.id), { force: true }).catch(() => {})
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
      const c = await loadLocalJobs(o.home)
      const free = Array.from({ length: LOCAL_SLOTS }, (_, i) => i).find(i => !active.has(i))
      const r = await roomNow(c)
      if (free === undefined || !r.start) {
        waiting = free === undefined ? `waiting for one of the ${LOCAL_SLOTS} jobs running here to end` : r.why ?? undefined
        await (o.roomWait ?? defaultRoomWait)(signal)
        continue
      }
      waiting = undefined
      let got: Awaited<ReturnType<JobService['claimNext']>>
      try {
        // Stopping must not wait out a long poll: a claim that lands after it is ended, not run.
        const claim = o.jobs.claimNext(LOCAL_WORKER, (o.waitS ?? 5) * 1000, running.size + 1, { terminal: true, takeOver: true })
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
    if (!c.enabled) { await halt(); return c }
    if (!own()) return c // startIfReady asks again until it has it
    if (!ac) {
      ac = new AbortController()
      loops.push(dispatch(ac.signal).catch(e => log(`runner stopped: ${e instanceof Error ? e.message : String(e)}`)))
    } else wakeUp() // a new share or count takes effect at the next look
    return c
  }

  const status = async (): Promise<LocalJobsStatus> => {
    const c = await loadLocalJobs(o.home)
    const r = c.enabled ? await roomNow(c) : { room: null }
    return { ...c, running: [...running], room: r.room, ...(c.enabled && waiting ? { waiting } : {}) }
  }

  const startIfReady = async (): Promise<void> => {
    leaving = false
    noRetry()
    if (!own()) {
      if (!waiting) log('another dashboard of this home runs its jobs: this one waits for it to stop')
      waiting = 'waiting for another dashboard of this home to stop'
      noRetry = lockRetry(() => void startIfReady().catch(e => log(`did not start: ${e instanceof Error ? e.message : String(e)}`)))
      return
    }
    waiting = undefined
    await sweepLeftovers().catch(e => log(`leftover sweep failed: ${e instanceof Error ? e.message : String(e)}`))
    if (leaving) return
    await reconcile()
    ready = true
  }

  const stop = async (): Promise<void> => {
    leaving = true
    ready = false
    noRetry()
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
    pending: () => !ready,
    active: () => ac !== null,
    sweepLeftovers,
  }
}
