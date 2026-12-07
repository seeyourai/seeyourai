// The agent canvas: what the bot has put up with its `canvas` tool (lib/channels/canvas.ts), drawn with the
// dashboard's kit (shadcn/ui). Nothing is drawn while the canvas is empty or has been closed, so a page with
// no canvas is exactly the page without this.
//
//   a desktop    a Card beside the conversation (CanvasSplit), as wide as the conversation
//   a phone      a sheet that slides up over the conversation (or over a call) and can be put away; put away,
//                a chip "Showing: <title>" brings it back. The page behind stays usable (a non-modal sheet).
//
// Two kinds of content:
//   view   a page of this dashboard, in a frame (embed mode, ui/embed.ts). Its address is checked
//          again here (canvas-view.ts), whatever the file says.
//   a2ui   A2UI messages, drawn by the renderer in its own lazily loaded bundle (/canvas.js,
//          a2ui-entry.tsx). Checked again here too (canvas-a2ui.ts); a throw from the renderer
//          shows "could not draw this", never a broken page.
// A tap on an A2UI Button is POSTed to the canvas action route; the bot hears it as a message.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDownIcon, ChevronUpIcon, RefreshCwIcon, XIcon } from 'lucide-react'
import { api } from '../api.ts'
import { checkViewPath, embedSrc } from '../../lib/channels/canvas-view.ts'
import { validateA2ui } from '../../lib/channels/canvas-a2ui.ts'
import type { CanvasState } from '../../lib/channels/canvas.ts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import type { A2uiAction, A2uiHost } from './a2ui-entry.tsx'
import { ageLabel, staleMark } from './fresh.ts'
import { chipLabel } from './phone.ts'
import { useCanvas } from './useCanvas.ts'
import { useDesk } from './useDesk.ts'
import { useNow, useRefresh } from './useRefresh.ts'

type Entry = typeof import('./a2ui-entry.tsx')

/** Where the daemon serves the renderer bundle (commands/static-routes.ts). Through a variable, so the page's own build leaves it alone. */
const RENDERER_URL = '/canvas.js'
let renderer: Promise<Entry> | null = null
function loadRenderer(): Promise<Entry> {
  const url: string = RENDERER_URL
  renderer ??= (import(/* @vite-ignore */ url) as Promise<Entry>).catch(e => { renderer = null; throw e })
  return renderer
}

const COULD_NOT = 'Could not draw this.'
const Problem = () => <p className="p-4 text-muted-foreground" role="status">{COULD_NOT}</p>

