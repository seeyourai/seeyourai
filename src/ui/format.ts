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

export const bytes = (n: number | null): string => {
  if (n === null) return ''
  if (n < 1024) return n + ' B'
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
  return (n / 1024 / 1024).toFixed(1) + ' MB'
}

export const clock = (iso: string): string =>
  new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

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
 *  reading is OLD. */
export function modelNotes(
  observed: string | null | undefined,
  declared: string | null | undefined,
  observedAt?: string | null,
  now = Date.now(),
): string[] {
  const notes: string[] = []
  if (observed) {
    // 'system-default' isn't a model, it's the ABSENCE of a --model flag.
    if (!declared || declared === 'system-default') notes.push('system default')
    else if (declared !== observed) notes.push(`declared ${shortModel(declared)}`)
  }
  const stale = staleAge(observedAt, now)
  if (stale) notes.push(stale)
  return notes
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
