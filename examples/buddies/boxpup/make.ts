// BOX PUP: the quadruped profile's test creature (docs/quadruped.md). Boxes on the 19 humanoid bones plus a three-joint
// spring tail, written straight to VRM 1.0 bytes: no three.js, no exporter, no model file, so it runs in a page, a test
// or a server, and every part of it is made here (Apache-2.0). `makeBoxPup()` returns the finished .vrm: it passes
// checkQuadruped, loads in any VRM viewer, and walks with quadrupedWalk. Deliberately plain: a sample of the format.
import type { QuadrupedBone } from '../../../packages/buddy-sdk/src/quadruped.ts';

type V3 = [number, number, number];
interface Part { at: V3; size: V3; color: number }
interface Joint { name: string; pos: V3; parent: string | null; humanoid?: QuadrupedBone; parts?: Part[] }

// colours (linear RGB): body, darker legs, nose/eyes, ears
const BODY = 0, LEG = 1, DARK = 2, EAR = 3;
const COLORS: [number, number, number][] = [[0.80, 0.45, 0.18], [0.55, 0.28, 0.10], [0.05, 0.04, 0.04], [0.45, 0.22, 0.08]];

/** Joint positions are WORLD positions at rest (metres; +Y up, +Z forward, +X the creature's left; y = 0 is the ground).
 *  Parts are boxes hung on a joint, placed in world space at rest. */
function skeleton(): Joint[] {
  const J: Joint[] = [];
  const j = (name: string, pos: V3, parent: string | null, humanoid?: QuadrupedBone, parts?: Part[]) => J.push({ name, pos, parent, humanoid, parts });
  const box = (at: V3, size: V3, color: number): Part => ({ at, size, color });
  j('hips', [0, 0.30, -0.14], null, 'hips', [box([0, 0.31, -0.10], [0.18, 0.15, 0.14], BODY)]);
  j('spine', [0, 0.31, 0], 'hips', 'spine', [box([0, 0.31, 0.02], [0.17, 0.14, 0.14], BODY)]);
  j('chest', [0, 0.32, 0.12], 'spine', 'chest', [box([0, 0.32, 0.13], [0.19, 0.16, 0.12], BODY)]);
  j('neck', [0, 0.38, 0.18], 'chest', 'neck', [box([0, 0.39, 0.19], [0.09, 0.10, 0.08], BODY)]);
  j('head', [0, 0.46, 0.22], 'neck', 'head', [
    box([0, 0.48, 0.25], [0.15, 0.13, 0.14], BODY), box([0, 0.45, 0.34], [0.08, 0.07, 0.07], BODY),
    box([0, 0.47, 0.38], [0.035, 0.03, 0.02], DARK),
    box([0.04, 0.51, 0.32], [0.025, 0.025, 0.01], DARK), box([-0.04, 0.51, 0.32], [0.025, 0.025, 0.01], DARK),
    box([0.085, 0.50, 0.24], [0.02, 0.09, 0.06], EAR), box([-0.085, 0.50, 0.24], [0.02, 0.09, 0.06], EAR),
  ]);
  for (const [s, x] of [['left', 1], ['right', -1]] as const) {
    j(`${s}Shoulder`, [0.04 * x, 0.32, 0.13], 'chest', `${s}Shoulder`);
    j(`${s}UpperArm`, [0.07 * x, 0.27, 0.13], `${s}Shoulder`, `${s}UpperArm`, [box([0.07 * x, 0.21, 0.13], [0.05, 0.12, 0.05], LEG)]);
    j(`${s}LowerArm`, [0.07 * x, 0.15, 0.13], `${s}UpperArm`, `${s}LowerArm`, [box([0.07 * x, 0.10, 0.13], [0.045, 0.10, 0.045], LEG)]);
    j(`${s}Hand`, [0.07 * x, 0.04, 0.13], `${s}LowerArm`, `${s}Hand`, [box([0.07 * x, 0.02, 0.145], [0.055, 0.04, 0.07], DARK)]);
    j(`${s}UpperLeg`, [0.07 * x, 0.27, -0.14], 'hips', `${s}UpperLeg`, [box([0.07 * x, 0.21, -0.14], [0.06, 0.12, 0.06], LEG)]);
    j(`${s}LowerLeg`, [0.07 * x, 0.15, -0.14], `${s}UpperLeg`, `${s}LowerLeg`, [box([0.07 * x, 0.10, -0.14], [0.045, 0.10, 0.045], LEG)]);
    j(`${s}Foot`, [0.07 * x, 0.04, -0.14], `${s}LowerLeg`, `${s}Foot`, [box([0.07 * x, 0.02, -0.125], [0.055, 0.04, 0.07], DARK)]);
  }
  j('Tail1', [0, 0.34, -0.18], 'hips', undefined, [box([0, 0.36, -0.21], [0.035, 0.035, 0.06], BODY)]);
  j('Tail2', [0, 0.38, -0.24], 'Tail1', undefined, [box([0, 0.40, -0.26], [0.03, 0.03, 0.05], BODY)]);
  j('Tail3', [0, 0.42, -0.28], 'Tail2', undefined, [box([0, 0.43, -0.29], [0.025, 0.025, 0.03], BODY)]);
  return J;
}

