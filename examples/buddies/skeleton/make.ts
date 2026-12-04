// THE SKELETON: the buddy standard drawn as itself. A VRM 1.0 humanoid built in code from the
// standard's 19 bones (BUDDY_BONES): each bone a stick, each joint a ball, and a round head whose
// eyes and mouth implement the VRM presets a renderer drives (blink and the one-eyed blinks, the
// four looks, the five talking vowels and the five emotions). The SDK's own feelings that are not
// VRM presets fall back to those (FEELING_FALLBACK), so this model shows all 14.
//
// It is a diagram, not a character: Apache-2.0, every part made here. Runs in a browser (it needs
// GLTFExporter); `makeSkeletonBuddy()` returns the finished .vrm as bytes.
//
// Faces +Z (VRM 1.0). Left and right are the figure's own: its left hand is on +X.

import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { BUDDY_BONES, type VrmBone } from '../../../packages/buddy-sdk/src/standard.ts';

// ---- the rest pose: where each joint is, relative to its parent's (metres) ----------------------
// Big head, short body: a renderer frames head and shoulders, and this way the whole figure fits.
const ARM = THREE.MathUtils.degToRad(62); // arms hang this far below horizontal
const armDir = (s: number) => new THREE.Vector3(s * Math.cos(ARM), -Math.sin(ARM), 0);
const AT: Partial<Record<VrmBone, [VrmBone | null, THREE.Vector3]>> = {
  hips: [null, new THREE.Vector3(0, 0.17, 0)],
  spine: ['hips', new THREE.Vector3(0, 0.045, 0)],
  chest: ['spine', new THREE.Vector3(0, 0.06, 0)],
  neck: ['chest', new THREE.Vector3(0, 0.055, 0)],
  head: ['neck', new THREE.Vector3(0, 0.035, 0)],
  leftShoulder: ['chest', new THREE.Vector3(0.025, 0.04, 0)],
  rightShoulder: ['chest', new THREE.Vector3(-0.025, 0.04, 0)],
  leftUpperArm: ['leftShoulder', new THREE.Vector3(0.06, 0, 0)],
  rightUpperArm: ['rightShoulder', new THREE.Vector3(-0.06, 0, 0)],
  leftLowerArm: ['leftUpperArm', armDir(1).multiplyScalar(0.085)],
  rightLowerArm: ['rightUpperArm', armDir(-1).multiplyScalar(0.085)],
  leftHand: ['leftLowerArm', armDir(1).multiplyScalar(0.075)],
  rightHand: ['rightLowerArm', armDir(-1).multiplyScalar(0.075)],
  leftUpperLeg: ['hips', new THREE.Vector3(0.045, -0.015, 0)],
  rightUpperLeg: ['hips', new THREE.Vector3(-0.045, -0.015, 0)],
  leftLowerLeg: ['leftUpperLeg', new THREE.Vector3(0, -0.075, 0)],
  rightLowerLeg: ['rightUpperLeg', new THREE.Vector3(0, -0.075, 0)],
  leftFoot: ['leftLowerLeg', new THREE.Vector3(0, -0.068, 0)],
  rightFoot: ['rightLowerLeg', new THREE.Vector3(0, -0.068, 0)],
};

// ---- the head and its face --------------------------------------------------------------------
const HEAD_R = 0.14, HEAD_CY = 0.12; // a sphere, centre above the head bone
const EYE_U = 0.05, EYE_V = 0.012, EYE_RX = 0.024, EYE_RY = 0.03;
const MOUTH_V = -0.062;

/** A point drawn flat at (u, v) on the face, onto the front of the head, `lift` metres proud of it. */
function wrap(u: number, v: number, lift: number): [number, number, number] {
  return [u, HEAD_CY + v, Math.sqrt(Math.max(0, HEAD_R * HEAD_R - u * u - v * v)) + lift];
}

type P2 = [number, number];
/** A morph: where vertex `i` (unit-disc coordinates `q`) goes. */
type Morph = (q: P2, i: number) => P2;

