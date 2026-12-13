// Tests for gatherUsage — parses Claude Code's per-session JSONL transcripts
// (~/.claude/projects/<cwd-encoded>/*.jsonl) into per-bot tokens + equivalent
// API cost. Runs against a temp projects dir with hand-written transcript lines.

import { defaultClaudeProjects } from '../src/lib/core/harness-home.ts'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { appendFile, mkdir, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { encodeProjectDir, gatherUsage } from '../src/commands/usage.ts'
import { mkdtemp } from './tmp'

const costTimelineFile = '../src/ui/components/' + 'CostTimeline.tsx'
const { CostTimeline } = await import(costTimelineFile) as { CostTimeline: (props: { usage: Awaited<ReturnType<typeof gatherUsage>> }) => ReactElement }

let base: string

// One assistant transcript line as Claude Code writes it.
function line(opts: {
  id: string
  model: string
  ts: string
  input?: number
  output?: number
  cacheRead?: number
  cacheWrite?: number
  requestId?: string
}): string {
  return JSON.stringify({
    type: 'assistant',
    requestId: opts.requestId ?? `req-${opts.id}`,
    timestamp: opts.ts,
    message: {
      id: opts.id,
      model: opts.model,
      usage: {
        input_tokens: opts.input ?? 0,
        output_tokens: opts.output ?? 0,
        cache_read_input_tokens: opts.cacheRead ?? 0,
        cache_creation_input_tokens: opts.cacheWrite ?? 0,
      },
    },
  })
}

async function writeProject(dir: string, file: string, lines: string[]): Promise<void> {
  const p = join(base, dir)
  await mkdir(p, { recursive: true })
  await writeFile(join(p, file), lines.join('\n') + '\n')
}

/** A sub-agent's transcript, which Claude Code files one level down at
 *  `<project>/<sessionId>/subagents/agent-<id>.jsonl` — NOT beside the lead
 *  session's own `.jsonl`. */
async function writeSubagent(dir: string, session: string, file: string, lines: string[]): Promise<void> {
  const p = join(base, dir, session, 'subagents')
  await mkdir(p, { recursive: true })
  await writeFile(join(p, file), lines.join('\n') + '\n')
}

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'syai-usage-'))
})
afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

