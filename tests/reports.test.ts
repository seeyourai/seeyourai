// Reports (src/reports): what is read from an agent's folder, and who may read it. The access half runs the real gate
// and the real routes in process. Names and write-ups are invented.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAX_REPORT_BYTES, reportHref, reportsFor } from '../src/reports/index.ts'
import { partsOf, summaryOf } from '../src/reports/store.ts'
import { splitLinks } from '../src/ui/chat-links.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { SESSION_COOKIE } from '../src/access/cookie.ts'
import { authDir, createSession, loadAuth, saveAuth } from '../src/access/auth-store.ts'
import { createDeviceRequestStore, mintPersonSession } from '../src/access/device-requests.ts'
import { createGate } from '../src/access/gate.ts'
import { HOST_CALL } from '../src/access/host-credential.ts'
import { addPerson } from '../src/access/people.ts'
import { mkdtemp } from './tmp'

const homes: string[] = []
afterEach(async () => { for (const h of homes.splice(0)) await rm(h, { recursive: true, force: true }) })

async function folder(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'syai-reports-'))
  homes.push(dir)
  return dir
}
async function put(dir: string, file: string, text: string, mtime?: number): Promise<void> {
  await mkdir(join(dir, 'reports'), { recursive: true })
  await writeFile(join(dir, 'reports', file), text)
  if (mtime) await utimes(join(dir, 'reports', file), mtime, mtime)
}
const read = (agents: { name: string; dir: string }[]) => reportsFor({ via: 'session' }, agents)!

describe('what is read', () => {
  test('newest first across agents, with the title and the first plain sentence; search covers title and text', async () => {
    const garden = await folder()
    const trip = await folder()
    await put(garden, '2026-03-02-compost.md', '# Compost ratios\n\n**The main point:** three parts [brown](https://example.com) to one green. Turn it weekly.\n')
    await put(garden, '2026-03-09-slugs.md', '# Slugs\n\n## Why\n\n- beer traps\n\nCopper tape works best.\n', 1_000)
    await put(trip, '2026-03-09-trains.md', '# Night trains\n\nBook the lower bunk early.\n', 2_000)
    const agents = [{ name: 'gardenbot', dir: garden }, { name: 'tripbot', dir: trip }]
    const all = await read(agents).list()
    expect(all.reports.map(r => [r.agent, r.date, r.title, r.summary])).toEqual([
      ['tripbot', '2026-03-09', 'Night trains', 'Book the lower bunk early.'],
      ['gardenbot', '2026-03-09', 'Slugs', 'Copper tape works best.'],
      ['gardenbot', '2026-03-02', 'Compost ratios', 'The main point: three parts brown to one green.'],
    ])
    expect(all.agents).toEqual(['gardenbot', 'tripbot'])
    expect((await read(agents).list({ agent: 'gardenbot' })).reports).toHaveLength(2)
    // In the text only, and in the title only, whatever the case. The filter's choices do not shrink with the search.
    expect(await read(agents).list({ q: 'BEER' })).toMatchObject({ reports: [{ title: 'Slugs' }], agents: ['gardenbot', 'tripbot'] })
    expect((await read(agents).list({ q: 'night' })).reports.map(r => r.title)).toEqual(['Night trains'])
    expect(await read(agents).read('gardenbot', '2026-03-02-compost')).toMatchObject({
      title: 'Compost ratios', text: '**The main point:** three parts [brown](https://example.com) to one green. Turn it weekly.',
    })
    expect(reportHref('gardenbot', '2026-03-02-compost')).toBe('/reports/gardenbot/2026-03-02-compost')
  })

  test("the link an agent gives is tappable in the dashboard's chat", () => {
    const linked = (text: string) => splitLinks(text, true).filter(p => p.kind === 'link').map(p => p.text)
    const href = reportHref('helperbot', '2026-03-02-v1.2-soil')
    expect(linked(`Written up: ${href}. Short.`)).toEqual([href])
    expect(linked(`(${href})`)).toEqual([href])
    for (const not of [`x${href}`, '/reports/helperbot/notes', `${href}/more`, '/reports']) expect([not, linked(not)]).toEqual([not, []])
  })

  test('only regular, well named, small .md files directly in reports/, and never through a link', async () => {
    const dir = await folder()
    const outside = await folder()
    await writeFile(join(outside, 'secret.md'), '# Secret\n\nNot for the page.\n')
    await put(dir, '2026-03-02-good.md', '# Good\n\nYes.\n')
    await put(dir, 'notes.md', '# No date\n')
    await put(dir, '2026-13-40-no-such-day.md', '# Bad date\n')
    await put(dir, '2026-03-02-.hidden.md', '# Bad slug\n')
    await put(dir, '2026-03-02-text.txt', '# Not markdown\n')
    await put(dir, '2026-03-02-huge.md', `# Huge\n${'x'.repeat(MAX_REPORT_BYTES)}`)
    await put(dir, '2026-03-02-binary.md', '# Binary\n\0\n')
    await mkdir(join(dir, 'reports', '2026-03-02-folder.md'))
    await mkdir(join(dir, 'reports', 'older'))
    await writeFile(join(dir, 'reports', 'older', '2026-03-02-nested.md'), '# Nested\n')
    await symlink(join(outside, 'secret.md'), join(dir, 'reports', '2026-03-02-linked.md'))
    const reports = read([{ name: 'helperbot', dir }])
    expect((await reports.list()).reports.map(r => r.name)).toEqual(['2026-03-02-good'])
    expect((await reports.list({ q: 'secret' })).reports).toEqual([])
    for (const name of [
      '2026-03-02-linked', '2026-03-02-huge', 'notes', '2026-03-02-good.md', '../reports/2026-03-02-good',
      'older/2026-03-02-nested', `${outside}/secret`,
    ]) expect([name, await reports.read('helperbot', name)]).toEqual([name, null])
    expect(await reports.read('otherbot', '2026-03-02-good')).toBeNull()

    // The reports folder itself as a link is not followed either.
    const linked = await folder()
    await put(outside, '2026-03-02-private.md', '# Private\n')
    await symlink(join(outside, 'reports'), join(linked, 'reports'))
    expect(await read([{ name: 'helperbot', dir: linked }]).list()).toEqual({ reports: [], agents: [] })
    expect(await read([{ name: 'helperbot', dir: linked }]).read('helperbot', '2026-03-02-private')).toBeNull()
  })

  test('a title line, frontmatter, and a file without either', () => {
    expect(partsOf('---\nname: x\n---\n\n# Kept **bold** #\r\nBody.\r\n', '2026-03-02-x')).toEqual({ title: 'Kept bold', text: 'Body.' })
    expect(partsOf('Just text.', '2026-03-02-soil-test')).toEqual({ title: 'soil test', text: 'Just text.' })
    expect(summaryOf('```\ncode. here.\n```\n> quote.\n| a |\n\nWe saw `v1.2` work! Then more.')).toBe('We saw v1.2 work!')
    expect(summaryOf('## Only a heading')).toBe('')
    expect(summaryOf('word '.repeat(100))).toHaveLength(200)
  })
})

