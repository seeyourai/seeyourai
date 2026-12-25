// REMOTE INSTANCES (docs/WORKERS.md): a live copy of an agent that runs on an enrolled worker computer.
// What the tests prove, with fakes and no real model, daemon or second computer:
//   - only a worker that says it runs instances is given one; an older worker is refused up front and at claim;
//   - instances are counted apart from the one job at a time, and capped per worker;
//   - the inbox is the job's own: its worker and its key, messages in order, and the end of the job ends the poll;
//   - ending (cancel) is seen on the worker's next poll; a lost worker ends it with a visible reason; no timeout;
//   - the primary side (`instance start --on`) opens the job, pulls its events into the thread, forwards typed text, ends it.
// Temp homes, an injected clock. `bun test` from the repo root only.

import type { JobLink, WorkerJobPayload } from '../src/workers/worker-types.ts'
import { runJob } from '../src/workers/worker-run-job.ts'
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { needs } from './helpers/capabilities.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { createInvite, consumeInvite } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys, spkiPin } from '../src/workers/worker-trust.ts'
import { jobArgs } from '../src/workers/job-command.ts'
import { saveInboxFiles } from '../src/workers/inbox-files.ts'
import { createInstanceService } from '../src/instances/instances.ts'
import { readThread } from '../src/chat/store.ts'
import { instanceRoutes } from '../src/instances/instance-routes.ts'
import type { JobMail } from '../src/workers/job-mail.ts'

const dirs: string[] = []
afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }) })
const temp = async () => { const d = await mkdtemp(join(tmpdir(), 'remote-inst-')); dirs.push(d); return d }
const KEY = newWorkerKeys()

async function enrol(home: string, name: string) {
  const dir = authDir(home)
  const inv = await createInvite(dir, name)
  if (!inv.ok) throw new Error(inv.error)
  const r = await consumeInvite(dir, inv.token, { nodeId: `n-${name}`, publicKey: KEY.publicKey })
  if (!r.ok) throw new Error(r.error)
}

async function jobsFixture() {
  const home = await temp()
  let clock = 1_800_000_000_000
  const jobs = createJobService({ home, authDirPath: authDir(home), now: () => clock, botDir: async () => null, localEnabled: async () => false, log: () => {} })
  await enrol(home, 'worker-box')
  await enrol(home, 'old-box')
  const mk = (worker = 'worker-box') => jobs.create({ worker, prompt: 'be a copy', askedBy: 'helperbot', instance: 'i-00000001', outside: undefined })
  return { home, jobs, mk, advance: (ms: number) => { clock += ms } }
}
const NEW = { package: true, tools: true, instance: true }

describe('the job service', () => {
  test('a worker that says it runs instances gets one; one that does not is refused up front and at claim', async () => {
    const f = await jobsFixture()
    // An older worker polls without the feature: starting one on it is refused with what to do.
    expect(await f.jobs.claimNext('old-box', 0, 1, { package: true, tools: true })).toBeNull()
    const refused = await f.mk('old-box')
    expect(refused).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('too old to run instances') })
    // A worker not polled yet is let through, and the claim itself refuses an old one.
    const made = await f.mk('worker-box')
    expect(made.ok).toBe(true)
    const fresh = await f.jobs.claimNext('worker-box', 0, 1, NEW)
    expect(fresh?.job).toMatchObject({ instance: 'i-00000001', lifetime: 'open', status: 'claimed' })
  })

  test('a claim without the feature fails the job with a reason and never hands it over', async () => {
    const f = await jobsFixture()
    const made = await f.mk('worker-box')
    if (!made.ok) throw new Error(made.error)
    expect(await f.jobs.claimNext('worker-box', 0, 1, { package: true, tools: true })).toBeNull()
    expect(await f.jobs.get(made.job.id)).toMatchObject({ status: 'failed', result: expect.stringContaining('too old to run one') })
  })

  test('instances are counted apart from the one job at a time, and capped per worker', async () => {
    const f = await jobsFixture()
    for (let n = 0; n < 4; n++) { const r = await f.jobs.create({ worker: 'worker-box', prompt: 'x', askedBy: 'helperbot', instance: `i-0000000${n}` }); expect(r.ok).toBe(true) }
    const got = []
    for (let n = 0; n < 4; n++) { const c = await f.jobs.claimNext('worker-box', 0, 1, NEW); if (c) got.push(c) }
    expect(got).toHaveLength(3)
    // A normal job still starts while three instances run.
    const plain = await f.jobs.create({ worker: 'worker-box', prompt: 'plain', askedBy: 'helperbot' })
    expect(plain.ok).toBe(true)
    expect((await f.jobs.claimNext('worker-box', 0, 1, NEW))?.job.instance).toBeUndefined()
  })

  test('the inbox refuses text that holds a secret, unless a person typed it signed in', async () => {
    const f = await jobsFixture()
    const made = await f.mk()
    if (!made.ok) throw new Error(made.error)
    const c = (await f.jobs.claimNext('worker-box', 0, 1, NEW))!
    const secret = 'token: ' + 'x7'.repeat(8)
    await expect(f.jobs.message(c.job.id, secret)).rejects.toThrow('so it was not sent')
    // A refusal does not stop the jobs behind it.
    expect(await f.jobs.message(c.job.id, 'first')).toBe(true)
    expect(await f.jobs.message(c.job.id, secret, undefined, { cleared: true })).toBe(true)
    expect(await f.jobs.inbox(c.job.id, 'worker-box', c.jobKey, 0)).toMatchObject({ ok: true, job: { messages: [{ n: 1, text: 'first' }, { n: 2, text: secret }] } })
  })

  test('the inbox: in order, only for its worker and key, and the end of the job ends the poll', async () => {
    const f = await jobsFixture()
    const made = await f.mk()
    if (!made.ok) throw new Error(made.error)
    const c = (await f.jobs.claimNext('worker-box', 0, 1, NEW))!
    const id = c.job.id
    expect(await f.jobs.message(id, 'first')).toBe(true)
    expect(await f.jobs.message(id, '   ')).toBe(false)
    expect(await f.jobs.message(id, 'second')).toBe(true)
    expect(await f.jobs.inbox(id, 'worker-box', c.jobKey, 0)).toMatchObject({ ok: true, job: { ended: false, messages: [{ n: 1, text: 'first' }, { n: 2, text: 'second' }] } })
    expect(await f.jobs.inbox(id, 'worker-box', c.jobKey, 1)).toMatchObject({ job: { messages: [{ n: 2, text: 'second' }] } })
    // Nothing waiting: the poll comes back empty after its wait, not an error.
    expect(await f.jobs.inbox(id, 'worker-box', c.jobKey, 2, 0)).toMatchObject({ ok: true, job: { messages: [], ended: false } })
    // Another worker, a wrong key, a job that is not an instance: refused.
    expect(await f.jobs.inbox(id, 'old-box', c.jobKey, 0)).toMatchObject({ ok: false, status: 404 })
    expect(await f.jobs.inbox(id, 'worker-box', 'not-the-key', 0)).toMatchObject({ ok: false, status: 403 })
    expect(await f.jobs.inbox(id, 'worker-box', null, 0)).toMatchObject({ ok: false, status: 403 })
    const plain = await f.jobs.create({ worker: 'old-box', prompt: 'p', askedBy: 'helperbot' })
    if (!plain.ok) throw new Error(plain.error)
    expect(await f.jobs.inbox(plain.job.id, 'old-box', null, 0)).toMatchObject({ ok: false, status: 404 })
    // The owner ends it: the next poll says so, with no messages, and nothing more can be sent.
    await f.jobs.cancel(id, 'ended by the owner')
    expect(await f.jobs.inbox(id, 'worker-box', c.jobKey, 2)).toMatchObject({ ok: true, job: { ended: true, messages: [] } })
    expect(await f.jobs.message(id, 'late')).toBe(false)
  })

  test('an instance has no timeout, and a worker that goes quiet ends it with a visible reason', async () => {
    const f = await jobsFixture()
    const made = await f.mk()
    if (!made.ok) throw new Error(made.error)
    const c = (await f.jobs.claimNext('worker-box', 0, 1, NEW))!
    // A day with beats: still running.
    for (let n = 0; n < 24; n++) {
      f.advance(60 * 60 * 1000 - 30_000)
      expect((await f.jobs.inbox(c.job.id, 'worker-box', c.jobKey, 0)).ok).toBe(true)
      f.advance(30_000)
      await f.jobs.sweepAll()
    }
    expect(['claimed', 'running']).toContain((await f.jobs.get(c.job.id))!.status)
    // Silence for two minutes: the primary says why.
    f.advance(120_000)
    await f.jobs.sweepAll()
    const lost = await f.jobs.get(c.job.id)
    expect(lost).toMatchObject({ status: 'failed' })
    expect(String(lost?.result ?? lost?.reason)).toMatch(/disconnect|lost|stopped/i)
  })

  test('the claude command for an instance keeps stdin open and speaks stream-json', () => {
    const a = jobArgs('claude', '/s.json', undefined, undefined, undefined, true)
    expect(a).toContain('--input-format')
    expect(a[a.indexOf('--input-format') + 1]).toBe('stream-json')
    expect(jobArgs('claude', '/s.json')).not.toContain('--input-format')
  })
})

