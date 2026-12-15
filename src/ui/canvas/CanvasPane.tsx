// The agent canvas: what the bot has put up with its `canvas` tool (lib/channels/canvas.ts), drawn with the
// dashboard's kit (shadcn/ui). Nothing is drawn while the canvas is empty or has been closed, so a page with
// no canvas is exactly the page without this.
//
//   a desktop    a Card beside the conversation (CanvasSplit), as wide as the conversation
//   a phone      a bottom sheet (the shadcn Drawer, vaul) over the conversation with three resting places: peek (a
//                slim strip just above the message box), half (where a new canvas opens) and full. Drag its header,
//                tap the grab bar, or use the chevron. The page behind stays usable (a non-modal sheet), a little
//                dimmed at half and full (a scrim that lets every tap through). A call has its own panel (below).
//
// Canvas content:
//   browser  a live browser view with optional standing controls above the frame.
//   view   a page of this dashboard, in a frame (embed mode, ui/embed.ts). Its address is checked
//          again here (canvas-view.ts), whatever the file says.
//   a2ui   A2UI messages, drawn by the renderer in its own lazily loaded bundle (/canvas.js,
//          a2ui-entry.tsx). Checked again here too (canvas-a2ui.ts); a throw from the renderer
//          shows "could not draw this", never a broken page.
// Button taps are POSTed to the canvas action route; the bot hears them as messages.

import { useBotLabel } from '../useBotLabel.ts'
import { botLabel } from '../bot-identity.ts'
import type { ImperativePanelHandle } from 'react-resizable-panels'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDownIcon, ChevronUpIcon, LayoutPanelLeftIcon, Loader2Icon, Maximize2Icon, Minimize2Icon, RefreshCwIcon, XIcon } from 'lucide-react'
import { api } from '../api.ts'
import { visibleViewportBox } from '../visible-viewport.ts'
import { checkViewPath, embedSrc } from '../../lib/channels/canvas-view.ts'
import { validateA2ui } from '../../lib/channels/canvas-a2ui.ts'
import { BROWSER_CONTROL_EVENT, BROWSER_CONTROL_SURFACE, type CanvasState } from '../../lib/channels/canvas.ts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '@/components/ui/drawer'
import { cn } from 'cn'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import type { A2uiAction, A2uiHost } from './a2ui-entry.tsx'
import { ageLabel, staleMark } from './fresh.ts'
import { buttonLabel, chipLabel, reopenOffer } from './phone.ts'
import { dockFrom, handleLabel, PEEK_PX, pointOf, snapOf, snapPoints, stepDown, tapChevron, tapExpand, tapHandle, topClearFor, type Snap } from './sheet.ts'
import { addPending, canTap, nextExpiry, pendingLine, settle, startPending, viewOf, type Pending } from './pending.ts'
import { useCanvas } from './useCanvas.ts'
import { useDesk } from './useDesk.ts'
import { useNow, useRefresh } from './useRefresh.ts'
import { BrowserBody } from './BrowserView.tsx'

/** The pane beside the conversation starts at 46% of the pair (the conversation 54%); this device remembers a drag under this key. */
/** The chat's share of the width beside the canvas: about 720px on a wide window (the canvas gets the rest), 54% on a narrow one. */
function chatDefault(): number {
  const w = typeof window === 'undefined' ? 0 : window.innerWidth - 300 // the sidebar and the page's padding
  return w > 0 ? Math.round(Math.min(54, Math.max(30, (720 / w) * 100))) : 54
}
const CHAT_DEFAULT = chatDefault()
const SPLIT_KEY = 'sya:panel-canvas'

type Entry = typeof import('./a2ui-entry.tsx')

/** Where the daemon serves the renderer bundle (commands/static-routes.ts). Through a variable, so the page's own build leaves it alone. */
const RENDERER_URL = '/canvas.js'
let renderer: Promise<Entry> | null = null
function loadRenderer(): Promise<Entry> {
  const url: string = RENDERER_URL
  renderer ??= (import(/* @vite-ignore */ url) as Promise<Entry>).catch(e => { renderer = null; throw e })
  return renderer
}

