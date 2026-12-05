// One run of `seeyourai update`, whichever install it updates (a checkout, update.ts; or a
// release binary, update-binary.ts): what every run does around its own steps.
//
//   its output   each line goes to the terminal (or the dashboard job's log) and, once the run
//                holds the lock, to the home's update-run.log, which the dashboard's page shows
//   its record   update-last.json (the page reads it) and one update.log line per run
//   its lock     one run at a time per home and per install, shared with the dashboard's
//                button (update-lock.ts); a dashboard run takes over the lock its POST took
//   its confirm  asked at a terminal; --yes otherwise
//   its stop     SIGINT, SIGTERM, SIGHUP become a callback, not an exit, while it changes things

import { appendFileSync, writeFileSync } from 'node:fs'
import { HANDOFF_MS, lockHolderMe, releaseUpdateLocks, takeUpdateLocks, updateHolder, type Locks, type UpdateLock } from './update-lock.ts'
import { appendUpdateHistory, markCodeUpdated, readUpdateState, updateFiles, writeUpdateState, type UpdateState } from './update-state.ts'

export const EXIT = { ok: 0, error: 1, rolledBack: 2, rollbackUnhealthy: 3, available: 10 } as const

export interface FrameOpts {
  home: string
  /** What is updated: the checkout, or the binary file. Its own lock is beside it. */
  dir: string
  /** Only looking: no lock, no record. */
  check?: boolean
  yes?: boolean
  /** Set by the dashboard, so its page can find this run and this run can take its lock over. */
  runId?: string
  /** How the dashboard's job was started (launchd, systemd, detached), as the job finds itself. */
  how?: string
  from?: 'cli' | 'dashboard'
  /** Ask the operator; null = there is no terminal to ask on. */
  confirm: ((question: string) => Promise<boolean>) | null
}

export interface FrameDeps {
  /** Where the lines go besides the run's output file (stdout). */
  out: (line: string) => void
  /** Call `stop` on SIGINT, SIGTERM or SIGHUP until the returned function is called. Default: process signals. */
  onSignal?: (stop: (signal: string) => void) => () => void
}

export interface RunFrame {
  readonly id: string
  /** One line of output. */
  say: (line: string) => void
  /** The finished run's record and history line. */
  record: (s: Partial<UpdateState>) => Promise<void>
  /** Say why not, record it as blocked, and the exit code. */
  refuse: (reason: string, s?: Partial<UpdateState>) => Promise<number>
  /** Take the lock if this run does not hold it yet; refused, it is recorded with `s`. null = held, else the exit code. */
  hold: (s?: Partial<UpdateState>) => Promise<number | null>
  /** The record that says it is running, carrying on the one the dashboard wrote for it. */
  running: (s: Partial<UpdateState>) => Promise<void>
  /** --yes, or ask. null = go on, else the exit code (recorded). */
  confirm: (question: string, s?: Partial<UpdateState>) => Promise<number | null>
  /** From now on a signal calls `stop` instead of ending the process (until the run ends). */
  onStop: (stop: (signal: string) => void) => void
}

/** SIGINT (Ctrl-C), SIGTERM (launchctl bootout, systemctl stop), SIGHUP (the terminal closed). */
function onProcessSignal(stop: (signal: string) => void): () => void {
  const hs = (['SIGINT', 'SIGTERM', 'SIGHUP'] as const).map(sig => {
    const h = () => stop(sig)
    process.on(sig, h)
    return [sig, h] as const
  })
  return () => { for (const [sig, h] of hs) process.off(sig, h) }
}

/**
 * Why a run may not start: who holds the lock, and what to do if that run is hung. `last`: this
 * home's run record, whose `restore` is printed when it is the holder's.
 */
export function lockedOut(h: UpdateLock | null, file: string, last: UpdateState | null): string {
  if (!h) return `another update is running. Its lock is ${file}; if nothing is running, delete it.`
  if (h.handoff) return `the dashboard is starting an update (pid ${h.pid} handed it on at ${h.at}; its job takes it over within ${HANDOFF_MS / 60_000} minutes). Its lock is ${file}.`
  const restore = last?.id === h.id && last.restore ? last.restore : null
  return `another update is running: pid ${h.pid}, last active ${h.at}. Its lock is ${file}. If that run is hung: a SIGTERM only stops it between steps, so end it with \`kill -9 ${h.pid}\`, then ${restore ? `put the checkout back with: ${restore}` : 'run `seeyourai update` again (the lock of a dead run is cleared; if its record has a restore command, the output says it)'}.`
}

