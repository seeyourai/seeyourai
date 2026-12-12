// Numbered migrations: one-time changes to what an install keeps on disk, run after an update.
// The record of what has been applied is `<home>/brain.json` (not update-last.json, which each
// update run overwrites). A migration is applied once, in id order; one that throws stops the run
// and is not recorded, so the next run tries it again. Migrations copy and verify, never delete.

import { open, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from './atomic-write.ts'

export interface MigrationContext {
  /** The install's home (`~/.seeyourai`); tests pass a temp dir. */
  home: string
  /** The seeyourai version running the migration. */
  version: string
}

export interface Migration {
  /** `NNN-short-name`; ids sort in the order they run. */
  id: string
  description: string
  /** Say what `run` would do; change nothing. */
  dryRun(ctx: MigrationContext): Promise<string[]>
  /** Do it. Must be safe to run again after a partial failure. Returns what it did. */
  run(ctx: MigrationContext): Promise<string[]>
}

export interface BrainRecord {
  schema: 1
  applied: { id: string; at: string; version: string }[]
}

export interface MigrationResult {
  id: string
  status: 'applied' | 'would-apply' | 'failed'
  lines: string[]
  error?: string
}

export const ID_RE = /^\d{3}-[a-z0-9]+(-[a-z0-9]+)*$/

export const brainFile = (home: string): string => join(home, 'brain.json')

export async function readBrain(home: string): Promise<BrainRecord> {
  let text: string
  try {
    text = await readFile(brainFile(home), 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { schema: 1, applied: [] }
    throw e
  }
  let j: unknown
  try { j = JSON.parse(text) } catch { throw new Error(`${brainFile(home)} is not valid JSON; fix or move it, nothing was changed`) }
  const r = j as Partial<BrainRecord> | null
  if (!r || r.schema !== 1 || !Array.isArray(r.applied)) throw new Error(`${brainFile(home)} is not a brain record this version reads; nothing was changed`)
  return r as BrainRecord
}

/** Ids must be well formed, unique, and listed in order: a mistake here is the developer's, caught by a test. */
export function checkMigrations(list: readonly Migration[]): void {
  const seen = new Set<string>()
  let prev = ''
  for (const m of list) {
    if (!ID_RE.test(m.id)) throw new Error(`migration id '${m.id}' is not NNN-name`)
    if (seen.has(m.id)) throw new Error(`migration id '${m.id}' is used twice`)
    if (m.id < prev) throw new Error(`migration '${m.id}' is listed after '${prev}'`)
    seen.add(m.id)
    prev = m.id
  }
}

export const migrationLockFile = (home: string): string => join(home, 'brain.lock')
/** A lock older than this is from a run that died: taken over. */
const STALE_LOCK_MS = 10 * 60 * 1000

const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' }
}

/**
 * One migration run at a time per home, across processes (the daemon at start, the mail route's retry,
 * `seeyourai migrate`): an exclusive lock file holding the pid. A lock whose process is gone, or that is
 * older than ten minutes, is from a run that died and is taken over. Waits up to `waitMs` for another run.
 */
export async function withMigrationLock<T>(home: string, fn: () => Promise<T>, o: { waitMs?: number; pause?: (ms: number) => Promise<void>; now?: () => number } = {}): Promise<T> {
  const file = migrationLockFile(home)
  const now = o.now ?? Date.now
  const pause = o.pause ?? (ms => new Promise<void>(r => setTimeout(r, ms)))
  const until = now() + (o.waitMs ?? 60_000)
  for (;;) {
    try {
      const h = await open(file, 'wx')
      await h.writeFile(String(process.pid))
      await h.close()
      break
    } catch (e) {
      // No home yet: nothing on disk for two runs to fight over.
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return fn()
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
    const pid = Number((await readFile(file, 'utf8').catch(() => '')).trim())
    const age = now() - ((await stat(file).catch(() => null))?.mtimeMs ?? 0)
    if (!(pid > 0) || !alive(pid) || age > STALE_LOCK_MS) {
      await rm(file, { force: true })
      continue
    }
    if (now() >= until) throw new Error(`another migration run is in progress (pid ${pid}, lock ${file}); try again when it is done`)
    await pause(200)
  }
  try {
    return await fn()
  } finally {
    await rm(file, { force: true })
  }
}

/** Apply every migration not yet recorded, in order; with `dry`, only report. Stops at the first failure. */
export async function runMigrations(
  list: readonly Migration[],
  ctx: MigrationContext,
  o: { dry?: boolean; now?: () => Date; lock?: Parameters<typeof withMigrationLock>[2] } = {},
): Promise<MigrationResult[]> {
  checkMigrations(list)
  // A dry run changes nothing, so it needs no lock.
  if (o.dry) return applyMigrations(list, ctx, o)
  return withMigrationLock(ctx.home, () => applyMigrations(list, ctx, o), o.lock)
}

async function applyMigrations(list: readonly Migration[], ctx: MigrationContext, o: { dry?: boolean; now?: () => Date }): Promise<MigrationResult[]> {
  // Read after the lock is held: a run that just finished elsewhere is seen, and nothing is applied twice.
  const brain = await readBrain(ctx.home)
  const done = new Set(brain.applied.map(a => a.id))
  const results: MigrationResult[] = []
  for (const m of list) {
    if (done.has(m.id)) continue
    if (o.dry) {
      try {
        results.push({ id: m.id, status: 'would-apply', lines: await m.dryRun(ctx) })
      } catch (e) {
        results.push({ id: m.id, status: 'failed', lines: [], error: e instanceof Error ? e.message : String(e) })
        break
      }
      continue
    }
    try {
      const lines = await m.run(ctx)
      brain.applied.push({ id: m.id, at: (o.now ?? (() => new Date()))().toISOString(), version: ctx.version })
      // Recorded only after the migration returned, and one at a time, so a later failure keeps this one.
      await writeFileAtomic(brainFile(ctx.home), JSON.stringify(brain, null, 2) + '\n')
      results.push({ id: m.id, status: 'applied', lines })
    } catch (e) {
      results.push({ id: m.id, status: 'failed', lines: [], error: e instanceof Error ? e.message : String(e) })
      break
    }
  }
  return results
}

/** The lines `seeyourai migrate` prints; exit 1 if any migration failed. */
export function describeResults(results: readonly MigrationResult[], dry: boolean): { lines: string[]; code: number } {
  if (!results.length) return { lines: ['migrations: nothing to do'], code: 0 }
  const lines: string[] = []
  for (const r of results) {
    lines.push(`${r.status === 'applied' ? 'applied' : r.status === 'would-apply' ? 'would apply' : 'FAILED'} ${r.id}${r.error ? `: ${r.error}` : ''}`)
    for (const l of r.lines) lines.push(`  ${l}`)
  }
  const failed = results.some(r => r.status === 'failed')
  if (failed) lines.push('Stopped at the first failure; fix it and run `seeyourai migrate` again. Nothing was deleted.')
  else if (dry) lines.push('Dry run: nothing was changed.')
  return { lines, code: failed ? 1 : 0 }
}
