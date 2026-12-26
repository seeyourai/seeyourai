// An agent changes how many jobs a computer runs at once because its owner asked (workers/slots-ask.ts): the daemon decides.
// Each rule with an attempt to get past it. Invented names, injected clock and process trace, no sleeps.
// Run: bun test ./tests/slots-ask.test.ts
import { afterAll, describe, expect, test } from 'bun:test'
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { authDir } from '../src/access/index.ts'
import { addPerson } from '../src/access/people.ts'
import { readBotNames } from '../src/agents/names.ts'
import { boardRoutes } from '../src/board/routes.ts'
import { readSlotsAsked, slotsAskedPath, slotsAskedWords } from '../src/lib/core/slots-asked.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { notePeerPort } from '../src/workers/job-caller.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { loadLocalJobs, saveLocalJobs } from '../src/workers/local-jobs.ts'
import { runWorkerCli } from '../src/workers/worker-cli.ts'
import { consumeInvite, createInvite, loadWorkers, setWorkerCapacity, setWorkerTakesJobs, workerCapacity } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const NOW = 1_800_000_000_000
const MIN = 60_000, HOUR = 60 * MIN
const iso = (t: number): string => new Date(t).toISOString()
const AGENT = { access: 'full', via: 'loopback' }
const OWNER = { access: 'full', via: 'session', signIn: true, scope: 'owner' }
const WORDS = 'Please set demo-linux to 8 jobs at once, you do it.'
const SAID = 'set demo-linux to 8 jobs at once'
const BY_OWNER = { via: 'this computer', auth: 'passkey' }
const PANE = 500, CALLER = 600

