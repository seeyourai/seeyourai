// Live view of an agent's headless browser inside the Canvas pane (desktop card or phone sheet).
// Connects to the owner-only `/ws/browser/<bot>` WebSocket, displays the current URL + title,
// a "Live" dot when running, and "Not running" when no browser is active. View-only.

import { useEffect, useRef, useState } from 'react'
import { GlobeIcon } from 'lucide-react'
import { browserSocketUrl } from '../api.ts'

interface BrowserStateMsg {
  t: 'state'
  running: boolean
  url?: string
  title?: string
}

export function BrowserBody({ bot }: { bot: string }) {
  const [running, setRunning] = useState(false)
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [denied, setDenied] = useState<string | null>(null)
  const [frameSrc, setFrameSrc] = useState<string | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const objectUrlRef = useRef<string | null>(null)

  const revokeFrame = () => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
    }
    setFrameSrc(null)
  }

  useEffect(() => {
    let gone = false
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let openedOnce = false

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

      const sendSize = () => {
        const el = stageRef.current
        if (!el || ws.readyState !== WebSocket.OPEN) return
        const rect = el.getBoundingClientRect()
        if (rect.width > 0 && rect.height > 0) {
          ws.send(JSON.stringify({ t: 'size', width: Math.round(rect.width), height: Math.round(rect.height) }))
        }
      }

      ws.addEventListener('open', () => {
        openedOnce = true
        setDenied(null)
        sendSize()
      })

      ws.addEventListener('message', ev => {
        if (gone) return
        if (typeof ev.data === 'string') {
          let msg: BrowserStateMsg
          try {
            msg = JSON.parse(ev.data) as BrowserStateMsg
          } catch {
            return
          }
          if (msg.t === 'state') {
            setRunning(Boolean(msg.running))
            setUrl(msg.url ?? '')
            setTitle(msg.title ?? '')
            if (!msg.running) revokeFrame()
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
          const ws = wsRef.current
          if (!ws || ws.readyState !== WebSocket.OPEN) return
          const r = entries[0]?.contentRect
          if (r && r.width > 0 && r.height > 0) {
            ws.send(JSON.stringify({ t: 'size', width: Math.round(r.width), height: Math.round(r.height) }))
          }
        })
      : null
    if (ro && stageRef.current) ro.observe(stageRef.current)

    return () => {
      gone = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      ro?.disconnect()
      wsRef.current?.close()
      wsRef.current = null
      revokeFrame()
    }
  }, [bot])

  return (
    <div className="canvas-browser flex min-h-0 flex-1 flex-col bg-background">
      <div className="flex items-center gap-2.5 border-b border-border px-3.5 py-2 text-xs">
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
        {(title || url) && (
          <div className="flex min-w-0 flex-1 items-baseline gap-2 border-l border-border pl-2.5">
            {title && <span className="max-w-44 shrink-0 truncate font-medium text-foreground">{title}</span>}
            {url && <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">{url}</span>}
          </div>
        )}
      </div>

      <div ref={stageRef} className="flex min-h-60 flex-1 items-center justify-center overflow-hidden bg-muted/30 p-2">
        {denied ? (
          <p className="px-4 text-center text-sm text-muted-foreground" role="status">{denied}</p>
        ) : !running ? (
          <div className="flex flex-col items-center gap-1.5 px-4 text-center" role="status">
            <GlobeIcon className="size-6 text-muted-foreground/60" aria-hidden="true" />
            <p className="text-sm font-medium text-foreground">Not running</p>
            <p className="text-xs text-muted-foreground">The agent has not opened a browser yet.</p>
          </div>
        ) : frameSrc ? (
          <img
            src={frameSrc}
            alt={title || url || `${bot} browser`}
            className="max-h-full max-w-full rounded-sm border border-border object-contain shadow-xs"
          />
        ) : (
          <p className="text-xs text-muted-foreground" role="status">Waiting for frame…</p>
        )}
      </div>
    </div>
  )
}
