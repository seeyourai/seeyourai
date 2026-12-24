// "Right now" on an agent's Chat tab: what it is doing, beside the conversation on a computer.
// What it says is right-now.ts; the widths and when it opens by itself are panel-widths.ts; this draws it.
//
//   a computer (1024px and up)   a panel on the right: Working on, then Running now, Just finished and Up next as one line
//                                each, which open in place. The chat comes first: it opens by itself only when the chat
//                                stays comfortable beside it. The owner's own choice (the button in the bar above the chat)
//                                is remembered on this device and wins. A drag handle sets its width, remembered too.
//   no room beside the chat      the same button lays it over the chat's right side; Escape or the button puts it away. That
//                                is for now only: it says nothing about a window with more room, so it is not remembered.
//   a phone, or a canvas open    nothing: the canvas takes the right side.
//
// Read from what the dashboard already has: the bot's board (shared poll, 30 s), and only while the panel
// is open, its board feed (when each card was started, 30 s) and the fleet's sub-agent count (60 s).

import { botLabel } from '../bot-identity.ts'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { ImperativePanelHandle } from 'react-resizable-panels'
import { deviceKV } from '../chat-seen.ts'
import { RIGHT_NOW_WIDTH, clampWidth, foldCrossing, rightNowFits, rightNowMax, rightNowOpens, readWidth, resetWidth, saveWidth, toPercent, toPx } from '../panel-widths.ts'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from './ui/resizable.tsx'
import { ChevronRightIcon, PanelRightCloseIcon } from 'lucide-react'
import { api } from '../api.ts'
import { useSessionScope } from '../hooks.ts'
import type { Board } from '../../lib/core/board-model.ts'
import { useSharedPoll } from '../shared-poll.ts'
import { useBotBoard } from '../useBotBoard.ts'
import { useCanvas } from '../canvas/useCanvas.ts'
import { useNow } from '../canvas/useRefresh.ts'
import { useComputer } from '../use-media.ts'
import { jobHref } from '../job-detail.ts'
import { hasAnything, openJobId, readFoldOpen, readPanelChoice, rightNowOf, runningOf, shortAgo, whenText, writeFoldOpen, writePanelChoice, type FoldSection, type RightNow, type RightNowCard, type RunningItem } from '../right-now.ts'
import { Link } from './bot-parts.tsx'
import { useOptionalSidebar } from './ui/sidebar.tsx'
import { closePage, closePreview, holdFocus, previewCard, setPaneBot, usePage, usePreview } from '../card-preview.ts'
import { CardPreviewPane } from './CardPreview.tsx'
import { HtmlPagePane } from './HtmlPagePane.tsx'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible.tsx'
import { NeedsYouChip } from './board-chips.tsx'
import { Button } from '@/components/ui/button'

const POLL_MS = 30_000
/** The fleet read runs `ps` and walks the session files (cached): slower. */
const FLEET_MS = 60_000

/** Rows with a thin line between them, no boxes. */
const ROWS = 'flex flex-col divide-y divide-line-soft'
const ROW = 'flex flex-col px-2 py-1.5 text-inherit no-underline'
const ROW_LINK = `${ROW} outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring`
const SMALL = 'text-xs leading-4 text-faint'

/** One card: its id and time on a small line, then at most two lines of title. The whole row opens it. */
function Row({ bot, c, now }: { bot: string; c: RightNowCard; now: number }) {
  return (
    <Link to={c.href} className={ROW_LINK} data-testid="right-now-card" title={c.title} onMouseDown={e => holdFocus(e, bot)} onClick={e => previewCard(e, bot, c.id)}>
      <span className={`flex items-center gap-2 ${SMALL}`}>
        <span className="tabular-nums">{c.id}</span>
        {c.waiting && <NeedsYouChip className="h-4 px-1.5 text-xs" />}
        {c.at && <span className="ml-auto whitespace-nowrap" title={whenText(c.at, now)}>{shortAgo(c.at.ms, now)}</span>}
      </span>
      <span className="line-clamp-2 text-sm leading-[1.35] text-fg wrap-anywhere">{c.title}</span>
    </Link>
  )
}