/**
 * Run `body` inside a run's frame. A dashboard run takes its hand-off over before anything else
 * (a fetch or a download can take minutes): from then on the lock is this process's, not a
 * hand-off that runs out. Whatever happens, the lock is let go at the end.
 */
export async function withRunFrame(o: FrameOpts, d: FrameDeps, body: (f: RunFrame) => Promise<number>): Promise<number> {
  const files = updateFiles(o.home)
  // Until this run holds the lock, the home's output file may be another run's: lines wait here.
  let recording = false
  const pending: string[] = []
  let locks = null as Locks | null
  let unhook = () => {}
  const id = o.runId ?? `${Date.now().toString(36)}-${process.pid}`
  const from = o.from ?? 'cli'
  const startedAt = new Date().toISOString()

  const say = (line: string) => {
    d.out(line)
    if (recording) { try { appendFileSync(files.output, line + '\n') } catch { /* the terminal still has it */ } }
    else pending.push(line)
    // Each step says what it does: the lock's time is refreshed with it, so a long run is not taken for a dead one.
    if (locks?.ok) locks.beat()
  }
  const startOutput = () => {
    try { writeFileSync(files.output, pending.map(l => l + '\n').join('')); recording = true } catch { /* not kept */ }
  }
  const record = async (s: Partial<UpdateState>) => {
    const done: UpdateState = { id, pid: process.pid, state: 'done', startedAt, finishedAt: new Date().toISOString(), from, dir: o.dir, ...(o.how ? { how: o.how } : {}), ...s }
    // Not holding the lock (refused before taking it): another run's record and output stay.
    const other = locks?.ok ? null : updateHolder(o.home, o.dir)
    if (!other || other.id === id) {
      if (!recording) startOutput()
      await writeUpdateState(o.home, done).catch(() => {})
    }
    await appendUpdateHistory(o.home, done).catch(() => {})
    // New code is in place: bots that started before now run the old code (the dashboard badges them).
    if (done.outcome === 'updated') await markCodeUpdated(o.home, Date.now()).catch(() => {})
  }
  const lock = async (): Promise<string | null> => {
    try {
      locks = takeUpdateLocks(o.home, o.dir, lockHolderMe(id), { takeOver: o.runId })
    } catch (e) {
      return `the update lock could not be taken: ${e instanceof Error ? e.message : String(e)}`
    }
    if (locks.ok) return null
    const h = locks.holder
    if (!h && locks.why) return locks.why
    return lockedOut(h, locks.file, readUpdateState(o.home))
  }
  const refuse = async (reason: string, s: Partial<UpdateState> = {}) => {
    say(`Not updating: ${reason}`)
    await record({ outcome: 'blocked', reason, ...s })
    return EXIT.error
  }
  const frame: RunFrame = {
    id,
    say,
    record,
    refuse,
    hold: async (s = {}) => {
      if (locks?.ok) return null
      const taken = await lock()
      if (taken) return refuse(taken, s)
      startOutput()
      return null
    },
    running: async s => {
      // The dashboard's record of this run (it wrote it before starting the job) is carried on.
      const handed = readUpdateState(o.home)
      await writeUpdateState(o.home, {
        ...(handed?.id === id ? handed : {}),
        id, pid: process.pid, state: 'running', startedAt: handed?.id === id ? handed.startedAt : startedAt, from, dir: o.dir,
        ...(o.how ? { how: o.how } : {}), ...s,
      }).catch(() => {})
    },
    confirm: async (question, s = {}) => {
      if (o.yes) return null
      if (!o.confirm) {
        say('Not updating: there is no terminal to confirm on. Run it again with --yes (or --check to only look).')
        await record({ outcome: 'blocked', reason: 'no terminal to confirm on (pass --yes)', ...s })
        return EXIT.error
      }
      if (await o.confirm(question)) return null
      say('Not updated.')
      await record({ outcome: 'blocked', reason: 'not confirmed', ...s })
      return EXIT.error
    },
    onStop: stop => { unhook = (d.onSignal ?? onProcessSignal)(stop) },
  }

  if (o.check) return body(frame)
  try {
    if (o.runId) {
      const taken = await lock()
      if (taken) return await refuse(taken)
      startOutput()
    }
    return await body(frame)
  } finally {
    unhook()
    if (locks?.ok) locks.release()
    // A dashboard hand-off this run never took over (it stopped first) is let go at once.
    if (o.runId) releaseUpdateLocks(o.home, o.dir, o.runId)
  }
}
