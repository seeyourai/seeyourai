// A WORKER's finished job whose end could not reach the primary (it stalled, slept or the network went): kept here and sent
// again, with growing pauses, for up to LATE_DELIVERY_MS, also after this worker restarts. The primary takes it once, from this
// enrollment with this job's key (job-store.ts finishLate); any answer that says the job is over ends the trying.
//
//   <home>/worker/outbox/<id>.json     what to send: the end report, the job's key, the primary it is for, when, how often tried
//   <home>/worker/outbox/<id>.bundle   the commits, when they did not get away either
//
// The folder is inside <home>/worker, which no job may read (worker-agent.ts jobOffLimits). The job's checkout stays in
// `.kept/` as before, until the commits are confirmed delivered; a refusal leaves it there. Each entry names the enrollment it
// belongs to (lateEnrollment: the primary's address and this worker's token there); one for any other is deleted unsent.

import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { JOB_ID_RE, LATE_DELIVERY_MS } from './job-store.ts'

export const outboxDir = (home: string): string => join(home, 'worker', 'outbox')
const entryFile = (home: string, id: string) => join(outboxDir(home), `${id}.json`)
export const outboxBundle = (home: string, id: string): string => join(outboxDir(home), `${id}.bundle`)

/** The first pause after a failed try, doubling to at most LATE_MAX_WAIT_MS. */
export const LATE_FIRST_WAIT_MS = 15_000
export const LATE_MAX_WAIT_MS = 30 * 60_000
export const lateWait = (tries: number): number => Math.min(LATE_MAX_WAIT_MS, LATE_FIRST_WAIT_MS * 2 ** Math.max(0, Math.min(20, tries - 1)))

/** At most this many ends wait, and this many bytes in all (oldest go first): a worker that cannot reach its primary for a day fills nothing. */
export const OUTBOX_MAX = 20
export const OUTBOX_MAX_BYTES = 500 * 1024 * 1024

/** Which primary and enrollment a kept end belongs to: a digest of the primary's address and this worker's token there. */
export const lateEnrollment = (p: { url: string; token: string }): string => createHash('sha256').update(`${p.url}\n${p.token}`).digest('hex')

export interface LateEntry {
  id: string
  jobKey: string
  /** lateEnrollment() of the primary the job came from: sent only while it is still the one joined. */
  enrollment: string
  /** When the job ended here (ms): it is tried until LATE_DELIVERY_MS after this. */
  at: number
  /** The end report, exactly as it would have been sent. */
  body: Record<string, unknown>
  /** Commits waiting in `<id>.bundle`; `sent` once the primary took them. */
  bundle?: { commits: number; /** The kept checkout holds more than these commits (what the job had not committed): it stays. */ keep?: true; sent?: true }
  tries: number
  nextAt: number
}

/** What the primary made of one call: taken; over (any refusal: the job is not this worker's to end any more); try again later; this worker was revoked. */
export type LateAnswer = 'ok' | 'over' | 'retry' | 'revoked'

export interface LateSender {
  bundle(e: LateEntry, data: Buffer): Promise<LateAnswer>
  finish(e: LateEntry): Promise<LateAnswer>
}

/** Keep a job's end to send later. `bundleFile`: the commits, moved (not copied) into the outbox. */
export async function keepForLater(home: string, e: Omit<LateEntry, 'tries' | 'nextAt'>, bundleFile?: string): Promise<void> {
  if (!JOB_ID_RE.test(e.id)) throw new Error('bad job id')
  await mkdir(outboxDir(home), { recursive: true, mode: 0o700 })
  if (bundleFile) await rename(bundleFile, outboxBundle(home, e.id))
  await writeFileAtomic(entryFile(home, e.id), `${JSON.stringify({ ...e, tries: 0, nextAt: e.at } satisfies LateEntry)}\n`, { mode: 0o600 })
}

/** A file read without following a symlink (the outbox is only ever plain files this code made). */
async function readPlain(path: string): Promise<Buffer> {
  const fh = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    if (!(await fh.stat()).isFile()) throw new Error('not a plain file')
    return await fh.readFile()
  } finally { await fh.close() }
}

