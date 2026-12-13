// A CLONE'S MAIL (the `mail` job tool): a clone may mail other agents, and every mail says it comes from a clone.
//   - the sender is made by the primary from the clone's own record, never from the call;
//   - the delivered mail carries the clone line; a clone on outside input is marked and quoted;
//   - a one-shot job is refused; the cap, the repeat and the address rules hold.
// Temp homes and real mail files in them; no model, no network.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/lib/access/auth-store.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { createInvite, consumeInvite } from '../src/lib/jobs/worker-tokens.ts'
import { newWorkerKeys } from '../src/lib/jobs/worker-trust.ts'
import { cloneMail, parseToolCall, TOOL_LIMITS } from '../src/lib/jobs/job-tools.ts'
import { INSTANCE_TOOLS, instanceHeader } from '../src/lib/jobs/instance.ts'
import { createJobMail } from '../src/commands/job-mail.ts'
import { readInbox, registerMailbox } from '../src/commands/mail.ts'
import { TOOLS } from '../src/commands/job-tools-server.ts'

const dirs: string[] = []
const temp = async () => { const d = await mkdtemp(join(tmpdir(), 'clone-mail-')); dirs.push(d); return d }
afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }) })
const KEY = newWorkerKeys()
const ID = 'i-0000abcd'
const TASK = 'tidy the demo notes'

describe('the pieces', () => {
  test('the tool is parsed, bounded, and offered to clones', () => {
    expect(parseToolCall({ tool: 'mail', to: 'otherbot', subject: 'hi', body: 'hello' })).toMatchObject({ ok: true, call: { tool: 'mail', to: 'otherbot', subject: 'hi', body: 'hello' } })
    expect(parseToolCall({ tool: 'mail', to: 'otherbot', body: '' }).ok).toBe(false)
    expect(parseToolCall({ tool: 'mail', to: 'a b', body: 'x' }).ok).toBe(false)
    expect(parseToolCall({ tool: 'mail', to: 'otherbot', body: 'x'.repeat(TOOL_LIMITS.mailBytes + 1) }).ok).toBe(false)
    expect(INSTANCE_TOOLS).toContain('mcp__job__mail')
    expect(TOOLS.map(t => t.name)).toContain('mail')
    expect(instanceHeader({ id: ID, agent: 'helperbot', task: TASK, base: 'abc', address: `helperbot+${ID}` })).toContain('confirm it with helperbot first')
  })

  test('the envelope: from is the clone address, the first line names the clone, original and task', () => {
    const m = cloneMail({ agent: 'helperbot', id: ID, task: TASK }, { to: 'otherbot', subject: 'status', body: 'all fine' })
    expect(m.from).toBe(`helperbot+${ID}`)
    expect(m.body.split('\n')[0]).toBe(`From a clone of helperbot (${ID}), working on: ${TASK}. helperbot, the original, is in charge: check bigger decisions with it.`)
    expect(m.body).toContain('all fine')
    expect(m.subject).toContain(`[clone ${ID}]`)
    const long = cloneMail({ agent: 'helperbot', id: ID, task: 'y'.repeat(300) }, { to: 'o', subject: '', body: 'b' })
    expect(long.body.split('\n')[0]).toContain(`${'y'.repeat(80)}.`)
    expect(long.body.split('\n')[0]).not.toContain('y'.repeat(81))
  })

  test('outside input: marked, and the clone\'s words are quoted as data', () => {
    const m = cloneMail({ agent: 'helperbot', id: ID, task: TASK, outside: 'mail' }, { to: 'otherbot', subject: 's', body: 'line one\nline two' })
    expect(m.body).toContain('worked on input from outside (mail)')
    expect(m.body).toContain('> line one\n> line two')
    expect(m.subject).toContain('outside input: mail')
  })
})

