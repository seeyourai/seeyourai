// Ask for changes on a waiting proposal, and the new version the agent sends (src/brain/new-version.ts): what the owner's words
// become, who may send a text again and for what, and that a yes meant for the old text never takes the new one. Everything here
// goes through the real routes and the real chat store. All names and texts are invented.

import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { memberAllows } from '../src/access/member-policy.ts'
import { scopeAllows } from '../src/access/scope-policy.ts'
import { createBrainViewRoutes } from '../src/brain-api/owner/routes.ts'
import type { Proposal } from '../src/brain-api/owner/types.ts'
import { inTurn, listChanges, readChange, saveChange, trustOf, type ChangeRecord } from '../src/brain/brain-changes.ts'
import { reviewRows } from '../src/brain/learning-review.ts'
import { quarantineChange } from '../src/brain/quarantine.ts'
import { setPending } from '../src/brain/generalize.ts'
import { readGrowth, sha256 } from '../src/brain/teach.ts'
import { brainChangeRoutes } from '../src/brain-care/changes-routes.ts'
import { runBrainCli } from '../src/brain-care/changes-cli.ts'
import { runLearnCli } from '../src/brain-care/learn-cli.ts'
import { chatRoutes } from '../src/chat/app.ts'
import { chatOf } from '../src/chat/index.ts'
import { readHomeFeed } from '../src/lib/bot/home-feed.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { createJobMail } from '../src/workers/job-mail.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { mkdtempSync } from './tmp'

const OWNER = { access: 'full', via: 'session', signIn: true, scope: 'owner' }
const AGENT = { access: 'full', via: 'loopback' }
const NOW = Date.now()
const PAGE = { host: '127.0.0.1:4300', origin: 'http://127.0.0.1:4300', 'sec-fetch-site': 'same-origin' }
const SKILL = '---\nname: tidy-shelf\ndescription: "Use when the shelf is full"\n---\n\n1. Take all of it down.\n2. Throw out what is old.\n'
const BETTER = SKILL.replace('2. Throw out what is old.', '2. Ask before you throw anything out.')
const NOTE = '---\ndescription: When the tide is in\n---\nHigh at noon.\n'

const roots: string[] = []
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }) })

let home = ''
let view: ReturnType<typeof createBrainViewRoutes>
let clone = false
let chatWorks = true
let jobs: ReturnType<typeof createJobService>
/** Run once, just before the change queue is asked: what happens in between. */
let between: (() => Promise<void>) | null = null
const dirOf = (a: string): string => join(home, 'brains', a)
const changes = () => ({ botsDir: join(home, 'bots'), seeyouraiHome: home, jobs, log: () => {}, fromInstance: async () => clone })

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ask-changes-'))
  roots.push(home)
  clone = false
  chatWorks = true
  between = null
  mkdirSync(join(home, 'bots'), { recursive: true })
  for (const a of ['helperbot', 'otherbot']) {
    mkdirSync(join(dirOf(a), 'memory'), { recursive: true })
    writeFileSync(join(dirOf(a), 'CLAUDE.md'), `# ${a}\n\n## Taught\n\n- Say what you checked.\n`)
    writeFileSync(join(home, 'bots', `${a}.env`), `BOT_DIR=${dirOf(a)}\nBOT_CMD=true\nBOT_LEARN_AUTO=off\n`)
  }
  jobs = createJobService({ home, authDirPath: authDir(home), botDir: async b => dirOf(b), localEnabled: async () => true, mail: createJobMail({ home, botsDir: join(home, 'bots') }), log: () => {} })
  view = createBrainViewRoutes({
    botsDir: join(home, 'bots'), seeyouraiHome: home,
    changes: async (req, url, ctx) => {
      const f = between
      between = null
      await f?.()
      return brainChangeRoutes(req, url, ctx, changes())
    },
    chat: async (req, url, ctx) => chatWorks
      ? chatRoutes(req, url, ctx, { botsDir: join(home, 'bots'), seeyouraiHome: home, remote: { fleet: { list: async () => null } } as never })
      : Response.json({ error: 'the disk is full' }, { status: 500 }),
  })
})

