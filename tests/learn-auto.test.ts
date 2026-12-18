// Learning is automatic with a log and Flag: the owner's own /learn is saved at once (BOT_LEARN_AUTO), and so is the agent's own
// rule (apply, then review: lib/jobs/auto-apply.ts) except an undo of its owner's rule; Flag takes a rule or a note back (owner's signed-in dashboard session only), and the history rows show auto / flagged / Flag.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/lib/access/auth-store.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { createJobMail } from '../src/commands/job-mail.ts'
import { brainChangeRoutes } from '../src/commands/brain-changes-routes.ts'
import { learnFromChat } from '../src/commands/learn-chat.ts'
import { acceptChange, fileText, listChanges, readChange, saveChange, type ChangeRecord } from '../src/lib/jobs/brain-changes.ts'
import { learnAutoOf } from '../src/lib/jobs/learn-auto.ts'
import { learnedRows } from '../src/lib/jobs/learning-review.ts'
import { readGrowth } from '../src/lib/jobs/teach.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })
const OWNER = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as never
const AGENT = { access: 'full', via: 'loopback' } as never
const REMOTE = { access: 'full', via: 'host' } as never
const FULL_NOT_OWNER = { access: 'full', via: 'session', signIn: true, scope: 'member' } as never
const NOW = 1_800_000_000_000

async function setup(env = '') {
  const home = await mkdtemp(join(tmpdir(), 'syai-auto-'))
  temps.push(home)
  const botDir = join(home, 'brains', 'helperbot')
  await mkdir(join(botDir, 'memory'), { recursive: true })
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(botDir, 'CLAUDE.md'), '# helperbot\n\nBe brief.\n')
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n${env}`)
  const jobs = createJobService({ home, authDirPath: authDir(home), now: () => NOW, botDir: async b => (b === 'helperbot' ? botDir : null), localEnabled: async () => true, mail: createJobMail({ home, botsDir: join(home, 'bots') }), log: () => {} })
  const call = async (ctx: unknown, method: string, path: string, body?: unknown, headers?: Record<string, string | null>) => {
    const url = new URL(`http://127.0.0.1:4300${path}`)
    const h = new Headers({ 'content-type': 'application/json', host: '127.0.0.1:4300', origin: 'http://127.0.0.1:4300', 'sec-fetch-site': 'same-origin' })
    for (const [k, v] of Object.entries(headers ?? {})) { if (v === null) h.delete(k); else h.set(k, v) }
    const res = await brainChangeRoutes(new Request(url.href, { method, headers: h, ...(body ? { body: JSON.stringify(body) } : {}) }), url, ctx as never, { botsDir: join(home, 'bots'), seeyouraiHome: home, jobs, now: () => NOW, log: () => {}, fromInstance: async () => false, fromJob: async () => false, fromAgentSession: async () => true })
    return { status: res.status, body: await res.json() as Record<string, any> }
  }
  const claude = () => readFile(join(botDir, 'CLAUDE.md'), 'utf8')
  /** An auto-accepted dream note, as the dream leaves it. */
  const note = async (id = 'c-000000a1', name = 'dream-fact-1'): Promise<ChangeRecord> => {
    const rec: ChangeRecord = { id, agent: 'helperbot', kind: 'note', name, op: 'add', content: '---\nname: x\n---\n\nThe shop opens at 7.\n', base: 'unknown', source: 'web:main#m-1 2026-12-15', worker: 'local', createdAt: NOW - 1000, state: 'queued', trust: 'trusted' }
    const r = await acceptChange(rec, { home, agentDir: botDir, now: () => NOW })
    if (!r.ok) throw new Error(r.error)
    const done = { ...r.rec, auto: true as const }
    await saveChange(home, done)
    return done
  }
  return { home, botDir, call, claude, note }
}

describe('the setting', () => {
  test('on unless it says off', () => {
    expect(learnAutoOf({})).toBe(true)
    expect(learnAutoOf({ BOT_LEARN_AUTO: 'on' })).toBe(true)
    expect(learnAutoOf({ BOT_LEARN_AUTO: 'off', LEARN_OWN_WORK_AUTO: 'off' })).toBe(false)
    expect(learnAutoOf({ BOT_LEARN_AUTO: ' OFF ' })).toBe(false)
  })
})

