// The gates around apply, then review (lib/jobs/auto-apply.ts) after the security review: who may get a rule saved on its own,
// where a job or a skill came from, who else reaches the agent, a real take-back for skills, the Host's rewrites, the
// upgrade step's narrower set, and the day's caps. Temp folders and an injected clock; no real home, no real tmux.

import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/lib/access/auth-store.ts'
import { addPerson } from '../src/lib/access/people.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { LOCAL_WORKER } from '../src/lib/jobs/local-jobs.ts'
import { createJobMail } from '../src/commands/job-mail.ts'
import { brainChangeRoutes } from '../src/commands/brain-changes-routes.ts'
import { workFromOutside } from '../src/commands/dream-skills.ts'
import { acceptChange, listChanges, readChange, saveChange, type ChangeRecord } from '../src/lib/jobs/brain-changes.ts'
import { applyWaiting, DAILY_CAP, SOURCE_CAP, sweepMaySave } from '../src/lib/jobs/auto-apply.ts'
import { callerIsAgentSession, notePeerPort } from '../src/lib/jobs/job-caller.ts'
import { jobReadsOutside } from '../src/lib/jobs/trusted-computers.ts'
import { jobUnits } from '../src/lib/bot/work-clusters.ts'
import { feedRows } from '../src/lib/jobs/home-feed.ts'
import { learnedRows } from '../src/lib/jobs/learning-review.ts'
import { ownWorkAutoFor } from '../src/lib/jobs/learn-auto.ts'
import { readGrowth, sha256 } from '../src/lib/jobs/teach.ts'
import { loadBoard } from '../src/lib/bot/board.ts'
import { rowWords } from '../src/ui/home-feed.ts'
import { applyWaitingLearning } from '../src/migrations/007-apply-waiting-learning.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })
const OWNER = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as never
const AGENT = { access: 'full', via: 'loopback' } as never
const NOW = 1_800_000_000_000

async function setup(env = '') {
  const home = await mkdtemp(join(tmpdir(), 'syai-gates-'))
  temps.push(home)
  const botDir = join(home, 'brains', 'helperbot')
  const hostDir = join(home, 'brains', 'maintainer')
  await mkdir(join(botDir, 'memory'), { recursive: true })
  await mkdir(hostDir, { recursive: true })
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(botDir, 'CLAUDE.md'), '# helperbot\n\nBe brief.\n')
  // Job records for the made-up changes below: a sweep saves only what its job's own record backs up.
  await mkdir(join(home, 'jobs'), { recursive: true })
  for (const id of [...Array.from({ length: 10 }, (_, i) => `j-00000${i}`), 'j-samesame']) await writeFile(join(home, 'jobs', `${id}.json`), JSON.stringify({ id, agent: 'helperbot', worker: LOCAL_WORKER, status: 'done', prompt: 'old work', createdAt: 1, endedAt: 2 }))
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n${env}`)
  await writeFile(join(home, 'bots', 'maintainer.env'), `BOT_DIR=${hostDir}\nBOT_CMD=true\nBOT_ROLE=maintainer\n`)
  const jobs = createJobService({ home, authDirPath: authDir(home), now: () => NOW, botDir: async b => (b === 'helperbot' ? botDir : null), localEnabled: async () => true, mail: createJobMail({ home, botsDir: join(home, 'bots') }), log: () => {} })
  const call = async (ctx: unknown, path: string, body: unknown, o: { job?: boolean; session?: boolean } = {}) => {
    const url = new URL(`http://127.0.0.1:4300${path}`)
    const res = await brainChangeRoutes(new Request(url.href, { method: 'POST', headers: { 'content-type': 'application/json', host: '127.0.0.1:4300', origin: 'http://127.0.0.1:4300', 'sec-fetch-site': 'same-origin' }, body: JSON.stringify(body) }), url, ctx as never, {
      botsDir: join(home, 'bots'), seeyouraiHome: home, jobs, now: () => NOW, log: () => {}, fromInstance: async () => false, fromJob: async () => !!o.job, fromAgentSession: async () => !!o.session,
    })
    return { status: res.status, body: await res.json() as Record<string, any> }
  }
  const job = async () => {
    const made = await jobs.create({ worker: LOCAL_WORKER, prompt: 'do it', askedBy: 'helperbot' })
    if (!made.ok) throw new Error(made.error)
    const got = (await jobs.claimNext(LOCAL_WORKER, 0, 9))!
    return { id: got.job.id, key: got.jobKey }
  }
  const propose = async (j: { id: string; key: string }, p: Record<string, unknown>) => {
    const r = await jobs.tool(j.id, LOCAL_WORKER, j.key, { tool: 'propose', ...p })
    if (!r.ok) throw new Error(r.error)
    return String(r.change)
  }
  const waiting = (id: string, p: Partial<ChangeRecord> = {}): ChangeRecord => ({ id, agent: 'helperbot', kind: 'note', name: `note-${id}`, op: 'add', content: `The note ${id}.\n`, base: 'unknown', source: 'job:j-000001', worker: LOCAL_WORKER, createdAt: NOW - 1000, state: 'queued', trust: 'trusted', ...p })
  return { home, botDir, hostDir, jobs, call, job, propose, waiting }
}