/** The canvas is its own layer, not the chat's colour: the muted surface lifted a little toward the text colour (theme tokens only). */
const LAYER = 'bg-[color:color-mix(in_oklch,var(--muted),var(--foreground)_6%)]'

const COULD_NOT = 'Could not draw this.'
const Problem = () => <p className="p-4 text-muted-foreground" role="status">{COULD_NOT}</p>

function A2uiBody({ bot, thread, state }: { bot: string; thread: string; state: CanvasState }) {
  const el = useRef<HTMLDivElement | null>(null)
  const host = useRef<A2uiHost | null>(null)
  const [ready, setReady] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, setPending] = useState<Pending[]>([])
  const [, tick] = useState(0)
  const now = useRef({ epoch: state.epoch, rev: state.rev, bot, thread, messages: state.messages, pending: [] as Pending[] })
  now.current = { epoch: state.epoch, rev: state.rev, bot, thread, messages: state.messages, pending }
  const seen = useRef(state.messages)

  useEffect(() => {
    let gone = false
    loadRenderer().then(m => {
      if (gone || !el.current) return
      host.current = m.mountA2ui(el.current, (a: A2uiAction) => {
        const n = now.current
        // A tap on a Button already sent, or one its group has turned off, sends nothing (those Buttons are off too).
        // Any other Button may be tapped while earlier taps wait: each goes to the bot as its own message, at once.
        if (!canTap(n.pending, n.epoch, a.sourceComponentId, Date.now())) return
        const p = startPending(Date.now(), n.epoch, a.surfaceId, a.sourceComponentId, buttonLabel(n.messages, { name: a.name, componentId: a.sourceComponentId }), n.messages)
        now.current.pending = addPending(n.pending, p)
        setPending(now.current.pending)
        api.canvasTap(n.bot, { name: a.name, surfaceId: a.surfaceId, sourceComponentId: a.sourceComponentId, ...(a.context ? { context: a.context } : {}), epoch: n.epoch, thread: n.thread })
          .catch(() => { /* a stale tap (the canvas moved on) or a dropped one: nothing to do */ })
      })
      setReady(true)
    }).catch(e => { console.warn('canvas: the renderer did not load —', e instanceof Error ? e.message : e); if (!gone) setProblem(COULD_NOT) })
    return () => { gone = true; host.current?.dispose(); host.current = null }
  }, [])

  useEffect(() => {
    if (!ready || !host.current) return
    const checked = validateA2ui(state.messages)
    if (!checked.ok) { console.warn('canvas: not drawn —', checked.error); setProblem(COULD_NOT); return }
    try {
      host.current.update(checked.messages, state.epoch)
      setProblem(null)
    } catch (e) {
      console.warn('canvas: not drawn —', e instanceof Error ? e.message : e)
      setProblem(COULD_NOT)
    }
  }, [ready, state.rev, state.epoch])

  // A change from the bot ends the waits it touched (a new surface: all of them; an update: the groups it changed).
  useEffect(() => {
    const before = seen.current
    seen.current = state.messages
    setPending(list => { const kept = settle(list, before, state.messages, state.epoch); return kept.length === list.length ? list : kept })
  }, [state.rev, state.epoch])
  // A wait ends on its own clock too (so "No answer yet" shows without any other change).
  useEffect(() => {
    const at = nextExpiry(pending, state.epoch, Date.now())
    if (at === null) return
    const t = setTimeout(() => tick(n => n + 1), Math.max(0, at - Date.now()) + 50)
    return () => clearTimeout(t)
  }, [pending, state.epoch])
  const view = viewOf(pending, state.epoch, Date.now())
  const line = pendingLine(view, bot)
  const sentKey = view.sent.join(',') + '|' + view.locked.join(',')
  useEffect(() => {
    if (!ready) return
    host.current?.setPending(view.sent, view.locked)
  }, [ready, sentKey])

  return (
    // The surface sits on the page's own background (lighter than the pane's frame), so its tiles and text stand off it.
    <div className="flex flex-1 flex-col bg-background">
      {problem && <Problem />}
      <div ref={el} className="canvas-a2ui shrink-0 p-4" hidden={!!problem} />
      {/* Sticky: it stays at the foot of the pane whatever the content's length, where the thumb just was. */}
      <div className={cn('canvas-status sticky bottom-0 mt-auto flex items-center gap-2 border-t border-border px-3.5 text-sm', LAYER, line ? 'min-h-11 py-2' : 'h-0 overflow-hidden border-t-0')} role="status" aria-live="polite">
        {line && view.waiting.length > 0 && <Loader2Icon className="size-4 shrink-0 animate-spin text-brand" aria-hidden="true" />}
        {line && <span className={view.waiting.length ? 'text-foreground' : 'text-muted-foreground'}>{line}</span>}
      </div>
    </div>
  )
}

