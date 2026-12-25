// A clone on another computer whose job is queued: its chat says it waits, and "Clone started" only once it runs. Invented data, temp homes.
import { describe, expect, test } from 'bun:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/index.ts'
import { chatOf, type ChatMessage } from '../src/chat/index.ts'
import { readThread } from '../src/chat/store.ts'
import { createInstanceService } from '../src/instances/instances.ts'
import { instanceRoutes } from '../src/instances/instance-routes.ts'
import { runInstanceCli } from '../src/instances/instance-cli.ts'
import type { InstanceTmux } from '../src/instances/instance-types.ts'
import { cloneLiveLine } from '../src/ui/clone-live.ts'
import { cloneStatus, clonesRunning } from '../src/ui/clones.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { waitStateOf, listWaitWords } from '../src/workers/job-route-kit.ts'
import { createInvite, consumeInvite } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import type { JobMail } from '../src/workers/job-mail.ts'
import { mkdtemp } from './tmp.ts'

const NEW = { package: true, tools: true, instance: true }

const KEY = newWorkerKeys()
async function enrol(home: string, name: string): Promise<void> {
  const inv = await createInvite(authDir(home), name)
  if (!inv.ok) throw new Error(inv.error)
  const r = await consumeInvite(authDir(home), inv.token, { nodeId: `n-${name}`, publicKey: KEY.publicKey })
  if (!r.ok) throw new Error(r.error)
}

async function fixture(o: { places?: number } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'clone-wait-'))
  let clock = Date.parse('2026-12-11T12:00:00Z')
  const jobs = createJobService({ home, authDirPath: authDir(home), now: () => clock, botDir: async () => null, localEnabled: async () => false, log: () => {} })
  await enrol(home, 'demo-worker')
  await jobs.claimNext('demo-worker', 0, 1, NEW)
  jobs.bindWaits(async () => (o.places === 0 ? { is: 'full', running: 4 } : { is: 'free' }))
  const agentDir = join(home, 'agents', 'helperbot')
  await mkdir(join(agentDir, 'backlog'), { recursive: true })
  await writeFile(join(agentDir, 'AGENTS.md'), '# helperbot\n')
  const mail: JobMail = { send: async () => {}, replies: async () => [] }
  const tmux: InstanceTmux = { has: async () => false, start: async () => false, kill: async () => false, type: async () => false }
  let n = 0
  const svc = createInstanceService({
    home, tmux, mail, jobs, now: () => clock, claudeBin: 'claude', selfRun: ['seeyourai'], waitS: 0, log: () => {},
    newId: () => `i-${(++n).toString(16).padStart(8, '0')}`,
    botInfo: async (a: string) => (a === 'helperbot' ? { dir: agentDir, botCmd: 'claude --model opus' } : null),
    brainHead: async () => 'abc123',
  })
  const start = async () => {
    const r = await svc.start({ agent: 'helperbot', task: 'sort notes', on: 'demo-worker' })
    if (!r.ok) throw new Error(r.error)
    return r.instance
  }
  const lines = async (thread: string) => (await readThread(home, 'helperbot', thread)).map(m => m.text)
  const said = async (thread: string, re: RegExp) => (await lines(thread)).filter(t => re.test(t))
  const activity = async (id: string) => { clock += 5_000; return svc.activity((await svc.get(id))!) }
  /** The worker takes the job and reports it running. */
  const run = async (jobId: string) => {
    const c = (await jobs.claimNext('demo-worker', 0, 1, NEW))!
    expect(c.job.id).toBe(jobId)
    await jobs.report(jobId, 'demo-worker', c.jobKey, 1, [])
    return c
  }
  return { home, jobs, svc, start, lines, said, activity, run, advance: (ms: number) => { clock += ms } }
}

