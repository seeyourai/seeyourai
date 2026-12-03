// The second tap of a double tap on "Stop live" lands on whatever stands there now. It
// must not open the microphone again.

import type { SdkEvents } from '../browser/sdk.ts'

export const JUST_OFF_MS = 600

type Sdk = { on(event: 'live', fn: (l: SdkEvents['live']) => void): () => void }
const offAt = new WeakMap<object, number>()
const watched = new WeakSet<object>()

/** Call it early (once is enough): notes when live talk goes off. */
export function watchOff(sdk: Sdk, now: () => number = Date.now): void {
  if (watched.has(sdk)) return
  watched.add(sdk)
  let on = false
  sdk.on('live', l => {
    if (on && !l.on) offAt.set(sdk, now())
    on = l.on
  })
}
/** Live talk went off a moment ago. */
export const justOff = (sdk: Sdk, now: () => number = Date.now): boolean => now() - (offAt.get(sdk) ?? -Infinity) < JUST_OFF_MS
