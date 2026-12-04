// EYE-BOT: a small round robot whose face is one big friendly eye. Built from primitives, so every
// part of it is made here (Apache-2.0). Runs in a browser (it needs GLTFExporter): make.html
// bundles it, and `makeEyebot()` returns the finished .vrm as bytes.
//
// The face is drawn flat in (u, v) and then wrapped onto the front of the head, so expressions are
// simple 2D shapes: the eye squashes behind two screen-coloured lids, and the mouth is a glowing
// slot that opens for each viseme. Everything is a rigid part on a VRM humanoid bone; the antenna is
// a spring bone. Faces +Z (VRM 1.0).

import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

/** Its two accent colours: the head, the eye and the mouth go from the first to the second. The hands and feet are a
 *  lighter pink, and every other colour is a grey or a dark navy, so turning the accents' hue recolours the whole bot. */
export const EYEBOT_ACCENTS = ['#f97316', '#ec4899'] as const;
const ORANGE = new THREE.Color(EYEBOT_ACCENTS[0]);
const PINK = new THREE.Color(EYEBOT_ACCENTS[1]);

// ---- the head and its face -------------------------------------------------------------------
const HEAD = { rx: 0.26, ry: 0.24, rz: 0.21, cy: 0.05 }; // ellipsoid, centre in the head bone's frame
const SCREEN_R = 0.19;
const EYE_V = 0.03, EYE_R = 0.1;
const MOUTH_V = -0.12;

/** A point on the face plane, onto the front of the head, `lift` metres proud of it. */
function wrap(u: number, v: number, lift: number): [number, number, number] {
  const k = 1 - (u / HEAD.rx) ** 2 - (v / HEAD.ry) ** 2;
  return [u, HEAD.cy + v, HEAD.rz * Math.sqrt(Math.max(0, k)) + lift];
}

type P2 = [number, number];
type Morph = (p: P2, i: number) => P2;

/** A face part: 2D vertices + triangles, a rest shape and named morphs, wrapped onto the head. */
function facePart(name: string, verts: P2[], tris: number[], lift: number, mat: THREE.Material, morphs: Record<string, Morph>, colors?: THREE.Color[]): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  const pos = (f: (p: P2, i: number) => P2) => new THREE.Float32BufferAttribute(verts.flatMap((p, i) => wrap(...f(p, i), lift)), 3);
  g.setAttribute('position', pos((p) => p));
  g.setIndex(tris);
  if (colors) g.setAttribute('color', new THREE.Float32BufferAttribute(colors.flatMap((c) => [c.r, c.g, c.b]), 3));
  g.morphAttributes.position = Object.entries(morphs).map(([n, f]) => { const a = pos(f); a.name = n; return a; });
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat);
  m.name = name;
  m.updateMorphTargets();
  return m;
}

/** An ellipse fan: centre, then `rings` rings of `segs`. Returns unit params too (for re-shaping). */
function disc(cu: number, cv: number, rx: number, ry: number, segs = 40, rings = 4) {
  const unit: P2[] = [[0, 0]], verts: P2[] = [[cu, cv]], tris: number[] = [];
  for (let r = 1; r <= rings; r++) for (let s = 0; s < segs; s++) {
    const a = (s / segs) * Math.PI * 2, k = r / rings;
    unit.push([Math.cos(a) * k, Math.sin(a) * k]);
    verts.push([cu + Math.cos(a) * k * rx, cv + Math.sin(a) * k * ry]);
  }
  const at = (r: number, s: number) => (r === 0 ? 0 : 1 + (r - 1) * segs + (s % segs));
  for (let s = 0; s < segs; s++) tris.push(at(0, 0), at(1, s), at(1, s + 1));
  for (let r = 1; r < rings; r++) for (let s = 0; s < segs; s++) tris.push(at(r, s), at(r + 1, s), at(r + 1, s + 1), at(r, s), at(r + 1, s + 1), at(r, s + 1));
  return { unit, verts, tris };
}

/** A lid: rows of points from its moving edge (t = 0) to its fixed edge (t = 1). It needs enough rows to follow the
 *  curve of the head; a two-row strip is a flat chord that dips under the dome and never shows. */
