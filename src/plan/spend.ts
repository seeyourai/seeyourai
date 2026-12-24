// The four numbers at the top of the Usage page and of `seeyourai usage`: everything this computer knows its agents spent, once.
//
//   transcripts   the agents' own sessions and the clones on this computer, in every Claude account's folder (usage.ts, `split`)
//   job records   jobs and the clones on workers, with or without a card, and
//   ledgers       the boards' lines of the same jobs, for a job whose record is gone (board/usage.ts finishedJobLines)
//
// Nothing is in two of them: a job's session folder is left out of the transcripts (isJobSessionDir), a clone of this computer and an
// agent's own turns are left out of the records and ledgers, and a job is one key wherever its line is. A job counts whole on the day it
// ended, as in `usage --since`. For the same moment `total.today - other.today` is what `usage --since <minutes since midnight>m` says:
// that report is about the agents and leaves other folders out.

import { boardOf, finishedJobLines, type UsageLine } from '../board/index.ts'
import type { Job } from '../workers/index.ts'
import type { Spend, SpendPart } from './spend-words.ts'
import { addSpend, calendarStarts, gatherUsage, type Usage, zeroPart } from './usage.ts'
import { cloneSessions, type UsageSources } from './usage-sources.ts'

export interface SpendOpts extends UsageSources {
  bots: Array<{ name: string; dir: string }>
  now?: Date
  claudeProjectsDir?: string
  /** Tests: the ledger lines, instead of reading the boards. */
  ledger?: readonly UsageLine[]
}

/** The lines of every board, each folder once. They are kept between calls: a read costs what was added since. */
async function ledgerLines(bots: SpendOpts['bots']): Promise<UsageLine[]> {
  const boards = new Map(bots.map(b => boardOf(b)).map(b => [b.folder(), b]))
  return (await Promise.all([...boards.values()].map(b => b.usageLines().catch(() => [] as UsageLine[])))).flat()
}

const plus = (a: SpendPart, b: SpendPart): SpendPart => ({ today: a.today + b.today, week: a.week + b.week, month: a.month + b.month, all: a.all + b.all })
const isRunning = (j: Job): boolean => j.status === 'running' && !j.clone

export async function gatherSpend(o: SpendOpts): Promise<Usage & { spend: Spend }> {
  const now = o.now ?? new Date()
  const clones = new Map([...cloneSessions(o.jobs)].map(([session, c]) => [session, c.since]))
  const { split, ...usage } = await gatherUsage({
    bots: o.bots, split: { clones, roots: o.roots }, ...(o.now ? { now: o.now } : {}), ...(o.claudeProjectsDir ? { claudeProjectsDir: o.claudeProjectsDir } : {}),
  })
  const starts = calendarStarts(now)
  const jobs = zeroPart()
  let first = split!.first ? Date.parse(split!.first) : Infinity
  for (const l of finishedJobLines(o.ledger ?? await ledgerLines(o.bots), o.jobs)) {
    const at = Date.parse(l.at)
    addSpend(jobs, l.costUsd!, at, starts)
    if (l.costUsd! > 0 && at < first) first = at
  }
  const delegated = plus(split!.clones, jobs)
  const day = new Date(first)
  const since = Number.isFinite(first) ? day.toLocaleString('en-US', { month: 'short', day: 'numeric', ...(day.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) }) : null
  return {
    ...usage,
    spend: { total: plus(plus(split!.sessions, delegated), split!.other), sessions: split!.sessions, delegated, other: split!.other, running: o.jobs.filter(isRunning).length, since },
  }
}
