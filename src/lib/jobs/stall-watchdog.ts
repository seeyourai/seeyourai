// Stall watchdog for a clone in a tmux pane. A clone can stop on a permission prompt, a folder-trust dialog
// or a login screen that nobody sees. This reads the pane and says what it waits on, and after a grace
// period says the run has failed. It never types into a pane and never answers a prompt.

import { analyzePrompt, inputBoxState, looksBlockedOnPrompt, type PromptKind } from '../bot/prompt-detect.ts'

export type StallKind = PromptKind | 'login'
export type StallState = { kind: StallKind; since: number }
export type StallVerdict =
  | { state: 'running' }
  | { state: 'waiting'; kind: StallKind; since: number }
  | { state: 'fail'; kind: StallKind; since: number; reason: string }

/** How long a waiting screen may stay before the run fails. */
export const STALL_GRACE_MS = 60_000

/** Prompts the owner can answer for a clone (it is interactive: its pane is on the dashboard's terminal page) wait longer. */
export const ANSWERABLE_GRACE_MS = 15 * 60_000
const ANSWERABLE: ReadonlySet<StallKind> = new Set<StallKind>(['tool-permission', 'mcp-approval', 'computer-use-access', 'browser-connect'])

/** How long this kind of wait may stay: a prompt the owner can answer gets at least ANSWERABLE_GRACE_MS, anything else `graceMs`. */
export function graceFor(kind: StallKind, graceMs = STALL_GRACE_MS): number {
  return ANSWERABLE.has(kind) ? Math.max(graceMs, ANSWERABLE_GRACE_MS) : graceMs
}

const LOGIN = /Select login method|Please run \/login|Not logged in|Invalid API key|Paste code here if prompted|Sign in to (your )?(Anthropic|Claude)|Press Enter to (log ?in|sign ?in)/i

/** How many non-blank lines at the bottom of the screen count as "the screen now". */
const TAIL_LINES = 12
const tailOf = (pane: string): string => pane.split('\n').filter(l => l.trim()).slice(-TAIL_LINES).join('\n')

/**
 * What the screen waits on, or null when it is not waiting. Only the bottom of the screen is read: login words in the
 * scrollback, in a file the clone printed or in a quoted error are not a login screen. Claude Code's idle input box on
 * screen means the clone is at its own prompt, and a question in its reply above it is the clone talking. The
 * feedback survey is never a stall. A login screen is checked before a dialog: nobody watching can answer it.
 */
export function classifyPane(pane: string): StallKind | null {
  const tail = tailOf(pane)
  if (/How is Claude doing this session/i.test(tail) && analyzePrompt(tail).kind === 'feedback') return null
  if (inputBoxState(pane) !== 'absent') return null
  if (LOGIN.test(tail)) return 'login'
  if (!looksBlockedOnPrompt(tail)) return null
  const kind = analyzePrompt(tail).kind
  return kind === 'feedback' ? null : kind
}

/**
 * Pure step: the pane now, what was seen before, the time. A different kind of wait starts the clock again;
 * a screen that is not waiting clears it. Login fails at once; a prompt the owner can answer fails after `graceFor` (at least 15 minutes); any other wait after `graceMs`.
 */
export function checkStall(pane: string, prev: StallState | null, now: number, graceMs = STALL_GRACE_MS): StallVerdict & { next: StallState | null } {
  const kind = classifyPane(pane)
  if (!kind) return { state: 'running', next: null }
  const since = prev && prev.kind === kind ? prev.since : now
  const next = { kind, since }
  if (kind === 'login') return { state: 'fail', kind, since, reason: 'stalled on login', next }
  if (now - since >= graceFor(kind, graceMs)) return { state: 'fail', kind, since, reason: `stalled on ${kind}`, next }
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
