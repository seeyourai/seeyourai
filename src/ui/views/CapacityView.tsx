// Capacity — how many agents and sub-agents ran on this machine, on which models, how deep, and
// what they used, beside the plan meter, so a big batch can be read against the plan.
// Everything comes from /api/capacity (lib/claude/capacity.ts), the sentences included: they
// are computed there from the numbers, never written by a model.
//
// A cheap model spawning a dear one (fable → opus) is normal, and is shown as a hand-off, not
// as a warning.

import { useState, type ReactNode } from 'react'
import { api, ApiError, compact, shortModel, type Capacity, type CapacityAgentNode, type CapacitySession, type CapacityTokens, type CapacityWindow, type PlanMeter } from '../api.ts'
import { navigate, usePathname, usePoll } from '../hooks.ts'
import { Panel, Stat } from '../components/basics.tsx'
import { modelColor } from '../components/CostTimeline.tsx'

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

const label = (k: string) => <div className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.08em', marginBottom: 10 }}>{k}</div>

function ModelDot({ model }: { model: string | null }) {
  return <span className="dot" style={{ background: model ? modelColor(model) : '#555' }} />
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
  const button = <button className="btn ghost slim" disabled={busy} onClick={() => void refresh()}>{busy ? 'Reading…' : 'Refresh'}</button>
  const foot = note && <div className="tiny faint" style={{ marginTop: 8 }}>{note}</div>
  if (!plan.ok) {
    return (
      <div className="card">
        <div className="row between">
          {label('Plan meter')}
          <span style={{ marginBottom: 10 }}>{button}</span>
        </div>
        <div className="small muted">Not read yet. It fills in when a bot session starts, after <code>seeyourai plan</code> runs on this machine, or on Refresh.</div>
        {foot}
      </div>
    )
  }
  const rows = [
    { k: '5-hour', pct: plan.fiveHour.pct },
    { k: '7-day', pct: plan.sevenDay.pct },
    ...plan.limits.filter(l => l.model).map(l => ({ k: `7d ${l.model}`, pct: l.pct })),
  ]
  const age = plan.ageSeconds < 90 ? 'just now' : `${span(plan.ageSeconds * 1000)} ago`
  return (
    <div className="card">
      <div className="row between" style={{ gap: 8 }}>
        {label(`Plan meter${plan.plan ? ` · ${plan.plan}` : ''}`)}
        <span className="row" style={{ gap: 8, marginBottom: 10 }}>
          <span className="tiny faint">read {age}</span>
          {button}
        </span>
      </div>
      <div className="list">
        {rows.map(r => (
          <div key={r.k} style={{ padding: '5px 0' }}>
            <div className="row between" style={{ marginBottom: 4 }}>
              <span className="small">{r.k}</span>
              <span className="mono-sm" style={{ color: r.pct >= 90 ? 'var(--err)' : r.pct >= 70 ? 'var(--warn)' : undefined }}>{Math.round(r.pct)}%</span>
            </div>
            <div className="bar"><i style={{ width: `${Math.max(1.5, Math.min(100, r.pct))}%` }} /></div>
          </div>
        ))}
      </div>
      {foot}
    </div>
  )
}

function TokenSplit({ t }: { t: CapacityTokens }) {
  const parts = [
    { k: 'cache read', v: t.cacheRead, c: '#38bdf8' },
    { k: 'cache write', v: t.cacheWrite, c: '#a78bfa' },
    { k: 'output', v: t.output, c: 'var(--accent-to)' },
    { k: 'input', v: t.input, c: 'var(--accent-from)' },
  ]
  const sum = total(t) || 1
  return (
    <div className="card">
      <div className="row between">
        {label('Sub-agent tokens')}
        <span className="mono-sm" style={{ marginBottom: 10 }}>{compact(total(t))}</span>
      </div>
      <div style={{ display: 'flex', height: 10, borderRadius: 999, overflow: 'hidden', background: 'var(--raised)' }}>
        {parts.filter(p => p.v > 0).map(p => <div key={p.k} style={{ width: `${(p.v / sum) * 100}%`, background: p.c }} />)}
      </div>
      <div className="grid cols4 pairs" style={{ marginTop: 10, gap: 8 }}>
        {parts.map(p => (
          <span key={p.k} className="tiny muted row" style={{ gap: 6 }}>
            <span className="dot" style={{ background: p.c }} />
            {p.k} <span className="faint mono-sm">{compact(p.v)}</span>
          </span>
        ))}
      </div>
    </div>
  )
}

function Ranked({ title, rows }: { title: string; rows: Array<{ key: string; name: ReactNode; tokens: number; sub: string }> }) {
  const max = Math.max(1, ...rows.map(r => r.tokens))
  return (
    <div className="card">
      {label(title)}
      {rows.length === 0 && <div className="small faint">None in this window.</div>}
      <div className="list">
        {rows.map(r => (
          <div key={r.key} style={{ padding: '6px 0' }}>
            <div className="row between" style={{ marginBottom: 5 }}>
              <span className="small row" style={{ gap: 7, minWidth: 0 }}>{r.name}</span>
              <span className="small mono-sm faint" style={{ flex: 'none', marginLeft: 10 }}>{r.sub} · {compact(r.tokens)}</span>
            </div>
            <div className="bar"><i style={{ width: `${Math.max(1.5, (r.tokens / max) * 100)}%` }} /></div>
          </div>
        ))}
      </div>
    </div>
  )
}