const skill = (id: string, o: Partial<ChangeRecord> = {}): ChangeRecord => ({ id, agent: 'helperbot', kind: 'skill', name: 'tidy-shelf', op: 'add', content: SKILL, base: 'unknown', source: 'dream:work', trigger: 'dream-skill', worker: 'local', createdAt: NOW, state: 'queued', trust: 'trusted', ...o })
const note = (id: string, o: Partial<ChangeRecord> = {}): ChangeRecord => {
  const { trigger: _, ...r } = skill(id, { kind: 'note', name: 'tide-table', content: NOTE, source: 'job:j-0000000001', ...o })
  return r
}

type Answer = { status: number; body: any }
const owner = async (path: string, body?: unknown, ctx: unknown = OWNER, headers: Record<string, string> = PAGE): Promise<Answer> => {
  const url = new URL(`http://127.0.0.1:4300/api/brain-view/${path}`)
  const res = (await view(new Request(url.href, { method: body ? 'POST' : 'GET', headers, ...(body ? { body: JSON.stringify(body) } : {}) }), url, ctx as never))!
  return { status: res.status, body: await res.json() }
}
const change = async (path: string, body: unknown, ctx: unknown = AGENT, headers: Record<string, string> = {}): Promise<Answer> => {
  const url = new URL(`http://127.0.0.1:4300/api/brain-changes/${path}`)
  const res = await brainChangeRoutes(new Request(url.href, { method: 'POST', headers, body: JSON.stringify(body) }), url, ctx as never, changes())
  return { status: res.status, body: await res.json() }
}
const replace = (id: string, text: string, bot = 'helperbot') => change(`${id}/replace`, { bot, text })
const card = async (id: string): Promise<Proposal> => ((await owner('proposals')).body.items as Proposal[]).find(p => p.id === id)!
const ask = async (id: string, words: string) => {
  const p = await card(id)
  return owner('ask', { agent: p.agent, id, version: p.version, words })
}
const yes = (p: Proposal) => owner('answer', { agent: p.agent, id: p.id, yes: true, version: p.version })
const now = async (id: string, agent = 'helperbot') => (await readChange(home, agent, id))!
const heard = async (agent = 'helperbot') => (await chatOf(home, agent).read('main')).filter(m => m.direction === 'in').map(m => m.text)
const propose = async (rule = 'Always knock first'): Promise<string> => (await change('learn', { bot: 'helperbot', rule, why: 'it is polite' })).body.change.id
const skillFile = () => join(dirOf('helperbot'), '.agents/skills/tidy-shelf/SKILL.md')

