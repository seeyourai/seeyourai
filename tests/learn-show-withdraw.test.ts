// `seeyourai learn` refuses a mistyped command, shows one change, and withdraws an agent's own queued proposal
// (brain-care/learn-cli.ts, learn-chat.ts, changes-routes.ts, brain/teach.ts), and the dashboard shows a withdrawn one as such.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { createJobMail } from '../src/workers/job-mail.ts'
import { brainChangeRoutes } from '../src/brain-care/changes-routes.ts'
import { runLearnCli } from '../src/brain-care/learn-cli.ts'
import { learnFromChat } from '../src/brain-care/learn-chat.ts'
import { learningEvents, learningFeedEvents } from '../src/brain-care/learning-feed.ts'
import { listChanges, readChange, saveChange, type ChangeRecord } from '../src/brain/brain-changes.ts'
import { commandLike, readGrowth, sha256 } from '../src/brain/teach.ts'
import { newVersion } from '../src/brain/new-version.ts'
import { reviewRows } from '../src/brain/learning-review.ts'
import { feedRows } from '../src/lib/bot/home-feed.ts'
import { rowWords } from '../src/ui/home-feed.ts'
import { sentenceOf } from '../src/ui/board-timeline.ts'
import { scopeAllows } from '../src/access/scope-policy.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const OWNER = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as never
const AGENT = { access: 'full', via: 'loopback' } as never
const NOW = 1_800_000_000_000

async function setup() {
  const home = await mkdtemp(join(tmpdir(), 'syai-withdraw-'))
  temps.push(home)
  await mkdir(join(home, 'bots'), { recursive: true })
  const dirs: Record<string, string> = {}
  for (const name of ['helperbot', 'otherbot']) {
    const dir = join(home, 'brains', name)
    dirs[name] = dir
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'CLAUDE.md'), `# ${name}\n\nBe brief.\n`)
    await writeFile(join(home, 'bots', `${name}.env`), `BOT_DIR=${dir}\nBOT_CMD=true\nBOT_LEARN_AUTO=off\n`)
  }
  const jobs = createJobService({ home, authDirPath: authDir(home), now: () => NOW, botDir: async b => dirs[b] ?? null, localEnabled: async () => true, mail: createJobMail({ home, botsDir: join(home, 'bots') }), log: () => {} })
  const call = async (ctx: unknown, method: string, path: string, body?: unknown) => {
    const url = new URL(`http://127.0.0.1:4300${path}`)
    const h = new Headers({ 'content-type': 'application/json', host: '127.0.0.1:4300', origin: 'http://127.0.0.1:4300', 'sec-fetch-site': 'same-origin' })
    const req = new Request(url.href, { method, headers: h, ...(body ? { body: JSON.stringify(body) } : {}) })
    const res = await brainChangeRoutes(req, url, ctx as never, { botsDir: join(home, 'bots'), seeyouraiHome: home, jobs, now: () => NOW, log: () => {}, fromInstance: async () => false })
    return { status: res.status, body: await res.json() as Record<string, any> }
  }
  const propose = async (rule: string, ctx: unknown = AGENT, bot = 'helperbot') => {
    const r = await call(ctx, 'POST', '/api/brain-changes/learn', { bot, rule, why: 'it keeps happening' })
    expect(r.status).toBe(200)
    return r.body.change.id as string
  }
  // The CLI as an agent runs it: its fetch reaches the real route, as the agent at this computer.
  const cli = async (args: string[], bot = 'helperbot', ctx: unknown = AGENT) => {
    const out: string[] = []
    const d = { home, port: 1, env: { BOT_NAME: bot }, cwd: home, write: (s: string) => { out.push(s) }, owner: async () => 'ours', fetch: async (u: string, init: RequestInit) => {
      const url = new URL(u)
      const r = await call(ctx, init.method ?? 'GET', url.pathname + url.search, init.body ? JSON.parse(String(init.body)) : undefined)
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } })
    } } as never
    const code = await runLearnCli(args, d)
    return { code, out: out.join('') }
  }
  const queue = async (bot = 'helperbot') => listChanges(home, bot)
  return { home, dirs, call, propose, cli, queue }
}

