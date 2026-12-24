// Home's feed: one stream of what every agent learned and which cards it started and finished, day by day, read from
// GET /api/brain-changes/feed. At the top, "What we learned today": each agent's own short message (or what it saved),
// three counts, and every change still waiting on the owner with its Accept / Decline (the Memory tab's own rows and
// owner-only routes). Then a filter (one agent, learned or tasks) and the days: Today and Yesterday open, older ones one
// folded line. A row opens the agent's Memory & learning, or the card. What words a row has is ../home-feed.ts.
// Agents' text is drawn as React text nodes, never as markup; a digest's **bold** pairs are the only exception (boldParts).

import { useState, type ReactNode } from 'react'
import { ChevronRightIcon, MoonIcon } from 'lucide-react'
import type { HomeFeed as Feed, HomeFeedRow } from '../../lib/bot/home-feed-types.ts'
import type { ReviewRow } from '../../brain/learning-review-types.ts'
import type { Async } from '../hooks.ts'
import {
  DAY_SHOWN, dayCounts, feedIsEmpty, dayGist, dayLabel, dayOf, digestLines, feedDays, filterFeed, missLine, NO_FEED_FILTER, OPEN_DAYS, quietAgents,
  agentsSort, heldGroups, heldGroupWords, needsOwner, rowHref, rowWords, todayStats, type FeedDay, type FeedFilter,
} from '../home-feed.ts'
import { api } from '../api.ts'
import { ErrorBox, Loading } from './basics.tsx'
import { Link } from './bot-parts.tsx'
import { BotName } from './bot-badges.tsx'
import { BotPicture } from './BotPicture.tsx'
import { boldParts, reviewHandlers, ReviewRowView, useRowAnswers, wholeKey } from './LearningReview.tsx'
import { Button } from './ui/button.tsx'
import { Fold } from './Fold.tsx'
import { cn } from '@/lib/utils'
import type { RowAnswers } from '../row-answers.ts'
import { useBotLabel } from '../useBotLabel.ts'

/** A filter chip: a pill, thumb-sized on a phone (the Activity page's chips). */
const CHIP = 'h-7.5 shrink-0 gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-normal text-muted-foreground aria-pressed:border-line-strong aria-pressed:bg-muted aria-pressed:text-foreground max-desk:h-10'

const TONE: Record<string, string> = {
  rule: 'bg-primary/10 text-primary', note: 'bg-muted text-muted-foreground', start: 'bg-info/10 text-info', done: 'bg-ok/10 text-ok',
  edit: 'bg-muted text-muted-foreground', dream: 'bg-muted text-dim', warn: 'bg-warn/10 text-warn',
}
const LEAD: Record<string, string> = { start: 'text-info', done: 'text-ok', warn: 'text-warn' }
const timeOf = (t: number): string => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/** An agent's display name, as the rest of the page says it. */
function AgentWord({ agent }: { agent: string }) { return <>{useBotLabel(agent, agent)}</> }

const Bold = ({ text }: { text: string }) => <>{boldParts(text).map((p, i) => p.bold ? <strong key={i} className="font-semibold text-foreground">{p.text}</strong> : <span key={i}>{p.text}</span>)}</>

/** Takes back a line the agent kept itself. Given only to a session that may. */
export type OnUndo = (r: HomeFeedRow) => void

