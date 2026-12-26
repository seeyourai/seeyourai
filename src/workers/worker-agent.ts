// The WORKER's side (docs/WORKERS.md): join a primary, then ask it for work and run one job at a
// time as a sandboxed one-off `claude -p` in <home>/jobs/<id>, streaming its events back.
//
// The worker dials out; nothing on it has to be reachable. It answers one primary only: the one
// it joined, pinned by that machine's Tailscale node id AND its certificate's key (HTTPS only,
// workers/worker-trust.ts); every call it makes is signed by its own key. Cancel and revoke come back on the
// replies to its own calls. Everything it touches is injected, so a test runs it in-process with a
// fake `claude` that prints stream-json.
import { randomBytes } from 'node:crypto'
import { statfs } from 'node:fs/promises'
import { normalizeJobHarness } from './job-command.ts'
import { trustedComputerOf } from './trusted-computers.ts'
import { setupGrantOf } from './setup-phase.ts'
import { INSTANCE_ID_RE } from './instance.ts'
import { JOB_ID_RE } from './job-store.ts'
import { ensureSelfCheck, readSelfCheck, type SelfCheckRun } from './worker-self-check.ts'
import { COMMAND_NONCE_RE, parseCommandClaim, WORKER_CMD_ID_RE } from './worker-commands.ts'
import { keptRoot, removeJobDir, workerJobsRoot } from './workspace.ts'
import { jobSpaceCache, measureJobSpace } from './job-space.ts'
import { workerReposRoot } from './repo.ts'
import { asideLate, deliverLate, dropAllLate, LATE_FIRST_WAIT_MS, lateEnrollment, nothingLate } from './late-delivery.ts'
import { autoRoom, MACHINE_HEADER, machineHeader, readMachine } from './local-jobs.ts'
import { parseCapacityHeader, type WorkerCapacity } from './worker-tokens.ts'
import { jobSlotsHeld, MAX_JOB_SLOTS, tryAllJobSlots, tryJobSlot } from './worker-maintenance.ts'
import { JobLink, PrimaryFile, RunDeps, RunOutcome, WorkerJobPayload } from './worker-types.ts'
import { IDENTITY_DEADLINE_MS, boundedIdentity, latePrimarySender, loadPrimary, primaryFetch, primaryLink, refusals } from './worker-primary.ts'
import { beforeOf, clearEarlierRun, endLeftRunning, packageOf, startOf, runJob, sweepLeftovers, tidyBusy, trackAsking, workerJobGroups } from './worker-run-job.ts'
import { limitsInUse } from './in-use.ts'
import { LOOK_AT_PERSON_MS, watchPerson } from './person-here.ts'
import { reportWorkerInfo, runManagementCommand } from './worker-manage.ts'
import { stewardLoop } from './steward-loop.ts'
import { createWorkerTerminal, dialPrimary } from './worker-terminal.ts'
import { attachTo, openShell } from './terminal-shell.ts'
import { switchAllows, terminalSwitch } from './terminal-switch.ts'
import { MACHINE_EVERY_MS, REPORT_EVERY_MS, WORKER_RETRY_MS, allowHostsOf, appendManageLog, currentHarnessVersion, isWorkerPaused, pollDeadlineMs, retry, setWorkerPaused } from './worker-kit.ts'

/** What a job is taken to still need on disk while it is young: its clone, its packages and what it builds arrive over its first minutes. */
export const JOB_DISK_BYTES = 3 * 1024 ** 3
/** How long after its start a job counts at that. */
export const JOB_DISK_MS = 10 * 60_000

/**
 * May this worker ask for another job now? Fixed: while fewer than `slots` run. Auto: also while memory and load stay under
 * the owner's shares, and the free-disk floor holds for ADDITIONAL jobs, with JOB_DISK_BYTES set aside for each one that began in the last 10 minutes. With nothing running, one job is always allowed (a small
 * or busy machine, or one low on disk, would otherwise never take any; the primary still places jobs here). When the machine
 * cannot be read, one job at a time. `starts` (mutated) holds when recent jobs began, counted for 60 s at their estimated memory and CPU.
 * `blocked`: running jobs waiting on a question (idle): they still take a slot, but not the CPU decision's count, so a worker
 * whose every running job waits on a question takes the next one as an idle worker would.
 * `reviewed`: running jobs that wait for their reviewer. When only the CPU share says no, one of their reviewers may still start
 * ('reviewer'): the job it is for does nothing meanwhile.
 * `inUseMost`: the most while a person uses this computer. Jobs that wait for their reviewer are left out of that count, for a
 * reviewer only: else three of them would hold every place and wait for a reviewer that never gets one.
 */
