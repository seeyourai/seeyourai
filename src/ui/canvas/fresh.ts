// How current a canvas is, as pure rules (no DOM, no clock of their own: `now` is always passed in).
//   its age in words, and when it counts as "may be out of date"
//   the Refresh message the page sends the bot, and how the pane waits for the answer
// The text is the page's own, fixed; what the bot drew never enters it except the title, cleaned.

import { cleanTitle } from '../../lib/channels/task-about.ts'

/** Older than this, the pane says so. */
export const STALE_AFTER_MS = 10 * 60_000
/** After a Refresh, how long the pane waits for a newer canvas before it says "No update yet". */
export const REFRESH_WAIT_MS = 2 * 60_000
/** How often an open page re-reads the clock for the age. */
export const AGE_TICK_MS = 30_000

/** "just now", "7 min ago", "2 h ago", "3 d ago"; null for a time that is not one. */
export function ageLabel(iso: string, now: number): string | null {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return null
  const min = Math.floor(Math.max(0, now - t) / 60_000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h} h ago`
  return `${Math.floor(h / 24)} d ago`
}

export function isStale(iso: string, now: number): boolean {
  const t = Date.parse(iso)
  return Number.isFinite(t) && now - t > STALE_AFTER_MS
}

/** The calm mark, or null while the canvas is recent: "From 2 h ago · may be out of date". */
export function staleMark(iso: string, now: number): string | null {
  const age = ageLabel(iso, now)
  return age && isStale(iso, now) ? `From ${age} · may be out of date` : null
}

const REFRESH_RE = /^\[canvas\] Please refresh the canvas(?: "([^"[\]\r\n]*)")? with current data\.$/

/** The message a Refresh sends. Fixed words; the title is cleaned and capped (task-about.ts), and left out when empty. */
export function refreshMessage(title: string | undefined): string {
  const t = cleanTitle(title ?? '')
  return `[canvas] Please refresh the canvas${t ? ` "${t}"` : ''} with current data.`
}

/** True for exactly the message above (so the chat can draw it as a slim line). */
export const isRefreshMessage = (text: string): boolean => REFRESH_RE.test(text)

/** A Refresh asked for, and what the canvas was then. */
export interface Asked { at: number; rev: number }
export type RefreshPhase = 'idle' | 'updating' | 'no-update'

/** Idle with no ask or once a newer canvas (higher rev) has arrived; updating while it may still come; no-update after REFRESH_WAIT_MS. */
export function refreshPhase(asked: Asked | null, rev: number, now: number): RefreshPhase {
  if (!asked || rev > asked.rev) return 'idle'
  return now - asked.at < REFRESH_WAIT_MS ? 'updating' : 'no-update'
}
