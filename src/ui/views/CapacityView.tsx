// Capacity — how many agents and sub-agents ran on this machine, on which models, how deep, and
// what they used, beside the plan meter, so a big batch can be read against the plan.
// Everything comes from /api/capacity (lib/claude/capacity.ts), the sentences included: they
// are computed there from the numbers, never written by a model.
//
// A cheap model spawning a dear one (fable → opus) is normal, and is shown as a hand-off, not
// as a warning.

import { useState, type CSSProperties, type ReactNode } from 'react'
import { api, ApiError, compact, shortModel, type Capacity, type CapacityAgentNode, type CapacitySession, type CapacityTokens, type CapacityWindow, type PlanMeter, type ProviderPlanMeter } from '../api.ts'
import { navigate, usePathname, usePoll } from '../hooks.ts'
import { Panel, Stat } from '../components/basics.tsx'
import { modelColor } from '../components/CostTimeline.tsx'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Bar } from '../components/Bar.tsx'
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

const label = (k: ReactNode) => <div className="text-[11px] text-faint uppercase tracking-[.08em]">{k}</div>

function ModelDot({ model }: { model: string | null }) {
  return <span className="dot bg-(--c)" style={{ '--c': model ? modelColor(model) : '#555' } as CSSProperties} />
}

const resetTimeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function MeterRows({ rows }: { rows: Array<{ key: string; label: string; pct: number; resetsAt?: string | null }> }) {
  return (
    <div className="flex flex-col">
      {rows.map(r => (
        <div key={r.key} className="py-[5px]">
          <div className="mb-1 flex items-center justify-between gap-2.5">
            <span className="text-xs">{r.label}</span>
            <span className={`font-mono text-xs ${r.pct >= 90 ? 'text-err' : r.pct >= 70 ? 'text-warn' : ''}`}>{Math.round(r.pct)}%</span>
          </div>
          <Bar pct={r.pct} />
          {r.resetsAt && Number.isFinite(Date.parse(r.resetsAt)) && (
            <div className="mt-1 text-[11px] text-faint">Resets {resetTimeFormat.format(new Date(r.resetsAt))}</div>
          )}
        </div>
      ))}
    </div>
  )
}

const ageText = (ageSeconds: number) => (ageSeconds < 90 ? 'just now' : `${span(ageSeconds * 1000)} ago`)

const newestProvider = (a: ProviderPlanMeter | undefined, b: ProviderPlanMeter | undefined): ProviderPlanMeter | undefined =>
  !b ? a : !b.ok ? (a?.ok ? a : b) : !a || !a.ok || Date.parse(b.fetchedAt) > Date.parse(a.fetchedAt) ? b : a

function ProviderMeterSection({ name, meter }: { name: string; meter: ProviderPlanMeter }) {
  return (
    <div className="border-t border-line pt-2.5 mt-2.5">
      <div className="mb-1.5 flex items-center justify-between gap-2.5">
        <span className="text-[11px] font-medium text-dim">{name}</span>
        {meter.ok && <span className="text-[11px] text-faint">read {ageText(meter.ageSeconds)}</span>}
      </div>
      {meter.ok ? (
        <MeterRows
          rows={meter.limits.map(l => ({
            key: `${l.group}-${l.window}`,
            label: l.group && l.group !== name ? `${l.group} · ${l.windowLabel}` : l.windowLabel,
            pct: l.pct,
            resetsAt: l.resetsAt,
          }))}
        />
      ) : (
        <div className="text-xs text-dim">
          {meter.error.includes('cache-only')
            ? <>Not read yet. Run <code>seeyourai limits</code> on this machine, or press Refresh.</>
            : meter.error}
        </div>
      )}
    </div>
  )
}

// The meter as cached (bot sessions keep it warm). Refresh reads it live once, on the daemon,
// and updates that cache; nothing here reads it live on its own.
/** The plan name and where it came from: read live, or only as of the last sign-in. */
function PlanName({ plan }: { plan: Extract<PlanMeter, { ok: true }> }) {
  if (!plan.plan) return null
  if (plan.planSource === 'live') return <> · {plan.plan}</>
  return (
    <span title="Saved when Claude Code was last signed in. Signing in again refreshes it.">
      {' · '}{plan.plan} <span className="text-faint">(as of last sign-in; sign in again to refresh)</span>
    </span>
  )
}