test("the dashboard's addresses: the list, and one report under its agent", async () => {
  // Imported by a computed name: a browser file, outside the test tsconfig's libs.
  const ui = (f: string) => import(`../src/ui/${f}`)
  const { parseRoute } = (await ui('App.tsx')) as { parseRoute(p: string): object }
  expect(parseRoute('/reports?agent=helperbot')).toEqual({ kind: 'tab', tab: 'reports' })
  expect(parseRoute(reportHref('helperbot', '2026-03-02-v1.2-soil'))).toEqual({ kind: 'report', tab: 'reports', bot: 'helperbot', report: '2026-03-02-v1.2-soil' })
})

// ------------------------------------------------------------------ who may read

const NOW = Date.now()
const BASE = 'https://127.0.0.1:4300'
const PEER = '192.0.2.7'
const LIST = '/api/reports'
const ONE = '/api/reports/helperbot/2026-03-02-compost'

async function rig(o: { enforce?: boolean } = {}) {
  const home = await folder()
  const dir = authDir(home)
  await mkdir(join(home, 'bots'), { recursive: true })
  const bots = ['helperbot', 'gardenbot'].map((name, i) => ({ name, id: `agent_${'ab'[i]!.repeat(32)}`, username: name }))
  for (const b of bots) {
    await put(join(home, 'brains', b.name), '2026-03-02-compost.md', `# ${b.name} compost\n\nOwner only words.\n`)
    await writeFile(join(home, 'bots', `${b.name}.env`), `BOT_ID=${b.id}\nBOT_DIR=${join(home, 'brains', b.name)}\nBOT_CMD=true\n`)
  }
  await saveAuth(dir, { ...(await loadAuth(dir)), enforce: o.enforce ?? true, pinHash: 'x' })
  const session = async (scope?: 'full' | 'no-terminal' | 'chat') =>
    (await createSession(dir, 'demo', { meta: scope ? { kind: 'device', scope } : { method: 'PIN' } }))!
  const member = async () => {
    const alex = await addPerson(dir, { name: 'Alex', agents: ['helperbot'] }, bots, NOW)
    if (!alex.ok) throw new Error('person')
    const store = createDeviceRequestStore(dir)
    const made = await store.request({ ip: '192.0.2.11', name: 'demo-phone', device: 'Chrome on Android', shortSignIn: null, https: true }, NOW)
    if (made.kind !== 'created') throw new Error('request')
    await store.decide(made.request.id, 'approved-member', NOW, undefined, undefined, { personId: alex.person.id })
    const c = await store.claim(made.request.id, made.secret, NOW)
    if (c.kind !== 'approved') throw new Error('claim')
    return (await mintPersonSession(dir, c.request, { shortSignIn: false, ttlMs: 86_400_000, now: NOW, secure: true }))!.token
  }
  const web = webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false, remotePeers: async () => [] })
  const gate = createGate({
    authDirPath: dir, botsHome: home, peerAccess: { trustLoopback: true, extraCidrs: '192.0.2.0/24' }, loginOnly: { cidrs: [] },
    verifyHost: async ip => (ip === '100.64.0.3' ? { kind: 'listed', name: 'demo-host', aliases: [], chat: true } : { kind: 'unknown' }),
    tokenOf: req => new RegExp(`${SESSION_COOKIE}=([^;]+)`).exec(req.headers.get('cookie') ?? '')?.[1], logRefusal: () => {}, log: () => {},
  })
  const get = async (path: string, token: string | null, x: { peer?: string; headers?: Record<string, string> } = {}) => {
    const make = () => new Request(`${BASE}${path}`, { headers: { host: '127.0.0.1:4300', ...(token ? { cookie: `${SESSION_COOKIE}=${token}` } : {}), ...x.headers } })
    const peer = x.peer ?? PEER
    const req = make()
    const g = await gate(req, new URL(req.url), peer)
    const res = 'response' in g ? g.response : (await web(make(), { peerIp: peer, ...g }))!
    return { status: res.status, body: await res.text() }
  }
  return { home, get, session, member }
}