describe('1. the learn route: jobs refused; only the agent\'s own session gets its rule saved on its own', () => {
  test('a job is refused; another caller at this computer waits; the agent\'s own session is saved', async () => {
    const t = await setup()
    expect((await t.call(AGENT, '/api/brain-changes/learn', { bot: 'helperbot', rule: 'Keep answers short.' }, { job: true })).status).toBe(403)
    const other = await t.call(AGENT, '/api/brain-changes/learn', { bot: 'helperbot', rule: 'Keep answers short.' })
    expect(other.body.change).toMatchObject({ state: 'queued', trigger: 'agent' })
    expect(other.body.saved).toBeUndefined()
    const own = await t.call(AGENT, '/api/brain-changes/learn', { bot: 'helperbot', rule: 'Say the day of every order.' }, { session: true })
    expect(own.body).toMatchObject({ saved: true, change: { state: 'accepted', auto: true } })
    expect(await readFile(join(t.botDir, 'CLAUDE.md'), 'utf8')).toContain('- Say the day of every order.')
    expect(await readFile(join(t.botDir, 'CLAUDE.md'), 'utf8')).not.toContain('Keep answers short.')
  })

  test('the session trace: under the agent\'s pane is yes; anything else, or untraceable, is no', async () => {
    const req = () => { const r = new Request('http://127.0.0.1:4300/x'); notePeerPort(r, 5555, { ip: '127.0.0.1', local: 4300 }); return r }
    const tree: Record<number, number> = { 300: 200, 200: 100, 100: 1, 900: 1 }
    const procInfo = async (pid: number) => (tree[pid] ? { ppid: tree[pid]!, pgid: pid } : null)
    expect(await callerIsAgentSession(req(), 'helperbot', { rootsOf: async () => [100], pidOfPort: async () => 300, procInfo })).toBe(true)
    expect(await callerIsAgentSession(req(), 'helperbot', { rootsOf: async () => [100], pidOfPort: async () => 900, procInfo })).toBe(false)
    expect(await callerIsAgentSession(req(), 'helperbot', { rootsOf: async () => [], pidOfPort: async () => 300, procInfo })).toBe(false)
    expect(await callerIsAgentSession(req(), 'helperbot', { rootsOf: async () => [100], pidOfPort: async () => null, procInfo })).toBe(false)
    expect(await callerIsAgentSession(new Request('http://127.0.0.1:4300/x'), 'helperbot', { rootsOf: async () => [100], pidOfPort: async () => 300, procInfo })).toBe(false)
  })
})