/** An ellipse fan in unit coordinates: the centre, then `rings` rings of `segs`. */
function unitDisc(segs = 40, rings = 3) {
  const unit: P2[] = [[0, 0]], tris: number[] = [];
  for (let r = 1; r <= rings; r++) for (let s = 0; s < segs; s++) {
    const a = (s / segs) * Math.PI * 2, k = r / rings;
    unit.push([Math.cos(a) * k, Math.sin(a) * k]);
  }
  const at = (r: number, s: number) => (r === 0 ? 0 : 1 + (r - 1) * segs + (s % segs));
  for (let s = 0; s < segs; s++) tris.push(at(0, 0), at(1, s), at(1, s + 1));
  for (let r = 1; r < rings; r++) for (let s = 0; s < segs; s++) tris.push(at(r, s), at(r + 1, s), at(r + 1, s + 1), at(r, s), at(r + 1, s + 1), at(r, s + 1));
  return { unit, tris };
}

/** A face part: a disc whose rest shape and morphs are maps from unit coordinates to the face plane. */
function facePart(name: string, rest: Morph, morphs: Record<string, Morph>, lift: number, mat: THREE.Material): THREE.Mesh {
  const d = unitDisc();
  const g = new THREE.BufferGeometry();
  const pos = (f: Morph) => new THREE.Float32BufferAttribute(d.unit.flatMap((q, i) => wrap(...f(q, i), lift)), 3);
  g.setAttribute('position', pos(rest));
  g.setIndex(d.tris);
  g.morphAttributes.position = Object.entries(morphs).map(([n, f]) => { const a = pos(f); a.name = n; return a; });
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat);
  m.name = name;
  m.updateMorphTargets();
  return m;
}

const ink = () => new THREE.MeshBasicMaterial({ color: '#171a22' });
const paper = () => new THREE.MeshBasicMaterial({ color: '#ffffff' });

/**
 * One eye: a dark oval with a glint, and a brow above it. `side` L is the figure's left eye (on +X).
 * The looks move the whole eye; the emotions reshape it and tilt the brow; blink squashes it to a
 * line. A renderer shows a feeling at well under full weight, so each one is drawn strongly.
 */
