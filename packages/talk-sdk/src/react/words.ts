// The default words of the pieces in this folder. Every piece takes its own as props.

import { elapsed } from '../browser/conversation.ts'
import type { LiveChatEnd, LiveNote } from '../browser/live-chat.ts'
import type { LiveMissing, LiveState, SdkState, TalkPhase } from '../browser/sdk.ts'
import type { OrbLook } from './orb-look.ts'

/** What the button is called in every phase (it shows no words itself). */
export const FACE: Record<TalkPhase, { label: string }> = {
  idle: { label: 'Hold to talk' },
  starting: { label: 'Getting ready' },
  recording: { label: 'Listening… let go to send' },
  transcribing: { label: 'Transcribing' },
  sending: { label: 'Sending' },
  waiting: { label: 'Waiting for reply' },
  speaking: { label: 'Speaking — hold to interrupt' },
  error: { label: 'Hold to try again' },
}
export type Face = typeof FACE

/** The line under the orb: short, it is one line. */
export const ORB_WORDS: Record<OrbLook, string> = {
  idle: 'Hold to talk',
  opening: 'Getting ready',
  listening: 'Listening',
  hearing: 'Hearing you',
  understanding: 'Thinking…',
  thinking: 'Thinking…',
  speaking: 'Speaking',
  error: 'Hold to try again',
}
export type OrbWords = typeof ORB_WORDS
/** Thinking this long: the seconds are shown as well. */
export const SECONDS_AFTER_MS = 5000

/** What one can do now. */
export interface Hints { holding: string; speaking: string; live: string; liveSpeaking: string }
export const HINTS: Hints = {
  holding: 'Let go to send',
  speaking: 'Hold to interrupt',
  live: 'Tap the circle to stop',
  liveSpeaking: 'Talk to interrupt, tap the circle to stop',
}
export function hintFor(s: SdkState, h: Hints = HINTS): string {
  if (s.live.on) return s.live.phase === 'speaking' ? h.liveSpeaking : h.live
  return s.phase === 'recording' ? h.holding : s.phase === 'speaking' ? h.speaking : ''
}

/** The microphone's mute (live.mute): the button, and what the screen reader is told. */
export interface MuteWords {
  /** The button's name while the mic is on / muted. */
  mute: string
  unmute: string
  /** The words on the big button: what a tap does. */
  muteShort: string
  unmuteShort: string
  /** The stage's word and line while muted. */
  muted: string
  mutedLine: string
  /** Announced to a screen reader when it changes. */
  saidMuted: string
  saidOn: string
}
export const MUTE_WORDS: MuteWords = {
  mute: 'Mute microphone',
  unmute: 'Unmute microphone',
  muteShort: 'Mute',
  unmuteShort: 'Unmute',
  muted: 'Muted',
  mutedLine: 'Muted: nothing you say is heard until you unmute.',
  saidMuted: 'Microphone muted',
  saidOn: 'Microphone on',
}

/** The call's speaker (SpeakerButton). */
export interface SpeakerWords {
  /** The button's name and its word: the same whatever the state (`aria-pressed` says it is on). */
  speaker: string
  /** Announced to a screen reader when it changes. */
  saidOn: string
  saidOff: string
}
export const SPEAKER_WORDS: SpeakerWords = {
  speaker: 'Speaker',
  saidOn: 'Speaker on',
  saidOff: 'Speaker off',
}

/** The recording bar of a hold (RecordingBar). */
export interface RecordingWords {
  /** Name of the bar, for a screen reader. */
  recording: string
  /** While holding: the way to cancel. */
  slide: string
  /** Dragged far enough: let go to cancel. */
  release: string
  /** While the space bar is held (nothing to slide). */
  escape: string
  cancel: string
  send: string
  /** Shown a moment after a cancel. */
  cancelled: string
  /** Over the mic: drag up to lock. */
  lock: string
  /** Announced when it locks. */
  saidLocked: string
}
export const RECORDING_WORDS: RecordingWords = {
  recording: 'Recording',
  slide: 'Slide to cancel',
  release: 'Release to cancel',
  escape: 'Esc to cancel',
  cancel: 'Cancel',
  send: 'Send',
  cancelled: 'Cancelled',
  lock: 'Slide up to lock',
  saidLocked: 'Recording locked. Cancel or send when you are done.',
}