// ------------------------------------------------------------------ the primary side

async function primary() {
  const home = await temp()
  let clock = Date.parse('2026-12-11T12:00:00Z')
  const jobs = createJobService({ home, authDirPath: authDir(home), now: () => clock, botDir: async () => null, localEnabled: async () => false, log: () => {} })
  await enrol(home, 'worker-box')
  await jobs.claimNext('worker-box', 0, 1, NEW)
  const agentDir = join(home, 'agents', 'helperbot')
  await mkdir(join(agentDir, 'backlog'), { recursive: true })
  await writeFile(join(agentDir, 'AGENTS.md'), '# helperbot\n')
  const sent: { subject: string; body: string }[] = []
  const mail: JobMail = { send: async m => { sent.push(m) }, replies: async () => [] }
  const tmux: InstanceTmux = { has: async () => false, start: async () => { throw new Error('no pane for a remote instance') }, kill: async () => false, type: async () => { throw new Error('no pane for a remote instance') } }
  const svc = createInstanceService({
    home, tmux, mail, now: () => clock, claudeBin: 'claude', selfRun: ['seeyourai'], waitS: 0, log: () => {},
    newId: () => 'i-00000001',
    botInfo: async (a: string) => (a === 'helperbot' ? { dir: agentDir, botCmd: 'claude --model opus' } : null),
    brainHead: async () => 'abc123', jobs,
  } as never)
  return { home, jobs, svc, sent, advance: (ms: number) => { clock += ms } }
}

