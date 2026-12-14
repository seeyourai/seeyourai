// The last-N-hours usage: turn triggers, cards per turn, the window report, the CLI text, and the job-record fixes
// for the where view (host from the job, clones on a worker, list-price marks). Invented data only.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cardsInCommand, triggerOf } from '../src/lib/claude/turn-trace.ts'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import { buildWindowReport, formatWindowText, windowHours } from '../src/lib/bot/usage-window.ts'
import { gatherWindow } from '../src/commands/usage-window.ts'
import { jobUsageLine, placesOf, withJobRecords, type UsageLine } from '../src/lib/bot/board-usage.ts'
import { buildReport } from '../src/lib/bot/board-usage-report.ts'
import type { Job } from '../src/lib/jobs/job-store.ts'
import { LOCAL_WORKER } from '../src/lib/jobs/run-record.ts'
import { mkdtemp } from './tmp'

const NOW = Date.UTC(2026, 11, 14, 12, 0)
const ago = (h: number) => new Date(NOW - h * 3_600_000).toISOString()

describe('trigger detection', () => {
  const t = (text: string) => triggerOf(text)
  test('web chat names its thread', () => expect(t('<channel source="web" id="m1" thread="th-7">\nhello</channel>')).toMatchObject({ kind: 'chat', label: 'th-7' }))
  test('telegram is named by user, never by chat id', () => {
    const r = t('<channel source="plugin:telegram:telegram" chat_id="123" user="Pat">\nhi</channel>')!
    expect(r).toMatchObject({ kind: 'telegram', label: 'Pat' })
    expect(JSON.stringify(r)).not.toContain('123')
  })
  test('a job notice, another agent and the dashboard are told apart', () => {
    expect(t('<channel source="mail" from="job-service" subject="job j-ab12 ended">\nbody</channel>')).toMatchObject({ kind: 'job', label: 'job-service' })
    expect(t('<channel source="mail" from="job-service" subject="x">\njob j-ab12 ended: done</channel>')).toMatchObject({ kind: 'job' })
    expect(t('<channel source="mail" from="otherbot" subject="hello">\nhi</channel>')).toMatchObject({ kind: 'agent-mail', label: 'otherbot' })
    expect(t('<channel source="mail" from="dashboard" subject="x">\nhi</channel>')).toMatchObject({ kind: 'other', label: 'dashboard' })
  })
  test('a schedule tick (typed or by channel) names the schedule', () => {
    expect(t('[scheduled-tick 2026-12-14 09:00] Time to run the "brief" schedule. Do it.')).toMatchObject({ kind: 'schedule', label: 'brief' })
    expect(t('<channel source="scheduler" schedule="digest" id="x">\ngo</channel>')).toMatchObject({ kind: 'schedule', label: 'digest' })
  })
  test('typed text is the terminal; compaction is system; reminders and notifications start nothing', () => {
    expect(t('fix the thing')).toMatchObject({ kind: 'terminal' })
    expect(t('This session is being continued from a previous conversation')).toMatchObject({ kind: 'system' })
    expect(t('<system-reminder>x</system-reminder>')).toBeNull()
    expect(t('<task-notification>x</task-notification>')).toBeNull()
    expect(t('')).toBeNull()
  })
  test('card ids in the trigger are kept, the message text is not', () => {
    const r = t('<channel source="web" thread="a">\nplease look at TASK-12 today, secret words</channel>')!
    expect(r.cards).toEqual(['TASK-12'])
    expect(JSON.stringify(r)).not.toContain('secret')
  })
})

describe('cards from board commands', () => {
  test('the id after the verb, per command', () => {
    expect(cardsInCommand('seeyourai board start TASK-3')).toEqual(['TASK-3'])
    expect(cardsInCommand('seeyourai board note TASK-4 "see TASK-9" && seeyourai board done TASK-5 --why x')).toEqual(['TASK-4', 'TASK-5'])
    expect(cardsInCommand('seeyourai board add "new card TASK-8"')).toEqual([])
    expect(cardsInCommand('seeyourai board list')).toEqual([])
    expect(cardsInCommand('ls TASK-1')).toEqual([])
  })
})

