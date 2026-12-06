// The Talk page's call screen: what Live talk looks like while it is on, as a phone's own call
// screen does. A calm full screen held in one hand: the running time on top, the bot's name large,
// what it is doing in a quiet line, its avatar (which gives way first on a short screen), the last
// thing said as a caption, one row of round buttons (Mute, Speaker when the app can switch it,
// Chat), and one wide red End call at the thumb. Nothing in it scrolls.
//
// The decisions are plain functions in talk-chat.ts (talkScreen, callTop, callCaption); TalkView
// decides when this is on screen. Live itself is the talk SDK's: Mute and Speaker are the kit's
// buttons (their `round` face), End call is sdk.live.stop(), and Chat only looks away (Live goes on).

import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import type { PageSDK, SdkBot, SdkState } from '../../../packages/talk-sdk/src/browser/sdk.ts'
import { CallTimer, LiveNews, MUTE_WORDS, MuteButton, MutedBanner, ORB_WORDS, SpeakerButton, useOrbLook, type SpeakerState } from '../../../packages/talk-sdk/src/ui.ts'
import { CALLING, callTop, type CallCaption } from '../talk-chat.ts'

/** Chat: a speech bubble. */
const chatIcon = (
  <svg className="psdk-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4A1.5 1.5 0 0 1 4 14.5z" />
  </svg>
)
/** End call: the handset, turned down. */
const hangUpIcon = (
  <svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor" aria-hidden="true" focusable="false">
    <path d="M12 9c-2.6 0-5.1.5-7.4 1.5-.9.4-1.5 1.3-1.5 2.3v2.1c0 .9.8 1.6 1.7 1.5l3-.4c.8-.1 1.4-.8 1.4-1.6v-1.9c.9-.3 1.8-.4 2.8-.4s1.9.1 2.8.4v1.9c0 .8.6 1.5 1.4 1.6l3 .4c.9.1 1.7-.6 1.7-1.5v-2.1c0-1-.6-1.9-1.5-2.3C17.1 9.5 14.6 9 12 9z" />
  </svg>
)

export interface CallScreenProps {
  sdk: PageSDK<SdkBot>
  state: SdkState
  bot: string
  /** The bot's name as the page writes it (its badge, or plain). */
  name?: ReactNode
  /** The bot's avatar, as the page shows it elsewhere. It fills a circle that shrinks first. */
  avatar: ReactNode
  /** The last thing said (talk-chat.ts callCaption). */
  caption: CallCaption | null
  /** The call's speaker as the app reports it; null = no Speaker button (a browser, an older app). */
  speaker: SpeakerState | null
  onSpeaker: (on: boolean) => void
  /** Open the whole conversation; Live goes on. */
  onChat: () => void
  /** What else the page has to say (a call that could not start, a bot that is not running…). */
  notes?: ReactNode
  /** The bot's colours (avatarStyle), for the circle. */
  colors?: CSSProperties
}

