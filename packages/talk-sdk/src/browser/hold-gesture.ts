// THE HOLD GESTURE: what a finger (or the space bar) does to a hold-to-talk recording, as the
// Telegram-style recording bar needs it. No DOM, no React: pointer positions in, actions out, and
// a clock that is handed in, so every step is tested without a screen.
//
//   idle ──down──▶ holding ──drag away sideways past CANCEL_DRAG_PX──▶ armed-cancel
//                    │  ▲                                                  │
//                    │  └──────────── drag back (a little less) ───────────┘
//                    │
//                    ├──drag up past LOCK_DRAG_PX──▶ locked   (the finger can lift: it goes on)
//                    │
//   release: holding ▶ sent (stop)   armed-cancel ▶ cancelled (cancel)   locked ▶ nothing
//   locked:  Send ▶ sent (stop)      Cancel ▶ cancelled (cancel)
//   Escape (held, armed or locked) ▶ cancelled        page hidden ▶ cancel, quietly
//   pointercancel ▶ as a release that never cancels (what the button always did)
//
// The machine says what to do (`start`, `stop`, `cancel`); the page does it (hold-to-talk's own
// talk.start/stop/cancel). It never decides what is sent: a recording that was not cancelled goes
// the way it always went, with its too-short check and its tail.

/** Dragged this far sideways (either way) and let go: cancelled. The button shows it is armed. */
export const CANCEL_DRAG_PX = 80
/** Dragged this far up and the recording is locked. */
export const LOCK_DRAG_PX = 80
/** An armed cancel is taken back after this much less than CANCEL_DRAG_PX, so a finger on the line does not flicker. */
export const DRAG_HYSTERESIS_PX = 8
/** "Cancelled" stays on the bar this long. */
export const CANCELLED_FLASH_MS = 1200

export type GesturePhase = 'idle' | 'holding' | 'armed-cancel' | 'locked' | 'sent' | 'cancelled'
export interface Point { x: number; y: number }

export interface GestureState {
  phase: GesturePhase
  /** Where the finger went down; null for a key (nothing to drag). */
  origin: Point | null
  /** How far the finger is from there (px, + = right / down). */
  dx: number
  dy: number
  /** When the recorder began (for the timer); null until it has. */
  startedAt: number | null
}

export type GestureEvent =
  | { type: 'down'; at: Point | null }
  | { type: 'move'; at: Point }
  /** The recorder is running now: the timer starts here (not at the press, as the mic may take a moment to open). */
  | { type: 'recording'; t: number }
  | { type: 'up' }
  /** pointercancel: the browser took the pointer away. */
  | { type: 'abort' }
  | { type: 'hidden' }
  | { type: 'escape' }
  /** The Send button of a locked recording. */
  | { type: 'send' }
  /** The Cancel button of a locked recording. */
  | { type: 'cancel' }
  /** The recording ended by itself (its limit, a lost mic). */
  | { type: 'ended' }
  | { type: 'reset' }

export type GestureAction = 'start' | 'stop' | 'cancel' | null

export const IDLE: GestureState = { phase: 'idle', origin: null, dx: 0, dy: 0, startedAt: null }
const ACTIVE = new Set<GesturePhase>(['holding', 'armed-cancel', 'locked'])
export const isActive = (p: GesturePhase): boolean => ACTIVE.has(p)

/** What a drag of (dx, dy) means from `from` (the hysteresis makes an armed cancel a little harder to lose). */
export function classifyDrag(from: GesturePhase, dx: number, dy: number): 'holding' | 'armed-cancel' | 'locked' {
  const up = -dy, across = Math.abs(dx)
  if (up >= LOCK_DRAG_PX && up > across) return 'locked'
  const need = from === 'armed-cancel' ? CANCEL_DRAG_PX - DRAG_HYSTERESIS_PX : CANCEL_DRAG_PX
  return across >= need && across >= Math.abs(dy) ? 'armed-cancel' : 'holding'
}

