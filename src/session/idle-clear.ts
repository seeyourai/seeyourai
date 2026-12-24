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
// ON for every agent made from now on (IDLE_CLEAR_MINUTES=30 is written into its .env); an agent
// without the key, made earlier, stays off. 0 = off.
//
// Why: the prompt cache lasts about an hour. An agent idle past that re-sends its whole history at
// the cache-write price on its next message. A small session is cleared; one holding at least
// IDLE_COMPACT_TOKENS (default 100000) is compacted instead, so it keeps its thread.
//
// Notes first: when the agent has a memory/ folder, the first free tick past the idle time types one
// short save prompt instead (IDLE_SAVE_BEFORE_CLEAR, on unless 0; session/save-before-clear.ts) and
// the clear follows on a later free tick. The save turn does not restart the idle clock.
//
// ONE clear per quiet spell. The clear restarts the idle clock like any activity, so without a
// memory of it a bot nobody talks to was cleared again every IDLE_CLEAR_MINUTES, all day, on a
// session that was already empty. The time of the last clear is kept, and a clear is sent
// only when the transcript has a turn newer than it.

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { readFile, stat, writeFile } from 'node:fs/promises'
import type { BotContext } from '../agents/index.ts'
import type { Logger } from '../lib/core/log.ts'
import { turnOpenNow } from '../screen/turn.ts'
import { providerProjectsRoot } from '../harness/index.ts'
import { typeWithCare, providerStateDir } from '../screen/session-notes.ts'
import { firstHold, holdOver, inputOf, noteNoBox } from '../screen/index.ts'
import { lookAt, drawsInputBox, whyNotTypable } from '../screen/look.ts'
import { tmuxAvailable, hasSession, capturePane, sendKeysLiteral, sendEnter } from '../lib/system/tmux.ts'
import { projectsRoot } from '../lib/core/transcript.ts'
import { DEFAULT_COMPACT_TOKENS } from './idle-defaults.ts'
import { findNewestAssistantTurn, findNewestInboundMs } from '../lib/claude/newest-turn.ts'
import { markerPath, touchMarker } from './idle-active.ts'
import { SAVE_PROMPT, saveBeforeClearOn, savePending, saveRanLong, saveStep } from './save-before-clear.ts'

export type ClearDecision =
  | { clear: false; reason: 'disabled' | 'busy' | 'blocked' | 'draft' | 'not-idle-yet' | 'already-clear' | 'saving' }
  | { clear: true; reason: 'idle'; action: IdleAction }

export type IdleAction = 'clear' | 'compact'

export { DEFAULT_COMPACT_TOKENS }

/** Pure: `/compact` when the session's context is known and at least `compactTokens`, else `/clear`. */
export function idleAction(contextTokens: number | null | undefined, compactTokens: number = DEFAULT_COMPACT_TOKENS): IdleAction {
  if (!contextTokens || contextTokens <= 0) return 'clear'
  if (!(compactTokens > 0)) return 'clear'
  return contextTokens >= compactTokens ? 'compact' : 'clear'
}

/** IDLE_COMPACT_TOKENS from the .env; unset or not a positive number = the default. */
export function compactTokensOf(raw: string | undefined): number {
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_COMPACT_TOKENS
}

/**
 * Pure decision: should we send `/clear` right now?
 *
 * Deliberately refuses unless Claude Code's empty input box is on screen (paneTypable): typing
 * `/clear` and Enter into a question answers it, and these agents run with
 * --dangerously-skip-permissions. A question in words nobody here knows also takes the place of
 * the box, so it is refused as well. Never sends keys into a modal, or onto someone's draft.
 * `pane` is captured with escapes.
 */
export function decideClear(args: {
  pane: string | null
  idleMs: number
  thresholdMs: number
  /** False: the session has had no turn since our last clear, so it is empty already.
   *  Unknown counts as true: a clear too many costs a keystroke, one too few a full context. */
  turnSinceClear?: boolean
  /** False: another agent tool (BOT_HARNESS) runs in the pane, which draws no input box to look for. */
  claudeCode?: boolean
  /** The turn hooks say a turn is open (turn.ts turnOpenNow). */
  turnOpen?: boolean
}): ClearDecision {
  const { pane, idleMs, thresholdMs, turnSinceClear = true, claudeCode = true, turnOpen } = args
  if (thresholdMs <= 0) return { clear: false, reason: 'disabled' }
  const free = lookAt(pane).typable({ claudeCode, turnOpen })
  if (free !== 'free') return { clear: false, reason: free }
  if (idleMs < thresholdMs) return { clear: false, reason: 'not-idle-yet' }
  if (!turnSinceClear) return { clear: false, reason: 'already-clear' }
  return { clear: true, reason: 'idle', action: 'clear' }
}

