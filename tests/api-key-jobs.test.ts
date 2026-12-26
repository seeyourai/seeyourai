// Jobs on the owner's API keys (src/workers/job-payer.ts, job-files.ts claimNext), through the real routes of a primary with two workers:
// which job gets a key and which never does, what goes over the link, a key that is refused, and the job that waits for all of them. To
// rule out: a key spent that the owner did not mean for it, and one that stays anywhere. Invented names and keys, a clock the test moves.

import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { A, B, feats, LOOP, MIN, rig as jobRig } from './helpers/job-rig.ts'
import { forgetBots, setBoardsRoot } from '../src/board/spaces.ts'
import { apiKeysAt, type KeyComputer } from '../src/api-keys/index.ts'
import { accountsOn } from '../src/workers/job-route-kit.ts'
import { LOCAL_WORKER } from '../src/workers/local-jobs.ts'
import { startQueuedJob } from '../src/workers/job-start.ts'

// Many whole primaries in one test: a busy computer needs more than the usual 5 s.
setDefaultTimeout(60_000)
beforeEach(() => { setBoardsRoot(null); forgetBots() })

const HOUR = 60 * MIN
const TAKES = `${feats},api-key`
const secret = (n: number) => `sk-ant-fake-example-key-${String(n).padStart(4, '0')}`
const OWNER = { access: 'full', via: 'session', signIn: true, scope: 'owner' }
/** An agent, or any program on this computer. */
const AGENT = { access: 'full', via: 'loopback', signIn: true }

type Got = { id: string; jobKey: string; runner?: string; model?: string; maxBudgetUsd?: number; maxTurns?: number; apiKey?: { key: string; workspaceId?: string } }

/** `left`: what is left of the Claude plan of each worker. */
async function rig(left: Partial<Record<string, number>> = { [A]: 0, [B]: 0 }) {
  const r = await jobRig()
  const desk = apiKeysAt(r.home)
  const told: string[] = []
  const bind = () => r.at.jobs.bindKeys({ accounts: c => accountsOn(r.opts(), c), tell: async m => { told.push(m) } })
  bind()
  const plan = (w: string, pct: number, resets = r.clock.t + 3 * HOUR) => {
    r.info[w] = { aiSetup: { computer: 'x', readAt: new Date(r.clock.t).toISOString(), tools: [{ id: 'claude-code', installed: { version: '2' }, signedIn: { account: null, plan: 'max' }, usage: [{ group: 'All', window: '5h', windowLabel: '5 hours', pct: 100 - pct, remainingPct: pct, resetsAt: new Date(resets).toISOString() }], models: [] }] } }
  }
  for (const [w, pct] of Object.entries(left)) plan(w, pct!)
  const computers: KeyComputer[] = [{ id: LOCAL_WORKER, name: LOCAL_WORKER, here: true }, ...[A, B].map(name => ({ id: r.tokens[name]!, name }))]
  let n = 0
  const add = async (o: object = {}) => {
    n++
    await desk.change({ do: 'add', name: `key ${n}`, key: secret(n), amountUsd: 20, computers: [A], ...o } as never, computers)
    return (await desk.view(computers)).keys.at(-1)!.id
  }
  const change = (c: object) => desk.change(c as never, computers)
  const poll = async (w: string, features = TAKES) => {
    const a = await r.call(r.as(w), '/api/worker/next?wait=0', undefined, { 'x-worker-features': features })
    return a.body?.job as Got | undefined
  }
  // Each worker has asked once, so what it can do is known.
  for (const w of [A, B]) await poll(w)
  await r.pass(LOOP)
  const begin = async (body: object = {}, ctx: object = OWNER) => {
    const a = await r.call(ctx, '/api/jobs', { prompt: 'Fix the login page', ...body })
    return { status: a.status, id: a.body?.job?.id as string, error: a.body?.error as string | undefined }
  }
  const started = async (body: object = {}, ctx: object = OWNER) => { const s = await begin(body, ctx); expect([s.status, s.error]).toEqual([201, undefined]); return s.id }
  const end = (w: string, j: Got, body: object) => r.send(w, j.id, 'finish', j.jobKey, body)
  const failed = (w: string, j: Got, more: object = {}) => end(w, j, { status: 'failed', result: 'The API said no.', exitCode: 1, ...more })
  const key = async (id: string) => (await desk.view(computers)).keys.find(k => k.id === id)!
  const seen = async (id: string) => (await r.call(OWNER, `/api/jobs/${id}`)).body!.job as Record<string, any>
  /** Every file of the main computer with the text in it, but the owner's own list. */
  const filesWith = async (text: string) => {
    const out: string[] = []
    for (const e of await readdir(r.home, { recursive: true, withFileTypes: true })) {
      const f = join(e.parentPath, e.name)
      if (e.isFile() && !f.endsWith('api-keys.json') && (await readFile(f)).includes(text)) out.push(f)
    }
    return out
  }
  return { ...r, desk, told, plan, add, change, poll, begin, started, end, failed, key, seen, filesWith, bind }
}

