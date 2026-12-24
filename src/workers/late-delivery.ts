// A WORKER's finished job whose end could not reach the primary (it stalled, slept or the network went): kept here and sent
// again, with growing pauses, for up to LATE_DELIVERY_MS, also after this worker restarts. The primary takes it once, from this
// enrollment with this job's key (job-store.ts finishLate); any answer that says the job is over ends the trying.
//
//   <home>/worker/outbox/<id>.json     what to send: the end report, the job's key, the primary it is for, when, how often tried
//   <home>/worker/outbox/<id>.bundle   the commits, when they did not get away either
//   <home>/worker/outbox/<id>.first.*  the same of an earlier run, once the job was started here again
//
// Commits the primary did not take are never deleted with its refusal: they wait here, unsent, as long as a kept checkout does (that one
// may have made room for a newer one).
//
// The folder is inside <home>/worker, which no job may read (worker-agent.ts jobOffLimits). The job's checkout stays in
// `.kept/` as before, until the commits are confirmed delivered; a refusal leaves it there. Each entry names the enrollment it
// belongs to (lateEnrollment: the primary's address and this worker's token there); one for any other is deleted unsent.

import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { JOB_ID_RE, KEPT_DAYS, LATE_DELIVERY_MS } from './job-store.ts'

export const outboxDir = (home: string): string => join(home, 'worker', 'outbox')
/** `name`: the job's id, or `<id>.first`. */
const entryFile = (home: string, name: string) => join(outboxDir(home), `${name}.json`)
export const outboxBundle = (home: string, name: string): string => join(outboxDir(home), `${name}.bundle`)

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
  /** The primary refused it: not sent again, kept only for commits it never took. */
  refused?: true
}
/** An entry with the name of its files. */
type Kept = LateEntry & { name: string }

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

const ENTRY_RE = /^((j-[a-z0-9]+)(?:\.first)?)\.json$/
const BUNDLE_RE = /^((j-[a-z0-9]+)(?:\.first)?)\.bundle$/
/** A write torn half-way (core/atomic-write.ts names its temp file so). */
const TEMP_RE = /^\.j-[a-z0-9]+(?:\.first)?\.json\.\d+\.[0-9a-f]+\.tmp$/

/**
 * The kept ends, read and tidied: a file this code makes (by exact name, in this folder only, never through a symlink) that is
 * torn, unreadable or has no entry is deleted once a day old; past OUTBOX_MAX entries or OUTBOX_MAX_BYTES, the oldest go.
 */
async function readEntries(home: string, now: number, log: (l: string) => void): Promise<Kept[]> {
  const dir = outboxDir(home)
  const st = await lstat(dir).catch(() => null)
  if (!st || !st.isDirectory()) return []
  const names = await readdir(dir).catch(() => [] as string[])
  const out: (Kept & { bytes: number })[] = []
  const strays: { name: string; mtime: number; of?: string }[] = []
  for (const n of names) {
    const m = ENTRY_RE.exec(n)
    if (!m) {
      const b = BUNDLE_RE.exec(n)
      if (b || TEMP_RE.test(n)) {
        const s = await lstat(join(dir, n)).catch(() => null)
        if (s) strays.push({ name: n, mtime: s.mtimeMs, ...(b && s.isFile() ? { of: b[1]! } : {}) })
      }
      continue
    }
    const s = await lstat(join(dir, n)).catch(() => null)
    if (!s) continue
    try {
      if (!JOB_ID_RE.test(m[2]!)) throw new Error('bad id')
      const e = JSON.parse((await readPlain(join(dir, n))).toString('utf8')) as LateEntry
      if (!e || e.id !== m[2] || typeof e.jobKey !== 'string' || typeof e.enrollment !== 'string' || typeof e.at !== 'number' || !e.body || typeof e.body !== 'object') throw new Error('not an entry')
      out.push({ ...e, name: m[1]!, tries: Number(e.tries) || 0, nextAt: Number(e.nextAt) || 0, bytes: s.size })
    } catch {
      strays.push({ name: n, mtime: s.mtimeMs })
    }
  }
  // A bundle belongs to an entry that still waits to send it; anything else this code made, once a day old, goes.
  for (const x of strays) {
    const owner = x.of ? out.find(e => e.name === x.of && e.bundle && !e.bundle.sent) : undefined
    if (owner) { owner.bytes += (await lstat(join(dir, x.name)).catch(() => null))?.size ?? 0; continue }
    if (now - x.mtime > LATE_DELIVERY_MS) await rm(join(dir, x.name), { force: true }).catch(() => {})
  }
  // What is refused already makes room first.
  out.sort((a, b) => Number(!!b.refused) - Number(!!a.refused) || a.at - b.at)
  let bytes = out.reduce((n, e) => n + e.bytes, 0)
  while (out.length > OUTBOX_MAX || (out.length && bytes > OUTBOX_MAX_BYTES)) {
    const e = out.shift()!
    bytes -= e.bytes
    log(`job ${e.id}: its kept end was dropped${e.refused ? '' : ' unsent'}: the outbox holds at most ${OUTBOX_MAX} ends and ${OUTBOX_MAX_BYTES / 1024 / 1024} MB (a kept checkout stays in .kept)`)
    await drop(home, e.name)
  }
  return out.map(({ bytes: _b, ...e }) => e)
}

