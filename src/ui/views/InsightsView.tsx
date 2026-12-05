// Insights: which tools and MCP servers the fleet calls, and a trace of the calls, from
// /api/telemetry. Content is already secret-masked there (maskSecrets).

import { useMemo, useState } from 'react'
import { api, dur, type TelemetryEvent, type ToolStat, type McpStat } from '../api.ts'
import { botColor, qualify } from '../bot-identity.ts'
import { usePoll } from '../hooks.ts'
import { ErrorBox, Loading, Stat } from '../components/basics.tsx'
import { BotDot, BotName, useHostMap } from '../components/bot-badges.tsx'

const WINDOWS = [
  { h: 6, label: '6h' },
  { h: 24, label: '24h' },
  { h: 72, label: '3d' },
  { h: 168, label: '7d' },
]

// MCP calls are the headline — give them the accent; plain tools stay neutral so
// the eye goes to "what external thing did it reach".
const toolTone = (kind: 'tool' | 'mcp'): string => (kind === 'mcp' ? 'var(--accent)' : 'var(--text-dim)')

function RankedTools({ tools }: { tools: ToolStat[] }) {
  const max = Math.max(1, ...tools.map(t => t.total))
  return (
    <div className="card">
      <div className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.08em', marginBottom: 12 }}>
        Tools used
      </div>
      <div className="list">
        {tools.slice(0, 12).map(t => (
          <div key={t.tool} style={{ padding: '7px 0' }}>
            <div className="row between" style={{ marginBottom: 5 }}>
              <span className="small mono-sm" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.tool}</span>
              <span className="tiny faint mono-sm" style={{ flex: 'none', marginLeft: 10 }}>
                {t.fail > 0 && <span style={{ color: 'var(--err)', marginRight: 8 }}>{t.fail} fail</span>}
                {t.totalMs > 0 && <span style={{ marginRight: 8 }}>{dur(t.totalMs)}</span>}
                {t.total}
              </span>
            </div>
            <div className="bar"><i style={{ width: `${Math.max(1.5, (t.total / max) * 100)}%` }} /></div>
          </div>
        ))}
        {tools.length === 0 && <div className="empty">No tool calls in this window.</div>}
      </div>
    </div>
  )
}

