// The minute tick: tickOne for one bot, tickAll for every declared bot. Keeping all
// firing logic here means the crontab itself stays static — never rewritten when schedules
// change. On macOS that avoids re-triggering the "administer your computer"
// TCC prompt a crontab write would cause (the tick reaches tmux, which is
// ad-hoc signed). The clock itself is clock/;
// here it gets the agents, their chores (agent-chores.ts) and their schedules (schedules/fire.ts).

import { stat } from 'node:fs/promises'
import { isDisabled, resolveBotContext, type BotContext } from '../agents/index.ts'
import { botsDirOf, declaredFiles } from '../lib/core/declared.ts'
import type { Logger } from '../lib/core/log.ts'
import { alertsSent, fireSchedules, runInFlight, type DreamDeps, type FireDeps } from '../schedules/app.ts'
import { idleClear, idleSleep } from '../session/app.ts'
import { noteActive } from '../session/index.ts'
import { reviewIfDue } from '../exposure/app.ts'
import { topLevel } from '../lib/core/git.ts'
import { clockAt, runChores, type Turn } from '../clock/index.ts'
import { agentChores, type AgentTurn, type TickHooks } from './agent-chores.ts'

export interface TickDeps extends FireDeps, DreamDeps, Partial<Omit<Turn, 'now'>> {
  autosync: () => Promise<void>
}

/** One tick for one agent: its save, its chores, its schedules, then idle cleanup. */
export async function tickOne(ctx: BotContext, deps: TickDeps, now = new Date(), hooks?: TickHooks): Promise<void> {
  const { autosync, log } = deps

  try {
    await autosync()
  } catch {
    await log('autosync failed')
  }

  // Disabled (agents/disabled.ts): no schedule fires and nothing wakes it. Its folder is still saved above, so what it
  // wrote last (and the owner's edits to its board) are not lost when it is paused or moved.
  if (isDisabled(ctx.raw)) return

  const turn: AgentTurn = { now, minutes: deps.minutes ?? [now], gapFrom: deps.gapFrom ?? null, gap: deps.gap, awake: false, dreamed: false, nudged: false, resent: false }
  await runChores(agentChores(deps, hooks), ctx, turn, log)

  const fired = await fireSchedules(ctx, turn, deps, hooks)
  if (fired === null) {
    // No schedules: nothing fires, but an idle agent still sleeps.
    try {
      if (turn.awake) await idleSleep(ctx, log, { busyNow: runInFlight(ctx) || turn.dreamed || turn.nudged || turn.resent })
    } catch {
      await log('sleep check failed')
    }
    return
  }

  // Opt-in idle cleanup (IDLE_CLEAR_MINUTES in the bot's .env). Runs AFTER
  // dispatch on purpose: a schedule firing this minute counts as activity, so
  // the clear is deferred rather than racing the prompt we just injected.
  // Then sleep (SLEEP_AFTER_MINUTES, off by default): a stopped session is cleared too, so an agent
  // put to sleep this minute is not also sent /clear.
  try {
    if (!turn.awake) return
    const inFlight = runInFlight(ctx)
    const slept = await idleSleep(ctx, log, { busyNow: inFlight || turn.dreamed || turn.nudged || turn.resent || fired })
    if (slept.sleep) return
    if (inFlight) await noteActive(ctx)
    else if (!turn.resent) await idleClear(ctx, log)
  } catch {
    await log('idle-clear failed')
  }
}

/** Lets a test set what the saving is grouped by and what time it is. */
export interface TickAllHooks extends TickHooks {
  /** The repo an agent's folder is in; agents with the same one are saved one after another. */
  syncKey?: (ctx: BotContext) => Promise<string>
}

// Machine-level tick (one crontab line, or the LaunchAgent, runs this every minute): walk every
// declared bot and run its own per-bot tick.
//
// Two parts. First the schedules of every agent, one agent after another, under the tick lock: launchd
// does not start a tick while one runs, but cron does, and a second tick must not fire them again. The
// minutes a tick could not reach (the last one ran long) are fired by the next one (clock/minutes.ts).
// Then the saves (autosync: commit and push), which can be slow: a few repos at once, never one repo by
// two ticks at once, and none started after its budget. So a slow push holds no agent's schedules.
//
// autosyncFn is threaded through so tests can pass their own.
export async function tickAll(
  seeyouraiHome: string,
  selfHarnessDir: string,
  log: Logger,
  autosyncFn: (ctx: BotContext) => Promise<void> = async () => {},
  hooks?: TickAllHooks,
): Promise<void> {
  const files = await declaredFiles(botsDirOf(seeyouraiHome), { sort: false })
  if (files === null) return

  // One minute for all bots, taken before the first: with a clock read per bot, one
  // slow bot would make a later one miss this minute's schedules and, as the next tick
  // reads the same minute, fire the next one's twice.
  const clock = hooks?.now ?? (() => Date.now())
  const now = new Date(clock())
  const failed: string[] = []
  const agents: BotContext[] = []
  for (const { name, envPath: botEnvPath } of files) {
    try {
      const ctx = await resolveBotContext({ selfHarnessDir, botEnvPath, botNameOverride: name })
      let isDir = false
      try {
        isDir = (await stat(ctx.botDir)).isDirectory()
      } catch {
        isDir = false
      }
      if (!isDir) continue // not cloned yet — skip, matching bash's `[ -d "$BOT_DIR" ] || exit 0`
      agents.push(ctx)
    } catch (err) {
      // One bad bot must not stop the others' schedules; the caller still hears of it.
      const msg = `${name}: ${err instanceof Error ? err.message : String(err)}`
      failed.push(msg)
      await log(`tick failed for ${msg}`)
    }
  }

  const roster = files.map(f => f.name)
  const { fired, failed: late } = await clockAt(seeyouraiHome, { log, now: clock }).tick({
    now,
    agents,
    // The save is done after every agent's schedules, by the clock.
    each: (ctx, turn) => tickOne(ctx, { autosync: async () => {}, log, roster, ...turn }, now, hooks),
    save: autosyncFn,
    repoOf: hooks?.syncKey ?? (async ctx => (await topLevel(ctx.botDir).catch(() => null)) ?? ctx.botDir),
    bootTime: hooks?.bootTime,
  })
  failed.push(...late)
  await alertsSent() // the bots did not wait for these
  try {
    if (fired) await hooks?.planMeter?.()
  } catch {
    await log('plan meter sample failed')
  }
  // The Steward's exposure review: once a week, and when the biggest exposures change (never throws).
  if (fired) await reviewIfDue(seeyouraiHome, clock()).catch(() => null)
  if (failed.length) throw new Error(failed.join('; '))
}
