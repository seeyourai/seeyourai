// Usage — what the fleet costs, by model and by project.
//
// This is the one place a component borrowed from the See Your AI app would
// have fit conceptually (a cost heatmap), but that component ships no props and
// no fetch — it renders fixed sample data. Rather than wire the harness's real
// numbers into a demo shell, the same idea is rebuilt here against the actual
// /api/usage shape, in the same spirit: plain SVG, no chart library.

import type { CSSProperties } from 'react'
import { api, compact, money, type Usage } from '../api.ts'
import { navigate, usePathname, usePoll } from '../hooks.ts'
import { CapacityView } from './CapacityView.tsx'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Panel, Stat } from '../components/basics.tsx'
import { CostTimeline } from '../components/CostTimeline.tsx'
import { Card, CardContent } from '@/components/ui/card'
import { Section } from '../components/Section.tsx'

/** Cost split across input / output / cache, as one proportional bar. */
function CostSplit({ u }: { u: Usage }) {
  const parts = [
    { k: 'cache read', v: u.breakdown.cacheRead, c: 'bg-info' },
    { k: 'cache write', v: u.breakdown.cacheWrite, c: 'bg-(--violet)' },
    { k: 'output', v: u.breakdown.output, c: 'bg-accent-to' },
    { k: 'input', v: u.breakdown.input, c: 'bg-accent-from' },
  ].filter(p => p.v > 0)
  const total = parts.reduce((a, p) => a + p.v, 0) || 1

  return (
    <Card><CardContent>
      <div className="row between mb-2.5">
        <span className="tiny faint uppercase tracking-[.08em]">Where the money goes</span>
        <span className="mono-sm">{money(total)}</span>
      </div>
      <div className="flex h-2.5 rounded-full overflow-hidden bg-raised">
        {parts.map(p => (
          <div key={p.k} className={`w-(--w) ${p.c}`} style={{ '--w': `${(p.v / total) * 100}%` } as CSSProperties} title={`${p.k} — ${money(p.v)}`} />
        ))}
      </div>
      <div className="row gap-3.5 mt-2.5 flex-wrap">
        {parts.map(p => (
          <span key={p.k} className="tiny muted row gap-1.5">
            <span className={`dot ${p.c}`} />
            {p.k} <span className="faint mono-sm">{money(p.v)}</span>
          </span>
        ))}
      </div>
      <div className="tiny faint mt-2.5">
        Cache reads are billed at a fraction of input price — a large cache-read
        share is the pricing working, not waste.
      </div>
    </CardContent></Card>
  )
}

/** Horizontal ranked bars — used for both models and projects. */
function Ranked({ title, rows }: { title: string; rows: { label: string; value: number; sub?: string }[] }) {
  const max = Math.max(1, ...rows.map(r => r.value))
  return (
    <Card><CardContent>
      <div className="tiny faint uppercase tracking-[.08em] mb-3">{title}</div>
      <div className="list">
        {rows.map(r => (
          <div key={r.label} className="py-[7px]">
            <div className="row between mb-[5px]">
              <span className="small mono-sm overflow-hidden text-ellipsis whitespace-nowrap">{r.label}</span>
              <span className="small mono-sm faint flex-none ml-2.5">
                {r.sub && <span className="mr-2">{r.sub}</span>}
                {money(r.value)}
              </span>
            </div>
            <div className="bar"><i className="w-(--w)" style={{ '--w': `${Math.max(1.5, (r.value / max) * 100)}%` } as CSSProperties} /></div>
          </div>
        ))}
      </div>
    </CardContent></Card>
  )
}

function SpendTab() {
  const state = usePoll(() => api.usage(), 60_000)
  return (
    <Panel state={state} what="Reading usage">
      {u => (
        <>
          <div className="grid cols4">
            <Stat n={money(u.totals.costToday)} k="today" />
            <Stat n={money(u.totals.costWeek)} k={u.weekLabel} />
            <Stat n={money(u.totals.costMonth)} k={u.monthLabel} />
            <Stat n={money(u.totals.cost)} k="all time" />
          </div>

          <div className="grid cols4 mt-3">
            <Stat n={compact(u.totals.tokens.input)} k="input tokens" />
            <Stat n={compact(u.totals.tokens.output)} k="output tokens" />
            <Stat n={compact(u.totals.tokens.cacheRead)} k="cache reads" />
            <Stat n={compact(u.totals.messages)} k="messages" />
          </div>

          <Section title="Cost over time" className="mt-6">
            <CostTimeline usage={u} />
          </Section>

          <Section title="Breakdown" className="mt-6">
            <CostSplit u={u} />
          </Section>

          <div className="grid cols2 mt-3">
            <Ranked
              title="By model"
              rows={u.models.slice(0, 8).map(m => ({
                label: m.model.replace(/^claude-/, ''),
                value: m.cost,
                sub: m.priced ? `${compact(m.messages)} msg` : 'unpriced',
              }))}
            />
            <Ranked
              title="By project"
              rows={u.projects.slice(0, 8).map(p => ({ label: p.label, value: p.cost }))}
            />
          </div>
        </>
      )}
    </Panel>
  )
}

/** The two tabs of the Usage page; the chosen one is in the address (`?tab=agents`), so a reload or a link keeps it. */
export const USAGE_TABS = [
  { id: 'spend', label: 'Spend' },
  { id: 'agents', label: 'Agents and limits' },
] as const
export type UsageTab = (typeof USAGE_TABS)[number]['id']

/** The tab an address asks for: Spend unless it says `tab=agents`. */
export function usageTabOf(path: string): UsageTab {
  return new URLSearchParams(path.split('?')[1] ?? '').get('tab') === 'agents' ? 'agents' : 'spend'
}

export function UsageView() {
  const tab = usageTabOf(usePathname())
  return (
    <>
      <Tabs value={tab} onValueChange={v => navigate(v === 'agents' ? '/usage?tab=agents' : '/usage')} className="mb-3.5">
        <TabsList aria-label="Usage" className="h-10 max-w-full max-desk:h-11 pointer-coarse:h-11">
          {USAGE_TABS.map(t => <TabsTrigger key={t.id} value={t.id} className="px-3">{t.label}</TabsTrigger>)}
        </TabsList>
      </Tabs>
      {tab === 'agents' ? <CapacityView /> : <SpendTab />}
    </>
  )
}
