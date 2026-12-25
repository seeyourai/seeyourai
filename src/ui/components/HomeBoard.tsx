// Home's Board view: one board for every bot, three lanes (Now, Queue, Done), a card per task with the
// bot it belongs to over its title. The cards are the Board tab's (BoardCard), the lanes drawn as its
// lanes are (side by side on a wide screen, swiping on a phone). What is read is GET /api/board/work,
// the one read Home's lists already share (useBotList.ts), and the order and caps are home-board.ts.
// A card opens its page, on its own computer's dashboard when the bot is on another one (work-links.ts).
// Nothing here changes a board: to move a card, open it.

import { useState } from 'react'
import type { ReactNode } from 'react'
import type { BoardWork, Peer } from '../api.ts'
import type { BoardTask } from '../../lib/core/board-model.ts'
import { botsOnBoard, cardsOf, homeLanes, hostNotes, LANE_TITLE, waitingTotals, type BoardBot, type HomeCard, type Lane } from '../home-board.ts'
import { navigate } from '../hooks.ts'
import { Link } from './bot-parts.tsx'
import { computerHref } from '../computer-page.ts'
import { hostLabel } from '../../lib/core/local-worker.ts'
import { cardUrl } from '../work-links.ts'
import { Button } from '@/components/ui/button'
import { Card as UiCard } from '@/components/ui/card'
import { BoardCard, LaneHead, MoreButton } from './BoardTab.tsx'
import { BotPicture } from './BotPicture.tsx'
import { qualify } from '../bot-identity.ts'
import { useBotLabel, useBotNames } from '../useBotLabel.ts'
import { ErrorBox, Loading, RemoteNote } from './basics.tsx'
import { useBoardWork } from '../useBotList.ts'

/** What a card of the work read is, in the shape BoardCard draws. */
const taskOf = (c: HomeCard): BoardTask => ({
  id: c.id, title: c.title, status: LANE_TITLE[c.lane], assignee: c.waiting ? ['@human'] : [], labels: [], dependencies: [],
  created: '', updated: c.updated ?? '', ...(c.priority !== 'none' ? { priority: c.priority } : {}), description: '', notes: '', comments: [],
})

function Owner({ c }: { c: Pick<HomeCard, 'bot' | 'host'> }) {
  const name = useBotLabel(qualify(c.bot, c.host), c.bot)
  return (
    <div className="mb-1.5 flex items-center gap-1.5 text-xs text-dim" data-testid="card-bot">
      <BotPicture bot={c.bot} host={c.host} size="xs" />
      <b className="min-w-0 truncate font-semibold text-fg" title={name !== c.bot ? c.bot : undefined}>{name}</b>
      {c.host && <span className="truncate text-faint">on <Link to={computerHref(c.host)} className="linkish" data-testid="card-computer" onClick={e => e.stopPropagation()}>{hostLabel(c.host)}</Link></span>}
    </div>
  )
}

function Chip({ on, onClick, children, label }: { on: boolean; onClick: () => void; children: ReactNode; label: string }) {
  return (
    <Button variant={on ? 'default' : 'outline'} size="sm" aria-pressed={on} aria-label={label} onClick={onClick}
      className="h-9 shrink-0 gap-1.5 rounded-full px-3 text-sm max-desk:h-11 pointer-coarse:h-11">
      {children}
    </Button>
  )
}

/** The chips that narrow the board to one bot ("All" clears it). Not drawn for one bot: there is nothing to narrow. */
function BotChips({ bots, only, onPick }: { bots: BoardBot[]; only: string | null; onPick: (k: string | null) => void }) {
  const nameOf = useBotNames()
  if (bots.length < 2) return null
  const label = (b: BoardBot) => nameOf(qualify(b.bot, b.host), b.bot)
  return (
    <div className="-mx-1 mb-3 flex gap-2 overflow-x-auto px-1 pb-1 [-webkit-overflow-scrolling:touch]" role="group" aria-label="Show the cards of" data-testid="board-bots">
      <Chip on={only === null} onClick={() => onPick(null)} label="All agents">All</Chip>
      {bots.map(b => (
        <Chip key={b.key} on={only === b.key} onClick={() => onPick(only === b.key ? null : b.key)} label={`${label(b)}${b.host ? ` on ${hostLabel(b.host)}` : ''}, ${b.count} card${b.count === 1 ? '' : 's'}${b.waiting ? `, ${b.waiting} waiting on you` : ''}`}>
          <BotPicture bot={b.bot} host={b.host} size="xs" />{label(b)}
          <span className="tabular-nums text-xs opacity-70">{b.count}</span>
        </Chip>
      ))}
    </div>
  )
}

