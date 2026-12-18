// A clone's network is decided when it is handed to its worker, and a clone has no timeout. So when the owner takes a computer
// off the trusted list, the open clones running THERE that were given the trusted network are ended (with the reason), and the
// check runs again on every save and on the daemon's sweep (about every 15 seconds), so a crash or a failed cancel between the
// save and the end heals itself.
//
// "Ended" here means ASKED to end: the cancel is recorded, and the worker stops the clone on its next poll.
//
// Only a clone (an instance job) on a worker is ended. Never: a clone on this computer (it got nothing from the mark), a job on
// outside input, a queued job (it has not started, so it will be judged when it is handed out), or an ordinary job (it keeps
// its network until its time limit). The record that decides is `trustedNet`, written when the job was handed out (a copy gets
// the network only when that record was saved, job-routes.ts). A clone from before the record existed has none: while its
// computer is still trusted the check writes `trustedNet: true` on it (it may have had the network), so a later unmark ends it
// like any other. The save that unmarks a computer writes that grant on such clones there BEFORE it saves the list
// (recordBeforeUnmark), and refuses to save when it cannot, so a crash between the save and the cancel still leaves the daemon's
// check a record to end. A clone still without a record on a computer that is not trusted (the list edited by hand) is not
// known to have had the network: it is left running and logged once. A grant is only ever written over no record at all: the
// claim writes `false` on every copy this release hands out, so one whose own handout failed to record keeps "not granted".
//
// The jobs are listed BEFORE the list is read: a computer marked while the check runs is then seen as marked, so a copy it was
// just given the network for is not ended. A list that cannot be read or is invalid is never taken as "nothing is trusted" (that
// would end every granted copy): the check is skipped and says so once (a missing file is an empty list).

import { readTrustedComputersNow } from './trusted-computers.ts'
import { LOCAL_WORKER } from './run-record.ts'
import { isFinal, type Job } from './job-store.ts'

export interface UntrustSweep {
  /** Asked to end (the cancel is recorded; the worker stops the copy on its next poll). */
  ended: string[]
  failed: { id: string; error: string }[]
  /** Ended without a record, because this save unmarked its computer. */
  assumed: string[]
  /** Copies from before the record, on a computer still trusted, now recorded as granted. */
  recorded: string[]
  /** Set when nothing was checked: the trusted list (or the workers) could not be read. */
  skipped?: string
}

export interface UntrustJobs {
  list(f?: { sweep?: boolean }): Promise<Job[]>
  cancel(id: string, reason?: string): Promise<unknown>
  noteNetwork?(id: string, trusted: boolean, o?: { onlyIfUnset?: boolean }): Promise<boolean>
}

export const untrustReason = (worker: string) => `the owner stopped trusting ${worker}: this copy's network access came from that trust, so it was ended; start it again to run with the strict rules`

/** The last skip said out loud, per home: the same problem is logged once, not every 15 seconds. */
const lastSkip = new Map<string, string>()
/** Copies left running without a record on a computer that is not trusted, already logged (per home). */
const leftLogged = new Map<string, Set<string>>()

/** A copy this check is about: open and handed out, on a worker, started by the owner or the owner's agents. */
const inScope = (j: Job): boolean =>
  !isFinal(j.status) && j.status !== 'queued' && !j.cancelRequested && !!j.instance && !j.clone && j.worker !== LOCAL_WORKER &&
  !(typeof j.outside === 'string' && j.outside !== 'agent')

