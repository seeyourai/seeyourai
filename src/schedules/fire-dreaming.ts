// The built-in nightly dreaming run and the read of the day. No schedule file: decided from the agent's folder and settings.

import { closeSync, mkdirSync, openSync } from 'node:fs'
import { join } from 'node:path'
import { devCliRun } from '../lib/core/dev-run.ts'
import { isCompiledPath } from '../lib/core/harness-root.ts'
import { type BotContext } from '../agents/index.ts'
import type { Logger } from '../lib/core/log.ts'
import { triggerOf } from '../calendar/index.ts'
import { gapSlots, type Turn } from '../clock/index.ts'
import { tickStamp } from '../lib/core/dates.ts'
import { runSchedule, type PreparedRun, buildSchedulePrompt } from './run.ts'
import { newCheckId, upsertCheck } from './check.ts'
import { DREAMING_NAME, DREAMING_PROMPT, dreamReadOn } from './dreaming.ts'
import { dreamingCheck, dreamingPlan, dreamingSince, lastDreamingPass, noteDreamingPass, noteDreamingSince } from './dreaming-run.ts'
import { nextDreamState } from '../brain/dream-log.ts'
import { appendDreamLog, readDreamState, writeDreamState } from '../brain/dream-log-file.ts'
import { catchUpLine, catchUpSlot } from './fire.ts'

export interface DreamDeps {
  log: Logger
  run?: (ctx: BotContext, name: string, log: Logger, prepared?: PreparedRun) => Promise<boolean>
  /** Every declared agent, to give each its own minute of the nightly window. Absent = this one alone. */
  roster?: readonly string[]
  /** Starts `seeyourai dream <agent> --read` detached, its output appended to the agent's log. Absent = the real one. */
  startDreamRead?: (ctx: BotContext) => void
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
export async function fireDreaming(ctx: BotContext, turn: Turn, deps: DreamDeps): Promise<boolean> {
  const { now, minutes, gapFrom } = turn
  if (!ctx.botEnvPath) return false // a folder with no declaration is not an agent of this install
  const plan = dreamingPlan({ seeyouraiHome: ctx.seeyouraiHome, bot: ctx.botName, botDir: ctx.botDir, raw: ctx.raw, botCmd: ctx.botCmd, roster: deps.roster ?? [] })
  if (!plan.enabled) {
    // An agent with its own dreaming schedule gets no built-in consolidation, but still gets the nightly read of the day.
    if (plan.why !== 'own-schedule' || !dreamReadOn(ctx.raw)) return false
    const cron = plan.ownCron ?? plan.cron
    if (!minutes.some(m => triggerOf({ cron }).dueAt(m))) return false
    try {
      ;(deps.startDreamRead ?? spawnDreamRead)(ctx)
      await deps.log(`dream read started for ${ctx.botName}`)
    } catch (e) {
      await deps.log(`dream read FAILED to start: ${e instanceof Error ? e.message : String(e)}`)
    }
    return false
  }
  noteDreamingSince(ctx.seeyouraiHome, ctx.botName, now.getTime())
  if (!minutes.some(m => triggerOf({ cron: plan.cron }).dueAt(m))) {
    // After a long gap the night's pass may have been slept through: run it once, unless it ran since that slot.
    const slot = gapFrom === null ? null : catchUpSlot(plan.cron, now, gapFrom, minutes[0])
    const slots = turn.gap && gapFrom !== null ? gapSlots(d => triggerOf({ cron: plan.cron }).dueAt(d), gapFrom, minutes[0]!.getTime()) : []
    if (!slot) {
      turn.gap?.skip(ctx.botName, DREAMING_NAME, slots)
      return false
    }
    const since = dreamingSince(ctx.seeyouraiHome, ctx.botName)
    const passed = lastDreamingPass(ctx.seeyouraiHome, ctx.botName)
    const ranSince = (since !== null && since > slot.getTime()) || (passed !== null && passed >= slot.getTime())
    turn.gap?.skip(ctx.botName, DREAMING_NAME, slots.slice(0, Math.max(0, slots.length - 1)))
    if (ranSince) return false
    turn.gap?.caughtUp()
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