function ViewBody({ state }: { state: CanvasState }) {
  const v = checkViewPath(state.path)
  if (!v.ok) return <Problem />
  return (
    <iframe
      key={`${state.epoch}:${v.path}`}
      className="canvas-frame block size-full min-h-60 border-0 bg-background"
      src={embedSrc(v.path)}
      title={state.title ?? 'Canvas'}
      sandbox="allow-same-origin allow-scripts allow-forms"
      referrerPolicy="no-referrer"
    />
  )
}

function Body({ bot, thread, canvas }: { bot: string; thread: string; canvas: CanvasState }) {
  if (canvas.kind === 'browser') return (
    <>
      {!!canvas.controls?.length && (
        <div role="group" aria-label="Agent controls" data-vaul-no-drag className="flex min-w-0 shrink-0 gap-2 overflow-x-auto border-b border-border bg-background px-2 py-1.5">
          {canvas.controls.map(control => (
            <Button
              key={control.id}
              type="button"
              variant={control.variant === 'primary' ? 'default' : control.variant ?? 'outline'}
              className="min-h-11 shrink-0"
              onClick={() => {
                api.canvasTap(bot, {
                  name: BROWSER_CONTROL_EVENT,
                  surfaceId: BROWSER_CONTROL_SURFACE,
                  sourceComponentId: control.id,
                  epoch: canvas.epoch,
                  thread,
                }).catch(() => { /* the agent may have replaced the bar */ })
              }}
            >
              {control.label}
            </Button>
          ))}
        </div>
      )}
      <BrowserBody bot={bot} thread={thread} />
    </>
  )
  return canvas.kind === 'view' ? <ViewBody state={canvas} /> : <A2uiBody bot={bot} thread={thread} state={canvas} />
}

/** "<bot> · 7 min ago": the age is read from the clock, so it ticks while the page is open. */
function Meta({ bot, canvas }: { bot: string; canvas: CanvasState }) {
  const now = useNow()
  const name = useBotLabel(bot)
  return <>{name} · {ageLabel(canvas.ts, now) ?? 'a while ago'}</>
}

/** The pane's live freshness: the clock, the stale mark, a note while it waits, and Refresh. */
function useFresh(bot: string, thread: string, canvas: CanvasState) {
  const now = useNow()
  const refresh = useRefresh(bot, thread, canvas, now)
  const { phase, failed } = refresh
  const mark = staleMark(canvas.ts, now)
  const note = phase === 'updating' ? 'Updating…' : phase === 'no-update' ? 'No update yet' : failed ? 'Could not ask the agent' : null
  return { refresh, mark, note }
}
type Fresh = ReturnType<typeof useFresh>

function RefreshButton({ refresh, className }: { refresh: Fresh['refresh']; className?: string }) {
  return (
    <Button type="button" variant="outline" size="sm" className={className} onClick={refresh.ask} disabled={refresh.phase === 'updating'} aria-label="Refresh the canvas (asks the agent to redraw it)">
      <RefreshCwIcon className={refresh.phase === 'updating' ? 'animate-spin' : ''} /><span className="call-canvas-word">Refresh</span>
    </Button>
  )
}

