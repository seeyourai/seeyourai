// A call drawn on the chat itself (TalkView, while Live is on and it is not the On the go page).
// The thread and its composer stay, at the same width as the chat with no call: what both sides say
// fills in as bubbles. The agent's avatar sits in a band at the top — a circle, or (expanded) a video
// tile, the top 45% of a phone and a panel beside the chat on a wide screen — with its name on a pill.
// A small vertical pill in that same band (on the tile, its top corner) hangs up, mutes, expands, and
// (in its menu) chooses Open mic or On the go. It does not take a column beside the messages, and it
// does not cover them or the composer. Speaker sits in the pill when the app can switch it. The
// thread's own "jump to latest" arrow is the one that shows once you have scrolled up. Expand and
// shrink are remembered by the page (talk-chat.ts readCallLayout).
//
// On the go's full-screen page is call-screen.tsx, not this: that mode is one very large mic for when
// you are not reading the thread. Its Chat button lands here, and Return to call goes back.

import { useBotLabel } from '../useBotLabel.ts'
import type { CSSProperties, ReactNode } from 'react'
import { EllipsisVerticalIcon, Maximize2Icon, Minimize2Icon } from 'lucide-react'
import type { PageSDK, SdkBot, SdkState } from '../../../packages/talk-sdk/src/browser/sdk.ts'
import { CallTimer, MuteButton, MutedBanner, MUTE_WORDS, ORB_WORDS, SpeakerButton, useOrbLook, type SpeakerState } from '../../../packages/talk-sdk/src/ui.ts'
import { Button } from './ui/button.tsx'
import { CALL_MIC_WORDS, CALLING, callControls, callStatus, callTop, goMic, type CallLayout, type CallMic } from '../talk-chat.ts'

/** End call: the handset, turned down. The same mark as the On the go page. */
const hangUpIcon = (
  <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden="true" focusable="false">
    <path d="M12 9c-2.6 0-5.1.5-7.4 1.5-.9.4-1.5 1.3-1.5 2.3v2.1c0 .9.8 1.6 1.7 1.5l3-.4c.8-.1 1.4-.8 1.4-1.6v-1.9c.9-.3 1.8-.4 2.8-.4s1.9.1 2.8.4v1.9c0 .8.6 1.5 1.4 1.6l3 .4c.9.1 1.7-.6 1.7-1.5v-2.1c0-1-.6-1.9-1.5-2.3C17.1 9.5 14.6 9 12 9z" />
  </svg>
)

// No `relative` here: the tile also says `absolute`, and both in one class list leaves the face at
// its content height (the avatar is 100% of that, so it collapses and the tile is an empty band).
const FACE = 'call-face overflow-hidden bg-[radial-gradient(circle_at_50%_30%,color-mix(in_srgb,var(--psdk-from)_14%,white),color-mix(in_srgb,var(--psdk-to)_26%,white)_85%)]'

export interface CallInChatProps {
  sdk: PageSDK<SdkBot>
  state: SdkState
  bot: string
  /** The bot's name as the page writes it (its badge, or plain). */
  name?: ReactNode
  /** The bot's avatar, talking. It fills the circle, or the tile when expanded. */
  avatar: ReactNode
  speaker: SpeakerState | null
  onSpeaker: (on: boolean) => void
  /** The bot's colours (avatarStyle), for the circle and the tile. */
  colors?: CSSProperties
  mic?: CallMic
  onMic?: (m: CallMic) => void
  /** Circle over the thread, or the large tile. The page remembers it. */
  layout: CallLayout
  onLayout: (l: CallLayout) => void
  /** A canvas up while expanded: it takes the tile, and the avatar becomes a small circle on it. */
  canvas?: ReactNode
  /** What a hidden canvas leaves while expanded (a button to bring it back). */
  canvasChip?: ReactNode
  /** The thread: bubbles and the composer. */
  children: ReactNode
}

