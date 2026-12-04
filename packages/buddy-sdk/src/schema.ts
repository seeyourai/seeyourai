// The buddy's two JSON shapes, as TypeScript types, JSON Schemas and small validators.
//
//   BuddyUpdate    what an app sends to a buddy, often 30 times a second: every field optional,
//                  and a field left out keeps its last value
//   BuddyManifest  what a page loads to know which buddy to show, or that there is none
//
// No dependencies. The JSON Schemas are built from the tables in standard.ts, so a name added
// there is valid here at once.

import {
  BUDDY_STANDARD, EMOTE_NAMES, FEELING_NAMES, PHASE_LOOK, PHASE_NAMES, POSTURE_NAMES, VISEME_NAMES,
  isEmote, isFeeling, isGaze, isPhase, isPosture, isViseme,
  type EmoteName, type FeelingName, type Gaze, type Phase, type Posture, type Viseme,
} from './standard.ts';

// ---------------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------------

/**
 * One update to a buddy. Every field is optional; a field left out keeps its last value. `null`
 * means "back to the default", which for feeling, gaze and posture is whatever the phase shows
 * (standard.ts PHASE_LOOK).
 *
 * The smallest useful stream is `phase` when it changes plus `open` while speaking. A renderer must
 * look right with only those two.
 */
export interface BuddyUpdate {
  /** The standard this update speaks. Absent = 1. */
  v?: number;
  /** What the conversation is doing (the talk SDK's orb names). */
  phase?: Phase;
  /** A feeling to show over the phase's own. null = follow the phase. */
  feeling?: FeelingName | null;
  /** How strong the feeling is, 0..1. null = the phase's (or 1 for an explicit feeling). */
  intensity?: number | null;
  /** The talking mouth shape, when the app knows it (from phonemes or a spectrum). */
  viseme?: Viseme;
  /** How strongly `viseme` is shown, 0..1. */
  weight?: number;
  /**
   * How open the mouth is, 0..1: the plain fallback, from an audio loudness envelope. A renderer
   * that gets `open` but no `viseme` chooses a shape by itself (an "aa" scaled by `open` is enough).
   */
  open?: number;
  /**
   * How loud the PERSON is, 0..1, while listening or hearing (the Talk SDK's `level` event). Lets a
   * buddy lean in or nod while you speak. Not the buddy's own mouth: that is `open`.
   */
  heard?: number;
  /** Where to look. null = follow the phase (`user` while listening). */
  gaze?: Gaze | null;
  /** 'auto' = blink on its own (the default). A number holds the eyes: 0 open .. 1 shut. */
  blink?: 'auto' | number;
  /** A head-and-shoulders attitude. null = follow the phase (or the feeling's own posture). */
  posture?: Posture | null;
  /**
   * Play a one-shot move. It plays when `seq` changes, so the same emote twice needs two different
   * `seq` values; a repeat of the last update does nothing.
   */
  emote?: { name: EmoteName; seq: number } | null;
  /** The buddy is on screen. false = stop drawing (keep the state). Absent = true. */
  visible?: boolean;
  /** Freeze in place, for example during a phone call with the screen off. Absent = false. */
  paused?: boolean;
}

/** The whole state: every field of {@link BuddyUpdate}, resolved. */
export interface BuddyState {
  v: number;
  phase: Phase;
  feeling: FeelingName | null;
  intensity: number | null;
  viseme: Viseme;
  weight: number;
  open: number;
  heard: number;
  gaze: Gaze | null;
  blink: 'auto' | number;
  posture: Posture | null;
  emote: { name: EmoteName; seq: number } | null;
  visible: boolean;
  paused: boolean;
}

export const INITIAL_STATE: Readonly<BuddyState> = Object.freeze({
  v: BUDDY_STANDARD, phase: 'idle', feeling: null, intensity: null, viseme: 'rest', weight: 0, open: 0, heard: 0,
  gaze: null, blink: 'auto', posture: null, emote: null, visible: true, paused: false,
});

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);
const num01 = (n: unknown): number | undefined => (typeof n === 'number' && Number.isFinite(n) ? clamp01(n) : undefined);

/**
 * Check an update from the wire. Unknown names and out-of-range numbers are dropped (numbers are
 * clamped to 0..1) and reported, never thrown: a buddy keeps going on a bad field.
 */
