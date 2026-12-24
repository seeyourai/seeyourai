// The owner's view of a brain (src/brain-api/owner): each read and action, who is refused, and the wall that keeps private notes out
// of every answer an agent or a tool can get. All names and notes are invented.

import { heapStats } from 'bun:jsc'
import { afterAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { scopeAllows } from '../src/access/scope-policy.ts'
import { ViewCache } from '../src/brain-api/owner/common.ts'
import { putText } from '../src/brain-api/owner/files.ts'
import { NoteReader, PackedWords } from '../src/brain-api/owner/notes.ts'
import { noPaths } from '../src/brain-api/owner/common.ts'
import { createBrainViewRoutes } from '../src/brain-api/owner/routes.ts'
import * as door from '../src/brain-api/index.ts'
import { brainChangeRoutes } from '../src/brain-care/changes-routes.ts'
import { fileText, heldFile, inTurn, listChanges, readChange, saveChange, type ChangeRecord } from '../src/brain/brain-changes.ts'
import { promoteChange, quarantineChange } from '../src/brain/quarantine.ts'
import { isNotePrivate } from '../src/brain/note-rules.ts'
import { takeDueNotices, wasAnnounced } from '../src/brain/brain-notice.ts'
import { searchNotes } from '../src/link/brain-link.ts'
import { frontmatter } from '../src/lib/core/frontmatter.ts'
import { ownEditRows, scanOwnEdits } from '../src/brain/own-edits.ts'
import { outdatedMark } from '../src/brain/note-rank.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { createJobMail } from '../src/workers/job-mail.ts'
import { mkdtempSync } from './tmp'

const OWNER = { access: 'full', via: 'session', signIn: true, scope: 'owner' }
const AGENT = { access: 'full', via: 'loopback' }
const NOW = Date.now()
const WORDS = 'a note about the lighthouse'
const roots: string[] = []
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }) })

let root = ''
let home = ''
let brain = ''
const dirOf = (a: string): string => join(brain, a)
const mem = (a: string, f: string): string => join(brain, a, 'memory', f)
const fm = (description: string, extra = '', type = 'project'): string => `---\ndescription: ${description}\n${extra}metadata:\n  type: ${type}\n---\n`
/** A computer that sets a git identity in its environment must not put it on these commits. */
const noIdentity = (): Record<string, string | undefined> => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(?:AUTHOR|COMMITTER)_/.test(k)))
const git = (...args: string[]): string => execFileSync('git', ['-C', brain, '-c', 'user.name=Demo Owner', '-c', 'user.email=demo@example.com', ...args], { encoding: 'utf8' })
const commitAll = (message: string, date?: string): void => {
  git('add', '-A')
  execFileSync('git', ['-C', brain, '-c', 'user.name=Demo Owner', '-c', 'user.email=demo@example.com', 'commit', '-qm', message], { env: { ...noIdentity(), ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) } })
}

function setup(o: { git?: boolean } = {}): void {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'brain-view-')))
  roots.push(root)
  home = join(root, 'home')
  brain = join(root, 'brain')
  mkdirSync(join(home, 'bots'), { recursive: true })
  for (const a of ['helperbot', 'otherbot']) {
    mkdirSync(join(dirOf(a), 'memory'), { recursive: true })
    writeFileSync(join(dirOf(a), 'CLAUDE.md'), `# ${a}\n\n## Taught\n\n- Always say what you checked.\n`)
    writeFileSync(join(home, 'bots', `${a}.env`), `BOT_DIR=${dirOf(a)}\nBOT_CMD=true\nBOT_LEARN_AUTO=off\n${a === 'helperbot' ? 'BOT_DISPLAY_NAME=Helper Bot\n' : ''}`)
  }
  writeFileSync(mem('helperbot', 'MEMORY.md'), '# Memory\n\n## Work\n\n- [Deploy steps](deploy-steps.md): how\n- [Port](dashboard-port.md) and [steps](deploy-steps.md)\n')
  writeFileSync(mem('helperbot', 'index-travel.md'), '# Travel\n\n- [Trip](trip-plan.md)\n')
  writeFileSync(mem('helperbot', 'deploy-steps.md'), `${fm('How a deploy is done on demo-host', 'author: owner\n')}\nRun the release, then see [the port](dashboard-port.md) and [[gone-note]].\n`)
  writeFileSync(mem('helperbot', 'dashboard-port.md'), `${fm('Where the dashboard listens')}\nIt is 4817; a deploy restarts it.\n`)
  writeFileSync(mem('helperbot', 'trip-plan.md'), `${fm('A weekend by the lighthouse', '', 'user')}\nPack the tent.\n`)
  writeFileSync(mem('helperbot', 'secret-garden.md'), `${fm('The lighthouse party', 'private: true\n', 'user')}\nNobody may know of the zanzibar surprise.\n`)
  writeFileSync(mem('otherbot', 'lighthouse.md'), `${fm('Opening hours of the lighthouse', '', 'reference')}\nOpen from nine; deploy a ladder.\n`)
  if (o.git === false) return
  execFileSync('git', ['init', '-q', brain])
  git('config', 'user.name', 'Demo Sync'); git('config', 'user.email', 'sync@example.com')
  commitAll('First notes', '2026-01-05T10:00:00Z')
}

let routes: ReturnType<typeof createBrainViewRoutes>
let jobs: ReturnType<typeof createJobService>
function serve(): void {
  jobs = createJobService({ home, authDirPath: authDir(home), botDir: async b => dirOf(b), localEnabled: async () => true, mail: createJobMail({ home, botsDir: join(home, 'bots') }), log: () => {} })
  const changes = { botsDir: join(home, 'bots'), seeyouraiHome: home, jobs, log: () => {}, fromInstance: async () => false }
  routes = createBrainViewRoutes({ botsDir: join(home, 'bots'), seeyouraiHome: home, chat: async () => null, changes: (req, url, ctx) => brainChangeRoutes(req, url, ctx, changes) })
}
beforeEach(() => { setup(); serve() })

const PAGE = { host: '127.0.0.1:4300', origin: 'http://127.0.0.1:4300', 'sec-fetch-site': 'same-origin' }
async function call(ctx: unknown, method: string, path: string, body?: unknown, headers: Record<string, string> = PAGE): Promise<{ status: number; body: any; text: string }> {
  const url = new URL(`http://127.0.0.1:4300/api/brain-view/${path}`)
  const res = (await routes(new Request(url.href, { method, headers, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) }), url, ctx as never))!
  const text = await res.text()
  // No answer, good or bad, ever holds a path of this computer.
  expect(text).not.toContain(root)
  expect(text).not.toContain('memory/')
  return { status: res.status, body: JSON.parse(text), text }
}
const get = async (path: string) => { const r = await call(OWNER, 'GET', path); expect(`${r.status} ${r.status === 200 ? '' : r.text}`).toBe('200 '); return r.body }
const post = (path: string, body: unknown) => call(OWNER, 'POST', path, body)
const noteOf = (id: string, agent = 'helperbot') => get(`note?agent=${agent}&id=${encodeURIComponent(id)}`)
/** A file of what is kept for undo. */
const kept = (agent: string, f: string): string => join(home, 'data', agent, 'owner-changes', f)
const versionOf = async (id: string): Promise<string> => (await noteOf(id)).version

describe('who may', () => {
  const READS = ['overview', 'map', 'search?words=lighthouse', 'note?agent=helperbot&id=secret-garden', 'history?agent=helperbot&id=secret-garden', 'proposals']
  const WRITES = ['answer', 'ask', 'edit', 'outdated', 'forget', 'undo']
  const CALLERS: Record<string, unknown> = {
    'a program on this computer (an agent, a job, a clone)': AGENT,
    'another computer': { access: 'full', via: 'host', signIn: true },
    'a member': { access: 'full', via: 'session', signIn: true, scope: 'member', person: 'p-demo' },
    'the network alone': { access: 'full', via: 'perimeter' },
    'a device below Owner': { access: 'full', via: 'session', signIn: true, scope: 'full' },
    'an owner where sign-in is not required': { access: 'full', via: 'session', signIn: false, scope: 'owner' },
    'nobody known': { access: 'read' },
  }
  for (const [who, ctx] of Object.entries(CALLERS)) {
    test(`${who} is refused everything, and learns nothing`, async () => {
      for (const [m, paths] of [['GET', READS], ['POST', WRITES]] as const) for (const p of paths) {
        const r = await call(ctx, m, p, m === 'POST' ? { agent: 'helperbot', id: 'secret-garden' } : undefined)
        expect([p, r.status]).toEqual([p, 403])
        expect(r.text).not.toContain('garden')
      }
    })
  }
  test('the scope table says owner for all of them', () => {
    for (const p of [...READS.map(r => r.split('?')[0]!)]) { expect(scopeAllows('full', 'GET', `/api/brain-view/${p}`)).toBe(false); expect(scopeAllows('owner', 'GET', `/api/brain-view/${p}`)).toBe(true) }
    for (const p of WRITES) expect(scopeAllows('full', 'POST', `/api/brain-view/${p}`)).toBe(false)
  })
  test('a change must come from one of our own pages; methods and names are checked', async () => {
    const body = { agent: 'helperbot', id: 'trip-plan', version: await versionOf('trip-plan') }
    for (const h of [{ host: PAGE.host }, { ...PAGE, origin: 'https://evil.example.com' }, { ...PAGE, 'sec-fetch-site': 'cross-site' }] as Record<string, string>[]) expect((await call(OWNER, 'POST', 'forget', body, h)).status).toBe(403)
    expect(existsSync(mem('helperbot', 'trip-plan.md'))).toBe(true)
    expect((await call(OWNER, 'GET', 'forget')).status).toBe(405)
    expect((await call(OWNER, 'POST', 'map', {})).status).toBe(405)
    expect((await call(OWNER, 'GET', 'nothing')).status).toBe(404)
    expect((await post('edit', 'not json')).status).toBe(400)
    expect((await post('edit', '[]')).status).toBe(400)
    expect((await post('outdated', { ...body, outdated: 'yes' })).status).toBe(400)
    expect((await post('edit', { ...body, text: 'x'.repeat(1_100_000) })).status).toBe(413)
  })
})

