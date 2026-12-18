// `seeyourai update` and the dashboard's Update button, in a checkout: move this harness checkout to
// what its remote has, check the new code, restart the dashboard on it, and put the old
// code back if any of that fails. Bots are never restarted: each picks the new code up on
// its own next restart.
//
//   update-plan.ts   planUpdate: what would change, or why nothing may. Changes nothing (a fetch aside).
//   update-apply.ts  applyUpdate: check the new code in a temporary checkout; only then move this one,
//                    install, restart, health check; roll back on failure.
//   update-lock.ts   one run at a time, shared with the dashboard's Update button.
//   update-state.ts  the run record the dashboard's page reads.
//   update-run.ts    what every run does around its steps: output, record, lock, signals.
//   update.ts        the command: runUpdate puts those together.
//
// A binary install (install.sh --binary) has no checkout: update-binary.ts replaces the file
// with another release's instead, in the same frame.
//
// The live checkout is shared: cron ticks from it every minute, a bot relaunch starts on it,
// and the bots' channel servers start from its files. So the new code is installed and
// checked in a throwaway `git worktree` first, and this checkout moves only once it passed.
// The window where it holds new code the dashboard does not yet run is the fast-forward,
// `bun install --frozen-lockfile` when the dependencies changed, and the restart.
//
// A rollback is `git reset --keep` / `git checkout`, never --hard: an edit made to a tracked
// file while the update ran is kept, or the rollback stops and says so.
//
// The vendored (submodule) case is not a fast-forward: the bot repo pins the harness, so
// updateVendored checks the ref out and prints how to commit the bump.

import { real } from '../lib/system/service-file.ts'
import { agentsAfterUpdate, applyUpdate, restoreHint, type ApplyDeps } from './update-apply.ts'
import { updateHolder } from './update-lock.ts'
import { checkCheckout, defaultExec, describePlan, gitIn, planUpdate, short } from './update-plan.ts'
import { fetchOfficialCommit } from './worker-maintenance.ts'
import { readUpdateState, type UpdateState } from './update-state.ts'
import type { ScheduleCheck } from './update-schedules.ts'
import { EXIT, withRunFrame, type FrameDeps, type FrameOpts } from './update-run.ts'

export { EXIT, lockedOut } from './update-run.ts'

export interface RunOpts extends FrameOpts {
  dir: string
  ref?: string
  /** Go back to an older ref. */
  force?: boolean
  /** The commit the operator was shown: refuse if the update would now install another. */
  expect?: string
  officialTag?: string
}

export interface RunDeps extends ApplyDeps, FrameDeps {
  /** Read before the update starts: were schedules ticking, and may this run wait for a tick afterwards? Absent: no wait. */
  schedules?: () => ScheduleCheck
  /** Running bots on this checkout. */
  runningBots: () => Promise<string[]>
  /** After an update (or when already current): offer the release app of the checkout's release; the line is printed. It cannot fail the update. */
  app?: () => Promise<string>
  /** After an update: ask the running agents to prepare for a restart onto the new code; the lines are printed. */
  afterUpdate?: (bots: string[], version: string) => Promise<string[]>
  /** The checkout-and-print-instructions update of a harness vendored in a bot repo (updateVendored). */
  vendored: (dir: string, ref: string | undefined, superproject: string) => Promise<string[]>
}