export function parseUpdate(input: unknown): { update: BuddyUpdate; problems: string[] } {
  const problems: string[] = [];
  const update: BuddyUpdate = {};
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return { update, problems: ['an update is a JSON object'] };
  const o = input as Record<string, unknown>;
  const drop = (k: string) => problems.push(`${k}: ${JSON.stringify(o[k])} is not allowed`);
  for (const k of Object.keys(o)) {
    const val = o[k];
    switch (k) {
      case 'v': if (typeof val === 'number' && Number.isInteger(val)) update.v = val; else drop(k); break;
      case 'phase': if (isPhase(val)) update.phase = val; else drop(k); break;
      case 'feeling': if (val === null || isFeeling(val)) update.feeling = val; else drop(k); break;
      case 'intensity': if (val === null) update.intensity = null; else { const n = num01(val); if (n === undefined) drop(k); else update.intensity = n; } break;
      case 'viseme': if (isViseme(val)) update.viseme = val; else drop(k); break;
      case 'weight': case 'open': case 'heard': { const n = num01(val); if (n === undefined) drop(k); else update[k] = n; break; }
      case 'gaze':
        if (val === null) update.gaze = null;
        else if (isGaze(val)) update.gaze = typeof val === 'string' ? val : { x: Math.max(-1, Math.min(1, val.x)), y: Math.max(-1, Math.min(1, val.y)) };
        else drop(k);
        break;
      case 'blink': if (val === 'auto') update.blink = 'auto'; else { const n = num01(val); if (n === undefined) drop(k); else update.blink = n; } break;
      case 'posture': if (val === null || isPosture(val)) update.posture = val; else drop(k); break;
      case 'emote': {
        const e = val as { name?: unknown; seq?: unknown } | null;
        if (e === null) update.emote = null;
        else if (typeof e === 'object' && isEmote(e.name) && typeof e.seq === 'number' && Number.isFinite(e.seq)) update.emote = { name: e.name, seq: e.seq };
        else drop(k);
        break;
      }
      case 'visible': case 'paused': if (typeof val === 'boolean') update[k] = val; else drop(k); break;
      default: problems.push(`${k}: not a buddy field`);
    }
  }
  if (update.v !== undefined && update.v > BUDDY_STANDARD) problems.push(`v ${update.v} is newer than this package (${BUDDY_STANDARD}): unknown fields were dropped`);
  return { update, problems };
}

/** Merge an update into a state: fields left out keep their last value. Pure. */
export function applyUpdate(state: Readonly<BuddyState>, update: BuddyUpdate): BuddyState {
  const next = { ...state } as BuddyState;
  for (const k of Object.keys(update) as (keyof BuddyUpdate)[]) {
    const val = update[k];
    if (val !== undefined) (next as unknown as Record<string, unknown>)[k] = val;
  }
  return next;
}

/** What to draw, with every "follow the phase" resolved. */
export interface BuddyLook {
  feeling: FeelingName;
  intensity: number;
  gaze: Gaze;
  posture: Posture;
}

/**
 * Resolve feeling, intensity, gaze and posture: an explicit value wins, then the feeling's own
 * posture (thinking and shy are partly body), then the phase's look.
 */
export function lookOf(s: Readonly<BuddyState>): BuddyLook {
  const base = PHASE_LOOK[s.phase];
  const feeling = s.feeling ?? base.feeling;
  const intensity = s.intensity ?? (s.feeling ? 1 : base.intensity);
  const feelingPosture: Posture | undefined = feeling === 'thinking' ? 'think' : feeling === 'shy' ? 'shy' : undefined;
  const posture = s.posture ?? (s.feeling ? feelingPosture : undefined) ?? base.posture;
  const gaze = s.gaze ?? (s.feeling === 'shy' ? { x: -0.6, y: -0.7 } : s.feeling === 'thinking' ? 'away' : base.gaze);
  return { feeling, intensity, gaze, posture };
}

// ---------------------------------------------------------------------------------------------
// Manifest
// ---------------------------------------------------------------------------------------------

/**
 * Which buddy a page shows. `avatar: null` means no buddy: the page keeps its own look (the talk
 * SDK's orb). A buddy is a VRM 1.0 file; moves it has clips for may come as VRM Animation files.
 */
export interface BuddyManifest {
  /** The standard the buddy follows (standard.ts BUDDY_STANDARD). */
  standard: number;
  /** A display name. */
  name?: string;
  avatar: null | {
    format: 'vrm';
    /** Where the .vrm file is, relative to the manifest or absolute. */
    url: string;
    /** The custom feelings the file has its own expressions for; the rest use FEELING_FALLBACK. Absent = assume none. */
    feelings?: FeelingName[];
    /** Animation files (.vrma) for clip moves and base loops, by move name. */
    moves?: Partial<Record<EmoteName | 'idle' | 'walk' | 'pose' | 'sit', string>>;
  };
  /** The license the buddy's art is under (an SPDX id such as "CC0-1.0"), and who made it. */
  license?: string;
  author?: string;
}

