// Live view of an agent's headless browser inside the Canvas pane (desktop card or phone sheet).
// Connects to the owner-only `/ws/browser/<bot>` WebSocket. The owner can take over the page:
// address bar, back, forward, reload, and clicks, scrolling, and typing on the picture.
// Input is sent only while this viewer has taken over. The server checks the owner on every message.

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeftIcon, KeyboardIcon, KeyRoundIcon, ArrowRightIcon, ExternalLinkIcon, GlobeIcon, LockIcon, RotateCwIcon, StickyNoteIcon } from 'lucide-react'
import { cn } from 'cn'
import { browserSocketUrl, reconnectAfterSignIn, terminalSocketProtocols } from '../api.ts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { browserPopoutHref, canPopOut, messagesForInput, paneHidden, pinnedLabel, POPOUT_CHANNEL, type PopoutMsg } from './browser-input.ts'
import { browserPlayerEnv, createVideoPlayer, videoSupported } from './browser-video.ts'
import { isPhoneLike, keyboardWanted, takeoverFullScreen, takeoverPageSize, typeBarWanted } from './browser-keyboard.ts'
import { MAX_NOTE_CHARS, type PinView } from '../../lib/browser/page-notes.ts'
import { createSizeReporter, pageRect, requestedSize, RESIZE_DEBOUNCE_MS } from './browser-size.ts'
import { SIGN_IN_FORM_NOTE, signInAddress, signInEndedText, SIGNING_IN_NOTE } from './browser-sign-in.ts'
import { BrowserSignIns } from './BrowserSignIns.tsx'

interface BrowserStateMsg {
  t: 'state'
  running: boolean
  url?: string
  title?: string
  controlling?: boolean
  /** Set for a watcher while another device has taken over. */
  controlledBy?: string
  /** The page's own size in CSS pixels. The picture is laid out from this, not from its pixel size. */
  page?: { width: number; height: number }
  /** Set while the agent holds the page at a size. */
  pinned?: { width: number; height: number; scale: number }
  /** Set in sign-in mode: the site the owner is signing the agent in to. The agent is kept out. */
  signingIn?: string
}

interface BrowserSignInEndedMsg {
  t: 'signin-ended'
  site?: string
  how?: string
}

interface BrowserVideoMsg {
  t: 'video'
  enabled?: boolean
  /** `avc1.PPCCLL`, read from the stream's SPS. */
  codec?: string
}

interface BrowserFocusMsg {
  t: 'focus'
  /** After a tap: the page's focused element takes text. */
  editable?: boolean
}

interface BrowserNotesMsg {
  t: 'notes'
  pins: PinView[]
}

interface BrowserNotedMsg {
  t: 'noted'
  n: number
}

/** How often the open view asks again which notes the agent has resolved. */
const NOTES_POLL_MS = 3_000

interface BrowserErrorMsg {
  t: 'error'
  error?: string
}

const SPECIAL_KEYS = new Set(['Backspace', 'Enter', 'Tab', 'Escape', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'])

function modifiersOf(e: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): number {
  return (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0)
}

/**
 * One view at a time: while the pop-out window is open the in-chat pane shows a small bar instead of
 * streaming a second copy, and comes back when the window closes (or when the owner asks for it).
 * `popout`: this is the pop-out window itself (it announces itself and fills the window).
 */
export function BrowserBody({ bot, popout = false, thread }: { bot: string; popout?: boolean; thread?: string }) {
  const [hidden, setHidden] = useState(false)
  const channelRef = useRef<BroadcastChannel | null>(null)
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const ch = new BroadcastChannel(POPOUT_CHANNEL)
    channelRef.current = ch
    const say = (t: PopoutMsg['t']) => ch.postMessage({ t, bot } satisfies PopoutMsg)
    if (popout) {
      say('open')
      const onPageHide = () => say('closed')
      window.addEventListener('pagehide', onPageHide)
      ch.onmessage = ev => { if ((ev.data as PopoutMsg)?.t === 'ping' && (ev.data as PopoutMsg).bot === bot) say('open') }
      return () => { window.removeEventListener('pagehide', onPageHide); say('closed'); ch.close(); channelRef.current = null }
    }
    ch.onmessage = ev => setHidden(h => paneHidden(h, ev.data as PopoutMsg, bot))
    say('ping')
    return () => { ch.close(); channelRef.current = null }
  }, [bot, popout])

  if (hidden && !popout) {
    return (
      <div className="canvas-browser flex items-center gap-2 border-b border-border bg-background px-3 py-2 text-xs" role="status">
        <ExternalLinkIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1 text-foreground">Showing in its own window</span>
        <Button type="button" size="sm" variant="outline" onClick={() => setHidden(false)}>Bring back</Button>
      </div>
    )
  }
  return <BrowserLive bot={bot} popout={popout} thread={thread} />
}

