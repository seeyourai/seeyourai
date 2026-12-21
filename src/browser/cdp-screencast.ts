// CDP session for an agent's headless browser.
//
// Connects to the browser's DevTools WebSocket (127.0.0.1), discovers the active page target,
// attaches with flattened sessions, and relays JPEG screencast frames (~2-5 fps, scaled to
// the panel) plus current URL/title metadata. The same session navigates, goes back and
// forward, reloads, and dispatches input. Uses an injectable CDP transport and clock so
// tests can drive it with a fake CDP without sockets or sleeps.

import { checkNavigateUrl, jpegSize, viewportFromScreencast, type ControlResult, type ViewportFrame } from './controls.ts'

export interface CdpTransport {
  send: (data: string) => void
  onMessage: (cb: (data: string) => void) => void
  onClose: (cb: () => void) => void
  close: () => void
}

export type CdpConnector = (wsEndpoint: string) => Promise<CdpTransport>

export function defaultCdpConnector(wsEndpoint: string): Promise<CdpTransport> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsEndpoint)
    let opened = false
    const messageListeners = new Set<(data: string) => void>()
    const closeListeners = new Set<() => void>()

    ws.addEventListener('open', () => {
      opened = true
      resolve({
        send: data => ws.send(data),
        onMessage: cb => { messageListeners.add(cb) },
        onClose: cb => { closeListeners.add(cb) },
        close: () => { try { ws.close() } catch { /* closing */ } },
      })
    })
    ws.addEventListener('message', ev => {
      const text = typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data as ArrayBuffer).toString('utf8')
      for (const cb of messageListeners) cb(text)
    })
    ws.addEventListener('close', () => {
      for (const cb of closeListeners) cb()
    })
    ws.addEventListener('error', () => {
      if (!opened) reject(new Error(`could not connect to CDP at ${wsEndpoint}`))
    })
  })
}

export interface TargetInfo {
  targetId: string
  type: string
  title: string
  url: string
  attached?: boolean
}

export interface ScreencastMeta {
  url: string
  title: string
}

export interface ScreencastOpts {
  wsEndpoint: string
  connect?: CdpConnector
  /** Minimum interval between screencast frame acks (ms). 200ms ~= 5 fps max. */
  minFrameIntervalMs?: number
  quality?: number
  maxWidth?: number
  maxHeight?: number
  /** The viewer's pane. When set, the page's real viewport is resized to match it (see `fitViewer`). */
  viewer?: ViewerSize
  now?: () => number
  schedule?: (fn: () => void, ms: number) => unknown
  cancelSchedule?: (t: unknown) => void
  /** A picture of the page. `lossless` marks the PNG taken once the page has been still for a moment. */
  onFrame: (image: Uint8Array, info?: { lossless: boolean }) => void
  /** Quiet time after the last screencast frame before one lossless PNG is taken. Default 400 ms; 0 turns it off. */
  stillAfterMs?: number
  onMeta: (meta: ScreencastMeta) => void
  /** Latest viewport for mapping a point on the picture onto the page. */
  onFrameInfo?: (info: ViewportFrame) => void
  /** A page dialog was shown to the owner and dismissed so input is not stuck behind it. */
  onDialog?: (message: string) => void
  onClose?: () => void
  log?: (line: string) => void
}

export interface MouseInput {
  type: 'mousePressed' | 'mouseReleased' | 'mouseMoved' | 'mouseWheel'
  x: number
  y: number
  deltaX?: number
  deltaY?: number
}

export interface KeyInput {
  type: 'keyDown' | 'keyUp'
  key: string
  code: string
  keyCode?: number
  modifiers?: number
  text?: string
}

/** A viewer's pane: `width` × `height` in CSS pixels, `scale` the device pixel ratio it was measured at. */
export interface ViewerSize { width: number; height: number; scale?: number }

export interface ViewerFit {
  /** The page viewport in CSS pixels. */
  cssWidth: number
  cssHeight: number
  deviceScaleFactor: number
  /** A narrow viewport asks the page for its phone layout. */
  mobile: boolean
  /** The screencast bound, device pixels. Same aspect as the viewport, so the picture has no bars. */
  maxWidth: number
  maxHeight: number
}

