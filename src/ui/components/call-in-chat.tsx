// A call drawn on the chat itself (TalkView, while Live is on and it is not the On the go page).
// The thread and its composer stay, as wide as the page and with no box around the list: what both
// sides say fills in as bubbles, the newest by the controls. The agent's avatar is the ONE picture of
// it on the page (the Talk header is not drawn during the call): in a slim row pinned at the top (on
// a phone, the app's top bar itself), as a phone's call screen has it, with its name, the call's time and what is going on ("0:26 ·
// Listening"); or (expanded) a video tile above the thread, a third of a phone's height (on a wide
// screen, in the same readable column). Its ring says who is talking: green while it hears you, blue while it speaks (muted,
// the avatar greys). The thread drops the reaction smiley beside each line (a double tap still reacts).
//
// The controls are ONE bar (CallBar), a row just above the composer (ChatThread's composerNote), where
// a thumb reaches them, with the red End call fixed in the middle, well away from the box's Send:
// Interrupt (outlined blue) while the agent speaks and mute on its left, speaker (when the app can switch it) and More
// (the face large or small, the mic choice) on its right. It is the only End call. A tap on the face shows it large too; the tile's corner button
// hides it. The choice is remembered by the page (talk-chat.ts readCallLayout).
//
// On the go's full-screen page is call-screen.tsx, not this: that mode is one very large mic for when
// you are not reading the thread. Its Chat button lands here, and Return to call goes back.

import { useBotLabel } from '../useBotLabel.ts'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { EllipsisVerticalIcon, HandIcon, Maximize2Icon, Minimize2Icon } from 'lucide-react'
import type { PageSDK, SdkBot, SdkState } from '../../../packages/talk-sdk/src/browser/sdk.ts'
import { CallTimer, MuteButton, MUTE_WORDS, ORB_WORDS, SpeakerButton, useOrbLook, type SpeakerState } from '../../../packages/talk-sdk/src/ui.ts'
import { Button } from './ui/button.tsx'
import { CALL_MIC_WORDS, CALLING, callControls, callStatus, callTop, goMic, type CallLayout, type CallMic } from '../talk-chat.ts'

/** End call: the handset, turned down. The same mark as the On the go page and the call float. */
export const hangUpIcon = (
  <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden="true" focusable="false">
    <path d="M12 9c-2.6 0-5.1.5-7.4 1.5-.9.4-1.5 1.3-1.5 2.3v2.1c0 .9.8 1.6 1.7 1.5l3-.4c.8-.1 1.4-.8 1.4-1.6v-1.9c.9-.3 1.8-.4 2.8-.4s1.9.1 2.8.4v1.9c0 .8.6 1.5 1.4 1.6l3 .4c.9.1 1.7-.6 1.7-1.5v-2.1c0-1-.6-1.9-1.5-2.3C17.1 9.5 14.6 9 12 9z" />
  </svg>
)

// No `relative` here: the tile also says `absolute`, and both in one class list leaves the face at
// its content height (the avatar is 100% of that, so it collapses and the tile is an empty band).
const FACE = 'call-face overflow-hidden bg-[radial-gradient(circle_at_50%_30%,color-mix(in_srgb,var(--psdk-from)_14%,white),color-mix(in_srgb,var(--psdk-to)_26%,white)_85%)]'

/** What the call's look and line are now: the call's row, its tile and the call float share it. */
export function useCallLook(sdk: PageSDK<SdkBot>, state: SdkState, mic: CallMic) {
  const look = useOrbLook(sdk, state)
  const live = state.live
  const go = mic === 'go'
  // In On the go the mic is muted by design: that is "Mic off", not the Muted state.
  const muted = !go && live.on && live.micMuted === true
  const m = goMic({ held: live.held === true, latched: live.latched === true })
  const top = callTop(live.phase)
  const doing = top === 'calling' ? CALLING : callStatus({ calling: false, mode: mic, look, word: ORB_WORDS[look], muted, mic: m, mutedWord: MUTE_WORDS.muted })
  // The ring lights while the mic is held open (On the go) or while it hears you talking.
  const on = m !== 'off' || (!muted && look === 'hearing')
  const speaking = look === 'speaking'
  // The word in the ring's colour: green hearing you, blue speaking, amber muted.
  const tone = muted && doing === MUTE_WORDS.muted ? 'text-warn' : on ? 'text-ok' : speaking ? 'text-info' : 'text-fg'
  return { go, muted, on, speaking, top, doing, tone }
}

