// The built-in idle check: an agent that has cards it could start, no job of its own, and nothing going on, gets one line that
// says so (docs/SCHEDULES.md "The idle check"). No schedule file: the minute tick runs it, so it also finds an agent that
// was restarted and forgot what it was doing. What it did is in one file in the agent's state folder.
//
// The line goes out like a due schedule (run.ts), which waits for the input box and wakes a sleeping agent.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { BotContext } from '../agents/index.ts'
import { readAuthState, type AuthState } from '../ai-setup/index.ts'
import { boardOf, type Board } from '../board/index.ts'
import { alertClock, isQuietHours } from '../lib/core/alert-clock.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { assigneeKind, heldBy, isDone, type BoardTask } from '../lib/core/board-model.ts'
import { tickStamp } from '../lib/core/dates.ts'
import type { Logger } from '../lib/core/log.ts'
import { findNewestAssistantTurn } from '../lib/claude/newest-turn.ts'
import { drawsInputBox } from '../screen/look.ts'
import { launchFastExitsPath, sleepStateOf } from '../session/index.ts'
import { DEFAULT_STOP_AT_PLAN, isFinal, jobsAt, type Job } from '../workers/index.ts'
import { recurs } from './dreaming.ts'
import { isPaused } from './file.ts'
import { IDLE_CHECK_KEY, IDLE_CHECK_NAME, parseHeartbeat } from './names.ts'
import { runSchedule, type PreparedRun } from './run.ts'
import { isOpen, readRuns, schedulerDir, waitingCount } from './runs.ts'

const MIN = 60_000
const DAY = 24 * 60 * MIN
/** Idle for this long before a nudge: since its last turn, and since it was started. */
export const IDLE_MS = 10 * MIN
/** The jobs, the transcript and the board are read at most this often. */
export const LOOK_MS = 5 * MIN
/** Never more nudges than this in 24 hours, even when each one changed something. */
export const MAX_A_DAY = 12
/** A limit the plan gave no reset time for is taken as over after its 5-hour window. */
const LIMIT_WINDOW_MS = 5 * 60 * MIN

/** The wait after `n` nudges in a row that changed nothing: 30 minutes, 2 hours, 8 hours, then once a day. */
export const waitAfter = (n: number): number => (n <= 0 ? 0 : Math.min(DAY, 30 * MIN * 4 ** (n - 1)))

export interface IdleState {
  lookedAt: number
  /** When it was nudged in the last 24 hours, oldest first. */
  nudges: number[]
  /** Nudges in a row that changed nothing. */
  fruitless: number
  /** The cards it could start at the last nudge, with their lanes. */
  cards: string
}

/** On for an agent with a heartbeat; IDLE_CHECK=on or off decides for one agent. */
export function idleCheckOn(raw: Readonly<Record<string, string | undefined>>): boolean {
  const own = (raw[IDLE_CHECK_KEY] ?? '').trim().toLowerCase()
  return own ? own === 'on' : parseHeartbeat(raw.HEARTBEAT) !== 'off'
}

/** A recurring schedule of the agent's own that does this job, by its name (`idle-check`, `work-the-queue`), or null. */
export function ownIdleSchedule(schedulesDir: string): string | null {
  let files: string[]
  try { files = readdirSync(schedulesDir).filter(f => f.endsWith('.md')) } catch { return null }
  for (const f of files) {
    if (!/idle[-_ ]?(check|nudge)|work[-_ ]the[-_ ](queue|backlog)/i.test(f)) continue
    try {
      const text = readFileSync(join(schedulesDir, f), 'utf8')
      if (!isPaused(text) && recurs(text)) return f.slice(0, -3)
    } catch { /* gone, or not a schedule that can be read */ }
  }
  return null
}

/** The card a clone was opened with (instances/instances.ts openCard): the clone works on it, not the agent. */
const CLONE_CARD = /^Instance i-[a-f0-9]+:/i

/**
 * The cards this agent could start or go on with now, what is under way first: in To Do or In Progress, its own, and not waiting on the
 * owner or on something else. A card for nobody counts only on the agent's own board (`shared`: every agent there would be nudged for it).
 */
export function startable(board: Pick<Board, 'tasks' | 'statuses'>, agent: string, shared = false): BoardTask[] {
  const done = new Set(board.tasks.filter(t => isDone(t.status, board.statuses)).map(t => t.id.toLowerCase()))
  const lane = (t: BoardTask) => t.status.trim().toLowerCase()
  const doing = (t: BoardTask) => /^in[ -]?progress$/.test(lane(t))
  const cards = board.tasks.filter(t =>
    !isDone(t.status, board.statuses)
    && !CLONE_CARD.test(t.title)
    && (doing(t) || /^to[ -]?do$/.test(lane(t)) || lane(t) === board.statuses[0]?.trim().toLowerCase())
    && (t.assignee.length ? t.assignee.some(a => assigneeKind(a, agent) === 'self') : !shared)
    && heldBy(t, done) === null)
  return [...cards.filter(doing), ...cards.filter(t => !doing(t))]
}

/** Nudge now? The state to keep when yes, null when not. `jobSince`: when its newest job was made. */
export function decideNudge(s: IdleState, cards: string, now: number, jobSince = 0): IdleState | null {
  const nudges = s.nudges.filter(t => t <= now && now - t < DAY)
  const last = nudges.at(-1) ?? 0
  const fruitless = cards !== s.cards || jobSince > last ? 0 : s.fruitless
  if (!cards || nudges.length >= MAX_A_DAY || now - last < waitAfter(fruitless)) return null
  return { lookedAt: now, nudges: [...nudges, now], fruitless: fruitless + 1, cards }
}

