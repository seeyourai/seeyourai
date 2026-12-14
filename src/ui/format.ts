// Pure display formatting, apart from api.ts, which reads `location` and so can't be compiled
// with the tests. Nothing here imports anything; keep it that way.

/** One model's slice of a bot's day (see commands/fleet.ts). */
export interface FleetModelUse {
  model: string
  cost: number
  messages: number
  subCost: number
  subMessages: number
}

// ---------- formatting helpers ----------

export const money = (n: number): string =>
  n >= 100 ? '$' + n.toFixed(0) : n >= 1 ? '$' + n.toFixed(2) : '$' + n.toFixed(3)

export const compact = (n: number): string =>
  n >= 1e9 ? (n / 1e9).toFixed(1) + 'B'
    : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M'
      : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K'
        : String(n)

/** What a card cost, as the chip and `board usage` say it: "$0.42 · 38k tok"; "n/a" when only the tokens are known. */
export const usageLabel = (u: { costUsd: number | null; tokens: number }): string =>
  `${u.costUsd === null ? 'n/a' : u.costUsd > 0 && u.costUsd < 0.01 ? '<$0.01' : money(u.costUsd).replace(/^(\$\d+\.\d\d)0$/, '$1')} · ${u.tokens >= 1e4 && u.tokens < 1e6 ? Math.round(u.tokens / 1e3) + 'k' : compact(u.tokens)} tok`

export const bytes = (n: number | null): string => {
  if (n === null) return ''
  if (n < 1024) return n + ' B'
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB'
  return (n / 1024 / 1024 / 1024).toFixed(1) + ' GB'
}

export const clock = (iso: string): string =>
  new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/** "9:00 AM" or "9:00 AM–5:00 PM" when the run has an end. */
export const clockRange = (iso: string, endIso?: string | null): string =>
  endIso ? `${clock(iso)}–${clock(endIso)}` : clock(iso)

/** Human duration from ms: "820ms", "3.4s", "2m 5s". */
export function dur(ms: number | null): string {
  if (ms === null) return '—'
  if (ms < 1000) return `${Math.round(ms)}ms`
  const s = ms / 1000
  if (s < 60) return `${s.toFixed(1)}s`
  const m = Math.floor(s / 60)
  return `${m}m ${Math.round(s - m * 60)}s`
}

/** The caveats beside an observed model, in priority order, rendered as one `(a · b)`: not
 *  PINNED (no `--model`, so a restart resets it), the flag DISAGREES with what runs, or the
 *  reading is OLD — or from before the bot's current launch (`launchedAt`), when it says
 *  "last run" with its age, however recent: this run has not taken a turn yet. */
export function modelNotes(
  observed: string | null | undefined,
  declared: string | null | undefined,
  observedAt?: string | null,
  now = Date.now(),
  launchedAt?: string | null,
): string[] {
  const notes: string[] = []
  if (observed) {
    // 'system-default' isn't a model, it's the ABSENCE of a --model flag.
    if (!declared || declared === 'system-default') notes.push('system default')
    else if (declared !== observed) notes.push(`declared ${shortModel(declared)}`)
  }
  if (observedAt && observedBeforeLaunch(observedAt, launchedAt)) {
    notes.push(`last run · ${relative(observedAt, now)}`)
    return notes
  }
  const stale = staleAge(observedAt, now)
  if (stale) notes.push(stale)
  return notes
}

/** The observed model was read off a turn from before the bot's current launch, so it is
 *  what the PREVIOUS run used. Unknown either side = false (shown as current, as before). */
export function observedBeforeLaunch(observedAt: string | null | undefined, launchedAt: string | null | undefined): boolean {
  if (!observedAt || !launchedAt) return false
  const seen = Date.parse(observedAt)
  const launched = Date.parse(launchedAt)
  return Number.isFinite(seen) && Number.isFinite(launched) && seen < launched
}