describe('a mistyped command is not a rule', () => {
  test('commandLike: one word and an id, or a command word then an id; a rule that mentions an id is a rule', () => {
    expect(commandLike('show c-1234abcd')).toBe('show c-1234abcd')
    expect(commandLike('c-1234abcd please')).toBe('c-1234abcd please')
    expect(commandLike('c-1234abcd')).toBe('c-1234abcd')
    expect(commandLike('frobnicate c-1234abcd')).toBe('frobnicate c-1234abcd')
    expect(commandLike('Withdraw c-1234abcd now please')).toBe('Withdraw c-1234abcd')
    expect(commandLike('  status   c-1234abcd  ')).toBe('status c-1234abcd')
    expect(commandLike('Never reopen c-1234abcd without asking the owner')).toBeNull()
    expect(commandLike('remember c-1234abcd is the old build')).toBeNull()
    expect(commandLike('Always answer in one line')).toBeNull()
    expect(commandLike('show the diff first')).toBeNull()
    expect(commandLike('show c-1234')).toBeNull()
  })

  test('`learn show c-…` with a mistyped verb is refused on the command line, names the commands, and files nothing', async () => {
    const t = await setup()
    for (const args of [['shwo', 'c-1234abcd'], ['cancel', 'c-1234abcd', 'please'], ['c-1234abcd']]) {
      const r = await t.cli(args)
      expect(r.code).toBe(1)
      expect(r.out).toContain('is not a learn command')
      for (const verb of ['learn show <c-id>', 'learn withdraw <c-id>', 'learn undo <c-id>', 'learn history']) expect(r.out).toContain(verb)
    }
    expect(await t.queue()).toEqual([])
  })

  test('the server refuses it too (a caller that skips the CLI), and a rule naming an id still goes through', async () => {
    const t = await setup()
    const r = await t.call(AGENT, 'POST', '/api/brain-changes/learn', { bot: 'helperbot', rule: 'show c-1234abcd' })
    expect(r.status).toBe(400)
    expect(r.body.error).toContain('reads as a command, not a rule')
    expect(await t.queue()).toEqual([])
    const ok = await t.cli(['Never', 'reopen', 'c-1234abcd', 'without', 'asking'])
    expect(ok.code).toBe(0)
    expect((await t.queue()).map(c => c.content)).toEqual(['Never reopen c-1234abcd without asking'])
  })

  test('/learn show c-… in chat says what can be typed and makes no card', async () => {
    const t = await setup()
    const made = (await learnFromChat(t.home, 'helperbot', '/learn show c-1234abcd', join(t.home, 'bots')))!
    expect(made.id).toBe('none')
    expect(made.card).toContain('/learn <rule>')
    expect(made.card).toContain('/learn undo <c-id>')
    expect(await t.queue()).toEqual([])
  })
})

describe('a rule of one word', () => {
  test('is refused by the CLI, with or without --said and --why, and says what to type', async () => {
    const t = await setup()
    for (const args of [['ls'], ['help'], ['concise'], ['- list.'], ['list', '--why', 'it helps'], ['list', '--said', 'list'], ['  careful  ']]) {
      const r = await t.cli(args)
      expect(r.code).toBe(1)
      expect(r.out).toContain('one word, not a rule')
      expect(r.out).toContain('seeyourai learn "always ..."')
      expect(r.out).toContain('seeyourai learn list')
    }
    expect(await t.queue()).toEqual([])
  })

  test('is refused by the server, from /learn in chat and as a new version of a waiting rule', async () => {
    const t = await setup()
    const r = await t.call(AGENT, 'POST', '/api/brain-changes/learn', { bot: 'helperbot', rule: 'list' })
    expect(r.status).toBe(400)
    expect(r.body.error).toContain('one word, not a rule')
    const chat = (await learnFromChat(t.home, 'helperbot', '/learn list', join(t.home, 'bots')))!
    expect(chat.id).toBe('none')
    expect(chat.card).toContain('one word, not a rule')
    expect(await t.queue()).toEqual([])
    const id = await t.propose('Always run the tests first')
    const rec = (await readChange(t.home, 'helperbot', id))!
    await expect(newVersion(rec, { home: t.home, agentDir: t.dirs.helperbot!, text: 'list', now: NOW })).rejects.toThrow('one word, not a rule')
    expect((await t.queue()).map(c => c.content)).toEqual(['Always run the tests first'])
  })

  test('two words are a rule, and so is a sentence in a script without spaces', async () => {
    const t = await setup()
    for (const rule of ['Be brief', 'list risks', '回答は短くしてください']) await t.propose(rule)
    expect((await t.queue()).map(c => c.content).sort()).toEqual(['Be brief', 'list risks', '回答は短くしてください'].sort())
  })
})