describe('/learn from the owner is saved on its own', () => {
  test('chat: saved, marked auto, in the file, logged; the setting off keeps the proposal', async () => {
    const t = await setup()
    const made = (await learnFromChat(t.home, 'helperbot', '/learn always answer in one line', join(t.home, 'bots'), undefined, true))!
    expect(made.saved).toBe(true)
    expect(made.card).toContain('Request changes on it')
    expect(await t.claude()).toContain('- always answer in one line')
    expect(await readChange(t.home, 'helperbot', made.id)).toMatchObject({ state: 'accepted', auto: true, trigger: 'owner:/learn' })
    expect((await readGrowth(t.home, 'helperbot')).find(e => e.event === 'accepted')).toMatchObject({ auto: true, by: 'owner' })
    const off = await setup('BOT_LEARN_AUTO=off\nLEARN_OWN_WORK_AUTO=off\n')
    const kept = (await learnFromChat(off.home, 'helperbot', '/learn always answer in one line', join(off.home, 'bots'), undefined, true))!
    expect(kept.saved).toBeUndefined()
    expect(await off.claude()).not.toContain('always answer')
    expect(await readChange(off.home, 'helperbot', kept.id)).toMatchObject({ state: 'queued' })
  })

  test('an undo from chat is not auto-accepted', async () => {
    const t = await setup()
    const made = (await learnFromChat(t.home, 'helperbot', '/learn always answer in one line', join(t.home, 'bots'), undefined, true))!
    const undo = (await learnFromChat(t.home, 'helperbot', `/learn undo ${made.id}`, join(t.home, 'bots')))!
    expect(undo.saved).toBeUndefined()
    expect(await t.claude()).toContain('always answer in one line')
  })

  test('the route: the owner\'s rule and the agent\'s own rule are both saved (apply, then review); off, the agent\'s waits', async () => {
    const t = await setup()
    const o = await t.call(OWNER, 'POST', '/api/brain-changes/learn', { bot: 'helperbot', rule: 'Greet people by name.' })
    expect(o.status).toBe(200)
    expect(o.body.saved).toBe(true)
    expect(o.body.change).toMatchObject({ state: 'accepted', auto: true })
    const a = await t.call(AGENT, 'POST', '/api/brain-changes/learn', { bot: 'helperbot', rule: 'Keep answers short.' })
    expect(a.body.saved).toBe(true)
    expect(a.body.change).toMatchObject({ state: 'accepted', trigger: 'agent', auto: true })
    expect((await readGrowth(t.home, 'helperbot')).find(e => e.change === a.body.change.id && e.event === 'accepted')).toMatchObject({ auto: true, by: 'auto' })
    const c = await t.claude()
    expect(c).toContain('Greet people by name.')
    expect(c).toContain('Keep answers short.')
    // The agent cannot quietly drop its owner's rule: that undo waits for the owner. Its own rule's undo is saved.
    const u = await t.call(AGENT, 'POST', '/api/brain-changes/learn', { bot: 'helperbot', undo: o.body.change.id })
    expect(u.body.change).toMatchObject({ state: 'queued' })
    expect(await t.claude()).toContain('Greet people by name.')
    const own = await t.call(AGENT, 'POST', '/api/brain-changes/learn', { bot: 'helperbot', undo: a.body.change.id })
    expect(own.body.change).toMatchObject({ state: 'accepted', auto: true })
    expect(await t.claude()).not.toContain('Keep answers short.')
    const off = await setup('BOT_LEARN_AUTO=off\nLEARN_OWN_WORK_AUTO=off\n')
    const w = await off.call(AGENT, 'POST', '/api/brain-changes/learn', { bot: 'helperbot', rule: 'Never greet anyone.' })
    expect(w.body.change).toMatchObject({ state: 'queued', trigger: 'agent' })
    expect(w.body.change.auto).toBeUndefined()
    expect(await off.claude()).not.toContain('Never greet')
  })

  test('chat: saved on its own only for the owner\'s fully signed-in session; with the setting off, the command line waits too', async () => {
    const t = await setup()
    // The chat path: the caller says whether the session is the signed-in owner; without that, a proposal.
    const chat = (await learnFromChat(t.home, 'helperbot', '/learn always answer in one line', join(t.home, 'bots')))!
    expect(chat.saved).toBeUndefined()
    expect(await t.claude()).not.toContain('always answer in one line')
    const off = await setup('BOT_LEARN_AUTO=off\nLEARN_OWN_WORK_AUTO=off\n')
    const bare = await off.call(OWNER, 'POST', '/api/brain-changes/learn', { bot: 'helperbot', rule: 'Greet people by name.' }, { origin: null, 'sec-fetch-site': null })
    expect(bare.body.saved).toBeUndefined()
    expect(bare.body.change).toMatchObject({ state: 'queued', trigger: 'owner:/learn' })
  })

  test('the review route says whether lines are saved on their own', async () => {
    const on = await setup()
    expect((await on.call(OWNER, 'GET', '/api/brain-changes/review?bot=helperbot')).body.auto).toBe(true)
    const off = await setup('BOT_LEARN_AUTO=off\nLEARN_OWN_WORK_AUTO=off\n')
    expect((await off.call(OWNER, 'GET', '/api/brain-changes/review?bot=helperbot')).body.auto).toBe(false)
  })
})