describe('gatherUsage', () => {
  test('attributes a project dir to a bot by its cwd and prices Opus tokens', async () => {
    const botDir = '/tmp/bots/samplebot'
    await writeProject(encodeProjectDir(botDir), 's1.jsonl', [
      // 1M input + 1M output on Opus 4.8 = $5 + $25 = $30
      line({ id: 'a', model: 'claude-opus-4-8', ts: '2026-07-05T10:00:00Z', input: 1_000_000, output: 1_000_000 }),
    ])

    const u = await gatherUsage({
      claudeProjectsDir: base,
      now: new Date('2026-07-09T00:00:00Z'),
      bots: [{ name: 'samplebot', dir: botDir }],
    })

    expect(u.projects).toHaveLength(1)
    const p = u.projects[0]!
    expect(p.bot).toBe('samplebot')
    expect(p.label).toBe('samplebot')
    expect(p.cost).toBeCloseTo(30, 5)
    expect(p.messages).toBe(1)
    expect(u.totals.cost).toBeCloseTo(30, 5)
  })

  test('dedupes messages repeated across transcripts by id+requestId', async () => {
    const dir = encodeProjectDir('/tmp/bots/dupebot')
    const dup = line({ id: 'x', model: 'claude-sonnet-5', ts: '2026-07-05T10:00:00Z', input: 1_000_000 })
    // Same line replayed into a compaction transcript — must count once.
    await writeProject(dir, 'orig.jsonl', [dup])
    await writeProject(dir, 'compacted.jsonl', [dup])

    const u = await gatherUsage({ claudeProjectsDir: base, now: new Date('2026-07-09T00:00:00Z') })
    expect(u.totals.messages).toBe(1)
    // 1M input on Sonnet 5 during the intro window (through 2026-08-31) = $2
    expect(u.totals.cost).toBeCloseTo(2, 5)
  })

  test('honors Sonnet 5 intro pricing before the cutoff and standard after', async () => {
    const dir = encodeProjectDir('/tmp/bots/sonnetbot')
    await writeProject(dir, 's.jsonl', [
      // intro window: 1M input = $2
      line({ id: 'intro', model: 'claude-sonnet-5', ts: '2026-08-15T10:00:00Z', input: 1_000_000 }),
      // after 2026-09-01: 1M input = $3
      line({ id: 'std', model: 'claude-sonnet-5', ts: '2026-09-15T10:00:00Z', input: 1_000_000 }),
    ])
    const u = await gatherUsage({ claudeProjectsDir: base, now: new Date('2026-09-20T00:00:00Z') })
    expect(u.totals.cost).toBeCloseTo(5, 5) // $2 intro + $3 standard
  })

  test('exposes cost breakdown, per-model totals, and the log date range', async () => {
    await writeProject(encodeProjectDir('/tmp/bots/mixbot'), 's.jsonl', [
      line({ id: 'o', model: 'claude-opus-4-8', ts: '2026-06-20T10:00:00Z', output: 1_000_000, cacheRead: 2_000_000 }),
      line({ id: 'h', model: 'claude-haiku-4-5', ts: '2026-07-03T10:00:00Z', input: 1_000_000 }),
    ])
    const u = await gatherUsage({ claudeProjectsDir: base, now: new Date('2026-07-09T00:00:00Z') })
    // breakdown: opus output 1M=$25, opus cache read 2M×($5×0.1)=$1, haiku input 1M=$1
    expect(u.breakdown.output).toBeCloseTo(25, 5)
    expect(u.breakdown.cacheRead).toBeCloseTo(1, 5)
    expect(u.breakdown.input).toBeCloseTo(1, 5)
    expect(u.totals.cost).toBeCloseTo(27, 5)
    // per-model, sorted by cost desc
    expect(u.models.map(m => m.model)).toEqual(['claude-opus-4-8', 'claude-haiku-4-5'])
    expect(u.models[0]!.cost).toBeCloseTo(26, 5)
    expect(u.models[0]!.priced).toBe(true)
    // range spans oldest→newest message
    expect(u.range.first).toBe('2026-06-20T10:00:00Z')
    expect(u.range.last).toBe('2026-07-03T10:00:00Z')
  })

  test('splits current-month cost from all-time', async () => {
    const dir = encodeProjectDir('/tmp/bots/timebot')
    await writeProject(dir, 's.jsonl', [
      line({ id: 'old', model: 'claude-opus-4-8', ts: '2026-06-15T10:00:00Z', output: 1_000_000 }), // $25, prior month
      line({ id: 'new', model: 'claude-opus-4-8', ts: '2026-07-02T10:00:00Z', output: 1_000_000 }), // $25, this month
    ])

    const u = await gatherUsage({ claudeProjectsDir: base, now: new Date('2026-07-09T12:00:00Z') })
    expect(u.totals.cost).toBeCloseTo(50, 5)
    expect(u.totals.costMonth).toBeCloseTo(25, 5)
    expect(u.monthLabel).toBe('July 2026')
  })

  test('prices cache read and cache write tokens', async () => {
    const dir = encodeProjectDir('/tmp/bots/cachebot')
    // Opus: cache read = input×0.1 = $0.50/MTok; cache write (5m default) = input×1.25 = $6.25/MTok
    await writeProject(dir, 's.jsonl', [
      line({ id: 'c', model: 'claude-opus-4-8', ts: '2026-07-05T10:00:00Z', cacheRead: 1_000_000, cacheWrite: 1_000_000 }),
    ])
    const u = await gatherUsage({ claudeProjectsDir: base, now: new Date('2026-07-09T00:00:00Z') })
    expect(u.totals.cost).toBeCloseTo(0.5 + 6.25, 5)
  })

  test('labels an unknown project dir readably and marks it non-bot', async () => {
    await writeProject('-Users-someone-Development-widgets', 's.jsonl', [
      line({ id: 'w', model: 'claude-haiku-4-5', ts: '2026-07-05T10:00:00Z', output: 1_000_000 }),
    ])
    const u = await gatherUsage({ claudeProjectsDir: base, now: new Date('2026-07-09T00:00:00Z') })
    expect(u.projects).toHaveLength(1)
    const p = u.projects[0]!
    expect(p.bot).toBeNull()
    expect(p.label).toBe('Development-widgets')
    expect(p.cost).toBeCloseTo(5, 5) // 1M output on Haiku = $5
  })

  test('returns empty usage when the projects dir is missing', async () => {
    const u = await gatherUsage({ claudeProjectsDir: join(base, 'nope'), now: new Date('2026-07-09T00:00:00Z') })
    expect(u.projects).toHaveLength(0)
    expect(u.totals.cost).toBe(0)
  })

  // Local YYYY-MM-DD, mirroring the implementation, so these assertions hold
  // regardless of the machine's timezone: the same Date maps to the same key
  // here as it does inside gatherUsage.
  const dayKey = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  // Local-noon timestamp for a given Y/M/D, safe from any timezone rounding it
  // onto an adjacent calendar day.
  const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12, 0, 0)

  describe('cost-over-time series', () => {
    test('buckets real per-message cost into a dense trailing daily series', async () => {
      const dir = encodeProjectDir('/tmp/bots/seriesbot')
      const d5 = at(2026, 7, 5)
      const d7 = at(2026, 7, 7)
      await writeProject(dir, 's.jsonl', [
        line({ id: 'a', model: 'claude-opus-4-8', ts: d5.toISOString(), output: 1_000_000 }), // $25 on the 5th
        line({ id: 'b', model: 'claude-opus-4-8', ts: d7.toISOString(), output: 400_000 }), // $10 on the 7th
      ])
      const now = at(2026, 7, 9)
      const u = await gatherUsage({
        claudeProjectsDir: base,
        now,
        bots: [{ name: 'seriesbot', dir: '/tmp/bots/seriesbot' }],
      })

      // Dense window: one entry per day, oldest first, consecutive, ending today.
      expect(u.series).toHaveLength(u.seriesDays)
      expect(u.series[u.series.length - 1]!.day).toBe(dayKey(now))
      for (let i = 1; i < u.series.length; i++) {
        expect(u.series[i]!.day > u.series[i - 1]!.day).toBe(true)
      }

      // Cost lands on the right days, attributed to the right label.
      const day5 = u.series.find(s => s.day === dayKey(d5))!
      const day7 = u.series.find(s => s.day === dayKey(d7))!
      expect(day5.cost).toBeCloseTo(25, 5)
      expect(day5.byLabel.seriesbot).toBeCloseTo(25, 5)
      expect(day7.cost).toBeCloseTo(10, 5)

      // A day with no transcripts is a real $0, not missing.
      const day6 = u.series.find(s => s.day === dayKey(at(2026, 7, 6)))!
      expect(day6.cost).toBe(0)
      expect(day6.byLabel).toEqual({})
      expect(day6.byModel).toEqual({})

      // Same spend, split by model instead of bot — sums to the same daily total.
      expect(day5.byModel['claude-opus-4-8']).toBeCloseTo(25, 5)
      expect(day7.byModel['claude-opus-4-8']).toBeCloseTo(10, 5)

      // The series total never exceeds all-time cost (window ⊆ history).
      const seriesTotal = u.series.reduce((a, s) => a + s.cost, 0)
      expect(seriesTotal).toBeCloseTo(35, 5)
    })

    test('splits a day across bots, and drops spend older than the window', async () => {
      await writeProject(encodeProjectDir('/tmp/bots/alpha'), 's.jsonl', [
        line({ id: 'a', model: 'claude-opus-4-8', ts: at(2026, 7, 8).toISOString(), output: 1_000_000 }), // $25
      ])
      await writeProject(encodeProjectDir('/tmp/bots/beta'), 's.jsonl', [
        line({ id: 'b', model: 'claude-opus-4-8', ts: at(2026, 7, 8).toISOString(), output: 200_000 }), // $5
        // Well before the 30-day window — must not appear in the series, but
        // still counts in all-time totals.
        line({ id: 'old', model: 'claude-opus-4-8', ts: at(2026, 5, 1).toISOString(), output: 1_000_000 }),
      ])
      const now = at(2026, 7, 9)
      const u = await gatherUsage({
        claudeProjectsDir: base,
        now,
        bots: [
          { name: 'alpha', dir: '/tmp/bots/alpha' },
          { name: 'beta', dir: '/tmp/bots/beta' },
        ],
      })

      const day8 = u.series.find(s => s.day === dayKey(at(2026, 7, 8)))!
      expect(day8.cost).toBeCloseTo(30, 5)
      expect(renderToStaticMarkup(createElement(CostTimeline, { usage: u }))).toContain('Daily cost by agent')
      expect(day8.byLabel.alpha).toBeCloseTo(25, 5)
      expect(day8.byLabel.beta).toBeCloseTo(5, 5)

      // The May spend is outside the 30-day window: absent from the series...
      const seriesTotal = u.series.reduce((a, s) => a + s.cost, 0)
      expect(seriesTotal).toBeCloseTo(30, 5)
      // ...but present in all-time cost.
      expect(u.totals.cost).toBeCloseTo(55, 5)
    })

    test('splits a day across models, matching the by-bot total', async () => {
      const dir = encodeProjectDir('/tmp/bots/multimodel')
      await writeProject(dir, 's.jsonl', [
        line({ id: 'o', model: 'claude-opus-4-8', ts: at(2026, 7, 8).toISOString(), output: 1_000_000 }), // $25
        line({ id: 'h', model: 'claude-haiku-4-5', ts: at(2026, 7, 8).toISOString(), output: 1_000_000 }), // $5
      ])
      const u = await gatherUsage({
        claudeProjectsDir: base,
        now: at(2026, 7, 9),
        bots: [{ name: 'multimodel', dir: '/tmp/bots/multimodel' }],
      })
      const day8 = u.series.find(s => s.day === dayKey(at(2026, 7, 8)))!
      expect(day8.byModel['claude-opus-4-8']).toBeCloseTo(25, 5)
      expect(day8.byModel['claude-haiku-4-5']).toBeCloseTo(5, 5)
      // by-model and by-bot are the same spend, two rollups — equal totals.
      const modelTotal = Object.values(day8.byModel).reduce((a, b) => a + b, 0)
      const labelTotal = Object.values(day8.byLabel).reduce((a, b) => a + b, 0)
      expect(modelTotal).toBeCloseTo(labelTotal, 5)
      expect(day8.cost).toBeCloseTo(30, 5)
    })

    test('empty usage still returns a dense zero-filled series', async () => {
      const u = await gatherUsage({ claudeProjectsDir: join(base, 'nope'), now: at(2026, 7, 9) })
      expect(u.series).toHaveLength(u.seriesDays)
      expect(u.series.every(s => s.cost === 0)).toBe(true)
      const html = renderToStaticMarkup(createElement(CostTimeline, { usage: u }))
      expect(html).toContain('No usage yet')
      expect(html).not.toContain('<svg')
      expect(html).not.toContain('Hover a day')
    })
  })

  test('sorts projects by all-time cost descending', async () => {
    await writeProject(encodeProjectDir('/tmp/bots/small'), 's.jsonl', [
      line({ id: 's', model: 'claude-opus-4-8', ts: '2026-07-05T10:00:00Z', output: 100_000 }),
    ])
    await writeProject(encodeProjectDir('/tmp/bots/big'), 's.jsonl', [
      line({ id: 'b', model: 'claude-opus-4-8', ts: '2026-07-05T10:00:00Z', output: 2_000_000 }),
    ])
    const u = await gatherUsage({
      claudeProjectsDir: base,
      now: new Date('2026-07-09T00:00:00Z'),
      bots: [
        { name: 'small', dir: '/tmp/bots/small' },
        { name: 'big', dir: '/tmp/bots/big' },
      ],
    })
    expect(u.projects.map(p => p.bot)).toEqual(['big', 'small'])
  })
})

