// The visible pieces of the talk SDK. They need React and the SDK, and ui.css.

export { HoldButton, MINI_ICON, type HoldButtonProps } from './HoldButton.tsx'
export { CallTimer, LiveButton, LiveNews, LiveSign, MuteButton, MutedBanner, SpeakerButton, type SpeakerState } from './Live.tsx'
export { LockHint, RecordingBar } from './RecordingBar.tsx'
export { Orb, OrbWord, useOrbLook } from './Orb.tsx'
export { orbLook, type OrbLook } from './orb-look.ts'
export { LockIcon, MicIcon, MicOffIcon, Ring, SpeakerIcon, StopIcon, WavesIcon } from './icons.tsx'
export { levelPainter, MicLevel } from './MicLevel.tsx'
export { Answer, Conversation } from './Conversation.tsx'
export { TalkStage } from './TalkStage.tsx'
export { useCallElapsed, useHoldGesture, useHoldToTalk, useMuteKey, useSdkState, useWaitClock, type LiveHoldKeys } from './hooks.ts'
export {
  FACE, HINTS, hintFor, HOLD_LEVEL_WORDS, LEVEL_WORDS, LIVE_WORDS, liveNote, MUTE_WORDS, ORB_WORDS, RECORDING_WORDS, SECONDS_AFTER_MS, SLOW_NOTICE_MS, SPEAKER_WORDS, statusLine,
  type Face, type Hints, type LiveWords, type MuteWords, type OrbWords, type RecordingWords, type SpeakerWords,
} from './words.ts'
