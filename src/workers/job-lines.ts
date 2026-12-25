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

type Placed = { id: string; createdAt: number; lineAt?: number; lineKey?: string; helper?: unknown }
type Moved = { movedUp?: { by: string; at: number; agent?: true } }
type InLine = Placed & { worker: string; status: string; interrupted?: LostParts['interrupted'] }

/** A job's place in its computer's line: the smaller goes first. `lineAt` is set once it is moved (Run next); else when it was asked for. */
export const lineOf = (j: Placed): number => j.lineAt ?? j.createdAt

/** Tells two of the same millisecond apart. It goes with the place when a place changes hands. */
export const keyOf = (j: Placed): string => j.lineKey ?? j.id

/** THE order waiting jobs are handed out in (job-files.ts claimNext), and are shown in: reviewers first, then by place in line. */
export const byLine = (a: Placed, b: Placed): number => Number(!!b.helper) - Number(!!a.helper) || lineOf(a) - lineOf(b) || (keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0)

const ownerMoved = (j: Moved): boolean => !!j.movedUp && !j.movedUp.agent

/** The order waiting jobs are offered a free place on ANOTHER computer: what the owner moved, then by when each was asked for. How an
 *  agent ordered its own jobs counts in one computer's line only: here it would put them before another agent's. */
export const byMove = (a: Placed & Moved, b: Placed & Moved): number =>
  Number(!!b.helper) - Number(!!a.helper) || Number(ownerMoved(b)) - Number(ownerMoved(a)) || (ownerMoved(a) ? byLine(a, b) : a.createdAt - b.createdAt)

/** The job as it joins another computer's line: at the time it was asked for, unless the owner moved it. */
export function inNewLine<T extends Placed & Moved>(j: T): T {
  if (ownerMoved(j) || (j.lineAt === undefined && !j.movedUp)) return j
  const { lineAt: _at, lineKey: _key, movedUp: _by, ...rest } = j
  return rest as T
}

/** Who started it: the agent that may steer it, and whose waiting jobs it is one of. Undefined: the owner. */
export const starterOf = (j: { startedBy?: string; startedByOwner?: true; agent?: string }): string | undefined => j.startedBy ?? (j.startedByOwner ? undefined : j.agent)

/** Is no other job waiting before this one on its computer? (Reviewers, who go before everything, count only for a reviewer.) */
export const isFirstInLine = (j: InLine, live: readonly InLine[], now = Date.now()): boolean =>
  !live.some(o => o.id !== j.id && o.worker === j.worker && o.status === 'queued' && !isCloneJob(o) && !!o.helper === !!j.helper && !planHolds(o, o.worker, now) && byLine(o, j) < 0)

/** What a list says of a waiting job that was moved: "Runs next, moved by the owner"; null when nobody moved it. */
export const movedWords = (j: { status: string; movedUp?: { by: string } }, first: boolean): string | null =>
  j.status === 'queued' && j.movedUp ? `${first ? 'Runs next, moved' : 'Moved up'} by ${j.movedUp.by}` : null

/** How many of `live` (jobs that have not ended) are ahead of a queued one on its computer: running there, or before it in line (byLine). The order jobs are handed out in (job-files.ts claimNext): one that waits for its plan is in nobody's way, and behind nobody. */
export const behindOf = (j: InLine, live: readonly InLine[], now = Date.now()): number =>
  planHolds(j, j.worker, now) ? 0 : live.filter(o => o.id !== j.id && o.worker === j.worker && !(o.status === 'queued' && planHolds(o, o.worker, now)) && (o.status !== 'queued' || byLine(o, j) < 0)).length
