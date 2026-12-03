// Paths as a person writes them: `~` for the home dir.

import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'

/** `~` and `~/…` → under `home`. Anything else is returned as it is. */
export function expandTilde(p: string, home = homedir()): string {
  if (!p) return p
  if (p === '~') return home
  if (p.startsWith('~/')) return home + p.slice(1)
  return p
}

/** The home dir collapsed to `~`, for display: the inverse of expandTilde. */
export function tildeify(p: string, home = homedir()): string {
  return p === home ? '~' : p.startsWith(home + '/') ? `~${p.slice(home.length)}` : p
}

export const isDir = (p: string): Promise<boolean> => stat(p).then(s => s.isDirectory(), () => false)
