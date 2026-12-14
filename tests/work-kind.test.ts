// Every piece of work carries a kind (lib/bot/work-kind.ts): the list, the board, sub-agents, jobs and the report. Invented data only.

import { describe, expect, test } from 'bun:test'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runBoard } from '../src/commands/board-cli.ts'
import { changeBoard, loadBoard } from '../src/lib/bot/board.ts'
import type { FeedEvent } from '../src/lib/bot/board-feed-event.ts'
import { jobUsageLine, readUsageLines, type UsageLine } from '../src/lib/bot/board-usage.ts'
import { buildReport, kindUsages } from '../src/lib/bot/board-usage-report.ts'
import { rebuildTurnUsage, recordTurnUsage } from '../src/lib/bot/board-usage-turns.ts'
import { kindText } from '../src/commands/board-usage-text.ts'
import { kindOfLabels, normalizeKind, parseSubagentTag, WORK_KINDS, withKind } from '../src/lib/bot/work-kind.ts'
import { createScanCache } from '../src/lib/claude/agent-scan.ts'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import { newJob } from '../src/lib/jobs/job-store.ts'
import { mkdtemp } from './tmp'

const T0 = Date.UTC(2026, 11, 5, 10, 0)
const at = (min: number) => new Date(T0 + min * 60_000).toISOString()
const NOW = T0 + 60 * 60_000
const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

describe('the kinds', () => {
  test('a short fixed list, with aliases, case and plurals normalised', () => {
    expect([...WORK_KINDS]).toEqual(['feature', 'bug', 'ui', 'design', 'review', 'upkeep', 'docs', 'chat'])
    for (const [w, k] of [['bugfix', 'bug'], ['Fix', 'bug'], ['frontend', 'ui'], ['research', 'design'], ['release', 'upkeep'], ['ops', 'upkeep'], ['tests', 'upkeep'], ['Bugs', 'bug'], ['DOCS', 'docs'], ['features', 'feature']] as const) expect(normalizeKind(w)).toBe(k)
    expect(normalizeKind('usage')).toBeNull()
    expect(normalizeKind('')).toBeNull()
  })
  test('the first label that is a kind is the card kind; topic labels stay', () => {
    expect(kindOfLabels(['usage', 'bugfix', 'docs'])).toBe('bug')
    expect(kindOfLabels(['usage', 'clones'])).toBeNull()
    expect(withKind(['usage', 'bug', 'clones'], 'ui')).toEqual(['usage', 'ui', 'clones'])
    expect(withKind(['usage'], 'docs')).toEqual(['usage', 'docs'])
  })
  test('a sub-agent description: card id, then an optional kind; nothing else is kept', () => {
    expect(parseSubagentTag('ABC-12 review: check the diff')).toEqual({ cards: ['ABC-12'], kind: 'review' })
    expect(parseSubagentTag('ABC-12 check the diff')).toEqual({ cards: ['ABC-12'], kind: null })
    expect(parseSubagentTag('abc-7')).toEqual({ cards: ['abc-7'], kind: null })
    // Named anywhere: the card counts, a kind only right after a leading id.
    expect(parseSubagentTag('check the diff for ABC-12')).toEqual({ cards: ['ABC-12'], kind: null })
    expect(parseSubagentTag('compare ABC-12 with ABC-13')).toEqual({ cards: ['ABC-12', 'ABC-13'], kind: null })
    expect(parseSubagentTag('check the diff')).toBeNull()
    expect(parseSubagentTag('')).toBeNull()
  })
})