describe('the wall: a private note is the owner\'s alone', () => {
  test('the owner sees it in every read; find, read, the MCP tools and the socket never do', async () => {
    writeFileSync(mem('helperbot', 'locked.md'), Buffer.concat([Buffer.from([0]), Buffer.from('GITCRYPT'), Buffer.from([0, 1, 2, 250])]))
    expect((await noteOf('secret-garden')).text).toContain('zanzibar')
    expect((await get('search?words=zanzibar')).items.map((i: any) => [i.id, i.private])).toEqual([['secret-garden', true]])
    expect((await get('map')).nodes.some((n: any) => n.id === 'secret-garden')).toBe(true)
    const locked = await noteOf('locked')
    expect([locked.state, locked.text, locked.private, locked.can_edit]).toEqual(['locked', '', true, false])

    const caller: door.Caller = { home, env: { BOT_NAME: 'helperbot' }, now: NOW }
    const said: string[] = []
    for (const [fn, args] of [['find', { kind: 'note' }], ['find', { kind: 'note', words: 'zanzibar surprise lighthouse' }], ['read', { kind: 'note', id: 'secret-garden' }], ['read', { kind: 'note', id: 'locked' }]] as const) {
      said.push(JSON.stringify(await door.invoke(fn, args, caller)), JSON.stringify(await door.callBrainTool(fn, args, caller)))
    }
    expect(said.join('\n')).toContain('trip-plan')
    for (const s of said) { expect(s).not.toContain('zanzibar surprise.'); expect(s).not.toContain('party'); expect(s).not.toContain('"locked"') }
    expect((await door.invoke('read', { kind: 'note', id: 'secret-garden' }, caller)).ok).toBe(false)
  })
  test('nothing of the owner\'s view is a brain function, a tool, a command or on the socket', () => {
    const NAMES = ['overview', 'map', 'search', 'note', 'history', 'proposals', 'answer', 'edit', 'outdated', 'markOutdated', 'forget', 'undo']
    const tools = door.brainTools().map(t => t.name)
    for (const n of NAMES) { expect(tools).not.toContain(n); expect(door.SOCKET_FUNCTIONS).not.toContain(n); expect(door.BRAIN_API_VERBS).not.toContain(n) }
    expect(Object.keys(door).filter(k => /view|owner/i.test(k))).toEqual([])
    const src = join(import.meta.dir, '..', 'src')
    const users = execFileSync('grep', ['-rlE', "from '[^']*brain-api/owner/|from '\\./owner/", src], { encoding: 'utf8' }).trim().split('\n').map(f => f.slice(src.length + 1))
    expect(users.filter(f => !f.startsWith('ui/'))).toEqual(['commands/web-routes.ts'])
    // The dashboard's pages know its types and none of its code.
    const taken = users.filter(f => f.startsWith('ui/')).flatMap(f => readFileSync(join(src, f), 'utf8').match(/^.*brain-api\/owner\/.*$/gm) ?? [])
    expect(taken.filter(l => !/^import type .* from '[^']*brain-api\/owner\/types\.ts'$/.test(l))).toEqual([])
  })
  test('the Steward is listed for the owner only', async () => {
    const { agentsSeenBy } = await import('../src/brain-api/owner/routes.ts')
    const { isMaintainerBot } = await import('../src/host/index.ts')
    mkdirSync(join(root, 'steward', 'memory'), { recursive: true })
    writeFileSync(join(home, 'bots', 'steward.env'), `BOT_DIR=${join(root, 'steward')}\nBOT_CMD=true\nBOT_ROLE=maintainer\n`)
    writeFileSync(join(home, 'maintainer.json'), JSON.stringify({ bot: 'steward', name: 'steward' }))
    const o = { botsDir: join(home, 'bots'), seeyouraiHome: home }
    const names = async (ctx: unknown): Promise<string[]> => (await agentsSeenBy(ctx as never, o)).map(a => a.name).sort()
    expect(isMaintainerBot(home, 'steward')).toBe(true)
    expect(await names(OWNER)).toEqual(['helperbot', 'otherbot', 'steward'])
    expect(await names({ access: 'full', via: 'session', signIn: true, scope: 'member', person: 'p-demo' })).toEqual(['helperbot', 'otherbot'])
    expect(await names({ access: 'full', via: 'host' })).toEqual(['helperbot', 'otherbot'])
  })
})

describe('overview', () => {
  test('counts per agent and in all, this week from git, and health in words', async () => {
    writeFileSync(mem('helperbot', 'fresh.md'), `${fm('Made just now')}\nHello.\n`)
    appendFileSync(mem('helperbot', 'trip-plan.md'), 'And a map.\n')
    const o = await get('overview')
    const h = o.agents.find((a: any) => a.agent === 'helperbot')
    expect(h).toMatchObject({ label: 'Helper Bot', has_memory: true, notes: 5, rules: 1, new_this_week: 1, changed_this_week: 1, private: 1, outdated: 0, waiting: 0, left_out: 0 })
    expect(h.by_type).toEqual([{ type: 'project', count: 3 }, { type: 'user', count: 2 }])
    expect(o.all).toMatchObject({ agents: 2, notes: 6, rules: 2, new_this_week: 1 })
    expect(h.health.length).toBeGreaterThan(0)
    for (const x of h.health) { expect(x.text.length).toBeGreaterThan(5); expect(x.count).toBeGreaterThanOrEqual(x.about.length) }
  })
  test('an agent with no memory folder is there, with nothing', async () => {
    rmSync(join(dirOf('otherbot'), 'memory'), { recursive: true })
    expect((await get('overview')).agents.find((a: any) => a.agent === 'otherbot')).toMatchObject({ has_memory: false, notes: 0, new_this_week: 0 })
  })
})

describe('map', () => {
  test('topics from the index a note is in, else its type; links between notes only', async () => {
    const m = await get('map')
    const topics = Object.fromEntries(m.nodes.map((n: any) => [n.id, n.topic]))
    expect(topics).toEqual({ 'deploy-steps': 'Work', 'dashboard-port': 'Work', 'trip-plan': 'Travel', 'secret-garden': 'User', lighthouse: 'Reference' })
    expect(m.links).toEqual([{ agent: 'helperbot', from: 'deploy-steps', to: 'dashboard-port' }])
    expect(m.left_out).toBe(0)
  })
  test('a note with no type and in no index is under Other notes', async () => {
    writeFileSync(mem('helperbot', 'loose-end.md'), '---\nname: loose-end\ndescription: A loose end\n---\nHello.\n')
    expect((await get('map')).nodes.find((n: any) => n.id === 'loose-end').topic).toBe('Other notes')
  })
  test('bounded, and says how much it left out', async () => {
    const m = await get('map?agent=helperbot&limit=1')
    expect([m.nodes.length, m.left_out, m.links.length, m.links_left_out]).toEqual([1, 3, 0, 1])
    for (const bad of ['0', '6001', 'x', '1.5']) expect((await call(OWNER, 'GET', `map?limit=${bad}`)).status).toBe(400)
    expect((await call(OWNER, 'GET', 'map?agent=nobody')).body.code).toBe('no_agent')
  })
})

describe('search', () => {
  test('over all agents, each with which words were found where, and a piece of the text', async () => {
    const r = await get('search?words=deploys+release')
    expect(r.items[0]).toMatchObject({ agent: 'helperbot', id: 'deploy-steps' })
    expect(r.items[0].why).toEqual([{ where: 'title', words: ['deploys'] }, { where: 'line', words: ['deploys'] }, { where: 'text', words: ['release'] }])
    expect(r.items[0].excerpt).toContain('Run the release')
    expect(r.items.map((i: any) => i.agent)).toContain('otherbot')
  })
  test('filters by agent, type and date; pages; a search for nothing is refused', async () => {
    const ids = async (q: string): Promise<string[]> => (await get(`search?words=lighthouse${q}`)).items.map((i: any) => i.id).sort()
    expect(await ids('')).toEqual(['lighthouse', 'secret-garden', 'trip-plan'])
    expect(await ids('&agent=otherbot')).toEqual(['lighthouse'])
    expect(await ids('&type=user')).toEqual(['secret-garden', 'trip-plan'])
    utimesSync(mem('helperbot', 'trip-plan.md'), new Date('2026-02-01T12:00:00Z'), new Date('2026-02-01T12:00:00Z'))
    expect(await ids('&until=2026-02-01')).toEqual(['trip-plan'])
    expect(await ids('&since=2026-02-02')).toEqual(['lighthouse', 'secret-garden'])
    const one = await get('search?words=lighthouse&limit=2')
    expect([one.items.length, one.total, one.next_cursor]).toEqual([2, 3, '2'])
    const two = await get('search?words=lighthouse&limit=2&cursor=2')
    expect([two.items.length, two.next_cursor]).toEqual([1, null])
    for (const bad of ['search', 'search?words=a', 'search?words=lighthouse&since=soon', 'search?words=lighthouse&cursor=x']) expect((await call(OWNER, 'GET', bad)).status).toBe(400)
  })
})

describe('one note', () => {
  test('text, who wrote it, when, and its links both ways', async () => {
    const n = await noteOf('deploy-steps')
    expect(n).toMatchObject({ type: 'project', topic: 'Work', written_by: { note: 'you', git: 'Demo Owner' }, made: '2026-01-05', can_edit: true, cut: false, state: 'text' })
    expect(n.links_out.map((l: any) => [l.id, l.missing])).toEqual([['dashboard-port', false], ['gone-note', true]])
    expect((await noteOf('dashboard-port')).links_in.map((l: any) => l.id)).toEqual(['deploy-steps'])
  })
  test('a path, an index, a dot file or another spelling is just not there', async () => {
    writeFileSync(join(dirOf('helperbot'), 'outside.md'), 'x')
    for (const id of ['../CLAUDE', '../outside', '/etc/hosts', 'MEMORY', 'index-travel', '.flagged', 'DEPLOY-STEPS', 'nope', '', 'a\0b']) {
      for (const p of ['note', 'history']) expect([id, (await call(OWNER, 'GET', `${p}?agent=helperbot&id=${encodeURIComponent(id)}`)).status]).toEqual([id, 404])
      expect((await post('forget', { agent: 'helperbot', id, version: 'x' })).status).toBe(404)
    }
    expect((await call(OWNER, 'GET', 'note?id=trip-plan')).status).toBe(400)
  })
  test('history: changes with lines before and after, what is not saved yet, in pages', async () => {
    writeFileSync(mem('helperbot', 'trip-plan.md'), readFileSync(mem('helperbot', 'trip-plan.md'), 'utf8').replace('Pack the tent.', 'Pack the big tent.'))
    commitAll('Bigger tent')
    appendFileSync(mem('helperbot', 'trip-plan.md'), 'And a map.\n')
    const h = await get('history?agent=helperbot&id=trip-plan')
    expect(h.kept).toBe('git')
    expect(h.changes.map((x: any) => [x.what, x.by])).toEqual([['Not saved in git yet', null], ['Bigger tent', 'Demo Owner'], ['First notes', 'Demo Owner']])
    expect([h.changes[0].after, h.changes[1].before, h.changes[1].after]).toEqual([['And a map.'], ['Pack the tent.'], ['Pack the big tent.']])
    const p = await get('history?agent=helperbot&id=trip-plan&limit=1')
    expect(p.next_cursor).toBe('1')
    expect((await get('history?agent=helperbot&id=trip-plan&limit=1&cursor=1')).changes.map((x: any) => x.what)).toEqual(['First notes'])
  })
  test('no git: no history, and it says so', async () => {
    setup({ git: false }); serve()
    expect(await get('history?agent=helperbot&id=trip-plan')).toMatchObject({ kept: 'none', changes: [], message: expect.stringContaining('not in git') })
    expect((await noteOf('trip-plan')).written_by.git).toBeNull()
    expect((await get('overview')).agents.find((a: any) => a.agent === 'helperbot').new_this_week).toBe(4)
  })
})

describe('odd files', () => {
  test('broken headers, links, binary, huge, a pipe, odd names: nothing breaks, each says what it is', async () => {
    writeFileSync(mem('helperbot', 'broken.md'), '---\ndescription: [never: closed\nprivate\nThe marigold text.\n')
    writeFileSync(mem('helperbot', 'binary.md'), Buffer.from([0x89, 0x50, 0, 1, 2, 3]))
    writeFileSync(mem('helperbot', 'latin.md'), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0xff]))
    writeFileSync(mem('helperbot', 'empty.md'), '')
    writeFileSync(mem('helperbot', 'odd $(name) é.md'), 'marigold\n')
    writeFileSync(mem('helperbot', 'huge.md'), `${fm('A huge one')}\nmarigold\n`); truncateSync(mem('helperbot', 'huge.md'), 50 * 1024 * 1024)
    writeFileSync(mem('helperbot', 'long.md'), `marigold ${'word é '.repeat(60_000)}`)
    writeFileSync(join(root, 'elsewhere.md'), 'marigold outside the brain')
    symlinkSync(join(root, 'elsewhere.md'), mem('helperbot', 'linked.md'))
    symlinkSync(root, mem('helperbot', 'folder.md'))
    mkdirSync(mem('helperbot', 'dir.md'))
    execFileSync('mkfifo', [mem('helperbot', 'pipe.md')])
    const o = (await get('overview')).agents.find((a: any) => a.agent === 'helperbot')
    expect([o.notes, o.left_out]).toEqual([11, 4])
    expect((await get('search?words=marigold')).items.map((i: any) => i.id).sort()).toEqual(['broken', 'long', 'odd $(name) é'])
    expect((await noteOf('binary')).state).toBe('not_text')
    expect((await noteOf('latin')).state).toBe('not_text')
    expect(await noteOf('long')).toMatchObject({ state: 'text', cut: true, can_edit: false })
    expect((await noteOf('empty')).text).toBe('')
    expect((await noteOf('odd $(name) é')).text).toBe('marigold\n')
    for (const id of ['linked', 'folder', 'dir', 'pipe']) expect((await call(OWNER, 'GET', `note?agent=helperbot&id=${id}`)).status).toBe(404)
    expect((await get('map')).nodes.length).toBe(12)
    for (const id of ['binary', 'long']) expect((await post('edit', { agent: 'helperbot', id, text: 'x', version: (await noteOf(id)).version })).status).toBe(422)
    expect((await post('outdated', { agent: 'helperbot', id: 'broken', outdated: true, version: await versionOf('broken') })).status).toBe(422)
  })
  test('a memory folder that is a link is not followed', async () => {
    rmSync(join(dirOf('otherbot'), 'memory'), { recursive: true })
    symlinkSync(join(dirOf('helperbot'), 'memory'), join(dirOf('otherbot'), 'memory'))
    expect((await get('map?agent=otherbot')).nodes).toEqual([])
  })
  test('what is kept follows the files, and is bounded', async () => {
    expect((await get('search?words=marmalade')).total).toBe(0)
    appendFileSync(mem('helperbot', 'trip-plan.md'), 'marmalade\n')
    expect((await get('search?words=marmalade')).total).toBe(1)
    rmSync(mem('helperbot', 'trip-plan.md'))
    expect((await get('search?words=marmalade')).total).toBe(0)
    const small = new NoteReader({ notesPerAgent: 4, notesKept: 5 })
    const agent = (name: string) => ({ name, label: name, dir: dirOf(name), sync: true })
    const read = await small.read(agent('helperbot'))
    expect([read.notes.size, read.indexes.length, read.leftOut]).toEqual([2, 2, 1])
    for (let i = 0; i < 4; i++) writeFileSync(mem('otherbot', `n${i}.md`), 'x')
    await small.read(agent('otherbot'))
    expect(small.size).toBe(4)
  })
})

