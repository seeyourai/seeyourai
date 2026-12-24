// The four numbers at the top of the Usage page and what is said about them, the same there and in `seeyourai usage`. No files, no node:.

/** Dollars since local midnight, since Monday, since the first of the month, and in all. */
export interface SpendPart { today: number; week: number; month: number; all: number }
export interface Spend {
  /** The four numbers: the three parts below, added up. */
  total: SpendPart
  /** The agents' own sessions on this computer, on every Claude account. */
  sessions: SpendPart
  /** Their jobs and clones, on every computer. A job counts on the day it ended. */
  delegated: SpendPart
  /** Claude Code in other folders of this computer. */
  other: SpendPart
  /** Jobs still running: they have no cost until they end. */
  running: number
  /** The oldest work counted, as "Dec 14"; null when there is none. */
  since: string | null
}

export const SPEND_COVERS = 'All your agents, with their jobs and clones, on all accounts and all computers. What it would cost at API prices; on a plan this is not your bill.'

export const allTimeLabel = (s: Pick<Spend, 'since'>): string => (s.since ? `All time (since ${s.since})` : 'All time')

/** "$895 sessions here · $765 jobs and clones": the parts that are not zero. Empty when there is one part or none. */
export function spendSplit(s: Spend, at: keyof SpendPart, money: (n: number) => string): string {
  const parts = ([['sessions', 'sessions here'], ['delegated', 'jobs and clones'], ['other', 'other Claude Code here']] as const)
    .filter(([k]) => s[k][at] >= 0.005).map(([k, name]) => `${money(s[k][at])} ${name}`)
  return parts.length > 1 ? parts.join(' · ') : ''
}

export const runningWords = (n: number): string => (n > 0 ? `${n} ${n === 1 ? 'job is' : 'jobs are'} still running and will count when ${n === 1 ? 'it ends' : 'they end'}.` : '')
