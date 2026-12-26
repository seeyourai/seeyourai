// One card per Claude account a computer is signed in to now, naming the computers whose new work uses it: the 7-day meter now, burn rate, where it lands at the reset, what 1% is
// worth in dollars, and a week of the meter. The history comes from the tick's samples
// (plan/meter.ts). Everything derived is an estimate and says what it rests on.

import { useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { ChevronRightIcon } from 'lucide-react'
import type { OtherPlan, PlanMeterAccount, UnmeteredPlan } from '../api.ts'
import { ageText, MeterRows, providerRows } from './PlanMeterRows.tsx'
import { pacePerDayWords, recentUseText, STEADY_WEEK } from '../../plan/view.ts'
import { money } from '../../lib/core/usage-words.ts'
import { chartLabel, dayTicks, evenPace, hourAt, hourBars, hourlyLabel, hourReadout, HOUR_MS, nearest, projection, timeWindow, xFor, yFor, Y_GRID, Y_TICKS, type ChartBox, type Hourly, type MeterPoint } from '../plan-chart.ts'

const pct = (n: number): string => `${Math.round(n * 10) / 10}%`

const W = 300, H = 120
const BOX: ChartBox = { left: 28, right: 294, top: 8, bottom: 100 }
const BARS_H = 28
const day = (t: number): string => new Date(t).toLocaleDateString(undefined, { weekday: 'short' })

/** The work-per-hour bars of one account, on the same week as its meter chart, with a readout on hover or touch. */
export function HourlyBars({ points, resetsAt = null, windowMs, hourly, hourlyMissing = [] }: { points: readonly MeterPoint[]; resetsAt?: string | null; windowMs?: number; hourly?: Hourly; hourlyMissing?: readonly string[] }) {
  const [hour, setHour] = useState<number | null>(null)
  if (points.length < 2) return null
  const win = timeWindow(points, resetsAt, windowMs)
  const bars = hourly ? hourBars(hourly, win, BOX, BARS_H - 2) : []
  const pickHour = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    if (r.width === 0 || !hourly) return
    const px = ((e.clientX - r.left) / r.width) * W
    setHour(hourAt((px - BOX.left) / (BOX.right - BOX.left), hourly, win))
  }
  if (bars.length === 0 && hourlyMissing.length === 0) return null
  return (
      <div data-testid="plan-hourly">
        {bars.length > 0 && hourly && (<>
          <div className="mt-1 h-4 text-xs text-dim tabular-nums" aria-live="polite">{hour !== null ? hourReadout(hourly, hour) : 'Work per hour (equivalent API cost)'}</div>
          <svg viewBox={`0 0 ${W} ${BARS_H}`} role="img" aria-label={hourlyLabel(hourly)} className="w-full touch-none select-none"
            onPointerDown={pickHour} onPointerMove={pickHour} onPointerLeave={() => setHour(null)}>
            {hour !== null && <rect x={xFor(hourly.from + hour * HOUR_MS, win, BOX)} width={Math.max(1, xFor(hourly.from + (hour + 1) * HOUR_MS, win, BOX) - xFor(hourly.from + hour * HOUR_MS, win, BOX))} y={0} height={BARS_H} fill="var(--border-strong)" opacity="0.35" />}
            <line x1={BOX.left} x2={BOX.right} y1={BARS_H - 0.5} y2={BARS_H - 0.5} stroke="var(--border)" strokeWidth="1" />
            {bars.map(b => <rect key={b.i} x={b.x} width={b.width} y={BARS_H - 1 - b.height} height={b.height} fill="currentColor" className="text-accent-from" opacity={hour === b.i ? 1 : 0.6} />)}
          </svg>
        </>)}
        {hourlyMissing.length > 0 && <p className="m-0 text-xs text-dim" data-testid="plan-hourly-missing">The bars leave out {hourlyMissing.join(', ')}: its usage is not visible from here.</p>}
      </div>
  )
}

