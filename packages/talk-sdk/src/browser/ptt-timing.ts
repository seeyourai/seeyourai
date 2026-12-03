// Push-to-talk TIMING — the numbers and the small decisions that depend only on
// them. Pure (no DOM, no clock): recorder.ts asks, tests check the boundaries.

/** Keep recording this long after release: people let go WHILE finishing the last word, and
 *  the encoder holds back its final frame. */
export const TAIL_MS = 350

/**
 * A press shorter than this is an accidental tap, judged by how long the button was DOWN: the
 * tail makes every clip longer than the host's own floor (MIN_SPEECH_MS in lib/voice/voice.ts).
 * Short, because a quick "no" is a real answer.
 */
export const MIN_HOLD_MS = 300

/**
 * Hand the microphone back after this long with nothing going on. A warm mic starts at once,
 * but until then the browser shows its recording indicator and, on Android, no other app can
 * record. Nothing is recorded while it is warm.
 */
export const RELEASE_MIC_AFTER_MS = 30_000

/**
 * Some browsers are slow to fire (or never fire) the recorder's `start` event.
 * After this long, a recorder that says it is recording is taken at its word.
 */
export const START_SIGNAL_MS = 1000

/** What letting go means. `capturing`: the recorder has been started for this press. */
export type ReleaseOutcome = 'tap' | 'not-ready' | 'tail'
export function releaseOutcome(o: { pressedAt: number; releasedAt: number; capturing: boolean }): ReleaseOutcome {
  if (o.releasedAt - o.pressedAt < MIN_HOLD_MS) return 'tap'
  return o.capturing ? 'tail' : 'not-ready'
}

/** Where a take is: waiting for the mic, held, or let go and still recording its tail. */
export type TakePhase = 'starting' | 'recording' | 'tail'

/** What pressing means now. During the tail it RESUMES the same recording: one gap-free clip
 *  and one message. While held it does nothing. */
export function pressAction(current: TakePhase | null): 'new' | 'resume' | 'ignore' {
  if (current === null) return 'new'
  return current === 'tail' ? 'resume' : 'ignore'
}

export interface TrackState { readonly muted?: boolean; readonly readyState?: string }
/** A stream still open and delivering sound: start on it at once, without asking again. */
export function streamUsable(active: boolean, tracks: readonly TrackState[]): boolean {
  return active && tracks.every(t => t.readyState !== 'ended' && t.muted !== true)
}
