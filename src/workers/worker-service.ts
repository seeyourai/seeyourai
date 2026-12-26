// Background worker loop managed by the dashboard daemon (docs/WORKERS.md).
//
// Starts automatically with the daemon when <home>/worker/primary.json exists and is not paused,
// and can be started/stopped via /api/worker-service/* without restarting the daemon.

import type { WorkerServiceControl, WorkerServiceStatus } from './job-route-kit.ts'
import { joinPrimary } from './worker-join.ts'
import { isWorkerPaused } from './worker-kit.ts'
import { loadPrimary } from './worker-primary.ts'
import type { WorkerManageDeps } from './worker-types.ts'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { localTailnet, type Tailnet } from '../access/index.ts'
import { botRefs } from '../agents/index.ts'
import { runWorker } from './worker-agent.ts'
import type { RunDeps } from './worker-types'
import type { WorkerTerminal } from './worker-terminal.ts'
import { terminalSwitch } from './terminal-switch.ts'

export interface WorkerServiceOpts {
  home: string
  botsDir?: string
  harnessDir?: string
  hasSession?: (session: string) => Promise<boolean>
  version?: string
  port?: number
  tailnet?: Tailnet
  fetch?: (url: string, init?: RequestInit) => Promise<Response>
  env?: Record<string, string | undefined>
  userHome?: string
  botDirs?: () => Promise<string[]>
  bins?: RunDeps['bins']
  ollama?: RunDeps['ollama']
  manage?: WorkerManageDeps
  /** Tests: this computer's cost buckets and what pays for its Claude Code jobs, in place of reading its own files. */
  costBuckets?: RunDeps['costBuckets']
  authKind?: RunDeps['authKind']
  waitS?: number
  log?: (line: string) => void
  /** Certificate check at join (tests: a fake network). */
  probe?: Parameters<typeof joinPrimary>[1]['probe']
  now?: () => number
  /** Wait between attempts after a run ended in an error (tests: resolve at once and count). */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  /** The worker loop's own waits (tests). */
  pause?: RunDeps['pause']
  /** Told each time a failed run is about to be retried, with the wait (tests). */
  onRetry?: (ms: number) => void
  /** When a poll counts as dead (tests fire it by hand; default a timer). */
  pollDeadline?: RunDeps['pollDeadline']
  /** Call `fn` every so often to look for a stuck loop (default every 30 s); returns how to stop. A test calls it by hand. */
  watch?: (fn: () => void) => () => void
  /** No contact with the primary for this long, outside a job, and the loop is taken as stuck (default WORKER_STALL_MS). */
  stallMs?: number
  /** The worker loop itself (tests drive its job and instance events by hand). */
  /** Check a real job works on each new release before taking work (the daemon turns it on; tests leave it off, so no real Claude Code starts). */
  selfCheck?: RunDeps['selfCheck']
  /** Is a person using this computer (person-here.ts)? The dashboard gives the real one; absent = nobody is. */
  lastInput?: RunDeps['lastInput']
  runLoop?: typeof runWorker
  /** Tests: another shell and connection for the owner's terminal. */
  terminalParts?: RunDeps['terminalParts']
  /** Tests: a made-up Claude Code for the sign-ins the owner does from the primary. */
  signInParts?: RunDeps['signInParts']
  /** This computer's Steward, for the primary's owner (the daemon gives it). */
  steward?: RunDeps['steward']
}

export async function defaultBotDirs(home: string): Promise<string[]> {
  const homes = process.env.SEEYOURAI_TEST_SANDBOX === '1' ? [home] : [...new Set([home, join(homedir(), '.seeyourai')])]
  const dirs: string[] = []
  for (const h of homes) for (const r of await botRefs({ seeyouraiHome: h, includeDeclared: true }).catch(() => [])) dirs.push(r.dir)
  return [...new Set(dirs)]
}

export interface DaemonWorkerService extends WorkerServiceControl {
  startIfReady: () => Promise<void>
}