const done = (s: GestureState, phase: GesturePhase, action: GestureAction) => ({ state: { ...s, phase }, action })
const same = (s: GestureState) => ({ state: s, action: null as GestureAction })

/** One step. Pure: a new state and what to do about it. */
export function gestureStep(s: GestureState, e: GestureEvent): { state: GestureState; action: GestureAction } {
  const p = s.phase
  switch (e.type) {
    case 'down':
      if (isActive(p)) return same(s)
      return { state: { phase: 'holding', origin: e.at, dx: 0, dy: 0, startedAt: null }, action: 'start' }
    case 'move': {
      if ((p !== 'holding' && p !== 'armed-cancel') || !s.origin) return same(s)
      const dx = e.at.x - s.origin.x, dy = e.at.y - s.origin.y
      const phase = classifyDrag(p, dx, dy)
      return { state: { ...s, phase, dx, dy }, action: null }
    }
    case 'recording':
      return isActive(p) && s.startedAt === null ? { state: { ...s, startedAt: e.t }, action: null } : same(s)
    case 'up':
      if (p === 'holding') return done(s, 'sent', 'stop')
      if (p === 'armed-cancel') return done(s, 'cancelled', 'cancel')
      return same(s)
    case 'abort':
      return p === 'holding' || p === 'armed-cancel' ? done(s, 'sent', 'stop') : same(s)
    case 'hidden':
      return isActive(p) ? { state: IDLE, action: 'cancel' } : same(s)
    case 'escape':
      return isActive(p) ? done(s, 'cancelled', 'cancel') : same(s)
    case 'send':
      return p === 'locked' ? done(s, 'sent', 'stop') : same(s)
    case 'cancel':
      return p === 'locked' ? done(s, 'cancelled', 'cancel') : same(s)
    case 'ended':
      return isActive(p) ? { state: IDLE, action: null } : same(s)
    case 'reset':
      return p === 'idle' ? same(s) : { state: IDLE, action: null }
  }
}

/**
 * HOLD TO TALK INSIDE LIVE (live.hold / live.release, live.ts HOLD TO TALK): the same press, with
 * no recording bar. Every way a hold can end lets go of it and SENDS (release(), whose turn is
 * sent only if somebody spoke in it, and is a tap if it was let go too soon): the finger lifting
 * anywhere (`up`), the browser taking the pointer (`abort`), the page hidden (`hidden`) or the
 * window losing focus (`blur`), as nobody can be holding through those. Only Escape throws it away.
 * `latch` (useHoldToTalk's one-button toggle): a finger or key let go (`up`) asks the kit to latch
 * a tap (live.release({ latch: true }), live.ts LATCHED); nothing else ever latches.
 */
export type LiveHoldEnd = 'up' | 'abort' | 'hidden' | 'blur' | 'escape'
export function liveHoldRelease(e: LiveHoldEnd, latch = false): { send: boolean; latch?: true } {
  // (`latch`, the one-button toggle: only a finger or a key let go on purpose latches a tap.)
  return latch && e === 'up' ? { send: true, latch: true } : { send: e !== 'escape' }
}

/** 0:03, 1:05, 12:00 (whole seconds, never negative). */
export function timerText(ms: number): string {
  const total = Math.floor(Math.max(0, Number.isFinite(ms) ? ms : 0) / 1000)
  const s = total % 60
  return `${Math.floor(total / 60)}:${s < 10 ? '0' : ''}${s}`
}

/** What a page draws. */
export interface GestureView {
  phase: GesturePhase
  /** A recording is held, armed or locked: the bar is up. */
  active: boolean
  armed: boolean
  locked: boolean
  /** "Cancelled" is on show. */
  cancelled: boolean
  elapsedMs: number
  /** `m:ss` of elapsedMs. */
  time: string
  /** How far the finger is from where it went down (for drawing the slide). */
  dx: number
  dy: number
  /** There is a finger to drag (not the space bar). */
  draggable: boolean
}

