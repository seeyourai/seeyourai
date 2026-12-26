// The job records of a jobs folder, as last read. A computer in use for weeks keeps thousands, and the sweep, the workers' requests
// and every open page go through them all the time. Kept whole they were hundreds of megabytes, and a look at each file for every
// list was most of what an idle service did. So:
//
//   const records = jobRecords(jobsDir(home))   // one per folder in this program
//   await records.all()                         // every record, in the folder's order; an ended job's WITHOUT its long parts
//   await records.all({ fresh: true })          // the same, each file looked at now: for what may be decided once only (a landing)
//   await records.unfinished()                  // the jobs that have not ended, whole; no look at those known to have
//   await records.one(id)                       // this job as its file is now, whole; undefined = no file, null = damaged
//   await records.whole(listed)                 // these, with their long parts read from their files
//   await records.write(id, () => …)            // this program's own change of a record
//
// The rules: an open or unknown job's file is looked at every time. An ended one's is looked at when the folder says that something
// else than `write` changed it (every program puts a record in place with a rename, which does), and every ENDED_LOOK_MS whatever it
// says (a file edited in place). A file is read again only when it is another one than last time. The objects are shared: never change one.

import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { folderSettled, type FolderStat, jobRecordIds, jobRecordWritten, lookAtFolder, sameFolder } from './job-ids.ts'
import { isFinal, type Job } from './job-store.ts'

/** How long the files of ended jobs may go without a look while nothing else changed their folder. */
export const ENDED_LOOK_MS = 30_000
/** How many files are looked at, and read, at once: all of them together is every record's text in memory at the same time. */
const AT_ONCE = 64
/** Of the prompt, how much of each line that can be the job's title (job-lines.ts titleOf) is kept. */
const LINE_KEPT = 400

/** Under `bun test` a kept record is frozen, so code that changes one in place (and so the next reader's copy) fails loudly there. */
const FREEZE = process.env.NODE_ENV === 'test'
function sealed<T>(v: T): T {
  if (!FREEZE || v === null || typeof v !== 'object' || Object.isFrozen(v)) return v
  for (const x of Object.values(v as object)) sealed(x)
  return Object.freeze(v)
}

/** On a record whose long parts are only in its file. It goes along when the record is copied (`{ ...job }`) and is never written down. */
const SHORT = Symbol('the long parts are in the file')
export const isShort = (j: Job): boolean => (j as { [SHORT]?: true })[SHORT] === true

/** A copy that does not hold on to the text it was cut from. */
const copied = (s: string): string => Buffer.from(s).toString()

/** The lines a title can come from: the first one, and the first that is not a standing instruction. */
function titleLines(prompt: string): string {
  const lines = prompt.split('\n').map(l => l.trim()).filter(Boolean)
  const first = lines.findIndex(l => !/^build [A-Z]+-\d+\b/i.test(l) && !/^commit on the job branch/i.test(l))
  return copied([...(first > 0 ? [lines[0]!] : []), lines[Math.max(0, first)] ?? ''].map(l => l.slice(0, LINE_KEPT)).join('\n'))
}

/** An ended job as lists need it. A reviewer keeps its words: landings are decided by them (job-helper.ts helperVerdict). */
export function shortRecord(j: Job): Job {
  if (isShort(j)) return j
  const { prompt, result, doneCall, package: pkg, ...rest } = j
  const { manifest: _m, ...pack } = pkg ?? {} as NonNullable<Job['package']>
  return {
    ...rest, prompt: titleLines(prompt ?? ''), ...(pkg ? { package: pack as NonNullable<Job['package']> } : {}),
    ...(j.helper ? { ...(result !== undefined ? { result } : {}), ...(doneCall ? { doneCall } : {}) } : doneCall ? { doneCall: { ...doneCall, summary: '' } } : {}),
    [SHORT]: true,
  } as Job
}

/** `j` (a short record, maybe with changes) as it is to be written: what it lacks comes from the record as it is on disk. */
export function withLongParts(j: Job, disk: Job | null): Job {
  if (!disk) throw new Error(`job ${j.id}: its record cannot be read, so it was not written over`)
  const { [SHORT]: _s, ...rest } = j as Job & { [SHORT]?: true }
  return { ...rest, prompt: disk.prompt, ...(disk.result !== undefined ? { result: disk.result } : {}), ...(disk.doneCall ? { doneCall: disk.doneCall } : {}), ...(disk.package ? { package: disk.package } : {}) }
}

/** Ended, and nothing more to say to its card or its owner: only lists ask for it now. */
const settled = (j: Job): boolean => isFinal(j.status) && !(j.card && !j.card.closed) && !['due', 'held', 'sending'].includes(j.notice?.state ?? '')

export interface FileStamp { ino: number; size: number; ctimeMs: number; mtimeMs: number }
interface Kept extends FileStamp { job: Job | null }
const sameFile = (a: FileStamp, b: FileStamp): boolean => a.ino === b.ino && a.size === b.size && a.ctimeMs === b.ctimeMs && a.mtimeMs === b.mtimeMs

