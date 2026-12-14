// The call float: a small pill while a call is live and the page is not the call (the rules and the
// place are call-float.ts). The agent's picture, its name and the call's time lead back to the call;
// Mute is there too; the red handset ends it, the same End call as the call's own bar, on a second tap (call-float.ts
// hangUpTap): the float sits where a thumb scrolls.

import { createPortal } from 'react-dom'
import { type ContextType, useContext, useEffect, useLayoutEffect, useState, type CSSProperties } from 'react'
import { CallContext, useLiveCallBot } from '../CallSession.tsx'
import { callFloatPlace, callFloatShown, callHref, floatAnchor, floatEdge, HANG_UP_ARM_MS, hangUpTap, onBotPage, pickComposer } from '../call-float.ts'
import { navigate, usePathname } from '../hooks.ts'
import { useBotLabel } from '../useBotLabel.ts'
import { ChevronRightIcon, PhoneIcon } from 'lucide-react'
import { CallTimer, MuteButton } from '../../../packages/talk-sdk/src/ui.ts'
import { BotPicture } from './BotPicture.tsx'
import { endCall, hangUpIcon, useCallLook } from './call-in-chat.tsx'
import { Button } from './ui/button.tsx'

/** The float's place, measured again whenever the window or what is on the page changes. */
function useFloatPlace(on: boolean) {
  const [place, setPlace] = useState<{ bottom: number; centerX: number; docked: boolean; top?: number } | null>(null)
  useLayoutEffect(() => {
    if (!on) return
    let frame = 0
    const measure = () => {
      frame = 0
      // Each box, with the foot of its message list: the float sits inside the list, just above it.
      const boxes = [...document.querySelectorAll<HTMLElement>('.chat-composer')].map(e => {
        const list = e.closest('.chat-thread')?.querySelector('.chat-scroll-wrap')?.getBoundingClientRect() ?? null
        return floatAnchor(e.getBoundingClientRect(), list)
      })
      const viewport = { width: window.innerWidth, height: window.innerHeight }
      const composer = pickComposer(boxes, viewport.height)
      // A canvas sheet up on a phone covers the foot: the float goes to the top, clear of it.
      const snap = document.documentElement.dataset.canvasSnap
      const sheet = snap === 'peek' || snap === 'half' || snap === 'full' ? snap : null
      const headerBottom = document.querySelector('.app > .topbar')?.getBoundingClientRect().bottom ?? 0
      const bar = document.querySelector('.canvas-pane')?.firstElementChild?.getBoundingClientRect()
      const sheetHeaderBottom = bar ? bar.bottom : headerBottom
      const next = { ...callFloatPlace({ viewport, composer, sheet, headerBottom, sheetHeaderBottom }), docked: composer !== null && !sheet }
      setPlace(p => (p && p.bottom === next.bottom && p.centerX === next.centerX && p.docked === next.docked && p.top === next.top ? p : next))
    }
    const soon = () => { if (!frame) frame = requestAnimationFrame(measure) }
    measure()
    const seen = new MutationObserver(soon)
    seen.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] })
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ['data-canvas-snap'] })
    const vv = window.visualViewport
    addEventListener('resize', soon)
    vv?.addEventListener('resize', soon)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      seen.disconnect()
      removeEventListener('resize', soon)
      vv?.removeEventListener('resize', soon)
    }
  }, [on])
  return place
}

/** Nothing outside the dashboard's call session (a page drawn on its own, a test). */
export function CallFloat(p: { onTalk: boolean; embed: boolean }) {
  const session = useContext(CallContext)
  return session ? <LiveCallFloat {...p} session={session} /> : null
}

type Session = NonNullable<ContextType<typeof CallContext>>