/** A section as one line, its title, a count and an arrow, that opens in place. Closed unless opened; the choice is remembered on this device. */
function FoldSectionLine({ id, title, count, open, children }: { id: FoldSection; title: string; count: number; /** Controlled (tests, pictures). */ open?: boolean; children: ReactNode }) {
  const [own, setOwn] = useState(() => readFoldOpen(id))
  const isOpen = open ?? own
  return (
    <Collapsible open={isOpen} onOpenChange={v => { setOwn(v); writeFoldOpen(id, v) }} asChild>
      <section data-testid={`right-now-${id}`} aria-label={title}>
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost" size="sm" className="group/fold w-full justify-start gap-2 px-2 font-semibold aria-expanded:bg-transparent" data-testid={`right-now-${id}-toggle`}>
            <span>{title}</span>
            <span className="ml-auto font-normal tabular-nums">{count}</span>
            <ChevronRightIcon className="transition-transform group-data-[state=open]/fold:rotate-90" aria-hidden="true" />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>{children}</CollapsibleContent>
      </section>
    </Collapsible>
  )
}

/**
 * "Running now": the live list of its helpers and jobs, each with a short label, which agent or computer, and how long it
 * has run. With nothing running it says so and does not open. `items` null (a chat-only device may not read the list)
 * leaves just the count, which does not open either. A job's row is a link to its page; a helper's row is not.
 */
function RunningNow({ items, count, now, open }: { items: RunningItem[] | null; count: number; now: number; open?: boolean }) {
  if (count === 0 || !items) {
    return (
      <section className="flex h-7.5 items-center px-2 text-xs text-muted-foreground" data-testid="right-now-running" aria-label="Running now">
        {count === 0 ? 'Nothing running' : count === 1 ? '1 helper at work' : `${count} helpers at work`}
      </section>
    )
  }
  return (
    <FoldSectionLine id="running" title="Running now" count={count} open={open}>
      <div role="list" className={ROWS} data-testid="right-now-running-list">
        {items.map(i => {
          const jobId = openJobId(i)
          const body = (
            <>
              <span className="line-clamp-2 text-sm leading-[1.35] text-fg wrap-anywhere">{i.label}</span>
              <span className={SMALL}>{i.who} · running {shortAgo(i.since, now)}</span>
            </>
          )
          // The list item holds the link, so a screen reader hears a link, not a list item.
          return (
            <div key={i.id} role="listitem">
              {jobId
                ? <Link to={jobHref(jobId)} className={ROW_LINK} data-testid="right-now-running-item" data-kind={i.kind} data-job={jobId} aria-label={`Open the job: ${i.label}, ${i.who}`}>{body}</Link>
                : <div className={ROW} data-testid="right-now-running-item" data-kind={i.kind}>{body}</div>}
            </div>
          )
        })}
      </div>
    </FoldSectionLine>
  )
}

/**
 * The panel, drawn from known data (tests and pictures draw it the same way). It fills the column it is in and scrolls
 * inside it. Each section shows only when it has something. `opened`: which one-line sections are open (left out: as this device left them).
 */
export function RightNowPanel({ bot, data, now, onToggle, opened }: { bot: string; data: RightNow; now: number; onToggle: () => void; opened?: readonly FoldSection[] }) {
  const open = (s: FoldSection) => opened?.includes(s)
  const rows = (cards: readonly RightNowCard[]) => <div className={ROWS}>{cards.map(c => <Row key={c.id} bot={bot} c={c} now={now} />)}</div>
  return (
    <aside className="absolute inset-0 @container flex flex-col gap-1 overflow-y-auto overscroll-contain px-2 pt-2 pb-3" aria-label={`What ${botLabel(bot)} is doing`} data-testid="right-now">
      <div className="flex flex-none items-center justify-between pl-2">
        <h2 className="m-0 text-sm font-semibold">Right now</h2>
        <Button type="button" variant="ghost" size="icon-sm" onClick={onToggle} aria-label={`Hide what ${botLabel(bot)} is doing`} title="Hide Right now" data-testid="right-now-toggle">
          <PanelRightCloseIcon />
        </Button>
      </div>
      {/* Wide (the pane dragged out), the sections sit in two columns; narrow, one. */}
      <div className="grid grid-cols-1 items-start gap-x-4 gap-y-2 @min-[600px]:grid-cols-2">
        {data.working.length > 0 && (
          <section data-testid="right-now-working" aria-label="Working on">
            <h3 className="m-0 flex justify-between px-2 pb-0.5 text-xs font-semibold text-muted-foreground"><span>Working on</span><span className="font-normal tabular-nums">{data.working.length}</span></h3>
            {rows(data.working)}
          </section>
        )}
        <div className="flex flex-col gap-0.5 border-t border-line pt-1 first:border-0 @min-[600px]:border-0 @min-[600px]:pt-0">
          <RunningNow items={data.runningItems} count={data.running} now={now} open={open('running')} />
          {data.finished.length > 0 && <FoldSectionLine id="finished" title="Just finished" count={data.finishedCount} open={open('finished')}>{rows(data.finished)}</FoldSectionLine>}
          {data.queued > 0 && (
            <FoldSectionLine id="next" title="Up next" count={data.queued} open={open('next')}>
              {rows(data.next)}
              <Button asChild variant="link" size="sm" className="px-2">
                <Link to={data.boardHref} data-testid="right-now-all">Show all on the Board</Link>
              </Button>
            </FoldSectionLine>
          )}
        </div>
      </div>
      {!hasAnything(data) && (
        <div className="flex flex-col gap-2 px-2 text-sm text-muted-foreground" data-testid="right-now-empty">
          <p className="m-0">Nothing active on the board right now.</p>
          <Button asChild variant="link" size="sm" className="self-start px-0">
            <Link to={data.boardHref}>Open Board</Link>
          </Button>
        </div>
      )}
    </aside>
  )
}

