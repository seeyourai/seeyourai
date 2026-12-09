// The React hooks of the pieces: only React and the SDK.

import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from 'react'
import { startCallTicker, type CallTickerDeps } from '../browser/call-clock.ts'
import { createHoldGesture, liveHoldRelease, type GestureView, type HoldGesture, type LiveHoldEnd } from '../browser/hold-gesture.ts'
import type { PageSDK, SdkBot, SdkState } from '../browser/sdk.ts'
import { justOff, watchOff } from './just-off.ts'

/** The SDK's state, drawn again on every change. */
export const useSdkState = (sdk: PageSDK<SdkBot>): SdkState => useSyncExternalStore(sdk.subscribe, sdk.getState, sdk.getState)

/** Ticks once a second while waiting, so the elapsed time on screen moves. Returns "now". */
export function useWaitClock(waitStart: number | null): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (waitStart === null) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [waitStart])
  return now
}

const REAL_CLOCK: CallTickerDeps = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: t => clearTimeout(t as ReturnType<typeof setTimeout>) }

/** How long the call has been going (ms), moving every second; null while there is no call (`startedAt` null). `clock` is for tests. */
export function useCallElapsed(startedAt: number | null, clock: CallTickerDeps = REAL_CLOCK): number | null {
  const [ms, setMs] = useState<number | null>(() => (startedAt === null ? null : Math.max(0, clock.now() - startedAt)))
  useEffect(() => {
    if (startedAt === null) { setMs(null); return }
    return startCallTicker(startedAt, setMs, clock)
  }, [startedAt, clock])
  return startedAt === null ? null : ms ?? Math.max(0, clock.now() - startedAt)
}

/**
 * Hold-to-talk for a button drawn by the page. Release is listened for on the WINDOW, so sliding
 * off the button still ends it. The space bar works too, unless you are typing or live talk is
 * on. Backgrounded mid-hold: discarded. A press right after live talk went off is ignored
 * (just-off.ts).
 *
 * `{ gesture: true }` (opt in) adds the recording bar's gestures (browser/hold-gesture.ts):
 * sliding away sideways past ~80 px and letting go cancels, sliding up locks the recording on
 * (it goes on with the finger lifted until the bar's Send or Cancel), Escape cancels. Draw the bar
 * with <RecordingBar gesture={...}/>. Without it nothing here changes: a release always sends.
 * Put `keys` on the mic button for a focused Space or Enter hold. Turn off `globalSpace` when
 * regular Space everywhere on the page should keep its usual behavior.
 *
 * `{ live: true }` (opt in): the same press holds to talk INSIDE Live talk (sdk.live.hold /
 * release: push-to-talk without leaving the call). The pointer is captured, and letting go
 * anywhere, a lost pointer, the page hidden or the window losing focus all let go and send
 * (liveHoldRelease: sent only if somebody spoke, a too-quick tap sends nothing); Escape throws it
 * away. No global space bar (on a call screen it would also press whatever button has focus):
 * `keys` goes on the button itself, so Space or Enter held on it holds. `onRefused`: the press
 * came while Live could not take it (busy with the last turn).
 *
 * `{ live: true, latch: true }` (opt in): ONE button that is both a mute/unmute and push-to-talk.
 * The mic still opens at the press; a press let go (pointer up, Space or Enter up) within
 * MIN_HOLD_MS is a TAP that latches the turn on (live.release({ latch: true }), live.ts LATCHED:
 * `live.latched`), and the next press ends it and sends, however short. A longer press is a hold
 * as without it. A lost pointer, a hidden page or a lost focus is never a tap that latches.
 */
