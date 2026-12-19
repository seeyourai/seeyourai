// "Working on now" and "Queue": what the bots are doing and what is queued, grouped by bot, on Home:
// every bot (this computer's, then the other computers'). A bot's own page says the same for that one
// bot as "Right now" (RightNow.tsx). Each line is a card and opens that card's page; a bot's name
// opens its page; beside it, Call and Text. Titles are text, never markup. A bot on another computer
// links to THAT computer's dashboard when its address is known (work-links.ts), and is plain text
// when it is not.

import type { BotWork, Peer } from '../api.ts'
import { activityHref } from '../activity-view.ts'
import { useBoardWork } from '../useBotList.ts'
import { botUrl, cardUrl, type PeerAddr } from '../work-links.ts'
import { Link } from './bot-parts.tsx'
import { BotPicture } from './BotPicture.tsx'
import { qualify } from '../bot-identity.ts'
import { useBotLabel } from '../useBotLabel.ts'
import { Disclosure } from './Disclosure.tsx'
import { NeedsYouChip } from './board-chips.tsx'
import { Badge } from './ui/badge.tsx'
import { ReachButtons } from './ReachButtons.tsx'

/** A line: the card's title, a link to its page when it has one. */
function Line({ b, id, title, waiting, commitment, peers }: { b: BotWork; id: string; title: string; waiting?: boolean; commitment?: boolean; peers?: readonly PeerAddr[] }) {
  const to = cardUrl(b, id, peers)
  return <>{to ? <Link className="wq-card inline-block min-h-7 text-inherit hover:underline" to={to}>{title}</Link> : title}{waiting && <> <NeedsYouChip /></>}{commitment && <> <Badge variant="outline" data-testid="work-commitment" title="A commitment: something said to be done by a date, not plain work">commitment</Badge></>}</>
}

export function Head({ b, peers }: { b: Pick<BotWork, 'bot' | 'host'>; peers?: readonly PeerAddr[] }) {
  const to = botUrl(b, peers)
  const label = useBotLabel(qualify(b.bot, b.host), b.bot)
  const name = <><BotPicture bot={b.bot} host={b.host} size="sm" /><b title={label !== b.bot ? b.bot : undefined}>{label}</b></>
  return (
    <div className="wq-head -mt-1.5 flex min-h-11 items-center gap-2">
      {to ? <Link className="wq-bot group inline-flex min-h-11 min-w-0 flex-wrap content-center items-center gap-2 text-sm text-fg [&_b]:font-semibold hover:[&_b]:underline" to={to}>{name}{b.host && <span className="text-xs text-faint">on {b.host}</span>}</Link>
        : <span className="wq-bot inline-flex min-h-11 min-w-0 flex-wrap content-center items-center gap-2 text-sm text-fg [&_b]:font-semibold">{name}{b.host && <span className="text-xs text-faint">on {b.host}</span>}</span>}
      <span className="flex-1" />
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
 */
export function WorkSections({ bots, loaded = true, peers, named = true, quiet = false, timeline = true, fold = false, queueOpen, heading = true }: {
  bots: BotWork[]; loaded?: boolean; peers?: readonly PeerAddr[]; named?: boolean; quiet?: boolean; timeline?: boolean; fold?: boolean; queueOpen?: boolean
  /** Its own "Working on now" heading; off when a Disclosure around it says it (Home's feed). */
  heading?: boolean
}) {
  if (!loaded) return null
  const nowBots = bots.filter(b => b.counts.now > 0)
  const queueBots = bots.filter(b => b.counts.queue > 0)
  const shown = fold ? bots.filter(b => b.counts.now > 0 || b.counts.queue > 0) : nowBots
  if (quiet && !nowBots.length && !queueBots.length) return null
  const more = (shown: number, total: number) => total > shown ? <li className="wq-more py-[3px] text-sm text-faint before:content-none">+{total - shown} more</li> : null
  const queueOf = (b: BotWork) => <ol className="wq-list wq-numbered m-0 mt-1.5 list-none p-0 text-sm leading-[1.35]">{b.queue.map((t, i) => <li key={t.id + t.title} value={t.position ?? i + 1} className="flex gap-2 py-[3px] [overflow-wrap:anywhere] before:min-w-[1.6em] before:flex-none before:text-right before:text-faint before:tabular-nums before:content-[attr(value)'.']"><Line b={b} id={t.id} title={t.title} waiting={t.waiting} commitment={t.commitment} peers={peers} /></li>)}{more(b.queue.length, b.counts.queue)}</ol>
  const keyOf = (b: BotWork) => `${b.host ?? ''}/${b.bot}`
  return (
    <div className="wq" data-testid="work-summary">
      <section data-testid="work-now">
        {heading && <div className="hosthead"><h2 className="m-0 text-base font-semibold text-fg">Working on now</h2><span className="sp" />{timeline && <Link className="inline-flex items-center min-h-11 px-1 text-sm text-dim hover:text-fg" to={activityHref('tasks')}>Timeline ›</Link>}</div>}
        {shown.length === 0 ? <p className="my-0 mx-0.5 text-sm text-faint">Nothing in progress.</p> : (
          <div className="botlist">
            {shown.map(b => (
              <div className="py-[11px] px-3.5 border-t border-line-soft first:border-t-0" key={keyOf(b)} data-testid="work-bot">
                {named && <Head b={b} peers={peers} />}
                {b.counts.now > 0
                  ? <ul className="wq-list m-0 mt-1.5 list-none p-0 text-sm leading-[1.35]">{b.now.map(t => <li key={t.id + t.title} className="py-[3px] [overflow-wrap:anywhere]"><Line b={b} id={t.id} title={t.title} waiting={t.waiting} commitment={t.commitment} peers={peers} /></li>)}{more(b.now.length, b.counts.now)}</ul>
                  : <p className="mt-1.5 mb-0 text-sm text-faint">Nothing in progress.</p>}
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
          {queueBots.length === 0 ? <p className="my-0 mx-0.5 text-sm text-faint">Nothing queued.</p> : (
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
export function FleetWork({ peers, folded = false }: { peers?: readonly Peer[]; /** One closed "Working on now" line with its count, opened on a tap (Home's feed, where the feed comes first). */ folded?: boolean }) {
  // The same read as the bot list down the left (useBotList.ts): asked for once for both.
  const w = useBoardWork()
  const bots = [...(w.data?.bots ?? []), ...(w.data?.remote ?? [])]
  if (!folded) return <WorkSections bots={bots} loaded={!!w.data} peers={peers} fold />
  if (!w.data) return null
  return (
    <Disclosure id="home-feed-working" title="Working on now" count={bots.reduce((n, b) => n + b.counts.now, 0)} testid="feed-working">
      <WorkSections bots={bots} peers={peers} fold heading={false} />
    </Disclosure>
  )
}