function eye(side: 'L' | 'R'): THREE.Mesh[] {
  const s = side === 'L' ? 1 : -1, cu = s * EYE_U;
  /** An eye shape: (x, y) in -1..1 of the oval, to a point on the face. */
  const shape = (f: (x: number, y: number) => P2, du = 0, dv = 0, scale = 1): Morph => ([x, y]) => {
    const [fx, fy] = f(x, y);
    return [cu + du + fx * EYE_RX * scale, EYE_V + dv + fy * EYE_RY * scale];
  };
  const inner = (x: number) => (1 - s * x) / 2; // 1 at the nose side, 0 at the outside
  const eyeMorphs: Record<string, Morph> = {
    blink: shape((x, y) => [x * 1.05, y * 0.08 - 0.25 * (1 - x * x)]),
    lookLeft: shape((x, y) => [x, y], 0.012), lookRight: shape((x, y) => [x, y], -0.012),
    lookUp: shape((x, y) => [x, y], 0, 0.01), lookDown: shape((x, y) => [x, y], 0, -0.01),
    happy: shape((x, y) => [x * 1.05, y < 0 ? y * 0.1 + 0.05 : y * 0.6 + 0.05]),
    relaxed: shape((x, y) => [x, y > 0 ? y * 0.1 - 0.2 : y * 0.85 - 0.2]),
    sad: shape((x, y) => [x, y > 0 ? y * 0.6 - 0.7 * (1 - inner(x)) * y : y * 0.8]),
    angry: shape((x, y) => [x, y > 0 ? y * 0.6 - 0.9 * inner(x) * y : y * 0.7]),
    surprised: shape((x, y) => [x, y], 0, 0.004, 1.25),
  };
  // The glint: a small white dot up and to one side (the same side in both eyes: one light), which
  // goes where the eye goes.
  const GX = -0.32, GY = 0.38, GR = 0.28;
  const glint = (m: Morph | null, k = 1): Morph => ([x, y], i) => {
    const qx = GX + x * GR * k, qy = GY + y * GR * k;
    const base: P2 = [cu + qx * EYE_RX, EYE_V + qy * EYE_RY];
    if (!m) return base;
    // Move the glint as the eye moves its own point at the glint's centre.
    const c = m([GX, GY], i), c0: P2 = [cu + GX * EYE_RX, EYE_V + GY * EYE_RY];
    return [base[0] + c[0] - c0[0], base[1] + c[1] - c0[1]];
  };
  const glintMorphs: Record<string, Morph> = {};
  for (const [n, m] of Object.entries(eyeMorphs)) glintMorphs[n] = n === 'blink' || n === 'happy' ? glint(m, 0) : glint(m);
  // The brow: a short bar above the eye; feelings raise, lower and tilt it (inner end down = cross).
  const BV = EYE_V + EYE_RY + 0.018;
  const brow = (dv: (x: number) => number): Morph => ([x, y]) => [cu + x * EYE_RX * 0.95, BV + y * 0.0035 + dv(x)];
  const browMorphs: Record<string, Morph> = {
    happy: brow((x) => 0.006 + 0.004 * (1 - x * x)), relaxed: brow(() => -0.006),
    sad: brow((x) => 0.014 * inner(x) - 0.004), angry: brow((x) => -0.016 * inner(x) + 0.002),
    surprised: brow(() => 0.014),
  };
  return [
    facePart(`Eye${side}`, shape((x, y) => [x, y]), eyeMorphs, 0.002, ink()),
    facePart(`Glint${side}`, glint(null), glintMorphs, 0.003, paper()),
    facePart(`Brow${side}`, brow(() => 0), browMorphs, 0.002, ink()),
  ];
}

/** The mouth: a dark slot, each shape a width, a height and a curve (+ smiles). */
const MOUTH: Record<string, [number, number, number]> = {
  aa: [0.024, 0.022, 0], ih: [0.034, 0.009, 0.003], ee: [0.036, 0.011, 0.004], oh: [0.02, 0.019, 0], ou: [0.014, 0.014, 0],
  happy: [0.036, 0.007, 0.014], sad: [0.026, 0.004, -0.012], angry: [0.026, 0.004, -0.007], relaxed: [0.03, 0.004, 0.008], surprised: [0.014, 0.016, 0],
};
const MOUTH_REST: [number, number, number] = [0.03, 0.0035, 0.008];
function mouth(): THREE.Mesh {
  const shape = ([w, h, c]: [number, number, number]): Morph => ([x, y]) => [x * w, MOUTH_V + y * h + c * x * x];
  const morphs = Object.fromEntries(Object.entries(MOUTH).map(([n, s]) => [n, shape(s)]));
  return facePart('Mouth', shape(MOUTH_REST), morphs, 0.002, ink());
}

// ---- the body -----------------------------------------------------------------------------------
const BONE_R = 0.011, JOINT_R = 0.017;

/** A stick from the node's origin to `to` (in the node's frame). */
function stick(to: THREE.Vector3, r: number, mat: THREE.Material, name: string): THREE.Mesh {
  const len = to.length();
  const g = new THREE.CapsuleGeometry(r, Math.max(0.001, len), 4, 12);
  g.translate(0, len / 2, 0);
  const m = new THREE.Mesh(g, mat);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().normalize());
  m.name = name;
  return m;
}
function ball(r: number, mat: THREE.Material, name: string): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), mat);
  m.name = name;
  return m;
}