/**
 * While the call hears you (Open mic, not muted): your own bubble at the foot of the thread, three
 * green dots, where your words will land when you pause (speech is turned into text then). The
 * thread's `tail`.
 */
export const hearingShown = (look: { go: boolean; muted: boolean; on: boolean }): boolean => !look.go && !look.muted && look.on

/** True while the hearing row is drawn: the thread keeps the foot in view when it comes and goes. */
export function useHearingShown(sdk: PageSDK<SdkBot>, state: SdkState, mic: CallMic): boolean {
  return hearingShown(useCallLook(sdk, state, mic))
}

/** Silent to screen readers: the status line already says "Hearing you". */
export function HearingRow({ sdk, state, mic }: { sdk: PageSDK<SdkBot>; state: SdkState; mic: CallMic }) {
  if (!useHearingShown(sdk, state, mic)) return null
  return (
    <div className="chat-row in call-hearing" aria-hidden="true" data-testid="call-hearing-row">
      <div className="chat-bubble chat-dots [&_i]:bg-ok"><span className="chat-dots-i" aria-hidden="true"><i /><i /><i /></span></div>
    </div>
  )
}

export const endCall = (sdk: PageSDK<SdkBot>) => { void Promise.resolve(sdk.live.stop()).catch(() => { /* already off */ }) }

export interface CallBarProps {
  sdk: PageSDK<SdkBot>
  state: SdkState
  speaker: SpeakerState | null
  onSpeaker: (on: boolean) => void
  mic?: CallMic
  onMic?: (m: CallMic) => void
  layout: CallLayout
  onLayout: (l: CallLayout) => void
}

/** A round control in the bar: a filled circle, so it reads as a button at a glance. */
const ROUND = 'call-btn size-12 rounded-full border border-line bg-raised text-fg hover:bg-muted [&_svg:not([class*=size-])]:size-5'

/** One control and its word under it, as a phone's call screen labels its buttons. */
function Labelled({ word, children }: { word: string; children: ReactNode }) {
  return (
    <div className="call-slot flex w-16 flex-none flex-col items-center gap-1">
      {children}
      <span aria-hidden="true" className="call-word text-xs leading-none text-dim">{word}</span>
    </div>
  )
}

/** A <details> menu that closes on a tap outside it and on Escape. */
function useCloseOnOutside(ref: RefObject<HTMLDetailsElement | null>) {
  useEffect(() => {
    const away = (e: Event) => {
      const el = ref.current
      if (!el?.open) return
      if (e.type === 'keydown') { if ((e as KeyboardEvent).key === 'Escape') { el.open = false; el.querySelector('summary')?.focus() } return }
      if (!el.contains(e.target as Node)) el.open = false
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', away)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', away) }
  }, [ref])
}

/**
 * The call's controls, in one row on the page just above the composer: within a thumb's reach on a
 * phone, with the red End call (the one on the page) fixed in the middle and away from Send (at the
 * box's right end). Each has its word under it. Left of End: Mute, and Interrupt only while the agent
 * speaks (it comes in on the outside, so End and Mute do not move); right of End: Speaker (when the
 * app can switch it) and More (the face large or small, the mic choice). Who is talking is the
 * avatar's ring and the line under the name, not the row.
 */
