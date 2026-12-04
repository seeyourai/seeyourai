// The maths of the demo's joint drag (drag.ts), kept apart from three.js so a test can check it
// with plain numbers (tests/buddy-sdk-ik.test.ts): a two-bone reach, a turn clamp, and a
// dangling end that swings down under gravity.

export interface V3 { x: number; y: number; z: number }

const v = (x: number, y: number, z: number): V3 => ({ x, y, z });
const sub = (a: V3, b: V3) => v(a.x - b.x, a.y - b.y, a.z - b.z);
const add = (a: V3, b: V3) => v(a.x + b.x, a.y + b.y, a.z + b.z);
const mul = (a: V3, k: number) => v(a.x * k, a.y * k, a.z * k);
const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a: V3) => Math.sqrt(dot(a, a));
const unit = (a: V3) => { const l = len(a); return l > 1e-12 ? mul(a, 1 / l) : v(0, 0, 0); };
/** The part of `a` square to the unit vector `u`. */
const across = (a: V3, u: V3) => sub(a, mul(u, dot(a, u)));

/**
 * Two bones, root -> mid -> end (a shoulder, elbow and hand), reaching for `target`. The bones keep
 * their lengths; the middle joint bends toward `pole` (a direction: where an elbow or a knee should
 * point). Out of reach, the limb points straight at the target. Returns where the middle and end
 * joints go, and whether the end got there.
 */
export function twoBone(root: V3, mid: V3, end: V3, target: V3, pole: V3): { mid: V3; end: V3; reached: boolean } {
  const a = len(sub(mid, root)), b = len(sub(end, mid));
  const to = sub(target, root), dist = len(to);
  const u = dist > 1e-9 ? mul(to, 1 / dist) : unit(sub(end, root));
  const lo = Math.abs(a - b), hi = a + b;
  const d = Math.min(hi, Math.max(lo, dist));
  // The angle at the root, between the target and the upper bone (law of cosines).
  const cos = a > 0 && d > 0 ? Math.min(1, Math.max(-1, (a * a + d * d - b * b) / (2 * a * d))) : 1;
  const sin = Math.sqrt(1 - cos * cos);
  // Which way the middle joint goes: the pole, else the way it bends now, else any way square to u.
  let w = across(pole, u);
  if (len(w) < 1e-6) w = across(sub(mid, root), u);
  if (len(w) < 1e-6) w = across(Math.abs(u.x) < 0.9 ? v(1, 0, 0) : v(0, 1, 0), u);
  w = unit(w);
  return {
    mid: add(root, mul(add(mul(u, cos), mul(w, sin)), a)),
    end: add(root, mul(u, d)),
    reached: dist >= lo - 1e-9 && dist <= hi + 1e-9,
  };
}

/** A turn as yaw (about up, + toward +X) and pitch (about X, + face down) that faces `dir`, for a model facing +Z. */
export function lookAngles(dir: V3): { yaw: number; pitch: number } {
  return { yaw: Math.atan2(dir.x, dir.z), pitch: Math.atan2(-dir.y, Math.hypot(dir.x, dir.z)) };
}

/** Scale a yaw and pitch down together so the whole turn is at most `max` radians. */
export function clampTurn(yaw: number, pitch: number, max: number): { yaw: number; pitch: number } {
  const t = Math.hypot(yaw, pitch);
  return t > max ? { yaw: (yaw * max) / t, pitch: (pitch * max) / t } : { yaw, pitch };
}

export interface DangleOptions {
  /** The distance from the pivot to the end (a forearm's length). */
  length: number;
  /** Down, in units a second squared (default 9.8: the models are in metres). */
  gravity?: number;
  /** How fast a swing dies, per second (default 5: a swing or two). */
  damping?: number;
}

/**
 * An end that hangs from a pivot and swings down under gravity (a forearm from an elbow): a point
 * mass on a rod, stepped at a fixed 240 steps a second whatever the frame rate, so it moves the same
 * at 30 or 144 frames a second and a test needs only numbers.
 */
export function createDangle(o: DangleOptions) {
  const g = o.gravity ?? 9.8, c = o.damping ?? 5, h = 1 / 240;
  const keep = Math.exp(-c * h);
  let x = v(0, -o.length, 0), was = x, acc = 0;
  return {
    /** Start the end at `at`, still. */
    reset(at: V3) { x = v(at.x, at.y, at.z); was = x; acc = 0; },
    /** The pivot is at `pivot` and `ms` went by: where the end is now. */
    step(pivot: V3, ms: number): V3 {
      acc += Math.min(100, Math.max(0, ms)) / 1000;
      while (acc >= h) {
        acc -= h;
        const vel = mul(sub(x, was), keep);
        was = x;
        x = add(add(x, vel), v(0, -g * h * h, 0));
        const r = sub(x, pivot), l = len(r);
        x = l > 1e-9 ? add(pivot, mul(r, o.length / l)) : add(pivot, v(0, -o.length, 0));
      }
      return x;
    },
  };
}
