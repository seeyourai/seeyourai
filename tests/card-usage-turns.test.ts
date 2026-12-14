// An agent's own turns split among the cards In Progress (lib/bot/board-usage-turns.ts). Invented data only.

import { describe, expect, test } from 'bun:test'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BUCKET_MS, createScanCache } from '../src/lib/claude/agent-scan.ts'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import type { FeedEvent } from '../src/lib/bot/board-feed-event.ts'
import { appendUsageBatch, placesOf, readUsageLines } from '../src/lib/bot/board-usage.ts'
import { boardView, openCards, rebuildTurnUsage, recordTurnUsage, turnSlices, workIntervals } from '../src/lib/bot/board-usage-turns.ts'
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
  test('two open cards: one whole line on no card, never split (the cards are not named)', () => {
    const iv = workIntervals([ev(-1, 'T-1', 'status', 'To Do', 'In Progress'), ev(2, 'T-2', 'status', 'To Do', 'In Progress')], NOW)
    const out = turnSlices('helperbot', iv, [session([[0, 1000]])], NOW, T0 - 60_000)
    expect(out.map(l => [l.card, l.tokens.input])).toEqual([['', 1000]])
    expect(out[0]!.costUsd).toBeGreaterThan(0)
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

describe('prefix rename', () => {
  const view = (status: Record<string, string>) => boardView({ prefix: 'HB', prefixAliases: ['OLD'], tasks: Object.entries(status).map(([id, st]) => ({ id, status: st })) })
  test('a card that entered as OLD-12 and left as HB-12 is one closed interval', () => {
    const v = view({ 'HB-12': 'Done' })
    const iv = workIntervals([ev(0, 'OLD-12', 'status', 'To Do', 'In Progress'), ev(10, 'HB-12', 'status', 'In Progress', 'Done')], NOW, v)
    expect(iv).toEqual([{ card: 'HB-12', start: T0, end: T0 + 10 * 60_000 }])
  })
  test('a Done card never receives later turns, even if its leaving line is missing', () => {
    const v = view({ 'HB-12': 'Done' })
    const iv = workIntervals([ev(0, 'OLD-12', 'status', 'To Do', 'In Progress'), ev(3, 'OLD-12', 'note')], NOW, v)
    expect(iv).toEqual([{ card: 'HB-12', start: T0, end: T0 + 3 * 60_000 }])
    expect(turnSlices('helperbot', iv, [session([[30, 1000]])], NOW, T0).map(l => l.card)).toEqual([''])
  })
  test('a card gone from the board closes at its last event; one still In Progress runs to now', () => {
    const v = view({ 'HB-2': 'In Progress' })
    const iv = workIntervals([ev(0, 'OLD-1', 'status', 'To Do', 'In Progress'), ev(0, 'OLD-2', 'status', 'To Do', 'In Progress'), ev(4, 'OLD-1', 'note')], NOW, v)
    expect(iv.map(i => [i.card, i.end - T0])).toEqual([['HB-1', 4 * 60_000], ['HB-2', 60 * 60_000]])
  })
})

describe('rebuild turn lines', () => {
  test('replaces only this agent\'s turn lines, and is idempotent', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-turns-'))
    try {
      const botDir = join(dir, 'helperbot')
      const root = join(dir, 'projects')
      await mkdir(botDir, { recursive: true })
      await mkdir(join(root, escapeCwd(botDir)), { recursive: true })
      const line = (min: number, id: string) => JSON.stringify({ type: 'assistant', timestamp: at(min), message: { id, model: 'claude-sonnet-4-6', usage: { input_tokens: 1000, output_tokens: 100 } } })
      await Bun.write(join(root, escapeCwd(botDir), 's1.jsonl'), [line(1, 'm1'), line(30, 'm2')].join('\n') + '\n')
      const base = { tokens: { input: 1, output: 0, cacheRead: 0, cacheWrite: 0 }, model: null, costUsd: 1, at: at(0) }
      await appendUsageBatch(botDir, [
        { ...base, key: 'job:j1', card: 'HB-1', agent: 'helperbot', kind: 'job' },
        { ...base, key: 'turns:other:s:0:HB-1', card: 'HB-1', agent: 'otherbot', kind: 'turns' },
        { ...base, key: 'turns:helperbot:s1:wrong:OLD-9', card: 'OLD-9', agent: 'helperbot', kind: 'turns', costUsd: 5 },
      ])
      const o = { now: new Date(NOW), root, events: [ev(0, 'HB-2', 'status', 'To Do', 'In Progress'), ev(10, 'HB-2', 'status', 'In Progress', 'Done')] }
      const r1 = await rebuildTurnUsage(botDir, 'helperbot', o)
      expect(r1.before.topCards[0]).toMatchObject({ card: 'OLD-9', costUsd: 5 })
      const first = await readUsageLines(botDir)
      expect(first.filter(l => l.kind === 'job' || l.agent === 'otherbot').map(l => l.key)).toEqual(['job:j1', 'turns:other:s:0:HB-1'])
      expect(first.filter(l => l.agent === 'helperbot' && l.kind === 'turns').map(l => l.card).sort()).toEqual(['', 'HB-2'])
      await rebuildTurnUsage(botDir, 'helperbot', o)
      expect((await readUsageLines(botDir)).map(l => l.key).sort()).toEqual(first.map(l => l.key).sort())
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})

describe('sub-agents count as part of their session', () => {
  const line = (min: number, id: string, model: string, n = 1000) => JSON.stringify({ type: 'assistant', timestamp: at(min), message: { id, model, usage: { input_tokens: n, output_tokens: 100 } } })
  async function setup(dir: string) {
    const botDir = join(dir, 'helperbot')
    const root = join(dir, 'projects')
    const sdir = join(root, escapeCwd(botDir))
    await mkdir(join(sdir, 's1', 'subagents'), { recursive: true })
    await mkdir(botDir, { recursive: true })
    await Bun.write(join(sdir, 's1.jsonl'), [line(1, 'm1', 'claude-sonnet-4-6'), line(7, 'm2', 'claude-sonnet-4-6')].join('\n') + '\n')
    // two sub-agents on different models; a repeated message id in one counts once
    await Bun.write(join(sdir, 's1', 'subagents', 'agent-aaa.jsonl'), [line(2, 'a1', 'claude-opus-4-6'), line(2, 'a1', 'claude-opus-4-6'), line(8, 'a2', 'claude-opus-4-6')].join('\n') + '\n')
    await Bun.write(join(sdir, 's1', 'subagents', 'agent-bbb.jsonl'), line(3, 'b1', 'claude-haiku-4-5') + '\n')
    await Bun.write(join(sdir, 's1', 'subagents', 'agent-aaa.meta.json'), '{}')
    // bucket 0 (T0..T0+5) has one card open; bucket 1 (T0+5..T0+10) has two
    const events = [ev(0, 'T-1', 'status', 'To Do', 'In Progress'), ev(6, 'T-2', 'status', 'To Do', 'In Progress')]
    return { botDir, o: { now: new Date(NOW), root, cache: createScanCache(), events } }
  }

  test('sub-agent spend is recorded under the session, priced by its own model, with the card rule', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-sub-'))
    try {
      const { botDir, o } = await setup(dir)
      expect(await recordTurnUsage(botDir, 'helperbot', o)).toBe(5)
      const lines = await readUsageLines(botDir)
      const subs = lines.filter(l => l.source === 'subagent')
      expect(subs).toHaveLength(3)
      expect(subs.every(l => l.where?.kind === 'session' && l.agent === 'helperbot')).toBe(true)
      const a0 = subs.find(l => l.key === `turns:helperbot:s1:sub:aaa:${T0}:T-1`)!
      expect(a0.tokens.input).toBe(1000) // the repeated message id counted once
      expect(a0.model).toBe('claude-opus-4-6')
      const b0 = subs.find(l => l.key === `turns:helperbot:s1:sub:bbb:${T0}:T-1`)!
      expect(b0.model).toBe('claude-haiku-4-5')
      expect(a0.costUsd!).toBeGreaterThan(b0.costUsd!)
      // bucket with two cards open: on no card
      expect(subs.find(l => l.key === `turns:helperbot:s1:sub:aaa:${T0 + BUCKET_MS}:unattributed`)!.card).toBe('')
      // lead lines keep their old keys
      expect(lines.some(l => l.key === `turns:helperbot:s1:${T0}:T-1`)).toBe(true)
      // idempotent
      expect(await recordTurnUsage(botDir, 'helperbot', { ...o, cache: createScanCache() })).toBe(0)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  test('a rebuild writes the same lines, and a report counts them in the session place', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-sub-'))
    try {
      const { botDir, o } = await setup(dir)
      await recordTurnUsage(botDir, 'helperbot', o)
      const before = (await readUsageLines(botDir)).map(l => l.key).sort()
      const r = await rebuildTurnUsage(botDir, 'helperbot', { ...o, cache: createScanCache() })
      expect(r.written).toBe(5)
      expect((await readUsageLines(botDir)).map(l => l.key).sort()).toEqual(before)
      const lines = await readUsageLines(botDir)
      const place = placesOf(lines, 'demo-host')
      expect(place).toHaveLength(1)
      const subTotal = lines.filter(l => l.source === 'subagent').reduce((a, l) => a + (l.costUsd ?? 0), 0)
      expect(place[0]!.subagentUsd).toBeCloseTo(subTotal, 9)
      expect(place[0]!.costUsd!).toBeCloseTo(lines.reduce((a, l) => a + (l.costUsd ?? 0), 0), 9)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  test('a clone\'s sub-agents go on the clone\'s card', () => {
    const s = { sessionId: 'c1', model: 'claude-haiku-4-5', buckets: new Map([[T0, tok(500)]]), subagent: { fileId: 'x' }, clone: { card: 'T-9', since: T0, id: 'i-1' } }
    const out = turnSlices('helperbot', [], [s], NOW, T0, 'demo-host')
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ card: 'T-9', source: 'subagent', where: { kind: 'clone', clone: 'i-1' } })
  })
})

describe('sub-agent transcripts older than the feed', () => {
  const DAY = 24 * 60 * 60_000
  const NOW2 = T0 + 10 * DAY
  const dayLine = (day: number, id: string) => JSON.stringify({ type: 'assistant', timestamp: new Date(T0 + day * DAY).toISOString(), message: { id, model: 'claude-opus-4-6', usage: { input_tokens: 1000, output_tokens: 100 } } })
  test('a rebuild and a record write lines for sub-agent buckets before the feed began, on no card', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-sub-'))
    try {
      const botDir = join(dir, 'helperbot')
      const root = join(dir, 'projects')
      const sdir = join(root, escapeCwd(botDir))
      await mkdir(botDir, { recursive: true })
      for (const [s, day] of [['old1', 1], ['old2', 3], ['new1', 9]] as const) {
        await mkdir(join(sdir, s, 'subagents'), { recursive: true })
        await Bun.write(join(sdir, `${s}.jsonl`), dayLine(day, `${s}-m`) + '\n')
        await Bun.write(join(sdir, s, 'subagents', `agent-${s}a.jsonl`), [dayLine(day, `${s}-a1`), dayLine(day + 0.01, `${s}-a2`)].join('\n') + '\n')
      }
      // the feed (its newest lines only) begins on day 8; the lead buckets before it were written long ago
      const events = [ev(8 * 24 * 60, 'T-1', 'status', 'To Do', 'In Progress')]
      const oldLead = { tokens: tok(1000), model: 'claude-opus-4-6', costUsd: 1, at: at(0), agent: 'helperbot', kind: 'turns' as const }
      await appendUsageBatch(botDir, [{ ...oldLead, key: `turns:helperbot:old1:${T0 + DAY}:unattributed`, card: '' }])
      const o = { now: new Date(NOW2), root, events }
      const keys = async () => (await readUsageLines(botDir)).filter(l => l.source === 'subagent').map(l => l.key.split(':')[2]!)
      const r = await rebuildTurnUsage(botDir, 'helperbot', { ...o, cache: createScanCache() })
      expect(new Set(await keys())).toEqual(new Set(['old1', 'old2', 'new1']))
      expect((await readUsageLines(botDir)).filter(l => l.key.includes(':old1:') && l.source === 'subagent').every(l => l.card === '')).toBe(true)
      expect((await readUsageLines(botDir)).filter(l => l.key === `turns:helperbot:old1:${T0 + DAY}:unattributed`)).toHaveLength(1) // the old lead line is kept once
      const again = await rebuildTurnUsage(botDir, 'helperbot', { ...o, cache: createScanCache() })
      expect(again.written).toBe(r.written)
      expect(await recordTurnUsage(botDir, 'helperbot', { ...o, cache: createScanCache() })).toBe(0)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})
