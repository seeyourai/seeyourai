// The Activity list: one timeline of chat, mail and system events (GET /api/activity), with a
// bot filter, the kinds, "Problems only" and "Show routine". The watchdog's lines are folded
// into one event per start, restart or failure (../activity-groups.ts). It is the top-level Activity page and, given a
// bot, that bot's Activity tab (with its Telegram traffic folded in). What a row says, and what a
// filter keeps, is decided in ../activity-rows.ts.

import { useMemo, useState, type CSSProperties } from 'react'
import { api } from '../api.ts'
import { usePoll } from '../hooks.ts'
import {
  activityBots, activityRow, chipCounts, filterActivity, kindLook, mergeActivity, newestTelegramEvents, NO_FILTER, telegramEvents,
  type ActivityEvent, type ActivityFilter,
} from '../activity-rows.ts'
import { groupActivity, hourBuckets, hourRange, hourTick, STACKS, type HourBucket } from '../activity-groups.ts'
import { clock } from '../format.ts'
import { Empty, Loading, ReadError } from './basics.tsx'
import { isRemoteBot } from '../chat-timeline.ts'
import { BotName, useHostMap } from './bot-badges.tsx'
import { Link } from './bot-parts.tsx'

/** The stacks from the bottom: problems first, so a red one is never lost on top of the rest. */
const BOTTOM_UP = ['problem', 'system', 'mail', 'chat'].map(k => STACKS.find(s => s.key === k)!)

/**
 * Events per hour for the last 24 clock hours, stacked by kind (a problem is red, whatever its
 * kind), with a legend, an hour axis and a caption. It counts what the list can show (the bot
 * picked, Show routine), so a bar and the rows agree. Tapping a bar shows that hour's rows.
 */
export function ActivityChart({ events, now, hour, onHour }: {
  events: readonly ActivityEvent[]
  now: number
  hour: number | null
  onHour: (start: number | null) => void
}) {
  const buckets = useMemo(() => hourBuckets(events, now), [events, now])
  const max = Math.max(1, ...buckets.map(b => b.total))
  const W = 720, H = 68, gap = 3
  const bw = (W - gap * (buckets.length - 1)) / buckets.length
  const pct = (i: number) => ((i * (bw + gap) + bw / 2) / W) * 100
  const says = (b: HourBucket) => {
    const parts = STACKS.filter(s => b.counts[s.key]).map(s => `${b.counts[s.key]} ${s.label}`)
    return `${hourRange(b.start)}: ${parts.length ? parts.join(', ') : 'nothing'}`
  }

  return (
    <div className="card act-chart" data-testid="activity-chart">
      <div className="act-chart-head">
        <span className="tiny faint">Messages and events per hour, last 24 hours</span>
        <span className="act-legend">
          {STACKS.map(s => (
            <span key={s.key} className="act-legend-i"><span className="act-swatch bg-(--c)" style={{ '--c': s.tone } as CSSProperties} />{s.label}</span>
          ))}
          <span className="tiny faint mono-sm">busiest {max}/h</span>
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" role="group" aria-label="Events per hour over the last 24 hours">
        {buckets.map((b, i) => {
          const x = i * (bw + gap)
          const picked = hour === b.start
          const dim = hour !== null && !picked
          let y = H
          const scale = (H - 6) / max
          return (
            <g key={b.start} className={`act-bar${picked ? ' on' : ''}`} opacity={dim ? 0.35 : 1}
              role="button" tabIndex={0} aria-label={says(b)} aria-pressed={picked}
              onClick={() => onHour(picked ? null : b.start)}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onHour(picked ? null : b.start) } }}>
              <title>{says(b)}</title>
              <rect x={x} y={0} width={bw} height={H} fill="transparent" />
              {b.total === 0 && <rect x={x} y={H - 2} width={bw} height={2} fill="var(--border)" />}
              {BOTTOM_UP.map(s => {
                const n = b.counts[s.key]
                if (!n) return null
                const h = Math.max(3, n * scale)
                y -= h
                return <rect key={s.key} x={x} y={y} width={bw} height={h} fill={s.tone} />
              })}
            </g>
          )
        })}
      </svg>
      <div className="act-axis" aria-hidden>
        {buckets.map((_, i) => {
          const t = hourTick(buckets, i)
          return t ? <span key={i} className="left-(--l)" style={{ '--l': `${pct(i)}%` } as CSSProperties}>{t}</span> : null
        })}
      </div>
    </div>
  )
}

