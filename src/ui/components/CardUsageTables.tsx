// What cards cost in LLM use, by kind of task and by agent, with the outliers under them (GET /api/board/usage;
// design: docs/USING.md#usage-per-card). Every figure is equivalent API cost at list prices.

import { Card, CardContent } from '@/components/ui/card'
import type { CardUsageGroup, CardUsageReport, JobUsageReport, JobUsageRow, JobUsageTotals, PlanMeterAccount } from '../api.ts'
import { compact, money, unattributedSplit } from '../../lib/core/usage-words.ts'
import { taskHref } from '../../lib/core/bot-tabs.ts'
import { Section } from './Section.tsx'
import { Link } from './bot-parts.tsx'

/** "≈ 3% of week" for a cost, from the account's calibration; '' when there is none. */
export function weekShare(costUsd: number, a: Pick<PlanMeterAccount, 'calibration'> | undefined): string {
  const c = a?.calibration
  if (!c || !(costUsd >= 0)) return ''
  const p = costUsd / c.dollarsPer1Pct
  return p < 0.1 ? '≈ <0.1% of week' : `≈ ${p < 10 ? p.toFixed(1) : Math.round(p)}% of week`
}

/** Which account an agent's cost counts against: the one whose computer runs it; for a kind of task (any agent), only when there is one estimated account. */
export function accountFor(plans: readonly PlanMeterAccount[], agent: string | null): PlanMeterAccount | undefined {
  const estimated = plans.filter(p => p.calibration)
  if (agent === null) return estimated.length === 1 ? estimated[0] : undefined
  return estimated.find(p => p.agents.includes(agent))
}

const tokensOf = (t: CardUsageGroup['tokens']): number => t.input + t.output + t.cacheRead + t.cacheWrite

