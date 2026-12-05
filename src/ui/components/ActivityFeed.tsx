// The Activity list: one timeline of chat, mail and system events (GET /api/activity), with a
// bot filter, the kinds, and "Problems only". It is the top-level Activity page and, given a
// bot, that bot's Activity tab (with its Telegram traffic folded in). What a row says, and what a
// filter keeps, is decided in ../activity-rows.ts.

import { useMemo, useState } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import {
  activityBots, activityRow, filterActivity, kindCounts, kindLook, mergeActivity, NO_FILTER, telegramEvents,
  type ActivityEvent, type ActivityFilter,
} from '../activity-rows.ts'
import { Empty, ErrorBox, Loading } from './basics.tsx'
import { BotName, useHostMap } from './bot-badges.tsx'
import { Link } from './bot-parts.tsx'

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
            <rect key={i} x={i * (bw + gap)} y={H - h} width={bw} height={h} rx={2} fill={b.n === 0 ? 'var(--border)' : 'url(#pulse)'}>
              <title>{`${b.label} — ${b.n} event${b.n === 1 ? '' : 's'}`}</title>
            </rect>
          )
        })}
      </svg>
    </div>
  )
}

/** The filters: which bot (not on a bot's own tab), which kind, and Problems only. */
export function ActivityFilters({ events, filter, onChange, scoped }: {
  events: readonly ActivityEvent[]
  filter: ActivityFilter
  onChange: (f: ActivityFilter) => void
  scoped: boolean
}) {
  const bots = activityBots(events)
  // The kinds and their counts follow the bot picked, before the kind and Problems only.
  const forBot = filterActivity(events, { ...NO_FILTER, bot: filter.bot })
  const problems = forBot.filter(e => e.problem).length
  return (
    <div className="chips act-filters">
      {!scoped && (
        <select className="chip act-bot-pick" aria-label="Bot" value={filter.bot ?? ''} onChange={e => onChange({ ...filter, bot: e.target.value || null })}>
          <option value="">All bots</option>
          {bots.map(b => <option key={b} value={b}>{b}</option>)}
        </select>
      )}
      <span className={`chip ${filter.problemsOnly ? 'on act-problems-on' : ''}`} role="switch" aria-checked={filter.problemsOnly}
        data-testid="problems-only" onClick={() => onChange({ ...filter, problemsOnly: !filter.problemsOnly })}>
        <span className="dot" style={{ background: problems ? 'var(--err)' : 'var(--border)' }} />
        Problems only <span className="faint">{problems}</span>
      </span>
      <span className={`chip ${filter.kind === null ? 'on' : ''}`} onClick={() => onChange({ ...filter, kind: null })}>
        all <span className="faint">{forBot.length}</span>
      </span>
      {kindCounts(forBot).map(([k, n]) => (
        <span key={k} className={`chip ${filter.kind === k ? 'on' : ''}`} onClick={() => onChange({ ...filter, kind: k })}>
          <span className="dot" style={{ background: kindLook(k).tone }} />
          {kindLook(k).label} <span className="faint">{n}</span>
        </span>
      ))}
    </div>
  )
}

/**
 * The rows. On a wide screen each is one line: time, bot, kind, text. On a phone, two: the
 * time, the bot's whole name and its tags, then the text on a line of its own. A long text opens
 * on a tap.
 */
export function ActivityRows({ events, now, scopedTo = null, hostOf = () => null }: {
  events: readonly ActivityEvent[]
  now: number
  scopedTo?: string | null
  hostOf?: (bot: string) => string | null
}) {
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const toggle = (k: string) => setOpen(s => {
    const n = new Set(s)
    if (n.has(k)) n.delete(k); else n.add(k)
    return n
  })
  return (
    <div className="card act-list">
      {events.map((e, i) => {
        const r = activityRow(e, i, { now, scopedTo })
        const who = <BotName bot={r.bot} host={hostOf(r.bot)} />
        return (
          <div className={`act-row${r.problem ? ' is-problem' : ''}`} key={r.key} data-kind={e.kind}>
            <span className="act-when" title={r.full}>{r.time}</span>
            <span className="act-who">
              {r.href ? <Link to={r.href}>{who}</Link> : who}
              {r.to && <><span className="faint">→</span><BotName bot={r.to} host={hostOf(r.to)} /></>}
            </span>
            <span className="act-tags">
              <span className="tag" style={{ color: r.kind.tone }}>{r.kind.label}</span>
              {r.state && !r.problem && <span className="tag warn">{r.state}</span>}
              {r.problem && <span className="tag err">{r.problem}</span>}
            </span>
            <span className="act-ago" title={r.full}>{r.ago}</span>
            <div className={`act-text${open.has(r.key) ? ' open' : ''}`} onClick={() => toggle(r.key)}>
              {r.subject && <b>{r.subject} · </b>}{r.text}
              {r.open && r.href && <> <Link className="act-open" to={r.href}>{r.open}</Link></>}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** The whole list. With `bot`, that bot's: its events, mail to it, and its Telegram. */
export function ActivityFeed({ bot }: { bot?: string }) {
  const state = usePoll(() => api.activity(200, bot), 20_000, [bot])
  const channels = usePoll(() => (bot ? api.botActivity(bot) : Promise.resolve(null)), bot ? 20_000 : 0, [bot])
  // Every bot here is on this computer: its @host would only crowd the row. Another's still shows.
  const { hostOf: hostMap, selfHost } = useHostMap()
  const hostOf = (b: string) => { const h = hostMap(b); return h && h !== selfHost ? h : null }
  const [filter, setFilter] = useState<ActivityFilter>(NO_FILTER)

  const events = useMemo(
    () => mergeActivity(state.data?.events ?? [], bot ? telegramEvents(channels.data?.items ?? [], bot) : []),
    [state.data, channels.data, bot],
  )
  if (!state.data) return state.error ? <ErrorBox error={state.error} /> : <Loading what="Reading activity" />
  const shown = filterActivity(events, filter)

  return (
    <>
      {state.error && <ErrorBox error={state.error} />}
      {!bot && <ActivityPulse events={events} />}
      <ActivityFilters events={events} filter={filter} onChange={setFilter} scoped={!!bot} />
      {shown.length === 0 ? (
        <Empty>{filter.problemsOnly ? 'Nothing went wrong in this list.' : bot ? `Nothing from ${bot} yet.` : 'No activity recorded for this filter.'}</Empty>
      ) : (
        <ActivityRows events={shown} now={Date.now()} scopedTo={bot ?? null} hostOf={hostOf} />
      )}
    </>
  )
}
