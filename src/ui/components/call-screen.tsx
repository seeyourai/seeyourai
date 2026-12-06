// The Talk page's call screen: what Live talk looks like while it is on, as a phone's own call
// screen does. A calm full screen held in one hand: the running time on top, the bot's name large,
// what it is doing in a quiet line, its avatar (which gives way first on a short screen), the last
// thing said as a caption, one row of round buttons (Mute, Speaker when the app can switch it,
// Chat), and one wide red End call at the thumb. Nothing in it scrolls.
//
// Two ways to use the microphone, a quiet switch above the buttons (remembered per browser, never
// ending the call): Open mic (Live hands-free, with Mute) and On the go (after Google Meet's screen
// of that name: few, very large controls). On the go has one very big mic button, by far the
// largest thing on the screen, that is both a mute/unmute and push-to-talk: a TAP turns the mic on
// (green, "Mic on · tap to send") and the next tap sends what was said at once; a HOLD talks only
// while held ("Let go to send"), and letting go sends. A turn the button has on is never ended by a
// pause. Under it, one row: Speaker (when the app offers it), a smaller End call, Chat.
//
// The decisions are plain functions in talk-chat.ts (talkScreen, callTop, callCaption, callStatus,
// callControls, goMic, goButtonWords, goHint); TalkView decides when this is on screen and keeps
// the mic muted in On the go (holdMicStep, goMuteStep). Live itself is the talk SDK's: Mute and
// Speaker are the kit's buttons (their `round` face), the big mic is the kit's
// useHoldToTalk({ live: true, latch: true }) over sdk.live.hold/release (a tap latches: live.ts
// LATCHED), End call is sdk.live.stop(), and Chat only looks away (Live goes on).

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { PageSDK, SdkBot, SdkState } from '../../../packages/talk-sdk/src/browser/sdk.ts'
import { HOLD_MAX_MS } from '../../../packages/talk-sdk/src/browser/live.ts'
import { CallTimer, LiveNews, MicIcon, MicOffIcon, MUTE_WORDS, MuteButton, MutedBanner, ORB_WORDS, SpeakerButton, useHoldToTalk, useOrbLook, useWaitClock, type SpeakerState } from '../../../packages/talk-sdk/src/ui.ts'
import { CALL_MIC_WORDS, CALLING, callControls, callStatus, callTop, goButtonWords, goHint, goMic, type CallCaption, type CallMic } from '../talk-chat.ts'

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
  /** Open mic or On the go (talk-chat.ts CallMic), and the switch between them. */
  mic?: CallMic
  onMic?: (m: CallMic) => void
}

