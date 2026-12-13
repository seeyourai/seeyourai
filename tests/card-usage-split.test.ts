// Idle turns, turn kinds, and clones' spend in the usage ledger. Invented data only.

import { describe, expect, test } from 'bun:test'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createScanCache } from '../src/lib/claude/agent-scan.ts'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import type { FeedEvent } from '../src/lib/bot/board-feed-event.ts'
import { jobUsageLine, readUsageLines } from '../src/lib/bot/board-usage.ts'
import { buildReport } from '../src/lib/bot/board-usage-report.ts'
import { rebuildTurnUsage, recordTurnUsage } from '../src/lib/bot/board-usage-turns.ts'
import { reportText } from '../src/commands/board-usage-text.ts'
import { newJob, type Job } from '../src/lib/jobs/job-store.ts'
import { parseToolCall } from '../src/lib/jobs/job-tools.ts'
import { mkdtemp } from './tmp'

const D0 = Date.UTC(2026, 11, 5, 0, 0)
const at = (hour: number, min = 0) => new Date(D0 + (hour * 60 + min) * 60_000).toISOString()
const ev = (ts: string, id: string, kind: FeedEvent['kind'], from?: string, to?: string): FeedEvent => ({ ts, bot: 'helperbot', id, title: id, kind, from, to, by: 'bot' })
const NOW = new Date(D0 + 24 * 3600_000)

const user = (ts: string, text: string) => JSON.stringify({ type: 'user', timestamp: ts, message: { role: 'user', content: text } })
const toolResult = (ts: string) => JSON.stringify({ type: 'user', timestamp: ts, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'ok' }] } })
const turn = (ts: string, id: string, model = 'claude-sonnet-4-6') => JSON.stringify({ type: 'assistant', timestamp: ts, message: { id, model, usage: { input_tokens: 1000, output_tokens: 100 } } })

async function setup(files: Record<string, string>) {
  const dir = await mkdtemp(join(tmpdir(), 'syai-split-'))
  const botDir = join(dir, 'helperbot')
  const root = join(dir, 'projects')
  await mkdir(botDir, { recursive: true })
  await mkdir(join(root, escapeCwd(botDir)), { recursive: true })
  for (const [name, text] of Object.entries(files)) await Bun.write(join(root, escapeCwd(botDir), `${name}.jsonl`), text)
  return { dir, botDir, root }
}

// A card was In Progress 10:00-11:00 and closed; nothing was In Progress 01:00-08:00 (before the feed's first line).
const feed = [ev(at(10), 'HB-1', 'status', 'To Do', 'In Progress'), ev(at(11), 'HB-1', 'status', 'In Progress', 'Done'), ev(at(1), 'HB-0', 'added', undefined, 'Done')]

describe('idle turns land in no card', () => {
  test('chat and schedule turns while nothing is In Progress are kept, split by kind', async () => {
    const s = await setup({
      main: [
        user(at(2), '<channel source="telegram" chat_id="1">hello</channel>'), turn(at(2, 1), 'a1'), toolResult(at(2, 2)), turn(at(2, 3), 'a2'),
        user(at(4), '[scheduled-tick 04:00] run the "upkeep" schedule'), turn(at(4, 1), 'b1'),
        user(at(6), '<channel source="mail" from="peer">hi</channel>'), turn(at(6, 1), 'c1'),
        user(at(10, 30), '<channel source="telegram" chat_id="1">busy</channel>'), turn(at(10, 31), 'd1'),
      ].join('\n') + '\n',
    })
    try {
      const r = await rebuildTurnUsage(s.botDir, 'helperbot', { now: NOW, root: s.root, events: feed })
      expect(r.after.unattributedUsd).toBeGreaterThan(0)
      const lines = (await readUsageLines(s.botDir)).filter(l => l.agent === 'helperbot')
      const idle = lines.filter(l => !l.card)
      expect(idle.map(l => l.source).sort()).toEqual(['chat', 'mail', 'schedule'])
      expect(idle.find(l => l.source === 'chat')!.tokens.input).toBe(2000) // a1 and a2: the tool result did not start a new kind
      expect(lines.filter(l => l.card === 'HB-1').map(l => l.source)).toEqual(['chat'])
      // idempotent
      const again = await rebuildTurnUsage(s.botDir, 'helperbot', { now: NOW, root: s.root, events: feed })
      expect(again.written).toBe(r.written)
    } finally { await rm(s.dir, { recursive: true, force: true }) }
  })

  test('a card that was never closed in the feed but is Done now does not take the night', async () => {
    const s = await setup({ main: [user(at(3), '[scheduled-tick 03:00] x'), turn(at(3, 1), 'a1')].join('\n') + '\n' })
    try {
      const events = [ev(at(0), 'HB-5', 'status', 'To Do', 'In Progress'), ev(at(1), 'HB-5', 'note')]
      // The board has HB-5 as Done now (its leaving line was lost): it closes at its last line, 01:00.
      const { writeFile, mkdir: mk } = await import('node:fs/promises')
      const tasks = join(s.botDir, 'backlog', 'tasks')
      await mk(tasks, { recursive: true })
      await writeFile(join(s.botDir, 'backlog', 'config.yml'), 'project_name: "x"\ntask_prefix: "HB"\nstatuses: ["To Do", "In Progress", "Done"]\n')
      await writeFile(join(tasks, 'hb-5 - Upkeep.md'), '---\nid: HB-5\ntitle: Upkeep\nstatus: Done\nassignee: []\nlabels: []\ncreated_date: 2026-12-05\n---\n')
      await recordTurnUsage(s.botDir, 'helperbot', { now: NOW, root: s.root, events, cache: createScanCache() })
      const l = (await readUsageLines(s.botDir)).filter(x => x.kind === 'turns')
      expect(l.map(x => [x.card, x.source])).toEqual([['', 'schedule']])
    } finally { await rm(s.dir, { recursive: true, force: true }) }
  })

  test('a model with no known price leaves the cost unknown, not $0, and the report says so', async () => {
    const s = await setup({ main: [user(at(2), 'hi'), turn(at(2, 1), 'a1', 'some-future-model-9')].join('\n') + '\n' })
    try {
      await recordTurnUsage(s.botDir, 'helperbot', { now: NOW, root: s.root, events: feed, cache: createScanCache() })
      const lines = await readUsageLines(s.botDir)
      expect(lines).toHaveLength(1)
      expect(lines[0]!.costUsd).toBeNull()
      const r = buildReport(lines, () => [], { now: NOW.getTime() })
      expect(r.unattributed.costUsd).toBe(0)
      expect(reportText(r)).toContain('by kind: chat n/a (1,100 tokens)')
    } finally { await rm(s.dir, { recursive: true, force: true }) }
  })
})

