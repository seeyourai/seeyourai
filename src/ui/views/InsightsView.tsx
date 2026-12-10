// Insights: which tools and MCP servers the fleet calls, and a trace of the calls, from
// /api/telemetry. Content is already secret-masked there (maskSecrets).

import { useMemo, useState, type CSSProperties } from 'react'
import { api, dur, type TelemetryEvent, type ToolStat, type McpStat } from '../api.ts'
import { botColor, qualify } from '../bot-identity.ts'
import { usePoll } from '../hooks.ts'
import { ErrorBox, Loading, Stat } from '../components/basics.tsx'
import { BotName, useHostMap } from '../components/bot-badges.tsx'
import { BotPicture } from '../components/BotPicture.tsx'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Item } from '@/components/ui/item'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'
import { Section } from '../components/Section.tsx'

const ALL = '__all__'
const WINDOWS = [
  { h: 6, label: '6h' },
  { h: 24, label: '24h' },
  { h: 72, label: '3d' },
  { h: 168, label: '7d' },
]

// MCP calls are the headline — give them the accent; plain tools stay neutral so
// the eye goes to "what external thing did it reach".
const toolTone = (kind: 'tool' | 'mcp'): string => (kind === 'mcp' ? 'bg-brand' : 'bg-dim')

function RankedTools({ tools }: { tools: ToolStat[] }) {
  const max = Math.max(1, ...tools.map(t => t.total))
  return (
    <Card><CardContent>
      <div className="tiny faint uppercase tracking-[.08em] mb-3">
        Tools used
      </div>
      <div className="list">
        {tools.slice(0, 12).map(t => (
          <div key={t.tool} className="py-[7px]">
            <div className="row between mb-[5px]">
              <span className="small mono-sm overflow-hidden text-ellipsis whitespace-nowrap">{t.tool}</span>
              <span className="tiny faint mono-sm flex-none ml-2.5">
                {t.fail > 0 && <span className="text-err mr-2">{t.fail} fail</span>}
                {t.totalMs > 0 && <span className="mr-2">{dur(t.totalMs)}</span>}
                {t.total}
              </span>
            </div>
            <div className="bar"><i className="w-(--w)" style={{ '--w': `${Math.max(1.5, (t.total / max) * 100)}%` } as CSSProperties} /></div>
          </div>
        ))}
        {tools.length === 0 && <div className="empty">No tool calls in this window.</div>}
      </div>
    </CardContent></Card>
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
    <Card><CardContent>
      <div className="tiny faint uppercase tracking-[.08em] mb-3">
        MCP servers &amp; tools
      </div>
      {byServer.length === 0 && <div className="empty">No MCP calls in this window.</div>}
      {byServer.map(([server, g]) => (
        <div key={server} className="mb-3">
          <div className="row between mb-1">
            <span className="row gap-[7px]">
              <span className="dot bg-brand" />
              <b className="small">{server.replace(/^plugin_/, '')}</b>
            </span>
            <span className="tiny faint mono-sm">{g.total}</span>
          </div>
          <div className="chips">
            {g.tools.sort((a, b) => b.count - a.count).map(t => (
              <Badge key={t.tool} variant="dashed" className="h-auto py-0.5" title={`${t.count} calls${t.fail ? `, ${t.fail} failed` : ''}`}>
                {t.tool} <span className="faint">{t.count}</span>
                {t.fail > 0 && <span className="text-err ml-1">!{t.fail}</span>}
              </Badge>
            ))}
          </div>
        </div>
      ))}
    </CardContent></Card>
  )
}

