// TAKING OVER A JOB (src/workers/take-over*.ts, job-session.ts): its owner drives the job's own session, then hands it back.
// What the tests prove, with invented names and values:
//   - the job stops where it is and makes no move by itself; each message is one turn; a turn can be stopped; then it goes on, told once;
//   - 10 quiet minutes or 60 minutes in all hand it back; the time limit stands still meanwhile, for no longer than that;
//   - only the owner's signed-in session may, for every message; other messages to the job wait;
//   - the session is kept only while the job runs, in no checkout, and is gone after its end or a crash;
//   - a lost or older other side, a broken turn or a cancel never leaves a job that hangs.

import { afterAll, describe, expect, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { chmod, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { needs } from './helpers/capabilities.ts'
import { authDir } from '../src/access/auth-store.ts'
import { digest } from '../src/lib/core/secrets.ts'
import { escapeCwd, isJobSessionDir } from '../src/lib/core/transcript.ts'
import { gatherUsage } from '../src/plan/usage.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { createJobSession, sweepJobSessions } from '../src/workers/job-session.ts'
import { eventLine } from '../src/workers/job-words.ts'
import { terminalText } from '../src/workers/job-terminal-view.ts'
import { askTakeOver, heardTakeOver, pausedMs, sayToTaken, type TakenJob } from '../src/workers/take-over-record.ts'
import { cleanOrder, cleanReport, takeOverLine, takeOverOffer, TAKE_OVER } from '../src/workers/take-over-view.ts'
import { createTakeOver, HANDED_BACK_LINE, TAKEN_LINE } from '../src/workers/take-over.ts'
import { runJob } from '../src/workers/worker-run-job.ts'
import type { JobLink, RunDeps } from '../src/workers/worker-types.ts'

const temps: string[] = []
const temp = async (tag: string) => { const d = await mkdtemp(join(tmpdir(), `syai-take-${tag}-`)); temps.push(d); return d }
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })
const until = async (what: string, f: () => unknown, ms = 15_000) => { const end = Date.now() + ms; while (!(await f())) { if (Date.now() > end) throw new Error(`waited too long: ${what}`); await Bun.sleep(20) } }
const MIN = 60_000

