// One machine, one group: a computer that is also a worker (enrolled under another name) stands once in the side menu and on
// Home, joined by its node id only, and goes by one name, which the owner may change (computers/view.ts).

import { afterAll, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { computerGroups, isOpenBot, lastLine, listLayout, rowFacts, rowWord, type ListBot } from '../src/ui/bot-list.ts'
import { offlineItems } from '../src/ui/home-list.ts'
import { checkGivenName, findMachine, machines } from '../src/computers/view.ts'
import { computerNameRoutes, readComputerNames } from '../src/computers/name-routes.ts'
import { computerLabel, hostLabel, setComputerNames } from '../src/lib/core/local-worker.ts'
import type { RouteCtx } from '../src/access/index.ts'

// Browser files, imported by a computed name (outside the test tsconfig's libs).
const ui = (f: string) => import(`../src/ui/${f}`)
const { shownNames } = (await ui('computer-merge.ts')) as { shownNames(p: unknown[], w: unknown[], g?: Record<string, string>): { byWorker: Record<string, string>; byHost: Record<string, string> } }
const { resolveComputer } = (await ui('computer-page.ts')) as { resolveComputer(n: string, p: unknown[], w: unknown[]): { peer?: { name: string }; worker?: { name: string } } | null }

const at = '2026-12-02T14:00:00.000Z'
const peer = (name: string, nodeId: string | undefined, o: object = {}) => ({ name, ...(nodeId ? { nodeId } : {}), ip: '100.64.0.9', self: false, reachable: true, ...o })
const worker = (name: string, nodeId: string | undefined, o: object = {}) => ({ name, ...(nodeId ? { nodeId } : {}), connected: true, ...o })
const self = peer('demo-host', 'n-host', { self: true })
const agent = (bot: string, host: string, reachable = true, o: Partial<ListBot> = {}): ListBot => ({ bot: `${bot}@${host}`, running: reachable, remote: { host, bot, reachable, seenAt: at }, ...o })
const steward = (host: string, state: 'ready' | 'offline' | 'off' = 'ready', o: Partial<ListBot> = {}): ListBot => ({ ...agent('steward', host, state !== 'offline', o), maintainer: true, workerSteward: state })
const groups = (bots: ListBot[], peers: ReturnType<typeof peer>[], workers: ReturnType<typeof worker>[]) =>
  computerGroups({ bots }, peers, b => rowFacts(b, null, null, null), workers)
const shape = (g: ReturnType<typeof groups>) => g.slice(1).map(x => [x.host, x.bots.map(b => b.bot).sort()])
const layout = (g: ReturnType<typeof groups>, chosen?: (id: string) => boolean | null) =>
  listLayout(g, { factsOf: b => rowFacts(b, null, null, null), unreadOf: () => 0, now: Date.parse(at), ...(chosen ? { chosen } : {}) })

const linux = peer('demo-linux', 'n-lin')
const box = worker('helperbot-box', 'n-lin')
const own = [agent('helperbot', 'demo-linux'), agent('steward', 'demo-linux', true, { maintainer: true })]

describe('one group per machine', () => {
  test('joined by node id: the worker\'s Steward and the computer\'s agents together, the Steward once', () => {
    const g = groups([...own, steward('helperbot-box')], [self, linux], [box])
    expect(shape(g)).toEqual([['demo-linux', ['helperbot@demo-linux', 'steward@helperbot-box']]])
    const part = layout(g).others[0]!
    expect(part.stewards.map(b => b.bot)).toEqual(['steward@helperbot-box'])
    expect(part.count).toBe(2)
    // The address that is not listed still opens the row that is.
    for (const bot of ['steward@helperbot-box', 'steward@demo-linux']) expect(isOpenBot(part.stewards[0]!, { kind: 'bot', bot })).toBe(true)
  })

  test('the Steward with the newer conversation is the one listed, so nothing new is hidden', () => {
    const said = (ts: string) => ({ lastChat: { direction: 'out' as const, text: 'done', ts } })
    const g = groups([agent('steward', 'demo-linux', true, { maintainer: true, ...said('2026-12-02T13:00:00Z') }), steward('helperbot-box', 'ready', said('2026-12-02T12:00:00Z'))], [self, linux], [box])
    expect(shape(g)).toEqual([['demo-linux', ['steward@demo-linux']]])
  })

  test('two computers with alike names stay apart, also when a worker has the name of another computer', () => {
    expect(shape(groups([...own, steward('demo-linux-2')], [self, linux], [worker('demo-linux-2', 'n-other')])).map(x => x[0]).sort()).toEqual(['demo-linux', 'demo-linux-2'])
    const g = groups([agent('helperbot', 'demo-linux'), steward('demo-linux')], [self, linux], [worker('demo-linux', 'n-other')])
    expect(shape(g)).toEqual([['demo-linux', ['helperbot@demo-linux']], ['demo-linux', ['steward@demo-linux']]])
    expect(new Set(layout(g).others.map(c => c.id)).size).toBe(2)
  })

  test('a worker with no node id, or whose computer is not listed, is a group of its own', () => {
    expect(shape(groups([...own, steward('helperbot-box')], [self, linux], [worker('helperbot-box', undefined)])).length).toBe(2)
    expect(shape(groups([steward('helperbot-box')], [self], [box]))).toEqual([['helperbot-box', ['steward@helperbot-box']]])
  })

  test('this computer\'s own worker adds no second Steward', () => {
    const g = groups([{ bot: 'steward', running: true, maintainer: true }, steward('helperbot-box')], [self], [worker('helperbot-box', 'n-host')])
    expect(g.map(x => x.bots.map(b => b.bot))).toEqual([['steward']])
  })
})

describe('online or not', () => {
  const down = peer('demo-linux', 'n-lin', { reachable: false })
  const bots = [agent('helperbot', 'demo-linux', false), steward('helperbot-box')]

  test('worker connected, dashboard not answering: the computer is not offline, its agents cannot be reached', () => {
    const g = groups(bots, [self, down], [box])
    expect(g[1]).toMatchObject({ reachable: true, answering: false })
    const part = layout(g).others[0]!
    expect(part.trouble).toBe('agents not answering')
    expect(part.stopped).toEqual([])
    const mine = part.awake[0]!
    expect(rowWord(rowFacts(mine, null, null, null))).toBe('not reachable')
    expect(lastLine(mine)).toBe('Can’t be reached right now')
    expect(offlineItems(g, x => x, [box], [self, down])).toEqual([])
  })

  test('both gone: offline, in one line', () => {
    const w = worker('helperbot-box', 'n-lin', { connected: false, away: { since: at, lastSeen: at, running: 1, waiting: 0 } })
    const g = groups([agent('helperbot', 'demo-linux', false), steward('helperbot-box', 'offline')], [self, down], [w])
    expect(g[1]!.reachable).toBe(false)
    expect(layout(g).others[0]!.trouble).toBe('offline')
    expect(offlineItems(g, x => x, [w], [self, down]).map(i => i.title)).toEqual(['demo-linux is offline'])
  })

  test('dashboard answers and the worker is silent with work on it: the line is about the worker', () => {
    const w = worker('helperbot-box', 'n-lin', { connected: false, away: { since: at, lastSeen: at, running: 1, waiting: 0 } })
    const g = groups([agent('helperbot', 'demo-linux'), steward('helperbot-box', 'offline')], [self, linux], [w])
    expect(g[1]!.reachable).toBe(true)
    expect(offlineItems(g, x => x, [w], [self, linux]).map(i => i.title)).toEqual(['helperbot-box: its worker is not connected'])
  })

  test('folded under the worker\'s old name stays folded', () => {
    const g = groups(bots, [self, down], [box])
    expect(layout(g, id => (id === 'helperbot-box' ? false : null)).others[0]!.open).toBe(false)
    expect(layout(g, id => (id === 'demo-linux' ? true : id === 'helperbot-box' ? false : null)).others[0]!.open).toBe(true)
  })
})

describe('the name shown', () => {
  afterAll(() => setComputerNames({ byWorker: {}, byHost: {} }))

  test('the given one, else the one typed at enrolling, else the host name, else the address; everywhere alike', () => {
    const shown = (p: ReturnType<typeof peer>[], w: ReturnType<typeof worker>[], given = {}) => machines(p, w, given).map(m => m.shown)
    expect(shown([linux], [box])).toEqual(['helperbot-box'])
    expect(shown([linux], [box], { 'node:n-lin': 'Shed' })).toEqual(['Shed'])
    expect(shown([linux], [box], { 'node:n-lin': '' })).toEqual(['demo-linux'])
    expect(shown([linux], [])).toEqual(['demo-linux'])
    expect(shown([peer('', 'n-x')], [])).toEqual(['100.64.0.9'])
    setComputerNames(shownNames([linux], [box], { 'node:n-lin': 'Shed' }))
    expect([hostLabel('demo-linux'), computerLabel('helperbot-box'), computerLabel('demo-linux')]).toEqual(['Shed', 'Shed', 'Shed'])
  })

  test('where a worker and another computer share a name, a job reads as the worker and an @host as the computer', () => {
    setComputerNames(shownNames([linux], [worker('demo-linux', 'n-other')], { 'node:n-lin': 'Shed' }))
    expect([hostLabel('demo-linux'), computerLabel('demo-linux')]).toEqual(['Shed', 'demo-linux'])
  })

  test('old links with either name open the same computer', () => {
    for (const name of ['demo-linux', 'helperbot-box']) expect(resolveComputer(name, [self, linux], [box])).toMatchObject({ peer: { name: 'demo-linux' }, worker: { name: 'helperbot-box' } })
  })

  test('a name in use is refused, and so is a host name that another computer has been given', () => {
    const all = machines([self, linux, peer('demo-mac', 'n-mac')], [box], { 'node:n-mac': 'Studio' })
    const of = findMachine(all, 'demo-linux')!
    expect(checkGivenName(all, of, 'studio')).toEqual({ error: "Another computer already goes by 'studio'. Pick a different name." })
    expect(checkGivenName(all, of, 'demo-host')).toHaveProperty('error')
    expect(checkGivenName(all, of, 'x'.repeat(41))).toHaveProperty('error')
    expect(checkGivenName(all, of, '  Garden   shed ')).toEqual({ name: 'Garden shed' })
    expect(checkGivenName(all, of, '')).toEqual({ name: '' })
    const taken = machines([linux, peer('demo-mac', 'n-mac')], [], { 'node:n-lin': 'Shed', 'node:n-mac': 'demo-linux' })
    expect(checkGivenName(taken, findMachine(taken, 'demo-linux')!, '')).toHaveProperty('error')
  })
})

describe('Rename', () => {
  const dirs: string[] = []
  afterAll(async () => { await Promise.all(dirs.map(d => rm(d, { recursive: true, force: true }))) })
  const owner = { via: 'session', access: 'full', scope: 'owner', signIn: true, local: false } as unknown as RouteCtx
  const call = async (home: string, ctx: RouteCtx, body?: object, workers = [box]) => {
    const req = new Request('http://demo-host/api/computer-names', body ? { method: 'POST', body: JSON.stringify(body) } : {})
    const remote = { computers: { get: async () => ({ peers: [self, linux] }) } }
    const res = (await computerNameRoutes(req, new URL(req.url), ctx, { seeyouraiHome: home, remote: remote as never, workers: async () => workers }))!
    return { status: res.status, body: (await res.json()) as { name?: string; names?: Record<string, string>; error?: string } }
  }

  test('by the owner; kept through a restart and a new enrolling; refused to a name in use; back to empty', async () => {
    const home = await mkdtemp(join(tmpdir(), 'sya-cname-'))
    dirs.push(home)
    expect((await call(home, owner, { computer: 'helperbot-box', name: 'Shed' })).body.name).toBe('Shed')
    // Read from disk, as after a restart; the worker enrolled again under another name.
    expect((await call(home, owner)).body.names).toEqual({ 'node:n-lin': 'Shed' })
    expect(machines([linux], [worker('new-box', 'n-lin')], readComputerNames(home))[0]!.shown).toBe('Shed')
    const inUse = await call(home, owner, { computer: 'demo-host', name: 'shed' })
    expect(inUse).toMatchObject({ status: 409, body: { error: "Another computer already goes by 'shed'. Pick a different name." } })
    expect((await call(home, owner, { computer: 'demo-linux', name: '' })).body.name).toBe('demo-linux')
    expect(machines([linux], [box], readComputerNames(home))[0]!.shown).toBe('demo-linux')
    expect((await call(home, owner, { computer: 'nowhere', name: 'x' })).status).toBe(404)
  })

  test('anyone but the owner\'s own session is refused, and nothing is written', async () => {
    const home = await mkdtemp(join(tmpdir(), 'sya-cname-'))
    dirs.push(home)
    for (const who of [
      { ...owner, scope: 'full' }, { ...owner, scope: 'member' }, { ...owner, via: 'host' }, { ...owner, via: 'local' }, { ...owner, signIn: false },
    ]) expect((await call(home, who as RouteCtx, { computer: 'demo-linux', name: 'Shed' })).status).toBe(403)
    expect(readComputerNames(home)).toEqual({})
  })
})
