// The Terminal page's full terminal: xterm.js on /ws/terminal/<bot> (commands/terminal-ws), a real
// tmux client for the bot's session, so arrow-key pickers and stuck prompts can be answered from
// the browser. Closing it only detaches; the bot runs on.
//
// It opens VIEW ONLY: output streams, keys are dropped (here and on the server) until "Start
// typing", and it goes back to view only after TYPING_IDLE_MS without a key or on "Stop typing".
//
// An expand button makes it full screen (phones mainly): see enterFull.
//
// Where it goes is a TerminalSource: an agent's session (the default), a shell on a worker (views/WorkerTerminalPage.tsx),
// or the session of a worker's Steward (components/StewardTerminal.tsx).
//
// TerminalModes is what the page shows: "Watch & type" (the line view it always had, passed in
// as children) or "Full terminal". Whether this browser may use it is the server's call
// (GET /api/terminal-access, and again on the socket); a refusal is shown with what to do.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Terminal } from '@xterm/xterm'
import { api, ApiError, reconnectAfterSignIn, terminalSocketProtocols, terminalSocketUrl, type TermAccess } from '../api.ts'
import { initialTerminalMode, refusalButton } from '../terminal-signin.ts'
import { keyBytes, withCtrl, type RowKey } from '../terminal-key-row.ts'
import { isTerminalReply } from '../../workers/view.ts'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Maximize2, X } from 'lucide-react'

type Mode = 'lines' | 'full'

/** `name`: an agent, an ad-hoc session, or a clone's id (i-0123abcd): the server finds its session. `linesLabel`: the first tab's name. */
/** `fill`: take the height the page has left and scroll inside it (a page that does not scroll itself). */
export function TerminalModes({ name, children, linesLabel = 'Watch & type', fill = false }: { name: string; children: ReactNode; linesLabel?: string; fill?: boolean }) {
  const [mode, setMode] = useState<Mode>(() => (typeof location === 'undefined' ? 'lines' : initialTerminalMode(location.search)))
  return (
    <div className={fill ? 'flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto' : 'flex-1 min-w-0'}>
      <Tabs value={mode} onValueChange={v => setMode(v as Mode)} className="mb-2.5 flex-none">
        <TabsList aria-label="Terminal view">
          <TabsTrigger value="lines" className="px-3">{linesLabel}</TabsTrigger>
          <TabsTrigger value="full" className="px-3">Full terminal</TabsTrigger>
        </TabsList>
      </Tabs>
      {mode === 'lines' ? children : <FullTerminalGate name={name} key={name} />}
    </div>
  )
}

function FullTerminalGate({ name }: { name: string }) {
  const [access, setAccess] = useState<TermAccess | { error: string; confirmFresh: boolean; reason?: string } | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    api.termAccess({ signal, confirmFresh: () => true }).then(
      a => { if (!signal.aborted) setAccess(a) },
      e => {
        if (!signal.aborted) setAccess({
          error: e instanceof Error ? e.message : String(e),
          confirmFresh: e instanceof ApiError && e.reason === 'confirm-it-is-you',
          ...(e instanceof ApiError && e.reason ? { reason: e.reason } : {}),
        })
      },
    )
    return () => controller.abort()
  }, [attempt])
  if (!access) return <p className="small muted">Checking this device…</p>
  if ('allowed' in access && access.allowed) return <FullTerminal name={name} />
  return <Refused text={access.error} reason={'reason' in access ? access.reason : undefined} retry={'confirmFresh' in access && access.confirmFresh ? () => {
    setAccess(null)
    setAttempt(a => a + 1)
  } : undefined} />
}

function Refused({ text, reason, retry }: { text: string; reason?: string; retry?: () => void }) {
  const main = typeof location === 'undefined' || retry ? null : refusalButton(reason, location.pathname, location.search)
  return (
    <Card className="term-refused gap-2 px-4">
      <p className="small"><strong>{text}</strong></p>
      {retry && <Button className="self-start" size="sm" variant="outline" onClick={retry}>Sign in again</Button>}
      {main && <Button className="self-start" size="sm" data-testid="term-refused-action" onClick={() => location.assign(main.href)}>{main.label}</Button>}
      <p className="tiny faint">
        The full terminal types into this computer as you, so each device needs it allowed.{' '}
        <a href="/access" className="underline">Open Sign-in &amp; devices</a>
      </p>
    </Card>
  )
}

/** A phone or tablet: show the key row unasked. */
const touch = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

const ROW: Array<{ key: RowKey | 'Ctrl'; label: string; aria: string }> = [
  { key: 'Esc', label: 'Esc', aria: 'Escape' },
  { key: 'Tab', label: 'Tab', aria: 'Tab' },
  { key: 'Ctrl', label: 'Ctrl', aria: 'Control, for the next key' },
  { key: 'Up', label: '↑', aria: 'Up' },
  { key: 'Down', label: '↓', aria: 'Down' },
  { key: 'Left', label: '←', aria: 'Left' },
  { key: 'Right', label: '→', aria: 'Right' },
  { key: 'Enter', label: 'Enter', aria: 'Enter' },
]