/** One row of the stream: the whole row opens what it is about. A line the agent kept itself has Undo beside it. */
export function FeedRowView({ r, onUndo, busy }: { r: HomeFeedRow; onUndo?: OnUndo; busy?: string | null }) {
  const w = rowWords(r)
  return (
    <li className="flex items-center border-t border-line-soft first:border-t-0" data-testid="feed-row" data-change={r.change}>
      <Link to={rowHref(r)} className="flex min-w-0 flex-1 items-start gap-2.5 px-3 py-2.5 text-inherit hover:bg-raised max-desk:min-h-11">
        <span className={cn('mt-px grid size-[22px] shrink-0 place-items-center rounded-md text-xs font-bold', TONE[w.chip.tone])} aria-hidden>{w.chip.mark}</span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className={cn('min-w-0 text-sm break-words', r.taken && 'text-faint line-through')} data-testid="feed-text">
            {w.lead && <b className={cn('font-semibold', LEAD[w.chip.tone])}>{w.lead} </b>}{w.text}
          </span>
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-faint">
            <span className="text-dim [&_.botname]:inline-flex [&_.botname]:items-center [&_.botname]:gap-1"><BotName bot={r.agent} picture /></span>
            {r.card && <span className="rounded border border-line px-1 font-mono text-xs text-dim">{r.card}</span>}
            <span className="tabular-nums">{timeOf(r.at)}</span>
          </span>
          {w.meta && <span className="min-w-0 text-xs break-words text-faint" data-testid="feed-meta">{w.meta}</span>}
        </span>
        <ChevronRightIcon aria-hidden className="mt-0.5 size-4 shrink-0 self-center text-faint" />
      </Link>
      {r.undo && !r.taken && onUndo && <Button variant="outline" size="sm" className="mr-3 shrink-0 font-semibold text-primary max-desk:h-11" disabled={busy === r.key} onClick={() => onUndo(r)} data-testid="feed-undo">Undo</Button>}
    </li>
  )
}

function FeedDaySection({ d, today, agents, open: startOpen, filtered, onUndo, busy }: { d: FeedDay; today: string; agents: readonly string[]; open: boolean; filtered: boolean; onUndo?: OnUndo; busy?: string | null }) {
  const [open, setOpen] = useState(startOpen)
  const [all, setAll] = useState(false)
  const quiet = filtered ? [] : quietAgents(d.rows, agents)
  const shown = all ? d.rows : d.rows.slice(0, DAY_SHOWN)
  const label = dayLabel(d.day, today)
  return (
    <section className="flex min-w-0 flex-col gap-1.5" aria-label={label} data-testid="feed-day">
      <div className="mx-0.5 mt-2 flex flex-wrap items-baseline gap-x-2.5">
        <h3 className="m-0 text-sm font-semibold">{label}</h3>
        <span className="text-xs text-dim" data-testid="feed-day-counts">{dayCounts(d.rows)}</span>
      </div>
      {d.missed.map(m => (
        <div key={m.agent} className="mx-0.5 flex items-start gap-1.5 text-xs text-faint" data-testid="feed-missed"><span className="text-warn" aria-hidden>●</span><span><AgentWord agent={m.agent} /> {missLine(m)}</span></div>
      ))}
      {quiet.length > 0 && (
        <div className="mx-0.5 flex items-center gap-1.5 text-xs text-faint" data-testid="feed-quiet"><MoonIcon aria-hidden className="size-3.5" /><span>Quiet: {quiet.map((a, i) => <span key={a}>{i > 0 && ', '}<AgentWord agent={a} /></span>)}.</span></div>
      )}
      {d.rows.length > 0 && (open ? (
        <ul className="m-0 list-none overflow-hidden rounded-xl border border-line bg-card p-0" data-testid="feed-rows">
          {shown.map(r => <FeedRowView key={r.key} r={r} onUndo={onUndo} busy={busy} />)}
          {!all && d.rows.length > shown.length && (
            <li className="border-t border-line-soft">
              <Button variant="ghost" className="h-11 w-full rounded-none text-sm text-dim" onClick={() => setAll(true)} data-testid="feed-more">Show {d.rows.length - shown.length} more from {label === 'Today' || label === 'Yesterday' ? label.toLowerCase() : label}</Button>
            </li>
          )}
        </ul>
      ) : (
        <button type="button" className="flex min-w-0 items-center gap-2 rounded-xl border border-line bg-card px-3 py-3 text-left max-desk:min-h-11" onClick={() => setOpen(true)} aria-expanded={false} data-testid="feed-day-folded">
          <span className="flex shrink-0">{[...new Set(d.rows.map(r => r.agent))].slice(0, 3).map((a, i) => <span key={a} className={cn('rounded-full ring-2 ring-card', i > 0 && '-ml-1.5')}><BotPicture bot={a} size="xs" /></span>)}</span>
          <span className="min-w-0 flex-1 truncate text-sm text-dim">{dayGist(d.rows)}</span>
          <ChevronRightIcon aria-hidden className="size-4 shrink-0 rotate-90 text-faint" />
        </button>
      ))}
    </section>
  )
}

