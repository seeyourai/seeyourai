// The idle nudge, run by the tick (lib/bot/idle-nudge.ts has the rules). It reads the agent's jobs, its turn files and,
// only when everything cheap says "idle", its board, then hands one short message to the existing tracked delivery
// (runSchedule), or asks a sleeping agent to wake. It never types into a pane itself. State is one file in the
// agent's state folder, so a restart loses nothing.

import { existsSync, readFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import type { Logger } from '../lib/core/log.ts'
import { loadBoard, type Board } from '../lib/bot/board.ts'
import type { BotContext } from '../lib/bot/config.ts'
import { parseHeartbeat } from '../lib/bot/heartbeat.ts'
import { BOARD_LOOK_MS, decideIdleNudge, IDLE_AFTER_MS, IDLE_CHECK_DEFAULT_ON, idleNudgePrompt, IDLE_NUDGE_KEY, IDLE_NUDGE_NAME, openWork, waitAfter, type IdleState } from '../lib/bot/idle-nudge.ts'
import { providerProjectsRoot, providerStateDir } from '../lib/bot/provider.ts'
import { RESTART_PENDING_FILE } from '../lib/bot/restart-after-update.ts'
import { requestWake, sleepStateOf } from '../lib/bot/sleep-state.ts'
import { runsClaudeCode } from '../lib/bot/pane-free.ts'
import { tickStamp } from '../lib/bot/schedule-file.ts'
import { turnOpenNow } from '../lib/claude/turn.ts'
import { projectsRoot } from '../lib/claude/transcript.ts'
import { jobsDir } from '../lib/jobs/job-files.ts'
import { findNewestAssistantTurn } from './auth-health-check.ts'
import { runInFlight } from './schedule-channel.ts'
import { buildSchedulePrompt, type PreparedRun } from './run-schedule.ts'

const stateFile = (ctx: BotContext) => join(ctx.stateDir, 'idle-nudge.json')
const OPEN = new Set(['queued', 'claimed', 'running'])

function readState(ctx: BotContext): IdleState | null {
  try {
    const s = JSON.parse(readFileSync(stateFile(ctx), 'utf8')) as Partial<IdleState>
    if (typeof s.lastAt === 'number' && typeof s.count === 'number' && typeof s.hash === 'string') {
      return {
        lastAt: s.lastAt, count: s.count, hash: s.hash,
        ...(s.woke === true ? { woke: true as const } : {}),
        ...(typeof s.checkedAt === 'number' ? { checkedAt: s.checkedAt } : {}),
        ...(typeof s.skip === 'string' ? { skip: s.skip } : {}),
      }
    }
  } catch { /* none, or damaged: a fresh start */ }
  return null
}

/** Does this agent have a job queued, claimed or running (instances too)? null = the jobs folder cannot be read. A folder that does not exist yet means no jobs. */
export async function agentHasOpenJob(home: string, agent: string): Promise<boolean | null> {
  let names: string[]
  try {
    names = await readdir(jobsDir(home))
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? false : null
  }
  for (const n of names) {
    if (!/^j-[a-z0-9]+\.json$/.test(n)) continue
    let text: string
    try {
      text = await readFile(join(jobsDir(home), n), 'utf8')
    } catch {
      return null
    }
    try {
      const j = JSON.parse(text) as { agent?: unknown; startedBy?: unknown; status?: unknown }
      const who = typeof j.startedBy === 'string' ? j.startedBy : typeof j.agent === 'string' ? j.agent : null
      if (who === agent && typeof j.status === 'string' && OPEN.has(j.status)) return true
    } catch { /* a torn file: skipped */ }
  }
  return false
}

export interface IdleNudgeDeps {
  now: number
  /** Hands the prompt to the tracked delivery (runSchedule). */
  run: (ctx: BotContext, name: string, log: Logger, prepared?: PreparedRun) => Promise<boolean>
  /** Where the agent's transcripts are; the real place when absent. */
  projectsRoot?: string
  /** Reads the board; the real one when absent (tests count the reads). */
  loadBoard?: (botDir: string, bot?: string) => Promise<Board>
}

/** The agent's own settings and kind: does it get the nudge at all? */
export function idleNudgeApplies(ctx: BotContext): boolean {
  if (!ctx.botEnvPath || ctx.restricted || ctx.provider || !runsClaudeCode(ctx)) return false
  const own = (ctx.raw[IDLE_NUDGE_KEY] ?? '').trim().toLowerCase()
  if (own === 'off') return false
  if (!IDLE_CHECK_DEFAULT_ON && own !== 'on') return false
  const hb = parseHeartbeat(ctx.raw.HEARTBEAT)
  if (!hb || hb === 'off') return false
  // The agent's own idle-check schedule is the owner's: nothing runs twice.
  return !existsSync(join(ctx.schedulesDir, 'idle-check.md'))
}

/** One look, once a minute. The board is the dear part, so it is read last: only when nothing cheap says "not now", and at most once in BOARD_LOOK_MS. True = a nudge was handed over (or a wake asked for). */
export async function idleNudge(ctx: BotContext, log: Logger, deps: IdleNudgeDeps): Promise<boolean> {
  if (!idleNudgeApplies(ctx)) return false
  const prev = readState(ctx)
  const now = deps.now
  const awake = sleepStateOf(ctx.botDir) === 'awake'
  // The problems that are logged once, not every minute.
  const problem = async (reason: string, text: string): Promise<false> => {
    if (prev?.skip !== reason) {
      await save(ctx, { ...(prev ?? { lastAt: 0, count: 0, hash: '' }), skip: reason })
      await log(`idle-check: no nudge (${reason})${text}`)
    }
    return false
  }
  let lastTurnMs: number | null = null
  if (awake) {
    if (existsSync(join(ctx.stateDir, RESTART_PENDING_FILE))) return false
    if (turnOpenNow(providerStateDir(ctx.seeyouraiHome, ctx.botName)) === true) return false
    if (runInFlight(ctx)) return false
    const turn = findNewestAssistantTurn(ctx.botDir, providerProjectsRoot(ctx.provider) ?? deps.projectsRoot ?? projectsRoot())
    const ms = turn ? Date.parse(turn.ts) : NaN
    if (!Number.isFinite(ms)) return problem('last-turn-unknown', '')
    lastTurnMs = ms
    if (now - ms < IDLE_AFTER_MS) return false
  }
  const jobOpen = await agentHasOpenJob(ctx.seeyouraiHome, ctx.botName)
  if (jobOpen === null) return problem('jobs-unreadable', '')
  if (jobOpen) {
    // The agent is delegating: a fresh start of the count.
    if (prev) await save(ctx, null)
    return false
  }
  // Still inside the wait after the last nudge, and the board is the same? The board is not read.
  if (prev && prev.count > 0 && now - prev.lastAt < waitAfter(prev.count)) return false
  // Read the board at most once in BOARD_LOOK_MS. A gave-up agent still sees a changed board, at this pace.
  if (prev?.checkedAt !== undefined && now - prev.checkedAt < BOARD_LOOK_MS && now >= prev.checkedAt) return false

  let board: Board
  try {
    board = await (deps.loadBoard ?? loadBoard)(ctx.botDir, ctx.botName)
  } catch (e) {
    return problem('board-unreadable', `: ${e instanceof Error ? e.message : String(e)}`)
  }
  const work = openWork(board.tasks, board.statuses, ctx.botName)
  const d = decideIdleNudge({ now, awake, work, jobOpen, turnOpen: false, runInFlight: false, restartPending: false, lastTurnMs, state: prev })
  if (d.action === 'skip') {
    // Kept even when empty, so the next look waits BOARD_LOOK_MS.
    await save(ctx, { ...(d.next ?? { lastAt: 0, count: 0, hash: '' }), checkedAt: now, skip: d.reason })
    if (d.log) await log(`idle-check: no nudge (${d.reason})`)
    return false
  }
  // Saved first: a crash after the send must not send it again at once.
  await save(ctx, { ...d.next, checkedAt: now })
  if (d.action === 'wake') {
    requestWake(ctx.botDir, `it has ${work.count} open card${work.count === 1 ? '' : 's'} and no job is running`)
    await log(`idle-check: ${ctx.botName} is asleep with ${work.count} open cards: woken (${d.next.count} in a row)`)
    return true
  }
  await log(`idle-check: ${work.count} open cards, no job running: nudge ${d.next.count} for ${ctx.botName}`)
  try {
    const prompt = buildSchedulePrompt(IDLE_NUDGE_NAME, idleNudgePrompt(work), tickStamp(new Date(now)))
    await deps.run(ctx, IDLE_NUDGE_NAME, log, { prompt, kind: 'idle-nudge' })
  } catch (e) {
    await log(`idle-check FAILED: ${e instanceof Error ? e.message : String(e)}`)
  }
  return true
}

async function save(ctx: BotContext, s: IdleState | null): Promise<void> {
  try {
    await writeFileAtomic(stateFile(ctx), s ? JSON.stringify(s) : 'null')
  } catch { /* no state folder: it is tried again next minute */ }
}
