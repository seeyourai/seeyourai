// The buddy standard: the names every buddy, renderer and app agree on.
//
// A "buddy" is a character that sits beside a voice conversation and shows what is going on: it
// listens, thinks, talks and has feelings. This file is the vocabulary only: a skeleton, a set of
// feelings, six talking mouths, blink and look, a set of moves, and the talk phases a buddy reacts
// to. It has no dependencies and draws nothing. Any renderer (three.js, a 2D canvas, a game engine)
// can implement it.
//
// We use VRM 1.0 names wherever VRM has a name. VRM is the open avatar file format built on glTF
// (https://github.com/vrm-c/vrm-specification). A buddy saved as a .vrm file that follows this
// standard works in any VRM viewer; the extra feelings below are ordinary VRM custom expressions.
//
// Nothing here is art. Meshes, textures, outfits and the look of a face belong to whoever makes a
// buddy; this file only says what the parts are called and what they mean.

/** Bumped only when a name changes meaning or is removed. Adding a name does not bump it. */
export const BUDDY_STANDARD = 1;

// ---------------------------------------------------------------------------------------------
// Skeleton
// ---------------------------------------------------------------------------------------------

/**
 * Every VRM 1.0 humanoid bone name (VRMC_vrm `humanoid.humanBones`), in the order the VRM spec
 * lists them. A buddy uses only the 19 in {@link BUDDY_BONES}; the rest are here so a check can
 * tell a real VRM name from a typo.
 */
export const VRM_HUMAN_BONES = [
  'hips', 'spine', 'chest', 'upperChest', 'neck', 'head', 'leftEye', 'rightEye', 'jaw',
  'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'leftToes', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot', 'rightToes',
  'leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand',
  'leftThumbMetacarpal', 'leftThumbProximal', 'leftThumbDistal', 'leftIndexProximal', 'leftIndexIntermediate', 'leftIndexDistal',
  'leftMiddleProximal', 'leftMiddleIntermediate', 'leftMiddleDistal', 'leftRingProximal', 'leftRingIntermediate', 'leftRingDistal',
  'leftLittleProximal', 'leftLittleIntermediate', 'leftLittleDistal',
  'rightThumbMetacarpal', 'rightThumbProximal', 'rightThumbDistal', 'rightIndexProximal', 'rightIndexIntermediate', 'rightIndexDistal',
  'rightMiddleProximal', 'rightMiddleIntermediate', 'rightMiddleDistal', 'rightRingProximal', 'rightRingIntermediate', 'rightRingDistal',
  'rightLittleProximal', 'rightLittleIntermediate', 'rightLittleDistal',
] as const;
export type VrmBone = (typeof VRM_HUMAN_BONES)[number];

/** The bones VRM 1.0 says every humanoid must have. */
export const VRM_REQUIRED_BONES: readonly VrmBone[] = [
  'hips', 'spine', 'head',
  'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand',
  'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot',
];

export interface BuddyBone {
  /** The VRM humanoid bone name. This is the bone's name in the standard. */
  vrm: VrmBone;
}

/**
 * The buddy skeleton: 19 of VRM's 55 humanoid bones. No fingers, toes, eyes or jaw: hands are
 * mitts, eyes and mouth are part of the face, not bones.
 *
 * Left and right are the CHARACTER's own left and right (VRM's convention). The character faces
 * +Z, so its left hand is on +X. Facing the screen, the buddy's left is on your right.
 *
 * Extra chains (ears, a tail, antennae) are allowed and are not part of the humanoid. In a .vrm
 * file they are VRMC_springBone chains; a renderer that does not know them can ignore them.
 */
export const BUDDY_BONES: readonly BuddyBone[] = [
  { vrm: 'hips' },
  { vrm: 'spine' },
  { vrm: 'chest' },
  { vrm: 'neck' },
  { vrm: 'head' },
  { vrm: 'leftShoulder' },
  { vrm: 'rightShoulder' },
  { vrm: 'leftUpperArm' },
  { vrm: 'rightUpperArm' },
  { vrm: 'leftLowerArm' },
  { vrm: 'rightLowerArm' },
  { vrm: 'leftHand' },
  { vrm: 'rightHand' },
  { vrm: 'leftUpperLeg' },
  { vrm: 'rightUpperLeg' },
  { vrm: 'leftLowerLeg' },
  { vrm: 'rightLowerLeg' },
  { vrm: 'leftFoot' },
  { vrm: 'rightFoot' },
];

