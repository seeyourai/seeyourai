// A relayed permission prompt that the agent's screen shows is no longer asked. The transcript
// (permission-reconcile.ts) is the exact record and is read first; this is for what it cannot
// match (an input it cannot pair with a call, a session that wrote nothing yet). Claude Code's
// dialog takes the place of its input box while any question waits, so a screen that POSITIVELY
// shows the input box and no dialog (lib/bot/pane-prompt.ts noQuestionOpen), on CLEAR_LOOKS looks
// in a row, says no prompt of that session waits. Then each prompt still `pending` that was asked
// PROMPT_GRACE_MS or more before the first of those looks is closed as `gone`.
//
// Fail-safe: no screen, a screen it cannot read, or any dialog on it closes nothing and starts the
// count again. A prompt answered here but not handed over yet (`answered`) is the channel's to
// finish and is never closed by the screen. Nothing is typed into the pane.
//
// The daemon's feed watch and the chat's GET both call it; they share the count (one per file).

import { join } from 'path'
import { noQuestionOpen } from '../bot/pane-prompt.ts'
import { appendPermissionLine, foldedFile, PERMISSIONS_FILE, type PermissionRecord } from './permission-log.ts'

/** The screen is looked at no more often than this for one agent. */
export const CLEAR_PANE_MS = 3_000
/** A prompt this young is never closed by the screen: its dialog may not be drawn yet. */
export const PROMPT_GRACE_MS = 5_000
/** Looks in a row with no question on the screen before a waiting prompt is closed. */
export const CLEAR_LOOKS = 2

interface Count { last: number; first: number; looks: number }
const counts = new Map<string, Count>()

/** Forget every count (tests). */
export function resetScreenCounts(): void { counts.clear() }

/**
 * Close what the screen shows is no longer asked; returns the records as they are after. `pane`
 * reads the agent's screen (with escapes), null when it has none. Never throws.
 */
export async function closeIfScreenClear(chatDir: string, records: PermissionRecord[], pane: () => Promise<string | null>, o: { now?: () => number; everyMs?: number } = {}): Promise<PermissionRecord[]> {
  const file = join(chatDir, PERMISSIONS_FILE)
  const now = o.now ?? Date.now
  const pending = records.filter(r => r.state === 'pending')
  if (!pending.length) { counts.delete(file); return records }
  const c = counts.get(file)
  if (c && now() - c.last < (o.everyMs ?? CLEAR_PANE_MS)) return records
  let screen: string | null = null
  try { screen = await pane() } catch { /* no screen */ }
  if (!noQuestionOpen(screen)) { counts.set(file, { last: now(), first: 0, looks: 0 }); return records }
  const next: Count = c && c.looks > 0 ? { last: now(), first: c.first, looks: c.looks + 1 } : { last: now(), first: now(), looks: 1 }
  counts.set(file, next)
  if (next.looks < CLEAR_LOOKS) return records
  const gone = pending.filter(r => Date.parse(r.askedAt) <= next.first - PROMPT_GRACE_MS)
  if (!gone.length) return records
  try {
    // Read again just before writing: an answer that came in meanwhile is left as it is.
    const fresh = new Map(foldedFile(file).map(r => [r.pid, r]))
    const at = new Date(now()).toISOString()
    for (const r of gone) if (fresh.get(r.pid)?.state === 'pending') appendPermissionLine(file, { t: 'closed', pid: r.pid, reason: 'gone', at })
    return foldedFile(file)
  } catch {
    return records
  }
}
