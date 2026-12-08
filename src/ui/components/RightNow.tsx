// "Right now" on a bot's Chat tab: what this bot is doing, beside the conversation on a wide screen.
// What it says is right-now.ts; this draws it.
//
//   a wide screen (1280px and up)   a panel on the right: Working on, Running now, Just finished, Up next.
//                                   It can be folded to a thin rail (remembered on this device).
//   narrower, or a canvas open      nothing. There is no line above the chat: on a desktop the bot's row in the
//                                   bot list says what it is on, and the canvas takes the right side.
//   a bot with no work              nothing at all.
//
// Read from what the dashboard already has: the bot's board (shared poll, 30 s), and only while the panel
// is open, its board feed (when each card was started, 30 s) and the fleet's sub-agent count (60 s).

import { botLabel } from '../bot-identity.ts'
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { CheckIcon, ChevronRightIcon, LoaderCircleIcon, PanelRightCloseIcon, PanelRightOpenIcon } from 'lucide-react'
import { api } from '../api.ts'
import type { Board } from '../../lib/bot/board-model.ts'
import { useSharedPoll } from '../shared-poll.ts'
import { useBotBoard } from '../useBotBoard.ts'
import { useCanvas } from '../canvas/useCanvas.ts'
import { useDesk } from '../canvas/useDesk.ts'
import { useNow } from '../canvas/useRefresh.ts'
import { hasAnything, readCollapsed, rightNowOf, whenText, writeCollapsed, type RightNow, type RightNowCard } from '../right-now.ts'
import { Link } from './bot-parts.tsx'
import { holdFocus, previewCard, setPaneBot, usePreview } from '../card-preview.ts'
import { CardPreviewPane } from './CardPreview.tsx'
import { Badge } from '@/components/ui/badge'
import { NeedsYouChip } from './board-chips.tsx'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item'

/** The width the panel fits beside the bot list and a readable conversation. */
export const WIDE_QUERY = '(min-width: 1280px)'
const POLL_MS = 30_000
/** The fleet read runs `ps` and walks the session files (cached): slower. */
const FLEET_MS = 60_000

function subscribe(fn: () => void): () => void {
  if (typeof matchMedia === 'undefined') return () => {}
  const m = matchMedia(WIDE_QUERY)
  m.addEventListener('change', fn)
  return () => m.removeEventListener('change', fn)
}
/** 1280px and up. Without a window (a server-side render) it is not. */
export const useWide = (): boolean =>
  useSyncExternalStore(subscribe, () => typeof matchMedia !== 'undefined' && matchMedia(WIDE_QUERY).matches, () => false)


function Section({ title, count, testid, children }: { title: string; count?: string; testid: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5" data-testid={testid} aria-label={title}>
      <h3 className="m-0 flex items-baseline justify-between px-1 text-[11.5px] font-semibold uppercase tracking-[.08em] text-faint">
        <span>{title}</span>
        {count && <span className="font-normal normal-case tracking-normal">{count}</span>}
      </h3>
      {children}
    </section>
  )
}

/** One card as a row: its title, a link to its page, and when. */
function Row({ bot, c, now, icon }: { bot: string; c: RightNowCard; now: number; icon?: ReactNode }) {
  const when = whenText(c.at, now)
  return (
    <Item asChild size="xs" role="listitem">
      <Link to={c.href} data-testid="right-now-card" onMouseDown={e => holdFocus(e, bot)} onClick={e => previewCard(e, bot, c.id)}>
        {icon && <ItemMedia>{icon}</ItemMedia>}
        <ItemContent className="min-w-0">
          <ItemTitle className="line-clamp-2 font-normal">{c.title}</ItemTitle>
        </ItemContent>
        {c.waiting && <NeedsYouChip className="shrink-0" />}
        {when && <ItemActions className="text-xs whitespace-nowrap text-muted-foreground">{when.replace(/ ago$/, '')}</ItemActions>}
      </Link>
    </Item>
  )
}

