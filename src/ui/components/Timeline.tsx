// The board timeline: what changed on the bots' boards, newest first, grouped by day. Each line is
// the time, the bot (when several are shown), what happened in plain words, and the card's title as
// a link that opens that card's page; under it, why, when the one who did it said. A
// status change is drawn stronger than a note or a field edit. Only the status changes are listed, and each
// opens to the card's other lines since its last status change (one card's page lists every line).
// The words are board-timeline.ts's. It is a bot's Board tab ("Timeline", `bot` given) and the Work
// view on Activity (every bot on this computer). The feed is lib/bot/board-feed.ts.

import { useEffect, useId, useState } from 'react'
import { api, type BoardFeedPage } from '../api.ts'
import { usePoll } from '../hooks.ts'
import type { FeedEvent } from '../../lib/bot/board-feed-event.ts'
import { byLabel, cardHref, detailsOf, groupByDay, joinPages, olderCursor, sentenceOf, statusEvents } from '../board-timeline.ts'
import { Empty, ErrorBox, Loading, ReadError, RemoteNote } from './basics.tsx'
import { isRemoteBot } from '../chat-timeline.ts'
import { BotName } from './bot-badges.tsx'
import { Link } from './bot-parts.tsx'
import { LinkedText } from './LinkedText.tsx'

/** Lines asked for at a time: the most the feed gives in one answer, so a night of work shows without "Load older". */
const PAGE = 200

const stamp = (iso: string) => new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
const clockOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/** One line; `details` are the lines it opens to (a button shows when there are some). */
export function TimelineRow({ e, showBot, statuses, details = [] }: { e: FeedEvent; showBot: boolean; statuses?: readonly string[]; details?: readonly FeedEvent[] }) {
  const s = sentenceOf(e, statuses)
  const [open, setOpen] = useState(false)
  const listId = useId()
  const by = byLabel(e.by)
  return (
    <li className={`tl-row${s.strong ? ' is-status' : ''}`} data-kind={e.kind} data-tone={s.tone}>
      <div className="tl-meta">
        <time dateTime={e.ts} title={stamp(e.ts)}>{clockOf(e.ts)}</time>
        {showBot && <span className="tl-bot"><BotName bot={e.bot} picture /></span>}
        {by && <span className="tl-by" title={by.title}>{by.word}</span>}
      </div>
      <div className="tl-line">
        {s.lead}<Link className="tl-card" to={cardHref(e)}>{e.title}</Link>{s.tail}
      </div>
      {s.text && <blockquote className="tl-quote"><LinkedText text={s.text} links /></blockquote>}
      {s.why && <blockquote className="tl-quote tl-why">{s.why}</blockquote>}
      {details.length > 0 && (
        <>
          <button type="button" className="tl-expand" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}>
            {open ? 'Hide details' : `Details (${details.length})`}
          </button>
          {open && (
            <ol className="tl-details" id={listId} aria-label="Details">
              {details.map((d, i) => <TimelineRow key={`${d.ts}/${d.kind}/${i}`} e={d} showBot={false} statuses={statuses} />)}
            </ol>
          )}
        </>
      )}
    </li>
  )
}

/** The words when there is nothing to show. */
export const EMPTY_TEXT = 'Changes to cards will show here: when a bot adds a card, starts it, finishes it or moves it, and what it says about why.'

/**
 * The list for lines already read. `cursor` is what "Load older" asks for (absent: there is no more),
 * `now` the time that "Today" is counted from (a test fixes it).
 */
export function Timeline({ events, now, showBot, statuses, cursor, onMore, busy = false, error = null, everyLine = false }: {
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
}) {
  const shown = everyLine ? [...events] : statusEvents(events)
  const groups = groupByDay(shown, now)
  return (
    <div className="tl" data-testid="timeline">
      {events.length === 0 ? (
        <Empty><span data-testid="timeline-empty">{EMPTY_TEXT}</span></Empty>
      ) : groups.length === 0 ? (
        <Empty>No status changes in what is loaded yet.</Empty>
      ) : (
        groups.map(g => (
          <section key={g.key} className="tl-day" aria-label={g.label}>
            <h3 className="tl-day-h">{g.label}</h3>
            <ol className="tl-list">
              {g.events.map((e, i) => <TimelineRow key={`${e.ts}/${e.bot}/${e.id}/${e.kind}/${i}`} e={e} showBot={showBot} statuses={statuses}
                details={everyLine ? undefined : detailsOf(events, e)} />)}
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
 * The timeline of one bot (`bot`), of one card of it (`id`: every line), or of every bot on this computer: the newest page is read again as
 * the dashboard's other lists are (usePoll), older ones when asked for.
 */
export function TimelineView({ bot, statuses, id, version = 0 }: { bot?: string; statuses?: readonly string[]; id?: string; version?: number }) {
  const newest = usePoll(() => api.boardFeed(bot, { limit: PAGE, id }), 15_000, [bot, id, version])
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
  return (
    <>
      {newest.error && (remote ? <RemoteNote>{newest.error} Showing the timeline as it was.</RemoteNote> : <ErrorBox error={`${newest.error}. Showing the last good timeline.`} />)}
      <Timeline events={joinPages(newest.data.events, older?.events ?? [])} now={new Date()} showBot={!bot} statuses={statuses}
        cursor={cursor} onMore={more} busy={busy} error={error} everyLine={!!id} />
      {!bot && <p className="hint">The bots on this computer.</p>}
    </>
  )
}
