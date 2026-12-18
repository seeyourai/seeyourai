// Make it general (lib/jobs/generalize.ts): the owner asks for a too-specific learned line to be said more generally. The
// request is a card on the Host's own board plus a short message to its thread; its answer (`learn generalize-result`)
// is a before/after proposal the owner accepts or declines. Server side only; the page's parts are in learning-review.test.tsx.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/lib/access/auth-store.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { createJobMail } from '../src/commands/job-mail.ts'
import { brainChangeRoutes } from '../src/commands/brain-changes-routes.ts'
import { threadPath } from '../src/commands/chat.ts'
import { changeBoard, HUMAN, loadBoard } from '../src/lib/bot/board.ts'
import { acceptChange, CHANGE_LIMITS, listChanges, readChange, saveChange, type ChangeRecord } from '../src/lib/jobs/brain-changes.ts'
import { readPending, setPending } from '../src/lib/jobs/generalize.ts'
import { learnedRows, reviewRows } from '../src/lib/jobs/learning-review.ts'
import { takeDueNotices } from '../src/lib/jobs/brain-notice.ts'
import { readGrowth } from '../src/lib/jobs/teach.ts'
import { runLearnCli } from '../src/commands/learn-cli.ts'
import { readInbox } from '../src/commands/mail.ts'
import { feedRows } from '../src/lib/jobs/home-feed.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })
const OWNER = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as never
const AGENT = { access: 'full', via: 'loopback' } as never
const REMOTE = { access: 'full', via: 'host' } as never
const MEMBER = { access: 'full', via: 'session', signIn: true, scope: 'member' } as never
const NOW = 1_800_000_000_000
const LONG = 'The pre-push check for PR 42 found stray file notes.tmp at the repo root; run git status --porcelain and delete it before pushing.'

/** Review first (BOT_LEARN_AUTO=off) unless `auto`: most of this file is the waiting rewrite card. */
async function setup(o: { maintainer?: boolean; auto?: boolean } = { maintainer: true }) {
  const home = await mkdtemp(join(tmpdir(), 'syai-general-'))
  temps.push(home)
  const botDir = join(home, 'brains', 'helperbot')
  const mDir = join(home, 'brains', 'maintainer')
  await mkdir(join(botDir, 'memory'), { recursive: true })
  await mkdir(mDir, { recursive: true })
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(botDir, 'CLAUDE.md'), '# helperbot\n\nBe brief.\n')
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n${o.auto ? '' : 'BOT_LEARN_AUTO=off\nLEARN_OWN_WORK_AUTO=off\n'}`)
  if (o.maintainer) await writeFile(join(home, 'bots', 'maintainer.env'), `BOT_DIR=${mDir}\nBOT_CMD=true\nBOT_ROLE=maintainer\n`)
  const jobs = createJobService({ home, authDirPath: authDir(home), now: () => NOW, botDir: async b => (b === 'helperbot' ? botDir : null), localEnabled: async () => true, mail: createJobMail({ home, botsDir: join(home, 'bots') }), log: () => {} })
  const call = async (ctx: unknown, method: string, path: string, body?: unknown, headers?: Record<string, string | null>) => {
    const url = new URL(`http://127.0.0.1:4300${path}`)
    const h = new Headers({ 'content-type': 'application/json', host: '127.0.0.1:4300', origin: 'http://127.0.0.1:4300', 'sec-fetch-site': 'same-origin' })
    for (const [k, v] of Object.entries(headers ?? {})) { if (v === null) h.delete(k); else h.set(k, v) }
    const res = await brainChangeRoutes(new Request(url.href, { method, headers: h, ...(body ? { body: JSON.stringify(body) } : {}) }), url, ctx as never, { botsDir: join(home, 'bots'), seeyouraiHome: home, jobs, now: () => NOW, log: () => {}, fromInstance: async () => false })
    return { status: res.status, body: await res.json() as Record<string, any> }
  }
  const base = (id: string, p: Partial<ChangeRecord>): ChangeRecord => ({ id, agent: 'helperbot', kind: 'note', name: 'prepush-stray-files', op: 'add', content: `---\nname: x\n---\n\n${LONG}\n`, base: 'unknown', source: 'job:j-1', worker: 'local', createdAt: NOW - 10, state: 'queued', trust: 'trusted', ...p })
  /** An accepted note, its file written. */
  const note = async (id = 'c-000000a1'): Promise<ChangeRecord> => {
    const r = await acceptChange(base(id, {}), { home, agentDir: botDir, now: () => NOW })
    if (!r.ok) throw new Error(r.error)
    return r.rec
  }
  const ask = (id: string, extra: object = {}) => call(OWNER, 'POST', `/api/brain-changes/${id}/generalize`, { bot: 'helperbot', ...extra })
  /** Ask, then answer as the Host does; returns the proposal. */
  const answer = async (id: string, text: string) => {
    const a = await ask(id)
    expect(a.status).toBe(200)
    const r = await call(AGENT, 'POST', `/api/brain-changes/${id}/generalize-result`, { bot: 'helperbot', card: a.body.card, nonce: await nonceOf(a.body.card), text })
    return { card: a.body.card as string, ...r }
  }
  /** The nonce is written only on the Host's card, in the command it gives. */
  const nonceOf = async (card: string): Promise<string> => /--nonce (\w+)/.exec((await loadBoard(mDir, 'maintainer')).tasks.find(c => c.id === card)!.description ?? '')![1]!
  const memory = (n: string) => readFile(join(botDir, 'memory', `${n}.md`), 'utf8')
  return { home, botDir, mDir, call, base, note, ask, answer, memory, nonceOf }
}