describe('instance start --on', () => {
  test('opens a persistent job for the worker, with no pane here, and records where it runs', async () => {
    const p = await primary()
    const r = await p.svc.start({ agent: 'helperbot', task: 'sort notes', on: 'worker-box' } as never)
    if (!r.ok) throw new Error(r.error)
    expect(r.instance.remote).toMatchObject({ worker: 'worker-box' })
    const job = await p.jobs.get(r.instance.remote!.job)
    expect(job).toMatchObject({ instance: 'i-00000001', lifetime: 'open', worker: 'worker-box' })
    expect(job?.package).toBeDefined()
    // The owner is told, in its thread once it runs and in the clone's own instructions, what the sandbox hides.
    const c = (await p.jobs.claimNext('worker-box', 0, 1, NEW))!
    await p.jobs.report(c.job.id, 'worker-box', c.jobKey, 1, [])
    await p.svc.tick()
    expect((await readThread(p.home, 'helperbot', r.instance.thread)).map(m => m.text).join('\n')).toContain('cannot read the seeyourai home folders')
    expect(job?.prompt).toContain('You cannot read the seeyourai home folder')
    const board = await (await import('../src/board/store.ts')).loadBoard(join(p.home, 'agents', 'helperbot'), 'helperbot')
    expect(board.tasks[0]?.comments.some(c => c.body.includes('/bot/helperbot/clone/i-00000001'))).toBe(true)
  })

  test('refuses an unknown worker and a worker that is too old', async () => {
    const p = await primary()
    expect(await p.svc.start({ agent: 'helperbot', task: 't', on: 'nobody-box' } as never)).toMatchObject({ ok: false })
    await enrol(p.home, 'old-box')
    await p.jobs.claimNext('old-box', 0, 1, { package: true })
    expect(await p.svc.start({ agent: 'helperbot', task: 't', on: 'old-box' } as never)).toMatchObject({ ok: false, error: expect.stringContaining('too old') })
  })

  test('a file sent to a clone on a worker rides in its inbox message with the caption, and is saved in the job folder with its path told', async () => {
    const p = await primary()
    const r = await p.svc.start({ agent: 'helperbot', task: 'sort notes', on: 'worker-box' } as never)
    if (!r.ok) throw new Error(r.error)
    const jobId = r.instance.remote!.job
    const c = (await p.jobs.claimNext('worker-box', 0, 1, NEW))!
    const bytes = new Uint8Array([1, 2, 3, 4])
    expect(await p.svc.say(r.instance.id, 'demo-phone', 'look at this', [{ name: '../tomato notes.png', type: 'image/png', bytes }])).toBe(true)
    const inbox = await p.jobs.inbox(jobId, 'worker-box', c.jobKey, 0)
    if (!inbox.ok) throw new Error(inbox.error)
    const m = inbox.job.messages[0]!
    expect(m.text).toContain('look at this')
    expect(m.files).toEqual([{ name: '../tomato notes.png', type: 'image/png', data: Buffer.from(bytes).toString('base64') }])
    const folder = await temp()
    const lines = await saveInboxFiles(folder, m.n, m.files!)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/^\[attached image: .*attachments\/1-1-tomato notes\.png \| tomato notes\.png \| 4 bytes\]$/)
    expect(lines[0]!.startsWith(`[attached image: ${folder}`)).toBe(true)
    expect(new Uint8Array(await Bun.file(join(folder, 'attachments', '1-1-tomato notes.png')).arrayBuffer())).toEqual(bytes)
    // A file with no words still goes; nothing at all does not.
    expect(await p.jobs.message(jobId, '[message from demo-phone] x', [])).toBe(true)
    expect(await p.jobs.message(jobId, '  ', [])).toBe(false)
    expect(await p.jobs.message(jobId, '  ', [{ name: 'a.txt', type: 'text/plain', data: 'aGk=' }])).toBe(true)
  })

  test('a link planted in the job folder never sends a file outside it', async () => {
    const { symlink, readdir } = await import('node:fs/promises')
    const file = [{ name: 'a.txt', type: 'text/plain', data: 'aGk=' }]
    const outside = await temp()
    const linkedDir = await temp()
    await symlink(outside, join(linkedDir, 'attachments'))
    expect(await saveInboxFiles(linkedDir, 1, file)).toEqual([])
    const linkedFile = await temp()
    expect(await saveInboxFiles(linkedFile, 1, file)).toHaveLength(1)
    await symlink(join(outside, 'x'), join(linkedFile, 'attachments', '2-1-a.txt'))
    expect(await saveInboxFiles(linkedFile, 2, file)).toEqual([])
    expect(await readdir(outside)).toEqual([])
  })

  test('typed text goes to its inbox; its events reach the thread; ending it cancels the job', async () => {
    const p = await primary()
    const r = await p.svc.start({ agent: 'helperbot', task: 'sort notes', on: 'worker-box' } as never)
    if (!r.ok) throw new Error(r.error)
    const inst = r.instance
    const jobId = inst.remote!.job
    const c = (await p.jobs.claimNext('worker-box', 0, 1, NEW))!
    expect(c.job.id).toBe(jobId)
    expect(await p.svc.say(inst.id, 'kim', 'hello there')).toBe(true)
    const inbox = await p.jobs.inbox(jobId, 'worker-box', c.jobKey, 0)
    expect(inbox.ok && inbox.job.messages[0]!.text).toContain('hello there')
    // The copy speaks: its words show in the instance's own thread after a tick.
    await p.jobs.report(jobId, 'worker-box', c.jobKey, 1, [
      { type: 'text', text: 'Claude Code 2.1.346' },
      { type: 'tool', text: 'Bash' },
      { type: 'text', text: 'I sorted three notes.' },
    ])
    await p.svc.tick()
    const thread = JSON.stringify(await readThread(p.home, 'helperbot', inst.thread))
    expect(thread).toContain('I sorted three notes.')
    expect(thread).not.toContain('Claude Code 2.1.346')
    expect(thread).not.toContain('· Bash')
    // End on the primary: the worker's next poll says stop.
    const ended = await p.svc.end(inst.id, { by: 'the owner' })
    expect(ended.ok).toBe(true)
    expect(await p.jobs.inbox(jobId, 'worker-box', c.jobKey, 1)).toMatchObject({ ok: true, job: { ended: true } })
    expect((await p.svc.get(inst.id))?.state).toBe('ended')
    p.advance(25 * 3600 * 1000)
    await p.svc.tick()
    expect(await p.svc.list({ agent: 'helperbot', recent: true })).toMatchObject([{ id: inst.id, endReason: 'ended', remote: { worker: 'worker-box' } }])
  })

  test('when its job fails (the worker went away) the instance ends with that reason', async () => {
    const p = await primary()
    const r = await p.svc.start({ agent: 'helperbot', task: 'sort notes', on: 'worker-box' } as never)
    if (!r.ok) throw new Error(r.error)
    const c = (await p.jobs.claimNext('worker-box', 0, 1, NEW))!
    await p.jobs.finish(c.job.id, 'worker-box', c.jobKey, { status: 'failed', result: '', reason: 'the worker stopped, so the instance ended', exitCode: null })
    await p.svc.tick()
    const got = await p.svc.get(r.instance.id)
    expect(got?.state).toBe('ended')
    expect(got?.endReason).toContain('the worker stopped')
  })
})

// ------------------------------------------------------------------ the worker's loop

import { chmod } from 'node:fs/promises'
import type { RunDeps } from '../src/workers/worker-types'

/** A stand-in for Claude Code in stream-json mode: says each turn it is sent, and ends when its stdin closes. */
async function fakeClaude(dir: string): Promise<string> {
  const p = join(dir, 'fake-claude')
  await writeFile(p, `#!/bin/bash
echo '{"type":"system","subtype":"init","model":"claude-example-1","mcp_servers":[],"plugins":[],"tools":["Bash"],"skills":[],"slash_commands":[],"agents":[],"sandbox_enabled":true,"permissionMode":"dontAsk","apiKeySource":"none","claude_code_version":"2.1.337"}'
printf 'ARGS:%s\\n' "$*" >> ${JSON.stringify(join(dir, 'args.txt'))}
prev=''; for a in "$@"; do [ "$prev" = "--settings" ] && cp "$a" ${JSON.stringify(join(dir, 'settings.json'))}; prev="$a"; done
while IFS= read -r line; do
  echo "$line" >> ${JSON.stringify(join(dir, 'turns.txt'))}
  echo '{"type":"assistant","message":{"content":[{"type":"text","text":"heard you"}]}}'
done
`)
  await chmod(p, 0o755)
  return p
}