/**
 * What the page gets back when the owner lets go: its own window size (0 = no size override) at ratio 1,
 * as before the browser ran at a 2x compositor. A plain clear would leave the agent's page at ratio 2.
 */
export const PAGE_DEFAULT_METRICS = { width: 0, height: 0, deviceScaleFactor: 1, mobile: false } as const

/** Largest picture asked of Chrome (device pixels). Holds a 1440 x 900 pane at 2x exactly. */
export const MAX_DEVICE_W = 2880
export const MAX_DEVICE_H = 2880
/** The page viewport is kept inside these bounds (CSS pixels), whatever size is asked for. */
export const MIN_CSS_W = 320
export const MAX_CSS_W = 2000
export const MIN_CSS_H = 400
export const MAX_CSS_H = 2000
/** Narrower than this (CSS pixels) the page is shown its phone layout. */
export const MOBILE_BELOW_CSS_W = 600

/** A size from the wire or the command line, clamped to the bounds above (scale 1 to 3). Null for nonsense. */
export function clampViewerSize(v: { width: unknown; height: unknown; scale?: unknown }): Required<ViewerSize> | null {
  const w = typeof v.width === 'number' ? v.width : Number.NaN
  const h = typeof v.height === 'number' ? v.height : Number.NaN
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null
  const s = typeof v.scale === 'number' && Number.isFinite(v.scale) && v.scale >= 1 ? Math.min(v.scale, 3) : 1
  return {
    width: Math.min(MAX_CSS_W, Math.max(MIN_CSS_W, Math.round(w))),
    height: Math.min(MAX_CSS_H, Math.max(MIN_CSS_H, Math.round(h))),
    scale: s,
  }
}

/**
 * The picture's size in device pixels: the CSS size times the ratio, shrunk (same aspect) to fit the picture cap.
 * Chrome sends frames this size, and the video stream is encoded at it.
 */
export function deviceFrameSize(cssWidth: number, cssHeight: number, deviceScaleFactor: number): { width: number; height: number } {
  const w = cssWidth * deviceScaleFactor
  const h = cssHeight * deviceScaleFactor
  const k = Math.min(1, MAX_DEVICE_W / w, MAX_DEVICE_H / h)
  return { width: Math.round(w * k), height: Math.round(h * k) }
}

/** Turn a viewer's pane into a bounded viewport that keeps the pane's aspect ratio. Null for nonsense. */
export function fitViewer(v: ViewerSize): ViewerFit | null {
  const c = clampViewerSize(v)
  if (!c) return null
  const deviceScaleFactor = Math.min(c.scale, 2)
  const frame = deviceFrameSize(c.width, c.height, deviceScaleFactor)
  return {
    cssWidth: c.width,
    cssHeight: c.height,
    deviceScaleFactor,
    mobile: c.width < MOBILE_BELOW_CSS_W,
    // Frames at device pixels, up to the picture cap, same aspect as the viewport so the picture has no bars.
    maxWidth: frame.width,
    maxHeight: frame.height,
  }
}

/** Read-only: the page's layout width (CSS pixels) and how far it is zoomed now. */
export const PAGE_LAYOUT_JS = `(() => ({
  layoutWidth: document.documentElement ? document.documentElement.clientWidth : 0,
  scale: window.visualViewport ? window.visualViewport.scale : 1,
}))()`

/** Chrome's smallest zoom in phone emulation. */
export const MIN_PAGE_SCALE = 0.25

/**
 * The zoom that fits a page laid out wider than the viewer (a page with no phone layout is laid out
 * 980 pixels wide) to the viewer's width, as a phone opens it. Null when the page already fits, or is
 * already zoomed out at least that far.
 */
export function fitPageScale(viewerCssWidth: number, layoutWidth: number, currentScale: number): number | null {
  if (!(viewerCssWidth > 0) || !(layoutWidth > viewerCssWidth)) return null
  const target = Math.max(MIN_PAGE_SCALE, viewerCssWidth / layoutWidth)
  if (!(currentScale > 0) || currentScale - target <= 0.01) return null
  return target
}