describe('a job of the accounts goes on to a key', () => {
  test('every account out: the Agent SDK, the model asked for, the caps; the key and its workspace only in that one answer; its cost is counted', async () => {
    const r = await rig()
    const k = await r.add({ workspaceId: 'wrkspc_example1' })
    const id = await r.started({ model: 'claude-example-1' })
    expect((await r.job(id)).worker).toBe(A) // the key is not for demo-mac
    const j = (await r.poll(A))!
    expect(j).toMatchObject({ id, runner: 'agent-sdk', model: 'claude-example-1', maxBudgetUsd: 5, maxTurns: 1000, apiKey: { key: secret(1), workspaceId: 'wrkspc_example1' } })
    expect(await r.key(k)).toMatchObject({ runningUsd: 5, running: 1 })
    expect(await r.job(id)).toMatchObject({ billing: 'api-key', apiKey: { id: k, name: 'key 1' } })
    await r.beat(A, id, j.jobKey, 1)
    // The page gets the name alone.
    const v = await r.seen(id)
    expect([v.apiKey, v.mayKey]).toEqual([{ name: 'key 1' }, true])
    expect(await r.log(id)).toContain('billed to the API key called key 1')
    expect((await r.end(A, j, { status: 'done', result: 'Fixed.', exitCode: 0, costUsd: 1.5, billing: 'api-key' })).status).toBe(200)
    expect(await r.key(k)).toMatchObject({ usedUsd: 1.5, runningUsd: 0, running: 0 })
    expect(await r.filesWith(secret(1))).toEqual([])
    expect([...r.logs, ...r.mails.map(m => m.subject + m.body)].join('\n')).not.toContain('sk-ant')
  })
  test('an account with room pays, and no key is sent', async () => {
    const r = await rig({ [A]: 60, [B]: 0 })
    const k = await r.add()
    const id = await r.started()
    const j = (await r.poll(A))!
    expect(j.id).toBe(id)
    expect(j.runner).not.toBe('agent-sdk')
    expect(j).not.toHaveProperty('apiKey')
    expect(await r.key(k)).toMatchObject({ usedUsd: 0 })
  })
  test('"Use it up" goes before an account with room, until its share of today is used', async () => {
    const r = await rig({ [A]: 60, [B]: 0 })
    const k = await r.add({ useUp: true, amountUsd: 5 })
    const id = await r.started()
    const j = (await r.poll(A))!
    expect(j).toMatchObject({ id, runner: 'agent-sdk', apiKey: { key: secret(1) } })
    await r.end(A, j, { status: 'done', result: 'Fixed.', exitCode: 0, costUsd: 4.99 })
    expect(await r.key(k)).not.toHaveProperty('ahead')
    await r.started()
    expect(await r.poll(A)).not.toHaveProperty('apiKey')
  })
  test('two jobs at once near the amount: one has the key, the other waits', async () => {
    const r = await rig()
    await r.add({ amountUsd: 5, computers: [A, B] })
    const ids = [await r.started({ on: A }), await r.started({ on: B })]
    const got = await Promise.all([r.poll(A), r.poll(B), r.poll(A), r.poll(B)])
    expect(got.filter(Boolean)).toHaveLength(1)
    const waits = ids.find(id => id !== got.find(Boolean)!.id)!
    expect((await r.job(waits)).status).toBe('queued')
  })
})

