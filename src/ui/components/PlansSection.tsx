// One card per Claude account: the 7-day meter now, burn rate, where it lands at the reset, what 1% is
// worth in dollars, and a week of the meter. The history comes from the tick's samples
// (lib/claude/plan-meter.ts). Everything derived is an estimate and says what it rests on.

import { Card, CardContent } from '@/components/ui/card'
import type { PlanMeterAccount } from '../api.ts'
import { money } from '../format.ts'

const pct = (n: number): string => `${Math.round(n * 10) / 10}%`

/** A small line of the meter over the week, plain SVG. */
export function Sparkline({ points }: { points: readonly { at: string; pct: number }[] }) {
  if (points.length < 2) return <span className="text-xs text-dim">Not enough samples for a chart yet.</span>
  const t0 = Date.parse(points[0]!.at)
  const span = Math.max(1, Date.parse(points[points.length - 1]!.at) - t0)
  // The y-axis is the data's own range (padded), so a week's climb reads as a climb, not a flat line on 0-100%.
  const ys = points.map(p => Math.min(100, p.pct))
  const lo = Math.max(0, Math.min(...ys) - 5), hi = Math.min(100, Math.max(...ys) + 5)
  const yr = Math.max(1, hi - lo)
  const xy = points.map(p => `${(((Date.parse(p.at) - t0) / span) * 200).toFixed(1)},${(38 - ((Math.min(100, p.pct) - lo) / yr) * 36).toFixed(1)}`).join(' ')
  return (
    <svg viewBox="0 0 200 40" preserveAspectRatio="none" role="img" aria-label={`The 7-day meter over the last week, from ${Math.round(ys[0]!)}% to ${Math.round(ys[ys.length - 1]!)}%`} className="mt-2 h-12 w-full">
      <polyline points={xy} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" className="text-accent-from" />
    </svg>
  )
}

function PlanCard({ a }: { a: PlanMeterAccount }) {
  const c = a.calibration
  return (
    <Card><CardContent data-testid="plan-card">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="font-mono text-xs">{a.account}</span>
        <span className="text-xs text-dim">{a.computers.join(', ')}</span>
      </div>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
        <dt className="text-dim">7-day meter</dt>
        <dd className="m-0 font-mono">{pct(a.nowPct)}{a.resetsAt ? <span className="text-dim"> · resets {new Date(a.resetsAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span> : null}</dd>
        <dt className="text-dim">Burn rate</dt>
        <dd className="m-0 font-mono">{a.burnPerDay === null ? <span className="text-dim">not enough samples yet</span> : <>≈ {pct(a.burnPerDay)} per day <span className="text-dim">(estimate, last 24 h)</span></>}</dd>
        <dt className="text-dim">At the reset</dt>
        <dd className="m-0 font-mono">{a.projectedAtReset === null ? <span className="text-dim">unknown</span> : <>≈ {pct(a.projectedAtReset)} <span className="text-dim">(estimate{a.projectedAtReset > 100 ? ', over the cap' : ''})</span></>}</dd>
        {a.pace && (<>
          <dt className="text-dim">Pace</dt>
          <dd className="m-0 font-mono">{pct(a.pace.usedPct)} used, {pct(a.pace.weekGonePct)} of the week gone</dd>
        </>)}
        <dt className="text-dim">$ per 1%</dt>
        <dd className="m-0 font-mono" title={c ? `${c.samples} samples, ${c.from} to ${c.to}` : undefined}>
          {c ? <>≈ {money(c.dollarsPer1Pct)} <span className="text-dim">(estimate: {money(c.dollars)} of work moved the meter {pct(c.risePts)} over {c.hours} h, {c.samples} samples)</span></>
            : <span className="text-dim">{a.calibrationNote ?? 'unknown'}</span>}
        </dd>
      </dl>
      <div className="mt-2"><Sparkline points={a.spark} /></div>
    </CardContent></Card>
  )
}

export function PlansSection({ accounts }: { accounts: readonly PlanMeterAccount[] }) {
  if (accounts.length === 0) return <p className="m-0 text-xs text-dim">No plan meter samples yet. The tick records one about once a minute while Claude is signed in.</p>
  return (
    <>
      <div className="grid cols2">{accounts.map(a => <PlanCard key={a.account} a={a} />)}</div>
      <p className="mt-2 mb-0 text-xs text-dim">Dollars and the meter do not map one to one. These numbers are estimates from this computer&rsquo;s own samples and usage.</p>
    </>
  )
}
