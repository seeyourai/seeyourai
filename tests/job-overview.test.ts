// The Jobs page: every job in one capped read (workers/job-overview.ts), and how the page says it (ui/jobs-page.ts,
// ui/components/JobsList.tsx). Invented names, a clock of its own; the busy case counts the files read, never the time.
import { describe, expect, spyOn, test } from 'bun:test'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { authDir } from '../src/access/auth-store.ts'
import { createJobService, jobsDir } from '../src/workers/job-files.ts'
import { jobsOverview, OVERVIEW_LIMITS, type JobsOverview } from '../src/workers/job-overview.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { createWorkerCommandService } from '../src/workers/worker-commands.ts'
import { consumeInvite, createInvite } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import type { RunRecordJob } from '../src/workers/run-record.ts'
import { choicesOf, countsOf, finishedMore, firstReasons, fullWords, jobTitle, runningFacts, waitingWords } from '../src/ui/jobs-page.ts'
import { mkdtemp } from './tmp.ts'

const NOW = 1_800_000_000_000
const MIN = 60_000
const SINCE = NOW - 600 * MIN
type Rec = RunRecordJob & Record<string, unknown>
const job = (id: string, o: Partial<Rec> = {}): Rec => ({ id, worker: 'demo-mac', status: 'running', createdAt: NOW - 30 * MIN, agent: 'helperbot', ...o })
const queued = (id: string, o: Partial<Rec> = {}) => job(id, { status: 'queued', ...o })
const done = (id: string, o: Partial<Rec> = {}) => job(id, { status: 'done', createdAt: NOW - 60 * MIN, endedAt: NOW - 10 * MIN, ...o })
const ids = (l: readonly { id: string }[]) => l.map(j => j.id)
const page = (jobs: Rec[], ask: object = {}, computers: Parameters<typeof jobsOverview>[1] = []) => jobsOverview(jobs, computers, { since: SINCE, ...ask })

