// What a list line says of a job, worked out once for the side menu, the Jobs page and the route that feeds it. Pure, with no Node.

/** A clone runs as a job underneath (an instance id, a clone record, or an interactive job); it has its own sidebar row, so it is not a work job. */
export function isCloneJob(j: object): boolean {
  const c = j as { instance?: string; clone?: unknown; interactive?: boolean }
  return !!c.instance || !!c.clone || c.interactive === true
}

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

type InLine = { id: string; worker: string; status: string; createdAt: number }

/** How many of `live` (jobs that have not ended) are ahead of a queued one on its computer: running there, or asked for earlier. The order jobs are handed out in (job-files.ts claimNext). */
export const behindOf = (j: InLine, live: readonly InLine[]): number =>
  live.filter(o => o.id !== j.id && o.worker === j.worker && (o.status !== 'queued' || o.createdAt < j.createdAt || (o.createdAt === j.createdAt && o.id < j.id))).length
