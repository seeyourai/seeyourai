// What is the owner's own on the talk page (TalkView): the talk SDK's pieces (its ui entry) put
// together around the bot's avatar (the card), the explainers, the voice menu.

import { useId, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import type { ChatLine, VoiceAvailability } from '../api.ts'
import { BotName } from './bot-badges.tsx'
import { Link } from './bot-parts.tsx'
import { stripMarkers } from '../../lib/channels/chat-markers.ts'
import { parseAbout } from '../../lib/channels/task-about.ts'
import { stripSuffix } from '../../../packages/talk-sdk/src/browser/conversation.ts'
import { FEATURED_VOICES, isKokoro, HIGH_PITCH, prettyVoice, speechEngineSentence } from '../../../packages/talk-sdk/src/browser/prefs.ts'
import type { PageSDK, SdkBot, SdkState } from '../../../packages/talk-sdk/src/browser/sdk.ts'
import type { HoldGesture } from '../../../packages/talk-sdk/src/browser/hold-gesture.ts'
import { Conversation, HoldButton, LiveButton, LiveNews, LockHint, MUTE_WORDS, MuteButton, MutedBanner, Orb, ORB_WORDS, OrbWord, RecordingBar, SpeakerButton, StopIcon, useHoldGesture, type SpeakerState } from '../../../packages/talk-sdk/src/ui.ts'
import { avatarStyle, BotAvatar } from '../avatar/BotAvatar.tsx'
import { PictureImageFrame, usePictureLook } from './BotPicture.tsx'
import { showStopSpeaking } from '../talk-chat.ts'

// ---------------------------------------------------------------- explainers

/**
 * No microphone on this page: one small line, with how to turn it on folded under it. Small on
 * purpose: chat and typing still work, so it must not read as the page being broken.
 */
export function MicNote() {
  const origin = location.origin
  const insecure = !window.isSecureContext
  return (
    <details className="talk-micnote">
      <summary>
        <span>🎙 {insecure ? 'No microphone on a plain http page.' : 'This browser cannot record.'}</span>{' '}
        <span className="talk-micnote-how">{insecure ? 'How to turn it on' : 'Why'}</span>
      </summary>
      {insecure ? (
        <div className="talk-micnote-body">
          <p>
            Browsers only allow the microphone on <b>https</b> pages (or <code>localhost</code>), and this page is{' '}
            <code>{origin}</code>.
          </p>
          <p><b>Option 1 —</b> open the dashboard over https, if this host has an https address (for example its tailnet name).</p>
          <p><b>Option 2 —</b> tell Chrome to treat this address as secure:</p>
          <ol>
            <li>Open <code>chrome://flags/#unsafely-treat-insecure-origin-as-secure</code></li>
            <li>Add <code>{origin}</code> to the box and set it to <b>Enabled</b></li>
            <li>Relaunch Chrome, then reload this page</li>
          </ol>
        </div>
      ) : (
        <div className="talk-micnote-body">
          <p>This browser has no microphone recording API (<code>navigator.mediaDevices</code> / <code>MediaRecorder</code>). Try a current Chrome.</p>
        </div>
      )}
    </details>
  )
}

// ---------------------------------------------------------------- the stage

/** Why there is no microphone on this page, in a few words: the chat composer's mic button and
 *  the talk card say the same. */
export function micOffWords(): string {
  return window.isSecureContext ? 'This browser cannot record' : 'The microphone needs an https page'
}

/** Why the mic can't be used here (null = it can). */
export function micBlocked(state: SdkState, avail: VoiceAvailability | null): 'insecure' | 'no-whisper' | null {
  if (!state.mic) return 'insecure'
  if (avail && !avail.transcribe.ok) return 'no-whisper'
  return null
}

/** The stage, or setting up speech in its place. With no microphone the card stays, its buttons
 *  off and the line under it saying why (MicNote). */
export function OwnerStage({ sdk, state, avail, onPointerDown, gesture, now, setup, onMinimize, details, speaker = null, onSpeaker }: {
  sdk: PageSDK<SdkBot>
  state: SdkState
  avail: VoiceAvailability | null
  onPointerDown: (e: RPointerEvent<HTMLElement>) => void
  /** The recording bar's gestures (useHoldToTalk with `gesture`). */
  gesture: HoldGesture
  now: number
  /** In its place: setting up speech. */
  setup?: ReactNode
  /** Make the buddy small again: back to the conversation. */
  onMinimize?: () => void
  /** The bot's page (on Settings): its name on the card leads there. */
  details?: string | null
  /** The call's speaker, when Live is a call in the app that can switch it (app-call.ts); else null. */
  speaker?: SpeakerState | null
  onSpeaker?: (on: boolean) => void
}) {
  const noMic = micBlocked(state, avail) === 'insecure'
  if (setup && !noMic) return setup
  return <CardStage sdk={sdk} state={state} now={now} onPointerDown={onPointerDown} gesture={gesture} disabled={noMic || !avail?.transcribe.ok || !state.bot}
    note={noMic ? <MicNote /> : undefined} onMinimize={onMinimize} details={details} speaker={speaker} onSpeaker={onSpeaker} />
}

/** The card's tag: what it is doing, in words for a face rather than a button. */
const CARD_WORDS = { ...ORB_WORDS, idle: 'Ready to talk', error: 'Something went wrong' }
/** With no bot picked there is no one to be ready for. */
const NO_BOT_WORDS = { ...CARD_WORDS, idle: 'Pick an agent' }
/** While the microphone is muted nothing is "listened" to. */
const MUTED_WORDS = { ...CARD_WORDS, listening: MUTE_WORDS.muted, hearing: MUTE_WORDS.muted }

const TOUCHED_KEY = 'sya:talk-avatar-touched'

/**
 * The card: the bot's avatar (or, while it loads or if it cannot be drawn, the orb) fills a
 * rounded card in the bot's colour, its name and state on a tag over the card's foot, one line
 * of what to do, then a wide hold-to-talk bar where the thumb is and Live as a pill under it.
 */
function CardStage({ sdk, state, now, onPointerDown, gesture, disabled, note, onMinimize, details, speaker, onSpeaker }: {
  sdk: PageSDK<SdkBot>
  state: SdkState
  now: number
  onPointerDown: (e: RPointerEvent<HTMLElement>) => void
  gesture: HoldGesture
  disabled: boolean
  /** How to turn the microphone on: opened by the "Mic is off" button. */
  note?: ReactNode
  onMinimize?: () => void
  details?: string | null
  speaker: SpeakerState | null
  onSpeaker?: (on: boolean) => void
}) {
  // "tap me · drag me" until the first touch, on this device.
  const [touched, setTouched] = useState(() => { try { return localStorage.getItem(TOUCHED_KEY) === '1' } catch { return true } })
  const touch = () => { if (!touched) { setTouched(true); try { localStorage.setItem(TOUCHED_KEY, '1') } catch { /* private mode */ } } }
  const [drawn, setDrawn] = useState(false)
  const bot = state.bot ?? ''
  const look = usePictureLook(bot)
  const { phase } = state
  // No bot yet: the card asks for one and its button is off. No microphone on this page: the card
  // says so, and its button opens how to turn it on.
  const noBot = !state.bot
  const micOff = !state.mic
  const [help, setHelp] = useState(false)
  const helpId = useId()
  const on = state.live.on
  const muted = on && state.live.micMuted
  const held = useHoldGesture(gesture)
  const barOn = held.active || held.cancelled
  const bar = on ? 'Stop live talk' : held.locked ? 'Recording locked' : held.armed ? 'Let go to cancel' : phase === 'recording' ? 'Let go to send' : phase === 'speaking' ? 'Hold to interrupt' : 'Hold to talk'
  const line = muted && !state.status && !state.live.note ? MUTE_WORDS.mutedLine : state.status
    || (on ? (state.live.note ? <LiveNews state={state} /> : 'Just talk, I am listening.')
      : state.live.end ? <LiveNews state={state} />
        : phase === 'idle' ? `Hold the button (or the space bar) and talk to ${bot || 'your agent'}, or tap Live.` : '')
  const orb = <div className="talk-card-orb"><Orb sdk={sdk} state={state} /></div>
  return (
    <div className={`talk-card-stage${on ? ' is-live' : ''}${muted ? ' is-muted' : ''}`} style={bot ? avatarStyle(bot) : undefined}>
      <div className="talk-card" onPointerDown={touch}>
        <MutedBanner state={state} className="talk-card-muted" />
        {bot ? (look.kind === 'image' ? <PictureImageFrame src={look.src} fallback={orb} /> : <BotAvatar key={bot} bot={bot} talk={sdk} touch fallback={orb} onShown={s => setDrawn(s !== 'none')} />) : <div className="bot-avatar-fallback">{orb}</div>}
        {look.kind !== 'image' && drawn && !touched && <span className="talk-card-hint" aria-hidden="true">tap me · drag me</span>}
        {onMinimize && (
          <button type="button" className="talk-card-min" onClick={onMinimize} onPointerDown={e => e.stopPropagation()} aria-label="Make the buddy small" title="Make the buddy small">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 14h6v6M20 10h-6V4M10 14l-7 7M14 10l7-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        )}
        <div className="talk-card-tag">
          <NameTo bot={bot} details={details} />
          <OrbWord sdk={sdk} state={state} now={now} words={noBot ? NO_BOT_WORDS : muted ? MUTED_WORDS : CARD_WORDS} className="talk-card-word" />
        </div>
      </div>
      {/* One slot, always as high as the bar, so nothing moves when the bar comes and goes. */}
      <div className="talk-card-line" aria-live={barOn ? 'off' : 'polite'}>
        {barOn ? <RecordingBar gesture={gesture} /> : noBot ? 'Pick an agent at the top to talk to.' : micOff ? `${micOffWords()}.` : line}
      </div>
      <div className={`talk-card-bar ${phase}${on ? ' live' : ''}`}>
        {micOff ? (
          <button type="button" className="psdk-hold talk-card-fix" aria-expanded={help} aria-controls={helpId} onClick={() => setHelp(o => !o)}>
            <span>Mic is off: how to fix</span>
          </button>
        ) : (
          <HoldButton sdk={sdk} state={state} onPointerDown={onPointerDown} disabled={disabled || noBot} why={noBot ? 'Pick an agent' : undefined}>
            <span>{bar}</span>
          </HoldButton>
        )}
        {!micOff && !on && <LockHint gesture={gesture} />}
        {/* Beside Stop, not under it: the page is no taller for it (the sticky Live strip covers what is below the fold). */}
        {on && onSpeaker && <SpeakerButton state={state} speaker={speaker} onToggle={onSpeaker} className="flex-none h-16 min-w-24 px-4" />}
        {on && <MuteButton sdk={sdk} state={state} className="talk-card-mute" />}
      </div>
      {micOff && <div id={helpId} className="talk-card-help" hidden={!help}>{note ?? <MicNote />}</div>}
      {!on && !micOff && sdk.can('live') && <div className="talk-card-live"><LiveButton sdk={sdk} state={state} disabled={disabled} /></div>}
    </div>
  )
}

/** A bot's name in bold; a link to its page when it has one here (`details`). */
function NameTo({ bot, details }: { bot: string; details?: string | null }) {
  const name = <b><BotName bot={bot} /></b>
  return details ? <Link className="talk-name-link" to={details}>{name}<span className="talk-name-go" aria-hidden="true">›</span></Link> : name
}

/** Above the composer while a reply is being spoken: one tap stops the voice of THIS reply. The next
 *  reply is spoken as before (that is the Speak replies switch in the ⋮ menu). */
export function StopSpeaking({ sdk, state }: { sdk: PageSDK<SdkBot>; state: SdkState }) {
  if (!showStopSpeaking(state)) return null
  return (
    <button type="button" className="talk-stop-speaking" onClick={() => void sdk.hush().catch(() => { /* */ })}>
      <StopIcon /><span>Stop speaking</span>
    </button>
  )
}

// ---------------------------------------------------------------- panels

/** One line: mute, and everything about the voice folded away. */
export function VoicePanel({ sdk, state, live }: { sdk: PageSDK<SdkBot>; state: SdkState; live: boolean }) {
  const v = state.voice
  const [open, setOpen] = useState(false)
  const id = useId()
  const name = v.effEngine === 'piper' ? prettyVoice(v.voice || v.host.defaultVoice || 'local') : 'Browser'
  const speakOn = v.speakReplies && !v.muted
  return (
    <div className="talk-voice-panel">
      <div className="talk-voice-line">
        <button type="button" className={`chip ${speakOn ? 'on' : ''}`}
          onClick={() => void sdk.voice.set({ speakReplies: !speakOn, ...(!speakOn && v.muted ? { muted: false } : {}) })}
          aria-pressed={speakOn}>
          {speakOn ? '🔊 Speak replies' : '🔇 Speak replies'}
        </button>
        <button type="button" className="chip talk-voice-open" aria-expanded={open} aria-controls={id} onClick={() => setOpen(o => !o)}>
          <span>Voice</span><span className="faint talk-voice-name">{name}</span><span className="talk-voice-caret" aria-hidden="true" />
        </button>
        <span className="spacer" />
        <span className="tiny faint talk-voice-live" title="live updates over the chat websocket">{live ? '● live' : '○ reconnecting'}</span>
      </div>
      {open && <div id={id}><VoiceControls sdk={sdk} state={state} /></div>}
    </div>
  )
}

/** The voice engine, the voice menu (Kokoro ★ featured, Piper), pitch, speed, the higher-voice preset. */
function VoiceControls({ sdk, state }: { sdk: PageSDK<SdkBot>; state: SdkState }) {
  const v = state.voice
  const h = v.host
  const set = (patch: Parameters<PageSDK['voice']['set']>[0], sample = false) => void sdk.voice.set(patch, { sample })
  const sample = () => void sdk.voice.sample()
  return (
    <div className="row talk-controls">
      {h.ok && (
        <span className="chips" role="radiogroup" aria-label="Voice">
          {(['browser', 'piper'] as const).map(e => (
            <button key={e} type="button" role="radio" aria-checked={v.effEngine === e} className={`chip ${v.effEngine === e ? 'on' : ''}`}
              onClick={() => set({ engine: e }, true)}>
              {e === 'browser' ? 'Browser voice' : `Local voice (${prettyVoice(h.defaultVoice || 'piper')})`}
            </button>
          ))}
        </span>
      )}
      {v.effEngine === 'piper' && h.voices.length > 1 && (
        <select className="talk-voice" aria-label="Local voice" value={v.voice === h.defaultVoice ? '' : v.voice} onChange={e => set({ voice: e.target.value }, true)}>
          <option value="">{prettyVoice(h.defaultVoice || 'default')} (default)</option>
          {h.voices.some(isKokoro) && (
            <optgroup label="Kokoro">
              {h.voices.filter(x => isKokoro(x) && x !== h.defaultVoice).map(x =>
                <option key={x} value={x}>{FEATURED_VOICES.has(x) ? '★ ' : ''}{prettyVoice(x)}</option>)}
            </optgroup>
          )}
          {h.voices.some(x => !isKokoro(x)) && (
            <optgroup label="Piper">
              {h.voices.filter(x => !isKokoro(x) && x !== h.defaultVoice).map(x => <option key={x} value={x}>{prettyVoice(x)}</option>)}
            </optgroup>
          )}
        </select>
      )}
      <label className="talk-pitch small" title="Pitch — higher sounds younger; speed stays the same">
        Pitch
        <input type="range" min={0.5} max={2} step={0.05} value={v.pitch}
          onChange={e => set({ pitch: Number(e.target.value) })}
          onPointerUp={sample} onKeyUp={sample} />
        <span className="tiny faint">{v.pitch.toFixed(2)}×</span>
      </label>
      <label className="talk-pitch small" title="Speed — how fast replies are read out">
        Speed
        <input type="range" min={0.5} max={2} step={0.05} value={v.rate}
          onChange={e => set({ rate: Number(e.target.value) })}
          onPointerUp={sample} onKeyUp={sample} />
        <span className="tiny faint">{v.rate.toFixed(2)}×</span>
      </label>
      <button type="button" className={`chip ${v.pitch === HIGH_PITCH ? 'on' : ''}`}
        onClick={() => set({ pitch: v.pitch === HIGH_PITCH ? 1 : HIGH_PITCH }, true)}>
        Higher voice
      </button>
    </div>
  )
}

/** Expanded, the conversation folds to its last two lines, as captions under the buddy; tapping
 *  them unfolds it again (`onOpen`). */
export function Captions({ lines, bot, onOpen }: { lines: ChatLine[]; bot: string | null; onOpen: () => void }) {
  const recent = lines.slice(-2).map(l => ({
    id: l.id, from: l.direction === 'in' ? 'me' as const : 'bot' as const, text: stripMarkers(stripSuffix(parseAbout(l.text)?.rest ?? l.text)) || '🖼',
  }))
  return (
    <div className="talk-captions" aria-live="polite">
      {recent.length ? <Conversation lines={recent} you="you" bot={bot} /> : <p className="small muted">What you say and the answers appear here.</p>}
      <button type="button" className="chip talk-captions-open" onClick={onOpen}>Whole conversation</button>
    </div>
  )
}

export function PrivacyNote({ state }: { state: SdkState }) {
  return (
    <p className="tiny faint talk-privacy">
      Audio is transcribed on this host (whisper.cpp) and never sent to a cloud service. Replies are spoken by{' '}
      {speechEngineSentence(state.voice)}.
    </p>
  )
}