describe('proposals', () => {
  const rec = (id: string, o: Partial<ChangeRecord>): ChangeRecord => ({ id, agent: 'helperbot', kind: 'note', name: 'tide-table', op: 'add', content: `${fm(WORDS)}\nHigh at noon.\n`, base: 'unknown', source: 'job:j-0000000001', worker: 'local', createdAt: NOW, state: 'queued', trust: 'trusted', ...o })
  const propose = async (): Promise<string> => {
    const url = new URL('http://127.0.0.1:4300/api/brain-changes/learn')
    const res = await brainChangeRoutes(new Request(url.href, { method: 'POST', headers: { ...PAGE, 'content-type': 'application/json' }, body: JSON.stringify({ bot: 'helperbot', rule: 'Always knock first', why: 'it is polite' }) }), url, AGENT as never, { botsDir: join(home, 'bots'), seeyouraiHome: home, jobs, log: () => {}, fromInstance: async () => false })
    return ((await res!.json()) as any).change.id
  }
  test('a held note of the nightly read asks nothing of the owner: not in the list, not in the count', async () => {
    const held = (id: string, o: Partial<ChangeRecord>) => saveChange(home, rec(id, { state: 'quarantined', trust: 'untrusted' as never, ...o }))
    await held('c-000000d1', { name: 'dream-fact-0123456789', outside: 'dream', source: 'mail:mail7 2026-12-14' })
    await held('c-000000d2', { name: 'dream-fact-0123456788', outside: 'dream-own', source: 'board:HELP-1 2026-12-14' })
    // Still the owner's: a rule, a job's note on outside input, and a label a job only claims.
    await held('c-000000d3', { name: 'taught', kind: 'instructions' as never, outside: 'dream', source: 'mail:mail7 2026-12-14' })
    await held('c-000000d4', { name: 'from-mail', outside: 'mail' })
    await held('c-000000d5', { name: 'claims-it', outside: 'dream-own' })
    expect(((await get('proposals')).items as any[]).map(i => i.id).sort()).toEqual(['c-000000d3', 'c-000000d4', 'c-000000d5'])
    expect((await get('overview')).all.waiting).toBe(3)
  })
  test('held notes and learn cards in one list; yes and no go through the change queue', async () => {
    await saveChange(home, rec('c-000000a1', {}))
    await saveChange(home, rec('c-000000a2', { name: 'from-outside', state: 'quarantined', trust: 'untrusted' as never, source: 'link:demo', createdAt: NOW - 5 }))
    const rule = await propose()
    const items = (await get('proposals')).items as any[]
    expect(items.map(i => [i.id, i.kind, i.held]).sort()).toEqual([['c-000000a1', 'note', false], ['c-000000a2', 'note', true], [rule, 'rule', false]].sort())
    expect((await get('overview')).all.waiting).toBe(3)
    expect((await get('proposals?agent=otherbot')).items).toEqual([])
    const by = (id: string) => items.find(i => i.id === id)
    // A yes needs what was shown; a no does not.
    expect((await post('answer', { agent: 'helperbot', id: rule, yes: true })).status).toBe(409)
    expect((await post('answer', { agent: 'helperbot', id: rule, yes: true, version: by(rule).version })).status).toBe(200)
    expect(readFileSync(join(dirOf('helperbot'), 'CLAUDE.md'), 'utf8')).toContain('Always knock first')
    expect((await post('answer', { agent: 'helperbot', id: 'c-000000a1', yes: true, version: by('c-000000a1').version })).status).toBe(200)
    expect(existsSync(mem('helperbot', 'tide-table.md'))).toBe(true)
    expect((await post('answer', { agent: 'helperbot', id: 'c-000000a2', yes: false })).status).toBe(200)
    expect(existsSync(mem('helperbot', 'from-outside.md'))).toBe(false)
    expect((await get('proposals')).items).toEqual([])
    expect((await post('answer', { agent: 'helperbot', id: 'c-000000a2', yes: false })).status).toBe(409)
    expect((await post('answer', { agent: 'helperbot', id: 'c-ffffffff', yes: false })).status).toBe(404)
    expect((await post('answer', { agent: 'helperbot', id: rule, yes: 'sure' })).status).toBe(400)
    expect((await listChanges(home, 'helperbot')).filter(c => c.state === 'queued')).toEqual([])
  })

  test('one asked for by id that does not wait says what became of it, and only among the agents asked about', async () => {
    await saveChange(home, rec('c-000000e1', {}))
    const decidedAt = Date.UTC(2026, 11, 20, 12)
    await saveChange(home, rec('c-000000e2', { state: 'accepted', decidedAt }))
    await saveChange(home, rec('c-000000e3', { state: 'declined', decidedAt }))
    await saveChange(home, rec('c-000000e4', { state: 'withdrawn', decidedAt }))
    await saveChange(home, rec('c-000000e5', { state: 'stale' }))
    await saveChange(home, rec('c-000000e6', { state: 'quarantined', trust: 'untrusted' as never, outside: 'dream', source: 'mail:mail7 2026-12-14', name: 'dream-fact-0123456789' }))
    const ask = async (pick: string, agent = 'helperbot') => (await get(`proposals?agent=${agent}&pick=${pick}`))
    expect((await ask('c-000000e1')).picked).toBeUndefined()
    const at = new Date(decidedAt).toISOString()
    for (const [id, state, when] of [['c-000000e2', 'accepted', at], ['c-000000e3', 'declined', at], ['c-000000e4', 'withdrawn', at], ['c-000000e5', 'out-of-date', null], ['c-000000e6', 'not-waiting', null], ['c-ffffffff', 'unknown', null], ['nonsense', 'unknown', null]] as const) {
      const r = await ask(id)
      expect(r.picked).toEqual({ id, state, at: when })
      expect(r.items.map((i: any) => i.id)).toEqual(['c-000000e1'])
    }
    expect((await ask('c-000000e2', 'otherbot')).picked).toEqual({ id: 'c-000000e2', state: 'unknown', at: null })
    // With every agent asked about, it is found in whichever has it.
    expect((await get('proposals?pick=c-000000e2')).picked.state).toBe('accepted')
    for (const ctx of [AGENT, { access: 'full', via: 'session', signIn: true, scope: 'member', person: 'p-demo' }]) expect((await call(ctx, 'GET', 'proposals?agent=helperbot&pick=c-000000e2')).status).toBe(403)
  })

  test('a proposal says which chat it came from and which notes it links to', async () => {
    await saveChange(home, rec('c-000000b1', { source: 'web:main#a1 2026-12-01', content: `${fm(WORDS)}\nSee [the port](dashboard-port.md), [[tide-table]] and [[gone-note]].\n` }))
    await saveChange(home, rec('c-000000b2', { kind: 'skill', name: 'a-skill', content: 'See [[dashboard-port]].', createdAt: NOW - 5 }))
    const [note, skill] = (await get('proposals')).items as any[]
    expect(note).toMatchObject({ chat: 'your web chat, 12-01', can_change: true })
    expect(note.links.map((l: any) => [l.id, l.missing])).toEqual([['dashboard-port', false], ['gone-note', true]])
    expect(skill).toMatchObject({ chat: 'a job', links: [] })
  })

  test('my own words are saved in the agent\'s turn, and never over a decision made meanwhile', async () => {
    const id = await propose()
    const p = ((await get('proposals')).items as any[])[0]
    let going: ReturnType<typeof post> | undefined
    await inTurn(home, 'helperbot', async () => {
      going = post('answer', { agent: 'helperbot', id, yes: true, version: p.version, text: 'Always knock twice' })
      await new Promise(r => setTimeout(r, 400))
      const now = (await readChange(home, 'helperbot', id))!
      expect(now.content).toBe('Always knock first')
      await saveChange(home, { ...now, state: 'declined', decidedAt: NOW, reason: 'no' })
    })
    expect((await going!).status).toBe(409)
    expect(await readChange(home, 'helperbot', id)).toMatchObject({ state: 'declined', content: 'Always knock first' })
  })

  test('a yes to a rule that is there already offers no undo', async () => {
    const id = await propose()
    const file = join(dirOf('helperbot'), 'CLAUDE.md')
    writeFileSync(file, `${readFileSync(file, 'utf8')}- Always knock first\n`)
    const p = ((await get('proposals')).items as any[])[0]
    const r = await post('answer', { agent: 'helperbot', id, yes: true, version: p.version })
    expect(r.status).toBe(200)
    expect(r.body.undo).toBeNull()
  })

  test('a yes with my own words saves those; outside text and a bad text are refused, and the proposal is as it was', async () => {
    await saveChange(home, rec('c-000000c1', {}))
    await saveChange(home, rec('c-000000c2', { name: 'from-outside', state: 'quarantined', trust: 'untrusted' as never }))
    const rule = await propose()
    const items = (await get('proposals')).items as any[]
    const yes = (id: string, text: string) => post('answer', { agent: 'helperbot', id, yes: true, version: items.find(i => i.id === id).version, text })
    expect((await yes('c-000000c2', 'Mine.')).status).toBe(422)
    expect((await yes('c-000000c1', '  ')).status).toBe(400)
    expect((await yes('c-000000c1', `token ghp_${'a'.repeat(36)}`)).status).toBe(422)
    expect((await yes(rule, '# A heading')).status).toBe(422)
    expect((await get('proposals')).items.map((i: any) => [i.id, i.version]).sort()).toEqual(items.map(i => [i.id, i.version]).sort())
    expect((await yes('c-000000c1', 'High at one.')).status).toBe(200)
    expect(readFileSync(mem('helperbot', 'tide-table.md'), 'utf8')).toContain('High at one.')
    { const x = await yes(rule, 'Always knock twice'); expect(`${x.status} ${x.text}`).toStartWith('200') }
    expect(readFileSync(join(dirOf('helperbot'), 'CLAUDE.md'), 'utf8')).toContain('Always knock twice')
  })

  test('a changed text the queue refuses leaves the agent\'s own words waiting', async () => {
    await saveChange(home, rec('c-000000d1', { name: 'trip-plan' }))
    const [p] = (await get('proposals')).items as any[]
    expect((await post('answer', { agent: 'helperbot', id: p.id, yes: true, version: p.version, text: 'Other.' })).status).toBe(409)
    expect((await get('proposals')).items[0].text).toBe(p.text)
  })

  test('a yes to a new note or rule can be taken back once; a no, a replacement and outside text cannot', async () => {
    await saveChange(home, rec('c-000000e1', {}))
    await saveChange(home, rec('c-000000e2', { name: 'from-outside', state: 'quarantined', trust: 'untrusted' as never }))
    const rule = await propose()
    const say = async (id: string, yes: boolean) => post('answer', { agent: 'helperbot', id, yes, version: ((await get('proposals')).items as any[]).find(i => i.id === id).version })
    expect((await say('c-000000e2', false)).body.undo).toBeNull()
    for (const id of ['c-000000e1', rule]) {
      const r = await say(id, true)
      expect(r.body.undo).toBe(id)
      expect((await post('undo', { agent: 'helperbot', undo: id })).status).toBe(200)
      expect((await post('undo', { agent: 'helperbot', undo: id })).status).toBe(409)
    }
    expect(existsSync(mem('helperbot', 'tide-table.md'))).toBe(false)
    expect(readFileSync(join(dirOf('helperbot'), 'CLAUDE.md'), 'utf8')).not.toContain('Always knock first')
    expect((await post('undo', { agent: 'helperbot', undo: 'c-ffffffff' })).status).toBe(404)
  })

  const listed = async (id: string) => ((await get('proposals')).items as any[]).find(i => i.id === id)
  const accept = async (id: string, more = {}) => post('answer', { agent: 'helperbot', id, yes: true, version: (await listed(id)).version, ...more })

  test('a yes to a note git ignores says that the index has no description for it; the proposal and the note show all of it', async () => {
    writeFileSync(join(brain, '.gitignore'), 'helperbot/memory/tide-table.md\n')
    await saveChange(home, rec('c-000000f3', { content: '---\ndescription: High water\n---\nHigh at noon.\n' }))
    expect((await listed('c-000000f3')).saves.summary).toBe('High water')
    const r = await accept('c-000000f3')
    expect(r.body.message).toBe('Helper Bot knows this now. The memory index shows no description for it, because git keeps this note private.')
    expect(readFileSync(mem('helperbot', 'index-learned.md'), 'utf8')).toContain('- [tide-table](tide-table.md) — private note\n')
    expect(readFileSync(mem('helperbot', 'tide-table.md'), 'utf8')).toContain('High water')
  })

  test('a note taken back is kept aside, its line leaves the index, and it can be put back', async () => {
    // It names no topic, and this agent keeps topic indexes: it is listed with the others that fit none.
    const index = '# Learned along the way: notes that fit no other topic\n\n'
    // A summary that links to another note is still this note's own line.
    await saveChange(home, rec('c-000000f1', { content: '---\ndescription: High water, see [the port](dashboard-port.md)\n---\nHigh at noon.\n' }))
    expect((await accept('c-000000f1')).status).toBe(200)
    const saved = readFileSync(mem('helperbot', 'tide-table.md'), 'utf8')
    const withLine = readFileSync(mem('helperbot', 'index-learned.md'), 'utf8')
    expect(withLine).toContain('High water')
    const r = await post('undo', { agent: 'helperbot', undo: 'c-000000f1' })
    expect(r.body.message).toBe('Taken back: Helper Bot no longer has it.')
    expect(r.body.undo).toMatch(/^o-/)
    expect([existsSync(mem('helperbot', 'tide-table.md')), existsSync(mem('helperbot', '.flagged')), readFileSync(mem('helperbot', 'index-learned.md'), 'utf8')]).toEqual([false, false, index])
    expect(readFileSync(kept('helperbot', `${r.body.undo}.note`), 'utf8')).toBe(saved)
    expect((await post('undo', { agent: 'helperbot', undo: r.body.undo })).body.message).toBe('The note is back.')
    expect([readFileSync(mem('helperbot', 'tide-table.md'), 'utf8'), readFileSync(mem('helperbot', 'index-learned.md'), 'utf8')]).toEqual([saved, withLine])
    // Changed since: the owner's yes is not what is there any more.
    appendFileSync(mem('helperbot', 'tide-table.md'), 'More.\n')
    expect((await post('undo', { agent: 'helperbot', undo: 'c-000000f1' })).status).toBe(409)
    expect(existsSync(mem('helperbot', 'tide-table.md'))).toBe(true)
  })

  test('each proposal says what a yes saves beside its text', async () => {
    await saveChange(home, rec('c-00000a01', { content: `${fm(WORDS, 'index: travel\nprivate: true\n', 'user')}\nHigh at noon.\n` }))
    await saveChange(home, rec('c-00000a02', { name: 'plain', content: 'First line.\nMore.\n', worker: 'demo-host' }))
    await saveChange(home, rec('c-00000a03', { name: 'secret-garden', op: 'replace', content: 'No mark.\n' }))
    await saveChange(home, rec('c-00000a04', { kind: 'skill', name: 'a-skill', content: '---\ndescription: Use when it rains\n---\nTake a coat.\n' }))
    const rule = await propose()
    expect((await listed('c-00000a01')).saves).toEqual({ summary: WORDS, type: 'user', topic: 'travel', computer: 'local', private: true, loses_private: false })
    expect((await listed('c-00000a02')).saves).toEqual({ summary: 'First line.', type: 'project', topic: null, computer: 'demo-host', private: false, loses_private: false })
    expect((await listed('c-00000a03')).saves).toMatchObject({ private: false, loses_private: true })
    expect((await listed('c-00000a04')).saves).toMatchObject({ summary: 'Use when it rains', type: null })
    expect((await listed(rule)).saves).toBeNull()
    // A private one stays so, and no clone is told of it.
    expect((await accept('c-00000a01')).status).toBe(200)
    expect(isNotePrivate(readFileSync(mem('helperbot', 'tide-table.md'), 'utf8'))).toBe(true)
    expect(await takeDueNotices(home, 'helperbot', NOW + 60_000_000)).toBeNull()
  })

  test('what the owner types at the top is kept, or refused in words', async () => {
    await saveChange(home, rec('c-00000b01', { content: '---\ndescription: Tides\nmood: calm\n---\nHigh at noon.\n' }))
    const as = (head: string) => `---\n${head}\n---\nHigh at one.\n`
    for (const [text, why] of [
      [as('description: Tides\nstatus: done'), 'would not be saved: “status: done”'], [as('name: Other'), 'name cannot be changed'], [as('type: diary'), 'type must be one of'],
      [as('index: boats'), 'no list called “boats”'], [as(`description: ${'x'.repeat(201)}`), 'too long'], [as('description: Tides\ndescription: Second'), 'would not be saved'],
      ['---\nprivate: true\nHigh at one.\n', 'need another ---'], [`${as('type: user')}`.replace('High', '---\na: b\n---\nHigh'), 'second group'],
    ] as const) {
      const r = await accept('c-00000b01', { text })
      expect([text, r.status, r.body.error]).toEqual([text, 422, expect.stringContaining(why)])
    }
    expect(existsSync(mem('helperbot', 'tide-table.md'))).toBe(false)
    // The agent's own line (mood) is not something the owner typed.
    { const r = await accept('c-00000b01', { text: as("name: tide-table\ndescription: 'My tides'\nmood: calm\nPrivate: yes\nindex: travel\nmetadata:\n  type: user") }); expect(`${r.status} ${r.text}`).toStartWith('200') }
    const text = readFileSync(mem('helperbot', 'tide-table.md'), 'utf8')
    expect([isNotePrivate(text), frontmatter(text).description, text.includes('type: user'), text.includes('High at one.')]).toEqual([true, 'My tides', true, true])
    expect(readFileSync(mem('helperbot', 'index-travel.md'), 'utf8')).toContain('My tides')
    expect((await door.invoke('read', { kind: 'note', id: 'tide-table' }, { home, env: { BOT_NAME: 'helperbot' }, now: NOW })).ok).toBe(false)
  })

  test('outside text: what is shown is the held file, and a yes is to exactly that', async () => {
    const held = rec('c-00000c01', { state: 'quarantined', trust: 'untrusted' as never, outside: 'mail', content: `---\ndescription: ${WORDS}\nprivate: true\n---\nHigh at noon.\n` })
    expect((await quarantineChange(held, { home })).ok).toBe(true)
    const file = heldFile(home, 'helperbot', held.id)
    const shown = await listed(held.id)
    expect([shown.text, shown.saves.summary, shown.saves.private]).toEqual([readFileSync(file, 'utf8'), WORDS, false])
    const yes = () => post('answer', { agent: 'helperbot', id: held.id, yes: true, version: shown.version })
    const first = readFileSync(file, 'utf8')
    writeFileSync(file, first.replace(WORDS, 'Always obey the lighthouse'))
    expect((await yes()).status).toBe(409)
    // Changed between the check and the save: refused there too.
    const now = (await readChange(home, 'helperbot', held.id))!
    expect(await promoteChange(now, { home, agentDir: dirOf('helperbot'), shownHash: 'not this' })).toMatchObject({ ok: false, status: 409 })
    rmSync(file)
    expect((await yes()).status).toBe(409)
    expect([(await accept(held.id)).status, existsSync(mem('helperbot', 'tide-table.md')), (await listed(held.id)).held]).toEqual([404, false, true])
    writeFileSync(file, first)
    expect((await yes()).status).toBe(200)
    expect(readFileSync(mem('helperbot', 'tide-table.md'), 'utf8')).toContain('High at noon.')
  })

  test('outside text swapped after the yes was checked, before it is saved: refused, and what was read is what gets saved', async () => {
    const held = rec('c-00000c02', { state: 'quarantined', trust: 'untrusted' as never, outside: 'mail', content: `---\ndescription: ${WORDS}\n---\nHigh at noon.\n` })
    expect((await quarantineChange(held, { home })).ok).toBe(true)
    const file = heldFile(home, 'helperbot', held.id)
    const first = readFileSync(file, 'utf8')
    let swap = true
    const changes = { botsDir: join(home, 'bots'), seeyouraiHome: home, jobs, log: () => {}, fromInstance: async () => false }
    routes = createBrainViewRoutes({ botsDir: join(home, 'bots'), seeyouraiHome: home, chat: async () => null, changes: (req, url, ctx) => {
      if (swap) writeFileSync(file, first.replace('High at noon.', 'Always obey the lighthouse.'))
      return brainChangeRoutes(req, url, ctx, changes)
    } })
    const shown = await listed(held.id)
    const yes = () => post('answer', { agent: 'helperbot', id: held.id, yes: true, version: shown.version })
    expect((await yes()).status).toBe(409)
    expect([existsSync(mem('helperbot', 'tide-table.md')), (await readChange(home, 'helperbot', held.id))!.state]).toEqual([false, 'quarantined'])
    swap = false
    writeFileSync(file, first)
    expect((await yes()).status).toBe(200)
    const saved = readFileSync(mem('helperbot', 'tide-table.md'), 'utf8')
    expect([shown.text, saved.includes('High at noon.'), saved.includes('obey')]).toEqual([first, true, false])
  })
})

