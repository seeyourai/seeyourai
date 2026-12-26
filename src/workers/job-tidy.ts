// The job folders of a computer clean up after themselves, also while it is never idle (docs/WORKERS.md). Called from the
// loops that are there already; it has no timer of its own.

import { lstat, readdir, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { dropHeavy, type HeavyOptions } from './job-heavy.ts'
import { JOB_ID_RE } from './job-store.ts'
import { keptRoot, pruneKept, refuseRemoval, stillOpen } from './workspace.ts'

/** Drop the heavy parts of one kept folder (job-heavy.ts), after the checks a removal makes. One of a job that runs or waits is left whole. */
export async function leanKept(o: { home: string; botDirs: readonly string[]; rootDir?: string; name: string; busy?: () => ReadonlySet<string>; log: (l: string) => void } & HeavyOptions): Promise<void> {
  const kroot = keptRoot(o.home, o.rootDir)
  const id = o.name.replace(/old\d$/, '')
  if ((await lstat(kroot).catch(() => null))?.isSymbolicLink()) return
  if (await refuseRemoval(o.home, o.name, o.botDirs, kroot) || o.busy?.().has(id) || await stillOpen(o.home, o.name)) return
  const dir = join(kroot, o.name)
  const kept = (await lstat(dir)).mtime
  const gone = await dropHeavy(dir, o)
  // Its 3 days count from when it was kept: a removal inside it must not start them again.
  if (gone.length) await utimes(dir, kept, kept).catch(() => {})
  if (gone.length) o.log(`job ${id}: removed what can be made again from its kept folder (${gone.slice(0, 5).join(', ')}${gone.length > 5 ? `, and ${gone.length - 5} more` : ''}); its git work stays`)
}

/** The kept folders of one jobs root: those past their time go, the others lose their heavy parts, oldest first. */
export async function tidyKept(o: { home: string; botDirs: readonly string[]; rootDir?: string; busy?: () => ReadonlySet<string>; now?: number; log: (l: string) => void } & HeavyOptions): Promise<void> {
  const gone = await pruneKept(o.home, o.botDirs, { rootDir: o.rootDir, ...(o.busy ? { skip: o.busy() } : {}), ...(o.now !== undefined ? { now: o.now } : {}) }).catch(() => [] as string[])
  for (const id of gone) o.log(`removed a kept checkout that was past its time: ${id}`)
  const kroot = keptRoot(o.home, o.rootDir)
  const names = (await readdir(kroot).catch(() => [] as string[])).filter(n => JOB_ID_RE.test(n))
  const aged = await Promise.all(names.map(async name => ({ name, at: (await lstat(join(kroot, name)).catch(() => null))?.mtimeMs ?? 0 })))
  for (const { name } of aged.sort((a, b) => a.at - b.at)) await leanKept({ ...o, name }).catch(() => {})
}