describe('the worker\'s side', () => {
  const machine = (can = true) => {
    const s = { t: 1_000_000, notes: [] as string[], said: [] as string[], stops: 0 }
    const over = createTakeOver({ can, now: () => s.t, note: x => s.notes.push(x), said: x => s.said.push(x), stop: () => { s.stops++ }, poke: () => {} })
    return { s, over }
  }
  /** Is it still waiting, a moment later? */
  const waits = async (p: Promise<unknown>) => (await Promise.race([p.then(() => false), Bun.sleep(5).then(() => true)]))

  test('a job nobody took over ends when its program does, and says nothing about it', async () => {
    const { over } = machine()
    over.hear(undefined)
    expect(over.report()).toBeUndefined()
    expect(await over.next()).toBeNull()
    over.hear({ at: 5, messages: [] }) // too late
    expect([over.active(), over.report()]).toEqual([false, undefined])
  })
  test('it stops, waits, works on one message at a time, and goes on told once that its owner was there', async () => {
    const { s, over } = machine()
    over.hear({ at: 5, messages: [] })
    over.hear({ at: 5, messages: [] }) // said again with every heartbeat
    expect([s.stops, over.active(), over.report()]).toEqual([1, true, { at: 5, state: 'waiting', read: 0 }])
    const first = over.next()
    expect(await waits(first)).toBe(true)
    over.hear({ at: 5, messages: [{ n: 1, text: 'look' }, { n: 2, text: 'fix' }] })
    over.hear({ at: 5, messages: [{ n: 1, text: 'look' }, { n: 2, text: 'fix' }] })
    expect(await first).toEqual({ text: `${TAKEN_LINE}\n\n[message from the owner] look`, by: 'owner' })
    expect(over.report()).toEqual({ at: 5, state: 'turn', read: 2, turn: 1 })
    expect(await over.next()).toEqual({ text: '[message from the owner] fix', by: 'owner' })
    over.hear({ at: 5, messages: [], back: true })
    expect(s.stops).toBe(1) // the turn is finished first
    expect(await over.next()).toEqual({ text: HANDED_BACK_LINE, by: 'job' })
    expect([over.active(), over.report()]).toEqual([false, { at: 5, state: 'back', read: 2, why: 'owner' }])
    over.hear({ at: 5, messages: [], back: true }) // an answer that crossed
    expect(over.active()).toBe(false)
    expect(await over.next()).toBeNull()
    expect(s.said).toEqual(['look', 'fix'])
  })
  test('a turn is stopped once, by its number; an old stop does not touch the next one', async () => {
    const { s, over } = machine()
    over.hear({ at: 5, messages: [{ n: 1, text: 'a' }, { n: 2, text: 'b' }] })
    await over.next()
    over.hear({ at: 5, messages: [], stopTurn: 1 })
    over.hear({ at: 5, messages: [], stopTurn: 1 })
    expect([s.stops, over.stopping()]).toEqual([2, true])
    await over.next()
    over.hear({ at: 5, messages: [], stopTurn: 1 })
    expect([s.stops, over.stopping()]).toEqual([2, false])
  })
  test('10 minutes without a message hand it back, by its own clock, but never in the middle of a turn', async () => {
    const { s, over } = machine()
    over.hear({ at: 5, messages: [{ n: 1, text: 'long work' }] })
    await over.next()
    s.t += 30 * MIN; over.tick()
    const after = over.next()
    s.t += TAKE_OVER.quietMs - 1; over.tick()
    expect(await waits(after)).toBe(true)
    s.t += 1; over.tick()
    expect((await after)!.by).toBe('job')
    expect(over.report()).toMatchObject({ state: 'back', why: 'quiet' })
    expect(over.pausedMs()).toBe(40 * MIN)
  })
  test('60 minutes in all, over two times: the turn is stopped, what still waited is read on the way back, the pause is no longer', async () => {
    const { s, over } = machine()
    over.hear({ at: 5, messages: [{ n: 1, text: 'a' }], back: true })
    await over.next()
    s.t += 50 * MIN
    expect((await over.next())!.by).toBe('job')
    s.t += 5 * MIN
    expect(over.pausedMs()).toBe(50 * MIN) // it runs again by itself
    over.hear({ at: 6, messages: [{ n: 1, text: 'b' }, { n: 2, text: 'c' }] })
    await over.next()
    s.t += 9 * MIN; over.tick()
    expect(over.stopping()).toBe(false)
    s.t += 2 * MIN; over.tick()
    expect(over.stopping()).toBe(true)
    expect(await over.next()).toEqual({ text: `${HANDED_BACK_LINE}\n\n[message from the owner] c`, by: 'job' })
    expect([over.report()!.why, over.pausedMs()]).toEqual(['limit', TAKE_OVER.totalMs])
  })
  test('a session that could not be kept: it says so once and works on; a kill ends the wait', async () => {
    const no = machine(false)
    no.over.hear({ at: 5, messages: [] }); no.over.hear({ at: 5, messages: [] })
    expect([no.s.stops, no.s.notes.length, no.over.active(), no.over.report()]).toEqual([0, 1, false, { at: 5, state: 'back', read: 0, why: 'cannot' }])
    const { over } = machine()
    over.hear({ at: 5, messages: [] })
    const n = over.next()
    over.end()
    expect(await n).toBeNull()
  })
  test('what comes over the wire is checked', () => {
    expect([cleanOrder(null), cleanOrder({ at: 'x' }), cleanReport({ at: 1, state: 'root', read: 0 }), cleanReport({ at: 1, state: 'turn', read: -1 })]).toEqual([undefined, undefined, undefined, undefined])
    expect(cleanOrder({ at: 1, messages: [{ n: 1, text: 'a' }, { n: 'x', text: 'b' }, null], back: 'yes', stopTurn: 1.5 })).toEqual({ at: 1, messages: [{ n: 1, text: 'a' }] })
    expect(cleanReport({ at: 1, state: 'back', read: 2, why: 'whatever', turn: 1 })).toEqual({ at: 1, state: 'back', read: 2, turn: 1 })
  })
})

