// One-time backfill of the usage ledger (design: docs/design/usage-per-card.md, slice 6): the finished jobs
// that came from a card, and the agents' own turns from their transcripts. Every line is keyed (`job:<id>`,
// `turns:...`), so running it again adds nothing. A job counts whether or not its card is still open.

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isFinal, type Job } from '../jobs/job-store.ts'
import { botRefs } from './bot-roster.ts'
import { appendUsageBatch, jobUsageLine, type UsageLine } from './board-usage.ts'
import { recordTurnUsage, type RecordTurnsOpts } from './board-usage-turns.ts'

export interface BackfillResult { jobs: number; turns: number }

/** Every job record kept under <home>/jobs, unreadable ones skipped. */
async function readJobs(home: string): Promise<Job[]> {
  const dir = join(home, 'jobs')
  const out: Job[] = []
  for (const n of await readdir(dir).catch(() => [] as string[])) {
    if (!/^j-[a-z0-9]+\.json$/.test(n)) continue
    try { out.push(JSON.parse(await readFile(join(dir, n), 'utf8')) as Job) } catch { /* torn or foreign file */ }
  }
  return out
}

export async function backfillUsage(home: string, o: { turns?: RecordTurnsOpts; skipTurns?: boolean } = {}): Promise<BackfillResult> {
  const refs = await botRefs({ seeyouraiHome: home, includeDeclared: true })
  const dirOf = new Map(refs.map(r => [r.name.toLowerCase(), r.dir]))
  const byDir = new Map<string, UsageLine[]>()
  for (const job of await readJobs(home)) {
    if (!job.card || !isFinal(job.status)) continue
    const dir = dirOf.get(job.card.bot.toLowerCase())
    const line = dir ? jobUsageLine(job) : null
    if (dir && line) byDir.set(dir, [...(byDir.get(dir) ?? []), line])
  }
  const res: BackfillResult = { jobs: 0, turns: 0 }
  for (const [dir, lines] of byDir) res.jobs += await appendUsageBatch(dir, lines)
  if (!o.skipTurns) for (const r of refs) res.turns += await recordTurnUsage(r.dir, r.name, { home, ...o.turns }).catch(() => 0)
  return res
}