function A2uiBody({ bot, thread, state }: { bot: string; thread: string; state: CanvasState }) {
  const el = useRef<HTMLDivElement | null>(null)
  const host = useRef<A2uiHost | null>(null)
  const [ready, setReady] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [sent, setSent] = useState<string | null>(null)
  const now = useRef({ epoch: state.epoch, bot, thread })
  now.current = { epoch: state.epoch, bot, thread }

  useEffect(() => {
    let gone = false
    loadRenderer().then(m => {
      if (gone || !el.current) return
      host.current = m.mountA2ui(el.current, (a: A2uiAction) => {
        const n = now.current
        setSent(a.name)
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

  // "Sent" is a short confirmation, not a record: the conversation holds the record.
  useEffect(() => {
    if (!sent) return
    const t = setTimeout(() => setSent(null), 1800)
    return () => clearTimeout(t)
  }, [sent])

  return (
    <>
      {problem && <Problem />}
      <div ref={el} className="canvas-a2ui p-3.5" hidden={!!problem} />
      <div className="min-h-6 px-3.5 pb-2 text-xs text-ok" role="status" aria-live="polite">{sent ? `Sent: ${sent}` : ''}</div>
    </>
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
  return canvas.kind === 'view' ? <ViewBody state={canvas} /> : <A2uiBody bot={bot} thread={thread} state={canvas} />
}

/** "<bot> · 7 min ago": the age is read from the clock, so it ticks while the page is open. */
function Meta({ bot, canvas }: { bot: string; canvas: CanvasState }) {
  const now = useNow()
  return <>{bot} · {ageLabel(canvas.ts, now) ?? 'a while ago'}</>
}

/** Under the header: whether this is current (a calm mark once it is old) and Refresh, which asks the bot to redraw it. */
function FreshBar({ bot, thread, canvas }: { bot: string; thread: string; canvas: CanvasState }) {
  const now = useNow()
  const { phase, failed, ask } = useRefresh(bot, thread, canvas, now)
  const mark = staleMark(canvas.ts, now)
  const note = phase === 'updating' ? 'Updating…' : phase === 'no-update' ? 'No update yet' : failed ? 'Could not ask the bot' : null
  return (
    <div className="canvas-fresh flex min-h-11 items-center gap-2 border-b border-border px-3.5 py-1.5 text-xs">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        {mark && <Badge variant="warn" className="h-auto whitespace-normal py-0.5">{mark}</Badge>}
        {note && <span className="text-muted-foreground" role="status" aria-live="polite">{note}</span>}
      </div>
      <Button type="button" variant="outline" size="sm" onClick={ask} disabled={phase === 'updating'} aria-label="Refresh the canvas (asks the bot to redraw it)">
        <RefreshCwIcon className={phase === 'updating' ? 'animate-spin' : ''} />Refresh
      </Button>
    </div>
  )
}

/** The pane on a desktop: a Card, its content scrolling under a title row. */
export function CanvasCard({ bot, thread, className }: { bot: string | null; thread: string; className?: string }) {
  const { canvas, visible, close } = useCanvas(bot)
  if (!bot || !canvas || !visible) return null
  return (
    <Card size="sm" className={`canvas-pane min-h-0 gap-0 py-0 ${className ?? ''}`} aria-label={`${bot}'s canvas`}>
      <CardHeader className="border-b pt-3">
        <CardTitle>{canvas.title ?? 'Canvas'}</CardTitle>
        <CardDescription><Meta bot={bot} canvas={canvas} /></CardDescription>
        <CardAction>
          <Button type="button" variant="ghost" size="icon-sm" onClick={close} aria-label="Close the canvas" title="Close (it comes back when the bot shows something new)"><XIcon /></Button>
        </CardAction>
      </CardHeader>
      <FreshBar bot={bot} thread={thread} canvas={canvas} />
      <CardContent className="min-h-0 flex-1 overflow-auto overscroll-contain px-0">
        <Body bot={bot} thread={thread} canvas={canvas} />
      </CardContent>
    </Card>
  )
}

/** The chip a put-away canvas leaves: tap it to bring the sheet back. */
function Chip({ canvas, onOpen, className }: { canvas: CanvasState; onOpen: () => void; className?: string }) {
  return (
    <Button type="button" variant="outline" className={`canvas-chip w-full justify-between ${className ?? ''}`} onClick={onOpen} aria-label={`${chipLabel(canvas.title)}. Show it`}>
      <span className="min-w-0 truncate">{chipLabel(canvas.title)}</span>
      <ChevronUpIcon aria-hidden="true" />
    </Button>
  )
}

/**
 * The pane on a phone: a bottom sheet over the page. It does not take the page's focus or its taps (so the
 * message box and a call's buttons keep working above it), and it can be put away (the chevron, or Escape),
 * which leaves the chip. A new show from the bot brings it back up.
 */
export function CanvasSheet({ bot, thread, floating = false }: { bot: string | null; thread: string; floating?: boolean }) {
  const { canvas, visible, layer, close, showChat, showCanvas } = useCanvas(bot)
  if (!bot || !canvas || !visible) return null
  return (
    <>
      <Sheet open={layer === 'canvas'} modal={false} onOpenChange={o => { if (o) showCanvas(); else showChat() }}>
        <SheetContent
          side="bottom"
          overlay={false}
          showCloseButton={false}
          aria-label={`${bot}'s canvas`}
          // The height is forced (`!`): the kit's bottom sheet says `data-[side=bottom]:h-auto`, which outranks a plain
          // `h-[…]`, and a sheet as tall as its content grows off the top of a phone, taking its own header (Close) with it.
          className="canvas-pane h-[72dvh]! max-h-[72dvh] gap-0 rounded-t-xl border-t pb-[env(safe-area-inset-bottom)] shadow-2xl"
          onInteractOutside={e => e.preventDefault()}
          onOpenAutoFocus={e => e.preventDefault()}
        >
          <SheetHeader className="flex-row items-center gap-2 border-b py-2 pr-2 pl-4">
            <div className="min-w-0 flex-1">
              <SheetTitle className="truncate">{canvas.title ?? 'Canvas'}</SheetTitle>
              <SheetDescription className="truncate"><Meta bot={bot} canvas={canvas} /></SheetDescription>
            </div>
            <Button type="button" variant="ghost" size="icon" onClick={showChat} aria-label="Put the canvas away" title="Put away (the chip brings it back)"><ChevronDownIcon /></Button>
            <Button type="button" variant="ghost" size="icon" onClick={close} aria-label="Close the canvas" title="Close (it comes back when the bot shows something new)"><XIcon /></Button>
          </SheetHeader>
          <FreshBar bot={bot} thread={thread} canvas={canvas} />
          <div className="min-h-0 flex-1 overflow-auto overscroll-contain"><Body bot={bot} thread={thread} canvas={canvas} /></div>
        </SheetContent>
      </Sheet>
      {layer === 'chat' && (floating
        ? <div className="fixed inset-x-3 top-[max(12px,env(safe-area-inset-top))] z-40"><Chip canvas={canvas} onOpen={showCanvas} className="bg-popover shadow-lg" /></div>
        : null)}
    </>
  )
}

/** A call's canvas: the sheet over the call screen, whatever the width, and a floating chip when it is put away. */
export const CanvasCallSheet = (p: { bot: string | null; thread: string }) => <CanvasSheet {...p} floating />

/**
 * Wraps the conversation. With a canvas up it is a row on a desktop (the conversation, the canvas as a Card
 * beside it) and, on a phone, the conversation with the chip above it and the sheet over it. With none it
 * is nothing at all (`display: contents`): the same elements are kept either way, so a half-written message
 * survives the canvas appearing. `full` is the Talk page's full-screen layout; `call` is a call on screen.
 */
export function CanvasSplit({ bot, thread, full = false, call = false, children }: { bot: string | null; thread: string; full?: boolean; call?: boolean; children: ReactNode }) {
  const { canvas, visible, layer, showCanvas } = useCanvas(bot)
  const desk = useDesk()
  // On a call the canvas is CanvasCallSheet's, over the call screen.
  const up = !!bot && !!canvas && visible && !call
  const beside = up && desk
  return (
    <div className={beside ? `flex gap-3.5 ${full ? 'mx-auto min-h-0 w-full max-w-350 flex-1 items-stretch' : 'items-start'}` : 'contents'}>
      <div className={beside ? `flex min-w-0 flex-[54] flex-col ${full ? 'min-h-0' : ''}` : 'contents'}>
        {up && !desk && layer === 'chat' && bot && canvas && <Chip canvas={canvas} onOpen={showCanvas} className="mb-2.5" />}
        {children}
      </div>
      {beside && <CanvasCard bot={bot} thread={thread} className={`min-w-0 flex-[46] ${full ? 'h-auto' : 'sticky top-3 h-[min(74dvh,760px)]'}`} />}
      {up && !desk && <CanvasSheet bot={bot} thread={thread} />}
    </div>
  )
}