function Stat({ n, label, hot, testid }: { n: number; label: string; hot?: boolean; testid: string }) {
  return (
    <div className="flex-1 rounded-lg bg-background/60 px-2.5 py-1.5" data-testid={testid}>
      <div className={cn('text-lg leading-tight font-bold', hot && 'text-primary')}>{n}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  )
}

/** "What we learned today": every agent's part in one paragraph, the counts, and what waits on the owner. */
export function LearnedToday({ feed, now, children }: { feed: Feed; now: number; children?: ReactNode }) {
  const today = dayOf(now)
  const lines = digestLines(feed.rows, feed.digests, feed.agents, today)
  const stats = todayStats(feed.rows, feed.waiting, today)
  const faces = [...new Set([...lines.map(l => l.agent), ...feed.waiting.filter(w => !w.lapses).map(w => w.agent)])].slice(0, 4)
  const newest = Math.max(0, ...feed.digests.filter(d => d.day === today).map(d => d.at))
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-xl border border-primary/30 bg-primary/5 p-3.5" aria-label="What we learned today" data-testid="learned-today">
      <div className="flex items-center gap-2.5">
        {faces.length > 0 && <span className="flex shrink-0">{faces.map((a, i) => <span key={a} className={cn('rounded-full ring-2 ring-card', i > 0 && '-ml-2')}><BotPicture bot={a} size="sm" /></span>)}</span>}
        <div className="min-w-0">
          <h2 className="m-0 text-sm font-semibold">What we learned today</h2>
          <div className="text-xs text-muted-foreground">{feed.agents.length} agent{feed.agents.length === 1 ? '' : 's'}{newest ? ` · updated ${timeOf(newest)}` : ''}</div>
        </div>
      </div>
      <p className="m-0 text-base leading-relaxed break-words text-foreground/90" data-testid="learned-today-summary">
        {lines.length === 0 ? 'Nothing saved yet today.' : lines.map((l, i) => (
          <span key={l.agent} className={cn('block', i > 0 && 'mt-1.5')}><strong className="font-semibold text-foreground"><AgentWord agent={l.agent} /></strong>{l.own ? ': ' : ' '}{l.own ? <Bold text={l.text} /> : l.text}</span>
        ))}
      </p>
      <div className="flex gap-2" data-testid="learned-today-stats">
        <Stat n={stats.saved} label="saved" testid="feed-stat-saved" />
        <Stat n={stats.rules} label="rules" testid="feed-stat-rules" />
        <Stat n={stats.need} label="need you" hot={stats.need > 0} testid="feed-stat-need" />
      </div>
      {(stats.need > 0 || stats.sorting > 0) && (
        <div className="flex flex-col gap-2 border-t border-primary/20 pt-3" data-testid="learned-today-waiting">
          {stats.need > 0 && <div className="text-sm text-muted-foreground" data-testid="learned-today-need">{stats.need === 1 ? '1 thing only you can decide:' : `${stats.need} things only you can decide:`}</div>}
          {children}
        </div>
      )}
    </section>
  )
}