const drop = async (home: string, name: string) => {
  await rm(entryFile(home, name), { force: true }).catch(() => {})
  await rm(outboxBundle(home, name), { force: true }).catch(() => {})
}
const write = (home: string, { name, ...e }: Kept) => writeFileAtomic(entryFile(home, name), `${JSON.stringify(e)}\n`, { mode: 0o600 })
const readEntry = async (home: string, name: string): Promise<LateEntry | null> => readPlain(entryFile(home, name)).then(b => JSON.parse(b.toString('utf8')) as LateEntry).catch(() => null)
/** Is this entry still the one that lies there? The job may have been started here again while it was sent (asideLate). */
const stillIt = async (home: string, e: Kept): Promise<boolean> => (await readEntry(home, e.name))?.jobKey === e.jobKey

/**
 * This job is started here again: the end an earlier run of it kept must not stand where the new run's would go. Commits the primary does
 * not have are put aside, to be sent as that run's; an end alone is worth nothing any more. True when something was put aside.
 */
export async function asideLate(home: string, id: string): Promise<boolean> {
  if (!JOB_ID_RE.test(id)) return false
  const e = await readEntry(home, id)
  if (!e?.bundle || e.bundle.sent) { await drop(home, id); return false }
  // The entry last: without it nothing is sent, and one that is gone where it was is not written again.
  await rename(outboxBundle(home, id), outboxBundle(home, `${id}.first`)).catch(() => {})
  await rename(entryFile(home, id), entryFile(home, `${id}.first`)).catch(() => {})
  return true
}

/** Does no kept end wait to be sent? Not known is no. */
export async function nothingLate(home: string): Promise<boolean> {
  const names = await readdir(outboxDir(home)).catch((e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? [] : null))
  if (!names) return false
  for (const n of names) {
    const m = ENTRY_RE.exec(n)
    if (m && !(await readEntry(home, m[1]!))?.refused) return false
  }
  return true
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
      await drop(o.home, e.name)
      continue
    }
    if (e.refused) {
      if (o.now() - e.at > KEPT_DAYS * 24 * 3600_000) await drop(o.home, e.name)
      continue
    }
    if (o.now() - e.at > LATE_DELIVERY_MS) {
      o.log(`job ${e.id}: its end could not be delivered in ${LATE_DELIVERY_MS / 3600_000} h; given up (a kept checkout stays in .kept)`)
      await drop(o.home, e.name)
      continue
    }
    if (e.nextAt > o.now() && !o.all) { next = Math.min(next ?? e.nextAt, e.nextAt); continue }
    let answer: LateAnswer = 'ok'
    let data: Buffer | null = null
    if (e.bundle && !e.bundle.sent) {
      data = await readPlain(outboxBundle(o.home, e.name)).catch(() => null)
      answer = data ? await o.send.bundle(e, data).catch(() => 'retry' as const) : 'over'
      // Put aside meanwhile: it is sent from there, and the primary says that it has them.
      if (!await stillIt(o.home, e)) { next = o.now(); continue }
      if (answer === 'ok') {
        e = { ...e, bundle: { ...e.bundle!, sent: true } }
        await write(o.home, e)
        await rm(outboxBundle(o.home, e.name), { force: true }).catch(() => {})
      }
    }
    if (answer === 'ok') {
      answer = await o.send.finish(e).catch(() => 'retry' as const)
      if (!await stillIt(o.home, e)) continue
    }
    if (answer === 'ok') {
      o.log(`job ${e.id}: its end was delivered late, after a lost connection${e.bundle ? `, with ${e.bundle.commits} commit(s)` : ''}`)
      await drop(o.home, e.name)
      // A checkout kept under this id now may be the newer run's. And files that did not come back are nowhere but in the checkout.
      const filesStay = Array.isArray(e.body.filesLeft) && e.body.filesLeft.length > 0
      if (e.name === e.id) await o.delivered(e.id, !!e.bundle?.sent && !e.bundle.keep && !filesStay).catch(() => {})
      continue
    }
    if (answer === 'revoked') {
      // Revoked: nothing kept is sent anywhere any more.
      o.log(`job ${e.id}: the primary says this worker was revoked; every kept end is deleted unsent (kept checkouts stay in .kept)`)
      await dropAllLate(o.home)
      return null
    }
    if (answer === 'over') {
      const left = !!data && !e.bundle?.sent
      o.log(`job ${e.id}: the primary refused its late end (the job is over); not sent again (a kept checkout stays in .kept${left ? `, and its commits in ${outboxBundle(o.home, e.name)}, for ${KEPT_DAYS} days` : ''})`)
      if (left) { await write(o.home, { ...e, refused: true }); continue }
      await drop(o.home, e.name)
      continue
    }
    const tries = e.tries + 1
    const at = o.now() + lateWait(tries)
    if (tries === 1) o.log(`job ${e.id}: its end did not reach the primary; it is kept and sent again, with growing pauses, for up to ${LATE_DELIVERY_MS / 3600_000} h`)
    await write(o.home, { ...e, tries, nextAt: at })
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