/** The stale mark and the wait note; nothing is drawn when there is neither. */
function FreshNote({ fresh: { mark, note }, children }: { fresh: Fresh; children?: ReactNode }) {
  if (!mark && !note && !children) return null
  return (
    <div className="canvas-fresh flex min-h-11 items-center gap-2 border-b border-border px-3.5 py-1.5 text-xs">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        {mark && <Badge variant="warn" className="h-auto whitespace-normal py-0.5">{mark}</Badge>}
        {note && <span className="text-muted-foreground" role="status" aria-live="polite">{note}</span>}
      </div>
      {children}
    </div>
  )
}

/** Under a desktop card's header: whether this is current, and Refresh, which asks the bot to redraw it. */
function FreshBar({ bot, thread, canvas }: { bot: string; thread: string; canvas: CanvasState }) {
  const fresh = useFresh(bot, thread, canvas)
  return <FreshNote fresh={fresh}><RefreshButton refresh={fresh.refresh} /></FreshNote>
}

/** The pane on a desktop: a Card, its content scrolling under a title row. */
export function CanvasCard({ bot, thread, className }: { bot: string | null; thread: string; className?: string }) {
  const { canvas, visible, close } = useCanvas(bot)
  if (!bot || !canvas || !visible) return null
  return (
    <Card size="sm" className={cn('canvas-pane min-h-0 gap-0 py-0', LAYER, className)} aria-label={`${botLabel(bot ?? '')}'s canvas`}>
      <div className="h-0.5 shrink-0 bg-brand" aria-hidden="true" />
      <CardHeader className="border-b pt-3">
        <CardTitle className="flex items-center gap-2"><Badge variant="outline" className="shrink-0">Canvas</Badge><span className="min-w-0 truncate">{canvas.title ?? 'Canvas'}</span></CardTitle>
        <CardDescription><Meta bot={bot} canvas={canvas} /></CardDescription>
        <CardAction>
          <Button type="button" variant="ghost" size="icon-sm" onClick={close} aria-label="Close the canvas" title="Close (it comes back when the agent shows something new)"><XIcon /></Button>
        </CardAction>
      </CardHeader>
      <FreshBar bot={bot} thread={thread} canvas={canvas} />
      <CardContent className="flex min-h-0 flex-1 flex-col overflow-auto overscroll-contain px-0">
        <Body bot={bot} thread={thread} canvas={canvas} />
      </CardContent>
    </Card>
  )
}

/** The chip a put-away canvas leaves: tap it to bring the sheet back. */
function Chip({ canvas, onOpen, className }: { canvas: CanvasState; onOpen: () => void; className?: string }) {
  return (
    <Button type="button" className={`canvas-chip w-full justify-between ${className ?? ''}`} onClick={onOpen}>
      <span className="min-w-0 truncate">{chipLabel(canvas.title)}</span>
      <ChevronUpIcon aria-hidden="true" />
    </Button>
  )
}

/** The Refresh, Hide and Close of a canvas on a call's panel, and the title bar that puts the canvas away. */
function CallContent({ bot, thread, canvas, close, showChat }: { bot: string; thread: string; canvas: CanvasState; close: () => void; showChat: () => void }) {
  const fresh = useFresh(bot, thread, canvas)
  return (
    <>
      {/* On a phone the tile's padding (styles.css) keeps these buttons clear of the call pill. */}
      <div className="call-canvas-bar relative box-border flex flex-row items-center gap-0.5 border-b py-0 desk:pr-1.5">
        <button type="button" onClick={showChat} aria-label="Put the canvas away" className="flex min-h-14 min-w-0 flex-1 cursor-pointer flex-col items-start gap-0.5 rounded-tl-xl border-0 bg-transparent px-4 pb-2 pt-2 text-left font-[inherit] text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <span className="flex max-w-full items-center gap-1.5">
            <Badge variant="outline" className="shrink-0">Canvas</Badge>
            <span className="call-canvas-meta truncate text-xs text-muted-foreground"><Meta bot={bot} canvas={canvas} /></span>
          </span>
          <span className="max-w-full truncate">{canvas.title ?? 'Canvas'}</span>
        </button>
        <RefreshButton refresh={fresh.refresh} />
        <Button type="button" variant="ghost" size="sm" onClick={showChat} aria-label="Hide the canvas" title="Hide (the chip brings it back)"><ChevronDownIcon /><span className="call-canvas-word">Hide</span></Button>
        <Button type="button" variant="ghost" size="icon" onClick={close} aria-label="Close the canvas" title="Close (it comes back when the agent shows something new)"><XIcon /></Button>
      </div>
      <FreshNote fresh={fresh} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto overscroll-contain"><Body bot={bot} thread={thread} canvas={canvas} /></div>
    </>
  )
}