/** The filters: which bot (not on a bot's own tab), Problems only, which kind, Show routine, and
 *  the hour picked in the chart. Every count is the rows that choice shows. */
export function ActivityFilters({ events, filter, onChange, scoped }: {
  events: readonly ActivityEvent[]
  filter: ActivityFilter
  onChange: (f: ActivityFilter) => void
  scoped: boolean
}) {
  const bots = activityBots(events)
  const n = chipCounts(events, filter)
  return (
    <div className="chips act-filters">
      {!scoped && (
        <select className="chip act-bot-pick" aria-label="Bot" value={filter.bot ?? ''} onChange={e => onChange({ ...filter, bot: e.target.value || null })}>
          <option value="">All bots</option>
          {bots.map(b => <option key={b} value={b}>{b}</option>)}
        </select>
      )}
      {filter.hour !== null && (
        <span className="chip on act-hour" data-testid="hour-filter">
          {hourRange(filter.hour)}
          <button type="button" className="act-hour-x" aria-label="Show every hour" onClick={() => onChange({ ...filter, hour: null })}>×</button>
        </span>
      )}
      <span className={`chip ${filter.problemsOnly ? 'on act-problems-on' : ''}`} role="switch" aria-checked={filter.problemsOnly}
        data-testid="problems-only" onClick={() => onChange({ ...filter, problemsOnly: !filter.problemsOnly })}>
        <span className={`dot ${n.problems ? 'bg-err' : 'bg-line'}`} />
        Problems only <span className="faint">{n.problems}</span>
      </span>
      <span className={`chip ${filter.kind === null ? 'on' : ''}`} onClick={() => onChange({ ...filter, kind: null })}>
        all <span className="faint">{n.all}</span>
      </span>
      {n.kinds.map(([k, c]) => (
        <span key={k} className={`chip ${filter.kind === k ? 'on' : ''}`} onClick={() => onChange({ ...filter, kind: k })}>
          <span className="dot bg-(--c)" style={{ '--c': kindLook(k).tone } as CSSProperties} />
          {kindLook(k).label} <span className="faint">{c}</span>
        </span>
      ))}
      {n.routine > 0 && (
        <span className={`chip ${filter.showRoutine ? 'on' : ''}`} role="switch" aria-checked={filter.showRoutine}
          data-testid="show-routine" title="Starts and restarts that came up fine"
          onClick={() => onChange({ ...filter, showRoutine: !filter.showRoutine })}>
          Show routine <span className="faint">{n.routine}</span>
        </span>
      )}
    </div>
  )
}

/**
 * The rows. On a wide screen each is one line: time, bot, kind, text. On a phone, two: the
 * time, the bot's whole name and its tags, then the text on a line of its own. A long text opens
 * on a tap; so does a group of watchdog lines, which then shows the lines themselves, wrapped.
 */
