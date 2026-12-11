// Owner-only live view WebSocket (/ws/browser/<bot>): attaches CDP Page.startScreencast
// to the agent's running headless browser and relays JPEG frames + URL/title state.
// The same socket carries owner controls (navigate, back/forward/reload, pointer, keys).
// Every control message re-checks that the session is still a full-access owner.
// Input is ignored until that viewer has taken over. Take-over ends on Hand back,
// when that viewer disconnects, or after an idle timeout.

import type { ServerWebSocket } from 'bun'
import type { AgentBrowserManager } from '../lib/browser/agent-browser.ts'
import {
  BROWSER_NOT_RUNNING,
  mapPointerToViewport,
  mapWheelDelta,
  OWNER_CONTROL_IDLE_MS,
  OWNER_ONLY_INPUT,
  POINT_OUTSIDE,
  TAKE_OVER_FIRST,
  TAKEN_BY_OTHER_WINDOW,
  WAITING_FOR_FRAME,
  type ViewportFrame,
} from '../lib/browser/controls.ts'
import {
  clampViewerSize,
  startScreencastSession,
  type CdpConnector,
  type ScreencastMeta,
  type ScreencastSession,
} from '../lib/browser/cdp-screencast.ts'

export interface BrowserSocketData {
  kind: 'browser'
  bot: string
  who: string
  ip: string | null
  /** Re-checked on every control message, not only when the socket opens. Absent fails closed. */
  admitted?: () => Promise<boolean>
}

/** What the hub needs from a socket. A Bun ServerWebSocket satisfies this. */
export interface BrowserViewer {
  data: BrowserSocketData
  send: (data: string) => void
  sendBinary?: (data: Uint8Array) => void
}

/** /ws/browser/<bot> → the bot name, or null. */
export function matchBrowserWs(pathname: string): string | null {
  const m = /^\/ws\/browser\/([^/]+)$/.exec(pathname)
  if (!m) return null
  try { return decodeURIComponent(m[1]!) } catch { return null }
}

export interface BrowserHubOpts {
  manager: AgentBrowserManager
  startScreencast?: typeof startScreencastSession
  connectCdp?: CdpConnector
  log?: (line: string) => void
  now?: () => number
  schedule?: (fn: () => void, ms: number) => unknown
  cancelSchedule?: (t: unknown) => void
  controlIdleMs?: number
  /** How long a positive owner check is trusted for. Default 1500 ms. */
  admitCacheMs?: number
  /** Messages one socket may send per second before the rest are dropped. Default 200. */
  maxMessagesPerSec?: number
}

/** Inputs held while one call is in flight. Beyond this the oldest wheel/move is dropped, else the newest message. */
const MAX_PENDING_INPUT = 256

interface BotRelay {
  session: ScreencastSession | null
  starting: boolean
  meta: ScreencastMeta
  lastFrame: Uint8Array | null
  frame: ViewportFrame | null
  /** The size the active viewer reported (CSS pixels). Used to start the screencast and kept for restarts. */
  size: PageSize | null
  /** The last size any viewer reported. Kept after the viewers leave, so the agent can still read it. */
  lastViewer: PageSize | null
  /** The viewer whose size is in force: the last one to send input or a size. */
  active: BrowserViewer | null
}

/** A viewport in CSS pixels and the pixel ratio it is drawn at. */
export interface PageSize { width: number; height: number; scale: number }

/** What the agent reads about the live view. `viewport` says whose size the page has. */
export interface BrowserViewStatus {
  running: boolean
  url: string
  title: string
  ownerControlled: boolean
  viewers: number
  viewer: PageSize | null
  pinned: PageSize | null
  viewport: 'viewer' | 'pinned' | 'own'
}

interface ControlHold {
  viewer: BrowserViewer
  since: number
  lastInputAt: number
  timer: unknown
}

export type BrowserHub = ReturnType<typeof createBrowserHub>

