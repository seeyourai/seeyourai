// Unmarking a computer ends the open copies (instance jobs) on it that were given its trusted network (lib/jobs/trusted-sweep.ts).
// The real job store and trust files on a temp home; a job is "handed out" through the worker route and "ended" by asking for
// its cancel (a record change): nothing real is started, killed or signalled. Invented names.

import { afterAll, describe, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir, updateAuth } from '../src/lib/access/auth-store.ts'
import { SESSION_COOKIE } from '../src/commands/auth-routes.ts'
import { createJobService, jobsDir, type JobService } from '../src/lib/jobs/job-files.ts'
import type { Job } from '../src/lib/jobs/job-store.ts'
import { LOCAL_WORKER } from '../src/lib/jobs/local-jobs.ts'
import { readTrustedMarks, saveTrustedComputers } from '../src/lib/jobs/trusted-computers.ts'
import { createUntrustSweeper, endUntrustedClones, untrustReason } from '../src/lib/jobs/trusted-sweep.ts'
import { consumeInvite, createInvite, workersPath } from '../src/lib/jobs/worker-tokens.ts'
import { newWorkerKeys } from '../src/lib/jobs/worker-trust.ts'
import { jobRoutes } from '../src/commands/job-routes.ts'
import { runWorkerCli } from '../src/commands/worker-cli.ts'
import { createInstanceService, type InstanceJobs, type InstanceTmux } from '../src/commands/instances.ts'
import { readThread } from '../src/commands/chat.ts'
import { startDaemon, type DaemonOpts } from '../src/commands/daemon.ts'
import type { VoiceService } from '../src/lib/voice/voice.ts'
import { needs } from './helpers/capabilities.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await chmod(d, 0o700).catch(() => {}) })
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })
const temp = async (tag: string) => { const d = await realpath(await mkdtemp(join(tmpdir(), `syai-untrust-${tag}-`))); temps.push(d); return d }
const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as const