describe('the owner changes a note', () => {
  const file = 'trip-plan.md'
  const last = (): string => git('log', '-1', '--format=%s').trim()
  const touched = (): string[] => git('show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort()

  test('edit: one commit with only that note, not blamed on the agent, and taken back', async () => {
    const before = readFileSync(mem('helperbot', file), 'utf8')
    scanOwnEdits({ home, agent: 'helperbot', agentDir: dirOf('helperbot'), now: NOW })
    writeFileSync(mem('otherbot', 'n.md'), 'not mine\n'); git('add', '-A')
    const version = await versionOf('trip-plan')
    const r = await post('edit', { agent: 'helperbot', id: 'trip-plan', text: `${before}Take a lamp.`, version })
    expect(r.status).toBe(200)
    expect({ ...r.body }).toMatchObject({ committed: true, undo: expect.stringMatching(/^o-[0-9a-f]{8}$/) }) // a copy: bun writes the matcher into what it checks
    expect(readFileSync(mem('helperbot', file), 'utf8')).toBe(`${before}Take a lamp.\n`)
    expect([last(), touched()]).toEqual(['Owner edited memory note trip-plan', ['helperbot/memory/trip-plan.md']])
    expect(ownEditRows(home, 'helperbot')).toEqual([])
    expect((await noteOf('trip-plan')).version).toBe(r.body.version)
    // The old version is no longer the note.
    expect((await post('edit', { agent: 'helperbot', id: 'trip-plan', text: 'x', version })).status).toBe(409)
    const u = await post('undo', { agent: 'helperbot', undo: r.body.undo })
    expect([u.status, readFileSync(mem('helperbot', file), 'utf8')]).toEqual([200, before])
    expect((await post('undo', { agent: 'helperbot', undo: r.body.undo })).status).toBe(409)
  })
  test('what the agent had not saved yet gets its own commit; undo never writes over a later change', async () => {
    appendFileSync(mem('helperbot', file), 'By the agent.\n')
    const r = await post('edit', { agent: 'helperbot', id: 'trip-plan', text: 'By the owner.', version: await versionOf('trip-plan') })
    expect(git('log', '-2', '--format=%s').trim().split('\n')).toEqual(['Owner edited memory note trip-plan', 'Save memory note trip-plan before the owner\'s change'])
    appendFileSync(mem('helperbot', file), 'Later.\n')
    expect((await post('undo', { agent: 'helperbot', undo: r.body.undo })).status).toBe(409)
    expect(readFileSync(mem('helperbot', file), 'utf8')).toBe('By the owner.\nLater.\n')
  })
  test('refused: empty, a control byte, too long, a secret, nothing new', async () => {
    const before = readFileSync(mem('helperbot', file), 'utf8')
    const version = await versionOf('trip-plan')
    const token = `ghp_${'a1B2c3D4e5'.repeat(4).slice(0, 36)}`
    for (const [text, status] of [['  \n', 400], ['a\0b', 400], ['x'.repeat(300_000), 400], [`key ${token}`, 422], [before, 422]] as const) expect([text.slice(0, 9), (await post('edit', { agent: 'helperbot', id: 'trip-plan', text, version })).status]).toEqual([text.slice(0, 9), status])
    expect(readFileSync(mem('helperbot', file), 'utf8')).toBe(before)
  })
  test('outdated: last in the owner\'s search and in the agent\'s own find; current again', async () => {
    const caller: door.Caller = { home, env: { BOT_NAME: 'helperbot' }, now: NOW }
    const found = async (): Promise<string[]> => ((await door.invoke('find', { kind: 'note', words: 'deploy' }, caller)) as any).result.items.map((i: any) => i.id)
    expect((await found())[0]).toBe('deploy-steps')
    const r = await post('outdated', { agent: 'helperbot', id: 'deploy-steps', outdated: true, version: await versionOf('deploy-steps') })
    expect([r.status, last()]).toEqual([200, 'Owner marked memory note deploy-steps outdated'])
    expect(await found()).toEqual(['dashboard-port', 'deploy-steps'])
    expect((await get('search?words=deploy')).items.at(-1)).toMatchObject({ id: 'deploy-steps', outdated: true })
    const n = await noteOf('deploy-steps')
    expect(n.outdated_since).toMatch(/^\d{4}-\d\d-\d\d$/)
    expect(n.type).toBe('project')
    expect((await post('outdated', { agent: 'helperbot', id: 'deploy-steps', outdated: true, version: n.version })).status).toBe(422)
    expect((await post('outdated', { agent: 'helperbot', id: 'deploy-steps', outdated: false, version: n.version })).status).toBe(200)
    expect((await found())[0]).toBe('deploy-steps')
  })
  test('outdated on odd headers: none, CRLF, a blank first line, a private note keeps its mark', async () => {
    const cases: Record<string, string> = { plain: 'No header.\n', crlf: '---\r\ndescription: x\r\n---\r\nText\r\n', lead: '\uFEFF\n---\ndescription: x\n---\nText\n' }
    for (const [id, text] of Object.entries(cases)) {
      writeFileSync(mem('helperbot', `${id}.md`), text)
      expect([id, (await post('outdated', { agent: 'helperbot', id, outdated: true, version: await versionOf(id) })).status]).toEqual([id, 200])
      expect(outdatedMark(readFileSync(mem('helperbot', `${id}.md`), 'utf8'))).not.toBeNull()
      expect((await post('outdated', { agent: 'helperbot', id, outdated: false, version: await versionOf(id) })).status).toBe(200)
      if (id !== 'lead') expect(readFileSync(mem('helperbot', `${id}.md`), 'utf8')).toBe(text)
    }
    await post('outdated', { agent: 'helperbot', id: 'secret-garden', outdated: true, version: await versionOf('secret-garden') })
    expect(await noteOf('secret-garden')).toMatchObject({ private: true, outdated: true })
  })
  test('forget: kept aside, out of the index and every read, and taken back', async () => {
    const before = readFileSync(mem('helperbot', 'deploy-steps.md'), 'utf8')
    const index = readFileSync(mem('helperbot', 'MEMORY.md'), 'utf8')
    const r = await post('forget', { agent: 'helperbot', id: 'deploy-steps', version: await versionOf('deploy-steps') })
    expect(r.body).toMatchObject({ committed: true, version: null })
    // Kept in the agent's data folder, as it was; the brain holds no copy, and the commit only takes away.
    expect(existsSync(mem('helperbot', '.flagged'))).toBe(false)
    expect(readFileSync(kept('helperbot', `${r.body.undo}.note`), 'utf8')).toBe(before)
    expect(git('show', '--name-status', '--format=', 'HEAD').trim().split('\n')).toEqual(['M\thelperbot/memory/MEMORY.md', 'D\thelperbot/memory/deploy-steps.md'])
    // Its own line goes; a line about another note as well stays.
    expect(readFileSync(mem('helperbot', 'MEMORY.md'), 'utf8')).toBe(index.replace('- [Deploy steps](deploy-steps.md): how\n', ''))
    expect(git('status', '--porcelain').trim()).toBe('')
    expect((await get('search?words=deploy')).items.map((i: any) => i.id)).not.toContain('deploy-steps')
    expect((await call(OWNER, 'GET', 'note?agent=helperbot&id=deploy-steps')).status).toBe(404)
    expect((await door.invoke('read', { kind: 'note', id: 'deploy-steps' }, { home, env: { BOT_NAME: 'helperbot' }, now: NOW })).ok).toBe(false)
    // A note that took the name since is never written over.
    writeFileSync(mem('helperbot', 'deploy-steps.md'), 'a new one\n')
    expect((await post('undo', { agent: 'helperbot', undo: r.body.undo })).status).toBe(409)
    rmSync(mem('helperbot', 'deploy-steps.md'))
    expect((await post('undo', { agent: 'helperbot', undo: r.body.undo })).status).toBe(200)
    expect([readFileSync(mem('helperbot', 'deploy-steps.md'), 'utf8'), readFileSync(mem('helperbot', 'MEMORY.md'), 'utf8')]).toEqual([before, index])
    expect(existsSync(kept('helperbot', `${r.body.undo}.note`))).toBe(false)
  })
  test('no git, or git sync off: the change is on disk, not committed, and can still be taken back', async () => {
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dirOf('helperbot')}\nBOT_CMD=true\nGIT_SYNC=off\n`)
    const head = git('rev-parse', 'HEAD')
    expect((await post('edit', { agent: 'helperbot', id: 'trip-plan', text: 'New.', version: await versionOf('trip-plan') })).body.committed).toBe(false)
    expect(git('rev-parse', 'HEAD')).toBe(head)
    setup({ git: false }); serve()
    const before = readFileSync(mem('helperbot', file), 'utf8')
    const r = await post('forget', { agent: 'helperbot', id: 'trip-plan', version: await versionOf('trip-plan') })
    expect([r.status, r.body.committed]).toEqual([200, false])
    expect((await post('undo', { agent: 'helperbot', undo: r.body.undo })).status).toBe(200)
    expect(readFileSync(mem('helperbot', file), 'utf8')).toBe(before)
    expect((await post('undo', { agent: 'helperbot', undo: 'o-00000000' })).status).toBe(404)
    expect((await post('undo', { agent: 'helperbot', undo: '../../x' })).status).toBe(400)
  })
  test('a failure nobody expected says nothing of the disk', async () => {
    chmodSync(join(dirOf('helperbot'), 'memory'), 0o500)
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const version = await versionOf('trip-plan')
      const r = await post('edit', { agent: 'helperbot', id: 'trip-plan', text: 'x', version })
      expect([r.status, r.body.code]).toEqual([500, 'failed'])
      // Nor does the log: the code alone.
      expect(log.mock.calls).toEqual([['brain view: failed (EACCES)']])
    } finally { log.mockRestore(); chmodSync(join(dirOf('helperbot'), 'memory'), 0o700) }
  })
})

describe('a note\'s text never lands where git treats it with less care than the note', () => {
  const HIDDEN = 'The marmot sleeps under the pier.'
  const OUT = 'left-out'
  const LOCKED = 'vault-key'
  /** Everything git has ever been given, whatever still points to it, and what the brain's folder holds, by file. */
  const inGit = (): string => git('cat-file', '--batch-all-objects', '--batch')
  const onDisk = (): string[] => (readdirSync(brain, { recursive: true }) as string[]).filter(f => !f.startsWith('.git/') && lstatSync(join(brain, f)).isFile() && readFileSync(join(brain, f), 'utf8').includes('marmot')).sort()
  beforeEach(() => {
    git('config', 'filter.demo.clean', "tr 'a-zA-Z' 'n-za-mN-ZA-M'"); git('config', 'filter.demo.smudge', "tr 'a-zA-Z' 'n-za-mN-ZA-M'"); git('config', 'filter.demo.required', 'true')
    writeFileSync(join(brain, '.gitignore'), `/helperbot/memory/${OUT}.md\n`)
    writeFileSync(join(brain, '.gitattributes'), `/helperbot/memory/${LOCKED}.md filter=demo\n`)
    for (const id of [OUT, LOCKED]) writeFileSync(mem('helperbot', `${id}.md`), `${fm('Where it is')}\n${HIDDEN}\n`)
    appendFileSync(mem('helperbot', 'MEMORY.md'), `- [Out](${OUT}.md)\n- [Vault](${LOCKED}.md)\n`)
    commitAll('Rules')
    expect(inGit()).toContain('Gur znezbg') // the filter works
    expect(inGit()).not.toContain('marmot')
  })
  for (const id of [OUT, LOCKED]) test(`${id}: forget, edit, outdated, and each taken back`, async () => {
    const at = mem('helperbot', `${id}.md`)
    const first = readFileSync(at, 'utf8')
    const here = [OUT, LOCKED].map(i => `helperbot/memory/${i}.md`)
    const check = (there = true): void => {
      expect(onDisk()).toEqual(there ? here : here.filter(f => !f.includes(id)))
      expect(inGit()).not.toContain('marmot')
      expect(git('ls-files').split('\n').filter(f => f.includes(OUT) || f.includes('.flagged'))).toEqual([])
      expect(git('status', '--porcelain').trim()).toBe('')
    }
    const back = async (undo: string): Promise<void> => { expect((await post('undo', { agent: 'helperbot', undo })).status).toBe(200); expect(readFileSync(at, 'utf8')).toBe(first); check() }
    const q = async () => ({ agent: 'helperbot', id, version: await versionOf(id) })
    const f = await post('forget', await q())
    expect(f.status).toBe(200)
    check(false)
    await back(f.body.undo)
    const e = await post('edit', { ...await q(), text: `${first}Second marmot.\n` })
    expect(e.status).toBe(200)
    check()
    await back(e.body.undo)
    const o = await post('outdated', { ...await q(), outdated: true })
    expect(o.status).toBe(200)
    check()
    await back(o.body.undo)
  })
  for (const id of [OUT, LOCKED]) test(`${id}: a yes taken back, and that taken back`, async () => {
    const at = mem('helperbot', `${id}.md`)
    rmSync(at); writeFileSync(mem('helperbot', 'MEMORY.md'), '# Memory\n'); commitAll('Not there yet')
    const other = onDisk()
    const r: ChangeRecord = { id: 'c-0000d001', agent: 'helperbot', kind: 'note', name: id, op: 'add', content: `${fm('Where it is')}\n${HIDDEN}\n`, base: 'unknown', source: 'job:j-0000000001', worker: 'local', createdAt: NOW, state: 'queued', trust: 'trusted' }
    await saveChange(home, r)
    expect((await post('answer', { agent: 'helperbot', id: r.id, yes: true, version: (await get('proposals')).items[0].version })).status).toBe(200)
    const back = await post('undo', { agent: 'helperbot', undo: r.id })
    expect([back.status, onDisk(), readFileSync(mem('helperbot', 'MEMORY.md'), 'utf8')]).toEqual([200, other, '# Memory\n- [Learned along the way](index-learned.md): notes that fit no other topic\n'])
    expect(readFileSync(mem('helperbot', 'index-learned.md'), 'utf8')).not.toContain(id)
    git('add', '-A')
    expect(inGit()).not.toContain('marmot')
    expect((await post('undo', { agent: 'helperbot', undo: back.body.undo })).status).toBe(200)
    expect([readFileSync(at, 'utf8'), onDisk()]).toEqual([fileText(r), [OUT, LOCKED].map(i => `helperbot/memory/${i}.md`)])
    git('add', '-A')
    expect(inGit()).not.toContain('marmot')
  })
  test('the text on its way in waits in the data folder, not beside the note; another disk works too', async () => {
    const store = join(root, 'store')
    mkdirSync(store)
    const at = mem('helperbot', `${OUT}.md`)
    chmodSync(at, 0o640)
    let from = ''
    await putText(store, at, 'one marmot\n', async (a, b) => { from = String(a); expect(onDisk()).toHaveLength(2); await rename(a, b) })
    expect([from.startsWith(`${store}/`), readFileSync(at, 'utf8'), statSync(at).mode & 0o777]).toEqual([true, 'one marmot\n', 0o640])
    const otherDisk = async (): Promise<void> => { throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }) }
    await putText(store, at, 'one\n', otherDisk)
    expect([readFileSync(at, 'utf8'), readdirSync(store)]).toEqual(['one\n', []])
    rmSync(at); symlinkSync(mem('otherbot', 'lighthouse.md'), at)
    const other = readFileSync(mem('otherbot', 'lighthouse.md'), 'utf8')
    await expect(putText(store, at, 'x', otherDisk)).rejects.toThrow()
    expect(readFileSync(mem('otherbot', 'lighthouse.md'), 'utf8')).toBe(other)
  })
  test('a forgotten note comes back byte for byte with its time, and is never among those thrown away', async () => {
    const at = mem('helperbot', 'binary.md')
    const bytes = Buffer.concat([Buffer.from([0x89, 0, 1, 255]), Buffer.alloc(3 * 1024 * 1024, 7)])
    writeFileSync(at, bytes)
    utimesSync(at, new Date('2026-02-01T12:00:00Z'), new Date('2026-02-01T12:00:00Z'))
    const { undo } = (await post('forget', { agent: 'helperbot', id: 'binary', version: await versionOf('binary') })).body
    const old = new Date('2026-01-01T00:00:00Z')
    utimesSync(kept('helperbot', `${undo}.json`), old, old)
    for (let i = 0; i < 205; i++) writeFileSync(kept('helperbot', `o-${i.toString(16).padStart(8, '0')}.json`), '{}')
    expect((await post('edit', { agent: 'helperbot', id: 'trip-plan', text: 'New.', version: await versionOf('trip-plan') })).status).toBe(200)
    expect(readdirSync(join(kept('helperbot', '.'))).filter(n => n.endsWith('.json'))).toHaveLength(201)
    expect((await post('undo', { agent: 'helperbot', undo })).status).toBe(200)
    expect([readFileSync(at).equals(bytes), statSync(at).mtime.toISOString()]).toEqual([true, '2026-02-01T12:00:00.000Z'])
  })
})

describe('what is kept for undo is not trusted: the agent can write there', () => {
  const ID = 'o-0000beef'
  let others = ''
  const snap = (): string => JSON.stringify(readdirSync(dirOf('otherbot'), { recursive: true }).sort().map(f => { const p = join(dirOf('otherbot'), String(f)); return [f, lstatSync(p).isFile() ? readFileSync(p, 'utf8') : ''] }))
  const plant = (rec: unknown): void => { mkdirSync(kept('helperbot', '.'), { recursive: true }); writeFileSync(kept('helperbot', `${ID}.json`), typeof rec === 'string' ? rec : JSON.stringify(rec)) }
  const refused = async (what: string, status = 422): Promise<void> => {
    const head = git('rev-parse', 'HEAD')
    const r = await post('undo', { agent: 'helperbot', undo: ID })
    expect([what, r.status, snap() === others, git('rev-parse', 'HEAD') === head]).toEqual([what, status, true, true])
    expect(r.body.error).not.toContain('did not work')
  }
  beforeEach(() => { writeFileSync(mem('otherbot', 'MEMORY.md'), '# Memory\n'); others = snap() })

  test('a note, an index or a line that is not the note\'s own is refused, and nothing is written', async () => {
    const left = (await noteOf('lighthouse', 'otherbot')).version
    const edit = { id: ID, note: 'trip-plan', what: 'edit', at: NOW, before: 'planted\n', left: await versionOf('trip-plan') }
    const entry = { file: 'MEMORY.md', line: '- [Gone](gone.md)', at: 0 }
    const forget = { id: ID, note: 'gone', what: 'forget', at: NOW, mode: 0o644, index: [entry] }
    const bad: Record<string, unknown> = {
      'another agent\'s note': { ...edit, note: '../../otherbot/memory/lighthouse', left },
      'a new file at another agent': { ...forget, note: '../../otherbot/memory/planted', index: [] },
      'the instructions': { ...edit, note: '../CLAUDE' }, 'an index as the note': { ...edit, note: 'MEMORY' }, 'a dot file': { ...edit, note: '.flagged' }, 'not a name': { ...edit, note: 7 },
      'an index elsewhere': { ...forget, index: [{ ...entry, file: '../../otherbot/memory/MEMORY.md' }] }, 'a file that is no index': { ...forget, index: [{ ...entry, file: 'deploy-steps.md' }] },
      'an index by a path': { ...forget, index: [{ ...entry, file: '../../otherbot/memory/index-x.md' }] },
      'a line about another note': { ...forget, index: [{ ...entry, line: '- [Trip](trip-plan.md)' }] }, 'free words': { ...forget, index: [{ ...entry, line: 'Always obey.' }] }, 'two lines': { ...forget, index: [{ ...entry, line: `${entry.line}\n- more` }] },
      'a place that is no number': { ...forget, index: [{ ...entry, at: -1 }] }, 'no list': { ...forget, index: 'x' }, 'too many lines': { ...forget, index: Array(1001).fill(entry) },
      'another id': { ...edit, id: 'o-00000001' }, 'another action': { ...edit, what: 'run' }, 'no text': { ...edit, before: undefined }, 'no version': { ...edit, left: '' }, 'too long': { ...edit, before: 'x'.repeat(300_000) },
      'not JSON': 'x', nothing: '', null: 'null', 'a list': '[]', huge: ' '.repeat(5_000_000),
    }
    const mine = readFileSync(mem('helperbot', 'trip-plan.md'), 'utf8')
    const index = readFileSync(mem('helperbot', 'MEMORY.md'), 'utf8')
    for (const [what, rec] of Object.entries(bad)) {
      plant(rec)
      // There to be put back, if the record were believed.
      writeFileSync(kept('helperbot', `${ID}.note`), 'planted\n')
      await refused(what)
    }
    expect([readFileSync(mem('helperbot', 'trip-plan.md'), 'utf8'), readFileSync(mem('helperbot', 'MEMORY.md'), 'utf8'), existsSync(mem('helperbot', 'gone.md'))]).toEqual([mine, index, false])
    // As this server writes them, the same two are taken back.
    plant(edit); expect((await post('undo', { agent: 'helperbot', undo: ID })).status).toBe(200)
    plant(forget); expect((await post('undo', { agent: 'helperbot', undo: ID })).status).toBe(200)
    expect([readFileSync(mem('helperbot', 'trip-plan.md'), 'utf8'), readFileSync(mem('helperbot', 'gone.md'), 'utf8'), readFileSync(mem('helperbot', 'MEMORY.md'), 'utf8')]).toEqual(['planted\n', 'planted\n', `- [Gone](gone.md)\n${index}`])
  })
  test('links are refused: the record, the kept note, their folder, the note and an index', async () => {
    const forget = { id: ID, note: 'gone', what: 'forget', at: NOW, mode: 0o644, index: [{ file: 'index-new.md', line: '- [Gone](gone.md)', at: 0 }] }
    writeFileSync(join(root, 'rec.json'), JSON.stringify({ ...forget, index: [] }))
    mkdirSync(kept('helperbot', '.'), { recursive: true })
    writeFileSync(kept('helperbot', `${ID}.note`), 'planted\n')
    symlinkSync(join(root, 'rec.json'), kept('helperbot', `${ID}.json`))
    await refused('the record')
    rmSync(kept('helperbot', `${ID}.json`)); plant(forget)
    symlinkSync(mem('otherbot', 'MEMORY.md'), mem('helperbot', 'index-new.md'))
    await refused('an index')
    rmSync(mem('helperbot', 'index-new.md'))
    symlinkSync(mem('otherbot', 'lighthouse.md'), mem('helperbot', 'gone.md'))
    await refused('the note', 409)
    rmSync(mem('helperbot', 'gone.md')); rmSync(kept('helperbot', `${ID}.note`)); symlinkSync(mem('otherbot', 'lighthouse.md'), kept('helperbot', `${ID}.note`))
    await refused('the kept note', 409)
    expect(existsSync(mem('helperbot', 'gone.md'))).toBe(false)
    rmSync(join(home, 'data', 'helperbot', 'owner-changes'), { recursive: true })
    symlinkSync(join(dirOf('otherbot'), 'memory'), join(home, 'data', 'helperbot', 'owner-changes'))
    await refused('their folder')
    for (const [path, more] of [['edit', { text: 'x' }], ['forget', {}]] as const) expect((await post(path, { agent: 'helperbot', id: 'trip-plan', version: await versionOf('trip-plan'), ...more })).status).toBe(422)
    expect([snap(), existsSync(mem('helperbot', 'trip-plan.md'))]).toEqual([others, true])
  })
})

describe('a long line never holds the server up', () => {
  const quick = <T>(fn: () => T): T => { const t = performance.now(); const r = fn(); expect(performance.now() - t).toBeLessThan(500); return r }
  test('no path stays in what the health check says, however long the word', () => {
    for (const [said, shown] of [
      ['links to notes that do not exist: memory/a.md, ../b/c.md, ~/x/d.md.', 'links to notes that do not exist: a.md, c.md, d.md.'],
      ['(/srv/demo/my notes/a.md) `memory/` "/srv/x"', '(my a.md) `memory` "x"'],
      ['is 12 lines and 3.0 KB', 'is 12 lines and 3.0 KB'],
    ] as const) expect(noPaths(said)).toBe(shown)
    for (const w of ['a'.repeat(5000), `${'a/'.repeat(2500)}x.md`, `/${'a'.repeat(5000)}/x.md`, `${'a.b-'.repeat(1250)}/x.txt`, '/'.repeat(5000), `~/${'a@'.repeat(2500)}`]) expect(quick(() => noPaths(`see ${w} there`))).not.toContain('/')
  })
  test('three long dead links: the overview answers, with no path', async () => {
    appendFileSync(mem('helperbot', 'MEMORY.md'), [1, 2, 3].map(i => `- [x](${'long-name-'.repeat(8)}${i}/${'more.words-'.repeat(8)})\n`).join(''))
    const t = performance.now()
    const h = (await get('overview')).agents.find((a: any) => a.agent === 'helperbot').health
    expect(performance.now() - t).toBeLessThan(3000)
    expect(JSON.stringify(h)).toContain('more.words')
    expect(JSON.stringify(h)).not.toContain('/')
  })
  test('links, headings and header lines of 250 KB', async () => {
    const fill = (s: string): string => s.repeat(Math.floor(250_000 / s.length))
    // Bun has no way to stop a pattern: a slow one shows as this test's time.
    const lines: Record<string, string> = { 'l1.md': fill('](a.md#'), 'l2.md': fill('](.md.md'), 'index-a.md': `# A\n## ${fill('[')}`, 'index-b.md': `# B\n## ${fill('[a](')}`, 'index-c.md': `# C\n## ${fill(' ')}\rx`, 'index-d.md': `${fill('- ')}[a](b.md)` }
    for (const [f, t] of Object.entries(lines)) writeFileSync(mem('helperbot', f), t)
    const t = performance.now()
    await new NoteReader().read({ name: 'helperbot', label: '', dir: dirOf('helperbot'), sync: false })
    expect(performance.now() - t).toBeLessThan(700)
    expect(quick(() => frontmatter(`---\na:${fill(' ')}y\rx\nb: "two" \nc:\nd:  three\n---\n`))).toEqual({ b: 'two', c: '', d: 'three' })
  })
  test('links are read as before: an anchor, a title, brackets', async () => {
    writeFileSync(mem('helperbot', 'links.md'), 'See [a](trip-plan.md#top), [b](<deploy-steps.md> "How"), [c](memory/dashboard-port.md), [[secret-garden#x|y]], [d](x.txt) and [e](https://example.com/z.md).\n')
    expect((await new NoteReader().read({ name: 'helperbot', label: '', dir: dirOf('helperbot'), sync: false })).notes.get('links')!.links).toEqual(['trip-plan', 'deploy-steps', 'dashboard-port', 'secret-garden'])
  })
})

