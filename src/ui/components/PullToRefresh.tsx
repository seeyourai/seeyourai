// Pull down to refresh, inside the Android app and a page installed to the home screen. This listens to the
// finger and draws the round indicator; whether a pull may start and what letting go does is
// pull-refresh.ts. The listeners are all passive, so scrolling is never held up, and there are none in an
// ordinary browser tab. A screen reader has the Menu's Reload instead, so the indicator is hidden from it.

import { RotateCwIcon } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { chatDrafts } from '../chat-drafts.ts'
import { useLiveCallBot } from '../CallSession.tsx'
import { unsavedWords } from '../leave-guard.ts'
import { mayStartPull, pullArmed, pullDirection, pullEnabled, pullOffset, pullRelease, type PullBox } from '../pull-refresh.ts'
import { isInstalled } from '../push-setting.ts'
import { RESUME_EVENT } from '../resume.ts'
import { typingNow } from './UpdateBanner.tsx'

/** Where a finger means something else: text fields, drawings, canvases, maps, terminals. */
const BLOCKED = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), canvas, svg[role="img"], [role="application"], [role="slider"], [role="separator"], iframe, video, audio, .xterm, [data-no-pull]'
/** What is open over the page. */
const LAYERS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [aria-modal="true"], [data-slot="drawer-content"], .talk-full, .chat-viewer'
const RECORDING = '.chat-mic[aria-pressed="true"]'
export const UNSENT_LINE = 'You have unsent text: send or clear it first'

const shown = (selector: string): boolean => Array.from(document.querySelectorAll(selector)).some(e => e.getClientRects().length > 0)
const selected = (): boolean => !!window.getSelection()?.toString()

function boxesFrom(el: Element): PullBox[] {
  const out: PullBox[] = []
  for (let e: Element | null = el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
    const s = getComputedStyle(e)
    out.push({ scrollTop: e.scrollTop, scrollHeight: e.scrollHeight, clientHeight: e.clientHeight, scrollWidth: e.scrollWidth, clientWidth: e.clientWidth, overflowX: s.overflowX, overflowY: s.overflowY, touchAction: s.touchAction })
  }
  return out
}

type View = { phase: 'idle' } | { phase: 'warn' } | { phase: 'pull' | 'back' | 'go'; dy: number }

