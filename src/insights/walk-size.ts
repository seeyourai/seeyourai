// Bytes under one folder, counted without following a link and without leaving the folder. The walk
// reads one directory entry at a time (no file list is kept), gives the event loop a turn every
// few hundred entries, and stops at a cap on entries or time, answering "at least" (partial).

import { opendir, lstat } from 'node:fs/promises'
import { join } from 'node:path'

export interface WalkSize {
  bytes: number
  files: number
  /** The newest modification time (ms) of any file counted; 0 when there is none. */
  newestMs: number
  /** True when the walk stopped at a cap: the numbers are then "at least". */
  partial: boolean
}

export interface WalkOpts {
  /** Folders (exact paths) not walked: another count owns them. */
  skip?: ReadonlySet<string>
  maxEntries?: number
  maxMs?: number
  now?: () => number
}

export const WALK_CAPS = { entries: 400_000, ms: 20_000 } as const

export async function walkSize(root: string, o: WalkOpts = {}): Promise<WalkSize> {
  const now = o.now ?? Date.now
  const maxEntries = o.maxEntries ?? WALK_CAPS.entries
  const maxMs = o.maxMs ?? WALK_CAPS.ms
  const start = now()
  const out: WalkSize = { bytes: 0, files: 0, newestMs: 0, partial: false }
  const stack = [root]
  let seen = 0
  try {
    // A root that is itself a link is not followed: the caller names the real folder.
    if (!(await lstat(root)).isDirectory()) return out
  } catch { return out }
  while (stack.length) {
    const dir = stack.pop()!
    let handle
    try { handle = await opendir(dir) } catch { continue }
    try {
      for await (const entry of handle) {
        if (++seen > maxEntries || now() - start > maxMs) { out.partial = true; return out }
        if (seen % 500 === 0) await new Promise<void>(r => setImmediate(r))
        const path = join(dir, entry.name)
        if (entry.isSymbolicLink()) continue
        if (entry.isDirectory()) {
          if (!o.skip?.has(path)) stack.push(path)
        } else if (entry.isFile()) {
          try {
            const st = await lstat(path)
            out.bytes += st.size
            out.files++
            if (st.mtimeMs > out.newestMs) out.newestMs = st.mtimeMs
          } catch { /* gone while walking */ }
        }
      }
    } catch { /* unreadable: counted as far as it went */ }
  }
  return out
}

/** Several walks added together. */
export function addSizes(...parts: WalkSize[]): WalkSize {
  return parts.reduce<WalkSize>((a, p) => ({
    bytes: a.bytes + p.bytes, files: a.files + p.files, newestMs: Math.max(a.newestMs, p.newestMs), partial: a.partial || p.partial,
  }), { bytes: 0, files: 0, newestMs: 0, partial: false })
}