/** The meter over the week on a fixed 0-100% scale, with day labels, the next reset marked, and a readout on hover or touch. */
export function Sparkline({ points, resetsAt = null, burnPerDay = null, windowMs, switches = [], hourly, hourlyMissing = [], showHourly = true }: { points: readonly MeterPoint[]; resetsAt?: string | null; burnPerDay?: number | null; windowMs?: number; switches?: readonly { at: string; computer: string }[]; hourly?: Hourly; hourlyMissing?: readonly string[]; /** Draw the work-per-hour bars under the chart (the Usage page puts them behind its Details). */ showHourly?: boolean }) {
  const [sel, setSel] = useState<MeterPoint | null>(null)
  if (points.length < 2) return <span className="text-xs text-dim">Not enough samples for a chart yet.</span>
  const win = timeWindow(points, resetsAt, windowMs)
  const proj = projection(points[points.length - 1]!, burnPerDay, win)
  const hasPace = !!resetsAt && Number.isFinite(Date.parse(resetsAt))
  const x = (t: number) => xFor(t, win, BOX), y = (p: number) => yFor(p, BOX)
  const line = points.filter(p => Date.parse(p.at) >= win.t0 && Date.parse(p.at) <= win.t1).map(p => `${x(Date.parse(p.at)).toFixed(1)},${y(p.pct).toFixed(1)}`).join(' ')
  const reset = resetsAt ? Date.parse(resetsAt) : NaN
  const showReset = Number.isFinite(reset) && reset >= win.t0 && reset <= win.t1
  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    if (r.width === 0) return
    const px = ((e.clientX - r.left) / r.width) * W
    const f = Math.max(0, Math.min(1, (px - BOX.left) / (BOX.right - BOX.left)))
    setSel(nearest(points, win.t0 + f * (win.t1 - win.t0)))
  }
  const sx = sel ? x(Date.parse(sel.at)) : 0
  return (
    <div>
      <div className="h-4 text-xs text-dim tabular-nums" aria-live="polite">
        {sel ? `${new Date(sel.at).toLocaleString(undefined, { weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${pct(Math.min(100, sel.pct))} used${hasPace ? ` · even pace ${pct(evenPace(Date.parse(sel.at), win))}` : ''}` : 'Touch the chart to read a point'}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={chartLabel(points, resetsAt)} className="w-full touch-none select-none"
        onPointerDown={pick} onPointerMove={pick} onPointerLeave={() => setSel(null)}>
        {Y_GRID.map(g => <line key={g} x1={BOX.left} x2={BOX.right} y1={y(g)} y2={y(g)} stroke="var(--border-soft)" strokeWidth="1" />)}
        {Y_TICKS.map(g => (<g key={g}>
          <line x1={BOX.left} x2={BOX.right} y1={y(g)} y2={y(g)} stroke="var(--border)" strokeWidth="1" />
          <text x={BOX.left - 4} y={y(g)} textAnchor="end" dominantBaseline="middle" fontSize="9" fill="var(--text-dim)">{g}%</text>
        </g>))}
        {dayTicks(win).map(t => (<g key={t}>
          <line x1={x(t)} x2={x(t)} y1={BOX.bottom} y2={BOX.bottom + 3} stroke="var(--border-strong)" strokeWidth="1" />
          <text x={x(t)} y={BOX.bottom + 12} textAnchor="middle" fontSize="9" fill="var(--text-dim)">{day(t)}</text>
        </g>))}
        {showReset && (<g>
          <line x1={x(reset)} x2={x(reset)} y1={BOX.top} y2={BOX.bottom} stroke="var(--text-dim)" strokeWidth="1" strokeDasharray="3 3" />
          <text x={x(reset) - 3} y={BOX.top + 8} textAnchor="end" fontSize="9" fill="var(--text-dim)">reset</text>
        </g>)}
        {switches.filter(w => Date.parse(w.at) >= win.t0 && Date.parse(w.at) <= win.t1).map(w => (<g key={`${w.computer}-${w.at}`} data-testid="plan-switch">
          <title>{`${w.computer} switched to this account ${new Date(w.at).toLocaleString()}`}</title>
          <line x1={x(Date.parse(w.at))} x2={x(Date.parse(w.at))} y1={BOX.top} y2={BOX.bottom} stroke="var(--text-dim)" strokeWidth="1" strokeDasharray="1 2" />
          <text x={x(Date.parse(w.at)) + 2} y={BOX.bottom - 3} fontSize="8" fill="var(--text-dim)">{w.computer} signed in</text>
        </g>))}
        {hasPace && (<g>
          <line x1={x(win.t0)} y1={y(0)} x2={x(win.t1)} y2={y(100)} stroke="var(--text-dim)" strokeWidth="1" strokeDasharray="4 3" opacity="0.7" />
          <text x={x(win.t0 + (win.t1 - win.t0) * 0.6) + 4} y={y(60) + 10} fontSize="8" fill="var(--text-dim)">even pace</text>
        </g>)}
        {proj && (
          <line x1={x(proj.from.t)} y1={y(proj.from.pct)} x2={x(proj.to.t)} y2={y(proj.to.pct)} stroke="currentColor" strokeWidth="1.5" strokeDasharray="1 3" strokeLinecap="round" opacity="0.5" className="text-accent-from" />
        )}
        <polyline points={line} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" className="text-accent-from" />
        {sel && (<g>
          <line x1={sx} x2={sx} y1={BOX.top} y2={BOX.bottom} stroke="var(--border-strong)" strokeWidth="1" />
          <circle cx={sx} cy={y(sel.pct)} r="3" fill="currentColor" className="text-accent-from" />
        </g>)}
      </svg>
      {showHourly && <HourlyBars points={points} resetsAt={resetsAt} windowMs={windowMs} hourly={hourly} hourlyMissing={hourlyMissing} />}
    </div>
  )
}