describe('what is in which list, and in what order', () => {
  test('running jobs by computer, this one first, the longest-running first; clones are not jobs', () => {
    const p = page([
      job('a', { startedAt: NOW - 5 * MIN }), job('b', { startedAt: NOW - 9 * MIN }), job('c', { worker: 'this-computer' }), job('d', { worker: 'demo-linux', status: 'claimed' }),
      job('clone', { clone: { id: 'i-1' } }), job('copy', { instance: 'i-2' }),
    ], {}, [{ name: 'demo-mac', busy: 6, slots: 10, auto: true, usage: 'memory 41% · CPU 94%' }])
    expect(p.running.map(g => [g.computer.name, ...ids(g.jobs)])).toEqual([['this-computer', 'c'], ['demo-linux', 'd'], ['demo-mac', 'b', 'a']])
    expect(p.running.map(g => fullWords(g.computer))).toEqual(['1 job', '1 job', '6 of up to 10 jobs · memory 41% · CPU 94%'])
    expect(p.counts).toEqual({ running: 4, waiting: 0, finishedToday: 0, failedToday: 0 })
  })

  test('waiting jobs in the order they start: next up first, then by who is ahead; one whose computer is away comes last', () => {
    const p = page([
      job('r1'), job('r2'), job('clone', { clone: { id: 'i-1' } }),
      queued('mac-b', { createdAt: NOW - 2 * MIN }), queued('mac-a', { createdAt: NOW - 8 * MIN, waiting: 'waiting for room on demo-mac' }),
      queued('gone', { worker: 'demo-old', createdAt: NOW - 50 * MIN, workerAway: { lastSeen: null } }), queued('l1', { worker: 'demo-linux', createdAt: NOW - MIN }),
    ])
    expect(ids(p.waiting)).toEqual(['l1', 'mac-a', 'mac-b', 'gone'])
    expect(p.waiting.map(waitingWords)).toEqual(['queued on demo-linux, next up', 'queued on demo-mac, behind 2 jobs', 'queued on demo-mac, behind 3 jobs', 'queued on demo-old, next up'])
    // Filtered to one agent, what is ahead of its jobs is still counted for every agent.
    const g = page([job('r1', { agent: 'gardenbot' }), queued('mac-a')], { agent: 'HelperBot' })
    expect([g.running.length, g.counts.running, g.waiting[0]!.behind]).toEqual([0, 0, 1])
    expect(g.agents).toEqual(['gardenbot', 'helperbot'])
  })

  test('a job with an open question is on top, once; one that ended on a question today too, an older one not', () => {
    const p = page([
      job('asks', { questions: [{ id: 'q1', text: 'Old?', askedAt: 1, answer: 'yes' }, { id: 'q2', text: 'Which  bed\nfirst?', askedAt: NOW - MIN }] }),
      job('asked-first', { questions: [{ id: 'q1', text: 'Seeds?', askedAt: NOW - 9 * MIN }] }), job('works'),
      done('blocked', { outcome: 'blocked' }), done('question', { unansweredQuestion: true, endedAt: NOW - MIN }), done('old', { outcome: 'blocked', endedAt: SINCE - 1 }), done('fine'),
    ])
    expect(ids(p.asking)).toEqual(['asked-first', 'asks', 'question', 'blocked'])
    expect(p.asking[1]!.asks).toBe('Which bed first?')
    expect(p.running.flatMap(g => ids(g.jobs))).toEqual(['works'])
    expect(ids(p.finished.jobs)).toEqual(['fine'])
    expect(p.counts).toEqual({ running: 3, waiting: 0, finishedToday: 3, failedToday: 0 })
  })

  test('finished: today first, then as many of the newest as asked, never past the cap', () => {
    const jobs = [done('t1'), done('t2', { status: 'failed', reason: 'the worker disconnected', endedAt: NOW - MIN }), ...Array.from({ length: 400 }, (_, i) => done(`o${i}`, { endedAt: SINCE - (i + 1) * MIN }))]
    const today = page(jobs)
    expect(ids(today.finished.jobs)).toEqual(['t2', 't1'])
    expect([today.finished.total, today.counts.finishedToday, today.counts.failedToday]).toEqual([402, 2, 1])
    expect(finishedMore(today.finished)).toEqual({ next: 22, line: null })
    expect(ids(page(jobs, { finished: 22 }).finished.jobs).slice(0, 3)).toEqual(['t2', 't1', 'o0'])
    const all = page(jobs, { finished: 1e9 })
    expect(all.finished.jobs.length).toBe(OVERVIEW_LIMITS.finished)
    expect(finishedMore(all.finished)).toMatchObject({ next: null, line: expect.stringContaining('The newest 300 are shown') })
    expect(finishedMore({ jobs: [], total: 0 })).toEqual({ next: null, line: null })
  })

  test('a row has its title once and none of the long parts; a field it does not know goes through', () => {
    const p = page([job('a', { card: { bot: 'helperbot', id: 'HELP-7' }, prompt: `Task HELP-7: Water the beds\n\n${'x'.repeat(9000)}`, result: 'y'.repeat(9000), package: { files: 1 } as never, interrupted: { at: 5 }, startedAt: NOW - 12 * MIN, model: 'demo-model' })])
    const j = p.running[0]!.jobs[0]!
    expect(jobTitle(j)).toBe('HELP-7 · Water the beds')
    expect(runningFacts(j, NOW)).toEqual(['12m', 'demo-model'])
    expect(JSON.stringify(j).length).toBeLessThan(600)
    expect((j as unknown as Rec).interrupted).toEqual({ at: 5 })
    expect(jobTitle(page([job('b')]).running[0]!.jobs[0]!)).toBe('Job')
  })

  test('a reason several jobs share is said once, by the first; another computer or reason says its own', () => {
    const why = { waiting: 'waiting for room on demo-mac' }
    const p = page([queued('a', { ...why, createdAt: 1 }), queued('b', { ...why, createdAt: 2 }), queued('c', { worker: 'demo-old', workerAway: { lastSeen: null } }), queued('d', { worker: 'demo-linux' })])
    expect([...firstReasons(p.waiting, NOW)].sort()).toEqual(['a', 'c'])
    expect(countsOf({ running: 1, waiting: 0, finishedToday: 2, failedToday: 1 }).filter(c => c.bad).map(c => c.word)).toEqual(['failed today'])
  })

  test('a filter that is on stays in its list', () => {
    expect(choicesOf(['b', 'c'], 'a')).toEqual(['a', 'b', 'c'])
    expect(choicesOf(['b'], 'B')).toEqual(['b'])
    expect(fullWords({ name: 'x', busy: 1, slots: 1 })).toBe('1 of 1 job')
  })
})