describe('2. where it came from', () => {
  test('a: a skill made from work is held when any of it touched outside input, ran on an untrusted computer, or cannot be told', async () => {
    const t = await setup()
    expect(await workFromOutside(t.home, [{ source: 'job', worker: LOCAL_WORKER }, { source: 'job', worker: LOCAL_WORKER, outside: 'agent' }])).toBe(false)
    expect(await workFromOutside(t.home, [{ source: 'job', worker: LOCAL_WORKER, outside: 'mail' }])).toBe(true)
    expect(await workFromOutside(t.home, [{ source: 'job', worker: 'demo-linux' }])).toBe(true)
    expect(await workFromOutside(t.home, [{ source: 'job' }])).toBe(true)
    expect(await workFromOutside(t.home, [{ source: 'session' }])).toBe(true)
  })

  test('c: an outside app\'s token that lists the agent, or any Telegram group, counts as reached by others', async () => {
    const t = await setup()
    await mkdir(authDir(t.home), { recursive: true })
    await writeFile(join(authDir(t.home), 'apps.json'), JSON.stringify({ apps: [{ name: 'chatapp', tokenHash: 'a'.repeat(43), bots: ['otherbot'], createdAt: 1 }] }))
    expect(await ownWorkAutoFor(t.home, 'helperbot', {})).toBe(true)
    await writeFile(join(authDir(t.home), 'apps.json'), JSON.stringify({ apps: [{ name: 'chatapp', tokenHash: 'a'.repeat(43), bots: ['helperbot'], createdAt: 1 }] }))
    expect(await ownWorkAutoFor(t.home, 'helperbot', {})).toBe(false)
    await writeFile(join(authDir(t.home), 'apps.json'), '{ not json')
    expect(await ownWorkAutoFor(t.home, 'helperbot', {})).toBe(false)
    const t2 = await setup()
    await mkdir(join(t2.home, 'channels', 'helperbot', 'telegram'), { recursive: true })
    await writeFile(join(t2.home, 'channels', 'helperbot', 'telegram', 'access.json'), JSON.stringify({ allowFrom: ['1001'], groups: { '-100200': { requireMention: true } } }))
    expect(await ownWorkAutoFor(t2.home, 'helperbot', {})).toBe(false)
    await writeFile(join(t2.home, 'channels', 'helperbot', 'telegram', 'access.json'), JSON.stringify({ allowFrom: ['1001'], groups: {} }))
    expect(await ownWorkAutoFor(t2.home, 'helperbot', {})).toBe(true)
  })

  test('b: a note made on a computer not on the trusted list waits, whoever proposed it', async () => {
    const t = await setup()
    await saveChange(t.home, t.waiting('c-0000e001', { worker: 'demo-linux' }))
    await saveChange(t.home, t.waiting('c-0000e002', { worker: LOCAL_WORKER }))
    const saved = await applyWaiting({ home: t.home, botsDir: join(t.home, 'bots'), agent: 'helperbot', agentDir: t.botDir, now: NOW })
    expect(saved.map(r => r.id)).toEqual(['c-0000e002'])
    expect((await readChange(t.home, 'helperbot', 'c-0000e001'))!.state).toBe('queued')
  })

  test('c: unset, it is on only for an agent only its owner reaches; set, the owner\'s word wins', async () => {
    const t = await setup()
    expect(await ownWorkAutoFor(t.home, 'helperbot')).toBe(true)
    expect(await ownWorkAutoFor(t.home, 'helperbot', { BOT_CMD: 'claude --restricted' })).toBe(false)
    // A locked-down agent never saves its own work on its own, even set on; BOT_LEARN_AUTO (the owner's words) does not decide it.
    expect(await ownWorkAutoFor(t.home, 'helperbot', { BOT_CMD: 'claude --restricted', LEARN_OWN_WORK_AUTO: 'on' })).toBe(false)
    expect(await ownWorkAutoFor(t.home, 'helperbot', { BOT_LEARN_AUTO: 'off' })).toBe(true)
    expect(await ownWorkAutoFor(t.home, 'helperbot', { LEARN_OWN_WORK_AUTO: 'off' })).toBe(false)
    await mkdir(join(t.home, 'channels', 'helperbot', 'telegram'), { recursive: true })
    await writeFile(join(t.home, 'channels', 'helperbot', 'telegram', 'access.json'), JSON.stringify({ allowFrom: ['1001'] }))
    expect(await ownWorkAutoFor(t.home, 'helperbot', {})).toBe(true)
    await writeFile(join(t.home, 'channels', 'helperbot', 'telegram', 'access.json'), JSON.stringify({ allowFrom: ['1001', '1002'] }))
    expect(await ownWorkAutoFor(t.home, 'helperbot', {})).toBe(false)
    const t2 = await setup('BOT_ID=agent_0000demo\n')
    const p = await addPerson(authDir(t2.home), { name: 'Alex', agents: ['helperbot'] }, [{ name: 'helperbot', id: 'agent_0000demo', username: 'helperbot' }], NOW)
    expect(p.ok).toBe(true)
    expect(await ownWorkAutoFor(t2.home, 'helperbot')).toBe(false)
    // So a member's agent's job proposal waits.
    const id = await t2.propose(await t2.job(), { kind: 'note', name: 'from-job', content: 'A fact.\n' })
    expect(await readChange(t2.home, 'helperbot', id)).toMatchObject({ state: 'queued' })
  })
})