/** `seeyourai update` of a checkout. Returns the exit code. */
export async function runUpdate(o: RunOpts, d: RunDeps): Promise<number> {
  if (o.check) {
    try {
      d.out(await checkCheckout(o.dir, o.ref, d.exec))
      return EXIT.ok
    } catch (e) {
      d.out(`Could not check for updates: ${e instanceof Error ? e.message : String(e)}`)
      return EXIT.error
    }
  }
  return withRunFrame(o, d, async ({ say, record, refuse, hold, running, onStop }) => {
    const last = readUpdateState(o.home)
    if (last && last.id !== o.runId && last.state === 'running' && last.restore && last.dir && real(last.dir) === real(o.dir) && !updateHolder(o.home, o.dir)) {
      say(`The last update (started ${last.startedAt}) was ended part way, perhaps after it had moved this checkout to ${last.newSha ? short(last.newSha) : 'the new commit'} and before the dashboard was checked on it. If the dashboard misbehaves, put the old code back with: ${last.restore} && seeyourai daemon restart`)
    }
    say(`checking ${o.dir} for updates…`)
    // A pinned target uses the checked update path even inside a bot's submodule.
    const officialCommit = o.officialTag ? o.expect : undefined
    if (o.officialTag) {
      if (!officialCommit || !d.authorize) return refuse('missing the managed release pin or authorization')
      try {
        await d.authorize()
        await fetchOfficialCommit(o.dir, o.officialTag, officialCommit)
      } catch (e) {
        return refuse(e instanceof Error ? e.message : String(e))
      }
    }
    const planned = await planUpdate(o.dir, {
      ref: o.ref, exec: d.exec, force: officialCommit ? false : o.force, includeSubmodules: Boolean(o.expect),
      officialCommit,
    })
    if (planned.kind === 'vendored') {
      try {
        for (const l of await d.vendored(o.dir, o.ref, planned.superproject)) say(l)
        await record({ outcome: 'updated', reason: 'vendored: pin the submodule bump in the agent repo' })
        return EXIT.ok
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e)
        say(reason)
        await record({ outcome: 'failed', reason })
        return EXIT.error
      }
    }
    if (planned.kind === 'blocked') {
      say(`Not updating: ${planned.reason}`)
      await record({ outcome: 'blocked', reason: planned.reason, oldSha: planned.sha })
      return EXIT.error
    }
    const p = planned.plan
    const appLine = async () => { if (!d.app) return; try { say(await d.app()) } catch (e) { say(`app: the Android app was not fetched (${e instanceof Error ? e.message : String(e)}).`) } }
    for (const l of describePlan(p)) say(l)
    if (o.expect && ((!officialCommit && p.upToDate) || !p.newSha.startsWith(o.expect))) {
      return refuse(`the update offered was ${short(o.expect)}, but it would now ${p.upToDate ? 'change nothing' : `install ${short(p.newSha)}`}. Look again before updating.`, { oldSha: p.oldSha, target: p.target })
    }
    if (p.upToDate) {
      if (officialCommit) {
        try { await d.authorize?.() } catch { return refuse('worker update authorization failed') }
      }
      await appLine()
      await record({ outcome: 'up-to-date', oldSha: p.oldSha, newSha: p.newSha, target: p.target })
      return EXIT.ok
    }
    const held = await hold({ oldSha: p.oldSha, target: p.target })
    if (held !== null) return held
    // Another run may have moved this checkout before we acquired the lock.
    const now = (await gitIn(o.dir, d.exec ?? defaultExec).read('rev-parse', 'HEAD')).stdout
    if (now !== p.oldSha) return refuse(`${o.dir} moved to ${short(now)} since it was checked. Run it again.`, { oldSha: now, target: p.target })
    await running({ oldSha: p.oldSha, newSha: p.newSha, target: p.target, restore: restoreHint(p) })
    // Stopped from here on (Ctrl-C, launchctl bootout, systemctl stop): what has moved is put back
    // first, by the same rollback a failed check gets. Killed outright (SIGKILL), the record
    // keeps `restore` and the next run and the dashboard say it.
    const ac = new AbortController()
    onStop(sig => {
      if (!ac.signal.aborted) {
        say(`${sig}: stopping. Anything already changed is put back first; this ends by itself when that is done.`)
        ac.abort(sig)
      } else {
        say(`${sig}: still putting the old code back. It ends by itself when that is done.`)
      }
    })
    const ticks = d.schedules?.()
    const r = await applyUpdate(p, { ...d, log: say, signal: ac.signal })
    const tail: string[] = []
    let schedules: UpdateState['schedules']
    if (r.outcome === 'updated') {
      const t = ticks && r.healthyAt ? await ticks.confirm(r.healthyAt, true, say).catch(() => null) : null
      if (t) { schedules = t.warn ? 'not-running' : 'running'; if (t.warn) r.todo = [r.todo, t.line].filter(Boolean).join(' ') }
      tail.push(`Updated: ${short(r.oldSha)} → ${short(r.newSha)}.`)
      if (t && !t.warn) tail.push(t.line)
      if (r.todo) tail.push(r.todo)
      tail.push(...await agentsAfterUpdate(d, short(r.newSha)))
    } else if (r.outcome === 'rolled-back') {
      tail.push(`UPDATE ROLLED BACK — the checkout is back at ${short(r.oldSha)}. Why: ${r.reason}`)
    } else if (r.outcome === 'rollback-unhealthy') {
      tail.push(`UPDATE FAILED AND THE ROLLBACK DID NOT FULLY RECOVER. ${r.restored ? `The checkout WAS restored to ${short(r.oldSha)}.` : `The checkout was NOT restored to ${short(r.oldSha)}.`} Why it was rolled back: ${r.reason}`)
      if (r.todo) tail.push(r.todo)
    } else {
      tail.push(`Not updated — still on ${short(r.oldSha)}: ${r.reason}`)
    }
    for (const l of tail) say(l)
    if (r.outcome === 'updated') await appLine()
    await record({ outcome: r.outcome, oldSha: r.oldSha, newSha: r.newSha, target: p.target, reason: r.reason, restored: r.restored, todo: r.todo, ...(schedules ? { schedules } : {}) })
    return r.outcome === 'updated' ? EXIT.ok : r.outcome === 'rolled-back' ? EXIT.rolledBack : r.outcome === 'rollback-unhealthy' ? EXIT.rollbackUnhealthy : EXIT.error
  })
}