describe('the record', () => {
  const run: TakenJob = { status: 'running', takeable: true }
  const taken = (j: TakenJob, at = 1000) => { const r = askTakeOver(j, 'the owner', at); if (!r.ok) throw new Error(r.error); return r.job }
  test('who can be taken over, and the most one job allows', () => {
    for (const j of [{ ...run, status: 'queued' }, { ...run, status: 'done' }, { status: 'running' }, { ...run, turnDone: true as const }, { ...run, cancelRequested: true }, { ...run, pausedMs: TAKE_OVER.totalMs }, taken(run)]) expect(askTakeOver(j, 'the owner', 5)).toMatchObject({ ok: false, status: 409 })
  })
  test('messages are bounded; what the worker holds is dropped; a report about an earlier take over changes nothing', () => {
    let j = taken(run)
    for (let i = 0; i < TAKE_OVER.waiting; i++) { const r = sayToTaken(j, `m${i}`); if (r.ok) j = r.job }
    expect(sayToTaken(j, 'more')).toMatchObject({ ok: false })
    expect(sayToTaken(taken(run), ' ')).toMatchObject({ status: 400 })
    expect(sayToTaken(taken(run), 'x'.repeat(TAKE_OVER.chars + 1))).toMatchObject({ status: 413 })
    expect(heardTakeOver(j, { at: 1, state: 'back', read: 0 }, 9).job).toBe(j)
    const h = heardTakeOver(j, { at: 1000, state: 'turn', read: 18, turn: 1 }, 9)
    expect(h.job.takeOver!.messages.map(m => m.n)).toEqual([19, 20])
    const b = heardTakeOver(h.job, { at: 1000, state: 'back', read: 19, why: 'quiet' }, 1000 + 7 * MIN)
    expect([b.job.takeOver, b.job.pausedMs, b.unread, b.back]).toEqual([undefined, 7 * MIN, ['m19'], 'quiet'])
  })
  test('the time stands still while it is taken over, 60 minutes at most', () => {
    const j = taken({ ...run, pausedMs: 50 * MIN }, 0)
    expect([pausedMs(run, 5), pausedMs(j, 4 * MIN), pausedMs(j, 900 * MIN)]).toEqual([0, 54 * MIN, 60 * MIN])
    expect(heardTakeOver(j, { at: 0, state: 'back', read: 0, why: 'cannot' }, 5 * MIN).job.pausedMs).toBe(50 * MIN)
  })
  test('one line for every state, and what the page offers', () => {
    const lines = [{ state: 'asked' }, { state: 'waiting' }, { state: 'waiting', unread: 1 }, { state: 'waiting', back: true }, { state: 'turn', turn: 1 }, { state: 'turn', turn: 1, back: true }, { state: 'turn', turn: 2, stopTurn: 2 }].map(o => takeOverLine({ at: 1, unread: 0, ...o } as never))
    expect(new Set(lines).size).toBe(7)
    const j = { status: 'running', worker: 'demo-linux', takeable: true as const }
    expect(takeOverOffer(j)).toEqual({ can: true })
    expect(takeOverOffer({ status: 'running', worker: 'demo-linux' })).toEqual({ can: false, why: 'To take over a job there, update demo-linux first.' })
    for (const o of [{ status: 'done' }, { harness: 'codex' }, { runner: 'agent-sdk' }, { clone: {} }, { cancelRequested: true }]) expect(takeOverOffer({ ...j, ...o })).toBeNull()
  })
})