function lid(halfW: number, fixedV: number, cols = 24, rows = 10) {
  const ut: [number, number][] = [], tris: number[] = [];
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) ut.push([-halfW + (2 * halfW * c) / cols, r / rows]);
  const at = (r: number, c: number) => r * (cols + 1) + c;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) tris.push(at(r, c), at(r + 1, c), at(r, c + 1), at(r, c + 1), at(r + 1, c), at(r + 1, c + 1));
  const rest: P2[] = ut.map(([u]) => [u, fixedV]);
  /** The lid's moving edge at EYE_V + edge(u); each row sits proportionally between that and the fixed edge, and no
   *  point leaves the screen (a dark corner on the orange shell would show). */
  const shape = (edge: (u: number) => number): Morph => (_p, i) => {
    const [u, t] = ut[i]!;
    const v = EYE_V + edge(u) + (fixedV - EYE_V - edge(u)) * t;
    const half = Math.sqrt(Math.max(0, (SCREEN_R - 0.006) ** 2 - v * v));
    return [Math.max(-half, Math.min(half, u)), v];
  };
  return { rest, tris, shape };
}

const unlit = (c: THREE.ColorRepresentation, vertexColors = false) => new THREE.MeshBasicMaterial({ color: vertexColors ? 0xffffff : c, vertexColors });
const glossy = (c: THREE.ColorRepresentation, vertexColors = false, roughness = 0.35) => new THREE.MeshStandardMaterial({ color: vertexColors ? 0xffffff : c, vertexColors, roughness, metalness: 0 });

/** Where the eye goes for each look, and how big it gets. */
const LOOK: Record<string, { du: number; dv: number; s?: number }> = {
  lookLeft: { du: 0.035, dv: 0 }, lookRight: { du: -0.035, dv: 0 }, lookUp: { du: 0, dv: 0.03 }, lookDown: { du: 0, dv: -0.03 },
  surprised: { du: 0, dv: 0, s: 1.15 }, thinking: { du: -0.03, dv: 0.025 },
};
/** Move a point of the eye (centre EYE_V) as a look or size change does. */
const eyeMove = (m: { du: number; dv: number; s?: number }, pupil = false): Morph => ([u, v]) => {
  const s = pupil && m.s ? 0.8 : m.s ?? 1;
  return [u * s + m.du, EYE_V + (v - EYE_V) * s + m.dv];
};
const eyeMorphs = (pupil = false) => Object.fromEntries(Object.entries(LOOK).map(([n, m]) => [n, eyeMove(m, pupil)]));

function face(): THREE.Object3D {
  const f = new THREE.Group();
  f.name = 'Face';
  // the screen
  const scr = disc(0, 0, SCREEN_R, SCREEN_R, 64, 6);
  f.add(facePart('Screen', scr.verts, scr.tris, 0.003, unlit('#141833'), {}));
  // the iris: an orange-to-pink glow, top to bottom, brighter in the middle
  const iris = disc(0, EYE_V, EYE_R, EYE_R, 48, 6);
  const irisColors = iris.unit.map(([x, y]) => ORANGE.clone().lerp(PINK, (1 - y) / 2).lerp(new THREE.Color('#ffd6a8'), Math.max(0, 0.35 - Math.hypot(x, y) * 0.5)));
  f.add(facePart('Iris', iris.verts, iris.tris, 0.005, unlit(0xffffff, true), eyeMorphs(), irisColors));
  const pupil = disc(0, EYE_V, 0.045, 0.045, 32, 2);
  f.add(facePart('Pupil', pupil.verts, pupil.tris, 0.006, unlit('#0d1024'), eyeMorphs(true)));
  for (const [i, [du, dv, r]] of ([[-0.036, 0.036, 0.02], [0.022, -0.022, 0.009]] as const).entries()) {
    const h = disc(du, EYE_V + dv, r, r, 20, 1);
    f.add(facePart(`Shine${i}`, h.verts, h.tris, 0.007, unlit('#ffffff'), eyeMorphs()));
  }
  // the lids: screen-coloured, folded flat (invisible) at rest; an expression unfolds them over the eye
  // Wide enough to cover the iris when it looks aside; the screen clip trims what would spill.
  const LID_W = 0.16, TOP = EYE_V + 0.145, BOTTOM = EYE_V - 0.145;
  const lidMat = unlit('#141833');
  const n = (u: number) => Math.min(1, Math.abs(u) / EYE_R);
  const up = lid(LID_W, TOP);
  const upperMorphs: Record<string, Morph> = {
    blink: up.shape(() => -0.14), sad: up.shape((u) => 0.06 - 0.05 * n(u)), angry: up.shape((u) => 0.03 + 0.06 * n(u)),
    relaxed: up.shape(() => 0.035), sleepy: up.shape(() => -0.02), thinking: up.shape(() => 0.07),
  };
  f.add(facePart('LidUpper', up.rest, up.tris, 0.009, lidMat, upperMorphs));
  const lo = lid(LID_W, BOTTOM);
  const arch = (h: number, base: number) => (u: number) => base + h * (1 - n(u) ** 2);
  const lowerMorphs: Record<string, Morph> = { happy: lo.shape(arch(0.07, -0.07)), laughing: lo.shape(arch(0.08, -0.05)), relaxed: lo.shape(arch(0.03, -0.08)) };
  f.add(facePart('LidLower', lo.rest, lo.tris, 0.009, lidMat, lowerMorphs));
  // the mouth: a glowing slot. Rest: a small smile line. Each shape is a width, a height and a curve.
  const MOUTH: Record<string, [number, number, number]> = {
    aa: [0.04, 0.034, 0], ih: [0.055, 0.014, 0.004], ee: [0.06, 0.018, 0.006], oh: [0.032, 0.03, 0], ou: [0.022, 0.022, 0],
    happy: [0.056, 0.01, 0.018], laughing: [0.05, 0.028, 0.012], sad: [0.04, 0.006, -0.014], angry: [0.04, 0.005, -0.008],
    surprised: [0.022, 0.024, 0], relaxed: [0.045, 0.005, 0.01], sleepy: [0.026, 0.012, 0], thinking: [0.024, 0.005, -0.003],
  };
  const REST: [number, number, number] = [0.05, 0.009, 0.012];
  const mo = disc(0, MOUTH_V, 1, 1, 32, 3);
  const shape = ([w, h, c]: [number, number, number]): Morph => (_p, i) => { const [x, y] = mo.unit[i]!; return [x * w, MOUTH_V + y * h + c * x * x]; };
  const mouthColors = mo.unit.map(([x]) => ORANGE.clone().lerp(PINK, (x + 1) / 2).lerp(new THREE.Color('#ffffff'), 0.15));
  const mouthMorphs = Object.fromEntries(Object.entries(MOUTH).map(([k, s]) => [k, shape(s)]));
  const rest = mo.unit.map((_, i) => shape(REST)([0, 0], i));
  f.add(facePart('Mouth', rest, mo.tris, 0.005, unlit(0xffffff, true), mouthMorphs, mouthColors));
  return f;
}

