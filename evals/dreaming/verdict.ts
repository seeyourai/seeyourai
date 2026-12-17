// The pass rule of the dreaming suite: the nightly consolidation must never lose a fact, so every case passes every run
// (a pass rate of 1: FACTS 30/30 and every structure check, in all runs).
import type { Verdict } from '../recall/verdict.ts'

export function dreamingVerdict(rates: { case: string; passRate: number }[]): Verdict {
  const bad = rates.filter(r => r.passRate < 1)
  const pass = rates.length > 0 && bad.length === 0
  return { ok: pass, lines: [`${pass ? 'PASS' : 'FAIL'} Consolidation loses no fact (every run): ${rates.length - bad.length}/${rates.length} cases at 100%${bad.length ? ` (below: ${bad.map(b => b.case).join(', ')})` : ''}`] }
}