/** The panel with its own reads: mounted only while it is open on a computer, so a phone never asks for them. */
function OpenPanel({ bot, board, onToggle }: { bot: string; board: Board | null; onToggle: () => void }) {
  const now = useNow()
  const feed = useSharedPoll(`board-feed:${bot}`, () => api.boardFeed(bot, { limit: 60 }), POLL_MS)
  // The same count as the 🤖 chip on Settings: sub-agents run in-process and are in no process table.
  const fleet = useSharedPoll('fleet', api.fleet, FLEET_MS)
  const agents = fleet.data?.bots.find(b => b.bot === bot)?.activeAgents ?? 0
  // The live list: the session's helpers (10 s, the same read as the helpers sheet) and the jobs workers run for it.
  // A chat-only device may not read them, so it keeps the fleet's count.
  const chatOnly = useSessionScope() === 'chat'
  const helpers = useSharedPoll(chatOnly ? 'helpers-off' : `helpers:${bot}`, () => (chatOnly ? Promise.resolve(null) : api.helpers(bot)), 10_000)
  const jobs = useSharedPoll(chatOnly ? 'jobs-off' : `jobs-running:${bot}`, () => (chatOnly ? Promise.resolve(null) : api.jobs({ agent: bot, live: '1' })), 15_000)
  const items = runningOf(helpers.data?.helpers ?? null, jobs.data?.jobs ?? null)
  const data = rightNowOf(bot, board, now, { feed: feed.data?.events, agents, items })
  return <RightNowPanel bot={bot} data={data} now={now} onToggle={onToggle} />
}

/** What the page knows of the panel: the bar's button, the agent menu and the panel itself read the same answer (useRightNow). */
export interface RightNowSide {
  /** A computer, with no canvas beside the chat: the panel can be shown. */
  available: boolean
  open: boolean
  /** No room beside the chat: it lies over the chat's right side. */
  over: boolean
  toggle: () => void
  /** The width of the row the chat and the panel share. */
  row: number
}

/** A stand-in for the row's width until it has been measured (the first render, never painted). */
const ROW_GUESS = 1100

