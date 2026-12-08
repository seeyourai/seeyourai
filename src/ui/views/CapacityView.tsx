// Capacity — how many agents and sub-agents ran on this machine, on which models, how deep, and
// what they used, beside the plan meter, so a big batch can be read against the plan.
// Everything comes from /api/capacity (lib/claude/capacity.ts), the sentences included: they
// are computed there from the numbers, never written by a model.
//
// A cheap model spawning a dear one (fable → opus) is normal, and is shown as a hand-off, not
// as a warning.

import { useState, type CSSProperties, type ReactNode } from 'react'
import { api, ApiError, compact, shortModel, type Capacity, type CapacityAgentNode, type CapacitySession, type CapacityTokens, type CapacityWindow, type PlanMeter } from '../api.ts'
import { navigate, usePathname, usePoll } from '../hooks.ts'
import { Panel, Stat } from '../components/basics.tsx'
import { modelColor } from '../components/CostTimeline.tsx'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Section } from '../components/Section.tsx'

const WINDOWS: Array<{ id: CapacityWindow; label: string }> = [
  { id: 'now', label: 'Now' },
  { id: 'hour', label: 'Last hour' },
  { id: 'today', label: 'Today' },
  { id: 'week', label: '7 days' },
]

const total = (t: CapacityTokens) => t.input + t.output + t.cacheRead + t.cacheWrite

/** "45s", "12m", "3h 5m", "2d 4h". */
function span(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 48) return `${h}h${m % 60 ? ` ${m % 60}m` : ''}`
  return `${Math.floor(h / 24)}d ${h % 24}h`
}

const label = (k: string) => <div className="tiny faint uppercase tracking-[.08em]">{k}</div>

function ModelDot({ model }: { model: string | null }) {
  return <span className="dot bg-(--c)" style={{ '--c': model ? modelColor(model) : '#555' } as CSSProperties} />
}

