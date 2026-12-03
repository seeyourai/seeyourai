// Usage — what the fleet costs, by model and by project.
//
// This is the one place a component borrowed from the See Your AI app would
// have fit conceptually (a cost heatmap), but that component ships no props and
// no fetch — it renders fixed sample data. Rather than wire the harness's real
// numbers into a demo shell, the same idea is rebuilt here against the actual
// /api/usage shape, in the same spirit: plain SVG, no chart library.

import { api, compact, money, type Usage } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { Panel, Stat } from '../components/basics.tsx'
import { CostTimeline } from '../components/CostTimeline.tsx'

/** Cost split across input / output / cache, as one proportional bar. */
function CostSplit({ u }: { u: Usage }) {
  const parts = [
    { k: 'cache read', v: u.breakdown.cacheRead, c: '#38bdf8' },
    { k: 'cache write', v: u.breakdown.cacheWrite, c: '#a78bfa' },
    { k: 'output', v: u.breakdown.output, c: 'var(--accent-to)' },
    { k: 'input', v: u.breakdown.input, c: 'var(--accent-from)' },
  ].filter(p => p.v > 0)
  const total = parts.reduce((a, p) => a + p.v, 0) || 1

  return (
    <div className="card">
      <div className="row between" style={{ marginBottom: 10 }}>
        <span className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.08em' }}>Where the money goes</span>
        <span className="mono-sm">{money(total)}</span>
      </div>
      <div style={{ display: 'flex', height: 10, borderRadius: 999, overflow: 'hidden', background: 'var(--raised)' }}>
        {parts.map(p => (
          <div key={p.k} style={{ width: `${(p.v / total) * 100}%`, background: p.c }} title={`${p.k} — ${money(p.v)}`} />
        ))}
      </div>
      <div className="row" style={{ gap: 14, marginTop: 10, flexWrap: 'wrap' }}>
        {parts.map(p => (
          <span key={p.k} className="tiny muted row" style={{ gap: 6 }}>
            <span className="dot" style={{ background: p.c }} />
            {p.k} <span className="faint mono-sm">{money(p.v)}</span>
          </span>
        ))}
      </div>
      <div className="tiny faint" style={{ marginTop: 10 }}>
        Cache reads are billed at a fraction of input price — a large cache-read
        share is the pricing working, not waste.
      </div>
    </div>
  )
}

/** Horizontal ranked bars — used for both models and projects. */
function Ranked({ title, rows }: { title: string; rows: { label: string; value: number; sub?: string }[] }) {
  const max = Math.max(1, ...rows.map(r => r.value))
  return (
    <div className="card">
      <div className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.08em', marginBottom: 12 }}>{title}</div>
      <div className="list">
        {rows.map(r => (
          <div key={r.label} style={{ padding: '7px 0' }}>
            <div className="row between" style={{ marginBottom: 5 }}>
              <span className="small mono-sm" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</span>
              <span className="small mono-sm faint" style={{ flex: 'none', marginLeft: 10 }}>
                {r.sub && <span style={{ marginRight: 8 }}>{r.sub}</span>}
                {money(r.value)}
              </span>
            </div>
            <div className="bar"><i style={{ width: `${Math.max(1.5, (r.value / max) * 100)}%` }} /></div>
          </div>
        ))}
      </div>
    </div>
  )
}

export function UsageView() {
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

          <div className="grid cols4" style={{ marginTop: 12 }}>
            <Stat n={compact(u.totals.tokens.input)} k="input tokens" />
            <Stat n={compact(u.totals.tokens.output)} k="output tokens" />
            <Stat n={compact(u.totals.tokens.cacheRead)} k="cache reads" />
            <Stat n={compact(u.totals.messages)} k="messages" />
          </div>

          <div className="h2">Cost over time</div>
          <CostTimeline usage={u} />

          <div className="h2">Breakdown</div>
          <CostSplit u={u} />

          <div className="grid cols2" style={{ marginTop: 12 }}>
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