/** After a failed run, the first wait before trying again; it doubles up to the cap, and resets once a run lasted the cap. */
export const WORKER_RETRY_MIN_MS = 5_000
export const WORKER_RETRY_MAX_MS = 5 * 60_000

/**
 * A loop that has heard nothing from the primary for this long, while not running a job and not
 * waiting to retry, is stuck: a poll is answered within about 25 s and a refused one is asked again
 * within 5 min. The service then restarts the loop, and the status says so.
 */
export const WORKER_STALL_MS = 6 * 60_000
/**
 * A stuck run told to stop that is still there this long after is waiting on something that cannot be
 * cancelled. It is left behind (it ends itself when that wait does, without taking any job) and a new run
 * starts: restarting the loop must not depend on the stuck one agreeing to end.
 */
export const WORKER_ABANDON_MS = 60_000
const WATCH_EVERY_MS = 30_000

function defaultWatch(fn: () => void): () => void {
  const t = setInterval(fn, WATCH_EVERY_MS)
  ;(t as { unref?: () => void }).unref?.()
  return () => clearInterval(t)
}

/** What a stuck loop was doing when it went quiet, by the last thing its job loop said (worker-agent.ts onJobLoop). */
const STEP_WORDS: Partial<Record<string, string>> = {
  identity: 'it was waiting for Tailscale to confirm the primary, before sending anything',
  sent: 'a poll was sent and never answered',
  failed: 'its last poll got no answer',
  answered: 'it had not asked again since the last answer',
  'job-end': 'it had not asked again since its last job',
  held: 'it was held by a failed self-check',
}

