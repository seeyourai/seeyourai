// The four numbers at the top of the Usage page (plan/spend.ts): sessions, jobs and clones, on every account and computer, each counted
// once, and the same as `usage --since` for the same moment. Invented data only.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { finishedJobLines, setUsageLedgerFs, type UsageLine } from '../src/board/usage.ts'
import { boardDir } from '../src/board/spaces.ts'
import { nodeTranscriptFs } from '../src/lib/claude/transcript-cache.ts'
import { LOCAL_WORKER } from '../src/lib/core/local-worker.ts'
import { escapeCwd } from '../src/lib/core/transcript.ts'
import { gatherSpend } from '../src/plan/spend.ts'
import { allTimeLabel, runningWords, type Spend, spendSplit } from '../src/plan/spend-words.ts'
import { formatUsageText, gatherUsage } from '../src/plan/usage.ts'
import { cloneSessions, usageSources } from '../src/plan/usage-sources.ts'
import { gatherWindow } from '../src/plan/usage-window-run.ts'
import type { Job } from '../src/workers/job-store.ts'
import { mkdtemp } from './tmp'

// Wednesday 16 December 2026, local time: the week began on Monday the 14th.
const at = (day: number, hour = 9, month = 11): number => new Date(2026, month, day, hour).getTime()
const NOW = new Date(at(16, 15))
const iso = (ms: number) => new Date(ms).toISOString()
const sinceMidnight = 15 // hours

/** One answer that costs `usd`: 40,000 output tokens of this model are $1. */
const says = (id: string, ms: number, usd: number) => JSON.stringify({
  type: 'assistant', timestamp: iso(ms), requestId: `r-${id}`,
  message: { id, model: 'claude-opus-4-5', usage: { input_tokens: 0, output_tokens: usd * 40_000 }, content: [{ type: 'text', text: 'ok' }] },
})
const job = (id: string, over: Partial<Job> = {}): Job => ({ id, worker: 'demo-linux', prompt: 'x', status: 'done', createdAt: at(16, 8), endedAt: at(16, 9), agent: 'helperbot', ...over }) as Job
const card = { bot: 'helperbot', id: 'TASK-1', written: 0, noteAt: 0, started: true, closed: true }
const clone = (id: string, over: Partial<NonNullable<Job['clone']>> = {}) => ({ id, questions: [], ...over }) as unknown as Job['clone']
const line = (id: string, usd: number | null, over: Partial<UsageLine> = {}): UsageLine => ({
  key: `job:${id}`, card: 'TASK-1', agent: 'helperbot', kind: 'job', at: iso(at(16, 9)), model: null, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, costUsd: usd,
  where: { kind: 'job', host: 'demo-linux', worker: 'demo-linux' }, ...over,
})

let dir: string
let bot: { name: string; dir: string }
let projects: string
beforeEach(async () => {
  dir = await mkdtemp('usage-spend-')
  bot = { name: 'helperbot', dir: join(dir, 'work', 'helperbot') }
  projects = join(dir, 'projects')
  await mkdir(projects)
})
afterEach(async () => { setUsageLedgerFs(); await rm(dir, { recursive: true, force: true }) })

async function transcript(root: string, cwd: string, session: string, lines: string[]): Promise<void> {
  const d = join(root, escapeCwd(cwd))
  await mkdir(join(d, session, '..'), { recursive: true })
  const file = join(d, `${session}.jsonl`)
  await writeFile(file, `${lines.join('\n')}\n`)
}
const base = (over: { jobs?: Job[]; roots?: string[]; ledger?: UsageLine[] } = {}) => ({ bots: [bot], now: NOW, claudeProjectsDir: projects, jobs: [], roots: [], ledger: [], ...over })
const spendOf = async (over: Parameters<typeof base>[0] = {}): Promise<Spend> => (await gatherSpend(base(over))).spend
/** What `usage --since <since midnight>` says for the same moment. */
const todayByWindow = async (over: Parameters<typeof base>[0] = {}) => gatherWindow({ ...base(over), hours: sinceMidnight, cards: new Map(), host: 'demo-host' })

