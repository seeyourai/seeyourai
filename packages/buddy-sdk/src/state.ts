// The buddy's state machine: events in, BuddyUpdates out. No renderer and no DOM; the clock is
// injected, so it runs under a test runner.
//
//   const b = createBuddyState()
//   b.subscribe(u => buddy.update(u))           // a renderer, or a wire (postMessage, a socket)
//   b.phase('listening')
//   b.feel('love', { holdMs: 2500 })             // fades in, holds, fades out, then back to the phase's look
//   b.envelope(envelope, clock)                  // the mouth follows the clip the player is playing
//   requestAnimationFrame(function f() { b.tick(); requestAnimationFrame(f) })
//
// Each tick sends only what changed. A renderer that keeps the last value of every field (the
// BuddyUpdate rule) ends up with the whole state. `open` is already the mouth (mouth.ts): a
// renderer scales it to its model and nothing more.

import { type EmoteName, type FeelingName, type Gaze, type Phase, type Posture, type Viseme } from './standard.ts';
import { INITIAL_STATE, applyUpdate, type BuddyState, type BuddyUpdate } from './schema.ts';
import { easeMouth, levelAt, mouthFor, pastEnd, wobble, type SpeechEnvelope } from './mouth.ts';

export interface BuddyStateOptions {
  /** Milliseconds, any origin. Default performance.now (or Date.now). */
  now?: () => number;
  /** A feeling takes this long to fade in, and again to fade out (default 250). */
  fadeMs?: number;
  /** How long a feeling holds when `feel()` is not told (default 2500). null = until cleared. */
  holdMs?: number | null;
  /** While speaking with no loudness of any kind, move the mouth anyway (default true): a browser voice gives none. */
  fakeMouth?: boolean;
}