/** A unit cube: 24 vertices (flat normals), 36 indices. */
function cube(): { pos: Float32Array; nrm: Float32Array; idx: Uint16Array } {
  const pos: number[] = [], nrm: number[] = [], idx: number[] = [];
  const faces: [V3, V3, V3][] = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]], [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [0, 0, -1], [1, 0, 0]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]]];
  const at = (a: V3, i: number) => a[i] ?? 0;
  for (const [n, u, v] of faces) {
    const b = pos.length / 3;
    for (const [a, c] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) { for (let i = 0; i < 3; i++) pos.push((at(n, i) + a * at(u, i) + c * at(v, i)) / 2); nrm.push(...n); }
    // wind counter-clockwise seen from outside: u x v must equal n, else swap
    const cr = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], ok = (cr[0] ?? 0) * n[0] + (cr[1] ?? 0) * n[1] + (cr[2] ?? 0) * n[2] > 0;
    idx.push(...(ok ? [b, b + 1, b + 2, b, b + 2, b + 3] : [b, b + 2, b + 1, b, b + 3, b + 2]));
  }
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), idx: new Uint16Array(idx) };
}

/** Box Pup as .vrm bytes. `name` goes in the VRM meta. */
export function buildBoxPupVrm(name = 'Box Pup'): Uint8Array {
  const J = skeleton(), index = new Map(J.map((j, i) => [j.name, i]));
  const nodes: Record<string, unknown>[] = J.map((j) => {
    const p = (j.parent ? J[index.get(j.parent) ?? -1]?.pos : null) ?? [0, 0, 0];
    return { name: j.name, translation: [j.pos[0] - p[0], j.pos[1] - p[1], j.pos[2] - p[2]], children: [] as number[] };
  });
  J.forEach((j, i) => { if (j.parent) (nodes[index.get(j.parent) ?? -1]?.children as number[] | undefined)?.push(i); });
  // parts: a mesh node under its joint, positioned relative to the joint, scaled to the box
  J.forEach((j, i) => (j.parts ?? []).forEach((pt, k) => {
    const n = nodes.length;
    nodes.push({ name: `${j.name}Box${k}`, mesh: pt.color, translation: [pt.at[0] - j.pos[0], pt.at[1] - j.pos[1], pt.at[2] - j.pos[2]], scale: pt.size });
    (nodes[i]?.children as number[] | undefined)?.push(n);
  }));
  const root = nodes.length; nodes.push({ name: 'Creature', children: [0] });
  for (const n of nodes) if (Array.isArray(n.children) && !n.children.length) delete n.children;

  const c = cube(), align = (n: number) => (n + 3) & ~3;
  const oPos = 0, oNrm = c.pos.byteLength, oIdx = oNrm + c.nrm.byteLength, binLen = align(oIdx + c.idx.byteLength);
  const bin = new Uint8Array(binLen);
  bin.set(new Uint8Array(c.pos.buffer), oPos); bin.set(new Uint8Array(c.nrm.buffer), oNrm); bin.set(new Uint8Array(c.idx.buffer), oIdx);

  const humanBones: Record<string, { node: number }> = {};
  J.forEach((j, i) => { if (j.humanoid) humanBones[j.humanoid] = { node: i }; });
  const tail = ['Tail1', 'Tail2', 'Tail3'].map((t) => index.get(t) ?? 0);
  const json = {
    asset: { version: '2.0', generator: 'quadruped testCreature.ts' },
    extensionsUsed: ['VRMC_vrm', 'VRMC_springBone'],
    scene: 0, scenes: [{ nodes: [root] }], nodes,
    meshes: COLORS.map((_, m) => ({ name: `part${m}`, primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: m }] })),
    materials: COLORS.map((rgb, m) => ({ name: `mat${m}`, pbrMetallicRoughness: { baseColorFactor: [...rgb, 1], metallicFactor: 0, roughnessFactor: 0.85 } })),
    accessors: [
      { bufferView: 0, componentType: 5126, count: 24, type: 'VEC3', min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
      { bufferView: 1, componentType: 5126, count: 24, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: 36, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: oPos, byteLength: c.pos.byteLength, target: 34962 },
      { buffer: 0, byteOffset: oNrm, byteLength: c.nrm.byteLength, target: 34962 },
      { buffer: 0, byteOffset: oIdx, byteLength: c.idx.byteLength, target: 34963 },
    ],
    buffers: [{ byteLength: binLen }],
    extensions: {
      VRMC_vrm: {
        specVersion: '1.0',
        meta: { name, version: '1', authors: ['Example Author'], licenseUrl: 'https://vrm.dev/licenses/1.0/', avatarPermission: 'everyone', commercialUsage: 'corporation', creditNotation: 'unnecessary', allowRedistribution: true, modification: 'allowModificationRedistribution' },
        humanoid: { humanBones },
        lookAt: { type: 'bone', offsetFromHeadBone: [0, 0.05, 0.10] },
        extras: { buddyProfile: 'quadruped' },   // the profile's hint (quadruped.ts QUADRUPED_MARKER)
      },
      VRMC_springBone: {
        specVersion: '1.0',
        springs: [{ name: 'Tail', joints: tail.map((node) => ({ node, hitRadius: 0.02, stiffness: 0.6, gravityPower: 0.1, gravityDir: [0, -1, 0], dragForce: 0.4 })) }],
      },
    },
  };
  let js = new TextEncoder().encode(JSON.stringify(json));
  const jl = align(js.length), jsp = new Uint8Array(jl).fill(0x20); jsp.set(js); js = jsp;
  const out = new Uint8Array(12 + 8 + jl + 8 + binLen), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, jl, true); dv.setUint32(16, 0x4e4f534a, true); out.set(js, 20);
  dv.setUint32(20 + jl, binLen, true); dv.setUint32(24 + jl, 0x004e4942, true); out.set(bin, 28 + jl);
  return out;
}

/** The finished .vrm, for a page or a renderer that loads a URL (`URL.createObjectURL(new Blob([bytes]))`). */
export async function makeBoxPup(): Promise<ArrayBuffer> {
  const b = buildBoxPupVrm();
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}
