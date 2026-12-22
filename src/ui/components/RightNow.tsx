// "Right now" on a bot's Chat tab: what this bot is doing, beside the conversation on a wide screen.
// What it says is right-now.ts; this draws it.
//
//   a wide screen (1280px and up)   a panel on the right: Working on, Running now, Just finished, Up next.
//                                   A drag handle sets its width (remembered on this device, like the bot list).
//                                   It can be folded to a thin rail (remembered on this device); the handle does not drag then.
//   narrower, or a canvas open      nothing. There is no line above the chat: on a desktop the bot's row in the
//                                   bot list says what it is on, and the canvas takes the right side.
//   a bot with no work              nothing at all.
//
// Read from what the dashboard already has: the bot's board (shared poll, 30 s), and only while the panel
// is open, its board feed (when each card was started, 30 s) and the fleet's sub-agent count (60 s).

import { botLabel } from '../bot-identity.ts'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { ImperativePanelHandle } from 'react-resizable-panels'
import { deviceKV } from '../chat-seen.ts'
import { RIGHT_NOW_RAIL, RIGHT_NOW_WIDTH, clampWidth, foldCrossing, rightNowMax, readWidth, resetWidth, saveWidth, toPercent, toPx } from '../panel-widths.ts'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from './ui/resizable.tsx'
import { CheckIcon, ChevronRightIcon, LoaderCircleIcon, PanelRightCloseIcon, PanelRightOpenIcon } from 'lucide-react'
import { api } from '../api.ts'
import { useSessionScope } from '../hooks.ts'
import type { Board } from '../../lib/core/board-model.ts'
import { useSharedPoll } from '../shared-poll.ts'
import { useBotBoard } from '../useBotBoard.ts'
import { useCanvas } from '../canvas/useCanvas.ts'
import { useDesk } from '../canvas/useDesk.ts'
import { useNow } from '../canvas/useRefresh.ts'
import { hasAnything, openJobId, readCollapsed, readRunningOpen, rightNowOf, runningOf, shortAgo, whenText, writeCollapsed, writeRunningOpen, type RightNow, type RightNowCard, type RunningItem } from '../right-now.ts'
import { Link } from './bot-parts.tsx'
import { useOptionalSidebar } from './ui/sidebar.tsx'
import { holdFocus, previewCard, setPaneBot, setPaneExpand, usePage, usePreview } from '../card-preview.ts'
import { CardPreviewPane } from './CardPreview.tsx'
import { HtmlPagePane } from './HtmlPagePane.tsx'
import { JobDetail } from './JobDetail.tsx'
import { Badge } from '@/components/ui/badge'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible.tsx'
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
      <h3 className="m-0 flex items-baseline justify-between px-1 text-xs font-semibold text-faint">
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
 * "Running now": a line that says how many things run for the bot, and opens (tap) to the live list right under it:
 * its helpers and jobs, each with a short label, which agent or computer, and how long it has run. Closed by default;
 * the choice is remembered on this device. With nothing running it says so and does not open. `items` null (a
 * chat-only device may not read the list) leaves just the count, not tappable. `open` set = controlled (tests, pictures).
 * A job's row is a button that opens its run (the same sheet Runs opens: live log, answer, say, cancel); a helper's row is not.
 */
