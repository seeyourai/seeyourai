// Usage — what the fleet costs, by model and by project.
//
// This is the one place a component borrowed from the See Your AI app would
// have fit conceptually (a cost heatmap), but that component ships no props and
// no fetch — it renders fixed sample data. Rather than wire the harness's real
// numbers into a demo shell, the same idea is rebuilt here against the actual
// /api/usage shape, in the same spirit: plain SVG, no chart library.

import { useState, type CSSProperties, type ReactNode } from 'react'
import { ChevronRightIcon } from 'lucide-react'
import { api, compact, money, type PlanMeterReport, type Usage } from '../api.ts'
import { Button } from '../components/ui/button.tsx'
import { cn } from '@/lib/utils'
import { useDesk } from '../canvas/useDesk.ts'
import { cardsEmpty, detailsOpen, jobsEmpty, kindsEmpty, localDetailsStore, rememberDetails, sessionsEmpty, whereEmpty } from '../usage-details.ts'
import { allTimeLabel, runningWords, type Spend, SPEND_COVERS, spendSplit } from '../../plan/view.ts'
import { navigate, usePathname, usePoll } from '../hooks.ts'
import { CapacityView } from './CapacityView.tsx'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ApiKeys } from '../components/ApiKeys.tsx'
import { Panel, Stat } from '../components/basics.tsx'
import { CostTimeline } from '../components/CostTimeline.tsx'
import { Card, CardContent } from '@/components/ui/card'
import { Bar } from '../components/Bar.tsx'
import { CardUsageTables, JobUsageTables, KindTables, SessionTables, WhereTables } from '../components/CardUsageTables.tsx'
import { Section } from '../components/Section.tsx'
import { WindowUsage } from '../components/WindowUsage.tsx'
import { PlansHourly, PlansNote, PlansSection } from '../components/PlansSection.tsx'