describe('a clone that waits', () => {
  test('queued, then started: it says it waits and why, then "Clone started on" once', async () => {
    const f = await fixture({ places: 0 })
    const i = await f.start()
    await f.svc.tick()
    expect(await f.said(i.thread, /Clone started/)).toEqual([])
    expect(await f.activity(i.id)).toEqual({ working: false, waiting: 'waiting for a free place on demo-worker (all 4 taken)' })
    const c = (await f.jobs.claimNext('demo-worker', 0, 1, NEW))!
    await f.svc.tick()
    // Taken is not running yet.
    expect(await f.said(i.thread, /Clone started/)).toEqual([])
    expect((await f.activity(i.id)).waiting).toBe('waiting for demo-worker to start it')
    await f.jobs.report(c.job.id, 'demo-worker', c.jobKey, 1, [{ type: 'text', text: 'Hello.' }])
    await f.svc.tick()
    await f.svc.tick()
    const thread = await f.lines(i.thread)
    expect(thread.filter(t => /Clone started on demo-worker: /.test(t))).toHaveLength(1)
    expect(thread.filter(t => t.includes('cannot read the seeyourai home folders'))).toHaveLength(1)
    expect(thread.findIndex(t => t.startsWith('Clone started'))).toBeLessThan(thread.indexOf('Hello.'))
    expect((await f.activity(i.id)).waiting).toBeUndefined()
  })

  test('started at once: only the started line', async () => {
    const f = await fixture()
    const i = await f.start()
    await f.run(i.remote!.job)
    await f.svc.tick()
    const thread = await f.lines(i.thread)
    expect(thread).toHaveLength(2)
    expect(thread[0]).toStartWith('Clone started on demo-worker: ')
  })

  test('what is written while it waits reaches it when it starts, in order, with its files', async () => {
    const f = await fixture({ places: 0 })
    const i = await f.start()
    expect(await f.svc.say(i.id, 'kim', 'first: are you there?')).toBe(true)
    await f.svc.tick()
    f.advance(30 * 60_000)
    await f.svc.tick()
    expect(await f.svc.say(i.id, 'kim', 'second', [{ name: 'a.txt', type: 'text/plain', bytes: new Uint8Array([104, 105]) }])).toBe(true)
    const c = await f.run(i.remote!.job)
    const inbox = await f.jobs.inbox(i.remote!.job, 'demo-worker', c.jobKey, 0)
    if (!inbox.ok) throw new Error(inbox.error)
    expect(inbox.job.messages.map(m => m.text)).toEqual([expect.stringContaining('first: are you there?'), expect.stringContaining('second')])
    expect(inbox.job.messages[1]!.files).toEqual([{ name: 'a.txt', type: 'text/plain', data: 'aGk=' }])
  })

  test('cancelled while it waits: it says it did not start, and that what was written was not delivered', async () => {
    const f = await fixture({ places: 0 })
    const i = await f.start()
    await chatOf(f.home, 'helperbot').add(i.thread, { direction: 'in', text: 'helo?', ts: '2026-12-11T12:01:00Z', id: 'c1' } as ChatMessage)
    await f.jobs.cancel(i.remote!.job, 'cancelled')
    await f.svc.tick()
    expect((await f.svc.get(i.id))?.state).toBe('ended')
    expect(await f.lines(i.thread)).toContain('Instance i-00000001 did not start on demo-worker: cancelled. What you wrote while it waited was not delivered.')
    expect(await f.said(i.thread, /Clone started/)).toEqual([])
  })

  test('failed while it waits (no worker took it in time): it says why', async () => {
    const f = await fixture({ places: 0 })
    const i = await f.start()
    f.advance(3 * 3_600_000)
    await f.svc.tick()
    expect((await f.svc.get(i.id))?.state).toBe('ended')
    expect(await f.said(i.thread, /did not start/)).toEqual(['Instance i-00000001 did not start on demo-worker: no worker took the instance in time: start it again.'])
  })

  test('ended by the owner while it waits: it says it ended before it started', async () => {
    const f = await fixture({ places: 0 })
    const i = await f.start()
    expect((await f.svc.end(i.id, { by: 'the owner', owner: true })).ok).toBe(true)
    expect(await f.lines(i.thread)).toContain('Instance i-00000001 ended before it started on demo-worker.')
    expect((await f.jobs.get(i.remote!.job))?.status).toBe('cancelled')
  })

  test('a clone file from an older release reads well: no second started line, and it still says it waits', async () => {
    const f = await fixture({ places: 0 })
    const i = await f.start()
    const path = join(f.home, 'instances', `${i.id}.json`)
    const rec = JSON.parse(await Bun.file(path).text())
    expect(rec.remote.awaiting).toBe(true)
    delete rec.remote.awaiting
    await writeFile(path, JSON.stringify(rec))
    await chatOf(f.home, 'helperbot').add(i.thread, { direction: 'out', text: 'Clone started on demo-worker: sort notes', ts: '2026-12-11T12:00:00Z', id: 'c0' } as ChatMessage)
    expect((await f.activity(i.id)).waiting).toBe('waiting for a free place on demo-worker (all 4 taken)')
    await f.run(i.remote!.job)
    await f.svc.tick()
    expect(await f.said(i.thread, /Clone started/)).toHaveLength(1)
  })

  test('the worker already runs all the copies it can: that is the reason', async () => {
    const f = await fixture()
    for (let k = 0; k < 3; k++) await f.run((await f.start()).remote!.job)
    const i = await f.start()
    expect((await f.activity(i.id)).waiting).toBe('waiting for a free place on demo-worker (all 3 taken)')
  })

  test('the reason is the job list\'s own words when it has some', async () => {
    const f = await fixture()
    f.jobs.bindListWords(async () => 'waiting for room on demo-worker (8 of up to 10 running)')
    const i = await f.start()
    expect((await f.activity(i.id)).waiting).toBe('waiting for room on demo-worker (8 of up to 10 running)')
    // And the job list's words come from its own function, which says nothing more than that for a computer it knows nothing of.
    expect(await listWaitWords({ seeyouraiHome: f.home, jobs: f.jobs }, (await f.jobs.get(i.remote!.job))!)).toBeNull()
    expect(await waitStateOf({ seeyouraiHome: f.home }, 'demo-worker', 0)).toBeNull()
  })

  test('the list sends the owner the waiting words, and instance list shows them', async () => {
    const f = await fixture({ places: 0 })
    await f.start()
    const url = new URL('http://x/api/instances?agent=helperbot')
    const res = await instanceRoutes(new Request(url.href), url, { access: 'full', via: 'session', signIn: true } as never, { instances: f.svc, home: f.home })
    const row = ((await res!.json()) as { instances: { waiting?: string; working?: boolean }[] }).instances[0]!
    expect(row).toMatchObject({ working: false, waiting: 'waiting for a free place on demo-worker (all 4 taken)' })
    const out: string[] = []
    await runInstanceCli(['list'], { service: f.svc, home: f.home, env: {}, cwd: f.home, write: (l: string) => out.push(l) } as never)
    expect(out.join('\n')).toContain('waiting (waiting for a free place on demo-worker (all 4 taken))')
  })
})

describe('the words', () => {
  const clone = { state: 'running' as const, created: 0, on: 'demo-worker', working: false, waiting: 'waiting for a free place on demo-worker (all 4 taken)' }
  test('the chat line: waits, why, and that messages are kept; never thinking', () => {
    const line = 'Waiting for a free place on demo-worker (all 4 taken). What you write now is kept, and it reads it when it starts.'
    expect(cloneLiveLine({ clone, lines: [], now: 1000 })).toBe(line)
    expect(cloneLiveLine({ clone, lines: [{ direction: 'in', ts: new Date(900).toISOString() }], now: 1000 })).toBe(line)
  })
  test('a row says waiting, and the count does not call it running', () => {
    expect(cloneStatus(clone, 1000)).toEqual({ kind: 'waiting', label: 'waiting' })
    expect(clonesRunning(1, 1)).toBe('1 clone waiting')
    expect(clonesRunning(3, 1)).toBe('2 clones running, 1 waiting')
    expect(clonesRunning(2)).toBe('2 clones running')
  })
})