// ---------------------------------------------------------------------------------------------
// Feelings
// ---------------------------------------------------------------------------------------------

/**
 * VRM 1.0 preset expression names. `neutral` and the five emotions, the five talking mouths
 * (`aa ih ou ee oh`), blinks and looks. Anything else is a custom expression.
 */
export const VRM_PRESET_EXPRESSIONS = [
  'happy', 'angry', 'sad', 'relaxed', 'surprised',
  'aa', 'ih', 'ou', 'ee', 'oh',
  'blink', 'blinkLeft', 'blinkRight',
  'lookUp', 'lookDown', 'lookLeft', 'lookRight',
  'neutral',
] as const;
export type VrmPresetExpression = (typeof VRM_PRESET_EXPRESSIONS)[number];

export interface Feeling {
  /** The feeling's name in the standard, and in a .vrm file (a VRM preset, or a custom expression of this name). */
  name: string;
  /** A short word to show a person. `angry` reads as "Grumpy": a pout, never a scary face. */
  label: string;
  /** `preset`: VRM 1.0 defines it. `custom`: a VRM custom expression this standard adds. */
  vrm: 'preset' | 'custom';
  /**
   * The feeling is mostly something the body DOES (a hand to the chin, a turned-away head), so
   * a face alone reads weakly. A renderer should add the posture named here when it can.
   */
  posture?: Posture;
}

/**
 * The feelings. `neutral` is the resting face. The five VRM presets come first, then the
 * custom ones. A .vrm buddy that lacks a custom expression falls back to {@link FEELING_FALLBACK}.
 */
export const FEELINGS = [
  { name: 'neutral', label: 'Neutral', vrm: 'preset' },
  { name: 'happy', label: 'Happy', vrm: 'preset' },
  { name: 'angry', label: 'Grumpy', vrm: 'preset' },
  { name: 'sad', label: 'Sad', vrm: 'preset' },
  { name: 'relaxed', label: 'Calm', vrm: 'preset' },
  { name: 'surprised', label: 'Surprised', vrm: 'preset' },
  { name: 'laughing', label: 'Laughing', vrm: 'custom' },
  { name: 'love', label: 'Love', vrm: 'custom' },
  { name: 'thinking', label: 'Thinking', vrm: 'custom', posture: 'think' },
  { name: 'sleepy', label: 'Sleepy', vrm: 'custom' },
  { name: 'silly', label: 'Silly', vrm: 'custom' },
  { name: 'shy', label: 'Shy', vrm: 'custom', posture: 'shy' },
  { name: 'cool', label: 'Cool', vrm: 'custom' },
  { name: 'wink', label: 'Wink', vrm: 'custom' },
] as const satisfies readonly Feeling[];
export type FeelingName = (typeof FEELINGS)[number]['name'];
export const FEELING_NAMES: readonly FeelingName[] = FEELINGS.map((f) => f.name);

/**
 * What to show when a buddy file has no expression for a custom feeling: the nearest VRM preset,
 * and how strongly. Every VRM 1.0 model can show these. A wink falls back to one-eyed `blinkLeft`
 * (the character's left eye) on top of `happy`.
 */
export const FEELING_FALLBACK: Readonly<Record<FeelingName, { preset: VrmPresetExpression; intensity: number; plus?: VrmPresetExpression }>> = {
  neutral: { preset: 'neutral', intensity: 0 },
  happy: { preset: 'happy', intensity: 1 },
  angry: { preset: 'angry', intensity: 1 },
  sad: { preset: 'sad', intensity: 1 },
  relaxed: { preset: 'relaxed', intensity: 1 },
  surprised: { preset: 'surprised', intensity: 1 },
  laughing: { preset: 'happy', intensity: 1, plus: 'aa' },
  love: { preset: 'happy', intensity: 0.8 },
  thinking: { preset: 'neutral', intensity: 0, plus: 'lookUp' },
  sleepy: { preset: 'relaxed', intensity: 1 },
  silly: { preset: 'happy', intensity: 0.7, plus: 'oh' },
  shy: { preset: 'relaxed', intensity: 0.5, plus: 'lookDown' },
  cool: { preset: 'relaxed', intensity: 0.4 },
  wink: { preset: 'happy', intensity: 0.7, plus: 'blinkLeft' },
};

