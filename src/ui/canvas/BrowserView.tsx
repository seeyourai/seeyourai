// Live view of an agent's headless browser inside the Canvas pane (desktop card or phone sheet).
// Connects to the owner-only `/ws/browser/<bot>` WebSocket. The owner can take over the page:
// address bar, back, forward, reload, and clicks, scrolling, and typing on the picture.
// Input is sent only while this viewer has taken over. The server checks the owner on every message.

import { useEffect, useRef, useState } from 'react'
import { ArrowLeftIcon, ArrowRightIcon, GlobeIcon, RotateCwIcon } from 'lucide-react'
import { cn } from 'cn'
import { browserSocketUrl } from '../api.ts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { containRect, createSizeReporter, requestedSize } from './browser-size.ts'

interface BrowserStateMsg {
  t: 'state'
  running: boolean
  url?: string
  title?: string
  controlling?: boolean
}

interface BrowserErrorMsg {
  t: 'error'
  error?: string
}

const SPECIAL_KEYS = new Set(['Backspace', 'Enter', 'Tab', 'Escape', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'])

function modifiersOf(e: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): number {
  return (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0)
}

export function BrowserBody({ bot }: { bot: string }) {
  const [running, setRunning] = useState(false)
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [denied, setDenied] = useState<string | null>(null)
  const [frameSrc, setFrameSrc] = useState<string | null>(null)
  const [controlling, setControlling] = useState(false)
  const [draft, setDraft] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const objectUrlRef = useRef<string | null>(null)
  const editingUrl = useRef(false)
  const urlRef = useRef('')
  const controllingRef = useRef(false)
  const composing = useRef(false)
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean; pointerType: string } | null>(null)

  controllingRef.current = controlling

  const revokeFrame = () => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
    }
    setFrameSrc(null)
  }

  const send = (body: unknown) => {
    const ws = wsRef.current
    if (!ws || ws.readyState !== WebSocket.OPEN) return
    ws.send(JSON.stringify(body))
  }

  const imagePoint = (e: { clientX: number; clientY: number }) => {
    const img = imgRef.current
    if (!img) return null
    const rect = img.getBoundingClientRect()
    // The picture fills the pane and letterboxes inside it, so map against where it is really drawn.
    const drawn = containRect({ width: rect.width, height: rect.height }, { width: img.naturalWidth, height: img.naturalHeight })
    if (!drawn) return null
    return {
      x: e.clientX - rect.left - drawn.x,
      y: e.clientY - rect.top - drawn.y,
      displayWidth: drawn.width,
      displayHeight: drawn.height,
    }
  }

  useEffect(() => {
    let gone = false
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let openedOnce = false

    // The pane's size in device pixels. The first goes out on connect, later ones once resizing settles.
    const reporter = createSizeReporter({
      send: size => send({ t: 'size', ...size }),
      schedule: (fn, ms) => setTimeout(fn, ms),
      cancel: t => clearTimeout(t as ReturnType<typeof setTimeout>),
      debounceMs: 200,
    })
    const measure = () => {
      const el = stageRef.current
      if (!el) return
      const size = requestedSize(el.clientWidth, el.clientHeight, window.devicePixelRatio)
      if (size) reporter.report(size)
    }

    const connect = () => {
      if (gone) return
      let ws: WebSocket
      try {
        ws = new WebSocket(browserSocketUrl(bot))
      } catch {
        return
      }
      ws.binaryType = 'blob'
      wsRef.current = ws

      ws.addEventListener('open', () => {
        openedOnce = true
        setDenied(null)
        reporter.reset()
        measure()
      })

      ws.addEventListener('message', ev => {
        if (gone) return
        if (typeof ev.data === 'string') {
          let msg: BrowserStateMsg | BrowserErrorMsg
          try {
            msg = JSON.parse(ev.data) as BrowserStateMsg | BrowserErrorMsg
          } catch {
            return
          }
          if (msg.t === 'error') {
            setNotice(msg.error || 'The browser did not do that.')
            return
          }
          if (msg.t === 'state') {
            setRunning(Boolean(msg.running))
            const nextUrl = msg.url ?? ''
            urlRef.current = nextUrl
            setUrl(nextUrl)
            setTitle(msg.title ?? '')
            setControlling(Boolean(msg.controlling))
            if (!editingUrl.current) setDraft(nextUrl)
            if (!msg.running) {
              setControlling(false)
              revokeFrame()
            }
          }
          return
        }
        const blob = ev.data instanceof Blob ? ev.data : new Blob([ev.data as ArrayBuffer], { type: 'image/jpeg' })
        const nextUrl = URL.createObjectURL(blob)
        if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = nextUrl
        setFrameSrc(nextUrl)
      })

      ws.addEventListener('close', ev => {
        if (wsRef.current === ws) wsRef.current = null
        if (gone) return
        setControlling(false)
        if (ev.code === 4401 || ev.code === 4403) {
          setDenied('Sign in as the owner to view the live browser.')
          return
        }
        if (!openedOnce) {
          // Check status endpoint to distinguish 403 owner-only from a transient drop.
          void fetch(`/api/bot/${encodeURIComponent(bot)}/browser`, { cache: 'no-store' })
            .then(r => {
              if (gone) return
              if (r.status === 403) {
                setDenied('Sign in as the owner to view the live browser.')
              } else {
                reconnectTimer = setTimeout(connect, 1500)
              }
            })
            .catch(() => {
              if (!gone) reconnectTimer = setTimeout(connect, 1500)
            })
          return
        }
        reconnectTimer = setTimeout(connect, 1500)
      })
    }

    connect()

    const ro = typeof ResizeObserver !== 'undefined' && stageRef.current
      ? new ResizeObserver(entries => {
          const r = entries[0]?.contentRect
          const size = r ? requestedSize(r.width, r.height, window.devicePixelRatio) : null
          if (size) reporter.report(size)
        })
      : null
    if (ro && stageRef.current) ro.observe(stageRef.current)

    const stage = stageRef.current
    const onWheel = (e: WheelEvent) => {
      if (!controllingRef.current) return
      e.preventDefault()
      const point = imagePoint(e)
      // A wheel over the letterbox (outside the drawn picture) does nothing, like a click there.
      if (!point || point.x < 0 || point.y < 0 || point.x > point.displayWidth || point.y > point.displayHeight) return
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? stage?.clientHeight || 600 : 1
      send({ t: 'wheel', ...point, deltaX: e.deltaX * unit, deltaY: e.deltaY * unit })
    }
    stage?.addEventListener('wheel', onWheel, { passive: false })

    return () => {
      gone = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      ro?.disconnect()
      reporter.dispose()
      stage?.removeEventListener('wheel', onWheel)
      wsRef.current?.close()
      wsRef.current = null
      revokeFrame()
    }
  }, [bot])

  const canDrive = controlling && running && !denied

  const go = (body: unknown) => {
    setNotice(null)
    send(body)
  }

  const onAddress = (e: React.FormEvent) => {
    e.preventDefault()
    if (!canDrive) return
    editingUrl.current = false
    go({ t: 'navigate', url: draft })
  }

  const sendKey = (type: 'keyDown' | 'keyUp', e: React.KeyboardEvent) => {
    go({ t: 'key', type, key: e.key, code: e.code, keyCode: e.keyCode, modifiers: modifiersOf(e) })
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!canDrive) return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v') return
    if (e.metaKey || e.ctrlKey || e.altKey || SPECIAL_KEYS.has(e.key)) {
      e.preventDefault()
      sendKey('keyDown', e)
    }
  }

  const onKeyUp = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!canDrive) return
    if (e.metaKey || e.ctrlKey || e.altKey || SPECIAL_KEYS.has(e.key)) sendKey('keyUp', e)
  }

  const onBeforeInput = (e: React.FormEvent<HTMLInputElement>) => {
    if (!canDrive || composing.current) return
    const ev = e.nativeEvent as InputEvent
    if ((ev.inputType === 'insertText' || ev.inputType === 'insertFromPaste') && ev.data) {
      e.preventDefault()
      go({ t: 'text', text: ev.data })
    }
  }

  const onPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    if (!canDrive) return
    const text = e.clipboardData.getData('text')
    if (!text) return
    e.preventDefault()
    go({ t: 'text', text })
  }

  const onPointerDown = (e: React.PointerEvent<HTMLInputElement>) => {
    if (!canDrive) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, pointerType: e.pointerType }
    const point = imagePoint(e)
    if (e.pointerType === 'mouse' && point) go({ t: 'pointer', phase: 'down', ...point })
  }

  const onPointerMove = (e: React.PointerEvent<HTMLInputElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId || !canDrive) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < 6) return
    d.moved = true
    const point = imagePoint(e)
    if (!point) return
    if (d.pointerType === 'mouse') {
      go({ t: 'pointer', phase: 'move', ...point })
    } else {
      go({ t: 'wheel', ...point, deltaX: d.x - e.clientX, deltaY: d.y - e.clientY })
      d.x = e.clientX
      d.y = e.clientY
    }
  }

  const onPointerUp = (e: React.PointerEvent<HTMLInputElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    const point = imagePoint(e)
    if (!point || !canDrive) return
    if (d.pointerType === 'mouse') go({ t: 'pointer', phase: 'up', ...point })
    else if (!d.moved) {
      go({ t: 'pointer', phase: 'down', ...point })
      go({ t: 'pointer', phase: 'up', ...point })
    }
  }

  return (
    <div className="canvas-browser flex min-h-0 flex-1 flex-col bg-background">
      <div className="flex flex-col gap-1.5 border-b border-border px-2 py-1.5">
        <div className="flex items-center gap-2 text-xs">
          {running ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-foreground">
              <span className="size-2 rounded-full bg-ok" aria-hidden="true" />
              Live
            </span>
          ) : (
            <span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-muted-foreground">
              <span className="size-2 rounded-full bg-muted-foreground/50" aria-hidden="true" />
              Not running
            </span>
          )}
          {title && <span className="min-w-0 flex-1 truncate font-medium text-foreground">{title}</span>}
          <Button
            type="button"
            size="sm"
            variant={controlling ? 'outline' : 'default'}
            className="ml-auto shrink-0"
            aria-pressed={controlling}
            disabled={!running || Boolean(denied)}
            onClick={() => go(controlling ? { t: 'handback' } : { t: 'takeover' })}
          >
            {controlling ? 'Hand back' : 'Take over'}
          </Button>
        </div>
        <form className="flex items-center gap-1" onSubmit={onAddress}>
          <Button type="button" size="icon-sm" variant="outline" aria-label="Back" title="Back" disabled={!canDrive} onClick={() => go({ t: 'back' })}>
            <ArrowLeftIcon />
          </Button>
          <Button type="button" size="icon-sm" variant="outline" aria-label="Forward" title="Forward" disabled={!canDrive} onClick={() => go({ t: 'forward' })}>
            <ArrowRightIcon />
          </Button>
          <Button type="button" size="icon-sm" variant="outline" aria-label="Reload" title="Reload" disabled={!canDrive} onClick={() => go({ t: 'reload' })}>
            <RotateCwIcon />
          </Button>
          <Input
            aria-label="Address"
            value={draft}
            readOnly={!canDrive}
            placeholder="https://"
            className="min-w-0 flex-1 font-mono"
            onFocus={() => { editingUrl.current = true }}
            onBlur={() => { editingUrl.current = false; setDraft(urlRef.current || url) }}
            onChange={e => setDraft(e.target.value)}
          />
        </form>
        {notice && <p className="px-1 text-xs text-destructive" role="status">{notice}</p>}
      </div>

      <div ref={stageRef} className="relative flex min-h-60 flex-1 items-center justify-center overflow-hidden bg-muted/30">
        {denied ? (
          <p className="px-4 text-center text-sm text-muted-foreground" role="status">{denied}</p>
        ) : !running ? (
          <div className="flex flex-col items-center gap-1.5 px-4 text-center" role="status">
            <GlobeIcon className="size-6 text-muted-foreground/60" aria-hidden="true" />
            <p className="text-sm font-medium text-foreground">Not running</p>
            <p className="text-xs text-muted-foreground">The agent has not opened a browser yet.</p>
          </div>
        ) : frameSrc ? (
          <>
            <img
              ref={imgRef}
              src={frameSrc}
              alt={title || url || `${bot} browser`}
              draggable={false}
              className="pointer-events-none size-full object-contain"
            />
            {canDrive && (
              <input
                aria-label="Click, scroll, or type on the page"
                value=""
                autoCapitalize="off"
                autoCorrect="off"
                autoComplete="off"
                spellCheck={false}
                className={cn(
                  'absolute inset-0 h-full w-full cursor-crosshair touch-none text-base opacity-0',
                  'caret-transparent',
                )}
                onChange={() => {}}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onKeyDown={onKeyDown}
                onKeyUp={onKeyUp}
                onBeforeInput={onBeforeInput}
                onPaste={onPaste}
                onCompositionStart={() => { composing.current = true }}
                onCompositionEnd={e => {
                  composing.current = false
                  if (e.data) go({ t: 'text', text: e.data })
                }}
              />
            )}
          </>
        ) : (
          <p className="text-xs text-muted-foreground" role="status">Waiting for frame…</p>
        )}
      </div>
    </div>
  )
}
