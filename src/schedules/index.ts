// Schedules: an agent's `schedules/*.md` files, what is due, and what came of each run.
//
//   const s = schedulesOf({ home, agent: 'helperbot', dir })      // one agent
//   s.waiting()                // runs waiting to be handed to it
//   s.glance() / s.glanceText()  // each schedule in a line, and the ones that missed a run
//   s.overlaps()               // two schedules that ask for the same job in the same hour
//   s.waitingForOk(now)        // `when:` checks that wait too long for the owner's OK
//   s.checks()                 // the log of `when:` checks
//
//   const all = schedulesOnComputer({ botsDir, seeyouraiHome, includeDeclared: true, hasSession })   // every agent
//   await all.list() / all.detail({ bot, name }) / all.runs({ days }) / all.calendar({ from, days })
//
// This file is all that other code may use (and ./names.ts, pure, for the dashboard's browser code). app.ts is for the
// program that puts the pieces together: the tick, the agent chores, the dashboard's routes and the command line.
// tests/schedules-door.test.ts; tests/layers.test.ts keeps the rest private.

import type { BotContext } from '../agents/index.ts'
import { glanceText, scheduleGlance, type GlanceEntry } from './glance.ts'
import { overlappingSchedules, type OverlapFinding } from './overlap.ts'
import { within } from '../lib/core/within.ts'
import { longWaitingChecks, waitedWords, type WaitingCheck } from './check-waiting.ts'
import { firedPayload, readChecks, type StoredCheck } from './check.ts'
import { provisionHeartbeat, provisionWeeklyInsight } from './heartbeat-run.ts'
import { gatherProblems, gatherScheduleDetail, gatherScheduleRuns, gatherSchedules, readSchedules, type GatherOpts, type ScheduleDetailResult, type ScheduleRunsOpts, type ScheduleRunsReport } from './list.ts'
import { buildCalendar, type BotSchedules, type Calendar } from './view.ts'
import { schedulerDir, waitingCount } from './runs.ts'

export type { GlanceEntry, OverlapFinding, StoredCheck, GatherOpts, ScheduleDetailResult, ScheduleRunsReport, BotSchedules, Calendar }
export type { ScheduleInfo } from './view.ts'
export type { ScheduleCheck } from './update-check.ts'
export { insideTick, scheduleCheck } from './update-check.ts'
export * from './names.ts'

/** A `when:` check that has waited for the owner's OK, with how long in words ("3 hours"). */
export interface WaitingForOk extends WaitingCheck {
  waited: string
}

/** One agent's schedules. `dir` is the agent's folder; `schedules/` is read from it. */
export interface AgentSchedules {
  /** How many scheduled runs wait to be handed to the agent. */
  waiting(): number
  /** Each enabled schedule in a line: what it is for, when it runs, whether a run was missed. */
  glance(now?: number): GlanceEntry[]
  /** The glance as the text a session starts with; '' when there is nothing to say or it cannot be read. */
  glanceText(now?: number): string
  /** The next `count` runs of this agent's own schedule files, soonest first; paused and ended ones have none. Reads only this agent's folder. */
  upcoming(now: Date, count: number): Promise<{ name: string; at: string }[]>
  /** Pairs of schedules that fire in the same hour and ask for mostly the same job. */
  overlaps(now?: number): OverlapFinding[]
  /** The `when:` checks that have waited for the owner's OK for hours. */
  waitingForOk(now: number): WaitingForOk[]
  /** The log of `when:` checks, oldest first. */
  checks(): StoredCheck[]
  /** The output file of a check that found work, or null when `id` is not one of those. */
  firedPayload(id: string): string | null
  /** Keep the heartbeat schedule file the way the agent's HEARTBEAT setting says. */
  provisionHeartbeat(ctx: BotContext, now?: Date): Promise<'write' | 'remove' | 'keep'>
  /** Keep the weekly insight schedule file the way the agent's settings say. */
  provisionWeeklyInsight(ctx: BotContext): Promise<'write' | 'remove' | 'keep'>
}

export function schedulesOf(o: { home: string; agent: string; dir: string }): AgentSchedules {
  const { home, agent, dir } = o
  return {
    waiting: () => waitingCount({ seeyouraiHome: home, botName: agent }),
    glance: now => scheduleGlance({ home, agent, botDir: dir, now: now ?? Date.now() }),
    glanceText: now => glanceText({ home, agent, botDir: dir, now }),
    async upcoming(now, count) {
      const all = await readSchedules(dir, now, count)
      return all.flatMap(s => s.next.map(at => ({ name: s.name, at }))).sort((a, b) => a.at.localeCompare(b.at)).slice(0, count)
    },
    overlaps: now => overlappingSchedules(dir, now ?? Date.now()),
    waitingForOk: now => longWaitingChecks(home, agent, dir, now).map(w => ({ ...w, waited: waitedWords(now - w.since) })),
    checks: () => readChecks(home, agent),
    firedPayload: id => firedPayload(home, agent, id),
    provisionHeartbeat: (ctx, now) => provisionHeartbeat(ctx, now),
    provisionWeeklyInsight: ctx => provisionWeeklyInsight(ctx),
  }
}

/** Every agent on this computer: the declared ones and the folders under `botsDir`. */
export interface ComputerSchedules {
  /** Each agent's schedules with their next runs (`nextCount`, 3 when absent) and last run. */
  list(o?: { now?: Date; nextCount?: number }): Promise<BotSchedules[]>
  /** One schedule in full: its file, when it runs, its prompt and its runs over `days` days. */
  detail(o: { bot: string; name: string; now?: Date; days?: number }): Promise<ScheduleDetailResult>
  /** Each schedule's runs and missed slots over the last `days` days (1 to 7); `bot` for one agent. */
  runs(o?: { now?: Date; days?: number; bot?: string }): Promise<ScheduleRunsReport>
  /** The schedules laid out on days from `from`; `bot` for one agent. `problems` marks the past runs that did not go well (read from the transcripts). Reading them all the first time takes seconds: `waitMs` answers without the marks when they are not there by then, and the next call has them. */
  calendar(o: { from: Date; days?: number; now?: Date; bot?: string; problems?: boolean; waitMs?: number }): Promise<Calendar>
}

export function schedulesOnComputer(o: GatherOpts & Pick<ScheduleRunsOpts, 'claudeProjectsDir'>): ComputerSchedules {
  return {
    list: more => gatherSchedules({ ...o, ...more }),
    detail: more => gatherScheduleDetail({ ...o, ...more }),
    runs: more => gatherScheduleRuns({ ...o, ...more }),
    async calendar(more) {
      const all = await gatherSchedules(o)
      const data = more.bot ? all.filter(d => d.bot === more.bot) : all
      const problems = more.problems ? await within(gatherProblems(data, { ...o, now: more.now }), more.waitMs, []) : []
      return buildCalendar(data, more.from, more.days, more.now ?? more.from, problems)
    },
  }
}

/** Where an agent's schedule runs are kept (moved with the agent, deleted with it). */
export const runsFolder = (home: string, agent: string): string => schedulerDir(home, agent)