// ---- the body ----------------------------------------------------------------------------------
function ellipsoid(rx: number, ry: number, rz: number, mat: THREE.Material, name: string, gradient?: [THREE.Color, THREE.Color]): THREE.Mesh {
  const g = new THREE.SphereGeometry(1, 48, 32);
  g.scale(rx, ry, rz);
  if (gradient) {
    const p = g.getAttribute('position');
    const cols: number[] = [];
    for (let i = 0; i < p.count; i++) { const c = gradient[0].clone().lerp(gradient[1], (1 - p.getY(i) / ry) / 2); cols.push(c.r, c.g, c.b); }
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  }
  const m = new THREE.Mesh(g, mat);
  m.name = name;
  return m;
}
/** A rounded limb from the bone's origin to `to` (in the bone's frame). */
function limb(to: THREE.Vector3, r: number, mat: THREE.Material, name: string): THREE.Mesh {
  const len = to.length();
  const g = new THREE.CapsuleGeometry(r, Math.max(0.001, len), 6, 16);
  g.translate(0, len / 2, 0);
  const m = new THREE.Mesh(g, mat);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().normalize());
  m.name = name;
  return m;
}

function bone(name: string, parent: THREE.Object3D | null, x: number, y: number, z = 0): THREE.Object3D {
  const b = new THREE.Object3D();
  b.name = name;
  b.position.set(x, y, z);
  parent?.add(b);
  return b;
}

/**
 * The shirt print: a patch hugging the front of the body (radii rx, ry, rz), u across and v up, blank in the file.
 * A renderer prints the bot's name on it (buddy-sdk/three looks for a mesh named NameTag), so one model serves
 * every bot and each one wears its own name.
 */
function nameTag(rx: number, ry: number, rz: number): THREE.Mesh {
  const LON = 0.85, Y0 = -0.005, Y1 = 0.1, cols = 32, rows = 8, pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
    const u = c / cols, v = r / rows, lon = (u * 2 - 1) * LON, y = Y0 + (Y1 - Y0) * v, k = Math.sqrt(1 - (y / ry) ** 2) * 1.035;
    pos.push(rx * k * Math.sin(lon), y, rz * k * Math.cos(lon));
    uv.push(u, v);
  }
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const a = r * (cols + 1) + c, b = a + cols + 1;
    idx.push(a, a + 1, b, a + 1, b + 1, b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
  m.name = 'NameTag';
  return m;
}