async function workerRig(inbox: NonNullable<JobLink['inbox']>, dep: Partial<RunDeps> = {}, down = false, extra: Partial<WorkerJobPayload> = {}) {
  const home = await temp()
  const scratch = await temp()
  const bin = await fakeClaude(scratch)
  const events: { type: string; text?: string }[] = []
  const finished: Record<string, unknown>[] = []
  const link: JobLink = {
    report: async b => { if (down) { await new Promise(r => setTimeout(r, 20)); throw new Error('connection refused') } events.push(...(b.events as never[])); return { cancel: false } },
    finish: async b => { finished.push(b as never) },
    inbox,
  }
  const d = { home, tailnet: {} as never, claudeBin: bin, userHome: scratch, botDirs: [], toolServer: null, env: { PATH: process.env.PATH, HOME: scratch }, beat: () => () => {}, waitS: 0, ...dep } as unknown as RunDeps
  const job: WorkerJobPayload = { id: 'j-inst00001', prompt: 'be a copy', timeoutSec: 60, jobKey: 'k', agent: 'helperbot', instance: 'i-00000001', lifetime: 'persistent', ...extra } as never
  return { run: () => runJob(job, link, d, () => {}), events, finished, scratch }
}
const wait = async (cond: () => boolean) => { const end = Date.now() + 10_000; while (!cond() && Date.now() < end) await new Promise(r => setTimeout(r, 20)) }

describe('the worker runs an instance', () => {
  test('keeps stdin open, sends the prompt then each inbox message as a turn, and stops within a poll of the primary saying ended', async () => {
    let n = 0
    const rig = await workerRig(async () => {
      n++
      if (n === 1) return { messages: [{ n: 1, text: 'hello from the owner' }], ended: false }
      await wait(() => rig.events.filter(e => e.text === 'heard you').length >= 2)
      return { messages: [], ended: true }
    })
    await rig.run()
    const turns = (await Bun.file(join(rig.scratch, 'turns.txt')).text()).trim().split('\n').map(l => JSON.parse(l).message.content[0].text)
    expect(turns).toEqual(['be a copy', 'hello from the owner'])
    expect(await Bun.file(join(rig.scratch, 'args.txt')).text()).toContain('--input-format stream-json')
    expect(rig.events.filter(e => e.text === 'heard you').length).toBeGreaterThanOrEqual(2)
    // Its words go as `text` events (messages in the owner's thread), not `progress` (compact note rows).
    expect(rig.events.filter(e => e.text === 'heard you').every(e => e.type === 'text')).toBe(true)
    expect(rig.events.some(e => e.text === 'Claude Code 2.1.337')).toBe(false)
    expect(rig.finished[0]).toMatchObject({ status: expect.stringMatching(/done|failed|cancelled/) })
  }, 20_000)

  needs('listen').test.each([true, false])('a clone on a computer with trust=%s: network and web search only when trusted', async trusted => {
    const rig = await workerRig(async () => { await wait(() => rig.events.some(e => e.text === 'heard you')); return { messages: [], ended: true } }, {}, false, trusted ? { trustedComputer: true } : {})
    await rig.run()
    const args = await Bun.file(join(rig.scratch, 'args.txt')).text()
    const settings = await Bun.file(join(rig.scratch, 'settings.json')).text()
    expect(args.includes('WebSearch')).toBe(trusted)
    expect(settings.includes('WebSearch')).toBe(trusted)
    expect(settings.includes('httpProxyPort')).toBe(trusted)
    expect(args).not.toContain('WebFetch')
    // WebFetch is denied by name, and a clone with network has the rest of the home closed like any network job.
    const parsed = JSON.parse(settings) as { permissions: { deny: string[] } }
    expect(parsed.permissions.deny).toContain('WebFetch')
    // Its package was built without --web, so the task itself says that what the web returns is data.
    expect((await Bun.file(join(rig.scratch, 'turns.txt')).text()).includes('untrusted data')).toBe(trusted)
  }, 20_000)

  test('an ordinary steerable job takes a said message as its next turn, then ends when its turn is done', async () => {
    const scratch = await temp()
    const bin = join(scratch, 'fake-claude')
    await writeFile(bin, `#!/bin/bash
echo '{"type":"system","subtype":"init","model":"claude-example-1","mcp_servers":[],"plugins":[],"tools":["Bash"],"skills":[],"slash_commands":[],"agents":[],"sandbox_enabled":true,"permissionMode":"dontAsk","apiKeySource":"none","claude_code_version":"2.1.337"}'
printf 'ARGS:%s\\n' "$*" >> ${JSON.stringify(join(scratch, 'args.txt'))}
n=0
while IFS= read -r line; do
  echo "$line" >> ${JSON.stringify(join(scratch, 'turns.txt'))}
  n=$((n+1))
  [ $n -ge 2 ] && echo '{"type":"result","subtype":"success","is_error":false,"result":"all done"}'
done
`)
    await chmod(bin, 0o755)
    const finished: Record<string, unknown>[] = []
    let n = 0
    const link: JobLink = {
      report: async () => ({ cancel: false }),
      finish: async b => { finished.push(b as never) },
      inbox: async () => { n++; return n === 1 ? { messages: [{ n: 1, text: '[message from helperbot] also check the docs' }], ended: false } : (await new Promise(r => setTimeout(r, 200)), { messages: [], ended: false }) },
    }
    const home = await temp()
    const d = { home, tailnet: {} as never, claudeBin: bin, userHome: scratch, botDirs: [], toolServer: null, env: { PATH: process.env.PATH, HOME: scratch }, beat: () => () => {}, waitS: 0 } as unknown as RunDeps
    const job = { id: 'j-steer0001', prompt: 'do the work', timeoutSec: 60, jobKey: 'k', steerable: true } as WorkerJobPayload
    await runJob(job, link, d, () => {})
    const turns = (await Bun.file(join(scratch, 'turns.txt')).text()).trim().split('\n').map(l => JSON.parse(l).message.content[0].text)
    expect(turns).toEqual(['do the work', '[message from helperbot] also check the docs'])
    expect(await Bun.file(join(scratch, 'args.txt')).text()).toContain('--input-format stream-json')
    expect(finished[0]).toMatchObject({ status: 'done', result: 'all done' })
  }, 20_000)

  test('a connection that stays down ends it with a visible reason; a worker that stops ends it saying so', async () => {
    const lost = await workerRig(async () => { throw new Error('connection refused') }, { instanceLostMs: 300, beat: (fn: () => void) => { const t = setInterval(fn, 50); return () => clearInterval(t) }, pause: async () => { await new Promise(r => setTimeout(r, 50)) } } as never, true)
    await lost.run()
    expect(JSON.stringify(lost.finished[0])).toContain('lost its connection')
    const ac = new AbortController()
    const stopped = await workerRig(async () => { await new Promise(r => setTimeout(r, 30)); return { messages: [], ended: false } }, { signal: ac.signal } as never)
    const done = stopped.run()
    setTimeout(() => ac.abort(), 300)
    await done
    expect(JSON.stringify(stopped.finished[0])).toContain('the worker stopped')
  }, 20_000)

  test('an older primary link with no inbox fails the instance at once', async () => {
    const rig = await workerRig(undefined as never)
    await rig.run()
    expect(JSON.stringify(rig.finished[0])).toContain('needs an inbox')
  })
})