export function buildSkeletonBuddy(): THREE.Object3D {
  const root = new THREE.Group();
  root.name = 'SkeletonBuddy';
  const boneMat = new THREE.MeshStandardMaterial({ color: '#e9e6df', roughness: 0.55, metalness: 0 });
  const jointMat = new THREE.MeshStandardMaterial({ color: '#f97316', emissive: '#7c2d12', roughness: 0.4, metalness: 0 });
  const handMat = new THREE.MeshStandardMaterial({ color: '#ec4899', emissive: '#6b1a43', roughness: 0.4, metalness: 0 });

  // The nodes, in the standard's order (a parent always comes before its children).
  const nodes = new Map<VrmBone, THREE.Object3D>();
  const place = (b: VrmBone) => AT[b] ?? (() => { throw new Error(`no rest position for ${b}`); })();
  for (const { vrm: name } of BUDDY_BONES) {
    const [parent, at] = place(name);
    const n = new THREE.Object3D();
    n.name = name;
    n.position.copy(at);
    (parent ? nodes.get(parent)! : root).add(n);
    nodes.set(name, n);
  }
  // A stick from each parent to each child joint, carried by the parent; a ball at every joint.
  for (const { vrm: name } of BUDDY_BONES) {
    const [parent, at] = place(name);
    const n = nodes.get(name)!;
    if (parent) nodes.get(parent)!.add(stick(at, BONE_R, boneMat, `Stick_${parent}_${name}`));
    const hand = name === 'leftHand' || name === 'rightHand';
    n.add(ball(hand ? JOINT_R * 1.5 : name === 'hips' ? JOINT_R * 1.25 : JOINT_R, hand ? handMat : jointMat, `Joint_${name}`));
  }
  // Toes: a short stick forward from each foot.
  for (const f of ['leftFoot', 'rightFoot'] as const) nodes.get(f)!.add(stick(new THREE.Vector3(0, -0.004, 0.045), BONE_R, boneMat, `Toe_${f}`));

  const head = nodes.get('head')!;
  const skull = new THREE.Mesh(new THREE.SphereGeometry(HEAD_R, 48, 32), new THREE.MeshStandardMaterial({ color: '#f4f2ec', roughness: 0.6, metalness: 0 }));
  skull.name = 'Skull';
  skull.position.set(0, HEAD_CY, 0);
  head.add(skull);
  // A thin orange ring round the head, side to side over the top: an outline from the front, and a
  // tilt or a turn reads.
  const ring = new THREE.Mesh(new THREE.TorusGeometry(HEAD_R * 1.004, 0.0028, 8, 96), jointMat);
  ring.name = 'HeadRing';
  ring.position.set(0, HEAD_CY, 0);
  head.add(ring);
  const face = new THREE.Group();
  face.name = 'Face';
  for (const m of [...eye('L'), ...eye('R'), mouth()]) face.add(m);
  head.add(face);
  return root;
}

// ---- VRM 1.0 -----------------------------------------------------------------------------------
/** Each VRM preset this model has, and the morphs that make it. `nodes` limits it to those meshes. */
const EXPRESSIONS: Record<string, { morph: string; nodes?: RegExp }[]> = {
  happy: [{ morph: 'happy' }], angry: [{ morph: 'angry' }], sad: [{ morph: 'sad' }], relaxed: [{ morph: 'relaxed' }], surprised: [{ morph: 'surprised' }],
  aa: [{ morph: 'aa' }], ih: [{ morph: 'ih' }], ee: [{ morph: 'ee' }], oh: [{ morph: 'oh' }], ou: [{ morph: 'ou' }],
  blink: [{ morph: 'blink' }], blinkLeft: [{ morph: 'blink', nodes: /L$/ }], blinkRight: [{ morph: 'blink', nodes: /R$/ }],
  lookUp: [{ morph: 'lookUp' }], lookDown: [{ morph: 'lookDown' }], lookLeft: [{ morph: 'lookLeft' }], lookRight: [{ morph: 'lookRight' }],
};

interface Gltf { nodes: { name?: string; mesh?: number }[]; meshes: { extras?: { targetNames?: string[] } }[]; extensionsUsed?: string[]; extensions?: Record<string, unknown> }

