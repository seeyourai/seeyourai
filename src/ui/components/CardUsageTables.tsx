// What cards cost in LLM use, by kind of task and by agent, with the outliers under them (GET /api/board/usage;
// design: docs/design/usage-per-card.md, section 6). Every figure is equivalent API cost at list prices.

import { Card, CardContent } from '@/components/ui/card'
import type { CardUsageGroup, CardUsageReport, PlanMeterAccount } from '../api.ts'
import { compact, money, unattributedSplit } from '../format.ts'
import { taskHref } from '../bot-tabs.ts'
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
      <div className="mb-2 text-[11px] text-faint uppercase tracking-[.08em]">{title}</div>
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
                <td className="py-1 font-mono">{g.key}</td>
                <td className="text-right font-mono">{g.cards}</td>
                <td className="text-right font-mono">{money(g.medianUsd)}</td>
                <td className="text-right font-mono">{money(g.p90Usd)}</td>
                <td className="text-right font-mono">{money(g.totalUsd)}{weekShare(g.totalUsd, accountFor(plans, byAgent ? g.key : null)) && <span className="ml-2 text-dim" title="An estimate from the plan meter's history">{weekShare(g.totalUsd, accountFor(plans, byAgent ? g.key : null))}</span>}</td>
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
            <span className="font-mono text-xs font-semibold">{a.agent}</span>
            <span className="font-mono text-xs" title={`${compact(a.totalTokens)} tokens`}>{a.costUsd === null ? 'n/a' : money(a.costUsd)}</span>
          </div>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs">
            {a.places.map(p => (
              <li key={p.label} className="flex flex-wrap items-baseline gap-x-2" title={`${compact(tokensOf(p.tokens))} tokens`}>
                <span>{p.label}{p.subagentUsd ? <span className="text-dim"> (incl. sub-agents {money(p.subagentUsd)})</span> : null}</span>
                <span className="ml-auto font-mono">{p.costUsd === null ? 'n/a' : money(p.costUsd)}</span>
              </li>
            ))}
          </ul>
        </CardContent></Card>
      ))}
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
        <Card key={`${s.agent}:${s.id}`}><CardContent data-testid="session-block">
          <div className="mb-1 flex items-baseline justify-between gap-2">
            <span className="font-mono text-xs font-semibold">{s.agent} · {s.id}</span>
            <span className="font-mono text-xs" title={`${compact(s.totalTokens)} tokens`}>{s.costUsd === null ? 'n/a' : money(s.costUsd)}</span>
          </div>
          <div className="mb-2 text-xs text-dim">
            {s.label.slice(s.id.length + 3)} · {day(s.started)} to {day(s.lastActive)}{s.costPerDayUsd !== null ? ` · ${money(s.costPerDayUsd)}/day` : ''}{s.subagentUsd ? ` · incl. sub-agents ${money(s.subagentUsd)}` : ''}
          </div>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs">
            {s.cards.map(c => (
              <li key={c.card} className="flex flex-wrap items-baseline gap-x-2">
                <Link to={taskHref(s.agent, c.card)}>{c.card}</Link>
                <span className="ml-auto font-mono">{money(c.costUsd)} <span className="text-dim">{Math.round(c.share * 100)}%</span></span>
              </li>
            ))}
            {s.offCardUsd > 0 && (
              <li className="flex flex-wrap items-baseline gap-x-2"><span className="text-dim">not on one card</span><span className="ml-auto font-mono">{money(s.offCardUsd)}</span></li>
            )}
          </ul>
        </CardContent></Card>
      ))}
    </div>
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
                  <span className="ml-auto font-mono">{money(o.costUsd)}{o.xMedian !== null && <span className="ml-2 text-dim">{o.xMedian}x median</span>}</span>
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