/**
 * Where the strip sits: how far the message box's top edge is above the bottom of the window (sheet.ts dockFrom),
 * and the window's height. Measured again when the window, the keyboard or the message box changes size.
 */
function useWindowDock(on: boolean): { dock: number; height: number; safeTop: number } {
  const [m, setM] = useState({ dock: 0, height: typeof innerHeight === 'number' ? innerHeight : 800, safeTop: 0 })
  useLayoutEffect(() => {
    if (!on) return
    const measure = () => {
      // The message box with the note above it (a permission question) when the page has one box of its own, else the bare box.
      const el = [document.querySelector('.chat-dock'), document.querySelector('.chat-composer')].find(e => e && e.getBoundingClientRect().height > 0)
      const vv = window.visualViewport
      const box = visibleViewportBox({ layoutHeight: innerHeight, height: vv?.height, offsetTop: vv?.offsetTop, scale: vv?.scale })
      const dock = dockFrom(el ? el.getBoundingClientRect().top : null, box.top + box.height)
      const safeTop = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-top')) || 0
      setM(old => (old.dock === dock && old.height === box.height && old.safeTop === safeTop ? old : { dock, height: box.height, safeTop }))
    }
    measure()
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(document.body)
    addEventListener('resize', measure)
    visualViewport?.addEventListener('resize', measure)
    visualViewport?.addEventListener('scroll', measure)
    return () => { ro?.disconnect(); removeEventListener('resize', measure); visualViewport?.removeEventListener('resize', measure); visualViewport?.removeEventListener('scroll', measure) }
  }, [on])
  return m
}

/** The sheet's snap points in pixels for this window (vaul wants pixels or fractions of the window). */
const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * The title bar of the phone sheet: the grab bar (a button), the "Canvas" label and title (the same button), what is new,
 * and Refresh, the chevron and Close. Dragging it moves the sheet (vaul takes the drag from anywhere on the sheet).
 */
