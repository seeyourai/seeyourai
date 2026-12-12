// The live buddy on docs.seeyour.ai/buddy-sdk.html: the real SDK driving a real VRM model, with a
// control for each part of the standard and the line of code that does it.
//
// Built into docs/assets/buddy/demo.js by `bun packages/buddy-sdk/demo/build.ts` (the docs site
// has no build step of its own, so the bundle is committed). The page only has <div id="buddy-demo">.

import {
  EMOTE_NAMES, FEELINGS, PHASE_NAMES, POSTURE_NAMES, VISEME_NAMES, createBuddyState,
  markedQuadruped, quadrupedWalk, readGlbJson,
  type BuddyUpdate, type FeelingName, type Phase, type SpeechEnvelope, type Viseme,
} from '../../src/index.ts';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createVrmBuddy, type BuddyFrame, type BuddyJoint, type VrmBuddy } from '../../src/three.ts';
import { DEFAULT_MODEL, SAMPLE_MODELS, loadSampleModel } from './model.ts';
import { wordAt, wordMouth } from './words.ts';
import { createJointDrag, type JointDrag } from './drag.ts';

// ---- a little DOM ----------------------------------------------------------------------------
type Children = (Node | string | null | false)[];
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Children): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, String(v));
  }
  for (const c of children) if (c) el.append(c);
  return el;
}
const SVG = 'http://www.w3.org/2000/svg';
const q = (s: string) => `'${s}'`;
const num = (n: number) => String(Math.round(n * 100) / 100);

const root = document.getElementById('buddy-demo');
if (root) main(root);