export function CallBar({ sdk, state, speaker, onSpeaker, mic = 'open', onMic, layout, onLayout }: CallBarProps) {
  const controls = callControls(mic)
  const tile = layout === 'tile'
  const speaking = state.speaking || state.phase === 'speaking'
  const { muted } = useCallLook(sdk, state, mic)
  const more = useRef<HTMLDetailsElement>(null)
  useCloseOnOutside(more)
  const faceWord = tile ? 'Hide face' : 'Show face'
  return (
    <div className="call-pill grid w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-3 pt-2 pb-4" role="toolbar" aria-label="Call controls" data-testid="call-pill">
      <div className="flex justify-end gap-2">
        {speaking && (
          <Labelled word="Interrupt">
            <Button type="button" variant="ghost" size="icon" data-testid="call-stop-speaking" aria-label="Interrupt" title="Interrupt: stop it speaking"
              className={`${ROUND} border-2 border-info text-info hover:text-info`} onClick={() => void sdk.hush().catch(() => { /* */ })}>
              <HandIcon aria-hidden="true" />
            </Button>
          </Labelled>
        )}
        {controls.mute && (
          <Labelled word={muted ? 'Unmute' : 'Mute'}><MuteButton small sdk={sdk} state={state} /></Labelled>
        )}
      </div>
      <Labelled word="End">
        <Button type="button" variant="ghost" data-testid="call-hangup" aria-label="End call" title="End call"
          className="call-end call-btn h-12 w-16 flex-none rounded-full bg-err text-[#fff] hover:bg-err hover:text-[#fff] hover:brightness-110 [&_svg]:size-6" onClick={() => endCall(sdk)}>
          {hangUpIcon}
        </Button>
      </Labelled>
      <div className="flex justify-start gap-2">
      {speaker?.available && <Labelled word="Speaker"><SpeakerButton small state={state} speaker={speaker} onToggle={onSpeaker} /></Labelled>}
      <Labelled word="More">
        <details ref={more} className="call-options relative">
          <Button asChild variant="ghost" size="icon" className={ROUND}>
            <summary aria-label="Call options" title="Call options" className="list-none [&::-webkit-details-marker]:hidden">
              <EllipsisVerticalIcon aria-hidden="true" />
            </summary>
          </Button>
          {/* Up from the bar: below it is the composer. */}
          <div className="absolute right-0 bottom-[calc(100%+6px)] z-40 flex min-w-40 flex-col gap-0.5 rounded-xl border border-line bg-popover p-1 shadow-lg">
            <button type="button" data-testid="call-expand" aria-pressed={tile} title={faceWord} onClick={() => onLayout(tile ? 'circle' : 'tile')}
              className={`${ITEM} flex items-center gap-2 bg-transparent text-fg`}>
              {tile ? <Minimize2Icon aria-hidden="true" className="size-4" /> : <Maximize2Icon aria-hidden="true" className="size-4" />}{faceWord}
            </button>
            {onMic && (
              <div role="radiogroup" aria-label="Microphone" data-testid="call-mic-switch" className="call-mic flex flex-col gap-0.5 border-t border-line-soft pt-0.5">
                {(['open', 'go'] as const).map(k => (
                  <button key={k} type="button" role="radio" aria-checked={mic === k} onClick={() => onMic(k)}
                    className={`${ITEM} ${mic === k ? 'bg-muted text-fg' : 'bg-transparent text-dim'}`}>
                    {CALL_MIC_WORDS[k]}
                  </button>
                ))}
              </div>
            )}
          </div>
        </details>
      </Labelled>
      </div>
    </div>
  )
}

/** Leaves full screen, from the call's row (the page's own header is not drawn during a call). */
function ExitFull({ onExit }: { onExit: () => void }) {
  return <button type="button" className="talk-full-exit ml-auto" data-testid="talk-full-exit" onClick={onExit} aria-label="Exit full screen" title="Exit full screen">✕</button>
}

/** A line in the More menu. */
const ITEM = 'h-11 rounded-lg border-0 px-3 text-left text-sm font-semibold cursor-pointer hover:bg-muted focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-info'