export function CallScreen({ sdk, state, bot, name, avatar, caption, speaker, onSpeaker, onChat, notes, colors, mic = 'open', onMic }: CallScreenProps) {
  const look = useOrbLook(sdk, state)
  const live = state.live
  const go = mic === 'go'
  const controls = callControls(mic)
  // In On the go the mic is muted by design: that is "Mic off", not the Muted state (no banner, no amber ring).
  const muted = !go && live.on && live.micMuted === true
  const held = live.held === true
  // Where the big button has the mic: off, latched (a tap: on until the next tap), held (while pressed).
  const m = goMic({ held, latched: live.latched === true })
  const on = m !== 'off'
  const top = callTop(live.phase)
  // The quiet line under the name: what it is doing, in the kit's own words ("Listening", "I hear
  // you", "Thinking…", "Speaking"); "Muted" while muted; in On the go "Tap or hold to talk", and
  // "Listening… tap to send" / "Listening… let go to send" while the mic is on. Nothing while calling.
  const doing = callStatus({ calling: top === 'calling', mode: mic, look, word: ORB_WORDS[look], muted, mic: m, mutedWord: MUTE_WORDS.muted })
  const end = () => { void Promise.resolve(sdk.live.stop()).catch(() => { /* already off */ }) }

  // The big mic: the kit's press (pointer captured, let go anywhere, a lost pointer / hidden page /
  // lost focus sends what was heard, Space or Enter on the button), with `latch`: a press let go
  // within the tap limit leaves the mic on, and the next press sends. A press while the last turn is
  // still answered is refused: said until the phase moves on.
  const [refused, setRefused] = useState(false)
  const { onPointerDown, keys } = useHoldToTalk(sdk, { live: true, latch: true, onRefused: () => setRefused(true) })
  useEffect(() => { setRefused(false) }, [live.phase])
  const now = useWaitClock(held ? live.heldUntil : null)
  const hint = go ? goHint({ held, holdEnd: live.holdEnd, refused, livePhase: live.phase, leftMs: held && live.heldUntil !== null ? live.heldUntil - now : null, maxMs: HOLD_MAX_MS }) : null
  const words = goButtonWords({ mic: m, livePhase: live.phase })
  // A click with no pointer behind it (detail 0: a screen reader's activation) toggles, as a tap
  // does. A finger's or mouse's click (detail >= 1) was already the press; Space and Enter never click.
  const onClick = (e: { detail: number }) => {
    if (e.detail !== 0) return
    if (held) void sdk.live.release().catch(() => { /* off by now */ })
    else void sdk.live.latch().then(ok => { if (!ok) setRefused(true) }, () => { /* off by now */ })
  }

  // Focus: on the first control when the call screen appears, and back where it was when it goes.
  const box = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    ;(box.current?.querySelector<HTMLElement>('.call-go-mic') ?? box.current?.querySelector<HTMLElement>('.call-row button'))?.focus()
    return () => {
      // (What had it may be gone: the Return to call bar is. Then the header's Call button.)
      const back = before?.isConnected && before !== document.body ? before : document.querySelector<HTMLElement>('.talk-call-btn')
      back?.focus()
    }
  }, [])

  const chatBtn = (
    <button type="button" className="psdk-round" onClick={onChat} aria-label="Chat: the whole conversation" title="Chat: the whole conversation">
      <span className="psdk-round-face">{chatIcon}</span><span className="psdk-round-word">Chat</span>
    </button>
  )

  return (
    <div ref={box} role="dialog" aria-modal="true" aria-label={`Call with ${bot}`} data-testid="call-screen"
      className={`call-screen box-border fixed inset-0 z-[110] flex flex-col items-center bg-bg text-fg overflow-hidden h-dvh px-5 pt-[max(20px,env(safe-area-inset-top))] pb-[max(20px,env(safe-area-inset-bottom))] ${muted ? 'is-muted' : ''} ${go ? 'is-go' : ''} ${on ? 'is-mic-on' : ''}`}
      style={colors}>
      <div className="w-full max-w-[440px] flex-1 min-h-0 flex flex-col items-center">
        {/* The top: how long (or "Calling…"), the name large, what it is doing. */}
        <div className="flex-none flex flex-col items-center text-center gap-1 w-full">
          <div className="text-lg font-semibold text-dim min-h-[24px] [&_.psdk-call-time]:text-dim" aria-live={top === 'calling' ? 'polite' : 'off'}>
            {top === 'calling' ? CALLING : <CallTimer state={state} />}
          </div>
          <h2 className="m-0 text-[34px] leading-[1.15] font-semibold max-w-full overflow-hidden text-ellipsis whitespace-nowrap">{name ?? bot}</h2>
          <div className={`text-lg min-h-[24px] ${muted && doing === MUTE_WORDS.muted ? 'text-warn font-semibold' : on ? 'text-ok font-semibold' : 'text-dim'}`} aria-live={go ? 'polite' : 'off'}>{doing}</div>
        </div>

        {/* The avatar: as big as the room left, never more than a hand's width; it is what gives way on a short screen. */}
        <div className={`flex-1 w-full flex items-center justify-center ${go ? 'min-h-[48px] py-3 [@media(max-height:700px)]:py-1' : 'min-h-[72px] py-4 [@media(max-height:700px)]:py-2'}`}>
          <div className={`call-face h-full max-h-[min(66vw,280px)] aspect-square rounded-[50%] overflow-hidden relative bg-[radial-gradient(circle_at_50%_30%,color-mix(in_srgb,var(--psdk-from)_14%,white),color-mix(in_srgb,var(--psdk-to)_26%,white)_85%)] ${muted ? 'shadow-[0_0_0_4px_var(--warn)] [&>*]:grayscale-[.6]' : on ? 'shadow-[0_0_0_4px_var(--ok)]' : 'shadow-[0_8px_30px_rgb(0_0_0/.35)]'}`}>
            {avatar}
          </div>
        </div>

        {/* What was said last, one or two quiet lines; and whatever the page and Live have to say. */}
        <div className="flex-none w-full flex flex-col items-center gap-2 text-center">
          {!go && <MutedBanner state={state} />}
          <LiveNews state={state} />
          {hint && <p className={`m-0 text-[15px] font-semibold ${held ? 'text-warn' : 'text-fg'}`} role="status" data-testid="hold-hint">{hint}</p>}
          {notes}
          {caption && (
            <p className={`m-0 w-full text-[15px] leading-[1.4] text-dim [overflow-wrap:anywhere] ${go ? 'line-clamp-1' : 'line-clamp-2'}`}>
              {caption.from === 'me' ? <span className="text-faint">You: </span> : null}{caption.text}
            </p>
          )}
        </div>
      </div>

      {/* The microphone's switch, quiet. Open mic: one row of round buttons, centred however many
          there are, then End call at the thumb. On the go: the very big mic button, then one row of
          Speaker (when offered), a smaller End call, and Chat. */}
      <div className={`flex-none w-full max-w-[440px] flex flex-col items-center pt-4 ${go ? 'gap-4 [@media(max-height:700px)]:gap-3' : 'gap-6 [@media(max-height:700px)]:gap-4'}`}>
        {onMic && (
          <div role="radiogroup" aria-label="Microphone" data-testid="call-mic-switch"
            className="call-mic flex p-[3px] rounded-[999px] border border-solid border-line bg-surface">
            {(['open', 'go'] as const).map(k => (
              <button key={k} type="button" role="radio" aria-checked={mic === k} onClick={() => onMic(k)}
                className={`h-8 px-4 rounded-[999px] border-0 text-sm font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-info ${mic === k ? 'bg-raised text-fg' : 'bg-transparent text-dim'}`}>
                {CALL_MIC_WORDS[k]}
              </button>
            ))}
          </div>
        )}
        {controls.bigMic ? (
          <>
            <button type="button" data-testid="call-go-mic" aria-pressed={on} aria-label={words.label}
              onPointerDown={onPointerDown} onKeyDown={keys.onKeyDown} onKeyUp={keys.onKeyUp} onClick={onClick} onContextMenu={e => e.preventDefault()}
              className={`call-go-mic box-border w-full h-[clamp(120px,32dvh,300px)] rounded-[40px] flex flex-col items-center justify-center gap-2 [@media(max-height:700px)]:gap-1 cursor-pointer select-none touch-none [-webkit-touch-callout:none] transition-[background-color,box-shadow,color] duration-150 focus-visible:outline-[3px] focus-visible:outline-solid focus-visible:outline-info focus-visible:outline-offset-4 ${on ? 'border-0 bg-ok text-[#04210f] shadow-[0_0_0_8px_color-mix(in_srgb,var(--ok)_30%,transparent)]' : 'border-2 border-solid border-line bg-raised text-fg shadow-[0_6px_18px_rgb(0_0_0/.35)]'}`}>
              <span className="flex [&_svg]:w-16 [&_svg]:h-16 [@media(max-height:700px)]:[&_svg]:w-11 [@media(max-height:700px)]:[&_svg]:h-11" aria-hidden="true">{on ? <MicIcon /> : <MicOffIcon />}</span>
              <span className="text-[30px] [@media(max-height:700px)]:text-2xl leading-[1.1] font-bold" aria-hidden="true">{words.main}</span>
              <span className={`text-lg [@media(max-height:700px)]:text-base leading-[1.2] font-semibold ${on ? '' : 'text-dim'}`} aria-hidden="true">{words.sub}</span>
            </button>
            <div className="call-row flex justify-between items-start gap-4 w-full mt-3 [@media(max-height:700px)]:mt-1">
              {speaker?.available && live.on ? <SpeakerButton state={state} speaker={speaker} onToggle={onSpeaker} round /> : <span className="min-w-[80px]" aria-hidden="true" />}
              <button type="button" className="call-end flex-1 max-w-[180px] h-14 mt-1 rounded-[999px] border-0 bg-err text-[#fff] text-lg font-bold flex items-center justify-center gap-2 cursor-pointer shadow-[0_6px_18px_rgb(0_0_0/.35)] focus-visible:outline-[3px] focus-visible:outline-solid focus-visible:outline-info focus-visible:outline-offset-2"
                onClick={end}>
                {hangUpIcon}<span>End call</span>
              </button>
              {chatBtn}
            </div>
          </>
        ) : (
          <>
            <div className="call-row flex justify-center items-start gap-6 w-full">
              {controls.mute && <MuteButton sdk={sdk} state={state} round />}
              <SpeakerButton state={state} speaker={speaker} onToggle={onSpeaker} round />
              {chatBtn}
            </div>
            <button type="button" className="call-end w-full h-16 rounded-[999px] border-0 bg-err text-[#fff] text-xl font-bold flex items-center justify-center gap-3 cursor-pointer shadow-[0_6px_18px_rgb(0_0_0/.35)] focus-visible:outline-[3px] focus-visible:outline-solid focus-visible:outline-info focus-visible:outline-offset-2"
              onClick={end}>
              {hangUpIcon}<span>End call</span>
            </button>
          </>
        )}
      </div>
    </div>
  )
}