/**
 * Pure: what the transcript adds to the marker. `lastTurnMs` is the newest assistant turn
 * (null = unknown), `clearedMs` our last clear (null = none yet). A turn the once-a-minute
 * screen never saw still counts as activity, and no turn since the clear means nothing to clear.
 */
export function idleFacts(o: { now: number; markerMs: number; lastTurnMs: number | null; clearedMs: number | null }): {
  idleMs: number
  turnSinceClear: boolean
} {
  const lastActive = Math.max(o.markerMs, o.lastTurnMs ?? 0)
  const turnSinceClear = o.clearedMs === null || o.lastTurnMs === null || o.lastTurnMs > o.clearedMs
  return { idleMs: o.now - lastActive, turnSinceClear }
}

/**
 * Pure: what to believe about the transcript right after a `/compact`. Compaction writes records of
 * its own (the summary, and an assistant record carrying the whole old context as its usage), so
 * until a REAL inbound message arrives after it, nothing in the transcript counts as activity or as
 * the context size: the session is already compacted. After one, the newest assistant turn counts,
 * but its size only if it answers that message.
 */
export function afterCompact(o: { clearedMs: number; inboundMs: number | null; turnMs: number | null; tokens: number | null }): {
  turnSinceClear: boolean
  lastTurnMs: number | null
  tokens: number | null
} {
  if (o.inboundMs === null || o.inboundMs <= o.clearedMs) return { turnSinceClear: false, lastTurnMs: null, tokens: null }
  const answered = o.turnMs !== null && o.turnMs >= o.inboundMs
  return { turnSinceClear: true, lastTurnMs: Math.max(o.inboundMs, o.turnMs ?? 0), tokens: answered ? o.tokens : null }
}

/** When we last sent `/clear`, in ms, as its content: the marker's mtime is touched by more than the clear. */
function clearedPath(ctx: BotContext): string {
  return join(ctx.botDir, '.watchdog', 'idle-cleared')
}

/** When the save prompt was last sent, in ms, as its content. */
function savedPath(ctx: BotContext): string {
  return join(ctx.botDir, '.watchdog', 'idle-saved')
}

/** Holds the reason idle-clear last held back for, so it is logged once (type-held.ts). */
function heldPath(ctx: BotContext): string {
  return join(ctx.botDir, '.watchdog', 'idle-clear-held')
}

async function readMarkerMs(path: string): Promise<number | null> {
  try {
    return (await stat(path)).mtimeMs
  } catch {
    return null
  }
}

/** The last idle action as written: `<ms>` (a clear, as older versions wrote it) or `<ms> compact`. */
async function readCleared(path: string): Promise<{ ms: number; action: IdleAction } | null> {
  try {
    const [first, second] = (await readFile(path, 'utf8')).trim().split(/\s+/)
    const ms = Number(first)
    return Number.isFinite(ms) && ms > 0 ? { ms, action: second === 'compact' ? 'compact' : 'clear' } : null
  } catch {
    return null
  }
}

