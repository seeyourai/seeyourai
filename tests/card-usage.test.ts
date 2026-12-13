// What a card cost in LLM use: the ledger beside the board (lib/bot/board-usage.ts), `board usage <id>`, and the chip.
// Invented data only.

import { describe, expect, test } from 'bun:test'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { runBoard } from '../src/commands/board-cli.ts'
import { changeBoard, loadBoard } from '../src/lib/bot/board.ts'
import { boardDir } from '../src/lib/bot/board-spaces.ts'
import { cardUsage, jobUsageLine, recordJobUsage, USAGE_LEDGER } from '../src/lib/bot/board-usage.ts'
import type { Job } from '../src/lib/jobs/job-store.ts'
import { mkdtemp } from './tmp'

const NOW = new Date(2026, 11, 5, 10, 30)
const job = (over: Partial<Job> = {}): Job => ({
  id: 'j-aaa111', worker: 'demo-host', prompt: 'x', status: 'done', createdAt: NOW.getTime() - 60_000, endedAt: NOW.getTime(),
  agent: 'helperbot', card: { bot: 'helperbot', id: 'TASK-1', written: 0, noteAt: 0, started: true, closed: true },
  modelUsed: 'claude-sonnet-4-6', costUsd: 0.42, tokens: { input: 30_000, output: 8_000, cacheRead: 500, cacheCreation: 100 }, ...over,
}) as Job

async function withBoard(fn: (botDir: string, home: string) => Promise<void>) {
  const home = await mkdtemp(join(tmpdir(), 'syai-card-usage-'))
  const botDir = join(home, 'folders', 'helperbot')
  await mkdir(botDir, { recursive: true })
  await mkdir(join(home, 'bots'), { recursive: true })
  await Bun.write(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n`)
  await changeBoard(botDir, { action: 'add', title: 'Fix the login page' }, NOW)
  try { await fn(botDir, home) } finally { await rm(home, { recursive: true, force: true }) }
}
const lines = async (botDir: string) => (await readFile(join(boardDir(botDir), USAGE_LEDGER), 'utf8')).split('\n').filter(Boolean)

describe('the usage ledger', () => {
  test('finishing a job twice gives one line, and the card is the sum of its lines', async () => {
    await withBoard(async botDir => {
      expect(await recordJobUsage(botDir, job())).toBe(true)
      expect(await recordJobUsage(botDir, job())).toBe(false)
      expect(await lines(botDir)).toHaveLength(1)
      await recordJobUsage(botDir, job({ id: 'j-bbb222', costUsd: 0.1, tokens: { input: 1000, output: 0 } }))
      const u = (await cardUsage(botDir, 'task-1'))!
      expect(u.slices).toBe(2)
      expect(u.costUsd).toBeCloseTo(0.52)
      expect(u.tokens).toEqual({ input: 31_000, output: 8000, cacheRead: 500, cacheWrite: 100 })
      expect(JSON.parse((await lines(botDir))[0]!)).toMatchObject({ key: 'job:j-aaa111', card: 'TASK-1', agent: 'helperbot', kind: 'job', model: 'claude-sonnet-4-6', costUsd: 0.42 })
    })
  })
  test('a job without a card is on no card', async () => {
    await withBoard(async botDir => {
      expect(jobUsageLine(job({ card: undefined }))).toBeNull()
      expect(await recordJobUsage(botDir, job({ card: undefined }))).toBe(false)
      expect(await cardUsage(botDir, 'TASK-1')).toBeNull()
    })
  })
  test('cost: the reported one, else the tokens priced, else null (never 0)', async () => {
    expect(jobUsageLine(job())!.costUsd).toBe(0.42)
    const priced = jobUsageLine(job({ costUsd: undefined }))!.costUsd
    expect(priced).toBeGreaterThan(0)
    expect(jobUsageLine(job({ costUsd: undefined, modelUsed: 'local-llama' }))!.costUsd).toBeNull()
    expect(jobUsageLine(job({ costUsd: undefined, modelUsed: undefined, model: undefined }))!.costUsd).toBeNull()
    await withBoard(async botDir => {
      await recordJobUsage(botDir, job({ costUsd: undefined, modelUsed: 'local-llama' }))
      const u = (await cardUsage(botDir, 'TASK-1'))!
      expect(u.costUsd).toBeNull()
      expect(u.totalTokens).toBe(38_600)
    })
  })
})

describe('board usage', () => {
  const run = (home: string, args: string[]) => runBoard(['usage', ...args], { home, env: { BOT_NAME: '' }, cwd: join(home, 'folders', 'helperbot'), now: () => NOW })
  test('text and --json', async () => {
    await withBoard(async (botDir, home) => {
      await recordJobUsage(botDir, job())
      const t = await run(home, ['TASK-1', '--bot', 'helperbot'])
      expect(t.code).toBe(0)
      expect(t.text).toContain('TASK-1: $0.42 · 39k tok')
      expect(t.text).toContain('jobs: 1')
      const j = JSON.parse((await run(home, ['TASK-1', '--bot', 'helperbot', '--json'])).text)
      expect(j).toMatchObject({ id: 'TASK-1', slices: 1, costUsd: 0.42, totalTokens: 38_600, tokens: { input: 30_000, output: 8000, cacheRead: 500, cacheWrite: 100 } })
    })
  })
  test('a card with no data says so, in both forms', async () => {
    await withBoard(async (_b, home) => {
      expect((await run(home, ['TASK-1', '--bot', 'helperbot'])).text).toBe('TASK-1: no LLM usage recorded.')
      expect(JSON.parse((await run(home, ['TASK-1', '--bot', 'helperbot', '--json'])).text)).toMatchObject({ id: 'TASK-1', slices: 0, costUsd: null })
    })
  })
})

describe('the usage chip', () => {
  const ui = (f: string) => import(`../src/ui/${f}`)
  test('shows cost and tokens; hidden with no data; the board read carries it', async () => {
    const { UsageChip } = (await ui('components/board-chips.tsx')) as { UsageChip: (p: { usage: unknown }) => import('react').ReactElement | null }
    const html = renderToStaticMarkup(createElement(UsageChip, { usage: { costUsd: 0.42, tokens: 38_000 } }))
    expect(html).toContain('$0.42 · 38k tok')
    expect(renderToStaticMarkup(createElement(UsageChip, { usage: { costUsd: null, tokens: 5 } }))).toContain('n/a · 5 tok')
    expect(renderToStaticMarkup(createElement(UsageChip, { usage: undefined }))).toBe('')
    await withBoard(async botDir => {
      expect((await loadBoard(botDir, 'helperbot')).tasks[0]!.usage).toBeUndefined()
      await recordJobUsage(botDir, job())
      expect((await loadBoard(botDir, 'helperbot')).tasks[0]!.usage).toMatchObject({ costUsd: 0.42, tokens: 38_600 })
    })
  })
})