// The meter as cached (bot sessions keep it warm). Refresh reads it live once, on the daemon,
// and updates that cache; nothing here reads it live on its own.
function PlanCard({ plan: polled }: { plan: PlanMeter }) {
  const [refreshed, setRefreshed] = useState<PlanMeter | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const newest = (a: PlanMeter, b: PlanMeter | null) =>
    !b || !b.ok ? a : !a.ok || Date.parse(b.fetchedAt) > Date.parse(a.fetchedAt) ? b : a
  const plan = newest(polled, refreshed)
  const refresh = async () => {
    setBusy(true)
    setNote(null)
    try {
      const r = await api.refreshPlan()
      setRefreshed(r)
      if (!r.ok || r.stale) setNote(`Could not read it live: ${r.error ?? 'no answer'}`)
    } catch (e) {
      setNote(e instanceof ApiError && e.status === 403 ? 'Refresh needs full access on this device.' : `Could not read it live: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
    }
  }
  const button = <Button variant="outline" size="sm" disabled={busy} onClick={() => void refresh()}>{busy ? 'Reading…' : 'Refresh'}</Button>
  const foot = note && <div className="tiny faint mt-2">{note}</div>
  if (!plan.ok) {
    return (
      <Card>
        <CardContent>
          <div className="row between mb-2.5">
            {label('Plan meter')}
            {button}
          </div>
          <div className="small muted">Not read yet. It fills in when an agent session starts, after <code>seeyourai plan</code> runs on this machine, or on Refresh.</div>
          {foot}
        </CardContent>
      </Card>
    )
  }
  const rows = [
    { k: '5-hour', pct: plan.fiveHour.pct },
    { k: '7-day', pct: plan.sevenDay.pct },
    ...plan.limits.filter(l => l.model).map(l => ({ k: `7d ${l.model}`, pct: l.pct })),
  ]
  const age = plan.ageSeconds < 90 ? 'just now' : `${span(plan.ageSeconds * 1000)} ago`
  return (
    <Card><CardContent>
      <div className="row between mb-2.5 gap-2">
        {label(`Plan meter${plan.plan ? ` · ${plan.plan}` : ''}`)}
        <span className="row gap-2">
          <span className="tiny faint">read {age}</span>
          {button}
        </span>
      </div>
      <div className="list">
        {rows.map(r => (
          <div key={r.k} className="py-[5px]">
            <div className="row between mb-1">
              <span className="small">{r.k}</span>
              <span className={`mono-sm ${r.pct >= 90 ? 'text-err' : r.pct >= 70 ? 'text-warn' : ''}`}>{Math.round(r.pct)}%</span>
            </div>
            <div className="bar"><i className="w-(--w)" style={{ '--w': `${Math.max(1.5, Math.min(100, r.pct))}%` } as CSSProperties} /></div>
          </div>
        ))}
      </div>
      {foot}
    </CardContent></Card>
  )
}

function TokenSplit({ t }: { t: CapacityTokens }) {
  const parts = [
    { k: 'cache read', v: t.cacheRead, c: 'bg-info' },
    { k: 'cache write', v: t.cacheWrite, c: 'bg-(--violet)' },
    { k: 'output', v: t.output, c: 'bg-accent-to' },
    { k: 'input', v: t.input, c: 'bg-accent-from' },
  ]
  const sum = total(t) || 1
  return (
    <Card><CardContent>
      <div className="row between mb-2.5">
        {label('Sub-agent tokens')}
        <span className="mono-sm">{compact(total(t))}</span>
      </div>
      <div className="flex h-2.5 rounded-full overflow-hidden bg-raised">
        {parts.filter(p => p.v > 0).map(p => <div key={p.k} className={`w-(--w) ${p.c}`} style={{ '--w': `${(p.v / sum) * 100}%` } as CSSProperties} />)}
      </div>
      <div className="grid cols4 pairs mt-2.5 gap-2">
        {parts.map(p => (
          <span key={p.k} className="tiny muted row gap-1.5">
            <span className={`dot ${p.c}`} />
            {p.k} <span className="faint mono-sm">{compact(p.v)}</span>
          </span>
        ))}
      </div>
    </CardContent></Card>
  )
}

function Ranked({ title, rows }: { title: string; rows: Array<{ key: string; name: ReactNode; tokens: number; sub: string }> }) {
  const max = Math.max(1, ...rows.map(r => r.tokens))
  return (
    <Card><CardContent>
      <div className="mb-2.5">{label(title)}</div>
      {rows.length === 0 && <div className="small faint">None in this window.</div>}
      <div className="list">
        {rows.map(r => (
          <div key={r.key} className="py-1.5">
            <div className="row between mb-[5px]">
              <span className="small row gap-[7px] min-w-0">{r.name}</span>
              <span className="small mono-sm faint flex-none ml-2.5">{r.sub} · {compact(r.tokens)}</span>
            </div>
            <div className="bar"><i className="w-(--w)" style={{ '--w': `${Math.max(1.5, (r.tokens / max) * 100)}%` } as CSSProperties} /></div>
          </div>
        ))}
      </div>
    </CardContent></Card>
  )
}

// The nested list under an agent: a rule down the left, a little narrower on a phone.
const KIDS = 'border-l border-l-line ml-[3px] pl-3 max-[601px]:pl-[9px]'

function AgentRow({ n }: { n: CapacityAgentNode }) {
  return (
    <div>
      <div className="flex items-center gap-2 py-[5px] min-w-0 max-[601px]:flex-wrap max-[601px]:gap-y-0.5">
        <span className={`dot ${n.running ? 'ok' : 'off'}`} title={n.running ? 'running' : 'finished'} />
        <span className="flex-none mono-sm">
          {n.parentModel && n.model && n.parentModel !== n.model && <span className="faint">{shortModel(n.parentModel)} → </span>}
          <span className={n.model ? 'text-(--c)' : ''} style={n.model ? ({ '--c': modelColor(n.model) } as CSSProperties) : undefined}>{shortModel(n.model ?? 'unknown')}</span>
        </span>
        {n.agentType && <Badge variant="dashed">{n.agentType}</Badge>}
        {n.description && <span className="small muted flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap max-[601px]:basis-full max-[601px]:order-5 max-[601px]:whitespace-normal max-[601px]:pl-[15px]">{n.description}</span>}
        <span className="flex-none ml-auto mono-sm faint">d{n.depth} · {span(n.runMs)} · {compact(total(n.tokens))}</span>
      </div>
      {n.children.length > 0 && <div className={KIDS}>{n.children.map(c => <AgentRow key={c.id} n={c} />)}</div>}
    </div>
  )
}

function SessionTree({ s }: { s: CapacitySession }) {
  return (
    <Card size="sm"><CardContent>
      <div className="row flex-wrap gap-2">
        <span className={`dot ${s.live ? 'ok' : 'off'}`} title={s.live ? 'live session' : 'not the live session'} />
        <b className="small">{s.bot}</b>
        <span className="mono-sm faint">{s.session}</span>
        <Badge variant="outline"><ModelDot model={s.model} /> lead {shortModel(s.model ?? 'unknown')}</Badge>
        <span className="flex-1" />
        <span className="tiny faint">{s.agents} sub-agent{s.agents === 1 ? '' : 's'}{s.running ? ` · ${s.running} running` : ''} · {compact(total(s.tokens))}</span>
      </div>
      {s.tree.length > 0 && <div className={`${KIDS} mt-2`}>{s.tree.map(n => <AgentRow key={n.id} n={n} />)}</div>}
    </CardContent></Card>
  )
}

function Body({ c }: { c: Capacity }) {
  const now = c.window === 'now'
  return (
    <>
      {c.takeaways.length > 0 && (
        <Card className="border-l-[3px] border-l-accent-from">
          <CardContent className="flex flex-col gap-1.5">
            {c.takeaways.map(t => <div key={t} className="small">{t}</div>)}
          </CardContent>
        </Card>
      )}

      <div className="grid cols4 pairs mt-3">
        <Stat n={c.live.agents} k="sub-agents running" tone={c.live.agents ? 'ok' : undefined} />
        <Stat n={c.live.sessions} k="live agent sessions" />
        <Stat n={now ? c.live.agents : c.totals.agents} k={now ? 'in view' : 'unique sub-agents'} />
        <Stat n={now ? c.live.agents : c.totals.peak.agents} k="most at once" />
      </div>

      <div className="grid cols2 mt-3">
        <PlanCard plan={c.plan} />
        <TokenSplit t={c.totals.tokens} />
      </div>

      <div className="grid cols2 mt-3">
        <Ranked
          title="By model"
          rows={c.byModel.map(m => ({ key: m.model, name: <><ModelDot model={m.model} /> {shortModel(m.model)}</>, tokens: total(m.tokens), sub: `${m.agents} · ${span(m.agentMs)}` }))}
        />
        <Ranked
          title="By depth"
          rows={c.byDepth.map(d => ({ key: String(d.depth), name: d.depth === 1 ? 'depth 1 · spawned by an agent' : `depth ${d.depth} · by a worker`, tokens: total(d.tokens), sub: `${d.agents} · ${span(d.agentMs)}` }))}
        />
      </div>

      {(c.handoffs.length > 0 || c.byType.length > 0) && (
        <Card className="mt-3"><CardContent>
          <div className="mb-2.5">{label('Who spawned what')}</div>
          <div className="chips">
            {c.handoffs.map(h => (
              <Badge key={`${h.from}>${h.to}`} variant="outline"><ModelDot model={h.from} />{shortModel(h.from)} → <ModelDot model={h.to} />{shortModel(h.to)} <b>×{h.agents}</b></Badge>
            ))}
            {c.byType.map(t => <Badge key={t.type} variant="outline">{t.type} <b>×{t.agents}</b></Badge>)}
          </div>
          <div className="tiny faint mt-2">Any model can start a sub-agent on any other. The tokens count against the sub-agent's model.</div>
        </CardContent></Card>
      )}

      <Section title="Sessions" className="mt-6">
        {c.sessions.length === 0
          ? <div className="empty">No agent sessions or workers in this window.</div>
          : <div className="grid gap-2.5">{c.sessions.map(s => <SessionTree key={`${s.bot}/${s.session}`} s={s} />)}</div>}
      </Section>
    </>
  )
}

export function CapacityView() {
  const path = usePathname()
  const asked = new URLSearchParams(path.split('?')[1] ?? '').get('window')
  const win: CapacityWindow = WINDOWS.some(w => w.id === asked) ? (asked as CapacityWindow) : 'today'
  const state = usePoll(() => api.capacity(win), win === 'now' ? 10_000 : 30_000, [win])
  return (
    <>
      <Tabs value={win} onValueChange={v => navigate(`/usage?tab=agents&window=${v}`)} className="mb-3.5">
        <TabsList aria-label="Time window" className="h-10 max-w-full max-desk:h-11 pointer-coarse:h-11">
          {WINDOWS.map(w => <TabsTrigger key={w.id} value={w.id} className="px-3">{w.label}</TabsTrigger>)}
        </TabsList>
      </Tabs>
      {/* The last window's numbers are not this one's: show loading until the new answer is in. */}
      <Panel state={state.data?.window === win ? state : { data: null, error: state.error, loading: true }} what="Reading agents">
        {c => <Body c={c} />}
      </Panel>
    </>
  )
}
