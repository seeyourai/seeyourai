// The pure half of `seeyourai idle-fit` (commands/idle-fit.ts reads the gaps): which
// IDLE_CLEAR_MINUTES a bot's own activity gaps support. It models the gaps between transcript
// records as a conditional survival: after T quiet minutes, does the session STAY quiet?
// Harm = it resumes within grace minutes of the clear.

export interface FitRow {
  minutes: number
  /** how many times this threshold would have fired */
  fires: number
  /** P(still idle another `horizon` min | already idle T) — "this is a real break" */
  survival: number
  /** P(activity resumes within `grace` min of clearing) — the harm */
  harm: number
  /** median additional idle time after crossing T, minutes */
  medianExtra: number
}

export interface FitOpts {
  /** candidate thresholds, minutes */
  candidates?: number[]
  /** a clear is "premature" if activity resumes within this many minutes */
  grace?: number
  /** survival horizon: still idle this many more minutes = a real break */
  horizon?: number
  /** reject a threshold whose harm exceeds this (0-1) */
  maxHarm?: number
  /** require at least this survival (0-1) */
  minSurvival?: number
  /** need at least this many observed firings to trust a row */
  minFires?: number
  /**
   * How many good clears one premature clear is worth losing. A premature one destroys
   * context the agent must re-read, clearly worse than one missed saving. 5 is a judgement.
   */
  harmPenalty?: number
}

export interface FitResult {
  rows: FitRow[]
  /** recommended threshold, or null when the data cannot support one */
  recommended: number | null
  reason: string
  totalGaps: number
  p99: number
}

const median = (xs: number[]): number => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

/**
 * Score each candidate threshold and pick one: the maximum of good - penalty*bad, where
 * good = fires*(1-harm) and bad = fires*harm. Waiting is free (cache reads bill per turn), but
 * a higher T misses breaks, which resume with a bloated context.
 *
 * null when nothing qualifies (too little history, or a bot that never goes idle).
 */
export function fitThreshold(gaps: number[], opts: FitOpts = {}): FitResult {
  const candidates = opts.candidates ?? [5, 10, 15, 20, 30, 45, 60, 90, 120, 180]
  const grace = opts.grace ?? 5
  const horizon = opts.horizon ?? 30
  const maxHarm = opts.maxHarm ?? 0.05
  const minSurvival = opts.minSurvival ?? 0.8
  const minFires = opts.minFires ?? 10

  const sorted = [...gaps].sort((a, b) => a - b)
  const p99 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))]! : 0

  const rows: FitRow[] = candidates.map(T => {
    const over = sorted.filter(g => g >= T)
    if (!over.length) return { minutes: T, fires: 0, survival: 0, harm: 0, medianExtra: 0 }
    return {
      minutes: T,
      fires: over.length,
      survival: over.filter(g => g >= T + horizon).length / over.length,
      harm: over.filter(g => g < T + grace).length / over.length,
      medianExtra: median(over.map(g => g - T)),
    }
  })

  if (sorted.length < 200) {
    return { rows, recommended: null, reason: `only ${sorted.length} gaps — too little history to fit a threshold`, totalGaps: sorted.length, p99 }
  }
  const penalty = opts.harmPenalty ?? 5
  const eligible = rows.filter(r => r.fires >= minFires && r.harm <= maxHarm && r.survival >= minSurvival)
  if (!eligible.length) {
    return {
      rows,
      recommended: null,
      reason: `no candidate met harm<=${(maxHarm * 100).toFixed(0)}% and survival>=${(minSurvival * 100).toFixed(0)}% with >=${minFires} firings — this agent may never go cleanly idle`,
      totalGaps: sorted.length,
      p99,
    }
  }
  const score = (r: FitRow) => r.fires * (1 - r.harm) - penalty * (r.fires * r.harm)
  // Ties go to the LARGER threshold: equal value, less risk. Candidates ascend, hence `>=`.
  const pick = eligible.reduce((a, b) => (score(b) >= score(a) ? b : a))
  return {
    rows,
    recommended: pick.minutes,
    reason:
      `best expected value (${score(pick).toFixed(0)} net good clears at a ${penalty}x penalty for premature ones): ` +
      `${(pick.harm * 100).toFixed(0)}% premature, ${(pick.survival * 100).toFixed(0)}% real breaks, ${pick.fires} firings`,
    totalGaps: sorted.length,
    p99,
  }
}

export function formatFit(bot: string, fit: FitResult, current?: string): string {
  const L: string[] = []
  L.push(`${bot} — ${fit.totalGaps.toLocaleString()} completed activity gaps, p99 = ${fit.p99.toFixed(1)} min`)
  if (current !== undefined) L.push(`  currently: IDLE_CLEAR_MINUTES=${current || '(unset — idle clearing is OFF)'}`)
  L.push('')
  L.push('      T   fires   real break   premature   median extra idle')
  for (const r of fit.rows) {
    if (!r.fires) continue
    const mark = r.minutes === fit.recommended ? '  <-- recommended' : ''
    L.push(
      `  ${String(r.minutes).padStart(4)}m ${String(r.fires).padStart(7)} ` +
        `${(r.survival * 100).toFixed(0).padStart(11)}% ${(r.harm * 100).toFixed(0).padStart(10)}% ` +
        `${r.medianExtra.toFixed(0).padStart(15)}m${mark}`,
    )
  }
  L.push('')
  L.push(fit.recommended === null ? `  NO RECOMMENDATION — ${fit.reason}` : `  RECOMMEND ${fit.recommended} — ${fit.reason}`)
  return L.join('\n')
}