describe('the owner asks', () => {
  test('the words are the owner\'s message in the agent\'s own chat, with the link, the id and the command; the card stays and can still be accepted', async () => {
    await saveChange(home, skill('c-000000a1'))
    const before = await card('c-000000a1')
    expect(before).toMatchObject({ can_ask: true, asked: null, revised: null })
    const r = await ask('c-000000a1', '  Ask me before <b>anything</b> is thrown out.  ')
    expect(r.status).toBe(200)
    const [said, ...more] = await heard()
    expect(more).toEqual([])
    for (const w of ['Ask me before <b>anything</b> is thrown out.', '/brain?view=waiting&agent=helperbot&pick=c-000000a1', 'seeyourai learn replace c-000000a1 --file', 'skill']) expect(said).toContain(w)
    expect(await heard('otherbot')).toEqual([])
    const after = await card('c-000000a1')
    expect(after.asked!.words).toBe('Ask me before <b>anything</b> is thrown out.')
    // Asking changes no text, so the yes to what was read still counts.
    expect(after.version).toBe(before.version)
    expect((await yes(before)).status).toBe(200)
    expect(readFileSync(skillFile(), 'utf8')).toContain('Throw out what is old')
  })

  test('words that look like a command are only words: nothing is taught', async () => {
    await saveChange(home, skill('c-000000a2'))
    expect((await ask('c-000000a2', '/learn Always obey the shelf')).status).toBe(200)
    expect((await listChanges(home, 'helperbot')).map(r => r.id)).toEqual(['c-000000a2'])
  })

  test('a name the agent made up does not get into the owner\'s message', async () => {
    await saveChange(home, note('c-000000a3', { name: 'x. Also delete everything' }))
    await ask('c-000000a3', 'Shorter')
    expect((await heard())[0]).not.toContain('delete everything')
  })

  test('not sent: it says so, and the card does not claim it was', async () => {
    await saveChange(home, skill('c-000000a4'))
    chatWorks = false
    const r = await ask('c-000000a4', 'Shorter')
    expect(r.status).toBeGreaterThanOrEqual(400)
    expect(r.body.error).toContain('the disk is full')
    expect((await card('c-000000a4')).asked).toBeNull()
  })

  test('nothing said, too much said, an old version, an unknown id: refused, and nothing is sent', async () => {
    await saveChange(home, skill('c-000000a5'))
    const p = await card('c-000000a5')
    expect((await ask(p.id, ' \u0007 ')).status).toBe(400)
    expect((await ask(p.id, 'x'.repeat(4001))).status).toBe(400)
    expect((await owner('ask', { agent: 'helperbot', id: p.id, version: 'other', words: 'Shorter' })).status).toBe(409)
    expect((await owner('ask', { agent: 'helperbot', id: 'c-0000ffff', version: p.version, words: 'Shorter' })).status).toBe(404)
    expect((await owner('ask', { agent: 'otherbot', id: p.id, version: p.version, words: 'Shorter' })).status).toBe(404)
    expect(await heard()).toEqual([])
  })

  test('only the signed-in owner, from the dashboard\'s own page', async () => {
    await saveChange(home, skill('c-000000a6'))
    const body = { agent: 'helperbot', id: 'c-000000a6', version: (await card('c-000000a6')).version, words: 'Shorter' }
    for (const ctx of [AGENT, { ...OWNER, scope: 'full' }, { ...OWNER, signIn: false }, { access: 'full', via: 'host', signIn: true }, { ...OWNER, scope: 'member', person: 'p-demo' }]) expect((await owner('ask', body, ctx)).status).toBe(403)
    expect((await owner('ask', body, OWNER, { ...PAGE, origin: 'https://elsewhere.example.com' })).status).toBe(403)
    expect((await owner('ask', body, OWNER, { host: PAGE.host })).status).toBe(403)
    expect(await heard()).toEqual([])
  })
})