describe('POST /api/brain-changes/<id>/flag', () => {
  test('only the owner\'s signed-in session from this dashboard: the agent, a remote caller and a bare request are refused', async () => {
    const t = await setup()
    const n = await t.note()
    const body = { bot: 'helperbot' }
    expect((await t.call(AGENT, 'POST', `/api/brain-changes/${n.id}/flag`, body)).status).toBe(403)
    expect((await t.call(REMOTE, 'POST', `/api/brain-changes/${n.id}/flag`, body)).status).toBe(403)
    expect((await t.call(FULL_NOT_OWNER, 'POST', `/api/brain-changes/${n.id}/flag`, body)).status).toBe(403)
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${n.id}/flag`, body, { origin: null })).status).toBe(403)
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${n.id}/flag`, body, { origin: 'http://evil.example.com' })).status).toBe(403)
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${n.id}/flag`, body, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect(existsSync(join(t.botDir, 'memory', `${n.name}.md`))).toBe(true)
    expect((await readChange(t.home, 'helperbot', n.id))?.flagged).toBeUndefined()
  })

  test('a note: the file moves to memory/.flagged, the record stays accepted and flagged, the growth log says so', async () => {
    const t = await setup()
    const n = await t.note()
    const r = await t.call(OWNER, 'POST', `/api/brain-changes/${n.id}/flag`, { bot: 'helperbot', reason: 'not true any more' })
    expect(r.status).toBe(200)
    expect(existsSync(join(t.botDir, 'memory', `${n.name}.md`))).toBe(false)
    expect(await readFile(join(t.botDir, 'memory', '.flagged', `${n.name}-${n.id}.md`), 'utf8')).toBe(fileText(n))
    expect(await readChange(t.home, 'helperbot', n.id)).toMatchObject({ state: 'accepted', auto: true, flagged: { at: NOW, reason: 'not true any more' } })
    expect((await readGrowth(t.home, 'helperbot')).find(e => e.event === 'flagged')).toMatchObject({ change: n.id, by: 'owner', decision: 'not true any more' })
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${n.id}/flag`, { bot: 'helperbot' })).status).toBe(409)
  })

  test('a note whose file changed since is refused with 409 and left alone', async () => {
    const t = await setup()
    const n = await t.note()
    await writeFile(join(t.botDir, 'memory', `${n.name}.md`), 'edited by hand\n')
    const r = await t.call(OWNER, 'POST', `/api/brain-changes/${n.id}/flag`, { bot: 'helperbot' })
    expect(r.status).toBe(409)
    expect(r.body.error).toContain('changed since: edit it by hand')
    expect(await readFile(join(t.botDir, 'memory', `${n.name}.md`), 'utf8')).toBe('edited by hand\n')
    expect((await readChange(t.home, 'helperbot', n.id))?.flagged).toBeUndefined()
  })

  test('a rule: flagging undoes it and marks it flagged', async () => {
    const t = await setup()
    const made = (await learnFromChat(t.home, 'helperbot', '/learn always answer in one line', join(t.home, 'bots'), undefined, true))!
    const r = await t.call(OWNER, 'POST', `/api/brain-changes/${made.id}/flag`, { bot: 'helperbot' })
    expect(r.status).toBe(200)
    expect(await t.claude()).not.toContain('always answer in one line')
    expect(await readChange(t.home, 'helperbot', made.id)).toMatchObject({ state: 'accepted', flagged: { at: NOW } })
    const review = (await t.call(OWNER, 'GET', '/api/brain-changes/review?bot=helperbot')).body
    expect(review.learned.map((l: any) => l.id)).toEqual([made.id])
    expect(review.learned[0]).toMatchObject({ flagged: true, auto: true })
  })

  test('only rules and notes that were accepted can be flagged', async () => {
    const t = await setup()
    await saveChange(t.home, { id: 'c-000000b2', agent: 'helperbot', kind: 'note', name: 'a-note', op: 'add', content: 'x', base: 'unknown', source: 'job:j-1', worker: 'local', createdAt: NOW, state: 'queued', trust: 'trusted' })
    expect((await t.call(OWNER, 'POST', '/api/brain-changes/c-000000b2/flag', { bot: 'helperbot' })).status).toBe(409)
    expect((await t.call(OWNER, 'POST', '/api/brain-changes/c-000000ff/flag', { bot: 'helperbot' })).status).toBe(404)
  })
})

