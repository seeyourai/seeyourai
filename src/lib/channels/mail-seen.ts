// A mailbox's seen/ folder, which grows with every message ever delivered (SYA-455,
// docs/design/history-at-scale.md 2.2). New files go to seen/YYYY-MM/ by the epoch their name starts
// with; the files already in seen/ stay where they are and are read as the OLDEST month. A reader
// of seen/ therefore looks in seen/ itself and in each month folder, oldest first.

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const MONTH = /^\d{4}-\d{2}$/

/** The month folders of a seen/ folder, oldest first (their names sort as months do). */
export function seenMonths(seen: string): string[] {
  try { return readdirSync(seen, { withFileTypes: true }).filter(e => e.isDirectory() && MONTH.test(e.name)).map(e => e.name).sort() } catch { return [] }
}

/** The folders that hold seen mail, oldest first: seen/ itself (the oldest month), then seen/YYYY-MM/ in order. */
export function seenDirs(seen: string): string[] {
  return [seen, ...seenMonths(seen).map(m => join(seen, m))]
}

/** The UTC month (YYYY-MM) a mail file's name says it was written in (`<epoch ms>-<id>.json`), or null. */
export function seenMonthOf(name: string): string | null {
  const m = /^(\d{10,})-/.exec(name)
  return m ? new Date(Number(m[1])).toISOString().slice(0, 7) : null
}

/** The path of the seen file `name` (a plain name): in its own month first, then seen/ itself, then the other months. Null when there is none. */
export function findSeen(seen: string, name: string): string | null {
  const month = seenMonthOf(name)
  const candidates = [...(month ? [join(seen, month)] : []), seen, ...seenMonths(seen).map(m => join(seen, m))]
  for (const dir of candidates) {
    const p = join(dir, name)
    if (existsSync(p)) return p
  }
  return null
}

/** The plain files of seen/ and every month folder, as [folder, name] pairs, oldest folder first. */
export function seenFiles(seen: string): { dir: string; name: string }[] {
  const out: { dir: string; name: string }[] = []
  for (const dir of seenDirs(seen)) {
    try {
      for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isFile()) out.push({ dir, name: e.name })
    } catch { /* no such folder */ }
  }
  return out
}