function PlanCard({ plan: polled, agyPlan: agyPolled, grokPlan: grokPolled, codexPlan: codexPolled }: { plan: PlanMeter; agyPlan?: ProviderPlanMeter; grokPlan?: ProviderPlanMeter; codexPlan?: ProviderPlanMeter }) {
  const [refreshed, setRefreshed] = useState<(PlanMeter & { agyPlan?: ProviderPlanMeter; grokPlan?: ProviderPlanMeter; codexPlan?: ProviderPlanMeter }) | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const newestPlan = (a: PlanMeter, b: PlanMeter | null) =>
    !b || !b.ok ? a : !a.ok || Date.parse(b.fetchedAt) > Date.parse(a.fetchedAt) ? b : a
  const plan = newestPlan(polled, refreshed)
  const agyPlan = newestProvider(agyPolled, refreshed?.agyPlan)
  const grokPlan = newestProvider(grokPolled, refreshed?.grokPlan)
  const codexPlan = newestProvider(codexPolled, refreshed?.codexPlan)
  const refresh = async () => {
    setBusy(true)
    setNote(null)
    try {
      const r = await api.refreshPlan()
      setRefreshed(r)
      const providerErr = (name: string, m?: ProviderPlanMeter) =>
        m && (m.installed || m.ok) && ((!m.ok && !m.unavailable) || (m.ok && m.stale)) ? `${name}: ${m.error ?? 'no answer'}` : null
      const claudeErr = !r.ok || r.stale ? `Claude: ${r.error ?? 'no answer'}` : null
      const errs = [claudeErr, providerErr('Antigravity', r.agyPlan), providerErr('Grok', r.grokPlan), providerErr('Codex', r.codexPlan)].filter(Boolean)
      if (errs.length) setNote(`Could not read live (${errs.join('; ')})`)
    } catch (e) {
      setNote(e instanceof ApiError && e.status === 403 ? 'Refresh needs full access on this device.' : `Could not read it live: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
    }
  }
  const button = <Button variant="outline" size="sm" disabled={busy} onClick={() => void refresh()}>{busy ? 'Reading…' : 'Refresh'}</Button>
  const foot = note && <div className="mt-2 text-[11px] text-faint">{note}</div>
  const providers = [
    { name: 'Antigravity', meter: agyPlan },
    { name: 'Grok', meter: grokPlan },
    { name: 'Codex', meter: codexPlan },
  ].filter((p): p is { name: string; meter: ProviderPlanMeter } => Boolean(p.meter && (p.meter.ok || p.meter.installed)))

  const claudeRows = plan.ok
    ? [
        { key: '5h', label: '5-hour', pct: plan.fiveHour.pct },
        { key: '7d', label: '7-day', pct: plan.sevenDay.pct },
        ...plan.limits.filter(l => l.model).map(l => ({ key: `7d-${l.model}`, label: `7d ${l.model}`, pct: l.pct })),
      ]
    : []

  if (!providers.length) {
    if (!plan.ok) {
      return (
        <Card>
          <CardContent>
            <div className="mb-2.5 flex items-center justify-between gap-2.5">
              {label('Plan meter')}
              {button}
            </div>
            <div className="text-xs text-dim">Not read yet. It fills in when an agent session starts, after <code>seeyourai limits</code> runs on this machine, or on Refresh.</div>
            {foot}
          </CardContent>
        </Card>
      )
    }
    return (
      <Card><CardContent>
        <div className="mb-2.5 flex items-center justify-between gap-2">
          {label(<>Plan meter<PlanName plan={plan} /></>)}
          <span className="flex items-center gap-2">
            <span className="text-[11px] text-faint">read {ageText(plan.ageSeconds)}</span>
            {button}
          </span>
        </div>
        <MeterRows rows={claudeRows} />
        {foot}
      </CardContent></Card>
    )
  }

  return (
    <Card><CardContent>
      <div className="mb-2.5 flex items-center justify-between gap-2">
        {label('Plan meter')}
        {button}
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2.5">
          <span className="text-[11px] font-medium text-dim">Claude{plan.ok && <PlanName plan={plan} />}</span>
          {plan.ok && <span className="text-[11px] text-faint">read {ageText(plan.ageSeconds)}</span>}
        </div>
        {plan.ok ? (
          <MeterRows rows={claudeRows} />
        ) : (
          <div className="text-xs text-dim">Not read yet. It fills in when an agent session starts, after <code>seeyourai limits</code> runs on this machine, or on Refresh.</div>
        )}
      </div>

      {providers.map(p => <ProviderMeterSection key={p.name} name={p.name} meter={p.meter} />)}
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
      <div className="mb-2.5 flex items-center justify-between gap-2.5">
        {label('Sub-agent tokens')}
        <span className="font-mono text-xs">{compact(total(t))}</span>
      </div>
      <div className="flex h-2.5 rounded-full overflow-hidden bg-raised">
        {parts.filter(p => p.v > 0).map(p => <div key={p.k} className={`w-(--w) ${p.c}`} style={{ '--w': `${(p.v / sum) * 100}%` } as CSSProperties} />)}
      </div>
      <div className="grid cols4 pairs mt-2.5 gap-2">
        {parts.map(p => (
          <span key={p.k} className="flex items-center gap-1.5 text-[11px] text-dim">
            <span className={`dot ${p.c}`} />
            {p.k} <span className="font-mono text-xs text-faint">{compact(p.v)}</span>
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
      {rows.length === 0 && <div className="text-xs text-faint">None in this window.</div>}
      <div className="flex flex-col">
        {rows.map(r => (
          <div key={r.key} className="py-1.5">
            <div className="mb-[5px] flex items-center justify-between gap-2.5">
              <span className="flex min-w-0 items-center gap-[7px] text-xs">{r.name}</span>
              <span className="ml-2.5 flex-none font-mono text-xs text-faint">{r.sub} · {compact(r.tokens)}</span>
            </div>
            <Bar pct={(r.tokens / max) * 100} />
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
        <span className="flex-none font-mono text-xs">
          {n.parentModel && n.model && n.parentModel !== n.model && <span className="text-faint">{shortModel(n.parentModel)} → </span>}
          <span className={n.model ? 'text-(--c)' : ''} style={n.model ? ({ '--c': modelColor(n.model) } as CSSProperties) : undefined}>{shortModel(n.model ?? 'unknown')}</span>
        </span>
        {n.agentType && <Badge variant="dashed">{n.agentType}</Badge>}
        {n.description && <span className="text-xs text-dim flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap max-[601px]:basis-full max-[601px]:order-5 max-[601px]:whitespace-normal max-[601px]:pl-[15px]">{n.description}</span>}
        <span className="ml-auto flex-none font-mono text-xs text-faint">d{n.depth} · {span(n.runMs)} · {compact(total(n.tokens))}</span>
      </div>
      {n.children.length > 0 && <div className={KIDS}>{n.children.map(c => <AgentRow key={c.id} n={c} />)}</div>}
    </div>
  )
}

function SessionTree({ s }: { s: CapacitySession }) {
  return (
    <Card size="sm"><CardContent>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`dot ${s.live ? 'ok' : 'off'}`} title={s.live ? 'live session' : 'not the live session'} />
        <b className="text-xs">{s.bot}</b>
        <span className="font-mono text-xs text-faint">{s.session}</span>
        <Badge variant="outline"><ModelDot model={s.model} /> lead {shortModel(s.model ?? 'unknown')}</Badge>
        <span className="flex-1" />
        <span className="text-[11px] text-faint">{s.agents} sub-agent{s.agents === 1 ? '' : 's'}{s.running ? ` · ${s.running} running` : ''} · {compact(total(s.tokens))}</span>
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
            {c.takeaways.map(t => <div key={t} className="text-xs">{t}</div>)}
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
        <PlanCard plan={c.plan} agyPlan={c.agyPlan} grokPlan={c.grokPlan} codexPlan={c.codexPlan} />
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
          <div className="flex flex-wrap items-center gap-1.5">
            {c.handoffs.map(h => (
              <Badge key={`${h.from}>${h.to}`} variant="outline"><ModelDot model={h.from} />{shortModel(h.from)} → <ModelDot model={h.to} />{shortModel(h.to)} <b>×{h.agents}</b></Badge>
            ))}
            {c.byType.map(t => <Badge key={t.type} variant="outline">{t.type} <b>×{t.agents}</b></Badge>)}
          </div>
          <div className="mt-2 text-[11px] text-faint">Any model can start a sub-agent on any other. The tokens count against the sub-agent's model.</div>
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
