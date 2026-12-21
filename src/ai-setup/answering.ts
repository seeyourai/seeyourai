// Is this bot's Claude ANSWERING? Pure logic; the I/O is in ai-setup/answering-check.ts.
//
// A logged-out bot looks healthy: the process lives, the pane responds, ticks run, and any
// alert that goes through Claude is logged out too. The one witness is the transcript, where
// each failed turn is a `type:"assistant"` line with an `error` field and
// `isApiErrorMessage: true`.
//
// Detection is STRUCTURAL ONLY. A text match on "Login expired" or "authentication_failed"
// fires on every note and grep that mentions those strings.

import { SIGN_IN_LINE } from './sign-in.ts'
import type { AssistantTurn } from '../lib/claude/assistant-turn.ts'
import { type AlertClock, alertClock, formatLocal, isQuietHours } from '../lib/core/alert-clock.ts'

export type AuthStatus =
  | { kind: 'unknown' } // no transcript / no assistant turn found
  | { kind: 'ok'; ts: string }
  | { kind: 'broken'; errorKind: string; ts: string; key: string; text: string }

export function statusFromTurn(turn: AssistantTurn | null): AuthStatus {
  if (!turn) return { kind: 'unknown' }
  if (!turn.error) return { kind: 'ok', ts: turn.ts }
  return { kind: 'broken', errorKind: turn.error, ts: turn.ts, key: turn.uuid ?? turn.ts, text: turn.text }
}


export interface Outage {
  /** Identity of the first error turn observed in this outage (uuid, else ts). */
  key: string
  kind: string
  /** ISO ts of the first error turn observed — the outage start. */
  start: string
  text: string
  /** The outage alert has been delivered. */
  alerted: boolean
  /** Already in progress on the very first run: never announced, no recovery ping. */
  seeded?: boolean
}

export interface PendingRecovery {
  kind: string
  start: string
  recoveredAt: string
}

export interface AuthState {
  v: 1
  outage: Outage | null
  pendingRecovery: PendingRecovery | null
  /** Retained through an early successful turn so the same reset window is announced only once. */
  usageLimit?: Outage & { resetsAt: string | null; chatAlerted: boolean }
}

const EMPTY_STATE: AuthState = { v: 1, outage: null, pendingRecovery: null }

export interface Decision {
  /** Message to deliver to the operator, or null for none. */
  message: string | null
  /** State to persist if `message` is null or was delivered. */
  next: AuthState
  /** State to persist if `message` failed to deliver (so the next tick retries). */
  ifUnsent: AuthState
  reason:
    | 'seed'
    | 'seed-broken'
    | 'unknown'
    | 'healthy'
    | 'alert'
    | 'hold-alert'
    | 'already-alerted'
    | 'relapse'
    | 'recover'
    | 'hold-recovery'
    | 'recovered-unannounced'
}

