// Owner-only live view WebSocket (/ws/browser/<bot>): attaches CDP Page.startScreencast
// to the agent's running headless browser and relays JPEG frames + URL/title state.
// The same socket carries owner controls (navigate, back/forward/reload, pointer, keys).
// Every control message re-checks that the session is still a full-access owner.
// Input is ignored until that viewer has taken over. Take-over ends on Hand back,
// when that viewer disconnects, or after an idle timeout.

import type { ServerWebSocket } from 'bun'
import type { AgentBrowserManager } from '../lib/browser/agent-browser.ts'
import { OWNER_USING_BROWSER,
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
import { checkNoteText, parseProbe, pinsView, probeExpression, type PageNote, type Probe } from '../lib/browser/page-notes.ts'
import type { Sender } from '../lib/channels/sender.ts'
import { KIND_H264_DELTA, KIND_H264_KEY, KIND_JPEG, KIND_PNG, withKind, type AccessUnit, type FrameKind } from '../lib/browser/h264.ts'
import { createVideoEncoder, findFfmpeg, type EncoderSpawn, type VideoEncoder } from '../lib/browser/video-encoder.ts'
import {
  clampViewerSize,
  fitViewer,
  frameIntervalFor,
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
  /** Who this socket's session is, worked out from its request on the server. Goes with a note to the agent. */
  sender?: Sender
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
  /** Where ffmpeg is. A path, or null for none (the view stays on JPEG). Default: looked up once, on first need. */
  ffmpeg?: string | null
  /** Starts the ffmpeg child. Tests pass a fake. */
  spawnEncoder?: EncoderSpawn
  /** No viewer input and no new frame for this long pauses the encoder. Default 10 minutes. */
  videoIdleMs?: number
  /** Notes on the live view (lib/browser/page-notes.ts). Without it the hub answers a note with an error. */
  /** Null when this agent may be signed in to sites; else why not (an agent launched locked down never is). Absent: allowed. */
  canSignIn?: (bot: string) => Promise<string | null>
  /** The owner pressed Done: tell the agent, in the open thread, which site it is now signed in to. Nothing else. */
  signedIn?: (bot: string, site: string, thread: string, sender?: Sender) => Promise<void>
  notes?: {
    pins: (bot: string) => Promise<PageNote[]>
    add: (bot: string, input: { thread: string; text: string; probe: Probe; keepQuery: boolean }, sender?: Sender) => Promise<{ ok: true; note: PageNote } | { ok: false; error: string }>
    drop: (bot: string, n: number) => Promise<void>
  }
}

export const NOTES_OFF_SIGNING_IN = 'Notes are off while you sign in: a note would tell the agent about this page.'

/** The live video pauses after this long with no viewer input and no new frame. */
export const VIDEO_IDLE_MS = 10 * 60 * 1000
/** JPEG quality of the screencast frames: they feed the encoder, so they are kept high. */
const SCREENCAST_QUALITY = 92
/** Pictures kept for a viewer that joins: the last key and what followed it (a key comes every 120 pictures). */
const MAX_GOP = 130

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
  /** Which kind `lastFrame` is (a JPEG, or the lossless PNG). */
  lastKind: FrameKind
  /** The ffmpeg child, only while a viewer that can play video is watching and the encoder is not paused. */
  encoder: VideoEncoder | null
  /** The last key picture and the ones after it, replayed to a viewer that joins. */
  gop: AccessUnit[]
  /** The last viewer input or new frame. The idle guard measures from here. */
  activityAt: number
  idleTimer: unknown
  /** Idle for a long time: the encoder is off and the last picture stays up. Any viewer input resumes it. */
  paused: boolean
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
  const videoIdleMs = opts.videoIdleMs ?? VIDEO_IDLE_MS
  let ffmpegPath: string | null | undefined = opts.ffmpeg
  /** Viewers that said they can play video, and whether a key picture has reached them yet. */
  const videoViewers = new WeakMap<BrowserViewer, { gotKey: boolean; codec: string | null }>()
  const isVideo = (v: BrowserViewer) => videoViewers.has(v)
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

  /** Sign-in mode's site, or null. A manager without sign-in (an older fake in a test) is never in it. */
  const signingIn = (bot: string) => opts.manager.signingIn?.(bot) ?? null

  const clearPending = (bot: string) => {
    pending.delete(bot)
  }

  const getRelay = (bot: string): BotRelay => {
    let r = relays.get(bot)
    if (!r) {
      r = { session: null, starting: false, meta: { url: '', title: '' }, lastFrame: null, frame: null, size: null, lastViewer: null, active: null, lastKind: KIND_JPEG, encoder: null, gop: [], activityAt: 0, idleTimer: null, paused: false }
      relays.set(bot, r)
    }
    return r
  }

  const holding = (bot: string, viewer: BrowserViewer) => control.get(bot)?.viewer === viewer

  /** The pins last read for each agent's view, and what was last told to its viewers (so an unchanged picture says nothing). */
  const noteState = new Map<string, { pins: PageNote[]; sent: string }>()

  /** The pins as the picture shows them now: where each lands on the frame, on the page showing now. */
  const pinsMessage = (bot: string) => {
    const r = relays.get(bot)
    const st = noteState.get(bot)
    return { t: 'notes', pins: r?.frame && st ? pinsView(st.pins, r.meta.url, r.frame) : [] }
  }

  /** Tell every viewer where the pins are, when that changed (the page scrolled or changed, a pin came or went). `reload` reads the files again. */
  const refreshPins = async (bot: string, reload: boolean) => {
    if (!opts.notes) return
    let st = noteState.get(bot)
    if (!st || reload) {
      st = { pins: await opts.notes.pins(bot).catch(() => st?.pins ?? []), sent: st?.sent ?? '' }
      noteState.set(bot, st)
    }
    const msg = JSON.stringify(pinsMessage(bot))
    if (msg === st.sent) return
    st.sent = msg
    for (const v of viewers.get(bot) ?? []) { try { v.send(msg) } catch { /* closing */ } }
  }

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
      ...(signingIn(bot) ? { signingIn: signingIn(bot)!.site } : {}),
      ...(control.get(bot) && !holding(bot, viewer) ? { controlledBy: control.get(bot)!.viewer.data.who } : {}),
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

  const sendBin = (viewer: BrowserViewer, data: Uint8Array) => {
    try { viewer.sendBinary?.(data) } catch { /* closing */ }
  }

  /** A still picture (JPEG or PNG) to every viewer. A viewer playing video gets JPEGs only until its first key. */
  const broadcastFrame = (bot: string, frame: Uint8Array, kind: FrameKind) => {
    const set = viewers.get(bot)
    if (!set) return
    const msg = withKind(kind, frame)
    for (const viewer of set) {
      const v = videoViewers.get(viewer)
      if (kind === KIND_JPEG && v?.gotKey) continue
      sendBin(viewer, msg)
    }
  }

  /** One video picture to the viewers that play video. Deltas wait for a viewer's first key. */
  const sendUnit = (viewer: BrowserViewer, unit: AccessUnit) => {
    const v = videoViewers.get(viewer)
    if (!v) return
    if (unit.key) {
      if (unit.codec && unit.codec !== v.codec) {
        v.codec = unit.codec
        sendJson(viewer, { t: 'video', enabled: true, codec: unit.codec })
      }
      v.gotKey = true
      sendBin(viewer, withKind(KIND_H264_KEY, unit.data))
    } else if (v.gotKey) {
      sendBin(viewer, withKind(KIND_H264_DELTA, unit.data))
    }
  }

  const ffmpeg = (): string | null => {
    if (ffmpegPath === undefined) {
      ffmpegPath = findFfmpeg()
      if (!ffmpegPath) log('daemon: BROWSER VIDEO ffmpeg not found (PATH, /opt/homebrew/bin, /usr/local/bin, /usr/bin): the live view stays on JPEG')
    }
    return ffmpegPath
  }

  /** The stream's size: the page's viewport in CSS pixels, as asked for by the viewer or the agent's pin. */
  const encodeSize = (bot: string) => {
    const size = effective(bot)
    const fit = size ? fitViewer(size) : null
    // The stream is the frame's own size: device pixels (2x on a retina pane), not the page's CSS size.
    return fit ? { width: fit.maxWidth, height: fit.maxHeight } : null
  }

  const clearIdle = (r: BotRelay) => {
    if (r.idleTimer != null) cancelSchedule(r.idleTimer)
    r.idleTimer = null
  }

  /** Stop ffmpeg (by pid) and forget its pictures. */
  const stopEncoder = (r: BotRelay) => {
    clearIdle(r)
    r.gop = []
    const e = r.encoder
    r.encoder = null
    e?.stop()
  }

  const hasVideoViewer = (bot: string) => {
    for (const v of viewers.get(bot) ?? []) if (isVideo(v)) return true
    return false
  }

  const armIdleGuard = (bot: string, ms = videoIdleMs) => {
    const r = relays.get(bot)
    if (!r) return
    clearIdle(r)
    r.idleTimer = schedule(() => {
      r.idleTimer = null
      if (!r.encoder) return
      const left = videoIdleMs - (now() - r.activityAt)
      if (left > 0) { armIdleGuard(bot, left); return }
      r.paused = true
      stopEncoder(r)
      log(`daemon: BROWSER VIDEO ${bot} paused (no input or new picture for ${Math.round(videoIdleMs / 60_000)} min); any input resumes it`)
    }, ms)
  }

  /** Run ffmpeg exactly when a video viewer is watching a live page and the view is not paused; stop it otherwise. */
  const syncEncoder = (bot: string) => {
    const r = relays.get(bot)
    if (!r) return
    r.session?.setMinFrameInterval?.(frameIntervalFor([...(viewers.get(bot) ?? [])].filter(isVideo).length))
    const want = Boolean(r.session) && !r.paused && hasVideoViewer(bot) && Boolean(opts.manager.get(bot))
    if (!want) {
      if (r.encoder) stopEncoder(r)
      return
    }
    if (r.encoder) return
    const path = ffmpeg()
    if (!path) return
    r.encoder = createVideoEncoder({
      ffmpeg: path,
      ...(opts.spawnEncoder ? { spawn: opts.spawnEncoder } : {}),
      now,
      schedule,
      cancelSchedule,
      log,
      onRestart: () => { r.gop = [] },
      onUnit: unit => {
        r.gop = unit.key ? [unit] : [...r.gop, unit].slice(-MAX_GOP)
        for (const viewer of viewers.get(bot) ?? []) sendUnit(viewer, unit)
      },
    })
    r.activityAt = now()
    armIdleGuard(bot)
    // The picture on screen is the first one encoded, so a viewer that just asked for video gets video.
    if (r.lastFrame && r.lastKind === KIND_JPEG) r.encoder.push(r.lastFrame, encodeSize(bot))
  }

  /** The viewer did something: the idle clock restarts, and a paused encoder comes back. */
  const noteActivity = (bot: string) => {
    const r = relays.get(bot)
    if (!r) return
    r.activityAt = now()
    if (r.paused) {
      r.paused = false
      syncEncoder(bot)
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
      // In sign-in mode the window keeps the page (the owner may be away reading a code); sign-in has its own, longer limit.
      if (now() - cur.lastInputAt >= controlIdleMs && !signingIn(bot)) releaseControl(bot, 'idle')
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
    opts.manager.touchSignIn?.(bot)
    armIdle(bot)
    // The device that takes over sets the page size (fits its screen).
    const own = viewerSizes.get(viewer)
    if (own) {
      const r = getRelay(bot)
      r.active = viewer
      r.size = own
      r.lastViewer = own
      void applySize(bot).catch(() => {})
    }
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
    r.paused = false
    stopEncoder(r)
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
        quality: SCREENCAST_QUALITY,
        ...(effective(bot) ? { viewer: effective(bot)! } : {}),
        ...(opts.connectCdp ? { connect: opts.connectCdp } : {}),
        now,
        schedule,
        cancelSchedule,
        log,
        onFrame: (bytes, info) => {
          const lossless = Boolean(info?.lossless)
          r.lastFrame = bytes
          r.lastKind = lossless ? KIND_PNG : KIND_JPEG
          opts.manager.touch(bot)
          r.activityAt = now()
          broadcastFrame(bot, bytes, r.lastKind)
          if (!lossless) r.encoder?.push(bytes, encodeSize(bot))
        },
        onFrameInfo: info => {
          const was = r.frame
          r.frame = info
          if (opts.notes && noteState.get(bot)?.pins.length) void refreshPins(bot, false)
          if (!was || Math.round(was.deviceWidth) !== Math.round(info.deviceWidth) || Math.round(was.deviceHeight) !== Math.round(info.deviceHeight)) {
            broadcastState(bot, true, r.meta)
          }
        },
        onMeta: meta => {
          r.meta = meta
          broadcastState(bot, true, meta)
          if (opts.notes && noteState.get(bot)?.pins.length) void refreshPins(bot, false)
        },
        onDialog: message => {
          const clean = message.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 240)
          if (!clean) return
          const set = viewers.get(bot)
          if (!set) return
          for (const viewer of set) sendError(viewer, `The page says: ${clean}`)
        },
        onClose: () => {
          if (r.session === session) {
            r.session = null
            syncEncoder(bot)
          }
        },
      })
      r.starting = false
      // Viewers may have all disconnected while CDP was connecting.
      if (!viewers.get(bot)?.size) {
        session.close()
        return
      }
      r.session = session
      syncEncoder(bot)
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

    if (!(await allow(viewer, m.t === 'takeover' || m.t === 'signin' || m.t === 'signin-done'))) {
      // A session that lost full access must not keep the agent locked out.
      if (holding(bot, viewer)) releaseControl(bot, 'no longer owner')
      sendError(viewer, OWNER_ONLY_INPUT)
      return
    }

    if (m.t === 'caps') {
      if (!viewers.get(bot)?.has(viewer)) return
      if (m.video === true) {
        if (ffmpeg()) {
          videoViewers.set(viewer, { gotKey: false, codec: null })
          sendJson(viewer, { t: 'video', enabled: true })
          // Catch up on what is already encoded: the last key and the pictures after it.
          for (const unit of getRelay(bot).gop) sendUnit(viewer, unit)
        } else {
          videoViewers.delete(viewer)
          sendJson(viewer, { t: 'video', enabled: false })
        }
      } else {
        videoViewers.delete(viewer)
      }
      noteActivity(bot)
      syncEncoder(bot)
      return
    }

    if (m.t === 'size') {
      const size = clampViewerSize({ width: m.width, height: m.height, scale: m.scale })
      if (!size) return
      const r = getRelay(bot)
      // One browser, one page size: only the device that has taken over sets it. Others keep theirs for later.
      viewerSizes.set(viewer, size)
      if (!holding(bot, viewer)) return
      r.active = viewer
      r.size = size
      r.lastViewer = size
      await applySize(bot)
      return
    }

    if (m.t === 'takeover') {
      // A phone sends the size it will have once full screen, so the page is resized once, to that size.
      const size = m.width === undefined ? null : clampViewerSize({ width: m.width, height: m.height, scale: m.scale })
      if (size) viewerSizes.set(viewer, size)
      takeOver(viewer)
      return
    }

    if (m.t === 'notes') {
      // Watching is enough to see the pins. This also reads the agent's resolved notes again.
      if (!opts.notes || !viewers.get(bot)?.has(viewer)) return
      const st = noteState.get(bot)
      noteState.set(bot, { pins: await opts.notes.pins(bot).catch(() => st?.pins ?? []), sent: st?.sent ?? '' })
      sendJson(viewer, pinsMessage(bot))
      return
    }

    if (m.t === 'handback') {
      if (!viewers.get(bot)?.has(viewer)) return
      if (holding(bot, viewer)) releaseControl(bot, 'handed back')
      return
    }

    // Sign-in mode (lib/browser/agent-browser.ts beginSignIn): the agent's browser is closed and a clean one opens the
    // address for this window. Nothing of it reaches the agent until Done, and then only the site's name.
    if (m.t === 'signin') {
      if (!viewers.get(bot)?.has(viewer) || typeof m.url !== 'string' || m.url.length > 2048) return
      const why = opts.canSignIn ? await opts.canSignIn(bot).catch(() => 'Could not check this agent.') : null
      if (why) {
        sendError(viewer, why)
        return
      }
      const begun = await opts.manager.beginSignIn(bot, m.url)
      if (!begun.ok) {
        sendError(viewer, begun.error)
        return
      }
      if (!viewers.get(bot)?.has(viewer)) return
      const size = m.width === undefined ? null : clampViewerSize({ width: m.width, height: m.height, scale: m.scale })
      if (size) viewerSizes.set(viewer, size)
      takeOver(viewer)
      return
    }
    if (m.t === 'signin-done' || m.t === 'signin-cancel') {
      if (!viewers.get(bot)?.has(viewer) || !signingIn(bot)) return
      const ended = await opts.manager.endSignIn(bot, m.t === 'signin-done' ? 'done' : 'cancel').catch(err => {
        sendError(viewer, err instanceof Error ? err.message : String(err))
        return null
      })
      if (!ended || m.t !== 'signin-done') return
      const thread = typeof m.thread === 'string' ? m.thread.trim() : ''
      if (thread && thread.length <= 64 && opts.signedIn) {
        await opts.signedIn(bot, ended.site, thread, viewer.data.sender).catch(err => log(`daemon: BROWSER SIGN-IN ${bot}: could not tell the agent: ${err instanceof Error ? err.message : String(err)}`))
      }
      return
    }

    if (!holding(bot, viewer)) {
      sendError(viewer, TAKE_OVER_FIRST)
      return
    }
    opts.manager.touchSignIn?.(bot)
    // A note goes to the agent with the page's address and what is under the point: never in sign-in mode.
    if ((m.t === 'note' || m.t === 'unnote') && signingIn(bot)) {
      sendError(viewer, NOTES_OFF_SIGNING_IN)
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
      const done = await session.mouse({ type: phase, x: mapped.x, y: mapped.y })
      await acted(done)
      // After a tap, say whether the page now has a text field in focus: the phone opens its keyboard only then.
      if (done.ok && m.phase === 'up') sendJson(viewer, { t: 'focus', editable: await session.editableFocused() })
      return
    }

    // Notes: the same door as the clicks above. The viewer has taken over (so it is the owner, checked just now).
    if (m.t === 'note' || m.t === 'unnote') {
      if (!opts.notes) {
        sendError(viewer, 'Notes are not available.')
        return
      }
      if (m.t === 'unnote') {
        const n = finite(m.n)
        if (n === null || !Number.isInteger(n)) return
        await opts.notes.drop(bot, n)
        await refreshPins(bot, true)
        return
      }
      const frame = relay.frame
      if (!frame) {
        sendError(viewer, WAITING_FOR_FRAME)
        return
      }
      const display = displayOf(m)
      // The same mapping a tap goes through, so the note's point is the point a tap there would hit.
      const mapped = display ? mapPointerToViewport(display, frame) : null
      if (!mapped) {
        sendError(viewer, POINT_OUTSIDE)
        return
      }
      const text = checkNoteText(m.text)
      if (!text.ok) {
        sendError(viewer, text.error)
        return
      }
      const thread = typeof m.thread === 'string' ? m.thread.trim() : ''
      if (!thread || thread.length > 64) {
        sendError(viewer, 'Open a chat with the agent to send it a note.')
        return
      }
      if (!session.evaluate) {
        sendError(viewer, BROWSER_NOT_RUNNING)
        return
      }
      const probe = parseProbe(await session.evaluate(probeExpression(mapped.x, mapped.y)).catch(() => null))
      if (probe) { probe.x = mapped.x; probe.y = mapped.y }
      if (!probe) {
        sendError(viewer, 'The page did not answer.')
        return
      }
      const done = await opts.notes.add(bot, { thread, text: text.text, probe, keepQuery: m.keepQuery === true }, viewer.data.sender)
      if (!done.ok) {
        sendError(viewer, done.error)
        return
      }
      noteInput(bot)
      sendJson(viewer, { t: 'noted', n: done.note.n })
      await refreshPins(bot, true)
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
      if (r.lastFrame) sendBin(viewer, withKind(r.lastKind, r.lastFrame))
      if (opts.notes) void refreshPins(bot, true).then(() => sendJson(viewer, pinsMessage(bot)))
      return ensureRelay(bot, running.wsEndpoint)
    },

    message(viewer: BrowserViewer, msg: string | Buffer) {
      const bot = viewer.data.bot
      const fail = (err: unknown) => {
        log(`daemon: BROWSER CONTROL ${bot} failed: ${err instanceof Error ? err.message : String(err)}`)
      }
      // Take over and hand back must not wait behind a stuck click or a pile of wheel events.
      noteActivity(bot)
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
        // The page keeps its size; only a device that takes over changes it.
        rel.active = null
      }
      opts.manager.setViewerCount(bot, set.size)
      if (set.size === 0) {
        viewers.delete(bot)
        stopRelay(bot)
      } else {
        syncEncoder(bot)
      }
      log(`daemon: BROWSER VIEW CLOSED ${bot} for ${viewer.data.who}`)
    },

    /** The daemon is going down: end every live view, which kills every ffmpeg child. */
    shutdown() {
      for (const bot of [...relays.keys()]) stopRelay(bot)
    },

    /** Ends owner control whose last input is older than the idle timeout. Tests drive this with an injected clock. */
    sweepControl(): string[] {
      const ended: string[] = []
      for (const [bot, held] of [...control.entries()]) {
        if (now() - held.lastInputAt >= controlIdleMs && !signingIn(bot)) {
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

    /** Sign-in mode ended (Done, Cancel, idle, or its browser stopped): every window hears which, and the site. */
    onSignInEnd(bot: string, site: string, how: string) {
      for (const viewer of viewers.get(bot) ?? []) sendJson(viewer, { t: 'signin-ended', site, how })
      broadcastState(bot, Boolean(opts.manager.get(bot)), getRelay(bot).meta)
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
      if (opts.manager.isPrivate?.(bot)) return { ok: false, error: OWNER_USING_BROWSER }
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

    /** `forAgent`: what the agent itself may read. In sign-in mode that is not the page's address or title. */
    status(bot: string, o: { forAgent?: boolean } = {}): BrowserViewStatus {
      const ownerControlled = opts.manager.isOwnerControlled(bot)
      const running = opts.manager.get(bot)
      const r = o.forAgent && opts.manager.isPrivate?.(bot) ? undefined : relays.get(bot)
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
