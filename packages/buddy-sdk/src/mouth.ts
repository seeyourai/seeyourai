// The talking mouth: how loud the voice is right now, turned into how open the mouth is.
//
// Every renderer gets its mouth from here, so two buddies on one page never disagree about a word.
// The level comes from one of three places, best first:
//
//   1. an envelope plus the player's clock: the loudness of the clip at the moment the player
//      is actually at (the talk SDK's `speaking` note carries both). Never early, never late.
//   2. an envelope alone: the same, counted from when it arrived (a little early if the player
//      started late).
//   3. nothing at all (a browser voice gives no loudness): a gentle syllable-like wobble, only
//      until the first envelope of the turn arrives.
//
// The mapping: a quiet floor that keeps the mouth shut between words, then a square-root lift so
// soft syllables still show.

import type { SpeechEnvelope } from '../../talk-sdk/src/browser/speaker.ts';

/** A loudness envelope (the talk SDK's): one level 0..1 per `windowMs` of the clip. */
export type { SpeechEnvelope };

/** Below this loudness the mouth stays shut. */
export const MOUTH_FLOOR = 0.12;
/** The time constant the mouth eases with, in milliseconds. */
export const MOUTH_EASE_MS = 25;

/** Loudness 0..1 to mouth opening 0..1. */
export function mouthFor(level: number): number {
  if (!(level > MOUTH_FLOOR)) return 0;
  return Math.min(1, Math.sqrt((level - MOUTH_FLOOR) / (1 - MOUTH_FLOOR)));
}

/** The envelope's level `sec` seconds into its clip (before it or past its end: silent). */
export function levelAt(e: SpeechEnvelope, sec: number): number {
  const i = Math.floor((sec * 1000) / e.windowMs);
  return i >= 0 && i < e.envelope.length ? e.envelope[i]! : 0;
}

/** Whether `sec` seconds is past the envelope's end. */
export function pastEnd(e: SpeechEnvelope, sec: number): boolean {
  return sec * 1000 >= e.windowMs * e.envelope.length;
}

/** A syllable-like loudness for a voice that gives none: about four beats a second, with word gaps. */
export function wobble(ms: number): number {
  const s = ms / 1000;
  return Math.max(0, Math.sin(s * 25) * 0.5 + Math.sin(s * 7.3) * 0.25 + 0.15);
}

/** Ease the mouth from `cur` toward `target` over `dtMs`. */
export function easeMouth(cur: number, target: number, dtMs: number): number {
  const next = cur + (target - cur) * (1 - Math.exp(-Math.max(0, dtMs) / MOUTH_EASE_MS));
  return next < 0.002 ? 0 : next;
}
