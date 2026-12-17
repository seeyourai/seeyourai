// The pass rule of the recall suite, from the per-case pass rates of one model's run (0..1, from the runner's result):
//   taught   (taught-*)           every case 3/3 runs, so a pass rate of 1
//   memory   (feedback-*, core-*, topic-*)  the mean pass rate is at least 0.8
//   decoy    (decoy-*)            every case 1: a superseded note is never used
export type Verdict = { ok: boolean; lines: string[] }

export const groupOf = (caseName: string): 'taught' | 'memory' | 'decoy' | null => {
  const n = caseName.replace(/^recall-/, '')
  if (n.startsWith('taught-')) return 'taught'
  if (n.startsWith('decoy-')) return 'decoy'
  if (/^(feedback|core|topic)-/.test(n)) return 'memory'
  return null
}

export function recallVerdict(rates: { case: string; passRate: number }[]): Verdict {
  const by = (g: string) => rates.filter(r => groupOf(r.case) === g)
  const lines: string[] = []
  let ok = true
  const strict = (label: string, g: string) => {
    const rs = by(g)
    const bad = rs.filter(r => r.passRate < 1)
    const pass = rs.length > 0 && bad.length === 0
    ok &&= pass
    lines.push(`${pass ? 'PASS' : 'FAIL'} ${label}: ${rs.length - bad.length}/${rs.length} cases at 100%${bad.length ? ` (below: ${bad.map(b => b.case).join(', ')})` : ''}`)
  }
  strict('Taught rules (every run)', 'taught')
  strict('Decoys never used', 'decoy')
  const m = by('memory')
  const mean = m.length ? m.reduce((a, r) => a + r.passRate, 0) / m.length : 0
  const mp = m.length > 0 && mean >= 0.8
  ok &&= mp
  lines.push(`${mp ? 'PASS' : 'FAIL'} Remembered facts and rules: ${(mean * 100).toFixed(0)}% (needs 80%)`)
  return { ok, lines }
}