describe('the window report', () => {
  const item = (o: Partial<Parameters<typeof buildWindowReport>[0][number]>) => ({ agent: 'helperbot', session: 's1', where: { kind: 'session' as const, host: 'demo-host' }, kind: 'chat' as const, label: '', cards: [] as string[], usd: 1, ...o })
  const cards = new Map([['TASK-1', { title: 'Fix it', labels: ['bug'], status: 'Done', updated: ago(2) }], ['TASK-2', { title: 'Plan', labels: ['design'], status: 'In Progress' }]])
  test('shares, a shared turn is flagged, done cards are marked', () => {
    const r = buildWindowReport([item({ usd: 3, cards: ['TASK-1'] }), item({ usd: 2, kind: 'schedule', label: 'brief', cards: ['TASK-1', 'TASK-2'] }), item({ usd: 5, kind: 'schedule', label: 'brief' })], cards, { from: NOW - 24 * 3_600_000, to: NOW })
    expect(r.totalUsd).toBe(10)
    expect(r.byTrigger.map(x => [x.kind, x.usd, x.pct])).toEqual([['schedule', 7, 70], ['chat', 3, 30]])
    expect(r.byTrigger[0]!.items[0]).toMatchObject({ label: 'brief', usd: 7 })
    const c1 = r.byCard.find(c => c.card === 'TASK-1')!
    expect(c1).toMatchObject({ usd: 4, exactUsd: 3, sharedUsd: 1, sharedWith: 2, done: true, title: 'Fix it', labels: ['bug'] })
    expect(r.byCard.find(c => c.card === 'TASK-2')).toMatchObject({ done: false, sharedWith: 2 })
    expect(r.noCard).toMatchObject({ usd: 5, pct: 50 })
  })
  test('hours, and the text a person reads', () => {
    expect(windowHours('90m')).toBe(1.5)
    expect(() => windowHours('soon')).toThrow()
    const r = buildWindowReport([item({ usd: 2, cards: ['TASK-1', 'TASK-2'] })], cards, { from: NOW - 3_600_000, to: NOW })
    expect(formatWindowText(r, 'trigger')).toContain('Chat with you')
    const text = formatWindowText(r, 'card')
    expect(text).toContain('shared with 1 other card')
    expect(text).toContain('{bug}')
    expect(formatWindowText(r, 'where')).toContain('demo-host')
  })
})