/**
 * The panel, drawn from known data (tests and pictures draw it the same way). Each section shows only
 * when it has something; `collapsed` leaves a rail with the button that opens it again.
 */
export function RightNowPanel({ bot, data, now, collapsed, onToggle, beside = false }: { bot: string; data: RightNow; now: number; collapsed: boolean; onToggle: () => void; beside?: boolean }) {
  if (collapsed) {
    return (
      <aside className="sticky top-3 flex w-11 flex-none flex-col items-center" aria-label={`What ${botLabel(bot)} is doing`} data-testid="right-now" data-collapsed="true">
        <Button type="button" variant="outline" size="icon" onClick={onToggle} aria-expanded={false} aria-label={`Show what ${botLabel(bot)} is doing`} title="Show Right now" data-testid="right-now-toggle">
          <PanelRightOpenIcon />
        </Button>
      </aside>
    )
  }
  const open = (
    <aside className={beside ? 'absolute inset-0 flex flex-col gap-4 overflow-y-auto overscroll-contain pb-3' : 'sticky top-3 flex max-h-[calc(100dvh-24px)] w-75 flex-none flex-col gap-4 overflow-y-auto overscroll-contain pb-3'} aria-label={`What ${botLabel(bot)} is doing`} data-testid="right-now" data-collapsed="false">
      <div className="flex items-center justify-between pl-1">
        <h2 className="m-0 text-sm font-semibold">Right now</h2>
        <Button type="button" variant="ghost" size="icon-sm" onClick={onToggle} aria-expanded={true} aria-label={`Hide what ${botLabel(bot)} is doing`} title="Hide Right now" data-testid="right-now-toggle">
          <PanelRightCloseIcon />
        </Button>
      </div>
      {data.working.length > 0 && (
        <Section title="Working on" testid="right-now-working">
          {data.working.map(c => (
            <Card key={c.id} size="sm" className="gap-1.5 px-3 transition-colors has-[a:hover]:bg-muted">
              <Link to={c.href} className="flex flex-col gap-1.5 text-inherit no-underline" data-testid="right-now-card" onMouseDown={e => holdFocus(e, bot)} onClick={e => previewCard(e, bot, c.id)}>
                <span className="flex items-center gap-2">
                  <Badge variant="brand">Now</Badge>
                  {c.waiting && <NeedsYouChip />}
                  <span className="font-mono text-xs text-faint">{c.id}</span>
                  <ChevronRightIcon className="ml-auto size-4 text-muted-foreground" aria-hidden="true" />
                </span>
                <span className="font-semibold leading-snug">{c.title}</span>
                {c.at && <span className="text-xs text-muted-foreground">{whenText(c.at, now)}</span>}
              </Link>
            </Card>
          ))}
        </Section>
      )}
      {data.running > 0 && (
        <Section title="Running now" count={String(data.running)} testid="right-now-running">
          <ItemGroup className="gap-0">
            <Item size="xs" role="listitem">
              <ItemMedia><LoaderCircleIcon className="size-4 text-ok motion-safe:animate-spin" aria-hidden="true" /></ItemMedia>
              <ItemContent>
                <ItemTitle className="font-normal">{data.running === 1 ? '1 helper at work' : `${data.running} helpers at work`}</ItemTitle>
                <ItemDescription className="text-xs">Sub-agents in its session</ItemDescription>
              </ItemContent>
            </Item>
          </ItemGroup>
        </Section>
      )}
      {data.finished.length > 0 && (
        <Section title="Just finished" count={`${data.finishedCount} today`} testid="right-now-finished">
          <ItemGroup className="gap-0">
            {data.finished.map(c => <Row key={c.id} bot={bot} c={c} now={now} icon={<CheckIcon className="size-4 text-ok" aria-hidden="true" />} />)}
          </ItemGroup>
        </Section>
      )}
      {data.queued > 0 && (
        <Section title="Up next" count={`${data.queued} queued`} testid="right-now-next">
          <ol className="m-0 flex list-none flex-col p-0">
            {data.next.map((c, i) => (
              <li key={c.id}>
                <Item asChild size="xs">
                  <Link to={c.href} data-testid="right-now-card" onMouseDown={e => holdFocus(e, bot)} onClick={e => previewCard(e, bot, c.id)}>
                    <ItemMedia className="w-4 justify-end text-xs text-faint">{i + 1}</ItemMedia>
                    <ItemContent className="min-w-0"><ItemTitle className="line-clamp-2 font-normal">{c.title}</ItemTitle></ItemContent>
                    {c.waiting && <NeedsYouChip className="shrink-0" />}
                  </Link>
                </Item>
              </li>
            ))}
          </ol>
          <Button asChild variant="link" size="sm" className="self-start px-1">
            <Link to={data.boardHref} data-testid="right-now-all">Show all on the Board</Link>
          </Button>
        </Section>
      )}
    </aside>
  )
  // Beside the chat the panel takes the chat's height and scrolls inside it, so a long panel never makes the page taller than the screen.
  return beside ? <div className="relative w-75 flex-none self-stretch">{open}</div> : open
}

