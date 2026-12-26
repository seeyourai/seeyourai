// What the dashboard and the terminal say of an open job that lost its worker (job-lost.ts), or whose AI plan hit its limit or whose sign-in had expired (job-limit.ts), and of a computer that cannot reach a host. Pure, with no Node: the pages use it.

import { computerLabel } from '../lib/core/local-worker.ts'

/** The parts of a job these words need. */
export interface LostParts {
  status: string
  worker: string
  placed?: string
  asked?: readonly string[]
  away?: { at: number }
  interrupted?: { at: number; lost?: { worker: string; at: number }; limit?: { worker: string; at: number; times: number; most: number; signIn?: true; key?: 'credit' | 'wrong' | 'error' | 'cap'; keys?: number; holds: readonly { worker: string; until?: number; signIn?: true }[] } }
}

/** Did whoever started it name its computer (`--on`, a card's label)? Then it runs there or nowhere. */
export const namedComputer = (job: Pick<LostParts, 'placed' | 'asked'>): boolean => !job.placed || !!job.asked?.some(a => a.startsWith('host'))

/** A host that a computer's jobs got no connection to (repo-access.ts), and since when. */
export interface Unreachable { host: string; since: number }

/** "cannot reach git.example.com since 14:05"; null when there is nothing to say. */
export const unreachableWords = (list: readonly Unreachable[] | undefined, now: number, tz?: string): string | null =>
  list?.length ? `cannot reach ${list.map(u => `${u.host} since ${dayClock(u.since, now, tz)}`).join(', ')}` : null

/** The plan there may have been reset a moment later than its tool said. */
const RESET_SLACK_MS = 60_000
/** Did that computer's plan or sign-in refuse this job, and is it not known to be back? Then the job is not given to it (job-files.ts claimNext). */
export const planHolds = (job: Pick<LostParts, 'interrupted'>, worker: string, now: number): boolean =>
  !!job.interrupted?.limit?.holds.some(h => h.worker === worker && (h.until === undefined || now < h.until + RESET_SLACK_MS))

/** "14:05", on the clock of whoever reads it. */
function clock(ms: number, tz?: string): string {
  return new Intl.DateTimeFormat('en-GB', { ...(tz ? { timeZone: tz } : {}), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms))
}

/** The same with its day when that is not the day of `day`: "Dec 25 20:00". */
function dayClock(ms: number, day: number, tz?: string): string {
  const date = (t: number) => new Intl.DateTimeFormat('en-US', { ...(tz ? { timeZone: tz } : {}), month: 'short', day: 'numeric' }).format(new Date(t))
  return date(ms) === date(day) ? clock(ms, tz) : `${date(ms)} ${clock(ms, tz)}`
}

/** "its plan hit its limit at 14:05, goes on at 20:00", or "starts again on demo-linux" once a computer with room has it; while it runs again, which run it is. For a refused sign-in: "the sign-in on demo-linux has expired; goes on when it is signed in there, or on another computer". */
function limitLine(j: LostParts, limit: NonNullable<NonNullable<LostParts['interrupted']>['limit']>, now: number, tz?: string): string {
  const day = (ms: number) => dayClock(ms, now, tz)
  if (j.status !== 'queued') return `run ${limit.times + (limit.keys ?? 0) + 1}: the ${limit.key === 'cap' ? 'cap of one job on an API key was reached' : limit.key ? 'run on an API key failed' : limit.signIn ? `sign-in on ${computerLabel(limit.worker)} had expired` : `plan of ${computerLabel(limit.worker)} hit its limit`} at ${day(limit.at)}`
  const what = limit.key === 'cap' ? `its run on an API key reached the cap of one job at ${day(limit.at)}` : limit.key ? `${limit.key === 'credit' ? 'the API key it ran on had no credit left' : limit.key === 'wrong' ? 'the API key it ran on was refused' : 'its run on an API key failed'} at ${day(limit.at)}` : limit.signIn ? `the sign-in on ${computerLabel(limit.worker)} had expired at ${day(limit.at)}` : `its plan hit its limit at ${day(limit.at)}`
  const hold = limit.holds.find(h => h.worker === j.worker)
  if (!hold || (hold.until !== undefined && hold.until <= now)) return `${what}, starts again on ${computerLabel(j.worker)}`
  if (hold.signIn) return `the sign-in on ${computerLabel(hold.worker)} has expired; goes on when it is signed in there${namedComputer(j) ? '' : ', or on another computer'} (it waits until ${day(limit.most)} at most)`
  if (hold.until === undefined) return `${what}, goes on when the plan has room again, or ends at ${day(limit.most)}`
  return hold.until >= limit.most ? `${what} and is back only at ${day(hold.until)}: without room before ${day(limit.most)}, the job ends then` : `${what}, goes on at ${day(hold.until)}`
}

/**
 * "lost its worker at 14:05, starts again on demo-linux"; while its worker may still come back, that it waits for it; once it runs
 * again, that this is its second start. One whose plan hit its limit, or whose sign-in had expired: limitLine. Null for any other job, and for one that has ended.
 */
export function lostLine(j: LostParts, tz?: string, now = Date.now()): string | null {
  const where = computerLabel(j.worker)
  if (j.status !== 'queued' && j.status !== 'claimed' && j.status !== 'running') return null
  // A minute of silence, ten more, and up to five for a worker that is there and may still send its end (job-lost.ts).
  if (j.away && j.status !== 'queued') return `no word from ${where} since ${clock(j.away.at, tz)}: if none comes, the job starts again by itself 11 to 16 minutes after that`
  const lost = j.interrupted?.lost
  if (!lost && j.interrupted?.limit) return limitLine(j, j.interrupted.limit, now, tz)
  if (!lost) return null
  return j.status === 'queued' ? `lost its worker at ${clock(lost.at, tz)}, starts again on ${where}` : `second start: it lost ${lost.worker} at ${clock(lost.at, tz)}`
}
