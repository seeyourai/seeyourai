// The board timeline: what changed on the bots' boards, newest first, grouped by day. Each line is
// the time, the bot (when several are shown), what happened in plain words, and the card's title as
// a link that opens that card's page; under it, why, when the one who did it said. A
// status change is drawn stronger than a note or a field edit. Only the status changes are listed, and each
// opens to the card's other lines since its last status change (one card's page lists every line).
// The words are board-timeline.ts's. The list is shared by Board's Timeline and Activity's Tasks
// view. The feed is board/feed.ts.

import { useEffect, useId, useState } from 'react'
import { api, type BoardFeedPage } from '../api.ts'
import { usePoll } from '../hooks.ts'
import type { FeedEvent } from '../../board/view.ts'
import { byLabel, cardHref, detailsOf, groupByDay, joinPages, olderCursor, sentenceOf, statusEvents } from '../board-timeline.ts'
import { Empty, ErrorBox, Loading, ReadError, RemoteNote } from './basics.tsx'
import { isRemoteBot } from '../chat-timeline.ts'
import { BotName } from './bot-badges.tsx'
import { Link } from './bot-parts.tsx'
import { LinkedText } from './LinkedText.tsx'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Item, ItemGroup } from '@/components/ui/item'

/** A line's reason or note: set in under the line it belongs to. */
const QUOTE = 'm-0 mt-1 border-l-2 border-border pl-2.5 text-sm leading-snug text-dim [overflow-wrap:anywhere]'

/** Lines asked for at a time: the most the feed gives in one answer, so a night of work shows without "Load older". */
const PAGE = 200

const stamp = (iso: string) => new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
const clockOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/** One line; `details` are the lines it opens to (a button shows when there are some). */
export function TimelineRow({ e, showBot, statuses, details = [], onUndo, undoing }: { e: FeedEvent; showBot: boolean; statuses?: readonly string[]; details?: readonly FeedEvent[]; onUndo?: (id: string) => void; undoing?: string | null }) {
  const s = sentenceOf(e, statuses)
  const [open, setOpen] = useState(false)
  const listId = useId()
  const by = byLabel(e.by)
  return (
    // `tl-row`, `is-status`, `tl-expand`, `tl-details` and `tl-bot` carry no rules: the media scenes look for them.
    <Item role="listitem" size="xs" data-kind={e.kind} data-tone={s.tone}
      className={cn(
        'tl-row flex-col items-stretch gap-0.5 rounded-none border-x-0 border-t-0 border-b-line-soft px-3 pt-2.5 pb-2.5 last:border-b-0',
        s.strong && 'is-status shadow-[inset_3px_0_0_var(--border)]',
        s.strong && s.tone === 'done' && 'shadow-[inset_3px_0_0_var(--ok)]',
        s.strong && s.tone === 'start' && 'shadow-[inset_3px_0_0_var(--info)]',
      )}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-faint tabular-nums">
        <time className="whitespace-nowrap" dateTime={e.ts} title={stamp(e.ts)}>{clockOf(e.ts)}</time>
        {showBot && <span className="tl-bot min-w-0 max-w-full text-dim [&_.botname]:max-w-full"><BotName bot={e.bot} picture /></span>}
        {by && <Badge variant="outline" className="ml-auto text-dim" title={by.title}>{by.word}</Badge>}
      </div>
      <div className={cn('text-sm leading-snug text-dim [overflow-wrap:anywhere]', s.strong && 'text-lg font-semibold text-foreground', s.strong && s.tone === 'done' && 'text-ok')}>
        {s.lead}<Link className="text-foreground underline decoration-border underline-offset-3 hover:decoration-dim" to={cardHref(e)}>{s.linkText ?? e.title}</Link>{s.tail}
      </div>
      {s.text && <blockquote className={QUOTE}><LinkedText text={s.text} links /></blockquote>}
      {s.why && <blockquote className={cn(QUOTE, "before:text-faint before:content-['Why:_']")}>{s.why}</blockquote>}
      {e.undo && onUndo && <Button type="button" variant="outline" size="sm" className="mt-1 w-fit font-semibold text-primary max-desk:h-11 pointer-coarse:h-11" disabled={undoing === e.undo} onClick={() => onUndo(e.undo!)} data-testid="timeline-undo">Undo</Button>}
      {details.length > 0 && (
        <>
          <Button type="button" variant="ghost" size="sm" className="tl-expand -mx-1 -mb-1.5 mt-0.5 w-fit gap-1.5 px-1 text-sm hover:bg-transparent aria-expanded:bg-transparent" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}>
            <span aria-hidden className={cn('inline-block text-xs transition-transform motion-reduce:transition-none', open && 'rotate-90')}>&#9656;</span>
            {open ? 'Hide details' : `Details (${details.length})`}
          </Button>
          {open && (
            <ItemGroup className="tl-details mt-2 mb-0.5 gap-0 border-l-2 border-border pl-2.5" id={listId} aria-label="Details">
              {details.map((d, i) => <TimelineRow key={`${d.ts}/${d.kind}/${i}`} e={d} showBot={false} statuses={statuses} />)}
            </ItemGroup>
          )}
        </>
      )}
    </Item>
  )
}

