// The recording bar of a hold-to-talk (opt in: useHoldToTalk(sdk, { gesture: true })): a red dot,
// the running time, "Slide to cancel"; "Release to cancel" once the finger is far enough; and,
// when it is dragged up, a locked recording with Cancel and Send. The logic is in
// ../browser/hold-gesture.ts; this only draws it. It needs ui.css.

import type { CSSProperties } from 'react'
import { CANCEL_DRAG_PX, LOCK_DRAG_PX, type HoldGesture } from '../browser/hold-gesture.ts'
import { useHoldGesture } from './hooks.ts'
import { LockIcon } from './icons.tsx'
import { RECORDING_WORDS, type RecordingWords } from './words.ts'

/**
 * The bar. It is there only while a recording is held, locked, or just cancelled; give it a place
 * that keeps its height (the status line of the stage or composer) and nothing jumps. It never
 * sits on the button: the finger stays on the button, the bar is beside or above it.
 */
export function RecordingBar({ gesture, words = RECORDING_WORDS, className = '' }: { gesture: HoldGesture; words?: RecordingWords; className?: string }) {
  const v = useHoldGesture(gesture)
  if (!v.active && !v.cancelled) return null
  // The hint follows the finger a little (never more than the way to the line).
  const slide = v.draggable && !v.locked ? Math.max(-CANCEL_DRAG_PX, Math.min(CANCEL_DRAG_PX, v.dx)) * 0.3 : 0
  const said = v.cancelled ? words.cancelled : v.locked ? words.saidLocked : v.armed ? words.release : ''
  const cls = `psdk-recbar${v.armed ? ' armed' : ''}${v.locked ? ' locked' : ''}${v.cancelled ? ' cancelled' : ''}${v.draggable && !v.locked && !v.cancelled ? ' lockable' : ''}${className && ` ${className}`}`
  return (
    <div className={cls} role="group" aria-label={words.recording}>
      {v.cancelled ? <span className="psdk-recbar-note" aria-hidden="true">{words.cancelled}</span> : (
        <>
          <span className="psdk-recbar-dot" aria-hidden="true" />
          <span className="psdk-recbar-time">{v.time}</span>
          {v.locked ? (
            <span className="psdk-recbar-buttons">
              <button type="button" className="psdk-recbar-btn cancel" onClick={() => gesture.cancel()}>{words.cancel}</button>
              <button type="button" className="psdk-recbar-btn send" onClick={() => gesture.send()}>{words.send}</button>
            </span>
          ) : (
            <span className="psdk-recbar-hint" aria-hidden="true" style={{ '--psdk-slide': `${slide}px` } as CSSProperties}>
              {v.draggable && <span className="psdk-recbar-chev" />}{v.armed ? words.release : v.draggable ? words.slide : words.escape}
            </span>
          )}
        </>
      )}
      {/* (Said once when it changes; the visible words are the same, so not read twice.) */}
      <span className="psdk-sr" role="status">{said}</span>
    </div>
  )
}

/**
 * The lock above the button, while a recording is held and not yet locked: drag up to it. Put it
 * inside something that is `position: relative` and is the button's box (a wrapper of the button);
 * it rises out of the top of it and never covers the button.
 */
export function LockHint({ gesture, words = RECORDING_WORDS, className = '' }: { gesture: HoldGesture; words?: RecordingWords; className?: string }) {
  const v = useHoldGesture(gesture)
  if (!v.active || v.locked || !v.draggable) return null
  // 0 → 1 as the finger rises to the line.
  const lift = Math.max(0, Math.min(1, -v.dy / LOCK_DRAG_PX))
  return (
    <span className={`psdk-lock${className && ` ${className}`}`} aria-hidden="true" title={words.lock} style={{ '--psdk-lift': String(lift) } as CSSProperties}>
      <LockIcon /><span className="psdk-lock-up" />
    </span>
  )
}