describe('learn list', () => {
  test('says when there is nothing, and files nothing', async () => {
    const t = await setup()
    const r = await t.cli(['list'])
    expect(r).toEqual({ code: 0, out: 'helperbot has no rules from learn, and no proposals waiting\n' })
    expect(await t.queue()).toEqual([])
  })

  test('prints the rules in force from learn and what waits, one line each with its id', async () => {
    const t = await setup()
    const file = join(t.dirs.helperbot!, 'CLAUDE.md')
    await writeFile(file, '# helperbot\n\n## Taught\n\n- Written by hand\n')
    const accept = async (id: string) => {
      const rec = (await readChange(t.home, 'helperbot', id))!
      const r = await t.call(OWNER, 'POST', `/api/brain-changes/${id}/accept`, { bot: 'helperbot', contentHash: sha256(rec.content), fileHash: rec.fileHash })
      expect(r.status).toBe(200)
    }
    const kept = await t.propose('Always run the tests first')
    await accept(kept)
    const undone = await t.propose('Answer in one line')
    await accept(undone)
    const undo = await t.call(AGENT, 'POST', '/api/brain-changes/learn', { bot: 'helperbot', undo: undone })
    await accept(undo.body.change.id as string)
    const waits = await t.propose('Say what you did not check')
    const gone = await t.propose('Never mind this one')
    await t.call(AGENT, 'POST', `/api/brain-changes/${gone}/withdraw`, { bot: 'helperbot' })
    const want = `${kept}  in force  Always run the tests first\n${waits}  waiting   Say what you did not check\n`
    expect(await t.cli(['list'])).toEqual({ code: 0, out: want })
    // Another agent's, named.
    expect((await t.cli(['list', '--agent', 'helperbot'], 'otherbot')).out).toBe(want)
    expect((await t.cli(['list'], 'otherbot')).out).toContain('otherbot has no rules')
    // The accepted record is pruned after a while: the growth log still has its id.
    await rm(join(t.home, 'data', 'helperbot', 'changes', `${kept}.json`), { force: true })
    await listChanges(t.home, 'helperbot', NOW + 40 * 86_400_000)
    expect((await t.cli(['list'])).out).toContain(`${kept}  in force`)
  })

  test('a rule that starts with the word list is still a rule', async () => {
    const t = await setup()
    expect((await t.cli(['list', 'the', 'risks', 'first'])).code).toBe(0)
    expect((await t.queue()).map(c => c.content)).toEqual(['list the risks first'])
  })
})

describe('learn show', () => {
  test('prints state, text, why, who proposed it and when; a bad id is a usage error', async () => {
    const t = await setup()
    const id = await t.propose('Always run the tests first')
    const r = await t.cli(['show', id])
    expect(r.code).toBe(0)
    expect(r.out).toContain(`change:       ${id}`)
    expect(r.out).toContain('state:        queued')
    expect(r.out).toContain('text:         Always run the tests first')
    expect(r.out).toContain('why:          it keeps happening')
    expect(r.out).toContain('proposed by:  agent:helperbot')
    expect(r.out).toContain('proposed:     2027-01-15 08:00 UTC')
    const bad = await t.cli(['show', 'nonsense'])
    expect(bad.code).toBe(1)
    expect(bad.out).toContain('learn show <c-id>')
    expect((await t.cli(['show', 'c-00000000'])).code).toBe(1)
  })

  test('control characters in a stored record do not reach the terminal', async () => {
    const t = await setup()
    const rec: ChangeRecord = { id: 'c-0000abcd', agent: 'helperbot', kind: 'instructions', name: 'taught', op: 'add', content: 'be\u001b[2J kind', base: 'unknown', source: 'agent:helperbot', worker: 'local', createdAt: NOW, state: 'queued', trust: 'trusted', why: 'x\ry' }
    await saveChange(t.home, rec)
    const r = await t.cli(['show', rec.id])
    expect(r.out.replace(/\n/g, '')).not.toMatch(/[\u0000-\u001f\u007f]/)
  })
})

