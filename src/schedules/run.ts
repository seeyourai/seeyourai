// Inject a scheduled prompt into the running
// agent's tmux session.
//
// Design: NO fresh `claude` processes are spawned. We inject a prompt into the
// REPL of the already-running interactive session (launched by the watchdog).
// The agent sees it as a new user message and runs the schedule with its full
// local toolset.
//
// The prompt carries the schedule's FULL instruction body inline, not just a
// "go open schedules/<name>.md" pointer. Rationale: on a long-lived session the
// pointer made the agent act from its recent turns rather than re-reading the
// rules, and a body that never enters the transcript can't steer the turn it's
// supposed to govern. Inlining puts the rules in context by construction. The
// file path is still named as a fallback/anchor.
//
// A multi-line body can't go through a plain send-keys — the first newline
// would submit a half-typed prompt — so we inject via tmux bracketed paste
// (see pasteBlock) and submit with a single trailing Enter.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { BotContext } from '../agents/index.ts'
import type { Logger } from '../lib/core/log.ts'
import { tmuxAvailable, hasSession, sendKeysLiteral, sendEnter, pasteBlock } from '../lib/system/tmux.ts'
import { inputOf, noBoxOver, noteNoBox, schedulesHeldForBox, UNSENT_ALERT_MS } from '../screen/index.ts'
import { drawsInputBox } from '../screen/look.ts'
import { ownerHere } from '../owner/index.ts'
import { typeWithCare, providerStateDir } from '../screen/session-notes.ts'
import { agendaPrefix } from './heartbeat-run.ts'
import { advanceRuns, followsRuns, queueRun } from './channel.ts'
import { parseAtFrontmatter, parseUntilFrontmatter, scheduleBody, parseCronFrontmatter } from './file.ts'
import { tickStamp } from '../lib/core/dates.ts'
import { triggerOf } from '../calendar/index.ts'
import { recordFired } from './glance.ts'
import { requestWake, sleepStateOf } from '../session/index.ts'
import { DREAMING_NAME } from './dreaming.ts'
import { isBuiltIn } from './names.ts'
import { dreamingPassDropped } from './dreaming-run.ts'
import { buildSchedulePrompt, keepImagePaths } from './prompt.ts'

export { buildSchedulePrompt, keepImagePaths } from './prompt.ts'
export { waitingCount } from './runs.ts'
export { tickStamp }


/** Schedules that came due while a bot that takes one prompt per turn was on one: a file each, holding when. */
const waitingDir = (ctx: BotContext) => join(providerStateDir(ctx.seeyouraiHome, ctx.botName), 'waiting')
const MAX_WAIT_MS = 60 * 60_000

/** A wrap-up waits under its own name, so a start that is still waiting does not swallow it. */
const WINDOW_WAIT = '--window-end'

function readWait(dir: string, name: string): { at: number; prompt?: string; why?: string; schedule: string } {
  const schedule = name.endsWith(WINDOW_WAIT) ? name.slice(0, -WINDOW_WAIT.length) : name
  let raw = ''
  try {
    raw = readFileSync(join(dir, name), 'utf8')
  } catch {
    return { at: 0, schedule }
  }
  if (raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { at?: unknown; prompt?: unknown; why?: unknown }
      return {
        at: typeof parsed.at === 'number' ? parsed.at : 0,
        ...(typeof parsed.prompt === 'string' ? { prompt: parsed.prompt } : {}),
        ...(typeof parsed.why === 'string' ? { why: parsed.why } : {}),
        schedule,
      }
    } catch {
      return { at: 0, schedule }
    }
  }
  return { at: Number(raw) || 0, schedule }
}

/** Called each tick: one that waits longer than an hour is dropped, and logged. */
/** The owner hears of it, not only the log: a schedule that never ran must not pass unseen. */
export type DroppedAlert = (message: string) => Promise<unknown>

/** Log a schedule that will not run, and tell the owner through the operator alert (owner/alert.ts). */
export const DROPPED_ALERT_COOLDOWN_MS = 60 * 60_000

