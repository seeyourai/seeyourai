// Which job records are in a jobs folder. The folder holds several files per job, thousands on a computer in use for
// weeks, and many things ask for the names several times a second, so they are kept while the folder is the same one.
//
//   const ids = await jobRecordIds(jobsDir(home))   // ['j-…', …] in the folder's order; the same array while nothing changed
//
// The rule: a record that exists when somebody asks is never missing from the answer. Nothing here reads a record.

import { readdir, stat } from 'node:fs/promises'
import { JOB_ID_RE } from './job-store.ts'

/**
 * How long ago a folder must have changed for a listing to be kept: a second change this soon could carry the same time.
 * Linux stamps files with a clock that moves every 1 to 10 ms.
 */
export const SETTLED_MS = 50
/** The same where the time is a whole number of milliseconds: a file system that keeps seconds, or every other second. */
export const SETTLED_COARSE_MS = 3_000

export interface FolderStat { dev: bigint; ino: bigint; ctimeNs: bigint; mtimeNs: bigint }
interface Kept { at: FolderStat; /** Old enough when it was listed that a later change shows in its time. */ settled: boolean; /** When the look began (the monotonic clock). */ began: number; ids: readonly string[] }

export interface JobIdsDeps {
  stat?: (dir: string) => Promise<FolderStat>
  list?: (dir: string) => Promise<string[]>
  now?: () => number
}

export const sameFolder = (a: FolderStat, b: FolderStat): boolean => a.ino === b.ino && a.dev === b.dev && a.ctimeNs === b.ctimeNs && a.mtimeNs === b.mtimeNs
/** The folder's own stamp: another one after any file was made, renamed or removed in it. */
export const lookAtFolder = (dir: string): Promise<FolderStat> => stat(dir, { bigint: true })
/** Did it last change so long ago that a later change shows in its time? */
export const folderSettled = (at: FolderStat, clock = Date.now()): boolean =>
  clock - Number(at.ctimeNs / 1_000_000n) >= (at.ctimeNs % 1_000_000n === 0n ? SETTLED_COARSE_MS : SETTLED_MS)
const sameIds = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, i) => id === b[i])

/** The kept names of every folder asked about. The program shares one (below); a test makes its own, with its own file system. */
export function createJobIds(d: JobIdsDeps = {}) {
  const look = d.stat ?? lookAtFolder
  const list = d.list ?? ((dir: string) => readdir(dir))
  const now = d.now ?? Date.now
  const kept = new Map<string, Kept>()
  /** When this program last wrote a record the kept names did not have. */
  const added = new Map<string, number>()
  return {
    /**
     * The ids of the records in this folder, [] when it is not there. `since` (performance.now()): when the caller asked, if it
     * then waited its turn; a listing begun after that answers it too, so callers that asked together cost one listing.
     */
    async ids(dir: string, o: { since?: number } = {}): Promise<readonly string[]> {
      const had = kept.get(dir)
      if (had && o.since !== undefined && had.began > o.since && had.began > (added.get(dir) ?? -1)) return had.ids
      const began = performance.now()
      const clock = now()
      // Looked at BEFORE listing: a change in between leaves a newer folder than the one remembered, which is listed next time.
      const at = await look(dir).catch(() => null)
      if (!at) { kept.delete(dir); return [] }
      if (had?.settled && sameFolder(had.at, at)) return had.ids
      const names = await list(dir).catch(() => null)
      if (!names) { kept.delete(dir); return [] }
      let ids: readonly string[] = names.filter(n => n.endsWith('.json')).map(n => n.slice(0, -5)).filter(id => JOB_ID_RE.test(id))
      // A record written again changes the folder and not the names: the same array says so.
      if (had && sameIds(had.ids, ids)) ids = had.ids
      kept.set(dir, { at, settled: folderSettled(at, clock), began, ids })
      return ids
    },
    /** This program wrote this record: one the kept names lack is not left out for a caller that asked before (`since`). */
    wrote(dir: string, id: string): void {
      if (!kept.get(dir)?.ids.includes(id)) added.set(dir, performance.now())
    },
  }
}

const shared = createJobIds()
export const jobRecordIds = shared.ids
export const jobRecordWritten = shared.wrote