function BrowserLive({ bot, popout, thread }: { bot: string; popout: boolean; thread?: string }) {
  const [running, setRunning] = useState(false)
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [denied, setDenied] = useState<string | null>(null)
  const [hasFrame, setHasFrame] = useState(false)
  const [controlling, setControlling] = useState(false)
  const [editable, setEditable] = useState(false)
  const [typed, setTyped] = useState('')
  const [controlledBy, setControlledBy] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [page, setPage] = useState<{ width: number; height: number } | null>(null)
  const [pinned, setPinned] = useState<{ width: number; height: number } | null>(null)
  const [box, setBox] = useState<{ width: number; height: number } | null>(null)
  const [dragScroll, setDragScroll] = useState(false)
  // The on-screen keyboard: only for a text field in the page, or the keyboard button.
  const [keyboard, setKeyboard] = useState(false)
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && isPhoneLike(window.innerWidth, window.matchMedia?.('(pointer: coarse)').matches ?? false))
  // Notes: while `noting` is on a tap on the picture places a note and does not reach the page.
  const [noting, setNoting] = useState(false)
  const [pins, setPins] = useState<PinView[]>([])
  const [openPin, setOpenPin] = useState<number | null>(null)
  const [draftAt, setDraftAt] = useState<{ fx: number; fy: number } | null>(null)
  const [noteText, setNoteText] = useState('')
  const [keepQuery, setKeepQuery] = useState(false)
  // Sign-in mode: the site being signed in to (from the server), the form that starts it, and the Signed in list.
  const [signingIn, setSigningIn] = useState<string | null>(null)
  const [signInForm, setSignInForm] = useState(false)
  const [signInDraft, setSignInDraft] = useState('')
  const [showSites, setShowSites] = useState(false)
  const [sitesKey, setSitesKey] = useState(0)
  const [info, setInfo] = useState<string | null>(null)
  const notingRef = useRef(false)
  const dragScrollRef = useRef(false)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const reportRef = useRef<((size: { width: number; height: number; scale: number }) => void) | null>(null)
  const measureRef = useRef<(() => void) | null>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const editingUrl = useRef(false)
  const urlRef = useRef('')
  const controllingRef = useRef(false)
  const composing = useRef(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && canPopOut(window.innerWidth, window.matchMedia?.('(pointer: coarse)').matches ?? false))
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean; pointerType: string } | null>(null)

  // Taking over (or handing back) moves the picture between a full-screen layer and the pane, which makes a new
  // canvas element. Copy the last picture onto it so the pane is never blank until the page changes.
  // The picture moves to a new canvas element when taking over changes the layout. React may attach the new
  // element before or after it detaches the old one, so a detach never forgets the live canvas: draws go to
  // the newest element, and its pixels are copied from the one it replaces.
  const setCanvas = useCallback((el: HTMLCanvasElement | null) => {
    if (!el) return
    const prev = canvasRef.current
    canvasRef.current = el
    if (prev && prev !== el && prev.width > 0 && prev.height > 0) {
      el.width = prev.width
      el.height = prev.height
      el.getContext('2d')?.drawImage(prev, 0, 0)
    }
  }, [])

  controllingRef.current = controlling
  dragScrollRef.current = dragScroll
  notingRef.current = noting

  const revokeFrame = () => {
    setHasFrame(false)
  }

  const send = (body: unknown) => {
    const ws = wsRef.current
    if (!ws || ws.readyState !== WebSocket.OPEN) return
    ws.send(JSON.stringify(body))
  }

  // `clamp`: a drag that leaves the picture still ends at its edge (pointer capture keeps the events coming).
  const imagePoint = (e: { clientX: number; clientY: number }, clamp = false) => {
    const canvas = canvasRef.current
    if (!canvas) return null
    // The picture is placed at its page's aspect, so its box is exactly where the page is drawn.
    const rect = canvas.getBoundingClientRect()
    if (!(rect.width > 0) || !(rect.height > 0)) return null
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    return {
      x: clamp ? Math.min(rect.width, Math.max(0, x)) : x,
      y: clamp ? Math.min(rect.height, Math.max(0, y)) : y,
      displayWidth: rect.width,
      displayHeight: rect.height,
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
      debounceMs: RESIZE_DEBOUNCE_MS,
    })
    const measure = () => {
      const el = stageRef.current
      if (!el) return
      const size = requestedSize(el.clientWidth, el.clientHeight, window.devicePixelRatio)
      if (size) reporter.report(size)
    }

    // Every picture, still or video, is drawn on one canvas at device pixels; CSS lays it out by the page's size.
    const draw = (source: CanvasImageSource, width: number, height: number) => {
      const canvas = canvasRef.current
      if (!canvas || width <= 0 || height <= 0) return
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }
      canvas.getContext('2d')?.drawImage(source, 0, 0)
      setHasFrame(true)
    }
    let stillSeq = 0
    const playerEnv = browserPlayerEnv()
    const player = playerEnv
      ? createVideoPlayer({
          env: playerEnv,
          onPicture: p => draw(p as unknown as CanvasImageSource, p.displayWidth, p.displayHeight),
          // The server replays the last key picture to a viewer that says it can play video.
          onNeedKey: () => { if (!gone) send({ t: 'caps', video: true }) },
        })
      : null

    const connect = () => {
      if (gone) return
      let ws: WebSocket
      try {
        ws = new WebSocket(browserSocketUrl(bot), terminalSocketProtocols())
      } catch {
        return
      }
      ws.binaryType = 'arraybuffer'
      wsRef.current = ws

      ws.addEventListener('open', () => {
        openedOnce = true
        setDenied(null)
        reporter.reset()
        measure()
        // Say whether this browser can play the video stream; without it the server keeps sending JPEG.
        player?.reset()
        void videoSupported().then(ok => { if (!gone && wsRef.current === ws) send({ t: 'caps', video: ok }) })
        send({ t: 'notes' })
      })

      ws.addEventListener('message', ev => {
        if (gone) return
        if (typeof ev.data === 'string') {
          let msg: BrowserStateMsg | BrowserErrorMsg | BrowserVideoMsg | BrowserFocusMsg | BrowserNotesMsg | BrowserNotedMsg | BrowserSignInEndedMsg
          try {
            msg = JSON.parse(ev.data) as BrowserStateMsg | BrowserErrorMsg | BrowserVideoMsg | BrowserFocusMsg | BrowserNotesMsg | BrowserNotedMsg | BrowserSignInEndedMsg
          } catch {
            return
          }
          if (msg.t === 'signin-ended') {
            setInfo(signInEndedText(msg.site ?? 'the site', msg.how ?? 'cancel'))
            setSitesKey(k => k + 1)
            return
          }
          if (msg.t === 'video') {
            if (msg.enabled && msg.codec) player?.configure(msg.codec)
            return
          }
          if (msg.t === 'notes') {
            setPins(Array.isArray(msg.pins) ? msg.pins : [])
            return
          }
          if (msg.t === 'noted') {
            setDraftAt(null)
            setNoteText('')
            setNoting(false)
            return
          }
          if (msg.t === 'focus') {
            setEditable(Boolean(msg.editable))
            setKeyboard(k => keyboardWanted(k, { t: 'focus', editable: Boolean(msg.editable) }))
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
            setControlledBy(msg.controlling ? null : msg.controlledBy ?? null)
            setPage(msg.page && msg.page.width > 0 && msg.page.height > 0 ? msg.page : null)
            setPinned(msg.pinned ?? null)
            setSigningIn(typeof msg.signingIn === 'string' ? msg.signingIn : null)
            if (msg.signingIn) { setShowSites(false); setSignInForm(false); setNoting(false) }
            if (!editingUrl.current) setDraft(nextUrl)
            if (!msg.running) {
              setControlling(false)
              revokeFrame()
            }
          }
          return
        }
        // One byte of kind, then the picture: 1 JPEG, 2 PNG still, 3 H.264 delta, 4 H.264 key.
        const bytes = new Uint8Array(ev.data as ArrayBuffer)
        const kind = bytes[0]
        const body = bytes.subarray(1)
        if (kind === 3 || kind === 4) {
          player?.decode(kind === 4, body)
          return
        }
        if (kind !== 1 && kind !== 2) return
        const seq = ++stillSeq
        void createImageBitmap(new Blob([body], { type: kind === 1 ? 'image/jpeg' : 'image/png' })).then(bmp => {
          if (gone || seq !== stillSeq) { bmp.close(); return }
          draw(bmp, bmp.width, bmp.height)
          bmp.close()
        }).catch(() => {})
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
          // A confirm-it-is-you refusal opens the sign-in sheet; once signed in, reconnect. Else it was a drop or owner-only.
          void reconnectAfterSignIn(`/api/bot/${encodeURIComponent(bot)}/browser`, 'see the live browser').then(ok => {
            if (gone) return
            if (ok === 'denied') setDenied('Sign in as the owner to view the live browser.')
            else reconnectTimer = setTimeout(connect, ok === 'signed-in' ? 0 : 1500)
          })
          return
        }
        reconnectTimer = setTimeout(connect, 1500)
      })
    }

    connect()
    // The agent resolves notes on its own time: ask again now and then which pins are still up.
    const notesTimer = setInterval(() => send({ t: 'notes' }), NOTES_POLL_MS)

    reportRef.current = size => reporter.report(size)
    measureRef.current = measure

    const onResizeWin = () => {
      const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false
      setWide(canPopOut(window.innerWidth, coarse))
      setPhone(isPhoneLike(window.innerWidth, coarse))
      // A rotation or a browser-bar change: measure again; the reporter sends it once it settles.
      measure()
    }
    window.addEventListener('resize', onResizeWin)
    window.addEventListener('orientationchange', onResizeWin)
    window.visualViewport?.addEventListener('resize', onResizeWin)

    return () => {
      gone = true
      clearInterval(notesTimer)
      if (reconnectTimer) clearTimeout(reconnectTimer)
      reporter.dispose()
      window.removeEventListener('resize', onResizeWin)
      window.removeEventListener('orientationchange', onResizeWin)
      window.visualViewport?.removeEventListener('resize', onResizeWin)
      wsRef.current?.close()
      wsRef.current = null
      player?.reset()
      revokeFrame()
    }
  }, [bot])

  const canDrive = controlling && running && !denied
  const fullScreen = takeoverFullScreen(controlling, phone) && !popout

  // The stage is a NEW element when taking over moves the picture to the full-screen layer (and back), so what
  // watches its size, and the wheel, are attached to whichever stage is on screen now.
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const ro = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(entries => {
          const r = entries[0]?.contentRect
          if (r) setBox({ width: r.width, height: r.height })
          const size = r ? requestedSize(r.width, r.height, window.devicePixelRatio) : null
          if (size) reportRef.current?.(size)
        })
      : null
    ro?.observe(stage)
    measureRef.current?.()
    const onWheel = (e: WheelEvent) => {
      if (!controllingRef.current) return
      e.preventDefault()
      const point = imagePoint(e)
      // A wheel over the letterbox (outside the drawn picture) does nothing, like a click there.
      if (!point || point.x < 0 || point.y < 0 || point.x > point.displayWidth || point.y > point.displayHeight) return
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? stage.clientHeight || 600 : 1
      send({ t: 'wheel', ...point, deltaX: e.deltaX * unit, deltaY: e.deltaY * unit })
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => { ro?.disconnect(); stage.removeEventListener('wheel', onWheel) }
  }, [fullScreen, running, denied])

  useEffect(() => { if (!controlling) { setKeyboard(k => keyboardWanted(k, { t: 'handback' })); setEditable(false); setNoting(false); setDraftAt(null) } }, [controlling])
  // Android opens the keyboard only for a focus made inside the user's tap, so the input is focused there (see
  // focusInput) and this effect only flips inputMode on the already-focused input: 'text' asks for the keyboard,
  // 'none' keeps it closed.
  useEffect(() => {
    const el = inputRef.current
    if (!el || !phone) return
    el.inputMode = keyboard ? 'text' : 'none'
    if (!keyboard && document.activeElement === el) el.blur()
    if (!keyboard && canDrive) el.focus({ preventScroll: true })
  }, [keyboard, phone, canDrive])
  // The page is drawn by its CSS size (so a 2x page is not drawn small); a pinned size letterboxes the same way.
  const shown = box ? pageRect(box, page, null) : null
  const label = pinnedLabel(pinned)

  // React's onBeforeInput is NOT the browser's `beforeinput` (it is built from keypress/textInput, so it has no
  // inputType): typed characters never reached the page. Listen to the real event on the input instead.
  useEffect(() => {
    const el = inputRef.current
    if (!el || !canDrive) return
    const onNative = (ev: Event) => {
      if (composing.current) return
      const ie = ev as InputEvent
      const msgs = messagesForInput(ie.inputType, ie.data ?? (ie.dataTransfer ? ie.dataTransfer.getData('text') : null))
      if (!msgs.length) return
      ev.preventDefault()
      for (const m of msgs) send(m)
    }
    el.addEventListener('beforeinput', onNative)
    // A taken-over view takes the keyboard at once (a phone opens its keyboard on the tap that follows).
    if (!/Mobi|Android/i.test(navigator.userAgent)) el.focus({ preventScroll: true })
    return () => el.removeEventListener('beforeinput', onNative)
  }, [canDrive, !hasFrame])

  /** Called synchronously from a tap: focus the page input now, with or without the keyboard. */
  const focusInput = (keyboardOn: boolean) => {
    const el = inputRef.current
    if (!el) return
    el.inputMode = keyboardOn ? 'text' : 'none'
    el.focus({ preventScroll: true })
  }

  const sendTyped = (e: React.FormEvent) => {
    e.preventDefault()
    if (!canDrive || !typed) return
    send({ t: 'text', text: typed })
    setTyped('')
  }

  const go = (body: unknown) => {
    setNotice(null)
    send(body)
  }

  /** Start sign-in mode: the server closes the agent's browser and opens this address, clean, for this window. */
  const startSignIn = (e: React.FormEvent) => {
    e.preventDefault()
    const address = signInAddress(signInDraft)
    if (!address) return
    setInfo(null)
    const { t: _t, ...size } = takeOverBody()
    go({ t: 'signin', url: address, ...size })
    setSignInForm(false)
    setShowSites(false)
    setSignInDraft('')
  }

  /**
   * On a phone, taking over fills the screen, so the takeover carries that size: the page is resized once, to
   * fit the full screen, instead of first to the small pane it is leaving.
   */
  const takeOverBody = () => {
    const stage = stageRef.current
    const root = stage?.parentElement
    if (phone && !popout && stage && root) {
      const vv = window.visualViewport
      const viewport = { width: vv?.width ?? window.innerWidth, height: vv?.height ?? window.innerHeight }
      const size = takeoverPageSize(viewport, root.offsetHeight - stage.offsetHeight, window.devicePixelRatio)
      if (size) return { t: 'takeover', ...size }
    }
    return { t: 'takeover' }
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
    // Keys belong to the page now: none reaches the chat's message box or a shortcut behind this view.
    e.stopPropagation()
    if (e.metaKey || e.ctrlKey || e.altKey || SPECIAL_KEYS.has(e.key)) {
      e.preventDefault()
      sendKey('keyDown', e)
    }
  }

  const onKeyUp = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!canDrive) return
    if (e.metaKey || e.ctrlKey || e.altKey || SPECIAL_KEYS.has(e.key)) sendKey('keyUp', e)
  }

  const onPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    if (!canDrive) return
    const text = e.clipboardData.getData('text')
    if (!text) return
    e.preventDefault()
    go({ t: 'text', text })
  }

  /** Send the note to the agent: the point goes as a fraction of the picture, laid on the picture's box as it is now. */
  const sendNote = (e: React.FormEvent) => {
    e.preventDefault()
    const at = draftAt
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!at || !rect || !canDrive || !thread || !noteText.trim()) return
    go({ t: 'note', x: at.fx * rect.width, y: at.fy * rect.height, displayWidth: rect.width, displayHeight: rect.height, text: noteText, thread, keepQuery })
  }

  const onPointerDown = (e: React.PointerEvent<HTMLInputElement>) => {
    if (!canDrive) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    // A touch tap never focuses the input (that would raise the keyboard); a mouse needs it for typing.
    if (e.pointerType === 'mouse' && !notingRef.current) e.currentTarget.focus({ preventScroll: true })
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, pointerType: e.pointerType }
    const point = imagePoint(e)
    // Adding a note: the tap is the note's spot, so it must not reach the page.
    if (e.pointerType === 'mouse' && point && !dragScrollRef.current && !notingRef.current) go({ t: 'pointer', phase: 'down', ...point })
  }

  const onPointerMove = (e: React.PointerEvent<HTMLInputElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId || !canDrive) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < 6) return
    d.moved = true
    const point = imagePoint(e, true)
    if (!point) return
    if (d.pointerType === 'mouse' && !dragScrollRef.current) {
      if (!notingRef.current) go({ t: 'pointer', phase: 'move', ...point })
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
    if (notingRef.current) {
      // A tap (not a scroll) on the picture puts the note box there. Nothing is sent to the page.
      const at = imagePoint(e)
      if (!d.moved && canDrive && at && at.x >= 0 && at.y >= 0 && at.x <= at.displayWidth && at.y <= at.displayHeight) {
        setOpenPin(null)
        setDraftAt({ fx: at.x / at.displayWidth, fy: at.y / at.displayHeight })
      }
      return
    }
    if (e.pointerType === 'mouse') e.currentTarget.focus({ preventScroll: true })
    else if (!d.moved) focusInput(false)
    const point = imagePoint(e, d.pointerType === 'mouse')
    if (!point || !canDrive) return
    if (d.pointerType === 'mouse' && !dragScrollRef.current) go({ t: 'pointer', phase: 'up', ...point })
    else if (!d.moved) {
      go({ t: 'pointer', phase: 'down', ...point })
      go({ t: 'pointer', phase: 'up', ...point })
    }
  }

  const body = (
    <div className={cn('canvas-browser flex min-h-0 flex-1 flex-col bg-background', popout && 'h-dvh', fullScreen && 'fixed inset-0 z-[100] h-dvh')}>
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
          {wide && !popout && (
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              className="ml-auto shrink-0"
              aria-label="Open in its own window"
              title="Open in its own window"
              onClick={() => { window.open(browserPopoutHref(bot), `sya-browser-${bot}`, 'popup,width=1200,height=860') }}
            >
              <ExternalLinkIcon />
            </Button>
          )}
          {controlling && phone && (
            <Button
              type="button"
              size="icon-sm"
              variant={keyboard ? 'default' : 'outline'}
              className="shrink-0"
              aria-label="Keyboard"
              aria-pressed={keyboard}
              title="Show or hide the keyboard"
              onPointerDown={e => e.preventDefault()}
              onClick={() => {
                const next = keyboardWanted(keyboard, { t: 'button' })
                focusInput(next)
                setKeyboard(next)
              }}
            >
              <KeyboardIcon />
            </Button>
          )}
          {controlling && thread && !signingIn && (
            <Button
              type="button"
              size="sm"
              variant={noting ? 'default' : 'outline'}
              className="shrink-0"
              aria-pressed={noting}
              title="Tap a spot on the page to leave the agent a note there"
              onClick={() => { setNoting(v => !v); setDraftAt(null) }}
            >
              <StickyNoteIcon /> Add a note
            </Button>
          )}
          {/* A finger already scrolls: on a phone this only pushed Hand back off the screen. */}
          {controlling && !phone && (
            <Button
              type="button"
              size="sm"
              variant={dragScroll ? 'default' : 'outline'}
              className="shrink-0"
              aria-pressed={dragScroll}
              title="With a mouse, drag the page to scroll it (instead of selecting text)"
              onClick={() => setDragScroll(v => !v)}
            >
              Drag to scroll
            </Button>
          )}
          {!signingIn && !controlling && (
            <Button
              type="button"
              size="sm"
              variant={showSites ? 'secondary' : 'outline'}
              className={cn('shrink-0', !(wide && !popout) && 'ml-auto')}
              aria-pressed={showSites}
              disabled={Boolean(denied)}
              title="Where this agent's browser is signed in, and signing in to a new site"
              onClick={() => { setShowSites(v => !v); setSignInForm(false) }}
            >
              <KeyRoundIcon /> Sign-ins
            </Button>
          )}
          {signingIn ? (
            <>
              <Button type="button" size="sm" variant="outline" className={cn('shrink-0', !(wide && !popout) && 'ml-auto')} onClick={() => go({ t: 'signin-cancel' })}>Cancel</Button>
              {/* The connection dropped and came back (a phone that went to fetch a code), or another window is asking: take the page again. */}
              {!controlling && <Button type="button" size="sm" variant="secondary" className="shrink-0" disabled={!running} onClick={() => go(takeOverBody())}>Continue</Button>}
              <Button type="button" size="sm" className="shrink-0" onClick={() => go({ t: 'signin-done', ...(thread ? { thread } : {}) })}>Done</Button>
            </>
          ) : (
            <Button
              type="button"
              size="sm"
              variant={controlling ? 'outline' : 'default'}
              className={cn('shrink-0', !(wide && !popout) && controlling && 'ml-auto')}
              aria-pressed={controlling}
              disabled={!running || Boolean(denied)}
              onClick={() => go(controlling ? { t: 'handback' } : takeOverBody())}
            >
              {controlling ? 'Hand back' : 'Take over'}
            </Button>
          )}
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
        {signingIn && (
          <div className="flex items-start gap-2 rounded-md border border-ok/40 bg-ok/10 px-2 py-1.5 text-xs" role="status" data-testid="browser-signing-in">
            <LockIcon className="mt-0.5 size-3.5 shrink-0 text-foreground" aria-hidden="true" />
            <p className="m-0 min-w-0 flex-1 text-foreground"><span className="font-medium">Signing in to {signingIn}.</span> {SIGNING_IN_NOTE}</p>
          </div>
        )}
        {signInForm && !signingIn && (
          <form className="flex flex-col gap-1.5 rounded-md border border-border p-2" onSubmit={startSignIn} aria-label="Sign in to a site">
            <div className="flex items-center gap-1.5">
              <Input
                autoFocus
                aria-label="Site to sign in to"
                value={signInDraft}
                placeholder="example.com/login"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                className="min-w-0 flex-1 font-mono"
                onChange={e => setSignInDraft(e.target.value)}
                onKeyDown={e => e.stopPropagation()}
              />
              <Button type="submit" size="sm" className="shrink-0" disabled={!signInAddress(signInDraft)}>Open</Button>
              <Button type="button" size="sm" variant="outline" className="shrink-0" onClick={() => setSignInForm(false)}>Cancel</Button>
            </div>
            <p className="m-0 text-xs text-muted-foreground">{SIGN_IN_FORM_NOTE}</p>
          </form>
        )}
        {info && <p className="m-0 px-1 text-xs text-foreground" role="status">{info}</p>}
        {notice && <p className="px-1 text-xs text-destructive" role="status">{notice}</p>}
      </div>

      {/* In full screen the open keyboard leaves little room: the picture gives way so the Type bar stays above it. */}
      <div ref={stageRef} data-vaul-no-drag className={cn('relative flex flex-1 items-center justify-center overflow-hidden bg-muted/30', fullScreen ? 'min-h-0' : 'min-h-60')}>
        {showSites && !signingIn && !denied && (
          <div className="absolute inset-0 z-30 flex flex-col bg-background">
            <BrowserSignIns bot={bot} refreshKey={sitesKey} onSignIn={() => { setSignInForm(true); setShowSites(false) }} />
          </div>
        )}
        {denied ? (
          <p className="px-4 text-center text-sm text-muted-foreground" role="status">{denied}</p>
        ) : !running ? (
          <div className="flex flex-col items-center gap-1.5 px-4 text-center" role="status">
            <GlobeIcon className="size-6 text-muted-foreground/60" aria-hidden="true" />
            <p className="text-sm font-medium text-foreground">Not running</p>
            <p className="text-xs text-muted-foreground">The agent has not opened a browser yet.</p>
          </div>
        ) : (
          <>
            <canvas
              ref={setCanvas}
              role="img"
              aria-label={title || url || `${bot} browser`}
              className={cn('pointer-events-none', !shown && 'size-full object-contain', !hasFrame && 'hidden')}
              style={shown ? { position: 'absolute', left: shown.x, top: shown.y, width: shown.width, height: shown.height } : undefined}
            />
            {!hasFrame && <p className="text-xs text-muted-foreground" role="status">Waiting for frame…</p>}
            {controlledBy && !controlling && (
              <span className="pointer-events-none absolute left-2 top-2 rounded bg-background/85 px-2 py-0.5 text-xs text-foreground shadow-sm" role="status">{controlledBy} has control</span>
            )}
            {label && (
              <span className="pointer-events-none absolute right-2 top-2 rounded bg-background/85 px-2 py-0.5 text-xs text-muted-foreground shadow-sm" role="status">{label}</span>
            )}
            {hasFrame && shown && pins.filter(p => p.fx >= 0 && p.fx <= 1 && p.fy >= 0 && p.fy <= 1).map(p => (
              <div key={p.n} className="absolute z-10" style={{ left: shown.x + p.fx * shown.width, top: shown.y + p.fy * shown.height }}>
                <button
                  type="button"
                  className="-translate-x-1/2 -translate-y-1/2 flex size-6 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground shadow ring-2 ring-background"
                  aria-label={`Note ${p.n}`}
                  aria-expanded={openPin === p.n}
                  onClick={() => setOpenPin(v => (v === p.n ? null : p.n))}
                >
                  {p.n}
                </button>
                {openPin === p.n && (
                  <div className="absolute left-3 top-3 z-20 w-56 rounded-md border border-border bg-background p-2 text-xs shadow-md" role="dialog" aria-label={`Note ${p.n}`}>
                    <p className="whitespace-pre-wrap break-words text-foreground">{p.text}</p>
                    <div className="mt-2 flex justify-end gap-1">
                      <Button type="button" size="sm" variant="outline" onClick={() => setOpenPin(null)}>Close</Button>
                      {canDrive && <Button type="button" size="sm" variant="outline" onClick={() => { go({ t: 'unnote', n: p.n }); setOpenPin(null) }}>Remove</Button>}
                    </div>
                  </div>
                )}
              </div>
            ))}
            {hasFrame && shown && draftAt && canDrive && (
              <span className="pointer-events-none absolute z-10 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-2 ring-background" style={{ left: shown.x + draftAt.fx * shown.width, top: shown.y + draftAt.fy * shown.height }} aria-hidden="true" />
            )}
            {hasFrame && shown && draftAt && canDrive && (
              <form
                className="absolute z-20 flex w-60 flex-col gap-1.5 rounded-md border border-border bg-background p-2 text-xs shadow-md"
                style={{
                  left: Math.min(Math.max(0, shown.x + draftAt.fx * shown.width - 16), Math.max(0, (box?.width ?? 0) - 240)),
                  top: Math.min(shown.y + draftAt.fy * shown.height + 14, Math.max(0, (box?.height ?? 0) - 170)),
                }}
                aria-label="Add a note"
                onSubmit={sendNote}
              >
                <textarea
                  autoFocus
                  aria-label="Note for the agent"
                  value={noteText}
                  maxLength={MAX_NOTE_CHARS}
                  rows={3}
                  placeholder="What should the agent know about this spot?"
                  className="w-full resize-none rounded border border-input bg-background p-1.5 font-sans text-base"
                  onChange={e => setNoteText(e.target.value)}
                  onKeyDown={e => e.stopPropagation()}
                />
                <label className="flex items-center gap-1.5 text-muted-foreground">
                  <input type="checkbox" checked={keepQuery} onChange={e => setKeepQuery(e.target.checked)} />
                  Send the full address, with anything after ? or #
                </label>
                <div className="flex items-center justify-between gap-1">
                  <span className="text-muted-foreground">{noteText.length}/{MAX_NOTE_CHARS}</span>
                  <span className="flex gap-1">
                    <Button type="button" size="sm" variant="outline" onClick={() => { setDraftAt(null); setNoteText('') }}>Cancel</Button>
                    <Button type="submit" size="sm" disabled={!noteText.trim()}>Send</Button>
                  </span>
                </div>
              </form>
            )}
            {canDrive && hasFrame && (
              <input
                ref={inputRef}
                inputMode={phone && !keyboard ? 'none' : 'text'}
                enterKeyHint="enter"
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
                onPaste={onPaste}
                onCompositionStart={() => { composing.current = true }}
                onCompositionEnd={e => {
                  composing.current = false
                  if (e.data) go({ t: 'text', text: e.data })
                }}
              />
            )}
          </>
        )}
        {/* Over the picture, not below it: showing it must not shrink the pane, or the remote page would be resized. */}
        {canDrive && typeBarWanted(controlling, phone, editable) && (
          <form className="absolute inset-x-0 bottom-0 z-10 flex items-center gap-1 border-t border-border bg-background/95 px-2 py-1.5" onSubmit={sendTyped}>
            <Input
              aria-label="Type into the page"
              value={typed}
              enterKeyHint="send"
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              placeholder="Type here, then Send"
              className="min-w-0 flex-1 text-base"
              onChange={e => setTyped(e.target.value)}
            />
            <Button type="submit" size="sm" disabled={!typed}>Send</Button>
          </form>
        )}
      </div>
    </div>
  )
  return fullScreen && typeof document !== 'undefined' ? createPortal(body, document.body) : body
}