export interface CallInChatProps {
  sdk: PageSDK<SdkBot>
  state: SdkState
  bot: string
  /** The bot's avatar, talking. It fills the circle, or the tile when expanded. */
  avatar: ReactNode
  /** The bot's colours (avatarStyle), for the circle and the tile. */
  colors?: CSSProperties
  mic?: CallMic
  /** Circle over the thread, or the large tile. The page remembers it. */
  layout: CallLayout
  /** A canvas up while expanded: it takes the tile, and the avatar becomes a small circle on it. */
  canvas?: ReactNode
  /** What a hidden canvas leaves while expanded (a button to bring it back). */
  canvasChip?: ReactNode
  /** Show the face large or small (the band's face and the tile's corner button). */
  onLayout?: (l: CallLayout) => void
  /** Talk is full screen: its overlay covers the app's top bar, so the row is drawn in the page, with a way out. */
  full?: boolean
  onExitFull?: () => void
  /** The thread: bubbles and the composer (with the CallBar in its note slot). */
  children: ReactNode
}

const PHONE = '(max-width: 859px)'
/** The app's top bar while the screen is a phone's (it is not drawn on a wide one), else null. */
function usePhoneTopbar(): HTMLElement | null {
  const [bar, setBar] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const mq = matchMedia(PHONE)
    const pick = () => setBar(mq.matches ? document.querySelector<HTMLElement>('.app > .topbar') : null)
    pick()
    mq.addEventListener('change', pick)
    return () => mq.removeEventListener('change', pick)
  }, [])
  return bar
}