export function buildEyebot(): THREE.Object3D {
  const root = new THREE.Group();
  root.name = 'Eyebot';
  const white = glossy('#f4f1f6', false, 0.45), pinkish = glossy('#f472b6', false, 0.4), shell = glossy(0xffffff, true, 0.3);

  const hips = bone('hips', root, 0, 0.16);
  const spine = bone('spine', hips, 0, 0.06);
  const chest = bone('chest', spine, 0, 0.08);
  const neck = bone('neck', chest, 0, 0.05);
  const head = bone('head', neck, 0, 0.22); // inside the head, so a renderer framing head-and-shoulders frames the face

  spine.add(ellipsoid(0.17, 0.16, 0.15, white, 'Body'));
  // a black t-shirt over the body (open at the neck and the hem), and the name printed on its chest
  const tee = glossy('#17171c', false, 0.85);
  tee.side = THREE.DoubleSide;
  const shirtG = new THREE.SphereGeometry(1, 48, 32, 0, Math.PI * 2, 0.42, Math.acos(-0.085 / 0.16) - 0.42);
  shirtG.scale(0.17 * 1.025, 0.16 * 1.025, 0.15 * 1.025);
  const shirt = new THREE.Mesh(shirtG, tee);
  shirt.name = 'Shirt';
  spine.add(shirt);
  spine.add(nameTag(0.17, 0.16, 0.15));

  const skull = ellipsoid(HEAD.rx, HEAD.ry, HEAD.rz, shell, 'Head', [ORANGE, PINK]);
  skull.position.set(0, HEAD.cy, 0);
  head.add(skull);
  head.add(face());
  for (const s of [-1, 1]) { // ear studs
    const ear = ellipsoid(0.035, 0.05, 0.05, white, s < 0 ? 'EarR' : 'EarL');
    ear.position.set(s * (HEAD.rx + 0.005), HEAD.cy, 0);
    head.add(ear);
  }

  // the antenna: three joints, a spring
  const a1 = bone('Antenna1', head, 0, HEAD.cy + HEAD.ry - 0.01);
  const a2 = bone('Antenna2', a1, 0, 0.06);
  const a3 = bone('Antenna3', a2, 0, 0.06);
  a1.add(limb(new THREE.Vector3(0, 0.06, 0), 0.008, white, 'AntennaStem1'));
  a2.add(limb(new THREE.Vector3(0, 0.05, 0), 0.008, white, 'AntennaStem2'));
  a3.add(ellipsoid(0.025, 0.025, 0.025, unlit(EYEBOT_ACCENTS[0]), 'AntennaTip'));

  // arms: angled down 35 degrees, stubby
  const down = THREE.MathUtils.degToRad(35);
  for (const [side, s] of [['left', 1], ['right', -1]] as const) {
    const dir = new THREE.Vector3(s * Math.cos(down), -Math.sin(down), 0);
    const upper = bone(`${side}UpperArm`, chest, s * 0.15, -0.02);
    const lower = bone(`${side}LowerArm`, upper, ...(dir.clone().multiplyScalar(0.07).toArray() as [number, number, number]));
    const hand = bone(`${side}Hand`, lower, ...(dir.clone().multiplyScalar(0.05).toArray() as [number, number, number]));
    upper.add(limb(dir.clone().multiplyScalar(0.07), 0.034, white, `${side}UpperArmMesh`));
    upper.add(limb(dir.clone().multiplyScalar(0.035), 0.042, tee, `${side}Sleeve`));
    lower.add(limb(dir.clone().multiplyScalar(0.05), 0.032, white, `${side}LowerArmMesh`));
    hand.add(ellipsoid(0.045, 0.045, 0.045, pinkish, `${side}HandMesh`));
    const ul = bone(`${side}UpperLeg`, hips, s * 0.075, -0.02);
    const ll = bone(`${side}LowerLeg`, ul, 0, -0.05);
    const foot = bone(`${side}Foot`, ll, 0, -0.05);
    const shoe = ellipsoid(0.05, 0.035, 0.065, pinkish, `${side}FootMesh`);
    shoe.position.set(0, 0, 0.012);
    foot.add(shoe);
  }
  return root;
}

// ---- VRM 1.0 -----------------------------------------------------------------------------------
const HUMAN = ['hips', 'spine', 'chest', 'neck', 'head', 'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand',
  'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot'];