describe('what the four numbers count', () => {
  test('sessions, clones here, jobs and clones elsewhere, another account and other folders; today is what `usage --since` says', async () => {
    await transcript(projects, bot.dir, 'lead', [says('m1', at(16), 1), says('m2', at(15), 2), says('m3', at(5), 4), says('m4', at(20, 9, 10), 8)])
    await transcript(projects, bot.dir, 'lead/subagents/agent-a1', [says('s1', at(16, 10), 16)])
    await transcript(projects, bot.dir, 'cloned', [says('c1', at(16, 11), 32)])
    const account = join(dir, 'account', 'projects')
    await transcript(account, bot.dir, 'cloned-2', [says('c2', at(16, 12), 64)])
    await transcript(projects, join(dir, 'elsewhere'), 'own', [says('o1', at(16), 128)])
    const over = {
      roots: [account],
      jobs: [
        job('j-local111', { worker: LOCAL_WORKER, clone: clone('i-1', { sessionId: 'cloned' }) }), job('j-local222', { worker: LOCAL_WORKER, clone: clone('i-2', { sessionId: 'cloned-2' }) }),
        job('j-nocard11', { costUsd: 256 }), job('j-carded11', { costUsd: 512, card }), job('j-remote11', { costUsd: 1024, clone: clone('i-3') }),
        job('j-lastweek', { costUsd: 2048, createdAt: at(9), endedAt: at(10) }), job('j-overnight', { costUsd: 4096, createdAt: at(15, 23), endedAt: at(16, 1) }),
      ],
      ledger: [line('j-carded11', 512)],
    }
    const s = await spendOf(over)
    expect(s.sessions).toEqual({ today: 17, week: 19, month: 23, all: 31 })
    const today = 32 + 64 + 256 + 512 + 1024 + 4096 // a job counts whole on the day it ended
    expect(s.delegated).toEqual({ today, week: today, month: today + 2048, all: today + 2048 })
    expect(s.other).toEqual({ today: 128, week: 128, month: 128, all: 128 })
    for (const k of ['today', 'week', 'month', 'all'] as const) expect(s.total[k]).toBe(s.sessions[k] + s.delegated[k] + s.other[k])
    const w = await todayByWindow(over)
    // The one difference: `--since` is about the agents, and leaves other folders out.
    expect(w.totalUsd).toBe(s.total.today - s.other.today)
    // And it tells sessions from jobs and clones the same way.
    expect(w.byWhere.filter(x => x.kind === 'session').reduce((n, x) => n + x.usd, 0)).toBe(s.sessions.today)
  })

  test('a job still running, or one that ended with no known cost, adds nothing and is not guessed', async () => {
    const jobs = [job('j-running1', { status: 'running', endedAt: undefined, costUsd: 5 }), job('j-nocost11', { card }), job('j-badtime1', { costUsd: 5, endedAt: NaN })]
    const s = await spendOf({ jobs, ledger: [line('j-nocost11', null)] })
    expect(s.total.all).toBe(0)
    expect(s.running).toBe(1)
  })

  test('the plan buckets, totals and tables of the plain read stay as they are', async () => {
    await transcript(projects, bot.dir, 'cloned', [says('c1', at(16), 3)])
    const account = join(dir, 'account', 'projects')
    await transcript(account, bot.dir, 'x', [says('x1', at(16), 7)])
    const plain = await gatherUsage({ bots: [bot], now: NOW, claudeProjectsDir: projects })
    const { spend, ...more } = await gatherSpend(base({ roots: [account], jobs: [job('j-one11111', { costUsd: 9 })] }))
    expect(more).toEqual(plain)
    expect(Object.values(plain.buckets)).toEqual([3])
    expect(spend.total.all).toBe(19)
  })
})

