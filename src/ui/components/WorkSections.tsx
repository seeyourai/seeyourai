// "Working on now" and "Queue": what the bots are doing and what is queued, grouped by bot. On
// Home it is every bot (this computer's, then the other computers'); on a bot's own page it is that
// one bot's, with no name above it. Each line is a card and opens that card's page; a bot's name
// opens its page; beside it, Call and Text. Titles are text, never markup. A bot on another computer
// links to THAT computer's dashboard when its address is known (work-links.ts), and is plain text
// when it is not.

import { useState } from 'react'
import { api, type BotWork, type Peer } from '../api.ts'
import { activityHref } from '../activity-view.ts'
import { usePoll } from '../hooks.ts'
import { useBoardWork } from '../useBotList.ts'
import { botUrl, cardUrl, type PeerAddr } from '../work-links.ts'
import { Link } from './bot-parts.tsx'
import { BotPicture } from './BotPicture.tsx'
import { Disclosure } from './Disclosure.tsx'
import { ReachButtons } from './ReachButtons.tsx'

/** A line: the card's title, a link to its page when it has one. */
function Line({ b, id, title, peers }: { b: BotWork; id: string; title: string; peers?: readonly PeerAddr[] }) {
  const to = cardUrl(b, id, peers)
  return to ? <Link className="wq-card" to={to}>{title}</Link> : <>{title}</>
}

/** Rows a capped list shows until opened. */
export const CAP_ROWS = 3
/** One browser-wide key (not per bot): the sections left open, as "now,queue". */
export const EXPANDED_KEY = 'sya:work-expanded'
export type WorkSection = 'now' | 'queue'

/** The rows to draw: all of them when open or when they fit the cap, else the first CAP_ROWS. */
export function capRows<T>(rows: readonly T[], expanded: boolean, cap = CAP_ROWS): T[] {
  return expanded || rows.length <= cap ? [...rows] : rows.slice(0, cap)
}

/** Which sections were left open; anything unreadable is closed. */
export function readExpanded(store?: Pick<Storage, 'getItem'> | null): ReadonlySet<WorkSection> {
  try {
    const raw = (store === undefined ? (typeof localStorage === 'undefined' ? null : localStorage) : store)?.getItem(EXPANDED_KEY) ?? ''
    return new Set(raw.split(',').filter((x): x is WorkSection => x === 'now' || x === 'queue'))
  } catch { return new Set() }
}

function writeExpanded(open: ReadonlySet<WorkSection>): void {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(EXPANDED_KEY, [...open].join(',')) } catch { /* not remembered */ }
}

export function Head({ b, peers }: { b: Pick<BotWork, 'bot' | 'host'>; peers?: readonly PeerAddr[] }) {
  const to = botUrl(b, peers)
  const name = <><BotPicture bot={b.bot} host={b.host} size="sm" /><b>{b.bot}</b></>
  return (
    <div className="wq-head">
      {to ? <Link className="wq-bot" to={to}>{name}{b.host && <span className="text-[11.5px] text-faint">on {b.host}</span>}</Link>
        : <span className="wq-bot">{name}{b.host && <span className="text-[11.5px] text-faint">on {b.host}</span>}</span>}
      <span className="sp" />
      <ReachButtons bot={b.bot} host={b.host} peers={peers} />
    </div>
  )
}

/**
 * Both sections for the bots given. `named`: each group is headed by its bot (Home); off, the list is one bot's
 * and has no heading of its own. `quiet`: draw nothing when there is nothing to show (a bot's page), not a line
 * saying so. `timeline`: the way into the Timeline (Home). `fold` (Home): no section of its own for the queue;
 * each bot's block ends with a "Queued" line and its count, closed until opened (and remembered for the session),
 * and a bot with only queued work still has its block; `queueOpen` starts them open (tests).
 * `cap` (a bot's page): each list shows its first three rows, then "Show all N" / "Show fewer"; the choice is kept in
 * this browser (one key), so a long queue never pushes the chat off the screen.
 */