export function PullToRefresh() {
  const inCall = !!useLiveCallBot()
  const inCallRef = useRef(inCall)
  inCallRef.current = inCall
  const [view, setView] = useState<View>({ phase: 'idle' })

  useEffect(() => {
    const inApp = typeof (window as unknown as { seeyourai?: unknown }).seeyourai === 'object'
    const installed = isInstalled(q => !!window.matchMedia?.(q).matches, (navigator as unknown as { standalone?: unknown }).standalone)
    if (!pullEnabled({ inApp, installed })) return
    const root = document.documentElement
    // An installed page's own pull (where the browser has one) would reload past the unsent-text check.
    const before = root.style.overscrollBehaviorY
    root.style.overscrollBehaviorY = 'contain'

    let touch: { x: number; y: number; at: number; dy: number; pulling: boolean } | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    const later = (ms: number) => { clearTimeout(timer); timer = setTimeout(() => setView({ phase: 'idle' }), ms) }
    const drop = () => {
      if (touch?.pulling) { setView({ phase: 'back', dy: 0 }); later(200) }
      touch = null
    }

    const start = (e: TouchEvent) => {
      drop()
      const t = e.touches[0]
      const el = e.target instanceof Element ? e.target : null
      if (!t || !el) return
      const onHeader = !!el.closest('.topbar')
      const ok = mayStartPull({
        touches: e.touches.length, inCall: inCallRef.current, recording: shown(RECORDING), layerOpen: shown(LAYERS),
        blockedTarget: !!el.closest(BLOCKED), selection: selected(), onHeader,
        pageTop: window.scrollY, boxes: onHeader ? [] : boxesFrom(el),
      })
      if (ok) touch = { x: t.clientX, y: t.clientY, at: e.timeStamp, dy: 0, pulling: false }
    }
    const move = (e: TouchEvent) => {
      if (!touch) return
      const t = e.touches[0]
      if (!t || e.touches.length !== 1) { drop(); return }
      const dx = t.clientX - touch.x, dy = t.clientY - touch.y
      if (!touch.pulling) {
        const way = pullDirection(dx, dy, e.timeStamp - touch.at)
        if (way !== 'pull') { if (way === 'no') touch = null; return }
        touch.pulling = true
        clearTimeout(timer)
      }
      if (selected()) { drop(); return }
      touch.dy = dy
      setView({ phase: 'pull', dy })
    }
    const end = () => {
      if (!touch?.pulling) { touch = null; return }
      const action = pullRelease({
        armed: pullArmed(touch.dy),
        unsent: chatDrafts.any() || unsavedWords() || typingNow() || shown('.chat-staged'),
        // A conversation reads its lines again when the app says it is back (resume.ts), and keeps what is typed.
        dataRefresh: shown('.chat-thread'),
      })
      if (action === 'nothing') { drop(); return }
      touch = null
      if (action === 'warn') { setView({ phase: 'warn' }); later(4000); return }
      setView({ phase: 'go', dy: 80 })
      // Should the page not load (no network), the indicator does not stay for good.
      later(action === 'data' ? 800 : 8000)
      if (action === 'data') document.dispatchEvent(new Event(RESUME_EVENT))
      else window.location.reload()
    }

    const passive = { passive: true } as const
    document.addEventListener('touchstart', start, passive)
    document.addEventListener('touchmove', move, passive)
    document.addEventListener('touchend', end, passive)
    document.addEventListener('touchcancel', drop, passive)
    return () => {
      clearTimeout(timer)
      root.style.overscrollBehaviorY = before
      document.removeEventListener('touchstart', start)
      document.removeEventListener('touchmove', move)
      document.removeEventListener('touchend', end)
      document.removeEventListener('touchcancel', drop)
    }
  }, [])

  if (view.phase === 'idle') return null
  const top = 'pointer-events-none fixed inset-x-0 top-[calc(var(--vv-top,0px)+var(--safe-top))] z-90 flex flex-col items-center'
  if (view.phase === 'warn') {
    return (
      <div className={`${top} px-3 pt-2`} role="status" data-testid="pull-unsent">
        <span className="rounded-card border border-line-soft bg-surface px-3 py-2 text-center text-sm text-fg shadow-md">{UNSENT_LINE}</span>
      </div>
    )
  }
  return <PullIndicator dy={view.dy} phase={view.phase} />
}

/** The round indicator. With reduced motion it neither turns nor follows: it appears and disappears. */
export function PullIndicator({ dy, phase }: { dy: number; phase: 'pull' | 'back' | 'go' }) {
  const armed = phase === 'go' || pullArmed(dy)
  if (phase === 'back') dy = 0
  const vars = { '--pull': `${pullOffset(dy)}px`, '--turn': `${Math.round(dy * 3)}deg` } as CSSProperties
  return (
    <div aria-hidden className={`pointer-events-none fixed inset-x-0 top-[calc(var(--vv-top,0px)+var(--safe-top))] z-90 flex justify-center ${phase === 'back' ? 'motion-reduce:hidden' : ''}`} style={vars} data-testid="pull-refresh" data-armed={armed ? '' : undefined}>
      <div className={`absolute -top-11 flex flex-col items-center gap-1 translate-y-(--pull) motion-reduce:translate-y-14 ${phase === 'back' ? 'transition-[translate] duration-200' : ''}`}>
        <span className={`flex size-10 items-center justify-center rounded-full border bg-surface shadow-md ${armed ? 'border-brand text-brand' : 'border-line text-dim'}`}>
          <RotateCwIcon className={`size-5 ${phase === 'go' ? 'motion-safe:animate-spin' : 'motion-safe:rotate-(--turn)'}`} />
        </span>
        {armed && phase === 'pull' && <span className="rounded-full border border-line-soft bg-surface px-2 py-0.5 text-xs text-fg shadow-sm">Release to refresh</span>}
      </div>
    </div>
  )
}
