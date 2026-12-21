import { mkdir, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { timestamp } from './log.ts'

// True if `markerPath` was stamped within `cooldownMs` (so stay quiet). Otherwise stamps it
// and returns false.
export async function throttled(markerPath: string, cooldownMs: number): Promise<boolean> {
  try {
    const st = await stat(markerPath)
    if (Date.now() - st.mtimeMs < cooldownMs) return true
  } catch {
    // no marker yet — fall through and stamp.
  }
  await mkdir(dirname(markerPath), { recursive: true })
  await writeFile(markerPath, `${timestamp()}\n`)
  return false
}