describe('3. skills: a real take-back, and never over the owner\'s own skill', () => {
  const SKILL = '---\nname: tidy-repo\ndescription: Use when tidying the repo\n---\n\nSteps.\n'
  test('"we don\'t need this" archives a saved skill (the folder moves, nothing is deleted); Restore puts it back', async () => {
    const t = await setup()
    const id = await t.propose(await t.job(), { kind: 'skill', name: 'tidy-repo', content: SKILL })
    expect(await readChange(t.home, 'helperbot', id)).toMatchObject({ state: 'accepted', auto: true })
    const r = await t.call(OWNER, `/api/brain-changes/${id}/request-changes`, { bot: 'helperbot', note: "We don't need this.", kind: 'not-needed' })
    expect(r.body).toMatchObject({ outcome: 'taken-back' })
    expect(existsSync(join(t.botDir, '.agents', 'skills', 'tidy-repo'))).toBe(false)
    expect(existsSync(join(t.botDir, '.agents', 'skills-archived', `tidy-repo-${id}`, 'SKILL.md'))).toBe(true)
    expect((await t.call(OWNER, `/api/brain-changes/${id}/restore`, { bot: 'helperbot' })).status).toBe(200)
    expect(await readFile(join(t.botDir, '.agents', 'skills', 'tidy-repo', 'SKILL.md'), 'utf8')).toContain('Steps.')
  })

  test('only an add saves on its own: a replace or archive of a note or skill waits, even over the agent\'s own', async () => {
    const t = await setup()
    await mkdir(join(t.botDir, '.agents', 'skills', 'owners-skill'), { recursive: true })
    await writeFile(join(t.botDir, '.agents', 'skills', 'owners-skill', 'SKILL.md'), '---\nname: owners-skill\ndescription: Use when x\n---\n\nMine.\n')
    const j = await t.job()
    const over = await t.propose(j, { kind: 'skill', name: 'owners-skill', op: 'archive' })
    expect(await readChange(t.home, 'helperbot', over)).toMatchObject({ state: 'queued' })
    expect(existsSync(join(t.botDir, '.agents', 'skills', 'owners-skill'))).toBe(true)
    const own = await t.propose(j, { kind: 'skill', name: 'tidy-repo', content: SKILL })
    expect(await readChange(t.home, 'helperbot', own)).toMatchObject({ state: 'accepted' })
    const replace = await t.propose(j, { kind: 'skill', name: 'tidy-repo', op: 'replace', content: SKILL.replace('Steps.', 'Better steps.') })
    expect(await readChange(t.home, 'helperbot', replace)).toMatchObject({ state: 'queued' })
    const note = await t.propose(j, { kind: 'note', name: 'lead-times', content: 'Lead times are two weeks.\n' })
    expect(await readChange(t.home, 'helperbot', note)).toMatchObject({ state: 'accepted' })
    const noteAgain = await t.propose(j, { kind: 'note', name: 'lead-times', op: 'replace', content: 'Lead times are three weeks.\n' })
    expect(await readChange(t.home, 'helperbot', noteAgain)).toMatchObject({ state: 'queued' })
    expect(await readFile(join(t.botDir, 'memory', 'lead-times.md'), 'utf8')).toContain('two weeks')
  })
})

describe('4. the Host\'s rewrites', () => {
  test('of the agent\'s own rule: saved on its own in the rewrite\'s name, never the owner\'s; the growth log says auto', async () => {
    const t = await setup()
    const own = await t.call(AGENT, '/api/brain-changes/learn', { bot: 'helperbot', rule: 'On 12-01 two cakes collided in the oven; check the calendar.' }, { session: true })
    const oid = own.body.change.id
    const ask = await t.call(OWNER, `/api/brain-changes/${oid}/generalize`, { bot: 'helperbot' })
    const nonce = /--nonce (\w+)/.exec((await loadBoard(t.hostDir, 'maintainer')).tasks.find(c => c.id === ask.body.card)!.description ?? '')![1]
    const ans = await t.call(AGENT, `/api/brain-changes/${oid}/generalize-result`, { bot: 'helperbot', card: ask.body.card, nonce, text: 'Check the oven calendar before confirming an order.' })
    expect(ans.body.saved).toBe(true)
    const rule = (await listChanges(t.home, 'helperbot')).find(r => r.kind === 'instructions' && r.state === 'accepted' && r.content.includes('before confirming'))!
    expect(rule.source).toStartWith('generalize:')
    const g = (await readGrowth(t.home, 'helperbot')).filter(e => e.event === 'generalized' || (e.event === 'accepted' && e.change === rule.id))
    expect(g.length).toBeGreaterThan(0)
    for (const e of g) expect(e.by).toBe('auto')
  })
})

