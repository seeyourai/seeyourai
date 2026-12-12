// A VRM 1.0 buddy on a three.js canvas, drawn from BuddyUpdates.
//
//   const brain = createBuddyState()
//   const buddy = await createVrmBuddy(canvas, '/buddy.vrm')
//   brain.subscribe(u => buddy.update(u))
//   requestAnimationFrame(function f() { brain.tick(); requestAnimationFrame(f) })
//
// It draws what the state says and drives nothing of its own: the mouth is `open` (the state
// machine already follows the voice's clock and eases it), the feeling is `feeling` x `intensity`
// (the state machine fades and holds it), the person's voice is `heard`. What it adds is life:
// breathing, a sway, blinks, small eye movements, and a pose per phase. Everything is eased per
// frame, so nothing jumps.
//
// It fills its canvas (a ResizeObserver keeps it sized), framed head and shoulders (or the whole
// figure, `frame: 'full'`; `reframe()` changes it, and a page may move `camera` itself). It pauses
// while the page is hidden and draws at half rate while nothing is going on.
//
// three (>= 0.160) and @pixiv/three-vrm (>= 3) are optional peer dependencies: only this entry
// needs them, and the package's root entry never imports it.

import {
  AmbientLight, Box3, BufferAttribute, CanvasTexture, Color, Mesh, MeshBasicMaterial, DirectionalLight, HemisphereLight, MathUtils, Object3D, PerspectiveCamera, Scene, SRGBColorSpace, Vector3, WebGLRenderer,
  type BufferGeometry, type InterleavedBufferAttribute, type Material,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils, type VRM } from '@pixiv/three-vrm';
import { BUDDY_BONES, FEELING_FALLBACK, VISEMES, type FeelingName, type Phase, type VrmBone } from './standard.ts';
import { INITIAL_STATE, applyUpdate, parseUpdate, type BuddyState, type BuddyUpdate } from './schema.ts';
import { loopPlan } from './loop.ts';
import { turnHue, turnHueHex, type Rgb } from './color.ts';

export interface VrmBuddyOptions {
  /** The most the mouth ever opens (0..1 of the model's `aa`). Default 0.35: a small mouth that talks, not a big one. */
  mouthMax?: number;
  /** How much of a feeling shows at intensity 1 (default 0.6): a buddy's own face stays under it. */
  feelingScale?: number;
  /** Random numbers 0..1 (a test passes a seeded one). Default Math.random. */
  random?: () => number;
  /** The bot's name, printed on a model that has a `NameTag` mesh (like a shirt). Change it with `setName`. */
  name?: string;
  /**
   * Turn every coloured part of the model this many degrees round the colour wheel: material
   * colours, vertex colours and the name's own gradient. Greys (white, black) stay as they are,
   * and lightness is kept (color.ts), so one model can be drawn in a different colour for each
   * bot. Default 0: the model's own colours.
   */
  hueShift?: number;
  /**
   * Relax a T-pose (default true). A VRM 1.0 model is made standing in a T-pose, arms straight
   * out; this lowers arms that stand out near level to hang at the sides, the forearms bent a
   * little. Arms a model already holds lower (an A-pose, or a buddy built arms-down) are left as
   * they are. false = the model's own pose.
   */
  restPose?: boolean;
  /** How the camera frames the model: 'upper' (head and shoulders, the default) or 'full' (the whole figure). */
  frame?: BuddyFrame;
  /** Download progress of the model file, in bytes; `total` is 0 when the server does not say. */
  onProgress?: (loaded: number, total: number) => void;
}

/** A camera framing: head and shoulders, or the whole figure. */
export type BuddyFrame = 'upper' | 'full';

