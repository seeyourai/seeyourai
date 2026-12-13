// Where the work ran (lib/bot/usage-where.ts, board-usage.ts, board-usage-turns.ts, board-usage-report.ts). Invented data only.

import { describe, expect, test } from 'bun:test'
import { mkdir, readFile, rm, appendFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { WhereTables } from '../src/ui/components/CardUsageTables.tsx'
import { placesText } from '../src/ui/components/board-chips.tsx'
import { BUCKET_MS, createScanCache } from '../src/lib/claude/agent-scan.ts'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import type { FeedEvent } from '../src/lib/bot/board-feed-event.ts'
import { boardDir } from '../src/lib/bot/board-spaces.ts'
import { appendUsageBatch, cardUsage, jobUsageLine, readUsageLines, USAGE_LEDGER, type UsageLine } from '../src/lib/bot/board-usage.ts'
import { buildReport } from '../src/lib/bot/board-usage-report.ts'
import { recordTurnUsage, turnSlices, workIntervals } from '../src/lib/bot/board-usage-turns.ts'
import { whereLabel, whereOf } from '../src/lib/bot/usage-where.ts'
import { usageText, whereText } from '../src/commands/board-usage-text.ts'
import type { Job } from '../src/lib/jobs/job-store.ts'
import { LOCAL_WORKER } from '../src/lib/jobs/run-record.ts'
import { mkdtemp } from './tmp'

const T0 = Date.UTC(2026, 11, 5, 10, 0)
const NOW = T0 + 60 * 60_000
const at = (min: number) => new Date(T0 + min * 60_000).toISOString()
const ev = (min: number, id: string, from: string, to: string): FeedEvent => ({ ts: at(min), bot: 'helperbot', id, title: id, kind: 'status', from, to, by: 'bot' })
const tok = (n: number) => ({ input: n, output: 0, cacheRead: 0, cacheWrite: 0 })
const session = (buckets: [number, number][], extra: object = {}) => ({ sessionId: 's1', model: 'claude-sonnet-4-6', buckets: new Map(buckets.map(([m, n]) => [T0 + m * 60_000, tok(n)])), ...extra })
const HOST = 'demo-host'

const job = (over: Partial<Job> = {}): Job => ({
  id: 'j-aaa111', worker: 'demo-linux', prompt: 'x', status: 'done', createdAt: T0, endedAt: T0 + 60_000, agent: 'helperbot',
  card: { bot: 'helperbot', id: 'TASK-1', written: 0, noteAt: 0, started: true, closed: true },
  modelUsed: 'claude-sonnet-4-6', costUsd: 2.1, tokens: { input: 1000, output: 100, cacheRead: 0, cacheCreation: 0 }, ...over,
}) as Job

const line = (over: Partial<UsageLine>): UsageLine => ({ key: 'k', card: '', agent: 'helperbot', kind: 'turns', at: at(0), model: null, tokens: tok(1), costUsd: 1, ...over })

describe('the where field on each kind of line', () => {
  test('a session turn slice says session on the host', () => {
    const [l] = turnSlices('helperbot', [], [session([[0, 1000]])], NOW, T0, HOST)
    expect(l!.where).toEqual({ kind: 'session', host: HOST })
  })
  test("a local clone's slice says clone, its i- id and the host", () => {
    const [l] = turnSlices('helperbot', [], [session([[0, 1000]], { clone: { card: 'T-1', since: T0, id: 'i-3f9a1c2b' } })], NOW, T0, HOST)
    expect(l).toMatchObject({ card: 'T-1', source: 'clone', where: { kind: 'clone', host: HOST, clone: 'i-3f9a1c2b' } })
  })
  test('a job says job on its worker; this computer is named by its host', () => {
    expect(jobUsageLine(job())!.where).toEqual({ kind: 'job', host: 'demo-linux', worker: 'demo-linux' })
    const local = jobUsageLine(job({ worker: LOCAL_WORKER }))!.where!
    expect(local).toMatchObject({ kind: 'job', worker: LOCAL_WORKER })
    expect(local.host).not.toBe(LOCAL_WORKER)
  })
  test('a clone on a worker says clone, its id and that worker', () => {
    const l = jobUsageLine(job({ clone: { id: 'i-9b8c7d6e', task: 't', session: 's', address: 'a', thread: 't', questions: [] } as Job['clone'] }))!
    expect(l.where).toEqual({ kind: 'clone', host: 'demo-linux', clone: 'i-9b8c7d6e', worker: 'demo-linux' })
  })
})

describe('old lines without where', () => {
  test('are read as session on this computer, except jobs and clones', () => {
    expect(whereOf({ kind: 'turns', source: 'chat' }, HOST)).toEqual({ kind: 'session', host: HOST })
    expect(whereOf({ kind: 'turns' }, HOST)).toEqual({ kind: 'session', host: HOST })
    expect(whereOf({ kind: 'turns', source: 'clone' }, HOST)).toEqual({ kind: 'clone', host: HOST })
    expect(whereOf({ kind: 'job' }, HOST)).toEqual({ kind: 'job', host: '' })
    expect(whereOf({ kind: 'job', source: 'clone' }, HOST)).toEqual({ kind: 'clone', host: '' })
    expect(whereLabel({ kind: 'job', host: '' })).toBe('job on an unrecorded computer')
  })
  test('a ledger file with old and new lines reads both; the field is plain JSON older readers skip', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-where-'))
    try {
      await mkdir(boardDir(dir), { recursive: true })
      const old = { key: 'turns:helperbot:s:0:T-1', card: 'T-1', agent: 'helperbot', kind: 'turns', at: at(0), model: null, tokens: tok(1), costUsd: 1 }
      await appendFile(join(boardDir(dir), USAGE_LEDGER), `${JSON.stringify(old)}\n${JSON.stringify({ ...old, key: 'x', where: { kind: 'clone', host: HOST, clone: 'i-3f9a1c2b' } })}\n`)
      const got = await readUsageLines(dir)
      expect(got[0]!.where).toBeUndefined()
      expect(got[1]!.where).toEqual({ kind: 'clone', host: HOST, clone: 'i-3f9a1c2b' })
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})

describe('no split across cards', () => {
  test('one card in progress takes the whole turn; several record it once, on no card, with its full cost', () => {
    const one = workIntervals([ev(-1, 'T-1', 'To Do', 'In Progress')], NOW)
    const many = workIntervals([ev(-1, 'T-1', 'To Do', 'In Progress'), ev(-1, 'T-2', 'To Do', 'In Progress'), ev(-1, 'T-3', 'To Do', 'In Progress')], NOW)
    const a = turnSlices('helperbot', one, [session([[0, 1000]])], NOW, T0 - 60_000, HOST)
    const b = turnSlices('helperbot', many, [session([[0, 1000]])], NOW, T0 - 60_000, HOST)
    expect(a.map(l => l.card)).toEqual(['T-1'])
    expect(b).toHaveLength(1)
    expect(b[0]).toMatchObject({ card: '' })
    expect(b[0]!.costUsd).toBe(a[0]!.costUsd)
    expect(b[0]!.tokens.input).toBe(1000)
  })
})

describe('recording and dedupe', () => {
  test('a re-run adds nothing, and a bucket written under the old split is not written again', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-where-'))
    try {
      const botDir = join(dir, 'helperbot')
      const root = join(dir, 'projects')
      await mkdir(botDir, { recursive: true })
      await mkdir(join(root, escapeCwd(botDir)), { recursive: true })
      const m = (min: number, id: string) => JSON.stringify({ type: 'assistant', timestamp: at(min), message: { id, model: 'claude-sonnet-4-6', usage: { input_tokens: 1000, output_tokens: 100 } } })
      await Bun.write(join(root, escapeCwd(botDir), 's1.jsonl'), [m(1, 'm1'), m(7, 'm2')].join('\n') + '\n')
      // Bucket 0 was written before by the old rule, split over two cards.
      await appendUsageBatch(botDir, [line({ key: `turns:helperbot:s1:${T0}:T-1`, card: 'T-1' }), line({ key: `turns:helperbot:s1:${T0}:T-2`, card: 'T-2' })])
      const o = { now: new Date(NOW), root, cache: createScanCache(), events: [ev(0, 'T-1', 'To Do', 'In Progress'), ev(0, 'T-2', 'To Do', 'In Progress')] }
      expect(await recordTurnUsage(botDir, 'helperbot', o)).toBe(1)
      expect(await recordTurnUsage(botDir, 'helperbot', { ...o, cache: createScanCache() })).toBe(0)
      const keys = (await readUsageLines(botDir)).map(l => l.key)
      expect(keys).toHaveLength(3)
      expect(keys.filter(k => k.includes(`:${T0}:`))).toHaveLength(2)
      expect(keys.some(k => k.includes(`:${T0 + BUCKET_MS}:unattributed`))).toBe(true)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})

describe('by where', () => {
  const lines: UsageLine[] = [
    line({ key: 'a', card: 'T-1', costUsd: 1.2, where: { kind: 'session', host: HOST } }),
    line({ key: 'b', card: '', costUsd: 3, where: { kind: 'session', host: HOST } }),
    line({ key: 'c', card: 'T-1', costUsd: 0.4, where: { kind: 'clone', host: HOST, clone: 'i-3f9a1c2b' } }),
    line({ key: 'd', card: 'T-1', kind: 'job', costUsd: 2.1, where: { kind: 'job', host: 'demo-linux', worker: 'demo-linux' } }),
    line({ key: 'e', card: 'T-9', agent: 'gardenbot', costUsd: 0.5, where: { kind: 'session', host: 'demo-mac' } }),
    line({ key: 'f', card: '', kind: 'turns', costUsd: 0.25 }), // an old line: session on this computer
  ]
  test('totals per agent and per place are exact, sorted by cost, with no-card spend counted', () => {
    const r = buildReport(lines, () => [], { by: 'where', now: NOW, host: HOST })
    expect(r.agents.map(a => [a.agent, a.costUsd])).toEqual([['helperbot', 6.95], ['gardenbot', 0.5]])
    expect(r.agents[0]!.places.map(p => [p.label, p.costUsd])).toEqual([['session on demo-host', 4.45], ['job on demo-linux', 2.1], ['clone i-3f9a1c2b on demo-host', 0.4]])
    expect(r.groups).toEqual([])
    expect(whereText(r)).toContain('clone i-3f9a1c2b on demo-host: $0.40')
  })
  test('other groupings leave agents empty', () => {
    expect(buildReport(lines, () => [], { by: 'agent', now: NOW }).agents).toEqual([])
  })
  test('the dashboard block lists each place with its cost', () => {
    const r = buildReport(lines, () => [], { by: 'where', now: NOW, host: HOST })
    const html = renderToStaticMarkup(createElement(WhereTables, { report: r as never }))
    expect(html).toContain('session on demo-host')
    expect(html).toContain('job on demo-linux')
    expect(html).toContain('$2.10')
  })
})

describe('a card says which places worked on it', () => {
  test('cardUsage, the text and the chip text list them with their cost', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-where-'))
    try {
      await appendUsageBatch(dir, lines3())
      const u = (await cardUsage(dir, 'T-1'))!
      expect(u.places.map(p => [p.label, p.costUsd])).toEqual([['job on demo-linux', 2.1], ['session on demo-host', 1.2], ['clone i-3f9a1c2b on demo-host', 0.4]])
      expect(usageText('T-1', u)).toContain('session on demo-host $1.20 · clone i-3f9a1c2b on demo-host $0.40')
      expect(placesText(u.places)).toContain('job on demo-linux $2.10')
      expect(JSON.parse(await readFile(join(boardDir(dir), USAGE_LEDGER), 'utf8').then(t => t.split('\n')[0]!)).where.kind).toBe('session')
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})
function lines3(): UsageLine[] {
  return [
    line({ key: 'a', card: 'T-1', costUsd: 1.2, where: { kind: 'session', host: HOST } }),
    line({ key: 'c', card: 'T-1', costUsd: 0.4, where: { kind: 'clone', host: HOST, clone: 'i-3f9a1c2b' } }),
    line({ key: 'd', card: 'T-1', kind: 'job', costUsd: 2.1, where: { kind: 'job', host: 'demo-linux', worker: 'demo-linux' } }),
  ]
}