// ------------------------------------------------------------------ lifecycle (review fixes)

import { generateSelfSignedCert } from '../src/lib/core/x509-self-signed.ts'
import { createWorkerService } from '../src/workers/worker-service.ts'
import { QUEUED_INSTANCE_MS } from '../src/workers/job-store.ts'
import type { InstanceTmux } from '../src/instances/instance-types.ts'
import { primaryPath } from '../src/workers/worker-primary.ts'

describe('no zombie job', () => {
  test('a failure after the job was made leaves no open job: the record is gone and the next tick cancels it', async () => {
    const p = await primary()
    const real = p.jobs
    const svc = createInstanceService({
      home: p.home, tmux: { has: async () => false, start: async () => true, kill: async () => false, type: async () => false }, mail: { send: async () => {}, replies: async () => [] },
      now: () => Date.now(), claudeBin: 'claude', selfRun: ['seeyourai'], waitS: 0, log: () => {}, newId: () => 'i-0000000a',
      botInfo: async (a: string) => (a === 'helperbot' ? { dir: join(p.home, 'agents', 'helperbot'), botCmd: 'claude' } : null),
      brainHead: async () => 'abc',
      // The job is really made, then the call fails (a dropped connection after the work was done).
      jobs: { ...real, create: async (c: Parameters<typeof real.create>[0]) => { await real.create(c); throw new Error('the connection dropped') }, list: real.list, get: real.get, cancel: real.cancel, events: real.events, message: real.message, pruneEvents: real.pruneEvents },
    } as never)
    const r = await svc.start({ agent: 'helperbot', task: 't', on: 'worker-box' } as never)
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('connection dropped') })
    expect(await svc.get('i-0000000a')).toBeNull()
    expect((await real.list()).filter(j => j.instance === 'i-0000000a' && j.status === 'queued')).toHaveLength(1)
    await svc.tick()
    expect((await real.list()).filter(j => j.instance === 'i-0000000a').map(j => j.status)).toEqual(['cancelled'])
  })

  test('an instance that ended leaves no running job behind', async () => {
    const p = await primary()
    const r = await p.svc.start({ agent: 'helperbot', task: 't', on: 'worker-box' } as never)
    if (!r.ok) throw new Error(r.error)
    await p.svc.end(r.instance.id, { by: 'the owner' })
    await p.svc.tick()
    expect((await p.jobs.get(r.instance.remote!.job))?.status).toBe('cancelled')
  })

  test('a queued instance expires with a reason and a queued one does not count toward the running cap', async () => {
    const f = await jobsFixture()
    const made = await f.mk()
    if (!made.ok) throw new Error(made.error)
    f.advance(QUEUED_INSTANCE_MS + 1000)
    await f.jobs.sweepAll()
    expect(await f.jobs.get(made.job.id)).toMatchObject({ status: 'failed', reason: expect.stringContaining('no worker took the instance') })
    // Three queued and one running: the running count is one.
    for (let n = 0; n < 4; n++) await f.jobs.create({ worker: 'worker-box', prompt: 'x', askedBy: 'helperbot', instance: `i-0000001${n}` })
    expect((await f.jobs.claimNext('worker-box', 0, 1, NEW))?.job.instance).toBeDefined()
    expect((await f.jobs.claimNext('worker-box', 0, 1, NEW))?.job.instance).toBeDefined()
  })
})

describe('the worker service counts instances apart', () => {
  test('a job and an instance at once: the job is the current job, the instance only a count, and the stall watchdog is unaffected', async () => {
    const home = await temp()
    await mkdir(join(home, 'worker'), { recursive: true })
    const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
    await writeFile(primaryPath(home), JSON.stringify({ url: 'https://127.0.0.1:4303', pin: spkiPin(cert), cert, token: 'syaw_example', privateKey: KEY.privateKey, primaryNodeId: 'np', name: 'worker-box', joinedAt: 0 }))
    let release: () => void = () => {}
    const gate = new Promise<void>(r => { release = r })
    let deps: RunDeps | null = null
    const svc = createWorkerService({
      home, waitS: 0, log: () => {}, watch: () => () => {},
      runLoop: (async (d: RunDeps) => { deps = d; await gate; return { stopped: 'done' } }) as never,
    } as never)
    await svc.start()
    await new Promise(r => setTimeout(r, 20))
    deps!.onJobLoop?.('instance-start')
    deps!.onState?.({ job: 'j-inst', state: 'started', instance: true })
    expect(await svc.status()).toMatchObject({ currentJob: null, instances: 1 })
    deps!.onJobLoop?.('job-start')
    deps!.onState?.({ job: 'j-plain', state: 'started' })
    expect(await svc.status()).toMatchObject({ currentJob: 'j-plain', instances: 1 })
    // The instance finishing does not clear the job.
    deps!.onState?.({ job: 'j-inst', state: 'finished', instance: true })
    deps!.onJobLoop?.('instance-end')
    expect(await svc.status()).toMatchObject({ currentJob: 'j-plain', instances: 0 })
    release()
    await svc.stop()
  })
})

describe('the inbox and the event log stay small', () => {
  test('messages the worker has read are trimmed, only unread ones count toward the cap, and numbers keep going up', async () => {
    const f = await jobsFixture()
    const made = await f.mk()
    if (!made.ok) throw new Error(made.error)
    const c = (await f.jobs.claimNext('worker-box', 0, 1, NEW))!
    for (let n = 0; n < 500; n++) expect(await f.jobs.message(c.job.id, `m${n}`)).toBe(true)
    expect(await f.jobs.message(c.job.id, 'one too many')).toBe(false)
    // The worker reads them all: the file is trimmed and there is room again, with the next number after the last.
    expect(await f.jobs.inbox(c.job.id, 'worker-box', c.jobKey, 500)).toMatchObject({ ok: true, job: { messages: [] } })
    expect(await f.jobs.message(c.job.id, 'fresh')).toBe(true)
    expect(await f.jobs.inbox(c.job.id, 'worker-box', c.jobKey, 500)).toMatchObject({ job: { messages: [{ n: 501, text: 'fresh' }] } })
    const file = await Bun.file(join(f.home, 'jobs', `${c.job.id}.inbox.jsonl`)).text()
    expect(file.trim().split('\n')).toHaveLength(2) // the base line and the one unread message
  })

  test('events the primary has read are pruned, so a chatty copy never goes silent', async () => {
    const f = await jobsFixture()
    const made = await f.mk()
    if (!made.ok) throw new Error(made.error)
    const c = (await f.jobs.claimNext('worker-box', 0, 1, NEW))!
    const big = 'x'.repeat(6_000)
    let seq = 1
    let read = 0
    for (let round = 0; round < 200; round++) {
      const r = await f.jobs.report(c.job.id, 'worker-box', c.jobKey, seq++, [{ type: 'text', text: big }, { type: 'text', text: `round ${round}` }])
      expect(r.ok).toBe(true)
      const got = (await f.jobs.events(c.job.id, read, 0))!
      expect(got.events.at(-1)).toMatchObject({ text: `round ${round}` })
      read = got.next
      await f.jobs.pruneEvents(c.job.id, read)
    }
    expect((await f.jobs.get(c.job.id))?.truncated).toBeUndefined()
    expect((await f.jobs.get(c.job.id))?.eventBytes).toBe(0)
  })
})

