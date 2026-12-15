// Route a flagged git conflict to the agent session. Sync must never GUESS a same-line
// merge: a wrong silent merge on main is worse than stopping. It aborts the rebase and
// drops RECONCILE_NEEDED; this command (each minute, from tick.ts) then asks the agent,
// which can merge by meaning, to reconcile, push and report.
//
// While RECONCILE_INPROGRESS exists autosync skips its tick, so the agent owns the tree.

import { join } from 'node:path'
import { stat, writeFile } from 'node:fs/promises'
import type { BotContext } from '../lib/bot/config.ts'
import type { Logger } from '../lib/core/log.ts'
import { timestamp } from '../lib/core/log.ts'
import { tmuxAvailable, hasSession, sendKeysLiteral, sendEnter, capturePane } from '../lib/system/tmux.ts'
import { inputBoxState } from '../lib/bot/prompt-detect.ts'
import { firstHold, holdOver } from '../lib/bot/type-held.ts'
import { runsClaudeCode } from '../lib/bot/pane-free.ts'
import { providerStateDir, sessionConfigDir, typeWithCare } from '../lib/bot/provider.ts'
import { injectText } from './inject.ts'

const STALE_THRESHOLD_MS = 15 * 60 * 1000

// An attempt in flight blocks a new one only for 15 minutes, so a reconcile can never
// get stuck forever (e.g. the session was busy or restarting).
export function isInProgressFresh(inProgressMtimeMs: number, nowMs: number): boolean {
  return nowMs - inProgressMtimeMs <= STALE_THRESHOLD_MS
}

export async function reconcileCheck(ctx: BotContext, log: Logger): Promise<void> {
  const flag = join(ctx.stateDir, 'RECONCILE_NEEDED')
  const inProgress = join(ctx.stateDir, 'RECONCILE_INPROGRESS')

  if (!(await Bun.file(flag).exists())) return

  try {
    const st = await stat(inProgress)
    if (isInProgressFresh(st.mtimeMs, Date.now())) return
  } catch {
    // no RECONCILE_INPROGRESS file yet — proceed to fire.
  }

  if (!tmuxAvailable()) return
  if (!(await hasSession(ctx.tmuxSession))) return

  // Typed straight in only at its input box: every question Claude Code asks takes the place of
  // the box, also one in words nobody here knows, and Enter would answer it. A turn is no reason
  // to wait (Claude Code queues it); someone's draft is. Not now = said once, and the next tick
  // looks again (RECONCILE_INPROGRESS is not written, so nothing waits 15 minutes for it).
  const held = join(ctx.stateDir, 'RECONCILE_HELD')
  // Another agent tool (BOT_HARNESS) draws no such box: typed as before.
  if (!typeWithCare(ctx) && runsClaudeCode(ctx)) {
    const screen = await capturePane(ctx.tmuxSession, { escapes: true })
    const box = screen === null ? 'absent' : inputBoxState(screen)
    if (box !== 'ready') {
      if (firstHold(held, box)) await log(`git-reconcile prompt held, nothing typed: ${box === 'draft' ? 'there is unsent text in its input box' : 'it is not at its input box (a question is open, maybe one in words seeyourai does not know, or it is still starting)'}`)
      return
    }
  }
  holdOver(held)

  await writeFile(inProgress, `${timestamp()}\n`)

  const prompt = `[git-reconcile] autosync flagged a rebase conflict on ${ctx.branch} it could not auto-merge (the same lines were edited here and by another writer). Please reconcile now: re-run the rebase against origin, resolve the conflicted file(s) by understanding BOTH sides' intent (usually keep/merge both edits rather than dropping either), continue the rebase, and push. When the tree is clean and pushed, delete .watchdog/RECONCILE_NEEDED and .watchdog/RECONCILE_INPROGRESS, then notify your operator (via your channel) with a short summary of exactly what you merged so a human can sanity-check.`

  if (typeWithCare(ctx)) {
    // Same reason as run-schedule.ts: never type into its permission prompts.
    const r = await injectText(ctx.tmuxSession, prompt, providerStateDir(ctx.seeyouraiHome, ctx.botName), sessionConfigDir(ctx))
    await log(r.ok ? `injected git-reconcile prompt → tmux(${ctx.tmuxSession})` : `git-reconcile prompt NOT delivered: ${r.reason}`)
    return
  }
  await sendKeysLiteral(ctx.tmuxSession, prompt)
  await sendEnter(ctx.tmuxSession)

  await log(`injected git-reconcile prompt → tmux(${ctx.tmuxSession})`)
}