// ---------------------------------------------------------------------------------------------
// Talking mouths, blink and look
// ---------------------------------------------------------------------------------------------

export interface MouthShape {
  /** The viseme's name in the standard. */
  name: string;
  /** The VRM expression that draws it. `rest` is VRM's `neutral` mouth. */
  vrm: VrmPresetExpression;
  /** How open the mouth is in this shape, 0 shut to 1 wide. A renderer with only an open/shut mouth uses this. */
  open: number;
  /** The sounds it stands for, as a hint for anyone mapping phonemes. */
  sounds: string;
}

/**
 * The six talking mouths (visemes): the five VRM vowels plus `rest`. Talking is layered on top of
 * a feeling; a happy buddy talking keeps its smile.
 */
export const VISEMES = [
  { name: 'rest', vrm: 'neutral', open: 0, sounds: 'silence, m b p' },
  { name: 'aa', vrm: 'aa', open: 1, sounds: 'a as in "father"' },
  { name: 'ih', vrm: 'ih', open: 0.35, sounds: 'i as in "sit"' },
  { name: 'ee', vrm: 'ee', open: 0.3, sounds: 'e as in "see"' },
  { name: 'oh', vrm: 'oh', open: 0.8, sounds: 'o as in "go"' },
  { name: 'ou', vrm: 'ou', open: 0.85, sounds: 'u as in "you", w' },
] as const satisfies readonly MouthShape[];
export type Viseme = (typeof VISEMES)[number]['name'];
export const VISEME_NAMES: readonly Viseme[] = VISEMES.map((v) => v.name);

/** Blinks and looks: VRM presets, driven by the renderer (blinking on its own unless told otherwise). */
export const EYE_EXPRESSIONS = ['blink', 'blinkLeft', 'blinkRight', 'lookUp', 'lookDown', 'lookLeft', 'lookRight'] as const satisfies readonly VrmPresetExpression[];
export type EyeExpression = (typeof EYE_EXPRESSIONS)[number];

/**
 * Where the buddy looks. `user`: at the person (the camera). `away`: a natural glance off to one
 * side, as when thinking. Or a point: x -1 (buddy's right, your left) to 1, y -1 (down) to 1 (up).
 */
export type Gaze = 'user' | 'away' | { x: number; y: number };

// ---------------------------------------------------------------------------------------------
// Moves
// ---------------------------------------------------------------------------------------------

export interface Move {
  name: string;
  /**
   * `procedural`: a small eased motion of the whole buddy (its root), so any model can do it with
   * no animation file. `clip`: needs an animation (a VRM Animation .vrma, or a baked clip); a
   * renderer without one may substitute the procedural move named in `fallback`.
   */
  kind: 'procedural' | 'clip';
  /** What it looks like, in words a renderer author can implement from. */
  does: string;
  fallback?: string;
}

/**
 * Emotes: short one-shot moves, about one second. A new emote interrupts the one playing; they do
 * not queue up behind each other.
 */
export const EMOTES = [
  { name: 'wiggle', kind: 'procedural', does: 'a quick side-to-side shimmy of the whole body' },
  { name: 'tilt', kind: 'procedural', does: 'the head and body lean to one side and back, curious' },
  { name: 'nod', kind: 'procedural', does: 'a small forward dip and back up, "yes"' },
  { name: 'bounce', kind: 'procedural', does: 'a springy hop in place without leaving the ground' },
  { name: 'sway', kind: 'procedural', does: 'a slow rock from side to side, relaxed' },
  { name: 'twirl', kind: 'procedural', does: 'one full turn on the spot' },
  { name: 'hop', kind: 'clip', does: 'a real jump: crouch, leave the ground, land', fallback: 'bounce' },
  { name: 'cheer', kind: 'clip', does: 'arms up in victory', fallback: 'bounce' },
  { name: 'peek', kind: 'clip', does: 'bend forward to look at something low', fallback: 'tilt' },
] as const satisfies readonly Move[];
export type EmoteName = (typeof EMOTES)[number]['name'];
export const EMOTE_NAMES: readonly EmoteName[] = EMOTES.map((e) => e.name);

/**
 * Base loops: what the body does when no emote is playing. `idle` is the default. `sit` is held on
 * its last frame as a still pose.
 */
