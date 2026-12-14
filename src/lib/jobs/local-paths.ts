// A clone started with no --on goes where the router puts it, which can be another computer. A task or recent chat
// that names a file that exists only here (an absolute path under the home folder) is better served by a clone on
// this computer: the other one cannot read it. A simple check, not a parser: it may miss a path, and says which it found.

import { existsSync } from 'node:fs'

/** Absolute paths under `homeDir` in `text` that exist (by `exists`), at most `max`, trailing punctuation dropped. */
export function localOnlyPaths(text: string, homeDir: string, exists: (p: string) => boolean = existsSync, max = 3): string[] {
  const root = homeDir.replace(/\/+$/, '')
  if (!root || root === '/') return []
  const re = new RegExp(`${root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:/[A-Za-z0-9._@+~-]+)+`, 'g')
  const found: string[] = []
  for (const m of text.matchAll(re)) {
    const p = m[0].replace(/[.,;:]+$/, '')
    if (!found.includes(p) && exists(p)) found.push(p)
    if (found.length >= max) break
  }
  return found
}

/** The line that says why a clone stays here, naming the first path by its file name only (no folder is printed). */
export const localPathLine = (paths: readonly string[]): string => `this clone stays on this computer: its task or recent chat names ${paths.length === 1 ? 'a file' : 'files'} that exist${paths.length === 1 ? 's' : ''} only here (${paths.map(p => p.split('/').pop()).join(', ')})`