function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 120) return `${s} s`
  const m = Math.round(s / 60)
  return m < 120 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`
}

function waitFor(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise<void>(resolve => {
    const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve() }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
  })
}

/**
 * The worker loop, kept alive: a joined, unpaused worker runs until it is stopped, paused, has
 * left, or its primary says it was revoked. Anything else that ends a run (Tailscale not ready
 * yet at startup, the primary unreachable or refusing for a while, a crash) is retried with
 * backoff, so a restart, an update or a reboot never leaves it stopped.
 */
export function createWorkerService(o: WorkerServiceOpts): DaemonWorkerService {
  const log = o.log ?? ((l: string) => process.stderr.write(`worker: ${l}\n`))
  const now = o.now ?? Date.now
  const sleep = o.sleep ?? waitFor
  let controller: AbortController | null = null
  let runningPromise: Promise<void> | null = null
  /** Every job running now (a worker may run several); `currentJob` in the status is the first of them. */
  const currentJobs = new Set<string>()
  /** The owner's terminal of the run going on now. */
  let terminal: WorkerTerminal | null = null
  let lastError: string | null = null
  let retryAt: number | null = null
  const stallMs = o.stallMs ?? WORKER_STALL_MS
  // The run going on now (one per try), and what its job loop last did.
  let run: AbortController | null = null
  let lastPollAt: number | null = null
  // The last sign of life: the run began, the primary answered a poll, or a job ended.
  let contactAt = 0
  let jobsRunning = 0
  /** Live instances running beside the job loop: counted apart, so they never look like a job or hide a stall. */
  let instances = 0
  let stalled: string | null = null
  let stalledAt = 0
  /** When `stop` was asked for: a run that ignores it is left behind like a stuck one, so stop never waits forever. */
  let stoppingAt: number | null = null
  /** Ends the wait for the current run: called once a stuck run has ignored its abort for WORKER_ABANDON_MS. */
  let leaveRun: (() => void) | null = null
  /** What the job loop did last, so a stuck loop says what it was waiting on. */
  let lastStep: string | null = null
  let stopWatch: (() => void) | null = null

  /** How long the running loop has gone without a sign of life, once that is long enough to call it stuck; else null. */
  const quietFor = (): number | null => {
    if (!run || jobsRunning > 0 || currentJobs.size > 0 || retryAt !== null) return null
    const quiet = now() - contactAt
    return quiet >= stallMs ? quiet : null
  }
  const watchdog = () => {
    const toldAt = stalled ? stalledAt : stoppingAt
    if (run && toldAt !== null) {
      if (leaveRun && now() - toldAt >= WORKER_ABANDON_MS) {
        log(`STUCK: the worker loop did not stop ${ago(now() - toldAt)} after it was told to (it waits on something that cannot be cancelled); leaving it behind${stalled ? ' and starting a new one' : ''}`)
        leaveRun()
        leaveRun = null
      }
      return
    }
    const quiet = quietFor()
    if (quiet === null || !run) return
    stalled = `no answer from the primary for ${ago(quiet)}${lastStep ? ` (${lastStep})` : ''}: the worker loop was stuck and was restarted`
    stalledAt = now()
    log(`STUCK: ${stalled}`)
    run.abort()
  }

  const runOnce = async (ac: AbortController): Promise<Awaited<ReturnType<typeof runWorker>>> => {
    // A run left behind (see WORKER_ABANDON_MS) may still call back later: only the current run changes what the status says.
    const current = () => run === ac
    try {
      const botDirs = await (o.botDirs ? o.botDirs() : defaultBotDirs(o.home))
      return await (o.runLoop ?? runWorker)({
        home: o.home,
        tailnet: o.tailnet ?? localTailnet,
        fetch: o.fetch,
        now: o.now,
        bins: o.bins,
        ollama: o.ollama,
        ...(o.costBuckets ? { costBuckets: o.costBuckets } : {}),
        ...(o.authKind ? { authKind: o.authKind } : {}),
        env: o.env ?? process.env,
        userHome: o.userHome ?? homedir(),
        botDirs,
        ...(o.selfCheck ? { selfCheck: o.selfCheck } : {}),
        ...(o.lastInput ? { lastInput: o.lastInput } : {}),
        ...(o.steward ? { steward: o.steward } : {}),
        signal: ac.signal,
        waitS: o.waitS,
        log,
        ...(o.pause ? { pause: o.pause } : {}),
        manage: {
          version: o.version,
          botsDir: o.botsDir,
          harnessDir: o.harnessDir,
          hasSession: o.hasSession,
          port: o.port,
          ...o.manage,
        },
        ...(o.terminalParts ? { terminalParts: o.terminalParts } : {}),
        ...(o.signInParts ? { signInParts: o.signInParts } : {}),
        onTerminal: t => { if (current()) terminal = t },
        onConnected: () => { if (current()) lastError = null },
        onJobLoop: e => {
          if (!current()) return
          lastStep = STEP_WORDS[e] ?? lastStep
          if (e === 'held') contactAt = now()
          else if (e === 'answered') { lastPollAt = now(); contactAt = lastPollAt }
          else if (e === 'job-start') jobsRunning++
          else if (e === 'job-end') { jobsRunning = Math.max(0, jobsRunning - 1); contactAt = now() }
          else if (e === 'instance-start') instances++
          else if (e === 'instance-end') instances = Math.max(0, instances - 1)
        },
        ...(o.pollDeadline ? { pollDeadline: o.pollDeadline } : {}),
        onState: s => {
          if (s.instance || !current()) return
          if (s.state === 'started') currentJobs.add(s.job)
          else if (s.state === 'finished' || s.state === 'cleaned') currentJobs.delete(s.job)
        },
      })
    } catch (e) {
      return { error: `worker loop failed: ${e instanceof Error ? e.message : String(e)}` }
    } finally {
      if (current()) currentJobs.clear()
    }
  }

  const supervise = async (ac: AbortController) => {
    let delay = WORKER_RETRY_MIN_MS
    for (;;) {
      if (ac.signal.aborted) return
      if (!(await loadPrimary(o.home))) return
      if (await isWorkerPaused(o.home)) return
      const began = now()
      // Its own controller, so the watchdog can end a stuck run without stopping the service.
      const runAc = new AbortController()
      const endRun = () => runAc.abort()
      ac.signal.addEventListener('abort', endRun, { once: true })
      run = runAc
      contactAt = began
      jobsRunning = 0
      currentJobs.clear()
      instances = 0
      stalled = null
      lastStep = null
      const left = new Promise<'left'>(resolve => { leaveRun = () => resolve('left') })
      let out: Awaited<ReturnType<typeof runOnce>> | 'left'
      try { out = await Promise.race([runOnce(runAc), left]) }
      finally {
        ac.signal.removeEventListener('abort', endRun)
        run = null
        leaveRun = null
        jobsRunning = 0
        currentJobs.clear()
      }
      if (out === 'left') out = { error: stalled ?? 'the worker loop was stuck' }
      if (ac.signal.aborted) return
      if (stalled) out = { error: stalled }
      if ('stopped' in out) {
        if (out.stopped === 'revoked') lastError = 'the primary revoked this worker: join again with a new link'
        return
      }
      lastError = out.error
      if (now() - began >= WORKER_RETRY_MAX_MS) delay = WORKER_RETRY_MIN_MS
      retryAt = now() + delay
      log(`${out.error}; trying again in ${Math.round(delay / 1000)} s`)
      o.onRetry?.(delay)
      await sleep(delay, ac.signal)
      retryAt = null
      delay = Math.min(delay * 2, WORKER_RETRY_MAX_MS)
    }
  }

  const start: WorkerServiceControl['start'] = async () => {
    if (controller) return { ok: true }
    const primary = await loadPrimary(o.home)
    if (!primary) return { ok: false, error: "this computer has not joined a primary: seeyourai worker join '<link>'" }
    if (await isWorkerPaused(o.home)) return { ok: false, error: 'this worker is paused: seeyourai worker start' }

    const ac = new AbortController()
    controller = ac
    stoppingAt = null
    lastError = null
    retryAt = null
    currentJobs.clear()
    stopWatch = (o.watch ?? defaultWatch)(watchdog)
    runningPromise = supervise(ac).catch(e => {
      lastError = e instanceof Error ? e.message : String(e)
      log(`worker loop failed: ${lastError}`)
    }).finally(() => {
      if (controller === ac) {
        stopWatch?.()
        stopWatch = null
        controller = null
        runningPromise = null
        currentJobs.clear()
        retryAt = null
      }
    })
    return { ok: true }
  }

  const stop: WorkerServiceControl['stop'] = async () => {
    if (!controller) return
    const p = runningPromise
    stoppingAt = now()
    controller.abort()
    if (p) await p.catch(() => {})
  }

  const status: WorkerServiceControl['status'] = async (): Promise<WorkerServiceStatus> => {
    const primary = await loadPrimary(o.home)
    const paused = await isWorkerPaused(o.home)
    return {
      joined: primary ? { name: primary.name, url: primary.url } : null,
      paused,
      running: controller !== null,
      currentJob: currentJobs.values().next().value ?? null,
      currentJobs: [...currentJobs],
      instances,
      lastError,
      ...(retryAt !== null ? { retryAt } : {}),
      lastPollAt,
      terminal: { setting: terminalSwitch(o.home), since: terminal?.now()?.since ?? null, ...(terminal?.now()?.kind === 'steward' ? { open: 'steward' as const } : {}) },
      ...(controller !== null && quietFor() !== null ? { stuck: `no answer from the primary for ${ago(quietFor()!)}` } : {}),
    }
  }

  const startIfReady = async () => {
    await start()
  }

  const join: NonNullable<WorkerServiceControl['join']> = async link => {
    const r = await joinPrimary(link, { home: o.home, tailnet: o.tailnet ?? localTailnet, fetch: o.fetch, probe: o.probe, now: o.now })
    if (!r.ok) { log(`join refused: ${r.error}`); return r }
    log(`joined ${r.url} as '${r.name}'`)
    const s = await start()
    if (!s.ok) lastError = s.error
    return { ok: true, name: r.name, url: r.url }
  }

  const endTerminal = async () => await terminal?.end('worker-end') ?? false

  return { start, stop, status, startIfReady, join, endTerminal }
}