/** Check a manifest. Throws with every problem listed: a page should know at once that a buddy file is wrong. */
export function parseManifest(input: unknown): BuddyManifest {
  const p: string[] = [];
  const o = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>;
  if (typeof input !== 'object' || input === null) p.push('a manifest is a JSON object');
  if (typeof o.standard !== 'number' || !Number.isInteger(o.standard) || o.standard < 1) p.push('standard: a whole number, 1 or more');
  else if (o.standard > BUDDY_STANDARD) p.push(`standard ${o.standard} is newer than this package (${BUDDY_STANDARD})`);
  if (o.name !== undefined && typeof o.name !== 'string') p.push('name: a string');
  if (o.license !== undefined && typeof o.license !== 'string') p.push('license: a string');
  if (o.author !== undefined && typeof o.author !== 'string') p.push('author: a string');
  if (!('avatar' in o)) p.push('avatar: required (null for no buddy)');
  else if (o.avatar !== null) {
    const a = o.avatar as Record<string, unknown>;
    if (typeof a !== 'object') p.push('avatar: an object or null');
    else {
      if (a.format !== 'vrm') p.push('avatar.format: "vrm"');
      if (typeof a.url !== 'string' || !a.url) p.push('avatar.url: a non-empty string');
      if (a.feelings !== undefined && (!Array.isArray(a.feelings) || !a.feelings.every(isFeeling))) p.push(`avatar.feelings: names from ${FEELING_NAMES.join(' ')}`);
      if (a.moves !== undefined) {
        const ok = ['idle', 'walk', 'pose', 'sit', ...EMOTE_NAMES];
        if (typeof a.moves !== 'object' || a.moves === null) p.push('avatar.moves: an object');
        else for (const [k, val] of Object.entries(a.moves)) { if (!ok.includes(k)) p.push(`avatar.moves.${k}: not a move`); if (typeof val !== 'string') p.push(`avatar.moves.${k}: a URL string`); }
      }
    }
  }
  if (p.length) throw new TypeError(`buddy manifest: ${p.join('; ')}`);
  return input as BuddyManifest;
}

// ---------------------------------------------------------------------------------------------
// JSON Schemas (draft 2020-12), for anyone validating outside TypeScript
// ---------------------------------------------------------------------------------------------

const unit = { type: 'number', minimum: 0, maximum: 1 } as const;
const gazeSchema = {
  oneOf: [
    { enum: ['user', 'away'] },
    { type: 'object', required: ['x', 'y'], additionalProperties: false, properties: { x: { type: 'number', minimum: -1, maximum: 1 }, y: { type: 'number', minimum: -1, maximum: 1 } } },
  ],
} as const;

export const BUDDY_UPDATE_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'buddy-update.schema.json',
  title: 'Buddy update',
  description: 'One update to a buddy. Every field optional; a field left out keeps its last value; null returns to the phase default.',
  type: 'object',
  additionalProperties: false,
  properties: {
    v: { type: 'integer', minimum: 1 },
    phase: { enum: [...PHASE_NAMES] },
    feeling: { enum: [...FEELING_NAMES, null] },
    intensity: { oneOf: [unit, { type: 'null' }] },
    viseme: { enum: [...VISEME_NAMES] },
    weight: unit,
    open: unit,
    heard: unit,
    gaze: { oneOf: [gazeSchema, { type: 'null' }] },
    blink: { oneOf: [{ const: 'auto' }, unit] },
    posture: { enum: [...POSTURE_NAMES, null] },
    emote: { oneOf: [{ type: 'null' }, { type: 'object', required: ['name', 'seq'], additionalProperties: false, properties: { name: { enum: [...EMOTE_NAMES] }, seq: { type: 'number' } } }] },
    visible: { type: 'boolean' },
    paused: { type: 'boolean' },
  },
} as const;

export const BUDDY_MANIFEST_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'buddy-manifest.schema.json',
  title: 'Buddy manifest',
  description: 'Which buddy a page shows. avatar null = no buddy (the page keeps its own look).',
  type: 'object',
  required: ['standard', 'avatar'],
  properties: {
    standard: { type: 'integer', minimum: 1 },
    name: { type: 'string' },
    license: { type: 'string' },
    author: { type: 'string' },
    avatar: {
      oneOf: [
        { type: 'null' },
        {
          type: 'object',
          required: ['format', 'url'],
          properties: {
            format: { const: 'vrm' },
            url: { type: 'string', minLength: 1 },
            feelings: { type: 'array', items: { enum: [...FEELING_NAMES] } },
            moves: { type: 'object', propertyNames: { enum: ['idle', 'walk', 'pose', 'sit', ...EMOTE_NAMES] }, additionalProperties: { type: 'string' } },
          },
        },
      ],
    },
  },
} as const;
