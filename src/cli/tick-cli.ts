// `seeyourai tick|background`: the machine tick that runs the schedules, and turning it on.

import { join } from 'node:path'
import { isCompiledPath } from '../lib/core/harness-root.ts'
import { makeLogger } from '../lib/core/log.ts'
import { autosyncIfDue } from '../brain/sync.ts'
import { syncContext } from '../commands/sync-context.ts'
import { tickAll } from '../commands/tick.ts'
import { registerTick } from '../service/index.ts'
import { checkTickLiveness } from '../clock/app.ts'
import { stampTick } from '../lib/core/clock-stamp.ts'
import { ownerHere } from '../owner/index.ts'
import { BOTS_DIR, WATCHDOG_COMMAND, die, pathIsDir, resolveBot, SEEYOURAI_HOME, SELF_HARNESS, SELF_SCRIPT, SELF_SHELL } from './context.ts'
import type { Command } from './command.ts'

/** What `tick` does (its words and help: ./table/tick-cli.ts). */
export const tick: Command['run'] = cmdTick

async function cmdTick(): Promise<void> {
  // An update this tick starts must not wait for this tick's stamp. The tick's pid, not a flag: an agent started here
  // keeps the variable for its whole life, long after the tick ended.
  process.env.SEEYOURAI_IN_TICK = String(process.pid)
  if (!(await pathIsDir(BOTS_DIR))) return
  const log = makeLogger(join(SEEYOURAI_HOME, '.watchdog', 'tick.log'), false)
  // The background job is the fallback: while the daemon ticked in the last 90 s, only say it ran. That keeps
  // the two from firing the same minute twice and from running autosync, the plan meter and checks twice a minute.
  if (process.env.SEEYOURAI_TICK_SOURCE !== 'daemon') {
    const { daemonTickedWithin, stampTick } = await import('../lib/core/clock-stamp.ts')
    if (daemonTickedWithin(SEEYOURAI_HOME, 90_000)) { await stampTick(SEEYOURAI_HOME, 'job').catch(() => {}); return }
  }
  // Alert if cron went silent since the last tick, so an outage is reported once ticks resume.
  await checkTickLiveness(SEEYOURAI_HOME, SELF_HARNESS, { log })
  try {
    await tickAll(SEEYOURAI_HOME, SELF_HARNESS, log, ctx => autosyncIfDue(syncContext(ctx), log), {
      // The plan meter's history, for burn rate and cost as a share of the plan.
      planMeter: async () => {
        const { recordPlanMeter } = await import('../plan/app.ts')
        const { shortHostName } = await import('../lib/system/system-info.ts')
        return recordPlanMeter({ home: SEEYOURAI_HOME, computer: shortHostName })
      },
      // An update asked agents to restart onto the new code when idle (session/restart-after-update.ts).
      restart: async ctx => {
        const { restartService, freshly } = await import('../session/control.ts')
        await restartService(ctx, { fresh: freshly(ctx, resolveBot), watchdogCommand: WATCHDOG_COMMAND }, makeLogger(ctx.logFile, false))
      },
    })
  } catch (err) {
    // Make a failing tick loud on the operator's channel, deduped so a per-minute failure alerts once per window.
    const msg = err instanceof Error ? err.message : String(err)
    await ownerHere(SEEYOURAI_HOME, SELF_HARNESS).alert(`⚠️ seeyourai: cron tick FAILED — ${msg}`, {
      dedupKey: 'tick_fail',
      log,
    })
    throw err
  } finally {
    // Stamp even on failure: the gap check is about the runtime being alive.
    await stampTick(SEEYOURAI_HOME, process.env.SEEYOURAI_TICK_SOURCE === 'daemon' ? 'daemon' : 'job').catch(() => {})
  }
}

/** What `installCron` does (its words and help: ./table/tick-cli.ts). */
export const installCron: Command['run'] = cmdInstallCron

async function cmdInstallCron(args: string[]): Promise<void> {
  if (args[0] && args[0] !== 'on' && args[0] !== 'status') die('usage: seeyourai background on | status')
  if (args[0] === 'status') {
    const { tickedBy, lastTickAt, TICK_STALE_MS } = await import('../lib/core/clock-stamp.ts')
    const by = tickedBy(SEEYOURAI_HOME)
    const legacy = by === null && lastTickAt(SEEYOURAI_HOME) !== null && Date.now() - lastTickAt(SEEYOURAI_HOME)! < TICK_STALE_MS
    const says = legacy ? 'ticking (which one is not recorded yet)'
      : by === 'both' ? 'ticking now: the dashboard daemon, with the background job as the fallback'
      : by === 'daemon' ? 'ticking now: the dashboard daemon only; the background job is not running (seeyourai background on)'
      : by === 'job' ? 'ticking now: the background job (the dashboard daemon is not running or not ticking)'
      : lastTickAt(SEEYOURAI_HOME) === null ? 'not ticking: it has never run, so schedules do not fire (seeyourai background on)' : 'not ticking: schedules are paused (seeyourai background on)'
    process.stdout.write(`Schedules need the dashboard daemon or the background job. ${says}\n`)
    return
  }
  // Use the stable launcher so the tick survives a dev-to-compiled swap.
  const tickBin = isCompiledPath(SELF_SCRIPT) ? SELF_SHELL : join(SELF_HARNESS, 'bin', 'seeyourai')
  // Not ticking although it is installed: load it again, its file being current is not enough.
  const { tickedBy } = await import('../lib/core/clock-stamp.ts')
  const by = tickedBy(SEEYOURAI_HOME)
  process.stdout.write((await registerTick(tickBin, { reload: by !== 'job' && by !== 'both' }).catch(e => die(e instanceof Error ? e.message : String(e)))) + '\n')
}