function SheetBar({ bot, thread, canvas, snap, isNew, setSnap, close, wasTap }: { bot: string; thread: string; canvas: CanvasState; snap: Snap; isNew: boolean; setSnap: (s: Snap) => void; close: () => void; wasTap: (e: { clientX: number; clientY: number }) => boolean }) {
  const fresh = useFresh(bot, thread, canvas)
  const peek = snap === 'peek'
  // A drag that began on the bar ends in a click on it: that is not a tap.
  const toggle = (e: { clientX: number; clientY: number }) => { if (wasTap(e)) setSnap(tapHandle(snap)) }
  return (
    <DrawerHeader className="relative flex-row items-center gap-0.5 border-b p-0 pr-1.5">
      <button type="button" onClick={toggle} aria-label={handleLabel(snap)} aria-expanded={!peek} className="canvas-handle absolute inset-x-0 top-0 z-10 mx-auto flex h-5 w-28 cursor-pointer items-start justify-center border-0 bg-transparent pt-1.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <span className="h-1 w-10 rounded-full bg-muted-foreground/50" aria-hidden="true" />
      </button>
      <button type="button" onClick={toggle} aria-label={handleLabel(snap)} aria-expanded={!peek} tabIndex={-1} className={cn('flex min-w-0 flex-1 cursor-pointer items-start gap-0.5 rounded-tl-xl border-0 bg-transparent px-4 pb-2 pt-4 text-left font-[inherit] text-foreground outline-none', peek ? 'min-h-[3.75rem] flex-row items-center gap-2 pb-0 pt-1' : 'min-h-14 flex-col')}>
        <span className="flex max-w-full items-center gap-1.5">
          <Badge variant="outline" className="shrink-0">Canvas</Badge>
          {!peek && <DrawerDescription asChild><span className="truncate text-xs"><Meta bot={bot} canvas={canvas} /></span></DrawerDescription>}
        </span>
        <DrawerTitle asChild><span className="min-w-0 max-w-full truncate text-sm font-normal">{canvas.title ?? 'Canvas'}</span></DrawerTitle>
        {peek && isNew && <Badge variant="warn" className="canvas-new shrink-0">New</Badge>}
      </button>
      {!peek && <RefreshButton refresh={fresh.refresh} />}
      {canvas.kind === 'browser' && !peek && (
        <Button type="button" variant="ghost" size="icon" onClick={() => setSnap(tapExpand(snap))} aria-label={snap === 'full' ? 'Make the browser smaller' : 'Fill the screen with the browser'} title={snap === 'full' ? 'Smaller' : 'Full screen'}>
          {snap === 'full' ? <Minimize2Icon /> : <Maximize2Icon />}
        </Button>
      )}
      <Button type="button" variant="ghost" size="icon" onClick={() => setSnap(tapChevron(snap))} aria-label={peek ? 'Open the canvas' : 'Collapse the canvas to a strip'} title={peek ? 'Open' : 'Collapse (the strip stays above the message box)'}>
        {peek ? <ChevronUpIcon /> : <ChevronDownIcon />}
      </Button>
      <Button type="button" variant="ghost" size="icon" onClick={close} aria-label="Close the canvas" title="Close (it comes back when the agent shows something new)"><XIcon /></Button>
    </DrawerHeader>
  )
}

/**
 * The pane on a phone: a bottom sheet (the shadcn Drawer) with three resting places, peek, half and full (sheet.ts).
 * It is not modal: it does not take the page's focus or its taps, so the message box and a call's buttons keep
 * working, and at peek the chat is fully usable above the strip. Drag the title bar, tap the grab bar, or use the
 * chevron. A new canvas from the bot opens at half when there was none, and leaves a sheet at peek alone but marks it "New".
 */