describe('nothing twice', () => {
  test('a job on this computer whose session folder is still there', async () => {
    const id = 'j-abc123456'
    for (const d of [join(dir, 'local-jobs', 'run-1', id), join(dir, 'jobs', id)]) await transcript(projects, d, 'sess', [says(`m-${d}`, at(16), 5)])
    const over = { jobs: [job(id, { worker: LOCAL_WORKER, costUsd: 5 })] }
    expect((await spendOf(over)).total.today).toBe(5)
    expect((await todayByWindow(over)).totalUsd).toBe(5)
  })

  test('a clone on this computer: its transcript counts, its ledger turns and any job line do not', async () => {
    await transcript(projects, bot.dir, 'cloned', [says('c1', at(16), 6)])
    const over = {
      jobs: [job('j-clone1111', { worker: LOCAL_WORKER, card, clone: clone('i-1', { sessionId: 'cloned', card: { id: 'TASK-1', bot: 'helperbot' } }), costUsd: 6 })],
      ledger: [
        line('x', 6, { key: `turns:helperbot:cloned:${at(16)}:TASK-1:clone`, kind: 'turns', source: 'clone', where: { kind: 'clone', host: 'demo-host', clone: 'i-1' } }),
        line('j-clone1111', 6, { source: 'clone', where: { kind: 'clone', host: 'demo-host', clone: 'i-1', worker: LOCAL_WORKER } }),
      ],
    }
    const s = await spendOf(over)
    expect([s.sessions.today, s.delegated.today, s.total.today]).toEqual([0, 6, 6])
    const w = await todayByWindow(over)
    expect(w.totalUsd).toBe(6)
    // The report still says which clone, and its card.
    expect(w.byWhere).toEqual([expect.objectContaining({ kind: 'clone', id: 'i-1', host: 'demo-host', usd: 6 })])
    expect(w.byCard).toEqual([expect.objectContaining({ card: 'TASK-1', usd: 6 })])
    // A ledger line of it whose job record is gone does not count either.
    expect(finishedJobLines(over.ledger, [], 'demo-host')).toEqual([])
  })

  test('one ledger line seen from two boards, and beside its job record', async () => {
    const over = { jobs: [job('j-carded11', { card, costUsd: 7 })], ledger: [line('j-carded11', 7), line('j-carded11', 7), line('j-pruned11', 2)] }
    expect((await spendOf(over)).total.today).toBe(9) // the record of the second job is gone; its line is what is left
    expect((await todayByWindow(over)).totalUsd).toBe(9)
    // A line written before the cost came in: the record has it.
    expect((await spendOf({ jobs: over.jobs, ledger: [line('j-carded11', null)] })).total.today).toBe(7)
  })

  test('two agents on one board: its ledger is read once', async () => {
    const other = { name: 'otherbot', dir: bot.dir }
    await mkdir(boardDir(bot.dir), { recursive: true })
    await writeFile(join(boardDir(bot.dir), 'usage.jsonl'), `${JSON.stringify(line('j-pruned11', 3))}\n`)
    let read = 0
    setUsageLedgerFs({ stat: nodeTranscriptFs.stat, open: async p => { const h = await nodeTranscriptFs.open(p); return { read: async (b, from) => { const n = await h.read(b, from); read += n; return n }, close: () => h.close() } } })
    const { ledger: _none, ...o } = base()
    expect((await gatherSpend({ ...o, bots: [bot, other] })).spend.total.all).toBe(3)
    const once = read
    expect(once).toBeGreaterThan(0)
    // The page asks every minute: an unchanged ledger is not read again.
    expect((await gatherSpend({ ...o, bots: [bot, other] })).spend.total.all).toBe(3)
    expect(read).toBe(once)
  })

  test('a clone that carries on a conversation: what it copied counts once, for whoever spent it', async () => {
    const before = says('m1', at(16, 8), 1), first = says('c1', at(16, 10), 2)
    await transcript(projects, bot.dir, 'lead', [before])
    await transcript(projects, bot.dir, 'a-first', [before, first])
    await transcript(projects, bot.dir, 'b-second', [before, first, says('c2', at(16, 12), 4)])
    const jobs = [
      job('j-first1111', { worker: LOCAL_WORKER, createdAt: at(16, 9), clone: clone('i-1', { sessionId: 'a-first', forkSession: 'lead' }) }),
      job('j-second111', { worker: LOCAL_WORKER, createdAt: at(16, 11), clone: clone('i-2', { sessionId: 'b-second', forkSession: 'a-first' }) }),
    ]
    const s = await spendOf({ jobs })
    expect([s.sessions.today, s.delegated.today]).toEqual([1, 6])
    expect((await todayByWindow({ jobs })).totalUsd).toBe(7)
    expect(cloneSessions(jobs).get('b-second')!.since).toBe(at(16, 9))
  })
})