/** Today's model mix as short strings: "opus-5 $8.10 🤖40%". The 🤖 share is the part spent by
 *  SUB-AGENTS, inline because a phone has no hover. "all" when only sub-agents ran it, and
 *  "<1%" rather than a "0%" that reads as a bug. */
export function modelMix(models: FleetModelUse[] | undefined, limit = 3): string[] {
  if (!models?.length) return []
  const out = models.slice(0, limit).map(m => {
    // An unpriced model ran real turns at $0: show the turns.
    const amount = m.cost >= 0.005 ? money(m.cost) : `${m.messages} turn${m.messages === 1 ? '' : 's'}`
    return `${shortModel(m.model)} ${amount}${subShare(m)}`
  })
  const rest = models.length - out.length
  return rest > 0 ? [...out, `+${rest} more`] : out
}

/** The "🤖40%" / "🤖all" suffix, or '' when no sub-agent ran on this model. */
function subShare(m: FleetModelUse): string {
  if (!m.subMessages) return ''
  // The share of cost, or of turns when there is no cost.
  const share = m.cost >= 0.005 ? m.subCost / m.cost : m.subMessages / Math.max(1, m.messages)
  // Thin space after the emoji: glyph metrics vary by platform and "🤖52%" sets
  // the digits hard against the robot's edge on macOS, which reads as one word.
  if (share >= 0.995) return ' 🤖\u2009all'
  const pct = share < 0.01 ? '<1' : String(Math.round(share * 100))
  return ` 🤖\u2009${pct}%`
}

/** How old an observed reading is, or null while it is fresh. It comes from the bot's last
 *  turn, so a `/model` switch on an idle bot doesn't show until its next one: the lag can't
 *  be removed, only shown. Inline, because a phone has no hover. */
function staleAge(iso: string | null | undefined, now = Date.now(), thresholdMs = 5 * 60_000): string | null {
  if (!iso) return null
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return null
  if (now - t < thresholdMs) return null
  return relative(iso, now)
}