// Sub-agents are where a delegating bot spends most of its money, and their
// transcripts live in a subdirectory a top-level glob never opens —
// so this suite's whole point is that the spend is COUNTED and ATTRIBUTABLE.
describe('gatherUsage · sub-agent sidechains', () => {
  test('counts sub-agent transcripts and marks their share per model', async () => {
    const botDir = '/tmp/bots/delegatebot'
    const dir = encodeProjectDir(botDir)
    // Lead session: 1M output on Opus 5 = $25.
    await writeProject(dir, 'sess-1.jsonl', [
      line({ id: 'lead', model: 'claude-opus-5', ts: '2026-07-09T10:00:00Z', output: 1_000_000 }),
    ])
    // Two builders under that session: 1M output each on Sonnet 5 = $10 each
    // during the intro window.
    await writeSubagent(dir, 'sess-1', 'agent-a.jsonl', [
      line({ id: 'sub-a', model: 'claude-sonnet-5', ts: '2026-07-09T10:05:00Z', output: 1_000_000 }),
    ])
    await writeSubagent(dir, 'sess-1', 'agent-b.jsonl', [
      line({ id: 'sub-b', model: 'claude-sonnet-5', ts: '2026-07-09T10:06:00Z', output: 1_000_000 }),
    ])

    const u = await gatherUsage({
      claudeProjectsDir: base,
      now: new Date('2026-07-09T12:00:00Z'),
      bots: [{ name: 'delegatebot', dir: botDir }],
    })

    const p = u.projects[0]!
    expect(p.messages).toBe(3) // lead + both sub-agents
    expect(p.cost).toBeCloseTo(45, 5) // $25 lead + $10 + $10 builders
    expect(p.subCost).toBeCloseTo(20, 5) // only the two sub-agents
    expect(p.subCostToday).toBeCloseTo(20, 5)

    const opus = p.models.find(m => m.model === 'claude-opus-5')!
    const sonnet = p.models.find(m => m.model === 'claude-sonnet-5')!
    // The lead's model shows no sub-agent share; the builders' model is all sub.
    expect(opus.subMessages).toBe(0)
    expect(opus.subCost).toBeCloseTo(0, 5)
    expect(sonnet.subMessages).toBe(2)
    expect(sonnet.subMessagesToday).toBe(2)
    expect(sonnet.subCost).toBeCloseTo(20, 5)
    expect(sonnet.subCostToday).toBeCloseTo(20, 5)
    expect(u.totals.subCost).toBeCloseTo(20, 5)
  })

  test('a sub-agent message replayed into the lead transcript is counted once', async () => {
    const dir = encodeProjectDir('/tmp/bots/dedupebot')
    const l = line({ id: 'shared', model: 'claude-opus-5', ts: '2026-07-09T10:00:00Z', output: 1_000_000 })
    await writeProject(dir, 'sess-1.jsonl', [l])
    await writeSubagent(dir, 'sess-1', 'agent-a.jsonl', [l])

    const u = await gatherUsage({ claudeProjectsDir: base, now: new Date('2026-07-09T12:00:00Z') })
    expect(u.totals.messages).toBe(1)
    expect(u.totals.cost).toBeCloseTo(25, 5)
  })

  test('today-scoped model fields ignore a sub-agent that ran yesterday', async () => {
    const dir = encodeProjectDir('/tmp/bots/yesterbot')
    await writeSubagent(dir, 'sess-1', 'agent-old.jsonl', [
      line({ id: 'y', model: 'claude-opus-5', ts: '2026-07-08T10:00:00Z', output: 1_000_000 }),
    ])
    await writeSubagent(dir, 'sess-1', 'agent-new.jsonl', [
      line({ id: 'n', model: 'claude-opus-5', ts: '2026-07-09T10:00:00Z', output: 1_000_000 }),
    ])
    const u = await gatherUsage({ claudeProjectsDir: base, now: new Date('2026-07-09T12:00:00Z') })
    const m = u.projects[0]!.models[0]!
    expect(m.messages).toBe(2)
    expect(m.messagesToday).toBe(1)
    expect(m.subMessagesToday).toBe(1)
    expect(m.subCostToday).toBeCloseTo(25, 5)
    expect(m.subCost).toBeCloseTo(50, 5)
  })
})

