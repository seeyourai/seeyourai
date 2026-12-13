// What cards cost in LLM use, by kind of task and by agent, with the outliers under them (GET /api/board/usage;
// design: docs/design/usage-per-card.md, section 6). Every figure is equivalent API cost at list prices.

import { Card, CardContent } from '@/components/ui/card'
import type { CardUsageGroup, CardUsageReport } from '../api.ts'
import { compact, money, unattributedSplit } from '../format.ts'
import { taskHref } from '../bot-tabs.ts'
import { Section } from './Section.tsx'
import { Link } from './bot-parts.tsx'

const tokensOf = (t: CardUsageGroup['tokens']): number => t.input + t.output + t.cacheRead + t.cacheWrite

function GroupTable({ title, what, groups }: { title: string; what: string; groups: readonly CardUsageGroup[] }) {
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
                <td className="text-right font-mono">{money(g.totalUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </CardContent></Card>
  )
}

/** The two tables, the outliers and the line for spend on no card. `byLabel` and `byAgent` are the report grouped each way. */
export function CardUsageTables({ byLabel, byAgent }: { byLabel: CardUsageReport; byAgent: CardUsageReport }) {
  const un = byLabel.unattributed
  const outliers = byLabel.outliers
  const split = unattributedSplit(un)
  return (
    <>
      <div className="grid cols2">
        <GroupTable title="By kind of task" what="Label" groups={byLabel.groups} />
        <GroupTable title="By agent" what="Agent" groups={byAgent.groups} />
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
        {un.costUsd > 0 ? `${money(un.costUsd)} was spent on no card.` : 'No cost was recorded on no card.'}{split ? ` By kind: ${split}.` : ''} Figures are what the work would cost at API list prices.
      </p>
    </>
  )
}
