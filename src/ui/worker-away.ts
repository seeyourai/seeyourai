// The words for a worker that has gone silent (GET /api/workers `away`, workers/worker-away.ts). Home's strip and that
// computer's page say the same ones. Pure, so the tests compile it. Only what this computer knows: never a cause.

export interface AwayFacts {
  since: number
  running: number
  waiting: number
  online?: boolean
  report?: { memoryPct: number; cpuPct: number | null }
}

/** A last report under these says nothing worth reading. */
const STRAINED_PCT = 80

/** "3 jobs were running there, 2 wait for it." '' when nothing is stuck. */
export function awayJobs({ running, waiting }: Pick<AwayFacts, 'running' | 'waiting'>): string {
  const jobs = (n: number) => `${n} job${n === 1 ? '' : 's'}`
  const ran = running ? `${jobs(running)} ${running === 1 ? 'was' : 'were'} running there` : ''
  const waits = waiting ? `${running ? waiting : jobs(waiting)} ${waiting === 1 ? 'waits' : 'wait'} for it` : ''
  const text = [ran, waits].filter(Boolean).join(', ')
  return text ? `${text}.` : ''
}

/** Why, as far as the tailnet's own list says. '' when it does not. */
export function awayWhy(online: boolean | undefined): string {
  if (online === undefined) return ''
  return online ? 'It is on the network but does not answer. Try turning Tailscale off and on there, or restart it.' : 'It is off, asleep or has no network.'
}

/** "Its last report: CPU 100%, memory 82%." only when one of them was high. */
export function awayReport(report: AwayFacts['report']): string {
  if (!report || Math.max(report.memoryPct, report.cpuPct ?? 0) < STRAINED_PCT) return ''
  const cpu = report.cpuPct === null ? '' : `CPU ${Math.round(report.cpuPct)}%, `
  return `Its last report: ${cpu}memory ${Math.round(report.memoryPct)}%.`
}

/** What is stuck, why, and what it said last: the sentences after "since when". */
export const awayRest = (a: AwayFacts): string => [awayJobs(a), awayWhy(a.online), awayReport(a.report)].filter(Boolean).join(' ')

/** The whole line. `when` puts a time in the page's words. */
export const awayDetail = (a: AwayFacts, when: (iso: string) => string): string =>
  [`Not heard from since ${when(new Date(a.since).toISOString())}.`, awayRest(a)].filter(Boolean).join(' ')

/** Is there work stuck on it? Without any, Home says nothing: a laptop that sleeps must not nag. */
export const hasStuckWork = (a: AwayFacts | undefined): a is AwayFacts => !!a && a.running + a.waiting > 0
