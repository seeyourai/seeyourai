// Firing an agent's schedules for one tick: reads schedules/*.md, decides which are due (calendar/), stamps them, and hands each
// one over. Every rule about being late, missed, counted or closed is here; how a run reaches the agent is schedules/run.ts.

import { statSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { type BotContext } from '../agents/index.ts'
import { lastFiredAt, recordFired } from './glance.ts'
import type { Logger } from '../lib/core/log.ts'
import { triggerOf, windowCloseDue, windowEndPrompt } from '../calendar/index.ts'
import { gapSlots, runsOften, minuteOf, type Turn } from '../clock/index.ts'
import { markCronRun, markOneTime, markWindowEnded, markWindowStart } from './edit.ts'
import { isPaused, parseAtFrontmatter, parseCountFrontmatter, parseCronFrontmatter, parseEndsFrontmatter, parseMissedFrontmatter, parseRanFrontmatter, parseRepeatFrontmatter, parseRunsFrontmatter, parseStartsFrontmatter, parseUntilFrontmatter, parseWhen, parseWindowEndedFrontmatter, parseWindowStartFrontmatter, whenTimeoutSec } from './file.ts'
import { tickStamp } from '../lib/core/dates.ts'
import { ownerHere } from '../owner/index.ts'
import { runSchedule, type PreparedRun } from './run.ts'
import { recordWaitingCheck, type WhenJob } from './check.ts'
import { isCheckApproved } from './check-approval.ts'
import { launchWhenCheck } from './check-run.ts'
import { forgetGoneWaiting, markWaitingTold, noteWaitingCheck, waitingCheckNotice } from './check-waiting.ts'
import { mailAt, noMailFor } from '../mail/index.ts'

/** How late a one-time schedule may still fire (e.g. after sleep) before being marked missed. */
export const ONE_TIME_GRACE_MS = 12 * 60 * 60_000

export interface FireDeps {
  log: Logger
  alert?: (message: string) => Promise<boolean>
  /** `prepared` is a prompt already written, such as the window's wrap-up. A 3-argument run still fits. */
  run?: (ctx: BotContext, name: string, log: Logger, prepared?: PreparedRun) => Promise<boolean>
  graceMs?: number
  /** Tell the agent that a schedule's check waits for the owner's OK. Absent = mail from seeyourai. */
  tellWaiting?: (agent: string, text: string) => Promise<void>
}

/** For a test: the clock of the `when:` check, and running it itself. The real one starts a detached worker and does not wait. */
export interface CheckHooks {
  now?: () => number
  startCheck?: (job: WhenJob) => void | Promise<unknown>
}

/**
 * A `when:` check that waits for the owner's OK means the schedule does not run at all. The agent is told at once,
 * once per version of the check (the approval hash), so it never tells its owner something is set that is not.
 * Never decides whether the check runs: that is isCheckApproved, below, alone.
 */
async function tellIfCheckWaits(ctx: BotContext, name: string, text: string, now: Date, log: Logger, tell?: (agent: string, text: string) => Promise<void>): Promise<void> {
  const command = parseWhen(text)
  if (!command || noMailFor(ctx.seeyouraiHome, ctx.botName)) return
  try {
    const seen = noteWaitingCheck(ctx.seeyouraiHome, ctx.botName, name, command, whenTimeoutSec(text), now.getTime())
    if (!seen?.tell) return
    const send = tell ?? (async (agent: string, body: string) => {
      await mailAt(ctx.seeyouraiHome).tellAgent(agent, body, { from: 'seeyourai', subject: 'Schedule not running yet' })
    })
    await send(ctx.botName, waitingCheckNotice(ctx.botName, name))
    markWaitingTold(ctx.seeyouraiHome, ctx.botName, name, seen.hash, now.getTime())
    await log(`schedule ${name}: told the agent its check waits for your OK`)
  } catch (e) {
    // Not marked told: the next tick tries again.
    await log(`schedule ${name}: could not tell the agent its check waits for your OK: ${e instanceof Error ? e.message : String(e)}`)
  }
}

/** Fires what is due. True when something was handed to the agent, null when it has no schedules folder. */
export async function fireSchedules(ctx: BotContext, turn: Turn, deps: FireDeps, hooks?: CheckHooks): Promise<boolean | null> {
  const { log } = deps
  let files: string[]
  try {
    files = (await readdir(ctx.schedulesDir)).filter(f => f.endsWith('.md'))
  } catch {
    return null
  }

  const graceMs = deps.graceMs ?? ONE_TIME_GRACE_MS
  const runFn = deps.run ?? ((c, n, l, prepared) => runSchedule(c, n, l, undefined, prepared?.prompt ? prepared : undefined))
  const alertFn = deps.alert ?? (msg => ownerHere(ctx.seeyouraiHome, ctx.harnessDir).alert(msg, { dedupKey: `schedules_${ctx.botName}`, cooldownMs: 0, log }))

  // `at`: the minute it fell due. A minute the last tick could not reach is fired late, once (minutesToFire).
  const due: { name: string; oneTime: boolean; cron?: string | null; countTarget?: number; windowed?: boolean; at: Date }[] = []
  const gated: { name: string; command: string; timeoutSec: number; oneTime: boolean; countTarget?: number; at: Date }[] = []
  const closes: { name: string; end: Date }[] = []
  const { now, minutes } = turn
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
    const when = parseWhen(text)
    const untilRaw = parseUntilFrontmatter(text)?.trim() || null
    const ran = parseRanFrontmatter(text)
    const missed = parseMissedFrontmatter(text)
    const trigger = triggerOf({
      cron, at: atRaw, repeat: repeatRaw, until: untilRaw, starts: parseStartsFrontmatter(text), ends: parseEndsFrontmatter(text),
      // Bounds mean something only for a cron or a repeat.
      ...(cron || repeatRaw ? { count: parseCountFrontmatter(text), runs: parseRunsFrontmatter(text) } : {}),
    })
    // An at that cannot be read is said below, only while it could still run.
    if (trigger.kind === 'conflict') {
      await log(cron && atRaw && !repeatRaw
        ? `schedule ${name} skipped: has both cron and at`
        : `schedule ${name} skipped: has more than one of cron, at, and repeat`)
      continue
    }
    const bad = trigger.kind === 'at' ? null : trigger.problem(now, 'fault')
    if (bad) {
      const bounds = Object.entries({ starts: parseStartsFrontmatter(text), ends: parseEndsFrontmatter(text), count: parseCountFrontmatter(text) })
      const given = bounds.filter(([, v]) => v?.trim()).map(([k, v]) => `${k}: ${v!.trim()}`).join(', ')
      await log(`schedule ${name} skipped: ${bad}${given ? ` (${given})` : ''}`)
    }
    const { count, runs } = trigger

    // Judged by the clock now, not by the slot: a run that was due before the end but is late does not start after it.
    const withinBounds = !bad && trigger.active(now)
    if (withinBounds && repeatRaw) {
      const m = minutes.find(d => trigger.dueAt(d))
      // A repeating schedule is not replayed after a gap: what was due in it is skipped.
      if (turn.gap && turn.gapFrom != null) {
        const slots = gapSlots(d => trigger.dueAt(d), turn.gapFrom, minutes[0]!.getTime())
        turn.gap.skip(ctx.botName, name, slots, slots.length > 0 && runsOften(d => trigger.dueAt(d), slots.at(-1)!))
      }
      if (m) {
        await log(`firing: ${name} (${repeatRaw}${late(m)}) for ${ctx.botName}`)
        const item = { name, oneTime: false, cron, countTarget: count !== null ? (runs ?? 0) + 1 : undefined, windowed: !!untilRaw, at: minuteOf(m) }
        if (when) gated.push({ ...item, command: when, timeoutSec: whenTimeoutSec(text) })
        else due.push(item)
      }
    } else if (withinBounds && cron) {
      let m = minutes.find(d => trigger.dueAt(d))
      let caught = false
      let slot: Date | null = null
      if (!m && turn.gapFrom != null) {
        // A long gap: the most recent slot of a daily-or-slower schedule, once, unless it fired since or did not exist yet.
        slot = catchUpSlot(cron, now, turn.gapFrom, minutes[0])
        if (slot && (lastFiredAt(ctx.seeyouraiHome, ctx.botName, name) ?? 0) < slot.getTime() && fileMtime(join(ctx.schedulesDir, f)) <= slot.getTime()) {
          m = slot
          caught = true
          await log(catchUpLine(name, slot, turn.gapFrom, now))
        }
      }
      if (turn.gap && turn.gapFrom != null) {
        // Due in the gap and not run: not a slot before the schedule existed, nor the one caught up or run already.
        const mtime = fileMtime(join(ctx.schedulesDir, f))
        const slots = gapSlots(d => trigger.dueAt(d), turn.gapFrom, minutes[0]!.getTime()).filter(t => t >= mtime)
        const handled = caught || (slot && (lastFiredAt(ctx.seeyouraiHome, ctx.botName, name) ?? 0) >= slot.getTime()) ? 1 : 0
        turn.gap.skip(ctx.botName, name, slots.slice(0, slots.length - handled), slots.length > 0 && runsOften(d => trigger.dueAt(d), slots.at(-1)!))
        if (caught) turn.gap.caughtUp()
      }
      if (m) {
        await log(`firing: ${name} (${cron}${late(m)}) for ${ctx.botName}`)
        const item = { name, oneTime: false, cron, countTarget: count !== null ? (runs ?? 0) + 1 : undefined, windowed: !!untilRaw, at: minuteOf(m) }
        if (when) gated.push({ ...item, command: when, timeoutSec: whenTimeoutSec(text) })
        else due.push(item)
      }
    } else if (atRaw && !ran && !missed) {
      const atDate = trigger.at
      if (!atDate) {
        await log(`schedule ${name} skipped: invalid at (${atRaw})`)
      } else {
        const lateMs = now.getTime() - atDate.getTime()
        const inGap = !!turn.gap && turn.gapFrom != null && atDate.getTime() > turn.gapFrom && atDate.getTime() < minutes[0]!.getTime()
        if (lateMs >= 0 && lateMs <= graceMs) {
          if (inGap) turn.gap!.caughtUp()
          await log(`firing: ${name} (once at ${atRaw}) for ${ctx.botName}`)
          if (when) gated.push({ name, command: when, timeoutSec: whenTimeoutSec(text), oneTime: true, at: minuteOf(now) })
          else due.push({ name, oneTime: true, at: minuteOf(now) })
        } else if (lateMs > graceMs) {
          if (inGap) turn.gap!.skip(ctx.botName, name, [atDate.getTime()])
          await markOneTime(ctx.botDir, name, 'missed', now.toISOString())
          const msg = `⚠️ ${ctx.botName}: schedule "${name}" missed (was due ${triggerOf({ at: atRaw }).words()})`
          await log(`schedule ${name} MISSED: was due ${atRaw}`)
          await alertFn(msg)
        }
      }
    }

    // Decided from the file as it was read, before ran / runs / window_ended are stamped,
    // so a start and its close can both be queued on the same tick.
    if (!bad && untilRaw && (cron || atRaw || repeatRaw)) {
      const close = windowCloseDue({
        now,
        until: untilRaw,
        cron,
        at: atRaw,
        repeat: repeatRaw,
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
    if (r.status === 'fulfilled') recordFired(ctx.seeyouraiHome, ctx.botName, d.name, now.getTime(), d.cron)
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

  return due.length > 0 || closes.length > 0
}

function fileMtime(path: string): number {
  try {
    return statSync(path).mtimeMs
  } catch {
    return 0
  }
}

/** A schedule missed in a gap is caught up only when its slot is this recent. */
export const CATCH_UP_WINDOW_MS = 12 * 60 * 60_000

/**
 * After a gap with no tick (from `gapFrom`, the last minute fired), the one slot of `cron` to catch up: its most recent
 * one in the gap, within CATCH_UP_WINDOW_MS of `now`, and before `oldest` (the first minute this tick fires anyway).
 * Null for a schedule that fires more than once a day (hourly, every N minutes): those are not replayed. Pure.
 */
export function catchUpSlot(cron: string, now: Date, gapFrom: number, oldest?: Date): Date | null {
  const MIN = 60_000
  const end = oldest ? minuteOf(oldest).getTime() : minuteOf(now).getTime()
  const floor = Math.max(minuteOf(now).getTime() - CATCH_UP_WINDOW_MS, gapFrom + MIN)
  const on = triggerOf({ cron }).dueAt
  for (let t = end - MIN; t >= floor; t -= MIN) {
    if (!on(new Date(t))) continue
    // Daily or slower: nothing in the 22 hours before it (22, not 24, so a clock change does not matter).
    for (let p = t - MIN; p > t - 22 * 60 * MIN; p -= MIN) if (on(new Date(p))) return null
    return new Date(t)
  }
  return null
}

/** What the log says of a schedule caught up. */
export function catchUpLine(name: string, slot: Date, gapFrom: number, now: Date): string {
  const hh = String(slot.getHours()).padStart(2, '0')
  const mm = String(slot.getMinutes()).padStart(2, '0')
  const hours = Math.round(((now.getTime() - gapFrom) / 3_600_000) * 10) / 10
  return `caught up ${name} (missed ${hh}:${mm} during a ${hours}h gap)`
}

