// Turns "how much plan is left" into CONTEXT for the model.
//
// It gives a STEER, not just numbers: what a model controls is which model its SUB-AGENTS run
// on and whether to fan out, so the text names that.
//
// It is usually SILENT. It runs on EVERY turn (a UserPromptSubmit hook), and what is injected
// every turn is re-sent with the whole conversation. Session start (`always`) prints the
// baseline once.
//
// The per-model weekly windows matter most: one model at 95% while the overall week is at 40%
// means keep working, but not on that model.

import type { PlanLimitsResult, ScopedLimit } from './plan-limits.ts'

/** How tight things are, coarse enough to branch on. */
export type AdviceLevel = 'unknown' | 'headroom' | 'watch' | 'tight' | 'critical'

export interface Advice {
  /** Whether this is worth spending context on right now. */
  speak: boolean
  level: AdviceLevel
  /** The context to inject. Empty string when `speak` is false. */
  text: string
  /** The percentage that drove `level` — null when we couldn't measure. */
  pct: number | null
}

export interface AdviceOpts {
  /** Say nothing when the tightest window is below this. Default 60. */
  quietBelowPct?: number
  /** Speak regardless of headroom — for the once-per-session baseline. */
  always?: boolean
  /** Treat stale cache as worth reporting. Default true: an hour-old "94%" is
   *  still a better input than silence, as long as the age is shown. */
  speakWhenStale?: boolean
}

const DEFAULT_QUIET_BELOW = 60
/** Below this, a cached number is close enough that saying its age is noise. */
const STALE_WORTH_SAYING_MINS = 15

// Thresholds are ours, but the API also ships its own `severity` per window and
// it knows things we don't (burn rate, plan-specific policy). So these set a
// FLOOR: a window the API calls `warning` is never reported as mere headroom,
// whatever its raw percentage says.
function levelFor(pct: number, severity: string): AdviceLevel {
  let level: AdviceLevel = pct >= 95 ? 'critical' : pct >= 80 ? 'tight' : pct >= 60 ? 'watch' : 'headroom'
  const sev = (severity || '').toLowerCase()
  if (sev && sev !== 'normal' && level === 'headroom') level = 'watch'
  if ((sev === 'critical' || sev === 'severe') && level !== 'critical') level = 'tight'
  return level
}

const RANK: Record<AdviceLevel, number> = { unknown: 0, headroom: 1, watch: 2, tight: 3, critical: 4 }

/** "resets in 3h 12m" — relative beats absolute here, because the model is
 *  deciding whether to wait it out, and an ISO timestamp makes it do date math
 *  (badly) to find that out. Returns null when we have nothing useful to say. */
export function resetsIn(iso: string | null, now: number = Date.now()): string | null {
  if (!iso) return null
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return null
  const mins = Math.round((at - now) / 60_000)
  if (mins <= 0) return 'resets now'
  if (mins < 60) return `resets in ${mins}m`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m ? `resets in ${h}h ${m}m` : `resets in ${h}h`
}

/** Models whose OWN weekly cap is materially tighter than the overall weekly
 *  window — the ones worth steering away from while the rest still has room. */
function pressuredModels(limits: ScopedLimit[], overallPct: number): ScopedLimit[] {
  return limits
    .filter(l => l.kind === 'weekly_scoped' && l.model)
    .filter(l => RANK[levelFor(l.pct, l.severity)] >= RANK.tight || l.pct >= overallPct + 15)
    .sort((a, b) => b.pct - a.pct)
}

function guidance(level: AdviceLevel, pressured: ScopedLimit[], extraOff: boolean): string {
  const names = pressured.map(l => `${l.model} (${l.pct}%)`).join(', ')
  const avoid = pressured.length
    ? ` Under its own cap: ${names} — prefer a model that isn't on that list.`
    : ''

  switch (level) {
    case 'critical':
      return (
        'Spend as if the window is about to close: no speculative fan-out, no large sub-agent teams, ' +
        'and put sub-agents on the cheapest model that can do the job (haiku for mechanical work). ' +
        (extraOff ? 'Extra usage is OFF, so hitting the cap stops work outright rather than billing over. ' : '') +
        'If the task genuinely needs the expensive path, say so and let the operator decide.' +
        avoid
      )
    case 'tight':
      return (
        'Prefer cheap models for sub-agents and keep fan-out narrow; reserve the expensive path for the ' +
        'step that actually needs it.' + avoid
      )
    case 'watch':
      return 'Still room, but bias sub-agent work toward cheaper models where the task is mechanical.' + avoid
    default:
      return 'Plenty of headroom — spend normally.' + avoid
  }
}

/** Build the context line(s) for a set of measured limits. Pure — all the I/O
 *  happens in plan-limits.ts, so this is trivially testable at every level. */
export function planAdvice(r: PlanLimitsResult, opts: AdviceOpts = {}): Advice {
  const quietBelow = opts.quietBelowPct ?? DEFAULT_QUIET_BELOW
  const speakWhenStale = opts.speakWhenStale ?? true

  if (!r.ok) {
    // A failed read must never nag. It is not a signal about spending, and a
    // hook that shouts on every turn because a token expired is worse than one
    // that says nothing. Only the always-path (session start) mentions it.
    return {
      speak: Boolean(opts.always),
      level: 'unknown',
      pct: null,
      text: opts.always ? `Claude plan usage: unavailable (${r.error}). Spend as normal; check \`seeyourai limits\`.` : '',
    }
  }

  const tightest = r.tightest
  const pct = tightest ? tightest.pct : Math.max(r.fiveHour.pct, r.sevenDay.pct)
  const level = tightest ? levelFor(tightest.pct, tightest.severity) : levelFor(pct, 'normal')

  const pressured = pressuredModels(r.limits, r.sevenDay.pct)
  const quiet = pct < quietBelow && !pressured.length
  const staleBlock = r.stale && !speakWhenStale

  if (!opts.always && (quiet || staleBlock)) {
    return { speak: false, level, pct, text: '' }
  }

  const parts: string[] = []
  const fiveHour = resetsIn(r.fiveHour.resetsAt)
  const sevenDay = resetsIn(r.sevenDay.resetsAt)
  parts.push(`5h ${r.fiveHour.pct}%${fiveHour ? ` (${fiveHour})` : ''}`)
  parts.push(`7d ${r.sevenDay.pct}%${sevenDay ? ` (${sevenDay})` : ''}`)
  for (const l of r.limits) {
    if (l.kind === 'weekly_scoped' && l.model) parts.push(`7d ${l.model} ${l.pct}%`)
  }

  // Age is reported only once it is material: a cache-only read is flagged `stale` one second
  // past its TTL, and these windows move over hours.
  const ageMins = Math.round(r.ageSeconds / 60)
  const age = r.stale && ageMins >= STALE_WORTH_SAYING_MINS ? ` [${ageMins}m old]` : ''
  const extraOff = r.extraUsage ? !r.extraUsage.enabled : true

  const text =
    `Claude plan usage — ${parts.join(' · ')}${age}\n` +
    `${guidance(level, pressured, extraOff)}`

  return { speak: true, level, pct, text }
}
