// Every job on one page (GET /api/jobs/overview, the Jobs tab of Activity): what needs an answer, what runs on which computer,
// what waits in the order it will start, and what finished lately. Pure: the route (job-overview-route.ts) reads the jobs and the
// computers. Each job is in one list only, every list is capped with its whole count beside it, and clones are left out (they have
// their own rows). No words are made here: the page takes them from ui/run-rows.ts and ui/agent-jobs.ts.

import { behindOf, byLine, isCloneJob, isFirstInLine, titleOf } from './job-lines.ts'
import { withRunRecord, type RunRecordJob } from './run-record.ts'

/** The most rows of a list in one answer. */
export const OVERVIEW_LIMITS = { live: 100, today: 50, finished: 300 } as const

/** A job as the page gets it: the record without its long parts (what it was asked in full, its result, its package and files). */
export interface OverviewJob extends RunRecordJob {
  /** What it was asked, one line. */
  title?: string
  /** The question it waits on, or ended on. */
  asks?: string
  /** Queued: how many jobs on its computer are ahead of it. */
  behind?: number
  /** A queued one with no other waiting before it on its computer. */
  firstInLine?: boolean
  /** Running: the last thing it said or did, one line. */
  step?: string
}

/** How full a computer is. */
export interface OverviewComputer {
  name: string
  /** Jobs running there, for every agent. */
  busy: number
  /** The most it runs at once, and whether that is only a ceiling (Auto). */
  slots?: number
  auto?: boolean
  /** "memory 41% · CPU 12%" from its last report; for the owner only. */
  usage?: string
}

/** One computer's line in the table of all computers (job-computers.ts). Every job counts, whoever asked for it. */
export interface TableRow {
  name: string
  /** Jobs running there, and the most it runs at once. */
  running: number
  slots?: number
  /** How many more it would start now. */
  free: number
  /** With places left and none it would start: why, in a word or two. */
  why?: string
  /** Jobs queued there. */
  waiting: number
}

/** The waiting jobs that wait for the same thing, the largest group first. */
export interface QueueGroup {
  /** The computer it is about; the page names it. */
  computer?: string
  /** What they wait for; `{c}` is the computer. */
  for: string
  why?: string
  /** All of them, also those past the most one answer lists. */
  total: number
  jobs: QueuedJob[]
}

export interface QueuedJob {
  id: string
  /** Its place among the jobs waiting for that computer, 1 = next. Absent: it is in no line (it waits for something else than room). */
  place?: number
  /** Why only there, in a few words; `not`: computers it may never run on. */
  only: string[]
  not?: string[]
  /** Another computer it could run on now; `moves`: it goes there by itself. */
  on?: string
  moves?: boolean
}

export interface JobsOverview {
  /** Absent from an older computer: the page then shows its plain list. */
  table?: TableRow[]
  queue?: QueueGroup[]
  counts: { running: number; waiting: number; finishedToday: number; failedToday: number }
  /** Open questions first (the one that has waited longest on top), then the jobs that ended on one today. */
  asking: OverviewJob[]
  /** By computer: this one first, then by name; the longest-running first in each. */
  running: { computer: OverviewComputer; jobs: OverviewJob[] }[]
  waiting: OverviewJob[]
  /** Newest first: today's, or as many as were asked for. `total`: how many there are to show. */
  finished: { jobs: OverviewJob[]; total: number }
  /** What the filters offer: every agent and computer with a job in the lists, whatever is filtered now. */
  agents: string[]
  computers: string[]
}

export interface OverviewAsk {
  agent?: string
  computer?: string
  /** When today began for whoever looks (ms). */
  since: number
  /** This many of the newest finished ones, instead of today's. */
  finished?: number
}

