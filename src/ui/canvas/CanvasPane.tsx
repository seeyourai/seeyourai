// The agent canvas, as a pane beside the conversation (a phone's whole screen, phone.ts): what the bot has put up with
// its `canvas` tool (lib/channels/canvas.ts). Nothing is drawn while the canvas is empty or has
// been closed, so a page with no canvas is exactly the page without this.
//
// Two kinds of content:
//   view   a page of this dashboard, in a frame (embed mode, ui/embed.ts). Its address is checked
//          again here (canvas-view.ts), whatever the file says.
//   a2ui   A2UI messages, drawn by the renderer in its own lazily loaded bundle (/canvas.js,
//          a2ui-entry.tsx). Checked again here too (canvas-a2ui.ts); a throw from the renderer
//          shows "could not draw this", never a broken page.
// A tap on an A2UI Button is POSTed to the canvas action route; the bot hears it as a message.

import { useEffect, useRef, useState } from 'react'
import { api, type ChatLine } from '../api.ts'
import { relative } from '../format.ts'
import { checkViewPath, embedSrc } from '../../lib/channels/canvas-view.ts'
import { validateA2ui } from '../../lib/channels/canvas-a2ui.ts'
import type { CanvasState } from '../../lib/channels/canvas.ts'
import type { A2uiAction, A2uiHost } from './a2ui-entry.tsx'
import { chipLabel, stripText } from './phone.ts'
import { useCanvas } from './useCanvas.ts'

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
      {problem && <div className="canvas-problem" role="status">{problem}</div>}
      <div ref={el} className="canvas-a2ui a2ui-theme" hidden={!!problem} />
      <div className="canvas-sent" role="status" aria-live="polite">{sent ? `Sent: ${sent}` : ''}</div>
    </>
  )
}

function ViewBody({ state }: { state: CanvasState }) {
  const v = checkViewPath(state.path)
  if (!v.ok) return <div className="canvas-problem" role="status">{COULD_NOT}</div>
  return (
    <iframe
      key={`${state.epoch}:${v.path}`}
      className="canvas-frame"
      src={embedSrc(v.path)}
      title={state.title ?? 'Canvas'}
      sandbox="allow-same-origin allow-scripts allow-forms"
      referrerPolicy="no-referrer"
    />
  )
}

/**
 * `lines` (the conversation's, newest last) are for the phone's bottom strip: the last message in
 * one line, and a tap on it goes to the chat. `formatText` is the page's own display of a line.
 */
export function CanvasPane({ bot, thread, lines, formatText }: { bot: string | null; thread: string; lines?: readonly ChatLine[]; formatText?: (l: ChatLine) => string }) {
  const { canvas, visible, layer, close, showChat, showCanvas } = useCanvas(bot)
  if (!bot || !canvas || !visible) return null
  const last = lines?.length ? lines[lines.length - 1] : undefined
  const strip = stripText(last && { direction: last.direction, text: formatText ? formatText(last) : last.text }, bot, canvas.messages)
  return (
    <>
      <aside className={`canvas-pane layer-${layer}`} aria-label={`${bot}'s canvas`}>
        <header className="canvas-head">
          <div className="canvas-titles">
            <b className="canvas-title">{canvas.title ?? 'Canvas'}</b>
            <span className="canvas-meta">{bot} · {relative(canvas.ts)}</span>
          </div>
          <button type="button" className="canvas-chat-btn" onClick={showChat}>Chat</button>
          <button type="button" className="canvas-btn" onClick={close} aria-label="Close the canvas" title="Close (it comes back when the bot shows something new)">✕</button>
        </header>
        <div className="canvas-body">
          {canvas.kind === 'view' ? <ViewBody state={canvas} /> : <A2uiBody bot={bot} thread={thread} state={canvas} />}
        </div>
        {strip && (
          <button type="button" className="canvas-strip" onClick={showChat} aria-label={`Open the chat. Last message, from ${strip.who}: ${strip.text}`}>
            <b className="canvas-strip-who">{strip.who}</b>
            <span className="canvas-strip-text">{strip.text}</span>
          </button>
        )}
      </aside>
      <button type="button" className="canvas-chip" onClick={showCanvas} aria-label={`${chipLabel(canvas.title)}. Show it`}>
        <span className="canvas-chip-text">{chipLabel(canvas.title)}</span>
        <span aria-hidden="true">▸</span>
      </button>
    </>
  )
}
