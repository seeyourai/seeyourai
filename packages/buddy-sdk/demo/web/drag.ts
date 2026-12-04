// Drag a joint of the buddy and it moves the way a body would; let go and it springs back with a
// little bounce. A page toy, not part of the SDK: it poses the renderer's normalized bones
// (VrmBuddy.bone) in the renderer's onPose hook, and works out the pointer's place with its camera.
//
//   hand or foot  - the arm or leg reaches for the pointer, bending at the elbow (down) or the knee
//                   (forward); out of reach it points straight at it (a two-bone reach, ik.ts).
//   elbow or knee - the upper arm or thigh swings toward the pointer and the forearm or shin hangs
//                   from it, swinging down under gravity.
//   head or neck  - the head turns to look toward the pointer, at most 38 degrees, split between
//                   neck and head. The renderer animates those two itself every frame, so the turn
//                   goes on top of its pose (in onPose, after it) instead of replacing it.
//
// Every bone a drag moved springs back on its own from its own turn. The spring is solved exactly
// from the time since release (spring.ts), so it is the same at any frame rate.

import { Euler, Plane, Quaternion, Raycaster, Vector2, Vector3, type Object3D } from 'three';
import type { VrmBone } from '../../src/index.ts';
import type { VrmBuddy } from '../../src/three.ts';
import { springAt, springDone } from './spring.ts';
import { clampTurn, createDangle, lookAngles, twoBone } from './ik.ts';

type Side = 'left' | 'right';
interface Limb { upper: VrmBone; lower: VrmBone; end: VrmBone; leg: boolean; side: Side }
const limb = (side: Side, leg: boolean): Limb => leg
  ? { upper: `${side}UpperLeg`, lower: `${side}LowerLeg`, end: `${side}Foot`, leg, side }
  : { upper: `${side}UpperArm`, lower: `${side}LowerArm`, end: `${side}Hand`, leg, side };

/** What grabbing each joint does. */
type Grip = { kind: 'reach' | 'swing'; limb: Limb } | { kind: 'look' };
const GRIPS: Partial<Record<VrmBone, Grip>> = { head: { kind: 'look' }, neck: { kind: 'look' } };
for (const side of ['left', 'right'] as const) for (const leg of [false, true]) {
  const l = limb(side, leg);
  GRIPS[l.end] = { kind: 'reach', limb: l };
  GRIPS[l.lower] = { kind: 'swing', limb: l };
}

/** The most the head turns, neck and head together, and the neck's share of it. */
const LOOK_MAX = (38 * Math.PI) / 180, NECK_SHARE = 0.4;

/**
 * Where an elbow or a knee points, in the body's frame (it faces +Z, its left is +X): elbows down,
 * a little back and out; knees forward and a little out.
 */
const pole = (l: Limb) => {
  const out = l.side === 'left' ? 1 : -1;
  return l.leg ? new Vector3(0.15 * out, 0, 1) : new Vector3(0.3 * out, -1, -0.6);
};

/** A bone a drag has turned. */
interface Moved {
  node: Object3D;
  /** Its own rotation before any drag; null for a bone the renderer poses every frame (the turn goes on top). */
  rest: Quaternion | null;
  /** The drag's turn, in the bone's parent's frame: bone = offset x rest (or x the renderer's pose). */
  offset: Quaternion;
  /** Let go at this time (null while held), springing back about `axis` from `angle`. */
  let: number | null; axis: Vector3; angle: number;
}

interface Hold {
  grip: Grip;
  /** The bones it moves: upper, lower (limbs) or neck, head. */
  bones: Moved[];
  /** The grabbed joint, and the plane facing the camera through it that the pointer moves on. */
  joint: Object3D; plane: Plane;
  /** Where the pointer puts the joint (world). */
  target: Vector3;
  /** From the pointer to the joint where it was grabbed, so nothing jumps. */
  grabOffset: Vector3;
  /** A swing's hanging forearm or shin. */
  dangle: ReturnType<typeof createDangle> | null;
  /** A look's starting place of the head, and how far the pointer goes for a 45 degree turn. */
  from: Vector3; reach: number;
}