export function RunningNow({ bot, items, count, now, open, onOpenChange }: { bot: string; items: RunningItem[] | null; count: number; now: number; open?: boolean; onOpenChange?: (open: boolean) => void }) {
  const [own, setOwn] = useState(() => readRunningOpen())
  const [job, setJob] = useState<string | null>(null)
  const isOpen = open ?? own
  const change = (v: boolean) => { setOwn(v); writeRunningOpen(v); onOpenChange?.(v) }
  if (count === 0) {
    return (
      <Item size="xs" role="listitem" data-testid="right-now-idle">
        <ItemContent><ItemTitle className="font-normal text-muted-foreground">Nothing running</ItemTitle></ItemContent>
      </Item>
    )
  }
  const title = `${count} running`
  if (!items) {
    return (
      <Item size="xs" role="listitem" data-testid="right-now-helpers">
        <ItemMedia><LoaderCircleIcon className="size-4 text-ok motion-safe:animate-spin" aria-hidden="true" /></ItemMedia>
        <ItemContent>
          <ItemTitle className="font-normal">{count === 1 ? '1 helper at work' : `${count} helpers at work`}</ItemTitle>
          <ItemDescription className="text-xs">Sub-agents in its session</ItemDescription>
        </ItemContent>
      </Item>
    )
  }
  return (
    <Collapsible open={isOpen} onOpenChange={change} data-testid="right-now-collapsible">
      <CollapsibleTrigger asChild>
        <Item asChild size="xs" role="listitem">
          <button type="button" className="group/run w-full text-left" data-testid="right-now-helpers" aria-label={`${title}: ${isOpen ? 'hide' : 'show'} the list`}>
            <ItemMedia><LoaderCircleIcon className="size-4 text-ok motion-safe:animate-spin" aria-hidden="true" /></ItemMedia>
            <ItemContent>
              <ItemTitle className="font-normal">{title}</ItemTitle>
              <ItemDescription className="text-xs">{isOpen ? 'Tap to hide' : `Tap to see what ${botLabel(bot)} is running`}</ItemDescription>
            </ItemContent>
            <ChevronRightIcon className="size-4 text-muted-foreground transition-transform group-data-[state=open]/run:rotate-90" aria-hidden="true" />
          </button>
        </Item>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ItemGroup className="gap-0 pl-4" data-testid="right-now-running-list">
          {items.map(i => {
            const jobId = openJobId(i)
            const body = (
              <ItemContent className="min-w-0 gap-0">
                <ItemTitle className="line-clamp-2 font-normal">{i.label}</ItemTitle>
                <ItemDescription className="text-xs">{i.who} · running {shortAgo(i.since, now)}</ItemDescription>
              </ItemContent>
            )
            if (!jobId) return <Item key={i.id} size="xs" role="listitem" data-testid="right-now-running-item" data-kind={i.kind}>{body}</Item>
            return (
              // The list item holds the button, so a screen reader hears a button, not a list item.
              <div key={i.id} role="listitem"><Item asChild size="xs">
                <button type="button" className="w-full cursor-pointer text-left hover:bg-muted" data-testid="right-now-running-item" data-kind={i.kind} data-job={jobId}
                  aria-label={`Open the run: ${i.label}, ${i.who}`} onClick={() => setJob(jobId)}>
                  {body}
                  <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
              </Item></div>
            )
          })}
        </ItemGroup>
      </CollapsibleContent>
      <JobDetail id={job} onClose={() => setJob(null)} />
    </Collapsible>
  )
}

/**
 * The panel, drawn from known data (tests and pictures draw it the same way). Each section shows only
 * when it has something; `collapsed` leaves a rail with the button that opens it again.
 */