function McpUsage({ mcp }: { mcp: McpStat[] }) {
  // Group by server so "which MCP servers is it hitting" reads at a glance.
  const byServer = useMemo(() => {
    const m = new Map<string, { total: number; tools: McpStat[] }>()
    for (const row of mcp) {
      const g = m.get(row.server) ?? { total: 0, tools: [] }
      g.total += row.count
      g.tools.push(row)
      m.set(row.server, g)
    }
    return [...m.entries()].sort((a, b) => b[1].total - a[1].total)
  }, [mcp])

  return (
    <div className="card">
      <div className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.08em', marginBottom: 12 }}>
        MCP servers &amp; tools
      </div>
      {byServer.length === 0 && <div className="empty">No MCP calls in this window.</div>}
      {byServer.map(([server, g]) => (
        <div key={server} style={{ marginBottom: 12 }}>
          <div className="row between" style={{ marginBottom: 4 }}>
            <span className="row" style={{ gap: 7 }}>
              <span className="dot" style={{ background: 'var(--accent)' }} />
              <b className="small">{server.replace(/^plugin_/, '')}</b>
            </span>
            <span className="tiny faint mono-sm">{g.total}</span>
          </div>
          <div className="chips">
            {g.tools.sort((a, b) => b.count - a.count).map(t => (
              <span key={t.tool} className="tag" title={`${t.count} calls${t.fail ? `, ${t.fail} failed` : ''}`}>
                {t.tool} <span className="faint">{t.count}</span>
                {t.fail > 0 && <span style={{ color: 'var(--err)', marginLeft: 4 }}>!{t.fail}</span>}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

// The per-call detail panel.
function ToolCallDetail({ ev }: { ev: TelemetryEvent }) {
  const { hostOf } = useHostMap()
  const okColor = ev.ok === false ? 'var(--err)' : ev.ok === true ? 'var(--ok)' : 'var(--text-faint)'
  return (
    <div className="card" style={{ borderColor: ev.kind === 'mcp' ? 'rgba(249,115,22,.4)' : undefined }}>
      <div className="row between">
        <span className="row" style={{ gap: 8 }}>
          <BotDot bot={ev.bot} />
          <b className="mono-sm">{ev.kind === 'mcp' ? `${ev.mcpServer} / ${ev.tool}` : ev.tool}</b>
          {ev.kind === 'mcp' && <span className="tag" style={{ color: 'var(--accent)', borderColor: 'rgba(249,115,22,.4)' }}>MCP</span>}
          {ev.isSidechain && <span className="tag">subagent</span>}
        </span>
        <span className="tiny mono-sm" style={{ color: okColor }}>
          {ev.ok === false ? 'failed' : ev.ok === true ? 'ok' : 'pending'} · {dur(ev.durationMs)}
        </span>
      </div>
      <div className="filebody" style={{ marginTop: 10, maxHeight: 180 }}>{ev.title}</div>
      <div className="tiny faint mono-sm" style={{ marginTop: 8 }}>
        {qualify(ev.bot, hostOf(ev.bot))} · session {ev.session} · {new Date(ev.ts).toLocaleString()} · {ev.model ?? 'model n/a'}
      </div>
    </div>
  )
}

// Place each call on a shared time
// axis, width ∝ duration. Rows are clickable → ToolCallDetail.
function TraceTimeline({ events, onPick, picked }: {
  events: TelemetryEvent[]
  onPick: (id: string) => void
  picked: string | null
}) {
  const rows = events.slice(0, 60)
  if (rows.length === 0) return <div className="empty">No calls in this window.</div>

  const times = rows.map(e => new Date(e.ts).getTime())
  const min = Math.min(...times)
  const max = Math.max(...times.map((t, i) => t + (rows[i]!.durationMs ?? 0)))
  const span = Math.max(1, max - min)

  return (
    <div className="card list" style={{ maxHeight: '60vh', overflow: 'auto' }}>
      {rows.map(e => {
        const start = ((new Date(e.ts).getTime() - min) / span) * 100
        const width = Math.max(0.6, ((e.durationMs ?? 0) / span) * 100)
        const barColor = e.ok === false ? 'var(--err)' : e.kind === 'mcp' ? 'var(--accent)' : botColor(e.bot)
        return (
          <div
            key={e.id}
            className="frow"
            style={{ background: picked === e.id ? 'var(--raised)' : undefined, display: 'block', padding: '7px 8px' }}
            onClick={() => onPick(e.id)}
          >
            <div className="row" style={{ gap: 8, marginBottom: 4 }}>
              <span className="dot" style={{ background: toolTone(e.kind) }} />
              <span className="mono-sm" style={{ fontSize: 11 }}>
                {e.kind === 'mcp' ? `${e.mcpServer}/${e.tool}` : e.tool}
              </span>
              <span className="tiny faint" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, minWidth: 0 }}>
                {e.title}
              </span>
              <span className="tiny faint mono-sm" style={{ flex: 'none' }}>{dur(e.durationMs)}</span>
              {e.ok === false && <span className="tag err" style={{ flex: 'none' }}>fail</span>}
            </div>
            {/* the waterfall lane */}
            <div style={{ position: 'relative', height: 4, background: 'var(--border-soft)', borderRadius: 2 }}>
              <div style={{ position: 'absolute', left: `${start}%`, width: `${width}%`, height: '100%', background: barColor, borderRadius: 2 }} />
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function InsightsView() {
  const [hours, setHours] = useState(24)
  const [bot, setBot] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const { hostOf } = useHostMap()
  const state = usePoll(() => api.telemetry({ sinceHours: hours, bot: bot ?? undefined }), 60_000, [hours, bot])

  if (!state.data) return state.error ? <ErrorBox error={state.error} /> : <Loading what="Reading telemetry" />
  const t = state.data
  const pickedEv = picked ? t.events.find(e => e.id === picked) ?? null : null

  return (
    <>
      <div className="row between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div className="chips">
          <span className={`chip ${bot === null ? 'on' : ''}`} onClick={() => setBot(null)}>all bots</span>
          {t.bots.map(b => (
            <span key={b} className={`chip ${bot === b ? 'on' : ''}`} onClick={() => setBot(b)}>
              <BotName bot={b} host={hostOf(b)} dot />
            </span>
          ))}
        </div>
        <div className="chips">
          {WINDOWS.map(w => (
            <span key={w.h} className={`chip ${hours === w.h ? 'on' : ''}`} onClick={() => setHours(w.h)}>{w.label}</span>
          ))}
        </div>
      </div>

      {state.error && <div style={{ marginTop: 10 }}><ErrorBox error={`${state.error} — showing the last good data`} /></div>}

      <div className="grid cols4" style={{ marginTop: 14 }}>
        <Stat n={t.summary.totalCalls} k="tool calls" />
        <Stat n={t.summary.mcpCalls} k="mcp calls" tone={t.summary.mcpCalls > 0 ? undefined : undefined} />
        <Stat n={t.summary.failed} k="failed" tone={t.summary.failed > 0 ? 'err' : 'ok'} />
        <Stat n={t.summary.tools.length} k="distinct tools" />
      </div>

      <div className="grid cols2" style={{ marginTop: 12 }}>
        <RankedTools tools={t.summary.tools} />
        <McpUsage mcp={t.summary.mcp} />
      </div>

      <div className="h2">Trace {t.truncated && <span className="tiny faint">(newest {t.events.length})</span>}</div>
      <div className="grid cols2">
        <TraceTimeline events={t.events} onPick={setPicked} picked={picked} />
        <div>
          {pickedEv ? <ToolCallDetail ev={pickedEv} /> : <div className="empty">Pick a call to see its detail.</div>}
        </div>
      </div>
    </>
  )
}