describe('the send path', () => {
  async function mailFixture() {
    const home = await temp()
    const botsDir = join(home, 'bots')
    await mkdir(botsDir, { recursive: true })
    for (const b of ['helperbot', 'otherbot']) { await writeFile(join(botsDir, `${b}.env`), 'BOT_CMD=true\n'); await registerMailbox(home, b) }
    return { home, botsDir, mail: createJobMail({ home, botsDir }) }
  }
  const send = (f: Awaited<ReturnType<typeof mailFixture>>, to: string, body: string) =>
    f.mail.sendAs!({ from: `helperbot+${ID}`, conversationId: ID, to, subject: 's', body })

  test('delivers to another agent and to the original, from the clone address, with hops that grow', async () => {
    const f = await mailFixture()
    expect(await send(f, 'otherbot', 'one')).toMatchObject({ ok: true, to: 'otherbot' })
    expect(await send(f, 'helperbot', 'two')).toMatchObject({ ok: true, to: 'helperbot' })
    const got = await readInbox(f.home, 'otherbot')
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({ from: `helperbot+${ID}`, hops: 1, conversation_id: ID })
    expect((await readInbox(f.home, 'helperbot'))[0]).toMatchObject({ hops: 2 })
  })

  test('the cap holds, a repeat is refused, a job or clone address is not an agent', async () => {
    const f = await mailFixture()
    expect(await send(f, 'otherbot', 'same')).toMatchObject({ ok: true })
    expect(await send(f, 'otherbot', ' same  ')).toMatchObject({ ok: false, status: 409 })
    expect(await send(f, 'otherbot+i-11112222', 'x1')).toMatchObject({ ok: false, status: 403 })
    expect(await send(f, 'otherbot+j-abcdef12', 'x2')).toMatchObject({ ok: false, status: 403 })
    for (let n = 1; n < TOOL_LIMITS.mail; n++) expect(await send(f, 'otherbot', `note ${n}`)).toMatchObject({ ok: true })
    expect(await send(f, 'otherbot', 'one too many')).toMatchObject({ ok: false, status: 429 })
  })
})

describe('on a worker (the job service)', () => {
  async function fixture(opts: { outside?: string; instance?: boolean } = {}) {
    const home = await temp()
    const botsDir = join(home, 'bots')
    await mkdir(botsDir, { recursive: true })
    for (const b of ['helperbot', 'otherbot']) { await writeFile(join(botsDir, `${b}.env`), 'BOT_CMD=true\n'); await registerMailbox(home, b) }
    const jobs = createJobService({ home, authDirPath: authDir(home), now: () => 1_800_000_000_000, botDir: async () => null, localEnabled: async () => false, mail: createJobMail({ home, botsDir }), log: () => {} })
    const inv = await createInvite(authDir(home), 'worker-box')
    if (!inv.ok) throw new Error(inv.error)
    const c = await consumeInvite(authDir(home), inv.token, { nodeId: 'n-worker-box', publicKey: KEY.publicKey })
    if (!c.ok) throw new Error(c.error)
    const made = await jobs.create({
      worker: 'worker-box', prompt: `# header\n\nYour task: ${TASK}\n`, askedBy: 'helperbot',
      ...(opts.instance === false ? {} : { instance: ID }), ...(opts.outside ? { outside: opts.outside } : {}),
    })
    if (!made.ok) throw new Error(made.error)
    const got = (await jobs.claimNext('worker-box', 0, 1, { package: true, tools: true, instance: true }))!
    return { home, jobs, id: got.job.id, key: got.jobKey, tool: (call: unknown) => jobs.tool(got.job.id, 'worker-box', got.jobKey, call) }
  }

  test('a clone\'s mail is stamped by the primary: a `from` in the call changes nothing', async () => {
    const f = await fixture()
    const r = await f.tool({ tool: 'mail', to: 'otherbot', subject: 'hello', body: 'ping', from: 'otherbot', agent: 'otherbot' })
    expect(r).toMatchObject({ ok: true, sent: 'otherbot' })
    const m = (await readInbox(f.home, 'otherbot'))[0]!
    expect(m.from).toBe(`helperbot+${ID}`)
    expect(String(m.body)).toContain(`From a clone of helperbot (${ID}), working on: ${TASK}.`)
    expect(String(m.body)).toContain('ping')
    expect(String(m.body)).not.toContain('outside')
  })

  test('a clone on outside input is marked as such', async () => {
    const f = await fixture({ outside: 'mail' })
    expect(await f.tool({ tool: 'mail', to: 'otherbot', subject: 'hello', body: 'ping' })).toMatchObject({ ok: true })
    const m = (await readInbox(f.home, 'otherbot'))[0]!
    expect(String(m.body)).toContain('worked on input from outside (mail)')
    expect(String(m.body)).toContain('> ping')
  })

  test('a one-shot job is refused, with the reason, and nothing is sent', async () => {
    const f = await fixture({ instance: false })
    expect(await f.tool({ tool: 'mail', to: 'otherbot', body: 'hi' })).toMatchObject({ ok: false, status: 403, error: expect.stringContaining('clones only') })
    expect(await readInbox(f.home, 'otherbot')).toHaveLength(0)
  })

  test('a secret in the body is not sent', async () => {
    const f = await fixture()
    expect(await f.tool({ tool: 'mail', to: 'otherbot', body: 'key: sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' })).toMatchObject({ ok: false, status: 422 })
  })
})