describe('gatherWindow over transcripts', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp('usage-window-') })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  const user = (ts: string, text: string) => JSON.stringify({ type: 'user', timestamp: ts, message: { role: 'user', content: text } })
  // opus: 40,000 output tokens = $1.00
  const asst = (ts: string, id: string, cmd?: string, out = 40_000) => JSON.stringify({
    type: 'assistant', timestamp: ts, requestId: `r-${id}`,
    message: { id, model: 'claude-opus-4-5', usage: { input_tokens: 0, output_tokens: out }, content: cmd ? [{ type: 'tool_use', name: 'Bash', input: { command: cmd } }] : [{ type: 'text', text: 'ok' }] },
  })

  test('turns by trigger, cards, sub-agents, and the window', async () => {
    const botDir = join(dir, 'work', 'helperbot')
    const proj = join(dir, 'projects', escapeCwd(botDir))
    await mkdir(join(proj, 'sess1', 'subagents'), { recursive: true })
    await writeFile(join(proj, 'sess1.jsonl'), [
      user(ago(30), '<channel source="web" thread="th-1">\nhello</channel>'), asst(ago(30), 'm0'), // outside a 24h window
      user(ago(5), '<channel source="web" thread="th-1">\nwork on it</channel>'),
      asst(ago(5), 'm1', 'seeyourai board start TASK-1'),
      asst(ago(5), 'm1', 'seeyourai board start TASK-1'), // the same message again: counted once
      asst(ago(4.9), 'm2', 'seeyourai board note TASK-2 "x"'),
      user(ago(3), '[scheduled-tick 2026-12-14 09:00] Time to run the "brief" schedule.'), asst(ago(3), 'm3'),
      user(ago(2), '<channel source="mail" from="job-service" subject="job j-1 ended">\nok</channel>'), asst(ago(2), 'm4', 'seeyourai board done TASK-1'),
      '',
    ].join('\n'))
    await writeFile(join(proj, 'sess1', 'subagents', 'agent-a1.jsonl'), [user(ago(3), 'sub prompt'), asst(ago(2.9), 's1', undefined, 20_000)].join('\n') + '\n')
    const cards = new Map([['TASK-1', { title: 'One', labels: ['feature'], status: 'Done', updated: ago(1) }], ['TASK-2', { title: 'Two', labels: [], status: 'In Progress' }]])
    const r = await gatherWindow({ hours: 24, now: new Date(NOW), claudeProjectsDir: join(dir, 'projects'), bots: [{ name: 'helperbot', dir: botDir }], cards, ledger: [], host: 'demo-host' })
    // chat $2 (m1 once + m2), schedule $1 + sub-agent $0.50, job $1; the 30h-old turn is out.
    expect(r.totalUsd).toBe(4.5)
    const by = Object.fromEntries(r.byTrigger.map(t => [t.kind, t.usd]))
    expect(by).toEqual({ chat: 2, schedule: 1.5, job: 1 })
    expect(r.byTrigger.find(t => t.kind === 'schedule')!.items[0]!.label).toBe('brief')
    // The chat turn touched two cards: shared, split evenly; the job turn finished TASK-1 alone.
    const c1 = r.byCard.find(c => c.card === 'TASK-1')!
    expect(c1).toMatchObject({ usd: 2, exactUsd: 1, sharedUsd: 1, sharedWith: 2, done: true })
    expect(r.byCard.find(c => c.card === 'TASK-2')).toMatchObject({ usd: 1, exactUsd: 0, sharedWith: 2 })
    expect(r.noCard.usd).toBe(1.5)
    expect(r.byWhere).toEqual([expect.objectContaining({ agent: 'helperbot', kind: 'session', id: 'sess1', usd: 4.5, pct: 100 })])
    // A 1 hour window holds none of it.
    const narrow = await gatherWindow({ hours: 1, now: new Date(NOW), claudeProjectsDir: join(dir, 'projects'), bots: [{ name: 'helperbot', dir: botDir }], cards, ledger: [] })
    expect(narrow.totalUsd).toBe(0)
  })
})

