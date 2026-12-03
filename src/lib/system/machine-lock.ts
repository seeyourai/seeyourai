// A machine-wide mutex for a job that must never run twice at once.
//
// Held as an EXCLUSIVE SQLite transaction on a lock file, i.e. an OS-level file
// lock. The kernel drops it when the holder exits, crashes or is SIGKILLed, so
// there is no stale lock to detect, no pid to compare and no race in stealing
// one — the failure mode of mkdir/pid-file locks.

import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

/** Kept here: a handle that nobody refers to any more is collected, and the lock goes with it. */
const holding = new Set<Database>()

/** Take the lock, or null when another process (or this one) holds it. Returns the release function. */
export function tryMachineLock(path: string): (() => void) | null {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const db = new Database(path, { create: true })
  try {
    db.exec('PRAGMA busy_timeout = 0')
    db.exec('BEGIN EXCLUSIVE')
  } catch (err) {
    db.close()
    if (/locked|busy/i.test(String(err))) return null
    throw err
  }
  holding.add(db)
  return () => {
    if (!holding.delete(db)) return
    try {
      db.exec('ROLLBACK')
    } finally {
      db.close()
    }
  }
}

const queues = new Map<string, Promise<unknown>>()

/**
 * Run `fn` while holding the lock, waiting for it. In this process the callers
 * queue; only the one in front waits for other processes, and gives up after
 * `waitMs` rather than going on without it.
 */
export function withMachineLock<T>(path: string, fn: () => Promise<T>, waitMs = 10_000): Promise<T> {
  const mine = (queues.get(path) ?? Promise.resolve()).then(async () => {
    const until = performance.now() + waitMs
    let release = tryMachineLock(path)
    while (!release) {
      if (performance.now() > until) throw new Error(`${path} is held by another process; try again`)
      await new Promise(r => setTimeout(r, 5 + Math.random() * 15))
      release = tryMachineLock(path)
    }
    try { return await fn() } finally { release() }
  })
  const done = mine.then(() => {}, () => {}).then(() => { if (queues.get(path) === done) queues.delete(path) })
  queues.set(path, done)
  return mine
}

/** Is it held right now? Looked at as a reader, so lookers do not see each other as a holder. */
export function machineLockHeld(path: string): boolean {
  let db: Database | undefined
  try {
    db = new Database(path, { readwrite: true })
    db.exec('PRAGMA busy_timeout = 0')
    db.query('SELECT name FROM sqlite_master').all()
    return false
  } catch (err) {
    return /locked|busy/i.test(String(err)) // no file: nobody holds it
  } finally {
    db?.close()
  }
}

/** Is it free right now? A probe only: the answer can change before it is used. */
export function machineLockFree(path: string): boolean {
  const release = tryMachineLock(path)
  release?.()
  return release !== null
}