async function setup(o: { env?: string } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'syai-slots-ask-'))
  temps.push(home)
  const dir = authDir(home)
  await mkdir(join(home, 'bots'), { recursive: true })
  const agent = async (name: string, extra = '') => {
    const botDir = join(home, 'brains', name)
    const threads = join(home, 'channels', name, 'web', 'threads')
    for (const d of [botDir, threads, dir]) await mkdir(d, { recursive: true })
    await writeFile(join(home, 'bots', `${name}.env`), `BOT_DIR=${botDir}\nBOT_ID=bot_${name.slice(0, 1).repeat(26)}\nBOT_CMD=claude\n${extra}`)
    return threads
  }
  const threads = await agent('helperbot', o.env)
  const otherThreads = await agent('otherbot')

  const inv = await createInvite(dir, 'demo-linux')
  if (!inv.ok) throw new Error(inv.error)
  const got = await consumeInvite(dir, inv.token, { nodeId: 'nw', publicKey: newWorkerKeys().publicKey }, Date.now())
  if (!got.ok) throw new Error(got.error)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'cloud-accounts.json'), JSON.stringify({ accounts: [{ name: 'main', maxAtOnce: 5, routines: [] }] }))
  await saveLocalJobs(home, { enabled: true, maxAtOnce: 4 })

  const t = { now: NOW, job: false, clone: false, pane: PANE as number | null, breaks: null as 'before' | 'after' | null }
  const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null, now: () => t.now })
  const localJobs = { status: async () => ({ enabled: true, running: [], max: 1 }), configure: async (p: object) => {
    if (t.breaks === 'before') throw new Error('disk')
    const c = await saveLocalJobs(home, p)
    if (t.breaks === 'after') throw new Error('late')
    return { ...c, running: [] }
  } } as never
  const trace = { pidOfPort: async () => CALLER, procInfo: async (pid: number) => pid === CALLER ? { ppid: t.pane ?? 1, pgid: CALLER } : { ppid: 1, pgid: pid } }
  const opts = () => ({
    seeyouraiHome: home, botsDir: join(home, 'bots'), jobs, identify: async () => null, localJobs, now: () => t.now, log: () => {},
    fromJob: async () => t.job,
    instanceCaller: { ...trace, roots: async () => new Map(t.clone ? [[CALLER, { id: 'i-12345678', agent: 'helperbot' }]] : []) },
    // Only helperbot's own session has the pane the caller stands under.
    slotsAsk: { ...trace, panes: async (s: string) => s.includes('helperbot') ? [PANE] : [700], projectsRoot: join(home, 'projects') },
  })
  const call = async (ctx: object, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const req = new Request(`http://127.0.0.1:4300${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body ?? {}) })
    notePeerPort(req, 1234)
    const res = await jobRoutes(req, new URL(req.url), ctx as never, opts())
    return { status: res!.status, body: await res!.json() as Record<string, any> }
  }
  const ask = (computer: string, what: object, o: { said?: string; agent?: string; ctx?: object } = {}) =>
    call(o.ctx ?? AGENT, `/api/workers/${computer}/slots-ask`, { agent: o.agent ?? 'helperbot', said: o.said ?? SAID, ...what })
  const undo = (id: string, ctx: object = OWNER) => call(ctx, `/api/workers/slots-asked/${id}/undo`)
  let n = 0
  /** A stored web line; by default one the signed-in owner typed an hour ago. */
  const web = async (text: string, line: Record<string, unknown> = {}, at = threads): Promise<void> => {
    await appendFile(join(at, 'main.jsonl'), `${JSON.stringify({ direction: 'in', text, ts: iso(NOW - HOUR), ...BY_OWNER, ...line, id: `aa${String(++n).padStart(6, '0')}` })}\n`)
  }
  const worker = async () => workerCapacity((await loadWorkers(dir)).workers[0])
  return { home, dir, t, ask, undo, call, web, worker, otherThreads }
}

const refused = (r: { status: number; body: Record<string, any> }, why: RegExp): void => {
  expect(r.status).toBeGreaterThanOrEqual(400)
  expect(r.body.error).toMatch(why)
  expect(r.body.error).not.toContain('\n')
}

describe('asked and allowed', () => {
  test('a worker on Auto: the cap changes, Auto stays, and it is recorded with the words', async () => {
    const t = await setup()
    await t.web(WORDS)
    const r = await t.ask('demo-linux', { auto: true, cap: 8 })
    expect([r.status, r.body.error]).toEqual([200, undefined])
    expect(await t.worker()).toMatchObject({ auto: true, cap: 8, memoryPct: 80, cpuPct: 80 })
    const [rec] = (await readSlotsAsked(t.home))!
    expect(rec).toMatchObject({ agent: 'helperbot', computer: 'demo-linux', at: NOW, said: SAID, before: { auto: true, cap: 10 }, after: { auto: true, cap: 8 } })
    expect(r.body.text).toBe('helperbot set demo-linux to at most 8 jobs at once, as you asked')
  })

  test('a plain number fixes it; --cap alone keeps a fixed computer fixed; the in-use number on its own', async () => {
    const t = await setup()
    await t.web(WORDS)
    expect((await t.ask('demo-linux', { slots: 6 })).status).toBe(200)
    expect(await t.worker()).toMatchObject({ auto: false, cap: 6 })
    expect((await t.ask('demo-linux', { cap: 7 })).status).toBe(200)
    expect(await t.worker()).toMatchObject({ auto: false, cap: 7 })
    const r = await t.ask('demo-linux', { inUseCap: 0 })
    expect(await t.worker()).toMatchObject({ auto: false, cap: 7, inUseCap: 0 })
    expect(r.body.text).toBe('helperbot set demo-linux to no limit while someone is using it, as you asked')
    const records = (await readSlotsAsked(t.home))!.length
    expect((await t.ask('demo-linux', { slots: 7 })).body).toMatchObject({ ok: true, changed: false })
    expect((await readSlotsAsked(t.home))!.length).toBe(records)
  })

  test('Auto on a computer with a fixed number is said', async () => {
    const t = await setup()
    await t.web(WORDS)
    await t.ask('demo-linux', { slots: 4 })
    expect((await t.ask('demo-linux', { auto: true, cap: 8 })).body.text).toBe('helperbot set demo-linux to Auto, at most 8 jobs at once, as you asked')
  })

  test('a write that failed leaves no record; one that landed and then failed is recorded, with its Undo', async () => {
    const t = await setup()
    await t.web(WORDS)
    t.t.breaks = 'before'
    refused(await t.ask('this-computer', { slots: 8 }), /could not be written/)
    expect(await readSlotsAsked(t.home)).toEqual([])
    t.t.breaks = 'after'
    const r = await t.ask('this-computer', { slots: 8 })
    expect(r.body).toMatchObject({ ok: true, changed: true })
    expect(await loadLocalJobs(t.home)).toMatchObject({ maxAtOnce: 8 })
    expect((await readSlotsAsked(t.home))!.map(x => x.id)).toEqual([r.body.id])
  })

  test('this computer and a cloud account', async () => {
    const t = await setup()
    await t.web(WORDS)
    expect((await t.ask('this-computer', { auto: true, cap: 8 })).status).toBe(200)
    expect(await loadLocalJobs(t.home)).toMatchObject({ enabled: true, maxAtOnce: 8 })
    const r = await t.ask('cloud.main', { slots: 3 })
    expect([r.status, r.body.error]).toEqual([200, undefined])
    expect(JSON.parse(await readFile(join(t.dir, 'cloud-accounts.json'), 'utf8')).accounts[0]).toMatchObject({ maxAtOnce: 3 })
  })

  test('a secret in the words is masked in the record', async () => {
    const t = await setup()
    const key = `sk-ant-api03-${'A1b2'.repeat(24)}`
    await t.web(`set demo-linux to 8 jobs with ${key} please`)
    expect((await t.ask('demo-linux', { slots: 8 }, { said: `set demo-linux to 8 jobs with ${key}` })).status).toBe(200)
    expect(await readFile(slotsAskedPath(t.home), 'utf8')).not.toContain(key)
  })
})

describe('whose words', () => {
  const cases: [string, (t: Awaited<ReturnType<typeof setup>>) => Promise<void>][] = [
    ['words the owner never wrote', t => t.web('What is the weather like today?')],
    ['words in another agent\'s chat', t => t.web(WORDS, {}, t.otherThreads)],
    ['words older than 24 hours', t => t.web(WORDS, { ts: iso(NOW - 25 * HOUR) })],
    ['words from another computer', t => t.web(WORDS, { via: 'demo-host' })],
    ['words from another person', t => t.web(WORDS, { role: 'member', person_id: `per_${'a'.repeat(26)}`, person: 'Robin', auth: 'approved device' })],
    ['words in a line nobody is shown to have sent', t => t.web(WORDS, { via: undefined, auth: undefined })],
    ['words the agent itself wrote', t => t.web(WORDS, { direction: 'out' })],
  ]
  for (const [name, write] of cases) test(name, async () => {
    const t = await setup()
    await write(t)
    refused(await t.ask('demo-linux', { slots: 8 }), /could not be taken as your owner's of the last 24 hours/)
    expect(await t.worker()).toMatchObject({ auto: true, cap: 10 })
    expect(await readSlotsAsked(t.home)).toEqual([])
  })

  test('no --said', async () => {
    const t = await setup()
    await t.web(WORDS)
    refused(await t.ask('demo-linux', { slots: 8 }, { said: '' }), /--said/)
  })
})

describe('who asks', () => {
  test('a locked-down agent', async () => {
    const t = await setup({ env: 'PROVISIONED_PROFILE=child\n' })
    await t.web(WORDS)
    refused(await t.ask('demo-linux', { slots: 8 }), /locked down/)
  })

  test('an agent another person uses', async () => {
    const t = await setup()
    await t.web(WORDS)
    expect((await addPerson(authDir(t.home), { name: 'Robin', agents: ['helperbot'] }, readBotNames(t.home), NOW)).ok).toBe(true)
    refused(await t.ask('demo-linux', { slots: 8 }), /other people use you/)
  })

  test('a job and a clone', async () => {
    const t = await setup()
    await t.web(WORDS)
    t.t.job = true
    expect((await t.ask('demo-linux', { slots: 8 })).status).toBe(403)
    t.t.job = false
    t.t.clone = true
    expect((await t.ask('demo-linux', { slots: 8 })).status).toBe(403)
    expect(await t.worker()).toMatchObject({ cap: 10 })
  })

  test('a member, a device, a browser, a worker and a peer', async () => {
    const t = await setup()
    await t.web(WORDS)
    const callers: object[] = [
      { access: 'full', via: 'session', signIn: true, scope: 'member', person: { id: 'per_x', agents: ['helperbot'] } },
      { access: 'full', via: 'session', signIn: true, scope: 'chat' },
      OWNER,
      { access: 'full', via: 'perimeter', signIn: false },
      { access: 'worker', via: 'worker', worker: { name: 'demo-linux' } },
      { access: 'full', via: 'host', host: { name: 'demo-host' } },
    ]
    for (const ctx of callers) expect((await t.ask('demo-linux', { slots: 8 }, { ctx })).status).toBe(403)
    expect((await t.call(AGENT, '/api/workers/demo-linux/slots-ask', { agent: 'helperbot', said: SAID, slots: 8 }, { origin: 'http://127.0.0.1:4300' })).status).toBe(403)
    expect(await t.worker()).toMatchObject({ cap: 10 })
  })

  test('naming an agent is not enough: the process must be in that agent\'s own session', async () => {
    const t = await setup()
    await t.web(WORDS)
    await t.web(WORDS, {}, t.otherThreads)
    refused(await t.ask('demo-linux', { slots: 8 }, { agent: 'otherbot' }), /otherbot's own session/)
    t.t.pane = null
    refused(await t.ask('demo-linux', { slots: 8 }), /own session/)
  })
})

describe('what may change', () => {
  const no: [string, string, object, RegExp][] = [
    ['0', 'demo-linux', { slots: 0 }, /1 to 10/],
    ['over the page\'s range', 'demo-linux', { slots: 11 }, /1 to 10/],
    ['a cap over the range', 'demo-linux', { cap: 50 }, /1 to 10/],
    ['the in-use number out of range', 'demo-linux', { inUseCap: 11 }, /while someone is using it/],
    ['the CPU limit', 'demo-linux', { cpuPct: 95 }, /only the number of jobs/],
    ['the memory limit beside a number', 'demo-linux', { cap: 8, memoryPct: 95 }, /only the number of jobs/],
    ['switching on', 'demo-linux', { takesJobs: true }, /only the number of jobs/],
    ['trust', 'demo-linux', { trusted: true }, /only the number of jobs/],
    ['auto off without a number', 'demo-linux', { auto: false }, /only the number of jobs/],
    ['nothing', 'demo-linux', {}, /say what to change/],
    ['17 on this computer', 'this-computer', { slots: 17 }, /1 to 16/],
    ['an in-use number on this computer', 'this-computer', { inUseCap: 2 }, /no "while someone/],
    ['Auto on a cloud account', 'cloud.main', { auto: true, cap: 2 }, /no Auto/],
    ['off on a cloud account', 'cloud.main', { slots: 0 }, /1 to 20/],
    ['an unknown computer', 'demo-mac', { slots: 2 }, /no computer of that name/],
  ]
  for (const [name, computer, what, why] of no) test(name, async () => {
    const t = await setup()
    await t.web(WORDS)
    refused(await t.ask(computer, what), why)
    expect(await t.worker()).toMatchObject({ auto: true, cap: 10, memoryPct: 80, cpuPct: 80 })
    expect((await loadLocalJobs(t.home)).maxAtOnce).toBe(4)
    expect(await readSlotsAsked(t.home)).toEqual([])
  })

  test('a computer that is switched off stays off, its number too', async () => {
    const t = await setup()
    await t.web(WORDS)
    await setWorkerTakesJobs(t.dir, 'demo-linux', false)
    await saveLocalJobs(t.home, { enabled: false })
    refused(await t.ask('demo-linux', { slots: 8 }), /switched off/)
    refused(await t.ask('this-computer', { slots: 8 }), /switched off/)
    expect((await loadLocalJobs(t.home))).toMatchObject({ off: true, maxAtOnce: 4 })
  })

  test('a damaged record or settings file refuses', async () => {
    const t = await setup()
    await t.web(WORDS)
    await writeFile(slotsAskedPath(t.home), '{ not json')
    refused(await t.ask('demo-linux', { slots: 8 }), /record of such changes cannot be read/)
    await rm(slotsAskedPath(t.home))
    await writeFile(join(t.home, 'local-jobs.json'), '{ not json')
    refused(await t.ask('this-computer', { slots: 8 }), /could not be read or written/)
    expect(await readFile(join(t.home, 'local-jobs.json'), 'utf8')).toBe('{ not json')
    expect(await t.worker()).toMatchObject({ cap: 10 })
  })

  test('10 changes a day for one agent, then no more', async () => {
    const t = await setup()
    await t.web(WORDS)
    for (let i = 0; i < 10; i++) expect((await t.ask('demo-linux', { slots: i % 2 ? 2 : 3 })).status).toBe(200)
    refused(await t.ask('demo-linux', { slots: 8 }), /10 such changes in the last 24 hours/)
    t.t.now = NOW + 24 * HOUR + MIN
    await t.web(WORDS, { ts: iso(t.t.now - MIN) })
    expect((await t.ask('demo-linux', { slots: 8 })).status).toBe(200)
  })
})

describe('Undo', () => {
  const one = async () => {
    const t = await setup()
    await t.web(WORDS)
    await setWorkerCapacity(t.dir, 'demo-linux', { auto: true, cap: 4, inUseCap: 2 })
    const r = await t.ask('demo-linux', { slots: 8 })
    return { ...t, id: r.body.id as string }
  }

  test('puts the earlier setting back, once', async () => {
    const t = await one()
    expect((await t.undo(t.id)).status).toBe(200)
    expect(await t.worker()).toMatchObject({ auto: true, cap: 4, inUseCap: 2 })
    expect(slotsAskedWords((await readSlotsAsked(t.home))![0]!)).toBe('helperbot set demo-linux to 8 jobs at once, as you asked (you undid it)')
    refused(await t.undo(t.id), /undone already/)
  })

  test('not after a later change', async () => {
    const t = await one()
    await setWorkerCapacity(t.dir, 'demo-linux', { cap: 5 })
    refused(await t.undo(t.id), /changed since/)
    expect(await t.worker()).toMatchObject({ auto: false, cap: 5 })
  })

  test('only the owner\'s own session', async () => {
    const t = await one()
    for (const ctx of [AGENT, { access: 'full', via: 'session', signIn: true, scope: 'full' }, { access: 'full', via: 'session', signIn: true, scope: 'member', person: { id: 'per_x' } }, { access: 'full', via: 'perimeter', signIn: false }]) {
      expect((await t.undo(t.id, ctx)).status).toBe(403)
    }
    expect(await t.worker()).toMatchObject({ auto: false, cap: 8 })
  })

  test('Activity has the line with the words, and Undo for the owner only', async () => {
    const t = await one()
    const feed = async (ctx: object) => {
      const url = new URL('http://127.0.0.1:4300/api/board/feed')
      const res = await boardRoutes(new Request(url.href), url, ctx as never, { botsDir: join(t.home, 'bots'), seeyouraiHome: t.home, now: () => new Date(NOW) } as never)
      return ((await res!.json()) as { events: Record<string, any>[] }).events.filter(e => e.change === 'setting')
    }
    expect(await feed(OWNER)).toEqual([expect.objectContaining({ bot: 'helperbot', kind: 'learning', title: 'helperbot set demo-linux to 8 jobs at once, as you asked', text: SAID, undo: t.id })])
    const other = await feed({ access: 'full', via: 'session', signIn: true, scope: 'full' })
    expect(other).toHaveLength(1)
    expect(other[0]!.undo).toBeUndefined()
  })
})

describe('the command', () => {
  const run = async (args: string[], env: Record<string, string>) => {
    let out = ''
    const sent: { url: string; body: unknown }[] = []
    const code = await runWorkerCli(args, {
      home: '/nonexistent', tailnet: {} as never, env, write: s => { out += s }, owner: async () => 'ours',
      fetch: async (url, init) => { sent.push({ url, body: JSON.parse(String(init?.body)) }); return Response.json({ ok: true, changed: true, text: 'helperbot set demo-linux to at most 8 jobs at once, as you asked' }) },
    })
    return { code, out, sent }
  }
  const SESSION = { CLAUDECODE: '1', BOT_NAME: 'helperbot' }

  test('in an agent\'s session, --said sends it to the daemon', async () => {
    const r = await run(['slots', 'demo-linux', 'auto', '--cap', '8', '--in-use', 'off', '--said', SAID], SESSION)
    expect(r.sent).toEqual([{ url: 'http://127.0.0.1:4300/api/workers/demo-linux/slots-ask', body: { agent: 'helperbot', auto: true, cap: 8, inUseCap: 0, said: SAID } }])
    expect([r.code, r.out]).toEqual([0, 'Done: helperbot set demo-linux to at most 8 jobs at once, as you asked. Your owner sees it in Activity, with Undo.\n'])
  })

  test('without --said it is refused as before, and says how to ask', async () => {
    const r = await run(['slots', 'demo-linux', 'auto', '--cap', '8'], SESSION)
    expect([r.code, r.sent]).toEqual([1, []])
    expect(r.out).toContain('--said "<their exact words>"')
  })

  test('another flag beside --said is not sent at all', async () => {
    const r = await run(['slots', 'demo-linux', '--cpu', '95', '--said', SAID], SESSION)
    expect([r.code, r.sent]).toEqual([1, []])
  })
})