describe('the page', () => {
  const draw = async (p: JobsOverview, props: object = {}) => {
    const { JobsLists } = await import(`../src/ui/${'components/JobsList.tsx'}`)
    return renderToStaticMarkup(createElement(JobsLists, { data: p, now: NOW, onMore: () => {}, ...props }))
  }
  test('what needs an answer is above what runs, then what waits with its reason, then what finished', async () => {
    const html = await draw(page([
      job('a', { step: 'x' }), job('q', { questions: [{ id: 'q1', text: 'Which bed first?', askedAt: 1 }] }), queued('w', { waiting: 'waiting for room on demo-mac (CPU: 94% in use)' }),
      done('f', { status: 'failed', reason: 'the worker disconnected' }), done('older', { endedAt: SINCE - 1 }),
    ]))
    const at = ['Needs an answer', 'Which bed first?', 'Running now', 'Waiting', 'queued on demo-mac, behind 2 jobs', 'Waiting for room on demo-mac (CPU: 94% in use); it starts when there is', 'Finished lately', 'the worker disconnected', 'Show more'].map(w => html.indexOf(w))
    expect(at.every(n => n >= 0)).toBe(true)
    expect(at).toEqual([...at].sort((a, b) => a - b))
  })
  test('with nothing at all it says what a job is; with a filter, that nothing matches', async () => {
    expect(await draw(page([]))).toContain('No jobs yet.')
    expect(await draw(page([]), { filtered: true })).toContain('No jobs match.')
  })
})

async function rig(records: Rec[]) {
  const home = await mkdtemp(join(tmpdir(), 'syai-overview-'))
  await fs.mkdir(jobsDir(home), { recursive: true })
  for (let i = 0; i < records.length; i += 500) {
    await Promise.all(records.slice(i, i + 500).map(r => fs.writeFile(join(jobsDir(home), `${r.id}.json`), JSON.stringify({ prompt: 'x', timeoutSec: 3600, seq: 0, events: 0, eventBytes: 0, beatAt: NOW, claimedAt: r.status === 'queued' ? undefined : NOW, ...r }))))
  }
  const dir = authDir(home)
  const inv = await createInvite(dir, 'demo-mac')
  if (!inv.ok) throw new Error(inv.error)
  const got = await consumeInvite(dir, inv.token, { nodeId: 'n1', publicKey: newWorkerKeys().publicKey }, Date.now())
  if (!got.ok) throw new Error(got.error)
  const now = () => NOW
  const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null, now, log: () => {} })
  const workerCommands = createWorkerCommandService({ home, authDirPath: dir, now, log: () => {} })
  const opts = { seeyouraiHome: home, jobs, identify: async () => null, workerCommands, localVersion: () => null, now, log: () => {} }
  const ask = async (query = '', ctx: object = { access: 'full', via: 'loopback', signIn: false }, method = 'GET') => {
    const req = new Request(`http://127.0.0.1:4300/api/jobs/overview?since=${SINCE}${query}`, { method })
    return (await jobRoutes(req, new URL(req.url), ctx as never, opts))!
  }
  return { home, jobs, ask, workerCommands, enrollment: got.worker.tokenHash, close: () => workerCommands.close() }
}