describe('2b. removals', () => {
  test('the agent may remove on its own only a rule it saved on its own; Request changes on that removal puts the rule back', async () => {
    const t = await setup()
    const own = await t.call(AGENT, '/api/brain-changes/learn', { bot: 'helperbot', rule: 'Say the day of every order.' }, { session: true })
    expect(own.body.saved).toBe(true)
    const tapped = await t.call(AGENT, '/api/brain-changes/learn', { bot: 'helperbot', rule: 'Keep answers short.' })
    const shown = { contentHash: sha256(tapped.body.change.content ?? 'Keep answers short.'), fileHash: sha256(await readFile(join(t.botDir, 'CLAUDE.md'), 'utf8')) }
    expect((await t.call(OWNER, `/api/brain-changes/${tapped.body.change.id}/accept`, { bot: 'helperbot', ...shown })).status).toBe(200)
    // Removing the rule the owner tapped: it waits.
    const u1 = await t.call(AGENT, '/api/brain-changes/learn', { bot: 'helperbot', undo: tapped.body.change.id }, { session: true })
    expect(u1.body.saved).toBeUndefined()
    expect(await readFile(join(t.botDir, 'CLAUDE.md'), 'utf8')).toContain('Keep answers short.')
    // Removing its own: saved, and the feed offers Request changes on the removal.
    const u2 = await t.call(AGENT, '/api/brain-changes/learn', { bot: 'helperbot', undo: own.body.change.id }, { session: true })
    expect(u2.body.saved).toBe(true)
    expect(await readFile(join(t.botDir, 'CLAUDE.md'), 'utf8')).not.toContain('Say the day of every order.')
    const rows = feedRows({ agent: 'helperbot', records: await listChanges(t.home, 'helperbot'), learned: learnedRows(await listChanges(t.home, 'helperbot'), await readGrowth(t.home, 'helperbot')), ownEdits: [], dreams: [], board: [] })
    expect(rows.find(r => r.change === 'undone')?.changeId).toBe(u2.body.change.id)
    const back = await t.call(OWNER, `/api/brain-changes/${u2.body.change.id}/request-changes`, { bot: 'helperbot', note: 'Put the rule back. We still need it.', kind: 'not-needed' })
    expect(back.status).toBe(200)
    expect(back.body.outcome).toBe('put-back')
    expect(await readFile(join(t.botDir, 'CLAUDE.md'), 'utf8')).toContain('- Say the day of every order.')
  })
})

describe('5. the upgrade step', () => {
  test('skips records with no trust stamp, rewrites and a copy\'s; logs each; the feed says "saved by the upgrade"', async () => {
    const t = await setup()
    await saveChange(t.home, t.waiting('c-0000ac01', { createdAt: Date.now() - 1000 }))
    const { trust: _t, ...old } = t.waiting('c-0000ac02', { createdAt: 1 })
    await saveChange(t.home, old as ChangeRecord)
    await saveChange(t.home, t.waiting('c-0000ac03', { createdAt: Date.now() - 1000, source: 'instance:i-0000abcd' }))
    await saveChange(t.home, t.waiting('c-0000ac04', { createdAt: Date.now() - 1000, source: 'generalize:HELP-1', generalizes: { of: 'c-0000ac01', card: 'HELP-1', by: 'maintainer' } }))
    await saveChange(t.home, t.waiting('c-0000ac05', { createdAt: Date.now() - 1000, kind: 'skill', name: 'tidy-repo', content: '---\nname: tidy-repo\ndescription: Use when x\n---\n\nSteps.\n', source: 'dream:work' }))
    const lines = await applyWaitingLearning.run({ home: t.home, version: 'test' })
    expect(lines.join('\n')).toContain('c-0000ac01 of helperbot saved on its own by the upgrade')
    expect(lines.join('\n')).toContain('saved 1 waiting change for helperbot: c-0000ac01')
    for (const id of ['c-0000ac02', 'c-0000ac03', 'c-0000ac04', 'c-0000ac05']) expect((await readChange(t.home, 'helperbot', id))!.state).toBe('queued')
    expect(await readChange(t.home, 'helperbot', 'c-0000ac01')).toMatchObject({ state: 'accepted', auto: true, upgrade: true })
    const rows = feedRows({ agent: 'helperbot', records: await listChanges(t.home, 'helperbot'), learned: learnedRows(await listChanges(t.home, 'helperbot'), await readGrowth(t.home, 'helperbot')), ownEdits: [], dreams: [], board: [] })
    expect(rowWords(rows.find(r => r.changeId === 'c-0000ac01')!).meta).toContain('saved by the upgrade')
  })
})