export function CallInChat({ sdk, state, bot, name, avatar, speaker, onSpeaker, colors, mic = 'open', onMic, layout, onLayout, canvas, canvasChip, children }: CallInChatProps) {
  const shown = useBotLabel(bot)
  const look = useOrbLook(sdk, state)
  const live = state.live
  const go = mic === 'go'
  const controls = callControls(mic)
  const tile = layout === 'tile'
  // In On the go the mic is muted by design: that is "Mic off", not the Muted state.
  const muted = !go && live.on && live.micMuted === true
  const m = goMic({ held: live.held === true, latched: live.latched === true })
  const on = m !== 'off'
  const top = callTop(live.phase)
  const doing = top === 'calling' ? CALLING : callStatus({ calling: false, mode: mic, look, word: ORB_WORDS[look], muted, mic: m, mutedWord: MUTE_WORDS.muted })
  const end = () => { void Promise.resolve(sdk.live.stop()).catch(() => { /* already off */ }) }
  const hush = () => { void Promise.resolve(sdk.hush()).catch(() => { /* */ }) }
  const isSpeaking = look === 'speaking' || state.speaking || state.phase === 'speaking' || (live.on && live.phase === 'speaking')
  const ring = muted ? 'shadow-[0_0_0_4px_var(--warn)] [&_.bot-avatar]:grayscale-[.6]' : on ? 'shadow-[0_0_0_4px_var(--ok)]' : 'shadow-[0_8px_30px_rgb(0_0_0/.35)]'
  const statusTone = muted && doing === MUTE_WORDS.muted ? 'text-warn font-semibold' : 'text-dim'

  // The rail lives in the avatar's band (or on the tile). It is not a column beside the thread.
  const pill = (
    <div className="call-pill z-30 flex flex-col items-center gap-1 rounded-full border border-line bg-card/90 p-1 shadow-lg backdrop-blur-sm" data-testid="call-pill">
      <Button type="button" variant="destructive" size="icon-lg" data-testid="call-hangup" aria-label="End call" title="End call"
        className="call-end size-11 rounded-full bg-err! text-[#fff]! hover:bg-err/90! hover:text-[#fff]!" onClick={end}>
        {hangUpIcon}
      </Button>
      {controls.mute && <MuteButton small sdk={sdk} state={state} />}
      <SpeakerButton small state={state} speaker={speaker} onToggle={onSpeaker} />
      <Button type="button" variant="ghost" size="icon" data-testid="call-expand" aria-pressed={tile}
        aria-label={tile ? 'Shrink the avatar' : 'Expand the avatar'} title={tile ? 'Shrink the avatar' : 'Expand the avatar'}
        className="rounded-full" onClick={() => onLayout(tile ? 'circle' : 'tile')}>
        {tile ? <Minimize2Icon aria-hidden="true" /> : <Maximize2Icon aria-hidden="true" />}
      </Button>
      {onMic && (
        <details className="call-options relative">
          <Button asChild variant="ghost" size="icon" className="rounded-full">
            <summary aria-label="Call options" title="Call options" className="list-none [&::-webkit-details-marker]:hidden">
              <EllipsisVerticalIcon aria-hidden="true" />
            </summary>
          </Button>
          {/* Beside the pill, not under it: opening downward lands on the first message. */}
          <div className="absolute right-[calc(100%+6px)] bottom-0 z-40 min-w-36 rounded-xl border border-line bg-popover p-1 shadow-lg">
            <div role="radiogroup" aria-label="Microphone" data-testid="call-mic-switch" className="call-mic flex flex-col gap-0.5">
              {(['open', 'go'] as const).map(k => (
                <button key={k} type="button" role="radio" aria-checked={mic === k} onClick={() => onMic(k)}
                  className={`h-9 rounded-lg border-0 px-3 text-left text-sm font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-info ${mic === k ? 'bg-muted text-fg' : 'bg-transparent text-dim'}`}>
                  {CALL_MIC_WORDS[k]}
                </button>
              ))}
            </div>
          </div>
        </details>
      )}
    </div>
  )

  const who = (
    <div className="pointer-events-none flex max-w-[calc(100%-8rem)] flex-col items-center gap-0.5">
      <div className="call-name flex max-w-full items-center gap-2 rounded-full border border-line bg-card/90 px-3 py-1 text-sm font-semibold shadow-md backdrop-blur-sm">
        <span className="min-w-0 truncate">{name ?? shown}</span>
        {top === 'timer' && <CallTimer state={state} className="text-dim font-semibold" />}
      </div>
      {doing && (isSpeaking ? (
        <button type="button" data-testid="call-status" onClick={hush} aria-label="Stop speaking" title="Tap to stop speaking"
          className={`pointer-events-auto max-w-full truncate rounded-full bg-card/80 px-2 text-xs border-0 cursor-pointer hover:bg-card ${statusTone}`} aria-live={go ? 'polite' : 'off'}>{doing}</button>
      ) : (
        <div data-testid="call-status" className={`max-w-full truncate rounded-full bg-card/80 px-2 text-xs ${statusTone}`} aria-live={go ? 'polite' : 'off'}>{doing}</div>
      ))}
      {!go && <MutedBanner state={state} className="mt-1" />}
    </div>
  )

  return (
    <div data-testid="call-in-chat" data-layout={layout} aria-label={`Call with ${shown}`}
      className={`call-in-chat relative flex min-h-0 min-w-0 flex-1 flex-col ${tile ? 'is-tile desk:flex-row desk:items-stretch' : 'is-circle'} ${muted ? 'is-muted' : ''}`}
      style={colors}>
      {tile ? (
        <div data-testid="call-stage" className="call-stage relative h-[45dvh] w-full shrink-0 desk:h-auto desk:min-h-[320px] desk:w-[min(42%,520px)] desk:self-stretch">
          {/* The pill floats on this corner. Canvas padding keeps its buttons and list clear of it. */}
          <div className={`${FACE} absolute inset-2 rounded-2xl border border-line desk:inset-3 ${canvas ? '' : ring}`}>
            {canvas ?? avatar}
            {canvas && <div className={`${FACE} absolute right-3 bottom-3 size-16 rounded-full ${ring}`}>{avatar}</div>}
          </div>
          {!canvas && <div className="absolute inset-x-0 bottom-3 z-10 flex justify-center">{who}</div>}
          {canvasChip && <div className="absolute top-3 left-3 z-10 right-[4.75rem]">{canvasChip}</div>}
          <div className="absolute top-2 right-2 z-30">{pill}</div>
        </div>
      ) : (
        // One band, as tall as the avatar stack or the rail, whichever is taller. The thread starts
        // under it, so the rail never covers a line or the composer and the list keeps the chat's width.
        <div className="relative z-20 grid shrink-0 justify-items-center">
          <div className="col-start-1 row-start-1 flex w-full flex-col items-center gap-1.5 pt-1 pb-2">
            <div className={`${FACE} relative size-28 rounded-full desk:size-36 ${ring}`}>{avatar}</div>
            {who}
            {canvasChip && <div className="pointer-events-auto w-full max-w-[calc(100%-8rem)] px-3">{canvasChip}</div>}
          </div>
          <div className="col-start-1 row-start-1 self-start justify-self-end p-2">{pill}</div>
        </div>
      )}

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {children}
      </div>
    </div>
  )
}