export interface ScreencastSession {
  /** Change the pause between frame acks (see frameIntervalFor). */
  setMinFrameInterval?: (ms: number) => void
  meta: () => ScreencastMeta
  resize: (width: number, height: number, scale?: number) => Promise<void>
  navigate: (url: string) => Promise<ControlResult & { url?: string }>
  back: () => Promise<ControlResult>
  forward: () => Promise<ControlResult>
  reload: () => Promise<ControlResult>
  mouse: (ev: MouseInput) => Promise<ControlResult>
  key: (ev: KeyInput) => Promise<ControlResult>
  insertText: (text: string) => Promise<ControlResult>
  /** Whether the page's focused element takes text (an input, a textarea, or editable content). */
  editableFocused: () => Promise<boolean>
  /** Run a read-only expression in the page and give back its value (a string or null). Used to read what is under a spot. */
  evaluate?: (expression: string) => Promise<unknown>
  close: () => void
}

const clampDim = (n: number, lo: number, hi: number, dflt: number) => {
  const v = Math.round(Number(n))
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt
}

export const DEFAULT_MIN_FRAME_INTERVAL_MS = 200
/** While a viewer plays H.264 the next frame is requested this soon after the last (about 30 fps at most). */
export const VIDEO_MIN_FRAME_INTERVAL_MS = 33

/** The pause between frame acks: short when someone plays video, the slow JPEG pace otherwise. */
export const frameIntervalFor = (videoViewers: number): number =>
  videoViewers > 0 ? VIDEO_MIN_FRAME_INTERVAL_MS : DEFAULT_MIN_FRAME_INTERVAL_MS

/** No new frame for this long and the page is still: one lossless PNG replaces the JPEG. */
export const DEFAULT_STILL_AFTER_MS = 400

/** A frame while a PNG is being taken, or this soon after it came back, may be Chrome's echo of it. */
const STILL_ECHO_MS = 150

/** How long one CDP command may sit unanswered before that call is given up. */
export const CDP_CALL_TIMEOUT_MS = 10_000

/** How long close() waits for Chrome to answer the detach before it closes the socket anyway. */
export const DETACH_WAIT_MS = 1_000

/** Read-only: is the focused element something a keyboard types into? */
export const EDITABLE_FOCUSED_JS = `(() => {
  const el = document.activeElement
  if (!el || el === document.body) return false
  if (el.isContentEditable) return true
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled
  if (el instanceof HTMLInputElement) {
    const none = ['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image', 'range', 'color', 'hidden']
    return !none.includes(el.type) && !el.readOnly && !el.disabled
  }
  return false
})()`

const PAGE_DID_NOT_ANSWER = 'The page did not answer in time.'

/** Shown in place of a file:, blob:, chrome:, or other non-http address. The raw address is not kept. */
export const NOT_A_WEB_PAGE = 'Not a web page'

