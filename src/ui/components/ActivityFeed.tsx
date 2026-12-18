// The Activity list: one timeline of chat, mail and system events (GET /api/activity), with a
// bot filter, the kinds, "Problems only" and "Show routine". The watchdog's lines are folded
// into one event per start, restart or failure (../activity-groups.ts). It is the top-level Activity page and, given a
// bot, that bot's Activity tab (with its Telegram traffic folded in). What a row says, and what a
// filter keeps, is decided in ../activity-rows.ts.

import { useMemo, useState, type CSSProperties } from 'react'
import { ChevronRightIcon } from 'lucide-react'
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
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Item, ItemGroup } from '@/components/ui/item'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { SectionStack } from './Section.tsx'
import { Switch } from '@/components/ui/switch'

/** The "All bots" choice of the bot picker (a Select item cannot be an empty string). */
const ALL_BOTS = '*'

/** A filter chip: a pill, thumb-sized on a phone; the one chosen (`aria-pressed`) is raised. */
const CHIP = 'h-7.5 gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-normal text-muted-foreground aria-pressed:border-line-strong aria-pressed:bg-muted aria-pressed:text-foreground max-desk:h-11'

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
    <Card size="sm" className="shrink-0 px-3" data-testid="activity-chart">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3.5 gap-y-1.5">
        <span className="text-xs text-faint">Messages and events per hour, last 24 hours</span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-dim">
          {STACKS.map(s => (
            <span key={s.key} className="inline-flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-xs bg-(--c)" style={{ '--c': s.tone } as CSSProperties} />{s.label}</span>
          ))}
          <span className="tabular-nums text-xs text-faint">busiest {max}/h</span>
        </span>
      </div>
      <svg className="block overflow-visible" viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" role="group" aria-label="Events per hour over the last 24 hours">
        {buckets.map((b, i) => {
          const x = i * (bw + gap)
          const picked = hour === b.start
          const dim = hour !== null && !picked
          let y = H
          const scale = (H - 6) / max
          return (
            <g key={b.start} className="act-bar cursor-pointer outline-none [&:focus-visible>rect:first-of-type]:fill-raised" opacity={dim ? 0.35 : 1}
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
      <div className="relative h-4 text-xs text-faint" aria-hidden>
        {buckets.map((_, i) => {
          const t = hourTick(buckets, i)
          return t ? <span key={i} className="absolute left-(--l) -translate-x-1/2 whitespace-nowrap last:-translate-x-full" style={{ '--l': `${pct(i)}%` } as CSSProperties}>{t}</span> : null
        })}
      </div>
    </Card>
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
    <div className="flex flex-wrap items-center gap-1.5">
      {!scoped && (
        <Select value={filter.bot ?? ALL_BOTS} onValueChange={v => onChange({ ...filter, bot: v === ALL_BOTS ? null : v })}>
          <SelectTrigger aria-label="Agent" className={cn(CHIP, 'gap-1.5 pr-2')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start" sideOffset={4}>
            <SelectItem value={ALL_BOTS} className="max-desk:min-h-11 pointer-coarse:min-h-11">All agents</SelectItem>
            {bots.map(b => <SelectItem key={b} value={b} className="max-desk:min-h-11 pointer-coarse:min-h-11">{b}</SelectItem>)}
          </SelectContent>
        </Select>
      )}
      {filter.hour !== null && (
        <Badge variant="outline" className="h-7.5 gap-1 border-line-strong bg-muted pr-1 pl-3 text-xs text-foreground" data-testid="hour-filter">
          {hourRange(filter.hour)}
          <Button type="button" variant="ghost" size="icon-xs" className="rounded-full" aria-label="Show every hour" onClick={() => onChange({ ...filter, hour: null })}>×</Button>
        </Badge>
      )}
      <Label className={cn(CHIP, 'cursor-pointer', filter.problemsOnly && 'border-err/45')}>
        <Switch size="sm" checked={filter.problemsOnly} data-testid="problems-only" onCheckedChange={on => onChange({ ...filter, problemsOnly: on })} />
        <span className={cn('size-1.5 rounded-full', n.problems ? 'bg-err' : 'bg-line')} />
        Problems only <span className="text-faint">{n.problems}</span>
      </Label>
      <Button type="button" variant="outline" className={CHIP} aria-pressed={filter.kind === null} onClick={() => onChange({ ...filter, kind: null })}>
        all <span className="text-faint">{n.all}</span>
      </Button>
      {n.kinds.map(([k, c]) => (
        <Button key={k} type="button" variant="outline" className={CHIP} aria-pressed={filter.kind === k} onClick={() => onChange({ ...filter, kind: k })}>
          <span className="size-1.5 rounded-full bg-(--c)" style={{ '--c': kindLook(k).tone } as CSSProperties} />
          {kindLook(k).label} <span className="text-faint">{c}</span>
        </Button>
      ))}
      {n.routine > 0 && (
        <Label className={cn(CHIP, 'cursor-pointer')} title="Starts and restarts that came up fine">
          <Switch size="sm" checked={filter.showRoutine} data-testid="show-routine" onCheckedChange={on => onChange({ ...filter, showRoutine: on })} />
          Show routine <span className="text-faint">{n.routine}</span>
        </Label>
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
    <Card className="gap-0 py-1">
      <ItemGroup className="gap-0 desk:grid desk:grid-cols-[76px_max-content_max-content_minmax(0,1fr)_max-content] desk:gap-x-2.5">
        {events.map((e, i) => {
          const r = activityRow(e, i, { now, scopedTo })
          const who = <BotName bot={r.bot} host={hostOf(r.bot)} picture />
          const isOpen = open.has(r.key)
          // Something learned: the line is its title, and opening it shows the full text.
          const learnDetail = e.kind === 'learning' && e.detail ? e.detail : ''
          return (
            <Item key={r.key} role="listitem" size="xs" data-kind={e.kind}
              className={cn(
                'act-row items-baseline gap-x-2.5 gap-y-1 rounded-none border-x-0 border-t-0 border-b-line-soft text-sm last:border-b-0 desk:col-span-full desk:grid desk:grid-cols-subgrid',
                r.problem && 'is-problem bg-err/5 shadow-[inset_2px_0_0_var(--err)]',
              )}>
              <span className="tabular-nums text-xs text-faint" title={r.full}>{r.time}</span>
              <span className="inline-flex flex-wrap items-baseline gap-x-1.5 desk:flex-nowrap desk:whitespace-nowrap [&_.botname]:flex-wrap [&_.botname-name]:overflow-visible max-desk:[&_.botname-name]:whitespace-nowrap">
                {r.href ? <Link to={r.href}>{who}</Link> : who}
                {r.to && <><span className="text-faint">→</span><BotName bot={r.to} host={hostOf(r.to)} picture /></>}
              </span>
              <span className="inline-flex gap-1.5 max-desk:ml-auto">
                <Badge variant="outline" className="text-(--c)" style={{ '--c': r.kind.tone } as CSSProperties}>{r.kind.label}</Badge>
                {r.state && !r.problem && <Badge variant="warn">{r.state}</Badge>}
                {r.problem && <Badge variant="destructive">{r.problem}</Badge>}
              </span>
              <div className={cn(
                'act-text min-w-0 cursor-pointer truncate text-dim max-desk:basis-full max-desk:line-clamp-3 max-desk:whitespace-normal max-desk:[overflow-wrap:anywhere]',
                r.problem && 'whitespace-normal text-foreground [overflow-wrap:anywhere]',
                isOpen && 'block whitespace-pre-wrap [overflow-wrap:anywhere] max-desk:line-clamp-none',
              )}
                onClick={() => toggle(r.key)}
                {...(e.lines || learnDetail ? { role: 'button', 'aria-expanded': isOpen } : {})}>
                {r.subject && <b>{r.subject} · </b>}{r.text}
                {e.lines && <span className="whitespace-nowrap text-xs text-faint"> · {isOpen ? 'hide' : e.lines.length === 1 ? '1 line' : `${e.lines.length} lines`}</span>}
                {learnDetail && <ChevronRightIcon aria-hidden className={cn('ml-1 inline size-3.5 align-[-2px] text-faint transition-transform', isOpen && 'rotate-90')} />}
                {r.open && r.href && <> <Link className="whitespace-nowrap text-info" to={r.href}>{r.open}</Link></>}
              </div>
              <span className="whitespace-nowrap text-xs text-faint max-desk:hidden" title={r.full}>{r.ago}</span>
              {learnDetail && isOpen && (
                <div className="col-span-full mt-1.5 mb-0.5 basis-full rounded-lg bg-raised px-2.5 py-2 text-sm break-words whitespace-pre-wrap text-dim" data-testid="act-detail">{learnDetail}</div>
              )}
              {e.lines && isOpen && (
                <div className="col-span-full mt-1.5 mb-0.5 basis-full rounded-lg bg-raised px-2.5 py-2 font-mono text-xs leading-normal break-words whitespace-pre-wrap text-dim" data-testid="act-lines">
                  {e.lines.map((l, j) => (
                    <div key={j} className={l.problem ? 'text-err' : undefined}>
                      <span className="text-faint">{clock(l.ts)}</span> {l.text}
                    </div>
                  ))}
                </div>
              )}
            </Item>
          )
        })}
      </ItemGroup>
    </Card>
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
    <SectionStack>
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
    </SectionStack>
  )
}
