// Paths as a person writes them: `~` for the home dir.

import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { expandHomePath, shortenHomePath } from './home-path.ts'

/** `~` and `~/…` → under `home`. Anything else is returned as it is. */
export function expandTilde(p: string, home = homedir()): string {
  return expandHomePath(p, home)
}

/** The home dir collapsed to `~`, for display: the inverse of expandTilde. */
export function tildeify(p: string, home = homedir()): string {
  return shortenHomePath(p, home)
}

export const isDir = (p: string): Promise<boolean> => stat(p).then(s => s.isDirectory(), () => false)