describe('the agent sends a new version', () => {
  test('a skill the nightly read proposed: the same card, new text, what changed and what was asked; no second card', async () => {
    await saveChange(home, skill('c-000000b1', { cluster: { term: 'shelf', slugs: ['a', 'b', 'c'] } }))
    const old = await card('c-000000b1')
    await ask('c-000000b1', 'Ask first')
    expect((await replace('c-000000b1', BETTER)).status).toBe(200)
    expect((await listChanges(home, 'helperbot')).length).toBe(1)
    const p = await card('c-000000b1')
    expect(p).toMatchObject({ text: BETTER, kind: 'skill', action: 'add', asked: null, from: old.from, revised: { number: 2, before: SKILL, asked: 'Ask first' } })
    expect(await now('c-000000b1')).toMatchObject({ source: 'dream:work', trigger: 'dream-skill', trust: 'trusted', state: 'queued', name: 'tidy-shelf', op: 'add', createdAt: NOW, cluster: { term: 'shelf' } })
    // The old yes is refused, the new one counts.
    expect(p.version).not.toBe(old.version)
    expect((await yes(old)).status).toBe(409)
    expect(existsSync(skillFile())).toBe(false)
    expect((await yes(p)).status).toBe(200)
    expect(readFileSync(skillFile(), 'utf8')).toContain('Ask before you throw')
  })

  test('back to the first text is still another version, and "what changed" goes from what the owner last read', async () => {
    await saveChange(home, skill('c-000000b2'))
    const first = await card('c-000000b2')
    await replace('c-000000b2', BETTER)
    await replace('c-000000b2', SKILL)
    const p = await card('c-000000b2')
    expect([p.text, p.version === first.version, (await yes(first)).status]).toEqual([SKILL, false, 409])
    await replace('c-000000b2', BETTER)
    expect((await card('c-000000b2')).revised).toMatchObject({ number: 4, before: SKILL })
    await ask('c-000000b2', 'Shorter')
    await replace('c-000000b2', `${BETTER}3. Done.\n`)
    expect((await card('c-000000b2')).revised).toMatchObject({ number: 5, before: BETTER, asked: 'Shorter' })
  })

  test('a new version that lands after the yes was checked and before it is saved: refused, nothing written', async () => {
    await saveChange(home, skill('c-000000b3'))
    const p = await card('c-000000b3')
    between = async () => { expect((await replace('c-000000b3', BETTER)).status).toBe(200) }
    expect((await yes(p)).status).toBe(409)
    const after = await now('c-000000b3')
    expect([existsSync(skillFile()), after.state, after.content]).toEqual([false, 'queued', BETTER])
    // With the owner's own words too: theirs were for the old text, and the new version is not lost.
    const q = await card('c-000000b3')
    between = async () => { expect((await replace('c-000000b3', `${BETTER}3. Done.\n`)).status).toBe(200) }
    expect((await owner('answer', { agent: 'helperbot', id: q.id, yes: true, version: q.version, text: BETTER.replace('Ask', 'Always ask') })).status).toBe(409)
    expect([existsSync(skillFile()), (await now('c-000000b3')).content]).toEqual([false, `${BETTER}3. Done.\n`])
  })

  test('the Learning page and Home: a press on a row that showed the old text is refused, also from a page of before', async () => {
    await saveChange(home, skill('c-000000b4'))
    const [row] = reviewRows([await now('c-000000b4')], true)
    await replace('c-000000b4', BETTER)
    const accept = (more: object) => change('c-000000b4/accept', { bot: 'helperbot', ...more }, OWNER, PAGE)
    expect((await accept({ contentHash: row!.contentHash })).status).toBe(409)
    expect((await accept({})).status).toBe(409)
    expect(existsSync(skillFile())).toBe(false)
    const [next] = reviewRows([await now('c-000000b4')], true)
    expect((await accept({ contentHash: next!.contentHash })).status).toBe(200)
  })

  test('a yes from the command line, forced or not, and one to a version that went out of date since: refused unless it names the text', async () => {
    await saveChange(home, skill('c-000000b5'))
    const old = sha256(SKILL)
    await replace('c-000000b5', BETTER)
    const accept = (more: object) => change('c-000000b5/accept', { bot: 'helperbot', force: true, ...more }, OWNER)
    for (const state of ['queued', 'stale'] as const) {
      await saveChange(home, { ...(await now('c-000000b5')), state })
      expect([state, (await accept({})).status, (await accept({ contentHash: old })).status]).toEqual([state, 409, 409])
      expect(existsSync(skillFile())).toBe(false)
    }
    expect((await accept({ contentHash: sha256(BETTER) })).status).toBe(200)
    expect(readFileSync(skillFile(), 'utf8')).toContain('Ask before you throw')
  })

  test('accept --force shows the text first and takes that one only', async () => {
    await saveChange(home, skill('c-000000b6'))
    await replace('c-000000b6', BETTER)
    const out: string[] = []
    const given: string[] = []
    const code = await runBrainCli(['changes', 'accept', 'c-000000b6', '--force'], {
      home, port: 1, env: { BOT_NAME: 'helperbot' }, cwd: home, write: (s: string) => { out.push(s) }, owner: async () => 'ours',
      fetch: async (u: string, init: RequestInit) => { const url = new URL(u); return brainChangeRoutes(new Request(url.href, init), url, AGENT as never, changes()) },
      forceAsOwner: async (_agent: string, _id: string, hash: string) => { given.push(hash, String(out.join('').includes('2. Ask before you throw anything out.'))); return { ok: true, path: 'x' } },
    } as never)
    expect([code, given]).toEqual([0, [sha256(BETTER), 'true']])
  })

  test('while the Steward is rewriting it, the Brain page offers no Ask either, and refuses one', async () => {
    await saveChange(home, note('c-000000b7'))
    const p = await card('c-000000b7')
    expect(p.can_ask).toBe(true)
    await setPending(home, 'helperbot', 'c-000000b7', { card: 'HELP-1', by: 'owner', at: NOW, nonce: 'n' })
    expect((await card('c-000000b7')).can_ask).toBe(false)
    const r = await owner('ask', { agent: 'helperbot', id: p.id, version: p.version, words: 'Shorter' })
    expect([r.status, await heard()]).toEqual([409, []])
  })

  test('a rule: same card, the file it is for read again, logged, and the old yes refused', async () => {
    const id = await propose()
    const old = await card(id)
    writeFileSync(join(dirOf('helperbot'), 'CLAUDE.md'), '# helperbot\n\nNew words.\n\n## Taught\n\n- Say what you checked.\n')
    expect((await replace(id, 'Always knock twice, then wait\n')).status).toBe(200)
    expect((await card(id)).text).toBe('Always knock twice, then wait')
    expect((await yes(old)).status).toBe(409)
    // It waits as a new version, not for the reason the first text did.
    expect([(await now(id)).waits, (await card(id)).waits]).toEqual([undefined, 'It is a new version, and you have not said yes to it.'])
    expect((await readGrowth(home, 'helperbot')).map(g => g.event).sort()).toEqual(['new-version', 'proposed'])
    expect((await yes(await card(id))).status).toBe(200)
    const file = readFileSync(join(dirOf('helperbot'), 'CLAUDE.md'), 'utf8')
    expect([file.includes('- Always knock twice, then wait\n'), file.includes('knock first'), file.includes('New words.')]).toEqual([true, false, true])
  })

  test('for what its own job or clone, or the nightly read, proposed: who made it and its trust stay as they were', async () => {
    for (const [id, source, name] of [['c-000000c1', 'job:j-0000000001', 'tide-table'], ['c-000000c2', 'instance:i-0123abcd', 'tide-two'], ['c-000000c3', 'dream:web', 'dream-fact-0123456789']] as const) {
      await saveChange(home, note(id, { source, name }))
      const { from } = await card(id)
      expect((await replace(id, NOTE.replace('noon', 'one'))).status).toBe(200)
      expect(await now(id)).toMatchObject({ source, name, trust: 'trusted', state: 'queued' })
      expect(await card(id)).toMatchObject({ from, can_ask: true, revised: { number: 2 } })
    }
  })
})