/** http(s) only. Anything else must not stay in the address bar, and must not be shown raw. */
function isHttpUrl(url: string): boolean {
  try {
    const protocol = new URL(url).protocol
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

function presentMeta(url: string, title: string): ScreencastMeta {
  if (!url || url === 'about:blank') return { url: '', title: '' }
  if (!isHttpUrl(url)) return { url: '', title: NOT_A_WEB_PAGE }
  return { url, title }
}

export async function startScreencastSession(opts: ScreencastOpts): Promise<ScreencastSession> {
  const connect = opts.connect ?? defaultCdpConnector
  const now = opts.now ?? Date.now
  const schedule = opts.schedule ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const cancelSchedule = opts.cancelSchedule ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>))
  let minInterval = opts.minFrameIntervalMs ?? DEFAULT_MIN_FRAME_INTERVAL_MS
  const quality = opts.quality ?? 90
  let maxWidth = clampDim(opts.maxWidth ?? 960, 240, MAX_DEVICE_W, 960)
  let maxHeight = clampDim(opts.maxHeight ?? 720, 180, MAX_DEVICE_H, 720)

  /** The viewport this viewer asked for, applied to the page while it watches. Null leaves the page alone. */
  let fit: ViewerFit | null = opts.viewer ? fitViewer(opts.viewer) : null
  if (fit) { maxWidth = fit.maxWidth; maxHeight = fit.maxHeight }
  /** The session that currently carries our viewport override, so it is the one we clear. */
  let emulatedSessionId: string | null = null
  /** That override asked for the phone layout, so the page may have been zoomed out to fit. */
  let emulatedMobile = false

  const transport = await connect(opts.wsEndpoint)
  let closed = false
  /** close() has sent its detach and is waiting for Chrome's answer before the socket goes. */
  let closing = false
  let nextId = 1
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  let ackTimer: unknown = null
  const stillAfter = opts.stillAfterMs ?? DEFAULT_STILL_AFTER_MS
  let stillTimer: unknown = null
  /** Counts screencast frames, so a PNG that was slow to arrive can tell a newer frame passed it. */
  let frameCount = 0
  let lastFrameAt = 0
  /** The last screencast picture (base64) for this page and size. An identical one is not a change. */
  let lastFrameData: string | null = null
  /** PNGs being taken now, when the last one came back, and the wait before the next one. */
  let capturing = 0
  let captureDoneAt = -Infinity
  let stillDelay = stillAfter

  let activeTargetId: string | null = null
  let activeSessionId: string | null = null
  let currentMeta: ScreencastMeta = { url: '', title: '' }
  let deviceScaleFactor = 1
  /** Left button bit. A move during a drag has to say the button is still down. */
  let buttonsDown = 0
  const targets = new Map<string, TargetInfo>()

  const noPage = (): ControlResult => ({ ok: false, error: 'The browser is not showing a page.' })

  const withSession = async (fn: (sid: string) => Promise<ControlResult>): Promise<ControlResult> => {
    const sid = activeSessionId
    if (closed || !sid) return noPage()
    try {
      return await fn(sid)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  const call = <T = unknown>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> => {
    if (closed) return Promise.reject(new Error('CDP session closed'))
    const id = nextId++
    let timer: unknown = null
    let settled = false
    return new Promise<T>((resolve, reject) => {
      const cancel = () => {
        if (timer === null) return
        cancelSchedule(timer)
        timer = null
      }
      const settle = (fn: () => void) => {
        if (settled) return
        settled = true
        cancel()
        pending.delete(id)
        fn()
      }
      pending.set(id, {
        resolve: v => settle(() => resolve(v as T)),
        reject: e => settle(() => reject(e)),
      })
      // A dialog (alert) makes Input.dispatchMouseEvent sit forever. Give the call up
      // so one stuck input cannot hold the next one.
      timer = schedule(() => {
        settle(() => reject(new Error(PAGE_DID_NOT_ANSWER)))
      }, CDP_CALL_TIMEOUT_MS)
      const msg: Record<string, unknown> = { id, method, params }
      if (sessionId) msg.sessionId = sessionId
      try {
        transport.send(JSON.stringify(msg))
      } catch (err) {
        settle(() => reject(err instanceof Error ? err : new Error(String(err))))
      }
    })
  }

  const pickBestPage = (): TargetInfo | null => {
    const pages = [...targets.values()].filter(t => t.type === 'page')
    if (!pages.length) return null
    const nonBlank = pages.filter(t => t.url && t.url !== 'about:blank')
    const pool = nonBlank.length ? nonBlank : pages
    return pool[pool.length - 1] ?? null
  }

  const applyViewport = async (sid: string) => {
    if (!fit) return
    await call('Emulation.setDeviceMetricsOverride', {
      width: fit.cssWidth,
      height: fit.cssHeight,
      deviceScaleFactor: fit.deviceScaleFactor,
      mobile: fit.mobile,
    }, sid).catch(() => {})
    const wasMobile = emulatedMobile && emulatedSessionId === sid
    deviceScaleFactor = fit.deviceScaleFactor
    emulatedSessionId = sid
    emulatedMobile = fit.mobile
    if (fit.mobile) await zoomToFit(sid, fit.cssWidth)
    else if (wasMobile) await call('Emulation.setPageScaleFactor', { pageScaleFactor: 1 }, sid).catch(() => {})
  }

  // A page with no phone layout is laid out 980 wide and zoomed out to fit. When the phone size is applied twice in
  // quick succession (a page opened for a window that takes it over at once), Chrome can end on twice that zoom, so
  // only the left part shows. Put it back to the viewer's width. A page with a phone layout already fits.
  const zoomToFit = async (sid: string, viewerCssWidth: number) => {
    const res = await call<{ result?: { value?: { layoutWidth?: unknown; scale?: unknown } } }>(
      'Runtime.evaluate',
      { expression: PAGE_LAYOUT_JS, returnByValue: true },
      sid,
    ).catch(() => null)
    const v = res?.result?.value
    const scale = fitPageScale(viewerCssWidth, Number(v?.layoutWidth), Number(v?.scale))
    if (scale === null || closed || closing || activeSessionId !== sid) return
    await call('Emulation.setPageScaleFactor', { pageScaleFactor: scale }, sid).catch(() => {})
  }

  /** Give the page back its own size, so the agent's screenshots and layout are as they were. */
  const clearViewport = async (sid: string | null) => {
    if (!sid || emulatedSessionId !== sid) return
    emulatedSessionId = null
    const cleared = call('Emulation.setDeviceMetricsOverride', PAGE_DEFAULT_METRICS, sid).catch(() => {})
    // Sent straight after, not after the answer: on close the detach follows these on the same socket.
    const unzoomed = emulatedMobile ? call('Emulation.setPageScaleFactor', { pageScaleFactor: 1 }, sid).catch(() => {}) : null
    emulatedMobile = false
    await cleared
    await unzoomed
  }

  const emitMeta = (url: string, title: string) => {
    const safeTitle = title === NOT_A_WEB_PAGE ? '' : title
    const next = presentMeta(url, safeTitle)
    if (currentMeta.url === next.url && currentMeta.title === next.title) return
    currentMeta = next
    opts.onMeta(currentMeta)
  }

  const attachToPage = async (target: TargetInfo) => {
    if (closed) return
    if (activeTargetId === target.targetId && activeSessionId) return
    if (activeSessionId) {
      await call('Page.stopScreencast', {}, activeSessionId).catch(() => {})
      await clearViewport(activeSessionId)
      await call('Target.detachFromTarget', { sessionId: activeSessionId }).catch(() => {})
      activeSessionId = null
      activeTargetId = null
    }
    const res = await call<{ sessionId: string }>('Target.attachToTarget', { targetId: target.targetId, flatten: true })
    if (closed) return
    activeTargetId = target.targetId
    activeSessionId = res.sessionId
    lastFrameData = null
    emitMeta(target.url ?? '', target.title ?? '')
    await call('Page.enable', {}, activeSessionId).catch(() => {})
    const evaluated = await call<{ result?: { value?: unknown } }>(
      'Runtime.evaluate',
      { expression: 'window.devicePixelRatio', returnByValue: true },
      activeSessionId,
    ).catch(() => null)
    const dpr = Number(evaluated?.result?.value)
    if (Number.isFinite(dpr) && dpr > 0) deviceScaleFactor = dpr
    await applyViewport(activeSessionId)
    await call(
      'Page.startScreencast',
      { format: 'jpeg', quality, maxWidth, maxHeight, everyNthFrame: 1 },
      activeSessionId,
    )
  }

  const cancelStill = () => {
    if (stillTimer === null) return
    cancelSchedule(stillTimer)
    stillTimer = null
  }

  /** Once the page has been still for a moment, take one PNG at the current device metrics. A new frame cancels it. */
  const armStill = () => {
    cancelStill()
    if (stillAfter <= 0 || closed || closing || !activeSessionId) return
    const sid = activeSessionId
    const at = frameCount
    stillTimer = schedule(() => {
      stillTimer = null
      if (closed || activeSessionId !== sid || frameCount !== at) return
      capturing++
      void call<{ data?: string }>('Page.captureScreenshot', { format: 'png' }, sid).finally(() => {
        capturing--
        captureDoneAt = now()
      }).then(res => {
        if (closed || activeSessionId !== sid || frameCount !== at || typeof res?.data !== 'string') return
        opts.onFrame(Uint8Array.from(Buffer.from(res.data, 'base64')), { lossless: true })
      }).catch(() => {})
    }, stillDelay)
  }

  const cleanup = () => {
    if (closed) return
    closed = true
    cancelStill()
    if (ackTimer !== null) {
      cancelSchedule(ackTimer)
      ackTimer = null
    }
    for (const p of [...pending.values()]) p.reject(new Error('CDP transport closed'))
    pending.clear()
    opts.onClose?.()
  }

  transport.onClose(cleanup)

  transport.onMessage(raw => {
    let msg: { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message?: string }; sessionId?: string }
    try {
      msg = JSON.parse(raw) as typeof msg
    } catch {
      return
    }
    if (typeof msg.id === 'number') {
      const p = pending.get(msg.id)
      if (!p) return
      pending.delete(msg.id)
      if (msg.error) p.reject(new Error(msg.error.message ?? 'CDP error'))
      else p.resolve(msg.result)
      return
    }
    if (!msg.method) return
    const params = msg.params ?? {}

    if (msg.method === 'Target.targetCreated') {
      const info = params.targetInfo as TargetInfo | undefined
      if (info?.targetId) {
        targets.set(info.targetId, info)
        if (info.type === 'page' && (!activeTargetId || info.url !== 'about:blank')) {
          void attachToPage(info).catch(err => opts.log?.(`cdp: attach error: ${err instanceof Error ? err.message : String(err)}`))
        }
      }
    } else if (msg.method === 'Target.targetInfoChanged') {
      const info = params.targetInfo as TargetInfo | undefined
      if (info?.targetId) {
        targets.set(info.targetId, info)
        if (info.targetId === activeTargetId) emitMeta(info.url ?? '', info.title ?? '')
      }
    } else if (msg.method === 'Target.targetDestroyed') {
      const targetId = params.targetId as string | undefined
      if (targetId) {
        targets.delete(targetId)
        if (targetId === activeTargetId) {
          activeTargetId = null
          activeSessionId = null
          const next = pickBestPage()
          if (next) void attachToPage(next).catch(() => {})
          else emitMeta('', '')
        }
      }
    } else if (msg.method === 'Page.frameNavigated' && msg.sessionId === activeSessionId) {
      const frame = params.frame as { url?: string; parentId?: string } | undefined
      if (frame && !frame.parentId && typeof frame.url === 'string') emitMeta(frame.url, currentMeta.title)
    } else if (msg.method === 'Page.navigatedWithinDocument' && msg.sessionId === activeSessionId) {
      if (typeof params.url === 'string') emitMeta(params.url, currentMeta.title)
    } else if (msg.method === 'Page.javascriptDialogOpening' && msg.sessionId === activeSessionId) {
      const message = typeof params.message === 'string' ? params.message : ''
      // Accept an alert (its only button). Dismiss confirm, prompt, and beforeunload.
      const accept = params.type === 'alert'
      opts.onDialog?.(message)
      void call('Page.handleJavaScriptDialog', { accept }, activeSessionId).catch(() => {})
    } else if (msg.method === 'Page.screencastFrame' && msg.sessionId === activeSessionId) {
      const data = params.data as string | undefined
      const frameSessionId = params.sessionId as number | undefined
      if (typeof data === 'string') {
        const bytes = Uint8Array.from(Buffer.from(data, 'base64'))
        // Taking the PNG makes Chrome send the same picture again. That is not a change: it must
        // not drop the PNG or start the wait over, or a still page is captured forever.
        const unchanged = data === lastFrameData
        if (!unchanged) {
          lastFrameData = data
          // A different frame around a PNG may still be its echo: wait longer each time, up to a cap.
          stillDelay = capturing > 0 || now() - captureDoneAt < STILL_ECHO_MS ? Math.min(stillDelay * 2, stillAfter * 8) : stillAfter
          frameCount++
          opts.onFrame(bytes, { lossless: false })
          armStill()
        }
        const size = jpegSize(bytes)
        if (size) {
          const info = viewportFromScreencast({
            metadata: params.metadata,
            frameWidth: size.width,
            frameHeight: size.height,
            deviceScaleFactor,
            cssWidth: fit?.cssWidth,
          })
          if (info) opts.onFrameInfo?.(info)
        }
      }
      if (typeof frameSessionId === 'number' && activeSessionId) {
        const sid = activeSessionId
        const elapsed = now() - lastFrameAt
        const delay = Math.max(0, minInterval - elapsed)
        lastFrameAt = now() + delay
        const ack = () => {
          ackTimer = null
          if (!closed && activeSessionId === sid) {
            void call('Page.screencastFrameAck', { sessionId: frameSessionId }, sid).catch(() => {})
          }
        }
        if (delay <= 0) ack()
        else {
          if (ackTimer !== null) cancelSchedule(ackTimer)
          ackTimer = schedule(ack, delay)
        }
      }
    }
  })

  await call('Target.setDiscoverTargets', { discover: true })
  const list = await call<{ targetInfos: TargetInfo[] }>('Target.getTargets')
  for (const t of list.targetInfos ?? []) targets.set(t.targetId, t)
  const initial = pickBestPage()
  if (initial) await attachToPage(initial)

  const historyStep = (direction: -1 | 1): Promise<ControlResult> => withSession(async sid => {
    const hist = await call<{ currentIndex?: number; entries?: { id?: number }[] }>('Page.getNavigationHistory', {}, sid)
    const entries = hist?.entries ?? []
    const next = (hist?.currentIndex ?? 0) + direction
    const entry = next >= 0 ? entries[next] : undefined
    if (!entry || typeof entry.id !== 'number') {
      return { ok: false, error: direction < 0 ? 'No page to go back to.' : 'No page to go forward to.' }
    }
    await call('Page.navigateToHistoryEntry', { entryId: entry.id }, sid)
    return { ok: true }
  })

  return {
    setMinFrameInterval: (ms: number) => { if (Number.isFinite(ms) && ms >= 0) minInterval = ms },
    meta: () => currentMeta,
    async navigate(url: string) {
      const checked = checkNavigateUrl(url)
      if (!checked.ok) return checked
      return withSession(async sid => {
        const res = await call<{ errorText?: string }>('Page.navigate', { url: checked.url }, sid)
        if (res?.errorText) return { ok: false, error: res.errorText }
        return { ok: true, url: checked.url }
      })
    },
    back: () => historyStep(-1),
    forward: () => historyStep(1),
    reload: () => withSession(async sid => {
      await call('Page.reload', {}, sid)
      return { ok: true }
    }),
    mouse: ev => withSession(async sid => {
      const params: Record<string, unknown> = { type: ev.type, x: ev.x, y: ev.y }
      if (ev.type === 'mouseWheel') {
        params.deltaX = ev.deltaX ?? 0
        params.deltaY = ev.deltaY ?? 0
      } else if (ev.type === 'mousePressed') {
        buttonsDown = 1
        params.button = 'left'
        params.buttons = buttonsDown
        params.clickCount = 1
      } else if (ev.type === 'mouseReleased') {
        buttonsDown = 0
        params.button = 'left'
        params.buttons = 0
        params.clickCount = 1
      } else {
        // A move with the button held is a drag: say so, or the page sees a hover and never selects or drags.
        params.button = buttonsDown ? 'left' : 'none'
        params.buttons = buttonsDown
      }
      await call('Input.dispatchMouseEvent', params, sid)
      return { ok: true }
    }),
    key: ev => withSession(async sid => {
      const params: Record<string, unknown> = {
        type: ev.type,
        key: ev.key,
        code: ev.code,
        modifiers: ev.modifiers ?? 0,
      }
      if (typeof ev.keyCode === 'number') {
        params.windowsVirtualKeyCode = ev.keyCode
        params.nativeVirtualKeyCode = ev.keyCode
      }
      if (ev.text) params.text = ev.text
      await call('Input.dispatchKeyEvent', params, sid)
      return { ok: true }
    }),
    insertText: text => withSession(async sid => {
      await call('Input.insertText', { text }, sid)
      return { ok: true }
    }),
    async editableFocused() {
      const sid = activeSessionId
      if (closed || !sid) return false
      const res = await call<{ result?: { value?: unknown } }>(
        'Runtime.evaluate',
        { expression: EDITABLE_FOCUSED_JS, returnByValue: true },
        sid,
      ).catch(() => null)
      return res?.result?.value === true
    },
    async evaluate(expression: string) {
      const sid = activeSessionId
      if (closed || !sid) return null
      const res = await call<{ result?: { value?: unknown } }>(
        'Runtime.evaluate',
        { expression, returnByValue: true },
        sid,
      ).catch(() => null)
      return res?.result?.value ?? null
    },
    async resize(width: number, height: number, scale = 1) {
      const next = fitViewer({ width, height, scale })
      if (!next) return
      if (fit && fit.cssWidth === next.cssWidth && fit.cssHeight === next.cssHeight && fit.deviceScaleFactor === next.deviceScaleFactor) return
      fit = next
      maxWidth = clampDim(next.maxWidth, 240, MAX_DEVICE_W, maxWidth)
      maxHeight = clampDim(next.maxHeight, 180, MAX_DEVICE_H, maxHeight)
      const sid = activeSessionId
      if (!closed && sid) {
        await applyViewport(sid)
        lastFrameData = null
        await call(
          'Page.startScreencast',
          { format: 'jpeg', quality, maxWidth, maxHeight, everyNthFrame: 1 },
          sid,
        ).catch(() => {})
      }
    },
    close() {
      if (closed || closing) return
      cancelStill()
      const sid = activeSessionId
      const finish = () => {
        cleanup()
        transport.close()
      }
      if (!sid) {
        finish()
        return
      }
      // Detach first. Chrome treats every pipe client as one connection, so closing the
      // socket alone leaves the target attached. Keep the socket open until Chrome has
      // answered (or a short time has passed), so the detach is not cut off by the close.
      closing = true
      let done = false
      const once = () => {
        if (done) return
        done = true
        if (timer !== null) cancelSchedule(timer)
        finish()
      }
      let timer: unknown = schedule(once, DETACH_WAIT_MS)
      // Put the page's size back before letting go (the agent keeps using this browser).
      // The commands go out in this order on one socket, and Chrome answers them in order.
      void Promise.allSettled([
        call('Page.stopScreencast', {}, sid),
        clearViewport(sid),
        call('Target.detachFromTarget', { sessionId: sid }),
      ]).then(once)
    },
  }
}

/** Check whether another CDP client is attached to a target without attaching the probe itself. */
export async function hasAttachedCdpClient(
  wsEndpoint: string,
  connect: CdpConnector = defaultCdpConnector,
): Promise<boolean> {
  let transport: CdpTransport | undefined
  let done = false
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const probe = connect(wsEndpoint).then(socket => {
      if (done) {
        socket.close()
        return false
      }
      transport = socket
      return new Promise<boolean>(resolve => {
        socket.onClose(() => resolve(false))
        socket.onMessage(raw => {
          try {
            const msg = JSON.parse(raw) as { id?: number; result?: { targetInfos?: TargetInfo[] } }
            if (msg.id === 1) resolve(msg.result?.targetInfos?.some(t => t.attached === true) ?? false)
          } catch { /* ignore unrelated or malformed messages */ }
        })
        socket.send(JSON.stringify({ id: 1, method: 'Target.getTargets' }))
      })
    })
    const deadline = new Promise<false>(resolve => {
      timer = setTimeout(() => resolve(false), 2_000)
      timer.unref?.()
    })
    return await Promise.race([probe, deadline])
  } catch {
    return false
  } finally {
    done = true
    clearTimeout(timer)
    transport?.close()
  }
}