describe('who may start one', () => {
  test('an agent: only where the owner switched "Jobs may use API keys" on, by default nowhere; the amounts still count', async () => {
    const r = await rig()
    const k = await r.add()
    const no = await r.begin({}, AGENT)
    expect(no.status).not.toBe(201)
    await r.change({ do: 'agents', computer: B, on: true })
    expect((await r.begin({}, AGENT)).status).not.toBe(201)
    await r.change({ do: 'agents', computer: A, on: true })
    const id = await r.started({}, AGENT)
    expect((await r.poll(A))!).toMatchObject({ id, apiKey: { key: secret(1) } })
    await r.change({ do: 'change', id: k, amountUsd: 0 })
    const waits = await r.started({}, AGENT)
    expect(await r.poll(A)).toBeUndefined()
    expect((await r.job(waits)).status).toBe('queued')
  })
  test('switched off between the start and the hand-out: no key goes out', async () => {
    const r = await rig()
    await r.add()
    await r.change({ do: 'agents', computer: A, on: true })
    await r.started({}, AGENT)
    await r.change({ do: 'agents', computer: A, on: false })
    expect((await r.poll(A))?.apiKey).toBeUndefined()
  })
  test('an agent that asks for the key itself is refused as ever, also with the switch on', async () => {
    const r = await rig()
    await r.add()
    await r.change({ do: 'agents', computer: A, on: true })
    for (const more of [{ runner: 'agent-sdk' }, { billing: 'api-key' }, { runner: 'agent-sdk', on: A }]) expect([more, (await r.begin(more, AGENT)).status === 201]).toEqual([more, false])
  })
  test('the owner’s own Agent SDK job takes the first key of the list; a list with none leaves it to the key of that computer', async () => {
    const r = await rig()
    const k = await r.add()
    await r.started({ runner: 'agent-sdk', on: A })
    const j = (await r.poll(A))!
    expect(j).toMatchObject({ runner: 'agent-sdk', apiKey: { key: secret(1) } })
    // Credit gone under it: it was started on a key, so it ends, and says so; it never goes on to a plan.
    await r.failed(A, j, { keyError: 'credit' })
    expect((await r.job(j.id)).status).toBe('failed')
    expect(await r.key(k)).toMatchObject({ refused: 'credit' })
    await r.started({ runner: 'agent-sdk', on: A })
    expect(await r.poll(A)).not.toHaveProperty('apiKey')
  })
  test('never: input from outside, web search, a job that says it goes on the plan', async () => {
    const r = await rig()
    await r.add({ computers: [A, B] })
    for (const more of [{ outside: 'mail' }, { web: true }, { billing: 'plan' }, { runner: 'claude-code' }]) {
      const s = await r.begin(more)
      const got = s.status === 201 ? [await r.poll(A), await r.poll(B)] : []
      expect([more, got.some(j => j?.apiKey)]).toEqual([more, false])
    }
  })
})