export function CanvasSheet({ bot, thread }: { bot: string | null; thread: string }) {
  const { canvas, visible, snap, isNew, setSnap, close } = useCanvas(bot)
  const on = !!bot && !!canvas && visible
  const { dock, height, safeTop } = useWindowDock(on)
  // The strip's clip waits for the sheet to finish coming down; a drag shows the whole sheet.
  const [settled, setSettled] = useState(true)
  const [dragging, setDragging] = useState(false)
  const downAt = useRef<{ x: number; y: number } | null>(null)
  const wasTap = (e: { clientX: number; clientY: number }) => !downAt.current || Math.hypot(e.clientX - downAt.current.x, e.clientY - downAt.current.y) < 8
  const key = `${snap}:${dock}`
  useEffect(() => {
    if (reduced()) { setSettled(true); return }
    setSettled(false)
    const t = setTimeout(() => setSettled(true), 600)
    return () => clearTimeout(t)
  }, [key])
  useEffect(() => {
    if (!on) return
    const root = document.documentElement
    root.classList.toggle('canvas-peek', snap === 'peek')
    // Where the sheet rests, for parts that must stay clear of it (the call float, CallFloat.tsx).
    root.dataset.canvasSnap = snap
    return () => { root.classList.remove('canvas-peek'); delete root.dataset.canvasSnap }
  }, [on, snap])
  useEffect(() => {
    if (!dragging) return
    const up = () => setDragging(false)
    addEventListener('pointerup', up); addEventListener('pointercancel', up)
    return () => { removeEventListener('pointerup', up); removeEventListener('pointercancel', up) }
  }, [dragging])
  if (!on || !bot || !canvas) return null
  const topClear = topClearFor(canvas.kind)
  const points = snapPoints(dock, height, safeTop, topClear)
  const peek = snap === 'peek'
  return (
    <>
      {/* A light dim over the page behind the sheet; it takes no taps (the sheet is not modal). Not at peek: the chat is in use. */}
      {!peek && <div className="canvas-dim pointer-events-none fixed inset-0 z-40 bg-background/50 [html.talk-full-on_&]:z-101" aria-hidden="true" />}
      <Drawer
        open
        modal={false}
        dismissible={false}
        snapPoints={points}
        activeSnapPoint={pointOf(snap, dock, height, safeTop, topClear)}
        setActiveSnapPoint={p => { const next = snapOf(p, dock, height, safeTop, topClear); if (next !== snap) setSnap(next) }}
        snapToSequentialPoint
      >
        <DrawerContent
          overlay={false}
          aria-label={`${botLabel(bot ?? '')}'s canvas`}
          data-snap={snap}
          // The element is as tall as the window, as vaul wants; only the top of it shows (its snap point), the rest is below the screen.
          // At peek only the strip is drawn (clipped), so the message box under the rest of it stays in reach.
          className={cn('canvas-pane h-(--vvh,100dvh) max-h-none! gap-0 border-t-2 border-t-brand shadow-2xl motion-reduce:transition-none! [html.talk-full-on_&]:z-102', LAYER)}
          style={peek && settled && !dragging ? { clipPath: `inset(-24px 0 calc(100% - ${PEEK_PX}px) 0)` } : undefined}
          onPointerDown={e => { downAt.current = { x: e.clientX, y: e.clientY }; setDragging(true) }}
          onEscapeKeyDown={e => { e.preventDefault(); setSnap(stepDown(snap)) }}
          onOpenAutoFocus={e => e.preventDefault()}
        >
          <SheetBar bot={bot} thread={thread} canvas={canvas} snap={snap} isNew={isNew} setSnap={setSnap} close={close} wasTap={wasTap} />
          {/* The visible part of the sheet is what is above the screen's foot: the body is as tall as that, so the status line stays in view. */}
          <div className="flex min-h-0 flex-col" style={{ height: 'calc(var(--vvh, 100dvh) - var(--snap-point-height, 0px) - 3.75rem - 2px)' }} inert={peek}>
            <FreshBody bot={bot} thread={thread} canvas={canvas} />
          </div>
        </DrawerContent>
      </Drawer>
    </>
  )
}

/** What the freshness has to say, and the canvas itself (scrolling). */
function FreshBody({ bot, thread, canvas }: { bot: string; thread: string; canvas: CanvasState }) {
  const fresh = useFresh(bot, thread, canvas)
  return (
    <>
      <FreshNote fresh={fresh} />
      <div className="flex min-h-0 flex-1 flex-col overflow-auto overscroll-contain pb-(--safe-bottom)"><Body bot={bot} thread={thread} canvas={canvas} /></div>
    </>
  )
}

/**
 * A call's canvas: it takes the avatar's place on the call screen (call-screen.tsx), like a shared screen in a
 * video call, so Mute, the mic, Speaker, End call and Chat stay where they are. `panel` is the canvas;
 * `chip` is what a hidden canvas leaves, a button that brings it back. Both null with nothing to show.
 */
export function useCallCanvas(bot: string | null, thread: string): { panel: ReactNode; chip: ReactNode } {
  const { canvas, visible, layer, close, showChat, showCanvas } = useCanvas(bot)
  if (!bot || !canvas || !visible) return { panel: null, chip: null }
  if (layer === 'chat') return { panel: null, chip: <Chip canvas={canvas} onOpen={showCanvas} /> }
  return {
    panel: (
      // Padding that clears the pill and the small avatar is in styles.css (.call-stage .canvas-pane).
      <section className={cn('canvas-pane flex size-full min-h-0 flex-col overflow-hidden rounded-xl border-t-2 border-t-brand text-sm text-foreground ring-1 ring-foreground/10', LAYER)} aria-label={`${botLabel(bot ?? '')}'s canvas`}>
        <CallContent bot={bot} thread={thread} canvas={canvas} close={close} showChat={showChat} />
      </section>
    ),
    chip: null,
  }
}

