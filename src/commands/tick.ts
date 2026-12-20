// The minute tick: tickOne for one bot, tickAll for every declared bot. Keeping all
// firing logic here means the crontab itself stays static — never rewritten when schedules
// change. On macOS that avoids re-triggering the "administer your computer"
// TCC prompt a crontab write would cause (the tick reaches tmux, which is
// ad-hoc signed). Put custom filters (quiet hours, only when awake, etc.) in
// this module, not in crontab.

import { createHash } from 'node:crypto'
import { closeSync, mkdirSync, statSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { devCliRun } from '../lib/core/dev-run.ts'
import { isCompiledPath } from '../lib/core/harness-root.ts'
import { harnessOf } from '../lib/harness/harness.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { isDisabled } from '../lib/bot/disabled.ts'
import { resolveBotContext, type BotContext } from '../lib/bot/config.ts'
import { lastFiredAt, recordFired } from '../lib/bot/schedule-glance.ts'
import { botsDirOf, declaredFiles, readDeclared } from '../lib/bot/bot-roster.ts'
import type { Logger } from '../lib/core/log.ts'
import { cronMatches } from '../lib/bot/cron.ts'
import { bootTimeMs, createGapCollector, gapSlots, recordGap, runsOften, type GapCollector } from '../lib/system/gap-notice.ts'
import { GAP_MIN_MS } from '../lib/system/gap-text.ts'
import { markCronRun, markOneTime, markWindowEnded, markWindowStart } from '../lib/bot/schedule-edit.ts'
import { isPaused, parseAtFrontmatter, parseCountFrontmatter, parseCronFrontmatter, parseEndsFrontmatter, parseMissedFrontmatter, parseRanFrontmatter, parseRepeatFrontmatter, parseRunsFrontmatter, parseStartsFrontmatter, parseUntilFrontmatter, parseWhen, parseWindowEndedFrontmatter, parseWindowStartFrontmatter, tickStamp, whenTimeoutSec } from '../lib/bot/schedule-file.ts'
import { parseRepeat, repeatMatches, repeatProblem, windowCloseDue, windowEndPrompt } from '../lib/bot/schedule-repeat.ts'
import { endsPassed, localDateKey, onceWords, parseAtDate, parseCountValue, parseEnds, parseLocalDate, parseRunsValue } from '../lib/bot/schedule-when.ts'
import { frameworkWrites, ownEditScanDue, scanOwnEdits } from '../lib/jobs/own-edits.ts'
import { listChanges } from '../lib/jobs/brain-changes.ts'
import { opsAlert } from './ops-alert.ts'
import { reconcileCheck } from './reconcile-check.ts'
import { runSchedule, runWaitingSchedules, waitingCount, type PreparedRun } from './run-schedule.ts'
import { newCheckId, recordWaitingCheck, upsertCheck, type WhenJob } from '../lib/bot/schedule-check.ts'
import { isCheckApproved } from '../lib/bot/schedule-check-approval.ts'
import { launchWhenCheck } from './schedule-check.ts'
import { forgetGoneWaiting, markWaitingTold, noteWaitingCheck, waitingCheckNotice } from '../lib/bot/schedule-check-waiting.ts'
import { messageBot } from './mail.ts'
import { advanceRuns, alertsSent, runInFlight } from './schedule-channel.ts'
import { mailOwnershipCheck } from './mail-ownership-check.ts'
import { providerStateDir } from '../lib/bot/provider.ts'
import { idleClear, noteActive } from './idle-clear.ts'
import { authHealthCheck } from './auth-health-check.ts'
import { typedMailNotice } from './typed-mail-notice.ts'
import { reviewIfDue } from './exposure-review.ts'
import { idleSleep, newsSince, unstickSleeping } from './idle-sleep.ts'
import { requestWake, sleepStateOf } from '../lib/bot/sleep-state.ts'
import { existsSync } from 'node:fs'
import { restartPendingStep } from '../lib/bot/restart-after-update.ts'
import { runsClaudeCode } from '../lib/bot/pane-free.ts'
import { checkFleetNoBox, checkNoInputBox, type FleetAgent } from '../lib/bot/no-input-box.ts'
import { claudeBinFromBotCmd, readClaudeVersion } from '../lib/claude/claude-version.ts'
import { channelWatchStep } from '../lib/channels/channel-watch.ts'
import { botSubtreePids, declaredChannels } from '../lib/channels/channel-status.ts'
import { authCachePath, clearChannelFailures } from '../lib/channels/mcp-auth-cache.ts'
import { readProcTable, type ProcRow } from '../lib/system/proc.ts'
import { capturePane } from '../lib/system/tmux.ts'
import { topLevel } from '../lib/system/git.ts'
import { tryMachineLock } from '../lib/system/machine-lock.ts'
import { provisionHeartbeat, provisionWeeklyInsight } from './heartbeat.ts'
import { DREAMING_NAME, DREAMING_PROMPT, dreamReadOn } from '../lib/bot/built-in-dreaming.ts'
import { dreamingCheck, dreamingPlan, dreamingSince, lastDreamingPass, noteDreamingPass, noteDreamingSince } from './built-in-dreaming.ts'
import { nextDreamState } from '../lib/bot/dream-log.ts'
import { appendDreamLog, readDreamState, writeDreamState } from '../lib/bot/dream-log-file.ts'
import { buildSchedulePrompt } from './run-schedule.ts'

/** How late a one-time schedule may still fire (e.g. after sleep) before being marked missed. */
export const ONE_TIME_GRACE_MS = 12 * 60 * 60_000

/** Lets a test run the `when:` check itself. The real tick starts a detached worker and does not wait. */
export interface TickHooks {
  now?: () => number
  startCheck?: (job: WhenJob) => void | Promise<unknown>
  /** Restarts this agent onto the new code. Absent = pending restarts wait. */
  restart?: (ctx: BotContext) => Promise<void>
  /** The agent's pane text, captured with escapes; the real tmux one when absent. Only read when a restart is pending or a hold for no input box was noted. */
  pane?: (ctx: BotContext) => Promise<string | null>
  /** The Claude Code version, for the no-input-box alert; `claude --version` when absent. */
  claudeVersion?: () => Promise<string | undefined>
  /** The no-input-box alert; the operator alert (ops-alert.ts) when absent. */
  /** The awake Claude Code agents, for the all-agents input box alert; read from the declared agents when absent. */
  fleetAgents?: () => FleetAgent[]
  noBoxAlert?: (message: string, dedupKey: string) => Promise<boolean>
  /** The process table, for the channel watch; the real one when absent. */
  procRows?: () => Promise<ProcRow[]>
  /** Once per machine tick: records the plan meter sample. Absent = none, so tests touch no network. */
  planMeter?: () => Promise<unknown>
  /** When the OS booted (epoch ms), for the note about a long gap; the real one when absent. */
  bootTime?: () => number | null
}

/** The declared agents that are enabled, awake and run Claude Code. */
async function awakeClaudeAgents(home: string): Promise<FleetAgent[]> {
  const out: FleetAgent[] = []
  for (const { name, env } of (await readDeclared(join(home, 'bots'), { sort: true, unreadable: 'skip' })) ?? []) {
    const dir = expandTilde(env.BOT_DIR || join(home, 'checkouts', name))
    if (isDisabled(env) || harnessOf(env).harness.kind !== 'claude-code' || sleepStateOf(dir) !== 'awake') continue
    out.push({ name, stateDir: join(dir, '.watchdog') })
  }
  return out
}

/**
 * A `when:` check that waits for the owner's OK means the schedule does not run at all. The agent is told at once,
 * once per version of the check (the approval hash), so it never tells its owner something is set that is not.
 * Never decides whether the check runs: that is isCheckApproved, below, alone.
 */
async function tellIfCheckWaits(ctx: BotContext, name: string, text: string, now: Date, log: Logger, tell?: (agent: string, text: string) => Promise<void>): Promise<void> {
  const command = parseWhen(text)
  if (!command) return
  try {
    const seen = noteWaitingCheck(ctx.seeyouraiHome, ctx.botName, name, command, whenTimeoutSec(text), now.getTime())
    if (!seen?.tell) return
    const send = tell ?? (async (agent: string, body: string) => {
      await messageBot(ctx.seeyouraiHome, botsDirOf(ctx.seeyouraiHome), agent, body, { from: 'seeyourai', subject: 'Schedule not running yet' })
    })
    await send(ctx.botName, waitingCheckNotice(ctx.botName, name))
    markWaitingTold(ctx.seeyouraiHome, ctx.botName, name, seen.hash, now.getTime())
    await log(`schedule ${name}: told the agent its check waits for your OK`)
  } catch (e) {
    // Not marked told: the next tick tries again.
    await log(`schedule ${name}: could not tell the agent its check waits for your OK: ${e instanceof Error ? e.message : String(e)}`)
  }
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
    /** Starts `seeyourai dream <agent> --read` detached, its output appended to the agent's log. Absent = the real one. */
    startDreamRead?: (ctx: BotContext) => void
    /**
     * The minutes whose cron and repeat schedules fire, oldest first (minutesToFire). Absent = `now` alone.
     * Empty = this minute was fired already: only the rest of the tick runs.
     */
    minutes?: readonly Date[]
    /**
     * Epoch ms of the last minute a tick fired, set only when this tick follows a gap longer than CATCH_UP_MINUTES
     * (sleep, an outage). Daily-or-slower schedules due inside the gap are caught up once (catchUpSlot).
     */
    gapFrom?: number | null
    /** Gathers the runs skipped and caught up in a gap of GAP_MIN_MS or more (lib/system/gap-notice.ts). Only with gapFrom. */
    gap?: GapCollector
    /** Tell the agent that a schedule's check waits for the owner's OK. Absent = mail from seeyourai. */
    tellWaiting?: (agent: string, text: string) => Promise<void>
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

  // What the agent writes straight into its own brain (lib/jobs/own-edits.ts): the baseline is taken on the first tick after the
  // agent exists (so its day-one edits show), then a look at most every 10 minutes. Never breaks the tick.
  try {
    const home = ctx.seeyouraiHome
    if (home && ownEditScanDue(home, ctx.botName, now.getTime())) {
      scanOwnEdits({ home, agent: ctx.botName, agentDir: ctx.botDir, now: now.getTime(), framework: frameworkWrites(await listChanges(home, ctx.botName)) })
    }
  } catch { /* the page and the nightly dream scan too */ }

  // The heartbeat schedule (commands/heartbeat.ts): the file follows the agent's HEARTBEAT setting; `auto` is looked at once a day.
  try {
    await provisionHeartbeat(ctx, now)
  } catch (e) {
    await log(`heartbeat failed: ${e instanceof Error ? e.message : String(e)}`)
  }
  try {
    await provisionWeeklyInsight(ctx)
  } catch (e) {
    await log(`weekly insight failed: ${e instanceof Error ? e.message : String(e)}`)
  }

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
    dreamed = await fireDreaming(ctx, deps, now, deps.minutes ?? [now], deps.gapFrom ?? null)
  } catch (e) {
    await log(`built-in dreaming failed: ${e instanceof Error ? e.message : String(e)}`)
  }

  // An update asked this agent to restart onto the new code: do it when it is idle.
  try {
    if (awake && hooks?.restart) {
      const restart = hooks.restart
      await restartPendingStep({
        stateDir: ctx.stateDir,
        turnDir: providerStateDir(ctx.seeyouraiHome, ctx.botName),
        now: hooks.now ?? (() => now.getTime()),
        pane: () => (hooks.pane ? hooks.pane(ctx) : capturePane(ctx.tmuxSession, { escapes: true })),
        claudeCode: runsClaudeCode(ctx),
        inUseSince: since => newsSince(ctx, since) !== null,
        restart: () => restart(ctx),
        log,
      })
    }
  } catch {
    await log('restart-after-update failed')
  }

  // A channel that was up in this session and went away: Claude Code does not start it again, so the agent is
  // deaf there. Told once, and restarted when idle (channel-watch.ts).
  try {
    if (awake && hooks?.restart && runsClaudeCode(ctx) && !ctx.provider) {
      const restart = hooks.restart
      const rows = hooks.procRows ? await hooks.procRows() : await readProcTable()
      const channels = declaredChannels(ctx.botCmd)
      await channelWatchStep({
        stateDir: ctx.stateDir,
        agent: ctx.botName,
        channels,
        rows,
        subtree: rows.length && channels.length ? await botSubtreePids(ctx.tmuxSession, rows) : new Set<number>(),
        claudeBin: claudeBinFromBotCmd(ctx.botCmd),
        now: hooks.now ?? (() => now.getTime()),
        pane: () => (hooks.pane ? hooks.pane(ctx) : capturePane(ctx.tmuxSession, { escapes: true })),
        claudeCode: true,
        log,
        alert: (msg, dedupKey) => (hooks.noBoxAlert ?? ((m, k) => opsAlert(ctx.seeyouraiHome, ctx.harnessDir, m, { dedupKey: k, cooldownMs: 0, log })))(msg, dedupKey),
        clearFailures: specs => clearChannelFailures(authCachePath(), specs, log),
        restart: () => restart(ctx),
      })
    }
  } catch {
    await log('channel watch failed')
  }

  // Schedules or idle-clear held because the input box is not found, on a still screen with no turn: tell the
  // owner once per Claude Code version (no-input-box.ts). A Claude Code that draws the box anew must not go quiet.
  try {
    if (awake && runsClaudeCode(ctx)) {
      await checkNoInputBox({
        stateDir: ctx.stateDir,
        bot: ctx.botName,
        now: hooks?.now ?? (() => now.getTime()),
        screen: () => (hooks?.pane ? hooks.pane(ctx) : capturePane(ctx.tmuxSession, { escapes: true })),
        version: hooks?.claudeVersion ?? (() => readClaudeVersion(claudeBinFromBotCmd(ctx.botCmd))),
        alert: hooks?.noBoxAlert ?? ((msg, dedupKey) => opsAlert(ctx.seeyouraiHome, ctx.harnessDir, msg, { dedupKey, cooldownMs: 0, log })),
        log,
      })
    }
  } catch {
    await log('input box check failed')
  }

  // Every awake Claude Code agent held for the box on a still screen: one alert for all (no-input-box.ts).
  try {
    if (awake && runsClaudeCode(ctx)) {
      const version = hooks?.claudeVersion ?? (() => readClaudeVersion(claudeBinFromBotCmd(ctx.botCmd)))
      await checkFleetNoBox({
        runtimeDir: join(ctx.seeyouraiHome, 'runtime'),
        agents: hooks?.fleetAgents ? hooks.fleetAgents() : await awakeClaudeAgents(ctx.seeyouraiHome),
        now: hooks?.now ?? (() => now.getTime()),
        version,
        alert: hooks?.noBoxAlert ?? ((msg, dedupKey) => opsAlert(ctx.seeyouraiHome, ctx.harnessDir, msg, { dedupKey, cooldownMs: 0, log })),
        log,
      })
    }
  } catch {
    await log('input box fleet check failed')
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

  // `at`: the minute it fell due. A minute the last tick could not reach is fired late, once (minutesToFire).
  const due: { name: string; oneTime: boolean; countTarget?: number; windowed?: boolean; at: Date }[] = []
  const gated: { name: string; command: string; timeoutSec: number; oneTime: boolean; countTarget?: number; at: Date }[] = []
  const closes: { name: string; end: Date }[] = []
  const today = localDateKey(now)
  const minutes = deps.minutes ?? [now]
  const late = (m: Date) => (m.getTime() < minuteOf(now).getTime() ? `, due ${tickStamp(m)}` : '')
  try {
    forgetGoneWaiting(ctx.seeyouraiHome, ctx.botName, new Set(files.map(f => basename(f, '.md'))))
  } catch {
    await log('waiting check list failed')
  }
  for (const f of files) {
    const text = await Bun.file(join(ctx.schedulesDir, f)).text()
    if (isPaused(text)) continue
    const cron = parseCronFrontmatter(text)
    const atRaw = parseAtFrontmatter(text)
    const repeatRaw = parseRepeatFrontmatter(text)
    const name = basename(f, '.md')
    await tellIfCheckWaits(ctx, name, text, now, log, deps.tellWaiting)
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
      } else if (ends && !parseEnds(ends)) {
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

    // Judged by the clock now, not by the slot: a run that was due before the end but is late does not start after it.
    const withinBounds = boundsOk && !(starts && today < starts) && !endsPassed(ends, now) && !(count !== null && runs >= count)
    if (boundsOk && withinBounds && repeatRaw) {
      const rule = parseRepeat(repeatRaw)
      const m = rule ? minutes.find(d => repeatMatches(rule, d, starts)) : undefined
      // A repeating schedule is not replayed after a gap: what was due in it is skipped.
      if (rule && deps.gap && deps.gapFrom != null) {
        const on = (d: Date) => repeatMatches(rule, d, starts)
        const slots = gapSlots(on, deps.gapFrom, minutes[0]!.getTime())
        deps.gap.skip(ctx.botName, name, slots, slots.length > 0 && runsOften(on, slots.at(-1)!))
      }
      if (m) {
        await log(`firing: ${name} (${repeatRaw}${late(m)}) for ${ctx.botName}`)
        const item = { name, oneTime: false, countTarget: count !== null ? runs + 1 : undefined, windowed: !!untilRaw, at: minuteOf(m) }
        if (when) gated.push({ ...item, command: when, timeoutSec: whenTimeoutSec(text) })
        else due.push(item)
      }
    } else if (boundsOk && withinBounds && cron) {
      let m = minutes.find(d => cronMatches(cron, d))
      let caught = false
      let slot: Date | null = null
      if (!m && deps.gapFrom != null) {
        // A long gap: the most recent slot of a daily-or-slower schedule, once, unless it fired since or did not exist yet.
        slot = catchUpSlot(cron, now, deps.gapFrom, minutes[0])
        if (slot && (lastFiredAt(ctx.seeyouraiHome, ctx.botName, name) ?? 0) < slot.getTime() && fileMtime(join(ctx.schedulesDir, f)) <= slot.getTime()) {
          m = slot
          caught = true
          await log(catchUpLine(name, slot, deps.gapFrom, now))
        }
      }
      if (deps.gap && deps.gapFrom != null) {
        // Due in the gap and not run: not a slot before the schedule existed, nor the one caught up or run already.
        const mtime = fileMtime(join(ctx.schedulesDir, f))
        const slots = gapSlots(d => cronMatches(cron, d), deps.gapFrom, minutes[0]!.getTime()).filter(t => t >= mtime)
        const handled = caught || (slot && (lastFiredAt(ctx.seeyouraiHome, ctx.botName, name) ?? 0) >= slot.getTime()) ? 1 : 0
        deps.gap.skip(ctx.botName, name, slots.slice(0, slots.length - handled), slots.length > 0 && runsOften(d => cronMatches(cron, d), slots.at(-1)!))
        if (caught) deps.gap.caughtUp()
      }
      if (m) {
        await log(`firing: ${name} (${cron}${late(m)}) for ${ctx.botName}`)
        const item = { name, oneTime: false, countTarget: count !== null ? runs + 1 : undefined, windowed: !!untilRaw, at: minuteOf(m) }
        if (when) gated.push({ ...item, command: when, timeoutSec: whenTimeoutSec(text) })
        else due.push(item)
      }
    } else if (atRaw && !ran && !missed) {
      const atDate = parseAtDate(atRaw)
      if (!atDate) {
        await log(`schedule ${name} skipped: invalid at (${atRaw})`)
      } else {
        const lateMs = now.getTime() - atDate.getTime()
        const inGap = !!deps.gap && deps.gapFrom != null && atDate.getTime() > deps.gapFrom && atDate.getTime() < minutes[0]!.getTime()
        if (lateMs >= 0 && lateMs <= graceMs) {
          if (inGap) deps.gap!.caughtUp()
          await log(`firing: ${name} (once at ${atRaw}) for ${ctx.botName}`)
          if (when) gated.push({ name, command: when, timeoutSec: whenTimeoutSec(text), oneTime: true, at: minuteOf(now) })
          else due.push({ name, oneTime: true, at: minuteOf(now) })
        } else if (lateMs > graceMs) {
          if (inGap) deps.gap!.skip(ctx.botName, name, [atDate.getTime()])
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
    if (d.windowed) await markWindowStart(ctx.botDir, d.name, d.at.toISOString())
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
  for (const g of gated) {
    const dueAt = g.at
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

/** Starts `seeyourai dream <agent> --read` as its own process, so the tick never waits on it. Its output goes to the agent's log. */
function spawnDreamRead(ctx: BotContext): void {
  const args = ['dream', ctx.botName, '--read']
  const argv = isCompiledPath(import.meta.url) ? [process.execPath, ...args] : [...devCliRun(process.execPath, ctx.harnessDir), ...args]
  mkdirSync(join(ctx.logFile, '..'), { recursive: true })
  const fd = openSync(ctx.logFile, 'a')
  try {
    Bun.spawn(argv, { stdin: 'ignore', stdout: fd, stderr: fd, detached: true }).unref()
  } finally {
    closeSync(fd)
  }
}

/** Types the nightly memory pass when this agent's minute has come. True = it was handed over (or tried). */
async function fireDreaming(ctx: BotContext, deps: { log: Logger; run?: (ctx: BotContext, name: string, log: Logger, prepared?: PreparedRun) => Promise<boolean>; roster?: readonly string[]; startDreamRead?: (ctx: BotContext) => void; gap?: GapCollector }, now: Date, minutes: readonly Date[], gapFrom: number | null = null): Promise<boolean> {
  if (!ctx.botEnvPath) return false // a folder with no declaration is not an agent of this install
  const plan = dreamingPlan({ seeyouraiHome: ctx.seeyouraiHome, bot: ctx.botName, botDir: ctx.botDir, raw: ctx.raw, botCmd: ctx.botCmd, roster: deps.roster ?? [] })
  if (!plan.enabled) {
    // An agent with its own dreaming schedule gets no built-in consolidation, but still gets the nightly read of the day.
    if (plan.why !== 'own-schedule' || !dreamReadOn(ctx.raw)) return false
    const cron = plan.ownCron ?? plan.cron
    if (!minutes.some(m => cronMatches(cron, m))) return false
    try {
      ;(deps.startDreamRead ?? spawnDreamRead)(ctx)
      await deps.log(`dream read started for ${ctx.botName}`)
    } catch (e) {
      await deps.log(`dream read FAILED to start: ${e instanceof Error ? e.message : String(e)}`)
    }
    return false
  }
  noteDreamingSince(ctx.seeyouraiHome, ctx.botName, now.getTime())
  if (!minutes.some(m => cronMatches(plan.cron, m))) {
    // After a long gap the night's pass may have been slept through: run it once, unless it ran since that slot.
    const slot = gapFrom === null ? null : catchUpSlot(plan.cron, now, gapFrom, minutes[0])
    const slots = deps.gap && gapFrom !== null ? gapSlots(d => cronMatches(plan.cron, d), gapFrom, minutes[0]!.getTime()) : []
    if (!slot) {
      deps.gap?.skip(ctx.botName, DREAMING_NAME, slots)
      return false
    }
    const since = dreamingSince(ctx.seeyouraiHome, ctx.botName)
    const passed = lastDreamingPass(ctx.seeyouraiHome, ctx.botName)
    const ranSince = (since !== null && since > slot.getTime()) || (passed !== null && passed >= slot.getTime())
    deps.gap?.skip(ctx.botName, DREAMING_NAME, slots.slice(0, Math.max(0, slots.length - 1)))
    if (ranSince) return false
    deps.gap?.caughtUp()
    await deps.log(catchUpLine(DREAMING_NAME, slot, gapFrom!, now))
  }
  // Read the day first (detached: a read can take minutes). Chats happen even when no memory file changed, so this comes before the skip.
  let readStarted = false
  if (dreamReadOn(ctx.raw)) {
    try {
      ;(deps.startDreamRead ?? spawnDreamRead)(ctx)
      readStarted = true
      await deps.log(`dream read started for ${ctx.botName}`)
    } catch (e) {
      await deps.log(`dream read FAILED to start: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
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
    if (readStarted) return true // the read owns the marker and the dream log
    // The dream log: readUpTo is when this dream began (now), so what arrives while it runs is tomorrow's reading.
    const state = nextDreamState(readDreamState(ctx.seeyouraiHome, ctx.botName), { startedAt: now.getTime(), outcome: 'ok' })
    writeDreamState(ctx.seeyouraiHome, ctx.botName, state)
    appendDreamLog(ctx.seeyouraiHome, ctx.botName, { startedAt: state.lastDream.startedAt, outcome: 'ok' })
  } catch (e) {
    await deps.log(`schedule ${DREAMING_NAME} FAILED: ${e instanceof Error ? e.message : String(e)}`)
  }
  return true
}

/** How far back a tick fires the minutes no tick reached (the one before ran long, or was not started). */
export const CATCH_UP_MINUTES = 10
/** A schedule missed in a gap is caught up only when its slot is this recent. */
export const CATCH_UP_WINDOW_MS = 12 * 60 * 60_000

function fileMtime(path: string): number {
  try {
    return statSync(path).mtimeMs
  } catch {
    return 0
  }
}

/**
 * After a gap with no tick (from `gapFrom`, the last minute fired), the one slot of `cron` to catch up: its most recent
 * one in the gap, within CATCH_UP_WINDOW_MS of `now`, and before `oldest` (the first minute this tick fires anyway).
 * Null for a schedule that fires more than once a day (hourly, every N minutes): those are not replayed. Pure.
 */
export function catchUpSlot(cron: string, now: Date, gapFrom: number, oldest?: Date): Date | null {
  const MIN = 60_000
  const end = oldest ? minuteOf(oldest).getTime() : minuteOf(now).getTime()
  const floor = Math.max(minuteOf(now).getTime() - CATCH_UP_WINDOW_MS, gapFrom + MIN)
  for (let t = end - MIN; t >= floor; t -= MIN) {
    if (!cronMatches(cron, new Date(t))) continue
    // Daily or slower: nothing in the 22 hours before it (22, not 24, so a clock change does not matter).
    for (let p = t - MIN; p > t - 22 * 60 * MIN; p -= MIN) if (cronMatches(cron, new Date(p))) return null
    return new Date(t)
  }
  return null
}

function catchUpLine(name: string, slot: Date, gapFrom: number, now: Date): string {
  const hh = String(slot.getHours()).padStart(2, '0')
  const mm = String(slot.getMinutes()).padStart(2, '0')
  const hours = Math.round(((now.getTime() - gapFrom) / 3_600_000) * 10) / 10
  return `caught up ${name} (missed ${hh}:${mm} during a ${hours}h gap)`
}

/** How many repos are saved (commit and push) at once; agents that share a repo go one after another. */
export const SYNC_LANES = 3
/** No save starts later than this into the saving; the agents left are saved by the next tick. */
export const SYNC_BUDGET_MS = 40_000

function minuteOf(d: Date): Date {
  return new Date(Math.floor(d.getTime() / 60_000) * 60_000)
}

/**
 * The minutes this tick fires, oldest first, the last one at the real time: those after `last` (the
 * minute the last tick fired), at most `cap` of them. None when this minute was fired already or a
 * newer one was (a late tick); only this one on the first tick, or when the clock went back by more than `cap` minutes. Pure.
 */
export function minutesToFire(last: number | null, now: Date, cap = CATCH_UP_MINUTES): Date[] {
  const current = minuteOf(now).getTime()
  if (last === null) return [now]
  // A little ahead is a tick that read its clock late and got the lock after a newer one fired: fire nothing.
  // Only a bigger jump back is the clock changing.
  if (last > current) return last - current < cap * 60_000 ? [] : [now]
  if (last === current) return []
  const out: Date[] = []
  for (let m = Math.max(last + 60_000, current - (cap - 1) * 60_000); m < current; m += 60_000) out.push(new Date(m))
  return [...out, now]
}

/** Held while a tick fires schedules: an OS file lock, so a tick that crashes or is killed lets go of it. */
export function tickLockPath(seeyouraiHome: string): string {
  return join(seeyouraiHome, '.watchdog', 'tick.lock')
}

/** The last minute a tick fired (epoch ms). */
function firedMinutePath(seeyouraiHome: string): string {
  return join(seeyouraiHome, '.watchdog', 'tick-minute')
}

function lastFiredMinute(seeyouraiHome: string): number | null {
  try {
    const n = Number(readFileSync(firedMinutePath(seeyouraiHome), 'utf8').trim())
    return Number.isFinite(n) && n > 0 ? n : null
  } catch {
    return null
  }
}

function noteFiredMinute(seeyouraiHome: string, now: Date): void {
  mkdirSync(join(seeyouraiHome, '.watchdog'), { recursive: true })
  writeFileSync(firedMinutePath(seeyouraiHome), `${minuteOf(now).getTime()}\n`)
}

/** Held while a tick saves one repo, so a second tick never saves it at the same time. */
function saveLockPath(seeyouraiHome: string, repo: string): string {
  return join(seeyouraiHome, '.watchdog', 'save-locks', `${createHash('sha256').update(repo).digest('hex').slice(0, 16)}.lock`)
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
// minutes a tick could not reach (the last one ran long) are fired by the next one (minutesToFire).
// Then the saves (autosync: commit and push), which can be slow: a few repos at once, never one repo by
// two ticks at once, and none started after SYNC_BUDGET_MS. So a slow push holds no agent's schedules.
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

  // A lock that cannot be made (a full disk, say) stops no schedule: this tick fires its own minute without it.
  let release: (() => void) | null
  let unlocked = false
  try {
    release = tryMachineLock(tickLockPath(seeyouraiHome))
  } catch (err) {
    await log(`no tick lock (${err instanceof Error ? err.message : String(err)}): firing this minute without it`)
    release = () => {}
    unlocked = true
  }
  if (!release) {
    // The minutes are fired when that tick is done. One stuck for longer than they are kept is said.
    const last = lastFiredMinute(seeyouraiHome)
    await log('the last tick is still firing schedules: its minutes are fired after it')
    if (last !== null && now.getTime() - last > CATCH_UP_MINUTES * 60_000) {
      failed.push(`a tick has been still firing schedules since ${tickStamp(new Date(last))}; schedules due since are missed`)
    }
  } else {
    try {
      const lastMinute = lastFiredMinute(seeyouraiHome)
      let minutes = minutesToFire(lastMinute, now)
      // A gap longer than the catch-up cap: the minutes in it are not replayed, but daily-or-slower schedules are caught up once.
      const gapFrom = lastMinute !== null && minuteOf(now).getTime() - lastMinute > CATCH_UP_MINUTES * 60_000 ? lastMinute : null
      // Before the firing: a tick that dies halfway does not fire the same minute again. When it cannot be
      // written, only this minute fires: the older ones would fire again on every tick.
      try {
        noteFiredMinute(seeyouraiHome, now)
      } catch (err) {
        await log(`the fired minute could not be saved: ${err instanceof Error ? err.message : String(err)}`)
        unlocked = true
      }
      if (unlocked) minutes = minutes.slice(-1)
      const skipped = minutes.length > 1 ? minutes.length - 1 : 0
      if (skipped) await log(`firing ${skipped} minute${skipped === 1 ? '' : 's'} no tick reached`)
      const roster = files.map(f => f.name)
      // A gap of 30 minutes or more is told once for the whole computer (lib/system/gap-notice.ts).
      const gap = !unlocked && lastMinute !== null && gapFrom !== null && now.getTime() - lastMinute >= GAP_MIN_MS ? createGapCollector() : undefined
      for (const ctx of agents) {
        try {
          // The save is done below, after every agent's schedules.
          await tickOne(ctx, { autosync: async () => {}, log, roster, minutes, gapFrom: unlocked ? null : gapFrom, ...(gap ? { gap } : {}) }, now, hooks)
        } catch (err) {
          const msg = `${ctx.botName}: ${err instanceof Error ? err.message : String(err)}`
          failed.push(msg)
          await log(`tick failed for ${msg}`)
        }
      }
      if (gap && lastMinute !== null) recordGap(seeyouraiHome, { from: lastMinute, to: now.getTime(), bootAt: (hooks?.bootTime ?? (() => bootTimeMs(now.getTime())))(), collected: gap.result() })
    } finally {
      release()
    }
  }

  await saveAll(seeyouraiHome, agents, autosyncFn, log, clock, hooks?.syncKey)
  await alertsSent() // the bots did not wait for these
  try {
    if (release) await hooks?.planMeter?.()
  } catch {
    await log('plan meter sample failed')
  }
  // The Host's exposure review: once a week, and when the biggest exposures change (never throws).
  if (release) await reviewIfDue(seeyouraiHome, clock()).catch(() => null)
  if (failed.length) throw new Error(failed.join('; '))
}

/** `list` starting at another place each minute, so the ones the time runs out on are not always the same. Pure. */
export function turnBy<T>(list: readonly T[], ms: number): T[] {
  const at = list.length ? Math.floor(ms / 60_000) % list.length : 0
  return [...list.slice(at), ...list.slice(0, at)]
}

/** Every agent's save (autosync), SYNC_LANES repos at once. A repo another tick is saving is left to the next tick. */
async function saveAll(
  seeyouraiHome: string,
  agents: readonly BotContext[],
  autosyncFn: (ctx: BotContext) => Promise<void>,
  log: Logger,
  clock: () => number,
  syncKey: (ctx: BotContext) => Promise<string> = async ctx => (await topLevel(ctx.botDir).catch(() => null)) ?? ctx.botDir,
): Promise<void> {
  const lanes = new Map<string, BotContext[]>()
  for (const ctx of agents) {
    const key = await syncKey(ctx)
    lanes.set(key, [...(lanes.get(key) ?? []), ctx])
  }
  const started = clock()
  const queue = turnBy([...lanes], started).map(([repo, ctxs]) => [repo, turnBy(ctxs, started)] as const)
  const lane = async (): Promise<void> => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [repo, ctxs] = next
      let release: (() => void) | null
      try {
        release = tryMachineLock(saveLockPath(seeyouraiHome, repo))
      } catch {
        release = () => {} // no lock can be made: save as before there was one (git has its own)
      }
      if (!release) {
        await log(`autosync of ${ctxs.map(c => c.botName).join(', ')} left for the next tick: the last tick is still saving that repo`)
        continue
      }
      try {
        for (const ctx of ctxs) {
          if (clock() - started > SYNC_BUDGET_MS) {
            await log(`autosync of ${ctx.botName} left for the next tick: this tick's saving is out of time`)
            continue
          }
          try {
            await autosyncFn(ctx)
          } catch {
            await log(`autosync failed for ${ctx.botName}`)
          }
        }
      } finally {
        release()
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(SYNC_LANES, queue.length) }, lane))
}