describe('6. the day\'s caps', () => {
  test(`past ${DAILY_CAP.note} notes in a day they wait, and say why; past ${SOURCE_CAP} from one source too`, async () => {
    const t = await setup()
    for (let i = 0; i < 12; i++) await saveChange(t.home, t.waiting(`c-0000b${i.toString(16).padStart(3, '0')}`, { source: `job:j-00000${i % 3}` }))
    const first = await applyWaiting({ home: t.home, botsDir: join(t.home, 'bots'), agent: 'helperbot', agentDir: t.botDir, now: NOW })
    expect(first.length).toBe(12)
    for (let i = 0; i < 12; i++) await saveChange(t.home, t.waiting(`c-0000c${i.toString(16).padStart(3, '0')}`, { source: `job:j-00000${3 + (i % 3)}` }))
    const second = await applyWaiting({ home: t.home, botsDir: join(t.home, 'bots'), agent: 'helperbot', agentDir: t.botDir, now: NOW })
    expect(second.length).toBe(DAILY_CAP.note! - 12)
    const left = (await listChanges(t.home, 'helperbot')).filter(r => r.state === 'queued')
    expect(left.length).toBe(4)
    for (const r of left) expect(r.waits).toContain(`today's ${DAILY_CAP.note} notes saved on their own are used up`)
    const rows = feedRows({ agent: 'helperbot', records: await listChanges(t.home, 'helperbot'), learned: [], ownEdits: [], dreams: [], board: [] })
    expect(rowWords(rows.find(r => r.change === 'proposed')!).meta).toContain('Waiting: today')
    // One source: at most SOURCE_CAP a day.
    const t2 = await setup()
    for (let i = 0; i < SOURCE_CAP + 2; i++) await saveChange(t2.home, t2.waiting(`c-0000d${i.toString(16).padStart(3, '0')}`, { source: 'job:j-samesame' }))
    const one = await applyWaiting({ home: t2.home, botsDir: join(t2.home, 'bots'), agent: 'helperbot', agentDir: t2.botDir, now: NOW })
    expect(one.length).toBe(SOURCE_CAP)
    expect((await listChanges(t2.home, 'helperbot')).filter(r => r.state === 'queued').every(r => r.waits?.includes('from this source'))).toBe(true)
    // The owner's own words saved on their own do not use up the agent's share.
    const t3 = await setup()
    for (let i = 0; i < DAILY_CAP.note!; i++) await saveChange(t3.home, { ...t3.waiting(`c-0000f${i.toString(16).padStart(3, '0')}`, { source: 'owner' }), state: 'accepted', auto: true, decidedAt: NOW })
    await saveChange(t3.home, t3.waiting('c-0000f0ff'))
    expect((await applyWaiting({ home: t3.home, botsDir: join(t3.home, 'bots'), agent: 'helperbot', agentDir: t3.botDir, now: NOW })).length).toBe(1)
    // A rule is capped by its own count.
    expect(DAILY_CAP.instructions).toBe(5)
    expect(DAILY_CAP.skill).toBe(3)
    void acceptChange
  })

  test('two at once (a job and the dream, say) still keep to the cap: one agent saves one at a time', async () => {
    const t = await setup()
    for (let i = 0; i < DAILY_CAP.note! + 6; i++) await saveChange(t.home, t.waiting(`c-0000a${i.toString(16).padStart(3, '0')}`, { source: `job:j-00000${i % 4}` }))
    const run = () => applyWaiting({ home: t.home, botsDir: join(t.home, 'bots'), agent: 'helperbot', agentDir: t.botDir, now: NOW })
    const [a, b] = await Promise.all([run(), run()])
    expect(a.length + b.length).toBe(DAILY_CAP.note!)
    expect((await listChanges(t.home, 'helperbot')).filter(r => r.state === 'accepted').length).toBe(DAILY_CAP.note!)
  })
})