export function RightNowPanel({ bot, data, now, collapsed, onToggle, beside = false, runningOpen, onRunningOpenChange }: { bot: string; data: RightNow; now: number; collapsed: boolean; onToggle: () => void; beside?: boolean; runningOpen?: boolean; onRunningOpenChange?: (open: boolean) => void }) {
  if (collapsed) {
    return (
      <aside className="sticky top-3 flex w-11 flex-none flex-col items-center" aria-label={`What ${botLabel(bot)} is doing`} data-testid="right-now" data-collapsed="true">
        <Button type="button" variant="outline" size="icon" onClick={onToggle} aria-expanded={false} aria-label={`Show what ${botLabel(bot)} is doing`} title="Show Right now" data-testid="right-now-toggle">
          <PanelRightOpenIcon />
        </Button>
        {!hasAnything(data) && (
        <div className="flex flex-col gap-2 px-1 text-sm text-muted-foreground" data-testid="right-now-empty">
          <p className="m-0">Nothing active on the board right now.</p>
          <Button asChild variant="link" size="sm" className="self-start px-0">
            <Link to={data.boardHref}>Open Board</Link>
          </Button>
        </div>
      )}
    </aside>
    )
  }
  const open = (
    <aside className={beside ? 'absolute inset-0 @container flex flex-col gap-4 overflow-y-auto overscroll-contain px-3 pb-3' : 'sticky top-3 flex max-h-[calc(var(--vvh,100dvh)-24px)] w-75 flex-none flex-col gap-4 overflow-y-auto overscroll-contain pb-3'} aria-label={`What ${botLabel(bot)} is doing`} data-testid="right-now" data-collapsed="false">
      <div className="flex items-center justify-between pl-1">
        <h2 className="m-0 text-sm font-semibold">Right now</h2>
        <Button type="button" variant="ghost" size="icon-sm" onClick={onToggle} aria-expanded={true} aria-label={`Hide what ${botLabel(bot)} is doing`} title="Hide Right now" data-testid="right-now-toggle">
          <PanelRightCloseIcon />
        </Button>
      </div>
      {/* Wide (the pane dragged out), the sections sit in two columns; narrow, one. */}
      <div className="grid grid-cols-1 items-start gap-4 @min-[600px]:grid-cols-2">
      {data.working.length > 0 && (
        <Section title="Working on" testid="right-now-working">
          {data.working.map(c => (
            <Card key={c.id} size="sm" className="gap-1.5 px-3 transition-colors has-[a:hover]:bg-muted">
              <Link to={c.href} className="flex flex-col gap-1.5 text-inherit no-underline" data-testid="right-now-card" onMouseDown={e => holdFocus(e, bot)} onClick={e => previewCard(e, bot, c.id)}>
                <span className="flex items-center gap-2">
                  <Badge variant="outline">Now</Badge>
                  {c.waiting && <NeedsYouChip />}
                  <span className="tabular-nums text-xs text-faint">{c.id}</span>
                  <ChevronRightIcon className="ml-auto size-4 text-muted-foreground" aria-hidden="true" />
                </span>
                <span className="font-semibold leading-snug">{c.title}</span>
                {c.at && <span className="text-xs text-muted-foreground">{whenText(c.at, now)}</span>}
              </Link>
            </Card>
          ))}
        </Section>
      )}
      <Section title="Running now" count={data.running > 0 ? String(data.running) : undefined} testid="right-now-running">
        <RunningNow bot={bot} items={data.runningItems} count={data.running} now={now} open={runningOpen} onOpenChange={onRunningOpenChange} />
      </Section>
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
      </div>
      {!hasAnything(data) && (
        <div className="flex flex-col gap-2 px-1 text-sm text-muted-foreground" data-testid="right-now-empty">
          <p className="m-0">Nothing active on the board right now.</p>
          <Button asChild variant="link" size="sm" className="self-start px-0">
            <Link to={data.boardHref}>Open Board</Link>
          </Button>
        </div>
      )}
    </aside>
  )
  // Beside the chat the panel fills the column the drag handle sized, and scrolls inside it, so a long panel never makes the page taller than the screen.
  return beside ? <div className="relative h-full min-h-0 w-full min-w-0">{open}</div> : open
}

/** The panel with its own reads: mounted only while it is open on a wide screen, so a phone never asks for them. */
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
  return <RightNowPanel bot={bot} data={data} now={now} collapsed={false} onToggle={onToggle} beside />
}

/** A stand-in for the row's width until it has been measured (a server render, the first paint). */
function groupGuess(): number {
  if (typeof window === 'undefined') return 1100
  return Math.max(640, window.innerWidth - 360)
}

/**
 * Wraps the Chat tab's conversation. With the panel showing it is a row (the conversation, a drag handle,
 * the panel). The width is remembered per device; a double-click on the handle puts it back, and the arrow
 * keys move it when the handle has focus. Folded to the rail it is not draggable. Otherwise nothing at all
 * (`display: contents`), so the conversation keeps its elements, and a half-written message, whichever way
 * it is drawn. `wide` says whether the panel is a column; left out, the screen says (a test gives it).
 */