/** Refused, and the answer says nothing of any report: no list, no count, no title, no text. */
const nothing = (r: { status: number; body: string }) => {
  expect([401, 403]).toContain(r.status)
  expect(r.body).not.toMatch(/compost|Owner only|gardenbot|"reports"|"agents"/)
}

describe('who may read', () => {
  test('the owner, a Full, a No Terminal and a Chat-only device read every agent here, as they read its chat', async () => {
    const r = await rig()
    for (const scope of [undefined, 'full', 'no-terminal', 'chat'] as const) {
      const token = await r.session(scope)
      const list = await r.get(LIST, token)
      expect([scope, list.status]).toEqual([scope, 200])
      expect(JSON.parse(list.body).agents).toEqual(['gardenbot', 'helperbot'])
      expect((await r.get(ONE, token)).body).toContain('Owner only words.')
      expect((await r.get('/api/chat/helperbot/threads', token)).status).toBe(200)
      expect((await r.get('/api/reports/helperbot/2026-03-02-nothing', token)).status).toBe(404)
      expect((await r.get('/api/reports/helperbot/..%2F..%2F..%2Fbots%2Fhelperbot.env', token)).status).not.toBe(200)
    }
  })

  test('a member gets no list, no count and no report by name, even of their own agent', async () => {
    const r = await rig()
    const token = await r.member()
    expect((await r.get('/api/chat/helperbot/threads', token)).status).toBe(200)
    for (const path of [LIST, `${LIST}?agent=helperbot`, `${LIST}?q=compost`, ONE, '/api/reports/gardenbot/2026-03-02-compost']) {
      nothing(await r.get(path, token))
    }
  })

  test('another computer gets nothing, sign-in required or not', async () => {
    for (const enforce of [true, false]) {
      const r = await rig({ enforce })
      for (const path of [LIST, ONE]) nothing(await r.get(path, null, { peer: '100.64.0.3', headers: HOST_CALL }))
    }
  })

  test('not signed in gets nothing, sign-in required or not, from a phone or from another computer that does not say so', async () => {
    for (const enforce of [true, false]) {
      const r = await rig({ enforce })
      for (const peer of [PEER, '100.64.0.3']) for (const path of [LIST, `${LIST}?count=1&agent=helperbot`, ONE]) nothing(await r.get(path, null, { peer }))
      // Signed in, or at this computer itself: as before.
      expect(JSON.parse((await r.get(`${LIST}?count=1&agent=helperbot`, await r.session())).body)).toEqual({ count: 1 })
      expect((await r.get(ONE, await r.session())).status).toBe(200)
      expect((await r.get(ONE, null, { peer: '127.0.0.1' })).status).toBe(200)
    }
  })

  test('the module itself refuses a member, another computer, a worker and a lesser gate answer', () => {
    for (const ctx of [
      { access: 'full', scope: 'member' }, { access: 'full', person: { id: 'per_x', agents: ['helperbot'] } },
      { access: 'host', via: 'host' }, { access: 'full', via: 'worker' }, { access: 'full', via: 'perimeter' }, { access: 'full' }, { access: 'login-only' },
    ]) expect([ctx, reportsFor(ctx as never, [])]).toEqual([ctx, null])
  })
})