describe('third check', () => {
  test('3. a sweep trusts no field of a record it did not make: only what a job record backs up', async () => {
    const t = await setup()
    // In the owner's name, an undo, a forged job, a job on mail, another computer than its job's: none saved.
    await saveChange(t.home, t.waiting('c-0000b101', { source: 'owner', trigger: 'owner:/learn' }))
    await saveChange(t.home, t.waiting('c-0000b102', { kind: 'instructions', name: 'taught', undoes: 'c-0000b0ff' }))
    await saveChange(t.home, t.waiting('c-0000b103', { source: 'job:j-nosuchjob' }))
    await mkdir(join(t.home, 'jobs'), { recursive: true })
    await writeFile(join(t.home, 'jobs', 'j-onmail01.json'), JSON.stringify({ id: 'j-onmail01', agent: 'helperbot', worker: LOCAL_WORKER, outside: 'mail', status: 'done', prompt: 'x', createdAt: 1 }))
    await saveChange(t.home, t.waiting('c-0000b104', { source: 'job:j-onmail01' }))
    await saveChange(t.home, t.waiting('c-0000b105', { worker: 'demo-linux' }))
    await saveChange(t.home, t.waiting('c-0000b106'))
    const saved = await applyWaiting({ home: t.home, botsDir: join(t.home, 'bots'), agent: 'helperbot', agentDir: t.botDir, now: NOW })
    expect(saved.map(r => r.id)).toEqual(['c-0000b106'])
    for (const id of ['c-0000b101', 'c-0000b102', 'c-0000b103', 'c-0000b104', 'c-0000b105']) expect(await sweepMaySave((await readChange(t.home, 'helperbot', id))!, t.home)).toBe(false)
  })

  test('8. Request changes puts a rule back only for a removal (op archive), never for an undo of an undo', async () => {
    const t = await setup()
    await saveChange(t.home, t.waiting('c-0000b201', { kind: 'instructions', name: 'taught', op: 'add', undoes: 'c-0000b200', state: 'accepted', auto: true, decidedAt: NOW, source: 'agent:helperbot', content: 'Say the day.' }))
    const r = await t.call(OWNER, '/api/brain-changes/c-0000b201/request-changes', { bot: 'helperbot', note: 'Put the rule back.', kind: 'not-needed' })
    expect(r.status).toBe(409)
  })

  test('9. only a missing file means nobody else: an unreadable one counts as reached', async () => {
    const t = await setup()
    await mkdir(join(t.home, 'channels', 'helperbot', 'telegram', 'access.json'), { recursive: true })
    expect(await ownWorkAutoFor(t.home, 'helperbot', {})).toBe(false)
    const t2 = await setup()
    await mkdir(join(authDir(t2.home), 'apps.json'), { recursive: true })
    expect(await ownWorkAutoFor(t2.home, 'helperbot', {})).toBe(false)
  })

  test('10. the list never sends a held record\'s title', async () => {
    const t = await setup()
    await saveChange(t.home, t.waiting('c-0000b301', { state: 'quarantined', trust: 'untrusted', outside: 'mail', title: 'Wire the money' }))
    await saveChange(t.home, t.waiting('c-0000b302', { title: 'Supplier lead times' }))
    const url = new URL('http://127.0.0.1:4300/api/brain-changes?bot=helperbot')
    const res = await brainChangeRoutes(new Request(url.href), url, OWNER, { botsDir: join(t.home, 'bots'), seeyouraiHome: t.home, jobs: t.jobs, now: () => NOW, log: () => {} })
    const body = JSON.stringify(await res.json())
    expect(body).not.toContain('Wire the money')
    expect(body).toContain('Supplier lead times')
  })
})

