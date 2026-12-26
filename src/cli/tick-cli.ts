// `seeyourai tick|background`: the machine tick that runs the schedules, and turning it on.

import { join } from 'node:path'
import { isCompiledPath } from '../lib/core/harness-root.ts'
import { makeLogger } from '../lib/core/log.ts'
import { autosyncIfDue } from '../brain/sync.ts'
import { syncContext } from '../commands/sync-context.ts'
import { tickAll } from '../commands/tick.ts'
import { checkTickLiveness } from '../clock/app.ts'
import { stampTick } from '../lib/core/clock-stamp.ts'
import { ownerHere } from '../owner/index.ts'
import { BOTS_DIR, WATCHDOG_COMMAND, die, pathIsDir, resolveBot, DAEMON_PORT, SEEYOURAI_HOME, SELF_HARNESS, SELF_RUN, SELF_SCRIPT, SELF_SHELL } from './context.ts'
import type { Command } from './command.ts'

/** What `tick` does (its words and help: ./table/tick-cli.ts). */
export const tick: Command['run'] = cmdTick

async function cmdTick(): Promise<void> {
  // An update this tick starts must not wait for this tick's stamp. The tick's pid, not a flag: an agent started here
  // keeps the variable for its whole life, long after the tick ended.
  process.env.SEEYOURAI_IN_TICK = String(process.pid)
  const source = process.env.SEEYOURAI_TICK_SOURCE === 'daemon' ? 'daemon' : 'job'
  // A computer with no agents yet has nothing to run, but it did tick: without the stamp Home warns that schedules never started.
  if (!(await pathIsDir(BOTS_DIR))) { await stampTick(SEEYOURAI_HOME, source).catch(() => {}); return }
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
        const { recordPlanMeter, sendUsageNotices } = await import('../plan/app.ts')
        const { shortHostName } = await import('../lib/system/system-info.ts')
        await recordPlanMeter({ home: SEEYOURAI_HOME, computer: shortHostName })
        // Mails the agents of an account that is filling up, from the readings saved by now.
        await sendUsageNotices({ home: SEEYOURAI_HOME, log: line => void log(line) })
      },
      // The idle check starts no work on a plan that is nearly used up, as the work queue does not.
      planUsed: async () => {
        const { chosenWeekUsed } = await import('../ai-setup/index.ts')
        const { findHarnessBin } = await import('../harness/index.ts')
        return chosenWeekUsed({ home: SEEYOURAI_HOME, env: process.env, claude: () => findHarnessBin('claude', process.env.PATH), now: Date.now })
      },
      // An update asked agents to restart onto the new code when idle (session/restart-after-update.ts).
      restart: async (ctx, trouble) => {
        const { restartService, freshly } = await import('../session/control.ts')
        await restartService(ctx, { fresh: freshly(ctx, resolveBot), watchdogCommand: WATCHDOG_COMMAND, ...(trouble ? { trouble } : {}) }, makeLogger(ctx.logFile, false))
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
    // The one message after a restart of the computer, when nothing sent it (session/boot-online.ts).
    const { bootOnlineOverdue } = await import('../session/app.ts')
    await bootOnlineOverdue(SEEYOURAI_HOME, SELF_HARNESS).catch(e => log(`could not send that the computer restarted: ${e instanceof Error ? e.message : String(e)}`))
    // Stamp even on failure: the gap check is about the runtime being alive.
    await stampTick(SEEYOURAI_HOME, source).catch(() => {})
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
      : by === 'both' ? 'ticking now: the dashboard daemon, with an older background job also ticking (it is removed once the dashboard runs as a service)'
      : by === 'daemon' ? 'ticking now: the dashboard daemon'
      : by === 'job' ? 'ticking now: an older background job (the dashboard daemon is not ticking; seeyourai background on)'
      : lastTickAt(SEEYOURAI_HOME) === null ? 'not ticking: it has never run, so schedules do not fire (seeyourai background on)' : 'not ticking: schedules are paused (seeyourai background on)'
    process.stdout.write(`Schedules run from the dashboard daemon. ${says}\n`)
    return
  }
  // The dashboard daemon fires schedules, and its service keeps it alive and starts it at login (retire-tick-job.ts).
  const { backgroundDeps, backgroundOn, daemonAction, daemonHow, daemonServiceAction, daemonServiceInstalled, installDaemonService, retireTickJob } = await import('../service/app.ts')
  const { daemonUnit, registerTick, userServicesUp } = await import('../service/index.ts')
  const service = { seeyouraiHome: SEEYOURAI_HOME, harnessDir: SELF_HARNESS, port: DAEMON_PORT }
  const r = await backgroundOn({
    installed: () => daemonServiceInstalled(service),
    blocked: async () => daemonUnit().whose !== 'ours' ? "another account's or home's dashboard service is in the way." : (await userServicesUp()) ? null : 'the system cannot run user services in this session.',
    withoutServices: async () => {
      if (process.platform !== 'linux' || (await userServicesUp())) return null
      return registerTick(isCompiledPath(SELF_SCRIPT) ? SELF_SHELL : join(SELF_HARNESS, 'bin', 'seeyourai'))
    },
    install: () => installDaemonService(service),
    start: () => daemonAction('start', {
      how: () => daemonHow(),
      service: action => daemonServiceAction(action, { bootstrapIfUnloaded: action === 'start' }),
      background: backgroundDeps(DAEMON_PORT, SEEYOURAI_HOME),
      home: SEEYOURAI_HOME, selfRun: SELF_RUN, port: DAEMON_PORT,
    }),
    retire: () => retireTickJob({ ...service, crontabOk: true }),
  })
  if (!r.ok) die(r.lines.join('\n'))
  process.stdout.write(r.lines.join('\n') + '\n')
}
