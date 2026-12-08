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

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { BotContext } from '../lib/bot/config.ts'
import type { Logger } from '../lib/core/log.ts'
import { tmuxAvailable, hasSession, sendKeysLiteral, sendEnter, pasteBlock } from '../lib/system/tmux.ts'
import { providerStateDir, sessionConfigDir, typeWithCare } from '../lib/bot/provider.ts'
import { injectText } from './inject.ts'
import { advanceRuns, followsRuns, queueRun } from './schedule-channel.ts'
import { scheduleBody, tickStamp } from '../lib/bot/schedule-file.ts'
import { runTag } from '../lib/bot/schedule-runs.ts'
import { mapImagePaths } from '../../channels/web/inject.ts'

export { tickStamp }

// Pure prompt builder (unit-tested): a stamped header naming the schedule and
// the file, followed by the inline instruction body. Falls back to the header
// alone if the body is empty (malformed/frontmatter-only file), which still
// points the agent at the file. `id` names a run that is followed (lib/bot/schedule-runs.ts).
export function buildSchedulePrompt(name: string, body: string, stamp: string, id?: string): string {
  const header =
    `[scheduled-tick ${stamp}${id ? `, ${runTag(id)}` : ''}] Time to run the "${name}" schedule — its full ` +
    `instructions follow (also saved in schedules/${name}.md). Execute them now.`
  const trimmed = body.trim()
  return trimmed ? `${header}\n\n${trimmed}` : header
}

/**
 * Claude Code turns the path of an image it can read, at the end of a pasted line, into
 * an attachment, and the box would no longer hold what was pasted (see inject.ts). Any
 * other text stays as it is (2.1.333), so this is never a command that ends in `.png`.
 */
export const keepImagePaths = (prompt: string) =>
  mapImagePaths(prompt, p => {
    const [, path = '', end = ''] = /^([^]*?)([\s'"]*)$/.exec(p)!
    return isFile(path) || isFile(path.replace(/\\(.)/g, '$1')) ? `\`${path}\`${end}` : p
  })
const isFile = (path: string) => {
  try {
    return statSync(path).isFile()
  } catch {
    return false // also prose: a name too long, a file taken for a folder
  }
}

/** Schedules that came due while a bot that takes one prompt per turn was on one: a file each, holding when. */
const waitingDir = (ctx: BotContext) => join(providerStateDir(ctx.seeyouraiHome, ctx.botName), 'waiting')
const MAX_WAIT_MS = 60 * 60_000

/** Called each tick: one that waits longer than an hour is dropped, and logged. */
export async function runWaitingSchedules(ctx: BotContext, log: Logger, now = Date.now()): Promise<void> {
  const dir = waitingDir(ctx)
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  const since = (name: string) => {
    try {
      return Number(readFileSync(join(dir, name), 'utf8')) || 0
    } catch {
      return 0
    }
  }
  const due = names.map(name => ({ name, at: since(name) })).sort((a, b) => a.at - b.at)
  for (const { name, at } of due) {
    try {
      if (now - at > MAX_WAIT_MS) await log(`schedule ${name} NOT delivered: the bot was busy, or not running, for an hour`)
      else if (!(await runSchedule(ctx, name, log, new Date(at)))) return
      rmSync(join(dir, name), { force: true })
    } catch (e) {
      // It goes on waiting, but not the ones behind it.
      await log(`waiting schedule ${name} failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
}

/** A check that already ran: wake the agent with this prompt, under this run id. */
export interface PreparedRun {
  id: string
  prompt: string
}

/** False = it has been waiting since `due`, and still does. `prepared` is set when a `when:` check found work. */
export async function runSchedule(ctx: BotContext, name: string, log: Logger, due?: Date, prepared?: PreparedRun): Promise<boolean> {
  const schedFile = join(ctx.schedulesDir, `${name}.md`)
  if (!(await Bun.file(schedFile).exists())) {
    await log(`no schedule file: ${schedFile}`)
    return true
  }

  // Followed: queued, also while it is not running, and handed over when it is idle.
  if (!due && followsRuns(ctx)) {
    await queueRun(ctx, name, log, {}, prepared)
    await advanceRuns(ctx, log)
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

  const body = scheduleBody(await Bun.file(schedFile).text())
  const prompt = prepared?.prompt ?? buildSchedulePrompt(name, body, tickStamp(due), prepared?.id)

  if (!due && existsSync(join(waitingDir(ctx), name))) {
    await log(`schedule ${name} is waiting already`)
    return true
  }
  if (!due) await log(`injecting schedule: ${name} (${body.length}b body inline) → tmux(${ctx.tmuxSession})`)

  // A provider bot runs with permission prompts on, and typing into an open one
  // answers it. So it gets the prompt only at its input box, or not this time.
  if (typeWithCare(ctx)) {
    const r = await injectText(ctx.tmuxSession, keepImagePaths(prompt), providerStateDir(ctx.seeyouraiHome, ctx.botName), sessionConfigDir(ctx))
    if (r.ok && due) await log(`schedule ${name} delivered after a wait`)
    if (!r.ok && !due && r.wait && name === basename(name)) {
      mkdirSync(waitingDir(ctx), { recursive: true, mode: 0o700 })
      writeFileSync(join(waitingDir(ctx), name), String(Date.now()), { mode: 0o600 })
      await log(`schedule ${name} waits: ${r.reason}`)
    } else if (!r.ok && !due) await log(`schedule ${name} NOT delivered: ${r.reason}`)
    return r.ok || !due
  }

  // Single-line prompts (empty-body schedules) keep the proven send-keys path;
  // anything with a newline goes through bracketed paste so it isn't submitted
  // line-by-line.
  if (prompt.includes('\n')) {
    await pasteBlock(ctx.tmuxSession, prompt)
  } else {
    await sendKeysLiteral(ctx.tmuxSession, prompt)
  }
  await sendEnter(ctx.tmuxSession)
  return true
}