export function useHoldToTalk(sdk: PageSDK<SdkBot>): { onPointerDown: (e: RPointerEvent<HTMLElement>) => void; gesture: null }
export function useHoldToTalk(sdk: PageSDK<SdkBot>, o: { gesture: true; globalSpace?: boolean }): { onPointerDown: (e: RPointerEvent<HTMLElement>) => void; gesture: HoldGesture; keys: LiveHoldKeys }
export function useHoldToTalk(sdk: PageSDK<SdkBot>, o: { live: true; latch?: boolean; onRefused?: () => void }): { onPointerDown: (e: RPointerEvent<HTMLElement>) => void; gesture: null; keys: LiveHoldKeys }
export function useHoldToTalk(sdk: PageSDK<SdkBot>, o: { gesture?: boolean; globalSpace?: boolean; live?: boolean; latch?: boolean; onRefused?: () => void } = {}): { onPointerDown: (e: RPointerEvent<HTMLElement>) => void; gesture: HoldGesture | null; keys?: LiveHoldKeys } {
  const live = o.live === true
  const globalSpace = o.globalSpace !== false
  const latchRef = useRef(o.latch === true)
  latchRef.current = o.latch === true
  const refusedRef = useRef(o.onRefused)
  refusedRef.current = o.onRefused
  const holding = useRef(false)
  const heldKey = useRef<string | null>(null)
  /** The pointer that went down (a second finger is not this hold). */
  const pointer = useRef<number | null>(null)
  const sdkRef = useRef(sdk)
  sdkRef.current = sdk
  const g = useRef<HoldGesture | null>(null)
  if (o.gesture && !live && !g.current) {
    g.current = createHoldGesture({ now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: t => clearTimeout(t as ReturnType<typeof setTimeout>) }, a => {
      // (`start` was done by down() itself.)
      if (a === 'start') return
      holding.current = false
      pointer.current = null
      heldKey.current = null
      void (a === 'stop' ? sdkRef.current.talk.stop() : sdkRef.current.talk.cancel()).catch(() => { /* */ })
    })
  }
  const gest = g.current
  /** Inside Live: let go (how: liveHoldRelease). */
  const letGo = (how: LiveHoldEnd) => {
    if (!holding.current) return
    holding.current = false
    pointer.current = null
    void sdkRef.current.live.release(liveHoldRelease(how, latchRef.current)).catch(() => { /* off by now */ })
  }
  const down = (at: { x: number; y: number } | null = null) => {
    if (live) {
      if (holding.current) return
      holding.current = true
      sdkRef.current.live.hold().then(ok => {
        if (ok) return
        holding.current = false
        pointer.current = null
        refusedRef.current?.()
      }, () => { holding.current = false; pointer.current = null })
      return
    }
    if (holding.current || gest?.getView().active || justOff(sdkRef.current)) return
    holding.current = true
    gest?.down(at)
    sdkRef.current.talk.start().catch(() => {
      holding.current = false
      pointer.current = null
      gest?.reset()
    })
  }
  const up = () => {
    if (live) { letGo('up'); return }
    if (!holding.current) return
    if (gest) { gest.up(); return } // (a locked recording goes on: its Send or Cancel ends it)
    holding.current = false
    void sdkRef.current.talk.stop().catch(() => { /* */ })
  }
  const fns = useRef({ down, up, letGo })
  fns.current = { down, up, letGo }

  useEffect(() => watchOff(sdk), [sdk])
  // The timer runs from the moment the recorder does; a recording that ended by itself ends the bar.
  useEffect(() => {
    if (!gest) return
    // (Only a recording that was seen to begin can be seen to end: talk.start() takes a tick to say 'starting'.)
    let began = false
    const look = () => {
      const p = sdk.getState().phase
      const active = gest.getView().active
      if (!active) { began = false; return }
      if (p === 'recording') { began = true; gest.recording() }
      else if (p === 'starting') began = true
      else if (began) { began = false; holding.current = false; pointer.current = null; gest.ended() }
    }
    look()
    return sdk.subscribe(look)
  }, [sdk, gest])
  useEffect(() => () => gest?.dispose(), [gest])
  useEffect(() => {
    if (!live) return
    const mine = (e: PointerEvent) => pointer.current === null || e.pointerId === pointer.current
    const onPointerUp = (e: PointerEvent) => { if (mine(e)) fns.current.letGo('up') }
    const onPointerCancel = (e: PointerEvent) => { if (mine(e)) fns.current.letGo('abort') }
    const onHidden = () => { if (document.hidden) fns.current.letGo('hidden') }
    const onBlur = () => fns.current.letGo('blur')
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !holding.current) return
      e.stopPropagation()
      fns.current.letGo('escape')
    }
    addEventListener('pointerup', onPointerUp)
    addEventListener('pointercancel', onPointerCancel)
    addEventListener('blur', onBlur)
    addEventListener('keydown', onEscape, true)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      removeEventListener('pointerup', onPointerUp)
      removeEventListener('pointercancel', onPointerCancel)
      removeEventListener('blur', onBlur)
      removeEventListener('keydown', onEscape, true)
      document.removeEventListener('visibilitychange', onHidden)
      // (Gone with a finger still down: the hold goes with it, sent if anything was said.)
      fns.current.letGo('hidden')
    }
  }, [live])
  useEffect(() => {
    if (live) return
    const onUp = () => fns.current.up()
    const usesSpace = (t: EventTarget | null) => {
      const el = t as HTMLElement | null
      return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable || el.matches?.('button[type="submit"]'))
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.code !== 'Space' || e.ctrlKey || e.metaKey || e.altKey || usesSpace(e.target) || sdkRef.current.getState().live.on) return
      e.preventDefault()
      if (!e.repeat) fns.current.down()
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.defaultPrevented || pointer.current !== null || e.code !== 'Space' || e.ctrlKey || e.metaKey || e.altKey || usesSpace(e.target) || sdkRef.current.getState().live.on) return
      e.preventDefault()
      fns.current.up()
    }
    // usePageSDK's own listener also ends the hold (with a reason on screen);
    // this one forgets the press, so a lost pointerup cannot wedge the button.
    const onHidden = () => {
      if (!document.hidden || !holding.current) return
      holding.current = false
      pointer.current = null
      if (gest) gest.hidden() // (cancels it, whatever it is doing)
      else void sdkRef.current.talk.cancel().catch(() => { /* */ })
    }
    // The gestures (opt in): the finger's drag, a lost pointer, Escape.
    const mine = (e: PointerEvent) => pointer.current === e.pointerId
    const onMove = (e: PointerEvent) => { if (gest && holding.current && mine(e)) gest.move({ x: e.clientX, y: e.clientY }) }
    const onPointerUp = (e: PointerEvent) => { if (!gest || mine(e)) onUp() }
    const onPointerCancel = (e: PointerEvent) => {
      if (!gest) { onUp(); return }
      if (holding.current && mine(e)) gest.abort()
    }
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !gest || !holding.current) return
      e.stopPropagation() // (it cancels the recording; it does not also close the page)
      gest.escape()
    }
    addEventListener('pointerup', onPointerUp)
    addEventListener('pointercancel', onPointerCancel)
    if (gest) { addEventListener('pointermove', onMove); addEventListener('keydown', onEscape, true) }
    if (globalSpace) {
      addEventListener('keydown', onKeyDown)
      addEventListener('keyup', onKeyUp)
    }
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      removeEventListener('pointerup', onPointerUp)
      removeEventListener('pointercancel', onPointerCancel)
      removeEventListener('pointermove', onMove)
      removeEventListener('keydown', onEscape, true)
      removeEventListener('keydown', onKeyDown)
      removeEventListener('keyup', onKeyUp)
      document.removeEventListener('visibilitychange', onHidden)
    }
  }, [gest, live, globalSpace])

  const onPointerDown = (e: RPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    if (holding.current || gest?.getView().active) return
    pointer.current = e.pointerId
    // A drag stays with this button even when it crosses another control.
    if (live || gest) { try { e.currentTarget.setPointerCapture?.(e.pointerId) } catch { /* a pointer already gone */ } }
    fns.current.down(gest ? { x: e.clientX, y: e.clientY } : null)
    if (!holding.current) pointer.current = null
  }
  if (!live && !gest) return { onPointerDown, gesture: null }
  const isKey = (e: RKeyboardEvent<HTMLElement>) => (e.key === ' ' || e.key === 'Enter') && !e.ctrlKey && !e.metaKey && !e.altKey
  const keys: LiveHoldKeys = {
    onKeyDown(e) {
      if (!isKey(e)) return
      e.preventDefault() // (no click: holding is not tapping)
      if (e.repeat || holding.current) return
      heldKey.current = e.key
      fns.current.down(null)
    },
    onKeyUp(e) {
      if (!isKey(e)) return
      e.preventDefault()
      if (heldKey.current !== e.key) return
      heldKey.current = null
      if (pointer.current === null) fns.current.up()
    },
    onBlur() {
      if (!gest || heldKey.current === null) return
      heldKey.current = null
      gest.escape()
    },
  }
  return { onPointerDown, gesture: gest, keys }
}