describe('POST /api/brain-changes/<id>/generalize', () => {
  test('refused to anyone but the owner\'s signed-in dashboard session (the same set as restore)', async () => {
    const t = await setup()
    const n = await t.note()
    const body = { bot: 'helperbot' }
    const url = `/api/brain-changes/${n.id}/generalize`
    expect((await t.call(AGENT, 'POST', url, body)).status).toBe(403)
    expect((await t.call(REMOTE, 'POST', url, body)).status).toBe(403)
    expect((await t.call(MEMBER, 'POST', url, body)).status).toBe(403)
    expect((await t.call(OWNER, 'POST', url, body, { origin: null })).status).toBe(403)
    expect((await t.call(OWNER, 'POST', url, body, { origin: 'http://evil.example.com' })).status).toBe(403)
    expect((await t.call(OWNER, 'POST', url, body, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await t.call(OWNER, 'POST', '/api/brain-changes/not-an-id/generalize', body)).status).toBe(400)
    expect((await t.call(OWNER, 'POST', '/api/brain-changes/c-0000ffff/generalize', body)).status).toBe(404)
    expect(await readPending(t.home, 'helperbot')).toEqual({})
  })

  test('from an instance: refused before it gets here', async () => {
    const t = await setup()
    const n = await t.note()
    const url = new URL(`http://127.0.0.1:4300/api/brain-changes/${n.id}/generalize`)
    const jobs = createJobService({ home: t.home, authDirPath: authDir(t.home), now: () => NOW, botDir: async () => t.botDir, localEnabled: async () => true, log: () => {} })
    const res = await brainChangeRoutes(new Request(url.href, { method: 'POST', headers: { 'content-type': 'application/json', host: '127.0.0.1:4300', origin: 'http://127.0.0.1:4300' }, body: JSON.stringify({ bot: 'helperbot' }) }), url, AGENT, { botsDir: join(t.home, 'bots'), seeyouraiHome: t.home, jobs, now: () => NOW, log: () => {}, fromInstance: async () => true })
    expect(res.status).toBe(403)
  })

  test('the owner\'s own words go on the card, cleaned and capped; empty falls back to the usual ask', async () => {
    const t = await setup()
    const n = await t.note()
    const r = await t.ask(n.id, { ask: '  Make it about any custom order,\u0007 not just cakes.  ' + 'x'.repeat(600) })
    expect(r.status).toBe(200)
    const card = (await loadBoard(t.mDir, 'maintainer')).tasks.find(c => c.id === r.body.card)!
    expect(card.description).toContain('What the owner asked: Make it about any custom order, not just cakes.')
    expect(card.description).not.toContain('\u0007')
    expect(card.description).not.toContain('x'.repeat(500))
    const t2 = await setup()
    const m = await t2.note()
    const r2 = await t2.ask(m.id, { ask: '   ' })
    const card2 = (await loadBoard(t2.mDir, 'maintainer')).tasks.find(c => c.id === r2.body.card)!
    expect(card2.description).toContain('What the owner asked: Make it more general and keep one short example.')
  })

  test('makes a card on the Host\'s own board, tells its thread, and marks the line pending; a second ask is 409', async () => {
    const t = await setup()
    const n = await t.note()
    const r = await t.ask(n.id)
    expect(r.status).toBe(200)
    expect(r.body.maintainer).toBe('maintainer')
    const board = await loadBoard(t.mDir, 'maintainer')
    const card = board.tasks.find(c => c.id === r.body.card)!
    expect(card.title).toMatch(/^Rewrite: The pre-push check for PR 42/)
    expect(card.title.length).toBeLessThan(90)
    expect(card.assignee).toEqual(['maintainer'])
    expect(card.description).toContain(`Line: ${n.id} (a memory note)`)
    expect(card.description).toContain('Agent: helperbot')
    expect(card.description).toContain(LONG)
    expect(card.description).toContain('What the owner asked: Make it more general and keep one short example.')
    expect(card.description).toContain(`seeyourai learn generalize-result helperbot ${n.id} --card`)
    const thread = await readFile(threadPath(t.home, 'maintainer', 'main'), 'utf8')
    expect(thread).toContain(`New: rewrite a line for helperbot, card ${r.body.card}`)
    expect(await readPending(t.home, 'helperbot')).toMatchObject({ [n.id]: { card: r.body.card, by: 'maintainer', at: NOW } })
    // The working agent's own board and thread are untouched.
    expect(await readdir(join(t.botDir, 'backlog')).catch(() => [])).toEqual([])
    expect((await t.ask(n.id)).status).toBe(409)
    const review = await t.call(OWNER, 'GET', '/api/brain-changes/review?bot=helperbot')
    const row = review.body.learned.find((x: any) => x.id === n.id)
    expect(row.generalizing).toEqual({ card: r.body.card })
    expect(row.generalizable).toBeUndefined()
  })

  test('no Host: 409 with where to set one up, nothing recorded', async () => {
    const t = await setup({})
    const n = await t.note()
    const r = await t.ask(n.id)
    expect(r.status).toBe(409)
    expect(r.body.error).toContain('no Host on this computer')
    expect(r.body.error).toContain('docs/HOST.md')
    expect(await readPending(t.home, 'helperbot')).toEqual({})
  })

  test('held outside text is never sent to the Host: keep it first (409), no card, no marker', async () => {
    const t = await setup()
    await saveChange(t.home, t.base('c-000000b1', { state: 'quarantined', trust: 'untrusted', outside: 'mail' }))
    const r = await t.ask('c-000000b1')
    expect(r.status).toBe(409)
    expect(r.body.error).toContain('keep it first, then rewrite it')
    expect(await readPending(t.home, 'helperbot')).toEqual({})
    expect((await loadBoard(t.mDir, 'maintainer')).tasks).toEqual([])
    // The page does not offer it either.
    const review = await t.call(OWNER, 'GET', '/api/brain-changes/review?bot=helperbot')
    expect(review.body.review.find((x: any) => x.id === 'c-000000b1').generalizable).toBeUndefined()
    expect(reviewRows(await listChanges(t.home, 'helperbot'), true)[0]!.generalizable).toBeUndefined()
  })

  test('the nonce is only on the Host\'s card: never in a GET, and the card has it in the command', async () => {
    const t = await setup()
    const n = await t.note()
    const a = await t.ask(n.id)
    const nonce = await t.nonceOf(a.body.card)
    expect(nonce).toMatch(/^[0-9a-f]{32}$/)
    expect(JSON.stringify(a.body)).not.toContain(nonce)
    expect(JSON.stringify((await t.call(OWNER, 'GET', '/api/brain-changes/review?bot=helperbot')).body)).not.toContain(nonce)
    expect(JSON.stringify((await t.call(AGENT, 'GET', '/api/brain-changes?bot=helperbot')).body)).not.toContain(nonce)
  })
})

describe('generalize-result', () => {
  test('makes a before/after proposal linked to the card and clears the pending marker; the original stays', async () => {
    const t = await setup()
    const n = await t.note()
    const r = await t.answer(n.id, 'Before pushing, look for stray files in the working tree and remove them. Example: a leftover notes.tmp.')
    expect(r.status).toBe(200)
    const p = (await readChange(t.home, 'helperbot', r.body.change.id))!
    expect(p).toMatchObject({ kind: 'note', name: 'prepush-stray-files', state: 'queued', trigger: 'generalize', generalizes: { of: n.id, card: r.card, by: 'maintainer' } })
    expect(await readPending(t.home, 'helperbot')).toEqual({})
    expect((await readChange(t.home, 'helperbot', n.id))!.state).toBe('accepted')
    expect(await t.memory('prepush-stray-files')).toContain(LONG)
    const review = reviewRows(await listChanges(t.home, 'helperbot'), true)
    expect(review).toHaveLength(1)
    expect(review[0]).toMatchObject({ id: p.id, generalizes: { of: n.id, before: LONG }, trigger: 'generalize' })
    // The original cannot be asked again while a rewrite waits.
    expect((await t.ask(n.id)).status).toBe(409)
    expect(learnedRows(await listChanges(t.home, 'helperbot'), [], {})[0]!.generalizable).toBeUndefined()
  })

  test('needs a pending request named by its card; refuses a secret and an empty answer', async () => {
    const t = await setup()
    const n = await t.note()
    const url = `/api/brain-changes/${n.id}/generalize-result`
    expect((await t.call(AGENT, 'POST', url, { bot: 'helperbot', card: 'HELP-1', text: 'x' })).status).toBe(409)
    const a = await t.ask(n.id)
    expect((await t.call(AGENT, 'POST', url, { bot: 'helperbot', card: 'WRONG-9', text: 'x' })).status).toBe(409)
    const nonce = await t.nonceOf(a.body.card)
    expect((await t.call(AGENT, 'POST', url, { bot: 'helperbot', card: a.body.card, nonce, text: '  ' })).status).toBe(400)
    expect((await t.call(AGENT, 'POST', url, { bot: 'helperbot', card: a.body.card, nonce, text: 'key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' })).status).toBe(422)
    expect((await t.call(REMOTE, 'POST', url, { bot: 'helperbot', card: a.body.card, nonce, text: 'ok' })).status).toBe(403)
    expect(Object.keys(await readPending(t.home, 'helperbot'))).toEqual([n.id])
  })

  test('the right card without the nonce, or with a wrong one, is refused; the right nonce works', async () => {
    const t = await setup()
    const n = await t.note()
    const a = await t.ask(n.id)
    const url = `/api/brain-changes/${n.id}/generalize-result`
    const text = 'Check the tree before pushing.'
    expect((await t.call(AGENT, 'POST', url, { bot: 'helperbot', card: a.body.card, text })).status).toBe(403)
    expect((await t.call(AGENT, 'POST', url, { bot: 'helperbot', card: a.body.card, nonce: 'f'.repeat(32), text })).status).toBe(403)
    expect((await t.call(AGENT, 'POST', url, { bot: 'helperbot', card: a.body.card, nonce: 7, text })).status).toBe(403)
    expect(await listChanges(t.home, 'helperbot').then(l => l.filter(x => x.generalizes))).toEqual([])
    expect(Object.keys(await readPending(t.home, 'helperbot'))).toEqual([n.id])
    expect((await t.call(AGENT, 'POST', url, { bot: 'helperbot', card: a.body.card, nonce: await t.nonceOf(a.body.card), text })).status).toBe(200)
  })

  test('a rewrite of held outside text stays held, with the same outside label, and is never auto-accepted', async () => {
    const t = await setup()
    // An existing held rewrite (made before held lines were kept out of Make it general).
    await saveChange(t.home, t.base('c-000000b1', { state: 'quarantined', trust: 'untrusted', outside: 'mail' }))
    await saveChange(t.home, t.base('c-000000b2', { state: 'quarantined', trust: 'untrusted', outside: 'mail', trigger: 'generalize', generalizes: { of: 'c-000000b1', card: 'MAINT-1', by: 'maintainer' } }))
    const p = (await readChange(t.home, 'helperbot', 'c-000000b2'))!
    // An agent cannot accept it over HTTP.
    expect((await t.call(AGENT, 'POST', `/api/brain-changes/${p.id}/accept`, { bot: 'helperbot' })).status).toBe(403)
    // And the generic accept refuses a held change on its own, whoever asks.
    const generic = await acceptChange(p, { home: t.home, agentDir: t.botDir, now: () => NOW })
    expect(generic.ok).toBe(false)
    expect((generic as { status: number }).status).toBe(409)
    expect((await readChange(t.home, 'helperbot', p.id))!.state).toBe('quarantined')
    expect((await t.call(OWNER, 'GET', '/api/brain-changes/review?bot=helperbot')).body.review.find((x: any) => x.id === p.id)).toMatchObject({ state: 'quarantined', generalizes: { of: 'c-000000b1' } })
  })
})

describe('accept and decline the rewrite', () => {
  const owner = (t: Awaited<ReturnType<typeof setup>>, id: string, verb: 'accept' | 'decline', headers?: Record<string, string | null>) => t.call(OWNER, 'POST', `/api/brain-changes/${id}/${verb}`, { bot: 'helperbot', reason: 'x' }, headers)
  const cardOf = async (t: Awaited<ReturnType<typeof setup>>, id: string) => (await loadBoard(t.mDir, 'maintainer')).tasks.find(c => c.id === id)!

  test('only the owner\'s dashboard tap decides it', async () => {
    const t = await setup()
    const n = await t.note()
    const r = await t.answer(n.id, 'Check the tree before pushing.')
    const id = r.body.change.id
    expect((await t.call(AGENT, 'POST', `/api/brain-changes/${id}/accept`, { bot: 'helperbot' })).status).toBe(403)
    expect((await t.call(AGENT, 'POST', `/api/brain-changes/${id}/decline`, { bot: 'helperbot', reason: 'x' })).status).toBe(403)
    expect((await owner(t, id, 'accept', { origin: null })).status).toBe(403)
    expect((await owner(t, id, 'decline', { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await readChange(t.home, 'helperbot', id))!.state).toBe('queued')
  })

  test('a live note: the file is replaced under the same name, the history lists the new line, the card is closed', async () => {
    const t = await setup()
    const n = await t.note()
    const r = await t.answer(n.id, 'Check the tree before pushing. Example: a leftover notes.tmp.')
    const id = r.body.change.id
    const a = await owner(t, id, 'accept')
    expect(a.status).toBe(200)
    const file = await t.memory('prepush-stray-files')
    expect(file).toContain('Check the tree before pushing. Example: a leftover notes.tmp.')
    expect(file).not.toContain('PR 42')
    expect((await readdir(join(t.botDir, 'memory'))).filter(f => f !== 'MEMORY.md')).toEqual(['prepush-stray-files.md'])
    expect((await readChange(t.home, 'helperbot', id))!.state).toBe('accepted')
    expect((await readChange(t.home, 'helperbot', n.id))!.replacedBy).toBe(id)
    const learned = learnedRows(await listChanges(t.home, 'helperbot'), await readGrowth(t.home, 'helperbot'))
    expect(learned.map(l => [l.id, l.text])).toEqual([[id, 'Check the tree before pushing. Example: a leftover notes.tmp.']])
    expect(learned[0]!.generalizable).toBe(true)
    const card = await cardOf(t, r.card)
    expect(card.status).toBe('Done')
    expect(JSON.stringify(card)).toContain('owner accepted')
    expect((await readGrowth(t.home, 'helperbot')).find(e => e.event === 'generalized')).toMatchObject({ change: id, by: 'owner' })
    // It can be flagged like any saved note: the file is exactly what was written.
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${id}/flag`, { bot: 'helperbot' })).status).toBe(200)
  })

  test('a live rule: the old bullet is replaced by the new one through the teach path', async () => {
    const t = await setup({ maintainer: true, auto: true })
    const made = await t.call(OWNER, 'POST', '/api/brain-changes/learn', { bot: 'helperbot', rule: 'Run git status --porcelain and delete notes.tmp before pushing PR 42.' })
    expect(made.status).toBe(200)
    const oid = made.body.change.id
    const claude = join(t.botDir, 'CLAUDE.md')
    // The owner's own /learn is saved at once (BOT_LEARN_AUTO is on by default).
    expect(made.body.saved).toBe(true)
    expect(await readFile(claude, 'utf8')).toContain('notes.tmp')
    const r = await t.answer(oid, 'Check the working tree for stray files before pushing, e.g. a leftover notes.tmp.')
    expect(r.status).toBe(200)
    // The Host's rewrite of a line the OWNER gave is never saved on its own: it waits for the owner's Accept.
    expect(r.body.saved).toBeUndefined()
    const a = await owner(t, r.body.change.id, 'accept')
    expect(a.status).toBe(200)
    const text = await readFile(claude, 'utf8')
    expect(text).toContain('- Check the working tree for stray files before pushing, e.g. a leftover notes.tmp.')
    expect(text).not.toContain('PR 42')
    expect((await readChange(t.home, 'helperbot', oid))!.replacedBy).toBe(a.body.change.id)
    const learned = learnedRows(await listChanges(t.home, 'helperbot'), await readGrowth(t.home, 'helperbot'))
    expect(learned.map(l => l.text)).toEqual(['Check the working tree for stray files before pushing, e.g. a leftover notes.tmp.'])
    expect(JSON.stringify(await cardOf(t, r.card))).toContain('owner accepted')
    expect(await listChanges(t.home, 'helperbot').then(l => l.filter(x => x.state === 'queued'))).toEqual([])
  })

  test('a still-waiting original: it is declined and the new one is what is accepted', async () => {
    const t = await setup()
    await saveChange(t.home, t.base('c-000000c1', { name: 'waiting-note' }))
    const r = await t.answer('c-000000c1', 'Check the tree before pushing.')
    expect((await owner(t, r.body.change.id, 'accept')).status).toBe(200)
    expect((await readChange(t.home, 'helperbot', 'c-000000c1'))).toMatchObject({ state: 'declined', reason: 'made more general' })
    expect(await t.memory('waiting-note')).toContain('Check the tree before pushing.')
    expect(reviewRows(await listChanges(t.home, 'helperbot'), true)).toEqual([])
  })

  test('a still-waiting rule: the original is declined and the new bullet is written', async () => {
    const t = await setup()
    const made = await t.call(AGENT, 'POST', '/api/brain-changes/learn', { bot: 'helperbot', rule: 'Delete notes.tmp before pushing PR 42.' })
    expect(made.status).toBe(200)
    expect(made.body.saved).toBeUndefined()
    const r = await t.answer(made.body.change.id, 'Remove stray files before pushing, e.g. a leftover notes.tmp.')
    expect(r.status).toBe(200)
    expect((await owner(t, r.body.change.id, 'accept')).status).toBe(200)
    expect(await readFile(join(t.botDir, 'CLAUDE.md'), 'utf8')).toContain('- Remove stray files before pushing, e.g. a leftover notes.tmp.')
    expect(await readFile(join(t.botDir, 'CLAUDE.md'), 'utf8')).not.toContain('PR 42')
    expect((await readChange(t.home, 'helperbot', made.body.change.id))!.state).toBe('declined')
  })

  test('held outside text: accepting the rewrite keeps the new text (stamped as the owner\'s), drops the held original', async () => {
    const t = await setup()
    await saveChange(t.home, t.base('c-000000b1', { state: 'quarantined', trust: 'untrusted', outside: 'mail', name: 'held-note' }))
    await saveChange(t.home, t.base('c-000000b2', { state: 'quarantined', trust: 'untrusted', outside: 'mail', name: 'held-note', content: '---\nname: x\n---\n\nCheck the tree before pushing.\n', trigger: 'generalize', generalizes: { of: 'c-000000b1', card: 'MAINT-1', by: 'maintainer' } }))
    expect((await owner(t, 'c-000000b2', 'accept')).status).toBe(200)
    const file = await t.memory('held-note')
    expect(file).toContain('Check the tree before pushing.')
    expect(file).toContain('outside_input: "mail"')
    expect(file).toContain('promoted_by: "owner"')
    expect((await readChange(t.home, 'helperbot', 'c-000000b1'))!.state).toBe('declined')
  })

  test('decline keeps the original, removes the proposal, closes the card, and the line can be asked about again', async () => {
    const t = await setup()
    const n = await t.note()
    const r = await t.answer(n.id, 'Check the tree before pushing.')
    const id = r.body.change.id
    expect((await owner(t, id, 'decline')).status).toBe(200)
    expect(await readChange(t.home, 'helperbot', id)).toBeNull()
    expect(await t.memory('prepush-stray-files')).toContain(LONG)
    expect((await readChange(t.home, 'helperbot', n.id))!.state).toBe('accepted')
    const card = await cardOf(t, r.card)
    expect(card.status).toBe('Done')
    expect(JSON.stringify(card)).toContain('owner declined')
    expect((await readGrowth(t.home, 'helperbot')).find(e => e.event === 'generalize-declined')).toBeTruthy()
    expect((await t.ask(n.id)).status).toBe(200)
  })
})

describe('seeyourai learn generalize-result', () => {
  test('reads the file and posts it with the card', async () => {
    const t = await setup()
    const n = await t.note()
    const a = await t.ask(n.id)
    const file = join(t.home, 'new-text.md')
    await writeFile(file, 'Check the tree before pushing.\n')
    const seen: { url: string; body: any }[] = []
    const out: string[] = []
    const code = await runLearnCli(['generalize-result', 'helperbot', n.id, '--card', a.body.card, '--nonce', 'abc123', '--file', file], {
      home: t.home, env: {}, cwd: t.home, port: 4300, write: (s: string) => { out.push(s) },
      fetch: async (url: string, init?: RequestInit) => { seen.push({ url, body: JSON.parse(String(init?.body ?? '{}')) }); return Response.json({ change: { id: 'c-00000099' } }) },
      owner: async () => 'ours' as const,
    } as never)
    expect(code).toBe(0)
    expect(seen[0]!.url).toContain(`/api/brain-changes/${n.id}/generalize-result`)
    expect(seen[0]!.body).toEqual({ bot: 'helperbot', card: a.body.card, nonce: 'abc123', text: 'Check the tree before pushing.\n' })
    expect(out.join('')).toContain('proposed c-00000099')
    const bad = await runLearnCli(['generalize-result', 'helperbot', n.id], { home: t.home, env: {}, cwd: t.home, port: 4300, write: () => {}, owner: async () => 'ours' as const } as never)
    expect(bad).not.toBe(0)
  })
})

describe('pending markers, purged rewrites, the waiting-rules cap, the running agent', () => {
  const review = (t: Awaited<ReturnType<typeof setup>>) => t.call(OWNER, 'GET', '/api/brain-changes/review?bot=helperbot')
  const closeCardOf = (t: Awaited<ReturnType<typeof setup>>, id: string) => changeBoard(t.mDir, { action: 'done', id, why: 'x' }, new Date(NOW), HUMAN, { bot: 'maintainer', by: 'person' })

  test('a marker whose Host card is done or missing is dropped when the review is built, and the line can be asked again', async () => {
    const t = await setup()
    const n = await t.note()
    const a = await t.ask(n.id)
    await closeCardOf(t, a.body.card)
    expect((await review(t)).body.learned.find((x: any) => x.id === n.id)).toMatchObject({ generalizable: true })
    expect(await readPending(t.home, 'helperbot')).toEqual({})
    await setPending(t.home, 'helperbot', n.id, { card: 'MAINT-404', by: 'maintainer', at: NOW, nonce: 'aa' })
    expect((await review(t)).body.learned.find((x: any) => x.id === n.id).generalizing).toBeUndefined()
    expect(await readPending(t.home, 'helperbot')).toEqual({})
  })

  test('flagging the original clears the marker and closes the card', async () => {
    const t = await setup()
    const n = await t.note()
    const a = await t.ask(n.id)
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${n.id}/flag`, { bot: 'helperbot' })).status).toBe(200)
    expect(await readPending(t.home, 'helperbot')).toEqual({})
    expect((await loadBoard(t.mDir, 'maintainer')).tasks.find(c => c.id === a.body.card)!.status).toBe('Done')
  })

  test('declining or dropping the waiting original clears the marker and closes the card', async () => {
    const t = await setup()
    await saveChange(t.home, t.base('c-000000c1', { name: 'waiting-note' }))
    const a = await t.ask('c-000000c1')
    expect((await t.call(OWNER, 'POST', '/api/brain-changes/c-000000c1/decline', { bot: 'helperbot', reason: 'x' })).status).toBe(200)
    expect(await readPending(t.home, 'helperbot')).toEqual({})
    expect((await loadBoard(t.mDir, 'maintainer')).tasks.find(c => c.id === a.body.card)!.status).toBe('Done')
  })

  test('a held rewrite purged after two weeks closes its Host card', async () => {
    const t = await setup()
    const n = await t.note()
    const a = await t.ask(n.id)
    await saveChange(t.home, t.base('c-000000d1', { state: 'quarantined', trust: 'untrusted', outside: 'mail', createdAt: NOW - CHANGE_LIMITS.keepQuarantinedMs - 1000, trigger: 'generalize', generalizes: { of: n.id, card: a.body.card, by: 'maintainer' } }))
    expect((await review(t)).status).toBe(200)
    expect(await readChange(t.home, 'helperbot', 'c-000000d1')).toBeNull()
    expect((await loadBoard(t.mDir, 'maintainer')).tasks.find(c => c.id === a.body.card)!.status).toBe('Done')
    expect(await readPending(t.home, 'helperbot')).toEqual({})
  })

  test('a rule rewrite asked for when the waiting-rules list is full is 429 at once', async () => {
    const t = await setup()
    const made = await t.call(OWNER, 'POST', '/api/brain-changes/learn', { bot: 'helperbot', rule: 'Delete notes.tmp before pushing PR 42.' })
    const oid = made.body.change.id
    for (let i = 0; i < CHANGE_LIMITS.queued; i++) await saveChange(t.home, t.base(`c-${(0x1000 + i).toString(16).padStart(8, '0')}`, { kind: 'instructions', name: `rule-${i}`, content: `Rule number ${i}.`, file: 'CLAUDE.md' }))
    const a = await t.ask(oid)
    expect(a.status).toBe(200)
    const r = await t.call(AGENT, 'POST', `/api/brain-changes/${oid}/generalize-result`, { bot: 'helperbot', card: a.body.card, nonce: await t.nonceOf(a.body.card), text: 'Remove stray files before pushing.' })
    expect(r.status).toBe(429)
    expect((await listChanges(t.home, 'helperbot')).filter(x => x.generalizes)).toEqual([])
  })

  test('accepting a note rewrite tells the running agent, as any accepted note does', async () => {
    const t = await setup()
    const n = await t.note()
    const r = await t.answer(n.id, 'Check the tree before pushing.')
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${r.body.change.id}/accept`, { bot: 'helperbot' })).status).toBe(200)
    const evs = await takeDueNotices(t.home, 'helperbot', NOW + 24 * 3_600_000)
    expect(evs).toMatchObject([{ part: 'memory', path: 'memory/prepush-stray-files.md' }])
  })
})

describe('revise a waiting rewrite (generalize-revise)', () => {
  const REV1 = 'Check the repo for stray files before pushing.'
  const REV2 = 'Before pushing, run git status and remove stray files.'
  /** Ask, answer (revision 1), ask for a change, and answer it as the Host would. */
  async function twoRevisions(t: Awaited<ReturnType<typeof setup>>, n: ChangeRecord) {
    const first = await t.answer(n.id, REV1)
    const rwId = first.body.change.id as string
    const rev = await t.call(OWNER, 'POST', `/api/brain-changes/${rwId}/generalize-revise`, { bot: 'helperbot', ask: 'Mention git status.' })
    expect(rev.status).toBe(200)
    return { rwId, first, rev }
  }
  const result = async (t: Awaited<ReturnType<typeof setup>>, origId: string, card: string, text: string) =>
    t.call(AGENT, 'POST', `/api/brain-changes/${origId}/generalize-result`, { bot: 'helperbot', card, nonce: await t.nonceOf(card), text })

  test('the card gets the ORIGINAL, the proposed text and every request in order; the answer replaces the same card', async () => {
    const t = await setup()
    const n = await t.note()
    const { rwId, rev } = await twoRevisions(t, n)
    const body = (await loadBoard(t.mDir, 'maintainer')).tasks.find(c => c.id === rev.body.card)!.description ?? ''
    expect(body).toContain('PR 42')
    expect(body).toContain(REV1)
    expect(body.indexOf('PR 42')).toBeLessThan(body.indexOf(REV1))
    expect(body).toContain('1. Make it more general and keep one short example.')
    expect(body).toContain('2. Mention git status.')
    // The marker is keyed by the original line and says which rewrite it replaces.
    expect((await readPending(t.home, 'helperbot'))[n.id]!.revise).toBe(rwId)
    const out = await result(t, n.id, rev.body.card, REV2)
    expect(out.status).toBe(200)
    expect(out.body.change.id).toBe(rwId)
    const rec = (await readChange(t.home, 'helperbot', rwId))!
    expect(rec.content).toContain(REV2)
    expect(rec.generalizes).toMatchObject({ of: n.id, rev: 2, asks: ['Make it more general and keep one short example.', 'Mention git status.'], earlier: [expect.stringContaining(REV1)] })
    expect(Object.keys(await readPending(t.home, 'helperbot'))).toEqual([])
  })

  test('one card per line: a revision never adds a second waiting rewrite, and the original is the Before every time', async () => {
    const t = await setup()
    const n = await t.note()
    const { rev } = await twoRevisions(t, n)
    await result(t, n.id, rev.body.card, REV2)
    const waiting = (await listChanges(t.home, 'helperbot')).filter(r => r.generalizes && r.state === 'queued')
    expect(waiting.length).toBe(1)
    const row = reviewRows(await listChanges(t.home, 'helperbot'), true, {}).find(r => r.generalizes)!
    expect(row.generalizes!.before).toContain('PR 42')
    expect(row.generalizes).toMatchObject({ rev: 2 })
    expect(row.generalizes!.asks!.length).toBe(2)
    expect(row.generalizes!.earlier!.length).toBe(1)
    expect((await readChange(t.home, 'helperbot', n.id))!.state).toBe('accepted')
  })

  test('while the Host works the row says so, a second request and Accept are refused', async () => {
    const t = await setup()
    const n = await t.note()
    const { rwId } = await twoRevisions(t, n)
    const rows = reviewRows(await listChanges(t.home, 'helperbot'), true, await readPending(t.home, 'helperbot'))
    expect(rows.find(r => r.id === rwId)!.generalizing).toBeDefined()
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${rwId}/generalize-revise`, { bot: 'helperbot', ask: 'again' })).status).toBe(409)
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${rwId}/accept`, { bot: 'helperbot' })).status).toBe(409)
  })

  test('accept applies the LATEST revision; the note file holds it', async () => {
    const t = await setup()
    const n = await t.note()
    const { rwId, rev } = await twoRevisions(t, n)
    await result(t, n.id, rev.body.card, REV2)
    const acc = await t.call(OWNER, 'POST', `/api/brain-changes/${rwId}/accept`, { bot: 'helperbot' })
    expect(acc.status).toBe(200)
    const file = await t.memory('prepush-stray-files')
    expect(file).toContain(REV2)
    expect(file).not.toContain(REV1)
  })

  test('decline drops the whole thread, keeps the original and closes both cards', async () => {
    const t = await setup()
    const n = await t.note()
    const { rwId, first, rev } = await twoRevisions(t, n)
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${rwId}/decline`, { bot: 'helperbot' })).status).toBe(200)
    expect(await readChange(t.home, 'helperbot', rwId)).toBeNull()
    expect((await readChange(t.home, 'helperbot', n.id))!.state).toBe('accepted')
    expect(await t.memory('prepush-stray-files')).toContain('PR 42')
    expect(Object.keys(await readPending(t.home, 'helperbot'))).toEqual([])
    const board = await loadBoard(t.mDir, 'maintainer')
    const last = board.statuses[board.statuses.length - 1]
    for (const c of [first.card, rev.body.card]) expect(board.tasks.find(x => x.id === c)!.status).toBe(last!)
  })

  test('only the owner\'s dashboard session; an unknown id or an empty request is refused', async () => {
    const t = await setup()
    const n = await t.note()
    const first = await t.answer(n.id, REV1)
    const rwId = first.body.change.id as string
    const url = `/api/brain-changes/${rwId}/generalize-revise`
    expect((await t.call(AGENT, 'POST', url, { bot: 'helperbot', ask: 'x' })).status).toBe(403)
    expect((await t.call(OWNER, 'POST', url, { bot: 'helperbot', ask: '  ' })).status).toBe(400)
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${n.id}/generalize-revise`, { bot: 'helperbot', ask: 'x' })).status).toBe(404)
  })

  test('if the Host\'s card is closed unanswered, the marker is dropped and the rewrite stays as it was', async () => {
    const t = await setup()
    const n = await t.note()
    const { rwId, rev } = await twoRevisions(t, n)
    await changeBoard(t.mDir, { action: 'done', id: rev.body.card, why: 'gave up' }, new Date(NOW), HUMAN, { bot: 'maintainer', by: 'person' })
    const rows = (await t.call(OWNER, 'GET', '/api/brain-changes/review?bot=helperbot')).body.review as any[]
    const row = rows.find(r => r.id === rwId)
    expect(row.generalizing).toBeUndefined()
    expect(row.generalizes.rev).toBe(1)
    expect((await readChange(t.home, 'helperbot', rwId))!.content).toContain(REV1)
  })
})

describe('Request changes (POST /api/brain-changes/<id>/request-changes)', () => {
  const rc = (t: Awaited<ReturnType<typeof setup>>, id: string, body: object, headers?: Record<string, string | null>, ctx: unknown = OWNER) =>
    t.call(ctx, 'POST', `/api/brain-changes/${id}/request-changes`, { bot: 'helperbot', ...body }, headers)
  /** The mail the agent got from the dashboard about it. */
  const toldAgent = async (t: Awaited<ReturnType<typeof setup>>): Promise<string[]> =>
    (await readInbox(t.home, 'helperbot')).filter((m: any) => m.from === 'dashboard').map((m: any) => String(m.text ?? m.body ?? ''))
  const waiting = async (t: Awaited<ReturnType<typeof setup>>, id: string, p: Partial<ChangeRecord> = {}): Promise<ChangeRecord> => {
    const r = t.base(id, { name: 'stray-files', ...p })
    await saveChange(t.home, r)
    return r
  }

  test('only the owner\'s dashboard session (the same set as a rewrite\'s decline); a note is required', async () => {
    const t = await setup()
    const w = await waiting(t, 'c-000000d1')
    expect((await rc(t, w.id, { note: 'x' }, undefined, AGENT)).status).toBe(403)
    expect((await rc(t, w.id, { note: 'x' }, undefined, MEMBER)).status).toBe(403)
    expect((await rc(t, w.id, { note: 'x' }, undefined, REMOTE)).status).toBe(403)
    expect((await rc(t, w.id, { note: 'x' }, { origin: null })).status).toBe(403)
    expect((await rc(t, w.id, { note: 'x' }, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await rc(t, w.id, { note: '   ' })).status).toBe(400)
    expect((await rc(t, 'c-0000ffff', { note: 'x' })).status).toBe(404)
    expect((await readChange(t.home, 'helperbot', w.id))!.state).toBe('queued')
    expect(await toldAgent(t)).toEqual([])
  })

  test('a waiting note, asked to be simpler: the Host gets a card with the owner\'s note, the line waits, and the agent is told', async () => {
    const t = await setup()
    const w = await waiting(t, 'c-000000d2')
    const r = await rc(t, w.id, { note: 'Make it simpler and more general.', kind: 'rewrite' })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ ok: true, outcome: 'revising', told: ['agent'] })
    const card = (await loadBoard(t.mDir, 'maintainer')).tasks.find(c => c.id === r.body.card)!
    expect(card.description).toContain('What the owner asked: Make it simpler and more general.')
    const rec = (await readChange(t.home, 'helperbot', w.id))!
    expect(rec.state).toBe('queued')
    expect(rec.asked).toEqual([{ at: NOW, note: 'Make it simpler and more general.', kind: 'rewrite' }])
    const [mail] = await toldAgent(t)
    expect(mail).toContain(`Your owner asked for changes on your memory note 'stray-files' (${w.id}): Make it simpler and more general.`)
    expect(mail).toContain('The Host is writing a new version')
    expect(mail).toContain('Take this as guidance on what you should and should not learn or do.')
    // The Host's answer comes back as a rewrite on the same line, for Accept or Request changes again.
    const ans = await t.call(AGENT, 'POST', `/api/brain-changes/${w.id}/generalize-result`, { bot: 'helperbot', card: r.body.card, nonce: await t.nonceOf(r.body.card), text: 'Check for stray files before pushing.' })
    expect(ans.status).toBe(200)
    expect(ans.body.change.generalizes.of).toBe(w.id)
  })

  test('"we don\'t need this": declined with the owner\'s note as the reason, the agent told, the feed shows it on the declined row', async () => {
    const t = await setup()
    const w = await waiting(t, 'c-000000d3')
    const note = "We don't need this. A rule already covers it."
    const r = await rc(t, w.id, { note, kind: 'not-needed' })
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ outcome: 'declined' })
    expect(r.body.told).toContain('agent')
    expect((await readChange(t.home, 'helperbot', w.id))).toMatchObject({ state: 'declined', reason: note, asked: [{ note, kind: 'not-needed' }] })
    const [mail] = await toldAgent(t)
    expect(mail).toContain("We don't need this. A rule already covers it.")
    expect(mail).toContain('it is declined')
    const rows = feedRows({ agent: 'helperbot', records: await listChanges(t.home, 'helperbot'), learned: [], ownEdits: [], dreams: [], board: [] })
    expect(rows.filter(x => x.change === 'declined')).toEqual([expect.objectContaining({ why: note })])
    expect(rows.filter(x => x.change === 'asked')).toEqual([])
    // A second answer on a declined change is refused.
    expect((await rc(t, w.id, { note: 'again' })).status).toBe(409)
  })

  test('a skill cannot go to the Host: a rewrite request declines it with the note, and the agent proposes again', async () => {
    const t = await setup()
    const w = await waiting(t, 'c-000000d4', { kind: 'skill', name: 'tidy-repo', content: '---\nname: tidy-repo\ndescription: Use when tidying\n---\n\nSteps.\n' })
    const r = await rc(t, w.id, { note: 'Make it simpler and more general.' })
    expect(r.body).toMatchObject({ outcome: 'declined' })
    expect((await readChange(t.home, 'helperbot', w.id))!.state).toBe('declined')
    expect((await toldAgent(t))[0]).toContain('propose it again only in the form they asked for')
    expect((await loadBoard(t.mDir, 'maintainer')).tasks).toEqual([])
  })

  test('no Host on this computer: the same, declined with the note', async () => {
    const t = await setup({ maintainer: false })
    const w = await waiting(t, 'c-000000d5')
    expect((await rc(t, w.id, { note: 'Shorter.' })).body).toMatchObject({ outcome: 'declined' })
    expect((await readChange(t.home, 'helperbot', w.id))).toMatchObject({ state: 'declined', reason: 'Shorter.' })
  })

  test('a proposal from an instance: that instance is mailed the same note too', async () => {
    const t = await setup()
    const w = await waiting(t, 'c-000000d6', { source: 'instance:i-0000abcd' })
    const r = await rc(t, w.id, { note: "We don't need this.", kind: 'not-needed' })
    expect(r.body.told).toEqual(['agent', 'instance'])
    const inst = await readInbox(t.home, 'helperbot+i-0000abcd')
    expect(JSON.stringify(inst)).toContain('Take this as guidance')
  })

  test('on a waiting rewrite: a new revision; Keep the original; We don\'t need this takes the line back', async () => {
    const t = await setup()
    const n = await t.note()
    const first = await t.answer(n.id, 'Check the repo for stray files before pushing.')
    const rwId = first.body.change.id as string
    // Another version: the same card comes back.
    const again = await rc(t, rwId, { note: 'Mention git status.' })
    expect(again.body).toMatchObject({ outcome: 'revising' })
    expect((await readPending(t.home, 'helperbot'))[n.id]!.revise).toBe(rwId)
    // The note is kept on the agent's own line (the rewrite is the Host's), so the feed shows it.
    expect((await readChange(t.home, 'helperbot', n.id))!.asked).toEqual([{ at: NOW, note: 'Mention git status.', kind: 'rewrite' }])
    const rows = feedRows({ agent: 'helperbot', records: await listChanges(t.home, 'helperbot'), learned: [], ownEdits: [], dreams: [], board: [] })
    expect(rows.find(x => x.change === 'asked')).toMatchObject({ why: 'Mention git status.' })
    // While the Host works, another request is refused.
    expect((await rc(t, rwId, { note: 'x' })).status).toBe(409)

    const t2 = await setup()
    const n2 = await t2.note()
    const rw2 = (await t2.answer(n2.id, 'Shorter text.')).body.change.id as string
    const keep = await rc(t2, rw2, { note: 'Keep the original.', kind: 'keep-original' })
    expect(keep.body).toMatchObject({ outcome: 'kept-original' })
    expect(await readChange(t2.home, 'helperbot', rw2)).toBeNull()
    expect((await readChange(t2.home, 'helperbot', n2.id))!.state).toBe('accepted')
    expect(await t2.memory('prepush-stray-files')).toContain('PR 42')
    expect((await toldAgent(t2))[0]).toContain('kept the original wording')

    const t3 = await setup()
    const n3 = await t3.note()
    const rw3 = (await t3.answer(n3.id, 'Shorter text.')).body.change.id as string
    const drop = await rc(t3, rw3, { note: "We don't need this. It was a one-off.", kind: 'not-needed' })
    expect(drop.body).toMatchObject({ outcome: 'declined' })
    expect(await readChange(t3.home, 'helperbot', rw3)).toBeNull()
    expect((await readChange(t3.home, 'helperbot', n3.id))!.flagged).toMatchObject({ reason: "We don't need this. It was a one-off." })
    expect((await toldAgent(t3))[0]).toContain("It was a one-off")
  })

  test('the note is cleaned and capped; a secret in it is refused', async () => {
    const t = await setup()
    const w = await waiting(t, 'c-000000d7')
    const r = await rc(t, w.id, { note: `Shorter\u0007 please ${'x'.repeat(600)}`, kind: 'not-needed' })
    const rec = (await readChange(t.home, 'helperbot', w.id))!
    expect(r.status).toBe(200)
    expect(rec.reason).not.toContain('\u0007')
    expect(rec.reason!.length).toBeLessThanOrEqual(500)
    const w2 = await waiting(t, 'c-000000d8')
    expect((await rc(t, w2.id, { note: 'use ghp_' + 'a'.repeat(36) })).status).toBe(422)
  })
})