describe('board add and edit --kind', () => {
  test('adds the label, replaces an earlier kind, keeps other labels; add without a kind says so quietly', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-kind-cli-'))
    try {
      const botDir = join(home, 'folders', 'helperbot')
      await mkdir(botDir, { recursive: true })
      await mkdir(join(home, 'bots'), { recursive: true })
      await Bun.write(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n`)
      const deps = { home, env: {}, cwd: home, now: () => new Date(NOW) }
      const a = await runBoard(['add', 'Fix the login page', '--labels', 'usage', '--kind', 'bugfix', '--why', 'asked', '--bot', 'helperbot'], deps)
      expect(a.code).toBe(0)
      expect(a.text).not.toContain('--kind')
      expect((await loadBoard(botDir, 'helperbot')).tasks[0]!.labels).toEqual(['usage', 'bug'])
      const b = await runBoard(['add', 'Tidy things', '--why', 'asked', '--bot', 'helperbot'], deps)
      expect(b.text).toContain('feature, bug, ui, design, review, upkeep, docs, chat')
      const tid = (await loadBoard(botDir, 'helperbot')).tasks[0]!.id
      const e = await runBoard(['edit', tid, '--kind', 'ui', '--bot', 'helperbot'], deps)
      expect(e.code).toBe(0)
      expect((await loadBoard(botDir, 'helperbot')).tasks[0]!.labels).toEqual(['usage', 'ui'])
      const bad = await runBoard(['edit', tid, '--kind', 'shiny', '--bot', 'helperbot'], deps)
      expect(bad.code).toBe(1)
      expect(bad.text).toContain('not a kind of work')
    } finally { await rm(home, { recursive: true, force: true }) }
  })
})

describe('jobs carry the kind', () => {
  test('the job record keeps it and its usage line stores it', () => {
    const j = newJob({ id: 'j-1', worker: 'demo-linux', prompt: 'p', card: { bot: 'helperbot', id: 'TASK-1' }, workKind: 'review' }, T0)
    expect(j.workKind).toBe('review')
    const l = jobUsageLine({ ...j, status: 'done', costUsd: 1, endedAt: T0 + 1000 })!
    expect(l.work).toBe('review')
    expect(jobUsageLine({ ...newJob({ id: 'j-2', worker: 'demo-linux', prompt: 'p', card: { bot: 'helperbot', id: 'TASK-1' } }, T0), status: 'done', costUsd: 1 })!.work).toBeUndefined()
  })
})

describe('sub-agents named by their description', () => {
  const line = (min: number, id: string) => JSON.stringify({ type: 'assistant', timestamp: at(min), message: { id, model: 'claude-sonnet-4-6', usage: { input_tokens: 1000, output_tokens: 100 } } })
  const ev = (min: number, id: string): FeedEvent => ({ ts: at(min), bot: 'helperbot', id, title: id, kind: 'status', from: 'To Do', to: 'In Progress', by: 'bot' })
  async function setup(dir: string) {
    const botDir = join(dir, 'helperbot')
    const root = join(dir, 'projects')
    const sdir = join(root, escapeCwd(botDir))
    await mkdir(join(sdir, 's1', 'subagents'), { recursive: true })
    await mkdir(botDir, { recursive: true })
    for (const t of ['One', 'Two', 'Three']) await changeBoard(botDir, { action: 'add', title: t, status: 'In Progress' }, new Date(T0))
    await Bun.write(join(sdir, 's1.jsonl'), line(1, 'm1') + '\n')
    const sub = async (id: string, description: string) => {
      await Bun.write(join(sdir, 's1', 'subagents', `agent-${id}.jsonl`), line(2, `${id}1`) + '\n')
      await Bun.write(join(sdir, 's1', 'subagents', `agent-${id}.meta.json`), JSON.stringify({ description, agentType: 'general' }))
    }
    await sub('aaa', 'TASK-3 review: check the diff')
    await sub('bbb', 'TASK-99 review: no such card')
    await sub('ccc', 'just look around')
    await sub('ddd', 'Rebase the diff for TASK-3, then TASK-99')
    await sub('eee', 'Compare TASK-1 with TASK-3')
    // Two cards open in the bucket, so untagged spend is on no card.
    return { botDir, o: { now: new Date(NOW), root, cache: createScanCache(), events: [ev(0, 'TASK-1'), ev(1, 'TASK-2')] } }
  }

  test('a card id of this board sends all of its spend to that card and kind; an unknown id or none behaves as before', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-kind-sub-'))
    try {
      const { botDir, o } = await setup(dir)
      await recordTurnUsage(botDir, 'helperbot', o)
      const subs = (await readUsageLines(botDir)).filter(l => l.source === 'subagent')
      expect(subs).toHaveLength(5)
      const a = subs.find(l => l.key.includes(':sub:aaa:'))!
      expect(a).toMatchObject({ card: 'TASK-3', work: 'review' })
      expect(subs.find(l => l.key.includes(':sub:bbb:'))).toMatchObject({ card: '' })
      expect(subs.find(l => l.key.includes(':sub:bbb:'))!.work).toBeUndefined()
      expect(subs.find(l => l.key.includes(':sub:ccc:'))).toMatchObject({ card: '' })
      // one real card named anywhere counts; two are never guessed between
      expect(subs.find(l => l.key.includes(':sub:ddd:'))).toMatchObject({ card: 'TASK-3' })
      expect(subs.find(l => l.key.includes(':sub:ddd:'))!.work).toBeUndefined()
      expect(subs.find(l => l.key.includes(':sub:eee:'))).toMatchObject({ card: '' })
      // the description text is nowhere in the ledger
      expect(JSON.stringify(await readUsageLines(botDir))).not.toContain('check the diff')
      // a second scan writes nothing
      expect(await recordTurnUsage(botDir, 'helperbot', { ...o, cache: createScanCache() })).toBe(0)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  test('a rebuild re-attributes history written before the tag was read, and counts nothing twice', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-kind-sub-'))
    try {
      const { botDir, o } = await setup(dir)
      await recordTurnUsage(botDir, 'helperbot', o)
      const total = async () => (await readUsageLines(botDir)).reduce((n, l) => n + (l.costUsd ?? 0), 0)
      const before = await total()
      // an old line for the same slot, as an earlier version wrote it: on no card
      const lines = await readUsageLines(botDir)
      const mine = lines.find(l => l.key.includes(':sub:aaa:'))!
      await Bun.write(join(botDir, 'backlog', 'usage.jsonl'), '')
      const old: UsageLine = { ...mine, card: '', key: mine.key.replace(/:TASK-3$/, ':unattributed') }
      delete old.work
      await Bun.write(join(botDir, 'backlog', 'usage.jsonl'), `${JSON.stringify(old)}\n${lines.filter(l => l.key !== mine.key).map(l => JSON.stringify(l)).join('\n')}\n`)
      const r = await rebuildTurnUsage(botDir, 'helperbot', { ...o, cache: createScanCache() })
      expect(r.written).toBeGreaterThan(0)
      const after = await readUsageLines(botDir)
      expect(after.filter(l => l.key.includes(':sub:aaa:'))).toHaveLength(1)
      expect(after.find(l => l.key.includes(':sub:aaa:'))).toMatchObject({ card: 'TASK-3', work: 'review' })
      expect(await total()).toBeCloseTo(before, 9)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  test('a rebuild does not keep the old line of a sub-agent that ran before the feed begins beside its new one', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-kind-sub-'))
    try {
      const { botDir, o } = await setup(dir)
      await recordTurnUsage(botDir, 'helperbot', o)
      const lines = await readUsageLines(botDir)
      const old = lines.map(l => (l.key.includes(':sub:aaa:') ? { ...l, card: '', work: undefined, key: l.key.replace(/:TASK-3$/, ':unattributed') } : l))
      await Bun.write(join(botDir, 'backlog', 'usage.jsonl'), `${old.map(l => JSON.stringify(l)).join('\n')}\n`)
      // The feed now begins long after the sub-agent ran.
      await rebuildTurnUsage(botDir, 'helperbot', { ...o, events: [ev(40, 'TASK-1')], cache: createScanCache() })
      const mine = (await readUsageLines(botDir)).filter(l => l.key.includes(':sub:aaa:'))
      expect(mine).toHaveLength(1)
      expect(mine[0]).toMatchObject({ card: 'TASK-3', work: 'review' })
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})

describe('the report by kind', () => {
  const ln = (key: string, card: string, cost: number, over: Partial<UsageLine> = {}): UsageLine => ({ key, card, agent: 'helperbot', kind: 'turns', at: at(0), model: 'claude-sonnet-4-6', tokens: { ...zero, input: 1 }, costUsd: cost, ...over })
  const labels = (c: string) => ({ 'TASK-1': ['usage', 'bug', 'docs'], 'TASK-2': ['usage'] } as Record<string, string[]>)[c] ?? []
  test('each line counts once; unlabeled and no-card are their own rows; the split names who spent it', () => {
    const lines = [
      ln('a', 'TASK-1', 1), // main session on a card with two kinds: counted once, as bug (the first)
      ln('b', 'TASK-1', 2, { source: 'subagent' }),
      ln('c', 'TASK-2', 4), // a card with no kind
      ln('d', '', 8, { source: 'subagent' }), // no card
      ln('e', 'TASK-2', 16, { source: 'subagent', work: 'review' }), // a tagged sub-agent differs from its card
      ln('f', 'TASK-1', 32, { kind: 'job', source: 'clone', work: 'ui' }),
      ln('g', 'TASK-1', 64, { kind: 'job' }),
      ln('h', 'TASK-1', 0.5, { costUsd: null }),
    ]
    const k = kindUsages(lines, labels)
    const by = Object.fromEntries(k.map(x => [x.kind, x]))
    expect(k.reduce((n, x) => n + x.costUsd, 0)).toBe(127)
    expect(by.bug).toMatchObject({ costUsd: 67, split: { main: 1, subagents: 2, clones: 0, jobs: 64 } })
    expect(by.review).toMatchObject({ costUsd: 16, split: { subagents: 16 } })
    expect(by.ui).toMatchObject({ costUsd: 32, split: { clones: 32 } })
    expect(by.unlabeled).toMatchObject({ costUsd: 4, label: 'Unlabeled' })
    expect(by['no-card']).toMatchObject({ costUsd: 8, label: 'On no card' })
    expect(by.bug!.share).toBeCloseTo(67 / 127, 5)
    const r = buildReport(lines, labels, { by: 'kind', now: NOW })
    expect(r.kinds).toEqual(k)
    expect(r.groups).toEqual([])
    expect(buildReport(lines, labels, { by: 'label', now: NOW }).kinds).toEqual([])
    const text = kindText(r)
    expect(text).toContain('Bug fix: $67')
    expect(text).toContain('On no card')
  })
})
