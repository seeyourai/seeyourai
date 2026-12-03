// Send `/clear` into a bot's REPL after a stretch of genuine idleness, so a
// long-lived session doesn't accumulate thousands of routine schedule ticks.
//
// Why this exists: a bot that fires a schedule every 15 minutes builds an
// enormous conversation of near-identical "checked, nothing to report" turns.
// Two things go wrong as that grows — the agent starts acting from its recent
// turns instead of re-reading its schedule/memory files, and the sheer volume
// of "nothing happening" ticks trains it to under-react on the tick where
// something IS happening.
//
// `/clear` is the right tool rather than a restart: it drops the accumulated
// turns and forces AGENTS.md (or CLAUDE.md) and the memory index to be read fresh, but keeps
// the process — so no MCP reconnection (Telegram/Chrome/Google), no watchdog
// cycle, no dev-channels prompt to re-accept. Restart stays the tool for when
// code or launch flags changed; `/clear` is for idle cleanup.
//
// It is only safe because bots write their state to disk as they go (held
// messages, caches, logs). Anything held only in context is lost by a clear.
//
// OPT-IN per bot: set IDLE_CLEAR_MINUTES in the bot's .env. Unset or 0 = off.

import { join } from 'node:path'
import { stat, writeFile } from 'node:fs/promises'
import type { BotContext } from '../lib/bot/config.ts'
import type { Logger } from '../lib/core/log.ts'
import { providerStateDir, typeWithCare } from '../lib/bot/provider.ts'
import { pasteMayStillCome, turnRunning, withInputLock } from './inject.ts'
import { tmuxAvailable, hasSession, capturePane, sendKeysLiteral, sendEnter } from '../lib/system/tmux.ts'
import { inputBoxState, looksBlockedOnPrompt } from '../lib/bot/prompt-detect.ts'
import { showsTurn } from '../lib/claude/turn.ts'

export type ClearDecision =
  | { clear: false; reason: 'disabled' | 'busy' | 'blocked' | 'not-idle-yet' }
  | { clear: true; reason: 'idle' }

/**
 * Pure decision: should we send `/clear` right now?
 *
 * Deliberately refuses while BLOCKED on a prompt as well as while busy —
 * typing `/clear` into a numbered permission dialog would answer it, and these
 * agents run with --dangerously-skip-permissions. Never send keys into a modal.
 */
export function decideClear(args: {
  pane: string | null
  idleMs: number
  thresholdMs: number
}): ClearDecision {
  const { pane, idleMs, thresholdMs } = args
  if (thresholdMs <= 0) return { clear: false, reason: 'disabled' }
  if (pane === null) return { clear: false, reason: 'busy' } // can't see it → don't touch it
  if (looksBlockedOnPrompt(pane)) return { clear: false, reason: 'blocked' }
  if (showsTurn(pane, { spinner: false })) return { clear: false, reason: 'busy' }
  if (idleMs < thresholdMs) return { clear: false, reason: 'not-idle-yet' }
  return { clear: true, reason: 'idle' }
}

function markerPath(ctx: BotContext): string {
  return join(ctx.botDir, '.watchdog', 'last-active')
}

async function readMarkerMs(path: string): Promise<number | null> {
  try {
    return (await stat(path)).mtimeMs
  } catch {
    return null
  }
}

async function touchMarker(path: string): Promise<void> {
  try {
    await writeFile(path, `${new Date().toISOString()}\n`)
  } catch {
    /* .watchdog may not exist yet on a bot that has never launched — ignore */
  }
}

/** Something happened in the session that a screen looked at once a minute may not show: its idle window starts now. */
export async function noteActive(ctx: BotContext): Promise<void> {
  if (Number(ctx.raw.IDLE_CLEAR_MINUTES) > 0) await touchMarker(markerPath(ctx))
}

/**
 * Called once per minute from tickOne, AFTER schedules have been dispatched
 * (so a schedule firing this minute counts as activity and defers the clear).
 */
export async function idleClear(ctx: BotContext, log: Logger, now = Date.now()): Promise<ClearDecision> {
  const minutes = Number(ctx.raw.IDLE_CLEAR_MINUTES ?? '0')
  const thresholdMs = Number.isFinite(minutes) && minutes > 0 ? minutes * 60_000 : 0
  if (thresholdMs <= 0) return { clear: false, reason: 'disabled' }

  if (!tmuxAvailable() || !(await hasSession(ctx.tmuxSession))) {
    return { clear: false, reason: 'busy' }
  }

  const path = markerPath(ctx)
  const pane = await capturePane(ctx.tmuxSession)
  const markerMs = await readMarkerMs(path)
  if (markerMs === null) {
    // First run — start the clock rather than clearing something we've never observed.
    await touchMarker(path)
    return { clear: false, reason: 'not-idle-yet' }
  }

  const decision = decideClear({ pane, idleMs: now - markerMs, thresholdMs })

  if (!decision.clear) {
    // Busy or blocked means the session is doing something: reset the clock so
    // the idle window is measured from the END of activity, not its start.
    if (decision.reason === 'busy' || decision.reason === 'blocked') await touchMarker(path)
    return decision
  }

  // A provider bot runs with permission prompts on (as in run-schedule.ts): only
  // its empty input box is safe to type at, and not every dialog is a known one.
  const clear = async () => {
    const idleMin = Math.round((now - markerMs) / 60_000)
    await log(`idle ${idleMin}m ≥ ${minutes}m — sending /clear to tmux(${ctx.tmuxSession})`)
    await sendKeysLiteral(ctx.tmuxSession, '/clear')
    await sendEnter(ctx.tmuxSession)
  }
  if (typeWithCare(ctx)) {
    const sent = await withInputLock(providerStateDir(ctx.seeyouraiHome, ctx.botName), async () => {
      const dir = providerStateDir(ctx.seeyouraiHome, ctx.botName)
      const now = (await capturePane(ctx.tmuxSession, { escapes: true })) ?? ''
      if (inputBoxState(now) !== 'ready' || pasteMayStillCome(dir) || (await turnRunning(dir, now))) return false
      await clear()
      return true
    })
    if (!sent) {
      await touchMarker(path)
      return { clear: false, reason: 'blocked' }
    }
  } else await clear()
  await touchMarker(path)
  return decision
}