describe('which worker gets one', () => {
  test('never one with an older release, also when it had said otherwise before; the job is not lost', async () => {
    const r = await rig()
    await r.add()
    const id = await r.started()
    const j = await r.poll(A, feats)
    expect(j?.apiKey).toBeUndefined()
    expect(j?.runner).not.toBe('agent-sdk')
    expect(['queued', 'claimed', 'running']).toContain((await r.job(id)).status)
    // Known as an older one: a new job is refused there, as before the keys.
    expect((await r.begin()).status).not.toBe(201)
  })
  test('never one the key is not for, nor another that was enrolled under the name', async () => {
    const r = await rig()
    await r.add({ computers: [A] })
    await r.started({ on: B })
    expect((await r.poll(B))?.apiKey).toBeUndefined()
    const id = await r.started()
    const f = join(r.home, 'jobs', `${id}.json`)
    await writeFile(f, JSON.stringify({ ...JSON.parse(await readFile(f, 'utf8')), worker: B }))
    expect((await r.poll(B))?.apiKey).toBeUndefined()
    expect(await r.desk.offered('another-enrollment', 'owner')).toEqual([])
  })
  test('a damaged list or count: no key, and the job waits or is refused as before', async () => {
    for (const file of ['api-keys.json', 'api-key-use.json']) {
      const r = await rig()
      await r.add()
      await r.started()
      await writeFile(join(r.home, 'job-credentials', file), '{')
      expect((await r.poll(A))?.apiKey).toBeUndefined()
      expect((await r.begin()).status).not.toBe(201)
    }
  })
})

describe('a job that could not start again after its run on a key gets none', () => {
  test('one with network hosts: refused at its start with the accounts out, as before there were keys, and on the account when it has room', async () => {
    const r = await rig()
    const k = await r.add({ useUp: true })
    expect((await r.begin({ allowHosts: ['example.com'] })).status).not.toBe(201)
    r.plan(A, 60)
    const id = await r.started({ allowHosts: ['example.com'] })
    // A key that is to be used up goes before the account, for every other job.
    const j = (await r.poll(A))!
    expect([j.id, j.apiKey, j.runner === 'agent-sdk']).toEqual([id, undefined, false])
    await r.end(A, j, { status: 'done', result: 'Fixed.', exitCode: 0 })
    await r.started()
    expect((await r.poll(A))!.apiKey).toEqual({ key: secret(1) })
    expect(await r.key(k)).toMatchObject({ running: 1 })
  })
  test('one that was started again after its worker was lost', async () => {
    const r = await rig({ [A]: 60, [B]: 0 })
    await r.add({ computers: [A, B], useUp: false })
    const id = await r.started()
    const j = (await r.poll(A))!
    expect(j).not.toHaveProperty('apiKey')
    await r.beat(A, id, j.jobKey, 1)
    await r.goes()
    expect((await r.job(id)).status).toBe('queued')
    await r.change({ do: 'change', id: (await r.key((await r.desk.offered(r.tokens[A]!, 'owner'))[0]!.id)).id, useUp: true })
    r.up[A] = true
    r.plan(B, 60)
    await r.pass(MIN)
    const got = [await r.poll(A), await r.poll(B)].filter(Boolean)
    expect(got.map(x => [x!.id, x!.apiKey])).toEqual([[id, undefined]])
  })
})