export const BASE_MOVES = [
  { name: 'idle', does: 'standing, breathing, the occasional shift of weight' },
  { name: 'walk', does: 'walking in place or along a path' },
  { name: 'pose', does: 'a proud standing pose, held' },
  { name: 'sit', does: 'sitting, held still' },
] as const;
export type BaseMove = (typeof BASE_MOVES)[number]['name'];

/**
 * Postures: small head-and-shoulders attitudes layered on the base loop. They make phases and
 * pose feelings read without a full animation. Every renderer can approximate them by rotating the
 * neck, head and chest.
 */
export const POSTURES = [
  { name: 'rest', does: 'upright and loose' },
  { name: 'attend', does: 'head a little forward and tilted, facing the person: "I am listening"' },
  { name: 'think', does: 'head up and turned aside; a hand to the chin if the body can' },
  { name: 'talk', does: 'facing the person, small head movements with the speech' },
  { name: 'shy', does: 'head down and turned away, shoulders in' },
  { name: 'oops', does: 'a small shrink: shoulders up, head back a little' },
] as const;
export type Posture = (typeof POSTURES)[number]['name'];
export const POSTURE_NAMES: readonly Posture[] = POSTURES.map((p) => p.name);

// ---------------------------------------------------------------------------------------------
// Talk phases
// ---------------------------------------------------------------------------------------------

/**
 * What the conversation is doing, as the See Your AI talk SDK names it (its orb's looks). A buddy
 * given only a phase and a mouth `open` level must already look alive.
 */
export const PHASES = [
  { name: 'idle', does: 'nothing under way' },
  { name: 'opening', does: 'the microphone is being opened' },
  { name: 'listening', does: 'waiting for the person to speak' },
  { name: 'hearing', does: 'a voice is heard right now, while listening' },
  { name: 'understanding', does: 'what was said is being transcribed and sent' },
  { name: 'thinking', does: 'the agent has the question and is working on an answer' },
  { name: 'speaking', does: 'the answer is being said aloud' },
  { name: 'error', does: 'something went wrong (not heard, failed, timed out)' },
] as const;
export type Phase = (typeof PHASES)[number]['name'];
export const PHASE_NAMES: readonly Phase[] = PHASES.map((p) => p.name);

export interface PhaseLook {
  feeling: FeelingName;
  /** 0..1 */
  intensity: number;
  gaze: Gaze;
  posture: Posture;
}

/**
 * What a buddy shows in each phase when nobody has set a feeling. An explicit feeling (from a reply,
 * or an app) wins over this until it is cleared.
 */
export const PHASE_LOOK: Readonly<Record<Phase, PhaseLook>> = {
  idle: { feeling: 'neutral', intensity: 0, gaze: 'away', posture: 'rest' },
  opening: { feeling: 'happy', intensity: 0.3, gaze: 'user', posture: 'attend' },
  listening: { feeling: 'happy', intensity: 0.2, gaze: 'user', posture: 'attend' },
  hearing: { feeling: 'happy', intensity: 0.35, gaze: 'user', posture: 'attend' },
  understanding: { feeling: 'thinking', intensity: 0.5, gaze: 'away', posture: 'think' },
  thinking: { feeling: 'thinking', intensity: 0.9, gaze: 'away', posture: 'think' },
  speaking: { feeling: 'happy', intensity: 0.4, gaze: 'user', posture: 'talk' },
  error: { feeling: 'surprised', intensity: 0.4, gaze: 'user', posture: 'oops' },
};

// ---------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------

export const isFeeling = (s: unknown): s is FeelingName => typeof s === 'string' && (FEELING_NAMES as readonly string[]).includes(s);
export const isViseme = (s: unknown): s is Viseme => typeof s === 'string' && (VISEME_NAMES as readonly string[]).includes(s);
export const isEmote = (s: unknown): s is EmoteName => typeof s === 'string' && (EMOTE_NAMES as readonly string[]).includes(s);
export const isPhase = (s: unknown): s is Phase => typeof s === 'string' && (PHASE_NAMES as readonly string[]).includes(s);
export const isPosture = (s: unknown): s is Posture => typeof s === 'string' && (POSTURE_NAMES as readonly string[]).includes(s);
export const isGaze = (g: unknown): g is Gaze =>
  g === 'user' || g === 'away' ||
  (typeof g === 'object' && g !== null && typeof (g as { x: unknown }).x === 'number' && typeof (g as { y: unknown }).y === 'number' &&
    Number.isFinite((g as { x: number }).x) && Number.isFinite((g as { y: number }).y));
