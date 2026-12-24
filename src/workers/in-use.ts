// A person is using a worker's computer: what the primary is told, and how many jobs that leaves room for. Pure: the pages use it too.
// What reads the computer is person-here.ts.

/** In use: a key or the mouse in this long. It is also why nothing flips back and forth: it ends only this long after the last input. */
export const IN_USE_MS = 10 * 60_000
/** The most jobs a worker runs while someone is using it, unless the owner says otherwise (0 = no such limit). */
export const DEFAULT_IN_USE_CAP = 3

/** All that leaves the computer: that it is in use, and since when. */
export interface InUse { since: number }

type Limits = { cap: number; inUseCap?: number }
type Report = { inUse?: InUse | null } | null | undefined

/** Does the owner's limit for a computer in use ask for fewer jobs than it runs anyway? */
export const limitsInUse = (c: Limits): boolean => !!c.inUseCap && c.inUseCap < c.cap
/** The most jobs while someone is using it, when that holds now; else null. */
export const heldInUse = (c: Limits, info: Report): number | null => info?.inUse && limitsInUse(c) ? c.inUseCap! : null
/** The most jobs it runs at once now. */
export const mostNow = (c: Limits, info: Report): number => heldInUse(c, info) ?? c.cap

/** "no new job while 3 or more run": more may run already, and those go on. */
export const noNewJobWords = (most: number): string => `no new job while ${most === 1 ? 'one runs' : `${most} or more run`}`
/** "someone is using demo-mac, so it starts no new job while 3 or more run" */
export const inUseWords = (computer: string, most: number): string => `someone is using ${computer}, so it starts ${noNewJobWords(most)}`

/** The report comes from another computer: anything that is not a plain time is nothing. */
export function parseInUse(v: unknown): InUse | null {
  const since = v && typeof v === 'object' ? (v as { since?: unknown }).since : undefined
  return typeof since === 'number' && Number.isInteger(since) && since > 0 && since <= 8.64e15 ? { since } : null
}