export async function endUntrustedClones(o: {
  home: string
  authDir: string
  jobs: UntrustJobs
  /** Computers this very save took off the list (so a clone from before the record, on one of them, was granted). */
  justRemoved?: readonly string[]
  /** List the jobs as they are (the caller has just run the job sweep). */
  noSweep?: boolean
  log?: (line: string) => void
}): Promise<UntrustSweep> {
  const out: UntrustSweep = { ended: [], failed: [], assumed: [], recorded: [] }
  const jobs = (await o.jobs.list(o.noSweep ? { sweep: false } : undefined)).filter(inScope)
  // Read after the jobs: see the header.
  const now = await readTrustedComputersNow(o.home, o.authDir)
  if (!now.ok) {
    if (lastSkip.get(o.home) !== now.error) o.log?.(`daemon: TRUSTED COMPUTERS: ended nothing, the list was not read: ${now.error}`)
    lastSkip.set(o.home, now.error)
    return { ...out, skipped: now.error }
  }
  lastSkip.delete(o.home)
  const trusted = new Set(now.computers)
  for (const j of jobs) {
    const legacy = j.trustedNet === undefined
    if (trusted.has(j.worker)) {
      // From before the record, on a computer still trusted: it may have the network, so it is written down as granted.
      if (legacy && await o.jobs.noteNetwork?.(j.id, true, { onlyIfUnset: true }).catch(() => false)) out.recorded.push(j.id)
      continue
    }
    if (j.trustedNet === false) continue
    if (legacy && !o.justRemoved?.includes(j.worker)) {
      const seen = leftLogged.get(o.home) ?? new Set<string>()
      if (!seen.has(j.id)) o.log?.(`daemon: TRUSTED COMPUTERS: left ${j.id} on ${j.worker} running: it has no record of whether it was given the network (handed out by an older release) and its computer is not trusted now; end it with: seeyourai job cancel ${j.id}`)
      leftLogged.set(o.home, seen.add(j.id))
      continue
    }
    // Written first (only over no record), so the daemon's check tries again when the cancel below fails.
    if (legacy) await o.jobs.noteNetwork?.(j.id, true, { onlyIfUnset: true }).catch(() => false)
    try {
      // null: the job is gone, so nothing was asked to end.
      if (await o.jobs.cancel(j.id, untrustReason(j.worker)) === null) { o.log?.(`daemon: TRUSTED COMPUTERS: ${j.id} on ${j.worker} is gone, nothing to end`); continue }
      out.ended.push(j.id)
      if (legacy) out.assumed.push(j.id)
      o.log?.(`daemon: TRUSTED COMPUTERS: asked ${j.id} on ${j.worker} to end (its computer is no longer trusted)`)
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e)
      out.failed.push({ id: j.id, error })
      o.log?.(`daemon: TRUSTED COMPUTERS: could not end ${j.id} on ${j.worker}: ${error}`)
    }
  }
  return out
}

/**
 * Before a save takes `removed` off the list: write the grant on the open copies there that have no record yet (only over no
 * record), so the daemon's check can end them even if this process stops right after the save. Not ok when one could not be
 * written: the caller then does not save.
 */
export async function recordBeforeUnmark(jobs: UntrustJobs, removed: readonly string[]): Promise<{ ok: true; recorded: string[] } | { ok: false; error: string }> {
  const recorded: string[] = []
  if (!removed.length) return { ok: true, recorded }
  const unrecorded = async () => (await jobs.list({ sweep: false })).filter(j => inScope(j) && j.trustedNet === undefined && removed.includes(j.worker))
  for (const j of await unrecorded()) {
    if (await (jobs.noteNetwork?.(j.id, true, { onlyIfUnset: true }) ?? Promise.resolve(false)).catch(() => false)) recorded.push(j.id)
  }
  // A write that said no only because the copy ended (or got its record) meanwhile is fine: what is still without one is not.
  const left = await unrecorded()
  if (left.length) return { ok: false, error: `could not record that ${left.map(j => `${j.id} on ${j.worker}`).join(', ')} may have the trusted network (needed so it is ended even after a restart)` }
  return { ok: true, recorded }
}

/**
 * The daemon's 15-second check: the job sweep, then this one on the jobs it just settled (one sweep, not two). A check still
 * running when the next is due is not started again (the timer does not pile them up).
 */
export function createUntrustSweeper(o: {
  home: string
  authDir: string
  jobs: UntrustJobs & { sweepAll(): Promise<void> }
  log: (line: string) => void
}): { tick(): Promise<UntrustSweep | null> } {
  let running = false
  return {
    async tick() {
      if (running) return null
      running = true
      try {
        await o.jobs.sweepAll().catch(e => o.log(`daemon: jobs: sweep failed: ${e instanceof Error ? e.message : String(e)}`))
        return await endUntrustedClones({ home: o.home, authDir: o.authDir, jobs: o.jobs, noSweep: true, log: o.log })
      } catch (e) {
        o.log(`daemon: trusted computers: check failed: ${e instanceof Error ? e.message : String(e)}`)
        return null
      } finally { running = false }
    },
  }
}
