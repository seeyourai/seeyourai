// The words of the Jobs page (components/JobsList.tsx) that are its own; the rest are the Runs lists' (run-rows.ts) and the
// side menu's (agent-jobs.ts). Pure, so the tests compile it.

import { computerLabel, isCloudWorker } from '../lib/core/local-worker.ts'
import { movedWords, OVERVIEW_LIMITS, type JobsOverview, type OverviewComputer, type OverviewJob, type QueuedJob, type QueueGroup, type TableRow } from '../workers/view.ts'
import { queuedWords, type AgentJob } from './agent-jobs.ts'
import { awayLine, durationWords, modelWords, runDuration } from './run-rows.ts'

/** How many older ones each "Show more" adds. */
export const MORE = 20

/** "6 of up to 10 jobs · memory 41% · CPU 94%": how full a computer is, as far as it is known. */
export function fullWords(c: OverviewComputer): string {
  const jobs = c.slots === undefined ? `${c.busy} ${c.busy === 1 ? 'job' : 'jobs'}` : `${c.busy} of ${c.auto ? 'up to ' : ''}${c.slots} ${c.slots === 1 ? 'job' : 'jobs'}`
  return c.usage ? `${jobs} · ${c.usage}` : jobs
}

/** The card and what it is about, each once: "HELP-12 · Water the sunny beds"; a job with neither is "Job". */
export const jobTitle = (j: OverviewJob): string => [j.card?.id, j.title].filter(Boolean).join(' · ') || 'Job'

/** What a running row says after its agent: how long, and the model. */
export const runningFacts = (j: OverviewJob, now: number): string[] => [runDuration(j, now), j.modelUsed ?? modelWords(j)].filter((x): x is string => !!x)

/** Where a waiting job stands: "queued on demo-mac, behind 3 jobs". */
export const waitingWords = (j: OverviewJob): string => [queuedWords(computerLabel(j.worker), j.behind ?? 0), movedWords(j, !!j.firstInLine)].filter(Boolean).join(' · ')

/** A waiting row as the job menu takes it (components/RowMenu.tsx). */
export const menuJob = (j: OverviewJob): AgentJob => ({
  id: j.id, cardId: j.card?.id ?? null, label: j.card?.id ?? 'Job', title: j.title ?? null, where: computerLabel(j.worker), worker: j.worker, since: j.createdAt, queued: true,
  ...(j.firstInLine === false ? { canRunNext: true as const } : {}),
})

/** What is under the finished list: how many "Show more" asks for next (null: no button), and a line when the page goes no further. */
export function finishedMore(f: JobsOverview['finished']): { next: number | null; line: string | null } {
  if (f.jobs.length >= f.total) return { next: null, line: null }
  if (f.jobs.length >= OVERVIEW_LIMITS.finished) return { next: null, line: `The newest ${OVERVIEW_LIMITS.finished} are shown. Pick an agent or a computer to see further back.` }
  return { next: Math.min(f.jobs.length + MORE, OVERVIEW_LIMITS.finished), line: null }
}

/** When today began here (ms). */
export const startOfToday = (now: number): number => new Date(now).setHours(0, 0, 0, 0)

/** A filter's choices: what the server knows of, and the one that is on even when it has no jobs. */
export const choicesOf = (names: readonly string[], on?: string): string[] => (on && !names.some(n => n.toLowerCase() === on.toLowerCase()) ? [...names, on].sort() : [...names])

/** The few numbers on top; a failure stands out. */
export const countsOf = (c: JobsOverview['counts']): { n: number; word: string; bad?: true }[] => [
  { n: c.running, word: 'running' }, { n: c.waiting, word: 'waiting' }, { n: c.finishedToday, word: 'finished today' }, { n: c.failedToday, word: 'failed today', ...(c.failedToday ? { bad: true as const } : {}) },
]

/** The waiting jobs that say why their computer does not start one: the first with that reason. The ones behind it wait for it, which their own line says. */
export function firstReasons(waiting: readonly OverviewJob[], now: number): Set<string> {
  const said = new Set<string>()
  return new Set(waiting.filter(j => {
    const why = awayLine(j, now)
    return why !== null && !said.has(why) && !!said.add(why)
  }).map(j => j.id))
}

/** A computer as this page names it: a cloud account by its short name (cloud.main), never its email. */
export const computerShort = (name: string): string => (isCloudWorker(name) ? name : computerLabel(name))

/** "6 of 10", or "1" when its most is not known. */
export const runningWords = (r: TableRow): string => (r.slots === undefined ? `${r.running}` : `${r.running} of ${r.slots}`)

/** How many more it would start now: "4", "0", or "0 · CPU 83%" when places are left and something holds it. */
export const freeWords = (r: TableRow): string => (r.free > 0 ? `${r.free}` : r.why ? `0 · ${r.why}` : '0')

/** The computers whose free places are worth a look: something waits on another one. */
export const freeElsewhere = (rows: readonly TableRow[]): Set<string> => new Set(rows.filter(r => r.free > 0 && rows.some(o => o.name !== r.name && o.waiting > 0)).map(r => r.name))

/** A group's heading: what waits ("5 wait for demo-mac") and why ("CPU 83%, takes the next job when one more fits under 80%"). */
export function groupWords(g: QueueGroup): { what: string; why?: string } {
  const what = g.for.replace('{c}', g.computer ? computerShort(g.computer) : '')
  return { what: `${g.total} ${g.total === 1 ? 'waits' : 'wait'} for ${what}`, ...(g.why ? { why: g.why } : {}) }
}

const nth = (n: number): string => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`

/** A queued job's line after its agent: how long it has waited, its place in line, why only there, and where else it could go. */
export function queuedFacts(j: OverviewJob, q: QueuedJob, now: number): string[] {
  const since = j.interrupted?.at ?? j.createdAt
  const first = q.place === 1
  const moved = movedWords(j, first)
  return [
    `waited ${durationWords(now - since)}`,
    ...(q.place === undefined || (first && moved) ? [] : [first ? 'next in line' : `${nth(q.place)} in line`]), ...(moved ? [moved] : []),
    ...q.only,
    ...(q.not?.length ? [`not on ${q.not.map(computerShort).join(' or ')}`] : []),
  ]
}

/** "moves there by itself" or "could run on demo-linux now"; null when nowhere else. */
export const offerWords = (q: QueuedJob): string | null => (q.on === undefined ? null : q.moves ? `moves to ${computerShort(q.on)} by itself` : `could run on ${computerShort(q.on)} now`)
