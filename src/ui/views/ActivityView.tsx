// Activity: one timeline across every bot, from /api/activity ({ts, bot, kind, text}): watchdog
// lines, mail, schedule firings.

import { useMemo, useState } from 'react'
import { api, clock, relative, type ActivityEvent } from '../api.ts'
import { usePoll } from '../hooks.ts'
import { Empty, Panel } from '../components/basics.tsx'
import { BotName, useHostMap } from '../components/bot-badges.tsx'

const KIND_TONE: Record<string, string> = {
  system: 'var(--text-faint)',
  mail: 'var(--info)',
  schedule: 'var(--accent)',
  error: 'var(--err)',
}

/** Events per hour for the last 24h, scaled to the busiest. An empty hour keeps its slot. */
function ActivityPulse({ events }: { events: ActivityEvent[] }) {
  const buckets = useMemo(() => {
    const now = Date.now()
    const out = Array.from({ length: 24 }, (_, i) => ({
      hoursAgo: 23 - i,
      n: 0,
      label: new Date(now - (23 - i) * 3600_000).toLocaleTimeString([], { hour: 'numeric' }),
    }))
    for (const e of events) {
      const ago = Math.floor((now - new Date(e.ts).getTime()) / 3600_000)
      if (ago >= 0 && ago < 24) {
        const b = out[23 - ago]
        if (b) b.n++
      }
    }
    return out
  }, [events])

  const max = Math.max(1, ...buckets.map(b => b.n))
  const W = 720, H = 68, gap = 3
  const bw = (W - gap * (buckets.length - 1)) / buckets.length

  return (
    <div className="card">
      <div className="row between" style={{ marginBottom: 10 }}>
        <span className="tiny faint" style={{ textTransform: 'uppercase', letterSpacing: '.08em' }}>Last 24 hours</span>
        <span className="tiny faint mono-sm">peak {max}/h</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label="Events per hour over the last 24 hours">
        <defs>
          <linearGradient id="pulse" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="var(--accent-from)" />
            <stop offset="100%" stopColor="var(--accent-to)" />
          </linearGradient>
        </defs>
        {buckets.map((b, i) => {
          const h = b.n === 0 ? 2 : Math.max(3, (b.n / max) * (H - 8))
          return (
            <rect
              key={i}
              x={i * (bw + gap)}
              y={H - h}
              width={bw}
              height={h}
              rx={2}
              fill={b.n === 0 ? 'var(--border)' : 'url(#pulse)'}
            >
              <title>{`${b.label} — ${b.n} event${b.n === 1 ? '' : 's'}`}</title>
            </rect>
          )
        })}
      </svg>
    </div>
  )
}

export function ActivityView() {
  const state = usePoll(() => api.activity(200), 20_000)
  const { hostOf } = useHostMap()
  const [kind, setKind] = useState<string | null>(null)

  return (
    <Panel state={state} what="Reading activity">
      {act => {
        const kinds = [...new Set(act.events.map(e => e.kind))].sort()
        const shown = kind ? act.events.filter(e => e.kind === kind) : act.events
        return (
          <>
            <ActivityPulse events={act.events} />

            <div className="row" style={{ marginTop: 14, gap: 6, flexWrap: 'wrap' }}>
              <span className={`chip ${kind === null ? 'on' : ''}`} onClick={() => setKind(null)}>
                all <span className="faint">{act.events.length}</span>
              </span>
              {kinds.map(k => (
                <span key={k} className={`chip ${kind === k ? 'on' : ''}`} onClick={() => setKind(k)}>
                  <span className="dot" style={{ background: KIND_TONE[k] ?? 'var(--text-faint)' }} />
                  {k} <span className="faint">{act.events.filter(e => e.kind === k).length}</span>
                </span>
              ))}
            </div>

            <div className="h2">Timeline</div>
            {shown.length === 0 ? (
              <Empty>No activity recorded for this filter.</Empty>
            ) : (
              <div className="card list">
                {shown.map((e, i) => (
                  <div className="item" key={`${e.ts}-${i}`}>
                    <span className="when" title={new Date(e.ts).toLocaleString()}>{clock(e.ts)}</span>
                    <span className="small" style={{ minWidth: 0 }}><BotName bot={e.bot} host={hostOf(e.bot)} dot /></span>
                    <span
                      className="tag"
                      style={{ color: KIND_TONE[e.kind] ?? 'var(--text-faint)', borderColor: 'var(--border)' }}
                    >
                      {e.kind}
                    </span>
                    <span className="small muted" style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={e.text}>
                      {e.text}
                    </span>
                    <span className="tiny faint" style={{ flex: 'none' }}>{relative(e.ts)}</span>
                  </div>
                ))}
              </div>
            )}
          </>
        )
      }}
    </Panel>
  )
}
