// `agent brain-check`: two enabled schedules of one agent that fire within the same hour and ask for mostly the
// same job (a "work the queue" nudge next to a heartbeat). A heuristic on shared words, warn-only: it never
// pauses anything. Pure but for the reads; `now` is injected.

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { triggerOf } from '../calendar/index.ts'
import { isPaused, parseCronFrontmatter, parseWhen, scheduleBody } from './file.ts'

/** Looked at: the next day of fires. */
const LOOK_MS = 24 * 3600_000
/** Two fires this close count as the same hour. */
const SAME_HOUR_MS = 3600_000
/** At least this share of the shorter prompt's words is in the other one. */
const SHARE = 0.5
/** And at least this many words are shared, so one common word is never enough. */
const MIN_SHARED = 3

const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'your', 'you', 'are', 'not', 'from', 'then', 'have', 'has', 'will', 'what', 'when', 'into', 'out', 'any', 'one', 'all', 'but', 'its', 'it', 'is', 'to', 'of', 'in', 'on', 'a', 'an', 'or', 'be', 'if', 'do', 'at', 'as', 'by', 'so', 'no', 'yes', 'nobody', 'right', 'now', 'only', 'each', 'should', 'would', 'can', 'may', 'than', 'them', 'they', 'their', 'there', 'about', 'more', 'most', 'also', 'next'])

/** The words that say what a schedule is for: its name and its instructions, lower case, without filler or HTML comments (the header of a managed file says nothing about the job). */
export function jobWords(name: string, body: string): Set<string> {
  const out = new Set<string>()
  for (const w of `${name.replace(/[-_]+/g, ' ')} ${body.replace(/<!--[\s\S]*?-->/g, ' ')}`.toLowerCase().split(/[^a-z0-9]+/)) {
    if (w.length >= 3 && !STOP.has(w)) out.add(w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w)
  }
  return out
}

/** Shared words, and their share of the shorter list. */
export function wordOverlap(a: ReadonlySet<string>, b: ReadonlySet<string>): { shared: string[]; share: number } {
  const shared = [...a].filter(w => b.has(w))
  const least = Math.min(a.size, b.size)
  return { shared, share: least ? shared.length / least : 0 }
}

const closeFires = (a: Date[], b: Date[]): boolean => a.some(x => b.some(y => Math.abs(x.getTime() - y.getTime()) < SAME_HOUR_MS))

export interface OverlapFinding { a: string; b: string; shared: string[] }

/** Pairs of enabled cron schedules that fire within the same hour and share most of their words. */
export function overlappingSchedules(botDir: string, now: number): OverlapFinding[] {
  const dir = join(botDir, 'schedules')
  let files: string[]
  try {
    files = readdirSync(dir).filter(f => f.endsWith('.md')).sort()
  } catch {
    return []
  }
  const from = new Date(now)
  const until = new Date(now + LOOK_MS)
  const live: { name: string; words: Set<string>; fires: Date[]; checked: boolean }[] = []
  for (const f of files) {
    let text: string
    try { text = readFileSync(join(dir, f), 'utf8') } catch { continue }
    const cron = parseCronFrontmatter(text)?.trim()
    if (!cron || isPaused(text)) continue
    const name = f.slice(0, -3)
    // The next day, at most 1500 fires: an every-minute cron is as close as it gets.
    let fires: Date[] = []
    try { fires = triggerOf({ cron }).between(from, until, 1500) } catch { continue }
    if (fires.length) live.push({ name, words: jobWords(name, scheduleBody(text)), fires, checked: parseWhen(text) !== null })
  }
  const out: OverlapFinding[] = []
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const x = live[i]!
      const y = live[j]!
      // Exactly one has a `when:` check: a cleanup and its alarm, not the same job twice.
      if (x.checked !== y.checked) continue
      const { shared, share } = wordOverlap(x.words, y.words)
      if (shared.length >= MIN_SHARED && share >= SHARE && closeFires(x.fires, y.fires)) out.push({ a: x.name, b: y.name, shared: shared.slice(0, 6) })
    }
  }
  return out
}