type Status = { state: 'connecting' | 'open' } | { state: 'closed'; why: string }

/**
 * Typing goes back to view-only after this long with no key from this browser. A stray tap on a
 * phone in a pocket should not reach a bot. One line to change.
 */
export const TYPING_IDLE_MS = 5 * 60_000

type Xterm = typeof import('../xterm-entry.ts')
/** Where the daemon serves xterm.js (commands/static-routes.ts): a bundle of its own, so a chat never loads it. Through a variable, so the page's own build leaves it alone. */
const XTERM_URL = '/xterm.js'
let xterm: Promise<Xterm> | null = null
function loadXterm(): Promise<Xterm> {
  const url: string = XTERM_URL
  xterm ??= (import(/* @vite-ignore */ url) as Promise<Xterm>).catch(e => { xterm = null; throw e })
  return xterm
}

/** Where a full terminal connects, and what it says of it. */
export interface TerminalSource {
  url: (cols: number, rows: number) => string
  /** Under the terminal while it is open: typing, and only watching. */
  typingLine: string
  watchingLine: string
  /** The card over it while only watching. */
  lockTitle: string
  lockText: string
  /** On a worker: a connection that is this page's alone and ends with it (absent: an agent's session here). */
  own?: {
    /** What this page shows for itself in the first frame of every connection (workers/terminal-relay.ts). */
    key: string
    /** Told to the server when the page is left, so it ends at once. */
    leaveCode: number
    /** A lost connection is tried again for this long before it is given up. */
    resumeMs: number
    /** It is a shell, that ends with the page too: typed into from the start, with an End button, and filling a phone's screen. Absent: a session that goes on, looked at first, like an agent's. */
    shell?: true
    /** It ended, with the words for it. */
    onEnded: (why: string) => void
  }
}

export const agentSource = (name: string): TerminalSource => ({
  url: (cols, rows) => terminalSocketUrl(name, cols, rows),
  typingLine: 'typing into the session · closing this only detaches',
  watchingLine: 'view only · closing this only detaches, the agent keeps running',
  lockTitle: `Tap to type into ${name}'s session`,
  lockText: `Keys go straight to the agent, as if you were at its terminal. It goes back to view only after ${Math.round(TYPING_IDLE_MS / 60_000)} minutes without a key.`,
})

