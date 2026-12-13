// The one-time backfill of the usage ledger (lib/bot/board-usage-backfill.ts, migration 005). Invented data only.

import { describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { backfillUsage } from '../src/lib/bot/board-usage-backfill.ts'
import { readUsageLines } from '../src/lib/bot/board-usage.ts'
import { cardUsageBackfill } from '../src/migrations/005-card-usage-backfill.ts'
import type { Job } from '../src/lib/jobs/job-store.ts'
import { mkdtemp } from './tmp'

const T = Date.UTC(2026, 11, 5, 10, 0)
const job = (id: string, over: Partial<Job> = {}): Job => ({
  id, worker: 'demo-host', prompt: 'x', status: 'done', createdAt: T, endedAt: T + 60_000, agent: 'helperbot',
  card: { bot: 'helperbot', id: 'TASK-1', written: 0, noteAt: 0, started: true, closed: false },
  modelUsed: 'claude-sonnet-4-6', costUsd: 0.4, tokens: { input: 1000, output: 100, cacheRead: 0, cacheCreation: 0 }, ...over,
}) as Job

async function withHome(jobs: Job[], fn: (home: string, botDir: string) => Promise<void>) {
  const home = await mkdtemp(join(tmpdir(), 'syai-usage-backfill-'))
  const botDir = join(home, 'folders', 'helperbot')
  await mkdir(botDir, { recursive: true })
  await mkdir(join(home, 'bots'), { recursive: true })
  await mkdir(join(home, 'jobs'), { recursive: true })
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n`)
  for (const j of jobs) await writeFile(join(home, 'jobs', `${j.id}.json`), JSON.stringify(j))
  try { await fn(home, botDir) } finally { await rm(home, { recursive: true, force: true }) }
}

describe('usage backfill', () => {
  const jobs = [
    job('j-aaa111'),
    job('j-bbb222', { card: { bot: 'helperbot', id: 'TASK-2', written: 0, noteAt: 0, started: true, closed: true } }), // card closed before it settled
    job('j-ccc333', { card: undefined }), // no card
    job('j-ddd444', { status: 'running' }), // not finished
    job('j-eee555', { card: { bot: 'gone-bot', id: 'TASK-3', written: 0, noteAt: 0, started: true, closed: false } }), // its agent is gone
  ]

  test('writes one line per finished card job, closed card included, and nothing the second time', async () => {
    await withHome(jobs, async (home, botDir) => {
      expect(await backfillUsage(home, { skipTurns: true })).toEqual({ jobs: 2, turns: 0 })
      expect(await backfillUsage(home, { skipTurns: true })).toEqual({ jobs: 0, turns: 0 })
      const lines = await readUsageLines(botDir)
      expect(lines.map(l => l.key).sort()).toEqual(['job:j-aaa111', 'job:j-bbb222'])
      expect(new Set(lines.map(l => l.key)).size).toBe(lines.length)
    })
  })

  test('the migration runs twice with one line per key', async () => {
    await withHome(jobs, async (home, botDir) => {
      const ctx = { home, version: '0.0.0' }
      expect((await cardUsageBackfill.run(ctx))[0]).toContain('added 2 job')
      expect((await cardUsageBackfill.run(ctx))[0]).toContain('added 0 job')
      expect(await readUsageLines(botDir)).toHaveLength(2)
    })
  })
})