export interface VrmBuddy {
  /** Apply a partial update; fields left out keep their value. Parsed JSON is fine too: bad fields are dropped. */
  update(u: BuddyUpdate | unknown): void;
  readonly state: Readonly<BuddyState>;
  /** Set while a live call is on: a calm buddy then slows down but never stops drawing (loop.ts). */
  inCall: boolean;
  /** The expression weights it shows now, for a test or a debug view. */
  peek(): Record<string, number>;
  /** Tapped: a small hop of the whole figure. The face does not change: a tap is not a feeling. */
  poke(): void;
  /** Dragged sideways: turn the figure by `rad` (clamped to about 70 degrees); 0 eases back to the camera. */
  turn(rad: number): void;
  /** Print `text` on the model's `NameTag` mesh, if it has one; '' hides it. */
  setName(text: string): void;
  /**
   * Where the buddy's bones are on the canvas now, for labels or a debug view: CSS pixels from the
   * canvas's top left, and `depth` (0 near to 1 far). Bones the model lacks are left out; `parent`
   * is the nearest buddy bone above it that the model has.
   */
  joints(): BuddyJoint[];
  /**
   * A bone of the model's normalized humanoid rig, for a page that poses it (the docs demo lets you
   * drag a limb): set its rotation and the model follows on the next frame. The renderer animates
   * spine, chest, neck and head itself every frame; the other bones stay where a page puts them.
   * To turn one of those four, do it in `onPose`. null if the model lacks the bone.
   */
  bone(name: VrmBone): Object3D | null;
  /**
   * Called every frame after the renderer has posed spine, chest, neck and head and before it
   * draws, with the milliseconds since the last frame: a page that poses bones does it here, so a
   * turn it puts on top of the renderer's (`bone.quaternion.premultiply(turn)`) is not overwritten.
   * Return true while something is moving, to keep drawing at the full frame rate. null = none.
   */
  onPose: ((dt: number) => boolean | void) | null;
  /**
   * The camera it draws with, for a page that works out where a pointer is in the scene, or moves
   * the camera itself (orbit controls). The renderer moves it only in `reframe()`; the eyes look
   * at wherever it is.
   */
  readonly camera: PerspectiveCamera;
  /** The point the framing looks at (an orbit control's target). */
  readonly target: Vector3;
  /** Point the camera at a framing again: 'upper' or 'full'. */
  reframe(frame: BuddyFrame): void;
  dispose(): void;
}

export interface BuddyJoint {
  bone: VrmBone;
  parent: VrmBone | null;
  x: number;
  y: number;
  depth: number;
}

/** Each buddy bone's parent in the VRM humanoid (hips is the root). */
const PARENT: Partial<Record<VrmBone, VrmBone>> = {
  spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck',
  leftShoulder: 'chest', leftUpperArm: 'leftShoulder', leftLowerArm: 'leftUpperArm', leftHand: 'leftLowerArm',
  rightShoulder: 'chest', rightUpperArm: 'rightShoulder', rightLowerArm: 'rightUpperArm', rightHand: 'rightLowerArm',
  leftUpperLeg: 'hips', leftLowerLeg: 'leftUpperLeg', leftFoot: 'leftLowerLeg',
  rightUpperLeg: 'hips', rightLowerLeg: 'rightUpperLeg', rightFoot: 'rightLowerLeg',
};

const BASE_NAMES = ['happy', 'relaxed', 'surprised', 'sad'] as const;
const MOUTH_SHAPES = VISEMES.filter((v) => v.name !== 'rest').map((v) => v.vrm);

/** Ease `from` toward `to` with a time constant `ms`. */
const ease = (from: number, to: number, dt: number, ms: number) => from + (to - from) * (1 - Math.exp(-dt / ms));

interface Pose {
  tiltZ: number; pitchX: number; lean: number;
  /** Where the eyes go: 0,0 = at the camera. */
  gazeX: number; gazeY: number;
  /** Faint expressions the phase wears on its own; `thinking` falls back to `relaxed` if the model has none. */
  expr: Partial<Record<(typeof BASE_NAMES)[number] | 'thinking', number>>;
}