/** The agent filter and Learned / Tasks: one row of chips that scrolls sideways on a phone. */
function FeedFilters({ agents, filter, onChange }: { agents: readonly string[]; filter: FeedFilter; onChange: (f: FeedFilter) => void }) {
  return (
    <div className="-mx-0.5 flex items-center gap-1.5 overflow-x-auto px-0.5 pb-0.5 [scrollbar-width:none]" role="group" aria-label="Filter the feed" data-testid="feed-filters">
      <Button type="button" variant="outline" className={CHIP} aria-pressed={filter.agent === null} onClick={() => onChange({ ...filter, agent: null })}>All agents</Button>
      {agents.length > 1 && agents.map(a => (
        <Button key={a} type="button" variant="outline" className={cn(CHIP, 'pl-1.5')} aria-pressed={filter.agent === a} onClick={() => onChange({ ...filter, agent: filter.agent === a ? null : a })} data-testid="feed-agent-chip">
          <BotPicture bot={a} size="xs" /><AgentWord agent={a} />
        </Button>
      ))}
      <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden />
      {(['all', 'learned', 'tasks'] as const).map(k => (
        <Button key={k} type="button" variant="outline" className={CHIP} aria-pressed={filter.kind === k} onClick={() => onChange({ ...filter, kind: k })}>{k === 'all' ? 'Everything' : k === 'learned' ? 'Learned' : 'Tasks'}</Button>
      ))}
    </div>
  )
}

/** Held notes of one agent, as one line that opens to one row each. The line carries no text: only the rows do, and only a session that may read them gets it. */
export function HeldGroup({ agent, rows, defaultOpen = false, children }: { agent: string; rows: readonly ReviewRow[]; defaultOpen?: boolean; children: ReactNode }) {
  const w = heldGroupWords(rows)
  return (
    <Fold testid="feed-held-group" defaultOpen={defaultOpen} label={<><strong className="font-semibold">{w.count}</strong> from <AgentWord agent={agent} />&apos;s{w.tail}</>}>{children}</Fold>
  )
}

type WaitingRow = Feed['waiting'][number]
const keyOf = (w: Pick<WaitingRow, 'agent' | 'id'>): string => `${w.agent}/${w.id}`

/** The feed itself, from what was read. `answers` runs an Accept / Decline and holds what each row says about it. */
export function HomeFeedView({ feed, now, full = {}, answers, onFull, onUndo, busy, defaultOpen = false }: {
  feed: Feed; now: number; full?: Record<string, string>
  answers?: RowAnswers<WaitingRow>
  onFull?: (key: string, content: string) => void
  onUndo?: OnUndo
  /** The row whose Undo is on its way. */
  busy?: string | null
  /** Draw the folds open (the tests and pictures). */
  defaultOpen?: boolean
}) {
  const [filter, setFilter] = useState<FeedFilter>(NO_FEED_FILTER)
  const today = dayOf(now)
  const shownRows = filterFeed(feed.rows, filter)
  const days = feedDays(shownRows, feed.days, filter.kind === 'tasks' ? [] : feed.missed.filter(m => !filter.agent || m.agent === filter.agent))
  const groups = heldGroups(feed.waiting)
  const owners = feed.waiting.filter(w => w.state !== 'quarantined' && needsOwner(w))
  const sorting = feed.waiting.filter(agentsSort)
  const row = (w: WaitingRow) => (
    <ReviewRowView key={keyOf(w)} row={w} now={now} canRead={feed.canReadHeld} answer={answers?.of(keyOf(w))} onSeen={() => answers?.dismiss(keyOf(w))} full={full[wholeKey(keyOf(w), w.revised?.number)]}
      agent={<span className="inline-flex items-center gap-1 font-medium text-dim [&_.botname]:inline-flex [&_.botname]:items-center [&_.botname]:gap-1"><BotName bot={w.agent} picture /></span>}
      {...(answers ? reviewHandlers(w.agent, w, (_id, run, words) => answers.act(keyOf(w), run, words), (_id, content, version) => onFull?.(wholeKey(keyOf(w), version), content)) : {})} />
  )
  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="home-feed">
      <LearnedToday feed={feed} now={now}>
        {groups.map(g => g.rows.length > 1
          ? <HeldGroup key={g.agent} agent={g.agent} rows={g.rows} defaultOpen={defaultOpen}><ul className="m-0 grid list-none grid-cols-1 gap-2 p-0">{g.rows.map(row)}</ul></HeldGroup>
          : <ul key={g.agent} className="m-0 grid list-none grid-cols-1 gap-2 p-0">{g.rows.map(row)}</ul>)}
        {owners.length > 0 && <ul className="m-0 grid list-none grid-cols-1 gap-2 p-0" data-testid="feed-waiting">{owners.map(row)}</ul>}
        {sorting.length > 0 && (
          <Fold testid="feed-sorting" defaultOpen={defaultOpen} label={<><strong className="font-semibold">{sorting.length} more</strong> your agents can sort themselves</>}>
            <ul className="m-0 grid list-none grid-cols-1 gap-2 p-0" data-testid="feed-waiting-sorting">{sorting.map(row)}</ul>
          </Fold>
        )}
      </LearnedToday>
      <FeedFilters agents={feed.agents} filter={filter} onChange={setFilter} />
      {days.length === 0 && (
        <p className="m-0 rounded-xl border border-dashed border-line px-3 py-4 text-center text-sm text-faint" data-testid="feed-empty">
          {filter.agent || filter.kind !== 'all' ? 'Nothing for this filter in the last week.' : 'Nothing yet. What your agents learn and the cards they start and finish show up here.'}
        </p>
      )}
      {days.map((d, i) => <FeedDaySection key={d.day} d={d} today={today} agents={feed.agents} open={i < OPEN_DAYS} filtered={!!filter.agent || filter.kind !== 'all'} onUndo={feed.canReadHeld ? onUndo : undefined} busy={busy} />)}
    </div>
  )
}