describe('Anthropic refuses the key', () => {
  test('credit gone: the key is out and the owner is not called; the job waits for an account, and the next job has the next key', async () => {
    const r = await rig()
    const [one, two] = [await r.add(), await r.add()]
    const id = await r.started()
    const j = (await r.poll(A))!
    await r.beat(A, id, j.jobKey, 1)
    expect((await r.failed(A, j, { keyError: 'credit', costUsd: 0.25 })).body).toMatchObject({ status: 'queued' })
    expect(await r.key(one)).toMatchObject({ refused: 'credit', usedUsd: 0.25 })
    expect(r.told).toEqual([])
    const waiting = await r.job(id)
    expect([waiting.apiKey, waiting.runner, waiting.billing]).toEqual([undefined, 'claude-code', undefined])
    expect(await r.poll(A)).toBeUndefined()
    const next = await r.started()
    expect((await r.poll(A))!).toMatchObject({ id: next, apiKey: { key: secret(2) }, runner: 'agent-sdk' })
    expect(await r.key(two)).toMatchObject({ running: 1 })
    // The owner says that there is credit again.
    await r.change({ do: 'good', id: one })
    expect(await r.key(one)).not.toHaveProperty('refused')
  })
  test('a wrong key: out, and the owner is told once', async () => {
    const r = await rig()
    const one = await r.add({ computers: [A, B] })
    await r.started({ on: A })
    await r.started({ on: B })
    const [a, b] = [(await r.poll(A))!, (await r.poll(B))!]
    expect([a.apiKey?.key, b.apiKey?.key]).toEqual([secret(1), secret(1)])
    await r.failed(A, a, { keyError: 'wrong' })
    await r.failed(B, b, { keyError: 'wrong' })
    expect(r.told).toHaveLength(1)
    expect(r.told[0]).toContain('key 1')
    expect(r.told[0]).not.toContain('sk-ant')
    expect(await r.key(one)).toMatchObject({ refused: 'wrong' })
    expect(await r.poll(A)).toBeUndefined()
  })
  test('a job at its cap does not fail: it starts again on an account, never on a key, and the key stays good', async () => {
    for (const limitHit of ['budget', 'turns']) {
      const r = await rig()
      const one = await r.add({ useUp: true })
      const id = await r.started()
      const j = (await r.poll(A))!
      expect(j.apiKey?.key).toBe(secret(1))
      await r.beat(A, id, j.jobKey, 1)
      expect((await r.failed(A, j, { limitHit, costUsd: 5 })).body).toMatchObject({ status: 'queued' })
      expect(await r.key(one)).toMatchObject({ usedUsd: 5, running: 0 })
      expect(await r.key(one)).not.toHaveProperty('refused')
      expect(await r.log(id)).toContain('on no API key any more')
      // The key is good and the account is out: it waits for the account, and is not tried on the key again.
      expect(await r.poll(A)).toBeUndefined()
      expect((await r.seen(id)).waitsFor).toContain('no API key may pay for this job')
      r.plan(A, 60)
      const again = (await r.poll(A))!
      expect(again.id).toBe(id)
      expect(again.runner).not.toBe('agent-sdk')
      expect(again).not.toHaveProperty('apiKey')
    }
  })
  test('a message sent while it waits is read: the Agent SDK has no inbox, so an account pays from there on, and it waits for one', async () => {
    for (const left of [60, 0]) {
      const r = await rig({ [A]: left, [B]: 0 })
      const k = await r.add({ useUp: true })
      const id = await r.started({ bot: 'helperbot' })
      const said = await r.call(OWNER, `/api/jobs/${id}/say`, { text: 'Also fix the logout page' })
      expect([said.status, said.body?.queued]).toEqual([200, true])
      if (!left) {
        expect(await r.poll(A)).toBeUndefined()
        expect((await r.seen(id)).waitsFor).toContain('no API key may pay for this job')
        r.plan(A, 60)
      }
      const j = (await r.poll(A, `${TAKES},steer`))!
      expect(j.id).toBe(id)
      expect(j).not.toHaveProperty('apiKey')
      expect(await r.job(id)).toMatchObject({ steerable: true })
      expect(await r.key(k)).toMatchObject({ usedUsd: 0, running: 0 })
    }
  })
  test('a card of the queue never goes on to a key, whatever its run may spend: that amount is for the cards that ask for a key', async () => {
    for (const left of [60, 0]) for (const grant of [{ apiKey: false }, { apiKey: true, remainingUsd: 0 }, { apiKey: true, remainingUsd: 1 }, { apiKey: true, remainingUsd: 50 }]) {
      const r = await rig({ [A]: left, [B]: 0 })
      const k = await r.add({ useUp: true })
      await r.change({ do: 'agents', computer: A, on: true })
      const s = await startQueuedJob(r.opts() as never, 'helperbot', r.card, { queue: 'q-1', ...grant })
      // With the accounts out no computer can take it, as before there were keys.
      expect([left, grant, s.ok]).toEqual([left, grant, left > 0])
      if (!s.ok) continue
      const j = (await r.poll(A))!
      expect(j.id).toBe(s.job.id)
      expect(j).not.toHaveProperty('apiKey')
      expect(await r.key(k)).toMatchObject({ usedUsd: 0, running: 0 })
    }
  })
  test('files it had sent do not keep it from starting again: they go with that run, its agent is told, and the next run sends its own', async () => {
    for (const how of [{ limitHit: 'budget' }, { keyError: 'credit' }, { keyError: 'error' }]) {
      const r = await rig()
      await r.add({ useUp: true })
      const id = await r.started({ bot: 'helperbot' })
      const send = (j: Got, text: string) => r.at.jobs.putFile(id, A, j.jobKey, 'report.md', Buffer.from(text), r.tokens[A])
      const j = (await r.poll(A))!
      await r.beat(A, id, j.jobKey, 1)
      expect(await send(j, 'half of it')).toMatchObject({ ok: true })
      expect([how, (await r.failed(A, j, how)).body?.status]).toEqual([how, 'queued'])
      expect(await r.job(id)).not.toHaveProperty('files')
      expect(await r.filesWith('half of it')).toEqual([])
      expect(r.mails.at(-1)!.body).toContain('The 1 file it had sent back is gone with that run')
      r.plan(A, 60)
      const again = (await r.poll(A))!
      expect(again.id).toBe(id)
      expect(await send(again, 'all of it')).toMatchObject({ ok: true })
      expect((await r.end(A, again, { status: 'done', result: 'Fixed.', exitCode: 0 })).status).toBe(200)
      expect((await r.job(id)).files).toMatchObject([{ name: 'report.md', bytes: 9 }])
    }
  })
  test('one the owner started on a key ends at its cap, as ever', async () => {
    const r = await rig()
    await r.add()
    const id = await r.started({ runner: 'agent-sdk', on: A })
    const j = (await r.poll(A))!
    await r.failed(A, j, { limitHit: 'budget', costUsd: 5 })
    expect((await r.job(id)).status).toBe('failed')
  })
  /** One job after the other on the first key, each ending so. */
  const each = async (r: Awaited<ReturnType<typeof rig>>, ends: object[]) => {
    const ids: string[] = []
    for (const e of ends) {
      const id = await r.started()
      const j = (await r.poll(A))!
      expect([j.id, j.apiKey?.key]).toEqual([id, secret(1)])
      await r.beat(A, id, j.jobKey, 1)
      await r.end(A, j, { status: 'failed', result: 'API Error: 403', exitCode: 1, costUsd: 0, ...e })
      ids.push(id)
    }
    return ids
  }
  const ERR = { keyError: 'error' }
  test('any error of the API: the job is queued once more, for the accounts only, and does its work there', async () => {
    for (const keyError of ['error', 'busy', 'job', 'credit', 'wrong', 'something new', 42]) {
      const r = await rig()
      await r.add(); await r.add()
      const [id] = await each(r, [{ keyError }])
      expect([keyError, (await r.job(id!)).status]).toEqual([keyError, 'queued'])
      expect(await r.poll(A)).toBeUndefined() // the second key is good, and not for this job
      r.plan(A, 60)
      const j = (await r.poll(A))!
      expect([keyError, j.id, j.runner === 'agent-sdk', j.apiKey]).toEqual([keyError, id!, false, undefined])
      expect(await r.log(id!)).not.toMatch(/undefined|sk-ant/)
      await r.end(A, j, { status: 'failed', result: 'It broke.', exitCode: 1 })
      expect((await r.job(id!)).status).toBe('failed') // once: there is no third start
    }
  })
  test('three such errors in a row: the key rests until the owner says that it is good, the next one is used, and the owner is told once', async () => {
    const r = await rig()
    const [one] = [await r.add(), await r.add()]
    await each(r, [ERR, ERR])
    expect(await r.key(one)).not.toHaveProperty('refused')
    expect(r.told).toEqual([])
    await each(r, [ERR])
    expect(await r.key(one)).toMatchObject({ refused: 'failing' })
    expect(r.told).toHaveLength(1)
    expect(r.told[0]).toContain('key 1')
    expect(r.told[0]).toContain('Usage page')
    await r.started()
    expect((await r.poll(A))!.apiKey?.key).toBe(secret(2))
    await r.change({ do: 'good', id: one })
    expect(await r.key(one)).not.toHaveProperty('refused')
  })
  test('ended at the same moment by three computers’ worth of jobs, it is still told once', async () => {
    const r = await rig()
    const one = await r.add()
    await each(r, [ERR, ERR])
    const id = await r.started()
    const j = (await r.poll(A))!
    await Promise.all([1, 2, 3].map(() => r.failed(A, j, ERR)))
    expect((await r.job(id)).status).toBe('queued')
    expect(await r.key(one)).toMatchObject({ refused: 'failing' })
    expect(r.told).toHaveLength(1)
  })
  test('a run that got a real answer begins the count again: one that is done, one at its cap, one that failed at its own work, one that broke off later', async () => {
    for (const real of [{ status: 'done' }, { limitHit: 'budget', keyAnswered: true }, { keyAnswered: true }, { ...ERR, keyAnswered: true }]) {
      const r = await rig()
      const one = await r.add()
      await each(r, [ERR, ERR, real, ERR, ERR])
      expect([real, (await r.key(one)).refused]).toEqual([real, undefined])
    }
  })
  test('the job’s own work is not counted as the key’s, nor a run nobody heard the end of', async () => {
    const r = await rig()
    const one = await r.add()
    await each(r, [{ keyError: 'job' }, {}, { keyError: 'job' }, {}, { keyError: 'job' }])
    expect(await r.key(one)).not.toHaveProperty('refused')
    await each(r, [ERR, ERR, ERR])
    expect(await r.key(one)).toMatchObject({ refused: 'failing' })
  })
  test('too many requests or an overload: the key rests for a while, is counted out by none of them, and comes back by itself', async () => {
    const r = await rig()
    const [one] = [await r.add(), await r.add()]
    for (let i = 0; i < 5; i++) {
      await each(r, [{ keyError: 'busy' }])
      expect((await r.key(one)).restsUntil).toBeGreaterThan(r.clock.t)
      const id = await r.started()
      const j = (await r.poll(A))!
      expect([j.id, j.apiKey?.key]).toEqual([id, secret(2)])
      await r.end(A, j, { status: 'done', result: 'Fixed.', exitCode: 0, costUsd: 0 })
      // A quarter of an hour goes by, on the clock of this computer.
      const f = join(r.home, 'job-credentials', 'api-keys.json')
      const list = JSON.parse(await readFile(f, 'utf8'))
      list.keys[0].restsUntil -= 16 * MIN
      await writeFile(f, JSON.stringify(list))
      expect(await r.key(one)).not.toHaveProperty('restsUntil')
    }
    expect(await r.key(one)).not.toHaveProperty('refused')
    expect(r.told).toEqual([])
  })
  test('the list cannot be written to or read when the error comes: the job goes on to the accounts all the same', async () => {
    const r = await rig()
    await r.add()
    const id = await r.started()
    const j = (await r.poll(A))!
    await writeFile(join(r.home, 'job-credentials', 'api-keys.json'), '{')
    await r.failed(A, j, ERR)
    expect((await r.job(id)).status).toBe('queued')
    r.plan(A, 60)
    expect(await r.poll(A)).toMatchObject({ id })
  })
  test('a worker cannot take a key out for a job that has none', async () => {
    const r = await rig()
    const one = await r.add()
    r.plan(A, 60)
    await r.started()
    const plain = (await r.poll(A))!
    expect(plain).not.toHaveProperty('apiKey')
    await r.failed(A, plain, { keyError: 'credit' })
    expect(await r.key(one)).not.toHaveProperty('refused')
  })
})