const owner = { access: 'full', via: 'session', signIn: true } as const
async function service(now?: () => number) {
  const home = await temp('svc')
  const dir = authDir(home)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'workers.json'), JSON.stringify({ workers: [{ name: 'demo-linux', tokenHash: await digest('demo-linux'), nodeId: 'n-1', publicKey: generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'), createdAt: 1 }], invites: [] }))
  const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null, ...(now ? { now } : {}) })
  const call = async (path: string, body?: object, ctx: object = owner, method = 'POST') => {
    const req = new Request(`http://x${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) })
    const r = (await jobRoutes(req, new URL(req.url), ctx as never, { seeyouraiHome: home, botsDir: join(home, 'bots'), jobs, identify: async () => null, fromJob: async () => false, fromInstance: async () => false } as never))!
    return { status: r.status, body: (await r.json()) as Record<string, any> }
  }
  const start = async (features: object = { terminal: true, takeOver: true, steer: true, tools: true }) => {
    const c = await jobs.create({ worker: 'demo-linux', prompt: 'go', startedByOwner: true, timeoutSec: 1800 })
    if (!c.ok) throw new Error(c.error)
    const got = (await jobs.claimNext('demo-linux', 0, 9, features))!
    let seq = 1
    const beat = (takeOver?: object) => jobs.report(got.job.id, 'demo-linux', got.jobKey, seq++, [], takeOver)
    await beat()
    return { id: got.job.id, key: got.jobKey, job: got.job, beat, url: `/api/jobs/${got.job.id}` }
  }
  return { home, jobs, call, start }
}

describe('the computer that started the job', () => {
  test('only the owner\'s signed-in session, for each of the four, every message too', async () => {
    const t = await service()
    const j = await t.start()
    const callers: [string, object][] = [
      ['a program or agent here', { access: 'full', via: 'loopback' }], ['a full device', { access: 'full', via: 'session', signIn: true, scope: 'full' }],
      ['sign-in off', { access: 'full', via: 'perimeter', signIn: false }], ['a member', { access: 'full', via: 'session', signIn: true, scope: 'member' }],
      ['a person', { access: 'full', via: 'session', signIn: true, person: 'someone' }], ['another computer', { access: 'full', via: 'host' }], ['a worker', { access: 'worker', via: 'worker' }],
      ['a limited device', { access: 'read', via: 'session', signIn: true }],
    ]
    const refused = async () => { for (const [who, ctx] of callers) for (const v of ['take-over', 'take-over-say', 'take-over-stop', 'hand-back']) expect([who, v, (await t.call(`${j.url}/${v}`, { text: 'hi' }, ctx)).status]).toEqual([who, v, 403]) }
    await refused()
    expect((await t.jobs.get(j.id))!.takeOver).toBeUndefined()
    expect((await t.call(`${j.url}/take-over`, {})).status).toBe(200)
    await refused()
    expect((await t.jobs.get(j.id))!.takeOver).toMatchObject({ messages: [], state: 'asked' })
    expect((await t.call(`${j.url}/take-over`, undefined, owner, 'GET')).status).toBe(405)
  })
  test('the worker hears it on its heartbeat; a reader of the record never sees the messages', async () => {
    const t = await service()
    const j = await t.start()
    expect((await t.call(`${j.url}/take-over-say`, { text: 'hi' })).status).toBe(409)
    await t.call(`${j.url}/take-over`, {})
    const said = await t.call(`${j.url}/take-over-say`, { text: 'private words' })
    expect(said.body.job.takeOver).toMatchObject({ state: 'asked', unread: 1 })
    expect(JSON.stringify(said.body)).not.toContain('private words')
    expect(JSON.stringify((await t.call(j.url, undefined, owner, 'GET')).body)).not.toContain('private words')
    expect((await t.call(`${j.url}/take-over-stop`, {})).status).toBe(409) // no turn yet
    const b = await j.beat() as { job: { takeOver: { at: number } } }
    expect(b.job.takeOver).toMatchObject({ messages: [{ n: 1, text: 'private words' }] })
    const at = b.job.takeOver.at
    expect(await j.beat({ at, state: 'turn', read: 1, turn: 1 })).toMatchObject({ job: { takeOver: { messages: [] } } })
    await t.call(`${j.url}/take-over-stop`, {})
    await t.call(`${j.url}/hand-back`, {})
    expect(await j.beat({ at, state: 'turn', read: 1, turn: 1 })).toMatchObject({ job: { takeOver: { stopTurn: 1, back: true } } })
    expect((await t.call(`${j.url}/take-over-say`, { text: 'late' })).status).toBe(409)
    expect((await j.beat({ at, state: 'back', read: 1, why: 'owner' }) as { job: object }).job).toEqual({ cancel: false })
    expect((await t.call(`${j.url}/take-over-say`, { text: 'later' })).status).toBe(409)
  })
  test('what an agent writes waits until it is handed back, and done is refused meanwhile', async () => {
    const t = await service()
    const j = await t.start()
    await t.call(`${j.url}/take-over`, {})
    const at = (await t.jobs.get(j.id))!.takeOver!.at
    expect((await t.call(`${j.url}/say`, { text: 'from an agent' })).body).toMatchObject({ queued: true, note: expect.stringContaining('taken over') })
    const done = () => t.jobs.tool(j.id, 'demo-linux', j.key, { tool: 'done', summary: 'All of it is finished.' })
    expect(await done()).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('taken over') })
    const inbox = () => t.jobs.inbox(j.id, 'demo-linux', j.key, 0, 0)
    expect(await inbox()).toMatchObject({ job: { messages: [], ended: false } })
    await t.call(`${j.url}/take-over-say`, { text: 'crossed on the way' })
    await j.beat({ at, state: 'back', read: 0, why: 'quiet' })
    const got = await inbox() as { job: { messages: { text: string }[] } }
    expect(got.job.messages.map(m => m.text)).toEqual([expect.stringContaining('from an agent'), expect.stringContaining('crossed on the way')])
    expect(await done()).toMatchObject({ ok: true })
  })
  test('the time limit: it stands still while taken over, and a worker that is gone still fails the job', async () => {
    let clock = 1_800_000_000_000
    const t = await service(() => clock)
    const j = await t.start()
    await t.call(`${j.url}/take-over`, {})
    const at = (await t.jobs.get(j.id))!.takeOver!.at
    for (let i = 0; i < 50; i++) { clock += MIN; await j.beat({ at, state: 'waiting', read: 0 }) }
    expect((await t.jobs.get(j.id))!.status).toBe('running') // 50 minutes, with a limit of 30
    clock += 30 * MIN
    const end = (await t.jobs.get(j.id))!
    expect(end.status).toBe('failed')
    expect(end.reason).toBeTruthy()
    expect(end.takeOver).toBeUndefined()
  })
  test('an older worker, or one without a terminal: not offered, and the refusal says what to do', async () => {
    const t = await service()
    for (const f of [{}, { terminal: true }, { takeOver: true }]) {
      const j = await t.start(f)
      expect(j.job.takeable).toBeUndefined()
      expect((await t.call(`${j.url}/take-over`, {})).body.error).toContain('Update that computer')
    }
  })
})

describe('the session', () => {
  test('a new one until a message is in it, then the same; deleted whole, and never what a link leads to', async () => {
    const configDir = await temp('config')
    const dir = join(configDir, 'projects', '-home-demo-jobs-j-abcdef12')
    const s = createJobSession({ configDir, dir })
    const a = await s.args()
    expect(a.resume).toBe(false)
    const b = await s.args() // the first was stopped before it wrote anything
    expect([b.resume, b.id === a.id]).toEqual([false, false])
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, `${b.id}.jsonl`), `{"type":"summary"}\n${' '.repeat(70_000)}\n{"type":"user"}\n`)
    expect(await s.args()).toEqual({ id: b.id, resume: true })
    await mkdir(join(configDir, 'tasks', b.id), { recursive: true })
    await mkdir(join(configDir, 'tasks', 'another'), { recursive: true })
    await s.remove()
    expect(await readdir(join(configDir, 'projects'))).toEqual([])
    expect(await readdir(join(configDir, 'tasks'))).toEqual(['another'])
  })
  test('after a crash only this jobs root\'s sessions go', async () => {
    const configDir = await temp('config'), root = join(await temp('root'), 'jobs')
    await mkdir(root)
    const mine = `${escapeCwd(await realpath(root))}-j-abcdef12`
    for (const n of [mine, '-elsewhere-jobs-j-abcdef12', `${escapeCwd(await realpath(root))}-notes`]) await mkdir(join(configDir, 'projects', n), { recursive: true })
    const id = '0a1b2c3d-1111-4222-8333-444455556666', other = '0a1b2c3d-1111-4222-8333-444455557777'
    await writeFile(join(configDir, 'projects', mine, `${id}.jsonl`), '{}')
    for (const n of [id, other]) await mkdir(join(configDir, 'file-history', n), { recursive: true })
    expect(await sweepJobSessions(configDir, root)).toEqual(['j-abcdef12'])
    expect(await readdir(join(configDir, 'file-history'))).toEqual([other])
    expect(await readdir(join(configDir, 'projects'))).toHaveLength(2)
  })
  test('its usage is counted from the job\'s record, not a second time from the session', async () => {
    const base = await temp('projects')
    const line = `${JSON.stringify({ type: 'assistant', requestId: 'r1', timestamp: '2026-12-01T10:00:00Z', message: { id: 'm1', model: 'claude-opus-5-6', usage: { input_tokens: 1000, output_tokens: 1000 } } })}\n`
    const put = async (n: string) => { await mkdir(join(base, n), { recursive: true }); await writeFile(join(base, n, 's.jsonl'), line) }
    await put('-home-demo-seeyourai-jobs-j-abcdef1234')
    await put('-home-demo-seeyourai-local-jobs-run-0-j-abcdef1234')
    const usage = async () => JSON.stringify(await gatherUsage({ projectsDir: base, bots: [] } as never))
    expect(await usage()).not.toContain('abcdef1234')
    expect([isJobSessionDir('-home-demo-seeyourai-jobs-j-abcdef1234'), isJobSessionDir('-home-demo-my-jobs')]).toEqual([true, false])
  })
})

needs('ps').describe('a whole job on a worker', () => {
  const INIT = '{"type":"system","subtype":"init","model":"claude-example-1","mcp_servers":[],"plugins":[],"tools":["Bash"],"skills":[],"slash_commands":[],"agents":[],"sandbox_enabled":true,"permissionMode":"dontAsk","apiKeySource":"none","claude_code_version":"2.1.337"}'
  /** A stand-in for Claude Code that keeps a session as it does: its first task and "slow" hang in a command, "break" fails, anything else is answered. */
  const FAKE = (user: string) => `#!/bin/bash
MODE=new
while [ $# -gt 0 ]; do case "$1" in --resume) MODE=resume; ID="$2";; --session-id) ID="$2";; --no-session-persistence) MODE=none;; esac; shift; done
read -r ASKED
echo "$MODE $ID $ASKED" >> ${user}/runs.txt
echo "git words: \${CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS:-as usual}" >> ${user}/env.txt
T="$CLAUDE_CONFIG_DIR/projects/$(pwd -P | sed 's/[^a-zA-Z0-9]/-/g')"
if [ "$MODE" = resume ] && [ ! -f "$T/$ID.jsonl" ]; then echo "No conversation found" >&2; exit 1; fi
[ "$MODE" = none ] || { mkdir -p "$T"; echo "$ASKED" >> "$T/$ID.jsonl"; }
echo '${INIT}'
hang() { echo '{"type":"assistant","message":{"content":[{"type":"tool_use","id":"toolu_'$$'","name":"Bash","input":{"command":"sleep 298"}}]}}'; sleep 298 & echo $! >> ${user}/pids.txt; wait; }
# As the real one: a result counts its whole session, also what came before a --resume.
answer() { echo x >> "$T/$ID.answers"; K=$(($(wc -l < "$T/$ID.answers"))); echo '{"type":"assistant","message":{"content":[{"type":"text","text":"'"$1"'"}]}}'; echo '{"type":"result","subtype":"success","is_error":false,"result":"'"$1"'","total_cost_usd":'"$((K / 4)).$((K % 4 * 25))"',"usage":{"input_tokens":'$((K * 10))',"output_tokens":'$((K * 5))'}}'; }
case "$ASKED" in
  *"handed it back"*) read -r -t 1 MORE && echo "more - $MORE" >> ${user}/runs.txt; answer "finished by itself";;
  *slow*) hang;;
  *break*) echo "the model is not there" >&2; exit 3;;
  *"from the owner"*) answer "did what you asked";;
  *) hang;;