/** One line. It has the words of a due schedule, so the run is followed and named like one. */
export function idlePrompt(cards: readonly BoardTask[], stamp: string): string {
  const n = cards.length
  const id = /^[A-Za-z0-9._-]{1,40}$/.test(cards[0]!.id) ? cards[0]!.id : 'the top one'
  return `[scheduled-tick ${stamp}] Time to run the "${IDLE_CHECK_NAME}" schedule: you have ${n} card${n === 1 ? '' : 's'} you can start and no job running, so go on with ${id} now, or label it blocked or needs-you if it has to wait.`
}

/** Its Claude cannot answer now: signed out, or out of its plan until the limit resets. Other errors pass, and a nudge may get it going. */
export function cannotAnswer(auth: AuthState | null, now: number): boolean {
  const o = auth?.outage
  if (!o) return false
  if (o.kind !== 'rate_limit') return o.kind === 'authentication_failed'
  const resets = Date.parse(auth.usageLimit?.resetsAt ?? '')
  return Number.isFinite(resets) ? now < resets : now - Date.parse(o.start) < LIMIT_WINDOW_MS
}

export interface IdleCheckDeps {
  /** Why it is not free for a nudge (on a turn, a question open, unsent text, work in the background, not running), or null. Asked last. */
  busy: () => Promise<string | null>
  /** A message or mail came in since this time. */
  inUseSince: (sinceMs: number) => boolean
  /** Percent of the weekly plan used, null when not known. */
  planUsed?: () => Promise<number | null>
  run?: (ctx: BotContext, name: string, log: Logger, prepared?: PreparedRun) => Promise<boolean>
}

const stateFile = (ctx: BotContext) => join(ctx.stateDir, 'idle-check.json')

function readState(ctx: BotContext): IdleState {
  try {
    const s = JSON.parse(readFileSync(stateFile(ctx), 'utf8')) as IdleState
    if (typeof s.lookedAt === 'number' && Array.isArray(s.nudges) && typeof s.fruitless === 'number' && typeof s.cards === 'string') return s
  } catch { /* none yet, or damaged: a fresh start */ }
  return { lookedAt: 0, nudges: [], fruitless: 0, cards: '' }
}

const ownJob = (j: Job, agent: string) => (j.startedBy ?? j.agent) === agent

/** One look, from the tick. True when a nudge was handed over. What is cheap is asked first. */
export async function idleCheck(ctx: BotContext, now: number, log: Logger, deps: IdleCheckDeps): Promise<boolean> {
  if (!ctx.botEnvPath || ctx.restricted || ctx.provider || !drawsInputBox(ctx) || !idleCheckOn(ctx.raw)) return false
  const launched = statSync(launchFastExitsPath(ctx.stateDir), { throwIfNoEntry: false })?.mtimeMs // written at each launch
  if (!launched || now - launched < IDLE_MS) return false // never started, or just now
  const state = readState(ctx)
  if (now >= state.lookedAt && now - state.lookedAt < LOOK_MS) return false
  const sleep = sleepStateOf(ctx.botDir)
  if (sleep !== 'awake' && sleep !== 'asleep') return false // on its way down or up
  if (isQuietHours(new Date(now), alertClock(ctx.raw)) || ownIdleSchedule(ctx.schedulesDir)) return false
  // Kept before anything is sent: a tick that dies here must not send it again a minute later.
  const save = (s: IdleState) => writeFileAtomic(stateFile(ctx), JSON.stringify(s))
  await save({ ...state, lookedAt: now })

  if (waitingCount(ctx) > 0 || readRuns(schedulerDir(ctx.seeyouraiHome, ctx.botName)).some(isOpen)) return false
  if (now - Date.parse(findNewestAssistantTurn(ctx.botDir)?.ts ?? '') < IDLE_MS || deps.inUseSince(now - IDLE_MS)) return false
  if (cannotAnswer(await readAuthState(ctx), now)) return false
  // A record nobody wrote for a day (a clone left open) is not work under way.
  const jobs = (await jobsAt(ctx.seeyouraiHome).reader({ since: now - DAY })()).filter(j => ownJob(j, ctx.botName))
  if (jobs.some(j => !isFinal(j.status))) return false

  const board = boardOf({ dir: ctx.botDir, name: ctx.botName })
  const folder = board.folder()
  const own = folder.startsWith(`${ctx.botDir}/`) || folder.endsWith(`/${ctx.botName}`)
  const cards = startable(await board.read(), ctx.botName, !own)
  const next = decideNudge(state, cards.map(t => `${t.id}:${t.status}`).sort().join(' '), now, Math.max(0, ...jobs.map(j => j.createdAt)))
  if (!next) return false
  if (((await deps.planUsed?.()) ?? 0) >= DEFAULT_STOP_AT_PLAN) return false
  if (sleep === 'awake' && (await deps.busy())) return false

  await save(next)
  await log(`idle check: ${ctx.botName} has ${cards.length} card(s) to start and no job: nudged (${next.nudges.length} in 24 hours; ${next.fruitless - 1} before it changed nothing)`)
  const run = deps.run ?? ((c, n, l, prepared) => runSchedule(c, n, l, undefined, prepared))
  await run(ctx, IDLE_CHECK_NAME, log, { prompt: idlePrompt(cards, tickStamp(new Date(now))) })
  return true
}