function newestTurn(ctx: BotContext): { ms: number | null; contextTokens: number | null } {
  const turn = findNewestAssistantTurn(ctx.botDir, providerProjectsRoot(ctx.provider) ?? projectsRoot())
  const ms = turn ? Date.parse(turn.ts) : NaN
  return { ms: Number.isFinite(ms) ? ms : null, contextTokens: turn?.contextTokens ?? null }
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
  // With escapes: the input box's placeholder is told from a draft by its dim (prompt-detect.ts).
  const pane = await capturePane(ctx.tmuxSession, { escapes: true })
  const markerMs = await readMarkerMs(path)
  if (markerMs === null) {
    // First run — start the clock rather than clearing something we've never observed.
    await touchMarker(path)
    return { clear: false, reason: 'not-idle-yet' }
  }

  const saveOn = saveBeforeClearOn(ctx.raw.IDLE_SAVE_BEFORE_CLEAR)
  const savedMs = saveOn ? (await readCleared(savedPath(ctx)))?.ms ?? null : null
  const clearedAt = (await readCleared(clearedPath(ctx)))?.ms ?? null
  // A save sent and no real activity since: the save turn is not activity, so it must not restart the idle clock.
  const pending = savePending({ savedMs, clearedMs: clearedAt, markerMs })

  let idleMs = now - markerMs
  let size = ''
  const claudeCode = drawsInputBox(ctx)
  const turnOpen = turnOpenNow(providerStateDir(ctx.seeyouraiHome, ctx.botName))
  let decision = decideClear({ pane, idleMs, thresholdMs, claudeCode, turnOpen })
  // The pane and the marker say idle: only now read the transcript (a few stats and a tail).
  if (decision.clear) {
    let turn = newestTurn(ctx)
    const cleared = await readCleared(clearedPath(ctx))
    let quietSinceCompact = false
    if (cleared?.action === 'compact') {
      const a = afterCompact({ clearedMs: cleared.ms, inboundMs: findNewestInboundMs(ctx.botDir, providerProjectsRoot(ctx.provider) ?? projectsRoot()), turnMs: turn.ms, tokens: turn.contextTokens })
      turn = { ms: a.lastTurnMs, contextTokens: a.tokens }
      quietSinceCompact = !a.turnSinceClear
    }
    // Nothing real since a compact: its own records are not activity, and there is nothing to compact again.
    const facts = { ...idleFacts({ now, markerMs, lastTurnMs: pending ? null : turn.ms, clearedMs: cleared?.ms ?? null }), ...(quietSinceCompact ? { turnSinceClear: false } : {}) }
    idleMs = facts.idleMs
    decision = decideClear({ pane, thresholdMs, claudeCode, turnOpen, ...facts })
    if (decision.clear) {
      const compactAt = compactTokensOf(ctx.raw.IDLE_COMPACT_TOKENS)
      decision = { ...decision, action: idleAction(turn.contextTokens, compactAt) }
      size = turn.contextTokens === null ? 'size unknown' : `context ${turn.contextTokens} tokens, compact from ${compactAt}`
    }
  }

  if (!decision.clear) {
    // Busy, blocked or a draft means the session is doing something: reset the clock so
    // the idle window is measured from the END of activity, not its start.
    // (Not while the save turn runs: that would start the idle clock over.)
    if (!pending && (decision.reason === 'busy' || decision.reason === 'blocked' || decision.reason === 'draft')) await touchMarker(path)
    // Not at its input box: said once, not every minute. Nothing is typed; the next tick looks again.
    if (decision.reason === 'blocked' && firstHold(heldPath(ctx), 'blocked')) await log(`idle-clear held, nothing typed: ${whyNotTypable('blocked')}`)
    // Held for no input box: the tick tells the owner if it lasts on a still screen (no-input-box.ts).
    if (decision.reason === 'blocked' && claudeCode) noteNoBox(ctx.stateDir, 'idle-clear', now)
    if (decision.reason !== 'blocked') holdOver(heldPath(ctx))
    return decision
  }
  holdOver(heldPath(ctx))

  const action = decision.action
  const step = saveStep({ enabled: saveOn, hasMemory: existsSync(ctx.memoryDir), claudeCode, pending, paneFree: true, now, savedMs })
  const saving = step === 'save'
  const input = inputOf(ctx)
  /** False: it was not at its empty input box after all, and nothing was typed. */
  const clear = async (): Promise<boolean> => {
    const idleMin = Math.round(idleMs / 60_000)
    const cmd = saving ? SAVE_PROMPT : `/${action}`
    const ran = pending && saveRanLong(savedMs, now) ? ', save turn ran over 10m' : ''
    await log(saving
      ? `idle ${idleMin}m ≥ ${minutes}m (${size}) — asking the agent to save notes before /${action}, tmux(${ctx.tmuxSession})`
      : `idle ${idleMin}m ≥ ${minutes}m (${size}${ran}) — sending ${cmd} to tmux(${ctx.tmuxSession})`)
    if (saving) {
      const typed = await input.typeHeld(SAVE_PROMPT, { what: 'the idle check\'s prompt to save notes' })
      if (typed === 'stuck') await log('the prompt to save notes was typed into its input box but not submitted: Enter is pressed again at the next tick')
      return typed === 'sent' || typed === 'stuck'
    }
    await sendKeysLiteral(ctx.tmuxSession, cmd)
    await sendEnter(ctx.tmuxSession)
    return true
  }
  // Look again right before typing: reading the transcript took a moment, and a question can open at any time.
  const outcome = await input.hold(async () => {
    const screen = await capturePane(ctx.tmuxSession, { escapes: true })
    if (typeWithCare(ctx)) {
      // A provider bot runs with permission prompts on (as in schedules/run.ts): only
      // its empty input box is safe to type at, and not every dialog is a known one.
      if (lookAt(screen).box.state !== 'ready' || input.pasteMayStillCome() || (await input.turnRunning(screen ?? ''))) return 'blocked' as const
    } else {
      const again = lookAt(screen).typable({ claudeCode, turnOpen: turnOpenNow(providerStateDir(ctx.seeyouraiHome, ctx.botName)) })
      if (again !== 'free') return again
    }
    return (await clear()) ? ('typed' as const) : ('blocked' as const)
  })
  if (outcome !== 'typed') {
    if (!pending) await touchMarker(path)
    return { clear: false, reason: outcome ?? 'busy' }
  }
  if (saving) {
    // The marker stays: the save is not activity, and the clear follows on a later free tick.
    await writeFile(savedPath(ctx), `${now}\n`).catch(() => {})
    return { clear: false, reason: 'saving' }
  }
  await touchMarker(path)
  await writeFile(clearedPath(ctx), `${now}${action === 'compact' ? ' compact' : ''}\n`).catch(() => {})
  return decision
}