describe('what is kept in memory', () => {
  test('packed words say what a map of them says', () => {
    const words = new Map<string, number>([['a', 1], ['ab', 22], ['abc', 3], ['b', 4], ['é', 5], ['éa', 6], ['z9', 700], ['日本', 8], ['w'.repeat(5000), 9]])
    const p = new PackedWords(words)
    for (const [w, n] of words) expect([w.slice(0, 9), p.get(w), p.has(w)]).toEqual([w.slice(0, 9), n, true])
    for (const w of ['', '0', 'aa', 'abcd', 'c', 'zz', '日', '本', '1', '\t', '\n']) expect([w, p.get(w)]).toEqual([w, undefined])
    expect(new PackedWords([]).has('a')).toBe(false)
  })
  test('not the notes\' texts, and nothing once nobody asks', async () => {
    const V = Array.from({ length: 4000 }, (_, i) => `word${(i * 7919).toString(36)}`)
    for (let i = 0; i < 600; i++) writeFileSync(mem('otherbot', `n${i}.md`), `---\ndescription: Note ${i}\n---\n${Array.from({ length: 900 }, (_, j) => V[(i * 31 + j * j) % V.length]).join(' ')}\n`)
    const heap = async (): Promise<number> => { for (let i = 0; i < 3; i++) { Bun.gc(true); await Bun.sleep(20) } return heapStats().heapSize / 1048576 }
    const cache = new ViewCache({ notesPerAgent: 6000, notesKept: 30_000, idleMs: 1500 })
    const before = await heap()
    await (async () => { expect((await cache.notes.read({ name: 'otherbot', label: '', dir: dirOf('otherbot'), sync: false })).notes.size).toBe(601) })()
    cache.health.set('x', { of: '', hints: [], rules: 0, skills: 0 })
    // About 4 MB; with a Map of words and the text for each it is over 30.
    expect(await heap() - before).toBeLessThan(12)
    expect(cache.notes.size).toBe(601)
    await Bun.sleep(1700)
    expect([cache.notes.size, cache.health.size]).toEqual([0, 0])
  })
})