export async function roomForAnotherJob(o: {
  running: number
  blocked?: number
  reviewed?: number
  slots: number
  inUseMost?: number | null
  capacity: WorkerCapacity | null
  starts: number[]
  now: () => number
  log: (line: string) => void
  state: { diskSaid: boolean }
  freeDiskBytes: () => Promise<number | null>
  /** Short of disk: clear what ended jobs left, now, before saying there is no room. */
  makeRoom?: () => Promise<void>
  machine: () => Promise<Awaited<ReturnType<typeof readMachine>>>
}): Promise<boolean | 'reviewer'> {
  if (o.running >= o.slots) return false
  const most = o.inUseMost ?? o.slots
  if (o.running >= most && (!o.reviewed || o.running - o.reviewed >= most)) return false
  const yes = o.running >= most ? 'reviewer' : true
  const cap = o.capacity
  if (!cap?.auto) return yes
  const t = o.now()
  const young = o.starts.filter(x => t - x < JOB_DISK_MS)
  o.starts.length = 0
  o.starts.push(...young)
  const recent = young.filter(x => t - x < 60_000)
  if (o.running > 0) {
    let disk = await o.freeDiskBytes()
    const promised = Math.min(young.length, o.running) * JOB_DISK_BYTES
    if (disk !== null && disk - promised < cap.minFreeDiskGb * 1024 ** 3 && o.makeRoom) {
      await o.makeRoom()
      disk = await o.freeDiskBytes()
    }
    if (disk !== null && disk - promised < cap.minFreeDiskGb * 1024 ** 3) {
      if (!o.state.diskSaid) { o.log(`not taking another job: ${(disk / 1024 ** 3).toFixed(1)} GB of disk is free${promised ? `, and the jobs that just started may still take ${promised / 1024 ** 3} GB: that is` : ','} under the ${cap.minFreeDiskGb} GB the owner asked to keep`); o.state.diskSaid = true }
      return false
    }
  }
  o.state.diskSaid = false
  // Nothing running (jobs blocked on a question left out: they are idle): the next job is always allowed, however recent starts or
  // this machine's memory and load read.
  const working = Math.max(0, o.running - Math.min(o.running, o.blocked ?? 0))
  if (working === 0) return yes
  const m = await o.machine()
  // The machine cannot be read: one job at a time, never a guess.
  if (!m) return false
  const at = { starting: recent.length, running: working }
  if (autoRoom(m, cap, at).room > 0) return yes
  return !!o.reviewed && autoRoom(m, cap, { ...at, beside: true }).room > 0 ? 'reviewer' : false
}