/** The start of a line, on one line. */
const oneLine = (text: string, max: number): string => {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

const ended = (j: { status: string }): boolean => j.status === 'done' || j.status === 'failed' || j.status === 'cancelled'
const endOf = (j: RunRecordJob): number => j.endedAt ?? j.createdAt
const startOf = (j: RunRecordJob): number => j.startedAt ?? j.claimedAt ?? j.createdAt
const same = (a: string | undefined, b: string): boolean => (a ?? '').toLowerCase() === b.toLowerCase()

/** Everything but the long parts, so that a state added to the record later still reaches the page. */
function slim(j: RunRecordJob & { prompt?: string }): OverviewJob {
  const { prompt, result: _r, package: _p, proposals: _c, questions, placed: _w, files: _f, filesLeft: _l, diffStat: _d, land: _a, pack: _k, declines: _n, notOn: _o, allowHosts: _h, rawVerdict: _v, doneCall: _e, reason, card, ...rest } = j as RunRecordJob & Record<string, unknown> & { prompt?: string }
  const title = titleOf(prompt, card?.id)
  const asks = questions?.find(q => q.answer === undefined)?.text
  return {
    ...(rest as unknown as RunRecordJob), ...(card ? { card: { bot: card.bot, id: card.id } } : {}),
    ...(reason ? { reason: oneLine(reason, 300) } : {}), ...(title ? { title } : {}), ...(asks ? { asks: oneLine(asks, 300) } : {}),
  }
}

/** It stopped because nobody answered, or ended with a question in its last words. */
const endedOnQuestion = (j: RunRecordJob): boolean => j.outcome === 'blocked' || (j.outcome === 'done' && !!j.unansweredQuestion)

/** The work jobs that have not ended, as every count of them goes: clones are left out, a queued one waits, the rest run. */
export function openWork<T extends RunRecordJob>(jobs: readonly T[]): { running: T[]; waiting: T[] } {
  const open = jobs.filter(j => !isCloneJob(j) && !ended(j))
  return { running: open.filter(j => j.status !== 'queued'), waiting: open.filter(j => j.status === 'queued') }
}

/**
 * The page from the jobs the caller may see (`jobs`, in any order) and what is known of the computers. A queued job already says
 * why it waits (job-route-kit.ts withWorkerAway).
 */
export function jobsOverview(jobs: readonly RunRecordJob[], computers: readonly OverviewComputer[], ask: OverviewAsk): JobsOverview {
  const work = jobs.filter(j => !isCloneJob(j)).map(j => withRunRecord(j))
  const live = work.filter(j => !ended(j))
  const mine = work.filter(j => (!ask.agent || same(j.agent, ask.agent)) && (!ask.computer || same(j.worker, ask.computer)))
  const open = mine.filter(j => !ended(j))
  const { running, waiting: queued } = openWork(mine)
  const finished = mine.filter(ended).sort((a, b) => endOf(b) - endOf(a))
  const today = finished.filter(j => endOf(j) >= ask.since)

  const waitsSince = (j: RunRecordJob): number => j.questions?.find(q => q.answer === undefined)?.askedAt ?? 0
  const asking = [...open.filter(j => j.blocked).sort((a, b) => waitsSince(a) - waitsSince(b)), ...today.filter(endedOnQuestion)]
  const above = new Set(asking.slice(0, OVERVIEW_LIMITS.live).map(j => j.id))

  const place = (name: string): string => (name === 'this-computer' ? '' : name)
  const groups = [...Map.groupBy(running.filter(j => !above.has(j.id)).sort((a, b) => startOf(a) - startOf(b)).slice(0, OVERVIEW_LIMITS.live), j => j.worker)]
    .sort(([a], [b]) => (place(a) < place(b) ? -1 : 1))
    .map(([name, list]) => ({
      computer: computers.find(c => c.name === name) ?? { name, busy: live.filter(j => j.worker === name && j.status !== 'queued').length },
      jobs: list.map(slim),
    }))

  // Next up first, whatever the computer; one whose computer is not there starts after all of them.
  const waiting = queued.filter(j => !above.has(j.id)).map(j => ({ ...slim(j), behind: behindOf(j, live), firstInLine: isFirstInLine(j, live) }))
    .sort((a, b) => Number(!!a.workerAway) - Number(!!b.workerAway) || a.behind - b.behind || byLine(a, b))

  const rest = finished.filter(j => !above.has(j.id))
  const shown = ask.finished ? rest.slice(0, Math.min(ask.finished, OVERVIEW_LIMITS.finished)) : rest.filter(j => endOf(j) >= ask.since).slice(0, OVERVIEW_LIMITS.today)
  const names = (of: (j: RunRecordJob) => string | undefined): string[] => [...new Set(work.map(of).filter((n): n is string => !!n))].sort()
  return {
    counts: { running: running.length, waiting: queued.length, finishedToday: today.length, failedToday: today.filter(j => j.outcome === 'failed').length },
    asking: asking.slice(0, OVERVIEW_LIMITS.live).map(slim), running: groups, waiting: waiting.slice(0, OVERVIEW_LIMITS.live),
    finished: { jobs: shown.map(slim), total: rest.length },
    agents: names(j => j.agent), computers: names(j => j.worker),
  }
}
