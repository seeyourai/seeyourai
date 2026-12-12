// This computer's own job runner (lib/jobs/local-jobs.ts): the daemon takes jobs "on this-computer"
// the way a worker takes jobs from a primary, with no second computer. Same sandbox, same events,
// timeout, cancel and run record: it is worker-agent.ts's runJob, linked straight to the job
// service instead of over the worker port. Off until the owner turns it on; `max` at once.

import { unlockForRemoval } from '../lib/jobs/agent-package.ts'
import { execFile } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { lstat, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { localTailnet } from '../lib/access/host-credential.ts'
import { normalizeJobHarness } from '../lib/jobs/job-command.ts'
import type { JobService } from '../lib/jobs/job-files.ts'
import { removeJobDir } from '../lib/jobs/workspace.ts'
import { JOB_ID_RE } from '../lib/jobs/job-store.ts'
import { loadLocalJobs, LOCAL_HARNESSES, LOCAL_WORKER, localRunRoot, MAX_LOCAL_JOBS, saveLocalJobs, type LocalJobsConfig } from '../lib/jobs/local-jobs.ts'
import { runJob, type JobLink, type RunDeps } from './worker-agent.ts'
import { defaultBotDirs } from './worker-service.ts'
import { setupGrantFor } from '../lib/jobs/setup-phase.ts'

export interface LocalJobsStatus extends LocalJobsConfig {
  /** The jobs running here now. */
  running: string[]
}

export interface LocalJobRunner {
  status(): Promise<LocalJobsStatus>
  /** Change the setting (saved), and start or stop the runner to match. */
  configure(patch: { enabled?: boolean; max?: number }): Promise<LocalJobsStatus>
  /** Start the runner if the saved setting is on. */
  startIfReady(): Promise<void>
  stop(): Promise<void>
  /** Is the runner taking jobs now? A job is only accepted for this computer while it is. */
  active(): boolean
  /** After a crash: kill what a job left running and remove its folder. Run before starting. */
  sweepLeftovers(): Promise<void>
}

export interface LocalJobRunnerOpts {
  home: string
  jobs: JobService
  /** Execute a claimed job (defaults to the sandboxed worker runner). */
  runJob?: typeof runJob
  /** The rest of what a job needs (the harness binaries, the environment...); tests pass fakes. */
  deps?: Partial<Omit<RunDeps, 'home' | 'signal' | 'botDirs'>>
  botDirs?: () => Promise<string[]>
  /** Long-poll seconds (default 25; tests 0). */
  waitS?: number
  /** Wait this long before asking again when a short poll found nothing (default a real 20 ms; tests yield instead of sleeping). */
  pause?: (ms: number) => Promise<void>
  log?: (line: string) => void
  /** The processes still in a process group, each with its working folder (default: ps + lsof; tests pass a fake). */
  groupMembers?: (pgid: number) => Promise<{ pid: number; cwd: string | null }[]>
  /** Kill a whole process group (default process.kill(-pid); tests pass a fake). */
  killGroup?: (pgid: number) => void
}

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

export function createLocalJobRunner(o: LocalJobRunnerOpts): LocalJobRunner {
  const log = o.log ?? ((l: string) => process.stderr.write(`local jobs: ${l}\n`))
  let ac: AbortController | null = null
  let loops: Promise<void>[] = []
  const running = new Set<string>()
  /** How many may run at once, read afresh by every slot, so a change of the cap never ends a job that is running. */
  const cap = { max: 1 }
  const active = new Set<number>()

  /** The job's side of the wire: this computer's own job service, as the worker's calls would reach it. */
  const linkFor = (id: string, jobKey: string): JobLink => ({
    report: async batch => {
      const r = await o.jobs.report(id, LOCAL_WORKER, jobKey, batch.seq, batch.events)
      if (r.ok) return { cancel: r.job.cancel }
      // As over the wire: only "no such job" and "wrong key" end it; any other trouble is one missed report.
      return r.status === 404 || r.status === 403 ? 'gone' : { cancel: false }
    },
    finish: async body => { await o.jobs.finish(id, LOCAL_WORKER, jobKey, body) },
    fetchPackage: () => o.jobs.getPackage(id, LOCAL_WORKER, jobKey),
    sendBundle: async b => { const r = await o.jobs.putBundle(id, LOCAL_WORKER, jobKey, { file: b.file }, b.commits); return r.ok ? { ok: true as const } : { ok: false as const, error: r.error } },
    tool: call => o.jobs.tool(id, LOCAL_WORKER, jobKey, call),
  })

  const pidDir = join(o.home, 'local-jobs', 'pids')
  const pidFile = (id: string) => join(pidDir, `${id}.pid`)
  // Synchronous, called in the same tick as the spawn: the job cannot make a request before its group is recorded
  // (the daemon refuses a caller in a recorded group, lib/jobs/job-caller.ts).
  const writePid = (id: string, pid: number) => {
    mkdirSync(pidDir, { recursive: true, mode: 0o700 })
    writeFileSync(pidFile(id), `${pid}\n`, { mode: 0o600 })
  }

  const sweepLeftovers = async () => {
    const allRoots = Array.from({ length: MAX_LOCAL_JOBS }, (_, i) => localRunRoot(o.home, i))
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
    // Their folders go through the same checked removal as a finished job's: never a symlinked root or folder.
    const botDirs = await (o.botDirs ?? (() => defaultBotDirs(o.home)))().catch(() => [] as string[])
    for (const root of roots) {
      for (const id of await readdir(root).catch(() => [] as string[])) {
        if (!JOB_ID_RE.test(id)) continue
        const r = await removeJobDir(o.home, id, botDirs, root)
        if (!r.removed && r.why !== 'not there') log(`left ${id} in place: ${r.why}`)
      }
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

  const extraPrivateFor = async (index: number): Promise<string[]> => {
    const h = await realpath(o.home).catch(() => o.home)
    return [join(h, 'jobs'), ...Array.from({ length: MAX_LOCAL_JOBS }, (_, i) => i).filter(i => i !== index).map(i => join(h, 'local-jobs', `run-${i}`))]
  }

  const slot = async (signal: AbortSignal, index: number) => {
    // A slot beyond the cap finishes what it has, then goes.
    while (!signal.aborted && index < cap.max) {
      let got: Awaited<ReturnType<JobService['claimNext']>>
      try {
        // Stopping must not wait out a long poll: a claim that lands after it is ended, not run.
        const claim = o.jobs.claimNext(LOCAL_WORKER, (o.waitS ?? 25) * 1000, cap.max)
        const stopped = new Promise<null>(r => signal.addEventListener('abort', () => r(null), { once: true }))
        got = await Promise.race([claim, stopped])
        if (signal.aborted) {
          void claim.then(g => g && o.jobs.finish(g.job.id, LOCAL_WORKER, g.jobKey, { status: 'failed', result: 'this computer stopped running jobs before it started', exitCode: null })).catch(() => {})
          return
        }
      } catch (e) {
        log(`could not ask for work: ${e instanceof Error ? e.message : String(e)}`)
        await new Promise(r => setTimeout(r, 5_000))
        continue
      }
      if (!got) { if (o.waitS === 0) await (o.pause ?? (ms => new Promise<void>(r => setTimeout(r, ms))))(20); continue }
      const { job, jobKey } = got
      const link = linkFor(job.id, jobKey)
      running.add(job.id)
      try {
        const harness = typeof job.harness === 'string' ? normalizeJobHarness(job.harness) ?? undefined : undefined
        await (o.runJob ?? runJob)({
          id: job.id, prompt: job.prompt, timeoutSec: job.timeoutSec, jobKey,
          ...(job.repo ? { repo: job.repo } : {}),
          ...(job.ref ? { ref: job.ref } : {}),
          ...(job.allowHosts?.length ? { allowHosts: job.allowHosts } : {}),
          ...(job.repo ? { setup: await setupGrantFor(o.home, job) } : {}),
          ...(harness ? { harness } : {}),
          ...(job.model ? { model: job.model } : {}),
          ...(job.runner === 'agent-sdk' ? { runner: 'agent-sdk' as const, ...(job.maxBudgetUsd ? { maxBudgetUsd: job.maxBudgetUsd } : {}), ...(job.maxTurns ? { maxTurns: job.maxTurns } : {}) } : {}),
          ...(job.agent ? { agent: job.agent } : {}),
          ...(job.package ? { package: { sha256: job.package.sha256, files: job.package.files, bytes: job.package.bytes } } : {}),
        }, link, {
          tailnet: localTailnet, env: process.env, userHome: homedir(), localJobs: true,
          ...o.deps, home: o.home, signal, botDirs: await (o.botDirs ?? (() => defaultBotDirs(o.home)))(),
          // Its own folder root per slot; the job store and the other slots' folders are off limits to it.
          jobsRoot: localRunRoot(o.home, index),
          // Real paths (the sandbox matches those): the home resolved once, so slot roots not made yet resolve too.
          extraPrivate: await extraPrivateFor(index),
          onlyHarnesses: LOCAL_HARNESSES,
          onState: st => {
            if (st.state === 'started' && st.pid) writePid(job.id, st.pid)
            else if (st.state === 'cleaned') void rm(pidFile(job.id), { force: true }).catch(() => {})
            o.deps?.onState?.(st)
          },
        }, log)
      } catch (e) {
        log(`job ${job.id}: ${e instanceof Error ? e.message : String(e)}`)
        await link.finish({ status: 'failed', result: 'the runner on this computer failed before the job could run', exitCode: null }).catch(() => {})
      } finally {
        running.delete(job.id)
      }
    }
  }

  const halt = async () => {
    const was = ac
    ac = null
    was?.abort()
    await Promise.all(loops)
    loops = []
    active.clear()
  }

  const reconcile = async (): Promise<LocalJobsConfig> => {
    const c = await loadLocalJobs(o.home)
    if (!c.enabled) { await halt(); return c }
    cap.max = c.max
    if (!ac) ac = new AbortController()
    const signal = ac.signal
    // New slots up to the cap; slots above it retire on their own, after their job.
    for (let i = 0; i < c.max; i++) {
      if (active.has(i)) continue
      active.add(i)
      loops.push(slot(signal, i).catch(e => log(`runner stopped: ${e instanceof Error ? e.message : String(e)}`)).finally(() => active.delete(i)))
    }
    return c
  }

  const status = async (): Promise<LocalJobsStatus> => ({ ...(await loadLocalJobs(o.home)), running: [...running] })

  return {
    status,
    configure: async patch => {
      await saveLocalJobs(o.home, patch)
      await reconcile()
      return status()
    },
    startIfReady: async () => { await sweepLeftovers().catch(e => log(`leftover sweep failed: ${e instanceof Error ? e.message : String(e)}`)); await reconcile() },
    stop: halt,
    active: () => ac !== null,
    sweepLeftovers,
  }
}