/** Space or Enter held on the focused hold button. */
export interface LiveHoldKeys {
  onKeyDown(e: RKeyboardEvent<HTMLElement>): void
  onKeyUp(e: RKeyboardEvent<HTMLElement>): void
  onBlur?(): void
}

/** What the recording bar draws (hold-gesture.ts), drawn again when it changes. */
export const useHoldGesture = (g: HoldGesture): GestureView => useSyncExternalStore(g.subscribe, g.getView, g.getView)

/**
 * `M` mutes and unmutes the microphone while live talk is on (live.mute), the way the space bar
 * holds to talk: never while typing in a field, never with Ctrl, Cmd or Alt held. Opt in. `mute`:
 * the page's own toggle instead of live.mute() (a page whose mic is one big toggle button).
 */
export function useMuteKey(sdk: PageSDK<SdkBot>, o: { mute?: () => unknown } = {}): void {
  const sdkRef = useRef(sdk)
  sdkRef.current = sdk
  const muteRef = useRef(o.mute)
  muteRef.current = o.mute
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'KeyM' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.defaultPrevented) return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return
      if (!sdkRef.current.getState().live.on) return
      e.preventDefault()
      const own = muteRef.current
      void Promise.resolve(own ? own() : sdkRef.current.live.mute()).catch(() => { /* off by now */ })
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
}