function LiveCallFloat({ onTalk, embed, session }: { onTalk: boolean; embed: boolean; session: Session }) {
  const { sdk, state, bot, callMic } = session
  const { doing, tone, on, speaking } = useCallLook(sdk, state, callMic)
  const shown = callFloatShown({ liveOn: state.live.on, onTalk, embed, bot })
  const place = useFloatPlace(shown)
  const name = useBotLabel(bot ?? '')
  // On the agent's own pages its name is already in the header: the float says where it leads.
  const pathname = usePathname()
  const ownPage = !!bot && onBotPage(pathname, bot)
  const [armedAt, setArmedAt] = useState<number | null>(null)
  useEffect(() => {
    if (armedAt === null) return
    const t = setTimeout(() => setArmedAt(null), HANG_UP_ARM_MS)
    return () => clearTimeout(t)
  }, [armedAt])
  useEffect(() => { if (!shown) setArmedAt(null) }, [shown])
  const armed = armedAt !== null
  const hangUp = () => {
    const now = Date.now()
    if (hangUpTap(armedAt, now) === 'end') { setArmedAt(null); endCall(sdk) } else setArmedAt(now)
  }
  // Room under the last line of a page or a thread, so the float never sits on it for good.
  useEffect(() => {
    if (!shown) return
    document.documentElement.classList.add('call-float-on')
    return () => document.documentElement.classList.remove('call-float-on')
  }, [shown])
  if (!shown || !bot) return null
  const atTop = place?.top !== undefined
  const vars = { '--float-b': `${place?.bottom ?? 16}px`, '--float-x': `${place?.centerX ?? 0}px`, ...(atTop ? { top: `${place!.top}px` } : {}) } as CSSProperties
  // The edge: a neutral line while listening; blue while it speaks, amber muted. Green stays for "hearing you".
  const edge = floatEdge({ muted: tone === 'text-warn', speaking })
  const float = (
    <>
    {/* A page with no message box scrolls under the float: a fade from the page's colour behind it,
        so what passes under reads as underneath. */}
    {!place?.docked && !atTop && <div aria-hidden="true" data-testid="call-float-scrim" className="pointer-events-none fixed inset-x-0 bottom-0 z-40 h-[calc(var(--float-b)+96px+var(--safe-bottom))] bg-[linear-gradient(to_top,var(--bg)_70%,transparent)]" style={vars} />}
    <div data-testid="call-float" role="region" aria-label={`Call with ${name}`} style={vars}
      className={`fixed ${atTop ? 'z-[60]' : 'z-50'} flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-0 rounded-full border ${edge} bg-raised p-1 shadow-[0_12px_36px_rgb(0_0_0/.7),0_0_0_6px_var(--bg)] ${atTop ? '' : 'bottom-[max(var(--float-b),calc(16px+var(--safe-bottom)))]'} ${place ? 'left-(--float-x)' : 'left-1/2'}`}>
      <button type="button" data-testid="call-float-open" onClick={() => navigate(callHref(bot))}
        aria-label={`Back to the call with ${name}`} title="Back to the call"
        className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2.5 rounded-full border-0 bg-transparent py-0 pr-2 pl-0.5 text-left text-fg focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-info">
        {/* Its ring says who is talking, as on the call: green hearing you, blue speaking. */}
        <span className={`flex-none rounded-full ${on ? 'shadow-[0_0_0_2px_var(--ok)]' : speaking ? 'shadow-[0_0_0_2px_var(--info)]' : ''}`}>
          <BotPicture bot={bot} size="sm" />
        </span>
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="flex min-w-0 items-center gap-0.5 text-sm font-semibold"><span className="truncate">{ownPage ? 'Back to call' : name}</span><ChevronRightIcon aria-hidden="true" className="size-4 flex-none text-dim" /></span>
          <span className="flex items-center gap-1 whitespace-nowrap text-xs text-dim">
            <PhoneIcon aria-hidden="true" className="size-3 flex-none text-dim" />
            <CallTimer state={state} className="tabular-nums text-fg" />
            {doing && <><span aria-hidden="true">·</span><span className={`font-semibold ${tone}`}>{doing}</span></>}
          </span>
        </span>
      </button>
      {/* Mute without going back: someone walks in, a cough. Not in On the go (its mic is off already). */}
      {callMic !== 'go' && <span className="call-float-mute ml-2 flex flex-none"><MuteButton small sdk={sdk} state={state} /></span>}
      <Button type="button" variant="ghost" size={armed ? 'lg' : 'icon-lg'} data-testid="call-float-hangup" data-armed={armed ? '' : undefined}
        aria-label={armed ? 'Tap again to end the call' : 'End call'} title={armed ? 'Tap again to end the call' : 'End call'}
        className={`ml-3 flex-none rounded-full ${armed ? 'gap-1.5 bg-err px-3 font-semibold text-[#fff] hover:bg-err hover:text-[#fff]' : 'bg-err text-[#fff] hover:bg-err hover:text-[#fff] hover:brightness-110'}`} onClick={hangUp}>
        {hangUpIcon}{armed && <span>End?</span>}
      </Button>
    </div>
    </>
  )
  // Over a canvas sheet it is drawn in the body: the shell it is in sits under the sheet.
  return atTop ? createPortal(float, document.body) : float
}

/** "On call" with a green handset, on a bot's row (the list down the left, Home) while its call is live. */
export function OnCallTag({ bot }: { bot: string }) {
  if (useLiveCallBot() !== bot) return null
  return (
    <span className="flex flex-none items-center gap-1 text-[12px] font-semibold text-ok" data-testid="on-call">
      <PhoneIcon aria-hidden="true" className="size-3" />On call
    </span>
  )
}
