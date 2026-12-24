// What is kept of a prompt that stayed in the input box (unsent.ts).
//
//   <providerStateDir>/unsent.json   what was typed, when and by whom. Private (0600), like inject.json beside it.

import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'

/** Who typed it: in words for the log, and the schedule when it was one. */
export interface TypedBy {
  what: string
  schedule?: string
}

export interface Unsent extends TypedBy {
  text: string
  at: number
  /** What the box showed of it, without whitespace. Another paste marker is another paste, though it has as many lines. */
  shown?: string
  /** The owner was told. */
  told?: boolean
  /** The session it was typed into is gone. */
  restarted?: boolean
}

const file = (dir: string) => join(dir, 'unsent.json')
export const forgetUnsent = (dir: string) => rmSync(file(dir), { force: true })

export function readUnsent(dir: string): Unsent | null {
  try {
    const u = JSON.parse(readFileSync(file(dir), 'utf8')) as Unsent
    return typeof u?.text === 'string' && typeof u.at === 'number' && typeof u.what === 'string' ? u : null
  } catch {
    return null
  }
}

export function writeUnsent(dir: string, u: Unsent): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileAtomicSync(file(dir), JSON.stringify(u), { mode: 0o600 })
}

export const hasUnsent = (dir: string): boolean => existsSync(file(dir))

/** At a launch: what was typed went with the last session, so no Enter is pressed for it any more. */
export function unsentRestarted(dir: string): void {
  const u = readUnsent(dir)
  if (u) writeUnsent(dir, { ...u, restarted: true })
}