function AgentRow({ n }: { n: CapacityAgentNode }) {
  return (
    <div className="cap-node">
      <div className="cap-row">
        <span className={`dot ${n.running ? 'ok' : 'off'}`} title={n.running ? 'running' : 'finished'} />
        <span className="cap-model mono-sm">
          {n.parentModel && n.model && n.parentModel !== n.model && <span className="faint">{shortModel(n.parentModel)} → </span>}
          <span style={{ color: n.model ? modelColor(n.model) : undefined }}>{shortModel(n.model ?? 'unknown')}</span>
        </span>
        {n.agentType && <span className="tag">{n.agentType}</span>}
        {n.description && <span className="cap-desc small muted">{n.description}</span>}
        <span className="cap-meta mono-sm faint">d{n.depth} · {span(n.runMs)} · {compact(total(n.tokens))}</span>
      </div>
      {n.children.length > 0 && <div className="cap-kids">{n.children.map(c => <AgentRow key={c.id} n={c} />)}</div>}
    </div>
  )
}

function SessionTree({ s }: { s: CapacitySession }) {
  return (
    <div className="card" style={{ padding: '12px 14px' }}>
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <span className={`dot ${s.live ? 'ok' : 'off'}`} title={s.live ? 'live session' : 'not the live session'} />
        <b className="small">{s.bot}</b>
        <span className="mono-sm faint">{s.session}</span>
        <span className="pill"><ModelDot model={s.model} /> lead {shortModel(s.model ?? 'unknown')}</span>
        <span className="spacer" style={{ flex: 1 }} />
        <span className="tiny faint">{s.agents} sub-agent{s.agents === 1 ? '' : 's'}{s.running ? ` · ${s.running} running` : ''} · {compact(total(s.tokens))}</span>
      </div>
      {s.tree.length > 0 && <div className="cap-kids" style={{ marginTop: 8 }}>{s.tree.map(n => <AgentRow key={n.id} n={n} />)}</div>}
    </div>
  )
}

function Body({ c }: { c: Capacity }) {
  const now = c.window === 'now'
  return (
    <>
      {c.takeaways.length > 0 && (
        <div className="card cap-takeaways">
          {c.takeaways.map(t => <div key={t} className="small">{t}</div>)}
        </div>
      )}

      <div className="grid cols4 pairs" style={{ marginTop: 12 }}>
        <Stat n={c.live.agents} k="sub-agents running" tone={c.live.agents ? 'ok' : undefined} />
        <Stat n={c.live.sessions} k="live bot sessions" />
        <Stat n={now ? c.live.agents : c.totals.agents} k={now ? 'in view' : 'unique sub-agents'} />
        <Stat n={now ? c.live.agents : c.totals.peak.agents} k="most at once" />
      </div>

      <div className="grid cols2" style={{ marginTop: 12 }}>
        <PlanCard plan={c.plan} />
        <TokenSplit t={c.totals.tokens} />
      </div>

      <div className="grid cols2" style={{ marginTop: 12 }}>
        <Ranked
          title="By model"
          rows={c.byModel.map(m => ({ key: m.model, name: <><ModelDot model={m.model} /> {shortModel(m.model)}</>, tokens: total(m.tokens), sub: `${m.agents} · ${span(m.agentMs)}` }))}
        />
        <Ranked
          title="By depth"
          rows={c.byDepth.map(d => ({ key: String(d.depth), name: d.depth === 1 ? 'depth 1 · spawned by a bot' : `depth ${d.depth} · by a sub-agent`, tokens: total(d.tokens), sub: `${d.agents} · ${span(d.agentMs)}` }))}
        />
      </div>

      {(c.handoffs.length > 0 || c.byType.length > 0) && (
        <div className="card" style={{ marginTop: 12 }}>
          {label('Who spawned what')}
          <div className="chips">
            {c.handoffs.map(h => (
              <span key={`${h.from}>${h.to}`} className="pill"><ModelDot model={h.from} />{shortModel(h.from)} → <ModelDot model={h.to} />{shortModel(h.to)} <b>×{h.agents}</b></span>
            ))}
            {c.byType.map(t => <span key={t.type} className="pill">{t.type} <b>×{t.agents}</b></span>)}
          </div>
          <div className="tiny faint" style={{ marginTop: 8 }}>Any model can start a sub-agent on any other. The tokens count against the sub-agent's model.</div>
        </div>
      )}

      <div className="h2">Sessions</div>
      {c.sessions.length === 0
        ? <div className="empty">No bot sessions or sub-agents in this window.</div>
        : <div className="grid" style={{ gap: 10 }}>{c.sessions.map(s => <SessionTree key={`${s.bot}/${s.session}`} s={s} />)}</div>}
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
      <div className="chips" style={{ marginBottom: 14 }}>
        {WINDOWS.map(w => (
          <span key={w.id} className={`chip ${w.id === win ? 'on' : ''}`} onClick={() => navigate(`/capacity?window=${w.id}`)}>{w.label}</span>
        ))}
      </div>
      {/* The last window's numbers are not this one's: show loading until the new answer is in. */}
      <Panel state={state.data?.window === win ? state : { data: null, error: state.error, loading: true }} what="Reading agents">
        {c => <Body c={c} />}
      </Panel>
    </>
  )
}