describe('where it looks', () => {
  test('every added account, one taken off the list too, and an agent declared with its own Claude folder', async () => {
    const home = join(dir, 'home')
    await mkdir(join(home, 'claude-accounts', 'a-0000aaaa'), { recursive: true })
    await mkdir(join(home, 'claude-accounts', 'not-one'), { recursive: true })
    await mkdir(join(home, 'bots'), { recursive: true })
    await writeFile(join(home, 'bots', 'helperbot.env'), `CLAUDE_CONFIG_DIR=${join(dir, 'own')}\n`)
    await writeFile(join(home, 'bots', 'localbot.env'), `BOT_PROVIDER=ollama\nCLAUDE_CONFIG_DIR=${join(dir, 'local')}\n`)
    const { roots } = await usageSources(home)
    expect(roots.map(r => r.split('/').slice(-2).join('/')).sort()).toEqual(['a-0000aaaa/projects', 'own/projects'])
  })

  test('job records are read without their words, again when they change, and not for a caller the agent is hidden from', async () => {
    const home = join(dir, 'home')
    await mkdir(join(home, 'jobs'), { recursive: true })
    const file = join(home, 'jobs', 'j-abc111.json')
    await writeFile(file, JSON.stringify(job('j-abc111', { prompt: 'private words', result: 'more words' })))
    const first = (await usageSources(home)).jobs
    expect(first.map(j => [j.id, j.prompt, j.result, j.costUsd])).toEqual([['j-abc111', '', undefined, undefined]])
    await writeFile(file, JSON.stringify(job('j-abc111', { costUsd: 1.5, deliveredLate: at(16, 10) })))
    expect((await usageSources(home)).jobs[0]!.costUsd).toBe(1.5)
    expect((await usageSources(home, name => name === 'helperbot')).jobs).toEqual([])
    await rm(file)
    expect((await usageSources(home)).jobs).toEqual([])
  })
})

describe('what is said', () => {
  const part = (all: number) => ({ today: 0, week: 0, month: 0, all })
  const dollars = (n: number) => `$${n}`
  const spend = (over: Partial<Spend> = {}): Spend => ({ total: part(1500), sessions: part(800), delegated: part(700), other: part(0), running: 0, since: 'Dec 14', ...over })

  test('all time says since when; the split names only what is there', async () => {
    expect(allTimeLabel(spend())).toBe('All time (since Dec 14)')
    expect(allTimeLabel(spend({ since: null }))).toBe('All time')
    expect(spendSplit(spend(), 'all', dollars)).toBe('$800 sessions here · $700 jobs and clones')
    expect(spendSplit(spend({ other: part(5) }), 'all', dollars)).toContain(' · $5 other Claude Code here')
    expect(spendSplit(spend({ delegated: part(0) }), 'all', dollars)).toBe('')
    expect([runningWords(0), runningWords(1), runningWords(2)]).toEqual(['', '1 job is still running and will count when it ends.', '2 jobs are still running and will count when they end.'])
    // The oldest work of either kind; the year when it is not this one.
    await transcript(projects, bot.dir, 'lead', [says('m1', at(14), 1)])
    expect((await spendOf()).since).toBe('Dec 14')
    expect((await spendOf({ jobs: [job('j-old11111', { costUsd: 1, endedAt: new Date(2025, 10, 3, 9).getTime() })] })).since).toBe('Nov 3, 2025')
  })

  test('the command prints the same totals and split; with jobs only it still answers', async () => {
    await transcript(projects, bot.dir, 'lead', [says('m1', at(16), 1)])
    const jobs = [job('j-one11111', { costUsd: 2 })]
    const text = formatUsageText(await gatherSpend(base({ jobs })))
    expect(text).toContain('Today: $3.00')
    expect(text).toContain('All time (since Dec 16): $3.00')
    expect(text).toContain('today: $1.00 sessions here · $2.00 jobs and clones')
    expect(text).toContain('all accounts and all computers')
    const only = formatUsageText(await gatherSpend({ ...base({ jobs }), claudeProjectsDir: join(dir, 'none') }))
    expect(only).toContain('Today: $2.00')
    expect(formatUsageText(await gatherSpend({ ...base(), claudeProjectsDir: join(dir, 'none') }))).toStartWith('no Claude Code usage found')
  })

  test('the page says it under the numbers', async () => {
    const file = '../src/ui/views/' + 'UsageView.tsx'
    const { SpendCovers } = await import(file) as { SpendCovers: (p: { spend: Spend }) => ReactElement }
    const html = renderToStaticMarkup(createElement(SpendCovers, { spend: spend({ running: 1 }) }))
    expect(html).toContain('All time: $800 sessions here · $700 jobs and clones')
    expect(html).toContain('on all accounts and all computers')
    expect(html).toContain('1 job is still running')
  })
})