function snippet(text: string, max = 80): string {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max)}…` : one
}

export interface Who {
  botName: string
  tmuxSession: string
  /** A provider bot's endpoint (harness/claude-code/local-model.ts): it has no Claude login to renew. */
  endpoint?: string
}

export function outageMessage(who: Who, o: Pick<Outage, 'kind' | 'start' | 'text'>, clock: AlertClock = alertClock()): string {
  const since = formatLocal(o.start, clock)
  const last = `Last reply: "${snippet(o.text)}"`
  if (who.endpoint) {
    return (
      `⚠️ ${who.botName}: its model endpoint ${who.endpoint} is failing (${o.kind}) since ${since}. Every turn is failing. The other agents are not affected.\n` +
      `${last}\n` +
      `Check the endpoint, then: tmux attach -t ${who.tmuxSession}.`
    )
  }
  if (o.kind === 'authentication_failed') {
    return (
      `🔴 ${who.botName}: Claude LOGIN EXPIRED since ${since}. Every message and scheduled task is failing.\n` +
      `${last}\n` +
      `Fix: ${SIGN_IN_LINE}; then restart each agent (seeyourai agent restart ${who.botName}). All agents share one login, so the others are probably down too.`
    )
  }
  if (o.kind === 'rate_limit') {
    return (
      `⚠️ ${who.botName}: Claude plan/usage limit hit since ${since}. Messages and scheduled tasks are failing until the limit resets.\n` +
      `${last}\n` +
      `It clears on its own at the reset; no /login needed.`
    )
  }
  return (
    `⚠️ ${who.botName}: Claude API error (${o.kind}) since ${since}. Every turn is failing.\n` +
    `${last}\n` +
    `Check: tmux attach -t ${who.tmuxSession}.`
  )
}

function kindLabel(kind: string): string {
  if (kind === 'authentication_failed') return 'login expired'
  if (kind === 'rate_limit') return 'usage limit'
  return `API error (${kind})`
}

export function recoveryMessage(who: Who, r: PendingRecovery, clock: AlertClock = alertClock()): string {
  return `✅ ${who.botName} is answering again (first good turn ${formatLocal(r.recoveredAt, clock)}; ${who.endpoint ? `model endpoint error (${r.kind})` : kindLabel(r.kind)} since ${formatLocal(r.start, clock)}).`
}

/**
 * The whole policy, pure.
 *
 * - First run (state === null): an outage in progress is recorded as `seeded` and never
 *   announced. No other age rule: a cutoff plus the quiet hours would never announce an
 *   outage that starts in the evening and lasts the night.
 * - One alert per outage: an unbroken run of error turns of one kind. Another kind is a new
 *   outage.
 * - Quiet hours HOLD a message; it goes out on the first tick after them if still true.
 * - Recovery: one message, only for an announced outage. Broken again with the same kind
 *   while it is held: it is dropped and the outage continues. Another kind drops it and is
 *   announced.
 * - An outage that recovers before its alert was sent is dropped without a message.
 */
export function decide(state: AuthState | null, status: AuthStatus, now: Date, who: Who, clock: AlertClock = alertClock()): Decision {
  const quiet = isQuietHours(now, clock)
  const none = (next: AuthState, reason: Decision['reason']): Decision => ({ message: null, next, ifUnsent: next, reason })

  if (state === null) {
    if (status.kind === 'broken') {
      return none(
        {
          v: 1,
          outage: { key: status.key, kind: status.errorKind, start: status.ts, text: status.text, alerted: false, seeded: true },
          pendingRecovery: null,
        },
        'seed-broken',
      )
    }
    return none({ ...EMPTY_STATE }, 'seed')
  }

  if (status.kind === 'unknown') return none(state, 'unknown')

  if (status.kind === 'ok') {
    const o = state.outage
    if (o) {
      if (!o.alerted || o.seeded) return none({ v: 1, outage: null, pendingRecovery: null }, 'recovered-unannounced')
      const pending: PendingRecovery = { kind: o.kind, start: o.start, recoveredAt: status.ts }
      const held: AuthState = { v: 1, outage: null, pendingRecovery: pending }
      if (quiet) return none(held, 'hold-recovery')
      return { message: recoveryMessage(who, pending, clock), next: { ...EMPTY_STATE }, ifUnsent: held, reason: 'recover' }
    }
    if (state.pendingRecovery) {
      if (quiet) return none(state, 'hold-recovery')
      return { message: recoveryMessage(who, state.pendingRecovery, clock), next: { ...EMPTY_STATE }, ifUnsent: state, reason: 'recover' }
    }
    return none(state, 'healthy')
  }

  // status.kind === 'broken'
  let outage = state.outage
  if (outage && outage.kind !== status.errorKind) outage = null // a different failure: new outage
  if (!outage) {
    const p = state.pendingRecovery
    if (p && p.kind === status.errorKind) {
      // Broke again before the held recovery went out: the announced outage continues.
      return none(
        { v: 1, outage: { key: status.key, kind: p.kind, start: p.start, text: status.text, alerted: true }, pendingRecovery: null },
        'relapse',
      )
    }
    outage = { key: status.key, kind: status.errorKind, start: status.ts, text: status.text, alerted: false }
  }

  if (outage.alerted || outage.seeded) return none({ v: 1, outage, pendingRecovery: null }, 'already-alerted')

  // Not yet announced (possibly held). The text stays the first observed error's,
  // so a held outage's state is stable tick to tick.
  const unsent: AuthState = { v: 1, outage, pendingRecovery: null }
  if (quiet) return none(unsent, 'hold-alert')
  return {
    message: outageMessage(who, unsent.outage!, clock),
    next: { v: 1, outage: { ...unsent.outage!, alerted: true }, pendingRecovery: null },
    ifUnsent: unsent,
    reason: 'alert',
  }
}

/** Per-bot opt-out: AUTH_WATCH=off (also 0/false/no). Default ON. */
export function authWatchEnabled(raw: Record<string, string | undefined>): boolean {
  const v = (raw.AUTH_WATCH ?? '').trim().toLowerCase()
  return !['off', '0', 'false', 'no'].includes(v)
}