/** Joint dragging for `buddy`, drawn on `canvas`. Pointer positions are CSS pixels from the canvas's top left. */
export function createJointDrag(buddy: VrmBuddy, canvas: HTMLCanvasElement, now: () => number = () => performance.now()) {
  const moved = new Map<Object3D, Moved>();
  let held: Hold | null = null;
  const ray = new Raycaster(), ndc = new Vector2();
  const look = new Vector3(), pq = new Quaternion(), turn = new Quaternion(), wq = new Quaternion();
  const s = new Vector3(), m = new Vector3(), e = new Vector3(), a = new Vector3(), b = new Vector3();
  const euler = new Euler(0, 0, 0, 'YXZ');

  const record = (node: Object3D, posed: boolean): Moved => {
    let r = moved.get(node);
    if (!r) { r = { node, rest: posed ? null : node.quaternion.clone(), offset: new Quaternion(), let: null, axis: new Vector3(1, 0, 0), angle: 0 }; moved.set(node, r); }
    r.let = null;
    return r;
  };
  /** Turn `r`'s bone so that world direction `from` points along `to` (both unit), from its rest. */
  const aim = (r: Moved, from: Vector3, to: Vector3) => {
    turn.setFromUnitVectors(from, to);
    r.node.parent!.getWorldQuaternion(pq);
    r.offset.copy(pq).invert().multiply(turn).multiply(pq);
    r.node.quaternion.copy(r.offset).multiply(r.rest!);
    r.node.updateWorldMatrix(false, true);
  };
  /** Where the pointer at (x, y) is on `plane`, into `out`; false if it misses. */
  const onPlane = (x: number, y: number, plane: Plane, out: Vector3) => {
    ndc.set((x / (canvas.clientWidth || 1)) * 2 - 1, -(y / (canvas.clientHeight || 1)) * 2 + 1);
    ray.setFromCamera(ndc, buddy.camera);
    return ray.ray.intersectPlane(plane, out) !== null;
  };

  /** A held limb, each frame: from rest, reach for or swing toward the target. */
  function poseLimb(h: Hold, l: Limb, dt: number) {
    const [up, low] = h.bones as [Moved, Moved];
    const end = buddy.bone(l.end)!;
    up.node.quaternion.copy(up.rest!);
    low.node.quaternion.copy(low.rest!);
    up.node.updateWorldMatrix(true, true);
    up.node.getWorldPosition(s); low.node.getWorldPosition(m); end.getWorldPosition(e);
    if (h.grip.kind === 'reach') {
      const hips = buddy.bone('hips');
      if (hips) hips.getWorldQuaternion(wq); else wq.identity();
      const r = twoBone(s, m, e, h.target, pole(l).applyQuaternion(wq));
      aim(up, a.subVectors(m, s).normalize(), b.set(r.mid.x, r.mid.y, r.mid.z).sub(s).normalize());
      low.node.getWorldPosition(m); end.getWorldPosition(e);
      aim(low, a.subVectors(e, m).normalize(), b.set(r.end.x, r.end.y, r.end.z).sub(m).normalize());
    } else {
      aim(up, a.subVectors(m, s).normalize(), b.subVectors(h.target, s).normalize());
      low.node.getWorldPosition(m); end.getWorldPosition(e);
      const hang = h.dangle!.step(m, dt);
      aim(low, a.subVectors(e, m).normalize(), b.set(hang.x, hang.y, hang.z).sub(m).normalize());
    }
  }

  /** A held head, each frame: a turn toward the pointer on top of the renderer's pose. */
  function poseHead(h: Hold) {
    const [nk, hd] = h.bones as [Moved, Moved];
    nk.node.parent!.getWorldQuaternion(pq); // the chest: what "ahead" means
    look.set(0, 0, 1).applyQuaternion(pq).multiplyScalar(h.reach).add(h.target).sub(h.from);
    look.applyQuaternion(pq.invert());
    const ang = lookAngles(look), t = clampTurn(ang.yaw, ang.pitch, LOOK_MAX);
    for (const [r, k] of [[nk, NECK_SHARE], [hd, 1 - NECK_SHARE]] as const) {
      r.offset.setFromEuler(euler.set(t.pitch * k, t.yaw * k, 0));
      r.node.quaternion.premultiply(r.offset);
    }
  }

  return {
    /** Grab the joint nearest (x, y) on the canvas, within `reach` pixels. Returns the bone grabbed, or null. */
    grab(x: number, y: number, reach = 24): VrmBone | null {
      let best: VrmBone | null = null, d = reach;
      for (const jt of buddy.joints()) {
        const dd = Math.hypot(jt.x - x, jt.y - y);
        if (GRIPS[jt.bone] && dd < d) { d = dd; best = jt.bone; }
      }
      const grip = best && GRIPS[best];
      if (!best || !grip) return null;
      const names: VrmBone[] = grip.kind === 'look' ? ['neck', 'head'] : [grip.limb.upper, grip.limb.lower];
      const nodes = names.map((n) => buddy.bone(n));
      const joint = buddy.bone(grip.kind === 'look' ? 'head' : best === grip.limb.end ? grip.limb.end : grip.limb.lower);
      if (nodes.some((n) => !n) || !joint || (grip.kind !== 'look' && !buddy.bone(grip.limb.end))) return null;
      // The plane through the joint where it is now, facing the camera.
      joint.updateWorldMatrix(true, false);
      const at = joint.getWorldPosition(new Vector3());
      buddy.camera.getWorldDirection(look);
      const plane = new Plane().setFromNormalAndCoplanarPoint(look, at);
      const p = new Vector3();
      const grabOffset = onPlane(x, y, plane, p) ? at.clone().sub(p) : new Vector3();
      const h: Hold = { grip, bones: nodes.map((n) => record(n!, grip.kind === 'look')), joint, plane, target: at.clone(), grabOffset, dangle: null, from: at.clone(), reach: 0 };
      if (grip.kind === 'swing') {
        const lowNode = buddy.bone(grip.limb.lower)!, endNode = buddy.bone(grip.limb.end)!;
        endNode.getWorldPosition(e);
        h.dangle = createDangle({ length: lowNode.getWorldPosition(m).distanceTo(e) });
        h.dangle.reset(e);
      }
      if (grip.kind === 'look') {
        const hips = buddy.bone('hips');
        h.reach = 0.5 * (hips ? at.distanceTo(hips.getWorldPosition(m)) : 1);
      }
      held = h;
      return best;
    },
    /** The pointer moved to (x, y) on the canvas: that is where the held joint goes. */
    move(x: number, y: number) {
      if (held && onPlane(x, y, held.plane, look)) held.target.copy(look).add(held.grabOffset);
    },
    /** Let go: every bone it moved springs back. */
    release() {
      if (!held) return;
      for (const r of held.bones) {
        if (r.offset.w < 0) r.offset.set(-r.offset.x, -r.offset.y, -r.offset.z, -r.offset.w); // the short way round
        const w = Math.min(1, r.offset.w);
        r.angle = 2 * Math.acos(w);
        const k = Math.sqrt(1 - w * w);
        if (k > 1e-6) r.axis.set(r.offset.x / k, r.offset.y / k, r.offset.z / k); else r.angle = 0;
        r.let = now();
      }
      held = null;
    },
    get holding() { return held !== null; },
    /** Whether a bone is still away from rest (held or springing back). */
    get busy() { return held !== null || moved.size > 0; },
    /** Each frame, from the renderer's onPose (`dt` ms since the last): pose the held bones and the springing ones. Returns busy. */
    frame(dt = 16): boolean {
      const t0 = now();
      for (const [node, r] of moved) {
        if (r.let === null) continue;
        const ms = t0 - r.let;
        if (springDone(r.angle, ms)) { if (r.rest) node.quaternion.copy(r.rest); moved.delete(node); continue; }
        r.offset.setFromAxisAngle(r.axis, springAt(r.angle, ms));
        if (r.rest) node.quaternion.copy(r.offset).multiply(r.rest); else node.quaternion.premultiply(r.offset);
      }
      if (held) {
        if (held.grip.kind === 'look') poseHead(held); else poseLimb(held, held.grip.limb, dt);
      }
      return this.busy;
    },
    /** Put every bone back at once (a new model, say). */
    reset() {
      for (const r of moved.values()) if (r.rest) r.node.quaternion.copy(r.rest);
      moved.clear();
      held = null;
    },
  };
}

export type JointDrag = ReturnType<typeof createJointDrag>;
