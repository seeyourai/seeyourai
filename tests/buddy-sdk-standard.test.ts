import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {
  BUDDY_BONES, EMOTES, FEELINGS, FEELING_FALLBACK, PHASE_LOOK, PHASE_NAMES, VISEMES, VRM_HUMAN_BONES,
  VRM_PRESET_EXPRESSIONS, VRM_REQUIRED_BONES, isGaze,
} from '../packages/buddy-sdk/src/standard.ts';
import { INITIAL_STATE, applyUpdate, lookOf, parseManifest, parseUpdate, BUDDY_UPDATE_SCHEMA } from '../packages/buddy-sdk/src/schema.ts';

test('skeleton: 19 distinct real VRM bones, every required one', () => {
  assert.equal(BUDDY_BONES.length, 19);
  const names = BUDDY_BONES.map((b) => b.vrm);
  assert.equal(new Set(names).size, 19);
  for (const n of names) assert.ok((VRM_HUMAN_BONES as readonly string[]).includes(n), n);
  for (const r of VRM_REQUIRED_BONES) assert.ok(names.includes(r), `missing required ${r}`);
});

test('feelings: 14, presets are real VRM presets, customs are not, every fallback is a VRM preset', () => {
  assert.equal(FEELINGS.length, 14);
  for (const f of FEELINGS) {
    const isPreset = (VRM_PRESET_EXPRESSIONS as readonly string[]).includes(f.name);
    assert.equal(f.vrm === 'preset', isPreset, f.name);
    const fb = FEELING_FALLBACK[f.name];
    assert.ok((VRM_PRESET_EXPRESSIONS as readonly string[]).includes(fb.preset));
  }
});

test('visemes: rest plus all five VRM vowels', () => {
  assert.deepEqual(VISEMES.map((v) => v.vrm).sort(), ['aa', 'ee', 'ih', 'neutral', 'oh', 'ou']);
});

test('moves: every clip emote has a procedural fallback', () => {
  const proc = EMOTES.filter((e) => e.kind === 'procedural').map((e) => e.name) as string[];
  for (const e of EMOTES) if (e.kind === 'clip') assert.ok(proc.includes((e as { fallback: string }).fallback), e.name);
});

test('phases: the talk orb names, each with a look; listening looks at the user', () => {
  assert.deepEqual([...PHASE_NAMES], ['idle', 'opening', 'listening', 'hearing', 'understanding', 'thinking', 'speaking', 'error']);
  for (const p of PHASE_NAMES) assert.ok(isGaze(PHASE_LOOK[p].gaze));
  assert.equal(PHASE_LOOK.listening.gaze, 'user');
});

test('updates are partial: the last value holds, null goes back to the phase', () => {
  let s = applyUpdate(INITIAL_STATE, { phase: 'listening' });
  assert.equal(lookOf(s).gaze, 'user');
  s = applyUpdate(s, { feeling: 'love' });
  s = applyUpdate(s, { open: 0.5 });
  assert.equal(s.phase, 'listening');
  assert.equal(lookOf(s).feeling, 'love');
  assert.equal(lookOf(s).intensity, 1);
  s = applyUpdate(s, { feeling: null, phase: 'thinking' });
  assert.equal(lookOf(s).feeling, 'thinking');
  assert.equal(lookOf(s).posture, 'think');
  assert.equal(s.open, 0.5);
});

test('parseUpdate clamps, drops bad names and reports them, never throws', () => {
  const { update, problems } = parseUpdate({ phase: 'speaking', open: 1.7, feeling: 'furious', gaze: { x: 3, y: 0 }, bogus: 1 });
  assert.deepEqual(update, { phase: 'speaking', open: 1, gaze: { x: 1, y: 0 } });
  assert.equal(problems.length, 2);
  assert.deepEqual(parseUpdate('nope').update, {});
});

test('manifest: no avatar is valid; a bad one lists its problems', () => {
  assert.equal(parseManifest({ standard: 1, avatar: null }).avatar, null);
  assert.throws(() => parseManifest({ standard: 1, avatar: { format: 'glb', url: '' } }), /format.*url/);
});

test('the JSON Schema enums are the tables', () => {
  assert.deepEqual(BUDDY_UPDATE_SCHEMA.properties.phase.enum, [...PHASE_NAMES]);
  assert.equal(BUDDY_UPDATE_SCHEMA.properties.feeling.enum.length, FEELINGS.length + 1);
});

test('heard: the person\'s mic level is its own field, clamped, separate from the buddy\'s mouth', () => {
  const { update } = parseUpdate({ heard: 0.4, open: 0 });
  assert.equal(update.heard, 0.4);
  assert.equal(applyUpdate(INITIAL_STATE, update).open, 0);
  assert.equal(applyUpdate(INITIAL_STATE, parseUpdate({ heard: 2 }).update).heard, 1);
});