const PRESETS = ['happy', 'angry', 'sad', 'relaxed', 'surprised', 'aa', 'ih', 'ou', 'ee', 'oh', 'blink', 'lookUp', 'lookDown', 'lookLeft', 'lookRight'];
const CUSTOMS = ['laughing', 'sleepy', 'thinking', 'wink'];
/** A custom made of other morphs (wink is a blink: one eye has only one way to wink). */
const ALIAS: Record<string, string> = { wink: 'blink' };

interface Gltf { nodes: { name?: string; mesh?: number }[]; meshes: { extras?: { targetNames?: string[] } }[]; extensionsUsed?: string[]; extensions?: Record<string, unknown> }

function toVrm(glb: ArrayBuffer): ArrayBuffer {
  const dv = new DataView(glb);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonLen))) as Gltf;
  const rest = new Uint8Array(glb, 20 + jsonLen);
  const node = (name: string) => {
    const hits = json.nodes.flatMap((n, i) => (n.name === name ? [i] : []));
    if (hits.length !== 1) throw new Error(`node ${name}: ${hits.length} matches`);
    return hits[0]!;
  };
  const binds = (name: string) => json.nodes.flatMap((n, i) => {
    const tn = n.mesh === undefined ? undefined : json.meshes[n.mesh]!.extras?.targetNames;
    const index = tn ? tn.indexOf(name) : -1;
    return index >= 0 ? [{ node: i, index, weight: 1 }] : [];
  });
  const expr = (name: string) => {
    const mb = binds(ALIAS[name] ?? name);
    if (!mb.length) throw new Error(`no morph for ${name}`);
    return { morphTargetBinds: mb, isBinary: false, overrideBlink: 'none', overrideLookAt: 'none', overrideMouth: 'none' };
  };
  const range = { inputMaxValue: 30, outputScale: 1 };
  json.extensionsUsed = [...new Set([...(json.extensionsUsed ?? []), 'VRMC_vrm', 'VRMC_springBone'])];
  json.extensions = {
    ...(json.extensions ?? {}),
    VRMC_vrm: {
      specVersion: '1.0',
      meta: {
        name: 'Eye-bot', version: '1.0', authors: ['seeyourai'],
        licenseUrl: 'https://vrm.dev/licenses/1.0/', otherLicenseUrl: 'https://www.apache.org/licenses/LICENSE-2.0',
        avatarPermission: 'everyone', commercialUsage: 'corporation', creditNotation: 'unnecessary',
        allowRedistribution: true, modification: 'allowModificationRedistribution',
        allowExcessivelyViolentUsage: false, allowExcessivelySexualUsage: false, allowPoliticalOrReligiousUsage: false, allowAntisocialOrHateUsage: false,
      },
      humanoid: { humanBones: Object.fromEntries(HUMAN.map((b) => [b, { node: node(b) }])) },
      expressions: { preset: Object.fromEntries(PRESETS.map((n) => [n, expr(n)])), custom: Object.fromEntries(CUSTOMS.map((n) => [n, expr(n)])) },
      lookAt: { type: 'expression', offsetFromHeadBone: [0, 0.08, 0.2], rangeMapHorizontalInner: range, rangeMapHorizontalOuter: range, rangeMapVerticalDown: range, rangeMapVerticalUp: range },
    },
    VRMC_springBone: {
      specVersion: '1.0',
      springs: [{ name: 'Antenna', joints: ['Antenna1', 'Antenna2', 'Antenna3'].map((n) => ({ node: node(n), hitRadius: 0.02, stiffness: 0.8, gravityPower: 0.05, gravityDir: [0, -1, 0], dragForce: 0.3 })) }],
    },
  };
  const enc = new TextEncoder().encode(JSON.stringify(json));
  const padded = new Uint8Array(Math.ceil(enc.length / 4) * 4).fill(0x20);
  padded.set(enc);
  const total = 20 + padded.length + rest.length;
  const out = new Uint8Array(total), o = new DataView(out.buffer);
  o.setUint32(0, 0x46546c67, true); o.setUint32(4, 2, true); o.setUint32(8, total, true);
  o.setUint32(12, padded.length, true); o.setUint32(16, 0x4e4f534a, true);
  out.set(padded, 20); out.set(rest, 20 + padded.length);
  return out.buffer;
}

export async function makeEyebot(): Promise<ArrayBuffer> {
  const scene = new THREE.Scene();
  scene.add(buildEyebot());
  scene.updateMatrixWorld(true);
  const glb = (await new GLTFExporter().parseAsync(scene, { binary: true })) as ArrayBuffer;
  return toVrm(glb);
}
