// The minute tick: tickOne for one bot, tickAll for every declared bot. Keeping all
// firing logic here means the crontab itself stays static — never rewritten when schedules
// change. On macOS that avoids re-triggering the "administer your computer"
// TCC prompt a crontab write would cause (the tick reaches tmux, which is
// ad-hoc signed). Put custom filters (quiet hours, only when awake, etc.) in
// this module, not in crontab.

import { readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { isDisabled } from '../lib/bot/disabled.ts'
import { resolveBotContext, type BotContext } from '../lib/bot/config.ts'
import { recordFired } from '../lib/bot/schedule-glance.ts'
import { botsDirOf, declaredFiles } from '../lib/bot/bot-roster.ts'
import type { Logger } from '../lib/core/log.ts'
import { cronMatches } from '../lib/bot/cron.ts'
import { markCronRun, markOneTime, markWindowEnded, markWindowStart } from '../lib/bot/schedule-edit.ts'
import { isPaused, parseAtFrontmatter, parseCountFrontmatter, parseCronFrontmatter, parseEndsFrontmatter, parseMissedFrontmatter, parseRanFrontmatter, parseRepeatFrontmatter, parseRunsFrontmatter, parseStartsFrontmatter, parseUntilFrontmatter, parseWhen, parseWindowEndedFrontmatter, parseWindowStartFrontmatter, tickStamp, whenTimeoutSec } from '../lib/bot/schedule-file.ts'
import { parseRepeat, repeatMatches, repeatProblem, windowCloseDue, windowEndPrompt } from '../lib/bot/schedule-repeat.ts'
import { localDateKey, onceWords, parseAtDate, parseCountValue, parseLocalDate, parseRunsValue } from '../lib/bot/schedule-when.ts'
import { opsAlert } from './ops-alert.ts'
import { reconcileCheck } from './reconcile-check.ts'
import { runSchedule, runWaitingSchedules, waitingCount, type PreparedRun } from './run-schedule.ts'
import { newCheckId, recordWaitingCheck, upsertCheck, type WhenJob } from '../lib/bot/schedule-check.ts'
import { isCheckApproved } from '../lib/bot/schedule-check-approval.ts'
import { launchWhenCheck } from './schedule-check.ts'
import { advanceRuns, alertsSent, runInFlight } from './schedule-channel.ts'
import { mailOwnershipCheck } from './mail-ownership-check.ts'
import { idleClear, noteActive } from './idle-clear.ts'
import { authHealthCheck } from './auth-health-check.ts'
import { typedMailNotice } from './typed-mail-notice.ts'
import { idleSleep, newsSince, unstickSleeping } from './idle-sleep.ts'
import { requestWake, sleepStateOf } from '../lib/bot/sleep-state.ts'
import { existsSync } from 'node:fs'
import { restartPendingStep } from '../lib/bot/restart-after-update.ts'
import { capturePane } from '../lib/system/tmux.ts'
import { DREAMING_NAME, DREAMING_PROMPT } from '../lib/bot/built-in-dreaming.ts'
import { dreamingCheck, dreamingPlan, noteDreamingPass, noteDreamingSince } from './built-in-dreaming.ts'
import { buildSchedulePrompt } from './run-schedule.ts'

/** How late a one-time schedule may still fire (e.g. after sleep) before being marked missed. */
export const ONE_TIME_GRACE_MS = 12 * 60 * 60_000

/** Lets a test run the `when:` check itself. The real tick starts a detached worker and does not wait. */
export interface TickHooks {
  now?: () => number
  startCheck?: (job: WhenJob) => void | Promise<unknown>
  /** Restarts this agent onto the new code (SYA-608). Absent = pending restarts wait. */
  restart?: (ctx: BotContext) => Promise<void>
  /** The agent's pane text; the real tmux one when absent. Only read when a restart is pending. */
  pane?: (ctx: BotContext) => Promise<string | null>
  /** Once per machine tick: records the plan meter sample (SYA-708). Absent = none, so tests touch no network. */
  planMeter?: () => Promise<unknown>
}

export async function tickOne(
  ctx: BotContext,
  deps: {
    autosync: () => Promise<void>
    log: Logger
    alert?: (message: string) => Promise<boolean>
    /** `prepared` is a prompt already written, such as the window's wrap-up. A 3-argument run still fits. */
    run?: (ctx: BotContext, name: string, log: Logger, prepared?: PreparedRun) => Promise<boolean>
    graceMs?: number
    /** Every declared agent, to give each its own minute of the nightly window. Absent = this one alone. */
    roster?: readonly string[]
  },
  now = new Date(),
  hooks?: TickHooks,
): Promise<void> {
  const { autosync, log } = deps

  try {
    await autosync()
  } catch {
    await log('autosync failed')
  }

  // Disabled (lib/bot/disabled.ts): no schedule fires and nothing wakes it. Its folder is still saved above, so what it
  // wrote last (and the owner's edits to its board) are not lost when it is paused or moved.
  if (isDisabled(ctx.raw)) return

  // Sleeping agents (idle-sleep.ts): a stop the watchdog never made is undone, and while the agent
  // is not awake nothing below types into its pane: what waits for it asks it to wake instead.
  try {
    await unstickSleeping(ctx, log, now.getTime())
  } catch {
    await log('sleep check failed')
  }
  const awake = sleepStateOf(ctx.botDir) === 'awake'

  // If autosync (or a restart) flagged a conflict it couldn't auto-merge,
  // route it to the intelligent session to resolve semantically.
  try {
    if (awake) await reconcileCheck(ctx, log)
    else if (existsSync(join(ctx.stateDir, 'RECONCILE_NEEDED'))) requestWake(ctx.botDir, 'a git conflict needs reconciling')
  } catch {
    await log('reconcile-check failed')
  }

  // Watch the mailbox-ownership invariant: presence.json must name a live
  // descendant of this bot's own session. A reader that is alive and draining
  // but belongs to a DEAD session claims mail and delivers it nowhere, which is
  // invisible to every other check — see mail-ownership-check.ts.
  try {
    if (awake) await mailOwnershipCheck(ctx, log) // asleep: no mail server, by design
  } catch {
    await log('mail-ownership-check failed')
  }

  // Is Claude actually answering? A logged-out (or rate-limited) Claude keeps
  // the process alive and the pane responsive while every turn — DMs and ticks
  // alike — comes back as an error record, and every alert path that runs
  // through Claude goes silent with it.
  // Reads the transcript and delivers notices directly from the harness.
  try {
    await authHealthCheck(ctx, log, { now })
  } catch {
    await log('auth-health-check failed')
  }

  try {
    if (awake) await runWaitingSchedules(ctx, log)
    else if (waitingCount(ctx) > 0) requestWake(ctx.botDir, 'a schedule is due')
  } catch {
    await log('waiting schedules failed')
  }

  // A bot on typed delivery gets no mail pushed: tell it, in a line of our own, that some waits.
  try {
    if (awake) await typedMailNotice(ctx, log) // asleep: the watchdog wakes it for the mail
  } catch (e) {
    await log(`mail notice failed: ${e instanceof Error ? e.message : String(e)}`)
  }

  // Runs that are followed: one step on (does nothing for a bot that has none).
  try {
    await advanceRuns(ctx, log)
  } catch (e) {
    await log(`schedule runs failed: ${e instanceof Error ? e.message : String(e)}`)
  }

  // The built-in nightly dreaming run: no file, so it is decided here from the agent's folder and settings.
  let dreamed = false
  try {
    dreamed = await fireDreaming(ctx, deps, now)
  } catch (e) {
    await log(`built-in dreaming failed: ${e instanceof Error ? e.message : String(e)}`)
  }

  // An update asked this agent to restart onto the new code: do it when it is idle (SYA-608).
  try {
    if (awake && hooks?.restart) {
      const restart = hooks.restart
      await restartPendingStep({
        stateDir: ctx.stateDir,
        now: hooks.now ?? (() => now.getTime()),
        pane: () => (hooks.pane ? hooks.pane(ctx) : capturePane(ctx.tmuxSession)),
        inUseSince: since => newsSince(ctx, since) !== null,
        restart: () => restart(ctx),
        log,
      })
    }
  } catch {
    await log('restart-after-update failed')
  }

  let files: string[]
  try {
    files = (await readdir(ctx.schedulesDir)).filter(f => f.endsWith('.md'))
  } catch {
    // No schedules: nothing fires, but an idle agent still sleeps.
    try {
      if (awake) await idleSleep(ctx, log, { busyNow: runInFlight(ctx) || dreamed })
    } catch {
      await log('sleep check failed')
    }
    return
  }

  const graceMs = deps.graceMs ?? ONE_TIME_GRACE_MS
  const runFn = deps.run ?? ((c, n, l, prepared) => runSchedule(c, n, l, undefined, prepared?.prompt ? prepared : undefined))
  const alertFn = deps.alert ?? (msg => opsAlert(ctx.seeyouraiHome, ctx.harnessDir, msg, { dedupKey: `schedules_${ctx.botName}`, cooldownMs: 0, log }))

  const due: { name: string; oneTime: boolean; countTarget?: number; windowed?: boolean }[] = []
  const gated: { name: string; command: string; timeoutSec: number; oneTime: boolean; countTarget?: number }[] = []
  const closes: { name: string; end: Date }[] = []
  const today = localDateKey(now)
  const dueMinute = new Date(now)
  dueMinute.setSeconds(0, 0)
  for (const f of files) {
    const text = await Bun.file(join(ctx.schedulesDir, f)).text()
    if (isPaused(text)) continue
    const cron = parseCronFrontmatter(text)
    const atRaw = parseAtFrontmatter(text)
    const repeatRaw = parseRepeatFrontmatter(text)
    const name = basename(f, '.md')
    const kinds = [cron, atRaw, repeatRaw].filter(Boolean)
    if (kinds.length > 1) {
      await log(cron && atRaw && !repeatRaw
        ? `schedule ${name} skipped: has both cron and at`
        : `schedule ${name} skipped: has more than one of cron, at, and repeat`)
      continue
    }
    const when = parseWhen(text)
    const starts = parseStartsFrontmatter(text)?.trim() || null
    const ends = parseEndsFrontmatter(text)?.trim() || null
    const countRaw = parseCountFrontmatter(text)
    const untilRaw = parseUntilFrontmatter(text)?.trim() || null
    const ran = parseRanFrontmatter(text)
    const missed = parseMissedFrontmatter(text)
    let count: number | null = null
    let runs = 0
    let boundsOk = true
    if (cron || repeatRaw) {
      if (starts && !parseLocalDate(starts)) {
        await log(`schedule ${name} skipped: invalid starts (${starts})`)
        boundsOk = false
      } else if (ends && !parseLocalDate(ends)) {
        await log(`schedule ${name} skipped: invalid ends (${ends})`)
        boundsOk = false
      } else if (countRaw !== null) {
        count = parseCountValue(countRaw)
        if (count === null) {
          await log(`schedule ${name} skipped: invalid count (${countRaw})`)
          boundsOk = false
        }
      }
      runs = parseRunsValue(parseRunsFrontmatter(text)) ?? 0
    }
    if (repeatRaw && boundsOk) {
      const bad = repeatProblem(repeatRaw, { starts })
      if (bad) {
        await log(`schedule ${name} skipped: ${bad}`)
        boundsOk = false
      }
    }

    const withinBounds = boundsOk && !(starts && today < starts) && !(ends && today > ends) && !(count !== null && runs >= count)
    if (boundsOk && withinBounds && repeatRaw) {
      const rule = parseRepeat(repeatRaw)
      if (rule && repeatMatches(rule, now, starts)) {
        await log(`firing: ${name} (${repeatRaw}) for ${ctx.botName}`)
        const item = { name, oneTime: false, countTarget: count !== null ? runs + 1 : undefined, windowed: !!untilRaw }
        if (when) gated.push({ ...item, command: when, timeoutSec: whenTimeoutSec(text) })
        else due.push(item)
      }
    } else if (boundsOk && withinBounds && cron) {
      if (cronMatches(cron, now)) {
        await log(`firing: ${name} (${cron}) for ${ctx.botName}`)
        const item = { name, oneTime: false, countTarget: count !== null ? runs + 1 : undefined, windowed: !!untilRaw }
        if (when) gated.push({ ...item, command: when, timeoutSec: whenTimeoutSec(text) })
        else due.push(item)
      }
    } else if (atRaw && !ran && !missed) {
      const atDate = parseAtDate(atRaw)
      if (!atDate) {
        await log(`schedule ${name} skipped: invalid at (${atRaw})`)
      } else {
        const lateMs = now.getTime() - atDate.getTime()
        if (lateMs >= 0 && lateMs <= graceMs) {
          await log(`firing: ${name} (once at ${atRaw}) for ${ctx.botName}`)
          if (when) gated.push({ name, command: when, timeoutSec: whenTimeoutSec(text), oneTime: true })
          else due.push({ name, oneTime: true })
        } else if (lateMs > graceMs) {
          await markOneTime(ctx.botDir, name, 'missed', now.toISOString())
          const msg = `⚠️ ${ctx.botName}: schedule "${name}" missed (was due ${onceWords(atDate)})`
          await log(`schedule ${name} MISSED: was due ${atRaw}`)
          await alertFn(msg)
        }
      }
    }

    // Decided from the file as it was read, before ran / runs / window_ended are stamped,
    // so a start and its close can both be queued on the same tick.
    if (boundsOk && untilRaw && (cron || atRaw || repeatRaw)) {
      const close = windowCloseDue({
        now,
        until: untilRaw,
        cron,
        at: atRaw,
        repeat: repeatRaw,
        starts,
        ends,
        ran,
        missed,
        lastStart: parseWindowStartFrontmatter(text),
        gated: !!when,
        windowEnded: parseWindowEndedFrontmatter(text),
        graceMs,
      })
      if (close) {
        await log(`firing window end: ${name}`)
        closes.push({ name, end: close.end })
      }
    }
  }

  // A one-time schedule is stamped `ran` BEFORE it is handed over: it must happen at most once, so a run
  // that fails is reported, never retried on the next tick (that would fire it every minute for 12 hours).
  // Likewise, a repeating schedule with `count:` increments `runs:` before handover. A `when:` check is
  // not a handover: `count:` is stamped only when the check finds work (the worker does that), and a
  // one-time check is stamped when the approved check is launched, so it is not checked every minute.
  for (const d of due) {
    if (d.oneTime) await markOneTime(ctx.botDir, d.name, 'ran', now.toISOString())
    else if (d.countTarget !== undefined) await markCronRun(ctx.botDir, d.name, d.countTarget)
    // The start is delivered (or tried) now: only a window that began is closed. A `when:` check stamps it itself, if it passes.
    if (d.windowed) await markWindowStart(ctx.botDir, d.name, dueMinute.toISOString())
  }
  // Before the send, like `ran`: a wrap-up is said once even when the send fails.
  for (const c of closes) await markWindowEnded(ctx.botDir, c.name, c.end.toISOString())

  // One schedule does not wait on another, but the tick waits for the ones with no check.
  const ran = await Promise.allSettled(due.map(d => runFn(ctx, d.name, log)))
  for (const [i, r] of ran.entries()) {
    const d = due[i]!
    if (r.status === 'fulfilled') recordFired(ctx.seeyouraiHome, ctx.botName, d.name, now.getTime())
    if (r.status === 'rejected') {
      await log(`schedule ${d.name} FAILED: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`)
      if (d.oneTime) await alertFn(`⚠️ ${ctx.botName}: one-time schedule "${d.name}" failed to run and will not run again`)
    }
  }

  // A `when:` check runs without the tick waiting, so one slow check does not hold the other bots.
  // The minute is what the run list matches a slot to.
  const dueAt = new Date(now)
  dueAt.setSeconds(0, 0)
  for (const g of gated) {
    if (!isCheckApproved(ctx.seeyouraiHome, ctx.botName, g.name, g.command, g.timeoutSec)) {
      const checkNow = (hooks?.now ?? (() => now.getTime()))()
      recordWaitingCheck(ctx.seeyouraiHome, ctx.botName, g.name, dueAt.getTime(), checkNow)
      await log(`schedule ${g.name}: check waiting for your OK`)
      continue
    }
    if (g.oneTime) await markOneTime(ctx.botDir, g.name, 'ran', now.toISOString())
    const how = launchWhenCheck(ctx, {
      schedule: g.name,
      command: g.command,
      timeoutSec: g.timeoutSec,
      due: dueAt.getTime(),
      ...(g.countTarget !== undefined ? { countTarget: g.countTarget } : {}),
    }, log, hooks)
    if (how === 'busy') await log(`schedule ${g.name}: check already running`)
  }

  for (const c of closes) {
    try {
      await runFn(ctx, c.name, log, { prompt: windowEndPrompt(c.name, tickStamp(c.end)), kind: 'window-end' })
    } catch (e) {
      await log(`schedule ${c.name} window end FAILED: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // Opt-in idle cleanup (IDLE_CLEAR_MINUTES in the bot's .env). Runs AFTER
  // dispatch on purpose: a schedule firing this minute counts as activity, so
  // the clear is deferred rather than racing the prompt we just injected.
  // Then sleep (SLEEP_AFTER_MINUTES, off by default): a stopped session is cleared too, so an agent
  // put to sleep this minute is not also sent /clear.
  try {
    if (!awake) return
    const inFlight = runInFlight(ctx)
    const slept = await idleSleep(ctx, log, { busyNow: inFlight || dreamed || due.length > 0 || closes.length > 0 })
    if (slept.sleep) return
    if (inFlight) await noteActive(ctx)
    else await idleClear(ctx, log)
  } catch {
    await log('idle-clear failed')
  }
}

/** Types the nightly memory pass when this agent's minute has come. True = it was handed over (or tried). */
async function fireDreaming(ctx: BotContext, deps: { log: Logger; run?: (ctx: BotContext, name: string, log: Logger, prepared?: PreparedRun) => Promise<boolean>; roster?: readonly string[] }, now: Date): Promise<boolean> {
  if (!ctx.botEnvPath) return false // a folder with no declaration is not an agent of this install
  const plan = dreamingPlan({ seeyouraiHome: ctx.seeyouraiHome, bot: ctx.botName, botDir: ctx.botDir, raw: ctx.raw, botCmd: ctx.botCmd, roster: deps.roster ?? [] })
  if (!plan.enabled) return false
  noteDreamingSince(ctx.seeyouraiHome, ctx.botName, now.getTime())
  if (!cronMatches(plan.cron, now)) return false
  // The built-in `when:` check: nothing changed since the last pass = no model is started. It needs no approval (the framework ships it).
  const need = dreamingCheck({ home: ctx.seeyouraiHome, bot: ctx.botName, botDir: ctx.botDir, now })
  if (!need.run) {
    const due = new Date(now)
    due.setSeconds(0, 0)
    upsertCheck(ctx.seeyouraiHome, ctx.botName, { id: newCheckId(now.getTime()), schedule: DREAMING_NAME, due: due.getTime(), startedAt: now.getTime(), finishedAt: now.getTime(), state: 'nothing', reason: need.why }, now.getTime())
    await deps.log(`skipped: ${DREAMING_NAME} for ${ctx.botName}: ${need.why}`)
    return false
  }
  await deps.log(`firing: ${DREAMING_NAME} (${plan.cron}) for ${ctx.botName}`)
  const prompt = buildSchedulePrompt(DREAMING_NAME, DREAMING_PROMPT, tickStamp(now))
  const run = deps.run ?? ((c, n, l, prepared) => runSchedule(c, n, l, undefined, prepared?.prompt ? prepared : undefined))
  try {
    await run(ctx, DREAMING_NAME, deps.log, { prompt })
    noteDreamingPass(ctx.seeyouraiHome, ctx.botName, now.getTime())
  } catch (e) {
    await deps.log(`schedule ${DREAMING_NAME} FAILED: ${e instanceof Error ? e.message : String(e)}`)
  }
  return true
}

// Machine-level tick (one crontab line runs this every minute): walk every
// declared bot and run its own per-bot tick.
//
// autosyncFn is threaded through rather than imported directly — sync.ts
// (real autosync) is being written concurrently by another module. Callers
// should pass the real implementation once available; the no-op default lets
// this file compile and be tested independently in the meantime.
export async function tickAll(
  seeyouraiHome: string,
  selfHarnessDir: string,
  log: Logger,
  autosyncFn: (ctx: BotContext) => Promise<void> = async () => {},
  hooks?: TickHooks,
): Promise<void> {
  const files = await declaredFiles(botsDirOf(seeyouraiHome), { sort: false })
  if (files === null) return

  // One minute for all bots, taken before the first: with a clock read per bot, one
  // slow bot would make a later one miss this minute's schedules and, as the next tick
  // reads the same minute, fire the next one's twice.
  const now = new Date()
  const failed: string[] = []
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

      await tickOne(ctx, { autosync: () => autosyncFn(ctx), log, roster: files.map(f => f.name) }, now, hooks)
    } catch (err) {
      // One bad bot must not stop the others' schedules; the caller still hears of it.
      const msg = `${name}: ${err instanceof Error ? err.message : String(err)}`
      failed.push(msg)
      await log(`tick failed for ${msg}`)
    }
  }
  await alertsSent() // the bots did not wait for these
  try {
    await hooks?.planMeter?.()
  } catch {
    await log('plan meter sample failed')
  }
  if (failed.length) throw new Error(failed.join('; '))
}