esac
`
  const begin = async (o: { deps?: object; link?: (l: JobLink) => JobLink } = {}) => {
    const t = await service()
    const j = await t.start()
    const home = await temp('worker'), user = await temp('user'), config = join(user, 'claude')
    const bin = join(user, 'fake-claude')
    await writeFile(bin, FAKE(user))
    await chmod(bin, 0o755)
    await writeFile(join(user, 'runs.txt'), '')
    const who = [j.id, 'demo-linux', j.key] as const
    const finished: Record<string, unknown>[] = []
    const real: JobLink = {
      report: async b => { const r = await t.jobs.report(...who, b.seq + 1, b.events, b.takeOver); return r.ok ? r.job : 'gone' },
      finish: async b => { finished.push(b as never); await t.jobs.finish(...who, b as never) },
      inbox: async (after, _w, _s, turnDone) => { await Bun.sleep(30); const r = await t.jobs.inbox(...who, after, 0, turnDone); return r.ok ? r.job : { messages: [], ended: true } },
      terminal: async b => ((await t.jobs.putTerminal(...who, b as never)).ok ? 'ok' : 'off'),
    } as JobLink
    const done = runJob({ id: j.id, prompt: 'go', timeoutSec: 60, jobKey: j.key, steerable: true, terminal: true, takeOver: true }, o.link ? o.link(real) : real, {
      home, tailnet: {} as never, claudeBin: bin, userHome: user, botDirs: [], toolServer: null, env: { PATH: process.env.PATH, HOME: user, CLAUDE_CONFIG_DIR: config }, authKind: async () => 'plan' as const,
      beat: (fn: () => void) => { const h = setInterval(fn, 40); return () => clearInterval(h) }, ...o.deps,
    } as unknown as RunDeps, () => {})
    const runs = async () => (await readFile(join(user, 'runs.txt'), 'utf8')).split('\n').filter(Boolean)
    const state = async () => (await t.jobs.get(j.id))!.takeOver?.state
    const act = async (v: string, body: object = {}) => { const r = await t.call(`${j.url}/${v}`, body); expect([v, r.status, r.body.error]).toEqual([v, 200, undefined]) }
    const shown = async () => (await t.jobs.terminal(j.id, 0))!.page.entries.map(terminalText)
    const alive = async () => (await readFile(join(user, 'pids.txt'), 'utf8').catch(() => '')).split('\n').filter(Boolean).filter(p => { try { process.kill(Number(p), 0); return true } catch { return false } })
    const sessions = () => readdir(join(config, 'projects')).catch(() => [] as string[])
    await until('its first command', async () => (await runs()).length === 1 && (await t.jobs.terminal(j.id, 0))!.page.running.length === 1)
    const gitWords = async () => (await readFile(join(user, 'env.txt'), 'utf8')).trim().split('\n').map(l => l.slice(11))
    return { t, j, done, finished, gitWords, runs, state, act, shown, alive, sessions, home }
  }

  test.concurrent('taken over, two messages, a stopped turn, handed back: one session throughout, and the job ends by itself', async () => {
    const r = await begin()
    expect(await r.sessions()).toHaveLength(1)
    await r.act('take-over')
    await until('it waits', async () => await r.state() === 'waiting' && (await r.alive()).length === 0)
    await Bun.sleep(150)
    expect(await r.runs()).toHaveLength(1) // it makes no move by itself
    await r.act('take-over-say', { text: 'what is in the log?' })
    await until('an answer', async () => (await r.shown()).includes('did what you asked') && await r.state() === 'waiting')
    await r.act('take-over-say', { text: 'now something slow' })
    await until('the slow turn', async () => await r.state() === 'turn' && (await r.runs()).length === 3 && (await r.alive()).length === 1)
    await r.act('take-over-stop')
    await until('it is stopped', async () => await r.state() === 'waiting' && (await r.alive()).length === 0)
    await r.act('hand-back')
    await r.done
    const runs = await r.runs()
    const id = runs[0]!.split(' ')[1]!
    expect(runs.map(l => l.split(' ').slice(0, 2))).toEqual([['new', id], ['resume', id], ['resume', id], ['resume', id]])
    expect(runs[3]).toContain('Your owner was here, in this session, and has handed it back')
    expect(await r.gitWords()).toEqual(['as usual', '1', '1', '1']) // no git of its own in a folder the job could change
    expect(r.finished).toMatchObject([{ status: 'done', result: 'finished by itself', costUsd: 0.5, tokens: { input: 20, output: 10 } }])
    const shown = await r.shown()
    for (const l of ['Owner: what is in the log?', 'Owner: now something slow', 'finished by itself']) expect(shown).toContain(l)
    expect((await r.t.jobs.events(r.j.id, 0))!.events.map(eventLine).join('\n')).toMatch(/The owner took over this job[\s\S]*handed the job back/)
    expect(await r.sessions()).toEqual([])
    expect(await r.t.jobs.get(r.j.id)).toMatchObject({ status: 'done' })
  }, 60_000)
  test.concurrent('a turn that breaks says why, and it waits for the next message', async () => {
    const r = await begin()
    await r.act('take-over')
    await r.act('take-over-say', { text: 'break it' })
    await until('the reason', async () => (await r.shown()).some(l => l.includes('That turn ended before it was done') && l.includes('the model is not there')))
    await until('it waits', async () => await r.state() === 'waiting')
    await r.act('take-over-say', { text: 'and now?' })
    await until('an answer', async () => (await r.shown()).includes('did what you asked'))
    await r.act('hand-back')
    await r.done
    expect(r.finished).toMatchObject([{ status: 'done' }])
  }, 60_000)
  const PLANTED: [string, (dir: string) => Promise<void>][] = [
    ['a .git that leads elsewhere', async dir => { await mkdir(join(dir, 'mine')); await writeFile(join(dir, '.git'), 'gitdir: mine\n') }],
    ['a folder that is a repository itself', async dir => { expect(Bun.spawnSync(['git', 'init', '-q', '--bare', dir]).exitCode).toBe(0) }],
    ['the same behind an empty .git', async dir => { expect(Bun.spawnSync(['git', 'init', '-q', '--bare', dir]).exitCode).toBe(0); await mkdir(join(dir, '.git')) }],
  ]
  test.concurrent.each(PLANTED)('%s: nothing is started in it again, and the job says why', async (_name, plant) => {
    const r = await begin()
    await plant(join(r.home, 'jobs', r.j.id))
    await r.act('take-over')
    await r.act('take-over-say', { text: 'what is in the log?' })
    await r.done
    expect(await r.runs()).toHaveLength(1)
    expect(r.finished).toMatchObject([{ status: 'failed' }])
    expect(JSON.stringify(r.finished)).toContain('git in its folder is not as it was')
  }, 60_000)
  test.concurrent('cancelled while it waits for its owner: it ends, and nothing of it is left', async () => {
    const r = await begin()
    await r.act('take-over')
    await until('it waits', async () => await r.state() === 'waiting' && (await r.alive()).length === 0)
    await r.t.jobs.cancel(r.j.id, 'enough', 'the owner')
    await r.done
    expect((await r.t.jobs.get(r.j.id))!.status).toBe('cancelled')
    expect(await r.sessions()).toEqual([])
  }, 60_000)
  test.concurrent('the other computer is gone while it is taken over: it goes on by itself, by its own clock, to its end', async () => {
    let gone = false, ahead = 0, tries = 0
    const r = await begin({
      deps: { now: () => Date.now() + ahead },
      link: l => ({ ...l, report: async b => { if (gone) { tries++; throw new Error('no route') }; return l.report(b) } }),
    })
    await r.act('take-over')
    await until('it waits', async () => await r.state() === 'waiting' && (await r.alive()).length === 0)
    gone = true
    ahead = TAKE_OVER.quietMs + 1000
    await until('it goes on', async () => (await r.runs()).length === 2)
    await Bun.sleep(400)
    expect(tries).toBeLessThan(200) // once per heartbeat (40 ms here), not again at once
    gone = false
    await r.done
    expect(r.finished).toMatchObject([{ status: 'done', result: 'finished by itself' }])
  }, 60_000)
  test.concurrent('an agent\'s message sent while it is taken over is read when it is handed back', async () => {
    const r = await begin()
    await r.act('take-over')
    await until('it waits', async () => await r.state() === 'waiting' && (await r.alive()).length === 0)
    expect((await r.t.call(`${r.j.url}/say`, { text: 'remember the docs' })).body.queued).toBe(true)
    await Bun.sleep(200)
    expect(await r.runs()).toHaveLength(1)
    await r.act('hand-back')
    await r.done
    const runs = await r.runs()
    expect(runs).toHaveLength(3)
    expect(runs[2]).toMatch(/^more - .*remember the docs/)
  }, 60_000)
})