const POSES: Record<Phase, Pose> = {
  idle:          { tiltZ: 0,     pitchX: 0,     lean: 0,     gazeX: 0,    gazeY: 0,    expr: { relaxed: 0.12 } },
  opening:       { tiltZ: 0.05,  pitchX: 0,     lean: 0.02,  gazeX: 0,    gazeY: 0,    expr: { surprised: 0.12 } },
  listening:     { tiltZ: 0.14,  pitchX: 0.04,  lean: 0.05,  gazeX: 0,    gazeY: 0,    expr: { happy: 0.12 } },
  hearing:       { tiltZ: 0.1,   pitchX: 0.02,  lean: 0.08,  gazeX: 0,    gazeY: 0,    expr: { happy: 0.3, surprised: 0.12 } },
  understanding: { tiltZ: -0.06, pitchX: -0.1,  lean: 0,     gazeX: -0.5, gazeY: 0.55, expr: { thinking: 0.4 } },
  thinking:      { tiltZ: -0.12, pitchX: -0.12, lean: -0.02, gazeX: 0.6,  gazeY: 0.6,  expr: { thinking: 0.75 } },
  speaking:      { tiltZ: 0.02,  pitchX: 0,     lean: 0.03,  gazeX: 0,    gazeY: 0,    expr: { happy: 0.1 } },
  error:         { tiltZ: -0.08, pitchX: 0.14,  lean: -0.03, gazeX: 0.1,  gazeY: -0.4, expr: { sad: 0.5 } },
};

/** Arms within this of level count as a T-pose; relaxed, they hang this far below it, the forearms a little more. */
const T_POSE = MathUtils.degToRad(25), ARM_DOWN = MathUtils.degToRad(70), FOREARM = MathUtils.degToRad(12);

/**
 * Lower T-pose arms to hang at the sides. The normalized rig's bones all start unrotated, lined up
 * with the model (facing +Z, its left along +X), so a child's position is its direction from the
 * parent, and a turn about Z swings an arm down in the body's plane.
 */
function relaxArms(bone: (n: 'leftUpperArm' | 'leftLowerArm' | 'rightUpperArm' | 'rightLowerArm') => Object3D | null) {
  for (const side of ['left', 'right'] as const) {
    const upper = bone(`${side}UpperArm`), lower = bone(`${side}LowerArm`);
    if (!upper || !lower) continue;
    const out = Math.abs(lower.position.x), below = Math.atan2(-lower.position.y, out);
    if (!(out > 0) || below > T_POSE) continue; // already down (or no length to tell)
    const s = Math.sign(lower.position.x); // +1: the arm points along +X
    upper.rotateZ(-s * (ARM_DOWN - below));
    lower.rotateZ(-s * FOREARM);
  }
}

/** The name tag's gradient, before any hueShift. */
const NAME_FROM = '#f97316', NAME_TO = '#ec4899';

/** Turn the hue of every coloured material and vertex colour under `root` by `deg` (each one once). */
function recolor(root: Object3D, deg: number) {
  const mats = new Set<Material>(), geos = new Set<BufferGeometry>();
  root.traverse((n) => {
    const m = n as Mesh;
    if (!m.isMesh) return;
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) mats.add(mat);
    geos.add(m.geometry);
  });
  const c = new Color();
  for (const mat of mats) {
    const col = (mat as Material & { color?: Color }).color;
    if (!col?.isColor) continue;
    const [r, g, b] = turnHue([col.r, col.g, col.b], deg);
    col.setRGB(r, g, b);
  }
  for (const geo of geos) {
    const a = geo.getAttribute('color') as BufferAttribute | InterleavedBufferAttribute | undefined;
    if (!a) continue;
    for (let i = 0; i < a.count; i++) {
      c.fromBufferAttribute(a as BufferAttribute, i);
      const t: Rgb = turnHue([c.r, c.g, c.b], deg);
      a.setXYZ(i, t[0], t[1], t[2]);
    }
    a.needsUpdate = true;
  }
}