// The per-call detail panel.
function ToolCallDetail({ ev }: { ev: TelemetryEvent }) {
  const { hostOf } = useHostMap()
  const okColor = ev.ok === false ? 'text-err' : ev.ok === true ? 'text-ok' : 'text-faint'
  return (
    <Card className={cn(ev.kind === 'mcp' && 'ring-brand/40')}><CardContent>
      <div className="row between">
        <span className="row gap-2">
          <BotPicture bot={ev.bot} size="xs" />
          <b className="mono-sm">{ev.kind === 'mcp' ? `${ev.mcpServer} / ${ev.tool}` : ev.tool}</b>
          {ev.kind === 'mcp' && <Badge variant="brand">MCP</Badge>}
          {ev.isSidechain && <Badge variant="dashed">subagent</Badge>}
        </span>
        <span className={`tiny mono-sm ${okColor}`}>
          {ev.ok === false ? 'failed' : ev.ok === true ? 'ok' : 'pending'} · {dur(ev.durationMs)}
        </span>
      </div>
      <div className="filebody mt-2.5 max-h-[180px]">{ev.title}</div>
      <div className="tiny faint mono-sm mt-2">
        {qualify(ev.bot, hostOf(ev.bot))} · session {ev.session} · {new Date(ev.ts).toLocaleString()} · {ev.model ?? 'model n/a'}
      </div>
    </CardContent></Card>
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
    <Card className="max-h-[60vh] gap-0 overflow-auto py-1">
      {rows.map(e => {
        const start = ((new Date(e.ts).getTime() - min) / span) * 100
        const width = Math.max(0.6, ((e.durationMs ?? 0) / span) * 100)
        const barColor = e.ok === false ? 'bg-err' : e.kind === 'mcp' ? 'bg-brand' : 'bg-(--c)'
        const laneVars = { '--l': `${start}%`, '--w': `${width}%`, '--c': botColor(e.bot) } as CSSProperties
        return (
          <Item
            key={e.id}
            size="xs"
            className={cn('cursor-pointer rounded-none border-0 border-b border-b-line-soft py-[7px] last:border-b-0 hover:bg-raised', picked === e.id && 'bg-raised')}
            onClick={() => onPick(e.id)}
          >
            <div className="w-full min-w-0">
            <div className="row gap-2 mb-1">
              <span className={`dot ${toolTone(e.kind)}`} />
              <span className="mono-sm text-[11px]">
                {e.kind === 'mcp' ? `${e.mcpServer}/${e.tool}` : e.tool}
              </span>
              <span className="tiny faint overflow-hidden text-ellipsis whitespace-nowrap flex-1 min-w-0">
                {e.title}
              </span>
              <span className="tiny faint mono-sm flex-none">{dur(e.durationMs)}</span>
              {e.ok === false && <Badge variant="destructive" className="flex-none">fail</Badge>}
            </div>
            {/* the waterfall lane */}
            <div className="relative h-1 bg-line-soft rounded-[2px]">
              <div className={`absolute left-(--l) w-(--w) h-full rounded-[2px] ${barColor}`} style={laneVars} />
            </div>
            </div>
          </Item>
        )
      })}
    </Card>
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
      <div className="row between flex-wrap gap-2.5">
        <div className="chips">
          {[null, ...t.bots].map(b => (
            <Button key={b ?? ALL} type="button" variant={bot === b ? 'secondary' : 'outline'} size="sm" className="rounded-full max-desk:min-h-11" aria-pressed={bot === b} onClick={() => setBot(b)}>
              {b === null ? 'all agents' : <BotName bot={b} host={hostOf(b)} picture />}
            </Button>
          ))}
        </div>
        <Tabs value={String(hours)} onValueChange={v => setHours(Number(v))}>
          <TabsList aria-label="Time window" className="h-10 max-desk:h-11 pointer-coarse:h-11">
            {WINDOWS.map(w => <TabsTrigger key={w.h} value={String(w.h)} className="px-3">{w.label}</TabsTrigger>)}
          </TabsList>
        </Tabs>
      </div>

      {state.error && <div className="mt-2.5"><ErrorBox error={`${state.error} — showing the last good data`} /></div>}

      <div className="grid cols4 mt-3.5">
        <Stat n={t.summary.totalCalls} k="tool calls" />
        <Stat n={t.summary.mcpCalls} k="mcp calls" tone={t.summary.mcpCalls > 0 ? undefined : undefined} />
        <Stat n={t.summary.failed} k="failed" tone={t.summary.failed > 0 ? 'err' : 'ok'} />
        <Stat n={t.summary.tools.length} k="distinct tools" />
      </div>

      <div className="grid cols2 mt-3">
        <RankedTools tools={t.summary.tools} />
        <McpUsage mcp={t.summary.mcp} />
      </div>

      <Section title="Trace" note={t.truncated ? `(newest ${t.events.length})` : undefined} className="mt-6">
        <div className="grid cols2">
          <TraceTimeline events={t.events} onPick={setPicked} picked={picked} />
          <div>
            {pickedEv ? <ToolCallDetail ev={pickedEv} /> : <div className="empty">Pick a call to see its detail.</div>}
          </div>
        </div>
      </Section>
    </>
  )
}
