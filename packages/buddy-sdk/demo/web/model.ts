// The demo's models, in one place: to show another buddy, change this file and nothing else.
//
// The SDK ships no art, so the demo builds its models in code, in the page, or loads one from
// the web: nothing binary is committed. `?model=<id>` picks one of these; `?model=<url>` loads any
// VRM file (1.0 or 0.x) instead.

import { makeSkeletonBuddy } from '../../../../examples/buddies/skeleton/make.ts';
import { makeEyebot } from '../../../../examples/buddies/eyebot/make.ts';
import { makeBoxPup } from '../../../../examples/buddies/boxpup/make.ts';

export interface SampleModel {
  id: string;
  label: string;
  /** What the picker says under it. */
  about: string;
  /** Build it in the page... */
  make?(): Promise<ArrayBuffer>;
  /** ...or load it from here. */
  url?: string;
}

export const SAMPLE_MODELS: readonly SampleModel[] = [
  { id: 'skeleton', label: 'Skeleton (the standard)', about: 'The 19 bones of the standard, a stick each, and a face made of the VRM presets.', make: makeSkeletonBuddy },
  { id: 'eyebot', label: 'Eye-bot (sample)', about: 'A sample buddy built from primitives, with a NameTag on its shirt.', make: makeEyebot },
  { id: 'boxpup', label: 'Box Pup (four legs)', about: 'The quadruped profile: the same 19 bones on four paws (front legs on the arm bones, hind legs on the leg bones). It walks with quadrupedWalk.', make: makeBoxPup },
];

export const DEFAULT_MODEL = 'skeleton';

/** Build a sample model and return a URL that createVrmBuddy can load. */
export async function loadSampleModel(id: string = DEFAULT_MODEL): Promise<string> {
  const m = SAMPLE_MODELS.find((s) => s.id === id) ?? SAMPLE_MODELS[0]!;
  if (m.url || !m.make) return m.url ?? '';
  return URL.createObjectURL(new Blob([await m.make()], { type: 'model/gltf-binary' }));
}
