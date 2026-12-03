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
import { tmuxAvailable, hasSession, sendKeysLiteral, sendEnter } from '../lib/system/tmux.ts'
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