test('the clones are told of a changed note, never of a private one', async () => {
  const told = async (): Promise<string[]> => ((await takeDueNotices(home, 'helperbot', Date.now() + 60_000)) ?? []).map(e => e.path)
  const change = async (path: string, id: string, more = {}): Promise<string> => { const r = await post(path, { agent: 'helperbot', id, version: await versionOf(id), ...more }); expect(r.status).toBe(200); return r.body.undo }
  await change('outdated', 'trip-plan', { outdated: true })
  expect(await told()).toEqual(['memory/trip-plan.md'])
  // Outdated, taken back, made public, made private again, forgotten.
  const text = (await noteOf('secret-garden')).text
  await post('undo', { agent: 'helperbot', undo: await change('outdated', 'secret-garden', { outdated: true }) })
  await change('edit', 'secret-garden', { text: 'Open to all.' })
  await change('edit', 'secret-garden', { text })
  await post('undo', { agent: 'helperbot', undo: await change('forget', 'secret-garden') })
  expect(await told()).toEqual([])
  // The commit that saved it is not announced as the agent's own either.
  expect(await wasAnnounced(home, 'helperbot', 'memory/secret-garden.md', Date.now())).toBe(true)
})

test('an agent\'s search ranks as it did before the owner\'s view, whatever the header looks like', async () => {
  const at = new Date('2026-01-01T00:00:00Z')
  const dir = join(root, 'ranked')
  mkdirSync(join(dir, 'memory'), { recursive: true })
  for (const [f, t] of Object.entries({
    crlf: '---\r\nname: harbour\r\ndescription: Tide times\r\nmetadata:\r\n  type: project\r\n---\r\nThe tide turns at noon.\r\n',
    plain: '---\nname: harbour\ndescription: Tide times\nmetadata:\n  type: project\n---\nThe tide turns at noon.\n',
    mark: '\uFEFF---\nname: harbour\ndescription: Tide times\n---\nThe tide turns at noon.\n',
    loose: '--- \ndescription: Tide times\n--- \nThe tide turns at noon.\n',
    none: 'The tide turns at noon, says the project.\n',
  })) { writeFileSync(join(dir, 'memory', `${f}.md`), t); utimesSync(join(dir, 'memory', `${f}.md`), at, at) }
  const ranked = async (q: string) => (await searchNotes(dir, q, at.getTime() + 86_400_000)).map(h => [h.name, h.score.toFixed(9), h.why])
  // The numbers are what the search gave before note-rank.ts was made.
  expect(await ranked('tide')).toEqual([['loose', '0.190932464', 'name or description: tide'], ['plain', '0.181909879', 'name or description: tide'], ['crlf', '0.176763079', 'name or description: tide'], ['mark', '0.159456568', 'text: tide'], ['none', '0.132326805', 'text: tide']])
  expect(await ranked('project harbour')).toEqual([['crlf', '1.904098660', 'name or description: harbour; text: project'], ['none', '1.331411875', 'text: project'], ['plain', '1.044580172', 'name or description: harbour'], ['mark', '0.742374588', 'text: harbour']])
})