export function createJobRecords(dir: string, o: { stat?: (path: string) => Promise<FileStamp> } = {}) {
  const look = o.stat ?? ((path: string) => stat(path))
  const file = (id: string) => join(dir, `${id}.json`)
  const kept = new Map<string, Kept>()
  /** The last look at every file: the folder as it was then, changed since only by `write`. */
  let looked: { at: FolderStat; began: number } | null = null
  /** Of the names last listed (the same array while they are the same, job-ids.ts), those not known to have ended. */
  let open: { ids: readonly string[]; maybe: Set<string> } | null = null
  let turn: Promise<unknown> = Promise.resolve()
  /** How often `write` touched a record: what was read across a change of it is not kept, as an ended one would not be looked at again soon. */
  const changes = new Map<string, number>()

  const endedHere = (id: string): boolean => { const j = kept.get(id)?.job; return !!j && isFinal(j.status) }
  const changed = (id: string): void => { changes.set(id, (changes.get(id) ?? 0) + 1); forget(id) }
  const forget = (id: string): void => { kept.delete(id); open?.maybe.add(id) }
  const keep = (id: string, k: Kept): void => { kept.set(id, k); if (endedHere(id)) open?.maybe.delete(id); else open?.maybe.add(id) }
  /** The ids not known to have ended: gone through once for each listing, not at every worker's request. */
  const maybeOpen = (ids: readonly string[]): string[] => {
    if (open?.ids !== ids) open = { ids, maybe: new Set(ids.filter(id => !endedHere(id))) }
    return [...open.maybe]
  }

  /** The record as its file is now. `whole`: with its long parts, read again if they are not kept. */
  const read = async (id: string, whole: boolean): Promise<Job | null | undefined> => {
    const before = changes.get(id)
    // Looked at BEFORE reading: a write in between leaves a newer file than the one remembered, which is read next time.
    const st = await look(file(id)).catch(() => null)
    if (!st) { forget(id); return undefined }
    const had = kept.get(id)
    const same = !!had && sameFile(had, st)
    if (same && !(whole && had.job && isShort(had.job))) return had.job
    const text = await readFile(file(id), 'utf8').catch(() => null)
    if (text === null) { forget(id); return undefined }
    let job: Job | null = null
    try { job = JSON.parse(text) as Job } catch { /* torn or damaged: read again once it changes */ }
    if (whole && same) return sealed(job)
    const short = job && sealed(settled(job) ? shortRecord(job) : job)
    if (changes.get(id) === before) keep(id, { ino: st.ino, size: st.size, ctimeMs: st.ctimeMs, mtimeMs: st.mtimeMs, job: short })
    return whole ? sealed(job) : short
  }
  const readAll = async (ids: readonly string[], whole = false): Promise<(Job | null | undefined)[]> => {
    const out: (Job | null | undefined)[] = []
    for (let i = 0; i < ids.length; i += AT_ONCE) out.push(...await Promise.all(ids.slice(i, i + AT_ONCE).map(id => read(id, whole))))
    return out
  }

  const lookAtAll = async (fresh: boolean): Promise<Job[]> => {
    const began = performance.now()
    const clock = Date.now()
    // Before the files: what changes after this shows in the folder the next time.
    const at = await lookAtFolder(dir).catch(() => null)
    const ids = await jobRecordIds(dir)
    const asKept = !fresh && !!at && !!looked && sameFolder(looked.at, at) && began - looked.began < ENDED_LOOK_MS
    // Taken together, before anything is waited for: one that is written meanwhile is in one of the two.
    const again = asKept ? maybeOpen(ids) : ids
    const found = new Map<string, Job>()
    if (asKept) for (const id of ids) if (endedHere(id)) found.set(id, kept.get(id)!.job!)
    ;(await readAll(again)).forEach((j, i) => { if (j) found.set(again[i]!, j) })
    if (!asKept) {
      looked = at && folderSettled(at, clock) ? { at, began } : null
      if (kept.size > ids.length) { const there = new Set(ids); for (const id of kept.keys()) if (!there.has(id)) forget(id) }
    }
    return ids.flatMap(id => found.get(id) ?? [])
  }

  return {
    /** One look at a time: those asked for together each see the files as they are, and only the first pays for it. */
    all(o: { fresh?: boolean } = {}): Promise<Job[]> {
      const run = turn.then(() => lookAtAll(o.fresh === true))
      turn = run.catch(() => {})
      return run
    },
    /** `since`: when it was asked for, by a caller that waited its turn (job-ids.ts). */
    async unfinished(since?: number): Promise<Job[]> {
      const ids = await jobRecordIds(dir, since !== undefined ? { since } : {})
      return (await readAll(maybeOpen(ids))).filter((j): j is Job => !!j && !isFinal(j.status))
    },
    one: (id: string): Promise<Job | null | undefined> => read(id, true),
    /** These jobs as lists have them, each looked at. */
    some: async (ids: readonly string[]): Promise<Job[]> => (await readAll(ids)).filter((j): j is Job => !!j),
    async whole(listed: readonly Job[]): Promise<Job[]> {
      const found = new Map((await readAll(listed.filter(isShort).map(j => j.id), true)).flatMap(j => (j ? [[j.id, j] as const] : [])))
      // One that went away meanwhile, or cannot be read, is left out: cut short it is never handed on as whole.
      return listed.flatMap(j => found.get(j.id) ?? (isShort(j) ? [] : [j]))
    },
    /** `change` puts the record in place or takes it away: what is kept of it is forgotten, and the other ended jobs need no look for it. */
    async write(id: string, change: () => Promise<unknown>): Promise<void> {
      const known = looked
      const before = known && await lookAtFolder(dir).catch(() => null)
      changed(id)
      try { await change() } finally {
        // Again: a read during the write may have remembered the record as it was.
        changed(id)
        jobRecordWritten(dir, id)
      }
      if (!known || !before || !sameFolder(known.at, before)) return
      const at = await lookAtFolder(dir).catch(() => null)
      if (at && looked === known) looked = { at, began: known.began }
    },
  }
}
export type JobRecords = ReturnType<typeof createJobRecords>

const shared = new Map<string, JobRecords>()
/** This program's one memory of a folder's records. */
export function jobRecords(dir: string): JobRecords {
  let r = shared.get(dir)
  if (!r) shared.set(dir, r = createJobRecords(dir))
  return r
}