function main(root: HTMLElement) {
  root.textContent = '';
  const brain = createBuddyState();
  let buddy: VrmBuddy | null = null;
  // (Casts, so the frame loop below is not narrowed to null.)
  let drag = null as JointDrag | null;
  /** The page's camera control: drag to orbit, wheel or pinch to zoom, right-drag or two fingers to pan. */
  let orbit = null as OrbitControls | null;
  /** The framing Reset view goes back to; the page shows the whole figure first. */
  let framing: BuddyFrame = 'full';
  let loadSeq = 0;

  // ---- the stage -------------------------------------------------------------------------------
  const stage = h('div', { class: 'bd-stage' });
  let canvas = h('canvas', { class: 'bd-canvas', 'aria-label': 'The buddy. Tap to poke it, drag to look around it. Pull a hand, foot, elbow, knee or the head to move it.' });
  const lines = document.createElementNS(SVG, 'svg');
  lines.setAttribute('class', 'bd-lines');
  lines.setAttribute('aria-hidden', 'true');
  const labels = h('div', { class: 'bd-labels', 'aria-hidden': 'true' });
  const statusText = h('span', {}, 'Building the model…');
  const progressBar = h('progress', { class: 'bd-progress', max: '1' }) as HTMLProgressElement;
  const status = h('p', { class: 'bd-status', role: 'status' }, statusText, progressBar);
  /** The status line: a message, and a bar that is full-width at `part` (0..1), moving with no part, or hidden. */
  function showStatus(text: string, part: number | null | false = false) {
    status.hidden = false;
    statusText.textContent = text;
    progressBar.hidden = part === false;
    if (part === null) progressBar.removeAttribute('value'); else if (part !== false) progressBar.value = part;
  }
  stage.append(canvas, lines, labels, status);

  // ---- the bar: model, bone names, talk ----------------------------------------------------------
  const params = new URLSearchParams(location.search);
  const asked = params.get('model');
  const OWN = 'own';
  const picker = h('select', { class: 'bd-select', 'aria-label': 'Model' },
    ...SAMPLE_MODELS.map((m) => h('option', { value: m.id }, m.label)),
    h('option', { value: OWN }, 'Your own .vrm'));
  const urlIn = h('input', { class: 'bd-input', type: 'url', placeholder: 'https://…/model.vrm', 'aria-label': 'URL of a VRM file' });
  const fileIn = h('input', { class: 'bd-file', type: 'file', accept: '.vrm,model/gltf-binary', 'aria-label': 'Open a .vrm file' });
  const own = h('div', { class: 'bd-own', hidden: true },
    h('form', { class: 'bd-row', onsubmit: (e: Event) => { e.preventDefault(); if (urlIn.value) { setParam(urlIn.value); about.replaceChildren('Your own VRM file: ', urlLink(urlIn.value)); load(urlIn.value, urlIn.value); } } },
      urlIn, h('button', { class: 'bd-btn', type: 'submit' }, 'Load')),
    h('label', { class: 'bd-small' }, 'or open a file from this device: ', fileIn));
  fileIn.addEventListener('change', () => {
    const f = fileIn.files?.[0];
    if (f) load(URL.createObjectURL(f), f.name);
  });
  const about = h('p', { class: 'bd-small bd-about' });
  /** A link to a model URL the visitor gave, or the plain text when it isn't http(s): never a javascript: link. */
  const urlLink = (u: string) => /^https?:\/\//i.test(u) ? h('a', { href: u, rel: 'noopener' }, u) : u;
  /** Where to find more: a registry of avatars with open licences. */
  const FIND_MORE = ['Free ones to try: ', h('a', { href: 'https://www.opensourceavatars.com/en', target: '_blank', rel: 'noopener' }, 'opensourceavatars.com'), ' (check each one’s licence).'] as const;
  picker.addEventListener('change', () => {
    own.hidden = picker.value !== OWN;
    if (picker.value !== OWN) { setParam(picker.value === DEFAULT_MODEL ? null : picker.value); loadSample(picker.value); }
    else { about.replaceChildren('Any VRM file, 1.0 or 0.x (a URL must allow cross-origin requests). It stays in this page. ', ...FIND_MORE); urlIn.focus(); }
  });
  function setParam(v: string | null) {
    const u = new URL(location.href);
    if (v === null) u.searchParams.delete('model'); else u.searchParams.set('model', v);
    history.replaceState(null, '', u);
  }

  const bonesBox = h('input', { type: 'checkbox' });
  bonesBox.addEventListener('change', () => { showBones = bonesBox.checked; if (!showBones) { lines.textContent = ''; labels.textContent = ''; } wake(); });
  const talkBtn = h('button', { class: 'bd-btn bd-primary', type: 'button', onclick: () => talkDemo() }, 'Talk');
  const voiceBox = h('input', { type: 'checkbox', checked: 'speechSynthesis' in window });
  const viewBtn = (f: BuddyFrame, label: string) =>
    h('button', { class: 'bd-chip', type: 'button', 'aria-pressed': String(f === framing), onclick: () => aim(f) }, label);
  const views = [viewBtn('full', 'Full body'), viewBtn('upper', 'Head & shoulders')] as const;
  const bar = h('div', { class: 'bd-bar' },
    h('label', { class: 'bd-field' }, h('span', {}, 'Model'), picker),
    h('span', { class: 'bd-chips bd-view', role: 'group', 'aria-label': 'Camera' }, ...views,
      h('button', { class: 'bd-chip', type: 'button', onclick: () => aim(framing) }, 'Reset view')),
    h('label', { class: 'bd-check' }, bonesBox, 'Show bone names'),
    h('span', { class: 'bd-talk' }, talkBtn,
      'speechSynthesis' in window ? h('label', { class: 'bd-check' }, voiceBox, 'aloud') : null));
  const TALK_CODE = `followTalk(talk, brain) // in an app: the voice's own loudness moves the mouth
// here, aloud: each word the browser voice starts -> brain.envelope(wordMouth(word), clock)`;
  const talkCode = codeLine(TALK_CODE);

  // ---- controls ----------------------------------------------------------------------------------
  const controls = h('div', { class: 'bd-controls' });
  /** A group: a heading, its buttons, and the code line its last click ran. */
  function group(title: string, note: string | null, ...body: Children) {
    const g = h('section', { class: 'bd-group' }, h('h3', {}, title), note ? h('p', { class: 'bd-small' }, note) : null, ...body);
    controls.append(g);
    return g;
  }
  function codeLine(text: string) {
    const c = h('code', {}, text);
    return Object.assign(h('pre', { class: 'bd-code' }, c), { set: (t: string) => { c.textContent = t; } });
  }
  /** A row of toggle buttons; `pick` runs on a click and returns the code line. */
  function choices<T extends string>(names: readonly T[], label: (n: T) => string, pick: (n: T) => string, code: { set(t: string): void }) {
    const row = h('div', { class: 'bd-chips', role: 'group' });
    const btns = new Map<T, HTMLButtonElement>();
    for (const n of names) {
      const b = h('button', { class: 'bd-chip', type: 'button', 'aria-pressed': 'false', title: n }, label(n));
      b.addEventListener('click', () => { stopTalk(); code.set(pick(n)); mark(n); wake(); });
      btns.set(n, b);
      row.append(b);
    }
    const mark = (n: T | null) => { for (const [k, b] of btns) b.setAttribute('aria-pressed', String(k === n)); };
    return Object.assign(row, { mark });
  }
  const slider = (min: number, max: number, step: number, value: number, label: string) =>
    h('input', { class: 'bd-range', type: 'range', min, max, step, value, 'aria-label': label });

  // Phase
  const phaseCode = codeLine(`brain.phase('idle')`);
  const phases = choices(PHASE_NAMES, (n) => n, (n) => { brain.phase(n); return `brain.phase(${q(n)})`; }, phaseCode);
  phases.mark('idle');
  group('Talk phase', 'What the conversation is doing. A buddy given only this and a mouth already looks alive.', phases, phaseCode);

  // Feeling
  const feelCode = codeLine(`brain.clearFeeling()`);
  const intensity = slider(0, 1, 0.05, 0.7, 'Intensity');
  const intensityOut = h('output', {}, '0.7');
  let feeling: FeelingName = 'neutral';
  const feel = (n: FeelingName) => {
    feeling = n;
    if (n === 'neutral') { brain.clearFeeling(); return `brain.clearFeeling()`; }
    const i = Number(intensity.value);
    brain.feel(n, { intensity: i, holdMs: null });
    return `brain.feel(${q(n)}, { intensity: ${num(i)}, holdMs: null })`;
  };
  const labelOf = new Map<string, string>(FEELINGS.map((f) => [f.name, f.label]));
  const feelings = choices(FEELINGS.map((f) => f.name), (n) => labelOf.get(n) ?? n, feel, feelCode);
  feelings.mark('neutral');
  intensity.addEventListener('input', () => { intensityOut.textContent = intensity.value; if (feeling !== 'neutral') feelCode.set(feel(feeling)); wake(); });
  group('Feeling', 'Off unless an app turns one on. Without holdMs: null it fades out after 2.5 s.', feelings,
    h('label', { class: 'bd-field' }, h('span', {}, 'Intensity'), intensity, intensityOut), feelCode);

  // Mouth
  const mouthCode = codeLine(`brain.viseme('rest', 0)`);
  const weight = slider(0, 1, 0.05, 1, 'Weight');
  let viseme: (typeof VISEME_NAMES)[number] = 'rest';
  const setViseme = (n: typeof viseme) => {
    viseme = n;
    const w = n === 'rest' ? 0 : Number(weight.value);
    brain.viseme(n, w);
    return `brain.viseme(${q(n)}, ${num(w)})`;
  };
  const visemes = choices(VISEME_NAMES, (n) => n, setViseme, mouthCode);
  visemes.mark('rest');
  weight.addEventListener('input', () => { if (viseme !== 'rest') mouthCode.set(setViseme(viseme)); wake(); });
  group('Mouth', 'Talking moves the mouth from loudness on its own (try Talk). A viseme is for an app that knows the sound; rest gives the mouth back.',
    visemes, h('label', { class: 'bd-field' }, h('span', {}, 'Weight'), weight), mouthCode);

  // Eyes
  const eyesCode = codeLine(`brain.gaze(null)`);
  const gazes = choices(['phase', 'user', 'away'] as const, (n) => (n === 'phase' ? 'follow phase' : n),
    (n) => { const g = n === 'phase' ? null : n; brain.gaze(g); return `brain.gaze(${g ? q(g) : 'null'})`; }, eyesCode);
  gazes.mark('phase');
  const blinks = choices(['auto', 'open', 'shut'] as const, (n) => (n === 'auto' ? 'blink on its own' : `eyes ${n}`),
    (n) => { const b = n === 'auto' ? 'auto' : n === 'open' ? 0 : 1; brain.blink(b); return `brain.blink(${typeof b === 'string' ? q(b) : b})`; }, eyesCode);
  blinks.mark('auto');
  group('Eyes', null, gazes, blinks, eyesCode);

  // Moves
  const movesCode = codeLine(`brain.emote('nod')`);
  const emotes = choices(EMOTE_NAMES, (n) => n, (n) => { brain.emote(n); setTimeout(() => emotes.mark(null), 900); return `brain.emote(${q(n)})`; }, movesCode);
  const postures = choices(['phase', ...POSTURE_NAMES] as const, (n) => (n === 'phase' ? 'follow phase' : n),
    (n) => { const p = n === 'phase' ? null : n; brain.posture(p); return `brain.posture(${p ? q(p) : 'null'})`; }, movesCode);
  postures.mark('phase');
  group('Moves', 'Emotes and postures are in the state (see Updates below). This three.js renderer does not play them yet.', emotes, postures, movesCode);

  // Touch
  const touchCode = codeLine(`buddy.poke()`);
  const turn = slider(-1.2, 1.2, 0.05, 0, 'Turn');
  turn.addEventListener('input', () => { buddy?.turn(Number(turn.value)); touchCode.set(`buddy.turn(${num(Number(turn.value))})`); wake(); });
  turn.addEventListener('change', () => { if (Math.abs(Number(turn.value)) < 0.06) { turn.value = '0'; buddy?.turn(0); touchCode.set('buddy.turn(0)'); } });
  group('Touch', 'Tap the buddy to poke it. Pull a hand or a foot and the limb reaches for it, bending at the elbow or knee; pull an elbow or a knee and the rest hangs down; pull the head and it turns. Let go and it springs back. Drag anywhere else to look around (scroll or pinch to zoom; right-drag, shift-drag or two fingers to pan). Turn turns the figure itself. These belong to the page, not the agent.',
    h('div', { class: 'bd-chips' }, h('button', { class: 'bd-chip', type: 'button', onclick: () => { buddy?.poke(); touchCode.set('buddy.poke()'); wake(); } }, 'poke')),
    h('label', { class: 'bd-field' }, h('span', {}, 'Turn'), turn), touchCode);

  // Name
  const nameCode = codeLine(`buddy.setName('Buddy')`);
  const nameIn = h('input', { class: 'bd-input', type: 'text', value: 'Buddy', maxlength: 24, 'aria-label': 'Name' });
  nameIn.addEventListener('input', () => { buddy?.setName(nameIn.value); nameCode.set(`buddy.setName(${JSON.stringify(nameIn.value)})`); wake(); });
  group('Name tag', 'Printed on a model’s NameTag mesh, if it has one (Eye-bot does; the skeleton does not).', nameIn, nameCode);

  // Updates
  const log = h('pre', { class: 'bd-code bd-log' }, h('code', {}, '…'));
  const updates: string[] = [];
  const updatesBox = h('details', { class: 'bd-updates' }, h('summary', {}, 'Updates (what brain.subscribe sends the renderer)'),
    h('p', { class: 'bd-small' }, 'Only the fields that changed. The mouth’s open and heard levels stream while talking and are left out here.'), log);

  root.append(stage, about, own, bar, talkCode, controls, updatesBox);
  // For the browser console (and the page's tests): `buddyDemo.brain.feel('love')`.
  Object.assign(window, { buddyDemo: { brain, get buddy() { return buddy; } } });

  // ---- the state machine drives the renderer ---------------------------------------------------
  brain.subscribe((u: BuddyUpdate) => {
    buddy?.update(u);
    const { open: _o, heard: _h, ...rest } = u;
    if (word) delete rest.weight; // streams with the mouth while the voice talks
    if (Object.keys(rest).length) {
      updates.unshift(JSON.stringify(rest));
      updates.length = Math.min(updates.length, 8);
      log.firstElementChild!.textContent = updates.join('\n');
    }
  });

  // ---- loading a model -------------------------------------------------------------------------
  async function load(url: string, what: string) {
    const seq = ++loadSeq;
    const short = what.replace(/ \(.*\)$/, "");
    showStatus(`Loading ${short}…`, null);
    const mb = (n: number) => (n / 1e6).toFixed(1);
    const onProgress = (loaded: number, total: number) => {
      if (seq !== loadSeq || url.startsWith('blob:')) return;
      if (total > 0) showStatus(`Loading ${short}… ${mb(loaded)} of ${mb(total)} MB`, loaded / total);
      else showStatus(`Loading ${short}… ${mb(loaded)} MB`, null);
    };
    // A fresh canvas per model: a WebGL renderer owns its canvas's context.
    const fresh = h('canvas', { class: 'bd-canvas', 'aria-label': canvas.getAttribute('aria-label') });
    try {
      const next = await createVrmBuddy(fresh, url, { name: nameIn.value, frame: framing, onProgress });
      if (seq !== loadSeq) { next.dispose(); return; }
      buddy?.dispose();
      canvas.replaceWith(fresh);
      canvas = fresh;
      wireTouch(canvas);
      buddy = next;
      const d = createJointDrag(next, fresh);
      drag = d;
      // A four-legged model (one marked with the quadruped profile, docs/quadruped.md) walks on the spot: the legs and
      // hips from quadrupedWalk; spine, chest, neck and head stay the renderer's. The file is read again to see the
      // marker (from the browser's cache, or the sample's own bytes).
      let quad = false, walkT = 0;
      void fetch(url).then((r) => r.arrayBuffer()).then((b) => { quad = markedQuadruped(readGlbJson(new Uint8Array(b))); if (quad) wake(); }).catch(() => {});
      next.onPose = (dt) => { // after the renderer's own pose, so a head turn sits on top of it
        const moving = d.frame(dt);
        if (!quad) return moving;
        walkT += dt / 1000;
        for (const [bone, q] of Object.entries(quadrupedWalk(walkT).rotations)) {
          if (bone === 'spine' || bone === 'chest' || bone === 'neck' || bone === 'head') continue;
          next.bone(bone as Parameters<typeof next.bone>[0])?.quaternion.set(...q);
        }
        return true;
      };
      orbit?.dispose();
      orbit = new OrbitControls(next.camera, fresh);
      orbit.target.copy(next.target);
      orbit.enableDamping = true;
      orbit.zoomToCursor = true; // the wheel zooms toward what is under the pointer (a knee, say)
      orbit.minDistance = 0.1;
      orbit.maxDistance = 20;
      orbit.addEventListener('start', () => { touchCode.set(`new OrbitControls(buddy.camera, canvas) // the page's camera; buddy.reframe(${q(framing)}) puts it back`); wake(); });
      orbit.update();
      buddy.update(brain.state);
      buddy.turn(Number(turn.value));
      status.hidden = true;
    } catch (err) {
      if (seq !== loadSeq) return;
      showStatus(`Could not load ${what}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  async function loadSample(id: string) {
    const m = SAMPLE_MODELS.find((s) => s.id === id) ?? SAMPLE_MODELS[0]!;
    about.replaceChildren(m.about);
    showStatus('Building the model…');
    try { await load(await loadSampleModel(m.id), m.label); } catch (err) { showStatus(`Could not build the model: ${String(err)}`); }
  }

  // ---- the camera: back to a framing ------------------------------------------------------------
  function aim(f: BuddyFrame) {
    framing = f;
    views.forEach((b, i) => b.setAttribute('aria-pressed', String((i === 0 ? 'full' : 'upper') === f)));
    if (!buddy) return;
    if (orbit) { orbit.enableDamping = false; orbit.update(); } // spend the last gesture's glide first
    buddy.reframe(f);
    if (orbit) { orbit.target.copy(buddy.target); orbit.update(); orbit.enableDamping = true; }
    touchCode.set(`buddy.reframe(${q(f)})`);
    wake();
  }

  // ---- pointer on the canvas: a limb's joint drags, a tap pokes, anything else moves the camera --
  function wireTouch(c: HTMLCanvasElement) {
    const pointers = new Set<number>();
    let holding: number | null = null;
    let tap: { x: number; y: number; id: number } | null = null;
    // Capture phase: a joint is decided before OrbitControls (on the same canvas) sees the pointer.
    c.addEventListener('pointerdown', (e) => {
      pointers.add(e.pointerId);
      // A second finger means a pinch or a pan: let go of the limb and give the camera the fingers.
      if (holding !== null) { holding = null; drag?.release(); if (orbit) orbit.enabled = true; }
      const limb = pointers.size === 1 ? drag?.grab(e.offsetX, e.offsetY, e.pointerType === 'touch' ? 34 : 22) : null;
      if (limb) {
        e.stopImmediatePropagation();
        holding = e.pointerId;
        c.setPointerCapture(e.pointerId);
        if (orbit) orbit.enabled = false;
        touchCode.set(`buddy.onPose = (dt) => drag.frame(dt) // the page turns buddy.bone(${q(limb)}) and its neighbours; they spring back when let go`);
        wake();
        return;
      }
      tap = pointers.size === 1 ? { x: e.clientX, y: e.clientY, id: e.pointerId } : null;
    }, { capture: true });
    c.addEventListener('pointermove', (e) => {
      hover = { x: e.offsetX, y: e.offsetY };
      if (e.pointerId === holding) { drag?.move(e.offsetX, e.offsetY); wake(); return; }
      if (tap?.id === e.pointerId && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 8) tap = null;
    });
    const up = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (e.pointerId === holding) { holding = null; drag?.release(); if (orbit) orbit.enabled = true; wake(); return; }
      if (tap?.id === e.pointerId && e.type === 'pointerup') { buddy?.poke(); touchCode.set('buddy.poke()'); wake(); }
      tap = null;
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('pointerleave', () => { hover = null; });
  }

  // ---- bone names: an anatomy plate, labels in two columns with leader lines ----------------------
  let showBones = false;
  let hover: { x: number; y: number } | null = null;
  function drawBones() {
    lines.textContent = '';
    labels.textContent = '';
    if (!buddy) return;
    const js = buddy.joints();
    const w = canvas.clientWidth, ht = canvas.clientHeight;
    if (!js.length) return;
    const at = new Map(js.map((j) => [j.bone, j]));
    const cx = (at.get('head') ?? at.get('hips') ?? js[0]!).x;
    // The joint under the pointer, if one is close.
    let near: BuddyJoint | null = null, best = 26;
    if (hover) for (const j of js) { const d = Math.hypot(j.x - hover.x, j.y - hover.y); if (d < best) { best = d; near = j; } }
    // Bones on the figure's centre line alternate sides; the rest go to the side they are on.
    const CENTRE = ['hips', 'spine', 'chest', 'neck', 'head'];
    const left: BuddyJoint[] = [], right: BuddyJoint[] = [];
    for (const j of js) {
      const c = CENTRE.indexOf(j.bone);
      if (c >= 0 ? c % 2 === 0 : j.x < cx) left.push(j); else right.push(j);
    }
    const gap = Math.max(13, Math.min(18, ht / 22));
    const place = (col: BuddyJoint[]) => {
      col.sort((a, b) => a.y - b.y);
      const ys = col.map((j) => j.y);
      for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i]!, ys[i - 1]! + gap);
      const over = ys.length ? ys[ys.length - 1]! - (ht - gap / 2) : 0;
      if (over > 0) for (let i = ys.length - 1; i >= 0; i--) { ys[i] = Math.min(ys[i]!, (i === ys.length - 1 ? ht - gap / 2 : ys[i + 1]! - gap)); }
      return ys;
    };
    const lx = Math.max(8, cx - w * 0.24), rx = Math.min(w - 8, cx + w * 0.24);
    const line = (x1: number, y1: number, x2: number, y2: number, cls: string) => {
      const l = document.createElementNS(SVG, 'line');
      l.setAttribute('x1', String(x1)); l.setAttribute('y1', String(y1)); l.setAttribute('x2', String(x2)); l.setAttribute('y2', String(y2));
      l.setAttribute('class', cls);
      lines.append(l);
    };
    if (near?.parent && at.get(near.parent)) { const p = at.get(near.parent)!; line(p.x, p.y, near.x, near.y, 'bd-bone-hot'); }
    for (const [col, side] of [[left, 'l'], [right, 'r']] as const) {
      const ys = place(col);
      col.forEach((j, i) => {
        const y = ys[i]!, x = side === 'l' ? lx : rx, hot = j === near;
        line(j.x, j.y, x, y, hot ? 'bd-lead bd-hot' : 'bd-lead');
        const dot = document.createElementNS(SVG, 'circle');
        dot.setAttribute('cx', String(j.x)); dot.setAttribute('cy', String(j.y)); dot.setAttribute('r', hot ? '5.5' : '4'); // with its 2px ring: 10px across, 13 when hot
        dot.setAttribute('class', hot ? 'bd-dot bd-hot' : 'bd-dot');
        lines.append(dot);
        const t = h('span', { class: `bd-label bd-${side}${hot ? ' bd-hot' : ''}` }, j.bone);
        t.style.top = `${y}px`;
        if (side === 'l') t.style.right = `${w - x + 3}px`; else t.style.left = `${x + 3}px`;
        labels.append(t);
      });
    }
  }

  // ---- the talk demo: a made-up answer, its loudness fed to the state machine -------------------
  const LINE = 'Hi! I listen, I think, and my mouth follows the voice that is playing.';
  const RATE = 1.05;
  let timers: ReturnType<typeof setTimeout>[] = [];
  let talking = false;
  /** The utterance this talk is speaking aloud (an older one's late events are ignored). */
  let utter: SpeechSynthesisUtterance | null = null;
  /** The word the browser voice is saying: its mouth shapes, one per window, from `t0`. */
  let word: { visemes: Viseme[]; windowMs: number; t0: number } | null = null;
  const after = (ms: number, fn: () => void) => { timers.push(setTimeout(fn, ms)); };
  function stopTalk() {
    if (!talking) return;
    talking = false;
    for (const t of timers) clearTimeout(t);
    timers = [];
    utter = null;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    if (word) { word = null; brain.viseme('rest', 0); }
    brain.heard(0);
    talkBtn.textContent = 'Talk';
    talkCode.set(TALK_CODE);
  }
  /** A loudness envelope for `text`: a rise and fall per syllable, gaps between words, pauses at punctuation. */
  function envelopeFor(text: string, windowMs = 40): SpeechEnvelope {
    const env: number[] = [];
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const push = (ms: number, f: (t: number) => number) => { const n = Math.max(1, Math.round(ms / windowMs)); for (let i = 0; i < n; i++) env.push(f((i + 0.5) / n)); };
    for (const word of text.split(/\s+/)) {
      const syll = Math.max(1, (word.toLowerCase().match(/[aeiouy]+/g) ?? []).length);
      for (let s = 0; s < syll; s++) { const peak = 0.55 + rnd() * 0.4; push(170 + rnd() * 80, (t) => peak * Math.sin(Math.PI * t)); }
      push(/[.!?]$/.test(word) ? 320 : /,$/.test(word) ? 180 : 60, () => 0.02);
    }
    return { windowMs, envelope: env };
  }
  function talkDemo() {
    if (talking) { stopTalk(); setPhase('idle'); return; }
    talking = true;
    talkBtn.textContent = 'Stop';
    wake();
    if (viseme !== 'rest') { mouthCode.set(setViseme('rest')); visemes.mark('rest'); }
    setPhase('listening');
    // The person talks for a moment: their loudness is `heard`.
    after(700, () => {
      setPhase('hearing');
      const start = performance.now();
      const hear = () => {
        if (!talking || brain.state.phase !== 'hearing') return;
        const t = (performance.now() - start) / 1000;
        brain.heard(Math.max(0, 0.45 + 0.35 * Math.sin(t * 11) * Math.sin(t * 3.1)));
        after(50, hear);
      };
      hear();
    });
    after(2200, () => { brain.heard(0); setPhase('understanding'); });
    after(2800, () => setPhase('thinking'));
    after(4000, () => {
      if (voiceBox.checked && 'speechSynthesis' in window) speakAloud();
      else speakSilently();
    });
  }
  const envelopeCode = (env: SpeechEnvelope, clock = '') =>
    `brain.envelope({ windowMs: ${env.windowMs}, envelope: [${env.envelope.slice(0, 5).map(num).join(', ')}, …] }${clock}) // ${env.envelope.length} levels`;
  /** No voice: the made-up envelope moves the mouth, then back to idle. */
  function speakSilently() {
    if (!talking) return;
    const env = envelopeFor(LINE);
    setPhase('speaking');
    brain.envelope(env);
    talkCode.set(`brain.phase('speaking')\n${envelopeCode(env)}`);
    after(env.envelope.length * env.windowMs + 250, () => { stopTalk(); setPhase('idle'); });
  }
  /**
   * The browser's voice. It gives no audio to measure, only events, so the mouth follows those:
   * it starts when the voice does, each word boundary opens it for that word's syllables, and it
   * shuts when the voice ends. A voice with no word boundaries gets the made-up envelope, looped
   * from the voice's start until its end.
   */
  function speakAloud() {
    const u = new SpeechSynthesisUtterance(LINE);
    u.rate = RATE;
    utter = u;
    const mine = () => talking && utter === u;
    let started = false, words = false;
    const instead = () => { utter = null; speechSynthesis.cancel(); speakSilently(); };
    const start = () => {
      if (!mine() || started) return;
      started = true;
      const t0 = performance.now();
      setPhase('speaking');
      after(400, () => {
        if (!mine() || words) return; // this voice gives word boundaries
        const env = envelopeFor(LINE);
        const ms = env.envelope.length * env.windowMs;
        brain.envelope(env, () => ((performance.now() - t0) % ms) / 1000);
        talkCode.set(`// this voice gives no word timing: a made-up envelope until it ends\n${envelopeCode(env, ', clock')}`);
      });
    };
    u.onstart = start;
    u.onboundary = (e) => {
      if (!mine() || e.name !== 'word') return;
      start();
      words = true;
      const w = wordAt(LINE, e.charIndex, e.charLength);
      const m = wordMouth(w, RATE);
      if (!m.envelope.envelope.length) return;
      const t0 = performance.now();
      brain.envelope(m.envelope, () => (performance.now() - t0) / 1000);
      word = { visemes: m.visemes, windowMs: m.envelope.windowMs, t0 };
      talkCode.set(`utterance.onboundary // "${w}"\nbrain.envelope(wordMouth(${JSON.stringify(w)}).envelope, clock)\nbrain.viseme(${q(m.visemes[0] ?? 'rest')}, open) // each frame, from the word's vowels`);
    };
    u.onend = () => { if (mine()) { stopTalk(); setPhase('idle'); } };
    u.onerror = () => { if (!mine()) return; if (started) { stopTalk(); setPhase('idle'); } else instead(); };
    after(2500, () => { if (mine() && !started) instead(); }); // a voice that never starts
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }
  /** Each frame while the browser voice says a word: its vowel's mouth shape, as open as the loudness says. */
  function shapeWord() {
    if (!word) return;
    const v = word.visemes[Math.floor((performance.now() - word.t0) / word.windowMs)] ?? 'rest';
    brain.viseme(v, v === 'rest' ? 0 : brain.state.open);
  }
  function setPhase(p: Phase) {
    brain.phase(p);
    phases.mark(p);
    phaseCode.set(`brain.phase(${q(p)})`);
  }

  // ---- the loop, and stillness for reduced motion ----------------------------------------------
  // The renderer breathes and sways on its own. With reduced motion asked for, a buddy left alone
  // and idle is paused (frozen) after a few seconds, and any control wakes it.
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let lastTouch = performance.now();
  function wake() {
    lastTouch = performance.now();
    if (brain.state.paused) brain.paused(false);
  }
  stage.addEventListener('pointerdown', wake);
  (function frame() {
    orbit?.update();
    if (still?.matches && !brain.state.paused && !talking && !drag?.busy && brain.state.phase === 'idle' && brain.state.feeling === null && performance.now() - lastTouch > 4000) brain.paused(true);
    shapeWord();
    brain.tick();
    if (showBones) drawBones();
    requestAnimationFrame(frame);
  })();

  // ---- start -----------------------------------------------------------------------------------
  if (asked && !SAMPLE_MODELS.some((m) => m.id === asked)) {
    picker.value = OWN;
    own.hidden = false;
    urlIn.value = asked;
    about.replaceChildren('Your own VRM file, from ?model=: ', urlLink(asked));
    load(asked, asked);
  } else {
    picker.value = asked ?? DEFAULT_MODEL;
    loadSample(picker.value);
  }
}
