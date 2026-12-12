// Stall watchdog for a clone in a tmux pane. A clone can stop on a permission prompt, a folder-trust dialog
// or a login screen that nobody sees. This reads the pane and says what it waits on, and after a grace
// period says the run has failed. It never types into a pane and never answers a prompt.

import { analyzePrompt, looksBlockedOnPrompt, type PromptKind } from '../bot/prompt-detect.ts'

export type StallKind = PromptKind | 'login'
export type StallState = { kind: StallKind; since: number }
export type StallVerdict =
  | { state: 'running' }
  | { state: 'waiting'; kind: StallKind; since: number }
  | { state: 'fail'; kind: StallKind; since: number; reason: string }

/** How long a waiting screen may stay before the run fails. */
export const STALL_GRACE_MS = 60_000

const LOGIN = /Select login method|Please run \/login|Not logged in|Invalid API key|Paste code here if prompted|Sign in to (your )?(Anthropic|Claude)|Press Enter to (log ?in|sign ?in)/i

/** What the screen waits on, or null when it is not waiting. A login screen is checked first: it cannot be answered by anyone watching. */
export function classifyPane(pane: string): StallKind | null {
  if (LOGIN.test(pane)) return 'login'
  if (!looksBlockedOnPrompt(pane)) return null
  return analyzePrompt(pane).kind
}

/**
 * Pure step: the pane now, what was seen before, the time. A different kind of wait starts the clock again;
 * a screen that is not waiting clears it. Login fails at once; any other wait fails after `graceMs`.
 */
export function checkStall(pane: string, prev: StallState | null, now: number, graceMs = STALL_GRACE_MS): StallVerdict & { next: StallState | null } {
  const kind = classifyPane(pane)
  if (!kind) return { state: 'running', next: null }
  const since = prev && prev.kind === kind ? prev.since : now
  const next = { kind, since }
  if (kind === 'login') return { state: 'fail', kind, since, reason: 'stalled on login', next }
  if (now - since >= graceMs) return { state: 'fail', kind, since, reason: `stalled on ${kind}`, next }
  return { state: 'waiting', kind, since, next }
}

/** Reads a pane. Only reads: there is no way to type through it. null = the pane cannot be seen. */
export interface PaneReader { capture(session: string): Promise<string | null> }

/** One tick: read the pane and check it. A pane that cannot be seen leaves the earlier state as it was. */
export async function stallTick(reader: PaneReader, session: string, prev: StallState | null, now: () => number, graceMs = STALL_GRACE_MS): Promise<StallVerdict & { next: StallState | null }> {
  const pane = await reader.capture(session)
  if (pane === null) return prev ? { state: 'waiting', kind: prev.kind, since: prev.since, next: prev } : { state: 'running', next: null }
  return checkStall(pane, prev, now(), graceMs)
}