describe('clones', () => {
  test('a local clone\'s own session lands on its card and is not split over the agent\'s open cards', async () => {
    const s = await setup({
      main: [user(at(10, 5), 'hello'), turn(at(10, 6), 'a1')].join('\n') + '\n',
      'clone-session-1': [user(at(10, 10), 'start'), turn(at(10, 11), 'k1'), turn(at(10, 40), 'k2')].join('\n') + '\n',
    })
    try {
      const o = { now: NOW, root: s.root, events: feed, clones: [{ sessionId: 'clone-session-1', card: 'HB-9', since: D0 + 10 * 3600_000 }] }
      await recordTurnUsage(s.botDir, 'helperbot', o)
      const lines = await readUsageLines(s.botDir)
      const clone = lines.filter(l => l.source === 'clone')
      expect(clone.map(l => l.card)).toEqual(['HB-9', 'HB-9'])
      expect(clone.reduce((a, l) => a + l.tokens.input, 0)).toBe(2000)
      expect(lines.filter(l => l.card === 'HB-1').map(l => l.tokens.input)).toEqual([1000]) // only the agent's own turn
      const report = buildReport(lines, () => [], { by: 'agent', now: NOW.getTime() })
      expect(report.groups.find(g => g.key === 'helperbot')!.cards).toBe(2) // HB-1 and HB-9, both in the agent's total
    } finally { await rm(s.dir, { recursive: true, force: true }) }
  })

  test('a clone started from a fork does not count the history it copied', async () => {
    const s = await setup({ fork: [turn(at(9, 0), 'old'), turn(at(10, 11), 'new')].join('\n') + '\n' })
    try {
      await recordTurnUsage(s.botDir, 'helperbot', { now: NOW, root: s.root, events: feed, clones: [{ sessionId: 'fork', card: 'HB-9', since: D0 + 10 * 3600_000 }] })
      expect((await readUsageLines(s.botDir)).map(l => l.tokens.input)).toEqual([1000])
    } finally { await rm(s.dir, { recursive: true, force: true }) }
  })

  const remote = (o: Partial<Job>): Job => ({ ...newJob({ id: 'j-1', worker: 'demo-linux', prompt: 'p', askedBy: 'helperbot' }, D0), agent: 'helperbot', status: 'done', endedAt: D0 + 3600_000, clone: { id: 'i-0123abcd', task: 't', session: 's', address: 'a', thread: 'i-0123abcd', questions: [], card: { id: 'HB-9', bot: 'helperbot' } }, ...o } as Job)
  test('a remote clone counts the cost its job record has, and shows unknown when the runner reported none', () => {
    const known = jobUsageLine(remote({ costUsd: 0.42 }))!
    expect(known).toMatchObject({ card: 'HB-9', agent: 'helperbot', source: 'clone', costUsd: 0.42 })
    const unknown = jobUsageLine(remote({}))!
    expect(unknown).toMatchObject({ card: 'HB-9', source: 'clone', costUsd: null })
    expect(unknown.tokens.input).toBe(0)
  })
  test('a clone on this computer is read from its transcript, not its job record', () => {
    expect(jobUsageLine(remote({ worker: 'this-computer', costUsd: 1 }))).toBeNull()
  })
  test('the Stop hook\'s reply carries the clone\'s session id', () => {
    const r = parseToolCall({ tool: 'reply', text: 'hi', session: 'c0ffee00-1111-2222-3333-444455556666' })
    expect(r).toMatchObject({ ok: true, call: { tool: 'reply', session: 'c0ffee00-1111-2222-3333-444455556666' } })
    expect(parseToolCall({ tool: 'reply', text: 'hi', session: '../x' })).toMatchObject({ ok: true, call: { tool: 'reply' } })
  })
})