/** The board for work already read. `now`: the time the cards' ages are told from (a test fixes it). */
export function HomeBoardView({ work, peers, now = Date.now(), only: initialOnly = null }: { work: BoardWork; peers?: readonly Peer[]; now?: number; only?: string | null }) {
  const all = [...work.bots, ...(work.remote ?? [])]
  const [only, setOnly] = useState<string | null>(initialOnly)
  const [open, setOpen] = useState<ReadonlySet<Lane>>(new Set())
  const cards = cardsOf(all)
  const bots = botsOnBoard(cards)
  // A filter on a bot that has gone is no filter.
  const picked = only && bots.some(b => b.key === only) ? only : null
  const lanes = homeLanes(all, { only: picked, open })
  const waiting = waitingTotals(all, picked)
  const notes = hostNotes(work.hosts)
  const go = (c: HomeCard) => {
    const to = cardUrl(c, c.id, peers)
    if (!to) return
    if (to.startsWith('/')) navigate(to)
    else window.location.assign(to)
  }
  return (
    <section data-testid="home-board" className="mb-3">
      {waiting.total > 0 && <p className="mb-2 mt-0 text-sm text-dim" data-testid="home-board-waiting"><b className="text-fg">{waiting.total}</b> waiting on you{waiting.listed < waiting.total ? `, ${waiting.listed} of them listed here` : ''}, first in their lanes.</p>}
      <BotChips bots={bots} only={picked} onPick={setOnly} />
      {!cards.length && (
        <UiCard className="mb-3 border border-dashed border-border px-3.5 py-3 leading-[1.45] ring-0" data-testid="home-board-empty">
          <b>Nothing on any board yet.</b>
          <span className="muted"> As your agents work, what they are doing, what is queued and what they finished is shown here.</span>
        </UiCard>
      )}
      <div className="mb-2 flex snap-x snap-mandatory items-start gap-3 overflow-x-auto pb-2 [-webkit-overflow-scrolling:touch] max-desk:overscroll-x-contain" data-testid="home-board-lanes">
        {lanes.map(l => (
          <section key={l.lane} className="min-w-0 flex-[0_0_min(84vw,320px)] snap-start desk:min-w-60 desk:flex-1 desk:snap-align-none" data-lane={l.lane}>
            <UiCard className="gap-0 py-0">
              <LaneHead title={LANE_TITLE[l.lane]} count={l.total} addLabel="" />
              <div className="flex max-h-[min(68dvh,640px)] min-h-[90px] flex-col gap-2 overflow-y-auto p-2.5" data-testid="lane-cards">
                {l.shown.map(c => (
                  <BoardCard key={c.key} task={taskOf(c)} bot={c.bot} now={now} follow={null} draggable={false} stand={c.waiting}
                    owner={<Owner c={c} />} onOpen={() => go(c)} />
                ))}
                {l.hidden > 0 && <MoreButton onClick={() => setOpen(new Set([...open, l.lane]))}>Show {l.hidden} more</MoreButton>}
                {open.has(l.lane) && l.total > l.shown.length && <p className="m-0 text-center text-xs text-faint">{l.total - l.shown.length} more on the agents' own boards.</p>}
                {!l.shown.length && <div className="py-[18px] text-center text-sm text-faint">Nothing here</div>}
              </div>
            </UiCard>
          </section>
        ))}
      </div>
      {notes.map(n => <RemoteNote key={n}>{n}</RemoteNote>)}
    </section>
  )
}

/** Home's Board view: the shared read of the work, as the board. */
export function FleetBoard({ peers }: { peers?: readonly Peer[] }) {
  const w = useBoardWork()
  if (!w.data) return w.error ? <ErrorBox error={w.error} /> : <Loading what="Loading the board" />
  return <HomeBoardView work={w.data} peers={peers} />
}
