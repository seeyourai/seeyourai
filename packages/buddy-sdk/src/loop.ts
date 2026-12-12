// When the buddy's render loop should run. A pure decision (no DOM, no clock of its own) so a test
// can walk through it: the renderer asks it before every frame and the page asks it for its own
// brain ticker. A page that is hidden, or a buddy scrolled out of sight, draws nothing; a buddy
// that has been calm for a while stops too and wakes the moment anything happens.

/** How long a calm buddy keeps its slow loop before it stops drawing (ms). */
export const IDLE_PAUSE_MS = 20_000;
/** In a call, a calm buddy never stops: one frame in this many (about 10 per second at 60 Hz), enough for a blink and breathing. */
export const CALM_CALL_EVERY = 6;
/** While calm but not yet stopped: draw one frame in this many (about 12 per second at 60 Hz). */
export const CALM_EVERY = 5;
/** The page's brain ticker: when nothing has changed for this long, poll slowly. */
export const BRAIN_QUIET_MS = 1000;
/** The slow poll (ms), while the brain is quiet. A voice starting waits at most this long. */
export const BRAIN_SLOW_MS = 100;

export interface LoopInput {
  disposed: boolean;
  hidden: boolean;
  /** Scrolled out of view (an IntersectionObserver said so). */
  offscreen: boolean;
  /** The state's own `paused` flag. */
  paused: boolean;
  /** Nothing is moving: idle phase, no feeling, no hop or turn, no posing. */
  calm: boolean;
  /** Time since anything last happened to it (ms). */
  idleMs: number;
  /** A live call is on: a frozen face would read as a dead call, so a calm buddy slows down but does not stop. */
  inCall: boolean;
  /** The eyes are shut or closing: finish the blink before stopping. */
  blinking: boolean;
}

export type LoopPlan =
  | { run: false }
  /** Draw one frame in `every` animation frames (1 = all of them). */
  | { run: true; every: number };

export function loopPlan(i: LoopInput): LoopPlan {
  if (i.disposed || i.hidden || i.offscreen || i.paused) return { run: false };
  if (!i.calm) return { run: true, every: 1 };
  if (i.idleMs >= IDLE_PAUSE_MS) {
    if (i.inCall) return { run: true, every: CALM_CALL_EVERY };
    if (!i.blinking) return { run: false };
  }
  return { run: true, every: CALM_EVERY };
}

/** The page's ticker for the state machine: every frame while things change, a slow poll once quiet, nothing while hidden. */
export function brainTickPlan(i: { hidden: boolean; quietMs: number }): 'stop' | 'frame' | number {
  if (i.hidden) return 'stop';
  return i.quietMs >= BRAIN_QUIET_MS ? BRAIN_SLOW_MS : 'frame';
}