export interface HoldGestureDeps {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(t: unknown): void
}

export interface HoldGesture {
  getView(): GestureView
  subscribe(fn: () => void): () => void
  /** A finger went down (a point), or a key (null). */
  down(at: Point | null): void
  move(at: Point): void
  /** The recorder is running (the timer starts). */
  recording(): void
  up(): void
  abort(): void
  hidden(): void
  escape(): void
  send(): void
  cancel(): void
  /** The recording ended by itself. */
  ended(): void
  /** Forget it: nothing is done. */
  reset(): void
  dispose(): void
}

/**
 * The state machine with its clock: the timer text moves on the second, "Cancelled" goes after
 * CANCELLED_FLASH_MS. `act` does what the machine says; it is called after the state has moved.
 */
export function createHoldGesture(deps: HoldGestureDeps, act: (a: Exclude<GestureAction, null>) => void): HoldGesture {
  let state = IDLE
  let tick: unknown = null
  let flash: unknown = null
  let disposed = false
  const subs = new Set<() => void>()

  const view = (): GestureView => {
    const elapsedMs = state.startedAt === null || !isActive(state.phase) ? 0 : Math.max(0, deps.now() - state.startedAt)
    return {
      phase: state.phase, active: isActive(state.phase), armed: state.phase === 'armed-cancel', locked: state.phase === 'locked',
      cancelled: state.phase === 'cancelled', elapsedMs, time: timerText(elapsedMs), dx: state.dx, dy: state.dy, draggable: state.origin !== null,
    }
  }
  let shown = view()
  const same = (a: GestureView, b: GestureView) =>
    a.phase === b.phase && a.time === b.time && a.dx === b.dx && a.dy === b.dy && a.draggable === b.draggable
  const notify = () => {
    const v = view()
    if (same(v, shown)) return
    shown = v
    for (const f of [...subs]) f()
  }

  const clearTimers = () => {
    if (tick !== null) deps.clearTimeout(tick)
    if (flash !== null) deps.clearTimeout(flash)
    tick = flash = null
  }
  /** The timer is looked at again on the next whole second of the recording. */
  const schedule = () => {
    if (tick !== null) { deps.clearTimeout(tick); tick = null }
    if (disposed || !isActive(state.phase) || state.startedAt === null) return
    const into = Math.max(0, deps.now() - state.startedAt)
    tick = deps.setTimeout(() => { tick = null; schedule(); notify() }, 1000 - (into % 1000))
  }

  const feed = (e: GestureEvent) => {
    if (disposed) return
    const was = state.phase
    const r = gestureStep(state, e)
    state = r.state
    if (state.phase === 'sent') state = IDLE // (nothing to show for it: the talk SDK shows what comes next)
    if (state.phase === 'cancelled' && was !== 'cancelled') {
      if (flash !== null) deps.clearTimeout(flash)
      flash = deps.setTimeout(() => { flash = null; feed({ type: 'reset' }) }, CANCELLED_FLASH_MS)
    } else if (state.phase !== 'cancelled' && flash !== null) { deps.clearTimeout(flash); flash = null }
    schedule()
    notify()
    if (r.action) act(r.action)
  }

  return {
    getView: () => shown,
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn) } },
    down: at => feed({ type: 'down', at }),
    move: at => feed({ type: 'move', at }),
    recording: () => feed({ type: 'recording', t: deps.now() }),
    up: () => feed({ type: 'up' }),
    abort: () => feed({ type: 'abort' }),
    hidden: () => feed({ type: 'hidden' }),
    escape: () => feed({ type: 'escape' }),
    send: () => feed({ type: 'send' }),
    cancel: () => feed({ type: 'cancel' }),
    ended: () => feed({ type: 'ended' }),
    reset: () => feed({ type: 'reset' }),
    dispose() { disposed = true; clearTimers(); subs.clear() },
  }
}