const finite = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : Number.NaN
  return Number.isFinite(n) ? n : null
}

export function createBrowserHub(opts: BrowserHubOpts) {
  const log = opts.log ?? ((l: string) => process.stderr.write(l + '\n'))
  const startCast = opts.startScreencast ?? startScreencastSession
  const now = opts.now ?? Date.now
  const schedule = opts.schedule ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const cancelSchedule = opts.cancelSchedule ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>))
  const controlIdleMs = opts.controlIdleMs ?? OWNER_CONTROL_IDLE_MS
  const admitCacheMs = opts.admitCacheMs ?? 1_500
  const maxPerSec = opts.maxMessagesPerSec ?? 200
  /** A positive owner check, kept for a moment so a burst of moves is not a burst of gate evaluations. */
  const admitCache = new WeakMap<BrowserViewer, number>()
  const rate = new WeakMap<BrowserViewer, { windowStart: number; count: number }>()
  const viewers = new Map<string, Set<BrowserViewer>>()
  const relays = new Map<string, BotRelay>()
  const control = new Map<string, ControlHold>()
  /** One call is in flight. Further input is merged here instead of queueing behind it. */
  const inflight = new Set<string>()
  /** Input held behind the call in flight, in arrival order. Only wheel and move are ever merged. */
  const pending = new Map<string, { viewer: BrowserViewer; msg: string }[]>()
  /** A size the agent pinned. It beats every viewer's size until it is set back to follow the viewer. */
  const pins = new Map<string, PageSize>()
  /** Each viewer's own latest size, so the one that is active can be switched to. */
  const viewerSizes = new WeakMap<BrowserViewer, PageSize>()

  const clearPending = (bot: string) => {
    pending.delete(bot)
  }

  const getRelay = (bot: string): BotRelay => {
    let r = relays.get(bot)
    if (!r) {
      r = { session: null, starting: false, meta: { url: '', title: '' }, lastFrame: null, frame: null, size: null, lastViewer: null, active: null }
      relays.set(bot, r)
    }
    return r
  }

  const holding = (bot: string, viewer: BrowserViewer) => control.get(bot)?.viewer === viewer

  const sendJson = (viewer: BrowserViewer, body: unknown) => {
    try { viewer.send(JSON.stringify(body)) } catch { /* closing */ }
  }

  /** The size the page should have: the agent's pin, else the active viewer's. */
  const effective = (bot: string): PageSize | null => pins.get(bot) ?? relays.get(bot)?.size ?? null

  const applySize = async (bot: string) => {
    const r = relays.get(bot)
    const size = effective(bot)
    if (r?.session && size) await r.session.resize(size.width, size.height, size.scale)
  }

  /** This viewer is the one being watched: its size is the page's size (unless the agent pinned one). */
  const activate = (bot: string, viewer: BrowserViewer): Promise<void> | null => {
    const r = getRelay(bot)
    if (r.active === viewer) return null
    r.active = viewer
    const own = viewerSizes.get(viewer)
    if (!own) return null
    r.size = own
    r.lastViewer = own
    return applySize(bot)
  }

  const sendState = (viewer: BrowserViewer, running: boolean, meta: ScreencastMeta) => {
    const bot = viewer.data.bot
    const pinned = pins.get(bot) ?? null
    const f = running ? relays.get(bot)?.frame : null
    sendJson(viewer, {
      t: 'state',
      running,
      url: meta.url,
      title: meta.title,
      controlling: holding(bot, viewer),
      // The page's own size in CSS pixels: the picture is drawn from this, not from its pixel size.
      ...(f ? { page: { width: Math.round(f.deviceWidth), height: Math.round(f.deviceHeight) } } : {}),
      ...(pinned ? { pinned: { width: pinned.width, height: pinned.height, scale: pinned.scale } } : {}),
    })
  }

  const sendError = (viewer: BrowserViewer, error: string) => {
    sendJson(viewer, { t: 'error', error })
  }

  const broadcastState = (bot: string, running: boolean, meta: ScreencastMeta) => {
    const set = viewers.get(bot)
    if (!set) return
    for (const viewer of set) sendState(viewer, running, meta)
  }

  const broadcastFrame = (bot: string, frame: Uint8Array) => {
    const set = viewers.get(bot)
    if (!set) return
    for (const viewer of set) {
      try { viewer.sendBinary?.(frame) } catch { /* closing */ }
    }
  }

  const releaseControl = (bot: string, why: string) => {
    const held = control.get(bot)
    if (!held) return
    clearPending(bot)
    control.delete(bot)
    if (held.timer != null) cancelSchedule(held.timer)
    opts.manager.setOwnerControlled(bot, false)
    log(`daemon: BROWSER CONTROL ${bot} ended (${why})`)
    const running = Boolean(opts.manager.get(bot))
    broadcastState(bot, running, getRelay(bot).meta)
  }

  const armIdle = (bot: string) => {
    const held = control.get(bot)
    if (!held) return
    if (held.timer != null) cancelSchedule(held.timer)
    held.timer = schedule(() => {
      const cur = control.get(bot)
      if (!cur) return
      if (now() - cur.lastInputAt >= controlIdleMs) releaseControl(bot, 'idle')
      else armIdle(bot)
    }, controlIdleMs)
  }

  const noteInput = (bot: string) => {
    const held = control.get(bot)
    if (!held) return
    held.lastInputAt = now()
    armIdle(bot)
  }

  const takeOver = (viewer: BrowserViewer) => {
    const { bot } = viewer.data
    // A takeover that was still waiting when this viewer disconnected must not lock the agent out.
    if (!viewers.get(bot)?.has(viewer)) return
    if (!opts.manager.get(bot)) {
      sendError(viewer, BROWSER_NOT_RUNNING)
      return
    }
    const prev = control.get(bot)
    // Another window holds the browser. Taking it silently would drop that window's input
    // with a generic error, so that window must hand back (or idle out) first.
    if (prev && prev.viewer !== viewer && viewers.get(bot)?.has(prev.viewer)) {
      sendError(viewer, TAKEN_BY_OTHER_WINDOW)
      return
    }
    if (prev?.timer != null) cancelSchedule(prev.timer)
    const held: ControlHold = { viewer, since: now(), lastInputAt: now(), timer: null }
    control.set(bot, held)
    opts.manager.setOwnerControlled(bot, true)
    armIdle(bot)
    log(`daemon: BROWSER CONTROL ${bot} taken by ${viewer.data.who}`)
    broadcastState(bot, true, getRelay(bot).meta)
  }

  const stopRelay = (bot: string) => {
    releaseControl(bot, 'browser stopped')
    const r = relays.get(bot)
    if (!r) return
    const s = r.session
    r.session = null
    r.starting = false
    r.lastFrame = null
    r.frame = null
    r.size = null
    r.meta = { url: '', title: '' }
    if (s) s.close()
  }

  const ensureRelay = async (bot: string, wsEndpoint: string) => {
    const r = getRelay(bot)
    if (r.session || r.starting) return
    const set = viewers.get(bot)
    if (!set || set.size === 0) return

    r.starting = true
    try {
      const session = await startCast({
        wsEndpoint,
        ...(effective(bot) ? { viewer: effective(bot)! } : {}),
        ...(opts.connectCdp ? { connect: opts.connectCdp } : {}),
        now,
        schedule,
        cancelSchedule,
        log,
        onFrame: bytes => {
          r.lastFrame = bytes
          opts.manager.touch(bot)
          broadcastFrame(bot, bytes)
        },
        onFrameInfo: info => {
          const was = r.frame
          r.frame = info
          if (!was || Math.round(was.deviceWidth) !== Math.round(info.deviceWidth) || Math.round(was.deviceHeight) !== Math.round(info.deviceHeight)) {
            broadcastState(bot, true, r.meta)
          }
        },
        onMeta: meta => {
          r.meta = meta
          broadcastState(bot, true, meta)
        },
        onDialog: message => {
          const clean = message.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 240)
          if (!clean) return
          const set = viewers.get(bot)
          if (!set) return
          for (const viewer of set) sendError(viewer, `The page says: ${clean}`)
        },
        onClose: () => {
          if (r.session === session) r.session = null
        },
      })
      r.starting = false
      // Viewers may have all disconnected while CDP was connecting.
      if (!viewers.get(bot)?.size) {
        session.close()
        return
      }
      r.session = session
      // A viewer may have reported its size while CDP was connecting.
      await applySize(bot)
      r.meta = session.meta()
      broadcastState(bot, true, r.meta)
    } catch (err) {
      r.starting = false
      log(`daemon: BROWSER SCREENCAST ${bot} failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  /** `fresh` skips the short cache: a takeover always re-evaluates, and fails closed. */
  const allow = async (viewer: BrowserViewer, fresh = false): Promise<boolean> => {
    const admitted = viewer.data.admitted
    if (!admitted) return false
    const at = admitCache.get(viewer)
    if (!fresh && at !== undefined && now() - at >= 0 && now() - at < admitCacheMs) return true
    let ok = false
    try { ok = Boolean(await admitted()) } catch { ok = false }
    if (ok) admitCache.set(viewer, now())
    else admitCache.delete(viewer)
    return ok
  }

  /** True when this socket is over its message budget for the current second. */
  const overRate = (viewer: BrowserViewer): boolean => {
    const t = now()
    const r = rate.get(viewer)
    if (!r || t - r.windowStart >= 1_000 || t < r.windowStart) {
      rate.set(viewer, { windowStart: t, count: 1 })
      return false
    }
    r.count++
    return r.count > maxPerSec
  }

  const displayOf = (m: Record<string, unknown>) => {
    const x = finite(m.x)
    const y = finite(m.y)
    const displayWidth = finite(m.displayWidth)
    const displayHeight = finite(m.displayHeight)
    if (x === null || y === null || displayWidth === null || displayHeight === null) return null
    return { x, y, displayWidth, displayHeight }
  }

  const handle = async (viewer: BrowserViewer, msg: string | Buffer) => {
    if (typeof msg !== 'string' || msg.length > 8192) return
    let m: Record<string, unknown>
    try { m = JSON.parse(msg) as Record<string, unknown> } catch { return }
    const { bot } = viewer.data

    if (!(await allow(viewer, m.t === 'takeover'))) {
      // A session that lost full access must not keep the agent locked out.
      if (holding(bot, viewer)) releaseControl(bot, 'no longer owner')
      sendError(viewer, OWNER_ONLY_INPUT)
      return
    }

    if (m.t === 'size') {
      const size = clampViewerSize({ width: m.width, height: m.height, scale: m.scale })
      if (!size) return
      const r = getRelay(bot)
      // The newest size wins: whoever resized last is the one being watched.
      viewerSizes.set(viewer, size)
      r.active = viewer
      r.size = size
      r.lastViewer = size
      await applySize(bot)
      return
    }

    if (m.t === 'takeover') {
      takeOver(viewer)
      return
    }

    if (m.t === 'handback') {
      if (!viewers.get(bot)?.has(viewer)) return
      if (holding(bot, viewer)) releaseControl(bot, 'handed back')
      return
    }

    if (!holding(bot, viewer)) {
      sendError(viewer, TAKE_OVER_FIRST)
      return
    }
    // Input makes this window the one being watched, so the page takes its size.
    const switched = activate(bot, viewer)
    if (switched) await switched

    const relay = getRelay(bot)
    const session = relay.session
    if (!session || !opts.manager.get(bot)) {
      sendError(viewer, BROWSER_NOT_RUNNING)
      return
    }

    const acted = async (result: { ok: boolean; error?: string }) => {
      if (!result.ok) sendError(viewer, result.error ?? 'The browser did not do that.')
      else noteInput(bot)
    }

    if (m.t === 'navigate') {
      if (typeof m.url !== 'string') return
      await acted(await session.navigate(m.url))
      return
    }
    if (m.t === 'back') {
      await acted(await session.back())
      return
    }
    if (m.t === 'forward') {
      await acted(await session.forward())
      return
    }
    if (m.t === 'reload') {
      await acted(await session.reload())
      return
    }

    if (m.t === 'pointer' || m.t === 'wheel') {
      const frame = relay.frame
      if (!frame) {
        sendError(viewer, WAITING_FOR_FRAME)
        return
      }
      const display = displayOf(m)
      if (!display) return
      const mapped = mapPointerToViewport(display, frame)
      if (!mapped) {
        sendError(viewer, POINT_OUTSIDE)
        return
      }
      if (m.t === 'wheel') {
        const deltaX = finite(m.deltaX) ?? 0
        const deltaY = finite(m.deltaY) ?? 0
        const delta = mapWheelDelta({ deltaX, deltaY, displayWidth: display.displayWidth, displayHeight: display.displayHeight }, frame)
        if (!delta) return
        await acted(await session.mouse({
          type: 'mouseWheel',
          x: mapped.x,
          y: mapped.y,
          deltaX: Math.max(-10_000, Math.min(10_000, delta.deltaX)),
          deltaY: Math.max(-10_000, Math.min(10_000, delta.deltaY)),
        }))
        return
      }
      const phase = m.phase === 'down' ? 'mousePressed' : m.phase === 'up' ? 'mouseReleased' : m.phase === 'move' ? 'mouseMoved' : null
      if (!phase) return
      await acted(await session.mouse({ type: phase, x: mapped.x, y: mapped.y }))
      return
    }

    if (m.t === 'key') {
      if ((m.type !== 'keyDown' && m.type !== 'keyUp') || typeof m.key !== 'string' || typeof m.code !== 'string') return
      if (m.key.length < 1 || m.key.length > 32 || m.code.length < 1 || m.code.length > 32) return
      const keyCode = finite(m.keyCode)
      const modifiers = finite(m.modifiers)
      await acted(await session.key({
        type: m.type,
        key: m.key,
        code: m.code,
        ...(keyCode !== null && keyCode >= 0 && keyCode <= 255 ? { keyCode: Math.round(keyCode) } : {}),
        modifiers: modifiers !== null && modifiers >= 0 && modifiers <= 15 ? Math.round(modifiers) : 0,
      }))
      return
    }

    if (m.t === 'text') {
      if (typeof m.text !== 'string' || m.text.length < 1 || m.text.length > 4_000) return
      if (m.text.includes('\0')) return
      await acted(await session.insertText(m.text))
    }
  }

  const controlKind = (msg: string | Buffer): 'takeover' | 'handback' | null => {
    if (typeof msg !== 'string' || msg.length > 8192) return null
    try {
      const m = JSON.parse(msg) as { t?: unknown }
      if (m.t === 'takeover' || m.t === 'handback') return m.t
      return null
    } catch {
      return null
    }
  }

  const coalesced = (msg: string): boolean => {
    try {
      const m = JSON.parse(msg) as { t?: unknown; phase?: unknown }
      return m.t === 'wheel' || (m.t === 'pointer' && m.phase === 'move')
    } catch {
      return false
    }
  }

  const mergeWheel = (prev: string, next: string): string => {
    try {
      const left = JSON.parse(prev) as Record<string, unknown>
      const right = JSON.parse(next) as Record<string, unknown>
      if (left.t !== 'wheel' || right.t !== 'wheel') return next
      const add = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
      right.deltaX = add(left.deltaX) + add(right.deltaX)
      right.deltaY = add(left.deltaY) + add(right.deltaY)
      return JSON.stringify(right)
    } catch {
      return next
    }
  }

  const holdInput = (bot: string, viewer: BrowserViewer, msg: string) => {
    let q = pending.get(bot)
    if (!q) {
      q = []
      pending.set(bot, q)
    }
    if (coalesced(msg)) {
      // Merge only into the newest entry, and only when it is the same kind from the same viewer,
      // so a click or key is never reordered around a move or wheel.
      const last = q[q.length - 1]
      if (last && last.viewer === viewer && coalesced(last.msg) && kindOf(last.msg) === kindOf(msg)) {
        last.msg = kindOf(msg) === 'wheel' ? mergeWheel(last.msg, msg) : msg
        return
      }
    }
    if (q.length >= MAX_PENDING_INPUT) {
      // Make room by dropping the oldest wheel/move, else the oldest press or text. A release
      // (pointer up, keyUp) is never dropped, or the page would keep a button or key held down.
      let i = q.findIndex(e => coalesced(e.msg))
      if (i < 0) i = q.findIndex(e => !isRelease(e.msg))
      if (i >= 0) q.splice(i, 1)
      else if (isRelease(msg)) q.shift()
      else return
    }
    q.push({ viewer, msg })
  }

  const isRelease = (msg: string): boolean => {
    try {
      const m = JSON.parse(msg) as { t?: unknown; phase?: unknown; type?: unknown }
      return (m.t === 'pointer' && m.phase === 'up') || (m.t === 'key' && m.type === 'keyUp')
    } catch {
      return false
    }
  }

  const kindOf = (msg: string): string => {
    try {
      const m = JSON.parse(msg) as { t?: unknown }
      return typeof m.t === 'string' ? m.t : ''
    } catch {
      return ''
    }
  }

  const takeNext = (bot: string) => {
    const q = pending.get(bot)
    const next = q?.shift()
    if (q && q.length === 0) pending.delete(bot)
    return next
  }

  const pump = (bot: string) => {
    if (inflight.has(bot)) return
    const next = takeNext(bot)
    if (!next) return
    if (!viewers.get(bot)?.has(next.viewer)) {
      pump(bot)
      return
    }
    inflight.add(bot)
    void handle(next.viewer, next.msg).catch(err => {
      log(`daemon: BROWSER CONTROL ${bot} failed: ${err instanceof Error ? err.message : String(err)}`)
    }).finally(() => {
      inflight.delete(bot)
      pump(bot)
    })
  }

  return {
    open(viewer: BrowserViewer) {
      const { bot } = viewer.data
      let set = viewers.get(bot)
      if (!set) {
        set = new Set()
        viewers.set(bot, set)
      }
      set.add(viewer)
      opts.manager.setViewerCount(bot, set.size)
      log(`daemon: BROWSER VIEW OPENED ${bot} for ${viewer.data.who} from ${viewer.data.ip ?? 'local'}`)

      const running = opts.manager.get(bot)
      const r = getRelay(bot)
      if (!running) {
        sendState(viewer, false, { url: '', title: '' })
        return Promise.resolve()
      }
      sendState(viewer, true, r.meta)
      if (r.lastFrame) {
        try { viewer.sendBinary?.(r.lastFrame) } catch { /* closing */ }
      }
      return ensureRelay(bot, running.wsEndpoint)
    },

    message(viewer: BrowserViewer, msg: string | Buffer) {
      const bot = viewer.data.bot
      const fail = (err: unknown) => {
        log(`daemon: BROWSER CONTROL ${bot} failed: ${err instanceof Error ? err.message : String(err)}`)
      }
      // Take over and hand back must not wait behind a stuck click or a pile of wheel events.
      const kind = controlKind(msg)
      if (kind !== 'handback' && overRate(viewer)) return Promise.resolve()
      if (kind) return handle(viewer, msg).catch(fail)
      if (inflight.has(bot)) {
        if (typeof msg === 'string') holdInput(bot, viewer, msg)
        return Promise.resolve()
      }
      inflight.add(bot)
      return handle(viewer, msg).catch(fail).finally(() => {
        inflight.delete(bot)
        pump(bot)
      })
    },

    close(viewer: BrowserViewer) {
      const { bot } = viewer.data
      const set = viewers.get(bot)
      if (!set || !set.delete(viewer)) return
      const q = pending.get(bot)?.filter(e => e.viewer !== viewer)
      if (q && q.length) pending.set(bot, q)
      else pending.delete(bot)
      if (holding(bot, viewer)) releaseControl(bot, 'viewer left')
      const rel = relays.get(bot)
      if (rel && rel.active === viewer) {
        // Fall back to the newest remaining window that has told us its size.
        rel.active = null
        for (const other of [...set].reverse()) {
          const own = viewerSizes.get(other)
          if (own) {
            rel.active = other
            rel.size = own
            rel.lastViewer = own
            void applySize(bot).catch(() => {})
            break
          }
        }
      }
      opts.manager.setViewerCount(bot, set.size)
      if (set.size === 0) {
        viewers.delete(bot)
        stopRelay(bot)
      }
      log(`daemon: BROWSER VIEW CLOSED ${bot} for ${viewer.data.who}`)
    },

    /** Ends owner control whose last input is older than the idle timeout. Tests drive this with an injected clock. */
    sweepControl(): string[] {
      const ended: string[] = []
      for (const [bot, held] of [...control.entries()]) {
        if (now() - held.lastInputAt >= controlIdleMs) {
          releaseControl(bot, 'idle')
          ended.push(bot)
        }
      }
      return ended
    },

    onBrowserStart(bot: string, wsEndpoint: string) {
      const set = viewers.get(bot)
      if (!set || set.size === 0) return
      broadcastState(bot, true, { url: '', title: '' })
      void ensureRelay(bot, wsEndpoint)
    },

    onBrowserStop(bot: string) {
      pins.delete(bot)
      const r = relays.get(bot)
      if (r) r.lastViewer = null
      stopRelay(bot)
      broadcastState(bot, false, { url: '', title: '' })
    },

    /**
     * Pin the page to a size (the agent chose it), or give it back to the viewer with null.
     * The size is clamped like a viewer's. It applies while a window is watching.
     */
    async setViewport(bot: string, size: { width: number; height: number; scale?: number } | null): Promise<{ ok: true; pinned: PageSize | null } | { ok: false; error: string }> {
      if (!opts.manager.get(bot)) return { ok: false, error: BROWSER_NOT_RUNNING }
      if (size === null) pins.delete(bot)
      else {
        const c = clampViewerSize(size)
        if (!c) return { ok: false, error: 'width and height must be positive numbers' }
        pins.set(bot, c)
      }
      await applySize(bot)
      broadcastState(bot, true, getRelay(bot).meta)
      return { ok: true, pinned: pins.get(bot) ?? null }
    },

    status(bot: string): BrowserViewStatus {
      const ownerControlled = opts.manager.isOwnerControlled(bot)
      const running = opts.manager.get(bot)
      const r = relays.get(bot)
      const viewer = r?.lastViewer ?? null
      const pinned = pins.get(bot) ?? null
      if (!running) return { running: false, url: '', title: '', ownerControlled: false, viewers: 0, viewer, pinned: null, viewport: 'own' }
      return {
        running: true,
        url: r?.meta.url ?? '',
        title: r?.meta.title ?? '',
        ownerControlled,
        viewers: viewers.get(bot)?.size ?? 0,
        viewer,
        pinned,
        viewport: pinned ? 'pinned' : r?.size ? 'viewer' : 'own',
      }
    },

    get viewerCount(): number {
      let n = 0
      for (const s of viewers.values()) n += s.size
      return n
    },
  }
}

/** Bun's socket is a viewer. Kept so the daemon's upgrade data and the hub agree. */
export type BrowserSocket = ServerWebSocket<BrowserSocketData>
