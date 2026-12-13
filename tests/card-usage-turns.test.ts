// An agent's own turns split among the cards In Progress (lib/bot/board-usage-turns.ts). Invented data only.

import { describe, expect, test } from 'bun:test'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BUCKET_MS, createScanCache } from '../src/lib/claude/agent-scan.ts'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import type { FeedEvent } from '../src/lib/bot/board-feed-event.ts'
import { readUsageLines } from '../src/lib/bot/board-usage.ts'
import { openCards, recordTurnUsage, turnSlices, workIntervals } from '../src/lib/bot/board-usage-turns.ts'
import { mkdtemp } from './tmp'

const T0 = Date.UTC(2026, 11, 5, 10, 0)
const at = (min: number) => new Date(T0 + min * 60_000).toISOString()
const ev = (min: number, id: string, kind: FeedEvent['kind'], from?: string, to?: string): FeedEvent => ({ ts: at(min), bot: 'helperbot', id, title: id, kind, from, to, by: 'bot' })
const tok = (n: number) => ({ input: n, output: 0, cacheRead: 0, cacheWrite: 0 })
const session = (buckets: [number, number][]) => ({ sessionId: 's1', model: 'claude-sonnet-4-6', buckets: new Map(buckets.map(([m, n]) => [T0 + m * 60_000, tok(n)])) })
const NOW = T0 + 60 * 60_000

describe('work intervals', () => {
  test('a card left and re-entered has two intervals; a still-open one ends now', () => {
    const iv = workIntervals([ev(0, 'T-1', 'status', 'To Do', 'In Progress'), ev(10, 'T-1', 'status', 'In Progress', 'To Do'), ev(20, 'T-1', 'status', 'To Do', 'In Progress')], NOW)
    expect(iv.map(i => [i.start - T0, i.end - T0])).toEqual([[0, 600_000], [20 * 60_000, 60 * 60_000]])
  })
  test('a card first seen leaving In Progress was open from the feed start', () => {
    const iv = workIntervals([ev(5, 'T-2', 'note'), ev(15, 'T-2', 'status', 'In Progress', 'Done')], NOW)
    expect(iv).toEqual([{ card: 'T-2', start: T0 + 5 * 60_000, end: T0 + 15 * 60_000 }])
  })
})

describe('turn slices', () => {
  test('no card open: one unattributed slice for the agent', () => {
    const out = turnSlices('helperbot', [], [session([[0, 1000]])], NOW, T0)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ card: '', agent: 'helperbot', kind: 'turns', key: `turns:helperbot:s1:${T0}:unattributed` })
    expect(out[0]!.tokens.input).toBe(1000)
  })
  test('one open card takes the whole bucket', () => {
    const iv = workIntervals([ev(-1, 'T-1', 'status', 'To Do', 'In Progress')], NOW)
    const out = turnSlices('helperbot', iv, [session([[0, 1000]])], NOW, T0 - 60_000)
    expect(out.map(l => [l.card, l.tokens.input])).toEqual([['T-1', 1000]])
    expect(out[0]!.costUsd).toBeGreaterThan(0)
  })
  test('two open cards split evenly, and the parts add back up', () => {
    const iv = workIntervals([ev(-1, 'T-1', 'status', 'To Do', 'In Progress'), ev(2, 'T-2', 'status', 'To Do', 'In Progress')], NOW)
    const out = turnSlices('helperbot', iv, [session([[0, 1000]])], NOW, T0 - 60_000)
    expect(out.map(l => [l.card, l.tokens.input])).toEqual([['T-1', 500], ['T-2', 500]])
    expect(out[0]!.costUsd).toBeCloseTo(out[1]!.costUsd!, 12)
  })
  test('a card left and re-entered counts once in a bucket it touched twice; a bucket with a gap is unattributed', () => {
    const iv = workIntervals([ev(-10, 'T-1', 'status', 'To Do', 'In Progress'), ev(1, 'T-1', 'status', 'In Progress', 'To Do'), ev(2, 'T-1', 'status', 'To Do', 'In Progress'), ev(6, 'T-1', 'status', 'In Progress', 'Done')], NOW)
    expect(openCards(iv, T0, T0 + BUCKET_MS)).toEqual(['T-1'])
    expect(openCards(iv, T0 + 10 * 60_000, T0 + 15 * 60_000)).toEqual([])
  })
  test('a bucket still open is not written', () => {
    expect(turnSlices('helperbot', [], [session([[0, 1000]])], T0 + BUCKET_MS - 1, T0)).toEqual([])
  })
})

describe('recording from transcripts', () => {
  test('a re-scan adds nothing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-turns-'))
    try {
      const botDir = join(dir, 'helperbot')
      const root = join(dir, 'projects')
      await mkdir(botDir, { recursive: true })
      await mkdir(join(root, escapeCwd(botDir)), { recursive: true })
      const line = (min: number, id: string) => JSON.stringify({ type: 'assistant', timestamp: at(min), message: { id, model: 'claude-sonnet-4-6', usage: { input_tokens: 1000, output_tokens: 100 } } })
      await Bun.write(join(root, escapeCwd(botDir), 's1.jsonl'), [line(1, 'm1'), line(7, 'm2')].join('\n') + '\n')
      const o = { now: new Date(NOW), root, cache: createScanCache(), events: [ev(0, 'T-1', 'status', 'To Do', 'In Progress')] }
      expect(await recordTurnUsage(botDir, 'helperbot', o)).toBe(2)
      expect(await recordTurnUsage(botDir, 'helperbot', { ...o, cache: createScanCache() })).toBe(0)
      const lines = await readUsageLines(botDir)
      expect(lines.map(l => l.card)).toEqual(['T-1', 'T-1'])
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})