/** `seeyourai worker run`: ask for work, run it, report, until revoked or stopped. */
export async function runWorker(d0: RunDeps): Promise<RunOutcome> {
  const primary = await loadPrimary(d0.home)
  if (!primary) return { error: "this computer has not joined a primary: seeyourai worker join '<link>'" }
  const log = d0.log ?? ((l: string) => process.stderr.write(`worker: ${l}\n`))
  // Each program of a job is written down while it runs, so that a worker that comes back after a kill ends what the old one left (job-groups.ts).
  const groups = workerJobGroups(d0, log)
  const person = watchPerson({ ago: d0.lastInput ?? (async () => null), now: d0.now ?? Date.now })
  /** Jobs and clones that run here or wait, by id: their folders are never touched. */
  const here = new Set<string>()
  const busy = (): ReadonlySet<string> => here
  const space = jobSpaceCache(() => measureJobSpace({ roots: [d0.jobsRoot ?? workerJobsRoot(d0.home)], running: here, copies: workerReposRoot(d0.home), now: d0.now }), { now: d0.now })
  const d: RunDeps = {
    ...d0,
    jobSpace: space.get,
    inUseSince: person.since,
    onState: s => {
      if ((s.state === 'setup-started' || s.state === 'started') && s.pid) {
        // A job goes on without its record (a full disk): only a killed worker would miss it.
        try { groups.record(s.job, s.pid) } catch (e) { log(`job ${s.job}: could not write down its process group: ${e instanceof Error ? e.message : String(e)}`) }
      } else if (s.state === 'cleaned') groups.forget(s.job)
      d0.onState?.(s)
    },
  }
  /** runJob, once nothing is left of an earlier run of that job here. */
  const runClear = async (job: WorkerJobPayload, link: JobLink, rd: RunDeps): Promise<'ok' | 'revoked'> => {
    await tidying
    const why = await clearEarlierRun(rd, groups, job.id, log)
    if (why) {
      log(`job ${job.id}: not started: ${why}`)
      await link.finish({ status: 'failed', result: `The job did not start: ${why}.`, reason: why, exitCode: null }).catch(() => {})
      return 'ok'
    }
    try { return await runJob(job, link, rd, log) } finally { groups.letGo(job.id) }
  }
  const identityDeadline = () => (d.identityDeadline ?? AbortSignal.timeout)(IDENTITY_DEADLINE_MS)
  const first = await boundedIdentity(primary, d, d.signal ?? new AbortController().signal, identityDeadline())
  // Stopped while asking (or left behind by the service as stuck): start nothing.
  if (d.signal?.aborted) return { stopped: 'signal' }
  if (first === 'mismatch') return { error: 'the primary no longer matches the enrolled Tailscale node' }
  if (first === 'unknown') return { error: 'Tailscale cannot confirm the primary yet (is Tailscale running and signed in?)' }
  const f = primaryFetch(primary, d.fetch)
  // Before the first request for work, and whoever holds a job slot: a job that runs, here or in another process, is never taken for a leftover.
  if (jobSlotsHeld(d.home) === 0) await sweepLeftovers(d, log, groups)
  else await endLeftRunning(d, groups)

  /** False until the self-check is over: it runs a job of its own, which holds no slot. */
  let checked = !d.selfCheck
  /** The housekeeping under way while jobs run: one at a time, and no job starts in the middle of it. */
  let tidying: Promise<void> | null = null
  const tidy = (): Promise<void> => (tidying ??= tidyBusy(d, log, groups, busy, checked && jobSlotsHeld(d.home) <= running.size)
    .catch(e => log(`housekeeping failed: ${e instanceof Error ? e.message : String(e)}`))
    .finally(() => { tidying = null; space.stale() }))

  const loopAc = new AbortController()
  const onParentAbort = () => loopAc.abort(d.signal?.reason)
  d.signal?.addEventListener('abort', onParentAbort)
  if (d.signal?.aborted) loopAc.abort(d.signal.reason)
  if (d.manage && !loopAc.signal.aborted) void reportWorkerInfo(primary, d)
  // Beside the start-up report and the one after each job: a modest timer, so the primary's numbers for this computer never go stale while it idles.
  // The same timer does the housekeeping: while no job holds a slot, every job-id folder here is a leftover, and a kept checkout past its time goes
  // (sweepLeftovers: one log line per folder). Before this, that happened only when the worker started.
  // A live instance holds no job slot but does stand in a job-id folder: nothing is swept while one runs.
  const instancesRunning = (): number => instances.size
  const stopReports = (d.reportEvery ?? ((fn: () => void) => { const t = setInterval(fn, REPORT_EVERY_MS); return () => clearInterval(t) }))(() => {
    if (loopAc.signal.aborted) return
    if (d.manage) void reportWorkerInfo(primary, d)
    // Every slot held while the whole sweep runs, so no job can start in the middle of it. With a job or a clone running,
    // only what ended jobs left is looked at (tidy).
    if (tidying) return
    const release = instancesRunning() > 0 ? null : tryAllJobSlots(d.home)
    if (!release) { void tidy(); return }
    void sweepLeftovers(d, log, groups).catch(e => log(`housekeeping failed: ${e instanceof Error ? e.message : String(e)}`)).finally(release)
  })

  const clock = d.now ?? Date.now
  // The owner's terminal: beside the loops, over a connection of its own. It ends with this run, whatever ends it.
  const terminal = createWorkerTerminal({
    shell: d.terminalParts?.shell ?? openShell, dial: d.terminalParts?.dial ?? dialPrimary(primary, clock), userHome: d.userHome, now: clock,
    ...(d.terminalParts?.every ? { every: d.terminalParts.every } : {}),
    audit: line => { log(line); return appendManageLog(d.home, line, clock()).then(() => true, () => { log('terminal: audit_write_failed'); return false }) },
    allowed: async o => {
      const p = await loadPrimary(d.home)
      if (loopAc.signal.aborted || !p || p.token !== primary.token || await isWorkerPaused(d.home)) return 'worker-stopped'
      const may = switchAllows(terminalSwitch(d.home), o.trusted)
      return may === true && o.open === 'steward' ? d.steward?.port.terminalAllowed(o.trusted) ?? 'steward_none' : may
    },
    steward: async () => {
      const s = await d.steward?.port.terminal() ?? 'steward_none'
      return typeof s === 'string' ? s : (d.terminalParts?.attach ?? attachTo)(s)
    },
  })
  const endTerminal = () => { void terminal.end('worker-stopped') }
  loopAc.signal.addEventListener('abort', endTerminal)
  if (d.manage) d.onTerminal?.(terminal)

  let outcome: RunOutcome = { stopped: 'signal' }
  const setOutcome = (o: RunOutcome) => { if (!loopAc.signal.aborted) { outcome = o; loopAc.abort() } }
  // Before each call: the primary is still the enrolled machine. When Tailscale cannot say right
  // now, wait and ask again (a running job is left alone); only another machine ends the run.
  const stillPrimary = async () => {
    let said = false
    for (;;) {
      if (loopAc.signal.aborted) return false
      const id = await boundedIdentity(primary, d, loopAc.signal, identityDeadline())
      if (loopAc.signal.aborted) return false
      if (id === 'ok') return true
      if (id === 'mismatch') {
        setOutcome({ error: 'the primary no longer matches the enrolled Tailscale node' })
        return false
      }
      if (!said) { log(`Tailscale cannot confirm the primary right now (it said it cannot, or did not answer in ${IDENTITY_DEADLINE_MS / 1000} s); trying again in 15 s`); said = true }
      await retry(15_000, loopAc.signal, d.pause)
    }
  }
  const now = d.now ?? Date.now
  const waitS = d.waitS ?? 25
  const pollDeadline = () => (d.pollDeadline ?? AbortSignal.timeout)(pollDeadlineMs(waitS))
  const jobRefusals = refusals(now)
  const commandRefusals = refusals(now)

  // Ends kept after a lost connection (workers/late-delivery.ts): tried at start (so also after a restart), when a job keeps
  // one, and at their own growing pace, beside the jobs (which go on meanwhile). Stops with the worker.
  let wakeLate: (() => void) | null = null
  let lateKicked = false
  const kickLate = () => { lateKicked = true; wakeLate?.() }
  // The pauses are for a primary that does not answer. Once it does again (or this worker starts), everything kept is tried at once.
  let lateAll = true
  // Until one gets through they ask without waiting: what is kept goes once a poll is answered, and the primary gives the job away soon.
  let cutOff = false
  const primaryAnswers = () => { if (cutOff) { cutOff = false; lateAll = true; kickLate() } }
  const lateSender = latePrimarySender(primary, d, loopAc.signal)
  const enrollment = lateEnrollment(primary)
  const lateLoop = async () => {
    for (;;) {
      if (loopAc.signal.aborted) return
      lateKicked = false
      const all = lateAll
      lateAll = false
      const next = await deliverLate({
        home: d.home, enrollment, send: lateSender, now, all, log,
        // Delivered with its commits: the checkout kept for them is not needed any more.
        delivered: async (id, withCommits) => { if (withCommits) await removeJobDir(d.home, id, d.botDirs, keptRoot(d.home, d.jobsRoot)) },
      }).catch(e => { log(`late delivery: ${e instanceof Error ? e.message : String(e)}`); return now() + LATE_FIRST_WAIT_MS })
      if (loopAc.signal.aborted) return
      if (lateKicked) continue
      await new Promise<void>(resolve => {
        const done = () => { if (t) clearTimeout(t); loopAc.signal.removeEventListener('abort', done); wakeLate = null; resolve() }
        const t = next === null ? null : setTimeout(done, Math.max(1000, next - now()))
        wakeLate = done
        loopAc.signal.addEventListener('abort', done, { once: true })
      })
    }
  }
  const late = lateLoop()

  /** Live instances running beside the loop; each ends when told to, when the worker stops, or when it loses the primary. */
  const instances = new Set<Promise<void>>()
  /** Jobs running here now (each holds one slot lock); `slots` is how many the owner allows, as the primary last said. */
  const running = new Set<Promise<void>>()
  /** The same by job id, and how to stop one: a job this worker was cut off from may be given to it again while its first run still goes on here. */
  const runs = new Map<string, { run: Promise<void>; stop: () => void }>()
  /** Jobs running here that wait on a question now (trackAsking): idle, so left out of the CPU decision. */
  const asking = new Set<string>()
  /** Those of them that wait for their reviewer. */
  const reviewed = new Set<string>()
  /** Does this primary know a request for reviewers only? An older one would answer it with any job. */
  let reviewersOnly = false
  let slots = 1
  /** How the owner has this worker take jobs, as the primary last said (null: a fixed `slots`). */
  let capacity: WorkerCapacity | null = null
  /** When each job just claimed started: counted at its estimated cost until the machine's numbers show it. */
  let starts: number[] = []
  const room = { diskSaid: false }
  /** What the primary was last told of a person here, and when that was last tried. */
  const told = { since: null as number | null, triedAt: -Infinity, busy: false }
  let looked = false
  /** The most jobs while a person is using this computer, or null: nobody is, or the owner wants no such limit (then it is not even read). The primary is told of a change at once. */
  const mostInUse = async (): Promise<number | null> => {
    const c = capacity
    if (d.lastInput && c && limitsInUse(c)) {
      // Only the first reading is waited for: a slow one later must not hold up the next job.
      const look = person.look()
      if (!looked) await look
      looked = true
    } else {
      person.forget()
      looked = false
    }
    const since = person.since()
    const t = (d.now ?? Date.now)()
    if (d.manage && since !== told.since && !told.busy && (t < told.triedAt || t - told.triedAt >= LOOK_AT_PERSON_MS)) {
      told.busy = true
      told.triedAt = t
      void reportWorkerInfo(primary, d).then(r => { if (r instanceof Response && r.ok) told.since = since }).finally(() => { told.busy = false })
    }
    return since !== null && c ? c.inUseCap : null
  }
  /** May another job be asked for now? See `roomForAnotherJob`. */
  const roomForAnother = async (): Promise<boolean | 'reviewer'> => roomForAnotherJob({
    running: running.size, blocked: asking.size, reviewed: reviewersOnly ? reviewed.size : 0, slots, inUseMost: await mostInUse(), capacity, starts, now: d.now ?? Date.now, log, state: room,
    freeDiskBytes: () => statfs(d.home).then(s => Number(s.bsize) * Number(s.bavail)).catch(() => null),
    machine: () => (d.machine ?? readMachine)().catch(() => null),
    makeRoom: async () => {
      // Looked for again and again while the disk is short: once a minute is enough.
      if (now() - madeRoomAt < 60_000) return
      madeRoomAt = now()
      await tidy()
    },
  })
  let madeRoomAt = -Infinity
  let started = 0
  const takeSlot = () => tryJobSlot(d.home, MAX_JOB_SLOTS, running.size === 0)
  const slotFree = () => { const r = takeSlot(); r?.(); return r !== null }
  const jobLoop = async () => {
    // A release not yet checked on this machine proves itself with a tiny job before any claim.
    if (d.selfCheck && !loopAc.signal.aborted) {
      const run = d.selfCheck.run ?? realSelfCheckRun(primary, d, loopAc.signal, log)
      for (;;) {
        const before = await readSelfCheck(d.home).catch(() => null)
        const verdict = await ensureSelfCheck({ home: d.home, version: currentHarnessVersion(d), run, pause: () => setWorkerPaused(d.home, true), now: d.now, log })
        // Updated out of a failed check: the new release passed, so the pause that check set is lifted. An owner's pause is not touched.
        if (verdict.ok && before?.status === 'failed' && await isWorkerPaused(d.home)) {
          await setWorkerPaused(d.home, false)
          log(`self-check passed on v${currentHarnessVersion(d)} after an update; the pause from the failed check on v${before.version} is lifted`)
        }
        if (d.manage && !loopAc.signal.aborted) void reportWorkerInfo(primary, d)
        if (verdict.ok) { checked = true; break }
        // Held: no job is claimed, but the command loop still answers (`resume`, `info`) until the owner clears the pause; then it checks again.
        while (!loopAc.signal.aborted && await isWorkerPaused(d.home)) {
          d.onJobLoop?.('held')
          await retry(2_000, loopAc.signal, d.pause)
        }
        if (loopAc.signal.aborted) return
      }
    }
    try {
    for (;;) {
      if (loopAc.signal.aborted) return
      if (d.maxJobs !== undefined && started >= d.maxJobs) {
        await Promise.allSettled([...running])
        setOutcome({ stopped: 'done' })
        return
      }
      // Every slot taken (by jobs here, or by maintenance holding them all): wait for one to free. A worker with one slot
      // never asks for a second job while it runs the first.
      const may = await roomForAnother()
      if (!may || !slotFree()) {
        // Waiting for room is not a stall: the loop is alive and choosing not to poll.
        d.onJobLoop?.('held')
        await Promise.race([retry(WORKER_RETRY_MS, loopAc.signal, d.pause), ...running])
        continue
      }
      d.onJobLoop?.('identity')
      if (!await stillPrimary()) return
      let res: Response
      // With nothing to send, and nothing that may end now, a job this worker lost can be given to it again at once.
      const none = !running.size && await nothingLate(d.home)
      const deadline = pollDeadline()
      d.onJobLoop?.('sent')
      try {
        res = await f(`${primary.url}/api/worker/next?wait=${cutOff ? 0 : may === 'reviewer' ? Math.min(waitS, 5) : waitS}${may === 'reviewer' ? '&only=reviewer' : ''}`, { signal: AbortSignal.any([loopAc.signal, deadline]), headers: { 'x-worker-features': `package,package-v2,job-tools,sdk-runner,instance,steer,web-tools,browser-preflight,late-delivery,helper-start,terminal,take-over,with-main,second-start,pick-up${none ? ',nothing-late' : ''}` } })
      } catch (e) {
        cutOff = true
        d.onJobLoop?.('failed')
        if (loopAc.signal.aborted) return
        if (deadline.aborted) {
          log(`no answer from the primary in ${pollDeadlineMs(waitS) / 1000} s: the connection died (this computer slept, or the primary restarted); asking again`)
          await retry(WORKER_RETRY_MS, loopAc.signal, d.pause)
          continue
        }
        log(`cannot reach the primary (${e instanceof Error ? e.message : String(e)}); trying again in 15 s`)
        await retry(15_000, loopAc.signal, d.pause)
        continue
      }
      d.onJobLoop?.('answered')
      // The primary says how many jobs the owner lets this worker run at once; with no word, one.
      const said = Number(res.headers.get('x-worker-slots'))
      slots = Number.isInteger(said) && said >= 1 ? Math.min(MAX_JOB_SLOTS, said) : 1
      capacity = parseCapacityHeader(res.headers.get('x-worker-capacity'))
      reviewersOnly = res.headers.get('x-worker-only') === 'reviewer'
      if (!await stillPrimary()) return
      if (res.status === 401) {
        if (await jobRefusals.revoked(res)) { log('the primary says this worker was revoked; stopping'); setOutcome({ stopped: 'revoked' }); return }
        const w = jobRefusals.nextWait()
        log(`the primary refused this call for now (it could not verify this computer); trying again in ${w / 1000} s`)
        await retry(w, loopAc.signal, d.pause)
        continue
      }
      jobRefusals.ok()
      if (res.ok) primaryAnswers()
      d.onConnected?.()
      if (res.status === 204) continue
      const b = (await res.json().catch(() => null)) as {
        job?: { id?: unknown; prompt?: unknown; timeoutSec?: unknown; jobKey?: unknown; repo?: unknown; ref?: unknown; withMain?: unknown; allowHosts?: unknown; web?: unknown; needs?: unknown; setup?: unknown; trustedComputer?: unknown; harness?: unknown; model?: unknown; runner?: unknown; maxBudgetUsd?: unknown; maxTurns?: unknown; agent?: unknown; package?: unknown; instance?: unknown; steerable?: unknown; terminal?: unknown; takeOver?: unknown; files?: unknown; late?: unknown; unfinished?: unknown; start?: unknown; before?: unknown }
      } | null
      const j = b?.job
      if (!res.ok || !j || typeof j.id !== 'string' || !JOB_ID_RE.test(j.id) || typeof j.prompt !== 'string' || typeof j.jobKey !== 'string') {
        log(`the primary answered ${res.status} with no job I understand; trying again in 15 s`)
        await retry(15_000, loopAc.signal, d.pause)
        continue
      }
      const harness = typeof j.harness === 'string' ? normalizeJobHarness(j.harness) ?? undefined : undefined
      // A live instance runs beside the job loop, not in it, and does not hold the machine's job lock (a worker restart ends it, with the reason).
      if (typeof j.instance === 'string' && INSTANCE_ID_RE.test(j.instance)) {
        const ip: WorkerJobPayload = {
          id: j.id, prompt: j.prompt, timeoutSec: 0, jobKey: j.jobKey, instance: j.instance,
          ...(j.terminal === true ? { terminal: true as const } : {}),
          ...(trustedComputerOf(j.trustedComputer) ? { trustedComputer: true as const } : {}),
          ...(harness ? { harness } : {}), ...(typeof j.model === 'string' ? { model: j.model } : {}),
          ...(typeof j.repo === 'string' ? { repo: j.repo } : {}), ...(typeof j.ref === 'string' ? { ref: j.ref } : {}),
          ...(typeof j.agent === 'string' ? { agent: j.agent } : {}), ...(packageOf(j.package) ? { package: packageOf(j.package)! } : {}),
        }
        d.onJobLoop?.('instance-start')
        here.add(ip.id)
        const run = runClear(ip, primaryLink(primary, ip, d), { ...d, primaryNodeId: primary.primaryNodeId, signal: loopAc.signal, onState: s => d.onState?.({ ...s, instance: true }) })
          .then(out => { if (out === 'revoked') setOutcome({ stopped: 'revoked' }) }, e => log(`instance ${j.instance}: ${e instanceof Error ? e.message : String(e)}`))
          .finally(() => { instances.delete(run); here.delete(ip.id); d.onJobLoop?.('instance-end') })
        instances.add(run)
        continue
      }
      // Maintenance can acquire the slots while the job poll is in flight.
      let release = takeSlot()
      while (!release) {
        await retry(WORKER_RETRY_MS, loopAc.signal, d.pause)
        if (!await stillPrimary()) return
        release = takeSlot()
      }
      started++
      starts.push((d.now ?? Date.now)())
      const slotRelease = release
      // Each job runs on its own (its folder, key, settings and bridge are named by its id); this loop goes on to ask for another while a slot is free.
      const payload: WorkerJobPayload = {
        id: j.id,
        prompt: j.prompt,
        timeoutSec: typeof j.timeoutSec === 'number' ? j.timeoutSec : 1800,
        jobKey: j.jobKey,
        ...(typeof j.repo === 'string' ? { repo: j.repo } : {}),
        ...(typeof j.ref === 'string' ? { ref: j.ref } : {}),
        ...(j.withMain === true ? { withMain: true as const } : {}),
        ...(allowHostsOf(j.allowHosts).length ? { allowHosts: allowHostsOf(j.allowHosts) } : {}),
        ...(j.web === true ? { web: true } : {}),
        ...(typeof j.repo === 'string' && setupGrantOf(j.setup) ? { setup: setupGrantOf(j.setup)! } : {}),
        ...(trustedComputerOf(j.trustedComputer) ? { trustedComputer: true as const } : {}),
        ...(Array.isArray(j.needs) && j.needs.includes('browser') ? { needs: ['browser' as const] } : {}),
        ...(harness ? { harness } : {}),
        ...(typeof j.model === 'string' ? { model: j.model } : {}),
        ...(j.runner === 'agent-sdk' ? { runner: 'agent-sdk' as const, ...(typeof j.maxBudgetUsd === 'number' ? { maxBudgetUsd: j.maxBudgetUsd } : {}), ...(typeof j.maxTurns === 'number' ? { maxTurns: j.maxTurns } : {}) } : {}),
        ...(typeof j.agent === 'string' ? { agent: j.agent } : {}),
        ...(packageOf(j.package) ? { package: packageOf(j.package)! } : {}),
        ...(j.steerable === true ? { steerable: true } : {}),
        ...(j.files === true ? { files: true as const } : {}),
        ...(j.late === true ? { late: true as const } : {}),
        ...(j.unfinished === true ? { unfinished: true as const } : {}),
        ...(startOf(j.start) ? { start: startOf(j.start)! } : {}),
        ...(j.terminal === true ? { terminal: true as const } : {}),
        ...(j.takeOver === true ? { takeOver: true as const } : {}),
        ...(beforeOf(j.before) ? { before: beforeOf(j.before)! } : {}),
      }
      here.add(payload.id)
      const earlier = runs.get(payload.id)
      const mine = new AbortController()
      const run: Promise<void> = (async () => {
        let out: Awaited<ReturnType<typeof runJob>>
        try {
          d.onJobLoop?.('job-start')
          const direct = primaryLink(primary, payload, d)
          if (earlier) {
            // Both runs use the same folder, key and settings files, named by the job: the first one is ended and gone before this one begins.
            log(`job ${payload.id}: given to this worker again; its first run here is stopped`)
            earlier.stop()
            // The primary hears meanwhile that this run is there: a job is started again only once. No number: the run's own batches begin at 1.
            const beat = setInterval(() => { void direct.report({ seq: 0, events: [] }).catch(() => {}) }, 20_000)
            try { await earlier.run } finally { clearInterval(beat) }
          }
          if (await asideLate(d.home, payload.id)) kickLate()
          const link = trackAsking(direct, (on, review) => { if (on) asking.add(payload.id); else asking.delete(payload.id); if (on && review) reviewed.add(payload.id); else reviewed.delete(payload.id) })
          out = await runClear(payload, link, { ...d, primaryNodeId: primary.primaryNodeId, leftPrimary: async () => (await loadPrimary(d.home))?.token !== primary.token, signal: AbortSignal.any([loopAc.signal, mine.signal]), lateKept: kickLate, lateEnrollment: enrollment, ...(payload.before ? { before: d.jobsRoot ?? workerJobsRoot(d.home) } : {}) })
        } finally { asking.delete(payload.id); reviewed.delete(payload.id); slotRelease(); d.onJobLoop?.('job-end') }
        if (out === 'revoked') setOutcome({ stopped: 'revoked' })
      })().catch(async err => {
        // An unexpected failure in one job fails only that job: its siblings keep running and the loop keeps asking for work.
        const msg = err instanceof Error ? err.message : String(err)
        log(`job ${payload.id} failed unexpectedly: ${msg}`)
        await primaryLink(primary, payload, d).finish({ status: 'failed', result: `the worker hit an unexpected error: ${msg}`, reason: 'worker error', exitCode: null }).catch(() => {})
      }).finally(() => {
        running.delete(run)
        if (runs.get(payload.id)?.run === run) { runs.delete(payload.id); here.delete(payload.id) }
        // At a job's end, what it (or an earlier one) left goes at once.
        if (!loopAc.signal.aborted) void tidy()
        if (d.manage && !loopAc.signal.aborted) void reportWorkerInfo(primary, d)
      })
      running.add(run)
      runs.set(payload.id, { run, stop: () => mine.abort() })
    }
    } finally {
      // Stopping: each job was told by loopAc and ends itself; none is left behind.
      await Promise.allSettled([...running])
      await tidying
    }
  }

  // How busy this computer is, for the primary's graph of it (busy-history.ts): the reading Auto uses, sent with the next of
  // these calls, about once a minute. Nothing waits for it, and one from before a sleep is not sent.
  let reading: { at: number; words: string } | null = null
  let readAt = -Infinity
  const machineSaid = (): { headers?: Record<string, string> } => {
    const t = now()
    const fresh = reading && t - reading.at < MACHINE_EVERY_MS ? reading.words : null
    reading = null
    if (t - readAt >= MACHINE_EVERY_MS || t < readAt) {
      readAt = t
      void (d.machine ?? readMachine)().then(m => { if (m) reading = { at: now(), words: machineHeader(m) } }).catch(() => {})
    }
    return fresh ? { headers: { [MACHINE_HEADER]: fresh } } : {}
  }

  const commandLoop = async () => {
    let unread = ''
    for (;;) {
      if (loopAc.signal.aborted) return
      if (!await stillPrimary()) return
      let res: Response
      const deadline = pollDeadline()
      try {
        res = await f(`${primary.url}/api/worker/commands/next?wait=${cutOff ? 0 : waitS}`, { signal: AbortSignal.any([loopAc.signal, deadline]), ...machineSaid() })
      } catch {
        cutOff = true
        if (loopAc.signal.aborted) return
        await retry(deadline.aborted ? WORKER_RETRY_MS : 15_000, loopAc.signal, d.pause)
        continue
      }
      if (!await stillPrimary()) return
      if (res.status === 401) {
        if (await commandRefusals.revoked(res)) { log('the primary says this worker was revoked; stopping'); setOutcome({ stopped: 'revoked' }); return }
        await retry(commandRefusals.nextWait(), loopAc.signal, d.pause)
        continue
      }
      commandRefusals.ok()
      // An older primary says it only with a job poll, which a worker with no room does not send.
      const setting = parseCapacityHeader(res.headers.get('x-worker-capacity'))
      if (setting) { capacity = setting; slots = Math.min(MAX_JOB_SLOTS, setting.cap) }
      if (res.ok) primaryAnswers()
      d.onConnected?.()
      if (res.status === 204) {
        if (waitS === 0) await retry(50, loopAc.signal, d.pause)
        continue
      }
      const b = await res.json().catch(() => null) as { command?: unknown; deliveryNonce?: unknown } | null
      const claim = parseCommandClaim(b?.command)
      const nonce = b?.deliveryNonce
      if (!res.ok || !claim || typeof nonce !== 'string' || !COMMAND_NONCE_RE.test(nonce)) {
        // Said once per command: it is offered again until it expires, and those behind it wait.
        const id = String((b?.command as { id?: unknown } | null)?.id ?? '')
        if (res.ok && !claim && WORKER_CMD_ID_RE.test(id) && id !== unread) { unread = id; log(`id=${id} was not understood by this release and is not run`) }
        await retry(5_000, loopAc.signal, d.pause)
        continue
      }
      if (loopAc.signal.aborted) return
      const finish = await runManagementCommand(claim, nonce, primary, { ...d, signal: loopAc.signal, terminal }, log)
      if (finish === 'revoked') { setOutcome({ stopped: 'revoked' }); return }
    }
  }

  // The owner's chat with this computer's Steward. An error in it is said and ends only it, never the jobs.
  const steward = async () => {
    if (!d.steward) return
    await stewardLoop({
      ...d.steward, f, url: primary.url, nodeId: primary.primaryNodeId, signal: loopAc.signal, stillPrimary, refusals: refusals(now), waitS, deadline: pollDeadline, now, log,
      wait: ms => retry(ms, loopAc.signal, d.pause),
      revoked: () => { log('the primary says this worker was revoked; stopping'); setOutcome({ stopped: 'revoked' }) },
    }).catch(e => log(`steward: ${e instanceof Error ? e.message : String(e)}`))
  }

  try {
    await Promise.all([jobLoop(), ...(d.manage ? [commandLoop()] : []), steward()].map(async loop => {
      try { await loop } catch (err) { loopAc.abort(); throw err }
    }))
    // The worker is stopping: an instance is ended (loopAc is aborted) and says why before this returns.
    if (instances.size) { loopAc.abort(); await Promise.allSettled([...instances]) }
  } finally {
    d.signal?.removeEventListener('abort', onParentAbort)
    stopReports()
    loopAc.abort()
    await terminal.end('worker-stopped')
    d.onTerminal?.(null)
    await late
    // Revoked: nothing kept for this primary is sent any more.
    if ('stopped' in outcome && outcome.stopped === 'revoked') await dropAllLate(d.home)
  }
  return outcome
}

/** The self-check's job: the normal runJob (init guard, sandbox, launch), with the result kept here instead of sent to the primary. */
function realSelfCheckRun(primary: PrimaryFile, d: RunDeps, signal: AbortSignal, log: (l: string) => void): SelfCheckRun {
  return async ({ prompt, timeoutSec }) => {
    let finished: Parameters<JobLink['finish']>[0] | null = null
    const link: JobLink = {
      report: async () => ({ cancel: false }),
      finish: async body => { finished = body },
    }
    const payload: WorkerJobPayload = { id: `j-sc${randomBytes(6).toString('hex')}`, prompt, timeoutSec, jobKey: randomBytes(16).toString('hex') }
    await runJob(payload, link, { ...d, primaryNodeId: primary.primaryNodeId, signal }, log)
    const f = finished as Parameters<JobLink['finish']>[0] | null
    if (!f) return { ok: false, result: '', reason: 'the job did not finish' }
    return { ok: f.status === 'done', result: f.result, ...(f.reason ? { reason: f.reason } : {}) }
  }
}
