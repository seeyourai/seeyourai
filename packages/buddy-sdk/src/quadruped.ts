// The quadruped profile: a four-legged buddy in an ordinary VRM 1.0 file. No new extension and no new bones: the same 19
// humanoid bones as the standard skeleton, on four paws. The arm chain is the front legs, the leg chain the hind legs.
// Any VRM loader still loads it as a humanoid; a renderer that knows the profile poses and walks it as an animal.
// docs/quadruped.md has the whole profile. No DOM, no three.js: checkQuadruped reads a file's glTF JSON.

/** The 19 bones, by job. A creature may have more VRM bones (toes, upperChest, ...); these are the ones the profile reads. */
export const QUADRUPED_BONES = {
  body: ['hips', 'spine', 'chest', 'neck', 'head'],
  frontLeft: ['leftShoulder', 'leftUpperArm', 'leftLowerArm', 'leftHand'],
  frontRight: ['rightShoulder', 'rightUpperArm', 'rightLowerArm', 'rightHand'],
  hindLeft: ['leftUpperLeg', 'leftLowerLeg', 'leftFoot'],
  hindRight: ['rightUpperLeg', 'rightLowerLeg', 'rightFoot'],
} as const;
export type QuadrupedBone = (typeof QUADRUPED_BONES)[keyof typeof QUADRUPED_BONES][number];
export const QUADRUPED_BONE_LIST: QuadrupedBone[] = Object.values(QUADRUPED_BONES).flat() as QuadrupedBone[];

/** What each humanoid bone means on four legs (for docs and tool tips). */
export const QUADRUPED_ROLE: Record<QuadrupedBone, string> = {
  hips: 'pelvis, at the back of the body', spine: 'mid back', chest: 'ribcage, over the front legs', neck: 'neck', head: 'head, facing +Z',
  leftShoulder: 'left shoulder blade', rightShoulder: 'right shoulder blade',
  leftUpperArm: 'left front upper leg (shoulder to elbow)', rightUpperArm: 'right front upper leg (shoulder to elbow)',
  leftLowerArm: 'left front forearm (elbow to wrist)', rightLowerArm: 'right front forearm (elbow to wrist)',
  leftHand: 'left front paw', rightHand: 'right front paw',
  leftUpperLeg: 'left thigh (hip to knee)', rightUpperLeg: 'right thigh (hip to knee)',
  leftLowerLeg: 'left lower hind leg (knee to hock)', rightLowerLeg: 'right lower hind leg (knee to hock)',
  leftFoot: 'left hind paw', rightFoot: 'right hind paw',
};

/** The optional hint a file can carry: `extensions.VRMC_vrm.extras.buddyProfile = "quadruped"` (glTF extras: app data,
 *  no change to VRM itself). The check still decides by shape; a file that carries the hint must also pass the shape. */
export const QUADRUPED_MARKER = 'quadruped';
/** Does the file SAY it is a quadruped? Cheap, for loaders choosing which idle to play; checkQuadruped says whether it IS. */
export function markedQuadruped(g: GltfJson): boolean {
  return (g.extensions?.VRMC_vrm as { extras?: { buddyProfile?: unknown } } | undefined)?.extras?.buddyProfile === QUADRUPED_MARKER;
}

/** Limits the check uses. Angles in degrees. */
export const QUADRUPED_LIMITS = {
  /** A leg (top joint to paw) may lean at most this far from straight down at rest. */
  legLean: 30,
  /** The back (hips to chest) may tilt at most this far from level. */
  backTilt: 35,
  /** The four paws: the highest no more than this fraction of the hips' height above the lowest. */
  pawLevel: 0.2,
  /** Each paw no higher than this fraction of the hips' height (paws are on the ground, not tucked up). */
  pawLow: 0.35,
  /** Rest rotations: each humanoid bone's local rotation within this many degrees of none (VRM 1.0 rest rule). */
  restRot: 1,
  /** Left and right mirror each other within this fraction of the body length. */
  mirror: 0.05,
};

type V3 = [number, number, number];
type M4 = number[]; // column-major, as glTF
interface GNode { name?: string; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }
export interface GltfJson { nodes?: GNode[]; extensionsUsed?: string[]; extensions?: Record<string, unknown>; scenes?: { nodes?: number[] }[]; scene?: number }

export interface QuadrupedReport {
  ok: boolean;
  /** Each failed rule: a short reason a person can act on. */
  errors: string[];
  /** Fine for the profile, but worth knowing (no springs, no lookAt, ...). */
  warnings: string[];
  /** Measurements, in the model's metres, for the doc and the sheet. */
  facts: Record<string, number | string>;
}