export function CallScreen({ sdk, state, bot, name, avatar, caption, speaker, onSpeaker, onChat, notes, colors }: CallScreenProps) {
  const look = useOrbLook(sdk, state)
  const live = state.live
  const muted = live.on && live.micMuted === true
  const top = callTop(live.phase)
  // The quiet line under the name: what it is doing, in the kit's own words ("Listening", "I hear
  // you", "Thinking…", "Speaking"); "Muted" while muted. Nothing while it is still calling.
  // (Muted, as the talk card says it: "Muted" where it would say it listens; it may still speak.)
  const doing = top === 'calling' ? '' : muted && (look === 'listening' || look === 'hearing') ? MUTE_WORDS.muted : ORB_WORDS[look]
  const end = () => { void Promise.resolve(sdk.live.stop()).catch(() => { /* already off */ }) }

  // Focus: on the first control when the call screen appears, and back where it was when it goes.
  const box = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    box.current?.querySelector<HTMLElement>('.call-row button')?.focus()
    return () => {
      // (What had it may be gone: the Return to call bar is. Then the header's Call button.)
      const back = before?.isConnected && before !== document.body ? before : document.querySelector<HTMLElement>('.talk-call-btn')
      back?.focus()
    }
  }, [])

  return (
    <div ref={box} role="dialog" aria-modal="true" aria-label={`Call with ${bot}`} data-testid="call-screen"
      className={`call-screen box-border fixed inset-0 z-[110] flex flex-col items-center bg-bg text-fg overflow-hidden h-dvh px-5 pt-[max(20px,env(safe-area-inset-top))] pb-[max(20px,env(safe-area-inset-bottom))] ${muted ? 'is-muted' : ''}`}
      style={colors}>
      <div className="w-full max-w-[440px] flex-1 min-h-0 flex flex-col items-center">
        {/* The top: how long (or "Calling…"), the name large, what it is doing. */}
        <div className="flex-none flex flex-col items-center text-center gap-1 w-full">
          <div className="text-lg font-semibold text-dim min-h-[24px] [&_.psdk-call-time]:text-dim" aria-live={top === 'calling' ? 'polite' : 'off'}>
            {top === 'calling' ? CALLING : <CallTimer state={state} />}
          </div>
          <h2 className="m-0 text-[34px] leading-[1.15] font-semibold max-w-full overflow-hidden text-ellipsis whitespace-nowrap">{name ?? bot}</h2>
          <div className={`text-lg min-h-[24px] ${doing === MUTE_WORDS.muted ? 'text-warn font-semibold' : 'text-dim'}`}>{doing}</div>
        </div>

        {/* The avatar: as big as the room left, never more than a hand's width; it is what gives way on a short screen. */}
        <div className="flex-1 min-h-[72px] w-full flex items-center justify-center py-4">
          <div className={`call-face h-full max-h-[min(66vw,280px)] aspect-square rounded-[50%] overflow-hidden relative bg-[radial-gradient(circle_at_50%_30%,color-mix(in_srgb,var(--psdk-from)_14%,white),color-mix(in_srgb,var(--psdk-to)_26%,white)_85%)] ${muted ? 'shadow-[0_0_0_4px_var(--warn)] [&>*]:grayscale-[.6]' : 'shadow-[0_8px_30px_rgb(0_0_0/.35)]'}`}>
            {avatar}
          </div>
        </div>

        {/* What was said last, one or two quiet lines; and whatever the page and Live have to say. */}
        <div className="flex-none w-full flex flex-col items-center gap-2 text-center">
          <MutedBanner state={state} />
          <LiveNews state={state} />
          {notes}
          {caption && (
            <p className="m-0 w-full text-[15px] leading-[1.4] text-dim line-clamp-2 [overflow-wrap:anywhere]">
              {caption.from === 'me' ? <span className="text-faint">You: </span> : null}{caption.text}
            </p>
          )}
        </div>
      </div>

      {/* One row of round buttons, centred however many there are, then End call at the thumb. */}
      <div className="flex-none w-full max-w-[440px] flex flex-col items-center gap-7 pt-6">
        <div className="call-row flex justify-center items-start gap-6 w-full">
          <MuteButton sdk={sdk} state={state} round />
          <SpeakerButton state={state} speaker={speaker} onToggle={onSpeaker} round />
          <button type="button" className="psdk-round" onClick={onChat} aria-label="Chat: the whole conversation" title="Chat: the whole conversation">
            <span className="psdk-round-face">{chatIcon}</span><span className="psdk-round-word">Chat</span>
          </button>
        </div>
        <button type="button" className="call-end w-full h-16 rounded-[999px] border-0 bg-err text-[#fff] text-xl font-bold flex items-center justify-center gap-3 cursor-pointer shadow-[0_6px_18px_rgb(0_0_0/.35)] focus-visible:outline-[3px] focus-visible:outline-solid focus-visible:outline-info focus-visible:outline-offset-2"
          onClick={end}>
          {hangUpIcon}<span>End call</span>
        </button>
      </div>
    </div>
  )
}
