// One mailbox, looked at from outside: what waits, what was taken, what could not be delivered. The only code besides
// store.ts that knows the folders: inbox/ (waiting), seen/ and seen/YYYY-MM/ (taken), failed/ (not delivered).

import { existsSync, readdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { seenFiles, seenMonths } from './seen.ts'

export interface Letter {
  /** When it was sent, ISO. */
  ts: string
  /** Its file name: what tells it from every other letter in this mailbox. */
  name: string
  from: string
  subject: string
  body: string
}

export interface Mailbox {
  /** How many letters nobody has taken yet. */
  waiting(): number
  /** Every letter it still holds, taken or not, oldest first. */
  letters(): Letter[]
  /** Was a letter taken after this moment? */
  takenSince(ms: number): boolean
  /** Letters taken since this moment wait again. Returns how many. */
  putBackSince(ms: number): number
  /** When each letter that could not be delivered arrived, newest first. A duplicate is not a lost letter (it was delivered once). */
  failedAt(): number[]
}

/** The most failed letters looked at. */
const FAILED_MAX = 2000

const jsonIn = (dir: string): string[] => {
  try {
    return readdirSync(dir).filter(f => f.endsWith('.json') && !f.startsWith('.'))
  } catch {
    return []
  }
}

const mtime = (path: string): number | null => {
  try {
    return statSync(path).mtimeMs
  } catch {
    return null
  }
}

/** The epoch a mail file's name starts with (the older `<epoch ms>-<id>.json` style), or null. */
export const fileEpoch = (name: string): number | null => {
  const m = /^(\d{10,})-/.exec(name)
  return m ? Number(m[1]) : null
}

const isoOf = (v: unknown): string | null => {
  const ms = typeof v === 'number' ? v : typeof v === 'string' ? (/^\d{10,}$/.test(v.trim()) ? Number(v) : Date.parse(v)) : NaN
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

/** A mail's own time, else when it was received, else the epoch in its name, else the file's time. */
const timeOf = (rec: Record<string, unknown>, name: string, path: string): string =>
  isoOf(rec.ts) ?? isoOf(rec.received) ?? isoOf(fileEpoch(name)) ?? new Date(mtime(path) ?? 0).toISOString()

/** Letters in time order: the letter's time, then its file name. */
export const letterBefore = (a: { ts: string; name: string }, b: { ts: string; name: string }): number =>
  a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0

/** The mailbox kept in this folder. One that is not there is empty. */
export function mailboxIn(dir: string): Mailbox {
  const inbox = join(dir, 'inbox')
  const seen = join(dir, 'seen')
  const taken = () => (existsSync(seen) ? seenFiles(seen) : []).filter(f => f.name.endsWith('.json') && !f.name.startsWith('.'))
  return {
    waiting: () => jsonIn(inbox).length,

    letters() {
      const str = (v: unknown) => (typeof v === 'string' ? v : '')
      return [...jsonIn(inbox).map(name => ({ dir: inbox, name })), ...taken()].map(f => {
        const path = join(f.dir, f.name)
        let rec: Record<string, unknown> = {}
        try { const v = JSON.parse(readFileSync(path, 'utf8')); if (v && typeof v === 'object') rec = v as Record<string, unknown> } catch { /* an unreadable mail still counts */ }
        return { ts: timeOf(rec, f.name, path), name: f.name, from: str(rec.from), subject: str(rec.subject), body: str(rec.body) || str(rec.text) }
      }).sort(letterBefore)
    },

    takenSince(ms) {
      // seen/ itself, and each month folder that changed since (a file moved in updates its folder's mtime; a mail is filed by the
      // month in its NAME, which can be older than the moment it was taken).
      const dirs = [seen, ...seenMonths(seen).map(m => join(seen, m)).filter(d => (mtime(d) ?? 0) > ms)]
      return dirs.some(d => {
        try { return readdirSync(d, { withFileTypes: true }).some(e => e.isFile() && (mtime(join(d, e.name)) ?? 0) > ms) } catch { return false }
      })
    },

    putBackSince(ms) {
      let n = 0
      for (const f of taken()) {
        const path = join(f.dir, f.name)
        try {
          const st = statSync(path)
          if (st.ctimeMs < ms) continue // a rename sets ctime
          let ts = NaN
          try { ts = Date.parse(JSON.parse(readFileSync(path, 'utf8')).ts) } catch { /* the file's own time */ }
          renameSync(path, join(inbox, /^\d+-/.test(f.name) ? f.name : `${Number.isFinite(ts) ? ts : Math.round(st.mtimeMs)}-${basename(f.name)}`))
          n++
        } catch { /* gone meanwhile */ }
      }
      return n
    },

    failedAt() {
      const failed = join(dir, 'failed')
      return jsonIn(failed).filter(n => !n.endsWith('.dup.json')).sort().reverse().slice(0, FAILED_MAX)
        .flatMap(f => { const named = /^(\d{12,})-/.exec(f); const ms = named ? Number(named[1]) : mtime(join(failed, f)); return ms === null ? [] : [ms] })
    },
  }
}