export const SLOW_NOTICE_MS = 20_000
/** A status sentence for a small place: while waiting it is a fact (elapsed time), never a guess. */
export function statusLine(s: SdkState, now: number): string {
  if (s.phase === 'waiting' && s.waitStart !== null) {
    const ms = now - s.waitStart
    return `Asked ${s.bot ?? ''} — ${ms > SLOW_NOTICE_MS ? 'still waiting' : 'waiting'} · ${elapsed(ms)}`
  }
  return s.status
}

/** What the level bars say next to them. */
export const LEVEL_WORDS = { quiet: 'Listening', heard: 'Hearing you' }
/** The same while holding. */
export const HOLD_LEVEL_WORDS = { quiet: 'Listening… let go to send', heard: 'Hearing you… let go to send' }

export interface LiveWords {
  /** Why it cannot start on this page. */
  missing: Record<LiveMissing, string>
  start: string
  stop: string
  /** The same on the sign, next to "mic is on". */
  stopShort: string
  micOn: string
  /** The sign's words while the microphone is muted (live.mute). Optional: without it the default is used. */
  micMuted?: string
  /** The call timer's name for a screen reader: "Call time 4 minutes 12 seconds". Optional: without it the default is used. */
  callTime?: string
  notes: Record<LiveNote, (bot: string, detail: string) => string>
  ends: Record<LiveChatEnd, (detail: string) => string>
}
export const LIVE_WORDS: LiveWords = {
  missing: {
    secure: 'Live needs a secure (https) page',
    mic: 'This browser cannot record',
    meter: 'Live needs a sound level, and this page has none',
  },
  start: 'Live',
  stop: 'Stop live',
  stopShort: 'Stop',
  micOn: 'Mic is on',
  micMuted: 'Mic is muted',
  callTime: 'Call time',
  notes: {
    queued: (bot, said) => `${bot || 'The agent'} still owes an earlier answer. Sent right after it: “${said}”`,
    'not-heard': () => "I didn't catch any words. Say it again.",
    failed: (_b, detail) => `That didn't go through${detail ? `: ${detail}` : ''}. Say it again.`,
    reacted: bot => `${bot || 'The agent'} answered with a reaction.`,
    'not-sent': () => 'What you said last was not sent.',
    echo: (bot, said) => said
      ? `Not sent: it sounded like ${bot || 'the agent'}'s own voice (“${said}”). Say it again, or tap Stop speaking first.`
      : `Not heard over ${bot || 'the agent'}'s voice. Tap Stop speaking, or hold to talk.`,
  },
  ends: {
    stopped: () => 'Live is off. The mic is closed.',
    idle: () => "Live went off because nobody spoke for a while. The mic is closed.",
    hidden: () => 'Live went off because the page was left. The mic is closed.',
    'mic-lost': () => 'Live went off because the microphone stopped: a call, or another app took it.',
    'mic-blocked': () => "The browser didn't give this page the microphone. Allow it and try again.",
    error: detail => `Live couldn't start: the microphone gave no sound level${detail ? ` (${detail})` : ''}.`,
    timeout: () => 'Live went off because no answer came. If one arrives it will still appear here.',
    noisy: () => 'Live went off because there was sound without a pause. Try somewhere quieter.',
    'bot-changed': () => 'Live went off because you changed who you talk to.',
  },
}

/** What came of the last thing said, or why live went off; '' = nothing to say. */
export function liveNote(l: LiveState, bot: string, w: LiveWords = LIVE_WORDS): string {
  if (l.on) return l.note ? w.notes[l.note](bot, l.detail) : ''
  return l.end ? w.ends[l.end](l.detail) + (l.note ? ` ${w.notes[l.note](bot, '')}` : '') : ''
}