/** A GLB from GLTFExporter, with the VRMC_vrm extension added: the humanoid, the expressions, the look. */
function toVrm(glb: ArrayBuffer): ArrayBuffer {
  const dv = new DataView(glb);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonLen))) as Gltf;
  const bin = new Uint8Array(glb, 20 + jsonLen);
  const node = (name: string) => {
    const hits = json.nodes.flatMap((n, i) => (n.name === name ? [i] : []));
    if (hits.length !== 1) throw new Error(`node ${name}: ${hits.length} matches`);
    return hits[0]!;
  };
  const binds = (parts: { morph: string; nodes?: RegExp }[]) => parts.flatMap(({ morph, nodes }) => json.nodes.flatMap((n, i) => {
    if (n.mesh === undefined || (nodes && !nodes.test(n.name ?? ''))) return [];
    const index = json.meshes[n.mesh]!.extras?.targetNames?.indexOf(morph) ?? -1;
    return index >= 0 ? [{ node: i, index, weight: 1 }] : [];
  }));
  const preset = Object.fromEntries(Object.entries(EXPRESSIONS).map(([name, parts]) => {
    const morphTargetBinds = binds(parts);
    if (!morphTargetBinds.length) throw new Error(`no morph for ${name}`);
    return [name, { morphTargetBinds, isBinary: false, overrideBlink: 'none', overrideLookAt: 'none', overrideMouth: 'none' }];
  }));
  const range = { inputMaxValue: 25, outputScale: 1 };
  json.extensionsUsed = [...new Set([...(json.extensionsUsed ?? []), 'VRMC_vrm'])];
  json.extensions = {
    ...(json.extensions ?? {}),
    VRMC_vrm: {
      specVersion: '1.0',
      meta: {
        name: 'Skeleton buddy', version: '1.0', authors: ['seeyourai'],
        licenseUrl: 'https://vrm.dev/licenses/1.0/', otherLicenseUrl: 'https://www.apache.org/licenses/LICENSE-2.0',
        avatarPermission: 'everyone', commercialUsage: 'corporation', creditNotation: 'unnecessary',
        allowRedistribution: true, modification: 'allowModificationRedistribution',
        allowExcessivelyViolentUsage: false, allowExcessivelySexualUsage: false, allowPoliticalOrReligiousUsage: false, allowAntisocialOrHateUsage: false,
      },
      humanoid: { humanBones: Object.fromEntries(BUDDY_BONES.map(({ vrm: b }) => [b, { node: node(b) }])) },
      expressions: { preset, custom: {} },
      lookAt: { type: 'expression', offsetFromHeadBone: [0, HEAD_CY, HEAD_R], rangeMapHorizontalInner: range, rangeMapHorizontalOuter: range, rangeMapVerticalDown: range, rangeMapVerticalUp: range },
    },
  };
  // Re-pack: the JSON chunk (padded with spaces to 4 bytes), then the binary chunk as it was.
  const enc = new TextEncoder().encode(JSON.stringify(json));
  const padded = new Uint8Array(Math.ceil(enc.length / 4) * 4).fill(0x20);
  padded.set(enc);
  const total = 20 + padded.length + bin.length;
  const out = new Uint8Array(total), o = new DataView(out.buffer);
  o.setUint32(0, 0x46546c67, true); o.setUint32(4, 2, true); o.setUint32(8, total, true);
  o.setUint32(12, padded.length, true); o.setUint32(16, 0x4e4f534a, true);
  out.set(padded, 20); out.set(bin, 20 + padded.length);
  return out.buffer;
}

/** The skeleton buddy as .vrm bytes. */
export async function makeSkeletonBuddy(): Promise<ArrayBuffer> {
  const scene = new THREE.Scene();
  scene.add(buildSkeletonBuddy());
  scene.updateMatrixWorld(true);
  const glb = (await new GLTFExporter().parseAsync(scene, { binary: true })) as ArrayBuffer;
  return toVrm(glb);
}