type Where = Pick<UnmeteredPlan, 'account' | 'computers' | 'also' | 'unsure'>

/** A card's head: the plan, the computers whose new work uses it, and quietly the others signed in to it. */
function PlanHead({ a }: { a: Where }) {
  return (
    <div className="mb-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-xs font-medium">{a.account}</span>
        {a.computers.length > 0 && <span className="text-xs text-dim" data-testid="plan-new-work">new work: {a.computers.join(', ')}</span>}
      </div>
      {!!a.also?.length && <div className="text-xs text-dim" data-testid="plan-also">also signed in on {a.also.join(', ')}</div>}
      {!!a.unsure?.length && <div className="text-xs text-dim" data-testid="plan-unsure">plan for new work not known on {a.unsure.join(', ')}</div>}
    </div>
  )
}

function PlanCard({ a, showHourly }: { a: PlanMeterAccount; showHourly: boolean }) {
  const c = a.calibration
  return (
    <Card><CardContent data-testid="plan-card">
      <PlanHead a={a} />
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
        <dt className="text-dim">7-day meter</dt>
        <dd className="m-0 tabular-nums">{pct(a.nowPct)}{a.resetsAt ? <span className="text-dim"> · resets {new Date(a.resetsAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span> : null}</dd>
        <dt className="text-dim">At the reset</dt>
        <dd className="m-0 tabular-nums">{a.projectedAtReset === null ? <span className="text-dim">unknown</span> : <>≈ {pct(a.projectedAtReset)} <span className="text-dim">(estimate{a.projectedAtReset > 100 ? ', over the cap' : ''})</span></>}</dd>
      </dl>
      <div className="mt-2"><Sparkline points={a.spark} resetsAt={a.resetsAt} burnPerDay={a.burnPerDay} switches={a.switches} hourly={a.hourly} hourlyMissing={a.hourlyMissing} showHourly={showHourly} /></div>
      {/* The maths behind the estimate, folded: burn rate, pace, and what 1% is worth. */}
      <details className="group/plan mt-1" data-testid="plan-details">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-xs select-none [&::-webkit-details-marker]:hidden">
          <ChevronRightIcon aria-hidden className="size-3.5 flex-none text-dim transition-transform group-open/plan:rotate-90" />
          <b className="font-semibold text-fg">Details</b>
        </summary>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
        <dt className="text-dim">Burn rate</dt>
        <dd className="m-0 tabular-nums">{a.burnPerDay === null ? <span className="text-dim">not enough samples yet</span> : <>≈ {pct(a.burnPerDay)} per day <span className="text-dim">(estimate, last 24 h)</span></>}</dd>
        {a.recentUse && (<>
          <dt className="text-dim">Recent use</dt>
          <dd className="m-0 tabular-nums" data-testid="plan-recent-use">{recentUseText(a.recentUse)}</dd>
        </>)}
        {a.pace && (<>
          <dt className="text-dim">Pace</dt>
          <dd className="m-0 tabular-nums">{pct(a.pace.usedPct)} used, {pct(a.pace.weekGonePct)} of the week gone</dd>
          {a.pace.perDay && (<>
            <dt className="text-dim">Steady week</dt>
            <dd className="m-0 tabular-nums" data-testid="plan-pace-steady">{STEADY_WEEK}</dd>
            <dt className="text-dim">Per day so far</dt>
            <dd className="m-0 tabular-nums" data-testid="plan-pace-average">{pacePerDayWords(a.pace.perDay, a.pace.usedPct).average}</dd>
            <dt className="text-dim">To use it all</dt>
            <dd className="m-0 tabular-nums" data-testid="plan-pace-needed">{pacePerDayWords(a.pace.perDay, a.pace.usedPct).needed}</dd>
          </>)}
        </>)}
        <dt className="text-dim">$ per 1%</dt>
        <dd className="m-0 tabular-nums" title={c ? `${c.samples} samples, ${c.from} to ${c.to}` : undefined}>
          {c ? <>≈ {money(c.dollarsPer1Pct)} <span className="text-dim">(estimate: {money(c.dollars)} of work moved the meter {pct(c.risePts)} over {c.hours} h, {c.samples} samples)</span></>
            : <span className="text-dim">{a.calibrationNote ?? 'unknown'}</span>}
        </dd>
      </dl>
      </details>
    </CardContent></Card>
  )
}

/** The line under the plans: dollars and the meter are different measures. Behind the Usage page's Details. */
export function PlansNote() {
  return <p className="m-0 text-xs text-dim">Dollars and the meter do not map one to one. These numbers are estimates from this computer&rsquo;s own samples and usage.</p>
}

/** The accounts a computer is signed in to now. One that was only used earlier keeps its place in the history
 *  (`seeyourai limits --history`) and in the money totals, but has no plan left to watch. */
const signedIn = (accounts: readonly PlanMeterAccount[]) => accounts.filter(a => a.computers.length + (a.also?.length ?? 0) + (a.unsure?.length ?? 0) > 0)

/** Another provider's plan on this computer: each window as it was last read. No chart: no history is kept for these. */
function OtherPlanCard({ name, meter }: OtherPlan) {
  if (!meter.ok) return null
  return (
    <Card><CardContent data-testid="plan-other">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-xs font-medium">{name}</span>
        <span className="text-xs text-dim">read {ageText(meter.ageSeconds)}</span>
      </div>
      <MeterRows rows={providerRows(name, meter)} />
    </CardContent></Card>
  )
}

export function PlansSection({ accounts, unmetered = [], providers = [], showHourly = true, showNote = true }: { accounts: readonly PlanMeterAccount[]; unmetered?: readonly UnmeteredPlan[]; providers?: readonly OtherPlan[]; /** The work-per-hour bars under each chart. */ showHourly?: boolean; showNote?: boolean }) {
  const now = signedIn(accounts)
  const none = unmetered.length ? null
    : accounts.length === 0 ? 'Nothing measured yet. This fills in within a few minutes once Claude is signed in.'
    : now.length === 0 ? 'No computer is signed in to a Claude plan right now.' : null
  if (none && providers.length === 0) return <p className="m-0 text-xs text-dim">{none}</p>
  return (
    <>
      {none && <p className="mt-0 mb-2 text-xs text-dim">{none}</p>}
      <div className="grid cols2">
        {now.map(a => <PlanCard key={a.account} a={a} showHourly={showHourly} />)}
        {unmetered.map(a => (
          <Card key={a.account}><CardContent data-testid="plan-unmetered">
            <PlanHead a={a} />
            <p className="m-0 text-xs text-dim">No meter history this week: it is recorded for first sign-ins only.</p>
          </CardContent></Card>
        ))}
        {providers.map(p => <OtherPlanCard key={p.id} {...p} />)}
      </div>
      {showNote && now.length > 0 && <div className="mt-2"><PlansNote /></div>}
    </>
  )
}

/** Each account's work-per-hour bars, one block per account that has any; nothing when none does. Behind the Usage page's Details. */
export function PlansHourly({ accounts }: { accounts: readonly PlanMeterAccount[] }) {
  const shown = signedIn(accounts).filter(a => a.spark.length >= 2 && (a.hourly || (a.hourlyMissing ?? []).length > 0))
  if (shown.length === 0) return null
  return (
    <div className="grid cols2">
      {shown.map(a => (
        <Card key={a.account}><CardContent>
          <div className="text-xs font-medium">{a.account}</div>
          <HourlyBars points={a.spark} resetsAt={a.resetsAt} hourly={a.hourly} hourlyMissing={a.hourlyMissing} />
        </CardContent></Card>
      ))}
    </div>
  )
}