// The fleet page and /api/usage poll this; after the first walk only appended bytes are parsed.
describe('gatherUsage · incremental reads', () => {
  const NOW = new Date('2026-07-09T12:00:00Z')

  test('an append between calls is counted once, and a deleted transcript drops out', async () => {
    const dir = encodeProjectDir('/tmp/bots/growbot')
    await writeProject(dir, 'a.jsonl', [line({ id: 'm1', model: 'claude-opus-5', ts: '2026-07-09T10:00:00Z', output: 1_000_000 })])
    await writeProject(dir, 'b.jsonl', [line({ id: 'm9', model: 'claude-opus-5', ts: '2026-07-09T10:00:00Z', output: 1_000_000 })])
    expect((await gatherUsage({ claudeProjectsDir: base, now: NOW })).totals.messages).toBe(2)

    await appendFile(join(base, dir, 'a.jsonl'), line({ id: 'm2', model: 'claude-opus-5', ts: '2026-07-09T11:00:00Z', output: 1_000_000 }) + '\n')
    const u = await gatherUsage({ claudeProjectsDir: base, now: NOW })
    expect(u.totals.messages).toBe(3)
    expect(u.totals.cost).toBeCloseTo(75, 5)

    await unlink(join(base, dir, 'b.jsonl'))
    expect((await gatherUsage({ claudeProjectsDir: base, now: NOW })).totals.messages).toBe(2)
  })
})

test('under the test sandbox nothing reads the transcripts of whoever runs the tests', () => {
  expect(defaultClaudeProjects()).toStartWith(process.env.SEEYOURAI_TEST_HOME!)
})

test('matches a bot path with _, space, @, +, . and mixed case', async () => {
  const dir = '/home/demo/My Agents/my_agent@home+1.0'
  await writeProject('-home-demo-My-Agents-my-agent-home-1-0', 's.jsonl', [
    line({ id: 'm1', model: 'claude-opus-5', ts: '2026-07-09T10:00:00Z', output: 1_000_000 }),
  ])
  const u = await gatherUsage({
    claudeProjectsDir: base,
    now: new Date('2026-07-09T12:00:00Z'),
    bots: [{ name: 'my_agent', dir }],
  })
  expect(u.projects).toHaveLength(1)
  expect(u.projects[0]!.bot).toBe('my_agent')
})