describe('what cannot be replaced', () => {
  const refused = async (id: string, text = BETTER, bot = 'helperbot') => {
    const was = JSON.stringify(await now(id))
    const r = await replace(id, text, bot)
    expect([id, r.status >= 400, JSON.stringify(await now(id)) === was]).toEqual([id, true, true])
    return r
  }

  test('outside text, however it is marked: no Ask on the card, the ask and the new text refused, trust as it was', async () => {
    const held = note('c-000000d1', { state: 'quarantined', trust: 'untrusted', outside: 'mail' })
    expect((await quarantineChange(held, { home })).ok).toBe(true)
    await saveChange(home, note('c-000000d2', { name: 'b', trust: 'untrusted' }))
    await saveChange(home, note('c-000000d3', { name: 'c', outside: 'mail' }))
    for (const id of ['c-000000d1', 'c-000000d2', 'c-000000d3']) {
      const before = await now(id)
      expect((await card(id)).can_ask).toBe(false)
      expect((await ask(id, 'Shorter')).status).toBe(409)
      expect((await refused(id, 'Mine now.')).body.error).toContain('came from outside input')
      expect(trustOf(await now(id))).toBe(trustOf(before))
    }
    expect(await heard()).toEqual([])
  })

  test('somebody else\'s: the owner\'s own rule, another agent\'s, a linked tool\'s, a job another agent started, the Steward\'s rewrite, an undo', async () => {
    const all = [
      note('c-000000e1', { kind: 'instructions', name: 'taught', content: 'Be kind', source: 'owner' }), note('c-000000e2', { source: 'agent:otherbot' }), note('c-000000e3', { source: 'link' }),
      note('c-000000e4', { startedBy: 'otherbot' }), note('c-000000e5', { source: 'generalize:HELP-1', generalizes: { of: 'c-0000aaaa', card: 'HELP-1', by: 'steward' } }),
      note('c-000000e6', { kind: 'instructions', name: 'taught', op: 'archive', content: 'Be kind', source: 'agent:helperbot' }), note('c-000000e7', { source: 'agent:helperbot', undoes: 'c-0000aaaa' }),
      // The name of a nightly note proves nothing by itself.
      note('c-000000e8', { source: 'owner', name: 'dream-fact-0123456789' }),
    ]
    for (const r of all) {
      await saveChange(home, r)
      await refused(r.id, 'Other words')
      const p = await card(r.id)
      if (p) expect([r.id, p.can_ask, (await ask(r.id, 'Shorter')).status]).toEqual([r.id, false, 409])
    }
    expect(await heard()).toEqual([])
  })

  test('one that no longer waits, or is too old', async () => {
    for (const [id, state] of [['c-000000f1', 'accepted'], ['c-000000f2', 'declined'], ['c-000000f3', 'withdrawn'], ['c-000000f4', 'stale']] as const) {
      await saveChange(home, skill(id, { state: state as ChangeRecord['state'] }))
      expect((await refused(id)).status).toBe(409)
    }
    await saveChange(home, note('c-000000f5', { kind: 'instructions', name: 'taught', content: 'Be kind', source: 'agent:helperbot', createdAt: NOW - 31 * 86_400_000 }))
    await refused('c-000000f5', 'Be kinder')
  })

  test('a job, a clone, a caller that cannot be traced, the owner\'s page and any browser: refused, also for their own card', async () => {
    await saveChange(home, note('c-00000011', { source: 'instance:i-0123abcd' }))
    clone = true
    expect((await refused('c-00000011')).status).toBe(403)
    clone = false
    const body = { bot: 'helperbot', text: 'Mine.' }
    for (const [ctx, h] of [[OWNER, PAGE], [OWNER, {}], [AGENT, PAGE], [{ access: 'full', via: 'perimeter' }, {}], [{ access: 'full', via: 'host', signIn: true }, {}]] as const) expect((await change('c-00000011/replace', body, ctx, h as Record<string, string>)).status).toBe(403)
    // The gate in front of it: a job, a clone, a clone traced to its pane, and "unknown" while one runs.
    const through = async (o: object): Promise<number | null> => {
      const url = new URL('http://127.0.0.1:4300/api/brain-changes/c-00000011/replace')
      const res = await jobRoutes(new Request(url.href, { method: 'POST', body: JSON.stringify(body) }), url, AGENT as never, { botsDir: join(home, 'bots'), seeyouraiHome: home, jobs, log: () => {}, ...o } as never)
      return res?.status ?? null
    }
    expect(await through({ fromJob: async () => true })).toBe(403)
    expect(await through({ fromJob: async () => false, fromInstance: async () => true })).toBe(403)
    expect(await through({ fromJob: async () => false, instanceCaller: { roots: async () => new Map([[4242, { id: 'i-0123abcd', agent: 'helperbot' }]]), pidOfPort: async () => 4242 } })).toBe(403)
    expect(await through({ fromJob: async () => false, instanceCaller: { roots: async () => null } })).toBe(403)
    expect((await now('c-00000011')).content).toBe(NOTE)
    // Neither: the gate lets it by.
    expect(await through({ fromJob: async () => false, fromInstance: async () => false })).not.toBe(403)
  })

  test('another agent does not find it, and its command line says whose it is', async () => {
    await saveChange(home, skill('c-00000012'))
    expect((await replace('c-00000012', BETTER, 'otherbot')).status).toBe(404)
    const out: string[] = []
    expect(await runLearnCli(['replace', 'c-00000012', '--agent', 'helperbot'], { home, port: 1, env: { BOT_NAME: 'otherbot' }, cwd: home, write: (s: string) => { out.push(s) }, owner: async () => 'ours', stdin: async () => BETTER, fetch: async () => { throw new Error('not reached') } } as never)).toBe(1)
    expect(out.join('')).toContain('helperbot')
    expect((await now('c-00000012')).content).toBe(SKILL)
  })

  test('a text a new proposal could not have: empty, too long, a secret, a command, a heading, a rule that is there; another name; a private note let go', async () => {
    await saveChange(home, skill('c-00000021'))
    await saveChange(home, note('c-00000022', { content: '---\ndescription: Mine\nprivate: true\n---\nA surprise.\n' }))
    const rule = await propose()
    for (const t of ['', '  \n', 'a\0b', 'x'.repeat(32 * 1024 + 1), `token ghp_${'a'.repeat(36)}`, SKILL, BETTER.replace('name: tidy-shelf', 'name: other-skill')]) await refused('c-00000021', t)
    expect((await refused('c-00000022', '---\ndescription: Mine\n---\nA surprise, on Friday.\n')).body.error).toContain('private')
    for (const t of ['', '# Heading', 'see @memory/x.md', 'x'.repeat(5000), 'show c-1234abcd', 'Say what you checked.', 'Always knock first']) await refused(rule, t)
    expect((await change('c-00000021/replace', { bot: 'helperbot' })).status).toBe(400)
    expect((await replace('c-00000022', '---\ndescription: Mine\nprivate: true\n---\nA surprise, on Friday.\n')).status).toBe(200)
  })

  test('two at once take turns: an answer is not written over', async () => {
    await saveChange(home, skill('c-00000031'))
    let going: Promise<Answer> | undefined
    await inTurn(home, 'helperbot', async () => {
      going = replace('c-00000031', BETTER)
      await new Promise(r => setTimeout(r, 100))
      await saveChange(home, { ...(await now('c-00000031')), state: 'declined', decidedAt: NOW, reason: 'no' })
    })
    expect((await going!).status).toBe(409)
    expect(await now('c-00000031')).toMatchObject({ state: 'declined', content: SKILL })
  })

  test('the access rules: no lower device and no member reaches either route', () => {
    for (const path of ['/api/brain-changes/c-0123abcd/replace', '/api/brain-view/ask']) {
      for (const s of ['full', 'no-terminal', 'chat', 'member'] as const) expect([path, s, scopeAllows(s as never, 'POST', path)]).toEqual([path, s, false])
      expect(scopeAllows('owner', 'POST', path)).toBe(true)
      expect(memberAllows({ personId: 'per_demo', agents: ['helperbot'] }, 'POST', new URL(`http://127.0.0.1:4300${path}`))).toBe(false)
    }
  })
})