export function CallInChat({ sdk, state, bot, avatar, colors, mic = 'open', layout, onLayout, canvas, canvasChip, full = false, onExitFull, children }: CallInChatProps) {
  const shown = useBotLabel(bot)
  const { go, muted, on, speaking, top, doing, tone: statusTone } = useCallLook(sdk, state, mic)
  const tile = layout === 'tile'
  // The ring is who is talking. Muted is said by the Mute button and the line, and the avatar greys.
  const ring = muted ? '[&_.bot-avatar]:grayscale-[.6]' : on ? 'shadow-[0_0_0_3px_var(--ok)]'
    : speaking ? 'shadow-[0_0_0_3px_var(--info)]' : ''


  // Full screen covers the app's top bar (the overlay sits over it): then the row is drawn in the page.
  const phoneBar = usePhoneTopbar()
  const topbar = full ? null : phoneBar
  // The agent's one picture, talking; its ring says who is talking. A tap shows it large (More has the same).
  const face = (size: string) => (
    <button type="button" data-testid="call-face" aria-label="Show face" title="Show face" onClick={() => onLayout?.('tile')}
      className={`${FACE} relative block flex-none cursor-pointer rounded-full border-0 p-0 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-info ${size} ${ring}`}>
      {avatar}
    </button>
  )

  const isSpeaking = speaking || state.speaking || state.phase === 'speaking' || (state.live.on && state.live.phase === 'speaking')
  // "Speaking" is blue whenever the agent speaks, even before the orb's look has caught up with the call's state.
  const lineTone = isSpeaking && statusTone === 'text-fg' ? 'text-info' : statusTone
  const status = (
    <>
      {top === 'timer' && <CallTimer state={state} className="text-fg tabular-nums" />}
      {top === 'timer' && doing && <span aria-hidden="true" className="text-faint">·</span>}
      {doing && (isSpeaking ? (
        <button type="button" data-testid="call-status" className={`min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 font-semibold ${lineTone}`}
          onClick={() => void Promise.resolve(sdk.hush()).catch(() => { /* */ })} aria-label="Stop speaking" title="Tap to stop speaking" aria-live={go ? 'polite' : 'off'}>{doing}</button>
      ) : (
        <span data-testid="call-status" className={`min-w-0 truncate font-semibold ${lineTone}`} aria-live={go ? 'polite' : 'off'}>{doing}</span>
      ))}
    </>
  )

  return (
    <div data-testid="call-in-chat" data-layout={layout} aria-label={`Call with ${shown}`}
      className={`call-in-chat relative flex min-h-0 min-w-0 flex-1 flex-col [&_.chat-scroll]:border-0 [&_.chat-scroll]:bg-transparent [&_.chat-scroll>:first-child]:mt-auto [&_.chat-react-btn]:hidden [&_.chat-row>[data-slot=avatar]]:hidden ${tile ? 'is-tile [&_.chat-scroll]:[mask-image:linear-gradient(to_bottom,transparent,#000_24px)]' : 'is-circle'} ${muted ? 'is-muted' : ''} ${speaking ? 'is-speaking' : ''}`}
      style={colors}>
      {/* On a wide screen the call's row, the thread, the bar and the box keep a readable column. */}
      <div className="relative flex min-h-0 min-w-0 w-full flex-1 flex-col desk:mx-auto desk:max-w-[880px]">
        {tile && (
          <div data-testid="call-stage" className={`call-stage relative w-full shrink-0 desk:mx-auto ${canvas ? 'h-[45dvh] desk:h-[min(60dvh,560px)]' : 'h-[28dvh] desk:h-[300px] desk:w-[min(100%,560px)]'}`}>
            <div className={`${FACE} absolute inset-x-0 top-0 bottom-2 rounded-2xl border border-line shadow-[0_10px_24px_-8px_rgb(0_0_0/.6)] ${canvas ? '' : ring}`}>
              {canvas ?? avatar}
              {canvas && <div className={`${FACE} absolute right-3 bottom-3 size-16 rounded-full ${ring}`}>{avatar}</div>}
            </div>
            {/* The name and time are the top bar's on a phone; here only on a wide screen. */}
            {!canvas && !topbar && (
              <div className="absolute inset-x-0 bottom-4 z-10 flex justify-center">
                <div className="call-name flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-line bg-card px-3 py-1 text-sm font-semibold">
                  <span className="min-w-0 truncate text-fg">{shown}</span>
                  <span aria-hidden="true" className="text-faint">·</span>{status}
                </div>
              </div>
            )}
            {canvasChip && <div className={`absolute top-3 ${full && onExitFull ? 'left-16' : 'left-3'} right-14 z-10`}>{canvasChip}</div>}
            {full && onExitFull && <div className="absolute top-3 left-3 z-20"><ExitFull onExit={onExitFull} /></div>}
            <Button type="button" variant="ghost" size="icon" data-testid="call-shrink" aria-label="Hide face" title="Hide face" onClick={() => onLayout?.('circle')}
              className="absolute top-3 right-3 z-10 rounded-full border border-line bg-card/90 text-fg hover:bg-muted"><Minimize2Icon aria-hidden="true" /></Button>
          </div>
        )}
        {topbar && createPortal(
          // On a phone the call's row is the app's top bar itself (in place of "· Talk"), as the
          // agent's own page puts the agent there: no second header over the thread. It stays there
          // with the face large too, so the bar does not change.
          <div className="topbar-bot topbar-call" data-testid="call-topbar">
            {/* Expanded, the tile is the picture: the bar keeps just the name and the line. */}
            {!tile && face('size-9')}
            <div className="topbar-bot-text">
              <span className="call-name topbar-bot-name">{shown}</span>
              <span className="flex min-w-0 items-center gap-1.5 text-xs">{status}</span>
            </div>
          </div>,
          topbar,
        )}
        {!tile && topbar && canvasChip && <div className="flex-none pb-2">{canvasChip}</div>}
        {!tile && !topbar && (
          // The call's row, pinned above the thread as a phone call screen has it: the agent's one
          // picture (its ring says who is talking), its name, the time and what is going on. The
          // newest lines sit at the foot of the thread, by the controls.
          <div data-testid="call-band" className="flex flex-none items-center gap-3 border-b border-line-soft px-1 pt-0.5 pb-2 desk:justify-center">
            {face('size-12 desk:size-16')}
            <div className="flex min-w-0 flex-col gap-0.5 desk:w-44">
              <span className="call-name min-w-0 truncate text-base font-semibold text-fg">{shown}</span>
              <span className="flex min-w-0 items-center gap-1.5 text-sm">{status}</span>
            </div>
            {canvasChip && <div className="ml-auto min-w-0">{canvasChip}</div>}
            {full && onExitFull && <ExitFull onExit={onExitFull} />}
          </div>
        )}
        {children}
      </div>
    </div>
  )
}