export function RightNowSplit({ bot, children, full = false, wide, collapsed: controlledCollapsed, onToggle: controlledToggle }: {
  bot: string; children: ReactNode; full?: boolean; wide?: boolean; collapsed?: boolean; onToggle?: () => void
}) {
  const board = useBotBoard(bot)
  const media = useWide()
  const wideOn = wide ?? media
  const desk = useDesk()
  const { canvas, visible } = useCanvas(bot)
  const [ownCollapsed, setOwnCollapsed] = useState(() => readCollapsed())
  const collapsed = controlledCollapsed ?? ownCollapsed
  const toggle = controlledToggle ?? (() => setOwnCollapsed(c => { writeCollapsed(!c); return !c }))
  const now = Date.now()
  // The canvas wins the right side; nothing is drawn in its place.
  const canvasBeside = !!canvas && visible && desk
  const panel = wideOn && !canvasBeside && !collapsed
  // Card links in the chat and in the list open in this pane whenever it can be shown (a folded pane unfolds); with a phone-width screen or a canvas beside, they go to the card's page.
  const available = wideOn && !canvasBeside
  const toggleRef = useRef(toggle)
  toggleRef.current = toggle
  useEffect(() => { setPaneBot(available ? bot : null); return () => setPaneBot(null) }, [available, bot])
  useEffect(() => { setPaneExpand(available && collapsed ? () => toggleRef.current() : null); return () => setPaneExpand(null) }, [available, collapsed])
  const previewId = usePreview(bot)
  const pagePreview = usePage(bot)
  const [width, setWidth] = useState(() => readWidth(deviceKV, RIGHT_NOW_WIDTH))
  const [total, setTotal] = useState(groupGuess)
  // The group's own ref is an imperative handle, not the DOM node, so the row around it is what gets measured.
  const row = useRef<HTMLDivElement | null>(null)
  const pane = useRef<ImperativePanelHandle | null>(null)
  // A wide pane folds the left list once per drag crossing (the owner unfolds it with the list's own toggle).
  const sidebar = useOptionalSidebar()
  const sidebarRef = useRef(sidebar)
  sidebarRef.current = sidebar
  const dragging = useRef(false)
  const wasOver = useRef(false)
  // The handle is w-0, so the row's width is the width the panels share (panel-widths speaks in px).
  useLayoutEffect(() => {
    const el = row.current
    if (!el) return
    const read = () => {
      const w = Math.round(el.getBoundingClientRect().width)
      if (w > 0) setTotal(prev => (prev === w ? prev : w))
    }
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [panel])
  // A remembered width that no longer fits (the window shrank) is shown clamped, and kept for when it fits again.
  const max = rightNowMax(total)
  const shown = collapsed ? RIGHT_NOW_RAIL : Math.min(width, max)
  useEffect(() => { if (panel && total > 0) pane.current?.resize(toPercent(shown, total)) }, [shown, total, panel, collapsed])
  if (!panel) {
    return (
      <div className="contents">
        <div className="contents">{children}</div>
      </div>
    )
  }
  return (
    <div ref={row} className={`flex min-h-0 min-w-0 flex-col${full ? ' flex-1' : ''}`}>
      <ResizablePanelGroup direction="horizontal" className="min-h-0 min-w-0 flex-1 items-stretch overflow-visible!">
        <ResizablePanel id="thread" order={1} defaultSize={100 - toPercent(shown, total)} className={`flex min-w-0 flex-col overflow-visible!${full ? ' min-h-0' : ''}`}>
          {children}
        </ResizablePanel>
        <ResizableHandle
          withHandle
          aria-label="Resize Right now"
          title="Drag to resize; double-click for the default width"
          className="z-20 -mx-px w-0 min-w-0 bg-transparent after:w-2 hover:bg-border data-[resize-handle-state=drag]:bg-ring [&>div]:absolute [&>div]:top-1/2 [&>div]:left-1/2 [&>div]:-translate-x-1/2 [&>div]:-translate-y-1/2"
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
          minSize={toPercent(Math.min(RIGHT_NOW_WIDTH.min, max), total)}
          maxSize={toPercent(max, total)}
          onResize={size => {
            if (total <= 0) return
            const px = clampWidth({ ...RIGHT_NOW_WIDTH, max }, toPx(size, total))
            setWidth(px)
            const win = typeof window === 'undefined' ? 0 : window.innerWidth
            const step = foldCrossing(wasOver.current, px, win)
            wasOver.current = step.over
            const s = sidebarRef.current
            if (step.fold && dragging.current && s && !s.isMobile && s.open) s.setOpen(false)
          }}
          className="min-w-0 overflow-visible!"
        >
          {pagePreview
            ? <div className="relative h-full min-h-0 w-full min-w-0"><HtmlPagePane page={pagePreview} /></div>
            : previewId && board.data
            ? <div className="relative h-full min-h-0 w-full min-w-0"><CardPreviewPane bot={bot} id={previewId} board={board.data} now={now} /></div>
            : <OpenPanel bot={bot} board={board.data ?? null} onToggle={toggle} />}
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  )
}
