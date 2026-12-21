// The started-from record (started-from.ts) on disk, in the bot's watchdog state dir.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { parseStartedFrom, STARTED_FROM_FILE, type StartedFrom } from './started-from.ts'

export const startedFromPath = (stateDir: string): string => join(stateDir, STARTED_FROM_FILE)

/** Write it whole (atomic). Only these fields: no environment, nothing else. Returns false when it cannot be written. */
export function writeStartedFrom(stateDir: string, rec: StartedFrom): boolean {
  const { version, kind, path, at, permissions } = rec
  try {
    writeFileAtomicSync(startedFromPath(stateDir), `${JSON.stringify({ version, kind, path, at, ...(permissions ? { permissions } : {}) }, null, 2)}\n`)
    return true
  } catch {
    return false
  }
}

/** The record, or null: no file (an older watchdog) and a corrupt one read the same. */
export function readStartedFrom(stateDir: string): StartedFrom | null {
  try {
    return parseStartedFrom(readFileSync(startedFromPath(stateDir), 'utf8'))
  } catch {
    return null
  }
}
