// The visible pieces of the talk SDK. They need React and the SDK, and ui.css.

export { HoldButton, MINI_ICON, type HoldButtonProps } from './HoldButton.tsx'
export { LiveButton, LiveNews, LiveSign } from './Live.tsx'
export { Orb, OrbWord, useOrbLook } from './Orb.tsx'
export { orbLook, type OrbLook } from './orb-look.ts'
export { MicIcon, Ring, SpeakerIcon, StopIcon, WavesIcon } from './icons.tsx'
export { levelPainter, MicLevel } from './MicLevel.tsx'
export { Answer, Conversation } from './Conversation.tsx'
export { TalkStage } from './TalkStage.tsx'
export { useHoldToTalk, useSdkState, useWaitClock } from './hooks.ts'
export {
  FACE, HINTS, hintFor, HOLD_LEVEL_WORDS, LEVEL_WORDS, LIVE_WORDS, liveNote, ORB_WORDS, SECONDS_AFTER_MS, SLOW_NOTICE_MS, statusLine,
  type Face, type Hints, type LiveWords, type OrbWords,
} from './words.ts'