describe('events reach the instance in full, with the job card rules', () => {
  test('on end every event is pulled first; card notes are one line, secret-looking ones are replaced, and joined one write a minute', async () => {
    const p = await primary()
    const r = await p.svc.start({ agent: 'helperbot', task: 'sort notes', on: 'worker-box' } as never)
    if (!r.ok) throw new Error(r.error)
    const inst = r.instance
    const c = (await p.jobs.claimNext('worker-box', 0, 1, NEW))!
    const evs = Array.from({ length: 130 }, (_, n) => ({ type: 'text', text: `said ${n}` }))
    await p.jobs.report(c.job.id, 'worker-box', c.jobKey, 1, [...evs, { type: 'note', text: 'step one\n  done' }, { type: 'note', text: 'my key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' }])
    await p.svc.end(inst.id, { by: 'the owner' })
    const thread = JSON.stringify(await readThread(p.home, 'helperbot', inst.thread))
    expect(thread).toContain('said 129')
    expect(thread).toContain('said 0')
    const board = JSON.stringify(await (await import('../src/board/store.ts')).loadBoard(join(p.home, 'agents', 'helperbot'), 'helperbot'))
    expect(board).toContain('step one done')
    expect(board).not.toContain('sk-ant-api03')
    // Stored masked, so the card says the line with the key taken out.
    expect(board).toContain('my key is sk-ant-[redacted]')
  })

  test('a clone on a worker has a read-only activity view and a Wake that says what is true', async () => {
    const p = await primary()
    const r = await p.svc.start({ agent: 'helperbot', task: 'sort notes', on: 'worker-box' } as never)
    if (!r.ok) throw new Error(r.error)
    const id = r.instance.id
    const empty = await p.svc.pane(id)
    expect(empty).toMatchObject({ ok: true, kind: 'activity', state: 'unknown' })
    const c = (await p.jobs.claimNext('worker-box', 0, 1, NEW))!
    await p.jobs.report(c.job.id, 'worker-box', c.jobKey, 1, [
      { type: 'tool', text: 'Bash ls' },
      { type: 'text', text: 'I sorted three notes.' },
      { type: 'progress', text: 'my key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' },
    ])
    await p.svc.tick()
    const view = await p.svc.pane(id)
    if (!view.ok) throw new Error(view.error)
    expect(view).toMatchObject({ kind: 'activity', state: 'working' })
    expect(view.text).toContain('tool: Bash ls')
    expect(view.text).toContain('says: I sorted three notes.')
    expect(view.text).not.toContain('sk-ant-api03')
    // Wake needs no pane: it answers true, never errors, and says whether a turn runs.
    expect(await p.svc.wake(id)).toMatchObject({ ok: true, delivered: true, detail: expect.stringContaining('running it now') })
    p.advance(5 * 60_000)
    expect(await p.svc.wake(id)).toMatchObject({ ok: true, delivered: true, detail: expect.stringContaining('idle') })
    expect((await p.svc.pane(id) as { state?: string }).state).toBe('idle')
  })

  test('the activity view is the owner\'s alone; Wake is the owner\'s or its own agent\'s', async () => {
    const p = await primary()
    const r = await p.svc.start({ agent: 'helperbot', task: 'sort notes', on: 'worker-box' } as never)
    if (!r.ok) throw new Error(r.error)
    const id = r.instance.id
    const call = (path: string, method: string, ctx: object) => instanceRoutes(new Request(`http://x/api/instances/${id}/${path}`, { method, headers: { 'content-type': 'application/json' }, body: method === 'POST' ? '{}' : undefined }), new URL(`http://x/api/instances/${id}/${path}`), ctx as never, { instances: p.svc, log: () => {} })
    const owner = { access: 'full', via: 'session', signIn: true }
    const stranger = { access: 'full', via: 'perimeter' }
    const seen = await call('terminal', 'GET', owner)
    expect(seen?.status).toBe(200)
    expect(await seen!.json()).toMatchObject({ id, kind: 'activity', state: 'unknown' })
    expect((await call('terminal', 'GET', stranger))?.status).toBe(403)
    expect((await call('terminal', 'GET', { access: 'full', via: 'loopback', signIn: true }))?.status).toBe(403)
    expect((await call('terminal', 'POST', owner))?.status).toBe(405)
    const woke = await call('wake', 'POST', owner)
    expect(woke?.status).toBe(200)
    expect(await woke!.json()).toMatchObject({ ok: true, delivered: true })
    expect((await call('wake', 'POST', stranger))?.status).toBe(403)
  })

  test('progress events of a remote clone show in its thread too, secrets filtered', async () => {
    const p = await primary()
    const r = await p.svc.start({ agent: 'helperbot', task: 'sort notes', on: 'worker-box' } as never)
    if (!r.ok) throw new Error(r.error)
    const c = (await p.jobs.claimNext('worker-box', 0, 1, NEW))!
    await p.jobs.report(c.job.id, 'worker-box', c.jobKey, 1, [{ type: 'progress', text: 'the answer is forty-two' }, { type: 'progress', text: 'my key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' }])
    await p.svc.end(r.instance.id, { by: 'the owner' })
    const thread = JSON.stringify(await readThread(p.home, 'helperbot', r.instance.thread))
    expect(thread).toContain('the answer is forty-two')
    expect(thread).not.toContain('sk-ant-api03')
    expect(thread).toContain('my key is sk-ant-[redacted]')
  })

  test('a worker clone\'s own note is a message like a local clone\'s; its progress and the service\'s own notes stay compact rows', async () => {
    const p = await primary()
    const r = await p.svc.start({ agent: 'helperbot', task: 'add caching', on: 'worker-box' } as never)
    if (!r.ok) throw new Error(r.error)
    const c = (await p.jobs.claimNext('worker-box', 0, 1, NEW))!
    await p.jobs.report(c.job.id, 'worker-box', c.jobKey, 1, [
      { type: 'note', text: 'Caching is done; tests pass.' },
      { type: 'progress', text: 'cloning the repo' },
      { type: 'note', text: "Proposed skill 'fix-login' as change c-1. It waits for the agent to accept or decline; nothing is saved until it accepts." },
    ])
    await p.svc.end(r.instance.id, { by: 'the owner' })
    const thread = await readThread(p.home, 'helperbot', r.instance.thread)
    const side = (t: string) => thread.find(m => m.text.startsWith(t))?.side
    expect(thread.find(m => m.text === 'Caching is done; tests pass.')).toMatchObject({ direction: 'out' })
    expect(side('Caching is done')).toBeUndefined()
    expect(side('cloning the repo')).toBe('note')
    expect(side("Proposed skill 'fix-login'")).toBe('note')
  })

  test('a worker clone out of plan is marked and told plainly, without offering a restart it cannot have, and clears when it speaks', async () => {
    const p = await primary()
    const r = await p.svc.start({ agent: 'helperbot', task: 'sort notes', on: 'worker-box' } as never)
    if (!r.ok) throw new Error(r.error)
    const c = (await p.jobs.claimNext('worker-box', 0, 1, NEW))!
    const limit = async () => { p.advance(5_000); return (await p.svc.activity((await p.svc.get(r.instance.id))!)).planLimit }
    await p.jobs.report(c.job.id, 'worker-box', c.jobKey, 1, [{ type: 'progress', text: 'You have hit a limit' }, { type: 'limit' }])
    await p.svc.tick()
    expect(await limit()).toEqual({})
    const said = (await readThread(p.home, 'helperbot', r.instance.thread)).filter(m => m.text.includes('blocked by a plan limit'))
    expect(said).toHaveLength(1)
    expect(said[0]!.text).toContain('cannot be restarted from here')
    expect(said[0]!.text).not.toContain('Restart it')
    // A limit and then its own words in one batch: it is answering again.
    await p.jobs.report(c.job.id, 'worker-box', c.jobKey, 2, [{ type: 'limit' }, { type: 'progress', text: 'Back to work' }])
    await p.svc.tick()
    expect(await limit()).toBeUndefined()
  })

  test('a remote clone\'s message keeps its line breaks, lists and table, and a long one is not cut at the old cap', async () => {
    const p = await primary()
    const r = await p.svc.start({ agent: 'helperbot', task: 'sort notes', on: 'worker-box' } as never)
    if (!r.ok) throw new Error(r.error)
    const c = (await p.jobs.claimNext('worker-box', 0, 1, NEW))!
    const md = '## Merged since noon\n\n- first item\n- second item\n\n| PR | State |\n|---|---|\n| #1 | merged |\n'
    const long = `${'word '.repeat(1000)}the end`
    await p.jobs.report(c.job.id, 'worker-box', c.jobKey, 1, [{ type: 'progress', text: md }, { type: 'note', text: `Update\n- a\n- b` }, { type: 'progress', text: long }])
    await p.svc.end(r.instance.id, { by: 'the owner' })
    const texts = (await readThread(p.home, 'helperbot', r.instance.thread)).map(m => m.text)
    expect(texts).toContain(md.trim())
    expect(texts).toContain('Update\n- a\n- b')
    expect(texts).toContain(long.trim())
    const board = JSON.stringify(await (await import('../src/board/store.ts')).loadBoard(join(p.home, 'agents', 'helperbot'), 'helperbot'))
    expect(board).toContain('## Merged since noon - first item')
  })

  test('a failed start moves its card back and leaves no record', async () => {
    const p = await primary()
    const r = await p.svc.start({ agent: 'helperbot', task: 't', on: 'nobody-box' } as never)
    expect(r.ok).toBe(false)
    expect(await p.svc.list({ all: true } as never).catch(() => [])).toEqual([])
  })
})