const ENTRY_RE = /^(j-[a-z0-9]+)\.json$/
const BUNDLE_RE = /^(j-[a-z0-9]+)\.bundle$/
/** A write torn half-way (core/atomic-write.ts names its temp file so). */
const TEMP_RE = /^\.j-[a-z0-9]+\.json\.\d+\.[0-9a-f]+\.tmp$/

/**
 * The kept ends, read and tidied: a file this code makes (by exact name, in this folder only, never through a symlink) that is
 * torn, unreadable or has no entry is deleted once a day old; past OUTBOX_MAX entries or OUTBOX_MAX_BYTES, the oldest go.
 */
async function readEntries(home: string, now: number, log: (l: string) => void): Promise<LateEntry[]> {
  const dir = outboxDir(home)
  const st = await lstat(dir).catch(() => null)
  if (!st || !st.isDirectory()) return []
  const names = await readdir(dir).catch(() => [] as string[])
  const out: (LateEntry & { bytes: number })[] = []
  const strays: { name: string; mtime: number; id?: string }[] = []
  for (const n of names) {
    const m = ENTRY_RE.exec(n)
    if (!m) {
      const b = BUNDLE_RE.exec(n)
      if (b || TEMP_RE.test(n)) {
        const s = await lstat(join(dir, n)).catch(() => null)
        if (s) strays.push({ name: n, mtime: s.mtimeMs, ...(b && s.isFile() ? { id: b[1]! } : {}) })
      }
      continue
    }
    const s = await lstat(join(dir, n)).catch(() => null)
    if (!s) continue
    try {
      if (!JOB_ID_RE.test(m[1]!)) throw new Error('bad id')
      const e = JSON.parse((await readPlain(join(dir, n))).toString('utf8')) as LateEntry
      if (!e || e.id !== m[1] || typeof e.jobKey !== 'string' || typeof e.enrollment !== 'string' || typeof e.at !== 'number' || !e.body || typeof e.body !== 'object') throw new Error('not an entry')
      out.push({ ...e, tries: Number(e.tries) || 0, nextAt: Number(e.nextAt) || 0, bytes: s.size })
    } catch {
      strays.push({ name: n, mtime: s.mtimeMs })
    }
  }
  // A bundle belongs to an entry that still waits to send it; anything else this code made, once a day old, goes.
  for (const x of strays) {
    const owner = x.id ? out.find(e => e.id === x.id && e.bundle && !e.bundle.sent) : undefined
    if (owner) { owner.bytes += (await lstat(join(dir, x.name)).catch(() => null))?.size ?? 0; continue }
    if (now - x.mtime > LATE_DELIVERY_MS) await rm(join(dir, x.name), { force: true }).catch(() => {})
  }
  out.sort((a, b) => a.at - b.at)
  let bytes = out.reduce((n, e) => n + e.bytes, 0)
  while (out.length > OUTBOX_MAX || (out.length && bytes > OUTBOX_MAX_BYTES)) {
    const e = out.shift()!
    bytes -= e.bytes
    log(`job ${e.id}: its kept end was dropped unsent: the outbox holds at most ${OUTBOX_MAX} ends and ${OUTBOX_MAX_BYTES / 1024 / 1024} MB (a kept checkout stays in .kept)`)
    await drop(home, e.id)
  }
  return out.map(({ bytes: _b, ...e }) => e)
}

const drop = async (home: string, id: string) => {
  await rm(entryFile(home, id), { force: true }).catch(() => {})
  await rm(outboxBundle(home, id), { force: true }).catch(() => {})
}

/** This job is started here again: the end an earlier run of it kept is refused by now, and must not stand where the new run's would go. */
export async function dropLate(home: string, id: string): Promise<void> {
  if (JOB_ID_RE.test(id)) await drop(home, id)
}

/** Nothing kept here is sent any more (the worker was paused, resumed, revoked, left or joined): the entries go, the checkouts in `.kept/` stay. */
export async function dropAllLate(home: string): Promise<void> {
  await rm(outboxDir(home), { recursive: true, force: true }).catch(() => {})
}

