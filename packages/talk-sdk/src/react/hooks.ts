// The React hooks of the pieces: only React and the SDK.

import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as RPointerEvent } from 'react'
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

/**
 * Hold-to-talk for a button drawn by the page. Release is listened for on the WINDOW, so sliding
 * off the button still ends it. The space bar works too, unless you are typing or live talk is
 * on. Backgrounded mid-hold: discarded. A press right after live talk went off is ignored
 * (just-off.ts).
 */
export function useHoldToTalk(sdk: PageSDK<SdkBot>) {
  const holding = useRef(false)
  const sdkRef = useRef(sdk)
  sdkRef.current = sdk
  const down = () => {
    if (holding.current || justOff(sdkRef.current)) return
    holding.current = true
    sdkRef.current.talk.start().catch(() => { /* refused: the button was drawn disabled */ })
  }
  const up = () => {
    if (!holding.current) return
    holding.current = false
    void sdkRef.current.talk.stop().catch(() => { /* */ })
  }
  const fns = useRef({ down, up })
  fns.current = { down, up }

  useEffect(() => watchOff(sdk), [sdk])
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
      void sdkRef.current.talk.cancel().catch(() => { /* */ })
    }
    addEventListener('pointerup', onUp)
    addEventListener('pointercancel', onUp)
    addEventListener('keydown', onKeyDown)
    addEventListener('keyup', onKeyUp)
    document.addEventListener('visibilitychange', onHidden)
    return () => {
      removeEventListener('pointerup', onUp)
      removeEventListener('pointercancel', onUp)
      removeEventListener('keydown', onKeyDown)
      removeEventListener('keyup', onKeyUp)
      document.removeEventListener('visibilitychange', onHidden)
    }
  }, [])

  const onPointerDown = (e: RPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    fns.current.down()
  }
  return { onPointerDown }
}