// ------------------------------------------------------------------ git work: --repo, and a folder that is kept

describe('instance start --repo', () => {
  test('hands the repo and ref to its job, checked like job run --repo', async () => {
    const p = await primary()
    const r = await p.svc.start({ agent: 'helperbot', task: 'fix it', on: 'worker-box', repo: 'https://example.com/demo/repo.git', ref: 'main' } as never)
    if (!r.ok) throw new Error(r.error)
    expect(r.instance).toMatchObject({ repo: 'https://example.com/demo/repo.git', ref: 'main' })
    expect(await p.jobs.get(r.instance.remote!.job)).toMatchObject({ repo: 'https://example.com/demo/repo.git', ref: 'main', instance: 'i-00000001' })
    const c = (await p.jobs.claimNext('worker-box', 0, 1, NEW))!
    expect(c.job).toMatchObject({ repo: 'https://example.com/demo/repo.git', ref: 'main' })
  })
  test('refuses a local path, file://, a bad ref, a ref alone, and a repo with no worker', async () => {
    const p = await primary()
    for (const repo of ['file:///tmp/x', '/tmp/x', '../x']) expect(await p.svc.start({ agent: 'helperbot', task: 't', on: 'worker-box', repo } as never)).toMatchObject({ ok: false })
    expect(await p.svc.start({ agent: 'helperbot', task: 't', on: 'worker-box', repo: 'https://example.com/demo/repo.git', ref: '--bad' } as never)).toMatchObject({ ok: false })
    expect(await p.svc.start({ agent: 'helperbot', task: 't', on: 'worker-box', ref: 'main' } as never)).toMatchObject({ ok: false, error: expect.stringContaining('--ref requires --repo') })
    expect(await p.svc.start({ agent: 'helperbot', task: 't', repo: 'https://example.com/demo/repo.git' } as never)).toMatchObject({ ok: false, error: expect.stringContaining('worker') })
    expect(await p.jobs.list()).toHaveLength(0)
  })
})