export function FullTerminal({ name, source = agentSource(name) }: { name: string; source?: TerminalSource }) {
  const host = useRef<HTMLDivElement | null>(null)
  const sock = useRef<WebSocket | null>(null)
  const term = useRef<Terminal | null>(null)
  const ctrl = useRef(false)
  const [ctrlOn, setCtrlOn] = useState(false)
  const [status, setStatus] = useState<Status>({ state: 'connecting' })
  const [keys, setKeys] = useState(touch)
  const [attempt, setAttempt] = useState(0)
  // View-only until the person says "Start typing"; the server ignores keys until then too.
  const typingRef = useRef(false)
  const [typing, setTyping] = useState(false)
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null)
  const box = useRef<HTMLDivElement | null>(null)
  const [full, setFull] = useState(false)
  /** A line of the server's own about this terminal (a paste that was too big). */
  const [note, setNote] = useState<string | null>(null)
  const src = useRef(source)
  src.current = source

  const frame = (m: object) => {
    const ws = sock.current
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m))
  }
  const setMode = (on: boolean) => {
    typingRef.current = on
    setTyping(on)
    if (idle.current) clearTimeout(idle.current)
    idle.current = on ? setTimeout(() => setMode(false), TYPING_IDLE_MS) : null
    frame({ t: 'interactive', on })
    if (on) term.current?.focus()
    else { sticky(false); term.current?.blur() }
  }
  const send = (d: string) => {
    if (!typingRef.current) return
    // What xterm answers a program by itself is no key: it does not keep typing on.
    if (!isTerminalReply(d)) {
      if (idle.current) clearTimeout(idle.current)
      idle.current = setTimeout(() => setMode(false), TYPING_IDLE_MS)
      setNote(null)
    }
    frame({ t: 'in', d })
  }
  const sticky = (on: boolean) => { ctrl.current = on; setCtrlOn(on) }

  useEffect(() => {
    const el = host.current
    if (!el) return
    let gone = false
    let stop: (() => void) | null = null
    setStatus({ state: 'connecting' })
    loadXterm().then(({ Terminal, FitAddon }) => {
      if (gone) return
      const t = new Terminal({
        cursorBlink: true,
        fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--mono').trim() || 'ui-monospace, monospace',
        fontSize: 13,
        scrollback: 2000,
        theme: { background: '#0d1017', foreground: '#e6e8ee', cursor: '#f5a524' },
      })
      const fit = new FitAddon()
      t.loadAddon(fit)
      t.open(el)
      fit.fit()
      term.current = t
      setStatus({ state: 'connecting' })
      typingRef.current = false
      setTyping(false)
      const controller = new AbortController()
      const { signal } = controller
      const own = src.current.own
      let opened = false
      let lostAt = 0
      let again: ReturnType<typeof setTimeout> | null = null
      const connect = () => {
        const ws = new WebSocket(src.current.url(t.cols, t.rows), terminalSocketProtocols())
        ws.binaryType = 'arraybuffer'
        sock.current = ws
        ws.onopen = () => {
          const first = !opened
          opened = true
          lostAt = 0
          setStatus({ state: 'open' })
          if (!own) return
          ws.send(JSON.stringify({ t: 'key', key: own.key }))
          ws.send(JSON.stringify({ t: 'size', cols: t.cols, rows: t.rows }))
          // Opening a shell is asking to type in it; a connection that came back goes on as it was.
          if (first && own.shell) setMode(true)
          else if (typingRef.current) frame({ t: 'interactive', on: true })
        }
        ws.onmessage = e => {
          if (typeof e.data !== 'string') { t.write(new Uint8Array(e.data as ArrayBuffer)); return }
          if (!own) { t.write(e.data); return }
          try { const m = JSON.parse(e.data) as { t?: unknown; text?: unknown }; if (m.t === 'note' && typeof m.text === 'string') setNote(m.text) } catch { /* not ours */ }
        }
        ws.onclose = e => {
          if (own) {
            const lost = e.code < 4000 && e.code !== 1000
            lostAt ||= performance.now()
            if (lost && performance.now() - lostAt < own.resumeMs) {
              setStatus({ state: 'connecting' })
              again = setTimeout(connect, 1000)
              return
            }
            own.onEnded(e.code === 4401 ? 'You were signed out, so the terminal ended.' : e.reason || 'The connection was lost, so the terminal ended.')
            return
          }
          setStatus({
            state: 'closed',
            why: e.code === 4403 ? (e.reason || 'Terminal was turned off for this device.')
              : e.code === 4401 ? 'Signed out.'
              : e.reason || (e.code === 1006 ? 'Could not connect: the agent may have stopped, or this device is not allowed.' : 'Closed.'),
          })
          if (opened || e.code !== 1006) return
          // A failed upgrade hides its HTTP response from WebSocket. The access check can still
          // read the refusal if the proof expired since the first check.
          void reconnectAfterSignIn('/api/terminal-access', 'open Terminal', signal).then(ok => { if (ok === 'signed-in' && !signal.aborted) setAttempt(a => a + 1) })
        }
      }
      connect()
      // Closed, reloaded or left: said at once, so a shell of its own ends now and not when it is missed.
      const onHide = () => { if (own) sock.current?.close(own.leaveCode) }
      addEventListener('pagehide', onHide)
      const typed = t.onData(d => {
        if (ctrl.current) { sticky(false); send(withCtrl(d)) } else send(d)
      })
      const resized = t.onResize(({ cols, rows }) => {
        frame({ t: 'size', cols, rows })
      })
      const ro = new ResizeObserver(() => { try { fit.fit() } catch { /* not laid out */ } })
      ro.observe(el)
      stop = () => {
        controller.abort()
        ro.disconnect()
        if (idle.current) clearTimeout(idle.current)
        typed.dispose()
        resized.dispose()
        removeEventListener('pagehide', onHide)
        if (again) clearTimeout(again)
        const ws = sock.current
        if (ws) {
          ws.onclose = null
          if (own) ws.close(own.leaveCode)
          else ws.close()
        }
        t.dispose()
        sock.current = null
        term.current = null
      }
    }, () => { if (!gone) setStatus({ state: 'closed', why: 'Could not load the terminal. Reload the page to try again.' }) })
    return () => { gone = true; stop?.() }
  }, [name, attempt])

  // Full screen: the browser's own where it is allowed (an app's WebView may not), and in any case
  // a fixed layer sized to the visual viewport, so the key row sits above the on-screen keyboard.
  // Back and Esc (view only; while typing, Esc is the bot's) leave it, as does the close button.
  const enterFull = () => {
    setFull(true)
    history.pushState({ ...(history.state ?? {}), termFull: true }, '')
    void box.current?.requestFullscreen?.().catch(() => { /* the fixed layer is enough */ })
  }
  // A shell of its own fills a phone's screen from the start.
  useEffect(() => {
    if (!src.current.own?.shell || !touch()) return
    enterFull()
    return () => { if (history.state?.termFull) history.back() }
  }, [])
  const leaveFull = () => {
    if (history.state?.termFull) history.back()
    else setFull(false)
  }
  useEffect(() => {
    if (!full) return
    const onPop = () => setFull(false)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !typingRef.current) leaveFull() }
    const onFs = () => { if (!document.fullscreenElement && history.state?.termFull) history.back() }
    addEventListener('popstate', onPop)
    addEventListener('keydown', onKey)
    document.addEventListener('fullscreenchange', onFs)
    return () => {
      removeEventListener('popstate', onPop)
      removeEventListener('keydown', onKey)
      document.removeEventListener('fullscreenchange', onFs)
      if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {})
    }
  }, [full])

  const press = (k: RowKey | 'Ctrl') => {
    if (!typingRef.current) return
    if (k === 'Ctrl') { sticky(!ctrl.current); term.current?.focus(); return }
    const on = ctrl.current
    if (on) sticky(false)
    send(keyBytes(k, { ctrl: on, appCursor: term.current?.modes.applicationCursorKeysMode ?? false }))
    term.current?.focus()
  }

  return (
    <div
      ref={box}
      className={full ? 'full-term term-full fixed left-0 right-0 top-(--vv-top,0px) h-(--vvh,100dvh) z-50 flex flex-col gap-2 bg-[#0d1017] pt-[calc(8px+var(--safe-top))] pr-[max(8px,var(--safe-right))] pb-[max(8px,var(--safe-bottom))] pl-[max(8px,var(--safe-left))]' : 'full-term'}
    >
      <div className={`row between gap-2 flex-wrap ${full ? '' : 'mb-2'}`}>
        <span className="tiny faint row gap-1.5">
          <span className={`st ${status.state === 'open' ? 'ok' : 'off'}`} />
          {status.state === 'open' ? (note ?? (typing ? source.typingLine : source.watchingLine))
            : status.state === 'closed' ? status.why : 'connecting…'}
        </span>
        <span className="row gap-2">
          {!touch() && !full && (
            <span className="row gap-1.5">
              <Switch id="term-keys" checked={keys} onCheckedChange={setKeys} />
              <Label htmlFor="term-keys" className="tiny">Key row</Label>
            </span>
          )}
          {typing && status.state === 'open' && <Button size="sm" variant="outline" className="term-lock" onClick={() => setMode(false)}>Stop typing</Button>}
          {source.own?.shell && <Button size="sm" variant="outline" className="term-end" onClick={() => { if (sock.current?.readyState === WebSocket.OPEN) sock.current.close(source.own!.leaveCode); source.own!.onEnded('You ended the terminal.') }}>End</Button>}
          {status.state === 'closed' && <Button size="sm" variant="outline" onClick={() => setAttempt(a => a + 1)}>Reconnect</Button>}
          {full
            ? <Button size="sm" variant="outline" className="term-close" aria-label="Close full screen" onClick={leaveFull}><X /></Button>
            : <Button size="sm" variant="outline" className="term-expand" aria-label="Full screen" onClick={enterFull}><Maximize2 /></Button>}
        </span>
      </div>
      <div className={`relative border border-line rounded-card overflow-hidden bg-[#0d1017] p-1.5 ${full ? 'flex-1 min-h-0' : ''}`}>
        <div ref={host} data-no-pull className={`term-host w-full ${full ? 'h-full' : 'h-[60vh] max-desk:h-[52vh]'}`} />
        {!typing && status.state === 'open' && (
          // Over the terminal, so a tap never lands in it (nor opens a phone's keyboard) by accident.
          <div className="term-viewonly absolute inset-x-0 bottom-0 flex justify-center p-3 bg-[linear-gradient(to_top,rgb(0_0_0/0.8),transparent)]">
            <Card className="gap-2 px-4 py-3 max-w-sm w-full text-center">
              <p className="small"><strong>{source.lockTitle}</strong></p>
              <p className="tiny faint">{source.lockText}</p>
              <Button className="term-start" onClick={() => setMode(true)}>Start typing</Button>
            </Card>
          </div>
        )}
      </div>
      {(keys || (full && touch())) && (
        <div className={`term-keys flex ${full ? '' : 'mt-2'} gap-1 overflow-x-auto`} role="toolbar" aria-label="Keys">
          {ROW.map(k => (
            <Button
              key={k.key}
              size="sm"
              variant={k.key === 'Ctrl' && ctrlOn ? 'default' : 'outline'}
              aria-label={k.aria}
              aria-pressed={k.key === 'Ctrl' ? ctrlOn : undefined}
              disabled={!typing}
              className="h-10 flex-1 min-w-9 px-1 font-mono"
              // Keep the terminal's focus (and the phone's keyboard) where it is.
              onPointerDown={e => e.preventDefault()}
              onClick={() => press(k.key)}
            >{k.label}</Button>
          ))}
        </div>
      )}
    </div>
  )
}
