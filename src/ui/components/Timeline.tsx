// The board timeline: what changed on the bots' boards, newest first, grouped by day. Each line is
// the time, the bot (when several are shown), what happened in plain words, and the card's title as
// a link that opens that card on its bot's Board; under it, why, when the one who did it said. A
// status change is drawn stronger than a note or a field edit, and "Status changes" keeps only those.
// The words are board-timeline.ts's. It is a bot's Board tab ("Timeline", `bot` given) and the Work
// view on Activity (every bot on this computer). The feed is lib/bot/board-feed.ts.

import { useEffect, useState } from 'react'
import { api, type BoardFeedPage } from '../api.ts'
import { usePoll } from '../hooks.ts'
import type { FeedEvent } from '../../lib/bot/board-feed-event.ts'
import { byLabel, cardHref, FILTERS, filterEvents, groupByDay, joinPages, olderCursor, sentenceOf, type TimelineFilter } from '../board-timeline.ts'
import { Empty, ErrorBox, Loading } from './basics.tsx'
import { BotName } from './bot-badges.tsx'
import { Link } from './bot-parts.tsx'

/** Lines asked for at a time. */
const PAGE = 50

const stamp = (iso: string) => new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
const clockOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/** One line. */
export function TimelineRow({ e, showBot, statuses }: { e: FeedEvent; showBot: boolean; statuses?: readonly string[] }) {
  const s = sentenceOf(e, statuses)
  const by = byLabel(e.by)
  return (
    <li className={`tl-row${s.strong ? ' is-status' : ''}`} data-kind={e.kind} data-tone={s.tone}>
      <div className="tl-meta">
        <time dateTime={e.ts} title={stamp(e.ts)}>{clockOf(e.ts)}</time>
        {showBot && <span className="tl-bot"><BotName bot={e.bot} /></span>}
        {by && <span className="tl-by" title={by.title}>{by.word}</span>}
      </div>
      <div className="tl-line">
        {s.lead}<Link className="tl-card" to={cardHref(e)}>{e.title}</Link>{s.tail}
      </div>
      {s.text && <blockquote className="tl-quote">{s.text}</blockquote>}
      {s.why && <blockquote className="tl-quote tl-why">{s.why}</blockquote>}
      {s.noReason && <div className="tl-noreason">no reason given</div>}
    </li>
  )
}

/** The words under the filter when nothing is shown. */
export const EMPTY_TEXT = 'Changes to cards will show here: when a bot adds a card, starts it, finishes it or moves it, and what it says about why.'

/**
 * The list for lines already read. `cursor` is what "Load older" asks for (absent: there is no more),
 * `now` the time that "Today" is counted from (a test fixes it).
 */
export function Timeline({ events, now, showBot, statuses, filter, onFilter, cursor, onMore, busy = false, error = null }: {
  events: readonly FeedEvent[]
  now: Date
  /** Name the bot on each line: when the lines are from several bots. */
  showBot: boolean
  /** The board's own statuses, when it is one board's (so a lane is named as the board names it). */
  statuses?: readonly string[]
  filter: TimelineFilter
  onFilter: (f: TimelineFilter) => void
  cursor?: string
  onMore: () => void
  busy?: boolean
  error?: string | null
}) {
  const shown = filterEvents(events, filter)
  const groups = groupByDay(shown, now)
  return (
    <div className="tl" data-testid="timeline">
      {events.length > 0 && (
        <div className="tl-filter" role="group" aria-label="Show">
          {FILTERS.map(f => (
            <button key={f.id} type="button" className={`tl-seg${filter === f.id ? ' on' : ''}`} aria-pressed={filter === f.id} onClick={() => onFilter(f.id)}>{f.label}</button>
          ))}
        </div>
      )}
      {events.length === 0 ? (
        <Empty><span data-testid="timeline-empty">{EMPTY_TEXT}</span></Empty>
      ) : groups.length === 0 ? (
        <Empty>{filter === 'status' ? 'No status changes in what is loaded yet.' : 'Nothing to show.'}</Empty>
      ) : (
        groups.map(g => (
          <section key={g.key} className="tl-day" aria-label={g.label}>
            <h3 className="tl-day-h">{g.label}</h3>
            <ol className="tl-list">
              {g.events.map((e, i) => <TimelineRow key={`${e.ts}/${e.bot}/${e.id}/${e.kind}/${i}`} e={e} showBot={showBot} statuses={statuses} />)}
            </ol>
          </section>
        ))
      )}
      {error && <ErrorBox error={error} />}
      {cursor && <button type="button" className="tl-more" disabled={busy} onClick={onMore}>{busy ? 'Loading…' : 'Load older'}</button>}
    </div>
  )
}

/**
 * The timeline of one bot (`bot`), or of every bot on this computer: the newest page is read again as
 * the dashboard's other lists are (usePoll), older ones when asked for; the choice of lines is kept
 * while it is open, not remembered.
 */
export function TimelineView({ bot, statuses }: { bot?: string; statuses?: readonly string[] }) {
  const newest = usePoll(() => api.boardFeed(bot, { limit: PAGE }), 15_000, [bot])
  const [older, setOlder] = useState<BoardFeedPage | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<TimelineFilter>('all')
  useEffect(() => { setOlder(null); setError(null) }, [bot])

  if (!newest.data) return newest.error ? <ErrorBox error={newest.error} /> : <Loading what="Reading the timeline" />
  const cursor = olderCursor(newest.data, older)
  const more = async () => {
    if (!cursor) return
    setBusy(true); setError(null)
    try {
      const page = await api.boardFeed(bot, { limit: PAGE, before: cursor })
      setOlder({ events: [...(older?.events ?? []), ...page.events], next: page.next })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {newest.error && <ErrorBox error={`${newest.error}. Showing the last good timeline.`} />}
      <Timeline events={joinPages(newest.data.events, older?.events ?? [])} now={new Date()} showBot={!bot} statuses={statuses}
        filter={filter} onFilter={setFilter} cursor={cursor} onMore={more} busy={busy} error={error} />
      {!bot && <p className="hint">The bots on this computer.</p>}
    </>
  )
}
