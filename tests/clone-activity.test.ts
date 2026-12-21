// A running clone's liveness on GET /api/instances (working, waitingForAnswer, lastActivityAt) and the thread line built on it.
// Fake tmux, injected clock, injected events tail; temp homes. `bun test` from the repo root only.

import type { InstanceTmux } from '../src/instances/instance-types.ts'
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInstanceService } from '../src/instances/instances.ts'
import { instanceRoutes } from '../src/instances/instance-routes.ts'
import { paneActivity, readEventsTail, remoteActivity, type EventsTail } from '../src/instances/clone-activity.ts'
import { cloneLiveLine } from '../src/ui/clone-live.ts'

const dirs: string[] = []
afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }) })
const temp = async () => { const d = await mkdtemp(join(tmpdir(), 'clone-act-')); dirs.push(d); return d }

const IDLE = '> \n  ? for shortcuts'
const BUSY = '✻ Pondering… (12s · esc to interrupt)'
const PERM = 'Bash command\n  rm -rf build\nDo you want to proceed?\n ❯ 1. Yes\n   2. No\nEsc to cancel'
const T0 = Date.parse('2026-12-12T12:00:00Z')

async function fixture() {
  const home = await temp()
  let clock = T0
  const panes = new Map<string, string>()
  const captures: string[] = []
  const tail: { value: EventsTail | null; paths: string[] } = { value: null, paths: [] }
  const tmux: InstanceTmux = {
    has: async s => panes.has(s), start: async () => true, kill: async () => true, type: async () => true,
    capture: async s => { captures.push(s); return panes.get(s) ?? null },
  }
  const svc = createInstanceService({ home, tmux, now: () => clock, log: () => {}, eventsTail: async p => { tail.paths.push(p); return tail.value } })
  const record = async (id: string, extra: Record<string, unknown> = {}) => {
    await mkdir(join(home, 'instances'), { recursive: true })
    await writeFile(join(home, 'instances', `${id}.json`), JSON.stringify({ id, agent: 'helperbot', task: 't', base: 'abc1234', created: T0 - 60_000, state: 'running', lifetime: 'persistent', session: `helperbot--${id}`, address: `helperbot+${id}`, thread: id, tool: 'claude', questions: [], ...extra }))
  }
  const list = async (owner = true) => {
    const ctx = (owner ? { access: 'full', via: 'session', signIn: true } : { access: 'full', via: 'session', signIn: true, scope: 'member' }) as never
    const r = await instanceRoutes(new Request('http://x/api/instances'), new URL('http://x/api/instances'), ctx, { instances: svc })
    return (await r!.json()) as { instances: Record<string, unknown>[] }
  }
  return { home, svc, panes, captures, tail, record, list, advance: (ms: number) => { clock += ms } }
}

describe('the pane of a local clone', () => {
  test('mid-turn is working, an idle prompt is not, a waiting dialog is not working but waiting', () => {
    expect(paneActivity(BUSY)).toEqual({ working: true })
    expect(paneActivity(IDLE)).toEqual({ working: false })
    expect(paneActivity(PERM)).toEqual({ working: false, waitingForAnswer: true })
    expect(paneActivity(null)).toEqual({})
  })
})

describe('the events of a clone on a worker', () => {
  test('working while its newest event is under two minutes old, unknown file = nothing, an error ends the turn', () => {
    expect(remoteActivity({ mtimeMs: T0 - 30_000, lastType: 'tool' }, T0)).toEqual({ lastActivityAt: T0 - 30_000, working: true })
    expect(remoteActivity({ mtimeMs: T0 - 121_000 }, T0)).toEqual({ lastActivityAt: T0 - 121_000, working: false })
    expect(remoteActivity({ mtimeMs: T0 - 1000, lastType: 'error' }, T0).working).toBe(false)
    expect(remoteActivity(null, T0)).toEqual({})
  })
  test('the tail reader reads only the end of a big file and skips a cut line', async () => {
    const d = await temp()
    const p = join(d, 'j.events.jsonl')
    const big = JSON.stringify({ type: 'progress', text: 'x'.repeat(10_000) }) + '\n'
    await writeFile(p, big.repeat(50) + JSON.stringify({ type: 'tool', text: 'Bash' }) + '\n' + '{"type":"prog')
    expect(await readEventsTail(p)).toMatchObject({ lastType: 'tool' })
    await writeFile(p, '')
    expect((await readEventsTail(p))?.lastType).toBeUndefined()
    expect(await readEventsTail(join(d, 'none'))).toBeNull()
  })
})