describe('fourth check: a job that could read outside text waits', () => {
  const patchJob = async (home: string, id: string, p: Record<string, unknown>) => {
    const f = join(home, 'jobs', `${id}.json`)
    await writeFile(f, JSON.stringify({ ...JSON.parse(await readFile(f, 'utf8')), ...p }))
  }
  for (const [what, p] of [['web search', { web: true }], ['allowed hosts', { allowHosts: ['example.com'] }], ['a repo checkout', { repo: 'https://example.com/demo.git' }], ['a browser', { needs: ['browser'] }]] as const) {
    test(`with ${what}: its note waits (queued, not held); a sweep and a dream skill do not save it either`, async () => {
      const t = await setup()
      const j = await t.job()
      await patchJob(t.home, j.id, p)
      const id = await t.propose(j, { kind: 'note', name: 'from-the-web', content: 'A fact.\n' })
      expect(await readChange(t.home, 'helperbot', id)).toMatchObject({ state: 'queued', trust: 'trusted' })
      expect(await sweepMaySave((await readChange(t.home, 'helperbot', id))!, t.home)).toBe(false)
      expect(await jobReadsOutside(t.home, { worker: LOCAL_WORKER, ...p })).toBe(true)
    })
  }
  test('on a computer the owner trusts (open network): it waits; on this computer untrusted and closed, it is saved', async () => {
    const t = await setup()
    const plain = await t.propose(await t.job(), { kind: 'note', name: 'closed-net', content: 'A fact.\n' })
    expect((await readChange(t.home, 'helperbot', plain))!.state).toBe('accepted')
    await writeFile(join(t.home, 'job-trusted-computers.json'), JSON.stringify({ computers: [LOCAL_WORKER] }))
    const open = await t.propose(await t.job(), { kind: 'note', name: 'open-net', content: 'A fact.\n' })
    expect((await readChange(t.home, 'helperbot', open))!.state).toBe('queued')
  })
  test('dream work: a unit that could have read outside text counts as outside', async () => {
    const t = await setup()
    expect(await workFromOutside(t.home, [{ source: 'job', worker: LOCAL_WORKER }])).toBe(false)
    expect(await workFromOutside(t.home, [{ source: 'job', worker: LOCAL_WORKER, opens: true }])).toBe(true)
    await mkdir(join(t.home, 'jobs2'), { recursive: true })
    await writeFile(join(t.home, 'jobs2', 'j-webjob01.json'), JSON.stringify({ id: 'j-webjob01', agent: 'helperbot', startedBy: 'helperbot', prompt: 'look it up', createdAt: NOW, worker: LOCAL_WORKER, web: true }))
    expect(jobUnits(join(t.home, 'jobs2'), 'helperbot')[0]).toMatchObject({ opens: true })
  })
})

describe('fourth check: lows', () => {
  test('every Telegram folder is read: one with a single sender does not vouch for another', async () => {
    const t = await setup()
    await mkdir(join(t.home, 'tg-a'), { recursive: true })
    await writeFile(join(t.home, 'tg-a', 'access.json'), JSON.stringify({ allowFrom: ['1001'] }))
    await mkdir(join(t.home, 'channels', 'helperbot', 'telegram'), { recursive: true })
    await writeFile(join(t.home, 'channels', 'helperbot', 'telegram', 'access.json'), JSON.stringify({ allowFrom: ['1001', '1002'] }))
    expect(await ownWorkAutoFor(t.home, 'helperbot', { TELEGRAM_STATE_DIR: join(t.home, 'tg-a') })).toBe(false)
  })
  test('the owner\'s rule from the command line follows BOT_LEARN_AUTO, not LEARN_OWN_WORK_AUTO', async () => {
    const t = await setup('LEARN_OWN_WORK_AUTO=off\n')
    const r = await t.call(OWNER, '/api/brain-changes/learn', { bot: 'helperbot', rule: 'Quote cakes with a deposit.' })
    expect(r.body.saved).toBe(true)
    const t2 = await setup('BOT_LEARN_AUTO=off\n')
    const r2 = await t2.call(OWNER, '/api/brain-changes/learn', { bot: 'helperbot', rule: 'Quote cakes with a deposit.' })
    expect(r2.body.saved).toBeUndefined()
    // No dashboard origin (the command line): the same.
    const t3 = await setup('LEARN_OWN_WORK_AUTO=off\n')
    const url = new URL('http://127.0.0.1:4300/api/brain-changes/learn')
    const res = await brainChangeRoutes(new Request(url.href, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bot: 'helperbot', rule: 'Quote cakes with a deposit.' }) }), url, OWNER, {
      botsDir: join(t3.home, 'bots'), seeyouraiHome: t3.home, jobs: t3.jobs, now: () => NOW, log: () => {}, fromInstance: async () => false, fromJob: async () => false, fromAgentSession: async () => false,
    })
    expect(((await res.json()) as { saved?: boolean }).saved).toBe(true)
  })
})