describe('every account and key is out', () => {
  test('the job waits, says why and until when, and starts when one is back', async () => {
    const r = await rig()
    const k = await r.add({ amountUsd: 5 })
    const first = await r.started()
    const j = (await r.poll(A))!
    await r.end(A, j, { status: 'done', result: 'Fixed.', exitCode: 0, costUsd: 5 })
    const id = await r.started()
    expect(id).not.toBe(first)
    expect(await r.poll(A)).toBeUndefined()
    expect((await r.seen(id)).waitsFor).toMatch(/out.*key 1, its amount for this month is used.*starts when the first is back/s)
    // Longer than a job waits for its computer: it is still there.
    for (let h = 0; h < 5; h++) { r.clock.t += HOUR; for (const w of [A, B]) r.plan(w, 0); await r.poll(A); await r.pass(LOOP) }
    expect((await r.job(id)).status).toBe('queued')
    await r.change({ do: 'change', id: k, amountUsd: 50 })
    expect(await r.poll(A)).toMatchObject({ id, apiKey: { key: secret(1) } })
  })
  test('an account is back first: it goes on there, on the plan', async () => {
    const r = await rig()
    await r.add({ amountUsd: 0 })
    const id = await r.started()
    expect(await r.poll(A)).toBeUndefined()
    r.plan(A, 80)
    const j = (await r.poll(A))!
    expect(j.id).toBe(id)
    expect(j).not.toHaveProperty('apiKey')
    expect(j.runner).not.toBe('agent-sdk')
  })
})