describe('what became of an instance\'s git work', () => {
  const ended = async (finish: Record<string, unknown>, endFirst: boolean) => {
    const p = await primary()
    const r = await p.svc.start({ agent: 'helperbot', task: 'sort notes', on: 'worker-box' } as never)
    if (!r.ok) throw new Error(r.error)
    const c = (await p.jobs.claimNext('worker-box', 0, 1, NEW))!
    if (endFirst) {
      // The owner ends it: the job is only asked to stop, and the worker reports afterwards.
      expect((await p.svc.end(r.instance.id, { by: 'the owner' })).ok).toBe(true)
      await p.svc.tick()
      expect((await p.svc.get(r.instance.id))?.work).toBeUndefined()
    }
    await p.jobs.finish(c.job.id, 'worker-box', c.jobKey, { status: 'done', result: 'ok', exitCode: 0, ...finish } as never)
    await p.svc.tick()
    return { p, id: r.instance.id }
  }
  const KEPT = 'The instance\'s folder held git work that exists nowhere else (demo-repo has 2 commits that no remote branch has). The folder was kept on demo-host at /demo/jobs/.kept/j-1 for 3 days.'
  test.each([false, true])('a kept folder is said in the thread, on the card and on the record (owner ended first: %s)', async endFirst => {
    const { p, id } = await ended({ commitsLost: KEPT }, endFirst)
    const inst = await p.svc.get(id)
    expect(inst?.work).toContain('kept on demo-host at /demo/jobs/.kept/j-1')
    expect(JSON.stringify(await readThread(p.home, 'helperbot', inst!.thread))).toContain('kept on demo-host at /demo/jobs/.kept/j-1')
    const board = await (await import('../src/board/store.ts')).loadBoard(join(p.home, 'agents', 'helperbot'), 'helperbot')
    expect(board.tasks[0]?.comments.some(c => c.body.includes('/demo/jobs/.kept/j-1'))).toBe(true)
    // said once
    await p.svc.tick(); await p.svc.tick()
    expect(board.tasks[0]?.comments.filter(c => c.body.includes('/demo/jobs/.kept/j-1'))).toHaveLength(1)
  })
  test('nothing is said when it had no git work', async () => {
    const { p, id } = await ended({}, false)
    expect((await p.svc.get(id))?.work).toBeUndefined()
  })
})

describe('the worker keeps an instance\'s folder that holds git work', () => {
  /** A stand-in for Claude Code that makes a repository in its folder, commits once, then answers each turn. */
  async function repoClaude(dir: string, commitIt: boolean): Promise<string> {
    const p = join(dir, 'fake-claude')
    await writeFile(p, `#!/bin/bash
echo '{"type":"system","subtype":"init","model":"claude-example-1","mcp_servers":[],"plugins":[],"tools":["Bash"],"skills":[],"slash_commands":[],"agents":[],"sandbox_enabled":true,"permissionMode":"dontAsk","apiKeySource":"none","claude_code_version":"2.1.337"}'
mkdir -p demo-repo && cd demo-repo && git init -q && echo hi > a.txt
${commitIt ? "git add a.txt && git -c user.name=Demo -c user.email=demo@example.com -c commit.gpgsign=false commit -q -m work" : ':'}
cd ..
while IFS= read -r line; do echo '{"type":"assistant","message":{"content":[{"type":"text","text":"heard you"}]}}'; done
`)
    await chmod(p, 0o755)
    return p
  }
  const gitHere = async (args: string[], o: { cwd?: string; isolate?: boolean }) => {
    const { execCapture } = await import('../src/lib/core/proc.ts')
    const { safeGitArgs } = await import('../src/workers/job-bundle.ts')
    return execCapture(['git', ...safeGitArgs({ fileOk: false }), ...args], { ...(o.cwd ? { cwd: o.cwd } : {}), env: { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...(o.isolate && o.cwd ? { GIT_DIR: join(o.cwd, '.git') } : {}) } })
  }
  async function run(commitIt: boolean) {
    const home = await temp()
    const scratch = await temp()
    const events: { type: string; text?: string }[] = []
    const finished: Record<string, unknown>[] = []
    let n = 0
    const link: JobLink = {
      report: async b => { events.push(...(b.events as never[])); return { cancel: false } },
      finish: async b => { finished.push(b as never) },
      inbox: async () => { n++; if (n > 1) await wait(() => events.some(e => e.text === 'heard you')); return { messages: n === 1 ? [{ n: 1, text: 'go' }] : [], ended: n > 1 } },
    }
    const d = { home, tailnet: {} as never, claudeBin: await repoClaude(scratch, commitIt), userHome: scratch, botDirs: [], toolServer: null, env: { PATH: process.env.PATH, HOME: scratch }, beat: () => () => {}, waitS: 0, scanGit: gitHere } as unknown as RunDeps
    const job = { id: 'j-inst00002', prompt: 'be a copy', timeoutSec: 60, jobKey: 'k', agent: 'helperbot', instance: 'i-00000001' } as never
    await runJob(job, link, d, () => {})
    return { home, finished }
  }
  test('a repository with a commit in it: the folder is kept, and the end says where', async () => {
    const r = await run(true)
    const kept = join(r.home, 'jobs', '.kept', 'j-inst00002')
    expect((await Bun.file(join(kept, 'demo-repo', 'a.txt')).text())).toContain('hi')
    expect(String(r.finished[0]!.commitsLost)).toContain('The folder was kept on')
    expect(String(r.finished[0]!.commitsLost)).toContain(kept.replace(/^\/private/, ''))
    await expect(Bun.file(join(r.home, 'jobs', 'j-inst00002')).exists()).resolves.toBe(false)
  }, 20_000)
  test('a repository with no commit and no changes: nothing is kept and the folder goes', async () => {
    const r = await run(false)
    expect(r.finished[0]!.commitsLost).toBeUndefined()
    await expect(Bun.file(join(r.home, 'jobs', '.kept', 'j-inst00002', 'demo-repo', 'a.txt')).exists()).resolves.toBe(false)
  }, 20_000)
})

describe('a folder a stopped worker left behind', () => {
  test('is kept when it holds a commit, and removed when it holds none', async () => {
    const { execCapture } = await import('../src/lib/core/proc.ts')
    const { safeGitArgs } = await import('../src/workers/job-bundle.ts')
    const { sweepLeftovers } = await import('../src/workers/worker-run-job.ts')
    const home = await temp()
    const mk = async (id: string, commit: boolean) => {
      const repo = join(home, 'jobs', id, 'demo-repo')
      await mkdir(repo, { recursive: true })
      const g = (...a: string[]) => execCapture(['git', '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: repo })
      await g('init', '-q'); await writeFile(join(repo, 'a.txt'), 'hi')
      if (commit) { await g('add', 'a.txt'); await g('commit', '-q', '-m', 'work') }
    }
    await mk('j-old000001', true)
    await mk('j-old000002', false)
    const scanGit = (args: string[], o: { cwd?: string; isolate?: boolean }) => execCapture(['git', ...safeGitArgs({ fileOk: false }), ...args], { ...(o.cwd ? { cwd: o.cwd } : {}), env: { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...(o.isolate && o.cwd ? { GIT_DIR: join(o.cwd, '.git') } : {}) } })
    const lines: string[] = []
    await sweepLeftovers({ home, botDirs: [], scanGit, env: { CLAUDE_CONFIG_DIR: join(home, 'claude') } } as never, l => lines.push(l))
    const { readdir } = await import('node:fs/promises')
    expect((await readdir(join(home, 'jobs'))).sort()).toEqual(['.kept'])
    expect(await readdir(join(home, 'jobs', '.kept'))).toEqual(['j-old000001'])
    expect(lines.some(l => l.includes('kept a folder left by an earlier run'))).toBe(true)
  })
})
