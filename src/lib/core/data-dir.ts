// An agent's data folder: `<seeyourai home>/data/<agent>/`. Working files (screenshots, videos,
// downloads, probe output) go here, never in the brain, which is git-synced and holds only
// instructions, memory and boards. Made when the agent is made, and again on every launch (so
// agents that already exist get one). The agent's session sees it as SEEYOURAI_DATA_DIR.

import { chmodSync, mkdirSync, readdirSync, lstatSync } from 'node:fs'
import { join } from 'node:path'

export const DATA_DIR_ENV = 'SEEYOURAI_DATA_DIR'

/** `<home>/data/<agent>`. */
export const agentDataDir = (home: string, agent: string): string => join(home, 'data', agent)

/** Make the folder (mode 700) if it is not there; returns its path. Never throws: a launch must not fail for this. */
export function ensureAgentDataDir(home: string, agent: string): string {
  const dir = agentDataDir(home, agent)
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    chmodSync(dir, 0o700)
  } catch { /* read-only home: the agent still launches, the path is just not there */ }
  return dir
}

export interface DataSize {
  bytes: number
  /** True when the walk stopped at a cap: `bytes` is then "at least". */
  partial: boolean
}

export const SIZE_CAPS = { entries: 20_000, ms: 1_500 } as const

/** Bytes under `dir`, not following links, stopping at the caps (an agent can leave a huge tree). */
export function measureDataDir(dir: string, now: () => number = Date.now, caps: { entries: number; ms: number } = SIZE_CAPS): DataSize {
  const start = now()
  let seen = 0
  let bytes = 0
  const stack = [dir]
  while (stack.length) {
    const d = stack.pop()!
    let names: string[]
    try { names = readdirSync(d) } catch { continue }
    for (const n of names) {
      if (++seen > caps.entries || now() - start > caps.ms) return { bytes, partial: true }
      const p = join(d, n)
      try {
        const st = lstatSync(p)
        if (st.isDirectory()) stack.push(p)
        else if (st.isFile()) bytes += st.size
      } catch { /* gone while walking */ }
    }
  }
  return { bytes, partial: false }
}

const cache = new Map<string, { at: number; size: DataSize }>()
export const SIZE_TTL_MS = 30_000

/** measureDataDir, remembered for SIZE_TTL_MS so a page that polls does not walk the tree each time. */
export function cachedDataSize(dir: string, now: () => number = Date.now): DataSize {
  const hit = cache.get(dir)
  if (hit && now() - hit.at < SIZE_TTL_MS) return hit.size
  const size = measureDataDir(dir, now)
  cache.set(dir, { at: now(), size })
  return size
}

export function clearDataSizeCache(): void { cache.clear() }