export function ActivityRows({ events, now, scopedTo = null, hostOf = () => null, opened = [] }: {
  events: readonly ActivityEvent[]
  now: number
  scopedTo?: string | null
  hostOf?: (bot: string) => string | null
  /** Rows open from the start, by key (tests). */
  opened?: readonly string[]
}) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(opened))
  const toggle = (k: string) => setOpen(s => {
    const n = new Set(s)
    if (n.has(k)) n.delete(k); else n.add(k)
    return n
  })
  return (
    <div className="card act-list">
      {events.map((e, i) => {
        const r = activityRow(e, i, { now, scopedTo })
        const who = <BotName bot={r.bot} host={hostOf(r.bot)} picture />
        return (
          <div className={`act-row${r.problem ? ' is-problem' : ''}`} key={r.key} data-kind={e.kind}>
            <span className="act-when" title={r.full}>{r.time}</span>
            <span className="act-who">
              {r.href ? <Link to={r.href}>{who}</Link> : who}
              {r.to && <><span className="faint">→</span><BotName bot={r.to} host={hostOf(r.to)} picture /></>}
            </span>
            <span className="act-tags">
              <span className="tag text-(--c)" style={{ '--c': r.kind.tone } as CSSProperties}>{r.kind.label}</span>
              {r.state && !r.problem && <span className="tag warn">{r.state}</span>}
              {r.problem && <span className="tag err">{r.problem}</span>}
            </span>
            <span className="act-ago" title={r.full}>{r.ago}</span>
            <div className={`act-text${open.has(r.key) ? ' open' : ''}`} onClick={() => toggle(r.key)}
              {...(e.lines ? { role: 'button', 'aria-expanded': open.has(r.key) } : {})}>
              {r.subject && <b>{r.subject} · </b>}{r.text}
              {e.lines && <span className="act-more"> · {open.has(r.key) ? 'hide' : e.lines.length === 1 ? '1 line' : `${e.lines.length} lines`}</span>}
              {r.open && r.href && <> <Link className="act-open" to={r.href}>{r.open}</Link></>}
            </div>
            {e.lines && open.has(r.key) && (
              <div className="act-lines" data-testid="act-lines">
                {e.lines.map((l, j) => (
                  <div key={j} className={l.problem ? 'is-problem' : undefined}>
                    <span className="act-line-when">{clock(l.ts)}</span> {l.text}
                  </div>
                ))}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** The whole list. With `bot`, that bot's: its events, mail to it, and its Telegram. */
export function ActivityFeed({ bot }: { bot?: string }) {
  const state = usePoll(() => api.activity(400, bot), 20_000, [bot])
  const channels = usePoll(() => (bot ? api.botActivity(bot) : Promise.resolve(null)), bot ? 20_000 : 0, [bot])
  // With no bot picked, each bot's newest Telegram line comes from the quick bot list.
  const briefs = usePoll(() => (bot ? Promise.resolve(null) : api.bots()), bot ? 0 : 20_000, [bot])
  // Every bot here is on this computer: its @host would only crowd the row. Another's still shows.
  const { hostOf: hostMap, selfHost } = useHostMap()
  const hostOf = (b: string) => { const h = hostMap(b); return h && h !== selfHost ? h : null }
  const [filter, setFilter] = useState<ActivityFilter>(NO_FILTER)

  // The watchdog's lines, folded into one event per start, restart or failure.
  const events = useMemo(
    () => groupActivity(mergeActivity(state.data?.events ?? [], bot ? telegramEvents(channels.data?.items ?? [], bot) : newestTelegramEvents(briefs.data?.bots ?? []))),
    [state.data, channels.data, briefs.data, bot],
  )
  // A bot on another computer: its list is read from there, and a failure is that computer's plain line.
  const remote = !!bot && isRemoteBot(bot)
  if (!state.data) return state.error ? <ReadError error={state.error} remote={remote} /> : <Loading what="Reading activity" />
  const shown = filterActivity(events, filter)
  const now = Date.now()
  // The chart counts what the list can show: the bot and Show routine, not the kind or the hour.
  const charted = filterActivity(events, { ...filter, kind: null, problemsOnly: false, hour: null })

  return (
    <>
      {state.error && <ReadError error={state.error} remote={remote} />}
      {!bot && <ActivityChart events={charted} now={now} hour={filter.hour} onHour={h => setFilter({ ...filter, hour: h })} />}
      <ActivityFilters events={events} filter={filter} onChange={setFilter} scoped={!!bot} />
      {shown.length === 0 ? (
        <Empty>{filter.problemsOnly ? 'Nothing went wrong in this list.'
          : filter.hour !== null ? 'Nothing to show in that hour.'
            : bot ? `Nothing from ${bot} yet.` : 'No activity recorded for this filter.'}</Empty>
      ) : (
        <ActivityRows events={shown} now={now} scopedTo={bot ?? null} hostOf={hostOf} />
      )}
    </>
  )
}