/** The caller has logged the lines. One alert for all dropped in one pass (it says how many), at most one an hour per agent, overnight included. */
async function tellDropped(ctx: BotContext, log: Logger, lines: string[], alert?: DroppedAlert): Promise<void> {
  if (lines.length === 0) return
  const what = lines.length === 1 ? lines[0] : `${lines.length} schedules NOT delivered (${lines.map(l => l.split(' ')[1]).join(', ')}): each waited an hour. The agent's log says what for`
  const message = `⚠️ seeyourai: ${ctx.botName}: ${what}`
  await (alert ?? (m => ownerHere(ctx.seeyouraiHome, ctx.harnessDir).alert(m, { dedupKey: `schedule_dropped_${ctx.botName}`, cooldownMs: DROPPED_ALERT_COOLDOWN_MS, log })))(message).catch(() => {})
}

/** Held for a missing input box, on an agent that is awake and running: such a wait is not dropped. */
async function keptForBox(ctx: BotContext): Promise<boolean> {
  return schedulesHeldForBox(ctx.stateDir) && sleepStateOf(ctx.botDir) === 'awake' && tmuxAvailable() && (await hasSession(ctx.tmuxSession))
}

export async function runWaitingSchedules(ctx: BotContext, log: Logger, now = Date.now(), run: typeof runSchedule = runSchedule, alert?: DroppedAlert): Promise<void> {
  const dir = waitingDir(ctx)
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  const due = names.map(name => ({ file: name, ...readWait(dir, name) })).sort((a, b) => a.at - b.at)
  const dropped: string[] = []
  try {
    for (const { file, at, prompt, why, schedule } of due) {
      try {
        const prepared = prompt ? { prompt } : undefined
        // Held for a missing input box (no-input-box.ts): kept, not dropped, however long. It is tried
        // again below, and its own time is in what is typed (the tick stamp). Gone = the agent is off or
        // the schedule removed (runSchedule says so by returning true), which is a real reason.
        if (now - at > MAX_WAIT_MS && !(await keptForBox(ctx))) {
          // What held it back when it came due; a wait filed by an older version does not say.
          const reason = why ? `it waited an hour, because when it was due ${why}` : 'the agent was busy, not running, or not at its input box, for an hour'
          const line = `schedule ${schedule} NOT delivered: ${reason}`
          await log(line)
          if (schedule === DREAMING_NAME) dreamingPassDropped(ctx.seeyouraiHome, ctx.botName, reason, now)
          dropped.push(line)
        }
        else if (!(await run(ctx, schedule, log, new Date(at), prepared))) return
        rmSync(join(dir, file), { force: true })
      } catch (e) {
        // It goes on waiting, but not the ones behind it.
        await log(`waiting schedule ${schedule} failed: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
  } finally {
    await tellDropped(ctx, log, dropped, alert)
  }
}

/** File a schedule to be handed over by runWaitingSchedules, with `why` it waits (said if it is dropped). A wrap-up keeps its prompt, under its own key. */
function parkSchedule(ctx: BotContext, name: string, why: string, prepared?: PreparedRun): void {
  const windowEnd = prepared?.kind === 'window-end'
  mkdirSync(waitingDir(ctx), { recursive: true, mode: 0o700 })
  const body = JSON.stringify({ at: Date.now(), why, ...(prepared?.prompt ? { prompt: prepared.prompt } : {}) })
  writeFileSync(join(waitingDir(ctx), windowEnd ? `${name}${WINDOW_WAIT}` : name), body, { mode: 0o600 })
}

/**
 * Each tick, before anything else is typed: a prompt of ours (a schedule, or the save prompt of the idle check) that stayed in the input
 * box gets its Enter again. True when the session has it now, so it is about to be on a turn.
 */
export async function sendUnsent(ctx: BotContext, log: Logger, alert?: DroppedAlert): Promise<boolean> {
  const r = drawsInputBox(ctx) && tmuxAvailable() ? await inputOf(ctx).sendAgain() : null
  if (!r || r.result === 'waits') return false
  if (r.result === 'stuck') {
    if (!r.tell) return false
    const line = `${r.what} has been in its input box for ${UNSENT_ALERT_MS / 60_000} minutes or more, and seeyourai could not submit it. What comes after it waits. Open its terminal (seeyourai agent attach ${ctx.botName}) and press Enter once`
    await log(line)
    const send = alert ?? (m => ownerHere(ctx.seeyouraiHome, ctx.harnessDir).alert(m, { dedupKey: `unsent_${ctx.botName}`, cooldownMs: 0, log }))
    await send(`⚠️ seeyourai: ${ctx.botName}: ${line}`).catch(() => {})
    return false
  }
  if (r.result === 'sent') {
    await log(`${r.what} was stuck in its input box, and is submitted now`)
    if (r.schedule) {
      const text = await Bun.file(join(ctx.schedulesDir, `${r.schedule}.md`)).text().catch(() => '')
      recordFired(ctx.seeyouraiHome, ctx.botName, r.schedule, Date.now(), parseCronFrontmatter(text))
    }
    return true
  }
  const why = { left: 'its input box was emptied, and its transcript does not show it', changed: 'the text in its input box was changed, so it is left alone', restarted: 'it restarted' }[r.result]
  const line = `${r.what} was typed but not submitted, and has NOT run: ${why}`
  await log(line)
  if (r.schedule) await tellDropped(ctx, log, [line], alert)
  return false
}

/** A check that already ran, or a window wrap-up: wake the agent with this prompt. */
export interface PreparedRun {
  /** Blank counts as none: a wrap-up has no run id of its own. */
  id?: string
  prompt: string
  /** A window's wrap-up, not a start: it waits under its own key. Never guessed from the text. */
  kind?: 'window-end'
}

/** False = it has been waiting since `due`, and still does. `prepared` is set when a `when:` check found work. */
export async function runSchedule(ctx: BotContext, name: string, log: Logger, due?: Date, prepared?: PreparedRun): Promise<boolean> {
  // `<name>--window-end` is the key a waiting wrap-up is filed under: a schedule called that would collide.
  if (name.endsWith(WINDOW_WAIT)) {
    await log(`schedule ${name} skipped: a name cannot end in ${WINDOW_WAIT}`)
    return true
  }
  const schedFile = join(ctx.schedulesDir, `${name}.md`)
  // A built-in run (the nightly dreaming, the idle check) has no file: it brings its own prompt.
  const haveFile = await Bun.file(schedFile).exists()
  if (!haveFile && !(isBuiltIn(name) && prepared?.prompt)) {
    await log(`no schedule file: ${schedFile}`)
    return true
  }

  // Followed: queued, also while it is not running, and handed over when it is idle.
  if (!due && followsRuns(ctx)) {
    await queueRun(ctx, name, log, {}, prepared)
    await advanceRuns(ctx, log)
    return true
  }

  // Asleep (idle-sleep.ts): no agent to type into. It waits for the agent, which is woken for it.
  if (sleepStateOf(ctx.botDir) !== 'awake') {
    if (due) return false
    if (name !== basename(name)) return true
    parkSchedule(ctx, name, 'it was asleep', prepared)
    requestWake(ctx.botDir, `schedule ${name} is due`)
    await log(`schedule ${name} waits: ${ctx.botName} is asleep, so it is woken for it`)
    return true
  }

  // Keeps waiting, quietly, if that is what it did.
  if (due && (!tmuxAvailable() || !(await hasSession(ctx.tmuxSession)))) return false

  if (!tmuxAvailable()) {
    await log(`tmux not on PATH — cannot inject ${name}`)
    return true
  }

  if (!(await hasSession(ctx.tmuxSession))) {
    await log(`tmux session '${ctx.tmuxSession}' not running — skipping ${name}`)
    return true
  }

  const text = haveFile ? await Bun.file(schedFile).text() : ''
  const body = scheduleBody(text)
  const note = prepared ? undefined : triggerOf({ at: parseAtFrontmatter(text), until: parseUntilFrontmatter(text) }).windowNote(due ?? new Date())
  const calendar = prepared?.prompt ? '' : agendaPrefix(ctx, name, text, due ?? new Date())
  const prompt = prepared?.prompt ?? buildSchedulePrompt(name, `${calendar}${body}`, tickStamp(due), prepared?.id, note)
  // A wrap-up waits apart from the start, or the start's wait file would drop it.
  const waitKey = prepared?.kind === 'window-end' ? `${name}${WINDOW_WAIT}` : name

  if (!due && existsSync(join(waitingDir(ctx), waitKey))) {
    await log(`schedule ${name} skipped: the last one was still pending`)
    return true
  }
  if (!due) await log(`injecting schedule: ${name} (${body.length}b body inline) → tmux(${ctx.tmuxSession})`)

  // A provider bot runs with permission prompts on, and typing into an open one
  // answers it. So it gets the prompt only at its input box, or not this time.
  if (typeWithCare(ctx)) {
    const r = await inputOf(ctx).type(keepImagePaths(prompt))
    if (r.ok) recordFired(ctx.seeyouraiHome, ctx.botName, name, Date.now(), parseCronFrontmatter(text))
    if (r.ok && due) await log(`schedule ${name} delivered after a wait`)
    if (!r.ok && !due && r.wait && name === basename(name)) {
      parkSchedule(ctx, name, r.reason, prepared)
      await log(`schedule ${name} waits: ${r.reason}`)
    } else if (!r.ok && !due) await log(`schedule ${name} NOT delivered: ${r.reason}`)
    return r.ok || !due
  }

  // Typed straight in, but only at its input box, like above: every question Claude Code asks takes
  // the place of the box, also one in words nobody here knows, and Enter would answer it. A turn
  // is no reason to wait (Claude Code queues what is typed during one); someone's draft is, or
  // the prompt would join it. Not now = it waits, said once, and runWaitingSchedules hands it
  // over at a later tick (and drops it, logged, after an hour).
  // Another agent tool (BOT_HARNESS) draws no such box: typed as before.
  // One typist at a time: two schedules due in the same minute both saw the empty box and pasted into it, and neither was submitted.
  const input = inputOf(ctx)
  const box = await input.hold(async () => {
    if (drawsInputBox(ctx)) return input.typeHeld(keepImagePaths(prompt), { what: `schedule ${name}`, schedule: name })
    await (prompt.includes('\n') ? pasteBlock(ctx.tmuxSession, prompt) : sendKeysLiteral(ctx.tmuxSession, prompt))
    await sendEnter(ctx.tmuxSession)
    return 'sent' as const
  })
  // No box at all (not a draft): the tick tells the owner if that lasts on a still screen (no-input-box.ts).
  if (box === 'absent') noteNoBox(ctx.stateDir, 'schedules', Date.now())
  else if (box === 'sent' && drawsInputBox(ctx)) noBoxOver(ctx.stateDir)
  if (box === 'stuck') {
    // The owner hears of it when it stays (sendUnsent): on a busy computer the next Enter mostly works.
    await log(`schedule ${name} was typed into its input box but not submitted: it has NOT run yet, and Enter is pressed again at the next tick`)
    return true
  }
  if (box !== 'sent') {
    if (due) return false
    const why = box === 'draft' ? 'there is unsent text in its input box' : box === null ? 'something else is being typed into its session' : 'it is not at its input box (a question is open, maybe one in words seeyourai does not know, or it is still starting)'
    if (name === basename(name)) {
      parkSchedule(ctx, name, why, prepared)
      await log(`schedule ${name} waits: ${why}`)
    } else {
      const line = `schedule ${name} NOT delivered: ${why}`
      await log(line)
      await tellDropped(ctx, log, [line])
    }
    return true
  }
  // Handed over by hand too: it counts as the last run, so a missed-run warning clears. A run that
  // was parked, refused or not delivered returned above and records nothing.
  recordFired(ctx.seeyouraiHome, ctx.botName, name, Date.now(), parseCronFrontmatter(text))
  return true
}