/** Input and output costs at list prices, as one proportional bar. */
export function CostSplit({ breakdown }: { breakdown: Usage['breakdown'] }) {
  const cacheRead = { label: 'already cached (re-read)', cost: breakdown.cacheRead, color: 'bg-info' }
  const cacheWrite = { label: 'saved to cache', cost: breakdown.cacheWrite, color: 'bg-(--violet)' }
  const input = { label: 'new, not cached', cost: breakdown.input, color: 'bg-accent-from' }
  const output = { label: 'written by the model', cost: breakdown.output, color: 'bg-accent-to' }
  const inputTotal = cacheRead.cost + cacheWrite.cost + input.cost
  const total = inputTotal + output.cost
  const barParts = [cacheRead, cacheWrite, output, input].filter(part => part.cost > 0)
  const groups = [
    { label: 'Input', subtotal: inputTotal, parts: [cacheRead, cacheWrite, input] },
    { label: 'Output', subtotal: output.cost, parts: [output] },
  ]

  return (
    <Card><CardContent>
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
        <span className="text-xs font-semibold text-dim">Where the money goes</span>
        <span className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="text-xs tabular-nums">{money(total)}</span>
          <span className="text-xs text-dim">at API list prices</span>
        </span>
      </div>
      <div className="flex h-2.5 rounded-full overflow-hidden bg-raised">
        {barParts.map(part => (
          <div key={part.label} className={`w-(--w) ${part.color}`} style={{ '--w': `${(part.cost / total) * 100}%` } as CSSProperties} title={`${part.label} — ${money(part.cost)}`} />
        ))}
      </div>
      <div className="mt-3 flex flex-col gap-3 desk:flex-row desk:flex-wrap desk:gap-x-6">
        {groups.map(group => (
          <div key={group.label} className="min-w-0">
            <div className="flex items-baseline gap-2 text-xs">
              <span className="font-semibold">{group.label}</span>
              <span className="tabular-nums">{money(group.subtotal)}</span>
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-dim">
              {group.parts.map(part => (
                <span key={part.label} className="inline-flex items-center gap-1.5">
                  <span className={`st ${part.color}`} />
                  <span>{part.label}</span>
                  <span className="tabular-nums">{money(part.cost)}</span>
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="mt-3 mb-0 text-xs text-dim">
        On a plan this is not your bill; it measures the work done. Each turn resends the whole conversation;
        most of it is re-read from the cache at a tenth of the price.
      </p>
    </CardContent></Card>
  )
}

/** Horizontal ranked bars — used for both models and projects. */
function Ranked({ title, rows }: { title: string; rows: { label: string; value: number; sub?: string }[] }) {
  const max = Math.max(1, ...rows.map(r => r.value))
  return (
    <Card><CardContent>
      <div className="mb-3 text-xs font-semibold text-dim">{title}</div>
      <div className="flex flex-col">
        {rows.map(r => (
          <div key={r.label} className="py-[7px]">
            <div className="mb-[5px] flex items-center justify-between gap-2.5">
              <span className="overflow-hidden text-xs text-ellipsis whitespace-nowrap">{r.label}</span>
              <span className="ml-2.5 flex-none text-xs text-faint tabular-nums">
                {r.sub && <span className="mr-2">{r.sub}</span>}
                {money(r.value)}
              </span>
            </div>
            <Bar pct={(r.value / max) * 100} />
          </div>
        ))}
      </div>
    </CardContent></Card>
  )
}

/** The plan meter, read once for the page: the plans at the top and the hourly bars and note under Details. */
type PlanState = ReturnType<typeof usePoll<PlanMeterReport>>

/** The plan cards: each account's meter line and chart. The hourly bars and the estimate note are in Details. */
function Plans({ state }: { state: PlanState }) {
  return <Panel state={state} what="Reading the plan meter">{r => <PlansSection accounts={r.accounts} unmetered={r.unmetered} providers={r.providers} showHourly={false} showNote={false} />}</Panel>
}

/** One section of Details that reads its own data and draws nothing when `empty` says there is nothing to show. */
function DetailSection<T>({ state, what, empty, title, note, children }: { state: ReturnType<typeof usePoll<T>>; what: string; empty: (r: T) => boolean; title: string; note?: string; children: (r: T) => ReactNode }) {
  return (
    <Panel state={state} what={what}>
      {r => empty(r) ? null : <Section title={title} note={note} className="mt-6">{children(r)}</Section>}
    </Panel>
  )
}

/** Everything under the plans, in one fold: closed on a phone, open on a wide screen, and the choice is kept in this browser. */
function UsageDetails({ u, plans }: { u: Usage; plans: PlanState }) {
  const wide = useDesk()
  const [open, setOpen] = useState(() => detailsOpen(localDetailsStore(), wide))
  const toggle = () => { rememberDetails(localDetailsStore(), !open); setOpen(!open) }
  return (
    <div data-testid="usage-details">
      <Button type="button" variant="ghost" className="mt-4 h-11 w-full justify-start gap-2 px-0.5 text-sm hover:bg-transparent" aria-expanded={open} aria-controls="usage-details-body" onClick={toggle}>
        <ChevronRightIcon aria-hidden className={cn('size-3.5 flex-none text-dim transition-transform', open && 'rotate-90')} />
        <b className="font-semibold text-fg">All the numbers</b>
      </Button>
      <div id="usage-details-body" hidden={!open}>{open ? <DetailsBody u={u} plans={plans} /> : null}</div>
    </div>
  )
}

function DetailsBody({ u, plans }: { u: Usage; plans: PlanState }) {
  const byLabel = usePoll(() => api.boardUsage('label'), 60_000)
  const byAgent = usePoll(() => api.boardUsage('agent'), 60_000)
  const where = usePoll(() => api.boardUsage('where'), 60_000)
  const jobs = usePoll(() => api.jobUsage(), 60_000)
  const sessions = usePoll(() => api.boardUsage('session'), 60_000)
  const kinds = usePoll(() => api.boardUsage('kind'), 60_000)
  const cards = { data: byLabel.data && byAgent.data ? { byLabel: byLabel.data, byAgent: byAgent.data } : null, error: byLabel.error ?? byAgent.error, loading: byLabel.loading || byAgent.loading, reload: byLabel.reload }
  // Everything that can be empty has been read, and every one of them was.
  const allEmpty = !!(where.data && jobs.data && sessions.data && kinds.data && cards.data)
    && whereEmpty(where.data) && jobsEmpty(jobs.data) && sessionsEmpty(sessions.data) && kindsEmpty(kinds.data) && cardsEmpty(cards.data.byLabel, cards.data.byAgent)
  return (
    <>
      <p className="mt-0 mb-0 text-xs text-dim tabular-nums" data-testid="usage-tokens">
        {compact(u.totals.tokens.input)} input tokens · {compact(u.totals.tokens.output)} output · {compact(u.totals.tokens.cacheRead)} cache reads · {compact(u.totals.messages)} messages
      </p>
      <Panel state={plans}>{r => (<div className="mt-2 flex flex-col gap-2"><PlansHourly accounts={r.accounts} /><PlansNote /></div>)}</Panel>

      <Section title="Last hours" note="what started the work, which cards, and where it ran, with each one's cost and share" className="mt-6">
        <WindowUsage />
      </Section>

      <Section title="Cost over time" className="mt-6">
        <CostTimeline usage={u} />
      </Section>

      <DetailSection state={where} what="Reading where the work ran" empty={whereEmpty} title="By where it ran" note="each agent's own session, its clones and the computers that ran jobs for it">{r => <WhereTables report={r} />}</DetailSection>
      <DetailSection state={jobs} what="Reading job usage" empty={jobsEmpty} title="Jobs and clones" note="what the computers that ran jobs for you reported, with or without a card; ≈ is a list price, not a charge">{r => <JobUsageTables report={r} />}</DetailSection>
      <DetailSection state={sessions} what="Reading usage by session" empty={sessionsEmpty} title="By session" note="each agent session, clone and job, with the cards it worked on">{r => <SessionTables report={r} />}</DetailSection>
      <DetailSection state={kinds} what="Reading usage by kind of work" empty={kindsEmpty} title="By kind of work" note="what each kind of work cost, and who spent it; work with no kind or no card is shown as its own row">{r => <KindTables report={r} />}</DetailSection>
      <DetailSection state={cards} what="Reading card usage" empty={r => cardsEmpty(r.byLabel, r.byAgent)} title="Cost per card">{r => <CardUsageTables byLabel={r.byLabel} byAgent={r.byAgent} plans={plans.data?.accounts ?? []} />}</DetailSection>
      {allEmpty && <p className="mt-6 mb-0 text-xs text-dim" data-testid="usage-details-empty">Nothing recorded yet by where it ran, job, session, kind of work or card.</p>}

      <Section title="Breakdown" className="mt-6">
        <CostSplit breakdown={u.breakdown} />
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
  )
}

/** Under the four numbers: whose work they are, what they mean, and how the all-time one splits. */
export function SpendCovers({ spend }: { spend: Spend }) {
  const split = spendSplit(spend, 'all', money)
  return (
    <div className="mt-2 px-0.5 text-xs text-dim" data-testid="usage-covers">
      {split && <p className="m-0 tabular-nums">All time: {split}</p>}
      <p className="mt-1 mb-0">{[SPEND_COVERS, runningWords(spend.running)].filter(Boolean).join(' ')}</p>
    </div>
  )
}

function SpendTab() {
  const state = usePoll(() => api.usage(), 60_000)
  const plans = usePoll(() => api.planMeter(), 60_000)
  return (
    <Panel state={state} what="Reading usage">
      {u => (
        <>
          {/* Four tiles, two by two at every width: what it cost. */}
          <div className="grid grid-cols-2 gap-3" data-testid="usage-tiles">
            <Stat n={money(u.spend.total.today)} k="Today" />
            <Stat n={money(u.spend.total.week)} k={u.weekLabel} />
            <Stat n={money(u.spend.total.month)} k={u.monthLabel} />
            <Stat n={money(u.spend.total.all)} k={allTimeLabel(u.spend)} />
          </div>
          <SpendCovers spend={u.spend} />

          <Section title="Plans" className="mt-6">
            <Plans state={plans} />
          </Section>

          <div className="mt-6 empty:hidden"><ApiKeys /></div>

          <UsageDetails u={u} plans={plans} />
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
      <h1 className="page">Usage</h1>
      <Tabs value={tab} onValueChange={v => navigate(v === 'agents' ? '/usage?tab=agents' : '/usage')} className="mb-3.5">
        <TabsList aria-label="Usage" className="h-10 max-w-full max-desk:h-11 pointer-coarse:h-11">
          {USAGE_TABS.map(t => <TabsTrigger key={t.id} value={t.id} className="px-3">{t.label}</TabsTrigger>)}
        </TabsList>
      </Tabs>
      {tab === 'agents' ? <CapacityView /> : <SpendTab />}
    </>
  )
}
