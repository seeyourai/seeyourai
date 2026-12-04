// The talk adapter: a buddy that follows a talk SDK conversation. It listens to the events both
// of the talk SDK's drivers already emit (`createConverse` and `createPageSDK`):
//
//   turn   { step, mode, reason?, envelope?, clock? }  ->  phase; each `speaking` note moves the mouth
//   reply  { text, feeling?, intensity? }              ->  a feeling, if the reply carries one
//   level  { level, heard } | null                     ->  the person's voice: `heard`, and a nod now and then
//
//   const talk = createConverse(io, { recorder: domRecorder() })   // from @seeyourai/talk-sdk
//   const brain = createBuddyState()
//   const stop = followTalk(talk, brain)
//   brain.subscribe(u => buddy.update(u))                          // any renderer
//
// Only types come from the talk SDK, so this file adds no code of the talk SDK's to a bundle.

import type { TurnNews, TurnStep } from '../../talk-sdk/src/browser/turn-news.ts';
import type { Level } from '../../talk-sdk/src/browser/level.ts';
import { isFeeling, type FeelingName, type Phase } from './standard.ts';
import type { BuddyStateMachine } from './state.ts';

/** A reply, as much of it as a buddy reads. `feeling` and `intensity` are optional: a reply without them shows none. */
export interface TalkReply { text?: string; feeling?: unknown; intensity?: unknown }

/** Anything with the talk SDK's `on(event, fn)`: a Converse or a PageSDK. */
export interface TalkEvents {
  on(event: 'turn', fn: (n: TurnNews) => void): () => void;
  on(event: 'level', fn: (l: Level | null) => void): () => void;
  on(event: 'reply', fn: (r: TalkReply) => void): () => void;
}

/** The orb's own mapping, so a buddy and an orb on one page never disagree. */
const STEP_PHASE: Partial<Record<TurnStep, Phase>> = {
  ready: 'listening', listening: 'listening', hearing: 'hearing', understanding: 'understanding', thinking: 'thinking', speaking: 'speaking',
};
/** Turn endings that mean something went wrong (shown briefly as `error`, then idle). */
const FAILED = new Set<string>(['failed', 'timeout', 'not-heard', 'mic-blocked']);

export interface FollowTalkOptions {
  /** How long an `error` shows before going back to idle (default 1500 ms). */
  errorMs?: number;
  /** Nod now and then while the person is heard talking (default true). */
  nods?: boolean;
  /** How long a reply's feeling holds (default: the state machine's). */
  feelingMs?: number;
  /**
   * Pick a feeling from a reply. Default: its `feeling` field, if it names one, at its
   * `intensity` (default 1). Pass your own to guess one from the words.
   */
  feelingOf?: (r: TalkReply) => { feeling: FeelingName; intensity?: number } | null;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (t: unknown) => void;
  now?: () => number;
}

const fromFields = (r: TalkReply) => {
  if (!isFeeling(r.feeling)) return null;
  const i = typeof r.intensity === 'number' && Number.isFinite(r.intensity) ? Math.max(0, Math.min(1, r.intensity)) : 1;
  return { feeling: r.feeling, intensity: i };
};

/** Drive a buddy state machine from a talk conversation. Returns a function that stops following. */
export function followTalk(talk: TalkEvents, brain: BuddyStateMachine, o: FollowTalkOptions = {}): () => void {
  const setT = o.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearT = o.clearTimeout ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const now = o.now ?? (() => Date.now());
  const feelingOf = o.feelingOf ?? fromFields;
  let errTimer: unknown = null;
  let heardSince: number | null = null, lastNod = -Infinity;

  const offs = [
    talk.on('turn', (n) => {
      if (errTimer !== null) { clearT(errTimer); errTimer = null; }
      const p = STEP_PHASE[n.step];
      if (p) brain.phase(p);
      else if (n.step === 'interrupted') brain.phase('listening');
      else if (n.step === 'paused') brain.phase('idle');
      else if (n.step === 'ended') {
        if (n.reason && FAILED.has(n.reason)) {
          brain.phase('error');
          errTimer = setT(() => { errTimer = null; brain.phase('idle'); }, o.errorMs ?? 1500);
        } else brain.phase('idle');
      }
      if (n.step === 'speaking' && n.envelope) brain.envelope(n.envelope, n.clock);
    }),
    talk.on('reply', (r) => {
      const f = feelingOf(r);
      if (!f || f.feeling === 'neutral') return;
      brain.feel(f.feeling, { intensity: f.intensity ?? 1, ...(o.feelingMs !== undefined ? { holdMs: o.feelingMs } : {}) });
    }),
    talk.on('level', (l) => {
      brain.heard(l && l.heard ? l.level : 0);
      if (o.nods === false) return;
      if (!l || !l.heard) { heardSince = null; return; }
      const t = now();
      heardSince ??= t;
      if (t - heardSince > 1200 && t - lastNod > 2500) { lastNod = t; brain.emote('nod'); }
    }),
  ];
  return () => { for (const off of offs) { try { off(); } catch { /* */ } } if (errTimer !== null) clearT(errTimer); };
}