describe('GET /api/jobs/overview', () => {
  test('one answer with the last step and why a job waits; no key, no prompt, no setup command; GET only, and refused as the job lists are', async () => {
    const r = await rig([
      job('j-aaaaaa1', { events: 2, jobKeyHash: 'secret-hash', prompt: 'Task HELP-1: Water the beds', card: { bot: 'helperbot', id: 'HELP-1' } }),
      queued('j-aaaaaa2', { setupRun: 'secret-command' }), done('j-aaaaaa3', { tailKeyHash: 'secret-tail', claimedBy: { enrollment: 'secret-enrollment' } }),
    ])
    try {
      const log = join(jobsDir(r.home), 'j-aaaaaa1.events.jsonl')
      await fs.writeFile(log, '{"type":"text","text":"I look at the beds."}\n{"type":"tool","text":"Bash:  ls\\nbeds"}\n')
      const res = await r.ask()
      const text = await res.text()
      const p = JSON.parse(text) as JobsOverview
      expect(res.status).toBe(200)
      expect(p.running[0]!.jobs[0]).toMatchObject({ id: 'j-aaaaaa1', title: 'Water the beds', step: 'Bash: ls beds' })
      expect(p.running[0]!.computer).toMatchObject({ name: 'demo-mac', busy: 1 })
      expect(p.waiting[0]).toMatchObject({ id: 'j-aaaaaa2', behind: 1, workerAway: { lastSeen: null } })
      expect(ids(p.finished.jobs)).toEqual(['j-aaaaaa3'])
      expect(text).not.toContain('secret-')
      expect((await r.ask('', undefined, 'POST')).status).toBe(405)
      expect((await r.ask('', { access: 'none', via: 'loopback', signIn: false })).status).toBe(403)
      expect((await r.ask('', { access: 'full', via: 'host', signIn: false })).status).toBe(403)
    } finally { r.close() }
  })

  test("what a computer's machine is doing is shown to the owner only, as on Computers", async () => {
    const r = await rig([job('j-aaaaaa1')])
    try {
      const GB = 1024 ** 3
      await r.workerCommands.reportInfo('demo-mac', { version: '2026.12.1', os: { platform: 'Darwin', release: '1', arch: 'arm64' }, cpuCores: 8, cpuBusy: 0.94, memory: { totalBytes: 32 * GB, freeBytes: 8 * GB }, load1: 1, disk: { totalBytes: 500 * GB, freeBytes: 200 * GB }, harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false }, agents: [], uptimeSec: 1, collectedAt: NOW }, r.enrollment)
      const full = async (ctx: object) => fullWords((await (await r.ask('', ctx)).json() as JobsOverview).running[0]!.computer)
      expect(await full({ access: 'full', via: 'session', signIn: true, scope: 'owner' })).toMatch(/^1 of (up to )?\d+ jobs? · memory 75% · CPU 94%$/)
      expect(await full({ access: 'full', via: 'session', signIn: true, scope: 'full' })).toMatch(/^1 of (up to )?\d+ jobs?$/)
    } finally { r.close() }
  })

  test('with 5,000 old jobs a second look reads no record and no log again, and one that changed is the only one read', async () => {
    const old = Array.from({ length: 5000 }, (_, i) => done(`j-old${`${i}`.padStart(5, '0')}`, { endedAt: SINCE - (i + 1) * 1000, events: 3 }))
    const r = await rig([...old, job('j-run001', { events: 1 }), queued('j-wait01')])
    // Every read of a file under the jobs folder goes through one of these two.
    const reads: string[] = []
    const real = { readFile: fs.readFile, open: fs.open }
    const note = (path: unknown) => { if (String(path).startsWith(jobsDir(r.home))) reads.push(String(path).split('/').pop()!) }
    const spies = [
      spyOn(fs, 'readFile').mockImplementation(((path: string, ...a: []) => { note(path); return real.readFile(path, ...a) }) as never),
      spyOn(fs, 'open').mockImplementation(((path: string, ...a: []) => { note(path); return real.open(path, ...a) }) as never),
    ]
    try {
      await fs.writeFile(join(jobsDir(r.home), 'j-run001.events.jsonl'), '{"type":"text","text":"one"}\n')
      const first = await r.ask()
      const text = await first.text()
      expect((JSON.parse(text) as JobsOverview).finished).toEqual({ jobs: [], total: 5000 })
      expect(text.length).toBeLessThan(5_000)
      // Each record once, and the running job's log: no old job's log.
      expect(reads.filter(f => f.endsWith('.json')).length).toBe(5002)
      expect(reads.filter(f => f.endsWith('.jsonl'))).toEqual(['j-run001.events.jsonl'])

      reads.length = 0
      const more = await (await r.ask('&finished=20')).json() as JobsOverview
      expect(more.finished.jobs.length).toBe(20)
      expect(more.running[0]!.jobs[0]!.step).toBe('one')
      expect(reads).toEqual([])

      // Put in place with a rename, as every program that writes a record does.
      await fs.writeFile(join(jobsDir(r.home), '.next.tmp'), JSON.stringify({ ...old[7], prompt: 'changed', timeoutSec: 60, seq: 0, eventBytes: 0 }))
      await fs.rename(join(jobsDir(r.home), '.next.tmp'), join(jobsDir(r.home), 'j-old00007.json'))
      await r.ask()
      expect(reads).toEqual(['j-old00007.json'])
    } finally { for (const s of spies) s.mockRestore(); r.close() }
  }, 60_000)
})