/** A primary with two enrolled workers and the real job store; `wrap` swaps in a job service around the real one. */
async function rig(wrap: (real: JobService) => JobService = r => r) {
  const home = await temp('rig')
  const dir = authDir(home)
  const hashes: Record<string, string> = {}
  for (const name of ['demo-mac', 'demo-linux']) {
    const inv = await createInvite(dir, name, Date.now())
    if (!inv.ok) throw new Error(inv.error)
    const en = await consumeInvite(dir, inv.token, { nodeId: `${name}-node`, publicKey: newWorkerKeys().publicKey }, Date.now())
    if (!en.ok) throw new Error(en.error)
    hashes[name] = en.worker.tokenHash
  }
  const real = createJobService({ home, authDirPath: dir, botDir: async () => null, log: () => {} })
  const box = { jobs: wrap(real) }
  const lines: string[] = []
  const opts = () => ({ seeyouraiHome: home, jobs: box.jobs, identify: async () => null, fromJob: async () => false, localJobs: { configure: async () => {} }, log: (l: string) => { lines.push(l) } })
  const go = async (ctx: object, path: string, body?: unknown) => {
    const req = new Request(`http://127.0.0.1:4300${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const res = (await jobRoutes(req, new URL(req.url), ctx as never, opts() as never))!
    return { status: res.status, body: res.status === 204 ? null : await res.json() as Record<string, unknown> }
  }
  const mark = (computers: string[]) => go(owner, '/api/jobs/trusted-computers', { computers }) as Promise<{ status: number; body: { computers: string[]; ended?: string[]; failed?: { id: string; error: string }[]; assumed?: string[] } }>
  /** The worker takes its next job, as a worker that runs instances. */
  const take = (worker: string) => go({ via: 'worker', signIn: false, worker: { name: worker, tokenHash: hashes[worker]! } }, '/api/worker/next?wait=0')
    .then(r => r.body as { job: { id: string; trustedComputer?: boolean } } | null)
  const make = async (worker: string, more: Record<string, unknown> = {}) => {
    const m = await real.create({ worker, prompt: 'be a copy', askedBy: 'helperbot', instance: `i-${Math.random().toString(16).slice(2, 10).padEnd(8, '0')}`, ...more } as never)
    if (!m.ok) throw new Error(m.error)
    return m.job.id
  }
  const rec = async (id: string) => (await real.get(id))!
  /** As if handed out by an older release: the record says nothing about the network. */
  const legacy = async (id: string) => {
    const f = join(jobsDir(home), `${id}.json`)
    const { trustedNet: _gone, ...rest } = JSON.parse(await readFile(f, 'utf8')) as Job
    await writeFile(f, JSON.stringify(rest))
  }
  return { home, dir, real, box, hashes, lines, go, mark, take, make, rec, legacy }
}
const withFeatures = (real: JobService): JobService => ({ ...real, claimNext: (w, ms, cap, f) => real.claimNext(w, ms, cap, { ...f, package: true, tools: true, instance: true }) })

describe('handing out a copy', () => {
  test('the grant is written on the copy: true on a trusted computer, false on another, nothing on an ordinary job', async () => {
    const t = await rig(withFeatures)
    await t.mark(['demo-mac'])
    const a = await t.make('demo-mac')
    expect((await t.take('demo-mac'))!.job.trustedComputer).toBe(true)
    expect((await t.rec(a)).trustedNet).toBe(true)
    const b = await t.make('demo-linux')
    expect((await t.take('demo-linux'))!.job.trustedComputer).toBeUndefined()
    expect((await t.rec(b)).trustedNet).toBe(false)
    const c = await t.make('demo-mac', { instance: undefined })
    expect((await t.take('demo-mac'))!.job.trustedComputer).toBe(true)
    expect((await t.rec(c)).trustedNet).toBeUndefined()
  })

  test('a record that cannot be saved gives the copy NO trusted network', async () => {
    const t = await rig(real => {
      const w = withFeatures(real)
      // The claim is saved, then the job folder turns read-only: the grant's record cannot be written.
      return { ...w, claimNext: async (...a) => { const got = await w.claimNext(...a); if (got) await chmod(jobsDir(t.home), 0o500); return got } }
    })
    await t.mark(['demo-mac'])
    const a = await t.make('demo-mac')
    try {
      const got = await t.take('demo-mac')
      expect(got!.job.id).toBe(a)
      expect(got!.job.trustedComputer).toBeUndefined()
    } finally { await chmod(jobsDir(t.home), 0o700) }
    // The claim wrote "not granted": the sweep never treats it as a copy from before the record.
    expect((await t.rec(a)).trustedNet).toBe(false)
  })

  test('noteNetwork says false for a job that is gone, over or being cancelled', async () => {
    const t = await rig(withFeatures)
    expect(await t.real.noteNetwork!('j-0000000000', true)).toBe(false)
    const a = await t.make('demo-mac')
    await t.take('demo-mac')
    await t.real.cancel(a, 'x')
    expect(await t.real.noteNetwork!(a, true)).toBe(false)
  })
})

describe('unmarking', () => {
  test('ends the granted copy there, with the reason; not one without the grant, an ordinary job, outside input, a queued copy, or another computer', async () => {
    const t = await rig(withFeatures)
    await t.mark(['demo-mac', 'demo-linux', LOCAL_WORKER])
    const granted = await t.make('demo-mac'); await t.take('demo-mac')
    const other = await t.make('demo-linux'); await t.take('demo-linux')
    const ordinary = await t.make('demo-mac', { instance: undefined }); await t.take('demo-mac')
    const first = await t.mark(['demo-linux', LOCAL_WORKER])
    expect(first.body.ended).toEqual([granted])
    expect((await t.rec(granted)).reason).toBe(untrustReason('demo-mac'))
    const strict = await t.make('demo-mac'); await t.take('demo-mac') // handed out while not trusted
    await t.mark(['demo-mac', 'demo-linux', LOCAL_WORKER])
    const outside = await t.make('demo-mac', { outside: 'mail' }); await t.take('demo-mac')
    const queued = await t.make('demo-mac') // three copies run there already: it waits
    expect((await t.rec(strict)).trustedNet).toBe(false)
    expect((await t.rec(outside)).trustedNet).toBe(false)
    expect((await t.rec(queued)).status).toBe('queued')
    const r = await t.mark(['demo-linux', LOCAL_WORKER])
    expect(r.body.ended).toBeUndefined()
    expect(r.body.failed).toBeUndefined()
    for (const id of [other, ordinary, strict, outside, queued]) expect((await t.rec(id)).cancelRequested).toBeUndefined()
  })

  test('a corrupt or unreadable list ends nothing, and says so once', async () => {
    const t = await rig(withFeatures)
    await t.mark(['demo-mac'])
    const a = await t.make('demo-mac'); await t.take('demo-mac')
    await writeFile(join(t.home, 'job-trusted-computers.json'), '{ not json')
    expect((await readTrustedMarks(t.home)).ok).toBe(false)
    const lines: string[] = []
    const s = createUntrustSweeper({ home: t.home, authDir: t.dir, jobs: t.real, log: l => { lines.push(l) } })
    const r1 = await s.tick()
    const r2 = await s.tick()
    expect(r1!.ended).toEqual([])
    expect(r1!.skipped).toContain('not valid JSON')
    expect(r2!.ended).toEqual([])
    expect(lines.filter(l => l.includes('ended nothing'))).toHaveLength(1)
    await writeFile(join(t.home, 'job-trusted-computers.json'), JSON.stringify({ computers: ['not a name!'] }))
    expect((await s.tick())!.skipped).toContain('invalid')
    // A list that cannot be read (a folder where the file should be), and enrolled workers that cannot be parsed.
    await rm(join(t.home, 'job-trusted-computers.json'))
    await mkdir(join(t.home, 'job-trusted-computers.json'))
    expect((await s.tick())!.skipped).toContain('cannot read')
    await rm(join(t.home, 'job-trusted-computers.json'), { recursive: true })
    await saveTrustedComputers(t.home, ['demo-mac'], { 'demo-mac': t.hashes['demo-mac']! })
    const workers = await readFile(workersPath(t.dir), 'utf8')
    await writeFile(workersPath(t.dir), '[')
    // (Called directly: the job sweep itself would fail every job of a worker it cannot find.)
    expect((await endUntrustedClones({ home: t.home, authDir: t.dir, jobs: t.real, noSweep: true })).skipped).toContain('workers')
    await writeFile(workersPath(t.dir), workers)
    expect((await t.rec(a)).cancelRequested).toBeUndefined()
    // A missing list is an empty one: the granted copy there is ended.
    await rm(join(t.home, 'job-trusted-computers.json'))
    expect((await s.tick())!.ended).toEqual([a])
  })

  test('a copy from before the record: written down while its computer is trusted, then ended on unmark', async () => {
    const t = await rig(withFeatures)
    await t.mark(['demo-mac'])
    const old = await t.make('demo-mac')
    await t.real.claimNext('demo-mac', 0, 1, { package: true, tools: true, instance: true }); await t.legacy(old) // handed out by an older primary: no record
    expect((await t.rec(old)).trustedNet).toBeUndefined()
    const s = createUntrustSweeper({ home: t.home, authDir: t.dir, jobs: t.real, log: () => {} })
    expect((await s.tick())!.recorded).toEqual([old])
    expect((await t.rec(old)).trustedNet).toBe(true)
    // Unmarked by hand-editing the list (no save sweep): the timer's check ends it now that it has its record.
    await saveTrustedComputers(t.home, [])
    expect((await s.tick())!.ended).toEqual([old])
    expect((await t.rec(old)).reason).toBe(untrustReason('demo-mac'))
  })

  test('a copy from before the record, unmarked before any check: the save ends it; another computer\'s is left', async () => {
    const t = await rig(withFeatures)
    await t.mark(['demo-mac', 'demo-linux'])
    const old = await t.make('demo-mac')
    await t.real.claimNext('demo-mac', 0, 1, { instance: true }); await t.legacy(old)
    await saveTrustedComputers(t.home, ['demo-mac'], { 'demo-mac': t.hashes['demo-mac']! }) // demo-linux off by hand
    const left = await t.make('demo-linux')
    await t.real.claimNext('demo-linux', 0, 1, { instance: true }); await t.legacy(left)
    const r = await t.mark([])
    expect(r.body.ended).toEqual([old])
    expect(r.body.assumed).toEqual([old])
    expect((await t.rec(left)).cancelRequested).toBeUndefined() // not known to have had the network
    expect((await t.rec(left)).trustedNet).toBeUndefined()
    // Left running, and said once (not on every check).
    await t.mark([])
    expect(t.lines.filter(l => l.includes(`left ${left} on demo-linux running`))).toHaveLength(1)
  })

  test('a computer marked while the check runs: its granted copy is not ended', async () => {
    const t = await rig(withFeatures)
    await t.mark(['demo-mac'])
    const a = await t.make('demo-mac'); await t.take('demo-mac')
    await saveTrustedComputers(t.home, []) // off, by hand
    const marking = { list: async (f?: { sweep?: boolean }) => { const all = await t.real.list(f); await saveTrustedComputers(t.home, ['demo-mac'], { 'demo-mac': t.hashes['demo-mac']! }); return all }, cancel: t.real.cancel, noteNetwork: t.real.noteNetwork }
    expect((await endUntrustedClones({ home: t.home, authDir: t.dir, jobs: marking })).ended).toEqual([])
    expect((await t.rec(a)).cancelRequested).toBeUndefined()
  })

  test('a cancel that fails: reported by the save, retried by the timer\'s check; a copy from before the record too', async () => {
    const failing = new Set<string>()
    const t = await rig(real => ({ ...withFeatures(real), cancel: async (id, reason) => { if (failing.has(id)) throw new Error('disk full'); return real.cancel(id, reason) } }))
    await t.mark(['demo-mac'])
    const a = await t.make('demo-mac'); await t.take('demo-mac')
    const b = await t.make('demo-mac'); await t.take('demo-mac')
    const old = await t.make('demo-mac'); await t.real.claimNext('demo-mac', 0, 1, { instance: true }); await t.legacy(old)
    failing.add(a); failing.add(old)
    const r = await t.mark([])
    expect(r.status).toBe(200)
    expect(r.body.computers).toEqual([])
    expect(r.body.ended).toEqual([b])
    expect(r.body.failed?.map(f => f.id).sort()).toEqual([a, old].sort())
    expect((await t.rec(old)).trustedNet).toBe(true) // written before the save, so the check finds it
    expect(t.lines.join('\n')).toContain(`could not end ${a}`)
    failing.clear()
    const s = createUntrustSweeper({ home: t.home, authDir: t.dir, jobs: t.box.jobs, log: () => {} })
    expect((await s.tick())!.ended.sort()).toEqual([a, old].sort())
    expect((await s.tick())!.ended).toEqual([]) // nothing twice
  })

  test('the timer\'s check: one job sweep, not two, and never two checks at once', async () => {
    const t = await rig(withFeatures)
    let sweeps = 0
    const listed: unknown[] = []
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    const jobs = { ...t.real, sweepAll: async () => { sweeps++; await gate; await t.real.sweepAll() }, list: async (f?: { sweep?: boolean }) => { listed.push(f); return t.real.list(f) } }
    const s = createUntrustSweeper({ home: t.home, authDir: t.dir, jobs, log: () => {} })
    const first = s.tick()
    expect(await s.tick()).toBeNull() // still running
    release()
    expect(await first).not.toBeNull()
    expect(sweeps).toBe(1)
    expect(listed).toEqual([{ sweep: false }])
  })
})

describe('what the owner is told', () => {
  test('the CLI says which could not be ended, and never that they "are ended"', async () => {
    const home = await temp('cli')
    await updateAuth(authDir(home), now => ({ ...now, pinHash: 'stand-in' }))
    const out: string[] = []
    const deps = {
      home, port: 1, tailnet: {} as never, write: (s: string) => { out.push(s) }, env: {}, terminal: { isTTY: true, ask: async () => '123456' }, owner: async () => 'ours' as const,
      fetch: async (url: string, init?: RequestInit) => {
        const p = new URL(url).pathname
        if (p.startsWith('/auth/')) return new Response('{}', { status: 200, headers: { 'set-cookie': `${SESSION_COOKIE}=x; Path=/` } })
        if (!init?.body) return Response.json({ computers: ['demo-mac'] })
        return Response.json({ computers: [], ended: ['j-aaaaaaaaaa'], failed: [{ id: 'j-bbbbbbbbbb', error: 'disk full' }] })
      },
    }
    expect(await runWorkerCli(['untrust', 'demo-mac'], deps as never)).toBe(0)
    const said = out.join('')
    expect(said).toContain('Asked 1 running copy(ies) there to end')
    expect(said).toContain('j-aaaaaaaaaa')
    expect(said).toContain('Could not ask to end: j-bbbbbbbbbb (disk full)')
    expect(said).not.toContain('are ended')
    expect(said).toContain('not all of them yet')
  })
})

describe('the reason reaches the copy\'s thread', () => {
  test('a copy on a worker whose job was cancelled by the unmark says why in its thread', async () => {
    const home = await temp('thread')
    const agentDir = join(home, 'agents', 'helperbot')
    await mkdir(join(agentDir, 'backlog'), { recursive: true })
    await writeFile(join(agentDir, 'AGENTS.md'), '# helperbot\n')
    const sessions = new Set<string>()
    const tmux: InstanceTmux = { has: async x => sessions.has(x), start: async x => { sessions.add(x); return true }, kill: async x => sessions.delete(x), type: async () => true }
    const job: { value: Partial<Job> } = { value: { id: 'j-remote0001', status: 'running' } }
    const jobs = {
      create: async () => ({ ok: true as const, job: { id: 'j-remote0001' } }),
      cancel: async () => ({ ok: true }), get: async () => job.value, events: async () => ({ events: [], next: 0 }), message: async () => ({ ok: true }), list: async () => [], pruneEvents: async () => {},
    } as unknown as InstanceJobs
    let n = 0
    const svc = createInstanceService({
      home, tmux, jobs, now: () => Date.parse('2026-12-14T12:00:00Z'), claudeBin: 'claude', selfRun: ['seeyourai'], waitS: 0, log: () => {}, version: () => '2026.12.14',
      newId: () => `i-${(++n).toString(16).padStart(8, '0')}`,
      botInfo: async a => (a === 'helperbot' ? { dir: agentDir } : null),
      brainHead: async () => '3b18e42c0ffee',
      mail: { send: async () => {}, replies: async () => [] },
    })
    const r = await svc.start({ agent: 'helperbot', task: 'x', on: 'demo-host' } as never)
    if (!r.ok) throw new Error(r.error)
    // What the worker reports after the cancel: the record keeps the reason the cancel was asked with.
    job.value = { id: 'j-remote0001', status: 'cancelled', reason: untrustReason('demo-host') }
    await svc.tick()
    const thread = (await readThread(home, 'helperbot', r.instance.thread, 50)).map(m => m.text).join('\n')
    expect(thread).toContain('the owner stopped trusting demo-host')
  })
})

const REPO = 'https://example.com/demo/app.git'
type Handout = { job: { id: string; trustedComputer?: boolean; setup?: { trusted: boolean; open?: boolean; hosts?: string[] } } } | null

describe('one trust decision per handout', () => {
  test('a repo copy whose record fails gets no open setup network (nor the agent\'s)', async () => {
    const t = await rig(real => {
      const w = withFeatures(real)
      return { ...w, claimNext: async (...a) => { const got = await w.claimNext(...a); if (got) await chmod(jobsDir(t.home), 0o500); return got } }
    })
    await t.mark(['demo-mac'])
    const a = await t.make('demo-mac', { repo: REPO })
    let got: Handout
    try { got = await t.take('demo-mac') as Handout } finally { await chmod(jobsDir(t.home), 0o700) }
    expect(got!.job.id).toBe(a)
    expect(got!.job.trustedComputer).toBeUndefined()
    expect(got!.job.setup?.open).toBeUndefined()
    expect(got!.job.setup?.trusted).toBe(false) // the repo is not on the trusted repos list
    expect((await t.rec(a)).trustedNet).toBe(false)
  })

  test('a computer marked between the decision and the setup grant: the copy gets neither', async () => {
    const t = await rig(real => {
      const w = withFeatures(real)
      // The record is written after the decision and before the setup grant: mark the computer right there.
      return { ...w, noteNetwork: async (id, trusted, opt) => { await saveTrustedComputers(t.home, ['demo-mac'], { 'demo-mac': t.hashes['demo-mac']! }); return real.noteNetwork!(id, trusted, opt) } }
    })
    const a = await t.make('demo-mac', { repo: REPO })
    const got = await t.take('demo-mac') as Handout
    expect(got!.job.id).toBe(a)
    expect(got!.job.trustedComputer).toBeUndefined()
    expect(got!.job.setup?.open).toBeUndefined()
    expect((await t.rec(a)).trustedNet).toBe(false)
  })

  test('a repo copy on a trusted computer, recorded: open setup and network; an ordinary repo job as before', async () => {
    const t = await rig(withFeatures)
    await t.mark(['demo-mac'])
    const a = await t.make('demo-mac', { repo: REPO })
    const got = await t.take('demo-mac') as Handout
    expect(got!.job.id).toBe(a)
    expect(got!.job.trustedComputer).toBe(true)
    expect(got!.job.setup).toMatchObject({ trusted: true, open: true })
    const b = await t.make('demo-linux', { repo: REPO, instance: undefined })
    const plain = await t.take('demo-linux') as Handout
    expect(plain!.job.id).toBe(b)
    expect(plain!.job.trustedComputer).toBeUndefined()
    expect(plain!.job.setup).toEqual({ trusted: false, hosts: [] })
  })

  test('the sweep never writes a grant over "not granted"', async () => {
    const t = await rig(withFeatures)
    const a = await t.make('demo-mac'); await t.take('demo-mac') // not trusted: false
    await t.mark(['demo-mac'])
    const s = createUntrustSweeper({ home: t.home, authDir: t.dir, jobs: t.real, log: () => {} })
    expect((await s.tick())!.recorded).toEqual([])
    expect((await t.rec(a)).trustedNet).toBe(false)
    expect(await t.real.noteNetwork!(a, true, { onlyIfUnset: true })).toBe(false)
    expect((await t.rec(a)).trustedNet).toBe(false)
  })
})

describe('a trusted list that cannot be read', () => {
  const file = (home: string) => join(home, 'job-trusted-computers.json')

  test('GET says 503, never an empty list; `{}` and a non-list are damaged too', async () => {
    const t = await rig(withFeatures)
    await t.mark(['demo-mac'])
    expect((await t.go(owner, '/api/jobs/trusted-computers')).body).toEqual({ computers: ['demo-mac'] })
    for (const bad of ['{ not json', '{}', JSON.stringify({ computers: 'demo-mac' }), JSON.stringify({ computers: null }), '[]']) {
      await writeFile(file(t.home), bad)
      const r = await t.go(owner, '/api/jobs/trusted-computers')
      expect(r.status).toBe(503)
      expect(r.body!.computers).toBeUndefined()
      expect(String(r.body!.error)).toContain('trusted computers list')
    }
    // A missing file is an empty list.
    await rm(file(t.home))
    expect((await t.go(owner, '/api/jobs/trusted-computers')).body).toEqual({ computers: [] })
  })

  test('a save over it is refused and changes nothing (no mark dropped, no copy ended)', async () => {
    const t = await rig(withFeatures)
    await t.mark(['demo-mac', 'demo-linux'])
    const a = await t.make('demo-linux'); await t.take('demo-linux')
    const damaged = JSON.stringify({ computers: ['demo-mac', 'demo-linux'], enrollments: 7 }).replace('"computers"', '"computer"')
    await writeFile(file(t.home), damaged)
    const r = await t.mark(['demo-mac'])
    expect(r.status).toBe(503)
    expect(String((r.body as unknown as { error: string }).error)).toContain('nothing was changed')
    expect(await readFile(file(t.home), 'utf8')).toBe(damaged)
    expect((await t.rec(a)).cancelRequested).toBeUndefined()
  })

  test('a save with no list in it is refused: it never unmarks every computer', async () => {
    const t = await rig(withFeatures)
    await t.mark(['demo-mac'])
    const a = await t.make('demo-mac'); await t.take('demo-mac')
    for (const wrong of [{}, { computers: null }, { computers: 'demo-mac' }, { computer: [] }]) {
      expect((await t.go(owner, '/api/jobs/trusted-computers', wrong)).status).toBe(400)
    }
    expect((await t.go(owner, '/api/jobs/trusted-computers')).body).toEqual({ computers: ['demo-mac'] })
    expect((await t.rec(a)).cancelRequested).toBeUndefined()
  })

  test('`worker trust` stops when the list cannot be read: nothing is saved', async () => {
    const home = await temp('cli-corrupt')
    await updateAuth(authDir(home), now => ({ ...now, pinHash: 'stand-in' }))
    const out: string[] = []
    const posted: unknown[] = []
    const deps = {
      home, port: 1, tailnet: {} as never, write: (s: string) => { out.push(s) }, env: {}, terminal: { isTTY: true, ask: async () => '123456' }, owner: async () => 'ours' as const,
      fetch: async (url: string, init?: RequestInit) => {
        const p = new URL(url).pathname
        if (p.startsWith('/auth/')) return new Response('{}', { status: 200, headers: { 'set-cookie': `${SESSION_COOKIE}=x; Path=/` } })
        if (init?.body) { posted.push(JSON.parse(String(init.body))); return Response.json({ computers: [] }) }
        return Response.json({ error: 'the trusted computers list is not valid JSON' }, { status: 503 })
      },
    }
    expect(await runWorkerCli(['trust', 'demo-mac'], deps as never)).toBe(1)
    expect(posted).toEqual([])
    expect(out.join('')).toContain('could not be read, so nothing was changed')
    expect(out.join('')).toContain('not valid JSON')
    // A 200 without a list is no better.
    deps.fetch = async (url: string, init?: RequestInit) => {
      if (new URL(url).pathname.startsWith('/auth/')) return new Response('{}', { status: 200, headers: { 'set-cookie': `${SESSION_COOKIE}=x; Path=/` } })
      if (init?.body) { posted.push(JSON.parse(String(init.body))); return Response.json({ computers: [] }) }
      return Response.json({})
    }
    expect(await runWorkerCli(['untrust', 'demo-linux'], deps as never)).toBe(1)
    expect(posted).toEqual([])
  })

  test('`worker trusted` says the list is damaged, never "no computer is marked"', async () => {
    const home = await temp('cli-list')
    await writeFile(file(home), '{}')
    const out: string[] = []
    expect(await runWorkerCli(['trusted'], { home, port: 1, tailnet: {} as never, write: (s: string) => { out.push(s) } } as never)).toBe(1)
    expect(out.join('')).toContain('invalid')
    expect(out.join('')).not.toContain('No computer is marked')
  })
})

describe('a copy with no record, unmarked', () => {
  test('its grant is written BEFORE the list: a crash right after the save still ends it (a new service on the same files)', async () => {
    let crash = false
    const t = await rig(real => ({ ...withFeatures(real), list: async f => { if (crash && f?.sweep !== false) throw new Error('the daemon stopped'); return real.list(f) } }))
    await t.mark(['demo-mac'])
    const old = await t.make('demo-mac'); await t.real.claimNext('demo-mac', 0, 1, { instance: true }); await t.legacy(old)
    crash = true // the save goes through; the sweep after it never runs
    const r = await t.mark([])
    expect(r.status).toBe(200)
    expect((await readTrustedMarks(t.home)).ok && (await readTrustedMarks(t.home) as { marks: { computers: string[] } }).marks.computers).toEqual([])
    expect((await t.rec(old)).cancelRequested).toBeUndefined()
    expect((await t.rec(old)).trustedNet).toBe(true)
    // The daemon starts again: a new job service on the same home, with nothing in memory about the save.
    const fresh = createJobService({ home: t.home, authDirPath: t.dir, botDir: async () => null, log: () => {} })
    const s = createUntrustSweeper({ home: t.home, authDir: t.dir, jobs: fresh, log: () => {} })
    expect((await s.tick())!.ended).toEqual([old])
    expect((await fresh.get(old))!.reason).toBe(untrustReason('demo-mac'))
  })

  test('when its grant cannot be written, the save is refused with a clear error and nothing changes', async () => {
    const t = await rig(real => ({ ...withFeatures(real), noteNetwork: async () => false }))
    await t.mark(['demo-mac'])
    const old = await t.make('demo-mac'); await t.real.claimNext('demo-mac', 0, 1, { instance: true }); await t.legacy(old)
    const r = await t.mark([])
    expect(r.status).toBe(503)
    const error = String((r.body as unknown as { error: string }).error)
    expect(error).toContain(`could not record that ${old} on demo-mac`)
    expect(error).toContain('nothing was changed')
    const m = await readTrustedMarks(t.home)
    expect(m.ok && m.marks.computers).toEqual(['demo-mac'])
    expect((await t.rec(old)).cancelRequested).toBeUndefined()
  })

  test('a cancel that finds no job is not counted as ended', async () => {
    const t = await rig(withFeatures)
    await t.mark(['demo-mac'])
    const a = await t.make('demo-mac'); await t.take('demo-mac')
    await saveTrustedComputers(t.home, [])
    const lines: string[] = []
    const r = await endUntrustedClones({ home: t.home, authDir: t.dir, jobs: { ...t.real, cancel: async () => null }, log: l => { lines.push(l) } })
    expect(r.ended).toEqual([])
    expect(r.failed).toEqual([])
    expect(lines.join('\n')).toContain(`${a} on demo-mac is gone`)
  })
})

const fakeVoice = {
  config: {}, availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, missing: [], voices: [] } }),
  transcribe: async () => ({ text: '', empty: true }), speak: async () => new Uint8Array(), pending: 0,
} as unknown as VoiceService

describe('the daemon', () => {
  needs('listen').test('its job timer runs the check: a granted copy on an unmarked computer is asked to end', async () => {
    const t = await rig(withFeatures)
    await t.mark(['demo-mac'])
    const a = await t.make('demo-mac'); await t.take('demo-mac')
    await saveTrustedComputers(t.home, []) // off by hand: only the timer's check can end it
    const self = { name: 'demo-host', host: 'demo-host', ips: ['127.0.0.1'] } as never
    const s = await startDaemon({
      port: 0, hostname: '127.0.0.1', botsDir: join(t.home, 'bots'), seeyouraiHome: t.home, hasSession: async () => false, version: 'test',
      tlsAutoRenew: false, voice: fakeVoice, appApiPort: null, ownerName: null, remotePeers: async () => [],
      deviceNotifier: { kind: 'none', describe: 'none', notify: async () => ({ delivered: false, detail: '' }) },
      tailnet: { whois: async () => null, status: async () => ({ self, peers: [] }) }, jobs: t.real, jobSweepMs: 20, localRunner: false, boardWatch: false,
    } as DaemonOpts)
    try {
      for (let i = 0; i < 250 && !(await t.rec(a)).cancelRequested; i++) await Bun.sleep(20)
      expect((await t.rec(a)).cancelRequested).toBeDefined()
      expect((await t.rec(a)).reason).toBe(untrustReason('demo-mac'))
    } finally { s.stop() }
  })
})
