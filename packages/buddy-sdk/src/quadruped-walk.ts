// A four-beat walk for a quadruped-profile buddy (quadruped.ts): a pure function of time over the 19 humanoid bones.
// Returns each bone's LOCAL rotation relative to rest. The profile's rest rotations are all zero, so this is the bone's
// whole local rotation; on a three-vrm buddy set it on the normalized bone (getNormalizedBoneNode). No three.js here.
//
// The gait: a lateral-sequence walk, the way a dog walks. Feet land hind left, front left, hind right, front right,
// a quarter cycle apart, and each paw is on the ground 60% of the cycle. Axes are the profile's: +Z forward, +Y up,
// +X the creature's left. Swinging a hanging leg forward is a NEGATIVE rotation about X.
import type { QuadrupedBone } from './quadruped.ts';

export type BoneQuat = [number, number, number, number];
export interface QuadrupedWalkOptions {
  /** 0 = standing, 1 = a full walk. Scales the stride and the body's sway. Default 1. */
  amount?: number;
  /** Steps per second for each leg (cycles/s). Default 1.6: a small dog's walk. */
  rate?: number;
  /** How far each leg swings each way, radians. Default 0.38. */
  swing?: number;
}
export interface QuadrupedWalkPose {
  /** Local rotation, relative to rest, for every bone the walk moves. Bones not listed stay at rest. */
  rotations: Partial<Record<QuadrupedBone, BoneQuat>>;
  /** Raise (+) or lower (-) the hips by this fraction of their rest height: the body's bob. */
  hipsLift: number;
}

/** When, in the cycle (0..1), each leg's paw lands. */
export const QUADRUPED_WALK_LEGS = [
  { side: 'left', end: 'hind', at: 0 },
  { side: 'left', end: 'front', at: 0.25 },
  { side: 'right', end: 'hind', at: 0.5 },
  { side: 'right', end: 'front', at: 0.75 },
] as const;
const DUTY = 0.6;

const frac = (x: number) => x - Math.floor(x);
const ease = (s: number) => s * s * (3 - 2 * s);
/** Rotation X, then Y, then Z (radians), as a quaternion: the same order three.js 'XYZ' Euler uses. */
function euler(x: number, y = 0, z = 0): BoneQuat {
  const cx = Math.cos(x / 2), sx = Math.sin(x / 2), cy = Math.cos(y / 2), sy = Math.sin(y / 2), cz = Math.cos(z / 2), sz = Math.sin(z / 2);
  return [sx * cy * cz + cx * sy * sz, cx * sy * cz - sx * cy * sz, cx * cy * sz + sx * sy * cz, cx * cy * cz - sx * sy * sz];
}

/** The pose at time t seconds. */
export function quadrupedWalk(t: number, opts: QuadrupedWalkOptions = {}): QuadrupedWalkPose {
  const k = Math.max(0, Math.min(1, opts.amount ?? 1)), rate = opts.rate ?? 1.6, A = (opts.swing ?? 0.38) * k;
  const cyc = t * rate, R: QuadrupedWalkPose['rotations'] = {};
  let lift = 0;
  for (const leg of QUADRUPED_WALK_LEGS) {
    const p = frac(cyc - leg.at);
    let up: number, raise = 0;
    if (p < DUTY) up = -A + (2 * A * p) / DUTY;                         // stance: the paw goes from front to back
    else { const s = (p - DUTY) / (1 - DUTY); up = A - 2 * A * ease(s); raise = Math.sin(Math.PI * s) * k; }   // swing: back to front, lifted
    lift += Math.max(0, Math.cos(up)) / 4;
    if (leg.end === 'front') {
      // shoulder blade rocks with the leg; the wrist folds the paw back as it lifts
      R[`${leg.side}Shoulder`] = euler(up * 0.25);
      R[`${leg.side}UpperArm`] = euler(up * 0.75 - raise * 0.35);
      R[`${leg.side}LowerArm`] = euler(raise * 1.3);
      R[`${leg.side}Hand`] = euler(raise * 0.8);
    } else {
      // the thigh swings; the hock folds the lower leg back as the paw lifts, and the paw flicks
      R[`${leg.side}UpperLeg`] = euler(up - raise * 0.25);
      R[`${leg.side}LowerLeg`] = euler(raise * 1.25);
      R[`${leg.side}Foot`] = euler(-raise * 0.6);
    }
  }
  // the body: a small bob twice per cycle, a sway side to side, the head steadier than the body
  const ph = cyc * Math.PI * 2;
  R.hips = euler(0, Math.sin(ph) * 0.05 * k, Math.sin(ph) * 0.04 * k);
  R.spine = euler(0, -Math.sin(ph) * 0.06 * k, 0);
  R.chest = euler(Math.sin(ph * 2) * 0.02 * k, -Math.sin(ph) * 0.04 * k, -Math.sin(ph) * 0.03 * k);
  R.neck = euler(-Math.sin(ph * 2) * 0.03 * k, Math.sin(ph) * 0.05 * k, 0);
  R.head = euler(Math.sin(ph * 2 + 0.6) * 0.03 * k, Math.sin(ph) * 0.04 * k, 0);
  return { rotations: R, hipsLift: (lift - 1) * 1.0 + Math.sin(ph * 2) * 0.01 * k };
}

/** Ground speed, in m/s, that keeps the planted paws from sliding, for a leg this long (top joint to paw). */
export function quadrupedWalkSpeed(legLength: number, opts: QuadrupedWalkOptions = {}): number {
  const k = Math.max(0, Math.min(1, opts.amount ?? 1)), A = (opts.swing ?? 0.38) * k, rate = opts.rate ?? 1.6;
  return (2 * legLength * Math.sin(A) * rate) / DUTY;
}