/** The words when there is nothing to show. */
export const EMPTY_TEXT = 'Changes to cards will show here: when an agent adds a card, starts it, finishes it or moves it, and what it says about why.'

/**
 * The list for lines already read. `cursor` is what "Load older" asks for (absent: there is no more),
 * `now` the time that "Today" is counted from (a test fixes it).
 */
export function Timeline({ events, now, showBot, statuses, cursor, onMore, busy = false, error = null, everyLine = false, onUndo, undoing }: {
  events: readonly FeedEvent[]
  now: Date
  /** Name the bot on each line: when the lines are from several bots. */
  showBot: boolean
  /** The board's own statuses, when it is one board's (so a lane is named as the board names it). */
  statuses?: readonly string[]
  cursor?: string
  onMore: () => void
  busy?: boolean
  error?: string | null
  /** Every line is listed, none opened from another (one card's page); else the status changes, with Details. */
  everyLine?: boolean
  /** Takes back a line that says it can be (its `undo`). */
  onUndo?: (id: string) => void
  /** The one on its way. */
  undoing?: string | null
}) {
  const shown = everyLine ? [...events] : statusEvents(events)
  const groups = groupByDay(shown, now)
  return (
    <div className="tl min-w-0 desk:max-w-[760px]" data-testid="timeline">
      {events.length === 0 ? (
        <Empty><span data-testid="timeline-empty">{EMPTY_TEXT}</span></Empty>
      ) : groups.length === 0 ? (
        <Empty>No status changes in what is loaded yet.</Empty>
      ) : (
        groups.map(g => (
          <section key={g.key} className="mb-1.5" aria-label={g.label}>
            <h3 className="mt-[18px] mr-0.5 mb-1.5 ml-0.5 text-xs font-semibold text-faint">{g.label}</h3>
            <Card className="gap-0 py-0">
              <ItemGroup className="gap-0">
                {g.events.map((e, i) => <TimelineRow key={`${e.ts}/${e.bot}/${e.id}/${e.kind}/${i}`} e={e} showBot={showBot} statuses={statuses}
                  onUndo={onUndo} undoing={undoing} details={everyLine || e.change === 'setting' ? undefined : detailsOf(events, e)} />)}
              </ItemGroup>
            </Card>
          </section>
        ))
      )}
      {error && <ErrorBox error={error} />}
      {cursor && <Button type="button" variant="outline" className="mt-3.5 w-full border-dashed bg-transparent" disabled={busy} onClick={onMore}>{busy ? 'Loading…' : 'Load older'}</Button>}
    </div>
  )
}

/**
 * The timeline of one bot (`bot`), of one card of it (`id`: every line), or of every bot on this computer: the newest page is read again as
 * the dashboard's other lists are (usePoll), older ones when asked for.
 */
export function TimelineView({ bot, statuses, id, version = 0 }: { bot?: string; statuses?: readonly string[]; id?: string; version?: number }) {
  const newest = usePoll(() => api.boardFeed(bot, { limit: PAGE, id }), 15_000, [bot, id, version])
  const [undoing, setUndoing] = useState<string | null>(null)
  const [notUndone, setNotUndone] = useState<string | null>(null)
  const [older, setOlder] = useState<BoardFeedPage | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { setOlder(null); setError(null) }, [bot, id, version])

  // A bot on another computer: read from there, and a failure is that computer's plain line.
  const remote = !!bot && isRemoteBot(bot)
  if (!newest.data) return newest.error ? <ReadError error={newest.error} remote={remote} /> : <Loading what="Reading the timeline" />
  const cursor = olderCursor(newest.data, older)
  const more = async () => {
    if (!cursor) return
    setBusy(true); setError(null)
    try {
      const page = await api.boardFeed(bot, { limit: PAGE, before: cursor, id })
      setOlder({ events: [...(older?.events ?? []), ...page.events], next: page.next })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  const undo = async (change: string) => {
    setUndoing(change); setNotUndone(null)
    try { await api.undoSlotsAsked(change); setOlder(null); newest.reload() }
    catch (e) { setNotUndone(e instanceof Error ? e.message : String(e)) }
    finally { setUndoing(null) }
  }
  return (
    <>
      {notUndone && <ErrorBox error={notUndone} />}
      {newest.error && (remote ? <RemoteNote>{newest.error} Showing the timeline as it was.</RemoteNote> : <ErrorBox error={`${newest.error}. Showing the last good timeline.`} />)}
      <Timeline events={joinPages(newest.data.events, older?.events ?? [])} now={new Date()} showBot={!bot} statuses={statuses}
        cursor={cursor} onMore={more} busy={busy} error={error} everyLine={!!id} onUndo={t => void undo(t)} undoing={undoing} />
    </>
  )
}