/** The panel with its own reads: mounted only while it is open on a wide screen, so a phone never asks for them. */
function OpenPanel({ bot, board, onToggle }: { bot: string; board: Board; onToggle: () => void }) {
  const now = useNow()
  const feed = useSharedPoll(`board-feed:${bot}`, () => api.boardFeed(bot, { limit: 60 }), POLL_MS)
  // The same count as the 🤖 chip on Settings: sub-agents run in-process and are in no process table.
  const fleet = useSharedPoll('fleet', api.fleet, FLEET_MS)
  const agents = fleet.data?.bots.find(b => b.bot === bot)?.activeAgents ?? 0
  const data = rightNowOf(bot, board, now, { feed: feed.data?.events, agents })
  return <RightNowPanel bot={bot} data={data} now={now} collapsed={false} onToggle={onToggle} beside />
}

/**
 * Wraps the Chat tab's conversation. With the panel showing it is a row (the conversation, the panel);
 * otherwise nothing at all (`display: contents`), so the conversation keeps its elements, and a
 * half-written message, whichever way it is drawn.
 */
export function RightNowSplit({ bot, children, full = false }: { bot: string; children: ReactNode; full?: boolean }) {
  const board = useBotBoard(bot)
  const wide = useWide()
  const desk = useDesk()
  const { canvas, visible } = useCanvas(bot)
  const [collapsed, setCollapsed] = useState(() => readCollapsed())
  const toggle = () => setCollapsed(c => { writeCollapsed(!c); return !c })
  const now = Date.now()
  // Only the folded rail is drawn from this: it names cards and counts, never times.
  const basic = rightNowOf(bot, board.data ?? null, now)
  const work = !!board.data && hasAnything(basic)
  // The canvas wins the right side; nothing is drawn in its place.
  const canvasBeside = !!canvas && visible && desk
  const panel = work && wide && !canvasBeside
  // Card links in the chat and in the list open in this pane only while it is open: folded, or with a phone-width screen, they go to the card's page.
  const open = panel && !collapsed
  useEffect(() => { setPaneBot(open ? bot : null); return () => setPaneBot(null) }, [open, bot])
  const previewId = usePreview(bot)
  return (
    <>
      <div className={panel ? `flex items-stretch gap-3.5${full ? ' min-h-0 flex-1' : ''}` : 'contents'}>
        <div className={panel ? `flex min-w-0 flex-1 flex-col${full ? ' min-h-0' : ''}` : 'contents'}>{children}</div>
        {panel && (collapsed
          ? <RightNowPanel bot={bot} data={basic} now={now} collapsed onToggle={toggle} />
          : previewId
            ? <div className="relative w-75 flex-none self-stretch"><CardPreviewPane bot={bot} id={previewId} board={board.data!} now={now} /></div>
            : <OpenPanel bot={bot} board={board.data!} onToggle={toggle} />)}
      </div>
    </>
  )
}
