// The run record: what ran, where, what it cost (job-store.ts). Records written before the
// fields existed still load and read sensibly; cost is only ever what a runner reported; the
// list route filters by agent, card and computer and keeps the access checks of the job routes.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { readFileSync } from 'node:fs'
import { rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir, loadAuth, saveAuth } from '../src/lib/access/auth-store.ts'
import { createNodeIdentifier } from '../src/lib/access/host-credential.ts'
import { createJobService, jobsDir } from '../src/lib/jobs/job-files.ts'
import { claim, finish, newJob, requestCancel, withRunRecord, type Job } from '../src/lib/jobs/job-store.ts'
import { consumeInvite, createInvite } from '../src/lib/jobs/worker-tokens.ts'
import { newWorkerKeys } from '../src/lib/jobs/worker-trust.ts'
import { jobRoutes } from '../src/commands/job-routes.ts'
import { runLine, runsOf } from '../src/ui/run-rows.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const T0 = 1_700_000_000_000
const q = (o: Partial<Parameters<typeof newJob>[0]> = {}) => newJob({ id: 'j-abc123', worker: 'demo-linux', prompt: 'x', ...o }, T0)
const running = (o?: Partial<Parameters<typeof newJob>[0]>): Job => (claim(q(o), 'demo-linux', 'h', T0 + 1) as { ok: true; job: Job }).job

describe('the record on the job', () => {
  test('a new job names its agent, runner and computer; billing and cost stay unknown', () => {
    const j = q({ askedBy: 'helperbot', card: { bot: 'helperbot', id: 'TASK-1' } })
    expect(j).toMatchObject({ agent: 'helperbot', runner: 'claude-code', worker: 'demo-linux' })
    expect(j.billing).toBeUndefined()
    expect(j.costUsd).toBeUndefined()
    expect(q({ harness: 'codex', billing: 'api-key' })).toMatchObject({ runner: 'codex', billing: 'api-key' })
  })

  test('every ending sets an outcome; a reported cost is kept, a made-up one is not', () => {
    const c = running({ askedBy: 'helperbot' })
    const ok = (s: ReturnType<typeof finish>) => { if (!s.ok) throw new Error(s.error); return s.job }
    expect(ok(finish(c, 'demo-linux', { status: 'done', costUsd: 0.42 }, T0 + 9))).toMatchObject({ status: 'done', outcome: 'done', costUsd: 0.42 })
    expect(ok(finish(c, 'demo-linux', { status: 'done', blocked: true }, T0 + 9))).toMatchObject({ outcome: 'blocked' })
    expect(ok(finish(c, 'demo-linux', { status: 'failed' }, T0 + 9))).toMatchObject({ outcome: 'failed' })
    for (const bad of [-1, Number.NaN, Infinity, '0.5', null]) expect(ok(finish(c, 'demo-linux', { status: 'done', costUsd: bad }, T0 + 9)).costUsd).toBeUndefined()
    expect(requestCancel(q(), T0 + 5)).toMatchObject({ status: 'cancelled', outcome: 'interrupted' })
  })

  test('an old record, with none of the new fields, still reads: derived where it can be, absent where not', () => {
    const old = { id: 'j-old111', worker: 'demo-linux', prompt: 'x', harness: 'grok', status: 'failed', createdAt: T0, endedAt: T0 + 5, timeoutSec: 1800, seq: 0, events: 0, eventBytes: 0, askedBy: 'helperbot' } as Job
    const r = withRunRecord(old)
    expect(r).toMatchObject({ agent: 'helperbot', runner: 'grok', outcome: 'failed' })
    expect(r.billing).toBeUndefined()
    expect(r.costUsd).toBeUndefined()
    expect(withRunRecord({ ...old, status: 'cancelled', askedBy: undefined, card: { bot: 'cardbot', id: 'T-1', written: 0, noteAt: 0, started: false, closed: false } })).toMatchObject({ agent: 'cardbot', outcome: 'interrupted' })
    expect(withRunRecord({ ...old, status: 'running' }).outcome).toBeUndefined()
  })
})

describe('the Runs rows', () => {
  const j = (o: Partial<Job>): Job => withRunRecord({ ...q(), ...o })
  test('only what the data has; cost says unknown, never a guess', () => {
    const line = runLine(j({ status: 'done', startedAt: T0, endedAt: T0 + 14 * 60_000, billing: 'plan' }))
    expect(line).toBe('Claude Code · plan · cost unknown · 14m')
    expect(runLine(j({ status: 'done', endedAt: T0 + 1000, costUsd: 0.5, billing: 'api-key', startedAt: T0 }))).toBe('Claude Code · API key · $0.50 · 1s')
    expect(runLine(j({ status: 'running' }))).toBe('Claude Code · billing unknown · cost unknown')
  })
  test('an unknown harness is an unknown runner, not a guess; the agent filter ignores case', () => {
    expect(withRunRecord({ ...q(), runner: undefined, harness: 'mystery' as never }).runner).toBeUndefined()
    expect(runLine(j({ runner: undefined, harness: 'mystery' as never, status: 'done' }))).toStartWith('unknown runner')
  })
  test('newest first', () => {
    expect(runsOf([j({ id: 'j-a00001', createdAt: 1 }), j({ id: 'j-b00002', createdAt: 2 })]).map(r => r.id)).toEqual(['j-b00002', 'j-a00001'])
  })
})