/** What the Feed tab says on a device below Owner, which is not asked to read it (the feed carries what agents learned). */
export const FEED_OWNER_ONLY = 'The feed shows what your agents learned, so only an Owner device sees it. Your agents are listed below.'

/** Home's Feed tab, drawn from the read Home makes (HomeView polls it every 20 seconds: it also decides which tab opens). Keeps the Accept / Decline state. `refused`: this device's level does not see it. */
export function HomeFeed({ data, refused = false }: { data: Async<Feed>; refused?: boolean }) {
  const [full, setFull] = useState<Record<string, string>>({})
  const answers = useRowAnswers<WaitingRow>(keyOf, data.reload)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (refused) return <p className="m-0 rounded-xl border border-line px-3 py-4 text-sm text-dim" data-testid="feed-owner-only">{FEED_OWNER_ONLY}</p>
  if (!data.data) {
    if (!data.error) return <Loading what="Reading what your agents learned" />
    return /403|owner|forbidden/i.test(data.error)
      ? <p className="m-0 rounded-xl border border-line px-3 py-4 text-sm text-dim" data-testid="feed-signin">Sign in as the owner to see what your agents learned and finished. Your agents are listed below.</p>
      : <ErrorBox error={`Could not read the feed: ${data.error}`} />
  }
  const feed = { ...data.data, waiting: answers.rows(data.data.waiting) }
  if (feedIsEmpty(feed)) {
    return <p className="m-0 rounded-xl border border-dashed border-line px-3 py-4 text-center text-sm text-faint" data-testid="feed-empty">Nothing yet. What your agents learn, and the cards they start and finish, show up here. Your agents are below.</p>
  }
  const undo = async (r: HomeFeedRow): Promise<void> => {
    setBusy(r.key); setError(null)
    try { await api.flagLearned(r.agent, r.undo!); data.reload() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(null) }
  }
  return <>
    {error && <ErrorBox error={`Not undone: ${error}`} />}
    <HomeFeedView feed={feed} now={Date.now()} full={full} answers={answers} onFull={(k, c) => setFull(f => ({ ...f, [k]: c }))} onUndo={r => void undo(r)} busy={busy} />
  </>
}
