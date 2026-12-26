// How much room job folders take (the figures: job-space-view.ts). Only sizes are read; nothing is followed through a link
// and nothing is changed.

import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { walkSize } from '../insights/index.ts'
import { JOB_ID_RE } from './job-store.ts'
import type { JobSpace, Sized } from './job-space-view.ts'

/** Sizes walk every file, so they are taken now and then, not at each look. */
export const SPACE_EVERY_MS = 30 * 60_000
const WALK = { maxEntries: 2_000_000, maxMs: 30_000 }

export async function measureJobSpace(o: { /** The jobs roots. */ roots: readonly string[]; running: ReadonlySet<string>; copies?: string; records?: string; now?: () => number }): Promise<JobSpace> {
  const out = { running: { n: 0, bytes: 0 }, kept: { n: 0, bytes: 0 }, other: { n: 0, bytes: 0 } }
  let partial = false
  const sizeOf = async (path: string) => { const w = await walkSize(path, WALK); partial ||= w.partial; return w.bytes }
  const add = async (to: Sized, path: string) => { const b = await sizeOf(path); to.n++; to.bytes += b }
  const runs = (name: string) => { const id = /^j-[a-z0-9]+/.exec(name)?.[0]; return !!id && o.running.has(id) }
  for (const root of o.roots) {
    for (const e of await readdir(root, { withFileTypes: true }).catch(() => [])) {
      const path = join(root, e.name)
      // Records and other plain files beside the folders are not job folders.
      if (!e.isDirectory()) continue
      if (e.name === '.kept' || e.name === '.package' || e.name === '.checks' || e.name === '.tmp') {
        for (const n of await readdir(path).catch(() => [] as string[])) await add(e.name === '.kept' ? out.kept : runs(n) ? out.running : out.other, join(path, n))
      } else await add(JOB_ID_RE.test(e.name) && runs(e.name) ? out.running : out.other, path)
    }
  }
  // A running job's package and temp folder are its own, not jobs of their own.
  out.running.n = Math.min(out.running.n, o.running.size)
  return {
    ...out, bytes: out.running.bytes + out.kept.bytes + out.other.bytes,
    ...(o.copies ? { copiesBytes: await sizeOf(o.copies) } : {}),
    ...(o.records ? { recordsBytes: await sizeOf(o.records) } : {}),
    partial, measuredAt: (o.now ?? Date.now)(),
  }
}

/** The last figures at once, measuring again behind them when they are old. Nothing until the first measure is done. */
export function jobSpaceCache(measure: () => Promise<JobSpace>, o: { everyMs?: number; now?: () => number } = {}): { get(): JobSpace | undefined; /** Folders changed: the next look measures again. */ stale(): void; /** The measure under way, if any. */ settled(): Promise<void> } {
  const now = o.now ?? Date.now
  let last: JobSpace | undefined
  let at = -Infinity
  let running: Promise<void> | null = null
  return {
    get() {
      if (!running && now() - at >= (o.everyMs ?? SPACE_EVERY_MS)) {
        at = now()
        running = measure().then(r => { last = r }, () => {}).finally(() => { running = null })
      }
      return last
    },
    stale() { at = -Infinity },
    settled: () => running ?? Promise.resolve(),
  }
}
