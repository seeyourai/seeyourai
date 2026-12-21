// "Not typed, held for now" is logged once when it starts, not every minute while it lasts.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** True the first time `why` is met in a row: the caller logs then. False while it lasts. */
export function firstHold(file: string, why: string): boolean {
  let was: string | null = null
  try {
    was = readFileSync(file, 'utf8')
  } catch {
    // none yet
  }
  if (was === why) return false
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, why)
  } catch {
    // Unwritable: it is logged again next time, which is noisy but not wrong.
  }
  return true
}

/** It typed again: the next hold is logged. */
export function holdOver(file: string): void {
  try {
    rmSync(file, { force: true })
  } catch {
    // gone already
  }
}
