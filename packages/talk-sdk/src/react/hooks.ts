// The React hooks of the pieces: only React and the SDK.

import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as RPointerEvent } from 'react'
import { startCallTicker, type CallTickerDeps } from '../browser/call-clock.ts'
import { createHoldGesture, type GestureView, type HoldGesture } from '../browser/hold-gesture.ts'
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
 */
export function useHoldToTalk(sdk: PageSDK<SdkBot>): { onPointerDown: (e: RPointerEvent<HTMLElement>) => void; gesture: null }
export function useHoldToTalk(sdk: PageSDK<SdkBot>, o: { gesture: true }): { onPointerDown: (e: RPointerEvent<HTMLElement>) => void; gesture: HoldGesture }
export function useHoldToTalk(sdk: PageSDK<SdkBot>, o: { gesture?: boolean } = {}): { onPointerDown: (e: RPointerEvent<HTMLElement>) => void; gesture: HoldGesture | null } {
  const holding = useRef(false)
  /** The pointer that went down (a second finger is not this hold). */
  const pointer = useRef<number | null>(null)
  const sdkRef = useRef(sdk)
  sdkRef.current = sdk
  const g = useRef<HoldGesture | null>(null)
  if (o.gesture && !g.current) {
    g.current = createHoldGesture({ now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: t => clearTimeout(t as ReturnType<typeof setTimeout>) }, a => {
      // (`start` was done by down() itself.)
      if (a === 'start') return
      holding.current = false
      pointer.current = null
      void (a === 'stop' ? sdkRef.current.talk.stop() : sdkRef.current.talk.cancel()).catch(() => { /* */ })
    })
  }
  const gest = g.current
  const down = (at: { x: number; y: number } | null = null) => {
    if (holding.current || justOff(sdkRef.current)) return
    holding.current = true
    gest?.down(at)
    sdkRef.current.talk.start().catch(() => { gest?.reset() /* refused: the button was drawn disabled */ })
  }
  const up = () => {
    if (!holding.current) return
    if (gest) { gest.up(); return } // (a locked recording goes on: its Send or Cancel ends it)
    holding.current = false
    void sdkRef.current.talk.stop().catch(() => { /* */ })
  }
  const fns = useRef({ down, up })
  fns.current = { down, up }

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
    const onUp = () => fns.current.up()
    const typing = (t: EventTarget | null) => {
      const el = t as HTMLElement | null
      return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || typing(e.target) || sdkRef.current.getState().live.on) return
      e.preventDefault()
      if (!e.repeat) fns.current.down()
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || typing(e.target) || sdkRef.current.getState().live.on) return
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
    const mine = (e: PointerEvent) => pointer.current === null || e.pointerId === pointer.current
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
    addEventListener('keydown', onKeyDown)
    addEventListener('keyup', onKeyUp)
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
  }, [gest])

  const onPointerDown = (e: RPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    if (holding.current) return
    pointer.current = e.pointerId
    fns.current.down(gest ? { x: e.clientX, y: e.clientY } : null)
    if (!holding.current) pointer.current = null
  }
  return { onPointerDown, gesture: gest }
}

/** What the recording bar draws (hold-gesture.ts), drawn again when it changes. */
export const useHoldGesture = (g: HoldGesture): GestureView => useSyncExternalStore(g.subscribe, g.getView, g.getView)

/**
 * `M` mutes and unmutes the microphone while live talk is on (live.mute), the way the space bar
 * holds to talk: never while typing in a field, never with Ctrl, Cmd or Alt held. Opt in.
 */
export function useMuteKey(sdk: PageSDK<SdkBot>): void {
  const sdkRef = useRef(sdk)
  sdkRef.current = sdk
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'KeyM' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.defaultPrevented) return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return
      if (!sdkRef.current.getState().live.on) return
      e.preventDefault()
      void sdkRef.current.live.mute().catch(() => { /* off by now */ })
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
}