describe('POST /api/brain-changes/<id>/restore', () => {
  test('only the owner\'s signed-in session from this dashboard: the agent, a remote caller, a member and a bare request are refused', async () => {
    const t = await setup()
    const n = await t.note()
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${n.id}/flag`, { bot: 'helperbot' })).status).toBe(200)
    const body = { bot: 'helperbot' }
    expect((await t.call(AGENT, 'POST', `/api/brain-changes/${n.id}/restore`, body)).status).toBe(403)
    expect((await t.call(REMOTE, 'POST', `/api/brain-changes/${n.id}/restore`, body)).status).toBe(403)
    expect((await t.call(FULL_NOT_OWNER, 'POST', `/api/brain-changes/${n.id}/restore`, body)).status).toBe(403)
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${n.id}/restore`, body, { origin: null })).status).toBe(403)
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${n.id}/restore`, body, { origin: 'http://evil.example.com' })).status).toBe(403)
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${n.id}/restore`, body, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect(existsSync(join(t.botDir, 'memory', `${n.name}.md`))).toBe(false)
    expect((await readChange(t.home, 'helperbot', n.id))?.flagged).toBeDefined()
  })

  test('a note: the file moves back, the flag is cleared, the growth log says restored; it can be flagged again', async () => {
    const t = await setup()
    const n = await t.note()
    await t.call(OWNER, 'POST', `/api/brain-changes/${n.id}/flag`, { bot: 'helperbot' })
    const row = (await t.call(OWNER, 'GET', '/api/brain-changes/review?bot=helperbot')).body.learned[0]
    expect(row).toMatchObject({ flagged: true, restorable: true, flaggedAt: NOW })
    const r = await t.call(OWNER, 'POST', `/api/brain-changes/${n.id}/restore`, { bot: 'helperbot' })
    expect(r.status).toBe(200)
    expect(await readFile(join(t.botDir, 'memory', `${n.name}.md`), 'utf8')).toBe(fileText(n))
    expect(existsSync(join(t.botDir, 'memory', '.flagged', `${n.name}-${n.id}.md`))).toBe(false)
    expect((await readChange(t.home, 'helperbot', n.id))?.flagged).toBeUndefined()
    expect((await readGrowth(t.home, 'helperbot')).find(e => e.event === 'restored')).toMatchObject({ change: n.id, by: 'owner' })
    const after = (await t.call(OWNER, 'GET', '/api/brain-changes/review?bot=helperbot')).body.learned[0]
    expect(after).toMatchObject({ id: n.id, flaggable: true })
    expect(after.flagged).toBeUndefined()
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${n.id}/restore`, { bot: 'helperbot' })).status).toBe(409)
  })

  test('a note whose name is taken now is refused with 409 and nothing moves', async () => {
    const t = await setup()
    const n = await t.note()
    await t.call(OWNER, 'POST', `/api/brain-changes/${n.id}/flag`, { bot: 'helperbot' })
    await writeFile(join(t.botDir, 'memory', `${n.name}.md`), 'a new note with the same name\n')
    const r = await t.call(OWNER, 'POST', `/api/brain-changes/${n.id}/restore`, { bot: 'helperbot' })
    expect(r.status).toBe(409)
    expect(r.body.error).toBe('a note with that name is there now')
    expect(await readFile(join(t.botDir, 'memory', `${n.name}.md`), 'utf8')).toBe('a new note with the same name\n')
    expect(existsSync(join(t.botDir, 'memory', '.flagged', `${n.name}-${n.id}.md`))).toBe(true)
    expect((await readChange(t.home, 'helperbot', n.id))?.flagged).toBeDefined()
  })

  test('a rule: added again through the teach path by the owner, the old row and its undo give way to one live row', async () => {
    const t = await setup()
    const made = (await learnFromChat(t.home, 'helperbot', '/learn always answer in one line', join(t.home, 'bots'), undefined, true))!
    await t.call(OWNER, 'POST', `/api/brain-changes/${made.id}/flag`, { bot: 'helperbot' })
    expect(await t.claude()).not.toContain('always answer in one line')
    const r = await t.call(OWNER, 'POST', `/api/brain-changes/${made.id}/restore`, { bot: 'helperbot' })
    expect(r.status).toBe(200)
    expect(await t.claude()).toContain('- always answer in one line')
    const old = await readChange(t.home, 'helperbot', made.id)
    expect(old?.flagged).toBeUndefined()
    expect(old?.restored?.as).toMatch(/^c-/)
    expect(await readChange(t.home, 'helperbot', old!.restored!.as!)).toMatchObject({ state: 'accepted', trigger: 'owner:/learn', source: 'owner', kind: 'instructions' })
    expect((await readGrowth(t.home, 'helperbot')).filter(e => e.event === 'restored').length).toBe(1)
    const learned = (await t.call(OWNER, 'GET', '/api/brain-changes/review?bot=helperbot')).body.learned
    expect(learned.map((l: any) => l.id)).toEqual([old!.restored!.as])
    expect(learned[0]).toMatchObject({ flaggable: true, text: 'always answer in one line' })
  })

  test('a rule whose accept is refused leaves no proposal behind', async () => {
    const t = await setup()
    const made = (await learnFromChat(t.home, 'helperbot', '/learn always answer in one line', join(t.home, 'bots'), undefined, true))!
    await t.call(OWNER, 'POST', `/api/brain-changes/${made.id}/flag`, { bot: 'helperbot' })
    const before = (await listChanges(t.home, 'helperbot')).map(c => c.id).sort()
    // The rule is put back by hand under ## Taught, so the restore's accept is refused.
    await writeFile(join(t.botDir, 'CLAUDE.md'), `${await t.claude()}\n## Taught\n\n- always answer in one line\n`)
    const r = await t.call(OWNER, 'POST', `/api/brain-changes/${made.id}/restore`, { bot: 'helperbot' })
    expect(r.status).toBeGreaterThanOrEqual(400)
    expect((await listChanges(t.home, 'helperbot')).map(c => c.id).sort()).toEqual(before)
    expect((await t.call(OWNER, 'GET', '/api/brain-changes/review?bot=helperbot')).body.review).toEqual([])
    expect((await readChange(t.home, 'helperbot', made.id))?.flagged).toBeDefined()
  })

  test('an unflagged line, an unknown id: 409 and 404', async () => {
    const t = await setup()
    const n = await t.note()
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${n.id}/restore`, { bot: 'helperbot' })).status).toBe(409)
    expect((await t.call(OWNER, 'POST', '/api/brain-changes/c-000000ff/restore', { bot: 'helperbot' })).status).toBe(404)
  })
})

describe('How it learned shows auto, flagged and Flag', () => {
  const rec = (id: string, o: Partial<ChangeRecord>): ChangeRecord => ({ id, agent: 'helperbot', kind: 'note', name: 'a-note', op: 'add', content: '---\nname: a-note\n---\n\nUse tabs.\n', base: 'unknown', source: 'web:main#m-1', worker: 'local', createdAt: NOW, state: 'accepted', decidedAt: NOW, trust: 'trusted', ...o })

  test('rows carry auto, flagged and whether they can be flagged', () => {
    const rows = learnedRows([rec('c-00000001', { auto: true }), rec('c-00000002', { flagged: { at: NOW } }), rec('c-00000003', { op: 'replace' })], [])
    const by = Object.fromEntries(rows.map(r => [r.id, r]))
    expect(by['c-00000001']).toMatchObject({ auto: true, flaggable: true })
    expect(by['c-00000002']).toMatchObject({ flagged: true, flaggable: false })
    expect(by['c-00000003']!.flaggable).toBe(false)
  })

  test('a rule already undone cannot be flagged, and a flagged rule\'s own undo is not listed twice', () => {
    const rule = rec('c-00000004', { kind: 'instructions', name: 'taught', content: 'Be kind.', flagged: { at: NOW } })
    const undo = rec('c-00000005', { kind: 'instructions', name: 'taught', content: 'Be kind.', undoes: 'c-00000004', op: 'archive' })
    const rows = learnedRows([rule, undo], [])
    expect(rows.map(r => r.id)).toEqual(['c-00000004'])
    expect(learnedRows([{ ...rule, flagged: undefined }, undo], []).find(r => r.id === 'c-00000004')!.flaggable).toBe(false)
  })
})