describe('GET /api/instances liveness', () => {
  test('the owner gets working for a local clone, with the pane never leaving the server', async () => {
    const f = await fixture()
    await f.record('i-00000001')
    f.panes.set('helperbot--i-00000001', BUSY)
    const body = await f.list()
    expect(body.instances[0]).toMatchObject({ id: 'i-00000001', working: true })
    expect(JSON.stringify(body)).not.toContain('Pondering')
    f.advance(4000)
    f.panes.set('helperbot--i-00000001', PERM)
    expect((await f.list()).instances[0]).toMatchObject({ working: false, waitingForAnswer: true })
    expect(JSON.stringify(await f.list())).not.toContain('rm -rf')
  })
  test('not the owner: no liveness fields and no capture', async () => {
    const f = await fixture()
    await f.record('i-00000001')
    f.panes.set('helperbot--i-00000001', BUSY)
    const one = (await f.list(false)).instances[0]!
    expect('working' in one).toBe(false)
    expect(f.captures).toEqual([])
  })
  test('a clone is read at most once in about 3 seconds, however often the route is polled', async () => {
    const f = await fixture()
    await f.record('i-00000001')
    f.panes.set('helperbot--i-00000001', BUSY)
    await f.list(); await f.list(); await f.list()
    expect(f.captures.length).toBe(1)
    f.advance(3100)
    await f.list()
    expect(f.captures.length).toBe(2)
  })
  test('an ended clone is never captured and has no fields', async () => {
    const f = await fixture()
    await f.record('i-00000001', { state: 'ended', ended: T0 - 1000, endReason: 'done' })
    f.panes.set('helperbot--i-00000001', BUSY)
    const r = await instanceRoutes(new Request('http://x/api/instances?all=1'), new URL('http://x/api/instances?all=1'), { access: 'full', via: 'session', signIn: true } as never, { instances: f.svc })
    const one = ((await r!.json()) as { instances: Record<string, unknown>[] }).instances[0]!
    expect(one.state).toBe('ended')
    expect('working' in one).toBe(false)
    expect(f.captures).toEqual([])
  })
  test('a clone on a worker: last activity and working come from its events file', async () => {
    const f = await fixture()
    await f.record('i-00000002', { remote: { worker: 'demo-linux', job: 'j-abcdef12', after: 0 } })
    f.tail.value = { mtimeMs: T0 - 20_000, lastType: 'progress' }
    expect((await f.list()).instances[0]).toMatchObject({ working: true, lastActivityAt: T0 - 20_000 })
    expect(f.tail.paths[0]!.endsWith(join('jobs', 'j-abcdef12.events.jsonl'))).toBe(true)
    f.advance(5000)
    f.tail.value = null
    expect('working' in (await f.list()).instances[0]!).toBe(false)
  })
})