describe('learn withdraw', () => {
  test('the agent withdraws its own queued proposal: kept as withdrawn, logged, gone from what waits on the owner', async () => {
    const t = await setup()
    const id = await t.propose('Always run the tests first')
    const r = await t.cli(['withdraw', id])
    expect(r.code).toBe(0)
    expect(r.out).toContain(`withdrew ${id}`)
    const rec = (await readChange(t.home, 'helperbot', id))!
    expect(rec).toMatchObject({ state: 'withdrawn', withdrawnBy: 'agent:helperbot', decidedAt: NOW, content: 'Always run the tests first', why: 'it keeps happening' })
    expect((await readGrowth(t.home, 'helperbot')).map(e => `${e.change}:${e.event}:${e.by ?? ''}`)).toEqual([`${id}:proposed:`, `${id}:withdrawn:agent:helperbot`])
    expect(reviewRows(await t.queue(), true)).toEqual([])
    expect(await readFile(join(t.dirs.helperbot!, 'CLAUDE.md'), 'utf8')).toBe('# helperbot\n\nBe brief.\n')
    expect((await t.cli(['show', id])).out).toContain('withdrawn by: agent:helperbot')
    // Once withdrawn it cannot be withdrawn again, accepted, or declined.
    expect((await t.cli(['withdraw', id])).out).toContain('is withdrawn: only a queued proposal can be withdrawn')
    const accepted = await t.call(OWNER, 'POST', `/api/brain-changes/${id}/accept`, { bot: 'helperbot', contentHash: sha256(rec.content), fileHash: rec.fileHash })
    expect(accepted.status).toBe(409)
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${id}/decline`, { bot: 'helperbot', reason: 'no' })).status).toBe(409)
    expect((await readChange(t.home, 'helperbot', id))!.state).toBe('withdrawn')
  })

  test('an accepted change cannot be withdrawn, and stays accepted and in the file', async () => {
    const t = await setup()
    const id = await t.propose('Always run the tests first')
    const rec = (await readChange(t.home, 'helperbot', id))!
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${id}/accept`, { bot: 'helperbot', contentHash: sha256(rec.content), fileHash: rec.fileHash })).status).toBe(200)
    const before = await readFile(join(t.home, 'data', 'helperbot', 'brain-changes', `${id}.json`), 'utf8')
    const r = await t.cli(['withdraw', id])
    expect(r.code).toBe(1)
    expect(r.out).toContain('is accepted: only a queued proposal can be withdrawn')
    expect(r.out).toContain(`learn undo ${id}`)
    expect((await t.call(OWNER, 'POST', `/api/brain-changes/${id}/withdraw`, { bot: 'helperbot' })).status).toBe(409)
    expect(await readFile(join(t.home, 'data', 'helperbot', 'brain-changes', `${id}.json`), 'utf8')).toBe(before)
    expect(await readFile(join(t.dirs.helperbot!, 'CLAUDE.md'), 'utf8')).toContain('- Always run the tests first')
  })

  test("not another agent's, not the owner's, not a job's; the owner may withdraw any queued rule", async () => {
    const t = await setup()
    const mine = await t.propose('Always run the tests first')
    // otherbot names itself: helperbot's change is not in its queue.
    const other = await t.cli(['withdraw', mine], 'otherbot')
    expect(other.code).toBe(1)
    expect(other.out).toContain(`no change ${mine} for otherbot`)
    // A record in helperbot's queue that another agent proposed, the owner's /learn proposal, and a job's note.
    const base = { agent: 'helperbot', name: 'taught', op: 'add' as const, base: 'unknown', worker: 'local', createdAt: NOW, state: 'queued' as const, trust: 'trusted' as const }
    await saveChange(t.home, { ...base, id: 'c-0000aaaa', kind: 'instructions', content: 'rule from elsewhere', source: 'agent:otherbot' })
    const owners = await t.propose('Be kinder', OWNER)
    await saveChange(t.home, { ...base, id: 'c-0000bbbb', kind: 'note', name: 'a-note', content: 'note text', source: 'job:j-1' })
    for (const id of ['c-0000aaaa', owners]) {
      const r = await t.call(AGENT, 'POST', `/api/brain-changes/${id}/withdraw`, { bot: 'helperbot' })
      expect(r.status).toBe(403)
      expect((await readChange(t.home, 'helperbot', id))!.state).toBe('queued')
    }
    expect((await t.call(AGENT, 'POST', '/api/brain-changes/c-0000bbbb/withdraw', { bot: 'helperbot' })).status).toBe(400)
    expect((await readChange(t.home, 'helperbot', mine))!.state).toBe('queued')
    // The owner's session may take back any queued rule.
    const byOwner = await t.call(OWNER, 'POST', `/api/brain-changes/${owners}/withdraw`, { bot: 'helperbot' })
    expect(byOwner.status).toBe(200)
    expect(byOwner.body.change).toMatchObject({ state: 'withdrawn', withdrawnBy: 'owner' })
    expect((await t.call(OWNER, 'POST', '/api/brain-changes/c-0000aaaa/withdraw', { bot: 'helperbot' })).status).toBe(200)
  })

  test('a caller that is not the owner and not at this computer is refused; an instance is refused; GET is refused', async () => {
    const t = await setup()
    const id = await t.propose('Always run the tests first')
    expect((await t.call({ access: 'full', via: 'tailnet' }, 'POST', `/api/brain-changes/${id}/withdraw`, { bot: 'helperbot' })).status).toBe(403)
    expect((await t.call(AGENT, 'GET', `/api/brain-changes/${id}/withdraw?bot=helperbot`)).status).toBe(405)
    const url = new URL(`http://127.0.0.1:4300/api/brain-changes/${id}/withdraw`)
    const req = new Request(url.href, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bot: 'helperbot' }) })
    const jobs = createJobService({ home: t.home, authDirPath: authDir(t.home), now: () => NOW, botDir: async () => t.dirs.helperbot!, localEnabled: async () => true, mail: createJobMail({ home: t.home, botsDir: join(t.home, 'bots') }), log: () => {} })
    const res = await brainChangeRoutes(req, url, AGENT, { botsDir: join(t.home, 'bots'), seeyouraiHome: t.home, jobs, now: () => NOW, log: () => {}, fromInstance: async () => true })
    expect(res.status).toBe(403)
    expect((await readChange(t.home, 'helperbot', id))!.state).toBe('queued')
  })

  test('a withdrawn undo does not block a new undo of the same change', async () => {
    const t = await setup()
    const id = await t.propose('Always run the tests first')
    const rec = (await readChange(t.home, 'helperbot', id))!
    await t.call(OWNER, 'POST', `/api/brain-changes/${id}/accept`, { bot: 'helperbot', contentHash: sha256(rec.content), fileHash: rec.fileHash })
    const u = (await t.call(AGENT, 'POST', `/api/brain-changes/${id}/undo`, { bot: 'helperbot' })).body.change.id as string
    expect((await t.cli(['withdraw', u])).code).toBe(0)
    expect((await t.call(AGENT, 'POST', `/api/brain-changes/${id}/undo`, { bot: 'helperbot' })).status).toBe(200)
  })

  test('the scope rule: only an Owner device session reaches the route', () => {
    const p = new URL('http://127.0.0.1:4300/api/brain-changes/c-0123abcd/withdraw')
    expect(scopeAllows('owner', 'POST', p.pathname)).toBe(true)
    for (const s of ['full', 'no-terminal', 'chat'] as const) expect(scopeAllows(s, 'POST', p.pathname)).toBe(false)
  })
})

describe('the dashboard shows a withdrawn proposal as withdrawn', () => {
  test('home feed, Day by day and the activity feed say withdrawn, never waiting', async () => {
    const t = await setup()
    const id = await t.propose('Always run the tests first')
    await t.cli(['withdraw', id])
    const records = await t.queue()
    const rows = feedRows({ agent: 'helperbot', records, learned: [], ownEdits: [], dreams: [], board: [] })
    expect(rows.map(r => r.change)).toEqual(['withdrawn'])
    const words = rowWords(rows[0]!)
    expect(words.lead).toBe('Withdrawn')
    expect(words.meta).toContain('Taken back by the agent')
    expect(JSON.stringify(words)).not.toMatch(/Waiting/)
    const feed = await learningFeedEvents(t.home, 'helperbot')
    expect(feed.map(e => e.change)).toEqual(['withdrawn'])
    expect(sentenceOf(feed[0]!).lead).toContain('Withdrawn')
    const act = await learningEvents(t.home, 'helperbot')
    expect(act.filter(e => e.kind === 'learning').map(e => e.change)).toEqual(['withdrawn'])
  })
})
