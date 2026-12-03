// What is the owner's own on the talk page (TalkView): the talk SDK's pieces (its ui entry) put
// together, the explainers, the voice menu.

import { useId, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react'
import type { ChatLine, VoiceAvailability } from '../api.ts'
import { MessageBody } from './ChatThread.tsx'
import { BotName } from './bot-badges.tsx'
import { stripMarkers } from '../../lib/channels/chat-markers.ts'
import { stripSuffix } from '../../../packages/talk-sdk/src/browser/conversation.ts'
import { FEATURED_VOICES, isKokoro, HIGH_PITCH, prettyVoice, speechEngineSentence } from '../../../packages/talk-sdk/src/browser/prefs.ts'
import type { PageSDK, SdkBot, SdkState } from '../../../packages/talk-sdk/src/browser/sdk.ts'
import { Answer, Conversation, TalkStage } from '../../../packages/talk-sdk/src/ui.ts'

// ---------------------------------------------------------------- explainers

function InsecureExplainer() {
  const origin = location.origin
  return (
    <div className="card talk-explainer">
      <h3>🔒 The microphone needs a secure page</h3>
      {!window.isSecureContext ? (
        <>
          <p className="small">
            Browsers only allow microphone access on <b>https</b> pages (or <code>localhost</code>). This page was
            opened at <code>{origin}</code>, which is plain http, so recording is blocked.
          </p>
          <p className="small"><b>Option 1 —</b> open the dashboard over https, if this host has an https address (for example its tailnet name).</p>
          <p className="small"><b>Option 2 —</b> tell Chrome to treat this address as secure:</p>
          <ol className="small">
            <li>Open <code>chrome://flags/#unsafely-treat-insecure-origin-as-secure</code></li>
            <li>Add <code>{origin}</code> to the box and set it to <b>Enabled</b></li>
            <li>Relaunch Chrome, then reload this page</li>
          </ol>
        </>
      ) : (
        <p className="small">This browser has no microphone recording API (<code>navigator.mediaDevices</code> / <code>MediaRecorder</code>). Try a current Chrome.</p>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- the stage

/** Why the mic can't be used here (null = it can). */
export function micBlocked(state: SdkState, avail: VoiceAvailability | null): 'insecure' | 'no-whisper' | null {
  if (!state.mic) return 'insecure'
  if (avail && !avail.transcribe.ok) return 'no-whisper'
  return null
}

/** The stage, or the explainer for why there is none. */
export function OwnerStage({ sdk, state, avail, onPointerDown, now, setup }: {
  sdk: PageSDK<SdkBot>
  state: SdkState
  avail: VoiceAvailability | null
  onPointerDown: (e: RPointerEvent<HTMLElement>) => void
  now: number
  /** In its place: setting up speech. */
  setup?: ReactNode
}) {
  if (micBlocked(state, avail) === 'insecure') return <InsecureExplainer />
  if (setup) return setup
  return <TalkStage sdk={sdk} state={state} now={now} onPointerDown={onPointerDown} disabled={!avail?.transcribe.ok || !state.bot}
    hint="Hold the button (or the space bar) while you talk, or tap Live and just talk." />
}

// ---------------------------------------------------------------- panels

/** "You said …" and the bot's answer (tap to hear it again). */
export function RepliesPanel({ sdk, state, onImage }: { sdk: PageSDK<SdkBot>; state: SdkState; onImage: (url: string) => void }) {
  const bot = state.bot ?? ''
  return <Answer heard={state.heard} typed={state.heardTyped} replies={state.replies} onReplay={() => void sdk.talk.replay()}
    replied={<><BotName bot={bot} /> replied · tap to replay</>}
    render={r => <MessageBody bot={bot} text={r.text} onImage={onImage} links={sdk.can('links')} />}
    empty="What you say and the answer appear here." />
}

/** One line: mute, and everything about the voice folded away. */
export function VoicePanel({ sdk, state, live }: { sdk: PageSDK<SdkBot>; state: SdkState; live: boolean }) {
  const v = state.voice
  const [open, setOpen] = useState(false)
  const id = useId()
  const name = v.effEngine === 'piper' ? prettyVoice(v.voice || v.host.defaultVoice || 'local') : 'Browser'
  return (
    <div className="talk-voice-panel">
      <div className="talk-voice-line">
        <button type="button" className={`chip ${v.muted ? 'on' : ''}`} onClick={() => void sdk.voice.set({ muted: !v.muted })} aria-pressed={v.muted}>
          {v.muted ? '🔇 Muted' : '🔊 Speak replies'}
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

/** The last few lines of the voice thread, folded away. */
export function HistoryPanel({ lines, bot, you = 'you' }: { lines: ChatLine[]; bot: string | null; you?: string }) {
  const recent = lines.slice(-8).map(l => ({
    id: l.id, from: l.direction === 'in' ? 'me' as const : 'bot' as const, text: stripMarkers(stripSuffix(l.text)) || '🖼',
  }))
  if (!recent.length) return null
  return (
    <details className="talk-history">
      <summary className="small muted">Recent in the voice thread</summary>
      <Conversation lines={recent} you={you} bot={bot} />
    </details>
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