/** Load a .vrm into a new buddy that fills `canvas`. */
export async function createVrmBuddy(canvas: HTMLCanvasElement, url: string, o: VrmBuddyOptions = {}): Promise<VrmBuddy> {
  const mouthMax = o.mouthMax ?? 0.35;
  const feelingScale = o.feelingScale ?? 0.6;
  const rand = o.random ?? Math.random;

  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));

  const scene = new Scene();
  scene.add(new HemisphereLight(0xffffff, 0x8899aa, 1.6));
  scene.add(new AmbientLight(0xffffff, 0.35));
  const key = new DirectionalLight(0xffffff, 1.6);
  key.position.set(1, 2, 3);
  scene.add(key);

  const loader = new GLTFLoader();
  loader.register((p) => new VRMLoaderPlugin(p));
  let gltf;
  try {
    gltf = await loader.loadAsync(url, o.onProgress && ((e: ProgressEvent) => o.onProgress!(e.loaded, e.lengthComputable ? e.total : 0)));
  } catch (err) {
    renderer.dispose();
    throw err;
  }
  const vrm = gltf.userData.vrm as VRM | undefined;
  if (!vrm) { renderer.dispose(); throw new Error(`${url} is not a VRM file`); }
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  VRMUtils.combineSkeletons(gltf.scene);
  VRMUtils.rotateVRM0(vrm);
  vrm.scene.traverse((n) => { n.frustumCulled = false; });
  const hueShift = o.hueShift ?? 0;
  if (hueShift % 360 !== 0) recolor(vrm.scene, hueShift);
  scene.add(vrm.scene);

  let tag: Mesh | undefined;
  vrm.scene.traverse((n) => { if (!tag && n.name === 'NameTag' && (n as Mesh).isMesh) tag = n as Mesh; });
  const tagMat = new MeshBasicMaterial({ transparent: true, depthWrite: false });
  /** Text on a transparent canvas, as big as fits, in the brand's orange-to-pink (turned by hueShift). */
  const paintName = (text: string) => {
    if (!tag) return;
    const t = text.trim();
    tag.visible = !!t;
    if (!t) return;
    const c = document.createElement('canvas');
    c.width = 512; c.height = 200;
    const g = c.getContext('2d');
    if (!g) return;
    let px = 120;
    const font = (n: number) => `800 ${n}px ui-rounded, "Arial Rounded MT Bold", "Nunito", system-ui, sans-serif`;
    g.font = font(px);
    while (px > 24 && g.measureText(t).width > 470) { px -= 4; g.font = font(px); }
    const grad = g.createLinearGradient(0, 0, c.width, 0);
    grad.addColorStop(0, turnHueHex(NAME_FROM, hueShift)); grad.addColorStop(1, turnHueHex(NAME_TO, hueShift));
    g.fillStyle = grad; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(t, c.width / 2, c.height / 2 + px * 0.04);
    tagMat.map?.dispose();
    tagMat.map = new CanvasTexture(c);
    tagMat.map.colorSpace = SRGBColorSpace;
    tagMat.map.anisotropy = 4;
    tagMat.needsUpdate = true;
    tag.material = tagMat;
  };
  paintName(o.name ?? '');

  const em = vrm.expressionManager;
  const has = (n: string) => !!em?.getExpression(n);
  /** Expressions that close or replace the mouth: kept low while it talks. */
  const mouthy = new Set<string>();
  for (const e of em?.expressions ?? []) if (e.overrideMouth !== 'none') mouthy.add(e.expressionName);
  /** A feeling as the model's own expressions: its custom one if it has it, else the VRM preset fallback. */
  const feelingWeights = (f: FeelingName, k: number): Record<string, number> => {
    if (f === 'neutral' || k <= 0) return {};
    if (has(f)) return { [f]: k };
    const fb = FEELING_FALLBACK[f];
    const out: Record<string, number> = {};
    if (fb.preset !== 'neutral' && has(fb.preset)) out[fb.preset] = fb.intensity * k;
    if (fb.plus && has(fb.plus)) out[fb.plus] = (out[fb.plus] ?? 0) + 0.6 * k;
    return out;
  };

  const bone = (n: Parameters<VRM['humanoid']['getNormalizedBoneNode']>[0]) => vrm.humanoid.getNormalizedBoneNode(n);
  const head = bone('head'), neck = bone('neck'), spine = bone('spine'), chest = bone('chest');
  if (o.restPose ?? true) relaxArms(bone);
  vrm.update(0);
  vrm.scene.updateMatrixWorld(true);

  const camera = new PerspectiveCamera(28, 1, 0.05, 50);
  const box = new Box3().setFromObject(vrm.scene);
  const headPos = new Vector3();
  (vrm.humanoid.getRawBoneNode('head') ?? vrm.scene).getWorldPosition(headPos);
  const top = box.max.y;
  const above = Math.max(0.05, top - headPos.y);
  const target = new Vector3();
  /** Aim the camera: head and shoulders with room above the ears, or the whole figure with a margin. */
  const reframe = (f: BuddyFrame) => {
    const tan = Math.tan(MathUtils.degToRad(camera.fov / 2));
    if (f === 'full') {
      const span = top - box.min.y, wide = box.max.x - box.min.x;
      const dist = Math.max(span * 1.1, (wide * 1.1) / Math.max(0.3, camera.aspect)) / (2 * tan);
      target.set((box.min.x + box.max.x) / 2, (top + box.min.y) / 2, headPos.z);
      camera.position.set(target.x, target.y + span * 0.03, target.z + dist);
    } else {
      const lowY = headPos.y - above * 0.95;
      const span = top - lowY;
      const dist = (span * 1.6) / (2 * tan);
      target.set(headPos.x, (top + lowY) / 2 - span * 0.02, headPos.z);
      camera.position.set(target.x, target.y + span * 0.04, target.z + dist);
    }
    camera.lookAt(target);
  };

  const gaze = new Object3D();
  scene.add(gaze);
  if (vrm.lookAt) vrm.lookAt.target = gaze;

  // ---- state
  let state: BuddyState = { ...INITIAL_STATE };
  let phaseSince = performance.now();
  let heard = 0, mouth = 0;
  const weights: Record<string, number> = {};
  let blinkAt = performance.now() + 1500, blinkT = -1, doubleBlink = false;
  const pose = { tiltZ: 0, pitchX: 0, lean: 0, gazeX: 0, gazeY: 0, turnY: 0 };
  let wanderX = 0, wanderY = 0, wanderAt = 0;
  let blinkNow = 0;
  // Touch, on the whole figure: a hop when tapped, a turn while dragged. Both belong to the page, not the bot's state.
  const baseY = vrm.scene.position.y, baseRotY = vrm.scene.rotation.y, HOP_MS = 520;
  let hopAt = -1, spin = 0, spinTo = 0;
  // A page's own posing (onPose), and whether it said something is still moving.
  let onPose: VrmBuddy['onPose'] = null, posing = false;

  const resize = () => {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();
  reframe(o.frame ?? 'upper');
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);

  const frame = (t: number, dt: number) => {
    const phase = state.phase;
    const p = POSES[phase];
    const k = 220;
    pose.tiltZ = ease(pose.tiltZ, p.tiltZ, dt, k);
    pose.pitchX = ease(pose.pitchX, p.pitchX, dt, k);
    pose.lean = ease(pose.lean, p.lean, dt, k);
    // Gaze: at the person with tiny saccades, away while thinking, or where the state says.
    const thinking = phase === 'thinking' || phase === 'understanding';
    if (t > wanderAt) {
      wanderAt = t + 600 + rand() * 1800;
      const far = thinking ? 0.18 : 0.05;
      wanderX = (rand() * 2 - 1) * far;
      wanderY = (rand() * 2 - 1) * far * 0.6;
    }
    const g = state.gaze;
    const gx = g === null || g === 'user' ? p.gazeX : g === 'away' ? 0.6 : g.x;
    const gy = g === null || g === 'user' ? p.gazeY : g === 'away' ? 0.4 : g.y;
    pose.gazeX = ease(pose.gazeX, gx + wanderX, dt, thinking ? 380 : 140);
    pose.gazeY = ease(pose.gazeY, gy + wanderY, dt, thinking ? 380 : 140);
    pose.turnY = ease(pose.turnY, pose.gazeX * 0.3, dt, 400);
    gaze.position.set(camera.position.x + pose.gazeX * 1.2, camera.position.y + pose.gazeY * 1.2, camera.position.z);

    // Breathing, a slow sway, and a small nod along with the person's voice or its own.
    const breathe = Math.sin(t / 1100) * 0.025;
    const sway = Math.sin(t / 2300) * 0.03;
    heard = ease(heard, state.heard, dt, 60);
    // The state machine already eased the mouth; this only smooths between its ticks.
    mouth = ease(mouth, state.open, dt, 12);
    const nod = (phase === 'hearing' ? heard * 0.06 : 0) + (phase === 'speaking' ? mouth * 0.03 : 0);
    if (spine) { spine.rotation.x = breathe * 0.5 + pose.lean; spine.rotation.z = sway * 0.3; }
    if (chest) chest.rotation.x = breathe * 0.6;
    // Every axis set, each frame: a turn a page added on top in onPose does not carry over.
    if (neck) neck.rotation.set(0, pose.turnY * 0.5, pose.tiltZ * 0.4);
    if (head) {
      head.rotation.z = pose.tiltZ * 0.6 + sway * 0.4;
      head.rotation.x = pose.pitchX + nod - pose.gazeY * 0.12;
      head.rotation.y = pose.turnY * 0.5 + Math.sin(t / 1700) * 0.02;
    }

    // Blink: every few seconds, sometimes twice; or as the state says.
    let blink = 0;
    if (state.blink === 'auto') {
      if (blinkT < 0 && t > blinkAt) { blinkT = 0; doubleBlink = rand() < 0.18; }
      if (blinkT >= 0) {
        blinkT += dt;
        const d = 150;
        blink = blinkT < d ? Math.sin((blinkT / d) * Math.PI) : 0;
        if (blinkT >= d) {
          blinkT = -1;
          blinkAt = doubleBlink ? t + 120 : t + 2000 + rand() * 4000;
          doubleBlink = false;
        }
      }
    } else blink = state.blink;
    blinkNow = blink;

    if (em) {
      const target: Record<string, number> = {};
      for (const [n, w] of Object.entries(p.expr)) {
        const name = n === 'thinking' && !has('thinking') ? 'relaxed' : n;
        target[name] = Math.max(target[name] ?? 0, w);
      }
      if (phase === 'listening' || phase === 'hearing') target.happy = (target.happy ?? 0) + heard * 0.15;
      const speaking = phase === 'speaking' || mouth > 0.02;
      if (state.feeling) {
        for (const [n, w] of Object.entries(feelingWeights(state.feeling, (state.intensity ?? 1) * feelingScale))) {
          target[n] = Math.max(target[n] ?? 0, speaking && mouthy.has(n) ? w * 0.35 : w);
        }
      }
      // The mouth: one shape ('aa') along the loudness, or the viseme the state names.
      const vis: Record<string, number> = {};
      if (state.weight > 0.02 && state.viseme !== 'rest') vis[state.viseme] = state.weight * mouthMax;
      else vis.aa = mouth * mouthMax;
      for (const [n, w] of Object.entries(target)) if (has(n)) weights[n] = ease(weights[n] ?? 0, w, dt, 180);
      for (const n of Object.keys(weights)) if (!(n in target)) weights[n] = ease(weights[n]!, 0, dt, 180);
      for (const n of Object.keys(weights)) em.setValue(n, Math.min(1, weights[n]!));
      for (const v of MOUTH_SHAPES) if (has(v)) em.setValue(v, vis[v] ?? 0);
      if (has('blink')) em.setValue('blink', blink);
    }
    spin = ease(spin, spinTo, dt, spinTo === 0 ? 260 : 60);
    vrm.scene.rotation.y = baseRotY + spin;
    const hopT = hopAt < 0 ? -1 : t - hopAt;
    if (hopT >= HOP_MS) hopAt = -1;
    vrm.scene.position.y = baseY + (hopT >= 0 ? Math.sin((hopT / HOP_MS) * Math.PI) * above * 0.35 : 0);
    posing = onPose?.(dt) === true;
    vrm.update(dt / 1000);
    renderer.render(scene, camera);
  };

  // ---- the loop (loop.ts decides): stopped while the page is hidden, the buddy is scrolled out of view or
  // paused; a slow loop while calm; stopped after IDLE_PAUSE_MS of calm. Anything that happens starts it again.
  let inCall = false, raf = 0, last = 0, disposed = false, offscreen = false, lastActive = performance.now();
  const plan = (t: number) => {
    const calm = state.phase === 'idle' && state.feeling === null && t - phaseSince > 1500 && hopAt < 0 && spinTo === 0 && Math.abs(spin) < 0.002 && !posing;
    if (!calm) lastActive = t;
    return loopPlan({ disposed, hidden: document.hidden, offscreen, paused: state.paused, calm, idleMs: t - lastActive, blinking: blinkT >= 0 || blinkNow > 0.02, inCall });
  };
  // A calm buddy is not woken every animation frame: it sleeps on a timer between frames (a frame lasts ~16.7 ms), so
  // "one in N" is about 60/N a second whatever the screen's refresh rate, and the page is not woken 60 times a second to skip.
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stopLoop = () => { cancelAnimationFrame(raf); raf = 0; if (timer !== null) clearTimeout(timer); timer = null; };
  const tick = (t: number) => {
    raf = 0;
    const p = plan(t);
    if (!p.run) return;
    const dt = Math.min(100, last ? t - last : 16);
    last = t;
    frame(t, dt);
    // Slow: the next frame is drawn straight from the timer (no animation-frame wait on top of it), about 60 / every a second.
    if (p.every > 1) timer = setTimeout(() => { timer = null; tick(performance.now()); }, Math.max(0, p.every * 16.7 - (performance.now() - t)));
    else raf = requestAnimationFrame(tick);
  };
  const start = () => {
    lastActive = performance.now();
    if (timer !== null) { clearTimeout(timer); timer = null; } // asleep between slow frames: wake now
    if (!raf && !disposed && !document.hidden && !offscreen && !state.paused) { last = 0; raf = requestAnimationFrame(tick); }
  };
  const onVis = () => { if (document.hidden) stopLoop(); else start(); };
  document.addEventListener('visibilitychange', onVis);
  const io = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(es => {
    const e = es[es.length - 1];
    if (!e) return;
    offscreen = !e.isIntersecting;
    if (offscreen) stopLoop(); else start();
  });
  io?.observe(canvas);
  start();

  return {
    get state() { return state; },
    camera,
    target,
    get inCall() { return inCall; },
    set inCall(v) { inCall = v; start(); },
    reframe(f) { reframe(f); start(); },
    bone: (name) => vrm.humanoid.getNormalizedBoneNode(name),
    get onPose() { return onPose; },
    set onPose(f) { onPose = f; posing = false; start(); },
    update(u) {
      const update = parseUpdate(u).update;
      const was = state.phase;
      state = applyUpdate(state, update);
      if (state.phase !== was) {
        phaseSince = performance.now();
        if (state.phase === 'listening' || state.phase === 'hearing') blinkAt = Math.min(blinkAt, performance.now() + 400);
      }
      vrm.scene.visible = state.visible;
      start();
    },
    poke() { hopAt = performance.now(); start(); },
    turn(rad) { spinTo = Math.max(-1.2, Math.min(1.2, rad)); start(); },
    setName(text) { paintName(text); start(); },
    joints() {
      const w = canvas.clientWidth, h = canvas.clientHeight, p = new Vector3();
      const node = (b: VrmBone) => vrm.humanoid.getRawBoneNode(b);
      const up = (b: VrmBone): VrmBone | null => { let q = PARENT[b]; while (q && !node(q)) q = PARENT[q]; return q ?? null; };
      const out: BuddyJoint[] = [];
      for (const { vrm: b } of BUDDY_BONES) {
        const n = node(b);
        if (!n) continue;
        n.getWorldPosition(p).project(camera);
        out.push({ bone: b, parent: up(b), x: ((p.x + 1) / 2) * w, y: ((1 - p.y) / 2) * h, depth: (p.z + 1) / 2 });
      }
      return out;
    },
    peek() {
      const out: Record<string, number> = { mouth };
      for (const e of em?.expressions ?? []) { const v = em!.getValue(e.expressionName) ?? 0; if (v > 0.001) out[e.expressionName] = Math.round(v * 1000) / 1000; }
      return out;
    },
    dispose() {
      disposed = true;
      stopLoop();
      document.removeEventListener('visibilitychange', onVis);
      io?.disconnect();
      ro.disconnect();
      tagMat.map?.dispose();
      tagMat.dispose();
      VRMUtils.deepDispose(vrm.scene);
      renderer.dispose();
    },
  };
}