describe('jobs and clones in the where view', () => {
  const tok = { input: 1_000_000, output: 0, cacheRead: 0, cacheCreation: 0 }
  const job = (over: Partial<Job> = {}): Job => ({
    id: 'j-aaa111', worker: 'demo-linux', prompt: 'x', status: 'done', createdAt: NOW - 3_600_000, endedAt: NOW - 3_000_000, agent: 'helperbot',
    card: { bot: 'helperbot', id: 'TASK-1', written: 0, noteAt: 0, started: true, closed: true }, modelUsed: 'claude-opus-4-5', ...over,
  }) as Job
  const ledger = (over: Partial<UsageLine>): UsageLine => ({ key: 'job:j-aaa111', card: 'TASK-1', agent: 'helperbot', kind: 'job', at: ago(1), model: null, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, costUsd: 3, ...over })

  test('(a) an old job line with no host takes its computer from the job record', () => {
    const old = ledger({}) // written before `where` was kept
    expect(placesOf([old], 'demo-host')[0]!.label).toBe('job on an unrecorded computer')
    const filled = withJobRecords([old], [job({ costUsd: 3 })], 'demo-host')
    expect(placesOf(filled, 'demo-host')[0]!.label).toBe('job on demo-linux')
    // A line that already says where is left alone.
    const kept = withJobRecords([ledger({ where: { kind: 'job', host: 'demo-mac', worker: 'demo-mac' } })], [job()], 'demo-host')
    expect(kept[0]!.where!.host).toBe('demo-mac')
  })

  test('(b) a clone on a worker with no card is listed from its record; a clone on this computer is not doubled', () => {
    const clone = job({ id: 'j-bbb222', card: undefined, clone: { id: 'i-3f9a1c2b' } as Job['clone'], costUsd: 7 })
    const lines = withJobRecords([], [clone, job({ id: 'j-ccc333', worker: LOCAL_WORKER, card: undefined, clone: { id: 'i-local' } as Job['clone'], costUsd: 9 })], 'demo-host')
    expect(lines.map(l => l.key)).toEqual(['job:j-bbb222'])
    const r = buildReport(lines, () => [], { by: 'where', now: NOW })
    expect(r.agents[0]!.places[0]).toMatchObject({ label: 'clone i-3f9a1c2b on demo-linux', costUsd: 7 })
    const s = buildReport(lines, () => [], { by: 'session', now: NOW })
    expect(s.sessions.map(x => x.id)).toEqual(['i-3f9a1c2b'])
  })

  test('(c) tokens without a cost show the list-price equivalent, marked approximate, never $0', () => {
    const priced = jobUsageLine(job({ tokens: tok }))!
    expect(priced).toMatchObject({ costUsd: 5, approx: true })
    const equiv = jobUsageLine(job({ equivCostUsd: 2.5 }))!
    expect(equiv).toMatchObject({ costUsd: 2.5, approx: true })
    expect(jobUsageLine(job({ costUsd: 1, tokens: tok }))!.approx).toBeUndefined()
    const places = placesOf([priced], 'demo-host')
    expect(places[0]).toMatchObject({ costUsd: 5, approxUsd: 5 })
    expect(buildReport([priced], () => [], { by: 'session', now: NOW }).sessions[0]!.approxUsd).toBe(5)
  })

  test('jobs and clones count in the window report once, with their host and ≈', async () => {
    const lines = withJobRecords([ledger({ costUsd: 3 }), ledger({ key: 'job:j-bbb222', card: '', costUsd: 2, approx: true })], [job(), job({ id: 'j-bbb222', card: undefined, clone: { id: 'i-9' } as Job['clone'] })], 'demo-host')
    const r = await gatherWindow({ hours: 24, now: new Date(NOW), claudeProjectsDir: join(await mkdtemp('uw-none-'), 'none'), bots: [], cards: new Map(), ledger: lines, host: 'demo-host' })
    expect(r.totalUsd).toBe(5)
    expect(r.approxUsd).toBe(2)
    expect(r.byWhere.map(w => [w.kind, w.host, w.usd])).toEqual([['job', 'demo-linux', 3], ['clone', 'demo-linux', 2]])
    expect(formatWindowText(r, 'where')).toContain('≈ $2.00')
  })
})

describe('the Usage page section', () => {
  test('shows cost and share on every row, and says a split card is shared', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { createElement } = await import('react')
    const file = '../src/ui/components/' + 'WindowUsage.tsx'
    const { WindowTables, WINDOW_CHOICES } = await import(file) as { WindowTables: (p: { report: ReturnType<typeof buildWindowReport> }) => ReturnType<typeof createElement>; WINDOW_CHOICES: { hours: number }[] } // typed here: a type import would pull the UI into the server typecheck
    expect(WINDOW_CHOICES.map(c => c.hours)).toEqual([1, 5, 24, 168])
    const report = buildWindowReport([{ agent: 'helperbot', session: 's1', where: { kind: 'session', host: 'demo-host' }, kind: 'schedule', label: 'brief', cards: ['TASK-1', 'TASK-2'], usd: 2 }], new Map([['TASK-1', { title: 'One', labels: ['bug'], status: 'Done' }]]), { from: NOW - 3_600_000, to: NOW })
    const html = renderToStaticMarkup(createElement(WindowTables, { report }))
    expect(html).toContain('Schedules')
    expect(html).toContain('brief')
    expect(html).toContain('100%')
    expect(html).toContain('shared with 1 other card')
  })
})