/** What a closed canvas leaves: on a phone a chip above the message box, on a wide screen a small button over the chat. */
function ReopenOffer({ bot, desk }: { bot: string; desk: boolean }) {
  const { canvas, closed, reopen } = useCanvas(bot)
  const offer = reopenOffer(!!canvas, closed, canvas?.title)
  const { dock } = useWindowDock(!!offer && !desk)
  if (!offer) return null
  if (desk) {
    return (
      <div className="canvas-reopen flex justify-end pb-2">
        <Button type="button" variant="outline" size="sm" onClick={reopen} title={offer.label}><LayoutPanelLeftIcon aria-hidden="true" />{offer.short}</Button>
      </div>
    )
  }
  return (
    <div className="canvas-reopen fixed inset-x-3 z-40 [html.talk-full-on_&]:z-101" style={{ bottom: dock + 8 }}>
      <Chip canvas={canvas!} onOpen={reopen} />
    </div>
  )
}

/**
 * Wraps the conversation. With a canvas up it is a row on a desktop (the conversation, the canvas as a Card
 * beside it) and, on a phone, the conversation with the sheet over it (a strip above the message box when it is put away). With none it
 * is nothing at all (`display: contents`): the same elements are kept either way, so a half-written message
 * survives the canvas appearing. `full` is the Talk page's full-screen layout; `call` is a call on screen.
 */
export function CanvasSplit({ bot, thread, full = false, call = false, children }: { bot: string | null; thread: string; full?: boolean; call?: boolean; children: ReactNode }) {
  const { canvas, visible } = useCanvas(bot)
  const desk = useDesk()
  // On the go the canvas is the call page's (call-screen.tsx). Expanded on the chat, it takes the
  // avatar's tile. Otherwise a call is the chat, and the canvas sits where it does for any thread.
  const up = !!bot && !!canvas && visible && !call
  const beside = up && desk
  // One group either way, so the conversation's elements are the same with or without the pane. Beside: a drag handle
  // between them (shadcn's Resizable; the split is remembered per device, double-click puts it back to the default).
  const chat = useRef<ImperativePanelHandle | null>(null)
  const pane = useRef<ImperativePanelHandle | null>(null)
  const reset = () => { chat.current?.resize(CHAT_DEFAULT); pane.current?.resize(100 - CHAT_DEFAULT) }
  return (
    <>
    {!call && !up && bot && <ReopenOffer bot={bot} desk={desk} />}
    <ResizablePanelGroup
      direction="horizontal"
      autoSaveId={beside ? SPLIT_KEY : undefined}
      style={beside ? undefined : { display: 'contents' }}
      className={beside ? `h-auto! min-w-0 ${full ? 'min-h-0 w-full flex-1 items-stretch' : 'items-start'} overflow-visible!` : 'contents'}
    >
      <ResizablePanel
        ref={chat} id="chat" order={1} defaultSize={CHAT_DEFAULT} minSize={beside ? 28 : undefined}
        className={beside ? `flex min-w-0 flex-col overflow-visible! ${full ? 'min-h-0' : ''}` : 'contents'}
      >
        {children}
      </ResizablePanel>
      {beside && (
        <>
          <ResizableHandle
            withHandle aria-label="Resize the canvas" title="Drag to resize; double-click for the default width"
            className="mx-1.5 self-stretch" onDoubleClick={reset}
          />
          <ResizablePanel ref={pane} id="canvas" order={2} defaultSize={100 - CHAT_DEFAULT} minSize={25} maxSize={72} className={`min-w-0 overflow-visible! ${full ? 'flex' : ''}`}>
            <CanvasCard bot={bot} thread={thread} className={`min-w-0 ${full ? 'h-auto w-full' : 'sticky top-3 h-[min(74dvh,760px)]'}`} />
          </ResizablePanel>
        </>
      )}
    </ResizablePanelGroup>
    {up && !desk && <CanvasSheet bot={bot} thread={thread} />}
    </>
  )
}