/** "in 4m" / "3h ago" — direction-aware, so one helper covers next-run and log age. */
export function relative(iso: string, now = Date.now()): string {
  const delta = new Date(iso).getTime() - now
  const ahead = delta >= 0
  let s = Math.round(Math.abs(delta) / 1000)
  const d = Math.floor(s / 86400); s -= d * 86400
  const h = Math.floor(s / 3600); s -= h * 3600
  const m = Math.floor(s / 60)
  const body = d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m` : 'now'
  if (body === 'now') return 'now'
  return ahead ? `in ${body}` : `${body} ago`
}

export const shortModel = (m: string | null): string =>
  !m ? 'default' : String(m).replace(/^claude-/, '').replace(/-\d{8}$/, '')

// --- schedule runs (GET /api/schedules/runs, lib/bot/schedule-history.ts) ---

/** How a run went. `checked` and `check-error` come from a `when:` check, which pastes nothing. */
export type RunOutcome = 'ran' | 'running' | 'no-reply' | 'error' | 'missed' | 'checked' | 'check-error' | 'check-waiting'
export interface RunView {
  outcome: RunOutcome
  at: string
  due?: string
  durationMs?: number
  error?: string
  errorKind?: string
  way?: 'typed' | 'channel'
  /** Check output, relative to the seeyourai home. */
  payload?: string
  /** The id the payload link asks for. */
  payloadId?: string
}
export interface RunTally {
  ran: number
  running: number
  noReply: number
  error: number
  missed: number
  /** Left out when zero. Not part of "of N ran". */
  checked?: number
  /** Left out when zero. A check that could not finish; it counts as not ran. */
  checkError?: number
  /** Left out when zero. A check waiting for the owner's OK. */
  checkWaiting?: number
}

/** "2m 14s", "45s", "1h 3m". */
export function took(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

/** One run in plain words, with its mark and its colour. */
export function describeRunView(r: RunView, now = Date.now()): { mark: string; tone: string; text: string } {
  const ago = relative(r.at, now)
  switch (r.outcome) {
    case 'ran': return { mark: '✓', tone: 'ok', text: `ran ${ago}${r.durationMs !== undefined ? ` · took ${took(r.durationMs)}` : ''}` }
    case 'running': return { mark: '…', tone: '', text: `running now · started ${ago}` }
    case 'no-reply': return { mark: '⚠', tone: 'warn', text: `no reply · sent ${ago}` }
    case 'error': return { mark: '✕', tone: 'err', text: `error: ${r.error ?? 'unknown'} · ${ago}` }
    case 'missed': return { mark: '○', tone: 'warn', text: `missed · was due ${ago}` }
    case 'checked': return { mark: '–', tone: '', text: `checked, nothing new · ${ago}` }
    case 'check-error': return { mark: '✕', tone: 'err', text: `check error: ${r.error ?? 'the check failed'} · ${ago}` }
    case 'check-waiting': return { mark: '⏸', tone: 'warn', text: `check waiting for your OK · ${ago}` }
  }
}

/** A run's time with its day: "Fri, 9:00 AM". The history covers a week, so the weekday is enough. */
export const runWhen = (iso: string): string =>
  new Date(iso).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })

/** How a bot's schedules reach it (SCHEDULE_DELIVERY, docs/SCHEDULES.md), in words. */
export const DELIVERY_WORDS: Record<'type' | 'tracked' | 'channel', string> = {
  type: 'Typed into the agent\'s session at once. Nothing is known about it after that.',
  tracked: 'Typed when the agent is idle, and followed to the end.',
  channel: 'Sent as a channel message when the agent is idle, and followed to the end.',
}

/** "Last 24 h: 4 of 5 ran", not counting what is still running or a check that found nothing. */
export function lastDayLine(t: RunTally): string {
  const done = t.ran + t.noReply + t.error + t.missed + (t.checkError ?? 0)
  const quiet = t.checked ?? 0
  if (!done && !t.running && !quiet) return 'Last 24 h: nothing was due'
  if (!done && !t.running) return `Last 24 h: ${quiet} checked, nothing new`
  const extra = [t.running ? `${t.running} running now` : '', quiet ? `${quiet} checked, nothing new` : ''].filter(Boolean).join(' · ')
  return `Last 24 h: ${t.ran} of ${done} ran${extra ? ` · ${extra}` : ''}`
}

/** A computer's state in words: "Online", or "Offline · last seen 3h 12m ago" for one seen before that is not answering. */
export function computerState(p: { reachable: boolean; lastSeen?: string }, now = Date.now()): string {
  if (p.reachable) return 'Online'
  if (!p.lastSeen || !Number.isFinite(Date.parse(p.lastSeen))) return 'Offline'
  const ago = relative(p.lastSeen, now)
  return `Offline · last seen ${ago === 'now' ? 'just now' : ago}`
}

/** "chat $1.20, schedule $0.40, mail n/a (12,000 tokens)": the spend on no card by what started it; a source with tokens and no cost reads n/a, never $0. Empty when nothing was spent. */
export function unattributedSplit(u: { bySource?: Record<string, number>; tokensBySource?: Record<string, number> }): string {
  const by = u.bySource ?? {}
  const tok = u.tokensBySource ?? {}
  const order = ['chat', 'schedule', 'mail', 'clone', 'subagent', 'other']
  const names = order.filter(k => tok[k] !== undefined)
  return names.map(k => { const n = k === 'subagent' ? 'sub-agents' : k; return (by[k] !== undefined ? `${n} ${money(by[k]!)}` : `${n} n/a (${tok[k]!.toLocaleString('en-US')} tokens)`) }).join(', ')
}

/** "session on demo-host $1.20 · clone i-3f9a on demo-host $0.40 · job on demo-linux $2.10": the places that worked on a card; '' when none is known. */
export function placesText(places: { label: string; costUsd: number | null }[] | undefined): string {
  return (places ?? []).map(p => `${p.label} ${p.costUsd === null ? 'n/a' : usageLabel({ costUsd: p.costUsd, tokens: 0 }).split(' · ')[0]}`).join(' · ')
}
