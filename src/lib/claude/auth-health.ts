// Is this bot's Claude ANSWERING? Pure logic; the I/O is in commands/auth-health-check.ts.
//
// A logged-out bot looks healthy: the process lives, the pane responds, ticks run, and any
// alert that goes through Claude is logged out too. The one witness is the transcript, where
// each failed turn is a `type:"assistant"` line with an `error` field and
// `isApiErrorMessage: true`.
//
// Detection is STRUCTURAL ONLY. A text match on "Login expired" or "authentication_failed"
// fires on every note and grep that mentions those strings.

import { SIGN_IN_LINE } from './sign-in.ts'

export interface AssistantTurn {
  /** ISO timestamp of the record. */
  ts: string
  /** Record uuid when present — the error turn's identity. */
  uuid?: string
  /** The error kind (`authentication_failed`, `rate_limit`, ...) or null if the turn succeeded. */
  error: string | null
  /** First text content of the turn, for the alert body. */
  text: string
  /** Size of the context this turn was answered with: input + cache read + cache write tokens. Absent or 0 = unknown. */
  contextTokens?: number
}

/** One parsed transcript record -> an assistant turn, or null if it isn't one. */
export function assistantTurnFromRecord(rec: unknown): AssistantTurn | null {
  if (!rec || typeof rec !== 'object') return null
  const r = rec as Record<string, unknown>
  if (r.type !== 'assistant') return null
  if (typeof r.timestamp !== 'string' || !r.timestamp) return null
  let error: string | null = null
  if (typeof r.error === 'string' && r.error) error = r.error
  else if (r.error) error = 'api_error' // set, but not a string — still an error turn
  else if (r.isApiErrorMessage === true) error = 'api_error'
  let text = ''
  const content = (r.message as { content?: unknown } | undefined)?.content
  if (Array.isArray(content)) {
    text = content
      .map(c => (c && typeof c === 'object' && typeof (c as { text?: unknown }).text === 'string' ? (c as { text: string }).text : ''))
      .filter(Boolean)
      .join(' ')
  } else if (typeof content === 'string') {
    text = content
  }
  const u = (r.message as { usage?: Record<string, unknown> } | undefined)?.usage
  const num = (k: string) => (u && typeof u[k] === 'number' && Number.isFinite(u[k] as number) ? (u[k] as number) : 0)
  const contextTokens = num('input_tokens') + num('cache_read_input_tokens') + num('cache_creation_input_tokens')
  return { ts: r.timestamp, uuid: typeof r.uuid === 'string' ? r.uuid : undefined, error, text, ...(contextTokens > 0 && !error ? { contextTokens } : {}) }
}

/**
 * The newest assistant turn in a chunk of JSONL, scanning backwards. `truncated`: the chunk
 * starts mid-file, so its first line is dropped. `<synthetic>`-model lines, which
 * observed-model.ts skips, are the error turns wanted here.
 */
export function newestAssistantTurn(chunk: string, truncated: boolean): AssistantTurn | null {
  const lines = chunk.split('\n')
  if (truncated) lines.shift()
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!
    // Cheap gate on the record-type VALUE only, never on error text. A line that
    // passes is parsed and checked structurally below.
    if (!line.includes('"assistant"')) continue
    let rec: unknown
    try {
      rec = JSON.parse(line)
    } catch {
      continue // partial line (file being appended to live)
    }
    const turn = assistantTurnFromRecord(rec)
    if (turn) return turn
  }
  return null
}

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

/** Which clock alerts are written in, and when they are held. */
export interface AlertClock {
  /** IANA zone, e.g. "Europe/Berlin". */
  timeZone: string
  /** Minutes after local midnight. Start is inclusive, end exclusive; equal = never quiet. */
  quietStartMin: number
  quietEndMin: number
}

const DEFAULT_QUIET: readonly [number, number] = [22 * 60, 7 * 60]

function validZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** "22:00-07:00" -> minutes; "off" -> never quiet; anything else -> null. */
function parseQuietHours(v: string): readonly [number, number] | null {
  if (['off', 'none', '0', 'false', 'no'].includes(v.toLowerCase())) return [0, 0]
  const m = /^([01]?\d|2[0-3]):([0-5]\d)\s*-\s*([01]?\d|2[0-3]):([0-5]\d)$/.exec(v)
  if (!m) return null
  return [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])]
}

/** The alert clock from a bot's env: ALERT_TIMEZONE (IANA, default the host's) and
 *  ALERT_QUIET_HOURS ("22:00-07:00", the default, or "off"). A bad value falls back to its
 *  default: a typo must not silence or crash the alerts. */
export function alertClock(raw: Record<string, string | undefined> = {}): AlertClock {
  const tz = (raw.ALERT_TIMEZONE ?? '').trim()
  const timeZone = tz && validZone(tz) ? tz : Intl.DateTimeFormat().resolvedOptions().timeZone
  const [quietStartMin, quietEndMin] = parseQuietHours((raw.ALERT_QUIET_HOURS ?? '').trim()) ?? DEFAULT_QUIET
  return { timeZone, quietStartMin, quietEndMin }
}

function localParts(d: Date, timeZone: string): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d)
  const out: Record<string, string> = {}
  for (const p of parts) out[p.type] = p.value
  return out
}

export function isQuietHours(now: Date, clock: AlertClock = alertClock()): boolean {
  const p = localParts(now, clock.timeZone)
  const m = Number(p.hour) * 60 + Number(p.minute)
  const { quietStartMin: s, quietEndMin: e } = clock
  if (s === e) return false
  return s < e ? m >= s && m < e : m >= s || m < e // the second form wraps past midnight
}

/** "Sun 1/11 10:20am MT" on the alert clock. Unparseable input keeps its text. */
export function formatLocal(iso: string, clock: AlertClock = alertClock()): string {
  const d = new Date(iso)
  const label = zoneLabel(Number.isNaN(d.getTime()) ? new Date() : d, clock.timeZone)
  if (Number.isNaN(d.getTime())) return `${iso} ${label}`
  const p = localParts(d, clock.timeZone)
  const h24 = Number(p.hour)
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${p.weekday} ${p.month}/${p.day} ${h12}:${p.minute}${h24 < 12 ? 'am' : 'pm'} ${label}`
}

/** Short zone name, e.g. "MT". */
function zoneLabel(d: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortGeneric' }).formatToParts(d)
  return parts.find(p => p.type === 'timeZoneName')?.value ?? timeZone
}

function snippet(text: string, max = 80): string {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max)}…` : one
}

export interface Who {
  botName: string
  tmuxSession: string
  /** A provider bot's endpoint (lib/bot/provider.ts): it has no Claude login to renew. */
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