export function WorkSections({ bots, loaded = true, peers, named = true, quiet = false, timeline = true, fold = false, queueOpen, cap = false }: {
  bots: BotWork[]; loaded?: boolean; peers?: readonly PeerAddr[]; named?: boolean; quiet?: boolean; timeline?: boolean; fold?: boolean; queueOpen?: boolean; cap?: boolean
}) {
  if (!loaded) return null
  const nowBots = bots.filter(b => b.counts.now > 0)
  const queueBots = bots.filter(b => b.counts.queue > 0)
  const shown = fold ? bots.filter(b => b.counts.now > 0 || b.counts.queue > 0) : nowBots
  if (quiet && !nowBots.length && !queueBots.length) return null
  const [open, setOpen] = useState<ReadonlySet<WorkSection>>(() => (cap ? readExpanded() : new Set()))
  const toggle = (sec: WorkSection) => setOpen(cur => {
    const next = new Set(cur)
    if (!next.delete(sec)) next.add(sec)
    writeExpanded(next)
    return next
  })
  const more = (shown: number, total: number) => total > shown ? <li className="wq-more">+{total - shown} more</li> : null
  // Capped (a bot's page): the first rows, then one button that opens the rest in place.
  const tail = (sec: WorkSection, listed: number, total: number) => {
    if (!cap || listed <= CAP_ROWS) return more(listed, total)
    const isOpen = open.has(sec)
    return (
      <>
        {isOpen && more(listed, total)}
        <li className="wq-more">
          <button type="button" className="inline-flex items-center min-h-11 px-0 border-0 bg-[transparent] cursor-pointer text-[13px] text-dim hover:text-fg" aria-expanded={isOpen} data-testid={`wq-toggle-${sec}`} onClick={() => toggle(sec)}>
            {isOpen ? 'Show fewer' : `Show all ${total}`}
          </button>
        </li>
      </>
    )
  }
  const queueOf = (b: BotWork) => <ol className="wq-list wq-numbered">{(cap ? capRows(b.queue, open.has('queue')) : b.queue).map((t, i) => <li key={t.id + t.title} value={t.position ?? i + 1}><Line b={b} id={t.id} title={t.title} peers={peers} /></li>)}{tail('queue', b.queue.length, b.counts.queue)}</ol>
  const keyOf = (b: BotWork) => `${b.host ?? ''}/${b.bot}`
  return (
    <div className="wq" data-testid="work-summary">
      <section data-testid="work-now">
        <div className="hosthead"><b>Working on now</b><span className="sp" />{timeline && <Link className="inline-flex items-center min-h-11 px-1 text-[13px] text-dim hover:text-fg" to={activityHref('work')}>Timeline ›</Link>}</div>
        {shown.length === 0 ? <p className="my-0 mx-0.5 text-[13px] text-faint">Nothing in progress.</p> : (
          <div className="botlist">
            {shown.map(b => (
              <div className="py-[11px] px-3.5 border-t border-line-soft first:border-t-0" key={keyOf(b)} data-testid="work-bot">
                {named && <Head b={b} peers={peers} />}
                {b.counts.now > 0
                  ? <ul className="wq-list">{(cap ? capRows(b.now, open.has('now')) : b.now).map(t => <li key={t.id + t.title}><Line b={b} id={t.id} title={t.title} peers={peers} /></li>)}{tail('now', b.now.length, b.counts.now)}</ul>
                  : <p className="mt-1.5 mb-0 text-[13px] text-faint">Nothing in progress.</p>}
                {fold && b.counts.queue > 0 && (
                  <Disclosure id={`home-queued-${b.host ?? 'here'}-${b.bot}`} title="Queued" count={b.counts.queue} row testid="queued-fold" defaultOpen={queueOpen}>{queueOf(b)}</Disclosure>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
      {!fold && (
        <section data-testid="work-queue">
          <div className="hosthead"><b>Queue</b></div>
          {queueBots.length === 0 ? <p className="my-0 mx-0.5 text-[13px] text-faint">Nothing queued.</p> : (
            <div className="botlist">
              {queueBots.map(b => (
                <div className="py-[11px] px-3.5 border-t border-line-soft first:border-t-0" key={keyOf(b)}>
                  {named && <Head b={b} peers={peers} />}
                  {queueOf(b)}
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  )
}

/** The summary for the whole fleet, read as it is (Home). */
export function FleetWork({ peers }: { peers?: readonly Peer[] }) {
  // The same read as the bot list down the left (useBotList.ts): asked for once for both.
  const w = useBoardWork()
  return <WorkSections bots={[...(w.data?.bots ?? []), ...(w.data?.remote ?? [])]} loaded={!!w.data} peers={peers} fold />
}

/** The summary for one bot on this computer, at the top of its page: nothing when it has neither. */
export function BotWorkSummary({ bot, peers }: { bot: string; peers?: readonly Peer[] }) {
  const w = usePoll(api.boardWorkHere, 30_000)
  const mine = (w.data?.bots ?? []).filter(b => b.bot === bot)
  return <WorkSections bots={mine} loaded={!!w.data} peers={peers} named={false} quiet timeline={false} cap />
}