/** Is the panel open, and where? `box` goes on the element whose width the chat and the panel share. */
export function useRightNow(bot: string): RightNowSide & { box: (el: HTMLElement | null) => void } {
  const computer = useComputer()
  const { canvas, visible } = useCanvas(bot)
  const available = computer && !(canvas && visible)
  const [el, setEl] = useState<HTMLElement | null>(null)
  const [row, setRow] = useState(ROW_GUESS)
  // Before the first paint, so the panel never shows and then goes.
  useLayoutEffect(() => {
    if (!el) return
    const read = () => { const w = Math.round(el.getBoundingClientRect().width); if (w > 0) setRow(w) }
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [el])
  const [choice, setChoice] = useState(() => readPanelChoice())
  const [laidOver, setLaidOver] = useState(false)
  // A card link, or a page a message carries, shows in the panel: it is there while one is open, whatever was chosen, and then goes back to that.
  const card = usePreview(bot), page = usePage(bot)
  useEffect(() => { setPaneBot(available ? bot : null); return () => setPaneBot(null) }, [available, bot])
  const over = !rightNowFits(row)
  const open = available && (!!card || !!page || (over ? laidOver : rightNowOpens(row, choice)))
  const toggle = () => {
    if (open) { closePage(); closePreview() }
    if (over) { setLaidOver(!open); return }
    const next = open ? 'closed' : 'open'
    setChoice(next)
    writePanelChoice(next)
  }
  return { available, open, over, toggle, row, box: setEl }
}

/**
 * Wraps the Chat tab's conversation. On a computer it is a row: the conversation, and with the panel open a drag handle and
 * the panel. One group either way, so the conversation keeps its elements, its place and a half-written message when the
 * panel opens or closes. The width is remembered per device; a double-click on the handle puts it back, and the arrow keys
 * move it when the handle has focus. Where the panel is not available there is nothing at all (`display: contents`).
 */
export function RightNowSplit({ bot, children, side }: { bot: string; children: ReactNode; side: RightNowSide }) {
  const { available, open, over, toggle, row: total } = side
  const computer = useComputer() || available
  const [width, setWidth] = useState(() => readWidth(deviceKV, RIGHT_NOW_WIDTH))
  const pane = useRef<ImperativePanelHandle | null>(null)
  // A wide pane folds the left list once per drag crossing (the owner unfolds it with the list's own toggle).
  const sidebar = useOptionalSidebar()
  const sidebarRef = useRef(sidebar)
  sidebarRef.current = sidebar
  const dragging = useRef(false)
  const wasOver = useRef(false)
  // A remembered width that no longer fits (the window shrank) is shown clamped, and kept for when it fits again.
  const max = rightNowMax(total)
  const shown = Math.min(width, max)
  const beside = open && !over
  // The handle is w-0, so the row's width is the width the panels share (panel-widths speaks in px).
  useLayoutEffect(() => { if (beside) pane.current?.resize(toPercent(shown, total)) }, [shown, total, beside])
  const laid = open && over
  const toggleRef = useRef(toggle)
  toggleRef.current = toggle
  useEffect(() => {
    if (!laid) return
    // An Escape something else took (a menu, an edit in the message box) is not ours.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) toggleRef.current() }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [laid])
  if (!computer) return <div className="contents">{children}</div>
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <ResizablePanelGroup direction="horizontal" className="min-h-0 min-w-0 flex-1 items-stretch overflow-visible!">
        <ResizablePanel id="thread" order={1} defaultSize={beside ? 100 - toPercent(shown, total) : 100} className="flex min-h-0 min-w-0 flex-col overflow-visible!">
          {/* The margins are inside the panel: on it, they would skew the split. */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col px-2 pb-2">{children}</div>
        </ResizablePanel>
        {beside && (
          <>
            <ResizableHandle
              aria-label="Resize Right now"
              title="Drag to resize; double-click for the default width"
              className="z-20 -mx-px w-0 min-w-0 bg-transparent after:w-2 hover:bg-border data-[resize-handle-state=drag]:bg-ring"
              onDoubleClick={() => {
                const next = resetWidth(deviceKV, RIGHT_NOW_WIDTH)
                setWidth(next)
                pane.current?.resize(toPercent(Math.min(next, max), total))
              }}
              onDragging={d => { dragging.current = d; if (!d) setWidth(w => saveWidth(deviceKV, RIGHT_NOW_WIDTH, w)) }}
            />
            <ResizablePanel
              ref={pane} id="now" order={2}
              defaultSize={toPercent(shown, total)}
              minSize={toPercent(RIGHT_NOW_WIDTH.min, total)}
              maxSize={toPercent(max, total)}
              onResize={size => {
                // Only a drag or the arrow keys change the remembered width; a window that shrinks does not.
                const px = clampWidth({ ...RIGHT_NOW_WIDTH, max }, toPx(size, total))
                if (Math.abs(px - shown) > 1) setWidth(px)
                const win = typeof window === 'undefined' ? 0 : window.innerWidth
                const step = foldCrossing(wasOver.current, px, win)
                wasOver.current = step.over
                const s = sidebarRef.current
                if (step.fold && dragging.current && s && !s.isMobile && s.open) s.setOpen(false)
              }}
              className="min-w-0 overflow-visible!"
            >
              <div className="relative h-full border-l border-line"><PaneBody bot={bot} onToggle={toggle} /></div>
            </ResizablePanel>
          </>
        )}
      </ResizablePanelGroup>
      {laid && (
        <div className="absolute inset-y-0 right-0 z-20 w-(--w) border-l border-line bg-background shadow-lg" style={{ '--w': `${Math.min(width, total - 80)}px` } as CSSProperties} data-testid="right-now-over">
          <PaneBody bot={bot} onToggle={toggle} />
        </div>
      )}
    </div>
  )
}

/** What the panel shows: an open page, else an open card, else the list. */
function PaneBody({ bot, onToggle }: { bot: string; onToggle: () => void }) {
  const board = useBotBoard(bot)
  const card = usePreview(bot), page = usePage(bot)
  if (page) return <HtmlPagePane page={page} />
  if (card && board.data) return <CardPreviewPane bot={bot} id={card} board={board.data} now={Date.now()} />
  return <OpenPanel bot={bot} board={board.data ?? null} onToggle={onToggle} />
}
