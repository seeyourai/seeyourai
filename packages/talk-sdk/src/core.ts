// @seeyourai/talk-sdk — the headless core (also the package's main entry). Browser code, no
// React, no look and no words. The code is in ./browser; the dashboard's /talk page uses the
// same files, so it and every app run the same code. docs/talk-sdk.md says how to use it.

export { TALK_SDK_SOURCES, TALK_SDK_VERSION } from './version.ts'

// A conversation over an app's own server that answers in one go (the small loop)
export {
  createConverse,
  type Converse, type ConverseEvents, type ConverseIO, type ConverseNote, type ConverseOptions, type ConversePhase, type ConversePiece, type ConverseReply, type ConverseState,
} from './browser/converse.ts'

// The whole talk SDK (what the dashboard's talk page runs), over an app's thread
export {
  createPageSDK, GIVE_UP_MS, SDK_VERSION,
  type LiveMissing, type LiveState, type PageSDK, type PageSdkOptions, type SdkBot, type SdkCallbacks, type SdkEvents, type SdkHost,
  type SdkInfo, type SdkState, type SendOptions, type SpeakOptions, type TalkPhase, type Transport,
} from './browser/sdk.ts'
export { appTransport, followThread, fromAppLine, type AppCalls, type AppLine, type FollowOptions } from './browser/app-thread.ts'
export { PROFILES, SdkRefused, type Capability, type ProfileName, type SdkMethod } from './browser/profiles.ts'
export { shouldSpeakReply, SPOKEN_SUFFIX, spokenNote, stripSuffix, toSdkLine, type ChatLine, type SdkLine, type SpokenMode } from './browser/conversation.ts'
export { memoryKV, NO_VOICE_HOST, safeKV, type KV, type VoiceHost, type VoicePatch, type VoicePrefs, type VoiceState } from './browser/prefs.ts'
export type { LiveChatEnd, LiveNote, Transcript, TranscribeOptions } from './browser/live-chat.ts'

// The browser's half
export { browserDeps, createDomSpeech } from './browser/dom-base.ts'
export { domCue, domMeter, domRecorder, micSupported } from './browser/dom-mic.ts'
export { domAwake } from './browser/dom-awake.ts'
export { clipEnvelope, loudness } from './browser/dom-envelope.ts'

// The primitives under all of it
export { callClock, callClockWords, startCallTicker, type CallTickerDeps } from './browser/call-clock.ts'
export { felt, seconds, STAGE_WORDS, STAGES, summarize, turnSpeed, type SpeedRecord, type SpeedSummary, type Stage, type TurnMarks, type TurnSpeed } from './browser/call-speed.ts'
export { createLevelTracker, rmsDb, type Level, type LevelTracker, type MeterFrame } from './browser/level.ts'
export { createTurnDetector, type TurnEvent, type TurnOptions } from './browser/turns.ts'
export { END_PAUSE_DONE_MS, END_PAUSE_MS, END_PAUSE_OPEN_MS, endPauseFor, endpointOf, OPEN_WORDS, type Endpoint } from './browser/endpoint.ts'
export {
  CLAP_HOLD_MAX_MS, CLAP_HOLD_MS, createLive, CUE_GUARD_MS, HOLD_MAX_MS, MUTED_MAX_MS, PAUSED_MAX_MS,
  type ClapCue, type ClapNews, type HoldEnd, type Live, type LiveClapOptions, type LiveDeps, type LiveEnd, type LiveHooks, type LiveOptions, type LivePhase, type LiveTurn,
} from './browser/live.ts'
export { CLAP_DEFAULTS, createClapDetector, measureFrame, pendingMaxMs, type ClapDetector, type ClapJudgement, type ClapOptions, type ClapSignal } from './browser/clap.ts'
export {
  createRecorder, MIN_BLOB_BYTES, MIN_HOLD_MS, pickMime, RELEASE_MIC_AFTER_MS, TAIL_MS,
  type RecDrop, type Recorder, type RecorderDeps, type RecorderHooks, type RecorderLike, type RecPhase, type StreamLike,
} from './browser/recorder.ts'
export {
  CANCEL_DRAG_PX, CANCELLED_FLASH_MS, classifyDrag, createHoldGesture, DRAG_HYSTERESIS_PX, gestureStep, liveHoldRelease, LOCK_DRAG_PX, timerText,
  type GestureAction, type GestureEvent, type GesturePhase, type GestureState, type GestureView, type HoldGesture, type HoldGestureDeps, type LiveHoldEnd, type Point,
} from './browser/hold-gesture.ts'
export { createSpeaker, type SpeechEnvelope, type SpeechMarks, type SpeechOutputs } from './browser/speaker.ts'
export { countWordsInClip, heardSoFar, interruptionNote, MAX_HEARD_SNIPPET_WORDS, splitWords, type HeardSoFar } from './browser/interruption.ts'
export { playPieces, type PieceOutputs, type RenderedPiece } from './browser/pieces.ts'
export { MAX_PIECE, MAX_REPLY, splitSpeech } from './browser/sentences.ts'
export { createTurnNews, type TurnMode, type TurnNews, type TurnReason, type TurnStep } from './browser/turn-news.ts'
export { speakable } from '../../../src/lib/voice/speech-text.ts'
