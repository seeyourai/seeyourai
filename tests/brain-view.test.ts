// The owner's view of a brain (src/brain-api/owner): each read and action, who is refused, and the wall that keeps private notes out
// of every answer an agent or a tool can get. All names and notes are invented.

import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { scopeAllows } from '../src/access/scope-policy.ts'
import { NoteReader } from '../src/brain-api/owner/notes.ts'
import { createBrainViewRoutes } from '../src/brain-api/owner/routes.ts'
import * as door from '../src/brain-api/index.ts'
import { brainChangeRoutes } from '../src/brain-care/changes-routes.ts'
import { listChanges, saveChange, type ChangeRecord } from '../src/brain/brain-changes.ts'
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
  routes = createBrainViewRoutes({ botsDir: join(home, 'bots'), seeyouraiHome: home, changes: (req, url, ctx) => brainChangeRoutes(req, url, ctx, changes) })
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
const versionOf = async (id: string): Promise<string> => (await noteOf(id)).version

describe('who may', () => {
  const READS = ['overview', 'map', 'search?words=lighthouse', 'note?agent=helperbot&id=secret-garden', 'history?agent=helperbot&id=secret-garden', 'proposals']
  const WRITES = ['answer', 'edit', 'outdated', 'forget', 'undo']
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
    expect(users).toEqual(['commands/web-routes.ts'])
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
    const kept = readdirSync(mem('helperbot', '.flagged'))
    expect(kept).toEqual([`deploy-steps-${r.body.undo}.md`])
    expect(readFileSync(mem('helperbot', `.flagged/${kept[0]}`), 'utf8')).toBe(before)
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
    expect(readdirSync(mem('helperbot', '.flagged'))).toEqual([])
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
    try {
      const version = await versionOf('trip-plan')
      const r = await post('edit', { agent: 'helperbot', id: 'trip-plan', text: 'x', version })
      expect([r.status, r.body.code]).toEqual([500, 'failed'])
    } finally { chmodSync(join(dirOf('helperbot'), 'memory'), 0o700) }
  })
})