describe('every end counts', () => {
  test('a worker that goes away: all that was set aside, until its real cost comes late; a job stopped before it ran: nothing', async () => {
    const r = await rig()
    const k = await r.add()
    const id = await r.started()
    const j = (await r.poll(A))!
    await r.beat(A, id, j.jobKey, 1)
    await r.goes()
    // It is lost as one on the plan is: queued again, for the accounts.
    expect(await r.job(id)).toMatchObject({ status: 'queued', runner: 'claude-code' })
    expect(await r.key(k)).toMatchObject({ usedUsd: 5, runningUsd: 0 })
    r.up[A] = true
    expect((await r.end(A, j, { status: 'done', result: 'Fixed.', exitCode: 0, costUsd: 0.75 })).status).toBe(200)
    expect(await r.job(id)).toMatchObject({ status: 'done', runner: 'agent-sdk', costUsd: 0.75, apiKey: { name: 'key 1' } })
    expect(await r.key(k)).toMatchObject({ usedUsd: 0.75 })
  })
  test('the second start after a lost worker has no key; what the first run used is put right when its end comes too late', async () => {
    const r = await rig()
    const k = await r.add({ useUp: true, computers: [A, B] })
    const id = await r.started()
    const j = (await r.poll(A))!
    await r.beat(A, id, j.jobKey, 1)
    await r.goes()
    // The accounts are out everywhere: it waits for one, and fails for no key.
    expect([await r.poll(A), await r.poll(B)]).toEqual([undefined, undefined])
    r.plan(B, 60)
    await r.pass(2 * MIN)
    const again = (await r.poll(B))!
    expect([again.id, again.runner === 'agent-sdk', again.apiKey]).toEqual([id, false, undefined])
    r.up[A] = true
    await r.end(A, j, { status: 'failed', result: 'It broke.', exitCode: 1, costUsd: 0.5 })
    expect(await r.key(k)).toMatchObject({ usedUsd: 0.5, running: 0 })
    await r.end(B, again, { status: 'done', result: 'Fixed.', exitCode: 0 })
    expect((await r.job(id)).status).toBe('done')
  })
  test('this program started again while a job ran: the count goes on, and is not taken twice', async () => {
    const r = await rig()
    const k = await r.add()
    const id = await r.started()
    const j = (await r.poll(A))!
    await r.beat(A, id, j.jobKey, 1)
    r.at.jobs = r.make()
    r.bind()
    expect(await r.key(k)).toMatchObject({ runningUsd: 5 })
    await r.end(A, j, { status: 'done', result: 'Fixed.', exitCode: 0, costUsd: 2 })
    expect(await r.key(k)).toMatchObject({ usedUsd: 2, running: 0 })
  })
})