/**
 * Try every kept end that is due: its commits first (when they did not get away), then the end report. Returns when the next
 * one is due (ms), or null when nothing is kept. `all`: also those that are not due yet (the primary has just answered again: it gives
 * a job away ten minutes after it last heard from this worker). `delivered(id, withCommits)` runs once the primary took the end;
 * `withCommits`: all of its work is there, and the kept checkout is not needed any more.
 */
export async function deliverLate(o: { home: string; /** lateEnrollment() of the primary joined now. */ enrollment: string; send: LateSender; now: () => number; all?: boolean; log: (l: string) => void; delivered: (id: string, withCommits: boolean) => Promise<void> }): Promise<number | null> {
  let next: number | null = null
  for (const e0 of await readEntries(o.home, o.now(), o.log)) {
    let e = e0
    // Kept for another primary, or for an enrollment since left: its commits, result and key never go anywhere else.
    if (e.enrollment !== o.enrollment) {
      o.log(`job ${e.id}: its kept end belongs to a primary this worker has left; deleted unsent (a kept checkout stays in .kept)`)
      await drop(o.home, e.id)
      continue
    }
    if (o.now() - e.at > LATE_DELIVERY_MS) {
      o.log(`job ${e.id}: its end could not be delivered in ${LATE_DELIVERY_MS / 3600_000} h; given up (a kept checkout stays in .kept)`)
      await drop(o.home, e.id)
      continue
    }
    if (e.nextAt > o.now() && !o.all) { next = Math.min(next ?? e.nextAt, e.nextAt); continue }
    let answer: LateAnswer = 'ok'
    if (e.bundle && !e.bundle.sent) {
      const data = await readPlain(outboxBundle(o.home, e.id)).catch(() => null)
      answer = data ? await o.send.bundle(e, data).catch(() => 'retry' as const) : 'over'
      if (answer === 'ok') {
        e = { ...e, bundle: { ...e.bundle, sent: true } }
        await writeFileAtomic(entryFile(o.home, e.id), `${JSON.stringify(e)}\n`, { mode: 0o600 })
        await rm(outboxBundle(o.home, e.id), { force: true }).catch(() => {})
      }
    }
    if (answer === 'ok') answer = await o.send.finish(e).catch(() => 'retry' as const)
    if (answer === 'ok') {
      o.log(`job ${e.id}: its end was delivered late, after a lost connection${e.bundle ? `, with ${e.bundle.commits} commit(s)` : ''}`)
      await drop(o.home, e.id)
      await o.delivered(e.id, !!e.bundle?.sent && !e.bundle.keep).catch(() => {})
      continue
    }
    if (answer === 'revoked') {
      // Revoked: nothing kept is sent anywhere any more.
      o.log(`job ${e.id}: the primary says this worker was revoked; every kept end is deleted unsent (kept checkouts stay in .kept)`)
      await dropAllLate(o.home)
      return null
    }
    if (answer === 'over') {
      o.log(`job ${e.id}: the primary refused its late end (the job is over); not sent again (a kept checkout stays in .kept)`)
      await drop(o.home, e.id)
      continue
    }
    const tries = e.tries + 1
    const at = o.now() + lateWait(tries)
    if (tries === 1) o.log(`job ${e.id}: its end did not reach the primary; it is kept and sent again, with growing pauses, for up to ${LATE_DELIVERY_MS / 3600_000} h`)
    await writeFileAtomic(entryFile(o.home, e.id), `${JSON.stringify({ ...e, tries, nextAt: at })}\n`, { mode: 0o600 })
    next = Math.min(next ?? at, at)
  }
  return next
}

/** What an HTTP answer to a late call means (a 401 is judged by the caller, who knows the refusal words). */
export function lateAnswerOf(status: number, step: 'bundle' | 'finish'): LateAnswer {
  if (status >= 200 && status < 300) return 'ok'
  // The commits were already taken (an answer lost on the way): go on to the end report.
  if (step === 'bundle' && status === 409) return 'ok'
  if (status === 408 || status === 429 || status >= 500) return 'retry'
  return 'over'
}