interface Flash { name: FeelingName; peak: number; start: number; holdMs: number | null; out: number | null }
interface Playing { e: SpeechEnvelope; start: number; clock: (() => number) | null }

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function createBuddyState(o: BuddyStateOptions = {}) {
  const now = o.now ?? (typeof performance !== 'undefined' ? () => performance.now() : () => Date.now());
  const fadeMs = o.fadeMs ?? 250;
  const holdDefault = o.holdMs === undefined ? 2500 : o.holdMs;
  const fake = o.fakeMouth ?? true;

  let sent: BuddyState = { ...INITIAL_STATE };
  let want: BuddyState = { ...INITIAL_STATE };
  let flash: Flash | null = null;
  let playing: Playing | null = null;
  /** This speaking turn has had an envelope: its gaps are real silence, never a fake wobble. */
  let hadEnvelope = false;
  let speakFrom = 0;
  let live = 0, liveAt = -Infinity;
  let mouth = 0, lastTick: number | null = null;
  let seq = 0;
  const subs = new Set<(u: BuddyUpdate) => void>();

  const set = (u: BuddyUpdate) => { want = applyUpdate(want, u); };

  function feelingNow(t: number): { feeling: FeelingName | null; intensity: number | null } {
    if (!flash) return { feeling: want.feeling, intensity: want.intensity };
    const age = t - flash.start;
    let k: number;
    if (flash.out !== null) {
      k = Math.max(0, 1 - (t - flash.out) / fadeMs) * Math.min(1, (flash.out - flash.start) / fadeMs);
      if (k <= 0) { flash = null; return { feeling: null, intensity: null }; }
    } else {
      k = Math.min(1, age / fadeMs);
      if (flash.holdMs !== null && age >= fadeMs + flash.holdMs) flash.out = t;
    }
    return { feeling: flash.name, intensity: r3(flash.peak * k) };
  }

  /** How loud the voice is at `t`, 0..1 (mouth.ts says where it comes from). */
  function levelNow(t: number): number {
    if (playing) {
      const sec = playing.clock ? playing.clock() : (t - playing.start) / 1000;
      if (!playing.clock && pastEnd(playing.e, sec)) playing = null;
      else return levelAt(playing.e, sec);
    }
    if (t - liveAt < 250) return live;
    if (fake && want.phase === 'speaking' && !hadEnvelope) return wobble(t - speakFrom);
    return 0;
  }

  const api = {
    /** The state as last sent. */
    get state(): Readonly<BuddyState> { return sent; },
    /** Called with each change (only the fields that changed). */
    subscribe(fn: (u: BuddyUpdate) => void): () => void { subs.add(fn); return () => { subs.delete(fn); }; },

    phase(p: Phase) {
      if (p !== want.phase) {
        playing = null;
        if (p === 'speaking') { hadEnvelope = false; speakFrom = now(); }
      }
      set({ phase: p });
    },
    /** Show a feeling: fade in, hold, fade out. `holdMs: null` holds until `clearFeeling()`. */
    feel(name: FeelingName, opt: { intensity?: number; holdMs?: number | null } = {}) {
      if (name === 'neutral') { api.clearFeeling(); return; }
      flash = { name, peak: Math.max(0, Math.min(1, opt.intensity ?? 1)), start: now(), holdMs: opt.holdMs === undefined ? holdDefault : opt.holdMs, out: null };
    },
    /** Fade the feeling out, back to the phase's own look. */
    clearFeeling() { if (flash && flash.out === null) flash.out = now(); set({ feeling: null, intensity: null }); },
    /**
     * The loudness envelope of the clip that is playing. `clock`, when the player can tell, is
     * seconds into that clip (the talk SDK's `speaking` note carries it): the mouth follows the
     * player rather than a timer started here. Without it, the envelope counts from now.
     */
    envelope(e: SpeechEnvelope, clock?: () => number) {
      if (!(e.windowMs > 0) || !e.envelope.length) return;
      playing = { e, start: now(), clock: clock ?? null };
      hadEnvelope = true;
    },
    /** A live loudness 0..1 (an AnalyserNode on the voice that is playing). Holds for 250 ms. */
    loudness(v: number) { liveAt = now(); live = Math.max(0, Math.min(1, v)); },
    viseme(v: Viseme, weight = 1) { set({ viseme: v, weight: Math.max(0, Math.min(1, weight)) }); },
    /** How loud the PERSON is, 0..1 (the talk SDK's `level` event). */
    heard(v: number) { set({ heard: Math.max(0, Math.min(1, v)) }); },
    gaze(g: Gaze | null) { set({ gaze: g }); },
    posture(p: Posture | null) { set({ posture: p }); },
    blink(b: 'auto' | number) { set({ blink: b }); },
    /** Play a one-shot move now (a new one interrupts the old one). */
    emote(name: EmoteName) { set({ emote: { name, seq: ++seq } }); },
    visible(v: boolean) { set({ visible: v }); },
    paused(p: boolean) { set({ paused: p }); },

    /** Work out the state at this moment and send what changed. Returns the update (null = nothing). */
    tick(): BuddyUpdate | null {
      const t = now();
      const dt = lastTick === null ? Infinity : t - lastTick;
      lastTick = t;
      mouth = easeMouth(mouth, mouthFor(levelNow(t)), dt);
      const f = feelingNow(t);
      const next: BuddyState = { ...want, feeling: f.feeling, intensity: f.intensity, open: r3(mouth) };
      const diff: BuddyUpdate = {};
      for (const k of Object.keys(next) as (keyof BuddyState)[]) {
        if (JSON.stringify(next[k]) !== JSON.stringify(sent[k])) (diff as Record<string, unknown>)[k] = next[k];
      }
      sent = next;
      if (!Object.keys(diff).length) return null;
      for (const fn of [...subs]) { try { fn(diff); } catch { /* a subscriber's bug is not ours */ } }
      return diff;
    },
  };
  return api;
}

export type BuddyStateMachine = ReturnType<typeof createBuddyState>;