/** a[i], or 0 past the end (a malformed file must not throw). */
const at = (a: readonly number[], i: number): number => a[i] ?? 0;
const mul = (a: M4, b: M4): M4 => {
  const o: number[] = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += at(a, k * 4 + r) * at(b, c * 4 + k); o[c * 4 + r] = s; }
  return o;
};
function local(n: GNode): M4 {
  if (n.matrix) return n.matrix.slice();
  const q = n.rotation ?? [0, 0, 0, 1], sc = n.scale ?? [1, 1, 1], t = n.translation ?? [0, 0, 0];
  const x = at(q, 0), y = at(q, 1), z = at(q, 2), w = at(q, 3), sx = at(sc, 0), sy = at(sc, 1), sz = at(sc, 2);
  return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, at(t, 0), at(t, 1), at(t, 2), 1];
}
/** The angle, in degrees, of a node's local rotation (0 = none), from its matrix or quaternion, scale removed. */
function restAngle(n: GNode): number {
  if (n.rotation) return (2 * Math.acos(Math.min(1, Math.abs(at(n.rotation, 3)))) * 180) / Math.PI;
  if (!n.matrix) return 0;
  const m = n.matrix, len = (i: number) => Math.hypot(at(m, i), at(m, i + 1), at(m, i + 2)) || 1;
  const tr = at(m, 0) / len(0) + at(m, 5) / len(4) + at(m, 10) / len(8);
  return (Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) * 180) / Math.PI;
}
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const deg = (r: number) => (r * 180) / Math.PI;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** World rest position of every node, from the scene roots down. */
function worldPositions(g: GltfJson): Map<number, V3> {
  const nodes = g.nodes ?? [], out = new Map<number, V3>(), isChild = new Set(nodes.flatMap((n) => n.children ?? []));
  const roots = g.scenes?.[g.scene ?? 0]?.nodes ?? nodes.map((_, i) => i).filter((i) => !isChild.has(i));
  const walk = (i: number, parent: M4) => {
    const n = nodes[i]; if (!n || out.has(i)) return;   // a bad index or a loop: skip, never throw or spin
    const m = mul(parent, local(n)); out.set(i, [at(m, 12), at(m, 13), at(m, 14)]); (n.children ?? []).forEach((c) => walk(c, m));
  };
  roots.forEach((r) => walk(r, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
  return out;
}

/** Does this glTF/VRM JSON (the GLB's JSON chunk) meet the quadruped profile? Pure: reads the JSON only. */
export function checkQuadruped(g: GltfJson): QuadrupedReport {
  const errors: string[] = [], warnings: string[] = [], facts: QuadrupedReport['facts'] = {};
  const marked = markedQuadruped(g);
  const done = (): QuadrupedReport => {
    if (marked && errors.length) errors.unshift(`marked buddyProfile "${QUADRUPED_MARKER}" but the shape fails the profile: fix the shape or drop the marker`);
    return { ok: errors.length === 0, errors, warnings, facts };
  };
  const vrm = g.extensions?.VRMC_vrm as { specVersion?: string; humanoid?: { humanBones?: Record<string, { node: number }> }; lookAt?: { offsetFromHeadBone?: number[] } } | undefined;
  if (!vrm) { errors.push('not a VRM 1.0 file (no VRMC_vrm extension)'); return done(); }
  facts.specVersion = vrm.specVersion ?? '?';
  facts.marker = marked ? QUADRUPED_MARKER : 'none';
  const hb = vrm.humanoid?.humanBones ?? {}, nodes = g.nodes ?? [];
  const nodeOf = (b: QuadrupedBone): number => hb[b]?.node ?? -1;
  const missing = QUADRUPED_BONE_LIST.filter((b) => !nodes[nodeOf(b)]);
  if (missing.length) { errors.push(`missing humanoid bones: ${missing.join(', ')}`); return done(); }

  const W = worldPositions(g), P = (b: QuadrupedBone): V3 => W.get(nodeOf(b)) ?? [0, 0, 0];
  const twisted = QUADRUPED_BONE_LIST.filter((b) => restAngle(nodes[nodeOf(b)] ?? {}) > QUADRUPED_LIMITS.restRot);
  if (twisted.length) errors.push(`rest rotation is not zero on: ${twisted.join(', ')} (VRM 1.0 rest: every humanoid bone unrotated; put the pose in the positions)`);

  const hips = P('hips'), chest = P('chest'), head = P('head'), hipsY = hips[1];
  facts.hipsHeight = r3(hipsY);
  if (!(hipsY > 0)) { errors.push('hips are not above the ground (y = 0 is the ground; the model stands on it)'); return done(); }

  // the back: level, running from the hips forward (+Z) to the chest and head
  const back = sub(chest, hips), tilt = deg(Math.atan2(back[1], Math.hypot(back[0], back[2])));
  facts.backTilt = Math.round(tilt);
  if (Math.abs(tilt) > QUADRUPED_LIMITS.backTilt) errors.push(`the back stands up: hips to chest tilts ${Math.round(tilt)} deg from level (a biped's spine is about 90; limit ${QUADRUPED_LIMITS.backTilt})`);
  else if (!(back[2] > 0)) errors.push('the chest is not in front of the hips: the creature must face +Z (VRM 1.0 forward)');
  if (!(head[2] > hips[2])) errors.push('the head is not in front of the hips: the creature must face +Z');
  const bodyLen = Math.hypot(head[0] - hips[0], head[2] - hips[2]); facts.bodyLength = r3(bodyLen);

  // the legs: each hangs down from its top joint to a paw on the ground
  const legs: [string, QuadrupedBone, QuadrupedBone][] = [['front left', 'leftUpperArm', 'leftHand'], ['front right', 'rightUpperArm', 'rightHand'], ['hind left', 'leftUpperLeg', 'leftFoot'], ['hind right', 'rightUpperLeg', 'rightFoot']];
  const paws: number[] = [];
  for (const [name, top, paw] of legs) {
    const d = sub(P(paw), P(top)), lean = deg(Math.atan2(Math.hypot(d[0], d[2]), -d[1]));
    facts[`${name} lean`] = Math.round(lean); paws.push(P(paw)[1]);
    if (!(d[1] < 0) || lean > QUADRUPED_LIMITS.legLean) errors.push(`the ${name} leg does not hang down: ${top} to ${paw} is ${Math.round(lean)} deg from straight down (limit ${QUADRUPED_LIMITS.legLean}; a T-pose arm is 90)`);
    if (P(paw)[1] > QUADRUPED_LIMITS.pawLow * hipsY) errors.push(`the ${name} paw is off the ground: ${paw} at ${r3(P(paw)[1])} m, hips at ${r3(hipsY)} m`);
  }
  const spread = Math.max(...paws) - Math.min(...paws);
  facts.pawSpread = r3(spread);
  if (spread > QUADRUPED_LIMITS.pawLevel * hipsY) errors.push(`the four paws are not level: ${r3(spread)} m between the highest and lowest`);
  const front = (P('leftUpperArm')[2] + P('rightUpperArm')[2]) / 2, hind = (P('leftUpperLeg')[2] + P('rightUpperLeg')[2]) / 2;
  facts.legBase = r3(front - hind);
  if (!(front > hind)) errors.push('the front legs (arm chain) are not in front of the hind legs (leg chain)');

  // left is +X (VRM 1.0), and the sides mirror
  for (const [l, r] of [['leftUpperArm', 'rightUpperArm'], ['leftUpperLeg', 'rightUpperLeg'], ['leftHand', 'rightHand'], ['leftFoot', 'rightFoot']] as [QuadrupedBone, QuadrupedBone][]) {
    const a = P(l), b = P(r);
    if (!(a[0] > 0 && b[0] < 0)) errors.push(`${l} must be on +X and ${r} on -X (VRM 1.0: the creature's left is +X)`);
    else if (Math.hypot(a[0] + b[0], a[1] - b[1], a[2] - b[2]) > QUADRUPED_LIMITS.mirror * Math.max(bodyLen, hipsY)) warnings.push(`${l} and ${r} do not mirror (fine, but a walk cycle assumes they do)`);
  }

  // nice to have
  const springs = (g.extensions?.VRMC_springBone as { springs?: { name?: string }[] } | undefined)?.springs ?? [];
  facts.springs = springs.map((s) => s.name ?? '?').join(', ') || 'none';
  if (!springs.length) warnings.push('no spring bones: ears and tail will not sway');
  const off = vrm.lookAt?.offsetFromHeadBone;
  if (!off) warnings.push('no lookAt offset: a viewer will aim the eyes from the head bone');
  else if (!(at(off, 2) > 0)) warnings.push('lookAt offset is not in front of the head (+Z)');
  return done();
}

/** The JSON chunk of a .vrm/.glb file. */
export function readGlbJson(bytes: Uint8Array): GltfJson {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB file');
  const len = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== 0x4e4f534a) throw new Error('first GLB chunk is not JSON');
  return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + len))) as GltfJson;
}
