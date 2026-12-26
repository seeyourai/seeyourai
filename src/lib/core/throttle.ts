import { stat } from 'node:fs/promises'
import { timestamp } from './log.ts'
import { mayRepeat, writeMarker } from './told-marker.ts'

// True if `markerPath` was stamped within `cooldownMs` (so stay quiet). Otherwise stamps it
// and returns false. An empty stamp, or one from the future, counts for nothing; with one that cannot be
// written, only what comes in two minutes of every 61 gets through (told-marker.ts), so a single message may not.
export async function throttled(markerPath: string, cooldownMs: number): Promise<boolean> {
  try {
    const st = await stat(markerPath)
    const age = Date.now() - st.mtimeMs
    // A file's time can be a moment ahead of the clock's.
    if (st.size > 0 && age > -1000 && age < cooldownMs) return true
  } catch {
    // no marker yet — fall through and stamp.
  }
  return !(await writeMarker(markerPath, `${timestamp()}\n`)) && !mayRepeat(Date.now())
}
