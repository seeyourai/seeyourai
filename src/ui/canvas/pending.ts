// A tap on a canvas Button, until the bot answers, as pure rules (no DOM, no clock of their own: `now` is passed in).
//   a tap starts a wait; while it lasts every Button is off, so a second tap sends nothing
//   the wait ends when the canvas changes (a newer rev or a new epoch: the bot answered) or after PENDING_MS
//   the words the page shows meanwhile

/** How long the page waits for the bot to change the canvas before it says so and lets the person tap again. */
export const PENDING_MS = 60_000

/** A tap that was sent: when, the canvas it was sent from, the Button, and its words (null when unknown). */
export interface Pending { at: number; rev: number; epoch: number; componentId: string; label: string | null }
export type PendingPhase = 'idle' | 'waiting' | 'timed-out'

export const startPending = (at: number, rev: number, epoch: number, componentId: string, label: string | null): Pending => ({ at, rev, epoch, componentId, label })

/** Idle with no tap or once the canvas has changed since; waiting for PENDING_MS; timed-out after that. */
export function pendingPhase(p: Pending | null, rev: number, epoch: number, now: number): PendingPhase {
  if (!p || rev !== p.rev || epoch !== p.epoch) return 'idle'
  return now - p.at < PENDING_MS ? 'waiting' : 'timed-out'
}

/** A tap goes through only when none is waiting. */
export const canTap = (p: Pending | null, rev: number, epoch: number, now: number): boolean => pendingPhase(p, rev, epoch, now) !== 'waiting'

/** The status line: the Button's own words, never the event's name. Null when there is nothing to say. */
export function pendingLine(phase: PendingPhase, p: Pending | null, bot: string): string | null {
  if (phase === 'waiting') return `${p?.label ? `Sent: "${p.label}"` : 'Sent your tap'} · waiting for ${bot}…`
  if (phase === 'timed-out') return 'No answer yet. You can tap again.'
  return null
}