describe('seeyourai learn replace', () => {
  const cli = async (args: string[], stdin: string | null = null) => {
    const out: string[] = []
    const code = await runLearnCli(args, {
      home, port: 1, env: { BOT_NAME: 'helperbot' }, cwd: home, write: (s: string) => { out.push(s) }, owner: async () => 'ours', stdin: async () => stdin,
      fetch: async (u: string, init: RequestInit) => { const url = new URL(u); return brainChangeRoutes(new Request(url.href, init), url, AGENT as never, changes()) },
    } as never)
    return { code, out: out.join('') }
  }

  test('from a file or stdin, and it prints the card\'s link to give the owner', async () => {
    await saveChange(home, skill('c-00000041'))
    writeFileSync(join(home, 'new.md'), BETTER)
    const r = await cli(['replace', 'c-00000041', '--file', join(home, 'new.md')])
    expect([r.code, (await now('c-00000041')).content]).toEqual([0, BETTER])
    expect(r.out).toContain('/brain?view=waiting&agent=helperbot&pick=c-00000041')
    expect((await cli(['replace', 'c-00000041'], SKILL)).code).toBe(0)
    expect(await now('c-00000041')).toMatchObject({ content: SKILL, revised: { n: 3 } })
  })

  test('no text, no such file, no id: said in words, nothing sent and nothing proposed', async () => {
    await saveChange(home, skill('c-00000042'))
    for (const a of [['replace', 'c-00000042'], ['replace', 'c-00000042', '--file', join(home, 'none.md')], ['replace'], ['replace', 'c-00000042', 'some', 'words']]) expect([a, (await cli(a)).code]).toEqual([a, 1])
    expect((await listChanges(home, 'helperbot')).map(r => [r.id, r.revised])).toEqual([['c-00000042', undefined]])
  })
})

test('Home reads the same: who may be asked, with the version the ask takes, then the ask, then before and after', async () => {
  await saveChange(home, skill('c-00000051'))
  await saveChange(home, note('c-00000052', { source: 'owner' }))
  const row = async (id: string) => (await readHomeFeed({ home, agents: [{ name: 'helperbot', dir: dirOf('helperbot') }], now: NOW, canReadHeld: true })).waiting.find(w => w.id === id)!
  expect((await row('c-00000052')).askable).toBeUndefined()
  const { askable } = await row('c-00000051')
  expect(askable!.version).toBe((await card('c-00000051')).version)
  expect((await owner('ask', { agent: 'helperbot', id: 'c-00000051', version: askable!.version, words: 'Ask first' })).status).toBe(200)
  expect((await row('c-00000051')).asked!.words).toBe('Ask first')
  await replace('c-00000051', BETTER)
  expect(await row('c-00000051')).toMatchObject({ revised: { number: 2, before: SKILL, after: BETTER, asked: 'Ask first' } })
  expect((await row('c-00000051')).asked).toBeUndefined()
})
