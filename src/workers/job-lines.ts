// What a list line says of a job, worked out once for the side menu, the Jobs page and the route that feeds it. Pure, with no Node.

import { planHolds, type LostParts } from './lost-words.ts'

/** A clone runs as a job underneath (an instance id, a clone record, or an interactive job); it has its own sidebar row, so it is not a work job. */
export function isCloneJob(j: object): boolean {
  const c = j as { instance?: string; clone?: unknown; interactive?: boolean }
  return !!c.instance || !!c.clone || c.interactive === true
}

/** What starts a new job that goes on from this finished one (workers/job-pick-up.ts). */
export const pickUpCommand = (id: string): string => `seeyourai job say ${id} "…"`

/** Is this the kind of job that can be picked up once it has ended? Who asks, and its agent, are checked when it is. */
export const pickable = (j: { helper?: unknown; outside?: string } & object): boolean => !isCloneJob(j) && !j.helper && (j.outside === undefined || j.outside === 'agent')

/** Which job goes on from which: "goes on from j-1", "picked up by j-2". */
export const goesOnLines = (j: { continues?: string; continuedBy?: readonly string[] }): string[] =>
  [...(j.continues ? [`goes on from ${j.continues}`] : []), ...(j.continuedBy?.length ? [`picked up by ${j.continuedBy.join(', ')}`] : [])]

/** The first real line of a job's prompt, cut to 80 characters (a "Build HELP-740 in the … repo." opener is skipped). A line that
 *  begins with the job's own card ("Task HELP-740: …", what a job from a card is sent) loses that: whoever shows the title names the card. */
export function titleOf(prompt: string | undefined, card?: string | null): string | null {
  const lines = (prompt ?? '').split('\n').map(l => l.trim()).filter(Boolean)
  const first = lines.find(l => !/^build [A-Z]+-\d+\b/i.test(l) && !/^commit on the job branch/i.test(l)) ?? lines[0]
  if (!first) return null
  const own = card ? `task ${card}:`.toLowerCase() : null
  const line = (own && first.toLowerCase().startsWith(own) && first.slice(own.length).trim()) || first
  return line.length > 80 ? `${line.slice(0, 79)}…` : line
}

type InLine = { id: string; worker: string; status: string; createdAt: number; interrupted?: LostParts['interrupted'] }

/** How many of `live` (jobs that have not ended) are ahead of a queued one on its computer: running there, or asked for earlier. The order jobs are handed out in (job-files.ts claimNext): one that waits for its plan is in nobody's way, and behind nobody. */
export const behindOf = (j: InLine, live: readonly InLine[], now = Date.now()): number =>
  planHolds(j, j.worker, now) ? 0 : live.filter(o => o.id !== j.id && o.worker === j.worker && !(o.status === 'queued' && planHolds(o, o.worker, now)) && (o.status !== 'queued' || o.createdAt < j.createdAt || (o.createdAt === j.createdAt && o.id < j.id))).length