describe('GET /api/instances: one clone never hides the others', () => {
  const OWNER = { access: 'full', via: 'session', signIn: true } as never
  const get = async (svc: Parameters<typeof instanceRoutes>[3]['instances'], extra: Partial<Parameters<typeof instanceRoutes>[3]> = {}) => {
    const r = await instanceRoutes(new Request('http://x/api/instances'), new URL('http://x/api/instances'), OWNER, { instances: svc, ...extra })
    return { status: r!.status, body: (await r!.json()) as { instances: Record<string, unknown>[] } }
  }
  test('a clone whose liveness never answers is listed without it, after a short wait, beside the others', async () => {
    const f = await fixture()
    await f.record('i-00000001'); await f.record('i-00000002')
    f.panes.set('helperbot--i-00000002', BUSY)
    const svc = { ...f.svc, activity: (i: Parameters<typeof f.svc.activity>[0]) => (i.id === 'i-00000001' ? new Promise<never>(() => {}) : f.svc.activity(i)) }
    const t = Date.now()
    const { status, body } = await get(svc, { activityBudgetMs: 50 })
    expect(Date.now() - t).toBeLessThan(2000)
    expect(status).toBe(200)
    expect(body.instances.map(i => i.id).sort()).toEqual(['i-00000001', 'i-00000002'])
    expect(body.instances.find(i => i.id === 'i-00000002')).toMatchObject({ working: true })
    expect('working' in body.instances.find(i => i.id === 'i-00000001')!).toBe(false)
  })
  test('a clone whose liveness fails, or whose thread cannot be read, is still listed, and so are the others', async () => {
    const f = await fixture()
    await f.record('i-00000001'); await f.record('i-00000002')
    const svc = { ...f.svc, activity: async (i: Parameters<typeof f.svc.activity>[0]) => { if (i.id === 'i-00000001') throw new Error('tmux gone'); return {} } }
    const lastChat = (_h: string, _a: string, thread: string) => { if (thread === 'i-00000002') throw new Error('unreadable'); return { direction: 'out' as const, ts: new Date(T0).toISOString(), replies: 2, text: '' } }
    const { status, body } = await get(svc, { home: f.home, lastChat: lastChat as never })
    expect(status).toBe(200)
    expect(body.instances.map(i => i.id).sort()).toEqual(['i-00000001', 'i-00000002'])
    expect(body.instances.find(i => i.id === 'i-00000001')).toMatchObject({ lastChat: { direction: 'out', replies: 2 } })
    expect('lastChat' in body.instances.find(i => i.id === 'i-00000002')!).toBe(false)
  })
  test('a clone job that is not well formed is left out; the other clones are listed', async () => {
    const f = await fixture()
    await f.record('i-00000001')
    await mkdir(join(f.home, 'jobs'), { recursive: true })
    // A clone part with no questions (a hand edit, an older writer): it cannot be mapped.
    await writeFile(join(f.home, 'jobs', 'j-badclone1.json'), JSON.stringify({ id: 'j-badclone1', agent: 'helperbot', status: 'running', createdAt: T0, clone: { id: 'i-0000000b', task: 't', session: 's', address: 'a', thread: 'i-0000000b' } }))
    const { status, body } = await get(f.svc)
    expect(status).toBe(200)
    expect(body.instances.map(i => i.id)).toEqual(['i-00000001'])
  })
})

describe('the line with the server signal', () => {
  const NOW = T0
  const base = { state: 'running' as const, created: NOW - 3_600_000 }
  const at = (ms: number) => new Date(NOW - ms).toISOString()
  test('working, however long; for N once over two minutes when the turn start is known', () => {
    expect(cloneLiveLine({ clone: { ...base, working: true }, lines: [], now: NOW })).toBe('working…')
    expect(cloneLiveLine({ clone: { ...base, working: true }, lines: [{ direction: 'in', ts: at(60_000) }], now: NOW })).toBe('working…')
    expect(cloneLiveLine({ clone: { ...base, working: true }, lines: [{ direction: 'in', ts: at(25 * 60_000) }], now: NOW })).toBe('working… for 25m')
  })
  test('waiting for an answer in its terminal', () => {
    expect(cloneLiveLine({ clone: { ...base, working: false, waitingForAnswer: true }, lines: [], now: NOW })).toBe('waiting for an answer in its terminal')
  })
  test('thinking only while working is unknown; known idle says last active from the newest signal', () => {
    const lines = [{ direction: 'in' as const, ts: at(5000) }]
    expect(cloneLiveLine({ clone: base, lines, now: NOW })).toBe('thinking…')
    expect(cloneLiveLine({ clone: { ...base, working: false }, lines, now: NOW })).toBe('no output yet, started 1h ago')
    expect(cloneLiveLine({ clone: { ...base, working: false, lastActivityAt: NOW - 4 * 60_000 }, lines: [{ direction: 'out', ts: at(30 * 60_000) }], now: NOW })).toBe('last active 4m ago')
    expect(cloneLiveLine({ clone: { ...base, lastActivityAt: NOW - 90 * 60_000 }, lines: [{ direction: 'out', ts: at(10 * 60_000) }], now: NOW })).toBe('last active 10m ago')
  })
  test('an ended clone has no line of its own (the page shows its ended note)', () => {
    expect(cloneLiveLine({ clone: { state: 'ended', created: 0, endReason: 'done' }, lines: [], now: NOW })).toBeNull()
  })
})