describe('the list route', () => {
  async function rig() {
    const home = await mkdtemp(join(tmpdir(), 'syai-runrec-'))
    temps.push(home)
    await saveAuth(authDir(home), { ...(await loadAuth(authDir(home))), enforce: true, pinHash: 'x' })
    const keys = newWorkerKeys()
    for (const name of ['demo-linux', 'demo-mac']) {
      const inv = await createInvite(authDir(home), name)
      if (!inv.ok) throw new Error(inv.error)
      const r = await consumeInvite(authDir(home), inv.token, { nodeId: `n-${name}`, publicKey: keys.publicKey })
      if (!r.ok) throw new Error(r.error)
    }
    let t = T0
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => null, now: () => (t += 1000), log: () => {} })
    const call = async (path: string, ctx: Record<string, unknown> = { access: 'full', via: 'session' }) => {
      const req = new Request(`http://100.64.0.1:4300${path}`)
      return jobRoutes(req, new URL(req.url), ctx as never, { seeyouraiHome: home, jobs, identify: createNodeIdentifier({ self: { nodeId: 'np', userId: 'u1', tagged: false, name: 'demo-host', hostname: 'demo-host', ips: ['100.64.0.1'] }, peers: [] } as never) })
    }
    return { home, jobs, call }
  }

  test('filters by agent, computer and card; carries the record; old files load', async () => {
    const { home, jobs, call } = await rig()
    await jobs.create({ worker: 'demo-linux', prompt: 'a', askedBy: 'helperbot', billing: 'plan' })
    await jobs.create({ worker: 'demo-mac', prompt: 'b', askedBy: 'otherbot' })
    // A record from before the fields, straight on disk.
    await mkdir(jobsDir(home), { recursive: true })
    await writeFile(join(jobsDir(home), 'j-old111.json'), JSON.stringify({ id: 'j-old111', worker: 'demo-mac', prompt: 'old', status: 'done', createdAt: T0 - 5000, endedAt: T0 - 1000, timeoutSec: 1800, seq: 0, events: 0, eventBytes: 0, askedBy: 'helperbot', card: { bot: 'helperbot', id: 'TASK-9', written: 0, noteAt: 0, started: true, closed: true } }))
    const list = async (qs: string) => ((await (await call(`/api/jobs${qs}`))!.json()) as { jobs: Job[] }).jobs
    expect((await list('')).length).toBe(3)
    const mine = await list('?agent=helperbot')
    expect(mine.map(j => j.worker).sort()).toEqual(['demo-linux', 'demo-mac'])
    expect(mine.find(j => j.id === 'j-old111')).toMatchObject({ agent: 'helperbot', runner: 'claude-code', outcome: 'done' })
    expect(mine.find(j => j.billing)).toMatchObject({ billing: 'plan', runner: 'claude-code' })
    expect((await list('?worker=demo-mac')).length).toBe(2)
    expect((await list('?card=task-9')).map(j => j.id)).toEqual(['j-old111'])
    expect((await list('?agent=HelperBot')).length).toBe(2)
    expect((await list('?agent=nobody')).length).toBe(0)
    // live=1: only what has not ended, alone and with another filter; anything else keeps the whole list.
    expect((await list('?live=1')).map(j => j.status)).toEqual(['queued', 'queued'])
    expect((await list('?agent=helperbot&live=1')).map(j => j.worker)).toEqual(['demo-linux'])
    expect((await list('?live=0')).length).toBe(3)
    for (const j of await list('')) expect('jobKeyHash' in j).toBe(false)
  })

  test('what every open page polls asks for running jobs only, never the whole history', () => {
    const src = (f: string) => readFileSync(join(import.meta.dir, '../src/ui/components', f), 'utf8')
    for (const f of ['BotSidebar.tsx', 'RightNow.tsx']) {
      const calls = src(f).match(/api\.jobs\([^)]*\)/g) ?? []
      expect(calls.length).toBeGreaterThan(0)
      for (const c of calls) expect(c).toContain("live: '1'")
    }
  })

  test('same access as the other job routes: full only, never a worker token, a bad billing is refused', async () => {
    const { call } = await rig()
    expect((await call('/api/jobs?agent=helperbot', { access: 'worker', via: 'worker', worker: { name: 'demo-linux', tokenHash: 'x' } }))!.status).toBe(403)
    expect((await call('/api/jobs?agent=helperbot', { access: 'limited', via: 'session' }))!.status).toBe(403)
    expect((await call('/api/jobs?agent=helperbot', { access: 'full', via: 'host' }))!.status).toBe(403)
    expect((await call('/api/jobs?agent=helperbot'))!.status).toBe(200)
  })
})