function GroupTable({ title, what, groups, plans, byAgent }: { title: string; what: string; groups: readonly CardUsageGroup[]; plans: readonly PlanMeterAccount[]; byAgent: boolean }) {
  return (
    <Card><CardContent>
      <div className="mb-2 text-xs text-faint">{title}</div>
      {groups.length === 0 ? <p className="m-0 text-xs text-dim">Nothing costed yet.</p> : (
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-dim">
              <th className="font-normal">{what}</th>
              <th className="text-right font-normal">Cards</th>
              <th className="text-right font-normal">Median</th>
              <th className="text-right font-normal">p90</th>
              <th className="text-right font-normal">Total</th>
            </tr>
          </thead>
          <tbody>
            {groups.map(g => (
              <tr key={g.key} title={`${compact(tokensOf(g.tokens))} tokens`}>
                <td className="py-1 tabular-nums">{g.key}</td>
                <td className="text-right tabular-nums">{g.cards}</td>
                <td className="text-right tabular-nums">{money(g.medianUsd)}</td>
                <td className="text-right tabular-nums">{money(g.p90Usd)}</td>
                <td className="text-right tabular-nums">{money(g.totalUsd)}{weekShare(g.totalUsd, accountFor(plans, byAgent ? g.key : null)) && <span className="ml-2 text-dim" title="An estimate from the plan meter's history">{weekShare(g.totalUsd, accountFor(plans, byAgent ? g.key : null))}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </CardContent></Card>
  )
}

/** One block per agent: its own session, its clones and the workers that ran jobs for it, with host and cost, dearest first. Totals are exact: spend on no card counts too. */
export function WhereTables({ report }: { report: CardUsageReport }) {
  const agents = report.agents ?? []
  if (!agents.length) return <p className="m-0 text-xs text-dim">Nothing costed yet.</p>
  return (
    <div className="grid cols2">
      {agents.map(a => (
        <Card key={a.agent}><CardContent data-testid="where-block">
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <span className="tabular-nums text-xs font-semibold">{a.agent}</span>
            <span className="tabular-nums text-xs" title={`${compact(a.totalTokens)} tokens`}>{a.costUsd === null ? 'n/a' : money(a.costUsd)}</span>
          </div>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs">
            {a.places.map(p => (
              <li key={p.label} className="flex flex-wrap items-baseline gap-x-2" title={`${compact(tokensOf(p.tokens))} tokens`}>
                <span>{p.label}{p.subagentUsd ? <span className="text-dim"> (incl. sub-agents {money(p.subagentUsd)})</span> : null}</span>
                <span className="ml-auto tabular-nums">{p.costUsd === null ? 'n/a' : `${p.approxUsd ? '≈ ' : ''}${money(p.costUsd)}`}</span>
              </li>
            ))}
          </ul>
        </CardContent></Card>
      ))}
    </div>
  )
}

const tokensTotal = (t: JobUsageTotals['tokens']): number => t.input + t.output + t.cacheRead + t.cacheWrite
/** "$1.20", "$1.20 + ≈ $0.40 list price", "≈ $0.40 list price", or "n/a" when nothing was priced. */
export function jobCostWords(t: Pick<JobUsageTotals, 'costUsd' | 'approxUsd' | 'unpriced' | 'jobs'>): string {
  const parts: string[] = []
  if (t.costUsd > 0) parts.push(money(t.costUsd))
  if (t.approxUsd > 0) parts.push(`${t.costUsd > 0 ? '+ ' : ''}≈ ${money(t.approxUsd)} list price`)
  return parts.length ? parts.join(' ') : t.unpriced === t.jobs ? 'n/a' : money(0)
}

function RunRows({ rows, label }: { rows: JobUsageRow[]; label: string }) {
  if (!rows.length) return <p className="m-0 text-xs text-dim">No {label} with usage yet.</p>
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs" data-testid="job-usage-rows">
      {rows.map(r => (
        <li key={`${r.kind}:${r.id}`} className="flex flex-wrap items-baseline gap-x-2" title={`${r.kind} ${r.id} · ${compact(tokensTotal(r.tokens))} tokens${r.model ? ` · ${r.model}` : ''}`}>
          <span className="tabular-nums">{r.agent ?? r.kind}</span>
          <span className="text-dim">{r.computer}{r.card ? ` · ${r.card}` : ' · no card'}</span>
          <span className="ml-auto tabular-nums">{r.costUsd === null ? 'n/a' : r.approx && r.approxUsd < r.costUsd ? `${money(r.costUsd - r.approxUsd)} + ≈ ${money(r.approxUsd)} (list price)` : `${r.approx ? '≈ ' : ''}${money(r.costUsd)}${r.approx ? ' (list price)' : ''}`}</span>
        </li>
      ))}
    </ul>
  )
}

/** Jobs and clones, from the job records: by computer, by kind, and the dearest of each. Counts the ones on no card too. */
export function JobUsageTables({ report }: { report: JobUsageReport }) {
  if (!report.computers.length) return <p className="m-0 text-xs text-dim">No job or clone has reported usage in the last {report.days} days.</p>
  return (
    <div className="flex flex-col gap-3">
      <div className="grid cols2">
        <Card><CardContent data-testid="job-usage-computers">
          <div className="mb-2 text-xs font-semibold">By computer · last {report.days} days</div>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs">
            {report.computers.map(c => (
              <li key={c.computer} className="flex flex-wrap items-baseline gap-x-2" title={`${compact(tokensTotal(c.tokens))} tokens`}>
                <span className="tabular-nums">{c.computer}</span>
                <span className="text-dim">{c.jobKind.job} job{c.jobKind.job === 1 ? '' : 's'}, {c.jobKind.clone} clone{c.jobKind.clone === 1 ? '' : 's'}</span>
                <span className="ml-auto tabular-nums">{jobCostWords(c)}</span>
              </li>
            ))}
          </ul>
        </CardContent></Card>
        <Card><CardContent data-testid="job-usage-kinds">
          <div className="mb-2 text-xs font-semibold">By kind</div>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs">
            {(['job', 'clone'] as const).map(k => (
              <li key={k} className="flex flex-wrap items-baseline gap-x-2">
                <span>{k === 'job' ? 'Jobs' : 'Clones'} ({report.kinds[k].jobs})</span>
                <span className="ml-auto tabular-nums">{jobCostWords(report.kinds[k])}</span>
              </li>
            ))}
            <li className="flex flex-wrap items-baseline gap-x-2 text-dim">
              <span>of which on no card ({report.noCard.jobs})</span>
              <span className="ml-auto tabular-nums">{jobCostWords(report.noCard)}</span>
            </li>
          </ul>
        </CardContent></Card>
      </div>
      <div className="grid cols2">
        <Card><CardContent><div className="mb-2 text-xs font-semibold">Dearest jobs</div><RunRows rows={report.topJobs} label="jobs" /></CardContent></Card>
        <Card><CardContent><div className="mb-2 text-xs font-semibold">Dearest clones</div><RunRows rows={report.topClones} label="clones" /></CardContent></Card>
      </div>
    </div>
  )
}

const day = (iso: string | null): string => (iso ? iso.slice(0, 10) : '?')

/** One block per session, dearest first: agent, kind and computer, first and last slice, cost, cost per day, and each card it worked on, then what was on no single card. */
export function SessionTables({ report }: { report: CardUsageReport }) {
  const sessions = report.sessions ?? []
  if (!sessions.length) return <p className="m-0 text-xs text-dim">Nothing costed yet.</p>
  return (
    <div className="grid cols2">
      {sessions.map(s => (
        <Card key={`${s.agent}:${s.id}`}><CardContent data-testid="session-block" title={`Session ${s.id}`}>
          <div className="mb-1 flex items-baseline justify-between gap-2">
            <span className="tabular-nums text-xs font-semibold">{s.agent}</span>
            <span className="tabular-nums text-xs" title={`${compact(s.totalTokens)} tokens`}>{s.costUsd === null ? 'n/a' : `${s.approxUsd ? '≈ ' : ''}${money(s.costUsd)}`}</span>
          </div>
          <div className="mb-2 text-xs text-dim">
            {s.label.slice(s.id.length + 3)} · {day(s.started)} to {day(s.lastActive)}{s.costPerDayUsd !== null ? ` · ${money(s.costPerDayUsd)}/day` : ''}{s.subagentUsd ? ` · incl. sub-agents ${money(s.subagentUsd)}` : ''}
          </div>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs">
            {s.cards.map(c => (
              <li key={c.card} className="flex flex-wrap items-baseline gap-x-2">
                <Link to={taskHref(s.agent, c.card)}>{c.card}</Link>
                <span className="ml-auto tabular-nums">{money(c.costUsd)} <span className="text-dim">{Math.round(c.share * 100)}%</span></span>
              </li>
            ))}
            {s.offCardUsd > 0 && (
              <li className="flex flex-wrap items-baseline gap-x-2"><span className="text-dim">not on one card</span><span className="ml-auto tabular-nums">{money(s.offCardUsd)}</span></li>
            )}
          </ul>
        </CardContent></Card>
      ))}
    </div>
  )
}

/** Each kind of work with its cost and share, split into main session, sub-agents, clones and jobs. Unlabeled and no-card are rows of their own, never hidden. */
export function KindTables({ report }: { report: CardUsageReport }) {
  const kinds = report.kinds ?? []
  if (!kinds.length) return <p className="m-0 text-xs text-dim">Nothing costed yet.</p>
  return (
    <Card><CardContent>
      <ul className="m-0 flex list-none flex-col gap-3 p-0 text-xs" data-testid="kind-rows">
        {kinds.map(k => {
          const parts = ([['main session', k.split.main], ['sub-agents', k.split.subagents], ['clones', k.split.clones], ['jobs', k.split.jobs]] as const).filter(([, v]) => v > 0)
          const dim = k.kind === 'unlabeled' || k.kind === 'no-card'
          return (
            <li key={k.kind} data-testid="kind-row" className="flex flex-col gap-1">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className={dim ? 'text-dim' : 'font-semibold'}>{k.label}</span>
                <span className="ml-auto tabular-nums">{money(k.costUsd)} <span className="text-dim">{Math.round(k.share * 100)}%</span></span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded bg-muted"><div className="h-full bg-accent-from" style={{ width: `${Math.max(1, Math.round(k.share * 100))}%` }} /></div>
              {parts.length > 0 && <div className="flex flex-wrap gap-x-3 text-dim">{parts.map(([n, v]) => <span key={n}>{n} <span className="tabular-nums">{money(v)}</span></span>)}</div>}
            </li>
          )
        })}
      </ul>
    </CardContent></Card>
  )
}

/** The two tables, the outliers and the line for spend on no card. `byLabel` and `byAgent` are the report grouped each way. */
export function CardUsageTables({ byLabel, byAgent, plans = [] }: { byLabel: CardUsageReport; byAgent: CardUsageReport; plans?: readonly PlanMeterAccount[] }) {
  const un = byLabel.unattributed
  const outliers = byLabel.outliers
  const split = unattributedSplit(un)
  return (
    <>
      <div className="grid cols2">
        <GroupTable title="By kind of task" what="Label" groups={byLabel.groups} plans={plans} byAgent={false} />
        <GroupTable title="By agent" what="Agent" groups={byAgent.groups} plans={plans} byAgent />
      </div>
      <Section title="Outliers" note="over the p90 of their label, and over $0.50" className="mt-3">
        <Card><CardContent>
          {outliers.length === 0 ? <p className="m-0 text-xs text-dim">No outliers.</p> : (
            <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs">
              {outliers.map(o => (
                <li key={`${o.label}:${o.id}`} className="flex flex-wrap items-baseline gap-x-2">
                  <Link to={taskHref(o.agent, o.id)}>{o.id}</Link>
                  <span className="text-dim">{o.agent} · {o.label}</span>
                  <span className="ml-auto tabular-nums">{money(o.costUsd)}{o.xMedian !== null && <span className="ml-2 text-dim">{o.xMedian}x median</span>}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent></Card>
      </Section>
      <p className="mt-2 mb-0 text-xs text-dim">
        {un.costUsd > 0 ? `${money(un.costUsd)} was spent on no card.` : 'No cost was recorded on no card.'}{split ? ` By kind: ${split}.` : ''} Figures are what the work would cost at API list prices. “% of week” is an estimate from the plan meter’s history, not a measurement.
      </p>
    </>
  )
}
